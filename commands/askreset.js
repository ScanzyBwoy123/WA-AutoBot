'use strict';

const aiProviderPath = '../backend/services/aiProvider';
let aiProvider = require(aiProviderPath);

module.exports = {
  name: 'askreset',
  category: 'AI & Productivity',
  description: 'Clear your recent AI conversation context',

  async execute(context = {}) {
    if (
      typeof aiProvider.getAskConversationId !== 'function' ||
      typeof aiProvider.clearAskHistory !== 'function'
    ) {
      const providerPath = require.resolve(aiProviderPath);
      delete require.cache[providerPath];
      aiProvider = require(providerPath);
    }

    if (
      typeof aiProvider.getAskConversationId !== 'function' ||
      typeof aiProvider.clearAskHistory !== 'function'
    ) {
      return '⚠️ AI conversation memory is not available in the loaded provider.';
    }

    const conversationId = aiProvider.getAskConversationId(context);
    const cleared = aiProvider.clearAskHistory(conversationId);

    return cleared
      ? '🧹 Your recent .ask conversation context has been cleared.'
      : 'ℹ️ There is no recent .ask conversation context to clear.';
  }
};
