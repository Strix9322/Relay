const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The fake guest runs its commands with a local bash (Git Bash on Windows, where plain "bash" may be the WSL launcher).
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
process.env.RELAY_TEST_BASH ??= fs.existsSync(gitBash) ? gitBash : 'bash';
const hasBash = spawnSync(process.env.RELAY_TEST_BASH, ['-c', 'echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-vm-test-'));
const userData = path.join(root, 'userData');
fs.mkdirSync(userData);
process.env.FAKE_VBOX_DIR = root;
process.env.RELAY_VBOXMANAGE = path.join(__dirname, 'fake-vboxmanage.cjs');

// vm.cjs needs Electron only for credentials storage and dialogs; a small stand-in is enough here.
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') {
    return {
      app: { getPath: () => userData },
      safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (text) => Buffer.from(text), decryptStringAsync: async (buffer) => ({ result: buffer.toString() }) },
      dialog: {}, BrowserWindow: { fromWebContents: () => null },
    };
  }
  return load.call(this, request, ...rest);
};
const { attachVm } = require('../src/main/vm.cjs');
Module._load = load;

const pagePath = path.join(root, 'index.html');
const pageUrl = require('node:url').pathToFileURL(pagePath).href;
const handlers = new Map();
const events = [];
const contents = { ipc: { handle: (channel, fn) => handlers.set(channel, fn), on: () => {} }, isDestroyed: () => false, send: (channel, event) => events.push(event) };
const vm = attachVm(contents, pagePath);
const call = (name, ...args) => handlers.get('vm:' + name)({ senderFrame: { parent: null, url: pageUrl } }, ...args);

test('the VM panel channels refuse other pages', async () => {
  await assert.rejects(() => handlers.get('vm:status')({ senderFrame: { parent: null, url: 'file:///evil.html' } }), /Invalid request/);
});

test('a machine is not usable until it is set up', async () => {
  assert.equal(vm.configured(), false);
  const status = await call('status');
  assert.deepEqual(status.vms, ['TestVM']);
  await call('config', { name: 'TestVM', user: 'tester', password: 'secret' });
  assert.equal(vm.configured(), true);
  assert.equal((await call('status')).config.hasPassword, true);
  assert.ok(!JSON.stringify(await call('status')).includes('secret'), 'the password is never sent to the page');
  assert.ok(!fs.readFileSync(path.join(userData, 'vm.json'), 'utf8').includes('secret'), 'and is not saved as plain text');
});

test('a powered-off machine is reported, not silently started, when starting is not allowed', async () => {
  await assert.rejects(() => vm.ensureReady({ allowStart: false }), /powered off/);
});

test('commands run in the guest and report their exit code', { skip: !hasBash }, async () => {
  await vm.ensureReady();
  const ok = await vm.run('echo hello; echo oops >&2; exit 3');
  assert.equal(ok.exit_code, 3);
  assert.match(ok.output, /hello/);
  assert.match(ok.output, /oops/);
  assert.ok(events.some((event) => event.kind === 'start' && event.command.startsWith('echo hello')), 'the panel is told what the AI ran');
  assert.equal((await vm.run('true')).exit_code, 0);
  const lastStart = events.findLast((event) => event.kind === 'start' && event.command.startsWith('echo hello'));
  const streamed = events.filter((event) => event.kind === 'chunk' && event.id === lastStart.id).map((event) => event.text).join('');
  assert.equal(streamed.replace(/\r/g, '').trimEnd(), 'hello\noops', 'the streamed output has no end marker in it');
});

test('files go in, come out and can be read', { skip: !hasBash }, async () => {
  await vm.writeFile('~/work/notes.txt', 'line one\nline two\n');
  const read = await vm.readFile('~/work/notes.txt');
  assert.equal(read.content, 'line one\nline two\n');
  assert.equal((await vm.readFile('~/work/missing.txt')).error, 'No such file in the virtual machine.');
  assert.match((await vm.readFile('~/work')).error, /folder/);

  const listing = await vm.listDir('~/work');
  assert.ok(listing.entries.some((entry) => entry.name === 'notes.txt' && entry.type === 'file' && entry.size === 18));

  const hostFile = path.join(root, 'from-host.txt');
  fs.writeFileSync(hostFile, 'hello from the host');
  await vm.upload(hostFile, '~/inbox');
  assert.equal((await vm.readFile('~/inbox/from-host.txt')).content, 'hello from the host');

  const out = path.join(root, 'downloads');
  const saved = await vm.download('~/work/notes.txt', out);
  assert.deepEqual(saved.saved, ['notes.txt']);
  assert.equal(fs.readFileSync(path.join(out, 'notes.txt'), 'utf8'), 'line one\nline two\n');
  const again = await vm.download('~/work/notes.txt', out);
  assert.deepEqual(again.saved, ['notes (1).txt'], 'an existing file is never overwritten');
  assert.ok(!fs.readdirSync(out).some((name) => name.startsWith('.relay-vm-')), 'no staging folder is left behind');
});


test('a wrong password gives a plain message', { skip: !hasBash }, async () => {
  await call('config', { password: 'wrong' });
  await assert.rejects(() => vm.run('true'), /user name or password/);
  await call('config', { password: 'secret' });
});

test('the screen can be read', async () => {
  await call('start');
  const shot = await call('screenshot');
  assert.equal(shot.mime, 'image/png');
  assert.ok(shot.data.length > 20);
});
