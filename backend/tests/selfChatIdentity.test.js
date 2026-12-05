'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeJid, isOwnerSelfChat } = require('../services/selfChatIdentity');

test('normalizes legacy c.us and device-qualified JIDs', () => {
  assert.equal(normalizeJid('233554279349:4@c.us'), '233554279349@s.whatsapp.net');
});

test('recognizes owner self-chat through the alternate PN JID', async () => {
  const result = await isOwnerSelfChat({
    ownerJid: '233554279349@s.whatsapp.net',
    message: {
      fromMe: true,
      chatId: '61521547780178@lid',
      from: '61521547780178@lid',
      key: {
        remoteJid: '61521547780178@lid',
        remoteJidAlt: '233554279349@s.whatsapp.net'
      }
    }
  });
  assert.equal(result, true);
});

test('recognizes owner self-chat through Baileys cached LID mapping', async () => {
  const result = await isOwnerSelfChat({
    ownerJid: '233554279349@s.whatsapp.net',
    message: {
      fromMe: true,
      chatId: '61521547780178@lid',
      from: '61521547780178@lid'
    },
    lidMapping: {
      getPNForLID: async lid =>
        lid === '61521547780178@lid' ? '233554279349@s.whatsapp.net' : null
    }
  });
  assert.equal(result, true);
});

test('rejects messages not sent by this account', async () => {
  const result = await isOwnerSelfChat({
    ownerJid: '233554279349@s.whatsapp.net',
    message: {
      fromMe: false,
      chatId: '233554279349@s.whatsapp.net',
      from: '233554279349@s.whatsapp.net'
    }
  });
  assert.equal(result, false);
});

test('rejects another private chat and group chats', async () => {
  const otherPrivate = await isOwnerSelfChat({
    ownerJid: '233554279349@s.whatsapp.net',
    message: {
      fromMe: true,
      chatId: '233500000001@s.whatsapp.net',
      from: '233500000001@s.whatsapp.net'
    }
  });
  const group = await isOwnerSelfChat({
    ownerJid: '233554279349@s.whatsapp.net',
    message: {
      fromMe: true,
      chatId: '123456@g.us',
      from: '123456@g.us',
      key: { remoteJidAlt: '233554279349@s.whatsapp.net' }
    }
  });
  assert.equal(otherPrivate, false);
  assert.equal(group, false);
});
