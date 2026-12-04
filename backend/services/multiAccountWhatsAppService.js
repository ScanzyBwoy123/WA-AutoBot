'use strict';

const {
  Client,
  LocalAuth
} = require('whatsapp-web.js');

const fs = require('fs');
const path = require('path');
const os = require('os');

const multiAccountService =
  require('./multiAccountService');

const statusEngine =
  require('./statusEngine');

const mediaEngine =
  require('./mediaEngine');


class MultiAccountWhatsAppService {
  constructor() {
    /*
     * ============================================================
     * CLIENT STATE
     * ============================================================
     */

    // phone -> WhatsApp client
    this.clients = new Map();

    // phone -> currently connecting
    this.connecting = new Set();
    // Track intentional account disconnections
    this.manualDisconnects = new Set();

    // phone -> latest pairing code
    this.pairingCodes = new Map();

    // phone -> last error
    this.errors = new Map();

    /*
     * Anti-delete cache
     *
     * phone -> Map(messageId -> cached message)
     */
    this.messageStores = new Map();

    /*
     * Retry timers
     */
    this.retryTimers = new Map();

    /*
     * Maximum automatic retries
     */
    this.maxRetries = 5;

    /*
     * Command router cache
     *
     * The command router should NOT be deleted from
     * require.cache every time a WhatsApp message arrives.
     */
    this.commandRouter = null;

    /*
     * WhatsApp sessions
     */
    this.sessionsDir = path.join(
  process.env.WA_DATA_DIR || process.cwd(),
  '.wwebjs_multi_accounts'
);

    this.ensureSessionDirectory();

    console.log(
      '[MultiAccountWhatsApp] New architecture initialized'
    );
  }


  /*
   * ============================================================
   * BASIC HELPERS
   * ============================================================
   */

  normalizeNumber(number) {
    return String(number || '')
      .replace(/\D/g, '');
  }

  getSessionId(phone) {
    return `customer-${this.normalizeNumber(phone)}`;
  }

  ensureSessionDirectory() {
    try {
      fs.mkdirSync(
        this.sessionsDir,
        {
          recursive: true
        }
      );
    } catch (error) {
      console.error(
        '[MultiAccountWhatsApp] Session directory error:',
        error.message
      );
    }
  }

