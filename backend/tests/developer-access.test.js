'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('developer allowlist grants unlimited access to both configured personal numbers only', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-autobot-dev-access-'));
  const previous = {
    WA_DATA_DIR: process.env.WA_DATA_DIR,
    DEV_MODE: process.env.DEV_MODE,
    DEV_TEST_PHONES: process.env.DEV_TEST_PHONES,
    DEV_TEST_PHONE: process.env.DEV_TEST_PHONE
  };

  process.env.WA_DATA_DIR = dataDir;
  process.env.DEV_MODE = 'true';
  process.env.DEV_TEST_PHONES = '233554279349, 233597650556';
  delete process.env.DEV_TEST_PHONE;

  try {
    const modulePath = require.resolve('../services/multiAccountService');
    delete require.cache[modulePath];
    const service = require('../services/multiAccountService');

    for (const phone of ['233554279349', '233597650556']) {
      service.accounts.set(phone, {
        phone,
        status: 'expired',
        trialExpiresAt: '2026-01-01T00:00:00.000Z',
        paid: false
      });

      const access = service.getAccountAccess(phone);
      assert.equal(access.allowed, true);
      assert.equal(access.reason, 'DEVELOPER_TEST');
      assert.equal(access.remainingTime, 'Unlimited test access');
      assert.equal(service.isAccountActive(phone), true);
    }

    service.accounts.set('233500000000', {
      phone: '233500000000',
      status: 'expired',
      trialExpiresAt: '2026-01-01T00:00:00.000Z',
      paid: false
    });

    const customerAccess = service.getAccountAccess('233500000000');
    assert.equal(customerAccess.allowed, false);
    assert.equal(customerAccess.reason, 'INACTIVE');
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
