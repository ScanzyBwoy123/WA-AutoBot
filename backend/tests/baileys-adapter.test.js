'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BaileysClientAdapter, toWhatsAppJid, getMessageText } = require('../services/baileysClientAdapter');

function createSocket() {
  const calls = [];
  return {
    calls,
    user: { id: '233555000111@s.whatsapp.net' },
    async sendMessage(...args) { calls.push(['sendMessage', ...args]); return { key: { id: 'sent' } }; },
    async readMessages(keys) { calls.push(['readMessages', keys]); },
    async updateBlockStatus(jid, action) { calls.push(['block', jid, action]); },
    async updateMediaMessage() {},
    end() { calls.push(['end']); }
  };
}

test('normalizes phone identifiers to Baileys JIDs', () => {
  assert.equal(toWhatsAppJid('233555000111'), '233555000111@s.whatsapp.net');
  assert.equal(toWhatsAppJid('233555000111@c.us'), '233555000111@s.whatsapp.net');
  assert.equal(toWhatsAppJid('status@broadcast'), 'status@broadcast');
});

test('extracts common WhatsApp message text', () => {
  assert.equal(getMessageText({ conversation: 'hello' }), 'hello');
  assert.equal(getMessageText({ extendedTextMessage: { text: 'details' } }), 'details');
  assert.equal(getMessageText({ imageMessage: { caption: 'photo caption' } }), 'photo caption');
});

test('wraps a Baileys message and preserves reply and reaction behavior', async () => {
  const socket = createSocket();
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value
  });
  const raw = {
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'message-1', fromMe: false },
    message: { conversation: '.ping' },
    messageTimestamp: 100
  };

  const message = adapter.wrapMessage(raw);
  assert.equal(message.body, '.ping');
  assert.equal(message.from, '233555000222@s.whatsapp.net');
  assert.equal(message.fromMe, false);
  assert.equal(message.hasMedia, false);

  await message.reply('Pong');
  await message.react('❤️');

  assert.equal(socket.calls[0][0], 'sendMessage');
  assert.deepEqual(socket.calls[0][2], { text: 'Pong' });
  assert.deepEqual(socket.calls[0][3], { quoted: raw });
  assert.deepEqual(socket.calls[1][2], {
    react: { text: '❤️', key: raw.key }
  });
});

test('forwards audio and video attachments to the Baileys socket unchanged', async () => {
  const socket = createSocket();
  const adapter = new BaileysClientAdapter(socket, {});
  const audio = Buffer.from('audio-bytes');
  const video = Buffer.from('video-bytes');

  await adapter.sendMessage('233555000222@s.whatsapp.net', {
    audio,
    mimetype: 'audio/mpeg',
    ptt: false
  });
  await adapter.sendMessage('233555000222@s.whatsapp.net', {
    video,
    mimetype: 'video/mp4',
    caption: 'Test video'
  });

  assert.equal(socket.calls[0][0], 'sendMessage');
  assert.equal(socket.calls[0][2].audio, audio);
  assert.equal(socket.calls[0][2].mimetype, 'audio/mpeg');
  assert.equal(socket.calls[0][2].ptt, false);

  assert.equal(socket.calls[1][0], 'sendMessage');
  assert.equal(socket.calls[1][2].video, video);
  assert.equal(socket.calls[1][2].mimetype, 'video/mp4');
  assert.equal(socket.calls[1][2].caption, 'Test video');
});

test('downloads ordinary media as the legacy base64 media shape', async () => {
  const socket = createSocket();
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value,
    downloadMediaMessage: async () => Buffer.from('media-bytes')
  });
  const message = adapter.wrapMessage({
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'image-1' },
    message: { imageMessage: { mimetype: 'image/png', caption: 'test image' } }
  });

  assert.equal(message.hasMedia, true);
  const media = await message.downloadMedia();
  assert.equal(media.mimetype, 'image/png');
  assert.equal(Buffer.from(media.data, 'base64').toString(), 'media-bytes');
});

test('does not expose view-once media as downloadable ordinary media', async () => {
  const socket = createSocket();
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value,
    downloadMediaMessage: async () => Buffer.from('private-media')
  });
  const message = adapter.wrapMessage({
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'view-once-1' },
    message: {
      viewOnceMessageV2: {
        message: { imageMessage: { mimetype: 'image/jpeg' } }
      }
    }
  });

  assert.equal(message.hasMedia, false);
  assert.equal(await message.downloadMedia(), null);
});

