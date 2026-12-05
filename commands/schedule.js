'use strict';
const scheduler = require('../backend/services/taskScheduler');

function contextIds(context) {
  const message = context && context.message || {};
  const accountPhone = String(context && context.phone || '').replace(/\D/g, '');
  const ownerJid = String(context && (context.chatId || context.from) || message.chatId || message.from || '');
  if (!accountPhone || !ownerJid) throw new Error('Could not identify this WhatsApp account or chat.');
  return { accountPhone, ownerJid };
}
function destinationJid(value, ownerJid) {
  const input = String(value || '').trim();
  if (!input || /^(here|this chat|self|me)$/i.test(input)) return ownerJid;
  if (/@g\.us$/i.test(input) || /@s\.whatsapp\.net$/i.test(input)) return input;
  const digits = input.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Recipient must be a phone number with country code, a group JID, or "here".');
  }
  return digits + '@s.whatsapp.net';
}
function formatTime(value) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short'
  }) + ' (Ghana time)';
}
module.exports = {
  name: 'schedule',
  description: 'Schedule WhatsApp messages for later delivery',
  async execute(context) {
    try {
      const ids = contextIds(context);
      const message = context && context.message || {};
      const body = String(message.body || context.body || '').trim().replace(/^\.schedule\s*/i, '');
      const store = scheduler.store;
      const action = (body.split(/\s+/)[0] || '').toLowerCase();
      if (!body || action === 'list' || action === 'show') {
        const items = store.list(ids.accountPhone, ids.ownerJid).filter(item => item.type === 'message');
        if (!items.length) return '📨 SCHEDULED MESSAGES\n\nNo scheduled messages.\n\n.schedule YYYY-MM-DD HH:mm | recipient | message';
        return '📨 SCHEDULED MESSAGES\n\n' + items.map(item =>
          '• ' + formatTime(item.dueAt) + '\n  To: ' + item.destination +
          '\n  ' + item.message + '\n  ID: ' + item.id + ' · ' + item.status
        ).join('\n\n');
      }
      if (action === 'cancel' || action === 'delete') {
        const id = body.split(/\s+/)[1];
        const item = id && store.find(id, ids.accountPhone, ids.ownerJid);
        if (!item || item.type !== 'message') return '❌ Scheduled message not found.';
        if (item.status !== 'pending') return '❌ This message is already ' + item.status + ' and cannot be cancelled.';
        store.update(id, ids.accountPhone, ids.ownerJid, { status: 'cancelled' });
        return '🛑 Scheduled message cancelled.';
      }

      let parts, dueAt, recurrence = null;
      const recurrent = body.match(/^(daily\s+\d{2}:\d{2}|weekly\s+(?:sun|mon|tue|wed|thu|fri|sat)\s+\d{2}:\d{2})\s*\|/i);
      if (recurrent) {
        recurrence = scheduler.parseRecurrence(recurrent[1]);
        parts = body.slice(recurrent[0].length).split('|').map(part => part.trim());
        dueAt = scheduler.nextOccurrence(recurrence);
      } else {
        parts = body.split('|').map(part => part.trim());
        if (parts.length < 3) {
          return '📨 SCHEDULE A MESSAGE\n\n.schedule YYYY-MM-DD HH:mm | recipient | message\n.schedule daily HH:mm | recipient | message\n.schedule weekly MON HH:mm | recipient | message\n\nRecipient: phone with country code, group JID, or "here". Times use Africa/Accra.';
        }
        dueAt = scheduler.parseDateTime(parts.shift());
      }
      if (parts.length < 2 || !parts[1]) return '❌ Include a recipient and message separated by |.';
      if (!recurrence && dueAt <= Date.now()) return '❌ Choose a future date and time.';
      const destination = destinationJid(parts.shift(), ids.ownerJid);
      const text = parts.join(' | ');
      if (text.length > 4000) return '❌ Message is too long (maximum 4,000 characters).';
      const item = store.create({
        type: 'message', accountPhone: ids.accountPhone, ownerJid: ids.ownerJid,
        title: 'Scheduled WhatsApp message', destination: destination,
        message: text, dueAt: dueAt, recurrence: recurrence
      });
      return '✅ MESSAGE SCHEDULED\n\nTo: ' + destination + '\nMessage: ' + text +
        '\nFirst delivery: ' + formatTime(item.dueAt) +
        (recurrence ? '\nRepeats: ' + recurrence.type : '') +
        '\nSchedule ID: ' + item.id + '\n\nUse .schedule list or .schedule cancel ' + item.id + '.';
    } catch (error) { return '❌ ' + (error && error.message || 'Could not schedule message.'); }
  }
};
