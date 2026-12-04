const test = require('node:test');
const assert = require('node:assert/strict');
const { createImageGenerators } = require('../src/main/image-gen.cjs');
const make = (accounts) => createImageGenerators({ providers: { status: async () => [] }, cliAgents: { imageAccounts: async () => accounts,
  generateAntigravityImage: async () => ({ data: 'x', mime: 'image/jpeg', name: 'a.jpg' }), generateImage: async () => ({ data: 'y' }) } });

test('Images: without a paid ChatGPT plan its generator is locked and Antigravity takes over', async () => {
  const images = make({ codex: 'locked', antigravity: 'ready' });
  assert.deepEqual((await images.listAll()).map((item) => [item.id, Boolean(item.locked)]), [['codex', true], ['antigravity', false]]);
  assert.deepEqual((await images.list()).map((item) => item.id), ['antigravity']);
  assert.equal(images.pickDefault(await images.list(), 'codex'), 'antigravity');
  assert.equal((await images.generate('antigravity', { prompt: 'x', references: [{ data: 'a' }] })).data, 'x');
  await assert.rejects(images.generate('codex', { prompt: 'x' }), /not available/);
});

test('Images: with a paid plan ChatGPT Images stays first', async () => {
  const images = make({ codex: 'ready', antigravity: 'ready' });
  assert.equal(images.pickDefault(await images.list(), 'auto'), 'codex');
});
