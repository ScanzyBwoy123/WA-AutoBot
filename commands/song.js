'use strict';

const db = require('../backend/database/db');
const authorizedMediaService = require('../backend/services/authorizedMediaService');

module.exports = {
  name: 'song',
  aliases: ['music'],
  category: 'Media',
  description: 'Search and send playable audio from supported media sources',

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
        return '🎵 I could not find a playable audio file for "' + query +
          '" in the connected open-licence media catalogues. Commercial releases may not be available for direct attachment. Try an openly licensed recording, an alternate title, or a different search phrase.';
      }

      return '🎵 *AUDIO SENT*\n\n' + result.title +
        '\nArtist/creator: ' + result.creator +
        '\nSource: ' + result.source +
        '\nThe playable audio was sent to this chat.';
    } catch (error) {
      console.error('[Song] Media delivery failed:', error?.stack || error);
      return '🎵 Song delivery could not be completed: ' +
        (error?.message || 'Media source unavailable.') + '\nPlease try again later.';
    }
  }
};
