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

test('resolveGenerator accepts id, human name, or "Name (id)" from prompts', async () => {
  const images = make({ codex: 'ready', antigravity: 'ready' });
  const list = await images.list();
  assert.equal(images.resolveGenerator(list, 'codex')?.id, 'codex');
  assert.equal(images.resolveGenerator(list, 'ChatGPT Images')?.id, 'codex');
  assert.equal(images.resolveGenerator(list, 'ChatGPT Images (codex)')?.id, 'codex');
  assert.equal(images.resolveGenerator(list, 'Nano Banana')?.id, 'antigravity');
  assert.equal(images.resolveGenerator(list, 'Nano Banana (antigravity)')?.id, 'antigravity');
  assert.equal(images.resolveGenerator(list, 'unknown-gen'), null);
});

test('Explicit Codex generation cannot switch to another provider on overload', async () => {
  const calls = [];
  const images = createImageGenerators({
    providers: { status: async () => { calls.push('provider lookup'); return []; }, generateImage: async () => calls.push('api') },
    cliAgents: { imageAccounts: async () => ({ codex: 'ready', antigravity: 'ready' }),
      generateImage: async () => { calls.push('codex'); throw new Error('503 overloaded'); } },
  });
  const setup = await images.codexOnly();
  assert.equal(setup.forced, true);
  assert.deepEqual(setup.generators.map(g => g.id), ['codex']);
  await assert.rejects(images.generate(setup.defaultGenerator, { prompt: 'draw a castle' }), /503/);
  assert.deepEqual(calls, ['codex']);
  assert.equal(await make({ codex: 'locked', antigravity: 'ready' }).codexOnly(), null);
});

test('Codex activity uses GPT Image with the same format as Nano Banana', () => {
  const { imageActivityLabel } = require('../src/main/image-gen.cjs');
  assert.equal(imageActivityLabel({ id: 'codex' }), 'Using Image · Generating Image · GPT Image');
  assert.equal(imageActivityLabel({ id: 'codex', name: 'ChatGPT Images' }, true), 'Using Image · Editing Image · GPT Image');
  assert.equal(imageActivityLabel({ id: 'antigravity', name: 'Nano Banana' }), 'Using Image · Generating Image · Nano Banana');
});
