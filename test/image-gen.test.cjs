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

const { requestsChatGptImage, codexImageRequest } = require('../src/main/image-gen.cjs');
const explicit = 'za pomocą chatgpt image codex wygeneruj mi obraz png przycisku start w stylu medevial do gry';

test('Explicit ChatGPT Images instructions take precedence only for this message and its retries', () => {
  const settings = { imageGenerator: 'openrouter:google/nano-banana' };
  const message = { role: 'user', content: explicit, images: ['image-data'] };
  for (const mode of ['chat', 'auto', 'review']) {
    const request = codexImageRequest([message], mode, settings);
    assert.deepEqual(request, { prompt: explicit, generator: 'codex', references: [{ data: 'image-data' }] });
    assert.deepEqual(codexImageRequest([message, { role: 'user', content: 'ponów' }], mode, settings), request);
    assert.equal(codexImageRequest([message, { role: 'user', content: 'Narysuj zamek' }], mode, settings), null);
  }
  assert.equal(settings.imageGenerator, 'openrouter:google/nano-banana');
  for (const mode of ['ask', 'plan']) assert.equal(codexImageRequest([message], mode, settings), null);
  assert.equal(codexImageRequest([message], 'chat', { plain: true }), null);
});

test('ChatGPT image routing recognises Polish and English commands, not discussions', () => {
  for (const text of ['Użyj GPT Image Codexa, żeby wygenerować obraz', 'Wygeneruj logo za pomoca GPT Image w Codexie',
    'Please use ChatGPT Images to create a logo', 'Draw a bird using GPT-Image via Codex', 'Za pomocą GPT Image Codexa stwórz ikonę']) {
    assert.equal(requestsChatGptImage(text), true, text);
  }
  for (const text of ['Jak działa GPT Image?', 'Nie używaj ChatGPT Image', 'Wygeneruj obraz bez GPT Image',
    'Wygeneruj logo z napisem GPT Image', 'Użyj Nano Banana do wygenerowania obrazka', 'Compare GPT Image with Nano Banana']) {
    assert.equal(requestsChatGptImage(text), false, text);
  }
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
  await assert.rejects(images.generate(setup.defaultGenerator, { prompt: explicit }), /503/);
  assert.deepEqual(calls, ['codex']);
  assert.equal(await make({ codex: 'locked', antigravity: 'ready' }).codexOnly(), null);
});

test('Codex activity uses GPT Image with the same format as Nano Banana', () => {
  const { imageActivityLabel } = require('../src/main/image-gen.cjs');
  assert.equal(imageActivityLabel({ id: 'codex' }), 'Using Image · Generating Image · GPT Image');
  assert.equal(imageActivityLabel({ id: 'codex', name: 'ChatGPT Images' }, true), 'Using Image · Editing Image · GPT Image');
  assert.equal(imageActivityLabel({ id: 'antigravity', name: 'Nano Banana' }), 'Using Image · Generating Image · Nano Banana');
});
