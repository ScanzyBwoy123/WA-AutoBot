'use strict';

module.exports = {
  name: 'vv',
  aliases: ['viewonce'],
  category: 'Media',
  description: 'Privately forward quoted ordinary media to the account owner',

  async execute(context = {}) {
    const message = context?.message;
    const client = context?.client;
    const ownerJid = client?.info?.wid?._serialized || client?.socket?.user?.id || '';

    // Commands must be sent by the connected account owner, not another chat participant.
    if (message?.fromMe !== true) {
      return '🔒 Use .vv from your own WhatsApp account when replying to the media.';
    }
    if (!ownerJid || typeof client?.sendMessage !== 'function') {
      return '❌ The connected account owner inbox could not be identified.';
    }
    if (typeof message?.downloadQuotedMedia !== 'function') {
      return '❌ Quoted-media support is unavailable. Update the bot and reconnect.';
    }

    try {
      const media = await message.downloadQuotedMedia();
      await client.sendMessage(ownerJid, media);
      // Deliberately return no chat reply: the media is delivered only to the owner's inbox.
      return null;
    } catch (error) {
      return '❌ ' + (error?.message || 'Could not privately forward the quoted media.');
    }
  }
};
