const { test } = require('node:test');
const assert = require('node:assert/strict');
const { keepDetails } = require('../src/main/providers.cjs');

test('streamed OpenRouter reasoning pieces are joined into whole blocks', () => {
  const details = [];
  keepDetails(details, [{ type: 'reasoning.text', text: 'Read ', index: 0, format: 'unknown' }]);
  keepDetails(details, [{ type: 'reasoning.text', text: 'both files.', index: 0, signature: '' }]);
  keepDetails(details, [{ type: 'reasoning.text', text: '', index: 0, signature: 'sig' }]);
  keepDetails(details, [{ type: 'reasoning.encrypted', data: 'abc', index: 1 }]);
  keepDetails(details, undefined);
  assert.deepEqual(details, [
    { type: 'reasoning.text', text: 'Read both files.', index: 0, format: 'unknown', signature: 'sig' },
    { type: 'reasoning.encrypted', data: 'abc', index: 1 },
  ]);
});
