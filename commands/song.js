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
        return '🎵 I could not find a matching song in the connected catalogues. Check the spelling or include the artist name, then try again.';
      }

      if (result.deliveryType === 'official_link') {
        return '🎵 *SONG FOUND*\\n\\n' + result.title +
          '\\nArtist: ' + result.creator +
          '\\nCatalogue: ' + result.source +
          '\\nOfficial listening link: ' + result.officialUrl +
          '\\n\\nA downloadable full audio file was not available from the licensed download sources, so I sent the official listening link instead.';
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
