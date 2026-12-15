'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createStatusGrowthEngine } = require('../services/statusGrowthEngine');

function makeEngine(getSocket = () => null) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-status-growth-'));
  const engine = createStatusGrowthEngine({
    dataDirectory: directory,
    getSocket,
    now: () => Date.parse('2026-12-15T12:00:00.000Z')
  });
  return {
    engine,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true })
  };
}

test('requires explicit customer opt-in and stores an audience entry', () => {
  const fixture = makeEngine();
  try {
    assert.throws(
      () => fixture.engine.addAudience('233554279349', { phone: '233501234567' }),
      /opt-in confirmation/
    );
    const entry = fixture.engine.addAudience('233554279349', {
      phone: '+233 50 123 4567',
      consent: true
    });
    assert.equal(entry.phone, '233501234567');
    assert.equal(entry.active, true);
    assert.equal(fixture.engine.listAudience('233554279349').length, 1);
  } finally {
    fixture.cleanup();
  }
});

test('publishes only to currently opted-in recipients and reports submission', async () => {
  let sent;
  const socket = {
    user: { id: '233554279349@s.whatsapp.net' },
    async sendMessage(jid, content, options) {
      sent = { jid, content, options };
      return { key: { id: 'status-message-1' } };
    }
  };
  const fixture = makeEngine(() => socket);
  try {
    fixture.engine.addAudience('233554279349', {
      phone: '233501234567',
      consent: true
    });
    fixture.engine.addAudience('233554279349', {
      phone: '233501234568',
      consent: true
    });
    fixture.engine.removeAudience('233554279349', '233501234568');

    const campaign = fixture.engine.createCampaign({
      accountPhone: '233554279349',
      text: 'New products available today.'
    });
    await fixture.engine.tick();

    assert.equal(sent.jid, 'status@broadcast');
    assert.equal(sent.content.text, 'New products available today.');
    assert.deepEqual(sent.options.statusJidList, ['233501234567@s.whatsapp.net']);
    assert.equal(sent.options.broadcast, true);
    const saved = fixture.engine.listCampaigns('233554279349')
      .find(item => item.id === campaign.id);
    assert.equal(saved.status, 'submitted');
    assert.equal(saved.recipientCount, 2);
  } finally {
    fixture.cleanup();
  }
});

test('refuses campaign creation when the account has no opted-in audience', () => {
  const fixture = makeEngine();
  try {
    assert.throws(
      () => fixture.engine.createCampaign({
        accountPhone: '233554279349',
        text: 'Promotion'
      }),
      /No opted-in customers/
    );
  } finally {
    fixture.cleanup();
  }
});
