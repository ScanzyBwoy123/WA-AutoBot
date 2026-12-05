'use strict';

function parseArguments(input) {
  const values = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(input))) {
    values.push(match[1] ?? match[2] ?? match[3]);
  }
  return values;
}

module.exports = {
  name: 'poll',
  category: 'Group',
  description: 'Create a native WhatsApp poll in a group',
  async execute(context, args = []) {
    const chatId = String(context?.message?.from || context?.chatId || '');
    if (!chatId.endsWith('@g.us')) {
      return '❌ The .poll command can only be used inside a WhatsApp group.';
    }

    const rawArgs = Array.isArray(args) ? args.join(' ') : String(args || '');
    const values = parseArguments(rawArgs);
    if (values.length < 3) {
      return (
        '📊 *CREATE A GROUP POLL*\n\n' +
        'Use: *.poll "Question" "Option 1" "Option 2" [Option 3 ...]*\n\n' +
        'Example:\n' +
        '.poll "Where should we meet?" "Accra" "Kumasi" "Tamale"\n\n' +
        'Provide 2–12 options. Polls allow one choice per person.'
      );
    }

    const [question, ...options] = values;
    if (question.length > 255) {
      return '❌ The poll question is too long. Keep it within 255 characters.';
    }
    if (options.length < 2 || options.length > 12) {
      return '❌ A poll must have between 2 and 12 options.';
    }
    if (options.some(option => !option.trim() || option.length > 100)) {
      return '❌ Each option must contain 1–100 characters.';
    }
    const normalized = options.map(option => option.trim().toLowerCase());
    if (new Set(normalized).size !== normalized.length) {
      return '❌ Poll options must be unique.';
    }

    const client = context?.client;
    if (!client || typeof client.sendMessage !== 'function') {
      return '❌ WhatsApp client is unavailable. Make sure the account is connected.';
    }

    try {
      await client.sendMessage(chatId, {
        poll: {
          name: question.trim(),
          values: options.map(option => option.trim()),
          selectableCount: 1
        }
      });
      return null;
    } catch (error) {
      return `❌ Could not create the poll: ${error?.message || 'WhatsApp send failed'}`;
    }
  }
};
