'use strict';

const videoSearchService = require('../backend/services/videoSearchService');
const authorizedMediaService = require('../backend/services/authorizedMediaService');

async function execute(context = {}, args = []) {
  const query = (Array.isArray(args) ? args : String(args || '').trim().split(/\\s+/))
    .filter(Boolean)
    .join(' ')
    .trim();

  if (!query) {
    return '🎬 *VIDEO DOWNLOAD*\n\nUsage: *.video <video name>*\nExample: *.video public domain nature film*';
  }

  try {
    const delivered = await authorizedMediaService.deliverMedia(context, query, 'video');
    if (delivered) {
      return '🎬 *VIDEO SENT*\n\n' + delivered.title +
        '\nCreator: ' + delivered.creator +
        '\nThe playable video was sent to this chat.';
    }
  } catch (error) {
    console.error('[Video] Authorized media delivery failed:', error?.stack || error);
  }

  // YouTube search is retained for discovery, but a YouTube watch URL is
  // never treated as permission or a direct downloadable media file.
  try {
    const videos = await videoSearchService.searchVideo(query, 5);
    if (!videos.length) {
      return '🎬 No matching video with an explicit supported download license was found. No video was downloaded.';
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

    return '🎬 *NO AUTHORIZED DOWNLOAD FOUND*\n\n' +
      'I found these YouTube watch results for "' + query + '", but watch links are not downloadable media files. ' +
      'No video was copied or sent.\n\n' + lines.join('\n\n');
  } catch (error) {
    console.error('[Video] YouTube search failed:', error?.stack || error);
    return '🎬 No authorized downloadable video was found, and YouTube search is temporarily unavailable.';
  }
}

module.exports = { execute };
