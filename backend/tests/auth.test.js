'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  safeEqual,
  createSession,
  verifySession,
  parseCookies,
  getBearerSession,
  isAllowedOrigin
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

test('bearer authorization header is parsed without accepting other schemes', () => {
  assert.equal(getBearerSession({ headers: { authorization: 'Bearer abc.def' } }), 'abc.def');
  assert.equal(getBearerSession({ headers: { authorization: 'Basic abc' } }), '');
});

test('cross-origin dashboard access requires an exact allowlisted origin', () => {
  const previous = process.env.ADMIN_ALLOWED_ORIGINS;
  process.env.ADMIN_ALLOWED_ORIGINS = 'https://dashboard.example';
  assert.equal(isAllowedOrigin('https://dashboard.example', 'api.example'), true);
  assert.equal(isAllowedOrigin('https://attacker.example', 'api.example'), false);
  assert.equal(isAllowedOrigin('https://api.example', 'api.example'), true);
  if (previous === undefined) delete process.env.ADMIN_ALLOWED_ORIGINS;
  else process.env.ADMIN_ALLOWED_ORIGINS = previous;
});
