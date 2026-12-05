'use strict';

const os = require('node:os');
const db = require('../backend/database/db');

function duration(value) {
  const seconds = Math.max(0, Math.floor(value || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h + 'h ' + m + 'm ' + s + 's';
}

module.exports = {
  name: 'matrix',
  description: 'Display a Matrix-inspired public terminal dashboard',
  async execute(context = {}) {
    const stats = db.getStats();
    const serviceStats = typeof context.service?.getStats === 'function' ? context.service.getStats() : {};
    const memory = process.memoryUsage();
    const load = os.loadavg()[0];
    const cores = os.cpus().length || 1;
    const filled = Math.max(0, Math.min(10, Math.round(load)));
    const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
    return [
      '```',
      '┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓',
      '┃       W A - M A T R I X      ┃',
      '┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫',
      '┃  SYSTEM: ONLINE              ┃',
      '┃  UPTIME: ' + duration(process.uptime()).padEnd(19) + '┃',
      '┃  RAM: ' + (memory.rss / 1048576).toFixed(1).padStart(7) + ' MB          ┃',
      '┃  CPU LOAD: ' + load.toFixed(2).padStart(6) + ' / ' + String(cores).padEnd(3) + ' cores ┃',
      '┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫',
      '┃  INCOMING DATA               ┃',
      '┃  MESSAGES: ' + String(stats.messagesProcessed || 0).padEnd(17) + '┃',
      '┃  COMMANDS: ' + String(stats.commandsExecuted || 0).padEnd(17) + '┃',
      '┃  COMPLETED: ' + String(stats.commandsSucceeded || 0).padEnd(16) + '┃',
      '┃  ERRORS: ' + String(stats.commandsFailed || 0).padEnd(19) + '┃',
      '┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫',
      '┃  CONNECTION MATRIX           ┃',
      '┃  ACTIVE: ' + String(serviceStats.activeConnections || 0).padEnd(20) + '┃',
      '┃  CONNECTING: ' + String(serviceStats.connecting || 0).padEnd(16) + '┃',
      '┃  LOAD: [' + bar + ']      ┃',
      '┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫',
      '┃  >>> SYSTEM MONITORING       ┃',
      '┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛',
      '```',
      '_Aggregate runtime view • counters reset on restart._'
    ].join('\n');
  }
};
