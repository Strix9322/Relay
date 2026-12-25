const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => require('node:os').tmpdir() }, shell: {}, nativeImage: {} };
  return load.call(this, request, ...rest);
};
const { runTool } = require('../src/main/agent-tools.cjs');
Module._load = load;

test('several images asked for in one call are made five at a time', async () => {
  let running = 0, most = 0;
  const context = {
    mode: 'chat', signal: new AbortController().signal, report() {},
    generateImage: async ({ prompt }) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      if (prompt === 'p3') throw new Error('nope');
      return { data: 'aaaa', mime: 'image/png', revisedPrompt: prompt };
    },
  };
  const result = await runTool({ function: { name: 'generate_image', arguments: { prompts: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'] } } }, context);
  assert.equal(most, 5);
  assert.equal(result.requested, 7);
  assert.equal(result.generated, 6);
  assert.match(result.images[2].error, /nope/);
  assert.deepEqual(result.images.map((image) => image.revised_prompt).filter(Boolean), ['p1', 'p2', 'p4', 'p5', 'p6', 'p7']);
});
