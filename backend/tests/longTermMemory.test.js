'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memory = require('../services/longTermMemory');

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-autobot-memory-'));
}

test('stores memories persistently and isolates participants', () => {
  const directory = temporaryDirectory();
  try {
    const first = memory.createMemoryStore(directory);
    first.add('account-a|person-a', [
      { category: 'interest', fact: 'I enjoy learning JavaScript.' }
    ]);
    first.add('account-a|person-b', [
      { category: 'project', fact: 'I am building a study app.' }
    ]);

    const reloaded = memory.createMemoryStore(directory);
    assert.equal(reloaded.list('account-a|person-a').length, 1);
    assert.equal(reloaded.list('account-a|person-b').length, 1);
    assert.equal(reloaded.list('account-a|person-c').length, 0);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('builds the same participant identity across private and group chats', () => {
  const directory = temporaryDirectory();
  try {
    const store = memory.createMemoryStore(directory);
    const privateMessage = {
      chatId: '233200000001@s.whatsapp.net',
      from: '233200000001@s.whatsapp.net'
    };
    const groupMessage = {
      chatId: '123456789@g.us',
      from: '123456789@g.us',
      key: { participant: '233200000001@s.whatsapp.net' }
    };
    assert.equal(
      store.getIdentity({ phone: '233200000099', message: privateMessage }),
      store.getIdentity({ phone: '233200000099', message: groupMessage })
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('refuses group identity when Baileys does not identify the sender', () => {
  const directory = temporaryDirectory();
  try {
    const store = memory.createMemoryStore(directory);
    assert.equal(store.getIdentity({
      phone: '233200000099',
      message: { chatId: '123456789@g.us' }
    }), null);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('supports opt-out and clears queued messages', () => {
  const directory = temporaryDirectory();
  try {
    const store = memory.createMemoryStore(directory);
    for (let index = 0; index < 5; index += 1) store.enqueue('account|person', 'Message ' + index);
    store.setEnabled('account|person', false);
    assert.equal(store.isEnabled('account|person'), false);
    assert.equal(store.takeBatch('account|person').length, 0);
    store.setEnabled('account|person', true);
    assert.equal(store.isEnabled('account|person'), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('deduplicates memories and limits each participant to forty', () => {
  const directory = temporaryDirectory();
  try {
    const store = memory.createMemoryStore(directory);
    const owner = 'account|person';
    store.add(owner, [{ category: 'interest', fact: 'I like coding.' }]);
    store.add(owner, [{ category: 'interest', fact: 'I like coding.' }]);
    assert.equal(store.list(owner).length, 1);

    store.add(owner, Array.from({ length: 8 }, (_, index) => ({
      category: 'goal',
      fact: 'My goal is item number ' + index + '.'
    })));
    store.add(owner, Array.from({ length: 8 }, (_, index) => ({
      category: 'project',
      fact: 'I am working on project number ' + index + '.'
    })));
    store.add(owner, Array.from({ length: 8 }, (_, index) => ({
      category: 'preference',
      fact: 'I prefer option number ' + index + '.'
    })));
    store.add(owner, Array.from({ length: 8 }, (_, index) => ({
      category: 'communication',
      fact: 'I prefer response style number ' + index + '.'
    })));
    store.add(owner, Array.from({ length: 7 }, (_, index) => ({
      category: 'interest',
      fact: 'I enjoy another subject number ' + index + '.'
    })));
    assert.equal(store.list(owner).length, 40);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('blocks sensitive memory content and unsupported categories', () => {
  const directory = temporaryDirectory();
  try {
    const store = memory.createMemoryStore(directory);
    store.add('account|person', [
      { category: 'preference', fact: 'My API key is sk-12345678901234567890' },
      { category: 'health', fact: 'I have a medical condition.' },
      { category: 'interest', fact: 'I enjoy open-source software.' }
    ]);
    assert.deepEqual(store.list('account|person').map(item => item.fact), [
      'I enjoy open-source software.'
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('identifies sensitive credential and personal information', () => {
  assert.equal(memory.isSensitiveText('My password is abc123'), true);
  assert.equal(memory.isSensitiveText('My political party is X'), true);
  assert.equal(memory.isSensitiveText('I have a medical condition'), true);
  assert.equal(memory.isSensitiveText('I enjoy building websites'), false);
});

test('batches messages and respects extraction cooldown', () => {
  const directory = temporaryDirectory();
  try {
    const store = memory.createMemoryStore(directory);
    for (let index = 0; index < 4; index += 1) store.enqueue('account|person', 'Message ' + index);
    assert.equal(store.takeBatch('account|person').length, 0);
    store.enqueue('account|person', 'Message 4');
    assert.equal(store.shouldExtract('account|person', 1000000), true);
    assert.equal(store.takeBatch('account|person').length, 5);
    assert.equal(store.shouldExtract('account|person', 1000001), false);
    assert.equal(store.shouldExtract('account|person', 1000000 + memory.EXTRACTION_COOLDOWN_MS), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
