const { spawn } = require('node:child_process');
const path = require('node:path');

const github = require('./github-token.cjs');
const windows = process.platform === 'win32';
const shell = windows
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : process.env.SHELL || '/bin/sh';

// Read-only or test commands that Auto mode may run without a prompt. Chaining, redirection and
// substitution always need approval, because they can turn a harmless prefix into anything.
const safePrefixes = [
  /^git (?:status|diff|log|show|branch|blame|ls-files|rev-parse)\b(?!.*--output)/,
  /^(?:ls|dir|pwd|tree|cat|type|head|tail|wc|where|which|whoami|echo)\b/,
  /^(?:rg|grep|findstr|Get-ChildItem|Get-Content|Select-String|Test-Path)\b/i,
  /^(?:node|python|python3|py|npm|pnpm|yarn|bun|deno|cargo|go|dotnet|java|rustc|tsc|git) (?:-v|--version)$/,
  /^(?:npm|pnpm|yarn|bun) (?:test|run (?:test|lint|typecheck|check|build))\b/,
  /^(?:pytest|cargo (?:test|check|build|clippy)|go (?:test|vet|build)|dotnet (?:test|build)|npx tsc --noEmit)\b/,
];

function isSafeCommand(command) {
  const text = command.trim();
  if (/[;&|<>`$]|\n|\r/.test(text.replace(/^git log .*--format=\S+/, 'git log'))) return false;
  return safePrefixes.some((pattern) => pattern.test(text));
}

function clip(text, limit = 9000) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return `${text.slice(0, half)}\n… [${text.length - limit} characters omitted] …\n${text.slice(-half)}`;
}

function runCommand(command, cwd, { signal, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(shell, windows ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command], {
      cwd, windowsHide: true, env: { ...process.env, ...github.env(), CI: '1', NO_COLOR: '1', TERM: 'dumb' },
    });
    let output = '';
    const append = (chunk) => {
      output += chunk.toString('utf8');
      if (output.length > 400000) output = output.slice(0, 200000) + output.slice(-200000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    let timedOut = false;
    const kill = () => {
      if (windows && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGTERM');
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
    const abort = () => kill();
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(signal.reason ?? new Error('Stopped.'));
      resolve({
        exit_code: code, timed_out: timedOut || undefined,
        duration_ms: Date.now() - started,
        output: clip(github.redact(output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).trimEnd()),
      });
    });
  });
}

module.exports = { runCommand, isSafeCommand, shellName: windows ? 'PowerShell' : path.basename(shell) };
