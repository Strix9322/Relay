const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { stripVTControlCharacters } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { Terminal } = require('@xterm/xterm');

const shellPath = value => "'" + value.replace(/\\/g, '/').replaceAll("'", "'\\''") + "'";
const PREVIEW_TIMEOUT = 18000;
const DEFAULT_IDLE_MS = 10 * 60 * 1000;
const READY_RE = /shortcuts|tapspace|holdspace|planmode/i;
const REC_RE = /\bREC\b|listening|taptosend/i;
const TRUST_PROMPT_RE = /quick\s*safety\s*check/i;
const TRUST_YES_RE = /yes,?\s*i\s*trust\s*this\s*folder/i;
const NOISE_RE = /^(?:[●•·─━│┌┐└┘╭╮╰╯\-\s]+)$|^Try "|(?:◐|◑|◒|◓|\/effort|ctrl\+[a-z]|shift\+tab|tap\s*to\s*send|hold\s*space|plan\s*mode|bypass\s*permissions|ask\s*anything|relay\s*voice\s*bridge)/i;
// The line where Claude Code's input box starts, and the first line under it that belongs to the box no more.
const PROMPT_RE = /^[\s│┃|]*[❯>](?:\s|$)/;
const BELOW_PROMPT_RE = /^[\s│┃|]*(?:$|[─━╭╮╰╯]{3,}|[●•]\s*REC|tap\s*to\s*send|hold\s*space|transcribing|listening|plan\s*mode|bypass\s*permissions|\?\s*for\s*shortcuts|[◐◑◒◓])|ctrl\+[a-z]|shift\+tab|\/effort/i;
// The terminal is as tall as the longest dictation, so the input box shows all of it instead of scrolling.
const COLS = 120, ROWS = 200;

