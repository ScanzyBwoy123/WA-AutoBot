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
