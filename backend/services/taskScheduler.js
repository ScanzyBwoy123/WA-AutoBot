'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TICK_MS = 10000;
const MAX_TASKS = 5000;
const WEEKDAYS = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

function parseDateTime(value) {
  const input = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(input)) {
    const timestamp = Date.parse(input);
    if (!Number.isFinite(timestamp)) throw new Error('Invalid ISO date/time.');
    return timestamp;
  }
  const match = input.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!match) throw new Error('Use YYYY-MM-DD HH:mm (Ghana time, Africa/Accra), or an ISO date with timezone.');
  const y = Number(match[1]), mo = Number(match[2]), d = Number(match[3]);
  const h = Number(match[4]), mi = Number(match[5]);
  const timestamp = Date.UTC(y, mo - 1, d, h, mi);
  const date = new Date(timestamp);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 ||
      date.getUTCDate() !== d || date.getUTCHours() !== h || date.getUTCMinutes() !== mi) {
    throw new Error('That calendar date or time is not valid.');
  }
  return timestamp;
}

function parseRecurrence(value) {
  const input = String(value || '').trim().toUpperCase();
  let match = input.match(/^DAILY\s+(\d{2}):(\d{2})$/);
  if (match) return { type: 'daily', hour: Number(match[1]), minute: Number(match[2]) };
  match = input.match(/^WEEKLY\s+(SUN|MON|TUE|WED|THU|FRI|SAT)\s+(\d{2}):(\d{2})$/);
  if (match) return { type: 'weekly', weekday: WEEKDAYS[match[1]], hour: Number(match[2]), minute: Number(match[3]) };
  throw new Error('Recurrence must be "daily HH:mm" or "weekly MON HH:mm".');
}

function nextOccurrence(rule, after) {
  const baseTime = Number(after === undefined ? Date.now() : after);
  const hour = Number(rule && rule.hour), minute = Number(rule && rule.minute);
  if (!rule || !['daily', 'weekly'].includes(rule.type) ||
      !Number.isInteger(hour) || hour < 0 || hour > 23 ||
      !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error('Invalid recurring schedule.');
  }
  const base = new Date(baseTime);
  const candidate = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour, minute));
  if (rule.type === 'daily') {
    if (candidate.getTime() <= baseTime) candidate.setUTCDate(candidate.getUTCDate() + 1);
  } else {
    const weekday = Number(rule.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new Error('Invalid weekday.');
    let days = (weekday - candidate.getUTCDay() + 7) % 7;
    if (days === 0 && candidate.getTime() <= baseTime) days = 7;
    candidate.setUTCDate(candidate.getUTCDate() + days);
  }
  return candidate.getTime();
}

function createTaskStore(dataDirectory) {
  const directory = dataDirectory || path.join(process.env.WA_DATA_DIR || process.cwd(), 'scheduled-tasks');
  const dataFile = path.join(directory, 'tasks.json');
  let state = { version: 1, tasks: [] };

  function persist() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = dataFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, dataFile);
    try { fs.chmodSync(dataFile, 0o600); } catch (_) {}
    return true;
  }

  function load() {
    if (!fs.existsSync(dataFile)) return;
    const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tasks)) {
      throw new Error('Scheduled task storage has an unsupported format.');
    }
    state.tasks = parsed.tasks.filter(item => item && typeof item.id === 'string' &&
      typeof item.accountPhone === 'string' && typeof item.ownerJid === 'string' &&
      Number.isFinite(Number(item.dueAt)));
  }

  function create(input) {
    if (state.tasks.length >= MAX_TASKS) {
      const index = state.tasks.findIndex(item => ['sent', 'cancelled', 'completed'].includes(item.status));
      if (index >= 0) state.tasks.splice(index, 1);
      else throw new Error('Task storage is full. Complete or cancel existing tasks first.');
    }
    const task = {
      id: crypto.randomBytes(4).toString('hex'),
      type: input.type,
      accountPhone: String(input.accountPhone || '').replace(/\D/g, ''),
      ownerJid: String(input.ownerJid || ''),
      title: String(input.title || '').trim().slice(0, 240),
      destination: input.destination ? String(input.destination) : '',
      message: input.message ? String(input.message).slice(0, 4000) : '',
      dueAt: Number(input.dueAt),
      recurrence: input.recurrence || null,
      status: 'pending',
      createdAt: new Date().toISOString(),
      sentAt: null,
      error: null
    };
    if (!task.accountPhone || !task.ownerJid || !task.title || !Number.isFinite(task.dueAt)) {
      throw new Error('Task is missing its account, owner chat, title or valid due date.');
    }
    state.tasks.push(task);
    persist();
    return Object.assign({}, task);
  }

  function list(accountPhone, ownerJid) {
    return state.tasks.filter(item =>
      item.accountPhone === String(accountPhone || '').replace(/\D/g, '') &&
      item.ownerJid === String(ownerJid || '')
    ).sort((a, b) => a.dueAt - b.dueAt).map(item => Object.assign({}, item));
  }

  function find(id, accountPhone, ownerJid) {
    return state.tasks.find(item => item.id === String(id) &&
      item.accountPhone === String(accountPhone || '').replace(/\D/g, '') &&
      item.ownerJid === String(ownerJid || ''));
  }

  function update(id, accountPhone, ownerJid, changes) {
    const item = find(id, accountPhone, ownerJid);
    if (!item) return null;
    Object.assign(item, changes);
    persist();
    return Object.assign({}, item);
  }

  function due(now) {
    return state.tasks.filter(item => item.status === 'pending' && item.dueAt <= now)
      .sort((a, b) => a.dueAt - b.dueAt).map(item => Object.assign({}, item));
  }

  load();
  return { dataFile, create, list, find, update, due, all: () => state.tasks, persist };
}

