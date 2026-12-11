'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSubagentScheduler, createSubagentTurn } = require('../src/main/subagents.cjs');

test('tokens of a helper that fails after some rounds are still counted', async () => {
  const turn = createSubagentTurn({
    schedule: createSubagentScheduler(5), signal: new AbortController().signal, emit() {},
    async run(task) {
      if (task.title === 'ok') return { inputTokens: 100, outputTokens: 10, cachedTokens: 0, cacheWriteTokens: 0, content: 'done' };
      const error = new Error('HTTP 429');
      error.usage = { inputTokens: 400, outputTokens: 40, cachedTokens: 0, cacheWriteTokens: 0 };
      throw error;
    },
  });
  await turn.delegate({ tasks: [
    { role: 'explore', title: 'ok', brief: 'a' },
    { role: 'explore', title: 'fails', brief: 'b' },
  ] });
  const usage = turn.usage();
  assert.equal(usage.inputTokens, 500);
  assert.equal(usage.outputTokens, 50);
});
