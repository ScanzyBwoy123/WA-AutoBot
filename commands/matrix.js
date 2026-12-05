'use strict';

const os = require('node:os');
const db = require('../backend/database/db');

const FRAME_DELAY_MS = 650;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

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

function boxed(text) {
  const fence = String.fromCharCode(96).repeat(3);
  return fence + '\n' + text + '\n' + fence +
    '\n_Matrix terminal simulation • live runtime values • counters reset on restart._';
}

function getSnapshot(context) {
  const stats = db.getStats();
  const serviceStats = typeof context.service?.getStats === 'function'
    ? context.service.getStats()
    : {};
  const memory = process.memoryUsage();
  const load = os.loadavg()[0];
  const cores = os.cpus().length || 1;

  return {
    stats,
    serviceStats,
    uptime: duration(process.uptime()),
    memory: (memory.rss / 1048576).toFixed(1),
    load: load.toFixed(2),
    cores
  };
}

function renderFinal(snapshot, seed) {
  const { stats, serviceStats } = snapshot;
  return boxed([
    '╔══════════════════════════════════════╗',
    '║  W A - A U T O B O T  //  M A T R I X ║',
    '╠══════════════════════════════════════╣',
    '║  ROOT TERMINAL  •  SESSION: ACTIVE   ║',
    '╚══════════════════════════════════════╝',
    '',
    '  DIGITAL RAIN // INCOMING STREAM',
    makeRain(seed, 7, 24),
    '',
    '  [SYSTEM BOOT SEQUENCE]',
    '  [■■■■■■■■■■] 100%  CORE ONLINE',
    '  [■■■■■■■■■■] 100%  MEMORY LINKED',
    '  [■■■■■■■■■■] 100%  COMMAND ENGINE',
    '',
    '  [LIVE SYSTEM TELEMETRY]',
    '  UPTIME       : ' + snapshot.uptime,
    '  MEMORY RSS   : ' + snapshot.memory + ' MB',
    '  CPU LOAD     : ' + snapshot.load + ' / ' + snapshot.cores + ' cores',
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
  ].join('\n'));
}

function renderStage(snapshot, seed, stage) {
  const { stats, serviceStats } = snapshot;
  const rain = makeRain(seed + stage * 7919, 6, 24);
  const progress = ['[■■□□□□□□□□] 20%', '[■■■■□□□□□□] 40%', '[■■■■■■□□□□] 60%', '[■■■■■■■■□□] 80%'];
  const common = [
    '╔══════════════════════════════════════╗',
    '║  W A - A U T O B O T  //  M A T R I X ║',
    '╠══════════════════════════════════════╣',
    '║  ROOT TERMINAL  •  SESSION: ACTIVE   ║',
    '╚══════════════════════════════════════╝',
    '',
    '  DIGITAL RAIN // LIVE DATA STREAM',
    rain,
    ''
  ];

  if (stage === 0) {
    return boxed(common.concat([
      '  [BOOTING MATRIX CORE]',
      '  ' + progress[0] + ' INITIALIZING',
      '  > Loading command interface...',
      '  > Linking runtime monitor...',
      '  > Preparing terminal stream...'
    ]).join('\n'));
  }

  if (stage === 1) {
    return boxed(common.concat([
      '  [LOCAL SYSTEM SCAN]',
      '  ' + progress[1] + ' SCANNING',
      '  > Runtime process ............ FOUND',
      '  > Command engine ............. FOUND',
      '  > WhatsApp transport ......... ' + (serviceStats.transport || 'Baileys'),
      '  > External network scan ...... NOT PERFORMED'
    ]).join('\n'));
  }

  if (stage === 2) {
    return boxed(common.concat([
      '  [LIVE TELEMETRY]',
      '  ' + progress[2] + ' READING',
      '  > Uptime ..................... ' + snapshot.uptime,
      '  > Memory RSS ................. ' + snapshot.memory + ' MB',
      '  > CPU load ................... ' + snapshot.load,
      '  > Active connections ......... ' + (serviceStats.activeConnections || 0),
      '  > Incoming messages .......... ' + (stats.messagesProcessed || 0)
    ]).join('\n'));
  }

  return boxed(common.concat([
    '  [ACCESS VERIFICATION]',
    '  ' + progress[3] + ' VERIFYING',
    '  > Command engine ............. ONLINE',
    '  > Connection registry ....... ONLINE',
    '  > Error counter ............. ' + (stats.commandsFailed || 0),
    '  > Binary channel ............ 01001000 01000001',
    '',
    '  ACCESS GRANTED',
    '  FINALIZING MATRIX DISPLAY...'
  ]).join('\n'));
}

module.exports = {
  name: 'matrix',
  description: 'Display an animated Matrix-inspired hacker terminal simulation',
  async execute(context = {}) {
    const seed = Date.now();
    const snapshot = getSnapshot(context);
    const finalFrame = renderFinal(
      snapshot,
      seed + (snapshot.stats.messagesProcessed || 0) + (snapshot.stats.commandsExecuted || 0)
    );

    const message = context.message;
    const socket = context.client?.socket;
    const destination = message?.chatId || message?.from;

    // Keep the original one-message output if edit support is unavailable.
    if (
      typeof message?.reply !== 'function' ||
      typeof socket?.sendMessage !== 'function' ||
      !destination
    ) {
      return finalFrame;
    }

    let sent;
    try {
      sent = await message.reply(renderStage(snapshot, seed, 0));
      if (!sent?.key) return finalFrame;

      for (let stage = 1; stage <= 3; stage += 1) {
        await sleep(FRAME_DELAY_MS);
        await socket.sendMessage(
          destination,
          { text: renderStage(snapshot, seed, stage) },
          { edit: sent.key }
        );
      }

      await sleep(FRAME_DELAY_MS);
      await socket.sendMessage(
        destination,
        { text: finalFrame },
        { edit: sent.key }
      );

      // The animated message has already been sent and finalized.
      return undefined;
    } catch (error) {
      console.error('[Matrix] Animation failed:', error?.message || error);
      // Avoid sending a duplicate message if the first frame was delivered.
      return sent?.key ? undefined : finalFrame;
    }
  }
};
