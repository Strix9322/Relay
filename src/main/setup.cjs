// First-run setup: which programs Relay can use are present, installing the missing ones with winget, and starting their sign-in.
// The page only ever sends an id from this list; commands and package names stay here.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const programs = {
  claude: { name: 'Claude Code', winget: 'Anthropic.ClaudeCode', page: 'https://claude.com/product/claude-code', agent: true, login: ['auth', 'login'] },
  codex: { name: 'Codex', winget: 'OpenAI.Codex', page: 'https://developers.openai.com/codex/cli', agent: true, login: ['login'] },
  xai: { name: 'Grok', winget: 'xAI.GrokBuild', page: 'https://x.ai/cli', agent: true, login: ['login'] },
  antigravity: { name: 'Antigravity', winget: 'Google.AntigravityCLI', page: 'https://antigravity.google/docs', agent: true, login: ['acp', '--login'] },
  local: { name: 'Ollama', winget: 'Ollama.Ollama', page: 'https://ollama.com/download' },
  git: { name: 'Git', winget: 'Git.Git', page: 'https://git-scm.com/downloads' },
  python: { name: 'Python', winget: 'Python.Python.3.13', page: 'https://www.python.org/downloads/' },
  virtualbox: { name: 'VirtualBox', winget: 'Oracle.VirtualBox', page: 'https://www.virtualbox.org/wiki/Downloads' },
};
const installArgs = (id) => ['install', '--id', programs[id].winget, '--exact', '--source', 'winget', '--silent',
  '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'];

