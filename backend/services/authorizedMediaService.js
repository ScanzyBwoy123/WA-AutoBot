'use strict';

const USER_AGENT = 'WA-AutoBot/1.1 (multi-source media retrieval)';
const SEARCH_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
const MAX_VIDEO_BYTES = 48 * 1024 * 1024;

function normalizeLicense(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '');
}

function isPermissiveLicense(value, shortName = '') {
  const license = normalizeLicense(value);
  const label = String(shortName || '').replace(/<[^>]*>/g, ' ').toLowerCase();

  if (
    license.includes('creativecommons.org/publicdomain/zero/') ||
    license.includes('creativecommons.org/publicdomain/mark/') ||
    /public domain|cc0|cc zero/.test(label)
  ) {
    return true;
  }

  // Accept attribution, attribution-sharealike and attribution-noderivatives
  // licences for unchanged file delivery. Non-commercial licences are excluded.
  return /creativecommons\.org\/licenses\/by(-sa|-nd)?\/(1\.0|2\.0|2\.5|3\.0|4\.0)\//.test(license);
}

function safeQuery(value) {
  return String(value || '')
    .trim()
    .replace(/[\\"]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 160);
}

async function fetchJson(url, timeoutMs = SEARCH_TIMEOUT_MS) {
  const response = await fetch(url, {
    headers: {
      'user-agent': USER_AGENT,
      accept: 'application/json'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error('Media catalogue returned HTTP ' + response.status + '.');
  }

  return response.json();
}

function getArchiveSearchQuery(query, kind) {
  const escaped = safeQuery(query);
  if (!escaped) throw new Error('A media search query is required.');
  return 'mediatype:' + (kind === 'video' ? 'movies' : 'audio') + ' AND "' + escaped + '"';
}

async function searchArchive(query, kind) {
  const params = new URLSearchParams();
  params.set('q', getArchiveSearchQuery(query, kind));
  ['identifier', 'title', 'creator', 'licenseurl'].forEach(field => params.append('fl[]', field));
  params.set('rows', '10');
  params.set('page', '1');
  params.set('output', 'json');

  const result = await fetchJson('https://archive.org/advancedsearch.php?' + params.toString());
  return Array.isArray(result?.response?.docs) ? result.response.docs : [];
}

function getFileExtension(name) {
  const match = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function getMimeType(name, kind, fallback = '') {
  const extension = getFileExtension(name);
  if (kind === 'video') return extension === 'mp4' ? 'video/mp4' : '';
  const types = {
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    wav: 'audio/wav',
    flac: 'audio/flac'
  };
  return types[extension] || fallback || '';
}

function findPlayableFile(files, kind) {
  if (!Array.isArray(files)) return null;

  return files.find(file => {
    const name = String(file?.name || '');
    const mime = getMimeType(name, kind, file?.mime);
    if (!mime) return false;
    if (file.source && file.source !== 'original') return false;

    const restricted = value =>
      value === true || String(value || '').toLowerCase() === 'true';

    if (restricted(file.private) || restricted(file.restricted)) return false;

    const size = Number(file.size || 0);
    const limit = kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES;
    return !size || size <= limit;
  }) || null;
}

async function downloadBuffer(url, maxBytes) {
  const parsed = new URL(url);
  if (!['archive.org', 'www.archive.org', 'upload.wikimedia.org'].includes(parsed.hostname)) {
    throw new Error('The selected media source host is not supported.');
  }

  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  });

  if (!response.ok) throw new Error('Media download returned HTTP ' + response.status + '.');

  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) {
    throw new Error('The selected media exceeds the WhatsApp file-size limit.');
  }

  if (!response.body?.getReader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > maxBytes) {
      throw new Error('Downloaded media is empty or exceeds the file-size limit.');
    }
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

async function findArchiveMedia(query, kind) {
  const docs = await searchArchive(query, kind);

  for (const doc of docs) {
    const identifier = String(doc?.identifier || '').trim();
    if (!identifier) continue;

    try {
      const metadataResponse = await fetchJson(
        'https://archive.org/metadata/' + encodeURIComponent(identifier)
      );
      const metadata = metadataResponse?.metadata || {};
      const licenseUrl = String(metadata.licenseurl || doc.licenseurl || '').trim();

      if (!isPermissiveLicense(licenseUrl, metadata.license || '')) continue;

      const file = findPlayableFile(metadataResponse.files, kind);
      if (!file) continue;

      const maxBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES;
      if (Number(file.size || 0) > maxBytes) continue;

      const mediaUrl = 'https://archive.org/download/' +
        encodeURIComponent(identifier) + '/' + encodeURIComponent(file.name);
      const buffer = await downloadBuffer(mediaUrl, maxBytes);
      const title = String(metadata.title || doc.title || query).trim();
      const creator = String(metadata.creator || doc.creator || 'Unknown creator').trim();

      return {
        buffer,
        title,
        creator,
        licenseUrl,
        source: 'Internet Archive',
        sourceUrl: 'https://archive.org/details/' + encodeURIComponent(identifier),
        filename: String(file.name),
        mimetype: getMimeType(file.name, kind, file.mime)
      };
    } catch (error) {
      console.warn('[AuthorizedMedia] Internet Archive item skipped:', identifier, error?.message || error);
    }
  }

  return null;
}

function cleanMetadata(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

async function searchWikimediaCommons(query, kind) {
  const term = safeQuery(query);
  if (!term) throw new Error('A media search query is required.');

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: 'filetype:' + (kind === 'video' ? 'video' : 'audio') + ' ' + term,
    gsrlimit: '10',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiextmetadatafilter: 'LicenseUrl|LicenseShortName|Artist|Credit|UsageTerms'
  });

  const result = await fetchJson('https://commons.wikimedia.org/w/api.php?' + params.toString());
  const pages = Object.values(result?.query?.pages || {});

  return pages.map(page => ({
    title: page.title,
    image: Array.isArray(page.imageinfo) ? page.imageinfo[0] : null
  })).filter(item => item.image);
}

async function findCommonsMedia(query, kind) {
  const items = await searchWikimediaCommons(query, kind);

  for (const item of items) {
    const image = item.image || {};
    const filename = String(item.title || '').replace(/^File:/i, '');
    const mimetype = getMimeType(filename, kind, image.mime);
    if (!image.url || !mimetype) continue;

    const maxBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES;
    const size = Number(image.size || 0);
    if (size > maxBytes) continue;

    const metadata = image.extmetadata || {};
    const licenseUrl = cleanMetadata(metadata.LicenseUrl?.value);
    const licenseName = cleanMetadata(metadata.LicenseShortName?.value);
    if (!isPermissiveLicense(licenseUrl, licenseName)) continue;

    try {
      const buffer = await downloadBuffer(image.url, maxBytes);
      const creator = cleanMetadata(metadata.Artist?.value || metadata.Credit?.value) || 'Unknown creator';

      return {
        buffer,
        title: filename.replace(/\.[^.]+$/, ''),
        creator,
        licenseUrl: licenseUrl || licenseName,
        source: 'Wikimedia Commons',
        sourceUrl: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(item.title.replace(/ /g, '_')),
        filename,
        mimetype
      };
    } catch (error) {
      console.warn('[AuthorizedMedia] Wikimedia Commons item skipped:', filename, error?.message || error);
    }
  }

  return null;
}

async function findMedia(query, kind) {
  if (!['audio', 'video'].includes(kind)) {
    throw new Error('Media type must be audio or video.');
  }

  const sources = [
    { name: 'Internet Archive', search: () => findArchiveMedia(query, kind) },
    { name: 'Wikimedia Commons', search: () => findCommonsMedia(query, kind) }
  ];

  for (const source of sources) {
    try {
      const media = await source.search();
      if (media) return media;
    } catch (error) {
      console.warn('[AuthorizedMedia] Source unavailable:', source.name, error?.message || error);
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

  const media = await findMedia(query, kind);
  if (!media) return null;

  const attribution = media.creator === 'Unknown creator'
    ? media.title
    : media.title + ' — ' + media.creator;
  const licenceText = media.licenseUrl ? '\nLicence: ' + media.licenseUrl : '';
  const sourceText = '\nSource: ' + media.sourceUrl;

  if (kind === 'video') {
    await client.sendMessage(destination, {
      video: media.buffer,
      mimetype: media.mimetype,
      caption: attribution + licenceText + sourceText
    });
  } else {
    await client.sendMessage(destination, {
      audio: media.buffer,
      mimetype: media.mimetype,
      ptt: false,
      fileName: media.filename
    });
    await client.sendMessage(destination, {
      text: '🎵 ' + attribution + licenceText + sourceText
    });
  }

  return {
    title: media.title,
    creator: media.creator,
    source: media.source,
    sourceUrl: media.sourceUrl,
    licenseUrl: media.licenseUrl
  };
}

// Retain the old export name so existing integrations do not break.
module.exports = {
  findMedia,
  findAuthorizedMedia: findMedia,
  deliverMedia,
  isPermissiveLicense
};
