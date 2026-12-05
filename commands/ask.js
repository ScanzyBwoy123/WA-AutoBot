'use strict';

const aiProviderPath = '../backend/services/aiProvider';
let aiProvider = require(aiProviderPath);

module.exports = {
  name: 'ask',
  aliases: ['ai'],
  category: 'AI & Productivity',
  description: 'Ask the AI assistant a question',

  async execute(context = {}, args = []) {
    const question = Array.isArray(args) ? args.join(' ').trim() : '';

    if (!question) {
      return (
        '🧠 *ASK AI*\n\n' +
        'Ask a question or request an explanation.\n\n' +
        'Usage: *.ask <your question>*\n' +
        'Example: *.ask Explain photosynthesis simply*\n' +
        'Shortcut: *.ai <your question>*'
      );
    }

    try {
      // .reload refreshes command files but may leave backend services cached.
      if (
        typeof aiProvider.askQuestion !== 'function' ||
        typeof aiProvider.getAskConversationId !== 'function' ||
        typeof aiProvider.getAskMemoryIdentity !== 'function'
      ) {
        const providerPath = require.resolve(aiProviderPath);
        delete require.cache[providerPath];
        aiProvider = require(providerPath);
      }

      if (
        typeof aiProvider.askQuestion !== 'function' ||
        typeof aiProvider.getAskConversationId !== 'function' ||
        typeof aiProvider.getAskMemoryIdentity !== 'function'
      ) {
        throw new Error('AI provider is missing required conversation-memory functions.');
      }

      const conversationId = aiProvider.getAskConversationId(context);
      const memoryIdentity = aiProvider.getAskMemoryIdentity(context);
      const requester = conversationId;
      const answer = await aiProvider.askQuestion({
        question,
        requester,
        conversationId,
        memoryIdentity
      });

      return `🧠 *AI ASSISTANT*\n\n${answer}`;
    } catch (error) {
      return `⚠️ *AI request unavailable*\n\n${error?.message || 'An unexpected AI error occurred.'}`;
    }
  }
};
