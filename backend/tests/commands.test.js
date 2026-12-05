'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const router = require('../../commands');

test('command aliases register without replacing built-ins', () => {
  for (const alias of [
    'music',
    'creator',
    'developer',
    'helpdesk',
    'contact',
    'viewonce',
    'botinfo'
  ]) {
    assert.ok(router.getCommand(alias), `expected .${alias} to be registered`);
  }

  assert.equal(
    router.getCommand('music'),
    router.getCommand('song')
  );
  assert.equal(
    router.getCommand('creator'),
    router.getCommand('owner')
  );
  assert.equal(
    router.getCommand('helpdesk'),
    router.getCommand('support')
  );
  assert.equal(
    router.getCommand('viewonce'),
    router.getCommand('vv')
  );

  // .info is a built-in account/bot information command.
  assert.equal(
    router.getCommand('info').execute,
    router.infoCommand
  );
  assert.notEqual(
    router.getCommand('botinfo'),
    router.getCommand('info')
  );
});

test('.pairstatus reports state without requesting a pairing code', async () => {
  let pairingCodeRequested = false;
  const context = {
    phone: '233501234567',
    multiAccountService: {
      getStatus(phone) {
        assert.equal(phone, '233501234567');
        return {
          exists: true,
          status: 'trial',
          connected: false,
          connecting: true
        };
      }
    },
    service: {
      requestPairingCode() {
        pairingCodeRequested = true;
        throw new Error('must not request a pairing code');
      }
    }
  };

  const result = await router.execute(context, '.pairstatus');

  assert.match(result, /PAIRING STATUS/);
  assert.match(result, /Pairing\/connection in progress/);
  assert.equal(pairingCodeRequested, false);
});

test('.play receives the standard (context, args) handler arguments', async () => {
  const previousKey = process.env.MEDIA_API_KEY;
  process.env.MEDIA_API_KEY = 'test-only';

  try {
    const result = await router.execute(
      { phone: '233501234567' },
      '.play audio sample track'
    );

    assert.match(result, /Searching audio for "sample track"/);
  } finally {
    if (previousKey === undefined) {
      delete process.env.MEDIA_API_KEY;
    } else {
      process.env.MEDIA_API_KEY = previousKey;
    }
  }
});

test('active Auto View and Auto Like handlers accept context before args', async () => {
  const context = {
    phone: '233501234567',
    accountService: {
      getAccount() {
        return {
          autoView: true,
          autoViewStatus: true,
          autoLike: true,
          reaction: '❤️'
        };
      }
    },
    service: {
      getStatusAutomation() {
        return {
          running: true,
          autoView: true,
          autoLike: true,
          emoji: '❤️'
        };
      }
    }
  };

  const autoView = await router.execute(context, '.autoview status');
  const autoLike = await router.execute(context, '.autolike status');

  assert.match(autoView, /AUTO VIEW STATUS/);
  assert.match(autoLike, /AUTO LIKE STATUS/);
});


test('.pair registers an explicitly supplied new number before requesting its code', async () => {
  const registered = new Map();
  let createCalls = 0;
  let requestedPhone = null;

  const accountService = {
    isValidPhoneNumber(phone) {
      return /^233\d{9}$/.test(phone);
    },
    getAccount(phone) {
      return registered.get(phone) || null;
    },
    createAccount(phone) {
      createCalls += 1;
      const account = { phone, status: 'trial' };
      registered.set(phone, account);
      return { success: true, existing: false, account };
    }
  };

  const result = await router.execute({
    phone: '233554279349',
    message: { fromMe: true, chatId: '233554279349@s.whatsapp.net' },
    multiAccountService: accountService,
    service: {
      async isOwnerSelfChat(phone, message) {
        return phone === '233554279349' && message.fromMe === true;
      },
      requestPairingCode(phone) {
        requestedPhone = phone;
        assert.ok(registered.has(phone), 'target must be registered before pairing');
        return { success: true, pairingCode: '123-456' };
      }
    }
  }, '.pair 233501234567');

  assert.equal(createCalls, 1);
  assert.equal(requestedPhone, '233501234567');
  assert.match(result, /123-456/);
});


test('.pair withholds the pairing code outside the verified owner self-chat', async () => {
  const result = await router.execute({
    phone: '233554279349',
    message: { fromMe: true, chatId: '233500000001@s.whatsapp.net' },
    service: {
      async isOwnerSelfChat() {
        return false;
      },
      requestPairingCode() {
        return { success: true, pairingCode: 'PRIVATE-123' };
      }
    }
  }, '.pair');

  assert.match(result, /Pairing code withheld/);
  assert.doesNotMatch(result, /PRIVATE-123/);
});

