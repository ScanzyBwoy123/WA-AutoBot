'use strict';

const { EventEmitter } = require('node:events');
const pino = require('pino');

const MEDIA_TYPES = new Set([
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage'
]);

function getMessageContent(rawMessage, normalizeMessageContent) {
  const normalized = typeof normalizeMessageContent === 'function'
    ? normalizeMessageContent(rawMessage)
    : rawMessage;
  return normalized || rawMessage || {};
}

function getMessageType(content) {
  return Object.keys(content || {}).find(
    key => key !== 'messageContextInfo' && key !== 'senderKeyDistributionMessage'
  ) || '';
}

function getMessageText(content) {
  return content?.conversation ||
    content?.extendedTextMessage?.text ||
    content?.imageMessage?.caption ||
    content?.videoMessage?.caption ||
    content?.documentMessage?.caption ||
    content?.buttonsResponseMessage?.selectedButtonId ||
    content?.listResponseMessage?.title ||
    content?.templateButtonReplyMessage?.selectedId ||
    '';
}

function containsViewOnceWrapper(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (
      key === 'viewOnceMessage' ||
      key === 'viewOnceMessageV2' ||
      key === 'viewOnceMessageV2Extension'
    ) return true;
    if (containsViewOnceWrapper(child, seen)) return true;
  }
  return false;
}

function toWhatsAppJid(value) {
  const input = String(value || '').trim();
  if (!input) return '';
  if (input.includes('@')) {
    return input.replace(/@c\.us$/i, '@s.whatsapp.net');
  }
  return input.replace(/\D/g, '') + '@s.whatsapp.net';
}

class BaileysClientAdapter extends EventEmitter {
  constructor(socket, baileys) {
    super();
    this.socket = socket;
    this.baileys = baileys;
    this.logger = pino({ level: 'silent' });
    this.info = { wid: null };
    this.statusMessages = [];
    // IDs sent by this bot are remembered so append events cannot be mistaken
    // for fresh owner-authored self-chat prompts.
    this.botGeneratedMessageIds = new Set();
    // Keep a bounded cache of original messages so quoted media downloads retain
    // the complete Baileys media keys, directPath, URL, and encryption metadata.
    this.recentMessages = new Map();
  }

  setInfo(user) {
    const jid = user?.id || '';
    const userNumber = jid.split('@')[0].split(':')[0];
    const canonicalJid = userNumber ? `${userNumber}@s.whatsapp.net` : jid;
    this.info.wid = canonicalJid
      ? { _serialized: canonicalJid, user: userNumber }
      : null;
  }

  isConnected() {
    return Boolean(this.socket?.user?.id);
  }

  getStatusMessages() {
    return [...this.statusMessages];
  }