function cleanVoiceLine(raw) {
  return raw
    .replace(/[●•]\s*REC.*$/i, '')
    .replace(/tap\s*to\s*send.*$/i, '')
    .replace(/[\u2580-\u259F\u2800-\u28FF─━│┃┌┐└┘╭╮╰╯]+/g, ' ')
    .replace(/_{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// What is in the input box right now. Claude Code redraws only the characters that changed, moving the cursor around,
// so the words are read from the screen a terminal would show, not from the stream of bytes.
function extractVoicePreview(screen) {
  const buffer = screen.buffer.active;
  const rows = [];
  for (let at = 0; at < buffer.length; at++) {
    const line = buffer.getLine(at);
    rows.push({ text: (line?.translateToString(true) ?? '').replace(/\u00a0/g, ' '), wrapped: Boolean(line?.isWrapped) });
  }
  const start = rows.findLastIndex((row) => PROMPT_RE.test(row.text));
  if (start < 0) return '';
  let joined = rows[start].text.replace(PROMPT_RE, '');
  for (const row of rows.slice(start + 1)) {
    if (!row.wrapped && BELOW_PROMPT_RE.test(row.text)) break;
    joined += (row.wrapped ? '' : ' ') + row.text;
  }
  const words = cleanVoiceLine(joined);
  return words.length > 1 && /\p{L}/u.test(words) && !NOISE_RE.test(words) ? words.slice(0, 32000) : '';
}

// Dictation sessions saved by an earlier Relay (or by a Claude Code that does not know the variable below) would show up as
// "Untitled" chats in the Claude app. Only sessions without a single message are deleted: a chat someone started in this folder stays.
function removeDictationSessions(workspace, env = process.env) {
  const folder = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', path.resolve(workspace).replace(/[^a-zA-Z0-9]/g, '-'));
  let names = [];
  try { names = fs.readdirSync(folder).filter((name) => name.endsWith('.jsonl')); } catch { return; }
  for (const name of names) {
    const file = path.join(folder, name);
    try {
      const entries = fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
      if (!entries.some((entry) => entry.type === 'user' || entry.type === 'assistant')) fs.rmSync(file, { force: true });
    } catch { /* unreadable or in use: left alone */ }
  }
}

function createSession({ binary, env, workspace, language, spawn }) {
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  removeDictationSessions(workspace, env);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-claude-voice-'));
  const settings = path.join(directory, 'settings.json');
  const transcript = path.join(directory, 'transcript.json');
  const command = 'ELECTRON_RUN_AS_NODE=1 ' + shellPath(process.execPath) + ' ' + shellPath(path.join(__dirname, 'claude-voice-hook.cjs'));

  fs.writeFileSync(settings, JSON.stringify({
    ...(language && { language }),
    voice: { enabled: true, mode: 'tap' },
    hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command, timeout: 10 }] }] },
  }), { mode: 0o600 });

  const trustTimers = [];
  const waiters = new Set();
  let clearTimer = null;
  let idleTimer = null;
  let watcher = null;
  let exited = false;
  let closed = false;
  let ready = false;
  let text = '';

  const notify = () => {
    for (const wake of waiters) wake();
  };

  const terminal = (spawn ?? require('node-pty').spawn)(binary, [
    '--setting-sources', '',
    '--settings', settings,
    '--strict-mcp-config',
    '--permission-mode', 'plan',
    '--tools', '',
    '--disable-slash-commands',
  ], {
    name: 'xterm-256color',
    cwd: workspace,
    // The dictated words belong to Relay's message box: Claude Code saves neither a session nor a prompt history of them.
    env: { ...env, CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1', RELAY_VOICE_RESULT: transcript },
    cols: COLS,
    rows: ROWS,
    ...(process.platform === 'win32' && { useConptyDll: true }),
  });

  try {
    watcher = fs.watch(directory, () => notify());
    watcher.on('error', () => {});
  } catch { /* fallback polling still works */ }

  terminal.onExit(() => {
    exited = true;
    notify();
  });

  const screen = new Terminal({ cols: COLS, rows: ROWS, scrollback: 0, allowProposedApi: true });
  let trustHandled = false;
  let recordingActive = false;
  let onPartialCallback = null;
  let lastPartial = '';
  terminal.onData(chunk => {
    text = stripVTControlCharacters(text + chunk).slice(-15000);
    if (!trustHandled && TRUST_PROMPT_RE.test(text) && TRUST_YES_RE.test(text)) {
      trustHandled = true;
      trustTimers.push(setTimeout(() => { if (!closed && !exited) terminal.write('\x1b[B'); }, 80));
      trustTimers.push(setTimeout(() => { if (!closed && !exited) terminal.write('\r'); }, 300));
    }
    screen.write(chunk, () => {
      if (closed || !recordingActive || !onPartialCallback) return;
      const words = extractVoicePreview(screen);
      if (words && words !== lastPartial) {
        lastPartial = words;
        onPartialCallback(words);
      }
    });
    notify();
  });

  const destroy = () => {
    if (closed) return;
    closed = true;
    ready = false;
    clearTimeout(clearTimer);
    clearTimeout(idleTimer);
    trustTimers.forEach(clearTimeout);
    try { watcher?.close(); } catch { /* already closed */ }
    notify();
    try { if (!exited) terminal?.kill(); } catch { /* already stopped */ }
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* a closing process may still hold the file */ }
  };

  function readTranscript() {
    try { return JSON.parse(fs.readFileSync(transcript, 'utf8')).trim(); } catch { return ''; }
  }

  function clearTranscript() {
    try { fs.rmSync(transcript, { force: true }); } catch { /* ignore */ }
  }

  async function waitFor(check, milliseconds, signal) {
    const deadline = Date.now() + milliseconds;
    while (!exited && !closed) {
      const result = check();
      if (result) return result;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      signal?.throwIfAborted();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(done, Math.min(25, remaining));
        const wake = () => done();
        const onAbort = () => {
          cleanupWait();
          reject(signal.reason);
        };
        function cleanupWait() {
          clearTimeout(timer);
          waiters.delete(wake);
          signal?.removeEventListener('abort', onAbort);
        }
        function done() {
          cleanupWait();
          resolve();
        }
        waiters.add(wake);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    signal?.throwIfAborted();
    return check();
  }

  async function ensureReady(signal) {
    if (ready) return;
    // Prove the hook is active in this terminal before contacting the speech service.
    // The marker is synthetic and the hook blocks it before any model input.
    if (!await waitFor(() => READY_RE.test(text.replace(/\s/g, '')), PREVIEW_TIMEOUT, signal)) {
      throw new Error('Claude Code did not open its dictation prompt.');
    }
    const marker = 'Relay voice bridge readiness check';
    terminal.write(marker);
    await delay(30, undefined, { signal });
    terminal.write('\r');
    if (!await waitFor(() => readTranscript() === marker, 6000, signal)) {
      throw new Error('Claude Code did not activate its transcription hook.');
    }
    clearTranscript();
    await delay(120, undefined, { signal });
    terminal.write('\x05\x15'); // move to the end and clear the blocked marker from the input
    await delay(40, undefined, { signal });
    ready = true;
  }

  async function beginRecording(signal, timeoutMs = 6500, onPartial = null) {
    clearTimeout(idleTimer);
    clearTimeout(clearTimer);
    clearTimer = null;
    clearTranscript();
    text = '';
    lastPartial = '';
    onPartialCallback = typeof onPartial === 'function' ? onPartial : null;
    recordingActive = false;
    terminal.write(' ');
    if (!await waitFor(() => REC_RE.test(text.replace(/\s/g, '')), timeoutMs, signal)) {
      onPartialCallback = null;
      throw new Error('Claude Code could not start recording. Check its voice keybinding and microphone permission.');
    }
    recordingActive = true;
  }

  function stopPartial() {
    recordingActive = false;
    if (lastPartial && onPartialCallback) onPartialCallback('');
    lastPartial = '';
    onPartialCallback = null;
  }

  function park(idleMs) {
    stopPartial();
    clearTimeout(idleTimer);
    clearTimeout(clearTimer);
    clearTranscript();
    text = '';
    // Cancel any leftover transcribing/modal state and clear the input line so the next tap enters REC in ~30 ms.
    clearTimer = setTimeout(() => {
      clearTimer = null;
      if (!closed && !exited) {
        terminal.write('\x1b');
        clearTimer = setTimeout(() => { clearTimer = null; if (!closed && !exited) terminal.write('\x05\x15'); }, 40);
      }
    }, 60);
    idleTimer = setTimeout(destroy, idleMs);
    idleTimer.unref?.();
  }

  return {
    key: JSON.stringify([binary, workspace, language || '']),
    get alive() { return !closed && !exited && ready; },
    get closed() { return closed; },
    get exited() { return exited; },
    terminal,
    readTranscript,
    waitFor,
    ensureReady,
    beginRecording,
    stopPartial,
    park,
    destroy,
  };
}

