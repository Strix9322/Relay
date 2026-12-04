// A VirtualBox virtual machine as an isolated place for the AI to work in: run commands, read and write files, move
// files in and out. Everything goes through VBoxManage (the VM's guest additions run the commands), so
// the machine needs no network and no SSH. The panel in the page uses the same functions for the user.
const { app, safeStorage, dialog, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { startDisplay, codesFor, scancodesForText, scancodesForCombo } = require('./vm-display.cjs');

const exitMarker = '__RELAY_EXIT:';
const maxOutput = 100000;
const downloadLimit = 50 * 1024 * 1024;
const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});
const shq = (text) => "'" + String(text).replace(/'/g, "'\\''") + "'";

function vboxPath() {
  if (process.env.RELAY_VBOXMANAGE) return process.env.RELAY_VBOXMANAGE;
  const candidates = [process.env.VBOX_MSI_INSTALL_PATH && path.join(process.env.VBOX_MSI_INSTALL_PATH, 'VBoxManage.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Oracle', 'VirtualBox', 'VBoxManage.exe'),
    '/usr/bin/VBoxManage', '/usr/local/bin/VBoxManage', '/Applications/VirtualBox.app/Contents/MacOS/VBoxManage'].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? 'VBoxManage';
}

// Runs VBoxManage. Resolves with the exit code and text; rejects only when it cannot start at all.
function vbox(args, { signal, timeout = 30000, onData } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { resolve({ code: null, stdout: '', stderr: 'Stopped.', aborted: true }); return; }
    const program = vboxPath();
    const child = /\.c?js$/.test(program) ? spawn(process.execPath, [program, ...args], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) : spawn(program, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let finished = false;
    const finish = (result) => { if (finished) return; finished = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(result); };
    const abort = () => { child.kill(); finish({ code: null, stdout, stderr: stderr || 'Stopped.', aborted: true }); };
    const timer = setTimeout(() => { child.kill(); finish({ code: null, stdout, stderr: stderr || 'Timed out.', timedOut: true }); }, timeout);
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk) => { stdout += chunk; if (stdout.length > maxOutput * 3) stdout = stdout.slice(-maxOutput * 2); onData?.(String(chunk)); });
    child.stderr.on('data', (chunk) => { stderr += chunk; if (stderr.length > 20000) stderr = stderr.slice(-10000); });
    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(new Error(error.code === 'ENOENT' ? 'VirtualBox was not found (VBoxManage is missing). Install VirtualBox first.' : error.message));
    });
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

const friendly = (text) => {
  const message = String(text ?? '');
  if (/VERR_AUTHENTICATION_FAILURE|not able to logon|logon/i.test(message)) return 'The guest rejected the user name or password.';
  if (/VBOX_E_INVALID_VM_STATE|not currently running|is not running/i.test(message)) return 'The virtual machine is not running.';
  if (/VBOX_E_OBJECT_NOT_FOUND|Could not find a registered machine/i.test(message)) return 'That virtual machine does not exist.';
  if (/already locked by a session/i.test(message)) return 'The machine is open in another VirtualBox session (a VirtualBox window or another Relay). Close that one first.';
  if (/VERR_GSTCTL|guest execution service|Guest Additions|not ready/i.test(message)) return 'The guest is not ready yet (Guest Additions are still starting).';
  return message.replace(/\s+/g, ' ').trim().slice(0, 400) || 'VirtualBox reported an error.';
};

