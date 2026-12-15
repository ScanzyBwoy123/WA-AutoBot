'use strict';

const fs = require('node:fs');
const path = require('node:path');
const pino = require('pino');
const BaileysClientAdapter = require('./baileysClientAdapter').BaileysClientAdapter;
const multiAccountService = require('./multiAccountService');
const statusEngine = require('./statusEngine');
const mediaEngine = require('./mediaEngine');
const conversationalAI = require('./conversationalAI');
const selfChatIdentity = require('./selfChatIdentity');
const aiProvider = require('./aiProvider');
const db = require('../database/db');

// Inspect only safe text fields to classify a warning. Never serialize or emit
// raw Baileys arguments, message payloads, credentials, or Signal session data.
function classifyBaileysDiagnostic(args) {
  const fragments = [];
  for (const value of args) {
    if (typeof value === 'string') {
      fragments.push(value);
    } else if (value instanceof Error) {
      fragments.push(value.message || '');
    } else if (value && typeof value === 'object') {
      if (typeof value.msg === 'string') fragments.push(value.msg);
      if (value.err instanceof Error) fragments.push(value.err.message || '');
    }
  }

  const message = fragments.join(' ').toLowerCase();
  if (/\\bbad mac\\b/.test(message)) return 'signal_bad_mac';
  if (/\\b(decrypt|decryption|signal|cipher|mac)\\b/.test(message)) {
    return 'signal_crypto_warning';
  }
  return 'baileys_warning_or_error';
}

function createSafeBaileysLogger() {
  return pino({
    level: 'warn',
    hooks: {
      logMethod(args, method) {
        // The original arguments are used only for classification. They are
        // deliberately discarded before Pino formats or writes the log.
        method.apply(this, [{
          diagnostic: true,
          category: classifyBaileysDiagnostic(args)
        }]);
      }
    }
  });
}

class MultiAccountWhatsAppService {
  constructor() {
    this.clients = new Map();
    this.sockets = new Map();
    this.authStates = new Map();
    this.connecting = new Set();
    this.manualDisconnects = new Set();
    this.pairingCodes = new Map();
    this.errors = new Map();
    this.messageStores = new Map();
    this.retryTimers = new Map();
    this.retryAttempts = new Map();
    this.maxRetries = 5;
    this.commandRouter = null;
    this.sessionsDir = process.env.WA_BAILEYS_DATA_DIR
      ? path.resolve(process.env.WA_BAILEYS_DATA_DIR)
      : path.join(
          process.env.WA_DATA_DIR || process.cwd(),
          '.baileys_multi_accounts'
        );
    this.baileysPromise = null;
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    console.log('[MultiAccountWhatsApp] Baileys transport initialized');
    console.log('[MultiAccountWhatsApp] Baileys auth directory:', this.sessionsDir);
    console.log('[MultiAccountWhatsApp] Existing whatsapp-web.js sessions are not read, changed, or deleted.');
  }

  normalizeNumber(number) {
    return String(number || '').replace(/\D/g, '');
  }

  getSessionId(phone) {
    return `customer-${this.normalizeNumber(phone)}`;
  }

  getSessionDirectory(phone) {
    return path.join(this.sessionsDir, this.getSessionId(phone));
  }

  getClient(phone) {
    return this.clients.get(this.normalizeNumber(phone));
  }

  getSocket(phone) {
    return this.sockets.get(this.normalizeNumber(phone));
  }

