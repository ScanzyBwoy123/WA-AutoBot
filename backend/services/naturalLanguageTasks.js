'use strict';

const pending = new Map();
const PENDING_TTL_MS = 10 * 60 * 1000;

function normalizeJid(value) {
  return String(value || '').trim().toLowerCase().replace(/@c\.us$/, '@s.whatsapp.net');
}

function parseClock(text) {
  const match = String(text || '').match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?=\s|$|[,.;])/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = match[3].toLowerCase().replace(/\./g, '');
  if (hour < 1 || hour > 12 || minute > 59) return null;
  if (meridiem === 'pm' && hour !== 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return { hour, minute };
}

function parseTaskRequest(text, now = Date.now()) {
  const input = String(text || '').trim();
  if (!input || input.length > 1000) return null;
  const clock = parseClock(input);
  if (!clock) return null;

  let year, month, day;
  const iso = input.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]);
  } else if (/\btomorrow\b/i.test(input)) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + 1);
    year = d.getUTCFullYear(); month = d.getUTCMonth() + 1; day = d.getUTCDate();
  } else if (/\btoday\b/i.test(input)) {
    const d = new Date(now);
    year = d.getUTCFullYear(); month = d.getUTCMonth() + 1; day = d.getUTCDate();
  } else {
    return null;
  }

  const dueAt = Date.UTC(year, month - 1, day, clock.hour, clock.minute);
  const check = new Date(dueAt);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day || dueAt <= now) return null;

  const cleaned = input
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/, '')
    .replace(/\b(today|tomorrow)\b/i, '')
    .replace(/\b(at\s*)?\d{1,2}(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)(?=\s|$|[,.;])/i, '')
    .replace(/^\s*(please\s+)?(remind\s+me\s+)?(to\s+)?/i, '')
    .replace(/^\s*(to\s+)?/i, '')
    .replace(/^\s*(about\s+)?/i, '')
    .replace(/^\s*(at|on)\b/i, '')
    .replace(/^\s*(to\s+)?/i, '')
    .replace(/^\s*(remind\s+me\s+)?/i, '')
    .replace(/^\s*(that\s+)?/i, '')
    .replace(/^\s*(to\s+)?/i, '')
    .replace(/^[,;:\s-]+|[,;:\s-]+$/g, '')
    .trim();
  const title = cleaned.replace(/^(to\s+)?/i, '').trim();
  if (!title) return null;
  return { title: title.slice(0, 240), dueAt };
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short'
  }) + ' (Ghana time)';
}

function getKey(phone, ownerJid) {
  return String(phone || '').replace(/\D/g, '') + '|' + normalizeJid(ownerJid);
}

function handleConfirmation({ phone, ownerJid, text, now = Date.now(), store }) {
  const key = getKey(phone, ownerJid);
  const item = pending.get(key);
  if (!item) return null;
  if (now - item.createdAt > PENDING_TTL_MS) {
    pending.delete(key);
    return '⌛ That task confirmation expired. Please send the request again.';
  }
  const answer = String(text || '').trim().toLowerCase();
  if (/^(yes|y|confirm|confirmed|ok|okay|schedule it|do it)[.! ]*$/.test(answer)) {
    if (!store || typeof store.create !== 'function') {
      pending.delete(key);
      return '❌ Task scheduling is temporarily unavailable. No task was created.';
    }
    try {
      const task = store.create({
        type: 'task', accountPhone: phone, ownerJid,
        title: item.title, dueAt: item.dueAt
      });
      pending.delete(key);
      return '✅ TASK SCHEDULED\n\n' + task.title + '\nDue: ' + formatTime(task.dueAt) +
        '\nTask ID: ' + task.id;
    } catch (_) {
      return '❌ I could not save that task. It has not been scheduled.';
    }
  }
  if (/^(no|n|cancel|stop|don.t|do not)[.! ]*$/.test(answer)) {
    pending.delete(key);
    return '🛑 Okay. I have not scheduled that task.';
  }
  return null;
}

function createConfirmation({ phone, ownerJid, request, now = Date.now() }) {
  pending.set(getKey(phone, ownerJid), {
    title: request.title, dueAt: request.dueAt, createdAt: now
  });
  return '📅 Please confirm this task:\n\nTask: ' + request.title +
    '\nTime: ' + formatTime(request.dueAt) +
    '\n\nReply CONFIRM to schedule it, or CANCEL to discard it.';
}

function clearPending() { pending.clear(); }

module.exports = {
  parseTaskRequest,
  handleConfirmation,
  createConfirmation,
  normalizeJid,
  clearPending
};
