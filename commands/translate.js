'use strict';

const aiProvider = require('../backend/services/aiProvider');

module.exports = {
  name: 'translate',
  aliases: ['tr'],
  category: 'AI & Productivity',
  description: 'Translate text into another language',

  async execute(context = {}, args = []) {
    if (!Array.isArray(args) || args.length < 2) {
      return (
        '🌐 *TRANSLATE*\n\n' +
        'Usage: *.translate <language> <text>*\n' +
        'Example: *.translate French Good morning, how are you?*\n' +
        'Shortcut: *.tr Spanish Hello*'
      );
    }

    const targetLanguage = String(args[0] || '').trim();
    const text = args.slice(1).join(' ').trim();

    if (!/^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,39}$/u.test(targetLanguage)) {
      return '❌ Enter a valid target language, for example French, Spanish, or Twi.';
    }

    if (!text) return '❌ Enter the text you want translated.';

    try {
      const requester =
        context?.chatId ||
        context?.from ||
        context?.phone ||
        'unknown';

      const translation = await aiProvider.translateText({
        targetLanguage,
        text,
        requester
      });

      return `🌐 *Translation → ${targetLanguage}*\n\n${translation}`;
    } catch (error) {
      return `⚠️ *Translation unavailable*\n\n${error?.message || 'An unexpected AI error occurred.'}`;
    }
  }
};
