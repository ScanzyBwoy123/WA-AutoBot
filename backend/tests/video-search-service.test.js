'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { filterMatchingVideos } = require('../services/videoSearchService');

test('returns only video search results matching the requested title terms', () => {
  const results = filterMatchingVideos([
    {
      title: 'Funny Cats Compilation',
      watchUrl: 'https://www.youtube.com/watch?v=abc12345678',
      author: 'Wildlife Channel'
    },
    {
      title: 'Funny Dogs Compilation',
      watchUrl: 'https://www.youtube.com/watch?v=def12345678',
      author: 'Pets Channel'
    },
    {
      title: 'A Faded Picture',
      watchUrl: 'https://www.youtube.com/watch?v=ghi12345678',
      author: 'Florrie Forde'
    }
  ], 'funny cats', 5);

  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Funny Cats Compilation');
});

test('allows requested video terms to match title and channel together', () => {
  const results = filterMatchingVideos([
    {
      title: 'Faded - Official Video',
      watchUrl: 'https://www.youtube.com/watch?v=abc12345678',
      author: 'Alan Walker'
    }
  ], 'Faded Alan Walker', 5);

  assert.equal(results.length, 1);
});
