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

// Require every search term to appear in the result title or creator.
// This blocks similar-title recordings by unrelated artists.
function audioSearchTokens(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function matchesRequestedMedia(query, title, creator, options = {}) {
  const requested = audioSearchTokens(query);
  const titleTokens = audioSearchTokens(title);
  if (!requested.length) return false;
  // Audio's one-word searches must be exact to avoid ambiguous song matches.
  if (options.exactSingleTitle && requested.length === 1 &&
      (titleTokens.length !== 1 || titleTokens[0] !== requested[0])) return false;
  const available = new Set([...titleTokens, ...audioSearchTokens(creator)]);
  return requested.every(token => available.has(token));
}

function matchesRequestedAudio(query, title, creator) {
  return matchesRequestedMedia(query, title, creator, { exactSingleTitle: true });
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
    opus: 'audio/ogg'
  };
  return types[extension] || fallback || '';
}

// WhatsApp playback needs a supported codec. Ogg/Vorbis files must not be
// mislabeled as Opus merely because both formats use the .ogg extension.
function getWhatsAppAudioMimeType(buffer, filename, fallback = '') {
  const extension = getFileExtension(filename);
  if (extension === 'mp3' || String(fallback).toLowerCase() === 'audio/mpeg') {
    return 'audio/mpeg';
  }
  if (['ogg', 'oga', 'opus'].includes(extension) ||
      String(fallback).toLowerCase().startsWith('audio/ogg')) {
    const header = Buffer.from(buffer || []).subarray(0, 65536);
    if (header.includes(Buffer.from('OpusHead'))) return 'audio/ogg; codecs=opus';
  }
  return '';
}

