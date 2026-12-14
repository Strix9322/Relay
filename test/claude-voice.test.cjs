const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { startClaudeVoice } = require('../src/main/claude-voice.cjs');

test('Claude voice sends tap controls and captures the prompt through a blocking hook', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-voice-test-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const signal = AbortSignal.timeout(6000);
  let marker = '';
  let taps = 0;
  let killed = false;
  const hook = path.join(__dirname, '../src/main/claude-voice-hook.cjs');
  const voice = await startClaudeVoice({
    binary: 'test-claude',
    workspace: cwd,
    env: process.env,
    language: 'pl',
    signal,
    spawn(_binary, args, { env }) {
      const settings = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'));
      assert.deepEqual(settings.voice, { enabled: true, mode: 'tap' });
      assert.equal(settings.language, 'pl');
      assert.equal(args[args.indexOf('--tools') + 1], '');
      let output;
      function submit(prompt) {
        const event = spawnSync(process.execPath, [hook], { env, input: JSON.stringify({ prompt }) });
        assert.equal(event.status, 2, 'the prompt must be blocked before a model sees it');
      }
      return {
        onExit() {},
        onData(callback) { output = callback; setImmediate(() => callback('planmodeon·holdspacetospeak')); },
        write(data) {
          if (data.startsWith('Relay ')) marker = data;
          else if (data === '\r') submit(marker);
          else if (data === ' ') {
            if (++taps === 1) output('● REC · tap to send');
            else submit('A draft from Claude.');
          }
        },
        kill() { killed = true; },
      };
    },
  });
  assert.deepEqual(await voice.finish(), { text: 'A draft from Claude.' });
  assert.ok(killed);
});
