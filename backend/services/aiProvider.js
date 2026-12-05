'use strict';

const REQUEST_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 4;
const MAX_TEXT_LENGTH = 3500;
const requestHistory = new Map();

function getConfig() {
  return {
    enabled: String(process.env.AI_ENABLED || '').toLowerCase() === 'true',
    baseUrl: String(process.env.AI_API_BASE_URL || '').trim(),
    apiKey: String(process.env.AI_API_KEY || '').trim(),
    model: String(process.env.AI_MODEL || '').trim()
  };
}

function getCompletionUrl(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch (_) {
    throw new Error('AI provider URL is invalid. Check AI_API_BASE_URL.');
  }

  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('AI provider URL must use HTTPS.');
  }

  if (url.search || url.hash) {
    throw new Error('AI_API_BASE_URL must not contain query parameters or a fragment.');
  }

  if (!url.pathname.replace(/\/$/, '').endsWith('/chat/completions')) {
    url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  }

  return url.toString();
}

function takeRateLimitSlot(requester) {
  const key = String(requester || 'unknown');
  const now = Date.now();
  const recent = (requestHistory.get(key) || [])
    .filter(timestamp => now - timestamp < REQUEST_WINDOW_MS);

  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    requestHistory.set(key, recent);
    return false;
  }

  recent.push(now);
  requestHistory.set(key, recent);

  if (requestHistory.size > 500) {
    const oldestKey = requestHistory.keys().next().value;
    requestHistory.delete(oldestKey);
  }

  return true;
}

function extractText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();

  if (Array.isArray(content)) {
    return content
      .filter(part => part && typeof part.text === 'string')
      .map(part => part.text)
      .join('\n')
      .trim();
  }

  return '';
}

async function requestCompletion({ messages, requester, maxTokens = 1000, emptyMessage }) {
  const config = getConfig();

  if (!config.enabled) {
    throw new Error('AI features are not enabled yet. The owner must configure a verified free AI provider first.');
  }
  if (!config.baseUrl || !config.model) {
    throw new Error('AI provider is not configured. Set AI_API_BASE_URL and AI_MODEL in the hosting environment.');
  }
  if (!takeRateLimitSlot(requester)) {
    throw new Error('Rate limit reached. Try again in one minute.');
  }

  const endpoint = getCompletionUrl(config.baseUrl);
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.3,
        max_tokens: maxTokens
      })
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new Error('AI provider timed out. Try again later.');
    }
    throw new Error('Could not reach the AI provider. Check its endpoint and availability.');
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error('AI provider rejected its credentials. Check AI_API_KEY.');
  }
  if (response.status === 402) {
    throw new Error('AI provider requires payment. The request was stopped; no payment was made by WA-AutoBot.');
  }
  if (response.status === 429) {
    throw new Error('AI provider rate limit reached. Try again later.');
  }
  if (!response.ok) {
    throw new Error(`AI provider returned an error (HTTP ${response.status}).`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch (_) {
    throw new Error('AI provider returned an invalid response.');
  }

  const answer = extractText(payload);
  if (!answer) {
    throw new Error(emptyMessage || 'AI provider returned no response. Try again.');
  }

  return answer;
}

async function translateText({ targetLanguage, text, requester }) {
  if (!targetLanguage || !text) {
    throw new Error('Provide a target language and text to translate.');
  }
  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error('Text is too long. The limit is 3,500 characters per translation.');
  }

  return requestCompletion({
    requester,
    maxTokens: 900,
    emptyMessage: 'AI provider returned no translation. Try another model.',
    messages: [
      {
        role: 'system',
        content: 'You are a precise translation engine. Translate the user text into the requested target language. Preserve meaning, tone, names, numbers, formatting, and line breaks. Do not explain the translation or add commentary. If the text is already in the target language, return it unchanged.'
      },
      {
        role: 'user',
        content: `Target language: ${targetLanguage}\n\nText to translate:\n${text}`
      }
    ]
  });
}