function createTaskScheduler(options) {
  const opts = options || {};
  const store = opts.store || createTaskStore(opts.dataDirectory);
  let activeGetClient = opts.getClient || (() => null);
  const now = opts.now || Date.now;
  let timer = null, running = false;
  const processing = new Set();

  async function processTask(task) {
    if (processing.has(task.id)) return;
    processing.add(task.id);
    try {
      const client = activeGetClient(task.accountPhone);
      if (!client || (typeof client.isConnected === 'function' && !client.isConnected())) return;
      const destination = task.type === 'message' ? task.destination : task.ownerJid;
      const text = task.type === 'task' ? '⏰ TASK REMINDER\n\n' + task.title : task.message;
      if (!destination || !text) {
        store.update(task.id, task.accountPhone, task.ownerJid, { status: 'failed', error: 'Missing destination or message.' });
        return;
      }
      store.update(task.id, task.accountPhone, task.ownerJid, {
        status: 'sending', sendingAt: new Date(now()).toISOString(), error: null
      });
      try {
        await client.sendMessage(destination, { text: text });
      } catch (error) {
        store.update(task.id, task.accountPhone, task.ownerJid, {
          status: 'delivery_unknown',
          error: String(error && error.message || 'Delivery outcome could not be confirmed.').slice(0, 240)
        });
        console.warn('[TaskScheduler] Delivery outcome uncertain for task ' + task.id + ':', error && error.message || error);
        return;
      }
      store.update(task.id, task.accountPhone, task.ownerJid, {
        status: 'sent', sentAt: new Date(now()).toISOString(), error: null
      });
      if (task.recurrence) {
        try {
          store.create(Object.assign({}, task, {
            dueAt: nextOccurrence(task.recurrence, Math.max(now(), task.dueAt)),
            status: 'pending'
          }));
        } catch (error) {
          console.warn('[TaskScheduler] Could not create next recurrence:', error && error.message || error);
        }
      }
    } finally {
      processing.delete(task.id);
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const dueTasks = store.due(now());
      for (const task of dueTasks) await processTask(task);
    } catch (error) {
      console.error('[TaskScheduler] Tick failed:', error && error.message || error);
    } finally {
      running = false;
    }
  }

  function start(resolver) {
    if (timer) return false;
    if (typeof resolver === 'function') activeGetClient = resolver;
    for (const task of store.all()) {
      if (task.status === 'sending') {
        task.status = 'delivery_unknown';
        task.error = 'Bot restarted during delivery; check WhatsApp before rescheduling.';
      }
    }
    store.persist();
    timer = setInterval(() => { void tick(); }, TICK_MS);
    if (timer.unref) timer.unref();
    void tick();
    console.log('[TaskScheduler] Persistent task scheduler started.');
    return true;
  }

  function stop() {
    if (!timer) return false;
    clearInterval(timer);
    timer = null;
    return true;
  }

  return { store, start, stop, tick };
}

const instance = createTaskScheduler();
module.exports = {
  parseDateTime, parseRecurrence, nextOccurrence, createTaskStore, createTaskScheduler,
  start: resolver => instance.start(resolver),
  stop: () => instance.stop(),
  tick: () => instance.tick(),
  store: instance.store
};
