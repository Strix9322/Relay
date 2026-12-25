const test = require('node:test');
const assert = require('node:assert/strict');
const { modelHistory, estimateTokens, estimateContextMessages, contextNearlyFull } = require('../src/renderer/context-compaction.js');

const turn = (role, content, extra = {}) => ({ role, content, ...extra });

test('without a summary the history is untouched', () => {
  const history = [turn('user', 'a'), turn('assistant', 'b')];
  assert.equal(modelHistory(history), history);
});

test('the newest summary replaces everything before it and the chat stays alternating', () => {
  const history = [turn('user', 'a'), turn('assistant', 'b'), turn('assistant', 'S1', { compact: true }),
    turn('user', 'c'), turn('assistant', 'd'), turn('assistant', 'S2', { compact: true }), turn('user', 'e'), turn('assistant', 'f')];
  const seen = modelHistory(history);
  assert.deepEqual(seen.map((message) => message.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(seen[0].content, 'S2');
  assert.equal(seen[0].promptText, ''); // never mistaken for a typed prompt
  assert.deepEqual(seen.slice(2).map((message) => message.content), ['e', 'f']);
});

test('token estimate is roughly one token per 3.6 characters', () => {
  assert.equal(estimateTokens('x'.repeat(360)), 100);
});

test('contextNearlyFull compares the last measured prompt with the window', () => {
  const usage = (contextTokens) => ({ contextTokens, contextWindow: 200000 });
  assert.equal(contextNearlyFull([turn('assistant', 'x', { usage: usage(150000) })]), false);
  assert.equal(contextNearlyFull([turn('assistant', 'x', { usage: usage(170000) })]), true);
  assert.equal(contextNearlyFull([turn('user', 'x')]), false);
  assert.equal(contextNearlyFull([turn('assistant', 'x', { usage: { contextTokens: 999999 } })]), false); // window unknown
});

test('estimateContextMessages includes assistant output tokens and tool results on a single turn', () => {
  const history = [
    turn('user', 'open browser and browse 3 sites'),
    turn('assistant', 'Done browsing.', {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      usage: { input: 47000, output: 2490, contextTokens: 49500, contextWindow: 1000000, provider: 'antigravity', model: 'gemini-4-neon' },
      toolLog: [{ tool: 'browser_snapshot', args: '{}', result: 'x'.repeat(3600) }],
    }),
  ];
  const messages = estimateContextMessages(history, 49500);
  // User prompt (~9) + real output tokens (2490, not the 4-token final text) + tool result (~1000) = ~3499
  assert.ok(messages >= 3490 && messages <= 3520, `expected ~3499, got ${messages}`);
});

test('estimateContextMessages attributes multi-turn context growth to Messages while keeping System & tools stable', () => {
  const history = [
    turn('user', 'hi'),
    turn('assistant', 'Hi! How can I help you today?', {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      usage: { input: 40088, output: 12, contextTokens: 40100, contextWindow: 1000000, provider: 'antigravity', model: 'gemini-4-neon' },
    }),
    turn('user', 'open browser and browse'),
    turn('assistant', 'I did a quick round of the web.', {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      usage: { input: 545000, output: 2490, contextTokens: 49500, contextWindow: 1000000, provider: 'antigravity', model: 'gemini-4-neon' },
      toolLog: [{ tool: 'browser_open', args: '{}', result: 'ok' }],
    }),
  ];
  const messages = estimateContextMessages(history, 49500);
  const systemAndTools = 49500 - messages;
  assert.ok(messages >= 9400 && messages <= 9450, `expected ~9413, got ${messages}`);
  assert.ok(systemAndTools >= 40050 && systemAndTools <= 40100, `expected ~40087, got ${systemAndTools}`);
});

test('estimateContextMessages resets baseline after internal compaction and never exceeds total context', () => {
  const history = [
    turn('user', 'first'),
    turn('assistant', 'a', { provider: 'claude', model: 'opus', usage: { output: 5000, contextTokens: 180000, provider: 'claude', model: 'opus' } }),
    turn('user', 'after compact'),
    turn('assistant', 'b', { provider: 'claude', model: 'opus', usage: { output: 1200, contextTokens: 45000, compacted: true, provider: 'claude', model: 'opus' } }),
  ];
  const messages = estimateContextMessages(history, 45000);
  assert.ok(messages >= 1200 && messages <= 1220, `expected ~1204, got ${messages}`);
});

test('a compaction keeps the latest words, and an earlier summary is never cut down', () => {
  const { latestWords, modelHistory, estimateContextMessages } = require('../src/renderer/context-compaction.js');
  const { describeHistory } = require('../src/main/history-context.cjs');
  const words = latestWords([{ role: 'user', content: 'print without levelling' }, { role: 'assistant', content: 'Checking the bed first.' }]);
  assert.match(words, /User: print without levelling/);
  assert.match(words, /Checking the bed first/);
  const history = [{ role: 'assistant', content: 'S'.repeat(20000), compact: true }];
  assert.ok(describeHistory(modelHistory(history), { recent: 1 }).includes('S'.repeat(20000)));
  assert.ok(estimateContextMessages(history, 30000) > 5000);
});
