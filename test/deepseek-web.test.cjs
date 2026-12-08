const { test } = require('node:test');
const assert = require('node:assert/strict');
const { serverToolSteps } = require('../src/main/providers.cjs');

const search = { type: 'deepseek_web_search', action: { type: 'search', queries: ['prices'] } };
const read = { type: 'deepseek_read_url', action: { type: 'read_link', url: 'https://example.com/a' } };

test('DeepSeek web calls are reported while they run', () => {
  const seen = {};
  assert.deepEqual(serverToolSteps({ server_tool_event: { type: 'step_reasoning_done', step: 0 }, delta: {} }, seen), []);
  assert.deepEqual(serverToolSteps({ server_tool_event: { type: 'call_started', step: 0, call: search }, delta: {} }, seen),
    [{ queries: ['prices'], reads: [], done: false, failed: false }]);
  assert.deepEqual(serverToolSteps({ server_tool_event: { type: 'call_completed', step: 0, call: { ...read, status: 'failed' } }, delta: {} }, seen),
    [{ queries: [], reads: ['https://example.com/a'], done: true, failed: true }]);
  // The summary in the last chunk repeats the same calls.
  assert.deepEqual(serverToolSteps({ delta: { server_tool_calls: [{ index: 0, calls: [search] }] } }, seen), []);
});

test('the last chunk is used when no progress was sent', () => {
  assert.deepEqual(serverToolSteps({ delta: { server_tool_calls: [{ index: 0, calls: [search] }, { index: 1, calls: [read] }] } }, {}),
    [{ queries: ['prices'], reads: [], done: true, failed: false }, { queries: [], reads: ['https://example.com/a'], done: true, failed: false }]);
});
