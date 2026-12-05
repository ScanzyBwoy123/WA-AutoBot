'use strict';
const scheduler = require('../backend/services/taskScheduler');

function contextIds(context) {
  const accountPhone = String(context && context.phone || '').replace(/\D/g, '');
  const ownerJid = String(context && (context.chatId || context.from) ||
    context && context.message && (context.message.chatId || context.message.from) || '');
  if (!accountPhone || !ownerJid) throw new Error('Could not identify this WhatsApp account or chat.');
  return { accountPhone, ownerJid };
}
function formatTime(value) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short'
  }) + ' (Ghana time)';
}
module.exports = {
  name: 'task',
  aliases: ['tasks'],
  description: 'Create and manage scheduled tasks',
  async execute(context) {
    try {
      const ids = contextIds(context);
      const body = String(context && context.message && context.message.body || context && context.body || '')
        .trim().replace(/^\.tasks?\s*/i, '');
      const bits = body.split(/\s+/), action = String(bits.shift() || 'list').toLowerCase();
      const store = scheduler.store;
      if (action === 'list' || action === 'show') {
        const items = store.list(ids.accountPhone, ids.ownerJid).filter(item => item.type === 'task');
        if (!items.length) return '📋 YOUR TASKS\n\nNo tasks found.\n\n.task add YYYY-MM-DD HH:mm | Task title';
        return '📋 YOUR TASKS\n\n' + items.map(item =>
          '• ' + item.title + '\n  ' + formatTime(item.dueAt) + '\n  ID: ' + item.id + ' · ' + item.status
        ).join('\n\n');
      }
      if (['done', 'complete', 'cancel', 'delete'].includes(action)) {
        const id = bits[0];
        const item = id && store.find(id, ids.accountPhone, ids.ownerJid);
        if (!item || item.type !== 'task') return '❌ Task not found. Provide its task ID.';
        const status = ['done', 'complete'].includes(action) ? 'completed' : 'cancelled';
        store.update(id, ids.accountPhone, ids.ownerJid, { status: status, completedAt: new Date().toISOString() });
        return status === 'completed' ? '✅ Task marked as completed.' : '🗑️ Task cancelled.';
      }
      if (!['add', 'create'].includes(action)) {
        return '📋 TASK COMMANDS\n\n.task add YYYY-MM-DD HH:mm | Task title\n.task list\n.task done TASK_ID\n.task cancel TASK_ID';
      }
      const payload = body.replace(/^(add|create)\s+/i, '');
      const parts = payload.split('|').map(part => part.trim());
      if (parts.length < 2 || !parts[1]) return 'Use: .task add YYYY-MM-DD HH:mm | Task title';
      const dueAt = scheduler.parseDateTime(parts[0]);
      if (dueAt <= Date.now()) return '❌ Choose a future date and time.';
      const task = store.create({
        type: 'task', accountPhone: ids.accountPhone, ownerJid: ids.ownerJid,
        title: parts.slice(1).join(' | '), dueAt: dueAt
      });
      return '✅ TASK CREATED\n\n' + task.title + '\nDue: ' + formatTime(task.dueAt) +
        '\nTask ID: ' + task.id + '\n\nUse .task list to view tasks.';
    } catch (error) { return '❌ ' + (error && error.message || 'Could not process task.'); }
  }
};
