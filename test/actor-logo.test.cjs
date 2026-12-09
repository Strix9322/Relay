const test = require('node:test');
const assert = require('node:assert/strict');
const { actorLogo } = require('../src/main/actor-logo.cjs');

test('the pointer carries the maker\'s logo of the model that acts', () => {
  assert.match(actorLogo('openrouter', 'deepseek/deepseek-chat').svg, /^<svg/);
  assert.ok(actorLogo('claude', 'sonnet').png.length > 100);
  assert.equal(actorLogo('xai', 'grok-4').mono, true);
  // an OpenRouter model shows its maker, not the gateway
  assert.equal(actorLogo('openrouter', 'z-ai/glm-4.6').mono, true);
  assert.equal(actorLogo('local', 'qwen3:8b').png.length > 100, true);
});

test('no logo is better than a wrong one', () => {
  assert.equal(actorLogo('local', 'my-own-finetune'), null);
});
