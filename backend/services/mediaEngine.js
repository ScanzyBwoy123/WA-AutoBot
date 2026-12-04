'use strict';

/**
 * MediaEngine
 *
 * Responsible for media-related WhatsApp automation.
 *
 * Current feature:
 * - View-once media detection
 * - View-once message detection
 * - Owner notification without copying protected content
 */

class MediaEngine {
  constructor() {
    this.clients = new Map();
    this.handledViewOnce = new Set();

    console.log('[MediaEngine] Initialized');
  }

  normalizePhone(phone) {
    return String(phone || '').replace(/\D/g, '');
  }

  registerClient(phone, client) {
    const normalized =
      this.normalizePhone(phone);

    if (!normalized || !client) {
      return false;
    }

    this.clients.set(
      normalized,
      client
    );

    return true;
  }

  unregisterClient(phone) {
    const normalized =
      this.normalizePhone(phone);

    this.clients.delete(
      normalized
    );
  }

  getClient(phone) {
    return this.clients.get(
      this.normalizePhone(phone)
    );
  }

  isViewOnce(message) {
    try {
      if (!message) {
        return false;
      }

      if (
        message._data &&
        (
          message._data.isViewOnce === true ||
          message._data.isViewOnceV2 === true
        )
      ) {
        return true;
      }

      const raw =
        message.rawData ||
        message._data ||
        {};

      const json =
        JSON.stringify(raw);

      return (
        json.includes('viewOnceMessage') ||
        json.includes('viewOnceMessageV2') ||
        json.includes('viewOnceMessageV2Extension')
      );
    } catch (_) {
      return false;
    }
  }

  async handleIncomingMessage(phone, message, ownerJid) {
    const normalized = this.normalizePhone(phone);
    if (!this.isViewOnce(message)) return { success: true, ignored: true };
    const messageId = message?.id?._serialized || message?.key?.id || '';
    const dedupeKey = normalized + ':' + messageId;
    if (messageId && this.handledViewOnce.has(dedupeKey)) {
      return { success: true, duplicate: true };
    }
    if (messageId) {
      this.handledViewOnce.add(dedupeKey);
      if (this.handledViewOnce.size > 500) {
        this.handledViewOnce.delete(this.handledViewOnce.values().next().value);
      }
    }
    const client = this.getClient(normalized);
    if (!client || !ownerJid) {
      return { success: false, message: 'WhatsApp client or owner destination unavailable.' };
    }
    const sender = String(message.author || message.from || 'Unknown');
    const senderNumber = sender.split('@')[0];
    const mediaType = String(message.mediaType || message.type || 'media').toUpperCase();
    try {
      await client.sendMessage(
        ownerJid,
        '📸 *VIEW-ONCE MESSAGE RECEIVED*\n\n' +
        '👤 Sender: @' + senderNumber + '\n' +
        '📁 Type: ' + mediaType + '\n\n' +
        '🔒 The message was detected, but its view-once content was not downloaded or copied.',
        { mentions: sender.includes('@') ? [sender] : [] }
      );
      console.log('[MediaEngine] View-once message notification sent for ' + normalized);
      return { success: true, notified: true };
    } catch (error) {
      console.error('[MediaEngine] View-once notification failed for ' + normalized + ':', error?.message || error);
      return { success: false, message: error?.message || 'Notification failed.' };
    }
  }

  async handleViewOnce(phone, message) {
    if (!this.isViewOnce(message)) {
      return { success: false, message: 'Message is not view-once media.' };
    }
    return {
      success: false,
      message: 'View-once content is not downloaded, copied, or forwarded.'
    };
  }
}

module.exports =
  new MediaEngine();
