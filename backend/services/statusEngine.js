'use strict';

const AUTO_REACTION_EMOJIS = [
  '❤️', '😍', '🔥', '😂', '🥰', '👏', '💯', '💕',
  '🤩', '😘', '🙌', '😊', '💖', '😮', '✨', '👍'
];

class StatusEngine {
  constructor() {
    this.workers = new Map();
  }

  normalizePhone(phone) {
    return String(phone || '').replace(/\D/g, '');
  }

  getWorker(phone) {
    return this.workers.get(this.normalizePhone(phone));
  }

  isRunning(phone) {
    return this.getWorker(phone)?.running === true;
  }

  isStatusMessage(message) {
    return Boolean(
      message?.isStatus === true ||
      message?.from === 'status@broadcast' ||
      message?.to === 'status@broadcast' ||
      message?.chatId === 'status@broadcast' ||
      message?.key?.remoteJid === 'status@broadcast' ||
      message?.raw?.key?.remoteJid === 'status@broadcast'
    );
  }

  getStatusId(message) {
    return message?.id?._serialized ||
      message?.key?.id ||
      message?.raw?.key?.id ||
      null;
  }

  getStatusRawId(message) {
    return message?.id?.id ||
      message?.key?.id ||
      message?.raw?.key?.id ||
      null;
  }

  getStatusParticipant(message) {
    return message?.author ||
      message?.key?.participant ||
      message?.raw?.key?.participant ||
      null;
  }

  nextAutoReaction(worker) {
    const choices = AUTO_REACTION_EMOJIS.filter(emoji => emoji !== worker.lastAutoEmoji);
    const emoji = choices[Math.floor(Math.random() * choices.length)] || AUTO_REACTION_EMOJIS[0];
    worker.lastAutoEmoji = emoji;
    return emoji;
  }

  start(phone, client, options = {}) {
    const normalized = this.normalizePhone(phone);
    if (!normalized) throw new Error('WhatsApp account number is required.');
    if (!client) throw new Error('WhatsApp client is not available.');

    this.stop(normalized);

    const worker = {
      phone: normalized,
      client,
      running: true,
      autoView: options.autoView === true,
      autoLike: options.autoLike === true,
      emoji: String(options.emoji || '❤️').trim() || '❤️',
      lastAutoEmoji: null,
      processedStatuses: new Set(),
      messageHandler: null,
      startedAt: Date.now(),
      lastStatusId: null
    };

    const handler = async message => {
      if (!worker.running || !this.isStatusMessage(message)) return;
      try {
        await this.processStatus(normalized, message);
      } catch (error) {
        console.error(`[StatusEngine] Status processing failed for ${normalized}:`, error?.message || error);
      }
    };

    worker.messageHandler = handler;
    client.on('message', handler);
    client.on('message_create', handler);
    this.workers.set(normalized, worker);

    console.log(`[StatusEngine] Baileys status worker started for ${normalized}; Auto View=${worker.autoView}; Auto Like=${worker.autoLike}`);
    return true;
  }

  async processStatus(phone, message) {
    const normalized = this.normalizePhone(phone);
    const worker = this.getWorker(normalized);
    if (!worker?.running || !this.isStatusMessage(message)) return false;

    const statusId = this.getStatusId(message);
    if (!statusId || worker.processedStatuses.has(statusId)) return false;
    worker.processedStatuses.add(statusId);
    if (worker.processedStatuses.size > 1000) {
      worker.processedStatuses.delete(worker.processedStatuses.values().next().value);
    }
    worker.lastStatusId = statusId;

    let processed = false;
    if (worker.autoView) processed = (await this.viewStatus(normalized, message)) || processed;
    if (worker.autoLike) {
      const reactionEmoji = this.nextAutoReaction(worker);
      processed = (await this.reactToStatus(normalized, message, reactionEmoji)) || processed;
    }
    return processed;
  }

  async viewStatus(phone, message) {
    const worker = this.getWorker(phone);
    const key = message?.raw?.key || message?.key;
    if (!worker?.client || !key?.id || key.remoteJid !== 'status@broadcast') return false;

    try {
      await worker.client.readMessages([key]);
      console.log(`[StatusEngine] Status read receipt sent for ${phone}`);
      return true;
    } catch (error) {
      console.warn(`[StatusEngine] Status read receipt failed for ${phone}:`, error?.message || error);
      return false;
    }
  }

