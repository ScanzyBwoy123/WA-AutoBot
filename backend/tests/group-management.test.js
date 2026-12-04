'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const warningTestDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-warning-tests-'));
process.env.WA_GROUP_WARNINGS_FILE = path.join(warningTestDir, 'group-warnings.json');

const router = require('../../commands');
const groupManagementService = require('../services/groupManagementService');

function resetWarningStore() {
  fs.rmSync(process.env.WA_GROUP_WARNINGS_FILE, { force: true });
}

function createGroupContext({ botAdmin = true, from = '120363000000000000@g.us' } = {}) {
  const calls = [];
  const botJid = '233555000111@s.whatsapp.net';
  const members = [
    { id: botJid, admin: botAdmin ? 'admin' : null },
    { id: '233555000222@s.whatsapp.net', admin: 'superadmin' },
    { id: '233555000333@s.whatsapp.net', admin: null }
  ];
  const socket = {
    user: { id: botJid },
    async groupMetadata(jid) {
      calls.push(['groupMetadata', jid]);
      return {
        id: jid,
        subject: 'Test Group',
        desc: 'Group description',
        owner: '233555000222@s.whatsapp.net',
        participants: members
      };
    },
    async sendMessage(...args) {
      calls.push(['sendMessage', ...args]);
      return { key: { id: 'sent-message' } };
    },
    async groupSettingUpdate(...args) {
      calls.push(['groupSettingUpdate', ...args]);
    },
    async groupParticipantsUpdate(...args) {
      calls.push(['groupParticipantsUpdate', ...args]);
      return [{ status: '200' }];
    }
  };

  return {
    calls,
    members,
    context: {
      phone: '233555000111',
      service: {
        getSocket(phone) {
          assert.equal(phone, '233555000111');
          return socket;
        }
      },
      message: {
        from,
        chatId: from,
        fromMe: true,
        author: botJid,
        raw: {
          key: { participant: botJid },
          message: {
            extendedTextMessage: {
              contextInfo: {
                mentionedJid: []
              }
            }
          }
        }
      }
    }
  };
}

test('registers group management and warning commands', () => {
  for (const name of ['groupinfo', 'tagall', 'hidetag', 'promote', 'demote', 'kick', 'mute', 'unmute', 'warn', 'warnings', 'resetwarn']) {
    assert.ok(router.getCommand(name), `expected .${name} to be registered`);
  }
});

test('.groupinfo reports metadata and member/admin counts', async () => {
  const { context } = createGroupContext();
  const result = await router.execute(context, '.groupinfo');

  assert.match(result, /GROUP INFORMATION/);
  assert.match(result, /Test Group/);
  assert.match(result, /Members: 3/);
  assert.match(result, /Administrators: 2/);
});

test('.tagall sends visible mention tokens and excludes the bot account', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.tagall Meeting starts now');

  assert.match(result, /Mentioned 2 group member/);
  const sent = calls.find(call => call[0] === 'sendMessage');
  assert.ok(sent);
  assert.match(sent[2].text, /Meeting starts now/);
  assert.equal(sent[2].mentions.length, 2);
  assert.ok(!sent[2].mentions.includes('233555000111@s.whatsapp.net'));
});

test('.hidetag sends the message body separately from the mention list', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.hidetag Important update');

  assert.match(result, /hidden group mention/);
  const sent = calls.find(call => call[0] === 'sendMessage');
  assert.equal(sent[2].text, '📢 Important update');
  assert.equal(sent[2].mentions.length, 2);
  assert.ok(!sent[2].text.includes('233555000222'));
});

test('.kick asks for explicit confirmation and does not remove anyone initially', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.kick 233555000333');

  assert.match(result, /KICK CONFIRMATION REQUIRED/);
  assert.match(result, /\.kick 233555000333 confirm/);
  assert.equal(calls.some(call => call[0] === 'groupParticipantsUpdate'), false);
});

test('.kick removes the selected non-admin member only after confirmation', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.kick 233555000333 confirm');

  assert.match(result, /was removed from the group/);
  const update = calls.find(call => call[0] === 'groupParticipantsUpdate');
  assert.deepEqual(update.slice(1), [
    '120363000000000000@g.us',
    ['233555000333@s.whatsapp.net'],
    'remove'
  ]);
});

test('.kick refuses removal when the bot is not a group admin', async () => {
  const { context, calls } = createGroupContext({ botAdmin: false });
  const result = await router.execute(context, '.kick 233555000333 confirm');

  assert.match(result, /must be a group administrator/);
  assert.equal(calls.some(call => call[0] === 'groupParticipantsUpdate'), false);
});

