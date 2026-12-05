'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isEligiblePrivateMessage,
  handleIncomingMessage
} = require('../services/conversationalAI');

function message(overrides = {}) {
  return {
    from: '15550001111@s.whatsapp.net',
    chatId: '15550001111@s.whatsapp.net',
    fromMe: false,
    isStatus: false,
    body: 'Hello there',
    reply: async () => {},
    ...overrides
  };
}

test('accepts ordinary private incoming messages', () => {
  assert.equal(isEligiblePrivateMessage(message()), true);
});

test('ignores group, status, self-authored and command messages', () => {
  assert.equal(isEligiblePrivateMessage(message({ chatId: '123@g.us', from: '123@g.us' })), false);
  assert.equal(isEligiblePrivateMessage(message({ chatId: 'status@broadcast', from: 'status@broadcast' })), false);
  assert.equal(isEligiblePrivateMessage(message({ fromMe: true })), false);
  assert.equal(isEligiblePrivateMessage(message({ body: '.help' })), false);
});

test('does not call AI when the account AI setting is off', async () => {
  let called = false;
  const result = await handleIncomingMessage({
    phone: '15550000000',
    message: message(),
    accountService: {
      getAccount: () => ({ aiEnabled: false }),
      checkAccount: () => ({ active: true })
    },
    aiProvider: { askQuestion: async () => { called = true; } }
  });
  assert.equal(result.handled, false);
  assert.equal(called, false);
});

test('replies naturally and uses the isolated conversation identity', async () => {
  let captured;
  let replyText = '';
  const incoming = message({
    reply: async text => { replyText = text; }
  });
  const aiProvider = {
    getAskConversationId: context => [context.phone, context.message.chatId].join('|'),
    getAskMemoryIdentity: () => 'memory-identity',
    askQuestion: async options => {
      captured = options;
      return 'Hello! How can I help?';
    }
  };

  const result = await handleIncomingMessage({
    phone: '15550000000',
    message: incoming,
    accountService: {
      getAccount: () => ({ aiEnabled: true }),
      checkAccount: () => ({ active: true })
    },
    aiProvider
  });

  assert.equal(result.handled, true);
  assert.equal(captured.conversationId, '15550000000|15550001111@s.whatsapp.net');
  assert.equal(captured.memoryIdentity, 'memory-identity');
  assert.equal(replyText, 'Hello! How can I help?');
});


test('acknowledges the sender when the AI provider fails', async () => {
  let replyText = '';
  const incoming = message({
    reply: async text => { replyText = text; }
  });
  const result = await handleIncomingMessage({
    phone: '15550000000',
    message: incoming,
    accountService: {
      getAccount: () => ({ aiEnabled: true }),
      checkAccount: () => ({ active: true })
    },
    aiProvider: {
      getAskConversationId: () => 'conversation',
      getAskMemoryIdentity: () => null,
      askQuestion: async () => { throw new Error('provider timeout'); }
    }
  });

  assert.equal(result.handled, true);
  assert.equal(result.reason, 'AI_GENERATION_FAILED');
  assert.match(replyText, /I received your message/i);
  assert.doesNotMatch(replyText, /provider timeout/i);
});

test('acknowledges the sender when AI service functions are unavailable', async () => {
  let replyText = '';
  const incoming = message({
    reply: async text => { replyText = text; }
  });
  const result = await handleIncomingMessage({
    phone: '15550000000',
    message: incoming,
    accountService: {
      getAccount: () => ({ aiEnabled: true }),
      checkAccount: () => ({ active: true })
    },
    aiProvider: {}
  });

  assert.equal(result.handled, true);
  assert.equal(result.reason, 'AI_SERVICE_UNAVAILABLE');
  assert.match(replyText, /I received your message/i);
});

test('accepts fromMe messages only when explicitly identified as owner self-chat', () => {
  const selfMessage = message({
    fromMe: true,
    from: '15550000000@s.whatsapp.net',
    chatId: '15550000000@s.whatsapp.net'
  });
  assert.equal(isEligiblePrivateMessage(selfMessage), false);
  assert.equal(isEligiblePrivateMessage(selfMessage, { allowOwnerSelfChat: true }), true);
});

test('responds to an explicitly authorized owner self-chat message', async () => {
  let replyText = '';
  const selfMessage = message({
    fromMe: true,
    from: '15550000000@s.whatsapp.net',
    chatId: '15550000000@s.whatsapp.net',
    reply: async text => { replyText = text; }
  });
  const result = await handleIncomingMessage({
    phone: '15550000000',
    message: selfMessage,
    isOwnerSelfChat: true,
    accountService: {
      getAccount: () => ({ aiEnabled: true }),
      checkAccount: () => ({ active: true })
    },
    aiProvider: {
      getAskConversationId: () => 'owner-self-chat',
      getAskMemoryIdentity: () => null,
      askQuestion: async () => 'Owner self-chat is active.'
    }
  });
  assert.equal(result.handled, true);
  assert.equal(replyText, 'Owner self-chat is active.');
});
