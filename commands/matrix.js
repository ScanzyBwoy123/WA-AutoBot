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

function makeRain(seed, rows = 7, columns = 24) {
  const glyphs = '01アイウエオカキクケコサシスセソタチツテトナニヌネノ';
  let state = Math.max(1, Math.floor(seed) >>> 0);
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state;
  };

  return Array.from({ length: rows }, (_, row) => {
    const stream = Array.from({ length: columns }, () => glyphs[next() % glyphs.length]).join('');
    return (row === 0 ? '▸ ' : '  ') + stream;
  }).join('\n');
}

module.exports = {
  name: 'matrix',
  description: 'Display a Matrix-inspired hacker terminal simulation',
  async execute(context = {}) {
    const stats = db.getStats();
    const serviceStats = typeof context.service?.getStats === 'function' ? context.service.getStats() : {};
    const memory = process.memoryUsage();
    const load = os.loadavg()[0];
    const cores = os.cpus().length || 1;
    const seed = Date.now() + (stats.messagesProcessed || 0) + (stats.commandsExecuted || 0);

    const terminal = [
      '╔══════════════════════════════════════╗',
      '║  W A - A U T O B O T  //  M A T R I X ║',
      '╠══════════════════════════════════════╣',
      '║  ROOT TERMINAL  •  SESSION: ACTIVE   ║',
      '╚══════════════════════════════════════╝',
      '',
      '  DIGITAL RAIN // INCOMING STREAM',
      makeRain(seed),
      '',
      '  [SYSTEM BOOT SEQUENCE]',
      '  [■■■■■■■■■■] 100%  CORE ONLINE',
      '  [■■■■■■■■■■] 100%  MEMORY LINKED',
      '  [■■■■■■■■■■] 100%  COMMAND ENGINE',
      '',
      '  [LIVE SYSTEM TELEMETRY]',
      '  UPTIME       : ' + duration(process.uptime()),
      '  MEMORY RSS   : ' + (memory.rss / 1048576).toFixed(1) + ' MB',
      '  CPU LOAD     : ' + load.toFixed(2) + ' / ' + cores + ' cores',
      '  CONNECTIONS  : ' + (serviceStats.activeConnections || 0) + ' active',
      '  CONNECTING   : ' + (serviceStats.connecting || 0),
      '',
      '  [ACTIVITY STREAM]',
      '  RX MESSAGES  : ' + (stats.messagesProcessed || 0),
      '  CMD EXECUTED : ' + (stats.commandsExecuted || 0),
      '  CMD SUCCESS  : ' + (stats.commandsSucceeded || 0),
      '  CMD ERRORS   : ' + (stats.commandsFailed || 0),
      '',
      '  [SIMULATED TERMINAL SCAN]',
      '  > Inspecting local runtime ........ OK',
      '  > Checking command engine ......... OK',
      '  > Checking connection registry .... OK',
      '  > No external network scan performed',
      '',
      '  ACCESS GRANTED',
      '  THE MATRIX IS RUNNING.',
      '',
      '  01001000 01000001 01000011 01001011',
      '  10110110 01001101 01000001 01010100',
      '  01010010 01001001 01011000 00100001',
      '',
      '╔══════════════════════════════════════╗',
      '║  WA-AUTOBOT // END OF TRANSMISSION   ║',
      '╚══════════════════════════════════════╝'
    ];

    const fence = String.fromCharCode(96).repeat(3);
    return fence + '\n' + terminal.join('\n') + '\n' + fence + '\n_Matrix terminal simulation • runtime values are live; counters reset on restart._';
  }
};
