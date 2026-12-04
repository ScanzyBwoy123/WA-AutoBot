'use strict';

const express = require('express');
const {
  safeEqual,
  createSession,
  verifySession,
  parseCookies,
  getBearerSession,
  COOKIE_NAME,
  requireAdmin,
  setSessionCookie,
  clearSessionCookie
} = require('../middleware/adminAuth');

const router = express.Router();
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function allowLogin(ip) {
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || now - current.startedAt > WINDOW_MS) {
    attempts.set(ip, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= MAX_ATTEMPTS;
}

router.post('/login', (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!allowLogin(ip)) {
    return res.status(429).json({
      success: false,
      error: 'Too many login attempts. Try again later.'
    });
  }

  const expected = process.env.ADMIN_API_TOKEN;
  const sessionSecret = process.env.SESSION_SECRET;
  if (!expected || !sessionSecret || sessionSecret.length < 32) {
    return res.status(503).json({
      success: false,
      error: 'Admin authentication is not configured correctly.'
    });
  }

  if (!safeEqual(req.body?.token, expected)) {
    return res.status(401).json({
      success: false,
      authenticated: false,
      error: 'Invalid administrator credential.'
    });
  }

  attempts.delete(ip);
  const sessionToken = createSession(sessionSecret);
  setSessionCookie(res, sessionToken);
  return res.status(200).json({
    success: true,
    authenticated: true,
    sessionToken
  });
});

router.get('/me', (req, res) => {
  const secret = process.env.SESSION_SECRET;
  const cookie = parseCookies(req.headers.cookie)[COOKIE_NAME];
  const bearer = getBearerSession(req);
  const authenticated = Boolean(
    process.env.ADMIN_API_TOKEN &&
    secret &&
    (bearer ? verifySession(bearer, secret) : verifySession(cookie, secret))
  );
  return res.status(200).json({ success: true, authenticated });
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  return res.status(200).json({ success: true, authenticated: false });
});

module.exports = router;