test('.kick refuses to remove the group owner or another administrator', async () => {
  const ownerCase = createGroupContext();
  const ownerResult = await router.execute(ownerCase.context, '.kick 233555000222 confirm');
  assert.match(ownerResult, /group owner cannot be removed/);
  assert.equal(ownerCase.calls.some(call => call[0] === 'groupParticipantsUpdate'), false);

  const adminCase = createGroupContext();
  adminCase.members[2].admin = 'admin';
  const adminResult = await router.execute(adminCase.context, '.kick 233555000333 confirm');
  assert.match(adminResult, /group administrator. Demote them first/);
  assert.equal(adminCase.calls.some(call => call[0] === 'groupParticipantsUpdate'), false);
});

test('.kick blocks attempts to remove the bot account itself', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.kick 233555000111 confirm');

  assert.match(result, /bot account cannot remove itself/);
  assert.equal(calls.some(call => call[0] === 'groupParticipantsUpdate'), false);
});

test('.kick resolves a phone-number alias when the participant primary ID is a LID', async () => {
  const { context, calls, members } = createGroupContext();
  members[2].id = '987654321@lid';
  members[2].phoneNumber = '233555000333@s.whatsapp.net';

  const result = await router.execute(context, '.kick 233555000333 confirm');

  assert.match(result, /was removed from the group/);
  const update = calls.find(call => call[0] === 'groupParticipantsUpdate');
  assert.deepEqual(update[2], ['987654321@lid']);
});

test('.kick refuses commands not authored by the connected WhatsApp account', async () => {
  const { context, calls } = createGroupContext();
  context.message.fromMe = false;
  const result = await router.execute(context, '.kick 233555000333 confirm');

  assert.match(result, /Only the connected WhatsApp account can authorize/);
  assert.equal(calls.some(call => call[0] === 'groupParticipantsUpdate'), false);
});

test('.promote requires bot admin and promotes the selected group member', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.promote 233555000333');

  assert.match(result, /promoted to administrator/);
  const update = calls.find(call => call[0] === 'groupParticipantsUpdate');
  assert.deepEqual(update.slice(1), [
    '120363000000000000@g.us',
    ['233555000333@s.whatsapp.net'],
    'promote'
  ]);
});

test('.demote requires bot admin and demotes the selected group member', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.demote 233555000222');

  assert.match(result, /demoted from administrator/);
  const update = calls.find(call => call[0] === 'groupParticipantsUpdate');
  assert.equal(update[3], 'demote');
});



test('.mute restricts messaging to group administrators', async () => {
  const { context, calls } = createGroupContext();
  const result = await router.execute(context, '.mute');

  assert.match(result, /Group muted/);
  assert.deepEqual(calls.find(call => call[0] === 'groupSettingUpdate'), [
    'groupSettingUpdate',
    '120363000000000000@g.us',
    'announcement'
  ]);
});

test('.unmute restores messaging for all group members', async () => {
  const { context, calls } = createGroupContext();
  const socket = context.service.getSocket('233555000111');
  const originalMetadata = socket.groupMetadata;
  socket.groupMetadata = async jid => ({
    ...(await originalMetadata(jid)),
    announce: true
  });

  const result = await router.execute(context, '.unmute');

  assert.match(result, /Group unmuted/);
  assert.deepEqual(calls.find(call => call[0] === 'groupSettingUpdate'), [
    'groupSettingUpdate',
    '120363000000000000@g.us',
    'not_announcement'
  ]);
});

test('.mute and .unmute require the bot to be a group administrator', async () => {
  const { context, calls } = createGroupContext({ botAdmin: false });
  const result = await router.execute(context, '.mute');

  assert.match(result, /must be a group administrator/);
  assert.equal(calls.some(call => call[0] === 'groupSettingUpdate'), false);
});

test('.mute does not call WhatsApp when the group is already muted', async () => {
  const { context, calls } = createGroupContext();
  const socket = context.service.getSocket('233555000111');
  const originalMetadata = socket.groupMetadata;
  socket.groupMetadata = async jid => ({
    ...(await originalMetadata(jid)),
    announce: true
  });

  const result = await router.execute(context, '.mute');

  assert.match(result, /already muted/);
  assert.equal(calls.some(call => call[0] === 'groupSettingUpdate'), false);
});

test('recognizes bot admin when group metadata uses LID and phone-number aliases', async () => {
  const { context, calls, members } = createGroupContext();
  const bot = members[0];
  bot.id = '987654321@lid';
  bot.phoneNumber = '233555000111@s.whatsapp.net';
  const socket = context.service.getSocket('233555000111');
  socket.user.id = '233555000111@s.whatsapp.net';
  socket.user.lid = '987654321@lid';

  const result = await router.execute(context, '.promote 233555000333');

  assert.match(result, /promoted to administrator/);
  assert.ok(calls.some(call => call[0] === 'groupParticipantsUpdate'));
});

