// Import sign-in cookies from browsers installed on this computer into Relay's browser session.
// Everything happens in the main process: cookie values never reach the page or the AI.
// Chromium browsers (Chrome, Edge, Brave, Vivaldi) on Windows: values are AES-GCM encrypted with a key that
// Windows protects for the current user (DPAPI). Newer Chrome builds add "app-bound" encryption (v20), which only
// Chrome itself can open; those cookies are reported as skipped, not worked around. Firefox stores them as plain text.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');

const windows = process.platform === 'win32';
const chromiumBrowsers = windows ? [
  ['Chrome', path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'User Data')],
  ['Edge', path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Edge', 'User Data')],
  ['Brave', path.join(process.env.LOCALAPPDATA ?? '', 'BraveSoftware', 'Brave-Browser', 'User Data')],
  ['Vivaldi', path.join(process.env.LOCALAPPDATA ?? '', 'Vivaldi', 'User Data')],
] : process.platform === 'linux' ? [
  ['Chrome', path.join(os.homedir(), '.config', 'google-chrome')],
  ['Chromium', path.join(os.homedir(), '.config', 'chromium')],
  ['Edge', path.join(os.homedir(), '.config', 'microsoft-edge')],
  ['Brave', path.join(os.homedir(), '.config', 'BraveSoftware', 'Brave-Browser')],
  ['Vivaldi', path.join(os.homedir(), '.config', 'vivaldi')],
] : [];
const firefoxRoot = process.platform === 'win32' ? path.join(process.env.APPDATA ?? '', 'Mozilla', 'Firefox')
  : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'Firefox') : path.join(os.homedir(), '.mozilla', 'firefox');

const exists = (file) => { try { return fs.existsSync(file); } catch { return false; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function chromiumCookieFile(profileDir) {
  for (const candidate of [path.join(profileDir, 'Network', 'Cookies'), path.join(profileDir, 'Cookies')]) if (exists(candidate)) return candidate;
  return null;
}

// Chrome, Edge, Brave and Vivaldi keep their cookie file open while they run, so it cannot be read then.
function isLocked(file) {
  try { fs.closeSync(fs.openSync(file, 'r')); return false; }
  catch (error) { return ['EBUSY', 'EPERM', 'EACCES'].includes(error.code); }
}

const processNames = { Chrome: 'chrome', Edge: 'msedge', Brave: 'brave', Vivaldi: 'vivaldi' };
// Linux process names (pkill matches the executable name exactly) and the keyring entry each browser keeps its key in.
const linuxProcessNames = { Chrome: 'chrome', Chromium: 'chromium', Edge: 'msedge', Brave: 'brave', Vivaldi: 'vivaldi-bin' };
const linuxKeyringApps = { Chrome: 'chrome', Chromium: 'chromium', Edge: 'chrome', Brave: 'brave', Vivaldi: 'chrome' };
const run = (file, args, timeout = 15000) => new Promise((resolve) => execFile(file, args, { windowsHide: true, timeout }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? '') })));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Closes a running Chromium browser so that its cookie file can be read: first politely (like clicking the X on
// every window), then by force if it does not let go. Returns the program path so it can be started again.
async function closeBrowser(source, { locked = isLocked, exec = run, wait = sleep, platform = process.platform } = {}) {
  if (platform === 'linux') {
    const name = linuxProcessNames[source.browser];
    if (!name) throw new Error(`${source.browser} cannot be closed by Relay. Close it yourself and try again.`);
    const found = await exec('pgrep', ['-xo', name]);
    const pid = found.stdout.trim().split('\n')[0];
    let program = '';
    if (pid) { try { program = fs.readlinkSync(`/proc/${pid}/exe`); } catch { /* it cannot be started again, the user opens it */ } }
    await exec('pkill', ['-x', name]);
    for (let attempt = 0; attempt < 16 && locked(source.cookies); attempt++) await wait(500);
    if (locked(source.cookies)) {
      await exec('pkill', ['-9', '-x', name]);
      for (let attempt = 0; attempt < 10 && locked(source.cookies); attempt++) await wait(500);
    }
    if (locked(source.cookies)) throw new Error(`${source.browser} could not be closed. Close it yourself and try again.`);
    return program;
  }
  const name = processNames[source.browser];
  if (platform !== 'win32' || !name) throw new Error(`${source.browser} cannot be closed by Relay. Close it yourself and try again.`);
  const found = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `(Get-Process -Name ${name} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -Unique) -join '|'`]);
  const program = found.stdout.trim().split('|')[0] ?? '';
  await exec('taskkill', ['/IM', name + '.exe']);
  for (let attempt = 0; attempt < 16 && locked(source.cookies); attempt++) await wait(500);
  if (locked(source.cookies)) {
    await exec('taskkill', ['/F', '/T', '/IM', name + '.exe']);
    for (let attempt = 0; attempt < 10 && locked(source.cookies); attempt++) await wait(500);
  }
  if (locked(source.cookies)) throw new Error(`${source.browser} could not be closed. Close it yourself and try again.`);
  return program;
}

