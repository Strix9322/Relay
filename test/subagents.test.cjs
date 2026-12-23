const { test } = require('node:test');
const assert = require('node:assert/strict');
const { activityForTool, createDelegator, runToolWorker } = require('../src/main/subagents.cjs');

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

test('a helper keeps working for as many rounds as it needs', async () => {
  let calls = 0;
  const result = await run(scripted([...Array.from({ length: 100 }, (_, i) => call('read_file', { path: 'f' + i })), { content: 'done' }]), async () => ({ n: calls++ }));
  assert.equal(result.content, 'done');
  assert.equal(calls, 100);
});

test('delegator blocks more than 5 by default, and allows up to 500 when the AI sets user_requested_count: true', async () => {
  const makeHelpers = () => ({
    check: () => null,
    delegate: async ({ tasks }) => ({ reports: tasks.map((t, i) => ({ id: t.title + i })) }),
    usage: () => ({}),
    usageByModel: () => [],
    cancel: () => false,
  });
  const task = (n) => ({ role: 'answer', title: `t${n}`, brief: 'ok' });

  const defaultDelegator = createDelegator({
    helpers: makeHelpers(),
    signal: new AbortController().signal,
    inLoop: true,
  });
  const refused = await defaultDelegator.delegate({ tasks: Array.from({ length: 6 }, (_, i) => task(i)) });
  assert.match(refused.error, /at most 5/);
  assert.match(refused.error, /user_requested_count: true/);

  const bigDelegator = createDelegator({
    helpers: makeHelpers(),
    signal: new AbortController().signal,
    inLoop: true,
  });
  const first = await bigDelegator.delegate({ tasks: [task(0)] });
  assert.equal(first.started.length, 1);
  const rest = await bigDelegator.delegate({ tasks: Array.from({ length: 499 }, (_, i) => task(i + 1)), user_requested_count: true });
  assert.equal(rest.started.length, 499);
  const over = await bigDelegator.delegate({ tasks: [task(500)] });
  assert.match(over.error, /at most 500/);
});
