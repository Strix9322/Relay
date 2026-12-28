const test = require('node:test');
const assert = require('node:assert');
const { createPhoneDictation } = require('../src/main/phone-dictation.cjs');

function fakes({ ready = ['codex', 'antigravity'], broken = [], groq = false } = {}) {
  const calls = [];
  return { calls,
    cliAgents: {
      dictationModel: async (provider) => ready.includes(provider) ? { provider, model: 'm' } : null,
      async dictate(_bytes, engine, _language, _signal, ext) {
        calls.push(engine.provider + ':' + ext);
        if (broken.includes(engine.provider)) throw new Error('no audio');
        return { text: 'from ' + engine.provider };
      },
    },
    providers: { groqSpeechModel: async () => groq ? { provider: 'groq' } : null, async transcribeGroq() { calls.push('groq'); return { text: 'from groq' }; } },
  };
}
const recording = { mime: 'audio/mp4', name: 'dictation.m4a', language: 'pl' };

test('the harness of the chat writes the recording out', async () => {
  const f = fakes();
  assert.deepStrictEqual(await createPhoneDictation(f)(Buffer.alloc(600), { ...recording, provider: 'antigravity' }), { text: 'from antigravity' });
  assert.deepStrictEqual(f.calls, ['antigravity:m4a']);
});

test('a chat whose harness takes no recording, or fails, goes to one that does', async () => {
  const claude = fakes({ ready: ['antigravity'] });
  assert.strictEqual((await createPhoneDictation(claude)(Buffer.alloc(600), { ...recording, provider: 'claude' })).text, 'from antigravity');
  const failing = fakes({ broken: ['codex'], ready: ['codex'], groq: true });
  assert.strictEqual((await createPhoneDictation(failing)(Buffer.alloc(600), { ...recording, provider: 'codex' })).text, 'from groq');
});

test('with nothing to hear the recording the phone is told what to set up', async () => {
  await assert.rejects(createPhoneDictation(fakes({ ready: [] }))(Buffer.alloc(600), recording), /Sign in to Codex or Antigravity/);
});
