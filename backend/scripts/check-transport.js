'use strict';

async function main() {
  const baileys = await import('@whiskeysockets/baileys');
  const socketFactory = baileys.default || baileys.makeWASocket;
  const required = [
    ['socket factory', typeof socketFactory === 'function'],
    ['useMultiFileAuthState', typeof baileys.useMultiFileAuthState === 'function'],
    ['downloadMediaMessage', typeof baileys.downloadMediaMessage === 'function'],
    ['DisconnectReason', Boolean(baileys.DisconnectReason)]
  ];

  for (const [name, available] of required) {
    console.log(`[TransportCheck] ${name}: ${available ? 'available' : 'missing'}`);
    if (!available) throw new Error(`Baileys export is missing: ${name}`);
  }

  console.log('[TransportCheck] Baileys transport dependencies are ready.');
  console.log('[TransportCheck] No browser or WhatsApp session was started.');
}

main().catch(error => {
  console.error('[TransportCheck] Failed:', error?.stack || error?.message || error);
  process.exitCode = 1;
});
