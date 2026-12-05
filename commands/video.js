'use strict';

const videoSearchService = require('../backend/services/videoSearchService');
const authorizedMediaService = require('../backend/services/authorizedMediaService');

async function execute(context = {}, args = []) {
  const query = (Array.isArray(args) ? args : String(args || '').trim().split(/\s+/))
    .filter(Boolean)
    .join(' ')
    .trim();

  if (!query) {
    return '🎬 *VIDEO DOWNLOAD*\n\nUsage: *.video <video name>*\nExample: *.video nature documentary*';
  }

  let mediaFailure = '';
  try {
    const delivered = await authorizedMediaService.deliverMedia(context, query, 'video');
    if (delivered) {
      return '🎬 *VIDEO SENT*\n\n' + delivered.title +
        '\nCreator: ' + delivered.creator +
        '\nSource: ' + delivered.source +
        '\nThe playable video was sent to this chat.';
    }
  } catch (error) {
    mediaFailure = error?.message || 'The connected download sources could not be reached.';
    console.error('[Video] Media delivery failed:', error?.stack || error);
  }

  // Search results remain discovery links; only source-provided media files are sent.
  try {
    const videos = await videoSearchService.searchVideo(query, 5);
    if (!videos.length) {
      return '🎬 No downloadable video file was found in the connected media sources, and video search returned no results.';
    }

    const lines = videos.map((video, index) => {
      const details = [
        video.channel ? '👤 ' + video.channel : '',
        video.duration ? '⏱ ' + video.duration : ''
      ].filter(Boolean).join('  |  ');
      return (index + 1) + '. *' + video.title + '*\n' +
        (details ? details + '\n' : '') +
        '🔗 ' + video.url;
    });

    return '🎬 *VIDEO WATCH RESULTS — NOT DOWNLOADED*\n\n' +
      'These are official viewing links only. No playable video attachment was available for "' + query +
      '" from the connected download-permitted sources.' +
      (mediaFailure ? '\n\nDownload-source diagnostic: ' + mediaFailure : '') +
      '\n\n' + lines.join('\n\n');
  } catch (error) {
    console.error('[Video] Video search failed:', error?.stack || error);
    return '🎬 No downloadable video file was found, and video search is temporarily unavailable.';
  }
}

module.exports = { execute };
