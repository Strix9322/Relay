const test = require('node:test');
const assert = require('node:assert/strict');
const { indexReferencePrices, usageRateKey, usageTokenCounts, usageCosts } = require('../src/renderer/usage-cost.js');

const prices = indexReferencePrices({
  'openai/gpt-6.2-sol': { prompt: 2e-6, completion: 10e-6, cacheRead: 1e-7, cacheWrite: 2.5e-6 },
  'anthropic/claude-sonnet-5.5-20260928': { prompt: 2e-6, completion: 10e-6 },
  'deepseek/deepseek-v4.1-flash-1017': { prompt: 1e-6, completion: 2e-6 },
  'vendor/model:batch': { prompt: 1e-6, completion: 2e-6 },
});
const row = { provider: 'codex', model: 'gpt-6.2-sol', input: 400000, cached: 300000, cacheWrite: 100000, output: 10000 };

test('estimates all four token types from OpenRouter rates for matching CLI models', () => {
  assert.deepEqual(usageTokenCounts({ ...row, input: 800000 }), [400000, 300000, 100000, 10000]);
  const costs = usageCosts(row, {}, prices).map(cost => Number(cost.toFixed(8)));
  assert.deepEqual(costs, [0.8, 0.03, 0.25, 0.1]);
  assert.deepEqual(usageCosts({ ...row, provider: 'claude', model: 'claude-sonnet-5-5-20260928' }, {}, prices), [0.8, 0.6, 0.2, 0.1]);
  assert.deepEqual(usageCosts({ provider: 'deepseek', model: 'deepseek-flash', input: 500000 }, {}, prices), [0.5, 0, 0, 0]);
});

test('manual rates win, free is zero, and unmatched variants stay unpriced', () => {
  const manual = { [usageRateKey(row)]: { input: 0, cached: 0, cacheWrite: 0, output: 1 } };
  assert.deepEqual(usageCosts(row, manual, prices), [0, 0, 0, 0.01]);
  assert.equal(usageCosts(row, {}, null), null);
  assert.equal(usageCosts({ ...row, model: 'gpt-6' }, {}, prices), null);
  assert.equal(usageCosts({ provider: 'openrouter', model: 'vendor/model' }, {}, prices), null);
  assert.deepEqual(usageCosts({ provider: 'openrouter', model: 'vendor/model:batch', input: 1000000 }, {}, prices), [1, 0, 0, 0]);
  assert.deepEqual(usageCosts({ provider: 'openrouter', model: 'vendor/model:free', input: 1000000 }, {}, null), [0, 0, 0, 0]);
});
