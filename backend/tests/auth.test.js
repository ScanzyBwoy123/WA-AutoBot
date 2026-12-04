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

function mockResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test('admin middleware rejects requests when required secrets are missing', t => {
  const previousSecret = process.env.SESSION_SECRET;
  const previousToken = process.env.ADMIN_API_TOKEN;
  delete process.env.SESSION_SECRET;
  delete process.env.ADMIN_API_TOKEN;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
    if (previousToken === undefined) delete process.env.ADMIN_API_TOKEN;
    else process.env.ADMIN_API_TOKEN = previousToken;
  });

  const { requireAdmin } = require('../middleware/adminAuth');
  const res = mockResponse();
  let called = false;
  requireAdmin({ headers: {}, method: 'GET', get: () => '' }, res, () => { called = true; });

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.success, false);
  assert.equal(called, false);
});

test('admin middleware rejects missing and invalid sessions', t => {
  const previousSecret = process.env.SESSION_SECRET;
  const previousToken = process.env.ADMIN_API_TOKEN;
  process.env.SESSION_SECRET = 'middleware-test-secret-long-enough';
  process.env.ADMIN_API_TOKEN = 'admin-test-token';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
    if (previousToken === undefined) delete process.env.ADMIN_API_TOKEN;
    else process.env.ADMIN_API_TOKEN = previousToken;
  });

  const { requireAdmin } = require('../middleware/adminAuth');
  for (const authorization of ['', 'Bearer invalid.session']) {
    const res = mockResponse();
    let called = false;
    requireAdmin(
      { headers: { authorization }, method: 'GET', get: () => '' },
      res,
      () => { called = true; }
    );
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.authenticated, false);
    assert.equal(called, false);
  }
});

test('admin middleware accepts a valid signed bearer session', t => {
  const previousSecret = process.env.SESSION_SECRET;
  const previousToken = process.env.ADMIN_API_TOKEN;
  const secret = 'middleware-test-secret-long-enough';
  process.env.SESSION_SECRET = secret;
  process.env.ADMIN_API_TOKEN = 'admin-test-token';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
    if (previousToken === undefined) delete process.env.ADMIN_API_TOKEN;
    else process.env.ADMIN_API_TOKEN = previousToken;
  });

  const { requireAdmin, createSession } = require('../middleware/adminAuth');
  const res = mockResponse();
  let called = false;
  requireAdmin(
    {
      headers: { authorization: 'Bearer ' + createSession(secret) },
      method: 'GET',
      get: () => ''
    },
    res,
    () => { called = true; }
  );

  assert.equal(called, true);
  assert.equal(res.statusCode, 200);
});

test('cookie-authenticated mutations reject untrusted origins', t => {
  const previousSecret = process.env.SESSION_SECRET;
  const previousToken = process.env.ADMIN_API_TOKEN;
  const previousOrigins = process.env.ADMIN_ALLOWED_ORIGINS;
  const secret = 'middleware-test-secret-long-enough';
  process.env.SESSION_SECRET = secret;
  process.env.ADMIN_API_TOKEN = 'admin-test-token';
  process.env.ADMIN_ALLOWED_ORIGINS = '';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
    if (previousToken === undefined) delete process.env.ADMIN_API_TOKEN;
    else process.env.ADMIN_API_TOKEN = previousToken;
    if (previousOrigins === undefined) delete process.env.ADMIN_ALLOWED_ORIGINS;
    else process.env.ADMIN_ALLOWED_ORIGINS = previousOrigins;
  });

  const { requireAdmin, createSession, COOKIE_NAME } = require('../middleware/adminAuth');
  const cookie = COOKIE_NAME + '=' + encodeURIComponent(createSession(secret));
  const res = mockResponse();
  let called = false;
  requireAdmin(
    {
      headers: { cookie },
      method: 'POST',
      get: name => name === 'origin' ? 'https://attacker.example' : 'api.example'
    },
    res,
    () => { called = true; }
  );

  assert.equal(res.statusCode, 403);
  assert.equal(called, false);
});