  wrapMessage(raw) {
    if (!raw?.key || !raw?.message) return null;

    const messageCacheKey = raw.key.id ? `${raw.key.remoteJid || ''}:${raw.key.id}` : '';
    if (messageCacheKey) {
      this.recentMessages.set(messageCacheKey, raw);
      while (this.recentMessages.size > 500) {
        const oldest = this.recentMessages.keys().next().value;
        if (!oldest) break;
        this.recentMessages.delete(oldest);
      }
    }

    const normalize = this.baileys.normalizeMessageContent;
    const content = getMessageContent(raw.message, normalize);
    const type = getMessageType(content);
    const remoteJid = raw.key.remoteJid || '';
    const participant = raw.key.participant || raw.key.participantPn || raw.key.participantAlt || '';
    const fromMe = raw.key.fromMe === true;
    const viewOnce = Boolean(
      raw.message?.viewOnceMessage ||
      raw.message?.viewOnceMessageV2 ||
      raw.message?.viewOnceMessageV2Extension
    );
    const hasMedia = !viewOnce && MEDIA_TYPES.has(type);
    const id = raw.key.id || '';
    const serialized = [
      fromMe ? 'true' : 'false',
      remoteJid,
      id,
      participant
    ].filter(Boolean).join('_');

    const wrapped = {
      raw,
      key: raw.key,
      from: remoteJid,
      to: fromMe ? remoteJid : (this.socket.user?.id || ''),
      author: participant || remoteJid,
      chatId: remoteJid,
      fromMe,
      body: String(getMessageText(content) || ''),
      type: type.replace(/Message$/, '').toLowerCase(),
      timestamp: Number(raw.messageTimestamp || 0),
      hasMedia,
      isViewOnce: viewOnce,
      mediaType: type.replace(/Message$/, '').toLowerCase(),
      isStatus: remoteJid === 'status@broadcast',
      id: {
        id,
        remote: remoteJid,
        participant,
        _serialized: serialized
      },
      _data: {
        id: { id, remote: remoteJid, participant, _serialized: serialized },
        from: remoteJid,
        to: fromMe ? remoteJid : (this.socket.user?.id || ''),
        author: participant || remoteJid,
        isStatus: remoteJid === 'status@broadcast'
      },
      rawData: raw.message
    };

    wrapped.reply = async text => this.sendMessage(
      remoteJid,
      { text: String(text ?? '') },
      { quoted: raw }
    );

    wrapped.react = async emoji => {
      const reactionText = String(emoji || '').trim();
      if (!reactionText) throw new Error('A reaction emoji is required.');

      if (remoteJid === 'status@broadcast') {
        const statusParticipant =
          raw.key.participant ||
          raw.key.participantPn ||
          raw.key.participantAlt ||
          '';
        if (!raw.key.id || !statusParticipant) {
          throw new Error(
            `Status reaction requires status ID and owner participant (id=${Boolean(raw.key.id)}, participant=${Boolean(statusParticipant)}).`
          );
        }

        // Preserve Baileys' complete status key. Some WhatsApp accounts use
        // PN/LID alternate participant fields that must not be discarded.
        const statusKey = {
          ...raw.key,
          remoteJid: 'status@broadcast',
          participant: raw.key.participant || statusParticipant,
          fromMe: false
        };
        return this.socket.sendMessage(
          'status@broadcast',
          { react: { text: reactionText, key: statusKey } },
          { statusJidList: [statusParticipant] }
        );
      }

      return this.socket.sendMessage(
        remoteJid,
        { react: { text: reactionText, key: raw.key } }
      );
    };

    wrapped.getChat = async () => ({
      sendSeen: async () => this.readMessages([raw.key])
    });

    wrapped.downloadQuotedMedia = async () => {
      const messageType = getMessageType(content);
      const contextInfo = content?.[messageType]?.contextInfo ||
        content?.extendedTextMessage?.contextInfo ||
        content?.imageMessage?.contextInfo ||
        content?.videoMessage?.contextInfo;
      const quotedMessage = contextInfo?.quotedMessage;
      if (!quotedMessage || typeof quotedMessage !== 'object') {
        throw new Error('Reply to an ordinary photo, video, audio, or document with .vv.');
      }
      if (containsViewOnceWrapper(quotedMessage)) {
        throw new Error('View-once media is protected and cannot be downloaded or forwarded.');
      }

      const quotedId = contextInfo.stanzaId || '';
      const cachedQuotedRaw = quotedId
        ? this.recentMessages.get(`${remoteJid}:${quotedId}`)
        : null;
      const quotedRaw = cachedQuotedRaw || {
        key: {
          remoteJid,
          id: quotedId,
          participant: contextInfo.participant || raw.key.participant || undefined,
          fromMe: false
        },
        message: quotedMessage
      };
      if (containsViewOnceWrapper(quotedRaw.message)) {
        throw new Error('View-once media is protected and cannot be downloaded or forwarded.');
      }

      const quotedContent = getMessageContent(quotedRaw.message, normalize);
      const quotedType = getMessageType(quotedContent);
      if (!new Set(['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage']).has(quotedType)) {
        throw new Error('The quoted message does not contain a supported ordinary photo, video, audio, or document.');
      }
      if (typeof this.baileys.downloadMediaMessage !== 'function') {
        throw new Error('WhatsApp media download is unavailable.');
      }
      const buffer = await this.baileys.downloadMediaMessage(
        quotedRaw,
        'buffer',
        {},
        {
          logger: this.logger,
          reuploadRequest: this.socket.updateMediaMessage
        }
      );
      if (!buffer) throw new Error('WhatsApp did not return the quoted media.');

      const mediaContent = quotedContent[quotedType] || {};
      return {
        mimetype: mediaContent.mimetype || 'application/octet-stream',
        data: Buffer.from(buffer).toString('base64'),
        filename: mediaContent.fileName || `wa-autobot-quoted-${contextInfo.stanzaId || Date.now()}`,
        ...(mediaContent.caption ? { caption: mediaContent.caption } : {})
      };
    };

    wrapped.downloadMedia = async () => {
      if (!hasMedia || typeof this.baileys.downloadMediaMessage !== 'function') {
        return null;
      }
      const buffer = await this.baileys.downloadMediaMessage(
        raw,
        'buffer',
        {},
        {
          logger: this.logger,
          reuploadRequest: this.socket.updateMediaMessage
        }
      );
      if (!buffer) return null;
      const mediaContent = content[type] || {};
      return {
        mimetype: mediaContent.mimetype || 'application/octet-stream',
        data: Buffer.from(buffer).toString('base64'),
        filename: mediaContent.fileName || `wa-autobot-${id || Date.now()}`
      };
    };

    if (wrapped.isStatus) {
      this.statusMessages.push(wrapped);
      if (this.statusMessages.length > 200) this.statusMessages.shift();
    }

    return wrapped;
  }

