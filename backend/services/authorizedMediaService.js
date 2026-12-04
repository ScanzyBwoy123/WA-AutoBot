'use strict';

const USER_AGENT = 'WA-AutoBot/1.0 (authorized media retrieval)';
const SEARCH_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
const MAX_VIDEO_BYTES = 48 * 1024 * 1024;

const ALLOWED_LICENSES = [
  'creativecommons.org/publicdomain/zero/1.0/',
  'creativecommons.org/publicdomain/mark/1.0/',
  'creativecommons.org/licenses/by/4.0/',
  'creativecommons.org/licenses/by-sa/4.0/'
];

function normalizeLicense(value) {
  return String(value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
}

function isPermissiveLicense(value) {
  const license = normalizeLicense(value);
  return ALLOWED_LICENSES.some(allowed => license.includes(allowed));
}

function safeQuery(value) {
  return String(value || '').trim().replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').slice(0, 160);
}

async function fetchJson(url, timeoutMs = SEARCH_TIMEOUT_MS) {
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error('Media catalogue returned HTTP ' + response.status + '.');
  return response.json();
}

function getSearchQuery(query, mediaType) {
  const escaped = safeQuery(query);
  if (!escaped) throw new Error('A media search query is required.');
  return 'mediatype:' + mediaType + ' AND "' + escaped + '"';
}

async function searchArchive(query, kind) {
  const mediaType = kind === 'video' ? 'movies' : 'audio';
  const q = getSearchQuery(query, mediaType);
  const params = new URLSearchParams();
  params.set('q', q);
  ['identifier', 'title', 'creator', 'licenseurl'].forEach(field => params.append('fl[]', field));
  params.set('rows', '8');
  params.set('page', '1');
  params.set('output', 'json');

  const result = await fetchJson('https://archive.org/advancedsearch.php?' + params.toString());
  return Array.isArray(result?.response?.docs) ? result.response.docs : [];
}

function findPlayableFile(files, kind) {
  if (!Array.isArray(files)) return null;
  const allowed = kind === 'video'
    ? /\.mp4$/i
    : /\.mp3$/i;

  return files.find(file => {
    const name = String(file?.name || '');
    if (!allowed.test(name)) return false;
    if (file.source && file.source !== 'original') return false;
    if (file.private === true || file.private === 'true' || file.restricted === true || file.restricted === 'true') return false;
    const size = Number(file.size || 0);
    const limit = kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES;
    return !size || size <= limit;
  }) || null;
}

async function downloadBuffer(url, maxBytes) {
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error('Media download returned HTTP ' + response.status + '.');

  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) throw new Error('The selected media exceeds the WhatsApp file-size limit.');

  if (!response.body?.getReader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > maxBytes) throw new Error('Downloaded media is empty or exceeds the file-size limit.');
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('The selected media exceeds the WhatsApp file-size limit.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  if (!total) throw new Error('The media source returned an empty file.');
  return Buffer.concat(chunks, total);
}

async function findAuthorizedMedia(query, kind) {
  const docs = await searchArchive(query, kind);
  for (const doc of docs) {
    const identifier = String(doc?.identifier || '').trim();
    if (!identifier) continue;

    const metadataResponse = await fetchJson(
      'https://archive.org/metadata/' + encodeURIComponent(identifier)
    );
    const metadata = metadataResponse?.metadata || {};
    const licenseUrl = String(metadata.licenseurl || doc.licenseurl || '').trim();

    // Fail closed: only retrieve files with an explicit, source-declared
    // public-domain, CC0, CC BY 4.0, or CC BY-SA 4.0 license.
    if (!isPermissiveLicense(licenseUrl)) continue;

    const file = findPlayableFile(metadataResponse.files, kind);
    if (!file) continue;

    const maxBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES;
    const size = Number(file.size || 0);
    if (size > maxBytes) continue;

    const mediaUrl = 'https://archive.org/download/' +
      encodeURIComponent(identifier) + '/' +
      encodeURIComponent(file.name);

    try {
      const buffer = await downloadBuffer(mediaUrl, maxBytes);
      const title = String(metadata.title || doc.title || query).trim();
      const creator = String(metadata.creator || doc.creator || 'Unknown creator').trim();
      return {
        buffer,
        title,
        creator,
        licenseUrl,
        sourceUrl: 'https://archive.org/details/' + encodeURIComponent(identifier),
        filename: String(file.name),
        mimetype: kind === 'video' ? 'video/mp4' : 'audio/mpeg'
      };
    } catch (error) {
      console.warn('[AuthorizedMedia] Skipping archive item ' + identifier + ':', error?.message || error);
    }
  }
  return null;
}

async function deliverMedia(context, query, kind) {
  const destination = String(
    context?.chatId ||
    context?.from ||
    context?.message?.from ||
    ''
  );
  const client = context?.client;
  if (!client || typeof client.sendMessage !== 'function') {
    throw new Error('The WhatsApp media client is unavailable.');
  }
  if (!destination) throw new Error('The WhatsApp destination is unavailable.');

  const media = await findAuthorizedMedia(query, kind);
  if (!media) return null;

  const attribution = media.creator === 'Unknown creator'
    ? media.title
    : media.title + ' — ' + media.creator;
  const caption = attribution + '\nLicense: ' + media.licenseUrl +
    '\nSource: ' + media.sourceUrl;

  if (kind === 'video') {
    await client.sendMessage(destination, {
      video: media.buffer,
      mimetype: media.mimetype,
      caption
    });
  } else {
    await client.sendMessage(destination, {
      audio: media.buffer,
      mimetype: media.mimetype,
      ptt: false
    });
    await client.sendMessage(destination, {
      text: '🎵 ' + attribution + '\nLicense: ' + media.licenseUrl +
        '\nSource: ' + media.sourceUrl
    });
  }

  return { title: media.title, creator: media.creator, sourceUrl: media.sourceUrl, licenseUrl: media.licenseUrl };
}

module.exports = {
  findAuthorizedMedia,
  deliverMedia,
  isPermissiveLicense
};