function assertWhatsAppAccepted(result, kind) {
  const messageId = result?.key?.id;
  if (!messageId) {
    throw new Error('WhatsApp did not return a message acknowledgement for the ' + kind + ' attachment.');
  }
  return messageId;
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
  const host = parsed.hostname.toLowerCase();
  const allowedHost = host === 'archive.org' || host.endsWith('.archive.org') ||
    host === 'wikimedia.org' || host.endsWith('.wikimedia.org') ||
    host === 'freesound.org' || host.endsWith('.freesound.org') ||
    host === 'jamendo.com' || host.endsWith('.jamendo.com');
  if (parsed.protocol !== 'https:' || !allowedHost) {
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
      const title = String(metadata.title || doc.title || '').trim();
      if (!title) continue;
      const creator = String(metadata.creator || doc.creator || 'Unknown creator').trim();
      const matches = kind === 'audio'
        ? matchesRequestedAudio(query, title, creator)
        : matchesRequestedMedia(query, title, creator);
      if (!matches) {
        console.info('[AuthorizedMedia] Skipping unrelated ' + kind + ' result:', title, creator);
        continue;
      }
      const licenseUrl = String(metadata.licenseurl || doc.licenseurl || '').trim();

      if (!isPermissiveLicense(licenseUrl, metadata.license || '')) continue;

      const file = findPlayableFile(metadataResponse.files, kind);
      if (!file) continue;

      const maxBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES;
      if (Number(file.size || 0) > maxBytes) continue;

      const mediaUrl = 'https://archive.org/download/' +
        encodeURIComponent(identifier) + '/' + encodeURIComponent(file.name);
      const buffer = await downloadBuffer(mediaUrl, maxBytes);
      const filename = String(file.name);
      const mimetype = kind === 'audio'
        ? getWhatsAppAudioMimeType(buffer, filename, file.mime)
        : getMimeType(filename, kind, file.mime);
      if (!mimetype) throw new Error('The audio codec is not supported for WhatsApp playback.');
      return {
        buffer,
        title,
        creator,
        licenseUrl,
        source: 'Internet Archive',
        sourceUrl: 'https://archive.org/details/' + encodeURIComponent(identifier),
        filename,
        mimetype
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
    const creator = cleanMetadata(metadata.Artist?.value || metadata.Credit?.value) || 'Unknown creator';
    const title = filename.replace(/\.[^.]+$/, '');
    const matches = kind === 'audio'
      ? matchesRequestedAudio(query, title, creator)
      : matchesRequestedMedia(query, title, creator);
    if (!matches) {
      console.info('[AuthorizedMedia] Skipping unrelated ' + kind + ' result:', title, creator);
      continue;
    }
    const licenseUrl = cleanMetadata(metadata.LicenseUrl?.value);
    const licenseName = cleanMetadata(metadata.LicenseShortName?.value);
    if (!isPermissiveLicense(licenseUrl, licenseName)) continue;

    try {
      const buffer = await downloadBuffer(image.url, maxBytes);
      const playableMime = kind === 'audio'
        ? getWhatsAppAudioMimeType(buffer, filename, mimetype)
        : mimetype;
      if (!playableMime) throw new Error('The audio codec is not supported for WhatsApp playback.');

      return {
        buffer,
        title,
        creator,
        licenseUrl: licenseUrl || licenseName,
        source: 'Wikimedia Commons',
        sourceUrl: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(item.title.replace(/ /g, '_')),
        filename,
        mimetype: playableMime
      };
    } catch (error) {
      console.warn('[AuthorizedMedia] Wikimedia Commons item skipped:', filename, error?.message || error);
    }
  }

  return null;
}


async function searchOpenverseAudio(query) {
  const params = new URLSearchParams({
    q: safeQuery(query),
    page_size: '20',
    license: 'by,by-sa,by-nd,cc0,pdm',
    extension: 'mp3',
    mature: 'false'
  });
  const result = await fetchJson('https://api.openverse.org/v1/audio/?' + params.toString());
  return Array.isArray(result?.results) ? result.results : [];
}

async function findOpenverseAudio(query) {
  const items = await searchOpenverseAudio(query);
  for (const item of items) {
    const title = cleanMetadata(item?.title) || query;
    const creator = cleanMetadata(item?.creator) || 'Unknown creator';
    if (!matchesRequestedAudio(query, title, creator)) {
      console.info('[AuthorizedMedia] Skipping unrelated Openverse audio result:', title, creator);
      continue;
    }
    const licenseUrl = String(item?.license_url || '').trim();
    const license = String(item?.license || '').trim();
    if (!isPermissiveLicense(licenseUrl, license)) continue;

    // Openverse's primary URL is a direct provider file URL. Some records also
    // expose alternate encodings; try only MP3 candidates and let the strict
    // download-host allowlist reject unsupported or unsafe destinations.
    const candidates = [
      { url: item?.url, filetype: item?.filetype, filesize: item?.filesize },
      ...(Array.isArray(item?.alt_files) ? item.alt_files : [])
    ];
    for (const candidate of candidates) {
      const url = String(candidate?.url || '').trim();
      if (!url) continue;
      const filename = String(
        candidate?.file_name ||
        candidate?.filename ||
        url.split('?')[0].split('/').pop() ||
        ''
      );
      const filetype = String(candidate?.filetype || '').toLowerCase();
      const mimetype = getMimeType(
        filename,
        'audio',
        filetype === 'mp3' ? 'audio/mpeg' : ''
      );
      if (mimetype !== 'audio/mpeg') continue;
      const size = Number(candidate?.filesize || candidate?.size || item?.filesize || 0);
      if (size > MAX_AUDIO_BYTES) continue;

      try {
        const buffer = await downloadBuffer(url, MAX_AUDIO_BYTES);
        const playableMime = getWhatsAppAudioMimeType(buffer, filename, mimetype);
        if (!playableMime) throw new Error('The audio codec is not supported for WhatsApp playback.');
        return {
          buffer,
          title,
          creator,
          licenseUrl,
          source: 'Openverse',
          sourceUrl: String(item?.foreign_landing_url || item?.detail_url || url),
          filename,
          mimetype: playableMime
        };
      } catch (error) {
        console.warn('[AuthorizedMedia] Openverse candidate skipped:', url, error?.message || error);
      }
    }
  }
  return null;
}

async function findJamendoAudio(query) {
  const clientId = String(process.env.JAMENDO_CLIENT_ID || '').trim();
  if (!clientId) return null;

  const params = new URLSearchParams({
    client_id: clientId,
    format: 'json',
    namesearch: safeQuery(query),
    audioformat: 'mp32',
    audiodlformat: 'mp32',
    limit: '20',
    include: 'licenses'
  });
  const result = await fetchJson('https://api.jamendo.com/v3.0/tracks/?' + params.toString());
  const tracks = Array.isArray(result?.results) ? result.results : [];

  for (const track of tracks) {
    const title = cleanMetadata(track?.name) || query;
    const creator = cleanMetadata(track?.artist_name) || 'Unknown creator';
    if (!matchesRequestedAudio(query, title, creator)) continue;
    const licenseUrl = String(track?.license_ccurl || '').trim();
    const downloadAllowed = track?.audiodownload_allowed === true || String(track?.audiodownload_allowed).toLowerCase() === 'true';
    if (!downloadAllowed || !isPermissiveLicense(licenseUrl)) continue;
    const url = String(track?.audiodownload || '').trim();
    if (!url) continue;

    try {
      const buffer = await downloadBuffer(url, MAX_AUDIO_BYTES);
      return {
        buffer,
        title,
        creator,
        licenseUrl,
        source: 'Jamendo',
        sourceUrl: String(track?.shareurl || track?.shorturl || url),
        filename: (cleanMetadata(track?.name) || 'audio') + '.mp3',
        mimetype: 'audio/mpeg'
      };
    } catch (error) {
      console.warn('[AuthorizedMedia] Jamendo item skipped:', error?.message || error);
    }
  }
  return null;
}

async function searchAppleMusicTrack(query) {
  const term = safeQuery(query);
  if (!term) return null;

  const params = new URLSearchParams({
    term,
    entity: 'song',
    media: 'music',
    limit: '25'
  });
  const result = await fetchJson('https://itunes.apple.com/search?' + params.toString());
  const tracks = Array.isArray(result?.results) ? result.results : [];

  for (const track of tracks) {
    const title = cleanMetadata(track?.trackName);
    const creator = cleanMetadata(track?.artistName);
    const officialUrl = String(track?.trackViewUrl || '').trim();
    if (!title || !creator || !officialUrl) continue;
    if (!matchesRequestedAudio(query, title, creator)) continue;

    return {
      title,
      creator,
      source: 'Apple Music',
      sourceUrl: officialUrl,
      officialUrl,
      album: cleanMetadata(track?.collectionName),
      linkOnly: true
    };
  }

  return null;
}

async function findMedia(query, kind) {
  if (!['audio', 'video'].includes(kind)) {
    throw new Error('Media type must be audio or video.');
  }

  const sources = kind === 'audio'
    ? [
        { name: 'Internet Archive', search: () => findArchiveMedia(query, kind) },
        { name: 'Wikimedia Commons', search: () => findCommonsMedia(query, kind) },
        { name: 'Openverse', search: () => findOpenverseAudio(query) },
        ...(String(process.env.JAMENDO_CLIENT_ID || '').trim()
          ? [{ name: 'Jamendo', search: () => findJamendoAudio(query) }]
          : []),
        { name: 'Apple Music catalogue', search: () => searchAppleMusicTrack(query) }
      ]
    : [
        { name: 'Internet Archive', search: () => findArchiveMedia(query, kind) },
        { name: 'Wikimedia Commons', search: () => findCommonsMedia(query, kind) }
      ];

  const failures = [];
  for (const source of sources) {
    try {
      const media = await source.search();
      if (media) return media;
      console.info('[AuthorizedMedia] No compatible licensed file found:', source.name);
    } catch (error) {
      const reason = error?.message || String(error);
      failures.push(source.name + ': ' + reason);
      console.warn('[AuthorizedMedia] Source unavailable:', source.name, reason);
    }
  }

  // Distinguish a genuine no-match from an outage affecting every provider.
  if (failures.length === sources.length) {
    const error = new Error('All connected media sources failed. ' + failures.join(' | '));
    error.code = 'MEDIA_SOURCES_UNAVAILABLE';
    throw error;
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

  if (media.linkOnly) {
    const albumLine = media.album ? '\nAlbum: ' + media.album : '';
    const message = '🎵 ' + media.title + ' — ' + media.creator +
      albumLine + '\nOfficial listening link: ' + media.officialUrl +
      '\nThis catalogue result is available through the official music service; a downloadable full audio file was not available from the connected licensed sources.';
    const acknowledgement = await client.sendMessage(destination, { text: message });
    if (!acknowledgement?.key?.id) {
      throw new Error('WhatsApp did not acknowledge the official song link message.');
    }
    return {
      title: media.title,
      creator: media.creator,
      source: media.source,
      sourceUrl: media.sourceUrl,
      officialUrl: media.officialUrl,
      deliveryType: 'official_link'
    };
  }

  const attribution = media.creator === 'Unknown creator'
    ? media.title
    : media.title + ' — ' + media.creator;
  const licenceText = media.licenseUrl ? '\nLicence: ' + media.licenseUrl : '';
  const sourceText = '\nSource: ' + media.sourceUrl;

  const acknowledgement = kind === 'video'
    ? await client.sendMessage(destination, {
        video: media.buffer,
        mimetype: media.mimetype,
        caption: attribution + licenceText + sourceText
      })
    : await client.sendMessage(destination, {
        audio: media.buffer,
        mimetype: media.mimetype,
        ptt: false
      });

  const messageId = assertWhatsAppAccepted(acknowledgement, kind);
  console.log('[AuthorizedMedia] WhatsApp accepted ' + kind + ' attachment:', messageId);

  if (kind === 'audio') {
    try {
      await client.sendMessage(destination, {
        text: '🎵 ' + attribution + licenceText + sourceText
      });
    } catch (error) {
      console.warn('[AuthorizedMedia] Audio was accepted, but attribution text could not be sent:', error?.message || error);
    }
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
  isPermissiveLicense,
  matchesRequestedAudio,
  matchesRequestedMedia,
  getWhatsAppAudioMimeType,
  assertWhatsAppAccepted
};