async function extractLongTermMemories({ messages, requester }) {
  if (!Array.isArray(messages) || !messages.length) return [];
  const source = messages.slice(0, 10).map((message, index) => (index + 1) + '. ' + String(message || '').slice(0, 1800)).join('\n');
  const raw = await requestCompletion({
    requester,
    maxTokens: 450,
    emptyMessage: 'AI provider returned no memory extraction result.',
    messages: [
      {
        role: 'system',
        content: 'You extract only stable, useful, non-sensitive facts that the speaker clearly stated about themselves. Allowed categories: preference, interest, goal, project, communication. Never save facts about a person's age, location, health or medical status, finances, religion, politics, relationships, sexuality, legal status, or other sensitive personal data. Ignore secrets, credentials, passwords, codes, account numbers, and facts about other people. Ignore temporary small talk and uncertain claims. Return ONLY valid JSON in this exact shape: {"memories":[{"category":"preference|interest|goal|project|communication","fact":"short first-person fact"}]}. Return an empty memories array when nothing qualifies. Maximum 5 facts. Do not quote entire messages.'
      },
      { role: 'user', content: 'Review these recent messages from one speaker and extract eligible facts about that speaker only:\n' + source }
    ]
  });
  let parsed;
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    parsed = JSON.parse(cleaned);
  } catch (_) {
    throw new Error('AI memory extraction returned invalid JSON.');
  }
  if (!Array.isArray(parsed?.memories)) return [];
  return parsed.memories.slice(0, 5).filter(item =>
    item && typeof item.fact === 'string' && typeof item.category === 'string'
  ).map(item => ({ category: item.category.toLowerCase(), fact: item.fact.trim() }));
}

async function askQuestion({ question, requester, conversationId = requester, memoryIdentity }) {
  if (!question || typeof question !== 'string') {
    throw new Error('Enter a question for the AI assistant.');
  }
  if (question.length > MAX_TEXT_LENGTH) {
    throw new Error('Your question is too long. The limit is 3,500 characters.');
  }

  const memory = require('./askConversationMemory');
  const history = memory.getHistory(conversationId);
  let savedMemoryContext = '';
  if (memoryIdentity) {
    try {
      const longTermMemory = require('./longTermMemory');
      const savedMemories = longTermMemory.isEnabled(memoryIdentity)
        ? longTermMemory.list(memoryIdentity).slice(0, 15)
        : [];
      if (savedMemories.length) {
        savedMemoryContext = '\n\nRelevant saved details about this speaker (use only when relevant; do not assume they are current if time-sensitive):\n' + savedMemories.map(item => '- ' + item.fact).join('\n');
      }
    } catch (_) {}
  }
  const answer = await requestCompletion({
    requester,
    maxTokens: 1100,
    emptyMessage: 'AI provider returned no answer. Try asking in a different way.',
    messages: [
      {
        role: 'system',
        content: 'You are a helpful, accurate and concise assistant. Answer the user\'s question clearly. Explain unfamiliar concepts in simple language when useful. Use the recent conversation only when it is relevant to the current question. If a follow-up is ambiguous, use the recent context when reasonably clear; otherwise ask a brief clarifying question. If a question is ambiguous, state the uncertainty instead of inventing facts. Do not claim to have performed actions you cannot perform.' + savedMemoryContext
      },
      ...history,
      {
        role: 'user',
        content: question
      }
    ]
  });

  memory.saveExchange(conversationId, question, answer);
  return answer;
}

function clearAskHistory(conversationId) {
  return require('./askConversationMemory').clearHistory(conversationId);
}

function getAskConversationId(context) {
  return require('./askConversationMemory').getConversationId(context);
}

function getAskMemoryIdentity(context) {
  const chatId = String(context?.message?.chatId || context?.message?.from || '');
  // Saved personal details are only injected into private-chat AI requests.
  // Group messages are still captured separately for later private use.
  if (/@g\.us$/i.test(chatId)) return null;
  return require('./longTermMemory').getMemoryIdentity(context);
}

module.exports = {
  translateText,
  askQuestion,
  extractLongTermMemories,
  clearAskHistory,
  getAskConversationId,
  getAskMemoryIdentity,
  getCompletionUrl,
  extractText
};
