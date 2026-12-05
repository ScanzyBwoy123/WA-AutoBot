'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const scheduler = require('../services/taskScheduler');
function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-autobot-scheduler-')); }

test('parses Ghana local date/time and ISO timestamps', () => {
  assert.equal(scheduler.parseDateTime('2026-12-06 19:30'), Date.UTC(2026, 11, 6, 19, 30));
  assert.equal(scheduler.parseDateTime('2026-12-06T19:30:00Z'), Date.UTC(2026, 11, 6, 19, 30));
  assert.throws(() => scheduler.parseDateTime('2026-02-30 19:30'), /valid/);
  assert.throws(() => scheduler.parseDateTime('tomorrow evening'), /Use YYYY-MM-DD/);
});

test('parses daily and weekly recurrence rules', () => {
  assert.deepEqual(scheduler.parseRecurrence('daily 08:15'), { type: 'daily', hour: 8, minute: 15 });
  assert.deepEqual(scheduler.parseRecurrence('weekly MON 08:15'), { type: 'weekly', weekday: 1, hour: 8, minute: 15 });
  assert.throws(() => scheduler.parseRecurrence('monthly 08:15'), /Recurrence must/);
});

test('calculates next daily and weekly occurrences', () => {
  const after = Date.UTC(2026, 11, 6, 9, 0);
  assert.equal(scheduler.nextOccurrence({ type: 'daily', hour: 8, minute: 0 }, after), Date.UTC(2026, 11, 7, 8, 0));
  assert.equal(scheduler.nextOccurrence({ type: 'weekly', weekday: 1, hour: 8, minute: 0 }, after), Date.UTC(2026, 11, 7, 8, 0));
});

test('persists tasks and isolates account/chat owners', () => {
  const dir = tempDir();
  try {
    const store = scheduler.createTaskStore(dir);
    const item = store.create({
      type: 'message', accountPhone: '233200000001', ownerJid: 'owner@s.whatsapp.net',
      title: 'Test', destination: '233200000002@s.whatsapp.net',
      message: 'Hello', dueAt: Date.UTC(2026, 11, 6, 8, 0)
    });
    const reloaded = scheduler.createTaskStore(dir);
    assert.equal(reloaded.list('233200000001', 'owner@s.whatsapp.net').length, 1);
    assert.equal(reloaded.list('233200000001', 'other@s.whatsapp.net').length, 0);
    assert.equal(reloaded.find(item.id, '233200000001', 'owner@s.whatsapp.net').message, 'Hello');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('does not send while account is disconnected', async () => {
  const dir = tempDir();
  try {
    const store = scheduler.createTaskStore(dir);
    store.create({ type: 'message', accountPhone: '233200000001', ownerJid: 'owner@s.whatsapp.net',
      title: 'Test', destination: '233200000002@s.whatsapp.net', message: 'Hello', dueAt: 1 });
    let sends = 0;
    const engine = scheduler.createTaskScheduler({ store, now: () => 100,
      getClient: () => ({ isConnected: () => false, sendMessage: async () => { sends++; } }) });
    await engine.tick();
    assert.equal(sends, 0);
    assert.equal(store.all()[0].status, 'pending');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('does not automatically duplicate uncertain deliveries', async () => {
  const dir = tempDir();
  try {
    const store = scheduler.createTaskStore(dir);
    store.create({ type: 'message', accountPhone: '233200000001', ownerJid: 'owner@s.whatsapp.net',
      title: 'Test', destination: '233200000002@s.whatsapp.net', message: 'Hello', dueAt: 1 });
    let sends = 0;
    const engine = scheduler.createTaskScheduler({ store, now: () => 100,
      getClient: () => ({ isConnected: () => true, sendMessage: async () => { sends++; throw new Error('socket closed'); } }) });
    await engine.tick();
    await engine.tick();
    assert.equal(sends, 1);
    assert.equal(store.all()[0].status, 'delivery_unknown');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('marks recurring delivery sent and creates the next occurrence', async () => {
  const dir = tempDir();
  try {
    const store = scheduler.createTaskStore(dir);
    store.create({ type: 'message', accountPhone: '233200000001', ownerJid: 'owner@s.whatsapp.net',
      title: 'Daily test', destination: '233200000002@s.whatsapp.net', message: 'Hello',
      dueAt: 1, recurrence: { type: 'daily', hour: 8, minute: 0 } });
    const engine = scheduler.createTaskScheduler({ store, now: () => Date.UTC(2026, 11, 6, 8, 1),
      getClient: () => ({ isConnected: () => true, sendMessage: async () => ({ key: { id: 'ok' } }) }) });
    await engine.tick();
    assert.equal(store.all()[0].status, 'sent');
    assert.equal(store.all().length, 2);
    assert.equal(store.all()[1].dueAt, Date.UTC(2026, 11, 7, 8, 0));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
