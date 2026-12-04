const test = require('node:test');
const assert = require('node:assert/strict');
const { webSearchQuery } = require('../src/main/web-intent.cjs');

test('natural-language search phrases still work for models without tools', () => {
  assert.equal(webSearchQuery(['search for gpt pricing']), 'gpt pricing');
  assert.equal(webSearchQuery(['wyszukaj ceny gpt']), 'ceny gpt');
});

test('tool-capable models only get the explicit /search command', () => {
  const only = { explicitOnly: true };
  assert.equal(webSearchQuery(['search for gpt pricing'], only), null);
  assert.equal(webSearchQuery(['wyszukaj ceny gpt'], only), null);
  assert.equal(webSearchQuery(['oblicz koszt'], only), null);
  assert.equal(webSearchQuery(['/search gpt pricing'], only), 'gpt pricing');
});

test('a bare /search asks what to look up', () => {
  assert.equal(webSearchQuery(['hello', '/search'], { explicitOnly: true }), '');
});
