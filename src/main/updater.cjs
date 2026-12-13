// Automatic update checker & installer backed by the GitHub repository (Strix9322/Relay).
// - Polls GitHub commits on `main` using ETag (304 Not Modified costs 0 API quota).
// - In a git checkout: pulls fast-forward and relaunches Relay.
// - In a packaged install (asar: false): downloads the latest main archive, overlays app files
//   (src/, logos/, vendor/, LICENSE, THIRD_PARTY_NOTICES.txt), saves the new commit SHA, and relaunches.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = 'Strix9322/Relay';
const BRANCH = 'main';
const CHECK_INTERVAL_MS = 3 * 60 * 1000;
const INITIAL_DELAY_MS = 6000;

function runExec(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 60000, ...options }, (error, stdout, stderr) => {
      if (error) {
        const msg = String(stderr || stdout || error.message).trim();
        reject(new Error(msg || `${cmd} failed`));
        return;
      }
      resolve(String(stdout ?? '').trim());
    });
  });
}

function summarizeCommits(remoteCommits, currentSha) {
  if (!Array.isArray(remoteCommits) || !remoteCommits.length) return [];
  const list = [];
  for (const item of remoteCommits) {
    const sha = String(item?.sha ?? '');
    if (!sha) continue;
    if (currentSha && sha.toLowerCase() === currentSha.toLowerCase()) break;
    const rawMsg = String(item?.commit?.message ?? '').trim();
    const title = rawMsg.split(/\r?\n/)[0].trim() || 'Update';
    list.push({
      sha: sha.slice(0, 7),
      fullSha: sha,
      title: title.slice(0, 120),
      author: String(item?.commit?.author?.name ?? item?.author?.login ?? '').slice(0, 60),
      date: String(item?.commit?.author?.date ?? ''),
      url: typeof item?.html_url === 'string' ? item.html_url : `https://github.com/${REPO}/commit/${sha}`,
    });
  }
  return list;
}

async function copyDir(src, dest) {
  await fsp.mkdir(dest, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else if (entry.isFile()) await fsp.copyFile(from, to);
  }
}

