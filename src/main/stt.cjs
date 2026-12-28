// Dictation routes recordings to local Whisper, a CLI harness, or Groq Whisper.
// Local Whisper downloads its program and model on first use and then works offline.
const { app } = require('electron');
const { pathToFileURL } = require('node:url');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const BIN_URL = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip';
const BIN_SIZE = 9168428;
// Linux has no ready-made program: the source of this release is built once with cmake and a C++ compiler.
const SOURCE_URL = 'https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.7.6.tar.gz';
// "small" is the smallest model that handles Polish well; the quantised file is 190 MB.
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin';
const MODEL_SIZE = 190085487;
const MAX_WAV = 40 * 1024 * 1024;

function attachStt(contents, pagePath, cliAgents, providers) {
  const pageUrl = pathToFileURL(pagePath).href;
  const root = () => path.join(app.getPath('userData'), 'whisper');
  const cli = () => process.platform === 'win32' ? path.join(root(), 'bin', 'Release', 'whisper-cli.exe') : path.join(root(), 'bin', 'whisper-cli');
  const model = () => path.join(root(), 'model.bin');
  const supported = (process.platform === 'win32' && process.arch === 'x64') || process.platform === 'linux';
  let installing = null;
  let running = null;
  let nativeRun = null;
  let claudeVoice = null;

  const allow = ({ senderFrame }) => {
    if (senderFrame?.parent !== null || senderFrame.url !== pageUrl) throw new Error('Invalid speech request.');
  };
  const installed = () => {
    try { return fsSync.statSync(cli()).isFile() && fsSync.statSync(model()).size === MODEL_SIZE; } catch { return false; }
  };
  const status = () => ({ supported, installed: installed(), installing: Boolean(installing) });
  const progress = (value) => { if (!contents.isDestroyed()) contents.send('stt:progress', value); };
  const partial = (text) => { if (!contents.isDestroyed()) contents.send('stt:partial', text); };

  async function download(url, file, expected, stage, from, span) {
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok || !response.body) throw new Error('Download failed (' + response.status + ').');
    let received = 0;
    let last = 0;
    const counter = new (require('node:stream').Transform)({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        const now = Date.now();
        if (now - last > 250) { last = now; progress({ stage, percent: Math.min(99, Math.round(from + span * received / expected)) }); }
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), counter, fsSync.createWriteStream(file));
    const size = (await fs.stat(file)).size;
    if (size !== expected) { await fs.rm(file, { force: true }); throw new Error('The download is incomplete or changed (' + size + ' bytes instead of ' + expected + ').'); }
  }

  function unzip(zip, destination) {
    return new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:RELAY_ZIP -DestinationPath $env:RELAY_DEST -Force'],
        { windowsHide: true, timeout: 120000, env: { ...process.env, RELAY_ZIP: zip, RELAY_DEST: destination } }, (error, _stdout, stderr) => error ? reject(new Error('Could not unpack the program: ' + (stderr || error.message).slice(0, 200))) : resolve());
    });
  }

  const run = (file, args, options = {}) => new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 1 << 24, ...options }, (error, _stdout, stderr) => error ? reject(new Error((stderr || error.message).slice(-300))) : resolve());
  });

  // Linux: download the source, build whisper-cli and put it (with its libraries) into the app's data folder.
  async function buildLinux(temp) {
    for (const tool of ['cmake', 'g++', 'make', 'tar']) {
      await run('which', [tool]).catch(() => { throw new Error('Dictation needs ' + tool + ' to build the speech program: sudo apt install build-essential cmake'); });
    }
    const archive = path.join(temp, 'source.tar.gz');
    const response = await fetch(SOURCE_URL, { redirect: 'follow' });
    if (!response.ok || !response.body) throw new Error('Download failed (' + response.status + ').');
    await pipeline(Readable.fromWeb(response.body), fsSync.createWriteStream(archive));
    await fs.mkdir(path.join(temp, 'src'), { recursive: true });
    await run('tar', ['-xzf', archive, '-C', path.join(temp, 'src'), '--strip-components=1']);
    progress({ stage: 'Building the speech program (a few minutes)…', percent: 3 });
    const build = path.join(temp, 'src', 'build');
    await run('cmake', ['-S', path.join(temp, 'src'), '-B', build, '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_EXAMPLES=ON'], { timeout: 120000 });
    await run('cmake', ['--build', build, '--target', 'whisper-cli', '-j', String(Math.max(1, os.cpus().length - 1))], { timeout: 1800000 });
    const bin = path.join(temp, 'bin');
    await fs.mkdir(bin, { recursive: true });
    await fs.copyFile(path.join(build, 'bin', 'whisper-cli'), path.join(bin, 'whisper-cli'));
    await fs.chmod(path.join(bin, 'whisper-cli'), 0o755);
  }

  async function install() {
    if (!supported) throw new Error('Dictation is available on Windows (64-bit) and Linux only.');
    if (installed()) return status();
    installing ??= (async () => {
      const temp = path.join(os.tmpdir(), 'relay-whisper-' + crypto.randomUUID());
      await fs.mkdir(temp, { recursive: true });
      try {
        progress({ stage: 'Downloading the speech program…', percent: 0 });
        if (process.platform === 'linux') await buildLinux(temp);
        else {
          const zip = path.join(temp, 'bin.zip');
          await download(BIN_URL, zip, BIN_SIZE, 'Downloading the speech program…', 0, 4);
          await unzip(zip, path.join(temp, 'bin'));
          if (!fsSync.existsSync(path.join(temp, 'bin', 'Release', 'whisper-cli.exe'))) throw new Error('The speech program is missing from the download.');
        }
        const modelFile = path.join(temp, 'model.bin');
        await download(MODEL_URL, modelFile, MODEL_SIZE, 'Downloading the speech model (190 MB)…', 4, 95);
        await fs.rm(root(), { recursive: true, force: true });
        await fs.mkdir(root(), { recursive: true });
        await fs.rename(path.join(temp, 'bin'), path.join(root(), 'bin'));
        await fs.rename(modelFile, model());
        progress({ stage: 'Ready', percent: 100 });
      } finally {
        fs.rm(temp, { recursive: true, force: true }).catch(() => {});
      }
    })().finally(() => { installing = null; });
    await installing;
    return status();
  }

  // Whisper writes marks such as [BLANK_AUDIO] or (music) for silence and noise; they are not words.
  const clean = (text) => text.replace(/\[(?:BLANK_AUDIO|MUZYKA|MUSIC|SILENCE)[^\]]*\]|\((?:music|muzyka|silence|cisza)[^)]*\)|\[[^\]]{0,30}\]/gi, ' ').replace(/\s+/g, ' ').trim();

  async function transcribe(bytes, language, engine) {
    if (nativeRun || running) throw new Error('Speech recognition is already running.');
    if (!ArrayBuffer.isView(bytes) && !(bytes instanceof ArrayBuffer)) throw new Error('The recording is not valid.');
    const data = Buffer.from(bytes);
    if (data.length < 1000 || data.length > MAX_WAV || data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WAVE') throw new Error('The recording is not valid.');
    const lang = typeof language === 'string' && /^(auto|[a-z]{2})$/.test(language) ? language : 'auto';
    if (['codex', 'antigravity', 'groq'].includes(engine?.provider)) {
      const controller = new AbortController();
      nativeRun = controller;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]);
        if (engine.provider === 'groq') return await providers.transcribeGroq(data, lang, signal);
        return await cliAgents.dictate(data, engine, lang, signal);
      } finally { nativeRun = null; }
    }
    if (!installed()) throw new Error('The speech recognition is not installed yet.');
    const base = path.join(os.tmpdir(), 'relay-dictation-' + crypto.randomUUID());
    await fs.writeFile(base + '.wav', data, { mode: 0o600 });
    try {
      await new Promise((resolve, reject) => {
        const child = spawn(cli(), ['-m', model(), '-f', base + '.wav', '-l', lang, '-t', String(Math.max(2, Math.min(8, os.cpus().length - 1))), '-nt', '-np', '-otxt', '-of', base],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        running = child;
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-400); });
        const timer = setTimeout(() => child.kill(), 180000);
        child.on('error', (error) => { clearTimeout(timer); reject(error); });
        child.on('close', (code, signal) => {
          clearTimeout(timer);
          if (signal) reject(new Error('Speech recognition was stopped.'));
          else if (code !== 0) reject(new Error('Speech recognition failed: ' + stderr.trim().split('\n').pop()));
          else resolve();
        });
      });
      const text = clean(await fs.readFile(base + '.txt', 'utf8').catch(() => ''));
      return { text };
    } finally {
      running = null;
      fs.rm(base + '.wav', { force: true }).catch(() => {});
      fs.rm(base + '.txt', { force: true }).catch(() => {});
    }
  }

  contents.ipc.handle('stt:status', (event) => { allow(event); return status(); });
  contents.ipc.handle('stt:install', async (event) => { allow(event); return install(); });
  contents.ipc.handle('stt:engine', (event, provider, model) => {
    allow(event);
    if (provider === 'groq') return providers.groqSpeechModel();
    return cliAgents.dictationModel(provider, typeof model === 'string' ? model : '');
  });
  contents.ipc.handle('stt:groq-key', (event, key) => {
    allow(event);
    return providers.configureGroqSpeech(key);
  });
  contents.ipc.handle('stt:claude-start', async (event, language) => {
    allow(event);
    if (nativeRun || running) throw new Error('Speech recognition is already running.');
    const controller = new AbortController();
    nativeRun = controller;
    const lang = typeof language === 'string' && /^[a-z]{2}$/.test(language) ? language : app.getLocale().split('-')[0];
    try { claudeVoice = await cliAgents.startDictation(lang, controller.signal, partial); }
    catch (error) { if (nativeRun === controller) nativeRun = null; throw error; }
  });
  contents.ipc.handle('stt:claude-stop', async (event) => {
    allow(event);
    partial('');
    if (!claudeVoice) return { text: '' };
    const controller = nativeRun;
    const voice = claudeVoice;
    claudeVoice = null;
    try { return await voice.finish(); }
    finally { if (nativeRun === controller) nativeRun = null; }
  });
  contents.ipc.handle('stt:transcribe', async (event, bytes, language, engine) => { allow(event); return transcribe(bytes, language, engine); });
  const cancel = () => {
    partial('');
    running?.kill();
    nativeRun?.abort();
    if (claudeVoice) {
      claudeVoice.close();
      claudeVoice = null;
      nativeRun = null;
    }
  };
  contents.ipc.handle('stt:cancel', (event) => { allow(event); cancel(); return true; });
  contents.once('destroyed', cancel);
  return { clean, status };
}

module.exports = { attachStt };
