'use strict';
const scheduler = require('../backend/services/taskScheduler');
module.exports = {
  name: 'remind',
  aliases: ['reminder'],
  description: 'Schedule a personal WhatsApp reminder',
  async execute(context) {
    try {
      const accountPhone = String(context && context.phone || '').replace(/\D/g, '');
      const message = context && context.message || {};
      const ownerJid = String(context && (context.chatId || context.from) || message.chatId || message.from || '');
      if (!accountPhone || !ownerJid) return '❌ Could not identify this WhatsApp account or chat.';
      const body = String(message.body || context.body || '').trim().replace(/^\.remind(?:er)?\s*/i, '');
      const parts = body.split('|').map(part => part.trim());
      if (parts.length < 2 || !parts[1]) {
        return '⏰ REMINDER\n\n.remind YYYY-MM-DD HH:mm | Reminder text\n\nExample:\n.remind 2026-12-06 07:00 | Revise endocrine system';
      }
      const dueAt = scheduler.parseDateTime(parts[0]);
      if (dueAt <= Date.now()) return '❌ Choose a future date and time.';
      const title = parts.slice(1).join(' | ');
      const item = scheduler.store.create({
        type: 'reminder', accountPhone: accountPhone, ownerJid: ownerJid,
        title: title, message: '⏰ REMINDER\n\n' + title, dueAt: dueAt
      });
      return '✅ REMINDER SET\n\n' + title + '\nTime: ' +
        new Date(dueAt).toLocaleString('en-GB', { timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short' }) +
        ' (Ghana time)\nID: ' + item.id;
    } catch (error) { return '❌ ' + (error && error.message || 'Could not create reminder.'); }
  }
};
