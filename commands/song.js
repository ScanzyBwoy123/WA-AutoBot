'use strict';

const db = require('../backend/database/db');
const authorizedMediaService = require('../backend/services/authorizedMediaService');

module.exports = {
  name: 'song',
  aliases: ['music'],
  category: 'Media',
  description: 'Find and send an authorized downloadable song',

  async execute(context = {}, args = []) {
    const query = (Array.isArray(args) ? args : String(args || '').trim().split(/\s+/))
      .filter(Boolean)
      .join(' ')
      .trim();

    if (!query) {
      return '⚠️ Usage: .song <song name>';
    }

    db.logActivity('Song media requested: ' + query, 'info');

    try {
      const result = await authorizedMediaService.deliverMedia(context, query, 'audio');
      if (!result) {
        return '🎵 No downloadable audio with an explicit supported license was found for "' +
          query + '". No unlicensed copy was downloaded. Try a different title or artist.';
      }

      return '🎵 *AUDIO SENT*\n\n' + result.title +
        '\nArtist/creator: ' + result.creator +
        '\nThe playable audio was sent to this chat.';
    } catch (error) {
      console.error('[Song] Authorized media delivery failed:', error?.stack || error);
      return '🎵 Song delivery could not be completed: ' +
        (error?.message || 'Media source unavailable.') + '\nPlease try again later.';
    }
  }
};