function wrapHandle(session, signal, onPark) {
  let finished = false;
  const onAbort = () => { session.stopPartial?.(); session.destroy(); };
  signal?.addEventListener('abort', onAbort, { once: true });

  return {
    async finish() {
      if (finished) return { text: '' };
      finished = true;
      session.stopPartial?.();
      signal?.removeEventListener('abort', onAbort);
      let value = '';
      try {
        if (!session.closed && !session.exited) session.terminal.write(' ');
        value = await session.waitFor(() => session.readTranscript(), 2300, signal);
        if (!value && !session.closed && !session.exited) {
          session.terminal.write('\r'); // tap mode leaves very short dictation in the input field
          value = await session.waitFor(() => session.readTranscript(), 4000, signal);
        }
        return { text: value || '' };
      } finally {
        if (onPark && !session.closed && !session.exited && !signal?.aborted) {
          onPark(session);
        } else {
          session.destroy();
        }
      }
    },
    close() {
      finished = true;
      session.stopPartial?.();
      signal?.removeEventListener('abort', onAbort);
      session.destroy();
    },
  };
}

async function startClaudeVoice({ binary, env, workspace, language, signal, spawn, onPartial }) {
  signal.throwIfAborted();
  const session = createSession({ binary, env, workspace, language, spawn });
  const onAbort = () => session.destroy();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await session.ensureReady(signal);
    await session.beginRecording(signal, 6500, onPartial);
    signal.removeEventListener('abort', onAbort);
    return wrapHandle(session, signal, null);
  } catch (error) {
    signal.removeEventListener('abort', onAbort);
    session.destroy();
    throw error;
  }
}

function createClaudeVoicePool({ idleMs = DEFAULT_IDLE_MS } = {}) {
  let warm = null;
  let inUse = false;

  const park = (session) => {
    inUse = false;
    if (!session.closed && !session.exited) {
      warm = session;
      session.park(idleMs);
    } else if (warm === session) {
      warm = null;
    }
  };

  async function start(options) {
    const { binary, workspace, language, signal, onPartial } = options;
    signal.throwIfAborted();
    const key = JSON.stringify([binary, workspace, language || '']);

    // Reuse an already-verified warm Claude Code terminal so subsequent dictations skip spawn & readiness checks.
    if (warm && !inUse && warm.key === key && warm.alive) {
      const reused = warm;
      warm = null;
      inUse = true;
      const onAbort = () => reused.destroy();
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        await reused.beginRecording(signal, 1500, onPartial);
        signal.removeEventListener('abort', onAbort);
        const handle = wrapHandle(reused, signal, park);
        const originalClose = handle.close;
        handle.close = () => { inUse = false; originalClose(); };
        return handle;
      } catch (error) {
        signal.removeEventListener('abort', onAbort);
        reused.destroy();
        inUse = false;
        if (signal.aborted) throw error;
        // Fall through to spawn a fresh session if the warm terminal went stale.
      }
    }

    if (warm && !inUse) {
      warm.destroy();
      warm = null;
    }

    const session = createSession(options);
    inUse = true;
    const onAbort = () => session.destroy();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await session.ensureReady(signal);
      await session.beginRecording(signal, 6500, onPartial);
      signal.removeEventListener('abort', onAbort);
      const handle = wrapHandle(session, signal, park);
      const originalClose = handle.close;
      handle.close = () => { inUse = false; originalClose(); };
      return handle;
    } catch (error) {
      signal.removeEventListener('abort', onAbort);
      session.destroy();
      inUse = false;
      throw error;
    }
  }

  function dispose() {
    if (warm) {
      warm.destroy();
      warm = null;
    }
  }

  return { start, dispose };
}

module.exports = { startClaudeVoice, createClaudeVoicePool, removeDictationSessions };
