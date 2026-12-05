'use strict';

const MAX_EXCHANGES = 6;
const MAX_HISTORY_CHARACTERS = 12000;
const HISTORY_TTL_MS = 2 * 60 * 60 * 1000;
const histories = new Map();

function normalizeKey(key) {
  return String(key || '').trim();
}

function getHistory(key) {
  const normalized = normalizeKey(key);
  if (!normalized) return [];

  const entry = histories.get(normalized);
  if (!entry) return [];

  if (Date.now() - entry.updatedAt >= HISTORY_TTL_MS) {
    histories.delete(normalized);
    return [];
  }

  return entry.messages.map(message => ({ ...message }));
}

function saveExchange(key, question, answer) {
  const normalized = normalizeKey(key);
  if (!normalized) return false;

  const messages = getHistory(normalized);
  messages.push(
    { role: 'user', content: String(question || '') },
    { role: 'assistant', content: String(answer || '') }
  );

  while (messages.length > MAX_EXCHANGES * 2) {
    messages.splice(0, 2);
  }

  let totalCharacters = messages.reduce(
    (total, message) => total + message.content.length,
    0
  );

  while (messages.length > 2 && totalCharacters > MAX_HISTORY_CHARACTERS) {
    const removed = messages.splice(0, 2);
    totalCharacters -= removed.reduce(
      (total, message) => total + message.content.length,
      0
    );
  }

  histories.set(normalized, {
    messages,
    updatedAt: Date.now()
  });

  return true;
}

function clearHistory(key) {
  const normalized = normalizeKey(key);
  if (!normalized) return false;
  return histories.delete(normalized);
}

function getConversationId(context = {}) {
  const message = context.message || {};
  const phone = String(context.phone || 'unknown-account').replace(/\D/g, '') || 'unknown-account';
  const chatId = String(message.chatId || message.from || context.chatId || context.from || 'unknown-chat');
  const isGroup = /@g\.us$/i.test(chatId);

  const participant =
    message.key?.participant ||
    message.key?.participantPn ||
    message.key?.participantAlt ||
    (message.author && message.author !== chatId ? message.author : '');

  // If Baileys does not identify the sender in a group, do not share
  // conversation history with other group participants.
  const sender = isGroup
    ? (participant || `unidentified:${message.id?._serialized || Date.now()}`)
    : (participant || message.author || chatId);

  return [phone, chatId, sender].join('|');
}

module.exports = {
  MAX_EXCHANGES,
  MAX_HISTORY_CHARACTERS,
  HISTORY_TTL_MS,
  getHistory,
  saveExchange,
  clearHistory,
  getConversationId
};
