// The main agent writes again to a helper that reported, and the helper remembers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDelegator, createSubagentScheduler, createSubagentTurn, runToolWorker } = require('../src/main/subagents.cjs');

const signal = new AbortController().signal;
const stream = (seen, answers) => async (body) => {
  seen.push(structuredClone(body.messages));
  const content = answers.shift();
  return (async function* () { yield { message: { content }, done: true }; })();
};
const make = (memory, seen, answers) => {
  const provider = stream(seen, answers);
  const helpers = createSubagentTurn({ schedule: createSubagentScheduler(), signal, memory, emit() {},
    run: (task, childSignal) => runToolWorker({ model: 'm', task, signal: childSignal, stream: provider, tools: [], invoke: async () => ({}), cleanAnswer: (text) => text }) });
  return createDelegator({ helpers, signal, inLoop: false });
};

test('a follow-up reaches the same helper with its brief and report, also in a later reply', async () => {
  const memory = new Map();
  const seen = [];
  const answers = ['found it in a.js', 'line 12', 'fixed'];
  const first = await make(memory, seen, answers).delegate({ wait: true, tasks: [{ role: 'explore', title: 'Find it', brief: 'Where is the bug?' }] });
  const { id } = first.reports[0];
  const second = await make(memory, seen, answers).message({ id, message: 'Which line?', wait: true });
  assert.equal(second.reports[0].id, id);
  assert.equal(second.reports[0].findings, 'line 12');
  assert.deepEqual(seen[1].map((entry) => entry.role), ['system', 'user', 'assistant', 'user']);
  assert.equal(seen[1][2].content, 'found it in a.js');
  await make(memory, seen, answers).message({ id, message: 'Fix it.', wait: true });
  assert.equal(seen[2].length, 6);
});

test('an unknown id and an empty message are refused', async () => {
  const delegator = make(new Map(), [], []);
  assert.match((await delegator.message({ id: 'nope', message: 'hi' })).error, /No subagent with that id/);
  assert.match((await delegator.message({ id: 'nope', message: ' ' })).error, /Give a message/);
});
