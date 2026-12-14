const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { stripVTControlCharacters } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

const shellPath = value => "'" + value.replace(/\\/g, '/').replaceAll("'", "'\\''") + "'";
const PREVIEW_TIMEOUT = 18000;

async function startClaudeVoice({ binary, env, workspace, language, signal, spawn }) {
  signal.throwIfAborted();
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-claude-voice-'));
  const settings = path.join(directory, 'settings.json');
  const transcript = path.join(directory, 'transcript.json');
  const command = 'ELECTRON_RUN_AS_NODE=1 ' + shellPath(process.execPath) + ' ' + shellPath(path.join(__dirname, 'claude-voice-hook.cjs'));
  let terminal, exited = false, closed = false, text = '';
  const trustTimers = [];
  const cleanup = () => {
    if (closed) return;
    closed = true;
    trustTimers.forEach(clearTimeout);
    signal.removeEventListener('abort', cleanup);
    try { if (!exited) terminal?.kill(); } catch { /* already stopped */ }
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* a closing process may still hold the file */ }
  };
  signal.addEventListener('abort', cleanup, { once: true });

  function readTranscript() {
    try { return JSON.parse(fs.readFileSync(transcript, 'utf8')).trim(); } catch { return ''; }
  }
  async function waitFor(check, milliseconds) {
    const deadline = Date.now() + milliseconds;
    while (!exited && !closed && Date.now() < deadline) {
      const result = check();
      if (result) return result;
      await delay(80, undefined, { signal });
    }
    signal.throwIfAborted();
    return check();
  }

  try {
    fs.writeFileSync(settings, JSON.stringify({
      ...(language && { language }),
      voice: { enabled: true, mode: 'tap' },
      hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command, timeout: 10 }] }] },
    }), { mode: 0o600 });
    terminal = (spawn ?? require('node-pty').spawn)(binary, [
      '--setting-sources', '', '--settings', settings, '--strict-mcp-config', '--permission-mode', 'plan', '--tools', '',
    ], { name: 'xterm-256color', cwd: workspace, env: { ...env, RELAY_VOICE_RESULT: transcript }, cols: 120, rows: 32,
      ...(process.platform === 'win32' && { useConptyDll: true }) });
    terminal.onExit(() => { exited = true; });
    let trustHandled = false;
    terminal.onData(chunk => {
      text = stripVTControlCharacters(text + chunk).slice(-15000);
      if (!trustHandled && /quick\s*safety\s*check/i.test(text) && /yes,?\s*i\s*trust\s*this\s*folder/i.test(text)) {
        trustHandled = true;
        trustTimers.push(setTimeout(() => { if (!closed && !exited) terminal.write('\x1b[B'); }, 250));
        trustTimers.push(setTimeout(() => { if (!closed && !exited) terminal.write('\r'); }, 900));
      }
    });

    // Prove the hook is active in this terminal before contacting the speech service.
    // The marker is synthetic and the hook blocks it before any model input.
    if (!await waitFor(() => /shortcuts|tapspace|holdspace|planmode/i.test(text.replace(/\s/g, '')), PREVIEW_TIMEOUT)) {
      throw new Error('Claude Code did not open its dictation prompt.');
    }
    const marker = 'Relay voice bridge readiness check';
    terminal.write(marker);
    await delay(100, undefined, { signal });
    terminal.write('\r');
    if (!await waitFor(() => readTranscript() === marker, 6000)) throw new Error('Claude Code did not activate its transcription hook.');
    fs.rmSync(transcript, { force: true });
    await delay(400, undefined, { signal });
    terminal.write('\x05\x15'); // move to the end and clear the blocked marker from the input
    await delay(150, undefined, { signal });
    text = '';
    terminal.write(' ');
    if (!await waitFor(() => /\bREC\b|listening|taptosend/i.test(text.replace(/\s/g, '')), 6500)) {
      throw new Error('Claude Code could not start recording. Check its voice keybinding and microphone permission.');
    }
    return {
      async finish() {
        try {
          if (!closed && !exited) terminal.write(' ');
          let value = await waitFor(readTranscript, 2300);
          if (!value && !closed && !exited) {
            terminal.write('\r'); // tap mode leaves very short dictation in the input field
            value = await waitFor(readTranscript, 4000);
          }
          return { text: value || '' };
        } finally { cleanup(); }
      },
      close: cleanup,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

module.exports = { startClaudeVoice };
