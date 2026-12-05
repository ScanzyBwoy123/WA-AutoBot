'use strict';

const { searchYouTube } = require('ytsearch.js');
const { matchesRequestedMedia } = require('./authorizedMediaService');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function extractInitialData(html) {
  const markers = [
    'var ytInitialData = ',
    'ytInitialData = ',
    'window["ytInitialData"] = '
  ];

  for (const marker of markers) {
    const markerIndex = html.indexOf(marker);
    if (markerIndex < 0) continue;

    const start = html.indexOf('{', markerIndex + marker.length);
    if (start < 0) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < html.length; i++) {
      const char = html[i];

      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }

      if (char === '"') inString = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }

  throw new Error('YouTube search page did not contain readable initial data.');
}

function fallbackVideoSearch(query, limit) {
  return fetch('https://www.youtube.com/results?search_query=' + encodeURIComponent(query), {
    headers: {
      'user-agent': USER_AGENT,
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      'cookie': 'CONSENT=YES+1'
    },
    signal: AbortSignal.timeout(15000)
  }).then(async response => {
    if (!response.ok) throw new Error('YouTube returned HTTP ' + response.status + '.');
    const html = await response.text();
    const initialData = extractInitialData(html);
    const found = [];
    const seen = new Set();

    function visit(value) {
      if (!value || typeof value !== 'object' || found.length >= limit * 4) return;

      if (value.videoRenderer && typeof value.videoRenderer === 'object') {
        const video = value.videoRenderer;
        const id = String(video.videoId || '').trim();
        const title = String(
          video.title?.runs?.map(part => part.text || '').join('') ||
          video.title?.simpleText ||
          ''
        ).trim();

        if (id && title && !seen.has(id)) {
          seen.add(id);
          const author = video.ownerText?.runs?.[0]?.text ||
            video.shortBylineText?.runs?.[0]?.text ||
            video.channelName?.runs?.[0]?.text || 'Unknown channel';
          found.push({
            title,
            url: 'https://www.youtube.com/watch?v=' + id,
            channel: String(author),
            duration: String(video.lengthText?.simpleText || ''),
            views: video.viewCountText?.simpleText || ''
          });
        }
      }

      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else {
        for (const item of Object.values(value)) visit(item);
      }
    }

    visit(initialData);
    return found;
  });
}

function normalizeVideos(videos, limit) {
  if (!Array.isArray(videos)) return [];

  return videos.map(video => {
    const videoId = String(video?.videoId || video?.id || '').trim();
    const url = String(video?.watchUrl || video?.url || video?.videoUrl || '').trim() ||
      (videoId && /^[A-Za-z0-9_-]{6,20}$/.test(videoId)
        ? 'https://www.youtube.com/watch?v=' + videoId
        : '');

    return {
      title: String(video?.title || 'Untitled video'),
      url,
      channel: String(video?.author?.name || video?.channel?.name || video?.author || 'Unknown channel'),
      duration: String(video?.duration?.timestamp || video?.duration || video?.timestamp || ''),
      views: video?.viewCount ?? video?.views
    };
  }).filter(video => video.url).slice(0, limit);
}

function filterMatchingVideos(videos, query, limit = 5) {
  const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 5);
  return normalizeVideos(videos, 20)
    .filter(video => matchesRequestedMedia(query, video.title, video.channel))
    .slice(0, safeLimit);
}

async function searchVideo(query, limit = 5) {
  const term = String(query || '').trim();
  if (!term) throw new Error('A video search query is required.');

  const resultLimit = Math.min(Math.max(Number(limit) || 5, 1), 5);
  let primaryError;

  try {
    const result = await searchYouTube(term, {
      type: 'video',
      limit: 10
    });
    const videos = filterMatchingVideos(result?.videos, term, resultLimit);
    if (videos.length) return videos;
  } catch (error) {
    primaryError = error;
  }

  try {
    const fallbackVideos = filterMatchingVideos(
      await fallbackVideoSearch(term, resultLimit),
      term,
      resultLimit
    );
    if (fallbackVideos.length) return fallbackVideos;
    throw new Error('The fallback search returned no video entries.');
  } catch (fallbackError) {
    const error = new Error(
      'Primary YouTube search failed: ' + (primaryError?.message || 'no results') +
      '; fallback search failed: ' + (fallbackError?.message || String(fallbackError))
    );
    error.cause = fallbackError;
    throw error;
  }
}

module.exports = { searchVideo, filterMatchingVideos };
