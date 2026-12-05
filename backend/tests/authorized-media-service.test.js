'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getWhatsAppAudioMimeType,
  assertWhatsAppAccepted,
  matchesRequestedAudio,
  matchesRequestedMedia,
  findMedia
} = require('../services/authorizedMediaService');

test('matches requested audio against title and artist, rejecting similar-title false matches', () => {
  assert.equal(matchesRequestedAudio('Faded Alan Walker', 'Faded', 'Alan Walker'), true);
  assert.equal(matchesRequestedAudio('Alan Walker Faded', 'Faded', 'Alan Walker'), true);
  assert.equal(matchesRequestedAudio('Faded Alan Walker', "'Tis a Faded Picture", 'Florrie Forde'), false);
  assert.equal(matchesRequestedAudio('Faded Alan Walker', 'Faded', 'Florrie Forde'), false);
  assert.equal(matchesRequestedAudio('Faded', "'Tis a Faded Picture", 'Florrie Forde'), false);
  assert.equal(matchesRequestedAudio('Faded', 'Faded', 'Alan Walker'), true);
});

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

test('searches Openverse for licensed MP3 files and downloads provider-hosted media', async t => {
  const calls = [];
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async url => {
    const address = String(url);
    calls.push(address);
    if (address.includes('archive.org/advancedsearch.php')) {
      return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
    }
    if (address.includes('commons.wikimedia.org/w/api.php')) {
      return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
    }
    if (address.includes('api.openverse.org/v1/audio/')) {
      return new Response(JSON.stringify({
        results: [{
          title: 'Openly Licensed Test Track',
          creator: 'Test Artist',
          url: 'https://upload.wikimedia.org/example/test-track.mp3',
          filetype: 'mp3',
          filesize: 4,
          license: 'by',
          license_url: 'https://creativecommons.org/licenses/by/4.0/',
          foreign_landing_url: 'https://commons.wikimedia.org/wiki/File:Test_track.mp3'
        }]
      }), { status: 200 });
    }
    if (address.includes('upload.wikimedia.org/')) {
      return new Response(Buffer.from('valid-mp3-payload'), { status: 200 });
    }
    throw new Error('Unexpected media request: ' + address);
  };

  const media = await findMedia('test track', 'audio');
  assert.equal(media.title, 'Openly Licensed Test Track');
  assert.equal(media.mimetype, 'audio/mpeg');
  assert.equal(media.source, 'Openverse');
  const openverseRequest = calls.find(url => url.includes('api.openverse.org/v1/audio/'));
  assert.ok(openverseRequest.includes('extension=mp3'));
  assert.ok(calls.some(url => url.includes('upload.wikimedia.org/')));
});

test('falls back to an exact Apple Music catalogue match when no licensed download is found', async t => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async url => {
    const address = String(url);
    if (address.includes('archive.org/advancedsearch.php')) {
      return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
    }
    if (address.includes('commons.wikimedia.org/w/api.php')) {
      return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
    }
    if (address.includes('api.openverse.org/v1/audio/')) {
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }
    if (address.includes('itunes.apple.com/search')) {
      return new Response(JSON.stringify({ results: [
        {
          trackName: 'Faded',
          artistName: 'Alan Walker',
          collectionName: 'Different World',
          trackViewUrl: 'https://music.apple.com/us/album/faded/123456'
        },
        {
          trackName: 'Tis a Faded Picture',
          artistName: 'Florrie Forde',
          trackViewUrl: 'https://music.apple.com/us/album/unrelated/987654'
        }
      ] }), { status: 200 });
    }
    throw new Error('Unexpected media request: ' + address);
  };

  const media = await findMedia('Faded Alan Walker', 'audio');
  assert.equal(media.title, 'Faded');
  assert.equal(media.creator, 'Alan Walker');
  assert.equal(media.source, 'Apple Music');
  assert.equal(media.linkOnly, true);
  assert.equal(media.officialUrl, 'https://music.apple.com/us/album/faded/123456');
});

