'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const aiProvider = require('../services/aiProvider');

test('builds the Groq-compatible chat completions endpoint', () => {
  assert.equal(
    aiProvider.getCompletionUrl('https://api.groq.com/openai/v1'),
    'https://api.groq.com/openai/v1/chat/completions'
  );
});

test('does not duplicate a complete chat completions path', () => {
  assert.equal(
    aiProvider.getCompletionUrl('https://example.com/v1/chat/completions'),
    'https://example.com/v1/chat/completions'
  );
});

test('rejects insecure remote provider endpoints', () => {
  assert.throws(
    () => aiProvider.getCompletionUrl('http://example.com/v1'),
    /must use HTTPS/
  );
});

test('extracts standard chat completion text', () => {
  assert.equal(
    aiProvider.extractText({
      choices: [{ message: { content: 'Bonjour' } }]
    }),
    'Bonjour'
  );
});

test('extracts text blocks from multipart chat completion content', () => {
  assert.equal(
    aiProvider.extractText({
      choices: [{ message: { content: [{ type: 'text', text: 'Hola' }, { type: 'text', text: 'mundo' }] } }]
    }),
    'Hola\nmundo'
  );
});

test('AI calls remain disabled unless explicitly enabled', async () => {
  const previous = process.env.AI_ENABLED;
  delete process.env.AI_ENABLED;

  try {
    await assert.rejects(
      aiProvider.translateText({
        targetLanguage: 'French',
        text: 'Good morning',
        requester: 'test'
      }),
      /not enabled yet/
    );
  } finally {
    if (previous === undefined) delete process.env.AI_ENABLED;
    else process.env.AI_ENABLED = previous;
  }
});

test('AI question requests remain disabled unless explicitly enabled', async () => {
  const previous = process.env.AI_ENABLED;
  delete process.env.AI_ENABLED;

  try {
    await assert.rejects(
      aiProvider.askQuestion({
        question: 'What is photosynthesis?',
        requester: 'ask-test'
      }),
      /not enabled yet/
    );
  } finally {
    if (previous === undefined) delete process.env.AI_ENABLED;
    else process.env.AI_ENABLED = previous;
  }
});

test('AI assistant includes recent conversation context for follow-up questions', async () => {
  const envKeys = ['AI_ENABLED', 'AI_API_BASE_URL', 'AI_MODEL', 'AI_API_KEY'];
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  const originalFetch = global.fetch;
  const conversationId = 'ask-follow-up-test';
  const requests = [];
  let responseNumber = 0;

  for (const key of envKeys) {
    if (key === 'AI_ENABLED') process.env[key] = 'true';
    else if (key === 'AI_API_BASE_URL') process.env[key] = 'https://api.groq.com/openai/v1';
    else if (key === 'AI_MODEL') process.env[key] = 'test-model';
    else process.env[key] = '';
  }

  aiProvider.clearAskHistory(conversationId);
  global.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    responseNumber += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: responseNumber === 1 ? 'Photosynthesis uses light.' : 'It occurs in chloroplasts.' } }]
      })
    };
  };

  try {
    await aiProvider.askQuestion({
      question: 'What is photosynthesis?',
      requester: 'ask-follow-up-test',
      conversationId
    });
    const answer = await aiProvider.askQuestion({
      question: 'Where does it happen?',
      requester: 'ask-follow-up-test',
      conversationId
    });

    assert.equal(answer, 'It occurs in chloroplasts.');
    assert.deepEqual(
      requests[1].messages.slice(1).map(message => message.content),
      [
        'What is photosynthesis?',
        'Photosynthesis uses light.',
        'Where does it happen?'
      ]
    );
  } finally {
    aiProvider.clearAskHistory(conversationId);
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});


test('extracts eligible long-term memories through the configured AI provider', async () => {
  const envKeys = ['AI_ENABLED', 'AI_API_BASE_URL', 'AI_MODEL', 'AI_API_KEY'];
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  const originalFetch = global.fetch;
  let requestBody;

  for (const key of envKeys) {
    if (key === 'AI_ENABLED') process.env[key] = 'true';
    else if (key === 'AI_API_BASE_URL') process.env[key] = 'https://api.groq.com/openai/v1';
    else if (key === 'AI_MODEL') process.env[key] = 'test-memory-model';
    else process.env[key] = '';
  }

  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: '{"memories":[{"category":"interest","fact":"I enjoy robotics."}]}'
          }
        }]
      })
    };
  };

  try {
    const facts = await aiProvider.extractLongTermMemories({
      messages: ['I enjoy robotics.', 'I am learning JavaScript.'],
      requester: 'memory-extraction-test'
    });
    assert.deepEqual(facts, [
      { category: 'interest', fact: 'I enjoy robotics.' }
    ]);
    assert.match(requestBody.messages[0].content, /Never save facts about a person's age/);
  } finally {
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});