  getClient(phone) {
    return this.clients.get(
      this.normalizeNumber(phone)
    );
  }
    cleanupStaleChromiumProfileLock(phone) {
    const profileDir = path.join(
      this.sessionsDir,
      `session-${this.getSessionId(phone)}`
    );

    const lockPath = path.join(
      profileDir,
      'SingletonLock'
    );

    try {
      if (!fs.existsSync(profileDir)) return;

      const lockStat = fs.lstatSync(lockPath);

      if (!lockStat.isSymbolicLink()) return;

      const lockTarget = fs.readlinkSync(lockPath);
      const match = lockTarget.match(/^(.*)-(\d+)$/);

      if (!match) return;

      const lockHost = match[1];
      const lockPid = Number(match[2]);

      if (lockHost !== os.hostname()) {
        console.warn(
          '[MultiAccountWhatsApp] Profile lock belongs to another host; leaving it untouched:',
          lockHost
        );
        return;
      }

      try {
        process.kill(lockPid, 0);
        return;
      } catch (error) {
        if (error.code !== 'ESRCH') return;
      }

      const markers = [
        'SingletonLock',
        'SingletonCookie',
        'SingletonSocket'
      ];

      for (const marker of markers) {
        const markerPath = path.join(profileDir, marker);

        try {
          fs.unlinkSync(markerPath);
        } catch (error) {
          if (error.code !== 'ENOENT') {
            console.warn(
              '[MultiAccountWhatsApp] Could not remove Chromium marker:',
              marker,
              error.message
            );
          }
        }
      }

      console.log(
        '[MultiAccountWhatsApp] Removed stale Chromium lock markers for:',
        phone
      );
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn(
          '[MultiAccountWhatsApp] Profile lock check failed:',
          error.message
        );
      }
    }
  }

  isConnected(phone) {
    const client =
      this.getClient(phone);

    return Boolean(
      client &&
      client.info &&
      client.info.wid
    );
  }

  sleep(ms) {
    return new Promise(
      resolve =>
        setTimeout(resolve, ms)
    );
  }


  /*
   * ============================================================
   * CHROME / CHROMIUM
   * ============================================================
   */

  getChromePath() {
    const candidates = [
      process.env.CHROME_BIN,
      process.env.PUPPETEER_EXECUTABLE_PATH,
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser'
    ].filter(Boolean);

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) {
          console.log(
            `[MultiAccountWhatsApp] Chrome: ${candidate}`
          );

          return candidate;
        }
      } catch (_) {}
    }

    const roots = [
      process.env.PUPPETEER_CACHE_DIR,

      path.join(
        process.cwd(),
        '.cache'
      ),

      path.join(
        process.cwd(),
        '.puppeteer'
      ),

      '/opt/render/.cache/puppeteer',

      '/opt/render/project/src/.puppeteer'
    ].filter(Boolean);

    const search = dir => {
      try {
        if (!fs.existsSync(dir)) {
          return null;
        }

        const entries =
          fs.readdirSync(
            dir,
            {
              withFileTypes: true
            }
          );

        for (const entry of entries) {
          const full =
            path.join(
              dir,
              entry.name
            );

          if (
            entry.isFile() &&
            (
              entry.name === 'chrome' ||
              entry.name === 'chrome-headless-shell'
            )
          ) {
            try {
              fs.accessSync(
                full,
                fs.constants.X_OK
              );

              return full;
            } catch (_) {}
          }
        }

        for (const entry of entries) {
          if (!entry.isDirectory()) {
            continue;
          }

          const result =
            search(
              path.join(
                dir,
                entry.name
              )
            );

          if (result) {
            return result;
          }
        }
      } catch (_) {}

      return null;
    };

    for (const root of roots) {
      const found =
        search(root);

      if (found) {
        console.log(
          `[MultiAccountWhatsApp] Chrome: ${found}`
        );

        return found;
      }
    }

    /*
     * Allow Puppeteer to find its own browser.
     */
    console.log(
      '[MultiAccountWhatsApp] No system Chrome found. Using Puppeteer default.'
    );

    return undefined;
  }


  /*
   * ============================================================
   * COMMAND ROUTER
   * ============================================================
   *
   * IMPORTANT:
   * Do NOT delete require.cache here.
   *
   * The old implementation reloaded commands/index.js every
   * time a command was received. That can trigger circular
   * dependency problems because command files can themselves
   * reference the command router.
   */

  getCommandRouter() {
    /*
     * Return the already loaded router.
     */
    if (
      this.commandRouter &&
      typeof this.commandRouter.execute ===
        'function'
    ) {
      return this.commandRouter;
    }

    const candidates = [
      path.resolve(
        __dirname,
        '../commands/index.js'
      ),

      path.resolve(
        __dirname,
        '../../commands/index.js'
      ),

      path.resolve(
        process.cwd(),
        'commands/index.js'
      ),

      path.resolve(
        process.cwd(),
        'backend/commands/index.js'
      )
    ];

    for (const file of candidates) {
      try {
        if (!fs.existsSync(file)) {
          continue;
        }

        /*
         * IMPORTANT:
         * We intentionally DO NOT do:
         *
         * delete require.cache[require.resolve(file)];
         *
         * The router must remain cached and stable.
         */

        const router =
          require(file);

        if (
          router &&
          typeof router.execute ===
            'function'
        ) {
          this.commandRouter = router;

          console.log(
            `[Commands] Command router loaded: ${file}`
          );

          return this.commandRouter;
        }

        console.error(
          `[Commands] Invalid router export from ${file}.`
        );
      } catch (error) {
        console.error(
          `[Commands] Failed loading ${file}:`,
          error
        );
      }
    }

    console.error(
      '[Commands] No valid command router could be loaded.'
    );

    return null;
  }


  async safeReply(
    message,
    text
  ) {
    try {
      if (
        message &&
        typeof message.reply ===
          'function'
      ) {
        await message.reply(
          String(text)
        );

        return true;
      }
    } catch (error) {
      console.error(
        '[MultiAccountWhatsApp] Reply error:',
        error.message
      );
    }

    return false;
  }


  /*
   * ============================================================
   * COMMAND ENGINE
   * ============================================================
   */

  async handleCommand(
    message,
    phone
  ) {
    try {
      const body =
        String(
          message?.body || ''
        ).trim();

      if (
        !body ||
        !body.startsWith('.')
      ) {
        return;
      }

      const router =
        this.getCommandRouter();

      if (!router) {
        console.error(
          '[Commands] Command router not found.'
        );

        await this.safeReply(
          message,
          '❌ Command system is unavailable.'
        );

        return;
      }

      const client =
        this.getClient(phone);

      const context = {
        client,

        message,

        phone,

        from:
          message.from,

        chatId:
          message.from,

        service:
          this,

        multiAccountService,

        statusEngine,

        mediaEngine
      };

      console.log(
        `📥 COMMAND from ${phone}: ${body}`
      );

      const response =
  await router.execute(
    context,
    body
  );

      if (
        response !== undefined &&
        response !== null &&
        String(response).trim()
      ) {
        await this.safeReply(
          message,
          response
        );
      }

      console.log(
        `✅ Command completed for ${phone}: ${body}`
      );
    } catch (error) {
      console.error(
        `[Commands] Failed for ${phone}:`,
        error
      );

      await this.safeReply(
        message,
        `❌ Error: ${
          error.message ||
          'Unknown error'
        }`
      );
    }
  }


  /*
   * ============================================================
   * MESSAGE CACHE
   * ============================================================
   */

  getMessageStore(phone) {
    const normalized =
      this.normalizeNumber(phone);

    if (
      !this.messageStores.has(
        normalized
      )
    ) {
      this.messageStores.set(
        normalized,
        new Map()
      );
    }

    return this.messageStores.get(
      normalized
    );
  }


  async cacheMessage(
    phone,
    message
  ) {
    try {
      if (!message) {
        return;
      }

      if (
        message.from ===
          'status@broadcast' ||
        message.to ===
          'status@broadcast'
      ) {
        return;
      }

      const store =
        this.getMessageStore(
          phone
        );

      const id =
        message.id?._serialized ||
        message.id?.id;

      if (!id) {
        return;
      }

      let media = null;

      /*
       * Cache media for anti-delete.
       */
      if (
        message.hasMedia === true
      ) {
        try {
          media =
            await message.downloadMedia();
        } catch (error) {
          console.log(
            `[AntiDelete] Media cache failed for ${phone}:`,
            error.message
          );
        }
      }

      store.set(
        id,
        {
          id,

          body:
            message.body || '',

          from:
            message.from || '',

          to:
            message.to || '',

          author:
            message.author || '',

          type:
            message.type || '',

          hasMedia:
            message.hasMedia === true,

          media,

          timestamp:
            message.timestamp ||
            Date.now(),

          cachedAt:
            Date.now()
        }
      );

      /*
       * Keep cache below 2000 messages.
       */
      while (
        store.size > 2000
      ) {
        const oldest =
          store.keys()
            .next()
            .value;

        if (!oldest) {
          break;
        }

        store.delete(
          oldest
        );
      }
    } catch (error) {
      console.error(
        `[AntiDelete] Cache error for ${phone}:`,
        error.message
      );
    }
  }


  /*
   * ============================================================
   * ANTI DELETE
   * ============================================================
   */

  async handleMessageRevoke(
    phone,
    message,
    revokedMessage
  ) {
    try {
      const account =
        multiAccountService.getAccount(
          phone
        );

      if (
        !account ||
        account.antiDelete !== true
      ) {
        return;
      }

      const store =
        this.getMessageStore(
          phone
        );

      const id =
        revokedMessage?.id?._serialized ||
        message?.id?._serialized ||
        message?.protocolMessageKey?._serialized;

      let cached =
        id
          ? store.get(id)
          : null;

      /*
       * whatsapp-web.js may provide the
       * revoked message as the second argument.
       */
      if (
        revokedMessage &&
        !cached
      ) {
        cached = {
          id,

          body:
            revokedMessage.body || '',

          from:
            revokedMessage.from || '',

          to:
            revokedMessage.to || '',

          author:
            revokedMessage.author || '',

          type:
            revokedMessage.type || '',

          hasMedia:
            revokedMessage.hasMedia === true,

          media: null,

          timestamp:
            revokedMessage.timestamp ||
            Date.now(),

          cachedAt:
            Date.now()
        };

        if (
          revokedMessage.hasMedia === true
        ) {
          try {
            cached.media =
              await revokedMessage.downloadMedia();
          } catch (_) {}
        }
      }

      if (!cached) {
        console.log(
          `[AntiDelete] Original message unavailable for ${phone}`
        );

        return;
      }

      const ownerJid =
        this.getOwnerJid(
          phone
        );

      if (!ownerJid) {
        console.log(
          `[AntiDelete] Owner JID unavailable for ${phone}`
        );

        return;
      }

      const sender =
        cached.author ||
        cached.from ||
        'unknown';

      const senderNumber =
        String(sender)
          .split('@')[0];

      const text =
        `🛡️ *ANTI-DELETE*\n\n` +
        `👤 *Sender:* @${senderNumber}\n` +
        `💬 *Message:* ${
          cached.body ||
          '[Media / No text]'
        }`;

      const client =
        this.getClient(
          phone
        );

      if (!client) {
        return;
      }

      if (cached.media) {
        await client.sendMessage(
          ownerJid,
          cached.media,
          {
            caption: text,

            mentions:
              sender &&
              sender.includes('@')
                ? [sender]
                : []
          }
        );
      } else {
        await client.sendMessage(
          ownerJid,
          text,
          {
            mentions:
              sender &&
              sender.includes('@')
                ? [sender]
                : []
          }
        );
      }

      console.log(
        `🛡️ Anti-delete recovered message for ${phone}`
      );

      if (id) {
        store.delete(id);
      }
    } catch (error) {
      console.error(
        `[AntiDelete] Failed for ${phone}:`,
        error.message
      );
    }
  }


  /*
   * ============================================================
   * OWNER JID
   * ============================================================
   */

  getOwnerJid(phone) {
    const normalized =
      this.normalizeNumber(phone);

    const account =
      multiAccountService.getAccount(
        normalized
      );

    if (
      account &&
      account.ownerJid
    ) {
      return account.ownerJid;
    }

    const client =
      this.getClient(
        normalized
      );

    if (
      client &&
      client.info &&
      client.info.wid
    ) {
      return client.info.wid._serialized;
    }

    return null;
  }


  /*
   * ============================================================
   * STATUS CONFIGURATION
   * ============================================================
   */

  getStatusConfig(phone) {
    const account =
      multiAccountService.getAccount(
        this.normalizeNumber(phone)
      );

    return {
      autoView:
        account?.autoViewStatus === true ||
        account?.statusView === true,

      autoLike:
        account?.autoLike === true,

      emoji:
        account?.statusReactionEmoji ||
        account?.reactionEmoji ||
        '❤️'
    };
  }


  /*
   * ============================================================
   * STATUS ENGINE
   * ============================================================
   */

  startStatusMonitor(phone) {
    const normalized =
      this.normalizeNumber(phone);

    const client =
      this.getClient(normalized);

    if (!client) {
      console.log(
        `[StatusEngine] No WhatsApp client for ${normalized}.`
      );

      return false;
    }

    const config =
      this.getStatusConfig(
        normalized
      );

    if (
      !config.autoView &&
      !config.autoLike
    ) {
      try {
        statusEngine.stop(
          normalized
        );
      } catch (_) {}

      return false;
    }

    try {
      return statusEngine.start(
        normalized,
        client,
        config
      );
    } catch (error) {
      console.error(
        `[StatusEngine] Failed to start for ${normalized}:`,
        error.message
      );

      return false;
    }
  }


  stopStatusMonitor(phone) {
    const normalized =
      this.normalizeNumber(phone);

    try {
      return statusEngine.stop(
        normalized
      );
    } catch (error) {
      console.error(
        `[StatusEngine] Stop failed for ${normalized}:`,
        error.message
      );

      return false;
    }
  }


  getStatusAutomation(phone) {
    const normalized =
      this.normalizeNumber(phone);

    try {
      return statusEngine.getStatus(
        normalized
      );
    } catch (_) {
      return {
        running: false,
        autoView: false,
        autoLike: false,
        emoji: '❤️'
      };
    }
  }


  /*
   * ============================================================
   * MEDIA ENGINE
   * ============================================================
   */

  registerMediaClient(
    phone,
    client
  ) {
    try {
      return mediaEngine.registerClient(
        phone,
        client
      );
    } catch (error) {
      console.error(
        `[MediaEngine] Registration failed for ${phone}:`,
        error.message
      );

      return false;
    }
  }


  unregisterMediaClient(phone) {
    try {
      return mediaEngine.unregisterClient(
        phone
      );
    } catch (error) {
      console.error(
        `[MediaEngine] Unregistration failed for ${phone}:`,
        error.message
      );

      return false;
    }
  }


  /*
   * ============================================================
   * EVENTS
   * ============================================================
   */

  setupEvents(
    phone,
    client
  ) {

    /*
     * ----------------------------------------------------------
     * COMMANDS
     * ----------------------------------------------------------
     *
     * Commands from the linked account itself.
     */

    client.on(
      'message_create',
      async message => {
        try {
          if (
            message?.fromMe !== true
          ) {
            return;
          }

          const body =
            String(
              message.body || ''
            ).trim();

          if (
            !body.startsWith('.')
          ) {
            return;
          }

          if (
            message.from ===
              'status@broadcast' ||
            message.to ===
              'status@broadcast'
          ) {
            return;
          }

          const account =
            multiAccountService.getAccount(
              phone
            );

          const accountStatus =
            multiAccountService.checkAccount(
              phone
            );

          if (
            !account ||
            !accountStatus ||
            accountStatus.active !== true
          ) {
            return;
          }

          await this.handleCommand(
            message,
            phone
          );
        } catch (error) {
          console.error(
            `[Commands] message_create error for ${phone}:`,
            error.message
          );
        }
      }
    );


    /*
     * ----------------------------------------------------------
     * NORMAL MESSAGES / ANTI DELETE CACHE
     * ----------------------------------------------------------
     */

    client.on(
      'message',
      async message => {
        try {
          if (
            message?.from ===
              'status@broadcast' ||
            message?.to ===
              'status@broadcast'
          ) {
            return;
          }
      // Admin Protection
      try {
        const adminProtection = require('./adminProtection');

        const account = multiAccountService.getAccount(phone);

        const ownerJid =
          account?.ownerJid ||
          this.getOwnerJid(phone);

        const protectionResult =
          await adminProtection.handle({
            client,
            message,
            phone,
            ownerJid,
            enabled: true,
            autoBlock: true
          });

        if (protectionResult.handled) {
          return;
        }
      } catch (error) {
        console.error(
          `[AdminProtection] Handler error for ${phone}:`,
          error.message
        );
      }
          await this.cacheMessage(
            phone,
            message
          );
        } catch (error) {
          console.error(
            `[Messages] Handler error for ${phone}:`,
            error.message
          );
        }
      }
    );


    /*
     * ----------------------------------------------------------
     * VIEW-ONCE MEDIA
     * ----------------------------------------------------------
     *
     * IMPORTANT:
     * Only call MediaEngine when the message
     * is actually detected as view-once.
     */

    client.on(
      'message',
      async message => {
        try {
          const account =
            multiAccountService.getAccount(
              phone
            );

          if (!account) {
            return;
          }

          /*
           * MediaEngine provides the authoritative
           * view-once detector.
           */
          if (
            typeof mediaEngine.isViewOnce !==
              'function'
          ) {
            return;
          }

          const isViewOnce =
            mediaEngine.isViewOnce(
              message
            );

          if (!isViewOnce) {
            return;
          }

          const ownerJid =
            this.getOwnerJid(
              phone
            );

          if (!ownerJid) {
            return;
          }

          await mediaEngine.handleViewOnce(
            phone,
            message,
            ownerJid
          );
        } catch (error) {
          console.error(
            `[MediaEngine] Message processing failed for ${phone}:`,
            error.message
          );
        }
      }
    );


    /*
     * ----------------------------------------------------------
     * ANTI DELETE
     * ----------------------------------------------------------
     */

    client.on(
      'message_revoke_everyone',
      async (
        message,
        revokedMessage
      ) => {
        try {
          await this.handleMessageRevoke(
            phone,
            message,
            revokedMessage
          );
        } catch (error) {
          console.error(
            `[AntiDelete] Event failed for ${phone}:`,
            error.message
          );
        }
      }
    );


    /*
     * ----------------------------------------------------------
     * QR
     * ----------------------------------------------------------
     */

    client.on(
      'qr',
      () => {
        console.log(
          `ℹ️ QR received for ${phone}.`
        );
      }
    );


    /*
     * ----------------------------------------------------------
     * PAIRING CODE
     * ----------------------------------------------------------
     */

    client.on(
      'code',
      code => {
        if (!code) {
          return;
        }

        const pairingCode =
          String(code);

        this.pairingCodes.set(
          phone,
          pairingCode
        );

        try {
          multiAccountService.setPairingCode(
            phone,
            pairingCode
          );
        } catch (_) {}

        console.log(
          `🔑 PAIRING CODE FOR ${phone}: ${pairingCode}`
        );
      }
    );


    /*
     * ----------------------------------------------------------
     * AUTHENTICATED
     * ----------------------------------------------------------
     */

    client.on(
      'authenticated',
      () => {
        console.log(
          `🔐 Customer authenticated: ${phone}`
        );

        this.connecting.delete(
          phone
        );
      }
    );


    /*
     * ----------------------------------------------------------
     * READY
     * ----------------------------------------------------------
     */

    client.on(
      'ready',
      () => {
        console.log(
          `✅ Customer WhatsApp READY: ${phone}`
        );

        this.connecting.delete(
          phone
        );

        this.errors.delete(
          phone
        );

        this.pairingCodes.delete(
          phone
        );

        try {
          multiAccountService.clearPairingCode(
            phone
          );

          multiAccountService.setConnected(
            phone,
            true
          );
        } catch (_) {}

        /*
         * Register MediaEngine.
         */
        this.registerMediaClient(
          phone,
          client
        );

        /*
         * Start StatusEngine.
         */
        this.startStatusMonitor(
          phone
        );
      }
    );


    /*
     * ----------------------------------------------------------
     * AUTH FAILURE
     * ----------------------------------------------------------
     */

    client.on(
      'auth_failure',
      error => {
        console.error(
          `❌ Authentication failure for ${phone}:`,
          error
        );

        this.connecting.delete(
          phone
        );

        this.errors.set(
          phone,
          String(error)
        );

        this.stopStatusMonitor(
          phone
        );

        this.unregisterMediaClient(
          phone
        );

        try {
          multiAccountService.setConnected(
            phone,
            false
          );
        } catch (_) {}
      }
    );


    /*
     * ----------------------------------------------------------
     * DISCONNECTED
     * ----------------------------------------------------------
     */

    client.on('disconnected', reason => {
  const normalized =
    this.normalizeNumber(phone);

  console.log(
    `📴 Customer WhatsApp disconnected: ${normalized}`,
    reason
  );

  this.connecting.delete(normalized);
  this.pairingCodes.delete(normalized);

  this.errors.set(
    normalized,
    String(reason || 'Disconnected')
  );

  this.stopStatusMonitor(
    normalized
  );

  this.unregisterMediaClient(
    normalized
  );

  try {
    multiAccountService.setConnected(
      normalized,
      false
    );

    multiAccountService.clearPairingCode(
      normalized
    );
  } catch (_) {}

  this.clients.delete(
    normalized
  );
  if (this.manualDisconnects.has(normalized)) {
  console.log(
    `[MultiAccountWhatsApp] Manual disconnect detected for ${normalized}. Reconnect cancelled.`
  );

  this.manualDisconnects.delete(normalized);
  return;
}
  /*
   * ============================================================
   * AUTOMATIC RECONNECT
   * ============================================================
   *
   * WhatsApp can disconnect the linked session temporarily.
   * Keep the account alive and automatically try to reconnect.
   *
   * We reuse startAccount() so the existing pairing/session
   * architecture remains unchanged.
   */

  if (
    this.retryTimers.has(normalized)
  ) {
    console.log(
      `[MultiAccountWhatsApp] Reconnect already scheduled for ${normalized}`
    );

    return;
  }

  const account =
    multiAccountService.getAccount(
      normalized
    );

  if (!account) {
    console.log(
      `[MultiAccountWhatsApp] No account found for ${normalized}; reconnect cancelled.`
    );

    return;
  }

  if (
    typeof this.retryAttempts ===
    'undefined'
  ) {
    this.retryAttempts = new Map();
  }

  const attempts =
    this.retryAttempts.get(
      normalized
    ) || 0;

  if (
    attempts >= this.maxRetries
  ) {
    console.log(
      `[MultiAccountWhatsApp] Maximum reconnect attempts reached for ${normalized}`
    );

    return;
  }

  const nextAttempt =
    attempts + 1;

  this.retryAttempts.set(
    normalized,
    nextAttempt
  );

  const delay =
    Math.min(
      30000 * nextAttempt,
      120000
    );

  console.log(
    `[MultiAccountWhatsApp] Reconnecting ${normalized} in ${Math.round(delay / 1000)} seconds (attempt ${nextAttempt}/${this.maxRetries})`
  );

  const timer =
    setTimeout(
      async () => {
        this.retryTimers.delete(
          normalized
        );

        try {
          const currentAccount =
            multiAccountService.getAccount(
              normalized
            );

          if (!currentAccount) {
            console.log(
              `[MultiAccountWhatsApp] Account ${normalized} no longer exists.`
            );

            this.retryAttempts.delete(
              normalized
            );

            return;
          }

          const access =
            multiAccountService.getAccountAccess(
              normalized
            );

           if (
  !access ||
  access.allowed !== true
) {
            console.log(
              `[MultiAccountWhatsApp] Account ${normalized} is not active. Reconnect cancelled.`
            );

            this.retryAttempts.delete(
              normalized
            );

            return;
          }

          console.log(
            `🔄 [MultiAccountWhatsApp] Attempting automatic reconnect for ${normalized}...`
          );

          await this.startAccount(
            normalized
          );

          /*
           * startAccount() succeeded.
           * The ready event will start StatusEngine again.
           */
          this.retryAttempts.delete(
            normalized
          );

          console.log(
            `✅ [MultiAccountWhatsApp] Automatic reconnect successful for ${normalized}`
          );
        } catch (error) {
          console.error(
            `❌ [MultiAccountWhatsApp] Automatic reconnect failed for ${normalized}:`,
            error.message
          );

          /*
           * Give the next disconnect/retry cycle a chance.
           */
        }
      },
      delay
    );

  this.retryTimers.set(
    normalized,
    timer
  );
});


    /*
     * ----------------------------------------------------------
     * STATE
     * ----------------------------------------------------------
     */

    client.on(
      'change_state',
      state => {
        console.log(
          `📡 WhatsApp state for ${phone}: ${state}`
        );
      }
    );
  }


  /*
   * ============================================================
   * PAIRING
   * ============================================================
   */

  async requestPairingCode(
    phone,
    attempts = 3
  ) {
    const normalized =
      this.normalizeNumber(phone);

    const client =
      this.getClient(normalized);

    if (!client) {
      throw new Error(
        'WhatsApp client has not been created yet.'
      );
    }

    if (
      this.isConnected(normalized)
    ) {
      return {
        success: true,
        connected: true,
        pairingCode: null
      };
    }

    let lastError = null;

    for (
      let attempt = 1;
      attempt <= attempts;
      attempt++
    ) {
      try {
        console.log(
          `🔑 Requesting pairing code for ${normalized} (${attempt}/${attempts})`
        );

        await this.waitForPairingReady(
          client,
          30000
        );

        const code =
          await client.requestPairingCode(
            normalized,
            true,
            180000
          );

        if (code) {
          const pairingCode =
            String(code);

          this.pairingCodes.set(
            normalized,
            pairingCode
          );

          try {
            multiAccountService.setPairingCode(
              normalized,
              pairingCode
            );
          } catch (_) {}

          console.log(
            `🔑 PAIRING CODE FOR ${normalized}: ${pairingCode}`
          );

          return {
            success: true,
            connected: false,
            pairingCode
          };
        }

        throw new Error(
          'WhatsApp returned an empty pairing code.'
        );
      } catch (error) {
        lastError = error;

        console.error(
          `❌ Pairing attempt ${attempt} failed for ${normalized}:`,
          error.message
        );

        if (
          attempt < attempts
        ) {
          await this.sleep(
            3000
          );
        }
      }
    }

    throw (
      lastError ||
      new Error(
        'Unable to generate pairing code.'
      )
    );
  }


  /*
   * ============================================================
   * WAIT FOR WHATSAPP WEB
   * ============================================================
   */

  async waitForPairingReady(
  client,
  timeoutMs = 30000
) {
  const start =
    Date.now();

  while (
    Date.now() - start <
    timeoutMs
  ) {
    try {
      /*
       * The Puppeteer page exists and is still open.
       * That is enough for whatsapp-web.js to continue
       * its own pairing initialization.
       */
      if (
        client.pupPage &&
        !client.pupPage.isClosed()
      ) {
        return true;
      }
    } catch (_) {}

    /*
     * If WhatsApp has already authenticated,
     * pairing is obviously no longer required.
     */
    try {
      if (
        client.info &&
        client.info.wid
      ) {
        return true;
      }
    } catch (_) {}

    await this.sleep(500);
  }

  throw new Error(
    'WhatsApp Web did not initialize within 30 seconds.'
  );
}

  /*
   * ============================================================
   * START ACCOUNT
   * ============================================================
   */

  async startAccount(phone) {
    const normalized =
      this.normalizeNumber(phone);

    if (!normalized) {
      throw new Error(
        'Phone number is required.'
      );
    }

    const account =
      multiAccountService.getAccount(
        normalized
      );

    if (!account) {
      throw new Error(
        'Account has not been registered.'
      );
    }

    const accountStatus =
      multiAccountService.checkAccount(
        normalized
      );

    if (
      !accountStatus ||
      accountStatus.active !== true
    ) {
      throw new Error(
        'Your trial or subscription is not active.'
      );
    }


    /*
     * Already connected.
     */

    const existing =
      this.getClient(normalized);

    if (
      existing &&
      this.isConnected(normalized)
    ) {
      return {
        success: true,
        connected: true,
        pairingCode: null,
        message:
          'WhatsApp account is already connected.'
      };
    }


    /*
     * Already connecting.
     */

    if (
      this.connecting.has(normalized)
    ) {
      const current =
        this.getPairingCode(
          normalized
        );

      return {
        success: true,

        connecting: true,

        connected: false,

        pairingCode:
          current.pairingCode,

        message:
          current.pairingCode
            ? 'Pairing code is ready.'
            : 'WhatsApp is connecting. Please wait for the pairing code.'
      };
    }


    this.connecting.add(
      normalized
    );

    this.errors.delete(
      normalized
    );


    /*
     * Destroy stale client.
     */

    if (existing) {
      this.stopStatusMonitor(
        normalized
      );

      this.unregisterMediaClient(
        normalized
      );

      try {
        await existing.destroy();
      } catch (error) {
        console.log(
          `[MultiAccountWhatsApp] Could not destroy stale client for ${normalized}:`,
          error.message
        );
      }

      this.clients.delete(
        normalized
      );
    }


    try {
            this.cleanupStaleChromiumProfileLock(normalized);
      const chromePath =
        this.getChromePath();

      console.log(
        `🚀 Starting WhatsApp account ${normalized}`
      );

      console.log(
        `🌐 Chrome executable: ${
          chromePath ||
          'Puppeteer default'
        }`
      );


      const puppeteerConfig = {
        headless: true,

                args: [
          '--headless=new',
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run',
          '--no-zygote',
          '--disable-extensions',
          '--disable-background-networking',
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-breakpad',
          '--disable-component-extensions-with-background-pages',
          '--disable-hang-monitor',
          '--disable-ipc-flooding-protection',
          '--disable-popup-blocking',
          '--disable-renderer-backgrounding',
          '--disable-sync',
          '--metrics-recording-only',
          '--mute-audio'
        ],

        timeout: 120000
      };

      /*
       * Only set executablePath when a real
       * executable was found.
       */
      if (chromePath) {
        puppeteerConfig.executablePath =
          chromePath;
      }


      const client =
        new Client({
          authStrategy:
            new LocalAuth({
              clientId:
                this.getSessionId(
                  normalized
                ),

              dataPath:
                this.sessionsDir
            }),

          puppeteer:
            puppeteerConfig,

          qrMaxRetries: 5,

          takeoverOnConflict: true,

          takeoverTimeoutMs: 60000
        });


      /*
       * Store before initialize.
       */

      this.clients.set(
        normalized,
        client
      );


      /*
       * Register MediaEngine.
       */

      this.registerMediaClient(
        normalized,
        client
      );


      /*
       * Attach listeners BEFORE initialize.
       */

      this.setupEvents(
        normalized,
        client
      );


      console.log(
        `🌐 Initializing WhatsApp Web for ${normalized}...`
      );

      await client.initialize();

      console.log(
        `✅ WhatsApp Web initialization started for ${normalized}`
      );


      /*
       * Generate pairing code.
       */

      if (
        !this.isConnected(
          normalized
        )
      ) {
        try {
          await this.requestPairingCode(
            normalized,
            3
          );
        } catch (error) {
          console.error(
            `❌ Could not generate pairing code for ${normalized}:`,
            error.message
          );

          this.errors.set(
            normalized,
            error.message
          );
        }
      }


      const pairing =
        this.getPairingCode(
          normalized
        );


      return {
        success: true,

        connected:
          this.isConnected(
            normalized
          ),

        connecting: true,

        pairingCode:
          pairing.pairingCode,

        message:
          pairing.pairingCode
            ? 'Pairing code generated. Enter it in WhatsApp.'
            : 'WhatsApp initialization started. Waiting for pairing code.'
      };

    } catch (error) {
      console.error(
        `[MultiAccountWhatsApp] Start failed for ${normalized}:`,
        error
      );

      this.connecting.delete(
        normalized
      );

      this.errors.set(
        normalized,
        error.message ||
        'Unable to start WhatsApp.'
      );

      this.stopStatusMonitor(
        normalized
      );

      this.unregisterMediaClient(
        normalized
      );

      try {
        multiAccountService.setConnected(
          normalized,
          false
        );
      } catch (_) {}

      const client =
        this.clients.get(
          normalized
        );

      if (client) {
        try {
          await client.destroy();
        } catch (destroyError) {
          console.error(
            `[MultiAccountWhatsApp] Cleanup failed for ${normalized}:`,
            destroyError.message
          );
        }
      }

      this.clients.delete(
        normalized
      );

      throw error;
    }
  }


  /*
   * ============================================================
   * PAIRING CODE
   * ============================================================
   */

  getPairingCode(phone) {
    const normalized =
      this.normalizeNumber(phone);

    const code =
      this.pairingCodes.get(
        normalized
      ) || null;

    return {
      available:
        Boolean(code),

      pairingCode:
        code
    };
  }


  /*
   * ============================================================
   * STATUS
   * ============================================================
   */

  getStatus(phone) {
    const normalized =
      this.normalizeNumber(phone);

    const pairing =
      this.getPairingCode(
        normalized
      );

    const automation =
      this.getStatusAutomation(
        normalized
      );

    let status =
      'Disconnected';

    if (
      this.isConnected(
        normalized
      )
    ) {
      status = 'Connected';
    } else if (
      this.connecting.has(
        normalized
      )
    ) {
      status = 'Connecting';
    }

    return {
      connected:
        status === 'Connected',

      connecting:
        status === 'Connecting',

      status,

      pairingCodeAvailable:
        pairing.available,

      pairingCode:
        pairing.pairingCode,

      error:
        this.errors.get(
          normalized
        ) || null,

      statusWorker:
        automation.running,

      autoView:
        automation.autoView,

      autoLike:
        automation.autoLike,

      reactionEmoji:
        automation.emoji
    };
  }


  /*
   * ============================================================
   * DISCONNECT
   * ============================================================
   */

  async disconnectAccount(phone) {
    const normalized =
      this.normalizeNumber(phone);
      this.manualDisconnects.add(normalized);
    this.stopStatusMonitor(
      normalized
    );

    this.unregisterMediaClient(
      normalized
    );

    const retryTimer =
      this.retryTimers.get(
        normalized
      );

    if (retryTimer) {
      clearTimeout(
        retryTimer
      );

      this.retryTimers.delete(
        normalized
      );
    }

    const client =
      this.getClient(
        normalized
      );

    if (client) {
      try {
        await client.destroy();
      } catch (error) {
        console.error(
          `[MultiAccountWhatsApp] Destroy error for ${normalized}:`,
          error.message
        );
      }
    }

    this.clients.delete(
      normalized
    );

    this.connecting.delete(
      normalized
    );

    this.pairingCodes.delete(
      normalized
    );

    this.errors.delete(
      normalized
    );

    this.messageStores.delete(
      normalized
    );

    try {
      multiAccountService.setConnected(
        normalized,
        false
      );

      multiAccountService.clearPairingCode(
        normalized
      );
    } catch (_) {}

    return {
      success: true,

      message:
        'WhatsApp account disconnected.'
    };
  }


  /*
   * ============================================================
   * CONNECTED ACCOUNTS
   * ============================================================
   */

  getConnectedAccounts() {
    return Array.from(
      this.clients.entries()
    )
      .filter(
        ([phone]) =>
          this.isConnected(phone)
      )
      .map(
        ([phone]) =>
          phone
      );
  }


  /*
   * ============================================================
   * STATISTICS
   * ============================================================
   */

  getStats() {
    return {
      activeConnections:
        this.getConnectedAccounts()
          .length,

      clients:
        this.clients.size,

      connecting:
        this.connecting.size,

      pairingCodes:
        this.pairingCodes.size,

      errors:
        this.errors.size,

      statusWorkers:
        this.getConnectedAccounts()
          .filter(
            phone =>
              typeof statusEngine.isRunning ===
                'function' &&
              statusEngine.isRunning(
                phone
              )
          )
          .length,

      antiDeleteCaches:
        this.messageStores.size
    };
  }


  /*
   * ============================================================
   * ENGINE ACCESS
   * ============================================================
   */

  getStatusEngine() {
    return statusEngine;
  }

  getMediaEngine() {
    return mediaEngine;
  }
}


module.exports =
  new MultiAccountWhatsAppService();
