const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// stt.cjs needs Electron's app object only when it is attached, so a stub is enough to load it.
const originalLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? { app: { getPath: () => require('node:os').tmpdir() } } : originalLoad.call(this, request, ...rest); };
const { attachStt } = require('../src/main/stt.cjs');
Module._load = originalLoad;

function attach(cliAgents) {
  const handlers = new Map();
  const contents = { ipc: { handle: (name, fn) => handlers.set(name, fn) }, isDestroyed: () => false, send() {}, once() {} };
  const stt = attachStt(contents, __filename, cliAgents);
  return { stt, handlers };
}

test('marks for silence and noise are not words', () => {
  const { stt } = attach();
  assert.equal(stt.clean(' [BLANK_AUDIO] '), '');
  assert.equal(stt.clean('(music) Cześć [MUZYKA] świecie'), 'Cześć świecie');
  assert.equal(stt.clean('Hello   world'), 'Hello world');
});

test('harness recognition routes WAV and cancellation to the selected engine', async () => {
  const event = { senderFrame: { parent: null, url: require('node:url').pathToFileURL(__filename).href } };
  const audio = Buffer.alloc(1024);
  audio.write('RIFF');
  audio.write('WAVE', 8);
  let invocation;
  const { handlers } = attach({
    dictationModel: async (provider) => ({ provider, model: 'audio-model' }),
    dictate(data, engine, language, signal) {
      invocation = { data, engine, language };
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  for (const provider of ['codex', 'antigravity']) {
    const engine = await handlers.get('stt:engine')(event, provider, 'audio-model');
    const work = handlers.get('stt:transcribe')(event, audio, 'pl', engine);
    assert.deepEqual(invocation, { data: audio, engine: { provider, model: 'audio-model' }, language: 'pl' });
    handlers.get('stt:cancel')(event);
    await assert.rejects(work, { name: 'AbortError' });
  }
});

test('requests from another page are refused and bad recordings are rejected', async () => {
  const { handlers } = attach();
  assert.throws(() => handlers.get('stt:status')({ senderFrame: { parent: null, url: 'https://evil.example/' } }), /Invalid/);
  await assert.rejects(handlers.get('stt:transcribe')({ senderFrame: { parent: null, url: require('node:url').pathToFileURL(__filename).href } }, new Uint8Array(10), 'auto'), /not installed|not valid/);
});
