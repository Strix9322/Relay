const test = require('node:test');
const assert = require('node:assert');
const { createSubagentScheduler, createSubagentTurn } = require('../src/main/subagents.cjs');

test('stopping a helper ends it even when its runner ignores the stop signal', async () => {
  const seen = [];
  const turn = createSubagentTurn({
    schedule: createSubagentScheduler(), signal: new AbortController().signal, stopGrace: 20,
    emit: (agent) => seen.push(agent), run: () => new Promise(() => {}),
  });
  const done = turn.delegate({ tasks: [{ role: 'explore', title: 'Hangs', brief: 'Read it.' }] });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.strictEqual(turn.cancel(seen.at(-1).id), true);
  assert.strictEqual(seen.at(-1).activity, 'Stopping');
  const result = await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 500, null))]);
  assert.ok(result, 'the stopped helper never settled');
  assert.strictEqual(result.reports[0].status, 'cancelled');
});