  async reactToStatus(phone, message, emoji = '❤️') {
    const worker = this.getWorker(phone);
    if (!worker?.client || !this.isStatusMessage(message) || typeof message.react !== 'function') return false;

    const key = message?.raw?.key || message?.key;
    const participant =
      key?.participant ||
      key?.participantPn ||
      key?.participantAlt ||
      '';
    if (!key?.id || !participant) {
      console.warn(
        `[StatusEngine] Status reaction skipped for ${phone}: missing status ID or owner participant (id=${Boolean(key?.id)}, participant=${Boolean(participant)}).`
      );
      return false;
    }

    try {
      const result = await message.react(String(emoji || worker.emoji || '❤️'));
      const responseId = result?.key?.id || result?.key?.ID || 'acknowledgement received';
      console.log(
        `[StatusEngine] Status reaction request accepted for ${phone} (status=${key.id}, owner=${participant}, response=${responseId}). This does not independently confirm recipient visibility.`
      );
      return true;
    } catch (error) {
      console.warn(
        `[StatusEngine] Status reaction failed for ${phone} (status=${key?.id || 'unknown'}, owner=${participant || 'unknown'}):`,
        error?.message || error
      );
      return false;
    }
  }

  async processStatuses(phone) {
    const worker = this.getWorker(phone);
    if (!worker?.client) return false;
    const messages = typeof worker.client.getStatusMessages === 'function'
      ? worker.client.getStatusMessages()
      : [];
    let processed = false;
    for (const message of messages) {
      if (this.isStatusMessage(message)) {
        processed = (await this.processStatus(phone, message)) || processed;
      }
    }
    return processed;
  }

  async reactToLatestStatus(phone, emoji = '❤️') {
    const worker = this.getWorker(phone);
    if (!worker?.client) return false;
    const messages = typeof worker.client.getStatusMessages === 'function'
      ? worker.client.getStatusMessages()
      : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (await this.reactToStatus(phone, messages[index], emoji)) return true;
    }
    return false;
  }

  async reactStatus(phone, emoji = '❤️') {
    return this.reactToLatestStatus(phone, emoji);
  }

  async likeStatus(phone, emoji = '❤️') {
    return this.reactToLatestStatus(phone, emoji);
  }

  async reactToCurrentStatus(phone, emoji = '❤️') {
    return this.reactToLatestStatus(phone, emoji);
  }

  async checkStatuses(phone) {
    return this.processStatuses(phone);
  }

  async viewStatuses(phone) {
    return this.processStatuses(phone);
  }

  async openStatuses(phone) {
    return this.processStatuses(phone);
  }

  markStatusAsRead(client, participant, target) {
    const key = target?.raw?.key || target?.key;
    if (!client || !key) return Promise.resolve(false);
    return client.readMessages([key]).then(() => true).catch(() => false);
  }

  markStatusAsReadDirect(client, participant, rawStatusId, serializedStatusId) {
    const worker = Array.from(this.workers.values()).find(item => item.client === client);
    const message = worker?.client?.getStatusMessages?.().find(item =>
      item.id?.id === rawStatusId || item.id?._serialized === serializedStatusId
    );
    return message ? this.markStatusAsRead(client, participant, message) : Promise.resolve(false);
  }

  stop(phone) {
    const normalized = this.normalizePhone(phone);
    const worker = this.workers.get(normalized);
    if (!worker) return true;

    worker.running = false;
    try {
      worker.client?.removeListener('message', worker.messageHandler);
      worker.client?.removeListener('message_create', worker.messageHandler);
    } catch (error) {
      console.warn(`[StatusEngine] Listener cleanup failed for ${normalized}:`, error?.message || error);
    }

    worker.processedStatuses.clear();
    this.workers.delete(normalized);
    return true;
  }

  restart(phone, client, options = {}) {
    this.stop(phone);
    return this.start(phone, client, options);
  }

  getStatus(phone) {
    const worker = this.getWorker(phone);
    if (!worker) {
      return { running: false, autoView: false, autoLike: false, emoji: '❤️' };
    }
    return {
      running: worker.running === true,
      autoView: worker.autoView === true,
      autoLike: worker.autoLike === true,
      emoji: worker.emoji || '❤️',
      lastStatusId: worker.lastStatusId || null,
      processedCount: worker.processedStatuses.size,
      startedAt: worker.startedAt || null
    };
  }

  stopAll() {
    for (const phone of Array.from(this.workers.keys())) this.stop(phone);
  }
}

module.exports = new StatusEngine();
