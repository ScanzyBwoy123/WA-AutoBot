'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('../services/askConversationMemory');

test('keeps recent exchanges isolated by conversation key', () => {
  memory.clearHistory('memory-test-a');
  memory.clearHistory('memory-test-b');

  memory.saveExchange('memory-test-a', 'Question A', 'Answer A');
  memory.saveExchange('memory-test-b', 'Question B', 'Answer B');

  assert.deepEqual(memory.getHistory('memory-test-a'), [
    { role: 'user', content: 'Question A' },
    { role: 'assistant', content: 'Answer A' }
  ]);
  assert.deepEqual(memory.getHistory('memory-test-b'), [
    { role: 'user', content: 'Question B' },
    { role: 'assistant', content: 'Answer B' }
  ]);

  memory.clearHistory('memory-test-a');
  memory.clearHistory('memory-test-b');
});

test('retains no more than six exchanges', () => {
  const key = 'memory-test-limit';
  memory.clearHistory(key);

  for (let index = 1; index <= 8; index += 1) {
    memory.saveExchange(key, `Question ${index}`, `Answer ${index}`);
  }

  const history = memory.getHistory(key);
  assert.equal(history.length, 12);
  assert.equal(history[0].content, 'Question 3');
  assert.equal(history[history.length - 1].content, 'Answer 8');

  memory.clearHistory(key);
});

test('expires history after two hours without activity', () => {
  const key = 'memory-test-expiry';
  const originalNow = Date.now;
  let now = 1000000;
  Date.now = () => now;

  try {
    memory.clearHistory(key);
    memory.saveExchange(key, 'Remember this', 'Temporary answer');
    assert.equal(memory.getHistory(key).length, 2);

    now += memory.HISTORY_TTL_MS;
    assert.deepEqual(memory.getHistory(key), []);
  } finally {
    Date.now = originalNow;
    memory.clearHistory(key);
  }
});

test('builds separate conversation identifiers for different group senders', () => {
  const base = {
    phone: '233200000000',
    chatId: '123456789@g.us',
    message: {
      chatId: '123456789@g.us',
      key: { participant: '233200000001@s.whatsapp.net' }
    }
  };
  const first = memory.getConversationId(base);
  const second = memory.getConversationId({
    ...base,
    message: {
      ...base.message,
      key: { participant: '233200000002@s.whatsapp.net' }
    }
  });

  assert.notEqual(first, second);
});
