'use strict';

const videoSearchService = require('../backend/services/videoSearchService');

async function execute(context = {}, args = []) {
  const query = (Array.isArray(args) ? args : String(args || '').trim().split(/\\s+/))
    .filter(Boolean)
    .join(' ')
    .trim();

  if (!query) {
    return '🎬 *VIDEO SEARCH*\\n\\nUsage: *.video <video name>*\\nExample: *.video Ghana music*';
  }

  try {
    const videos = await videoSearchService.searchVideo(query, 5);
    if (!videos.length) {
      return '🎬 *VIDEO SEARCH*\\n\\n🔎 Query: *' + query + '*\\n\\nNo matching YouTube videos were found. Try a different search phrase.';
    }

    const lines = videos.map((video, index) => {
      const details = [
        video.channel ? '👤 ' + video.channel : '',
        video.duration ? '⏱ ' + video.duration : ''
      ].filter(Boolean).join('  |  ');
      return (index + 1) + '. *' + video.title + '*\\n' +
        (details ? details + '\\n' : '') +
        '🔗 ' + video.url;
    });

    return '🎬 *YOUTUBE VIDEO RESULTS*\\n\\n🔎 Query: *' + query + '*\\n\\n' +
      lines.join('\\n\\n');
  } catch (error) {
    console.error('[Video] YouTube search failed:', error?.stack || error);
    return '🎬 *VIDEO SEARCH*\\n\\n⚠️ YouTube search is temporarily unavailable. Please try again shortly.';
  }
}

module.exports = { execute };
