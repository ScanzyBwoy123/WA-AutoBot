'use strict';

function normalizeJid(value) {
  const input = String(value || '').trim().toLowerCase();
  if (!input) return '';
  if (!input.includes('@')) {
    const number = input.replace(/\D/g, '');
    return number ? number + '@s.whatsapp.net' : '';
  }
  const [user, server] = input.split('@');
  const normalizedUser = user.split(':')[0];
  const normalizedServer = server === 'c.us' ? 's.whatsapp.net' : server;
  return normalizedUser + '@' + normalizedServer;
}

function isPrivateJid(jid) {
  return Boolean(jid) &&
    !jid.endsWith('@g.us') &&
    !jid.endsWith('@broadcast') &&
    !jid.endsWith('@newsletter') &&
    jid !== 'status@broadcast';
}

async function isOwnerSelfChat({ ownerJid, message, lidMapping } = {}) {
  if (!message || message.fromMe !== true) return false;

  const owner = normalizeJid(ownerJid);
  if (!owner || !isPrivateJid(owner)) return false;

  // Reject non-private primary chat identifiers before considering alternate
  // PN/LID identifiers. A group's remoteJidAlt can resemble the owner's PN.
  const primaryChatIds = [message.chatId, message.key?.remoteJid]
    .map(normalizeJid)
    .filter(Boolean);
  if (primaryChatIds.some(jid => !isPrivateJid(jid))) return false;

  const candidates = [
    message.chatId,
    message.from,
    message.key?.remoteJid,
    message.key?.remoteJidAlt
  ].map(normalizeJid).filter(isPrivateJid);

  if (!candidates.length) return false;
  if (candidates.includes(owner)) return true;

  // Baileys v7 uses LIDs for some chats. Prefer the alternate PN on the
  // message key, then consult Baileys' local mapping cache when available.
  if (lidMapping && typeof lidMapping.getPNForLID === 'function') {
    for (const candidate of candidates) {
      if (!candidate.endsWith('@lid')) continue;
      try {
        const pn = normalizeJid(await lidMapping.getPNForLID(candidate));
        if (pn && pn === owner) return true;
      } catch (_) {}
    }
    if (owner.endsWith('@lid')) {
      try {
        const ownerPn = normalizeJid(await lidMapping.getPNForLID(owner));
        if (ownerPn && candidates.includes(ownerPn)) return true;
      } catch (_) {}
    }
  }

  if (lidMapping && typeof lidMapping.getLIDForPN === 'function') {
    for (const candidate of candidates) {
      if (!candidate.endsWith('@s.whatsapp.net')) continue;
      try {
        const lid = normalizeJid(await lidMapping.getLIDForPN(candidate));
        if (lid && (lid === owner || candidates.includes(lid))) return true;
      } catch (_) {}
    }
    if (owner.endsWith('@s.whatsapp.net')) {
      try {
        const ownerLid = normalizeJid(await lidMapping.getLIDForPN(owner));
        if (ownerLid && candidates.includes(ownerLid)) return true;
      } catch (_) {}
    }
  }

  return false;
}

module.exports = { normalizeJid, isOwnerSelfChat };