test('tracks bot-generated outgoing messages so their append events can be ignored', async () => {
  const socket = createSocket();
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value
  });
  const inbound = {
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'inbound-1', fromMe: true },
    message: { conversation: 'Hi' }
  };

  assert.equal(adapter.isBotGeneratedMessage(inbound), false);
  await adapter.sendMessage('233555000222@s.whatsapp.net', 'AI reply');
  const outgoing = {
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'sent', fromMe: true },
    message: { conversation: 'AI reply' }
  };

  assert.equal(adapter.isBotGeneratedMessage(outgoing), true);
  assert.equal(adapter.isBotGeneratedMessage({
    key: { remoteJid: '233555000333@s.whatsapp.net', id: 'sent', fromMe: true },
    message: { conversation: 'AI reply' }
  }), false);
});

test('message.reply records the bot-generated message ID', async () => {
  const socket = createSocket();
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value
  });
  const raw = {
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'inbound-2', fromMe: true },
    message: { conversation: 'Hi' }
  };
  const message = adapter.wrapMessage(raw);
  await message.reply('One reply');

  assert.equal(adapter.isBotGeneratedMessage({
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'sent', fromMe: true },
    message: { conversation: 'One reply' }
  }), true);
});


test('uses the cached original Baileys media message when downloading quoted media', async () => {
  const socket = createSocket();
  let downloaded = null;
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value,
    downloadMediaMessage: async raw => {
      downloaded = raw;
      if (!raw.message.imageMessage.url || !raw.message.imageMessage.directPath) {
        throw new Error('No valid media URL or directPath present in message');
      }
      return Buffer.from('original-image-bytes');
    }
  });
  const original = {
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'quoted-image-1', fromMe: false },
    message: {
      imageMessage: {
        mimetype: 'image/jpeg',
        url: 'https://mmg.whatsapp.net/media',
        directPath: '/v/t62.7118-24/test',
        mediaKey: Buffer.from('media-key')
      }
    }
  };
  adapter.wrapMessage(original);
  const command = adapter.wrapMessage({
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'command-1', fromMe: true },
    message: {
      extendedTextMessage: {
        text: '.vv',
        contextInfo: {
          stanzaId: 'quoted-image-1',
          quotedMessage: { imageMessage: { mimetype: 'image/jpeg' } }
        }
      }
    }
  });

  const media = await command.downloadQuotedMedia();
  assert.equal(downloaded, original);
  assert.equal(media.mimetype, 'image/jpeg');
  assert.equal(Buffer.from(media.data, 'base64').toString(), 'original-image-bytes');
});

test('downloads quoted ordinary media but rejects quoted view-once media', async () => {
  const socket = createSocket();
  let downloaded = null;
  const adapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value,
    downloadMediaMessage: async raw => {
      downloaded = raw;
      return Buffer.from('quoted-image-bytes');
    }
  });
  const ordinary = adapter.wrapMessage({
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'command-1', fromMe: true },
    message: {
      extendedTextMessage: {
        text: '.vv',
        contextInfo: {
          stanzaId: 'quoted-image-1',
          quotedMessage: { imageMessage: { mimetype: 'image/png' } }
        }
      }
    }
  });

  const media = await ordinary.downloadQuotedMedia();
  assert.equal(media.mimetype, 'image/png');
  assert.equal(Buffer.from(media.data, 'base64').toString(), 'quoted-image-bytes');
  assert.equal(downloaded.key.id, 'quoted-image-1');

  let protectedDownloadCalled = false;
  const protectedAdapter = new BaileysClientAdapter(socket, {
    normalizeMessageContent: value => value,
    downloadMediaMessage: async () => {
      protectedDownloadCalled = true;
      return Buffer.from('must-not-download');
    }
  });
  const protectedMessage = protectedAdapter.wrapMessage({
    key: { remoteJid: '233555000222@s.whatsapp.net', id: 'command-2', fromMe: true },
    message: {
      extendedTextMessage: {
        text: '.vv',
        contextInfo: {
          stanzaId: 'quoted-view-once-1',
          quotedMessage: {
            viewOnceMessageV2: {
              message: { imageMessage: { mimetype: 'image/jpeg' } }
            }
          }
        }
      }
    }
  });

  await assert.rejects(protectedMessage.downloadQuotedMedia(), /view-once media is protected/i);
  assert.equal(protectedDownloadCalled, false);
});
