const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

// Use the real speech and provider routes with a test credential store.
let userData = tmpdir();
const electron = {
  app: { getPath: () => userData },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value) => Buffer.from('encrypted:' + value),
    decryptStringAsync: async (bytes) => ({ result: bytes.toString().replace(/^encrypted:/, '') }),
  },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : originalLoad.call(this, request, ...rest); };
const { attachStt } = require('../src/main/stt.cjs');
const { createProviders } = require('../src/main/providers.cjs');
Module._load = originalLoad;

function attach(cliAgents, providers) {
  const handlers = new Map();
  const contents = { ipc: { handle: (name, fn) => handlers.set(name, fn) }, isDestroyed: () => false, send() {}, once() {} };
  const stt = attachStt(contents, __filename, cliAgents, providers);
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

test('Groq Whisper uses the Voice key and sends a cancellable multipart WAV request', async (t) => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'relay-groq-stt-'));
  const keyFile = join(directory, 'groq-key.bin');
  userData = directory;
  t.after(async () => {
    userData = tmpdir();
    await fs.rm(keyFile, { force: true });
    await fs.rmdir(directory);
  });

  const event = { senderFrame: { parent: null, url: pathToFileURL(__filename).href } };
  const providers = createProviders();
  const { handlers } = attach(undefined, providers);
  const configureKey = handlers.get('stt:groq-key');
  const engineFor = handlers.get('stt:engine');
  const transcribe = handlers.get('stt:transcribe');
  const audio = Buffer.alloc(1024);
  audio.write('RIFF');
  audio.write('WAVE', 8);
  assert.equal(await engineFor(event, 'groq'), null);
  await assert.rejects(transcribe(event, audio, 'pl', { provider: 'groq' }), /Groq API key/);
  await fs.writeFile(keyFile, 'encrypted:legacy-groq-key');
  assert.deepEqual(await engineFor(event, 'groq'), { provider: 'groq' });
  assert.equal(providers.ids.includes('groq'), false);
  assert.equal((await providers.status()).some(({ id }) => id === 'groq'), false);
  await assert.rejects(providers.connect('groq', 'chat-model'), /Unknown model provider/);
  await assert.rejects(providers.configure({ provider: 'groq', key: 'test-groq-key' }), /Unknown model provider/);
  assert.throws(() => configureKey({ senderFrame: { parent: null, url: 'https://other.example/' } }, 'test-groq-key'), /Invalid speech request/);
  await assert.rejects(configureKey(event, 'invalid key'), /valid Groq API key/);
  assert.equal(await configureKey(event, 'test-groq-key'), true);
  assert.equal(await fs.readFile(keyFile, 'utf8'), 'encrypted:test-groq-key');

  const engine = await engineFor(event, 'groq');
  assert.deepEqual(engine, { provider: 'groq' });
  let cancelUpload = false;
  let onUpload;
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer test-groq-key');
    assert.equal(request.headers['Content-Type'], undefined);
    assert.equal(request.redirect, 'error');
    assert.equal(request.body.get('model'), 'whisper-large-v3-turbo');
    assert.equal(request.body.get('response_format'), 'json');
    assert.equal(request.body.get('language'), cancelUpload ? null : 'pl');
    const file = request.body.get('file');
    assert.equal(file.name, 'dictation.wav');
    assert.equal(file.type, 'audio/wav');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), audio);
    if (!cancelUpload) return Response.json({ text: ' Test transcript. ' });

    const pending = new Promise((resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
    });
    onUpload();
    return pending;
  });

  assert.deepEqual(await transcribe(event, audio, 'pl', engine), { text: 'Test transcript.' });
  cancelUpload = true;
  const uploaded = new Promise((resolve) => { onUpload = resolve; });
  const pending = transcribe(event, audio, 'auto', engine);
  await Promise.race([uploaded, pending]);
  handlers.get('stt:cancel')(event);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(await configureKey(event, ''), false);
  assert.equal(await engineFor(event, 'groq'), null);
});
