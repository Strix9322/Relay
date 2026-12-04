const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// stt.cjs needs Electron's app object only when it is attached, so a stub is enough to load it.
const originalLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? { app: { getPath: () => require('node:os').tmpdir() } } : originalLoad.call(this, request, ...rest); };
const { attachStt } = require('../src/main/stt.cjs');
Module._load = originalLoad;

function attach() {
  const handlers = new Map();
  const contents = { ipc: { handle: (name, fn) => handlers.set(name, fn) }, isDestroyed: () => false, send() {} };
  const stt = attachStt(contents, __filename);
  return { stt, handlers };
}

test('marks for silence and noise are not words', () => {
  const { stt } = attach();
  assert.equal(stt.clean(' [BLANK_AUDIO] '), '');
  assert.equal(stt.clean('(music) Cześć [MUZYKA] świecie'), 'Cześć świecie');
  assert.equal(stt.clean('Hello   world'), 'Hello world');
});

test('requests from another page are refused and bad recordings are rejected', async () => {
  const { handlers } = attach();
  assert.throws(() => handlers.get('stt:status')({ senderFrame: { parent: null, url: 'https://evil.example/' } }), /Invalid/);
  await assert.rejects(handlers.get('stt:transcribe')({ senderFrame: { parent: null, url: require('node:url').pathToFileURL(__filename).href } }, new Uint8Array(10), 'auto'), /not installed|not valid/);
});
