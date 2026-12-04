const test = require('node:test');
const assert = require('node:assert/strict');
const { describeHistory, earlierFacts, continuity } = require('../src/main/history-context.cjs');

const usage = { input: 574041, cached: 524160, output: 11530, seconds: 275, steps: 16 };

test('assistant notes carry model, tokens and steps so a new model can use them', () => {
  const text = describeHistory([
    { role: 'user', content: 'make the radio' },
    { role: 'assistant', content: 'done', model: 'gpt-6.2-sol', provider: 'codex', usage },
  ]);
  assert.match(text, /^User: make the radio/);
  assert.match(text, /Assistant \[gpt-6\.2-sol via codex \| tokens: input 574,041, cached 524,160, output 11,530, 275s, 16 tool steps\]: done/);
});

test('web sources are listed in the note', () => {
  const text = describeHistory([{ role: 'assistant', content: 'x', webEvidence: { sources: [{ title: 'Pricing', url: 'https://a.example/p' }] } }]);
  assert.match(text, /web sources: Pricing <https:\/\/a\.example\/p>/);
});

test('a long history stays inside the budget but keeps the first and newest messages', () => {
  const history = Array.from({ length: 60 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `m${index} ` + 'x'.repeat(2500) }));
  const text = describeHistory(history, { budget: 20000, recent: 4 });
  assert.ok(text.length < 24000, 'length ' + text.length);
  assert.match(text, /m0 /);
  assert.match(text, /m59 x{2000}/); // newest kept verbatim
  assert.match(text, /\[shortened\]/);
});

test('earlierFacts lists only messages that have facts', () => {
  const text = earlierFacts([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b', model: 'm', usage }]);
  assert.match(text, /#2 \[m \| tokens:/);
  assert.equal(earlierFacts([{ role: 'user', content: 'a' }]), '');
});

test('the continuity note tells the model not to hunt on disk', () => {
  assert.match(continuity, /Do not search the disk/);
});
