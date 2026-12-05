// Runs scripts/photo-e2e.cjs in a separate Relay instance with an empty profile (nothing of a real profile is used).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-photo-e2e-'));
const child = spawn(electron, [root, `--user-data-dir=${profile}`], { cwd: root, stdio: 'inherit', env: { ...process.env, RELAY_SHOTS: path.join(__dirname, 'photo-e2e.cjs') } });
child.on('exit', (code) => {
  fs.rmSync(profile, { recursive: true, force: true });
  process.exit(code ?? 0);
});
