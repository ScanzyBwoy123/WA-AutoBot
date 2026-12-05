'use strict';

const aiProvider = require('../backend/services/aiProvider');

module.exports = {
  name: 'askreset',
  category: 'AI & Productivity',
  description: 'Clear your recent AI conversation context',

  async execute(context = {}) {
    const conversationId = aiProvider.getAskConversationId(context);
    const cleared = aiProvider.clearAskHistory(conversationId);

    return cleared
      ? '🧹 Your recent .ask conversation context has been cleared.'
      : 'ℹ️ There is no recent .ask conversation context to clear.';
  }
};