// winget draws its progress as "45%" or "12.3 MB / 48.0 MB".
function parseProgress(text) {
  const sizes = [...text.matchAll(/([\d.,]+)\s*([KMG]?B)\s*\/\s*([\d.,]+)\s*([KMG]?B)/gi)].at(-1);
  if (sizes) {
    const unit = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };
    const value = (number, name) => Number(number.replace(',', '.')) * unit[name.toUpperCase()];
    const total = value(sizes[3], sizes[4]);
    if (total > 0) return Math.max(0, Math.min(100, Math.round(100 * value(sizes[1], sizes[2]) / total)));
  }
  const percent = [...text.matchAll(/(\d{1,3})\s?%/g)].at(-1);
  return percent && Number(percent[1]) <= 100 ? Number(percent[1]) : null;
}
// "Already installed, nothing newer" counts as installed.
const succeeded = (code) => code === 0 || [0x8A15002B, 0x8A150061].includes(code >>> 0);
function failure(code, output) {
  if ([1602, 0x800704C7].includes(code >>> 0) || /cancell?ed by the user/i.test(output)) return 'The installation was cancelled in Windows.';
  const line = output.split(/[\r\n]+/).map((item) => item.trim()).filter((item) => /[a-z]{3}/i.test(item) && !/\d\s*[KMG]?B\s*\//i.test(item)).at(-1);
  return (line || 'The installation did not finish.').slice(0, 220);
}
const asksForCode = (output) => /paste the authori[sz]ation code/i.test(output);
const mergePath = (current, added) => {
  const seen = new Set();
  return [...current.split(';'), ...added.split(';')].filter((item) => {
    const key = item.trim().replace(/\\+$/, '').toLowerCase();
    return key && !seen.has(key) && seen.add(key);
  }).join(';');
};

function attachSetup(contents, { trusted, cliAgents, demo = false }) {
  const windows = process.platform === 'win32';
  const states = {}; // id -> { state, progress, error }
  const present = {}; // demo only: nothing is installed, installing and signing in are played
  const queue = [];
  let running = null;
  const logins = new Map();
  const send = () => { if (!contents.isDestroyed()) contents.send('setup:changed', states); };
  const set = (id, value) => { if (value) states[id] = value; else delete states[id]; send(); };
  const exec = (file, args, timeout = 6000) => new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? '') }));
  });
  const where = async (name) => (await exec(windows ? 'where.exe' : 'which', [name])).ok;
  // A program installed a moment ago is on the PATH of new processes only, so Relay reads the PATH again.
  async function refreshPath() {
    if (!windows) return;
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"], 10000);
    if (stdout.trim()) process.env.PATH = mergePath(process.env.PATH ?? '', stdout.trim());
  }
  const exists = (...files) => files.some((file) => file && fs.existsSync(file));
  const checks = {
    git: () => where('git'),
    // Without Python, Windows has a "python" that only opens the Store: it must really answer.
    python: async () => /Python 3/.test((await exec('python', ['--version'])).stdout),
    local: async () => exists(process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe')) || where('ollama'),
    virtualbox: () => exists(process.env.VBOX_MSI_INSTALL_PATH && path.join(process.env.VBOX_MSI_INSTALL_PATH, 'VBoxManage.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Oracle', 'VirtualBox', 'VBoxManage.exe')),
  };
  async function status(force) {
    const list = {};
    if (demo) {
      for (const [id, program] of Object.entries(programs)) list[id] = { name: program.name, installed: Boolean(present[id]), ready: present[id] === 'ready' };
      return { programs: list, states, winget: true, demo: true };
    }
    if (force) await refreshPath();
    const [agents, winget] = await Promise.all([cliAgents.statuses(force), windows ? where('winget') : false,
      ...Object.entries(checks).map(async ([id, check]) => { const installed = Boolean(await check()); list[id] = { name: programs[id].name, installed, ready: installed }; })]);
    for (const agent of agents) {
      if (!programs[agent.id]) continue;
      list[agent.id] = { name: programs[agent.id].name, installed: Boolean(agent.available),
        ready: Boolean(agent.available && agent.authenticated) };
    }
    return { programs: list, states, winget, demo: false };
  }
  const stop = (child) => {
    if (!child?.pid || child.exitCode !== null) return;
    if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill();
  };

  function next() {
    if (running || !queue.length) return;
    const id = queue.shift();
    const job = running = { id, child: null, cancelled: false };
    set(id, { state: 'installing', progress: null });
    const finish = async (error) => {
      if (job.finished) return;
      job.finished = true;
      if (!error && !job.cancelled) {
        if (demo) present[id] = programs[id].agent ? 'installed' : 'ready';
        else {
          await refreshPath();
          if (programs[id].agent) await cliAgents.status(id, true).catch(() => {});
        }
      }
      running = null;
      // A cancelled program can already wait in the queue again.
      if (!job.cancelled || !queue.includes(id)) set(id, job.cancelled || !error ? null : { state: 'error', error });
      next();
    };
    if (demo) {
      let progress = 0;
      const timer = setInterval(() => {
        progress += 4 + Math.random() * 7;
        if (job.cancelled || progress >= 100) { clearInterval(timer); void finish(); } else set(id, { state: 'installing', progress: Math.round(progress) });
      }, 160);
      return;
    }
    let output = '';
    const child = job.child = spawn('winget', installArgs(id), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const read = (chunk) => {
      const text = chunk.toString('utf8');
      output = (output + text).slice(-6000);
      const progress = parseProgress(text);
      if (progress !== null && !job.cancelled && !job.finished && states[id]?.progress !== progress) set(id, { state: 'installing', progress });
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', (error) => void finish(error.code === 'ENOENT' ? 'The Windows package installer (winget) was not found.' : error.message));
    child.on('close', (code) => void finish(succeeded(code ?? 1) ? null : failure(code ?? 1, output)));
  }

  // `account`: an extra account of the program (accounts.cjs); without it, the account in use.
  async function login(id, account) {
    if (logins.has(id)) return;
    const job = { child: null, cancelled: false };
    logins.set(id, job);
    set(id, { state: 'signing' });
    let error = null;
    try {
      if (demo) {
        await new Promise((resolve) => setTimeout(resolve, 2200));
        if (!job.cancelled) present[id] = 'ready';
      } else {
        job.child = await cliAgents.startLogin(id, programs[id].login, account);
        // Antigravity shows a code in the browser and waits for it here (not every system gets it back by itself).
        let output = '';
        const read = (chunk) => {
          output = (output + chunk).slice(-4000);
          if (!job.asked && !job.cancelled && asksForCode(output)) { job.asked = true; set(id, { state: 'signing', needsCode: true }); }
        };
        job.child?.stdout?.on('data', read);
        job.child?.stderr?.on('data', read);
        job.child?.stdin?.on('error', () => {});
        const deadline = Date.now() + 5 * 60000;
        let ended = false;
        job.child?.on('close', () => { ended = true; });
        job.child?.on('error', () => { ended = true; });
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (job.cancelled) break;
          const last = ended || Date.now() > deadline;
          const signedIn = await (account ? cliAgents.accountStatus(id, account).then((value) => value.signedIn)
            : cliAgents.status(id, true).then((value) => value.authenticated)).catch(() => false);
          if (signedIn) break;
          if (last) { error = ended ? 'The sign-in did not finish.' : 'The sign-in took too long.'; break; }
        }
      }
    } catch (reason) { error = reason.message; }
    stop(job.child);
    logins.delete(id);
    set(id, error && !job.cancelled ? { state: 'error', error } : null);
  }

  contents.ipc.handle('setup:status', (event, force) => {
    if (!trusted(event)) throw new Error('Invalid setup request.');
    return status(force === true);
  });
  contents.ipc.handle('setup:action', async (event, action, id, value) => {
    if (!trusted(event) || typeof id !== 'string' || !Object.hasOwn(programs, id)) throw new Error('Invalid setup request.');
    if (action === 'install') {
      if (queue.includes(id) || (running?.id === id && !running.cancelled)) return;
      queue.push(id);
      set(id, { state: 'waiting' });
      next();
    } else if (action === 'cancel') {
      const waiting = queue.indexOf(id);
      if (waiting >= 0) queue.splice(waiting, 1);
      if (running?.id === id) { running.cancelled = true; stop(running.child); }
      const job = logins.get(id);
      if (job) { job.cancelled = true; stop(job.child); }
      set(id, null);
    } else if (action === 'login' && programs[id].agent) void login(id, typeof value === 'string' && value ? value : undefined);
    else if (action === 'code') {
      const job = logins.get(id);
      const code = typeof value === 'string' ? value.trim() : '';
      if (!job?.asked || !job.child?.stdin?.writable || !code || code.length > 4000 || /[\r\n]/.test(code)) throw new Error('No sign-in is waiting for this code.');
      job.child.stdin.write(code + '\n');
      set(id, { state: 'signing' });
    }
    else if (action === 'page') await require('electron').shell.openExternal(programs[id].page);
    else throw new Error('Invalid setup request.');
  });
  contents.once('destroyed', () => {
    queue.length = 0;
    if (running) { running.cancelled = true; stop(running.child); }
    for (const job of logins.values()) { job.cancelled = true; stop(job.child); }
  });
}

module.exports = { attachSetup, programs, installArgs, parseProgress, succeeded, failure, mergePath, asksForCode };