function attachVm(contents, pagePath) {
  const pageUrl = pathToFileURL(pagePath).href;
  const configFile = () => path.join(app.getPath('userData'), 'vm.json');
  const defaults = { name: '', user: '', allowDownload: true, startMode: 'headless', saveOnExit: true };
  let config = { ...defaults };
  let password = '';
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    config = { ...defaults, ...Object.fromEntries(Object.keys(defaults).filter((key) => key in saved).map((key) => [key, saved[key]])) };
  } catch { /* first start: nothing saved */ }
  // The password is decrypted with the asynchronous API (the synchronous one is deprecated); everything that needs it waits for this.
  const passwordLoaded = (async () => {
    try {
      if (typeof saved?.passwordEnc === 'string' && saved.passwordEnc && await safeStorage.isAsyncEncryptionAvailable()) {
        const decrypted = await safeStorage.decryptStringAsync(Buffer.from(saved.passwordEnc, 'base64'));
        if (!password) password = decrypted.result;
      }
    } catch { /* an unreadable password only means it has to be entered again */ }
  })();

  async function saveConfig() {
    const data = { ...config };
    if (password && await safeStorage.isAsyncEncryptionAvailable()) data.passwordEnc = (await safeStorage.encryptStringAsync(password)).toString('base64');
    await fsp.writeFile(configFile(), JSON.stringify(data), { mode: 0o600 });
  }
  const publicConfig = () => ({ ...config, hasPassword: Boolean(password) });
  const configured = () => Boolean(config.name && config.user && password);
  const emit = (event) => { if (!contents.isDestroyed()) contents.send('vm:event', event); };

  async function withCredentials(work) {
    await passwordLoaded;
    if (!configured()) throw new Error('Choose a virtual machine and enter the guest user name and password in the VM panel first.');
    const file = path.join(os.tmpdir(), 'relay-vm-' + crypto.randomUUID());
    await fsp.writeFile(file, password, { mode: 0o600, flag: 'wx' });
    try { return await work(['--username', config.user, '--passwordfile', file]); } finally { fsp.unlink(file).catch(() => {}); }
  }

  // ----- Machine -----
  async function listVms() {
    const { stdout } = await vbox(['list', 'vms']);
    return [...stdout.matchAll(/^"(.+)" \{([0-9a-f-]+)\}/gim)].map((match) => match[1]);
  }
  async function info(name = config.name) {
    if (!name) return { state: 'none' };
    const { code, stdout, stderr } = await vbox(['showvminfo', name, '--machinereadable'], { timeout: 15000 });
    if (code !== 0) return { state: 'missing', error: friendly(stderr) };
    const read = (key) => new RegExp('^' + key + '="?([^"\\r\\n]*)"?', 'm').exec(stdout)?.[1];
    const mode = /^VideoMode="(\d+),(\d+),(\d+)"/m.exec(stdout);
    return { state: read('VMState') ?? 'unknown', os: read('ostype'), memory: Number(read('memory')) || undefined, cpus: Number(read('cpus')) || undefined, video: mode ? { w: Number(mode[1]), h: Number(mode[2]) } : undefined };
  }
  async function status() {
    let installed = true;
    let vms = [];
    try { vms = await listVms(); } catch { installed = false; }
    const machine = installed && config.name ? await info() : { state: installed ? 'none' : 'unavailable' };
    return { installed, vms, config: publicConfig(), configured: configured(), ...machine };
  }

  // Several tools may ask for the machine at the same moment (a start and a command, say); they all share one start, because
  // two VirtualBox starts of one machine lock each other and leave hung windows behind.
  let starting = null;
  function start(mode = config.startMode) {
    starting ??= startOnce(mode).finally(() => { starting = null; });
    return starting;
  }
  async function startOnce(mode) {
    const { state } = await info();
    if (state === 'running') return { started: false, state };
    // A machine with a saved state (or one that was killed while saving it) is started without a window: the VirtualBox window
    // can hang on a dialog that nobody sees, while a start without a window just reports the problem and is handled below.
    if (/saved/.test(state)) mode = 'headless';
    const { code, stderr } = await vbox(['startvm', config.name, '--type', mode === 'gui' ? 'gui' : 'headless'], { timeout: 60000 });
    if (code !== 0) {
      // Another start (or the machine finishing a save or a stop) holds the lock: that is not a failure, the machine is on its way.
      if (/already locked by a session/i.test(stderr)) { const now = await info(); if (!['poweroff', 'aborted', 'aborted-saved', 'saved'].includes(now.state)) return { started: false, state: now.state }; }
      // A saved state that is damaged (the machine was killed while saving it) can never be restored: drop it and boot normally.
      if (/VERR_SSM|saved state|SSM_/i.test(stderr) && /saved/.test(state)) {
        await vbox(['discardstate', config.name], { timeout: 30000 });
        const retry = await vbox(['startvm', config.name, '--type', mode === 'gui' ? 'gui' : 'headless'], { timeout: 60000 });
        if (retry.code !== 0) throw new Error(friendly(retry.stderr));
        return { started: true, discardedState: true };
      }
      throw new Error(friendly(stderr));
    }
    return { started: true };
  }
  async function stop(force = false) {
    closeDisplay();
    const { code, stderr } = await vbox(['controlvm', config.name, force ? 'poweroff' : 'acpipowerbutton'], { timeout: 30000 });
    if (code !== 0) throw new Error(friendly(stderr));
    return { stopping: true };
  }

  // Waits until the guest answers commands: the machine boots, the guest additions start, the login works.
  async function waitReady(signal, timeoutMs = 150000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const result = await withCredentials((auth) => vbox(['guestcontrol', config.name, 'run', '--exe', '/bin/true', ...auth, '--timeout', '8000'], { signal, timeout: 15000 }));
      if (result.code === 0) return;
      const text = result.stderr + result.stdout;
      if (/VERR_AUTHENTICATION_FAILURE|not able to logon/i.test(text)) throw new Error(friendly(text));
      if (/VBOX_E_INVALID_VM_STATE|not currently running/i.test(text)) throw new Error('The virtual machine is not running.');
      if (Date.now() > until) throw new Error('The virtual machine did not become ready in time: ' + friendly(text));
      await sleep(2500, signal);
    }
  }
  // Makes sure the VM is up. `allowStart` false turns "powered off" into an error instead of booting it.
  async function ensureReady({ signal, allowStart = true } = {}) {
    const { state } = await info();
    if (state !== 'running') {
      if (!allowStart) throw new Error('The virtual machine is powered off. Start it from the VM panel first.');
      emit({ kind: 'note', text: 'Starting the virtual machine…' });
      await start();
    }
    await waitReady(signal);
  }

  // ----- Commands and files in the guest -----
  // VBoxManage needs absolute paths in the guest, so ~ and relative paths are resolved against the login home.
  let homeOf = new Map();
  async function home(signal) {
    if (!homeOf.has(config.name)) {
      const result = await run('printf %s "$HOME"', { signal, timeoutSeconds: 20, source: 'panel-quiet' });
      const value = result.output.trim();
      if (result.exit_code !== 0 || !value.startsWith('/')) throw new Error('Could not find the home folder in the virtual machine.');
      homeOf.set(config.name, value);
    }
    return homeOf.get(config.name);
  }
  async function absolute(file, signal) {
    const value = String(file ?? '').trim() || '~';
    if (value.startsWith('/')) return path.posix.normalize(value);
    const base = await home(signal);
    return path.posix.normalize(value === '~' ? base : value.startsWith('~/') ? base + '/' + value.slice(2) : base + '/' + value);
  }
  async function run(command, { cwd, timeoutSeconds = 120, signal, onChunk, source = 'ai' } = {}) {
    if (typeof command !== 'string' || !command.trim() || command.length > 8000 || command.includes('\0')) throw new Error('Enter a command up to 8000 characters.');
    const seconds = Math.min(Math.max(Number(timeoutSeconds) || 120, 5), 900);
    const prefix = cwd ? `cd ${shq(cwd.startsWith('~') ? (await home(signal)) + cwd.slice(1) : cwd)} 2>&1 || { printf '\\n${exitMarker}%s\\n' 1; exit 1; }\n` : '';
    const script = `${prefix}( ${command}\n) 2>&1\nprintf '\\n${exitMarker}%s\\n' "$?"\n`;
    const id = crypto.randomUUID();
    const quiet = source.endsWith('-quiet');
    if (!quiet) emit({ kind: 'start', id, source, command });
    let output = '';
    // The page gets the output as it arrives, minus the end marker: the last few characters are held back until
    // it is clear they are not the start of that marker.
    let sent = 0;
    const flush = (final) => {
      if (quiet) return;
      const marker = output.indexOf('\n' + exitMarker);
      const limit = marker >= 0 ? marker : final ? output.length : Math.max(sent, output.length - exitMarker.length - 8);
      if (limit > sent) { emit({ kind: 'chunk', id, text: output.slice(sent, limit) }); sent = limit; }
    };
    let result;
    try {
      result = await withCredentials((auth) => vbox(['guestcontrol', config.name, 'run', '--exe', '/bin/bash', ...auth, '--wait-stdout', '--wait-stderr',
        '--timeout', String(seconds * 1000), '--', '-lc', script], {
        signal, timeout: seconds * 1000 + 15000,
        onData: (chunk) => { output += chunk; onChunk?.(chunk); flush(false); },
      }));
    } catch (error) {
      if (!quiet) emit({ kind: 'end', id, exit: null, error: friendly(error.message) });
      throw error;
    }
    const text = result.stdout || output;
    output = text;
    flush(true);
    const match = new RegExp('\\n?' + exitMarker + '(\\d+)\\s*$').exec(text);
    let body = match ? text.slice(0, match.index) : text;
    if (!match && result.code !== 0 && !result.stdout) {
      const message = friendly(result.stderr || 'The command did not run.');
      if (!quiet) emit({ kind: 'end', id, exit: null, error: message });
      throw new Error(message);
    }
    const truncated = body.length > maxOutput;
    if (truncated) body = '…' + body.slice(-maxOutput);
    const exit = match ? Number(match[1]) : null;
    if (!quiet) emit({ kind: 'end', id, exit, timedOut: result.timedOut || (!match ? true : undefined) });
    return { exit_code: exit, output: body, ...(truncated && { truncated: true }), ...(exit === null && { note: result.aborted ? 'Stopped.' : 'The command did not finish within the time limit.' }) };
  }

  async function listDir(dir = '~', signal) {
    const target = shq(await absolute(dir, signal));
    const result = await run(`cd -- ${target} && pwd && ls -la --time-style=long-iso --group-directories-first`, { signal, timeoutSeconds: 20, source: 'panel-quiet' });
    if (result.exit_code !== 0) throw new Error(result.output.trim().slice(0, 300) || 'Cannot open that folder.');
    const [pwd, ...lines] = result.output.split('\n');
    const entries = [];
    for (const line of lines) {
      const match = /^([-dlcbps])[rwxsStT-]{9}\S*\s+\d+\s+(\S+)\s+(\S+)\s+(\d+)\s+(\d{4}-\d\d-\d\d \d\d:\d\d)\s+(.+)$/.exec(line);
      if (!match) continue;
      const name = match[6].replace(/ -> .*$/, '');
      if (name === '.' || name === '..') continue;
      entries.push({ name, type: match[1] === 'd' ? 'dir' : match[1] === 'l' ? 'link' : 'file', size: Number(match[4]), modified: match[5] });
    }
    return { path: pwd.trim(), entries };
  }

  async function readFile(file, { maxBytes = 100000, signal } = {}) {
    const limit = Math.min(Math.max(Math.floor(Number(maxBytes)) || 100000, 1000), 400000);
    const result = await run(`f=${shq(await absolute(file, signal))}; if [ -d "$f" ]; then echo "__DIR__"; elif [ -f "$f" ]; then stat -c '%s' -- "$f"; head -c ${limit} -- "$f"; else echo "__MISSING__"; fi`, { signal, timeoutSeconds: 30, source: 'panel-quiet' });
    const text = result.output;
    if (text.startsWith('__DIR__')) return { error: 'That is a folder. Use vm_list to see its contents.' };
    if (text.startsWith('__MISSING__')) return { error: 'No such file in the virtual machine.' };
    const newline = text.indexOf('\n');
    const size = Number(text.slice(0, newline));
    const content = text.slice(newline + 1);
    if (content.includes('\u0000')) return { error: 'This looks like a binary file; it cannot be shown as text.', size };
    return { path: file, size, content, ...(size > limit && { truncated: true, note: `Only the first ${limit} bytes are shown.` }) };
  }

  async function guestSize(file, signal) {
    const result = await run(`du -sb -- ${shq(file)} 2>/dev/null | cut -f1`, { signal, timeoutSeconds: 30, source: 'panel-quiet' });
    const size = Number(result.output.trim());
    return Number.isFinite(size) && result.output.trim() ? size : null;
  }

  async function writeFile(file, content, signal) {
    if (typeof file !== 'string' || !file.trim() || file.length > 1000) throw new Error('Give the path of the file in the virtual machine.');
    if (typeof content !== 'string' || content.length > 1024 * 1024) throw new Error('Content must be text up to 1 MB.');
    file = await absolute(file, signal);
    const directory = path.posix.dirname(file);
    const base = path.posix.basename(file);
    const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'relay-vm-file-'));
    try {
      await fsp.writeFile(path.join(temp, base), content, 'utf8');
      const made = await run(`mkdir -p -- ${shq(directory)}`, { signal, timeoutSeconds: 20, source: 'panel-quiet' });
      if (made.exit_code !== 0) throw new Error(made.output.trim() || 'Cannot create the folder.');
      const result = await withCredentials((auth) => vbox(['guestcontrol', config.name, 'copyto', ...auth, '--target-directory', directory, path.join(temp, base)], { signal, timeout: 60000 }));
      if (result.code !== 0) throw new Error(friendly(result.stderr || result.stdout));
      return { written: file, bytes: Buffer.byteLength(content) };
    } finally { await fsp.rm(temp, { recursive: true, force: true }).catch(() => {}); }
  }

  async function upload(hostPath, guestDir, signal) {
    const stat = await fsp.stat(hostPath);
    guestDir = await absolute(guestDir, signal);
    const made = await run(`mkdir -p -- ${shq(guestDir)}`, { signal, timeoutSeconds: 20, source: 'panel-quiet' });
    if (made.exit_code !== 0) throw new Error(made.output.trim() || 'Cannot create the folder.');
    const args = ['guestcontrol', config.name, 'copyto', '--target-directory', guestDir, ...(stat.isDirectory() ? ['--recursive'] : []), hostPath];
    const result = await withCredentials((auth) => vbox([args[0], args[1], args[2], ...auth, ...args.slice(3)], { signal, timeout: 15 * 60000 }));
    if (result.code !== 0) throw new Error(friendly(result.stderr || result.stdout));
    return { uploaded: path.basename(hostPath), to: guestDir };
  }

  // Copies a file or folder out of the guest into hostDir (never over something that is already there).
  async function download(guestPath, hostDir, signal) {
    guestPath = await absolute(guestPath, signal);
    const size = await guestSize(guestPath, signal);
    if (size === null) throw new Error('No such file or folder in the virtual machine.');
    if (size > downloadLimit) throw new Error(`That is ${Math.round(size / 1048576)} MB; downloads are limited to ${downloadLimit / 1048576} MB.`);
    await fsp.mkdir(hostDir, { recursive: true });
    const stage = await fsp.mkdtemp(path.join(hostDir, '.relay-vm-'));
    try {
      const result = await withCredentials((auth) => vbox(['guestcontrol', config.name, 'copyfrom', ...auth, '--recursive', '--target-directory', stage, guestPath], { signal, timeout: 10 * 60000 }));
      if (result.code !== 0) throw new Error(friendly(result.stderr || result.stdout));
      const saved = [];
      for (const entry of await fsp.readdir(stage)) {
        let name = entry;
        for (let index = 1; fs.existsSync(path.join(hostDir, name)); index++) {
          const parsed = path.parse(entry);
          name = `${parsed.name} (${index})${parsed.ext}`;
        }
        await fsp.rename(path.join(stage, entry), path.join(hostDir, name));
        saved.push(name);
      }
      return { saved, to: hostDir, bytes: size };
    } finally { await fsp.rm(stage, { recursive: true, force: true }).catch(() => {}); }
  }


  // ----- The screen -----
  async function screenshot() {
    const file = path.join(os.tmpdir(), 'relay-vm-screen-' + crypto.randomUUID() + '.png');
    try {
      const { code, stderr } = await vbox(['controlvm', config.name, 'screenshotpng', file], { timeout: 10000 });
      if (code !== 0) throw new Error(friendly(stderr));
      return { data: (await fsp.readFile(file)).toString('base64'), mime: 'image/png' };
    } finally { fsp.unlink(file).catch(() => {}); }
  }
  const scancodes = { enter: '1c 9c', escape: '01 81', tab: '0f 8f', backspace: '0e 8e', up: 'e0 48 e0 c8', down: 'e0 50 e0 d0', left: 'e0 4b e0 cb', right: 'e0 4d e0 cd',
    'ctrl-alt-del': '1d 38 e0 53 e0 d3 b8 9d', 'ctrl-c': '1d 2e ae 9d', 'ctrl-alt-t': '1d 38 14 94 b8 9d' };
  async function typeText(text) {
    if (typeof text !== 'string' || !text || text.length > 2000) throw new Error('Type up to 2000 characters.');
    const { code, stderr } = await vbox(['controlvm', config.name, 'keyboardputstring', text], { timeout: 15000 });
    if (code !== 0) throw new Error(friendly(stderr));
  }
  async function pressKey(key) {
    const codes = scancodes[String(key)];
    if (!codes) throw new Error('Unknown key.');
    const { code, stderr } = await vbox(['controlvm', config.name, 'keyboardputscancode', ...codes.split(' ')], { timeout: 10000 });
    if (code !== 0) throw new Error(friendly(stderr));
  }


  // ----- The live screen, mouse and keyboard (Windows: a COM helper; elsewhere screenshots only) -----
  let display = null;
  let displayStarting = null;
  let displayIdle = 0;
  let stream = null;
  const lastSize = { w: 1280, h: 800 };
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  function closeDisplay() {
    if (stream) { stream.stop = true; stream = null; }
    clearTimeout(displayIdle);
    display?.close();
    display = null;
  }
  async function getDisplay() {
    if (display?.alive) return display;
    displayStarting ??= startDisplay(config.name, app.getPath('userData')).then((value) => { display = value; return value; }).finally(() => { displayStarting = null; });
    return displayStarting;
  }
  // The AI keeps the helper for a minute after its last action, so a series of clicks and keys stays fast.
  function touchDisplay() {
    clearTimeout(displayIdle);
    displayIdle = setTimeout(() => { if (!stream) { display?.close(); display = null; } }, 60000);
    displayIdle.unref?.();
  }
  async function videoSize() {
    const { video } = await info();
    if (video) Object.assign(lastSize, video);
    return { ...lastSize };
  }

  // Frames go to the page as fast as the helper makes them; an unchanged screen is not sent again.
  async function screenStart() {
    if (stream) return { interactive: stream.interactive, absolute: stream.absolute };
    const current = { stop: false, interactive: false, absolute: false, last: '', unchanged: 0, error: undefined };
    stream = current;
    let helper = null;
    try { helper = await getDisplay(); current.interactive = true; current.absolute = helper.absolute; } catch (error) { current.error = error.message; }
    let sizeAt = 0;
    const queue = [];
    (async () => {
      while (!current.stop && !contents.isDestroyed()) {
        try {
          if (Date.now() - sizeAt > 2500) {
            const machine = await info();
            sizeAt = Date.now();
            if (machine.state !== 'running') {
              if (current.last !== 'off') { current.last = 'off'; contents.send('vm:frame', { off: true }); }
              await sleep(1000);
              continue;
            }
            if (machine.video) Object.assign(lastSize, machine.video);
          }
          if (current.interactive && !helper?.alive) { try { helper = await getDisplay(); } catch { helper = null; } }
          let frame;
          if (helper?.alive) {
            // Two requests are always in flight, so the helper never waits for the answer to the last one before the next.
            while (queue.length < 2) queue.push(helper.frame(lastSize.w, lastSize.h));
            frame = await queue.shift();
          } else {
            queue.length = 0;
            const shot = await screenshot();
            frame = shot.data === current.last ? { unchanged: true } : { bytes: Buffer.from(shot.data, 'base64'), w: lastSize.w, h: lastSize.h, mime: 'image/png', key: shot.data };
            await sleep(400);
          }
          if (frame.unchanged) current.unchanged += 1;
          else {
            current.last = frame.key ?? 'frame';
            current.unchanged = 0;
            contents.send('vm:frame', { bytes: frame.bytes, w: frame.w, h: frame.h, mime: frame.mime ?? 'image/jpeg' });
          }
        } catch { queue.length = 0; await sleep(700); }
        if (current.unchanged > 4) await sleep(50);
      }
    })();
    return { interactive: current.interactive, absolute: current.absolute, error: current.error };
  }
  function screenStop() {
    if (stream) { stream.stop = true; stream = null; }
    touchDisplay();
  }
  async function liveDisplay() {
    const helper = await getDisplay();
    touchDisplay();
    return helper;
  }
  async function typeLive(text) {
    if (typeof text !== 'string' || !text || text.length > 4000) throw new Error('Type up to 4000 characters.');
    let helper;
    try { helper = await liveDisplay(); } catch { await typeText(text); return { typed: text.length }; }
    const { steps, skipped } = scancodesForText(text);
    // One key at a time with a short pause, so the tiny keyboard buffer of the guest is never overrun (a burst of keys
    // made it drop letters and leave keys stuck).
    for (const step of steps) { helper.keys(step); await sleep(7); }
    return { typed: text.length - skipped, ...(skipped && { skipped_characters: skipped, note: 'Characters without a key on a US keyboard (such as accented letters) were skipped.' }) };
  }
  async function sendCombo(keys) {
    const helper = await liveDisplay();
    helper.keys(scancodesForCombo(keys));
    return { pressed: String(keys) };
  }
  async function pointerTarget(x, y) {
    const helper = await liveDisplay();
    if (!helper.absolute) throw new Error('The mouse is not available in the machine yet (the guest additions are not running).');
    const size = await videoSize();
    return { helper, px: clamp(Math.round(Number(x)) + 1, 1, size.w), py: clamp(Math.round(Number(y)) + 1, 1, size.h) };
  }
  async function click(x, y, { button = 'left', double = false } = {}) {
    const { helper, px, py } = await pointerTarget(x, y);
    const mask = { left: 1, right: 2, middle: 4 }[button] ?? 1;
    helper.mouse(px, py, 0, 0);
    await sleep(40);
    for (let count = 0; count < (double ? 2 : 1); count++) {
      helper.mouse(px, py, 0, mask);
      await sleep(45);
      helper.mouse(px, py, 0, 0);
      await sleep(70);
    }
    return { clicked: { x: Math.round(Number(x)), y: Math.round(Number(y)), button, double } };
  }
  const buttonMask = (button) => ({ left: 1, right: 2, middle: 4 }[button] ?? 1);
  // The mouse only moves, e.g. to open a menu that appears on hover or to put the pointer where a drag will start.
  async function moveTo(x, y) {
    const { helper, px, py } = await pointerTarget(x, y);
    helper.mouse(px, py, 0, 0);
    pointer = { px, py, mask: 0 };
    return { moved: { x: Math.round(Number(x)), y: Math.round(Number(y)) } };
  }
  // Press at one point, move in small steps with the button held (so the guest sees a real drag) and release at the other.
  async function drag(x1, y1, x2, y2, { button = 'left', steps = 14 } = {}) {
    const from = await pointerTarget(x1, y1);
    const to = await pointerTarget(x2, y2);
    const { helper } = from;
    const mask = buttonMask(button);
    const count = clamp(Math.round(Number(steps) || 14), 2, 60);
    helper.mouse(from.px, from.py, 0, 0);
    await sleep(60);
    helper.mouse(from.px, from.py, 0, mask);
    await sleep(90);
    try {
      for (let index = 1; index <= count; index++) {
        helper.mouse(Math.round(from.px + (to.px - from.px) * index / count), Math.round(from.py + (to.py - from.py) * index / count), 0, mask);
        await sleep(18);
      }
      await sleep(80);
    } finally {
      helper.mouse(to.px, to.py, 0, 0);
    }
    pointer = { px: to.px, py: to.py, mask: 0 };
    return { dragged: { from: { x: Math.round(Number(x1)), y: Math.round(Number(y1)) }, to: { x: Math.round(Number(x2)), y: Math.round(Number(y2)) }, button } };
  }
  // Holds a button down or lets it go at the current (or the given) point, for drags that need other steps in between.
  let pointer = null;
  async function mouseButton(action, { x, y, button = 'left' } = {}) {
    const hasPoint = x !== undefined && y !== undefined && x !== null && y !== null;
    if (!hasPoint && !pointer) throw new Error('Give x and y, or move the mouse first.');
    const { helper, px, py } = hasPoint ? await pointerTarget(x, y) : { ...(await pointerTarget(0, 0)), ...pointer };
    const mask = action === 'down' ? buttonMask(button) : 0;
    helper.mouse(px, py, 0, mask);
    pointer = { px, py, mask };
    return { button: action === 'down' ? 'pressed' : 'released', at: { x: px - 1, y: py - 1 } };
  }
  async function scrollAt(x, y, amount) {
    const { helper, px, py } = await pointerTarget(x, y);
    const steps = clamp(Math.round(Number(amount) || 0), -30, 30);
    helper.mouse(px, py, 0, 0);
    for (let index = 0; index < Math.abs(steps); index++) { helper.mouse(px, py, Math.sign(steps), 0); await sleep(25); }
    return { scrolled: steps };
  }
  async function screenImage() {
    const size = await videoSize();
    try {
      const helper = await liveDisplay();
      const frame = await helper.frame(size.w, size.h, true);
      return { image: frame.bytes.toString('base64'), image_mime: 'image/jpeg', width: size.w, height: size.h };
    } catch {
      const shot = await screenshot();
      return { image: shot.data, image_mime: 'image/png', width: size.w, height: size.h };
    }
  }
  // The guest follows the size of the panel, so the screen fills the tab instead of being a small picture.
  async function resizeGuest(width, height) {
    const w = clamp(Math.round(Number(width) / 2) * 2, 640, 3840);
    const h = clamp(Math.round(Number(height) / 2) * 2, 480, 2160);
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;
    await vbox(['controlvm', config.name, 'setvideomodehint', String(w), String(h), '32'], { timeout: 8000 });
  }
  async function ensureRunning({ allowStart = true, signal } = {}) {
    let { state } = await info();
    if (state === 'running') return;
    if (!allowStart) throw new Error('The virtual machine is powered off. Start it from the VM panel first.');
    await start('headless');
    // Restoring a saved state can take a minute or two; a machine that is still off after a while did not start.
    for (let wait = 0; wait < 360 && state !== 'running'; wait++) {
      signal?.throwIfAborted();
      await sleep(500, signal);
      state = (await info()).state;
      if (wait > 30 && ['poweroff', 'aborted', 'aborted-saved', 'saved'].includes(state)) throw new Error('The machine did not start.');
    }
    await sleep(4000, signal);
  }
  // Called when Relay quits: the machine's state is saved (like closing its window and choosing "save the state").
  async function shutdown() {
    closeDisplay();
    if (!config.name || !config.saveOnExit) return;
    try {
      if ((await info()).state !== 'running') return;
      emit({ kind: 'note', text: 'Saving the state of the virtual machine…' });
      await vbox(['controlvm', config.name, 'savestate'], { timeout: 120000 });
    } catch { /* quitting must not fail because of the machine */ }
  }

  // The machine's own power, for the AI in Auto mode (and Review, with approval): start, shut down, restart, save the state.
  async function power(action, { signal } = {}) {
    const waitFor = async (wanted, ms) => {
      let current = (await info()).state;
      for (let waited = 0; waited < ms && !wanted.includes(current); waited += 1000) { signal?.throwIfAborted(); await sleep(1000, signal); current = (await info()).state; }
      return current;
    };
    const before = (await info()).state;
    if (action === 'start') {
      if (before === 'running') return { state: 'running', note: 'The machine was already running.' };
      await ensureRunning({ signal });
      return { state: 'running' };
    }
    if (action === 'restart') {
      if (before === 'running') {
        await stop(false);
        if (await waitFor(['poweroff'], 90000) !== 'poweroff') { await stop(true); await waitFor(['poweroff'], 20000); }
      }
      await ensureRunning({ signal });
      return { state: 'running', restarted: true };
    }
    if (before !== 'running') return { state: before, note: 'The machine is not running.' };
    if (action === 'save') {
      closeDisplay();
      const { code, stderr } = await vbox(['controlvm', config.name, 'savestate'], { timeout: 120000 });
      if (code !== 0) throw new Error(friendly(stderr));
      return { state: await waitFor(['saved', 'poweroff'], 30000), note: 'The state is saved; start the machine to continue where it was.' };
    }
    if (action === 'force_off') {
      await stop(true);
      return { state: await waitFor(['poweroff'], 20000) };
    }
    await stop(false);
    const after = await waitFor(['poweroff'], 60000);
    return after === 'poweroff' ? { state: after } : { state: after, note: 'Shutdown was requested, the system is still closing. Use force_off to cut the power.' };
  }

  // ----- The page (VM panel) -----
  const trusted = (event) => event.senderFrame?.parent === null && event.senderFrame.url === pageUrl;
  const handle = (channel, work) => contents.ipc.handle('vm:' + channel, async (event, ...args) => {
    if (!trusted(event)) throw new Error('Invalid request.');
    return work(...args);
  });
  const text = (value, limit = 500) => typeof value === 'string' ? value.slice(0, limit) : '';
  handle('status', async () => { await passwordLoaded; return status(); });
  handle('config', async (next) => {
    if (!next || typeof next !== 'object') throw new Error('Invalid settings.');
    await passwordLoaded;
    if (typeof next.name === 'string') config.name = text(next.name, 200);
    if (typeof next.user === 'string') config.user = text(next.user, 100);
    if (typeof next.password === 'string' && next.password) {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable on this computer.');
      password = text(next.password, 200);
    }
    if (typeof next.allowDownload === 'boolean') config.allowDownload = next.allowDownload;
    if (['headless', 'gui'].includes(next.startMode)) config.startMode = next.startMode;
    if (typeof next.saveOnExit === 'boolean') config.saveOnExit = next.saveOnExit;
    await saveConfig();
    return publicConfig();
  });
  handle('start', (mode) => start(['headless', 'gui'].includes(mode) ? mode : config.startMode));
  // The power button: ask the system to shut down; a guest that ignores the request (many desktops do) is switched off after a short wait.
  handle('stop', async (force) => {
    if (force === true) return stop(true);
    await stop(false);
    for (let waited = 0; waited < 15000; waited += 1000) {
      await sleep(1000);
      if ((await info()).state !== 'running') return { stopping: true };
    }
    await stop(true);
    return { stopping: true, forced: true };
  });
  handle('run', async (command, cwd) => run(text(command, 8000), { cwd: text(cwd, 500) || undefined, source: 'user', timeoutSeconds: 300 }));
  handle('ready', async () => { await ensureReady({ allowStart: false }); return true; });
  handle('list', (dir) => listDir(text(dir, 500) || '~'));
  handle('read', (file) => readFile(text(file, 500)));
  handle('screenshot', () => screenshot());
  // Pointer and keys arrive often, so they are plain messages without an answer.
  contents.ipc.on('vm:pointer', (event, message) => {
    if (!trusted(event) || !display?.alive || !message || typeof message !== 'object') return;
    const x = clamp(Math.round(Number(message.x)) + 1, 1, lastSize.w);
    const y = clamp(Math.round(Number(message.y)) + 1, 1, lastSize.h);
    if (![x, y].every(Number.isFinite)) return;
    display.mouse(x, y, clamp(Math.round(Number(message.dz) || 0), -4, 4), (Number(message.buttons) || 0) & 7);
  });
  contents.ipc.on('vm:input-key', (event, message) => {
    if (!trusted(event) || !display?.alive || typeof message?.code !== 'string') return;
    display.keys(codesFor(message.code, message.down === true));
  });
  handle('screen-start', () => screenStart());
  handle('screen-stop', () => { screenStop(); });
  handle('combo', (keys) => sendCombo(text(keys, 80)));
  handle('paste', (value) => typeLive(text(value, 4000)));
  handle('resize', (width, height) => resizeGuest(width, height));
  handle('type', (value) => typeText(value));
  handle('key', (key) => pressKey(key));
  handle('upload', async (guestDir) => {
    const window = BrowserWindow.fromWebContents(contents);
    const picked = await dialog.showOpenDialog(window, { title: 'Send to the virtual machine', properties: ['openFile', 'openDirectory', 'multiSelections'] });
    if (picked.canceled || !picked.filePaths.length) return { cancelled: true };
    const done = [];
    for (const file of picked.filePaths.slice(0, 20)) done.push(await upload(file, text(guestDir, 500) || '~/relay-uploads'));
    return { uploaded: done.map((item) => item.uploaded), to: done[0]?.to };
  });
  handle('download', async (guestPath) => {
    const window = BrowserWindow.fromWebContents(contents);
    const picked = await dialog.showOpenDialog(window, { title: 'Save from the virtual machine into…', properties: ['openDirectory', 'createDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return { cancelled: true };
    return download(text(guestPath, 500), picked.filePaths[0]);
  });

  return {
    configured, available: () => Boolean(config.name), ensureRunning, screenImage, typeLive, sendCombo, click, moveTo, drag, mouseButton, scrollAt, power, shutdown, status, ensureReady, run, listDir, readFile, writeFile, upload, download, info, start, config: () => ({ ...config }), emit,
  };
}

module.exports = { attachVm, vbox, shq, friendly };
