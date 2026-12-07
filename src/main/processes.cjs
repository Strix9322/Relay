// Long-running background processes (dev servers, test watchers) that the agent or the user starts
// and that keep running after the command call returns. Output is kept in a bounded buffer.
const { spawn } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const windows = process.platform === 'win32';
const shell = windows
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : process.env.SHELL || '/bin/sh';
const maxProcesses = 6;
const keep = 200000;
const urlPattern = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/[^\s'")\]]*)?/gi;
const ansi = /\x1b\[[0-9;?]*[A-Za-z]/g;

const listeners = new Set();
const table = new Map();
let counter = 0;

const emit = () => { for (const listener of listeners) listener(); };
const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

function summary(item) {
  return { id: item.id, name: item.name, command: item.command, cwd: item.cwd, status: item.status, exitCode: item.exitCode,
    started: item.started, urls: [...item.urls], total: item.total, turn: item.turn, wake: item.wake, seen: item.seen };
}

function kill(item) {
  if (!item.child?.pid || item.exitCode !== null) return;
  if (windows) spawn('taskkill', ['/pid', String(item.child.pid), '/T', '/F'], { windowsHide: true });
  else { try { process.kill(-item.child.pid, 'SIGTERM'); } catch { item.child.kill('SIGTERM'); } }
}

// turn: the reply that started it. wake: that chat is called again with the output when it finishes (command-wait.js).
function start({ command, name, cwd, cleanup, turn, wake = false }) {
  if (typeof command !== 'string' || !command.trim() || command.length > 2000 || command.includes('\0')) throw new Error('Enter a command up to 2000 characters.');
  if ([...table.values()].filter((item) => item.status === 'running').length >= maxProcesses) {
    throw new Error(`At most ${maxProcesses} background processes can run at once. Stop one first.`);
  }
  const id = 'p' + (++counter);
  const child = spawn(shell, windows ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command], {
    cwd, windowsHide: true, detached: !windows, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' },
  });
  const item = { id, name: String(name || command).slice(0, 60), command, cwd, child, status: 'running', exitCode: null,
    started: Date.now(), output: '', total: 0, urls: new Set(), turn, wake, seen: false };
  table.set(id, item);
  const append = (chunk) => {
    const text = chunk.toString('utf8').replace(ansi, '').replace(/\r(?!\n)/g, '\n');
    item.total += text.length;
    item.output += text;
    if (item.output.length > keep) item.output = item.output.slice(-keep);
    let added = false;
    for (const match of text.matchAll(urlPattern)) {
      const url = match[0].replace('0.0.0.0', 'localhost');
      if (!item.urls.has(url) && item.urls.size < 5) { item.urls.add(url); added = true; }
    }
    if (added) emit();
    for (const listener of outputListeners) listener(id);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', (error) => { append(`Could not start: ${error.message}\n`); item.status = 'exited'; item.exitCode = -1; emit(); });
  child.on('close', (code) => {
    if (item.status === 'running') item.status = 'exited';
    item.exitCode = code;
    cleanup?.();
    emit();
  });
  emit();
  return summary(item);
}

// The AI has read the end of this command itself: it needs no wake-up for it.
function markSeen(id) {
  const item = table.get(id);
  if (item && item.status !== 'running') item.seen = true;
}

const outputListeners = new Set();

function get(id) {
  const item = table.get(id);
  if (!item) throw new Error('No such process. Use list_processes to see the running ones.');
  return item;
}

// Output since a position (total characters seen so far), optionally waiting for new output.
async function output(id, { since, tail = 6000, wait = 0, signal } = {}) {
  const item = get(id);
  const limit = Math.min(Math.max(Number.isSafeInteger(tail) ? tail : 6000, 200), 20000);
  const deadline = Date.now() + Math.min(Math.max(wait, 0), 60) * 1000;
  while (wait > 0 && item.status === 'running' && Number.isSafeInteger(since) && item.total <= since && Date.now() < deadline) {
    await sleep(250, signal);
    if (signal?.aborted) break;
  }
  const available = item.output.length;
  const from = Number.isSafeInteger(since) ? Math.max(item.total - since, 0) : limit;
  const slice = item.output.slice(available - Math.min(from, available, limit));
  return { ...summary(item), text: slice.trimEnd(), omitted: Number.isSafeInteger(since) && item.total - since > Math.min(available, limit) };
}

async function stop(id) {
  const item = get(id);
  if (item.status !== 'running') return summary(item);
  item.status = 'stopped';
  kill(item);
  for (let attempt = 0; attempt < 20 && item.exitCode === null; attempt++) await sleep(100);
  emit();
  return summary(item);
}

function forget(id) {
  const item = get(id);
  if (item.status === 'running') throw new Error('Stop the process before removing it.');
  table.delete(id);
  emit();
}

const list = () => [...table.values()].map(summary);
function stopAll() { for (const item of table.values()) { if (item.status === 'running') { item.status = 'stopped'; kill(item); } } }
process.on('exit', stopAll);

function attachProcesses(contents, pagePath, getWorkspace) {
  const pageUrl = pathToFileURL(pagePath).href;
  const trusted = (event) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid request.');
  };
  const send = () => { if (!contents.isDestroyed()) contents.send('processes:changed', list()); };
  listeners.add(send);
  contents.once('destroyed', () => { listeners.delete(send); stopAll(); });
  contents.ipc.handle('processes:list', (event) => { trusted(event); return list(); });
  contents.ipc.handle('processes:output', (event, id, since) => { trusted(event); return output(String(id), { since: Number.isSafeInteger(since) ? since : undefined, tail: 20000 }); });
  contents.ipc.handle('processes:start', (event, command, name) => {
    trusted(event);
    const workspace = getWorkspace();
    if (!workspace) throw new Error('Choose a workspace folder first.');
    return start({ command, name, cwd: workspace.root });
  });
  contents.ipc.handle('processes:stop', (event, id) => { trusted(event); return stop(String(id)); });
  contents.ipc.handle('processes:forget', (event, id) => { trusted(event); forget(String(id)); });
  // Clears the workspace's processes when the page reloads; they must not outlive their UI.
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => { if (isMainFrame && !isSameDocument) stopAll(); });
}

module.exports = { attachProcesses, start, output, stop, list, markSeen, summary: summary };
