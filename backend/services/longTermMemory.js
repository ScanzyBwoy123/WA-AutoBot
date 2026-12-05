'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_MEMORIES_PER_USER = 40;
const MAX_PENDING_MESSAGES = 20;
const BATCH_SIZE = 5;
const EXTRACTION_COOLDOWN_MS = 10 * 60 * 1000;
const ALLOWED_CATEGORIES = new Set(['preference', 'interest', 'goal', 'project', 'communication']);

function createMemoryStore(dataDirectory) {
  const directory = dataDirectory || path.join(process.env.WA_DATA_DIR || process.cwd(), 'long-term-memory');
  const dataFile = path.join(directory, 'memories.json');
  const pending = new Map();
  const lastExtraction = new Map();
  const revisions = new Map();
  let state = { version: 1, memories: [], disabled: [], announcedPrivate: [], announcedGroups: [] };

  function load() {
    try {
      if (!fs.existsSync(dataFile)) return;
      const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.memories)) throw new Error('Unexpected memory file format.');
      state = {
        version: 1,
        memories: parsed.memories.filter(item => item && typeof item.id === 'string' && typeof item.owner === 'string' && typeof item.fact === 'string'),
        disabled: Array.isArray(parsed.disabled) ? parsed.disabled.filter(x => typeof x === 'string') : [],
        announcedPrivate: Array.isArray(parsed.announcedPrivate) ? parsed.announcedPrivate.filter(x => typeof x === 'string') : [],
        announcedGroups: Array.isArray(parsed.announcedGroups) ? parsed.announcedGroups.filter(x => typeof x === 'string') : []
      };
    } catch (error) {
      console.error('[LongTermMemory] Could not load memory file:', error.message);
      state = { version: 1, memories: [], disabled: [], announcedPrivate: [], announcedGroups: [] };
    }
  }

  function persist() {
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const temporary = dataFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(temporary, dataFile);
      try { fs.chmodSync(dataFile, 0o600); } catch (_) {}
      return true;
    } catch (error) {
      console.error('[LongTermMemory] Could not persist memories:', error.message);
      return false;
    }
  }

  function getIdentity({ phone, message } = {}) {
    const account = String(phone || '').replace(/\D/g, '');
    const chatId = String(message?.chatId || message?.from || '');
    if (!account || !chatId || chatId === 'status@broadcast') return null;
    const isGroup = /@g\.us$/i.test(chatId);
    const participant = message?.key?.participantPn || message?.key?.participant || message?.key?.participantAlt || (message?.author && message.author !== chatId ? message.author : '');
    if (isGroup && !participant) return null;
    const sender = isGroup ? String(participant) : chatId;
    return account + '|' + sender;
  }

  function getNoticeKey({ phone, message } = {}) {
    const account = String(phone || '').replace(/\D/g, '');
    const chatId = String(message?.chatId || message?.from || '');
    if (!account || !chatId) return null;
    return account + '|' + chatId;
  }

  function isGroupMessage(message = {}) {
    return /@g\.us$/i.test(String(message.chatId || message.from || ''));
  }

  function isEnabled(owner) {
    return Boolean(owner) && !state.disabled.includes(owner);
  }

  function setEnabled(owner, enabled) {
    if (!owner) return false;
    state.disabled = state.disabled.filter(item => item !== owner);
    revisions.set(owner, (revisions.get(owner) || 0) + 1);
    if (!enabled) {
      state.disabled.push(owner);
      pending.delete(owner);
      lastExtraction.delete(owner);
    }
    return persist();
  }

  function list(owner) {
    if (!owner) return [];
    return state.memories.filter(item => item.owner === owner)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map(({ id, category, fact, createdAt, updatedAt }) => ({ id, category, fact, createdAt, updatedAt }));
  }

  function add(owner, facts) {
    if (!owner || !Array.isArray(facts)) return 0;
    let added = 0;
    const now = new Date().toISOString();
    for (const item of facts.slice(0, 8)) {
      const fact = String(item?.fact || '').replace(/\s+/g, ' ').trim().slice(0, 240);
      const category = String(item?.category || '').toLowerCase();
      if (!fact || !ALLOWED_CATEGORIES.has(category) || isSensitiveText(fact)) continue;
      const normalized = fact.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const existing = state.memories.find(memory => memory.owner === owner && memory.fact.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === normalized);
      if (existing) {
        existing.category = category;
        existing.updatedAt = now;
        continue;
      }
      state.memories.push({
        id: crypto.randomBytes(4).toString('hex'),
        owner,
        category,
        fact,
        createdAt: now,
        updatedAt: now
      });
      added += 1;
    }
    const owned = state.memories.filter(item => item.owner === owner).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const keep = new Set(owned.slice(0, MAX_MEMORIES_PER_USER).map(item => item.id));
    state.memories = state.memories.filter(item => item.owner !== owner || keep.has(item.id));
    if (added || facts.length) persist();
    return added;
  }

  function remove(owner, id) {
    if (!owner || !id) return false;
    const before = state.memories.length;
    state.memories = state.memories.filter(item => !(item.owner === owner && item.id === id));
    if (state.memories.length === before) return false;
    revisions.set(owner, (revisions.get(owner) || 0) + 1);
    pending.delete(owner);
    lastExtraction.delete(owner);
    persist();
    return true;
  }

  function clear(owner) {
    if (!owner) return 0;
    const before = state.memories.length;
    state.memories = state.memories.filter(item => item.owner !== owner);
    const removed = before - state.memories.length;
    revisions.set(owner, (revisions.get(owner) || 0) + 1);
    pending.delete(owner);
    lastExtraction.delete(owner);
    persist();
    return removed;
  }

  function hasNotice(key, group) {
    if (!key) return true;
    return (group ? state.announcedGroups : state.announcedPrivate).includes(key);
  }

  function markNotice(key, group) {
    if (!key) return false;
    const target = group ? state.announcedGroups : state.announcedPrivate;
    if (!target.includes(key)) target.push(key);
    return persist();
  }

  function enqueue(owner, messageText) {
    const messages = pending.get(owner) || [];
    messages.push(String(messageText).slice(0, 1800));
    while (messages.length > MAX_PENDING_MESSAGES) messages.shift();
    pending.set(owner, messages);
    return messages.length;
  }

  function takeBatch(owner) {
    const messages = pending.get(owner) || [];
    if (messages.length < BATCH_SIZE) return [];
    const batch = messages.splice(0, Math.min(messages.length, 10));
    if (messages.length) pending.set(owner, messages);
    else pending.delete(owner);
    return batch;
  }

  function shouldExtract(owner, now = Date.now()) {
    const last = lastExtraction.get(owner) || 0;
    if (now - last < EXTRACTION_COOLDOWN_MS) return false;
    lastExtraction.set(owner, now);
    return true;
  }

  function restoreBatch(owner, batch) {
    if (!batch?.length) return;
    pending.set(owner, [...batch, ...(pending.get(owner) || [])].slice(-MAX_PENDING_MESSAGES));
  }

  function getVersion(owner) {
    return revisions.get(owner) || 0;
  }

  load();
  return { dataFile, getIdentity, getNoticeKey, isGroupMessage, isEnabled, setEnabled, list, add, remove, clear, hasNotice, markNotice, enqueue, takeBatch, shouldExtract, restoreBatch, getVersion };
}

