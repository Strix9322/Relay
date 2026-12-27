// The window size is only what a provider reported, never a guess from the model's name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { reportedContextWindow } = require('../src/renderer/context-compaction.js');

const reply = (model, contextWindow, at) => ({ role: 'assistant', provider: 'claude', model, usage: { contextWindow, at } });

test('a model takes the newest size reported for it in any chat', () => {
  const histories = [[reply('a', 500, 1)], [reply('a', 900, 2), reply('b', 100, 3), reply('a', null, 4)]];
  assert.equal(reportedContextWindow(histories, 'claude', 'a'), 900);
});

test('a size nobody reported stays unknown', () => {
  assert.equal(reportedContextWindow([[reply('a', 500, 1)]], 'claude', 'new-model'), null);
  assert.equal(reportedContextWindow([[reply('a', 500, 1)]], 'openai', 'a'), null);
});
