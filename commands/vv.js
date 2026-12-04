'use strict';

module.exports = {
  name: 'vv',
  aliases: ['viewonce'],
  category: 'Media',
  description: 'Check view-once message handling',

  async execute(context = {}, args = []) {
    const mediaEngine = context?.mediaEngine;
    const phone = String(context?.phone || '').replace(/\\D/g, '');
    const clientReady = Boolean(phone && mediaEngine?.getClient?.(phone));

    return (
      '📸 *VIEW-ONCE MESSAGE HANDLING*\\n\\n' +
      (clientReady
        ? '🟢 Incoming message detection is connected.'
        : '🟡 Detection becomes active when this WhatsApp account is connected.') +
      '\\n\\n' +
      '🔒 View-once content is not downloaded, copied, or forwarded. ' +
      'The bot can notify you when a view-once message arrives.\\n\\n' +
      'Ordinary incoming photos, videos, audio, and documents remain supported.'
    );
  }
};
