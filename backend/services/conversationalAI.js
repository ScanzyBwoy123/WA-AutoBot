'use strict';

const PRIVATE_JID_SUFFIXES = ['@s.whatsapp.net', '@lid'];

function isEligiblePrivateMessage(message = {}) {
  if (!message || message.fromMe === true || message.isStatus === true) return false;
  const chatId = String(message.chatId || message.from || '').trim().toLowerCase();
  const body = String(message.body || '').trim();
  if (!chatId || !body || body.startsWith('.') || body.length > 3500) return false;
  if (
    chatId === 'status@broadcast' ||
    chatId.endsWith('@g.us') ||
    chatId.endsWith('@broadcast') ||
    chatId.endsWith('@newsletter')
  ) return false;
  return PRIVATE_JID_SUFFIXES.some(suffix => chatId.endsWith(suffix));
}

async function handleIncomingMessage({
  phone,
  message,
  accountService,
  aiProvider,
  client
} = {}) {
  if (!isEligiblePrivateMessage(message)) {
    return { handled: false, reason: 'NOT_ELIGIBLE_PRIVATE_MESSAGE' };
  }

  const account = accountService?.getAccount?.(phone);
  if (!account || account.aiEnabled !== true) {
    return { handled: false, reason: 'AI_DISABLED_OR_ACCOUNT_MISSING' };
  }

  const access = accountService?.checkAccount?.(phone);
  if (!access?.active) {
    return { handled: false, reason: 'ACCOUNT_INACTIVE' };
  }

  if (
    typeof aiProvider?.askQuestion !== 'function' ||
    typeof aiProvider?.getAskConversationId !== 'function' ||
    typeof aiProvider?.getAskMemoryIdentity !== 'function' ||
    typeof message.reply !== 'function'
  ) {
    return { handled: false, reason: 'AI_SERVICE_UNAVAILABLE' };
  }

  const context = {
    client,
    message,
    phone,
    from: message.from,
    chatId: message.chatId || message.from
  };
  const conversationId = aiProvider.getAskConversationId(context);
  const memoryIdentity = aiProvider.getAskMemoryIdentity(context);
  const answer = await aiProvider.askQuestion({
    question: String(message.body).trim(),
    requester: conversationId,
    conversationId,
    memoryIdentity
  });

  await message.reply(answer);
  return { handled: true, conversationId };
}

module.exports = {
  isEligiblePrivateMessage,
  handleIncomingMessage
};
