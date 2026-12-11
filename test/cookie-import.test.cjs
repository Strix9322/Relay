const test = require('node:test');
const assert = require('node:assert/strict');
const { closeBrowser } = require('../src/main/cookie-import.cjs');

const source = { browser: 'Edge', cookies: 'C:/x/Cookies' };
const noWait = async () => {};

function fakeSystem(unlockAfterGraceful, unlockAfterForce) {
  const calls = [];
  let state = 'running';
  return {
    calls,
    exec: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (file === 'powershell.exe') return { ok: true, stdout: 'C:\\Edge\\msedge.exe|C:\\Edge\\msedge.exe\n' };
      if (file === 'taskkill' && !args.includes('/F') && unlockAfterGraceful) state = 'closed';
      if (file === 'taskkill' && args.includes('/F') && unlockAfterForce) state = 'closed';
      return { ok: true, stdout: '' };
    },
    locked: () => state === 'running',
  };
}

test('closing politely is enough when the browser lets go of its cookie file', async () => {
  const system = fakeSystem(true, true);
  const program = await closeBrowser(source, { ...system, platform: 'win32', wait: noWait });
  assert.equal(program, 'C:\\Edge\\msedge.exe');
  assert.ok(system.calls.some((call) => call === 'taskkill /IM msedge.exe'));
  assert.ok(!system.calls.some((call) => call.includes('/F')), 'no forced kill needed');
});

test('a browser that ignores the polite request is closed by force', async () => {
  const system = fakeSystem(false, true);
  await closeBrowser(source, { ...system, platform: 'win32', wait: noWait });
  assert.ok(system.calls.some((call) => call === 'taskkill /F /T /IM msedge.exe'));
});

test('if the file stays locked the import is abandoned with a clear message', async () => {
  const system = fakeSystem(false, false);
  await assert.rejects(() => closeBrowser(source, { ...system, platform: 'win32', wait: noWait }), /Edge could not be closed/);
});

test('only the named browser program is ever closed', async () => {
  const system = fakeSystem(true, true);
  await closeBrowser(source, { ...system, platform: 'win32', wait: noWait });
  const kills = system.calls.filter((call) => call.startsWith('taskkill'));
  assert.ok(kills.every((call) => call.includes('msedge.exe')));
});

test('Linux Chromium cookies (v10, AES-128-CBC with the fixed password) are decrypted', () => {
  const crypto = require('node:crypto');
  const { decryptValue } = require('../src/main/cookie-import.cjs');
  const key = crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1');
  const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  const sealed = Buffer.concat([Buffer.from('v10'), cipher.update('secret-value'), cipher.final()]);
  assert.equal(decryptValue(sealed, { v10: key, v11: null }, false).value, 'secret-value');
  assert.equal(decryptValue(Buffer.concat([Buffer.from('v11'), sealed.subarray(3)]), { v10: key, v11: null }, false).failed, true);
});
