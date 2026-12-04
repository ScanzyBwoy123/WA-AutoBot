'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  safeEqual,
  createSession,
  verifySession,
  parseCookies
} = require('../middleware/adminAuth');

test('credential comparison is exact and rejects unequal lengths', () => {
  assert.equal(safeEqual('secret', 'secret'), true);
  assert.equal(safeEqual('secret', 'secrets'), false);
  assert.equal(safeEqual('', ''), true);
});

test('signed sessions verify and expire', () => {
  const secret = 'a-test-session-secret-that-is-long-enough';
  const now = 1_800_000_000_000;
  const token = createSession(secret, now);
  assert.equal(verifySession(token, secret, now), true);
  assert.equal(verifySession(token, 'different-secret', now), false);
  assert.equal(verifySession(token, secret, now + 5 * 60 * 60 * 1000), false);
});

test('cookie parser handles encoded values', () => {
  assert.deepEqual(parseCookies('one=1; wa_admin_session=abc%2Edef'), {
    one: '1',
    wa_admin_session: 'abc.def'
  });
});
