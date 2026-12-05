'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tasks = require('../services/naturalLanguageTasks');

test('parses a tomorrow morning task request using Ghana time', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0);
  const request = tasks.parseTaskRequest(
    'Remind me tomorrow at 7 a.m. to study pharmacology',
    now
  );
  assert.deepEqual(request, {
    title: 'study pharmacology',
    dueAt: Date.UTC(2026, 11, 6, 7, 0)
  });
});

test('parses 12-hour times and rejects past or incomplete requests', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0);
  assert.equal(tasks.parseTaskRequest('Tomorrow at 7 PM to revise', now).dueAt,
    Date.UTC(2026, 11, 6, 19, 0));
  assert.equal(tasks.parseTaskRequest('Tomorrow to revise', now), null);
  assert.equal(tasks.parseTaskRequest('Today at 7 AM to revise', now), null);
});

test('requires confirmation before creating a task and scopes it to owner account', () => {
  tasks.clearPending();
  const now = Date.UTC(2026, 11, 5, 12, 0);
  const request = { title: 'study pharmacology', dueAt: Date.UTC(2026, 11, 6, 7, 0) };
  const prompt = tasks.createConfirmation({
    phone: '233200000001', ownerJid: '233200000001@s.whatsapp.net', request, now
  });
  assert.match(prompt, /Reply CONFIRM/);
  let created = null;
  const store = { create: input => { created = input; return { ...input, id: 'task123' }; } };
  const response = tasks.handleConfirmation({
    phone: '233200000001', ownerJid: '233200000001@s.whatsapp.net',
    text: 'CONFIRM', now: now + 1000, store
  });
  assert.match(response, /TASK SCHEDULED/);
  assert.equal(created.title, 'study pharmacology');
  assert.equal(created.accountPhone, '233200000001');
  assert.equal(created.ownerJid, '233200000001@s.whatsapp.net');
  assert.equal(tasks.handleConfirmation({
    phone: '233200000001', ownerJid: 'other@s.whatsapp.net',
    text: 'CONFIRM', now: now + 1000, store
  }), null);
});

test('cancel confirmation never creates a task', () => {
  tasks.clearPending();
  const now = Date.UTC(2026, 11, 5, 12, 0);
  tasks.createConfirmation({
    phone: '233200000001', ownerJid: '233200000001@s.whatsapp.net',
    request: { title: 'read', dueAt: now + 3600000 }, now
  });
  let created = false;
  const response = tasks.handleConfirmation({
    phone: '233200000001', ownerJid: '233200000001@s.whatsapp.net',
    text: 'CANCEL', now: now + 1000, store: { create: () => { created = true; } }
  });
  assert.match(response, /not scheduled/);
  assert.equal(created, false);
});
