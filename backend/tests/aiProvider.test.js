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
