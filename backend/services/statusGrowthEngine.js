'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_AUDIENCE = 200;
const MAX_TEXT_LENGTH = 700;
const TICK_MS = 10000;

function normalizePhone(value) {
  return String(value || '').replace(/\D/g, '');
}

function createStatusGrowthEngine(options = {}) {
  const dataDirectory = options.dataDirectory ||
    path.join(process.env.WA_DATA_DIR || process.cwd(), 'status-growth');
  const dataFile = path.join(dataDirectory, 'status-growth.json');
  let activeGetSocket = options.getSocket || (() => null);
  const now = options.now || Date.now;
  let state = { version: 1, audiences: {}, campaigns: [] };
  let timer = null;
  let ticking = false;

  function persist() {
    fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const temporary = dataFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), {
      encoding: 'utf8',
      mode: 0o600
    });
    fs.renameSync(temporary, dataFile);
    try { fs.chmodSync(dataFile, 0o600); } catch (_) {}
  }

  function load() {
    if (!fs.existsSync(dataFile)) return;
    const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (!parsed || parsed.version !== 1 ||
        !parsed.audiences || typeof parsed.audiences !== 'object' ||
        !Array.isArray(parsed.campaigns)) {
      throw new Error('Status Growth data has an unsupported format.');
    }
    state = parsed;
  }

  function audienceFor(accountPhone) {
    const account = normalizePhone(accountPhone);
    if (!account) throw new Error('A valid connected WhatsApp account is required.');
    if (!Array.isArray(state.audiences[account])) state.audiences[account] = [];
    return state.audiences[account];
  }

  function listAudience(accountPhone) {
    return audienceFor(accountPhone).map(item => ({ ...item }));
  }

  function addAudience(accountPhone, input = {}) {
    const account = normalizePhone(accountPhone);
    const phone = normalizePhone(input.phone);
    if (!account || !phone || phone.length < 8 || phone.length > 15) {
      throw new Error('Enter a valid international phone number.');
    }
    if (input.consent !== true) {
      throw new Error('Customer opt-in confirmation is required before adding a recipient.');
    }
    const list = audienceFor(account);
    const existing = list.find(item => item.phone === phone);
    if (existing) {
      if (!existing.active) {
        existing.active = true;
        existing.consentedAt = new Date(now()).toISOString();
        existing.source = String(input.source || 'admin-confirmed opt-in').slice(0, 80);
        persist();
      }
      return { ...existing, alreadyExisted: true };
    }
    if (list.filter(item => item.active).length >= MAX_AUDIENCE) {
      throw new Error('Audience limit reached (200). Remove inactive contacts before adding more.');
    }
    const entry = {
      id: crypto.randomBytes(8).toString('hex'),
      phone,
      jid: phone + '@s.whatsapp.net',
      active: true,
      consentedAt: new Date(now()).toISOString(),
      source: String(input.source || 'admin-confirmed opt-in').slice(0, 80)
    };
    list.push(entry);
    persist();
    return { ...entry };
  }

  function removeAudience(accountPhone, phoneValue) {
    const phone = normalizePhone(phoneValue);
    const list = audienceFor(accountPhone);
    const item = list.find(entry => entry.phone === phone);
    if (!item) return false;
    item.active = false;
    item.optedOutAt = new Date(now()).toISOString();
    persist();
    return true;
  }

  function createCampaign(input = {}) {
    const accountPhone = normalizePhone(input.accountPhone);
    const text = String(input.text || '').trim();
    if (!accountPhone) throw new Error('A valid WhatsApp account is required.');
    if (!text || text.length > MAX_TEXT_LENGTH) {
      throw new Error('Status text must contain 1–700 characters.');
    }
    const recipients = audienceFor(accountPhone).filter(item => item.active);
    if (!recipients.length) throw new Error('No opted-in customers are available for this account.');
    const dueAt = input.scheduledAt ? Date.parse(input.scheduledAt) : now();
    if (!Number.isFinite(dueAt) || dueAt < now() - 5000) {
      throw new Error('Choose a valid publication time in the future.');
    }
    const campaign = {
      id: crypto.randomBytes(6).toString('hex'),
      accountPhone,
      text,
      recipientCount: recipients.length,
      recipientPhones: recipients.map(item => item.phone),
      status: dueAt <= now() ? 'queued' : 'scheduled',
      scheduledAt: new Date(dueAt).toISOString(),
      createdAt: new Date(now()).toISOString(),
      publishedAt: null,
      messageId: null,
      error: null
    };
    state.campaigns.push(campaign);
    if (state.campaigns.length > 500) {
      state.campaigns = state.campaigns.filter(item =>
        ['scheduled', 'queued', 'publishing'].includes(item.status)
      ).slice(-500);
    }
    persist();
    return { ...campaign, recipientPhones: undefined };
  }

  function listCampaigns(accountPhone) {
    const account = normalizePhone(accountPhone);
    return state.campaigns.filter(item => item.accountPhone === account)
      .slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map(item => ({ ...item, recipientPhones: undefined }));
  }

  async function publish(campaign) {
    const socket = activeGetSocket(campaign.accountPhone);
    if (!socket || !socket.user?.id) {
      // Keep due campaigns queued while the account reconnects.
      return;
    }
    const activePhones = new Set(audienceFor(campaign.accountPhone)
      .filter(item => item.active).map(item => item.phone));
    const recipientJids = (campaign.recipientPhones || [])
      .filter(phone => activePhones.has(phone))
      .map(phone => phone + '@s.whatsapp.net');
    if (!recipientJids.length) {
      campaign.status = 'failed';
      campaign.error = 'No opted-in recipients remain. Campaign was not published.';
      persist();
      return;
    }
    campaign.status = 'publishing';
    campaign.error = null;
    persist();
    try {
      const result = await socket.sendMessage('status@broadcast', { text: campaign.text }, {
        statusJidList: recipientJids,
        broadcast: true
      });
      const messageId = result?.key?.id || null;
      if (!messageId) {
        campaign.status = 'failed';
        campaign.publishedAt = null;
        campaign.messageId = null;
        campaign.error = 'WhatsApp returned no status message ID. Publication could not be verified; check WhatsApp before retrying.';
      } else {
        campaign.status = 'submitted';
        campaign.publishedAt = new Date(now()).toISOString();
        campaign.messageId = messageId;
        campaign.submissionConfirmedAt = campaign.publishedAt;
        campaign.viewCount = null;
        campaign.viewCountStatus = 'not_available';
        campaign.error = null;
      }
    } catch (error) {
      campaign.status = 'failed';
      campaign.error = String(error?.message || 'WhatsApp status publication failed.').slice(0, 240);
    }
    persist();
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const due = state.campaigns.filter(item =>
        ['scheduled', 'queued'].includes(item.status) &&
        Date.parse(item.scheduledAt) <= now()
      );
      for (const campaign of due) await publish(campaign);
    } finally {
      ticking = false;
    }
  }

  function start(resolver) {
    if (typeof resolver === 'function') activeGetSocket = resolver;
    if (timer) return false;
    for (const campaign of state.campaigns) {
      if (campaign.status === 'publishing') {
        campaign.status = 'failed';
        campaign.error = 'Bot restarted during publication; check WhatsApp before retrying.';
      }
    }
    persist();
    timer = setInterval(() => { void tick().catch(error =>
      console.error('[StatusGrowth] Scheduler tick failed:', error?.message || error)
    ); }, TICK_MS);
    if (timer.unref) timer.unref();
    void tick();
    console.log('[StatusGrowth] Status campaign scheduler started.');
    return true;
  }

  function stop() {
    if (!timer) return false;
    clearInterval(timer);
    timer = null;
    return true;
  }

  load();
  return {
    addAudience, removeAudience, listAudience, createCampaign,
    listCampaigns, start, stop, tick, dataFile
  };
}

const instance = createStatusGrowthEngine();
module.exports = {
  createStatusGrowthEngine,
  addAudience: (...args) => instance.addAudience(...args),
  removeAudience: (...args) => instance.removeAudience(...args),
  listAudience: (...args) => instance.listAudience(...args),
  createCampaign: (...args) => instance.createCampaign(...args),
  listCampaigns: (...args) => instance.listCampaigns(...args),
  start: resolver => instance.start(resolver),
  stop: () => instance.stop(),
  tick: () => instance.tick()
};
