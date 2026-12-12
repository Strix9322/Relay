const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { attachSetup, programs, installArgs, parseProgress, succeeded, failure, mergePath } = require('../src/main/setup.cjs');

test('Setup: only exact packages from the winget source', () => {
  for (const id of Object.keys(programs)) {
    const args = installArgs(id);
    assert.ok(args.includes('--exact'));
    assert.equal(args[args.indexOf('--source') + 1], 'winget');
    assert.match(args[args.indexOf('--id') + 1], /^[\w.]+$/);
    assert.match(programs[id].page, /^https:/);
  }
});

test('Setup: progress, exit codes and messages of winget', () => {
  assert.equal(parseProgress('  12.0 MB / 48.0 MB'), 25);
  assert.equal(parseProgress('512 KB / 1.00 MB'), 50);
  assert.equal(parseProgress(' 10%\r 45%'), 45);
  assert.equal(parseProgress('Starting package install...'), null);
  assert.ok(succeeded(0) && succeeded(-1978335189) && !succeeded(1));
  assert.match(failure(1602, ''), /cancelled/);
  assert.equal(failure(5, 'Found Git\r\nInstaller failed with exit code: 5\r\n'), 'Installer failed with exit code: 5');
});

test('Setup: the PATH gains new folders without repeating old ones', () => {
  assert.equal(mergePath('C:\\A;C:\\B\\', 'c:\\b;C:\\C;'), 'C:\\A;C:\\B\\;C:\\C');
});

test('Setup: installs wait in a queue, can be cancelled, and unknown programs are refused', async () => {
  const handlers = {};
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {}, ipc: { handle: (name, run) => { handlers[name] = run; } } });
  attachSetup(contents, { trusted: (event) => event.ok, cliAgents: {}, demo: true });
  const act = (action, id) => handlers['setup:action']({ ok: true }, action, id);
  const status = async () => handlers['setup:status']({ ok: true });
  await assert.rejects(act('install', 'other'), /Invalid/);
  await assert.rejects(act('install', 'constructor'), /Invalid/);
  await assert.rejects(handlers['setup:action']({ ok: false }, 'install', 'git'), /Invalid/);
  await act('install', 'git');
  await act('install', 'claude');
  assert.deepEqual([(await status()).states.git.state, (await status()).states.claude.state], ['installing', 'waiting']);
  await act('cancel', 'git');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal((await status()).states.claude.state, 'installing');
  assert.equal((await status()).programs.git.installed, false);
  contents.emit('destroyed');
});

test('a sign-in that waits for a pasted code is recognised', () => {
  const { asksForCode } = require('../src/main/setup.cjs');
  assert.ok(asksForCode('Open this link in a browser to log in with Google:\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:'));
  assert.ok(!asksForCode('Opening your browser to sign in…'));
});
