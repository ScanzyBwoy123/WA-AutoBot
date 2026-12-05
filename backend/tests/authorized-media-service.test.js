'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getWhatsAppAudioMimeType,
  assertWhatsAppAccepted
} = require('../services/authorizedMediaService');

test('accepts MP3 audio as a WhatsApp-playable format', () => {
  assert.equal(
    getWhatsAppAudioMimeType(Buffer.from('mp3-data'), 'track.mp3', 'audio/mpeg'),
    'audio/mpeg'
  );
});

test('accepts Ogg only when the stream contains an Opus identification header', () => {
  const opus = Buffer.concat([Buffer.from('OggS'), Buffer.from('OpusHead'), Buffer.alloc(16)]);
  const vorbis = Buffer.concat([Buffer.from('OggS'), Buffer.from([1]), Buffer.from('vorbis')]);

  assert.equal(
    getWhatsAppAudioMimeType(opus, 'track.ogg', 'audio/ogg'),
    'audio/ogg; codecs=opus'
  );
  assert.equal(
    getWhatsAppAudioMimeType(vorbis, 'track.ogg', 'audio/ogg'),
    ''
  );
});

test('rejects audio when its codec cannot be verified as WhatsApp-playable', () => {
  assert.equal(
    getWhatsAppAudioMimeType(Buffer.from('unknown'), 'track.ogg', 'audio/ogg'),
    ''
  );
  assert.equal(
    getWhatsAppAudioMimeType(Buffer.from('flac'), 'track.flac', 'audio/flac'),
    ''
  );
});

test('requires a WhatsApp message acknowledgement for media delivery', () => {
  assert.equal(assertWhatsAppAccepted({ key: { id: 'message-123' } }, 'audio'), 'message-123');
  assert.throws(
    () => assertWhatsAppAccepted({}, 'video'),
    /did not return a message acknowledgement/
  );
});
