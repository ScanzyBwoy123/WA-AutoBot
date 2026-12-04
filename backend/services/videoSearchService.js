'use strict';

const { searchYouTube } = require('ytsearch.js');

async function searchVideo(query, limit = 5) {
  const term = String(query || '').trim();
  if (!term) throw new Error('A video search query is required.');

  const result = await searchYouTube(term, {
    type: 'video',
    limit: Math.min(Math.max(Number(limit) || 10, 10), 50)
  });

  const videos = Array.isArray(result?.videos) ? result.videos : [];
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
      duration: String(video?.duration?.timestamp || video?.timestamp || video?.duration || ''),
      views: video?.viewCount ?? video?.views
    };
  }).filter(video => video.url).slice(0, Math.min(Math.max(Number(limit) || 5, 1), 5));
}

module.exports = { searchVideo };