test('recognizes bot admin when socket identity is LID and participant has phone-number alias', async () => {
  const { context, calls, members } = createGroupContext();
  members[0].id = '987654321@lid';
  members[0].phoneNumber = '233555000111@s.whatsapp.net';
  const socket = context.service.getSocket('233555000111');
  socket.user.id = '987654321@lid';

  const result = await router.execute(context, '.promote 233555000333');

  assert.match(result, /promoted to administrator/);
  assert.ok(calls.some(call => call[0] === 'groupParticipantsUpdate'));
});

test('participant role changes are rejected when the bot is not a group admin', async () => {
  const { context, calls } = createGroupContext({ botAdmin: false });
  const result = await router.execute(context, '.promote 233555000333');

  assert.match(result, /must be a group administrator/);
  assert.equal(calls.some(call => call[0] === 'groupParticipantsUpdate'), false);
});

test('group commands reject private chats', async () => {
  const { context } = createGroupContext({ from: '233555000222@s.whatsapp.net' });
  const result = await router.execute(context, '.groupinfo');

  assert.match(result, /only be used inside a WhatsApp group/);
});

test('group metadata helper never uses another account socket', async () => {
  let requestedPhone = '';
  const context = {
    phone: '233597650556',
    message: { from: '120363000000000000@g.us' },
    service: {
      getSocket(phone) {
        requestedPhone = phone;
        return {
          user: { id: '233597650556@s.whatsapp.net' },
          async groupMetadata() {
            return { participants: [] };
          }
        };
      }
    }
  };

  const group = await groupManagementService.getGroup(context);
  assert.equal(group.phone, '233597650556');
  assert.equal(requestedPhone, '233597650556');
});


test('.warn records a persistent warning scoped to this group and account', async () => {
  resetWarningStore();
  const { context } = createGroupContext();
  const result = await router.execute(context, '.warn 233555000333 Repeated spam');
  assert.match(result, /Warning 1 recorded/);
  const saved = JSON.parse(fs.readFileSync(process.env.WA_GROUP_WARNINGS_FILE, 'utf8'));
  const records = saved.groups['233555000111:120363000000000000@g.us'].members['233555000333@s.whatsapp.net'];
  assert.equal(records.length, 1);
  assert.equal(records[0].reason, 'Repeated spam');
});

test('.warnings displays warning history for the selected member', async () => {
  resetWarningStore();
  const { context } = createGroupContext();
  await router.execute(context, '.warn 233555000333 First reason');
  await router.execute(context, '.warn 233555000333 Second reason');
  const result = await router.execute(context, '.warnings 233555000333');
  assert.match(result, /WARNINGS FOR/);
  assert.match(result, /First reason/);
  assert.match(result, /Second reason/);
});

test('.resetwarn clears only the selected member warnings in the current group', async () => {
  resetWarningStore();
  const { context } = createGroupContext();
  await router.execute(context, '.warn 233555000333 Clear me');
  const result = await router.execute(context, '.resetwarn 233555000333');
  assert.match(result, /Cleared 1 warning/);
  const lookup = await router.execute(context, '.warnings 233555000333');
  assert.match(lookup, /has no warnings/);
});

test('warning commands require the bot account to be a group administrator', async () => {
  resetWarningStore();
  const { context } = createGroupContext({ botAdmin: false });
  const result = await router.execute(context, '.warn 233555000333 Not allowed');
  assert.match(result, /must be a group administrator/);
  assert.equal(fs.existsSync(process.env.WA_GROUP_WARNINGS_FILE), false);
});

test('warning records are isolated between different groups', async () => {
  resetWarningStore();
  const first = createGroupContext();
  await router.execute(first.context, '.warn 233555000333 Group one');
  const second = createGroupContext({ from: '120363999999999999@g.us' });
  const result = await router.execute(second.context, '.warnings 233555000333');
  assert.match(result, /has no warnings/);
});

test.after(() => {
  fs.rmSync(warningTestDir, { recursive: true, force: true });
});


test('.warn resolves a real WhatsApp mention without adding the mention token to the reason', async () => {
  resetWarningStore();
  const { context } = createGroupContext();
  context.message.raw.message.extendedTextMessage.contextInfo.mentionedJid = [
    '233555000333@s.whatsapp.net'
  ];
  const result = await router.execute(context, '.warn @233555000333 Reported spam');
  assert.match(result, /Warning 1 recorded/);
  const saved = JSON.parse(fs.readFileSync(process.env.WA_GROUP_WARNINGS_FILE, 'utf8'));
  const records = saved.groups['233555000111:120363000000000000@g.us'].members['233555000333@s.whatsapp.net'];
  assert.equal(records[0].reason, 'Reported spam');
});
