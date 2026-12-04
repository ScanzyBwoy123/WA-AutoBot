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

      const targetJids = identityJids(target);
      const match = group.participants.find(item => {
        const participantJids = participantIdentityJids(item);
        if ([...targetJids].some(jid => participantJids.has(jid))) return true;

        const targetUser = target.split('@')[0];
        return targetUser && [...participantJids].some(jid =>
          jid.split('@')[0] === targetUser
        );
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

  isCommandSenderBot(socket, message) {
    if (message?.fromMe !== true) return false;

    const botJids = identityJids(
      socket.user?.id,
      socket.user?.lid,
      socket.user?.phoneNumber
    );
    const key = message.raw?.key || {};
    const senderJids = identityJids(
      message.author,
      key.participant,
      key.participantPn,
      key.participantAlt
    );

    return botJids.size > 0 &&
      senderJids.size > 0 &&
      [...botJids].some(jid => senderJids.has(jid));
  }

  validateKickTarget(group, target) {
    const participant = group.participants.find(item =>
      participantIdentityJids(item).has(normalizeJid(target))
    );
    if (!participant) {
      throw new Error('The selected member is no longer in this group.');
    }

    const targetJids = participantIdentityJids(participant);
    const botJids = identityJids(
      group.socket.user?.id,
      group.socket.user?.lid,
      group.socket.user?.phoneNumber
    );
    if ([...targetJids].some(jid => botJids.has(jid))) {
      throw new Error('The bot account cannot remove itself.');
    }

    const ownerJids = identityJids(group.metadata.owner);
    if ([...targetJids].some(jid => ownerJids.has(jid))) {
      throw new Error('The group owner cannot be removed.');
    }

    if (participant.admin === 'admin' || participant.admin === 'superadmin') {
      throw new Error('This member is a group administrator. Demote them first before using .kick.');
    }

    return participant;
  }

  async kick(context = {}, args = []) {
    const group = await this.getGroup(context);
    await this.requireBotAdmin(group);

    // Commands are routed only from the connected account's own messages.
    // Verify that the message sender also matches this account's JID/LID.
    if (!this.isCommandSenderBot(group.socket, group.message)) {
      throw new Error('Only the connected WhatsApp account can authorize this command.');
    }

    if (typeof group.socket.groupParticipantsUpdate !== 'function') {
      throw new Error('Participant administration is not supported by the active WhatsApp connection.');
    }

    const input = [...args];
    const confirmed = String(input[input.length - 1] || '').toLowerCase() === 'confirm';
    if (confirmed) input.pop();

    const target = this.resolveTarget(group, input);
    this.validateKickTarget(group, target);

    if (!confirmed) {
      return (
        '⚠️ *KICK CONFIRMATION REQUIRED*\n\n' +
        `Target: @${target.split('@')[0]}\n\n` +
        'No member has been removed yet. To confirm, send:\n' +
        `*.kick ${target.split('@')[0]} confirm*\n\n` +
        'The target and permissions will be checked again before removal.'
      );
    }

    const result = await group.socket.groupParticipantsUpdate(
      group.groupJid,
      [target],
      'remove'
    );
    const status = Array.isArray(result) ? result[0]?.status : result?.status;
    if (status && Number(status) >= 300) {
      throw new Error(`WhatsApp rejected the removal request (status ${status}).`);
    }

    return `✅ @${target.split('@')[0]} was removed from the group.`;
  }

  async setAnnouncementMode(context = {}, enabled) {
    const group = await this.getGroup(context);
    await this.requireBotAdmin(group);

    if (typeof group.socket.groupSettingUpdate !== 'function') {
      throw new Error('Group settings are not supported by the active WhatsApp connection.');
    }

    const shouldAnnounce = enabled === true;
    if (group.metadata.announce === shouldAnnounce) {
      return shouldAnnounce
        ? 'ℹ️ This group is already muted. Only administrators can send messages.'
        : 'ℹ️ This group is already unmuted. All members can send messages.';
    }

    await group.socket.groupSettingUpdate(
      group.groupJid,
      shouldAnnounce ? 'announcement' : 'not_announcement'
    );

    return shouldAnnounce
      ? '🔇 Group muted. Only administrators can send messages.'
      : '🔊 Group unmuted. All members can send messages.';
  }

  async mute(context = {}) {
    return this.setAnnouncementMode(context, true);
  }

  async unmute(context = {}) {
    return this.setAnnouncementMode(context, false);
  }

  async promote(context = {}, args = []) {
    return this.updateParticipant(context, args, 'promote');
  }

  async demote(context = {}, args = []) {
    return this.updateParticipant(context, args, 'demote');
  }
}

module.exports = new GroupManagementService();