  isConnected(phone) {
    const client = this.getClient(phone);
    return Boolean(client?.info?.wid);
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async getBaileys() {
    if (!this.baileysPromise) {
      this.baileysPromise = import('@whiskeysockets/baileys');
    }
    return this.baileysPromise;
  }

  getCommandRouter() {
    if (this.commandRouter && typeof this.commandRouter.execute === 'function') {
      return this.commandRouter;
    }

    const candidates = [
      path.resolve(__dirname, '../../commands/index.js'),
      path.resolve(process.cwd(), 'commands/index.js')
    ];

    for (const file of candidates) {
      try {
        if (!fs.existsSync(file)) continue;
        const router = require(file);
        if (router && typeof router.execute === 'function') {
          this.commandRouter = router;
          console.log('[Commands] Command router loaded:', file);
          return router;
        }
      } catch (error) {
        console.error('[Commands] Failed loading router:', error?.message || error);
      }
    }

    console.error('[Commands] No valid command router could be loaded.');
    return null;
  }

  async safeReply(message, text) {
    try {
      if (typeof message?.reply === 'function') {
        await message.reply(String(text));
        return true;
      }
    } catch (error) {
      console.error('[MultiAccountWhatsApp] Reply error:', error?.message || error);
    }
    return false;
  }

  async handleCommand(message, phone) {
    const body = String(message?.body || '').trim();
    if (!body.startsWith('.')) return;

    const router = this.getCommandRouter();
    if (!router) {
      await this.safeReply(message, '❌ Command system is unavailable.');
      return;
    }

    const context = {
      client: this.getClient(phone),
      message,
      phone,
      from: message.from,
      chatId: message.from,
      service: this,
      multiAccountService,
      statusEngine,
      mediaEngine
    };

    try {
      const response = await router.execute(context, body);
      if (response !== undefined && response !== null && String(response).trim()) {
        await this.safeReply(message, response);
      }
      console.log(`[Commands] Completed for ${phone}: ${body}`);
    } catch (error) {
      console.error(`[Commands] Failed for ${phone}:`, error?.stack || error);
      await this.safeReply(message, `❌ Error: ${error?.message || 'Unknown error'}`);
    }
  }

  getMessageStore(phone) {
    const normalized = this.normalizeNumber(phone);
    if (!this.messageStores.has(normalized)) {
      this.messageStores.set(normalized, new Map());
    }
    return this.messageStores.get(normalized);
  }

  getMessageKeyCandidates(key) {
    if (!key?.remoteJid || !key?.id) return [];
    const participants = [
      key.participant,
      key.participantPn,
      key.participantAlt,
      ''
    ];
    return [...new Set(participants)].map(participant =>
      [
        key.fromMe === true ? 'true' : 'false',
        key.remoteJid,
        key.id,
        participant
      ].filter(Boolean).join('_')
    );
  }

  isRevokeProtocolMessage(raw, baileys) {
    const normalizedContent = typeof baileys?.normalizeMessageContent === 'function'
      ? baileys.normalizeMessageContent(raw?.message)
      : raw?.message;
    const protocol = normalizedContent?.protocolMessage || raw?.message?.protocolMessage;
    if (!protocol?.key) return false;
    const revokeType = baileys?.proto?.Message?.ProtocolMessage?.Type?.REVOKE;
    return (revokeType !== undefined && revokeType !== null && protocol.type === revokeType) ||
      protocol.type === 'REVOKE' ||
      String(protocol.type || '').toUpperCase() === 'REVOKE';
  }

  isRevokeMessageUpdate(item, baileys) {
    const stubType = item?.update?.messageStubType;
    const revokeType = baileys?.WAMessageStubType?.REVOKE;
    return (revokeType !== undefined && revokeType !== null && stubType === revokeType) ||
      stubType === 'REVOKE' ||
      String(stubType || '').toUpperCase() === 'REVOKE';
  }

  async handleMessageRevokeKey(phone, key, source = 'unknown') {
    if (!multiAccountService.getAntiDelete(phone)) return false;

    // Do not recover messages deleted from the owner's own WhatsApp self-chat
    // back into that same inbox. Other chats, including owner-sent messages,
    // continue through the normal AntiDelete recovery path.
    if (key?.fromMe === true && await this.isOwnerSelfChat(phone, {
      fromMe: true,
      chatId: key.remoteJid,
      from: key.remoteJid,
      key
    })) {
      console.log(`[AntiDelete] Skipped owner self-chat deletion for ${phone}`);
      return false;
    }

    const store = this.getMessageStore(phone);
    const candidates = this.getMessageKeyCandidates(key);
    const cachedId = candidates.find(id => store.has(id));
    if (!cachedId) {
      console.warn(
        `[AntiDelete] Revocation received via ${source}, but no cached message matched for ${phone} (chat=${key?.remoteJid || 'unknown'}, id=${key?.id || 'unknown'}).`
      );
      return false;
    }
    return this.handleMessageRevoke(phone, {
      id: { _serialized: cachedId }
    });
  }

  async cacheMessage(phone, message) {
    try {
      if (!multiAccountService.getAntiDelete(phone)) return false;
      if (!message?.id?._serialized) return;
      const store = this.getMessageStore(phone);
      let media = null;
      if (message.hasMedia && typeof message.downloadMedia === 'function') {
        try {
          media = await message.downloadMedia();
        } catch (error) {
          console.warn(`[AntiDelete] Media cache failed for ${phone}:`, error?.message || error);
        }
      }
      store.set(message.id._serialized, {
        id: message.id._serialized,
        body: message.body || '',
        from: message.from || '',
        to: message.to || '',
        author: message.author || message.from || '',
        type: message.type || '',
        hasMedia: message.hasMedia === true,
        media,
        timestamp: message.timestamp || Date.now(),
        cachedAt: Date.now()
      });
      while (store.size > 2000) {
        const oldest = store.keys().next().value;
        if (!oldest) break;
        store.delete(oldest);
      }
    } catch (error) {
      console.error(`[AntiDelete] Cache error for ${phone}:`, error?.message || error);
    }
  }

  async handleMessageRevoke(phone, revokedMessage) {
    try {
      if (!multiAccountService.getAntiDelete(phone)) return false;
      const store = this.getMessageStore(phone);
      const id = revokedMessage?.id?._serialized;
      if (!id) return false;
      const cached = store.get(id);
      if (!cached) return false;

      const ownerJid = this.getOwnerJid(phone);
      const client = this.getClient(phone);
      if (!ownerJid || !client) return false;

      const sender = cached.author || cached.from || 'unknown';
      const senderNumber = String(sender).split('@')[0];
      const text =
        `🛡️ *ANTI-DELETE*\n\n👤 *Sender:* @${senderNumber}\n💬 *Message:* ${cached.body || '[Media / No text]'}`;

      if (cached.media) {
        await client.sendMessage(ownerJid, cached.media, {
          caption: text,
          mentions: sender.includes('@') ? [sender] : []
        });
      } else {
        await client.sendMessage(ownerJid, text, {
          mentions: sender.includes('@') ? [sender] : []
        });
      }

      store.delete(id);
      console.log(`[AntiDelete] Recovered deleted message for ${phone}`);
      return true;
    } catch (error) {
      console.error(`[AntiDelete] Recovery failed for ${phone}:`, error?.message || error);
      return false;
    }
  }

  clearAntiDeleteCache(phone) {
    const store = this.messageStores.get(this.normalizeNumber(phone));
    if (store) store.clear();
    return true;
  }

  getOwnerJid(phone) {
    const account = multiAccountService.getAccount(this.normalizeNumber(phone));
    if (account?.ownerJid) return account.ownerJid;
    return this.getClient(phone)?.info?.wid?._serialized || null;
  }

  async isOwnerSelfChat(phone, message) {
    const ownerJid = this.getOwnerJid(phone);
    const socket = this.getSocket(phone);
    return selfChatIdentity.isOwnerSelfChat({
      ownerJid,
      message,
      lidMapping: socket?.signalRepository?.lidMapping
    });
  }

  getStatusConfig(phone) {
    const account = multiAccountService.getAccount(this.normalizeNumber(phone));
    return {
      autoView: account?.autoViewStatus === true || account?.autoView === true || account?.statusView === true,
      autoLike: account?.autoLike === true,
      emoji: account?.statusReactionEmoji || account?.reactionEmoji || account?.reaction || '❤️'
    };
  }

  startStatusMonitor(phone) {
    const normalized = this.normalizeNumber(phone);
    const client = this.getClient(normalized);
    if (!client) return false;
    const config = this.getStatusConfig(normalized);
    if (!config.autoView && !config.autoLike) {
      statusEngine.stop(normalized);
      return false;
    }
    try {
      return statusEngine.start(normalized, client, config);
    } catch (error) {
      console.error(`[StatusEngine] Start failed for ${normalized}:`, error?.message || error);
      return false;
    }
  }

  stopStatusMonitor(phone) {
    return statusEngine.stop(this.normalizeNumber(phone));
  }

  getStatusAutomation(phone) {
    return statusEngine.getStatus(this.normalizeNumber(phone));
  }

  registerMediaClient(phone, client) {
    return mediaEngine.registerClient(phone, client);
  }

  unregisterMediaClient(phone) {
    return mediaEngine.unregisterClient(phone);
  }

  setupEvents(phone, socket, client, saveCreds, baileys) {
    socket.ev.on('creds.update', saveCreds);

    socket.ev.on('messages.upsert', async event => {
      // Baileys emits own-device messages in "append" as well as "notify".
      // Only verified owner self-chat messages may pass through the append path.
      if (event?.type !== 'notify' && event?.type !== 'append') return;
      for (const raw of event.messages || []) {
        // Ignore messages emitted back by Baileys after this bot sent them.
        // This is essential for owner self-chat, where both human and bot
        // messages have fromMe=true and may arrive through the append event.
        if (client.isBotGeneratedMessage?.(raw)) continue;
        if (this.isRevokeProtocolMessage(raw, baileys)) {
          const normalizedContent = typeof baileys?.normalizeMessageContent === 'function'
            ? baileys.normalizeMessageContent(raw.message)
            : raw.message;
          const protocolKey =
            normalizedContent?.protocolMessage?.key ||
            raw.message?.protocolMessage?.key;
          await this.handleMessageRevokeKey(
            phone,
            protocolKey,
            'messages.upsert protocolMessage'
          );
          continue;
        }
        const message = client.wrapMessage(raw);
        if (!message) continue;
        const ownerSelfChat = message.fromMe === true &&
          await this.isOwnerSelfChat(phone, message);
        if (event.type === 'append' && !ownerSelfChat) continue;
        if (!message.fromMe) db.incrementMessages();

        client.emit('message_create', message);
        if (!message.fromMe) client.emit('message', message);

        await this.cacheMessage(phone, message);

        if (!message.fromMe) {
          // Capture useful text for opt-out, sender-isolated long-term AI memory.
          // Run in the background so message handling and command replies are not blocked.
          try {
            const longTermMemory = require('./longTermMemory');
            longTermMemory.captureIncomingMessage({ phone, message, client })
              .catch(error => console.warn('[LongTermMemory] Capture failed:', error?.message || error));
          } catch (error) {
            console.warn('[LongTermMemory] Service unavailable:', error?.message || error);
          }
        }

        if (!message.fromMe) {
          if (mediaEngine.isViewOnce(message)) {
            const account = multiAccountService.getAccount(phone);
            const ownerJid = account?.ownerJid || this.getOwnerJid(phone);
            await mediaEngine.handleIncomingMessage(phone, message, ownerJid);
          }
          try {
            const adminProtection = require('./adminProtection');
            const account = multiAccountService.getAccount(phone);
            const ownerJid = account?.ownerJid || this.getOwnerJid(phone);
            await adminProtection.handle({
              client,
              message,
              phone,
              ownerJid,
              enabled: true,
              autoBlock: true
            });
          } catch (error) {
            console.error(`[AdminProtection] Handler error for ${phone}:`, error?.message || error);
          }

          try {
            await conversationalAI.handleIncomingMessage({
              phone,
              message,
              accountService: multiAccountService,
              aiProvider,
              client
            });
          } catch (error) {
            console.error(`[ConversationalAI] Reply failed for ${phone}:`, error?.message || error);
          }
        } else if (message.body.startsWith('.')) {
          const accountStatus = multiAccountService.checkAccount(phone);
          if (accountStatus?.active === true) {
            await this.handleCommand(message, phone);
          }
        } else if (ownerSelfChat) {
          try {
            await conversationalAI.handleIncomingMessage({
              phone,
              message,
              accountService: multiAccountService,
              aiProvider,
              client,
              isOwnerSelfChat: true
            });
          } catch (error) {
            console.error(`[ConversationalAI] Owner self-chat failed for ${phone}:`, error?.message || error);
          }
        }
      }
    });

    socket.ev.on('messages.delete', async event => {
      if (!multiAccountService.getAntiDelete(phone)) return;
      const keys = Array.isArray(event?.keys) ? event.keys : [];
      for (const key of keys) {
        await this.handleMessageRevokeKey(phone, key, 'messages.delete');
      }
    });

    // Baileys can also report revocations as message-stub updates.
    socket.ev.on('messages.update', async updates => {
      if (!multiAccountService.getAntiDelete(phone)) return;
      const items = Array.isArray(updates) ? updates : [];
      for (const item of items) {
        if (!this.isRevokeMessageUpdate(item, baileys)) continue;
        await this.handleMessageRevokeKey(
          phone,
          item.key,
          'messages.update REVOKE'
        );
      }
    });

    socket.ev.on('connection.update', async update => {
      if (update?.qr) {
        console.log(`[Baileys] QR generated for ${phone}; use the pairing-code flow in the dashboard.`);
      }

      if (update?.connection === 'open') {
        client.setInfo(socket.user);
        this.connecting.delete(phone);
        this.errors.delete(phone);
        this.pairingCodes.delete(phone);
        this.retryAttempts.delete(phone);

        try {
          multiAccountService.clearPairingCode(phone);
          multiAccountService.setConnected(phone, true);
        } catch (_) {}

        this.registerMediaClient(phone, client);
        this.startStatusMonitor(phone);
        console.log(`[Baileys] WhatsApp connected for ${phone}`);
      }

      if (update?.connection === 'close') {
        const reason = update?.lastDisconnect?.error;
        const statusCode = reason?.output?.statusCode;
        const loggedOut = statusCode === baileys.DisconnectReason.loggedOut;
        this.connecting.delete(phone);
        this.pairingCodes.delete(phone);
        this.errors.set(phone, reason?.message || 'WhatsApp connection closed');
        this.stopStatusMonitor(phone);
        this.unregisterMediaClient(phone);

        try {
          multiAccountService.setConnected(phone, false);
          multiAccountService.clearPairingCode(phone);
        } catch (_) {}

        this.clients.delete(phone);
        this.sockets.delete(phone);
        this.authStates.delete(phone);

        if (this.manualDisconnects.has(phone)) {
          this.manualDisconnects.delete(phone);
          console.log(`[Baileys] Manual disconnect completed for ${phone}; reconnect suppressed.`);
          return;
        }

        if (loggedOut) {
          console.warn(`[Baileys] WhatsApp logged out for ${phone}. Authentication files are preserved; pair again deliberately.`);
          return;
        }

        this.scheduleReconnect(phone);
      }
    });
  }

  scheduleReconnect(phone) {
    if (this.retryTimers.has(phone)) return;
    const account = multiAccountService.getAccount(phone);
    if (!account) return;

    const attempts = this.retryAttempts.get(phone) || 0;
    if (attempts >= this.maxRetries) {
      console.warn(`[Baileys] Maximum reconnect attempts reached for ${phone}.`);
      return;
    }

    const nextAttempt = attempts + 1;
    this.retryAttempts.set(phone, nextAttempt);
    const delay = Math.min(30000 * nextAttempt, 120000);
    console.log(`[Baileys] Reconnecting ${phone} in ${Math.round(delay / 1000)} seconds (attempt ${nextAttempt}/${this.maxRetries}).`);

    const timer = setTimeout(async () => {
      this.retryTimers.delete(phone);
      const current = multiAccountService.getAccount(phone);
      const access = multiAccountService.getAccountAccess(phone);
      if (!current || !access?.allowed) {
        this.retryAttempts.delete(phone);
        return;
      }
      try {
        await this.startAccount(phone);
      } catch (error) {
        console.error(`[Baileys] Reconnect failed for ${phone}:`, error?.message || error);
        this.scheduleReconnect(phone);
      }
    }, delay);

    this.retryTimers.set(phone, timer);
  }

  async waitForSocketOpen(socket, timeoutMs = 20000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (socket?.ws?.readyState === 1) return true;
      await this.sleep(250);
    }
    return false;
  }

