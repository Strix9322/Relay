// npm run scenarios: starts the real app once per file in scripts/scenarios, each with its own empty profile and
// workspace, and drives it the way a user would. Your own Relay, its chats and settings are not touched.
//   npm run scenarios            all of them
//   npm run scenarios -- token   the ones whose name contains "token"
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const folder = path.join(__dirname, 'scenarios');
const electron = path.join(root, 'node_modules', 'electron', 'dist', fs.readFileSync(path.join(root, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());

function run(name) {
  return new Promise((resolve) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-scenario-'));
    const profile = path.join(base, 'profile');
    const workspace = path.join(base, 'workspace');
    const out = path.join(os.tmpdir(), 'relay-scenario-shots');
    for (const dir of [profile, workspace, out]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(profile, 'workspace.json'), JSON.stringify({ root: workspace }));
    const env = { ...process.env, RELAY_SHOTS: path.join(folder, '_harness.cjs'), RELAY_SCENARIO: path.join(folder, name), RELAY_SCENARIO_OUT: out };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, [root, `--user-data-dir=${profile}`], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (chunk) => { log += chunk; });
    child.stderr.on('data', (chunk) => { log += chunk; });
    const timer = setTimeout(() => child.kill(), 60000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      // The profile is the temporary folder made above, nothing else.
      try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may still hold a file */ }
      const passed = code === 0 && log.includes('SCENARIO passed');
      const ready = /SCENARIO ready ([\d.]+)/.exec(log)?.[1];
      console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}${ready ? ` (app ready in ${ready} s)` : ''}`);
      if (!passed) console.log(log.split('\n').filter((line) => line.startsWith('SCENARIO')).join('\n') || log.slice(-2000));
      resolve(passed);
    });
  });
}

(async () => {
  const filter = process.argv[2] ?? '';
  const names = fs.readdirSync(folder).filter((name) => name.endsWith('.cjs') && !name.startsWith('_') && name.includes(filter));
  let failed = 0;
  for (const name of names) if (!await run(name)) failed++;
  console.log(`${names.length - failed} passed, ${failed} failed`);
  process.exit(failed || !names.length ? 1 : 0);
})();
