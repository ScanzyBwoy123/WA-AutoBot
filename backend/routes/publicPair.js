'use strict';

const crypto = require('node:crypto');
const express = require('express');
const router = express.Router();
const multiAccountService = require('../services/multiAccountService');
const multiAccountWhatsApp = require('../services/multiAccountWhatsAppService');

const windows = new Map();
const pairingSessions = new Map();
const PAIR_SESSION_TTL_MS = 15 * 60 * 1000;

function createPairSession(phone) {
  const now = Date.now();
  for (const [token, session] of pairingSessions) {
    if (session.expiresAt <= now) pairingSessions.delete(token);
  }
  const token = crypto.randomBytes(24).toString('hex');
  pairingSessions.set(token, { phone, expiresAt: now + PAIR_SESSION_TTL_MS });
  return token;
}

function requirePairSession(req, res, next) {
  const phone = normalizePhone(req);
  const token = String(req.get('x-pair-session') || '');
  const session = pairingSessions.get(token);
  if (!session || session.expiresAt <= Date.now() || session.phone !== phone) {
    if (session && session.expiresAt <= Date.now()) pairingSessions.delete(token);
    return res.status(401).json({
      success: false,
      message: 'Your pairing session has expired. Enter your number again.'
    });
  }
  return next();
}

function rateLimit({ key, limit, windowMs, message }) {
  return (req, res, next) => {
    const now = Date.now();
    const bucketKey = key(req);
    const current = windows.get(bucketKey);
    if (!current || current.resetAt <= now) {
      windows.set(bucketKey, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (current.count >= limit) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((current.resetAt - now) / 1000))));
      return res.status(429).json({ success: false, message });
    }
    current.count += 1;
    return next();
  };
}

const clientIp = req => req.ip || req.socket?.remoteAddress || 'unknown';
const normalizePhone = req => multiAccountService.normalizeNumber(req.params.phone || req.body?.phone || '');

const registerLimit = rateLimit({
  key: req => 'register:' + clientIp(req),
  limit: 12,
  windowMs: 60 * 60 * 1000,
  message: 'Too many registration attempts. Please try again later.'
});

const startIpLimit = rateLimit({
  key: req => 'start-ip:' + clientIp(req),
  limit: 20,
  windowMs: 15 * 60 * 1000,
  message: 'Too many connection attempts from this network. Please wait and try again.'
});

const statusLimit = rateLimit({
  key: req => 'status:' + clientIp(req),
  limit: 300,
  windowMs: 15 * 60 * 1000,
  message: 'Too many status checks. Please wait before checking again.'
});

router.post('/register', registerLimit, (req, res) => {
  try {
    const phone = normalizePhone(req);
    if (!multiAccountService.isValidPhoneNumber(phone)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid WhatsApp number with its country code.'
      });
    }

    const result = multiAccountService.createAccount(phone);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message || 'Unable to register this number.'
      });
    }

    const sessionToken = createPairSession(phone);
    return res.status(result.existing ? 200 : 201).json({
      success: true,
      existing: result.existing === true,
      sessionToken,
      message: result.existing ? 'Account found.' : 'Account registered.'
    });
  } catch (error) {
    console.error('[Public Pair] Registration failed:', error?.message || error);
    return res.status(500).json({
      success: false,
      message: 'Unable to register this number right now.'
    });
  }
});

router.post('/start/:phone', requirePairSession, startIpLimit, rateLimit({
  key: req => 'start-phone:' + normalizePhone(req),
  limit: 5,
  windowMs: 10 * 60 * 1000,
  message: 'Too many pairing attempts for this number. Please wait before trying again.'
}), async (req, res) => {
  try {
    const phone = normalizePhone(req);
    if (!multiAccountService.isValidPhoneNumber(phone)) {
      return res.status(400).json({ success: false, message: 'Invalid WhatsApp number.' });
    }

    const account = multiAccountService.getAccount(phone);
    if (!account) {
      return res.status(404).json({ success: false, message: 'Register this number first.' });
    }

    const access = multiAccountService.getAccountAccess(phone);
    if (!access.allowed) {
      return res.status(403).json({
        success: false,
        reason: access.reason,
        message: access.message
      });
    }

    if (multiAccountWhatsApp.isConnected(phone)) {
      return res.status(200).json({
        success: true,
        connected: true,
        message: 'This WhatsApp number is already connected.'
      });
    }

    if (multiAccountWhatsApp.connecting.has(phone)) {
      const current = multiAccountWhatsApp.getPairingCode(phone);
      return res.status(202).json({
        success: true,
        connecting: true,
        pairingCode: current.pairingCode || null,
        message: current.pairingCode ? 'Pairing code is ready.' : 'Preparing your WhatsApp pairing code.'
      });
    }

    const result = await multiAccountWhatsApp.startAccount(phone);
    return res.status(200).json({
      success: true,
      connected: result.connected === true,
      connecting: result.connecting === true,
      pairingCode: result.pairingCode || null,
      message: result.message || 'WhatsApp connection started.'
    });
  } catch (error) {
    console.error('[Public Pair] Start failed:', error?.message || error);
    return res.status(500).json({
      success: false,
      message: 'Unable to start WhatsApp pairing. Please try again.'
    });
  }
});

router.get('/status/:phone', requirePairSession, statusLimit, (req, res) => {
  try {
    const phone = normalizePhone(req);
    if (!multiAccountService.isValidPhoneNumber(phone)) {
      return res.status(400).json({ success: false, message: 'Invalid WhatsApp number.' });
    }

    const account = multiAccountService.getAccount(phone);
    if (!account) {
      return res.status(404).json({ success: false, message: 'Account not found.' });
    }

    const access = multiAccountService.getAccountAccess(phone);
    if (!access.allowed) {
      return res.status(403).json({
        success: false,
        reason: access.reason,
        message: access.message
      });
    }

    const status = multiAccountWhatsApp.getStatus(phone);
    return res.status(200).json({
      success: true,
      data: {
        connected: status.connected === true,
        connecting: status.connecting === true,
        status: status.status,
        pairingCode: status.connected ? null : (status.pairingCode || null)
      }
    });
  } catch (error) {
    console.error('[Public Pair] Status check failed:', error?.message || error);
    return res.status(500).json({
      success: false,
      message: 'Unable to check WhatsApp connection status.'
    });
  }
});

module.exports = router;
