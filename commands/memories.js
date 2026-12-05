'use strict';

const memory = require('../backend/services/longTermMemory');

module.exports = {
  name: 'memories',
  aliases: ['forget', 'forgetall', 'memoryoff', 'memoryon'],
  category: 'AI & Productivity',
  description: 'View and manage your automatic AI memories',

  async execute(context = {}, args = []) {
    const owner = memory.getMemoryIdentity(context);
    if (!owner) {
      return '⚠️ Your WhatsApp sender identity could not be verified. Memory commands are unavailable in this chat.';
    }

    const command = String(context.command || 'memories').toLowerCase();

    if (command === 'memoryoff') {
      memory.setEnabled(owner, false);
      return '🛑 Automatic memory is now OFF for your messages. Existing saved memories remain until you delete them.';
    }

    if (command === 'memoryon') {
      memory.setEnabled(owner, true);
      return '🧠 Automatic memory is now ON for your messages.';
    }

    if (command === 'forgetall') {
      const removed = memory.clear(owner);
      return '🧹 Deleted ' + removed + ' saved memor' + (removed === 1 ? 'y.' : 'ies.');
    }

    if (command === 'forget') {
      const id = String(args?.[0] || '').trim();
      if (!id) return 'Usage: *.forget <memory ID>*\nUse *.memories* to view your memory IDs.';
      return memory.remove(owner, id)
        ? '🧹 Memory ' + id + ' was deleted.'
        : 'ℹ️ No saved memory was found with ID ' + id + '.';
    }

    const items = memory.list(owner);
    const response = !items.length
      ? '🧠 You have no saved long-term memories yet.\n\nUseful details may be saved automatically after enough conversation messages. Use *.memoryoff* to disable this feature.'
      : '🧠 *YOUR SAVED MEMORIES* (' + items.length + ')\n\n' +
        items.map(item => '• *' + item.id + '* [' + item.category + ']\n  ' + item.fact).join('\n\n') +
        '\n\nUse *.forget <ID>* to delete one, *.forgetall* to delete all, or *.memoryoff* to stop future saving.';

    const chatId = String(context.message?.chatId || context.message?.from || '');
    if (/@g\.us$/i.test(chatId)) {
      const sender = context.message?.key?.participant ||
        context.message?.key?.participantPn ||
        context.message?.key?.participantAlt ||
        (context.message?.author && context.message.author !== chatId ? context.message.author : '');
      if (!sender || typeof context.client?.sendMessage !== 'function') {
        return '⚠️ I could not verify your private sender address. Please use *.memories* in a private chat.';
      }
      try {
        await context.client.sendMessage(sender, { text: response });
        return '📩 Your saved memories have been sent to your private WhatsApp chat.';
      } catch (_) {
        return '⚠️ I could not send your memories privately. Please use *.memories* in a private chat.';
      }
    }

    return response;
  }
};
