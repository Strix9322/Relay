const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDelegator, createSubagentScheduler, createSubagentTurn, namedHelperModel } = require('../src/main/subagents.cjs');

const task = (title) => ({ role: 'research', title, brief: 'about ' + title });
function setup({ background = true } = {}) {
  const gates = [];
  const done = [];
  const reply = new AbortController();
  const schedule = createSubagentScheduler();
  const delegator = createDelegator({
    signal: reply.signal,
    background: () => background,
    create: (signal) => createSubagentTurn({ schedule, signal, emit() {},
      run: (assigned, childSignal) => new Promise((resolve, reject) => {
        childSignal.addEventListener('abort', () => reject(childSignal.reason), { once: true });
        gates.push(() => resolve({ content: 'found ' + assigned.title, inputTokens: 5 }));
      }) }),
    finished: (reports, usage) => done.push({ reports, usage }),
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { delegator, gates, done, reply, settle };
}

test('background helpers answer at once, outlive the reply and report together when all are done', async () => {
  const { delegator, gates, done, reply, settle } = setup();
  const answer = await delegator.delegate({ tasks: [task('a')] });
  await delegator.delegate({ tasks: [task('b')] });
  assert.deepEqual(answer.started_in_background, ['a']);
  await settle();
  reply.abort();   // the reply has ended
  gates[0]();
  await settle();
  assert.equal(done.length, 0, 'one is still working');
  gates[1]();
  await settle(); await settle();
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].reports.map((report) => report.findings), ['found a', 'found b']);
  assert.equal(done[0].usage[0].inputTokens, 10);
});

test('stopped background helpers call nobody back, and a bad list is refused at once', async () => {
  const { delegator, done, settle } = setup();
  assert.match((await delegator.delegate({ tasks: [] })).error, /assignments/);
  await delegator.delegate({ tasks: [task('a')] });
  await settle();
  delegator.stop();
  await settle(); await settle();
  assert.equal(done.length, 0);
});

test('without background the reports come back in the reply', async () => {
  const { delegator, gates, done, settle } = setup({ background: false });
  const pending = delegator.delegate({ tasks: [task('a')] });
  await settle(); await settle();
  gates[0]();
  assert.equal((await pending).reports[0].findings, 'found a');
  assert.equal(done.length, 0);
});

test('a model named by its own word is recognised', () => {
  const candidates = [['deepseek', 'deepseek-flash'], ['antigravity', 'gemini-4-hydrogen'], ['antigravity', 'gemini-4-neon'], ['claude', 'sonnet'], ['claude', 'claude-sonnet-5']]
    .map(([provider, model]) => ({ provider, model }));
  const base = { provider: 'deepseek', model: 'deepseek-flash' };
  assert.equal(namedHelperModel('uzyj hydrogenow, juz mozesz', candidates, base).model, 'gemini-4-hydrogen');
  assert.equal(namedHelperModel('uzyj 5 subagentow deepseek flash', candidates, base), null);
  assert.equal(namedHelperModel('use sonnet helpers', candidates, base), null, 'two models share the word');
});