test('sends the official catalogue link when a commercial track has no authorized download', async t => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async url => {
    const address = String(url);
    if (address.includes('archive.org/advancedsearch.php')) {
      return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
    }
    if (address.includes('commons.wikimedia.org/w/api.php')) {
      return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
    }
    if (address.includes('api.openverse.org/v1/audio/')) {
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }
    if (address.includes('itunes.apple.com/search')) {
      return new Response(JSON.stringify({ results: [{
        trackName: 'Faded',
        artistName: 'Alan Walker',
        trackViewUrl: 'https://music.apple.com/us/album/faded/123456'
      }] }), { status: 200 });
    }
    throw new Error('Unexpected media request: ' + address);
  };

  const sent = [];
  const result = await require('../services/authorizedMediaService').deliverMedia({
    chatId: 'chat@example.com',
    client: {
      async sendMessage(destination, payload) {
        sent.push({ destination, payload });
        return { key: { id: 'message-apple-link' } };
      }
    }
  }, 'Faded Alan Walker', 'audio');

  assert.equal(result.deliveryType, 'official_link');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].destination, 'chat@example.com');
  assert.match(sent[0].payload.text, /music.apple.com/);
  assert.match(sent[0].payload.text, /downloadable full audio file was not available/);
});

test('reports when every enabled media provider is unavailable', async t => {
  const originalFetch = global.fetch;
  const originalJamendoClientId = process.env.JAMENDO_CLIENT_ID;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalJamendoClientId === undefined) delete process.env.JAMENDO_CLIENT_ID;
    else process.env.JAMENDO_CLIENT_ID = originalJamendoClientId;
  });
  delete process.env.JAMENDO_CLIENT_ID;
  global.fetch = async () => new Response('provider unavailable', { status: 503 });

  await assert.rejects(
    findMedia('network diagnostic test', 'audio'),
    error => error.code === 'MEDIA_SOURCES_UNAVAILABLE' &&
      /Internet Archive/.test(error.message) &&
      /Wikimedia Commons/.test(error.message) &&
      /Openverse/.test(error.message) &&
      /Apple Music catalogue/.test(error.message)
  );
});

test('matches requested video terms across title and creator without accepting unrelated videos', () => {
  assert.equal(matchesRequestedMedia('funny cats', 'Funny Cats Compilation', 'Wildlife Channel'), true);
  assert.equal(matchesRequestedMedia('Faded Alan Walker', 'Faded', 'Alan Walker'), true);
  assert.equal(matchesRequestedMedia('Faded Alan Walker', "'Tis a Faded Picture", 'Florrie Forde'), false);
  assert.equal(matchesRequestedAudio('Faded', 'Faded Extended Mix', 'Alan Walker'), false);
});

test('rejects unrelated Internet Archive video results before downloading them', async t => {
  const calls = [];
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async url => {
    const address = String(url);
    calls.push(address);
    if (address.includes('archive.org/advancedsearch.php')) {
      return new Response(JSON.stringify({
        response: {
          docs: [{
            identifier: 'unrelated-video',
            title: "'Tis a Faded Picture",
            creator: 'Florrie Forde'
          }]
        }
      }), { status: 200 });
    }
    if (address.includes('archive.org/metadata/unrelated-video')) {
      return new Response(JSON.stringify({
        metadata: {
          title: "'Tis a Faded Picture",
          creator: 'Florrie Forde',
          licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/'
        },
        files: [{ name: 'picture.mp4', size: 1024, source: 'original' }]
      }), { status: 200 });
    }
    if (address.includes('commons.wikimedia.org/w/api.php')) {
      return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
    }
    throw new Error('Unexpected media request: ' + address);
  };

  const media = await findMedia('Faded Alan Walker', 'video');
  assert.equal(media, null);
  assert.equal(calls.some(url => url.includes('/download/')), false);
});
