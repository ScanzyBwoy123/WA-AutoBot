'use strict';

const os = require('node:os');
const db = require('../backend/database/db');

function formatDuration(value) {
  const seconds = Math.max(0, Math.floor(value || 0));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = seconds % 60;
  return [days ? days + 'd' : '', hours ? hours + 'h' : '', minutes ? minutes + 'm' : '', remaining + 's'].filter(Boolean).join(' ');
}

function mb(bytes) { return (bytes / 1048576).toFixed(1); }

module.exports = {
  name: 'metrics',
  description: 'Show public bot runtime and usage metrics',
  async execute(context = {}) {
    const stats = db.getStats();
    const serviceStats = typeof context.service?.getStats === 'function' ? context.service.getStats() : {};
    const memory = process.memoryUsage();
    const load = os.loadavg()[0];
    const cores = os.cpus().length || 1;
    return [
      '📊 *WA-AutoBot METRICS*', '',
      '⏱️ Process uptime: ' + formatDuration(process.uptime()),
      '🧠 RAM (RSS): ' + mb(memory.rss) + ' MB',
      '📦 Heap: ' + mb(memory.heapUsed) + ' / ' + mb(memory.heapTotal) + ' MB',
      '⚙️ System load (1m): ' + load.toFixed(2) + ' / ' + cores + ' cores', '',
      '*ACTIVITY*',
      '📨 Incoming messages: ' + (stats.messagesProcessed || 0),
      '⌨️ Commands executed: ' + (stats.commandsExecuted || 0),
      '✅ Command handlers completed: ' + (stats.commandsSucceeded || 0),
      '❌ Command execution errors: ' + (stats.commandsFailed || 0), '',
      '*CONNECTIONS*',
      '🔗 Active WhatsApp connections: ' + (serviceStats.activeConnections || 0),
      '🔄 Connecting accounts: ' + (serviceStats.connecting || 0),
      '🛠️ Active status workers: ' + (serviceStats.statusWorkers || 0), '',
      '_Aggregate process-local metrics. Counters reset when the bot process restarts._'
    ].join('\n');
  }
};
