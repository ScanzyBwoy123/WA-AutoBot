'use strict';

function normalizeJid(value) {
  return String(value || '').trim().replace(/:\d+(?=@)/, '').toLowerCase();
}

function participantJid(participant) {
  return normalizeJid(
    participant?.id ||
    participant?.jid ||
    participant?.phoneNumber ||
    ''
  );
}

function identityJids(...values) {
  return new Set(values.flat().map(normalizeJid).filter(Boolean));
}

function participantIdentityJids(participant) {
  return identityJids(
    participant?.id,
    participant?.jid,
    participant?.phoneNumber,
    participant?.lid
  );
}

function messageContextInfo(message) {
  const raw = message?.raw?.message || {};
  return raw.extendedTextMessage?.contextInfo ||
    raw.imageMessage?.contextInfo ||
    raw.videoMessage?.contextInfo ||
    raw.documentMessage?.contextInfo ||
    {};
}

function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

class GroupManagementService {
  getGroupState(context = {}) {
    const phone = String(context.phone || '').replace(/\D/g, '');
    if (!phone) throw new Error('Could not identify the WhatsApp account.');

    const message = context.message || {};
    const groupJid = message.from || message.chatId || context.chatId || context.from || '';
    if (!isGroupJid(groupJid)) {
      throw new Error('This command can only be used inside a WhatsApp group.');
    }

    const socket = context.service?.getSocket?.(phone);
    if (!socket) throw new Error('The WhatsApp connection for this account is unavailable.');
    if (typeof socket.groupMetadata !== 'function') {
      throw new Error('Group information is not supported by the active WhatsApp connection.');
    }

    return { phone, message, groupJid, socket };
  }

  async getGroup(context = {}) {
    const state = this.getGroupState(context);
    const metadata = await state.socket.groupMetadata(state.groupJid);
    if (!metadata || !Array.isArray(metadata.participants)) {
      throw new Error('WhatsApp did not return valid group membership information.');
    }
    return { ...state, metadata, participants: metadata.participants };
  }

  isBotAdmin(socket, metadata, participants) {
    const botJids = identityJids(
      socket.user?.id,
      socket.user?.lid,
      socket.user?.phoneNumber
    );
    if (!botJids.size) return false;

    const ownerJids = identityJids(metadata.owner);
    if ([...botJids].some(jid => ownerJids.has(jid))) return true;

    const bot = participants.find(item => {
      const participantJids = participantIdentityJids(item);
      return [...botJids].some(jid => participantJids.has(jid));
    });
    return Boolean(bot && (bot.admin === 'admin' || bot.admin === 'superadmin'));
  }

  async requireBotAdmin(group) {
    if (!this.isBotAdmin(group.socket, group.metadata, group.participants)) {
      throw new Error('The bot account must be a group administrator to perform this action.');
    }
  }

  getMentionTargets(participants, socket) {
    const botJid = normalizeJid(socket.user?.id);
    return participants
      .map(participantJid)
      .filter(jid => jid && jid !== botJid);
  }

  async groupInfo(context = {}) {
    const group = await this.getGroup(context);
    const admins = group.participants.filter(item =>
      item.admin === 'admin' || item.admin === 'superadmin'
    );
    const description = String(group.metadata.desc || '').trim();
    const owner = group.metadata.owner
      ? normalizeJid(group.metadata.owner).split('@')[0]
      : 'Not available';

    return (
      '👥 *GROUP INFORMATION*\n\n' +
      `Name: ${group.metadata.subject || 'Unnamed group'}\n` +
      `Group ID: ${group.groupJid}\n` +
      `Members: ${group.participants.length}\n` +
      `Administrators: ${admins.length}\n` +
      `Group owner: ${owner}` +
      (description ? `\nDescription: ${description}` : '')
    );
  }

  async tagAll(context = {}, args = []) {
    const group = await this.getGroup(context);
    const mentions = this.getMentionTargets(group.participants, group.socket);
    if (!mentions.length) throw new Error('There are no other group members to mention.');

    const message = args.join(' ').trim() || 'Attention everyone';
    const mentionText = mentions
      .map(jid => `@${jid.split('@')[0]}`)
      .join(' ');

    await group.socket.sendMessage(group.groupJid, {
      text: `📢 ${message}\n\n${mentionText}`,
      mentions
    });

    return `✅ Mentioned ${mentions.length} group member(s).`;
  }

  async hideTag(context = {}, args = []) {
    const group = await this.getGroup(context);
    const mentions = this.getMentionTargets(group.participants, group.socket);
    if (!mentions.length) throw new Error('There are no other group members to notify.');

    const message = args.join(' ').trim() || 'Attention everyone';
    await group.socket.sendMessage(group.groupJid, {
      text: `📢 ${message}`,
      mentions
    });

    return `✅ Sent a hidden group mention to ${mentions.length} member(s).`;
  }

  resolveTarget(group, args = []) {
    const info = messageContextInfo(group.message);
    const candidates = [
      ...(Array.isArray(info.mentionedJid) ? info.mentionedJid : []),
      info.participant,
      ...args
    ].filter(Boolean);

    for (const candidate of candidates) {
      const raw = String(candidate).trim();
      if (!raw) continue;
      const target = raw.includes('@')
        ? normalizeJid(raw)
        : `${raw.replace(/\D/g, '')}@s.whatsapp.net`;
      if (target === '@s.whatsapp.net') continue;

      const match = group.participants.find(item => {
        const id = participantJid(item);
        if (id === target) return true;
        const targetUser = target.split('@')[0];
        const idUser = id.split('@')[0];
        return targetUser && idUser === targetUser;
      });
      if (match) return participantJid(match);
    }

    throw new Error('Specify a group member by mentioning them or providing their WhatsApp number.');
  }

  async updateParticipant(context = {}, args = [], action) {
    const group = await this.getGroup(context);
    await this.requireBotAdmin(group);

    if (typeof group.socket.groupParticipantsUpdate !== 'function') {
      throw new Error('Participant administration is not supported by the active WhatsApp connection.');
    }

    const target = this.resolveTarget(group, args);
    const botJid = normalizeJid(group.socket.user?.id);
    if (target === botJid) {
      throw new Error('The bot account cannot change its own administrator role.');
    }

    const result = await group.socket.groupParticipantsUpdate(
      group.groupJid,
      [target],
      action
    );

    const status = Array.isArray(result) ? result[0]?.status : result?.status;
    if (status && Number(status) >= 300) {
      throw new Error(`WhatsApp rejected the ${action} request (status ${status}).`);
    }

    const label = action === 'promote' ? 'promoted to administrator' : 'demoted from administrator';
    return `✅ @${target.split('@')[0]} was ${label}.`;
  }

  async promote(context = {}, args = []) {
    return this.updateParticipant(context, args, 'promote');
  }

  async demote(context = {}, args = []) {
    return this.updateParticipant(context, args, 'demote');
  }
}

module.exports = new GroupManagementService();
