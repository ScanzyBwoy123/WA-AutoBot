'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const statusEngine = require('../services/statusEngine');

test('Baileys status worker processes statuses privately and still reacts', async () => {
  const client = new EventEmitter();
  const calls = [];
  client.readMessages = async keys => calls.push(['read', keys]);
  const key = {
    remoteJid: 'status@broadcast',
    participant: '233555000222@s.whatsapp.net',
    id: 'status-message-1',
    fromMe: false
  };
  const message = {
    key,
    raw: { key },
    id: { id: key.id, _serialized: 'false_status@broadcast_status-message-1' },
    from: 'status@broadcast',
    author: key.participant,
    isStatus: true,
    async react(emoji) { calls.push(['react', emoji]); }
  };

  statusEngine.start('233555000111', client, {
    autoView: true,
    autoLike: true,
    emoji: '🔥'
  });

  client.emit('message', message);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.some(call => call[0] === 'read'), false);
  const reaction = calls.find(call => call[0] === 'react');
  assert.equal(typeof reaction?.[1], 'string');
  assert.equal(reaction?.[1].length > 0, true);
  assert.equal(statusEngine.getStatus('233555000111').running, true);

  statusEngine.stop('233555000111');
  assert.equal(statusEngine.getStatus('233555000111').running, false);
});
