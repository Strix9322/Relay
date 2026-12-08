const { test } = require('node:test');
const assert = require('node:assert/strict');
const { activityForTool, runToolWorker, workerLimits } = require('../src/main/subagents.cjs');

// A provider that answers with the given replies, one per round.
const scripted = (replies, seen = []) => async (body) => {
  seen.push(structuredClone(body));
  const message = replies[Math.min(seen.length - 1, replies.length - 1)];
  return [{ message, done: true }];
};
const call = (name, args) => ({ content: '', tool_calls: [{ function: { name, arguments: args } }] });
const run = (stream, invoke, role = 'build') => runToolWorker({
  model: 'm', task: { role, brief: 'b' }, signal: new AbortController().signal, stream, tools: [], invoke, cleanAnswer: (text) => text,
});

test('a tool call without arguments is described, not a crash', () => {
  assert.equal(activityForTool('list_files', null), 'Listing workspace');
});

test('a tool that throws is reported to the helper, which can go on', async () => {
  const seen = [];
  const result = await run(scripted([call('read_file', null), { content: 'done' }], seen), async () => { throw new TypeError('boom'); });
  assert.equal(result.content, 'done');
  assert.match(seen[1].messages.at(-1).content, /boom/);
});

test('a build helper gets more time than one command may take, and more rounds than a reader', async () => {
  assert.ok(workerLimits.build.time > 600_000);
  assert.ok(workerLimits.build.rounds > workerLimits.explore.rounds);
  let calls = 0;
  const result = await run(scripted([...Array.from({ length: 20 }, (_, i) => call('read_file', { path: 'f' + i })), { content: 'done' }]), async () => ({ n: calls++ }));
  assert.equal(result.content, 'done');
  assert.equal(calls, 20);
});
