const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { startClaudeVoice, createClaudeVoicePool, removeDictationSessions } = require('../src/main/claude-voice.cjs');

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

test('Claude voice pool reuses the warm process and skips readiness check on subsequent dictations', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-voice-pool-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const hook = path.join(__dirname, '../src/main/claude-voice-hook.cjs');
  let spawns = 0;
  let readinessChecks = 0;
  let killed = false;
  let recording = false;
  let marker = '';
  let transcriptIndex = 0;
  const outputs = ['First warm dictation.', 'Second warm dictation.'];

  const spawn = (_binary, args, { env }) => {
    spawns++;
    assert.ok(!args.includes('--no-session-persistence')); // Claude Code takes it only with --print
    assert.equal(env.CLAUDE_CODE_SKIP_PROMPT_HISTORY, '1', 'a dictation must not be saved as a Claude session');
    assert.ok(args.includes('--disable-slash-commands'));
    let output;
    function submit(prompt) {
      const event = spawnSync(process.execPath, [hook], { env, input: JSON.stringify({ prompt }) });
      assert.equal(event.status, 2);
    }
    return {
      onExit() {},
      onData(callback) { output = callback; setImmediate(() => callback('planmodeon·holdspacetospeak')); },
      write(data) {
        if (data.startsWith('Relay ')) { marker = data; readinessChecks++; }
        else if (data === '\r') submit(marker);
        else if (data === ' ') {
          if (!recording) {
            recording = true;
            output('● REC · tap to send\r\n❯ ');
            setTimeout(() => output('co tam u ciebie?▁▁'), 20);
          }
          else { recording = false; submit(outputs[transcriptIndex++]); }
        }
      },
      kill() { killed = true; },
    };
  };

  const pool = createClaudeVoicePool({ idleMs: 60_000 });
  t.after(() => pool.dispose());

  const partials = [];
  const first = await pool.start({ binary: 'test-claude', workspace: cwd, env: process.env, language: 'pl', signal: AbortSignal.timeout(6000), spawn, onPartial: (t) => partials.push(t) });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(await first.finish(), { text: 'First warm dictation.' });
  assert.ok(partials.includes('co tam u ciebie?'), 'expected split-chunk partial preview, got: ' + JSON.stringify(partials));
  assert.equal(partials.at(-1), '', 'preview must clear when recording finishes');
  assert.equal(spawns, 1);
  assert.equal(readinessChecks, 1);
  assert.equal(killed, false);

  const second = await pool.start({ binary: 'test-claude', workspace: cwd, env: process.env, language: 'pl', signal: AbortSignal.timeout(6000), spawn });
  assert.deepEqual(await second.finish(), { text: 'Second warm dictation.' });
  assert.equal(spawns, 1, 'second dictation must reuse the warm PTY');
  assert.equal(readinessChecks, 1, 'second dictation must skip the synthetic readiness check');
  assert.equal(killed, false);

  pool.dispose();
  assert.equal(killed, true);
});

test('the preview follows the input box as Claude Code redraws parts of it and wraps it', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-voice-screen-'));
  const hook = path.join(__dirname, '../src/main/claude-voice-hook.cjs');
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const sentence = Array.from({ length: 90 }, (_, index) => 'słowo' + index).join(' ');
  const lines = sentence.match(/.{1,110}(?: |$)/g).map((line) => line.trim());
  let output;
  const spawn = (_binary, _args, { env }) => {
    let marker = '';
    return {
      onExit() {},
      onData(callback) { output = callback; setImmediate(() => callback('planmodeon·holdspacetospeak')); },
      write(data) {
        if (data.startsWith('Relay ')) marker = data;
        else if (data === '\r') spawnSync(process.execPath, [hook], { env, input: JSON.stringify({ prompt: marker }) });
        else if (data === ' ') output('\x1b[2J\x1b[H● REC · tap to send\r\n❯ ');
      },
      kill() {},
    };
  };
  const partials = [];
  const handle = await startClaudeVoice({ binary: 'test-claude', workspace: cwd, env: process.env, language: 'pl', signal: AbortSignal.timeout(8000), spawn, onPartial: (words) => partials.push(words) });
  t.after(() => handle.close());
  // Each row is drawn by moving the cursor there; the footer below is redrawn after it.
  for (let row = 0; row < lines.length; row++) output(`\x1b[${row + 2};1H\x1b[2K${row ? '  ' : '❯ '}${lines[row]}\x1b[${row + 4};1H\x1b[2Klistening…`);
  // Only the last word changes: a diff of a few cells.
  const last = lines.at(-1);
  output(`\x1b[${lines.length + 1};${3 + last.lastIndexOf('słowo89')}Hkoniec!\x1b[K`);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(partials.at(-1), sentence.replace('słowo89', 'koniec!'));
});

test('left-over dictation sessions are deleted, a real chat in the same folder is kept', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-voice-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const workspace = path.join(home, 'claude-dictation-workspace');
  const folder = path.join(home, 'projects', workspace.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(folder, { recursive: true });
  const write = (name, entries) => fs.writeFileSync(path.join(folder, name), entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  write('dictation.jsonl', [{ type: 'mode' }, { type: 'system', subtype: 'informational', content: 'blocked by hook' }]);
  write('chat.jsonl', [{ type: 'mode' }, { type: 'user', message: { role: 'user', content: 'Hello' } }]);
  fs.writeFileSync(path.join(folder, 'broken.jsonl'), '{"type":');
  removeDictationSessions(workspace, { CLAUDE_CONFIG_DIR: home });
  assert.deepEqual(fs.readdirSync(folder).sort(), ['broken.jsonl', 'chat.jsonl']);
  removeDictationSessions(path.join(home, 'never-used'), { CLAUDE_CONFIG_DIR: home });
});