  isBotGeneratedMessage(raw) {
    const id = raw?.key?.id;
    const jid = raw?.key?.remoteJid;
    return Boolean(id && jid && this.botGeneratedMessageIds.has(`${jid}:${id}`));
  }

  rememberBotGeneratedMessage(jid, result) {
    const id = result?.key?.id;
    if (!id || !jid) return;
    const key = `${jid}:${id}`;
    this.botGeneratedMessageIds.add(key);
    // Bound memory use for long-running bot processes.
    while (this.botGeneratedMessageIds.size > 2000) {
      const oldest = this.botGeneratedMessageIds.values().next().value;
      if (!oldest) break;
      this.botGeneratedMessageIds.delete(oldest);
    }
  }

  async sendMessage(jid, content, options = {}) {
    const destination = String(jid || '');
    if (!destination) throw new Error('WhatsApp destination JID is required.');

    let payload;
    if (typeof content === 'string') {
      const mentions = (options.mentions || []).map(toWhatsAppJid);
      payload = { text: content, ...(mentions.length ? { mentions } : {}) };
    } else if (Buffer.isBuffer(content)) {
      payload = { document: content, fileName: 'file.bin' };
    } else if (content && typeof content === 'object' && typeof content.data === 'string') {
      const buffer = Buffer.from(content.data, 'base64');
      const mimetype = content.mimetype || 'application/octet-stream';
      const caption = options.caption || content.caption;
      const mentions = (options.mentions || content.mentions || []).map(toWhatsAppJid);
      const common = { mimetype, ...(caption ? { caption } : {}), ...(mentions.length ? { mentions } : {}) };

      if (mimetype.startsWith('image/')) payload = { image: buffer, ...common };
      else if (mimetype.startsWith('video/')) payload = { video: buffer, ...common };
      else if (mimetype.startsWith('audio/')) payload = { audio: buffer, ptt: false, ...common };
      else payload = { document: buffer, fileName: content.filename || 'attachment', ...common };
    } else if (content && typeof content === 'object') {
      payload = { ...content };
      if (options.mentions && !payload.mentions) payload.mentions = options.mentions.map(toWhatsAppJid);
    } else {
      payload = { text: String(content ?? '') };
    }

    const result = await this.socket.sendMessage(
      destination,
      payload,
      options.quoted ? { quoted: options.quoted } : undefined
    );
    this.rememberBotGeneratedMessage(destination, result);
    return result;
  }

  async readMessages(keys) {
    if (!Array.isArray(keys) || !keys.length) return false;
    await this.socket.readMessages(keys);
    return true;
  }

  async sendSeen(jid) {
    const target = String(jid || '');
    const key = this.statusMessages.find(item => item.from === target)?.raw?.key;
    if (!key) return false;
    return this.readMessages([key]);
  }

  async getContactById(jid) {
    const target = toWhatsAppJid(jid);
    return {
      id: { _serialized: target },
      block: async () => this.socket.updateBlockStatus(target, 'block'),
      unblock: async () => this.socket.updateBlockStatus(target, 'unblock')
    };
  }

  async getChats() {
    return [{
      id: { _serialized: 'status@broadcast', user: 'status' },
      fetchMessages: async () => this.getStatusMessages()
    }];
  }

  async getBroadcastById() {
    return { msgs: this.getStatusMessages() };
  }

  async destroy() {
    try {
      this.socket.end(new Error('Socket closed by WA-AutoBot; authentication files preserved.'));
    } catch (_) {}
  }

  async logout() {
    return this.socket.logout();
  }
}

module.exports = {
  BaileysClientAdapter,
  getMessageContent,
  getMessageType,
  getMessageText,
  toWhatsAppJid
};