test('.status never exposes a pairing code', async () => {
  const result = await router.execute({
    phone: '233554279349',
    service: {
      getStatus() {
        return {
          status: 'connecting',
          connected: false,
          pairingCode: 'PRIVATE-456',
          autoView: false,
          autoLike: false
        };
      }
    }
  }, '.status');

  assert.match(result, /ACCOUNT STATUS/);
  assert.doesNotMatch(result, /PRIVATE-456/);
});

test('.pair reuses an existing target account without resetting its trial', async () => {
  const account = { phone: '233501234567', status: 'expired' };
  let createCalls = 0;

  const result = await router.execute({
    phone: '233554279349',
    multiAccountService: {
      isValidPhoneNumber: () => true,
      getAccount: () => account,
      createAccount() {
        createCalls += 1;
        return { success: true };
      }
    },
    service: {
      requestPairingCode() {
        throw new Error('Your trial has expired.');
      }
    }
  }, '.pair 233501234567');

  assert.equal(createCalls, 0);
  assert.match(result, /Your trial has expired/);
});


test('.poll sends a native single-choice poll to a WhatsApp group', async () => {
  let sent = null;
  const result = await router.execute({
    chatId: '120363000000000000@g.us',
    message: { from: '120363000000000000@g.us' },
    client: {
      async sendMessage(chatId, content) {
        sent = { chatId, content };
      }
    }
  }, '.poll "Where should we meet?" "Accra" "Kumasi" "Tamale"');

  assert.equal(result, null);
  assert.equal(sent.chatId, '120363000000000000@g.us');
  assert.deepEqual(sent.content.poll, {
    name: 'Where should we meet?',
    values: ['Accra', 'Kumasi', 'Tamale'],
    selectableCount: 1
  });
});

test('.poll rejects private chats and invalid option counts', async () => {
  const privateResult = await router.execute({
    message: { from: '233501234567@s.whatsapp.net' },
    client: { sendMessage() { throw new Error('must not send'); } }
  }, '.poll "Question?" "Yes" "No"');
  assert.match(privateResult, /only be used inside a WhatsApp group/);

  const invalidResult = await router.execute({
    message: { from: '120363000000000000@g.us' },
    client: { sendMessage() { throw new Error('must not send'); } }
  }, '.poll "Question?" "Yes"');
  assert.match(invalidResult, /Provide 2–12 options/);
});


test('.vv privately forwards quoted ordinary media to the connected owner inbox without replying in chat', async () => {
  let destination = null;
  let forwarded = null;
  const result = await router.execute({
    message: {
      fromMe: true,
      async downloadQuotedMedia() {
        return { mimetype: 'image/png', data: Buffer.from('ordinary-image').toString('base64') };
      }
    },
    client: {
      info: { wid: { _serialized: '233554279349@s.whatsapp.net' } },
      async sendMessage(jid, media) {
        destination = jid;
        forwarded = media;
      }
    }
  }, '.vv');

  assert.equal(result, null);
  assert.equal(destination, '233554279349@s.whatsapp.net');
  assert.equal(Buffer.from(forwarded.data, 'base64').toString(), 'ordinary-image');
});

test('.vv refuses messages not sent by the connected account owner', async () => {
  let sendCalled = false;
  const result = await router.execute({
    message: {
      fromMe: false,
      async downloadQuotedMedia() {
        throw new Error('must not download');
      }
    },
    client: {
      info: { wid: { _serialized: '233554279349@s.whatsapp.net' } },
      async sendMessage() { sendCalled = true; }
    }
  }, '.vv');

  assert.match(result, /Use .vv from your own WhatsApp account/);
  assert.equal(sendCalled, false);
});

test('.vv reports that view-once media cannot be forwarded', async () => {
  let sendCalled = false;
  const result = await router.execute({
    message: {
      fromMe: true,
      async downloadQuotedMedia() {
        throw new Error('View-once media is protected and cannot be downloaded or forwarded.');
      }
    },
    client: {
      info: { wid: { _serialized: '233554279349@s.whatsapp.net' } },
      async sendMessage() { sendCalled = true; }
    }
  }, '.vv');

  assert.match(result, /View-once media is protected/);
  assert.equal(sendCalled, false);
});