function reopenBrowser(program) {
  if (!program) return;
  try { spawn(program, ['--restore-last-session'], { detached: true, stdio: 'ignore', windowsHide: false }).on('error', () => {}).unref(); }
  catch { /* the user can open it again */ }
}

function listSources() {
  const sources = [];
  for (const [browser, root] of chromiumBrowsers) {
    if (!exists(root)) continue;
    const state = readJson(path.join(root, 'Local State'));
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !(entry.name === 'Default' || /^Profile \d+$/.test(entry.name))) continue;
      const dir = path.join(root, entry.name);
      const cookies = chromiumCookieFile(dir);
      if (!cookies) continue;
      const name = state?.profile?.info_cache?.[entry.name]?.name;
      sources.push({ id: `${browser}|${entry.name}`, kind: 'chromium', browser, profile: name || entry.name, root, dir, cookies });
    }
  }
  if (exists(firefoxRoot)) {
    const profilesDir = process.platform === 'linux' ? firefoxRoot : path.join(firefoxRoot, 'Profiles');
    const names = new Map();
    const ini = (() => { try { return fs.readFileSync(path.join(firefoxRoot, 'profiles.ini'), 'utf8'); } catch { return ''; } })();
    for (const block of ini.split(/\r?\n\s*\r?\n/)) {
      const name = /^Name=(.+)$/m.exec(block)?.[1];
      const relative = /^Path=(.+)$/m.exec(block)?.[1];
      if (name && relative) names.set(path.basename(relative.replaceAll('/', path.sep)), name.trim());
    }
    if (exists(profilesDir)) {
      for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        const file = path.join(profilesDir, entry.name, 'cookies.sqlite');
        if (entry.isDirectory() && exists(file)) sources.push({ id: 'Firefox|' + entry.name, kind: 'firefox', browser: 'Firefox', profile: names.get(entry.name) || entry.name, cookies: file });
      }
    }
  }
  return sources;
}

// A copy of a database that the browser may be holding open (read with shared access).
function copyDatabase(file, directory) {
  const target = path.join(directory, 'cookies.db');
  try { fs.writeFileSync(target, fs.readFileSync(file)); }
  catch (error) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw new Error('That browser is running and keeps its cookie file locked. Close it completely (check the tray icon), then try again.');
    throw error;
  }
  for (const suffix of ['-wal', '-journal']) {
    if (exists(file + suffix)) { try { fs.writeFileSync(target + suffix, fs.readFileSync(file + suffix)); } catch { /* the main file is still usable */ } }
  }
  return target;
}

