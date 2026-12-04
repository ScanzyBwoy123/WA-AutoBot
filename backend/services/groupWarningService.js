'use strict';

const fs = require('fs');
const path = require('path');
const groupManagementService = require('./groupManagementService');

class GroupWarningService {
  constructor() {
    this.file = process.env.WA_GROUP_WARNINGS_FILE || path.join(
      process.env.WA_DATA_DIR || process.cwd(),
      'group-warnings.json'
    );
  }

  readStore() {
    if (!fs.existsSync(this.file)) return { version: 1, groups: {} };
    let data;
    try {
      data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (error) {
      throw new Error('Warning storage could not be read. No warning data was changed.');
    }
    if (!data || data.version !== 1 || !data.groups || typeof data.groups !== 'object') {
      throw new Error('Warning storage has an unsupported format. No warning data was changed.');
    }
    return data;
  }

  writeStore(data) {
    const directory = path.dirname(this.file);
    fs.mkdirSync(directory, { recursive: true });
    const temporary = this.file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  getGroupKey(group) {
    return group.phone + ':' + group.groupJid;
  }

  resolveTarget(group, args) {
    const info = group.message?.raw?.message?.extendedTextMessage?.contextInfo ||
      group.message?.raw?.message?.imageMessage?.contextInfo || {};
    const hasMention = Array.isArray(info.mentionedJid) && info.mentionedJid.length > 0;
    const targetArgs = hasMention ? [] : args.slice(0, 1);
    const target = groupManagementService.resolveTarget(group, targetArgs);
    const reasonArgs = hasMention
      ? (args[0] && /^@\\d+$/.test(args[0]) ? args.slice(1) : args)
      : args.slice(1);
    return { target, reason: reasonArgs.join(' ').trim() };
  }

  async getAuthorizedGroup(context) {
    const group = await groupManagementService.getGroup(context);
    await groupManagementService.requireBotAdmin(group);
    return group;
  }

  async warn(context, args = []) {
    const group = await this.getAuthorizedGroup(context);
    const { target, reason } = this.resolveTarget(group, args);
    if (!reason) throw new Error('Add a reason. Usage: .warn @member reason');
    const store = this.readStore();
    const key = this.getGroupKey(group);
    const groupData = store.groups[key] || { members: {} };
    const records = groupData.members[target] || [];
    const record = {
      reason: reason.slice(0, 500),
      issuedAt: new Date().toISOString(),
      issuedBy: String(group.socket.user?.id || group.phone)
    };
    records.push(record);
    groupData.members[target] = records;
    store.groups[key] = groupData;
    this.writeStore(store);
    return `⚠️ Warning ${records.length} recorded for @${target.split('@')[0]} in this group.\nReason: ${record.reason}`;
  }

  async warnings(context, args = []) {
    const group = await this.getAuthorizedGroup(context);
    const { target } = this.resolveTarget(group, args);
    const store = this.readStore();
    const records = store.groups[this.getGroupKey(group)]?.members?.[target] || [];
    if (!records.length) return `ℹ️ @${target.split('@')[0]} has no warnings in this group.`;
    const lines = records.map((item, index) =>
      `${index + 1}. ${item.reason} — ${item.issuedAt}`
    );
    return `📋 *WARNINGS FOR @${target.split('@')[0]}* (${records.length})\n\n${lines.join('\n')}`;
  }

  async resetwarn(context, args = []) {
    const group = await this.getAuthorizedGroup(context);
    const { target } = this.resolveTarget(group, args);
    const store = this.readStore();
    const key = this.getGroupKey(group);
    const groupData = store.groups[key];
    const records = groupData?.members?.[target] || [];
    if (!records.length) return `ℹ️ @${target.split('@')[0]} has no warnings to clear in this group.`;
    delete groupData.members[target];
    if (!Object.keys(groupData.members).length) delete store.groups[key];
    this.writeStore(store);
    return `✅ Cleared ${records.length} warning(s) for @${target.split('@')[0]} in this group.`;
  }
}

module.exports = new GroupWarningService();
