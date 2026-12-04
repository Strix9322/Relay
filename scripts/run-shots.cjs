// npm run shots: starts a separate demo instance of Relay (its own empty profile, made-up conversations) and saves
// pictures of its screens to docs/images. Nothing of a real profile is read.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const electron = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-shots-'));
const child = spawn(electron, [root, `--user-data-dir=${profile}`], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, RELAY_SHOTS: path.join(__dirname, 'demo-shots.cjs') },
});
child.on('exit', (code) => {
  fs.rmSync(profile, { recursive: true, force: true });
  process.exit(code ?? 0);
});
