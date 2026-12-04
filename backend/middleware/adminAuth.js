'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'wa_admin_session';
const SESSION_TTL_SECONDS = 4 * 60 * 60;

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''), 'utf8');
  const b = Buffer.from(String(right || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function createSession(secret, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS
  })).toString('base64url');
  return payload + '.' + sign(payload, secret);
}

function verifySession(value, secret, now = Date.now()) {
  if (!value || !secret) return false;
  const parts = String(value).split('.');
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  if (!safeEqual(signature, sign(payload, secret))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isFinite(data.exp) && data.exp > Math.floor(now / 1000);
  } catch (_) {
    return false;
  }
}

function parseCookies(header = '') {
  return String(header).split(';').reduce((cookies, item) => {
    const index = item.indexOf('=');
    if (index > 0) {
      const key = item.slice(0, index).trim();
      const value = item.slice(index + 1).trim();
      try { cookies[key] = decodeURIComponent(value); } catch (_) {}
    }
    return cookies;
  }, {});
}

function cookieOptions() {
  const secure = process.env.NODE_ENV === 'production';
  return [
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=' + SESSION_TTL_SECONDS,
    ...(secure ? ['Secure'] : [])
  ].join('; ');
}

function requireAdmin(req, res, next) {
  const secret = process.env.SESSION_SECRET;
  const adminToken = process.env.ADMIN_API_TOKEN;
  if (!secret || !adminToken) {
    return res.status(503).json({
      success: false,
      error: 'Admin authentication is not configured.'
    });
  }

  const cookies = parseCookies(req.headers.cookie);
  if (!verifySession(cookies[COOKIE_NAME], secret)) {
    return res.status(401).json({
      success: false,
      authenticated: false,
      error: 'Administrator authentication required.'
    });
  }

  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    if (origin) {
      try {
        if (new URL(origin).host !== req.get('host')) {
          return res.status(403).json({
            success: false,
            error: 'Cross-origin request rejected.'
          });
        }
      } catch (_) {
        return res.status(403).json({
          success: false,
          error: 'Invalid request origin.'
        });
      }
    }
    if (req.get('sec-fetch-site') === 'cross-site') {
      return res.status(403).json({
        success: false,
        error: 'Cross-site request rejected.'
      });
    }
  }

  return next();
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', COOKIE_NAME + '=' +
    encodeURIComponent(token) + '; ' + cookieOptions());
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', COOKIE_NAME +
    '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' +
    (secure ? '; Secure' : ''));
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_SECONDS,
  safeEqual,
  createSession,
  verifySession,
  parseCookies,
  requireAdmin,
  setSessionCookie,
  clearSessionCookie
};
