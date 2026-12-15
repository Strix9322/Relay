const { test } = require('node:test');
const assert = require('node:assert/strict');
const { subagentLimitFor, createDelegator, createSubagentScheduler, createSubagentTurn, namedHelperModel } = require('../src/main/subagents.cjs');

const task = (title) => ({ role: 'research', title, brief: 'about ' + title });
function setup(inLoop = true) {
  const gates = [];
  const waits = [];
  const reply = new AbortController();
  const helpers = createSubagentTurn({ schedule: createSubagentScheduler(), signal: reply.signal, emit() {},
    run: (assigned, childSignal) => new Promise((resolve, reject) => {
      childSignal.addEventListener('abort', () => reject(childSignal.reason), { once: true });
      gates.push(() => resolve({ content: 'found ' + assigned.title, inputTokens: 5 }));
    }) });
  const delegator = createDelegator({ helpers, signal: reply.signal, inLoop, waiting: (count) => waits.push(count) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  return { delegator, gates, waits, reply, settle };
}
const findings = (result) => result.reports.map((report) => report.findings);

test('one finished helper is enough to come back; the main agent can then wait for all the others', async () => {
  const { delegator, gates, waits, settle } = setup();
  assert.deepEqual((await delegator.delegate({ tasks: [task('a'), task('b'), task('c')] })).started, ['a', 'b', 'c']);
  const first = delegator.next();
  await settle();
  gates[1]();
  const one = await first;
  assert.deepEqual(findings(one), ['found b']);
  assert.deepEqual(one.still_working, ['a', 'c']);
  assert.deepEqual(waits, [3, 0]);
  const rest = delegator.next(true);
  await settle();
  gates[0]();
  await settle();
  gates[2]();
  assert.deepEqual(findings(await rest), ['found a', 'found c']);
  assert.equal(delegator.unread(), false);
});

test('outside Relay own loop the delegate call itself returns with the first report', async () => {
  const { delegator, gates, settle } = setup(false);
  const pending = delegator.delegate({ tasks: [task('a'), task('b')] });
  await settle();
  gates[0]();
  assert.deepEqual(findings(await pending), ['found a']);
});

test('stopping the reply ends the wait, and a bad list is refused at once', async () => {
  const { delegator, reply, settle } = setup();
  assert.match((await delegator.delegate({ tasks: [] })).error, /assignments/);
  await delegator.delegate({ tasks: [task('a')] });
  const waiting = delegator.next();
  await settle();
  reply.abort(new Error('stopped'));
  await assert.rejects(waiting, /stopped/);
});

test('a model named by its own word is recognised', () => {
  const candidates = [['deepseek', 'deepseek-flash'], ['antigravity', 'gemini-4-hydrogen'], ['antigravity', 'gemini-4-neon'], ['claude', 'sonnet'], ['claude', 'claude-sonnet-5']]
    .map(([provider, model]) => ({ provider, model }));
  const base = { provider: 'deepseek', model: 'deepseek-flash' };
  assert.equal(namedHelperModel('uzyj hydrogenow, juz mozesz', candidates, base).model, 'gemini-4-hydrogen');
  assert.equal(namedHelperModel('uzyj 5 subagentow deepseek flash', candidates, base), null);
  assert.equal(namedHelperModel('use sonnet helpers', candidates, base), null, 'two models share the word');
});

test('identical assignments in one call are separate helpers, and a repeated call does not start them again', async () => {
  const runs = [];
  const reply = new AbortController();
  const helpers = createSubagentTurn({ schedule: createSubagentScheduler(), signal: reply.signal, emit() {},
    run: async (assigned) => { runs.push(assigned.title); return { content: 'ok', inputTokens: 1 }; } });
  const delegator = createDelegator({ helpers, signal: reply.signal, inLoop: false });
  const same = { role: 'research', title: 'pick', brief: 'Choose a number from 1 to 10 and report only it.' };
  const result = await delegator.delegate({ tasks: Array.from({ length: 6 }, () => ({ ...same })), wait: true });
  assert.equal(runs.length, 6);
  assert.equal(result.reports.length, 6);
  await delegator.delegate({ tasks: Array.from({ length: 6 }, () => ({ ...same })), wait: true });
  assert.equal(runs.length, 6, 'the same call again is the same helpers');
});

test('the number of subagents the user named stays for the follow-up messages of the chat', () => {
  const said = (content) => ({ role: 'user', content });
  assert.equal(subagentLimitFor([said('use 10 subagents to pick a number'), { role: 'assistant', content: 'ok' }, said('continue')]), 10);
  assert.equal(subagentLimitFor([said('use 10 subagents'), said('now 3 subagents')]), 3);
  assert.equal(subagentLimitFor([said('hello'), said('continue')]), 5);
});
