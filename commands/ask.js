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
    const action = String(args?.[0] || '').toLowerCase();

    if (
      context.command === 'ai' &&
      ['on', 'off', 'status'].includes(action) &&
      args.length === 1
    ) {
      if (context.message?.fromMe !== true) {
        return '⛔ Only the paired WhatsApp account owner can change AI settings.';
      }

      const accountService = context.multiAccountService;
      const account = accountService?.getAccount?.(context.phone);
      if (!account) return '❌ Paired account was not found.';

      if (action === 'status') {
        return '🤖 *CONVERSATIONAL AI*\n\nStatus: ' +
          (account.aiEnabled === true ? 'ON ✅' : 'OFF 🛑') +
          '\n\nUse *.ai on* or *.ai off* to change it.';
      }

      if (typeof accountService.setAIEnabled !== 'function') {
        return '❌ AI settings service is unavailable.';
      }

      const enabled = action === 'on';
      const saved = accountService.setAIEnabled(context.phone, enabled);
      if (!saved) {
        return enabled
          ? '⚠️ AI could not be enabled. Check that this account is active.'
          : '❌ AI setting could not be saved.';
      }

      return enabled
        ? '🤖 *CONVERSATIONAL AI ACTIVATED*\n\nI can now chat naturally with people who message this WhatsApp account.'
        : '🛑 *CONVERSATIONAL AI DEACTIVATED*\n\nI will stop replying to ordinary messages. Existing bot commands will continue working.';
    }

    if (!question) {
      return (
        '🧠 *ASK AI*\n\n' +
        'Ask a question or request an explanation.\n\n' +
        'Usage: *.ask <your question>*\n' +
        'Example: *.ask Explain photosynthesis simply*\n' +
        'Shortcut: *.ai <your question>*\n\n' +
        '*Conversational AI controls:*\n' +
        '• *.ai on* — Enable automatic replies\n' +
        '• *.ai off* — Pause automatic replies\n' +
        '• *.ai status* — Check AI status'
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