function unprotect(base64) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:RELAY_DPAPI), $null, "CurrentUser"))'],
    { env: { ...process.env, RELAY_DPAPI: base64 }, windowsHide: true, timeout: 20000 }, (error, stdout) => error ? reject(error) : resolve(Buffer.from(stdout.trim(), 'base64')));
  });
}

// Linux: the key is derived from a password (the fixed "peanuts" for v10, the one in the desktop keyring for v11).
const linuxKey = (password) => crypto.pbkdf2Sync(password, 'saltysalt', 1, 16, 'sha1');
function keyringPassword(browser) {
  return new Promise((resolve) => {
    execFile('secret-tool', ['lookup', 'application', linuxKeyringApps[browser] ?? 'chrome'], { timeout: 15000 }, (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
}

async function chromiumKey(source) {
  if (process.platform === 'linux') {
    const stored = await keyringPassword(source.browser);
    return { v10: linuxKey('peanuts'), v11: stored ? linuxKey(stored) : null };
  }
  const state = readJson(path.join(source.root, 'Local State'));
  const encoded = state?.os_crypt?.encrypted_key;
  if (!encoded) throw new Error('Could not find the encryption key of this browser profile.');
  const raw = Buffer.from(encoded, 'base64');
  if (raw.subarray(0, 5).toString() !== 'DPAPI') throw new Error('This browser profile uses an unsupported encryption.');
  return unprotect(raw.subarray(5).toString('base64'));
}

function decryptValue(encrypted, key, stripHash) {
  const buffer = Buffer.from(encrypted);
  const tag = buffer.subarray(0, 3).toString();
  if (tag === 'v20') return { protectedByApp: true };
  if (tag !== 'v10' && tag !== 'v11') return { value: buffer.toString('utf8') };
  if (key && !Buffer.isBuffer(key)) {
    const linux = key[tag];
    if (!linux) return { failed: true };
    try {
      const decipher = crypto.createDecipheriv('aes-128-cbc', linux, Buffer.alloc(16, 0x20));
      const plain = Buffer.concat([decipher.update(buffer.subarray(3)), decipher.final()]);
      return { value: (stripHash && plain.length >= 32 ? plain.subarray(32) : plain).toString('utf8') };
    } catch { return { failed: true }; }
  }
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, buffer.subarray(3, 15));
    decipher.setAuthTag(buffer.subarray(buffer.length - 16));
    const plain = Buffer.concat([decipher.update(buffer.subarray(15, buffer.length - 16)), decipher.final()]);
    return { value: (stripHash && plain.length >= 32 ? plain.subarray(32) : plain).toString('utf8') };
  } catch { return { failed: true }; }
}

const chromeEpoch = 11644473600;
async function readChromium(source, directory) {
  const { DatabaseSync } = require('node:sqlite');
  const key = await chromiumKey(source);
  const database = new DatabaseSync(copyDatabase(source.cookies, directory));
  try {
    const version = Number(database.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value ?? 0);
    const rows = database.prepare('SELECT host_key, name, path, expires_utc, is_secure, is_httponly, samesite, has_expires, value, encrypted_value FROM cookies').all();
    const cookies = [];
    let protectedCount = 0, failed = 0;
    for (const row of rows) {
      let value = row.value;
      if (!value && row.encrypted_value?.length) {
        const result = decryptValue(row.encrypted_value, key, version >= 24);
        if (result.protectedByApp) { protectedCount++; continue; }
        if (result.failed) { failed++; continue; }
        value = result.value;
      }
      const expires = row.has_expires && row.expires_utc ? Number(row.expires_utc) / 1e6 - chromeEpoch : null;
      cookies.push({ host: row.host_key, name: row.name, value: value ?? '', path: row.path || '/', secure: Boolean(row.is_secure), httpOnly: Boolean(row.is_httponly),
        sameSite: row.samesite === 2 ? 'strict' : row.samesite === 1 ? 'lax' : row.samesite === 0 ? 'no_restriction' : 'unspecified', expires });
    }
    return { cookies, protectedCount, failed };
  } finally { database.close(); }
}

async function readFirefox(source, directory) {
  const { DatabaseSync } = require('node:sqlite');
  const database = new DatabaseSync(copyDatabase(source.cookies, directory));
  try {
    const rows = database.prepare('SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM moz_cookies').all();
    return { protectedCount: 0, failed: 0, cookies: rows.map((row) => {
      const expiry = Number(row.expiry);
      return { host: row.host, name: row.name, value: row.value ?? '', path: row.path || '/', secure: Boolean(row.isSecure), httpOnly: Boolean(row.isHttpOnly),
        sameSite: row.sameSite === 2 ? 'strict' : row.sameSite === 1 ? 'lax' : 'unspecified', expires: expiry > 0 ? (expiry > 1e11 ? expiry / 1000 : expiry) : null };
    }) };
  } finally { database.close(); }
}

const sessionDays = 7;
function createCookieImport(getSession) {
  return {
    sources() {
      return listSources().map(({ id, browser, profile, kind, cookies }) => ({ id, browser, profile, locked: kind === 'chromium' && isLocked(cookies) }));
    },
    async import({ id, domains, closeBrowser: mayClose } = {}) {
      const source = listSources().find((candidate) => candidate.id === id);
      if (!source) throw new Error('That browser profile was not found.');
      // A running browser holds its cookie file. Relay only closes it when the user agreed to that.
      let reopen = '';
      if (source.kind === 'chromium' && isLocked(source.cookies)) {
        if (mayClose !== true) throw new Error(`[relay-locked:${source.browser}] ${source.browser} is running and keeps its cookie file locked.`);
        reopen = await closeBrowser(source);
      }
      const wanted = String(domains ?? '').split(/[\s,;]+/).map((entry) => entry.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^\.|\/.*$/g, '')).filter(Boolean).slice(0, 50);
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-cookies-'));
      try {
        const { cookies, protectedCount, failed } = await (source.kind === 'firefox' ? readFirefox : readChromium)(source, directory);
        const session = getSession();
        const now = Date.now() / 1000;
        let imported = 0, expired = 0, rejected = 0;
        const selected = cookies.filter((cookie) => {
          if (!wanted.length) return true;
          const host = cookie.host.replace(/^\./, '').toLowerCase();
          return wanted.some((domain) => host === domain || host.endsWith('.' + domain));
        });
        for (const cookie of selected) {
          if (cookie.expires !== null && cookie.expires <= now) { expired++; continue; }
          const host = cookie.host.replace(/^\./, '');
          const hostOnly = !cookie.host.startsWith('.');
          const prefixed = cookie.name.startsWith('__Host-');
          try {
            await session.cookies.set({
              url: `${cookie.secure || prefixed ? 'https' : 'http'}://${host}${prefixed ? '/' : cookie.path}`,
              name: cookie.name, value: cookie.value, ...(hostOnly || prefixed ? {} : { domain: cookie.host }), path: prefixed ? '/' : cookie.path,
              secure: cookie.secure || prefixed || cookie.name.startsWith('__Secure-'), httpOnly: cookie.httpOnly,
              sameSite: cookie.sameSite === 'no_restriction' && !cookie.secure ? 'unspecified' : cookie.sameSite,
              expirationDate: cookie.expires ?? now + sessionDays * 86400,
            });
            imported++;
          } catch { rejected++; }
        }
        await session.cookies.flushStore().catch(() => {});
        return { imported, expired, rejected, protectedCount, failed, matched: selected.length, browser: source.browser };
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
        if (mayClose === true) reopenBrowser(reopen);
      }
    },
    async clear() {
      const session = getSession();
      await session.clearStorageData({ storages: ['cookies'] });
      await session.cookies.flushStore().catch(() => {});
      return true;
    },
  };
}

module.exports = { createCookieImport, closeBrowser, isLocked, decryptValue };