// The file of a release that belongs to this system: the Windows installer, or the Linux AppImage (else the .deb).
function pickAsset(assets, platform = process.platform) {
  const files = (Array.isArray(assets) ? assets : []).filter((item) => typeof item?.browser_download_url === 'string' && /^https:\/\//.test(item.browser_download_url));
  const find = (pattern) => files.find((item) => pattern.test(String(item.name ?? '')));
  if (platform === 'win32') return find(/setup.*\.exe$/i) ?? find(/\.exe$/i) ?? null;
  if (platform === 'linux') return find(/\.appimage$/i) ?? find(/\.deb$/i) ?? null;
  return null;
}

function createUpdater({ app, appRoot, userData, fetchImpl = fetch, onState, relaunch, openExternal }) {
  const isGit = fs.existsSync(path.join(appRoot, '.git'));
  const stateFile = path.join(userData, 'relay-update-state.json');
  let etag = '';
  let cachedRemote = [];
  let checking = false;
  let installing = false;
  let lastState = { available: false, phase: 'idle', commits: [], currentSha: '', latestSha: '' };

  const emit = (patch) => {
    lastState = { ...lastState, ...patch };
    try { onState?.(lastState); } catch { /* listener gone */ }
    return lastState;
  };

  function readSavedSha() {
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      return typeof parsed?.sha === 'string' ? parsed.sha.trim() : '';
    } catch { return ''; }
  }

  function writeSavedSha(sha) {
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify({ sha, updatedAt: Date.now() }, null, 2), 'utf8');
    } catch { /* ignore */ }
  }

  async function currentSha() {
    if (isGit) {
      try { return await runExec('git', ['-C', appRoot, 'rev-parse', 'HEAD']); } catch { return ''; }
    }
    const saved = readSavedSha();
    if (saved) return saved;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(appRoot, 'src', 'build-meta.json'), 'utf8'));
      if (typeof meta?.sha === 'string' && meta.sha.trim()) return meta.sha.trim();
    } catch { /* no build meta */ }
    return '';
  }

  async function fetchRemoteCommits() {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Relay-Updater',
      ...(etag && { 'If-None-Match': etag }),
    };
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/commits?sha=${BRANCH}&per_page=15`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 304) return cachedRemote;
    if (!response.ok) throw new Error(`GitHub API ${response.status}`);
    const nextEtag = response.headers?.get?.('etag');
    if (nextEtag) etag = nextEtag;
    const data = await response.json();
    if (Array.isArray(data)) cachedRemote = data;
    return cachedRemote;
  }

  async function check({ force = false } = {}) {
    if (checking || installing) return lastState;
    checking = true;
    if (force) etag = '';
    try {
      const [localSha, remote] = await Promise.all([currentSha(), fetchRemoteCommits()]);
      const latestSha = String(remote[0]?.sha ?? '');
      if (!latestSha) return emit({ available: false, phase: 'idle', error: '' });
      // First run of a packaged build without a recorded commit: seed current SHA so we notify on the *next* commit.
      if (!isGit && !localSha) {
        writeSavedSha(latestSha);
        return emit({ available: false, phase: 'idle', currentSha: latestSha, latestSha, commits: [], error: '' });
      }
      if (localSha && localSha.toLowerCase() === latestSha.toLowerCase()) {
        return emit({ available: false, phase: 'idle', currentSha: localSha, latestSha, commits: [], error: '' });
      }
      // In a local git checkout that is ahead of origin/main, latestSha is already an ancestor of HEAD.
      if (isGit && localSha) {
        const alreadyHave = await runExec('git', ['-C', appRoot, 'merge-base', '--is-ancestor', latestSha, 'HEAD']).then(() => true, () => false);
        if (alreadyHave) {
          return emit({ available: false, phase: 'idle', currentSha: localSha, latestSha, commits: [], error: '' });
        }
      }
      const commits = summarizeCommits(remote, localSha);
      return emit({
        available: commits.length > 0,
        phase: 'available',
        currentSha: localSha,
        latestSha,
        commits,
        mode: isGit ? 'git' : 'archive',
        repoUrl: `https://github.com/${REPO}`,
        error: '',
      });
    } catch (error) {
      return emit({ error: force ? String(error?.message ?? error) : lastState.error });
    } finally {
      checking = false;
    }
  }

  async function downloadToFile(url, destPath) {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': 'Relay-Updater' },
      redirect: 'follow',
      signal: AbortSignal.timeout(120000),
    });
    if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}).`);
    const total = Number(response.headers?.get?.('content-length')) || 0;
    const out = fs.createWriteStream(destPath);
    let received = 0;
    let lastEmit = 0;
    try {
      for await (const chunk of response.body) {
        out.write(chunk);
        received += chunk.length;
        const now = Date.now();
        if (now - lastEmit > 120) {
          lastEmit = now;
          const percent = total > 0 ? Math.min(95, Math.round((received / total) * 95)) : null;
          emit({ phase: 'downloading', percent, receivedBytes: received, totalBytes: total, error: '' });
        }
      }
      await new Promise((resolve, reject) => { out.end(resolve); out.on('error', reject); });
    } catch (error) {
      out.destroy();
      throw error;
    }
  }

  async function installFromGit() {
    emit({ phase: 'downloading', percent: 25, error: '' });
    await runExec('git', ['-C', appRoot, 'fetch', 'origin', BRANCH], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    emit({ phase: 'installing', percent: 70, error: '' });
    await runExec('git', ['-C', appRoot, 'pull', '--ff-only', 'origin', BRANCH], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    const nextSha = await currentSha();
    emit({ phase: 'restarting', percent: 100, currentSha: nextSha, available: false, error: '' });
  }

  async function installFromArchive(targetSha) {
    const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'relay-upd-'));
    const zipPath = path.join(tempRoot, 'main.zip');
    const stageDir = path.join(tempRoot, 'stage');
    try {
      await fsp.mkdir(stageDir, { recursive: true });
      emit({ phase: 'downloading', percent: 5, error: '' });
      await downloadToFile(`https://github.com/${REPO}/archive/refs/heads/${BRANCH}.zip`, zipPath);
      emit({ phase: 'installing', percent: 96, error: '' });
      if (process.platform === 'win32') {
        await runExec('tar.exe', ['-xf', zipPath, '-C', stageDir]);
      } else {
        await runExec('unzip', ['-qo', zipPath, '-d', stageDir]);
      }
      const roots = await fsp.readdir(stageDir);
      const extracted = roots.length ? path.join(stageDir, roots[0]) : '';
      if (!extracted || !fs.existsSync(path.join(extracted, 'src'))) throw new Error('Downloaded archive is missing Relay source files.');
      for (const dir of ['src', 'logos', 'vendor']) {
        const from = path.join(extracted, dir);
        if (fs.existsSync(from)) await copyDir(from, path.join(appRoot, dir));
      }
      for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'package.json']) {
        const from = path.join(extracted, file);
        if (fs.existsSync(from)) await fsp.copyFile(from, path.join(appRoot, file));
      }
      if (targetSha) writeSavedSha(targetSha);
      emit({ phase: 'restarting', percent: 100, currentSha: targetSha || lastState.latestSha, available: false, error: '' });
    } finally {
      await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Updating opens the browser on the newest build for this system: the user downloads it and installs it like any other program.
  async function install() {
    if (installing) return lastState;
    installing = true;
    const page = `https://github.com/${REPO}/releases/latest`;
    try {
      let target = page;
      try {
        const response = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Relay-Updater' },
          signal: AbortSignal.timeout(12000),
        });
        if (response.ok) target = pickAsset((await response.json())?.assets)?.browser_download_url ?? page;
      } catch { /* the release page still works */ }
      await openExternal?.(target);
      return emit({ phase: 'available', error: '', notice: target === page ? 'Opened the download page in your browser.' : 'The download started in your browser.' });
    } catch (error) {
      return emit({ phase: 'error', error: String(error?.message ?? error) });
    } finally {
      installing = false;
    }
  }

  return { check, install, getState: () => lastState };
}