function isSensitiveText(value) {
  const text = String(value || '');
  return /\b(password|passcode|one[- ]time code|otp|api[_ -]?key|secret key|access token|bearer|private key|recovery phrase|seed phrase|credit card|cvv|bank account|pin code|medical condition|diagnosis|diagnosed|medication|pregnan(?:t|cy)|religion|church|mosque|political party|political ideology|voting preference|sexual orientation|sex life|criminal record|arrested|salary|income|debt|credit score|home address|my location|i live in|i am from|date of birth|years old|my age|(?:i am|i'm|im)\s+\d{1,3}|passport number|national id)\b/i.test(text) ||
    /\b(?:sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})\b/.test(text);
}

const store = createMemoryStore();

async function captureIncomingMessage({ phone, message } = {}) {
  if (String(process.env.AI_ENABLED || '').toLowerCase() !== 'true') return false;
  if (!message || message.fromMe || message.isStatus) return false;
  const body = String(message.body || '').trim();
  if (!body || body.startsWith('.') || body.length > 1800 || isSensitiveText(body)) return false;
  const owner = store.getIdentity({ phone, message });
  if (!owner || !store.isEnabled(owner)) return false;

  const group = store.isGroupMessage(message);
  const noticeKey = store.getNoticeKey({ phone, message });
  if (!store.hasNotice(noticeKey, group)) {
    const notice = group
      ? '🧠 *WA-AutoBot memory notice*\n\nThe bot may automatically save useful, non-sensitive preferences, interests, goals and project details from messages to improve its AI replies. Each participant has a separate memory record; one participant’s memories are not added to another participant’s AI context.\n\nUse *.memoryoff* to stop saving your messages, *.memories* to view your saved details, *.forget ID* to remove one, or *.forgetall* to clear yours.'
      : '🧠 *WA-AutoBot memory notice*\n\nThe bot may automatically save useful, non-sensitive preferences, interests, goals and project details from your messages to improve its AI replies. Your memory is kept separate from other participants.\n\nUse *.memoryoff* to stop saving, *.memories* to view saved details, *.forget ID* to remove one, or *.forgetall* to clear yours.';
    try {
      if (typeof message.reply !== 'function') return false;
      await message.reply(notice);
      store.markNotice(noticeKey, group);
    } catch (error) {
      console.warn('[LongTermMemory] Could not send memory notice:', error?.message || error);
      return false;
    }
  }

  const count = store.enqueue(owner, body);
  if (count < BATCH_SIZE || !store.shouldExtract(owner)) return true;
  const batch = store.takeBatch(owner);
  if (!batch.length) return true;
  const revision = store.getVersion(owner);

  try {
    const provider = require('./aiProvider');
    const facts = await provider.extractLongTermMemories({ messages: batch, requester: 'memory:' + owner });
    if (store.isEnabled(owner) && store.getVersion(owner) === revision) store.add(owner, facts);
  } catch (error) {
    if (store.isEnabled(owner) && store.getVersion(owner) === revision) store.restoreBatch(owner, batch);
    console.warn('[LongTermMemory] Extraction deferred:', error?.message || error);
  }
  return true;
}

function getMemoryIdentity(context = {}) {
  return store.getIdentity({ phone: context.phone, message: context.message });
}

module.exports = {
  MAX_MEMORIES_PER_USER,
  BATCH_SIZE,
  EXTRACTION_COOLDOWN_MS,
  createMemoryStore,
  isSensitiveText,
  captureIncomingMessage,
  getMemoryIdentity,
  isEnabled: owner => store.isEnabled(owner),
  setEnabled: (owner, enabled) => store.setEnabled(owner, enabled),
  list: owner => store.list(owner),
  add: (owner, facts) => store.add(owner, facts),
  remove: (owner, id) => store.remove(owner, id),
  clear: owner => store.clear(owner)
};