  async requestPairingCode(phone, attempts = 3) {
    const normalized = this.normalizeNumber(phone);
    if (!normalized) throw new Error('Phone number is required.');

    let socket = this.getSocket(normalized);
    if (!socket) {
      // The .pair command may arrive before this account has started its
      // Baileys connection. Start it once, then wait for socket creation.
      await this.startAccount(normalized);

      const socketWaitStarted = Date.now();
      while (!socket && Date.now() - socketWaitStarted < 20000) {
        await this.sleep(250);
        socket = this.getSocket(normalized);
      }
    }

    if (!socket) {
      throw new Error('Baileys socket is still initializing. Please try .pair again in a few seconds.');
    }

    const authState = this.authStates.get(normalized);
    if (authState?.state?.creds?.registered) {
      return { success: true, connected: false, pairingCode: null, registered: true };
    }

    const cachedPairingCode = this.pairingCodes.get(normalized);
    if (cachedPairingCode) {
      return { success: true, connected: false, pairingCode: cachedPairingCode };
    }

    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const socketOpen = await this.waitForSocketOpen(socket, 15000);
        if (!socketOpen) {
          throw new Error('Baileys socket did not become ready in time. Please try again shortly.');
        }

        const code = await socket.requestPairingCode(normalized);
        if (!code) throw new Error('Baileys returned an empty pairing code.');

        const pairingCode = String(code);
        this.pairingCodes.set(normalized, pairingCode);
        multiAccountService.setPairingCode(normalized, pairingCode);
        console.log(`[Baileys] Pairing code generated for account ending ${normalized.slice(-4)}.`);
        return { success: true, connected: false, pairingCode };
      } catch (error) {
        lastError = error;
        console.warn(`[Baileys] Pairing attempt ${attempt} failed:`, error?.message || error);
        if (attempt < attempts) await this.sleep(2500);
      }
    }
    throw lastError || new Error('Unable to generate WhatsApp pairing code.');
  }

  async startAccount(phone) {
    const normalized = this.normalizeNumber(phone);
    if (!normalized) throw new Error('Phone number is required.');

    const account = multiAccountService.getAccount(normalized);
    if (!account) throw new Error('Account has not been registered.');

    const accountStatus = multiAccountService.checkAccount(normalized);
    if (!accountStatus?.active) throw new Error('Your trial or subscription is not active.');

    if (this.isConnected(normalized)) {
      return { success: true, connected: true, pairingCode: null, message: 'WhatsApp account is already connected.' };
    }

    if (this.connecting.has(normalized)) {
      const current = this.getPairingCode(normalized);
      return {
        success: true,
        connecting: true,
        connected: false,
        pairingCode: current.pairingCode,
        message: current.pairingCode ? 'Pairing code is ready.' : 'WhatsApp is connecting. Please wait.'
      };
    }

    this.connecting.add(normalized);
    this.manualDisconnects.delete(normalized);
    this.errors.delete(normalized);

    const existing = this.getClient(normalized);
    if (existing) {
      this.stopStatusMonitor(normalized);
      this.unregisterMediaClient(normalized);
      await existing.destroy();
      this.clients.delete(normalized);
      this.sockets.delete(normalized);
    }

    try {
      const baileys = await this.getBaileys();
      const sessionDirectory = this.getSessionDirectory(normalized);
      fs.mkdirSync(sessionDirectory, { recursive: true });

      const authState = await baileys.useMultiFileAuthState(sessionDirectory);
      const makeWASocket = baileys.default || baileys.makeWASocket;
      if (typeof makeWASocket !== 'function') {
        throw new Error('Baileys socket factory was not found in the installed package.');
      }

      const socket = makeWASocket({
        auth: authState.state,
        logger: createSafeBaileysLogger(),
        printQRInTerminal: false,
        markOnlineOnConnect: false,
        syncFullHistory: false
      });

      const client = new BaileysClientAdapter(socket, baileys);
      this.sockets.set(normalized, socket);
      this.clients.set(normalized, client);
      this.authStates.set(normalized, authState);
      this.registerMediaClient(normalized, client);
      this.setupEvents(normalized, socket, client, authState.saveCreds, baileys);

      if (!authState.state.creds.registered) {
        await this.sleep(1200);
        if (!this.isConnected(normalized)) {
          try {
            await this.requestPairingCode(normalized, 2);
          } catch (error) {
            this.errors.set(normalized, error?.message || 'Pairing code is not ready yet.');
            console.warn(`[Baileys] Pairing code is pending for ${normalized}:`, error?.message || error);
          }
        }
      }

      const pairing = this.getPairingCode(normalized);
      return {
        success: true,
        connected: this.isConnected(normalized),
        connecting: !this.isConnected(normalized),
        pairingCode: pairing.pairingCode,
        message: pairing.pairingCode
          ? 'Pairing code generated. Enter it in WhatsApp Linked Devices.'
          : 'Baileys connection started. Check connection status for the pairing code.'
      };
    } catch (error) {
      this.connecting.delete(normalized);
      this.errors.set(normalized, error?.message || 'Unable to start WhatsApp.');
      this.stopStatusMonitor(normalized);
      this.unregisterMediaClient(normalized);

      const client = this.getClient(normalized);
      if (client) await client.destroy();

      this.clients.delete(normalized);
      this.sockets.delete(normalized);
      this.authStates.delete(normalized);

      try {
        multiAccountService.setConnected(normalized, false);
      } catch (_) {}

      throw error;
    }
  }

  getPairingCode(phone) {
    const normalized = this.normalizeNumber(phone);
    const code = this.pairingCodes.get(normalized) || null;
    return { available: Boolean(code), pairingCode: code };
  }

  getStatus(phone) {
    const normalized = this.normalizeNumber(phone);
    const pairing = this.getPairingCode(normalized);
    const automation = this.getStatusAutomation(normalized);
    let status = 'Disconnected';
    if (this.isConnected(normalized)) status = 'Connected';
    else if (this.connecting.has(normalized)) status = 'Connecting';

    return {
      connected: status === 'Connected',
      connecting: status === 'Connecting',
      status,
      pairingCodeAvailable: pairing.available,
      pairingCode: pairing.pairingCode,
      error: this.errors.get(normalized) || null,
      statusWorker: automation.running,
      autoView: automation.autoView,
      autoLike: automation.autoLike,
      reactionEmoji: automation.emoji
    };
  }

  async disconnectAccount(phone) {
    const normalized = this.normalizeNumber(phone);
    this.manualDisconnects.add(normalized);
    this.stopStatusMonitor(normalized);
    this.unregisterMediaClient(normalized);

    const timer = this.retryTimers.get(normalized);
    if (timer) {
      clearTimeout(timer);
      this.retryTimers.delete(normalized);
    }

    const client = this.getClient(normalized);
    if (client) await client.destroy();

    this.clients.delete(normalized);
    this.sockets.delete(normalized);
    this.authStates.delete(normalized);
    this.connecting.delete(normalized);
    this.pairingCodes.delete(normalized);
    this.errors.delete(normalized);
    this.messageStores.delete(normalized);

    try {
      multiAccountService.setConnected(normalized, false);
      multiAccountService.clearPairingCode(normalized);
    } catch (_) {}

    console.log(`[Baileys] Disconnected ${normalized}; Baileys authentication files were preserved.`);
    return { success: true, message: 'WhatsApp account disconnected. Saved Baileys authentication was preserved.' };
  }

  async logoutAccount(phone) {
    const normalized = this.normalizeNumber(phone);
    const socket = this.getSocket(normalized);
    this.manualDisconnects.add(normalized);
    this.stopStatusMonitor(normalized);
    this.unregisterMediaClient(normalized);
    if (socket) {
      try {
        await socket.logout();
      } catch (error) {
        console.warn(`[Baileys] Logout request failed for ${normalized}:`, error?.message || error);
      }
    }
    this.clients.delete(normalized);
    this.sockets.delete(normalized);
    this.authStates.delete(normalized);
    this.connecting.delete(normalized);
    this.pairingCodes.delete(normalized);
    try {
      multiAccountService.setConnected(normalized, false);
      multiAccountService.clearPairingCode(normalized);
    } catch (_) {}
    return { success: true, message: 'WhatsApp logout requested. Authentication files were retained for manual review.' };
  }

  getConnectedAccounts() {
    return Array.from(this.clients.keys()).filter(phone => this.isConnected(phone));
  }

  getStats() {
    return {
      activeConnections: this.getConnectedAccounts().length,
      clients: this.clients.size,
      connecting: this.connecting.size,
      pairingCodes: this.pairingCodes.size,
      errors: this.errors.size,
      statusWorkers: Array.from(this.clients.keys()).filter(phone => statusEngine.isRunning(phone)).length,
      antiDeleteCaches: this.messageStores.size,
      transport: 'Baileys'
    };
  }

  getStatusEngine() {
    return statusEngine;
  }

  getMediaEngine() {
    return mediaEngine;
  }

  async disconnectAll() {
    const phones = Array.from(this.clients.keys());
    await Promise.all(phones.map(phone => this.disconnectAccount(phone)));
    return { success: true, disconnected: phones.length };
  }

  async shutdown() {
    statusEngine.stopAll();
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    await this.disconnectAll();
  }
}

module.exports = new MultiAccountWhatsAppService();