function attachUpdater(contents, pagePath, { app, relaunchAndQuit }) {
  const pageUrl = pathToFileURL(pagePath).href;
  const trusted = ({ senderFrame }) => senderFrame?.parent === null && senderFrame.url === pageUrl;
  const updater = createUpdater({
    app,
    appRoot: app.getAppPath(),
    userData: app.getPath('userData'),
    onState: (state) => {
      if (!contents.isDestroyed()) contents.send('app:update', state);
    },
    relaunch: relaunchAndQuit,
    openExternal: (url) => require('electron').shell.openExternal(url),
  });

  contents.ipc.handle('app:update-check', (event, force) => {
    if (!trusted(event)) throw new Error('Invalid update check request.');
    return updater.check({ force: force === true });
  });
  contents.ipc.handle('app:update-install', (event) => {
    if (!trusted(event)) throw new Error('Invalid update install request.');
    return updater.install();
  });

  const initialTimer = setTimeout(() => { if (!contents.isDestroyed()) void updater.check(); }, INITIAL_DELAY_MS);
  const pollTimer = setInterval(() => { if (!contents.isDestroyed()) void updater.check(); }, CHECK_INTERVAL_MS);
  initialTimer.unref?.();
  pollTimer.unref?.();
  contents.once('destroyed', () => {
    clearTimeout(initialTimer);
    clearInterval(pollTimer);
  });
  return updater;
}

module.exports = { attachUpdater, createUpdater, summarizeCommits, pickAsset, REPO, BRANCH };
