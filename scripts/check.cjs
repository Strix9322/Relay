// npm run check: everything to do before a commit, in the right order. Rebuilds the generated files, lints, then runs
// the tests. In CI a generated file that was not committed up to date is a failure.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const generated = { 'scripts/light-theme.cjs': 'src/renderer/theme-light.css', 'scripts/mobile-visuals.cjs': 'mobile/visualsPage.js', 'scripts/mobile-links.cjs': 'mobile/linkMarks.js' };
const read = (file) => fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n') : '';
const node = (args) => new Promise((resolve) => {
  spawn(process.execPath, args, { cwd: root, stdio: 'inherit' }).on('exit', (code) => resolve(code === 0));
});

(async () => {
  const before = Object.values(generated).map(read);
  if (!(await Promise.all(Object.keys(generated).map((script) => node([script])))).every(Boolean)) process.exit(1);
  const stale = Object.values(generated).filter((file, index) => read(file) !== before[index]);
  for (const file of stale) console.log(`${process.env.CI ? 'Out of date, run npm run check and commit' : 'Rebuilt'}: ${file}`);
  if (process.env.CI && stale.length) process.exit(1);
  if (!await node(['scripts/lint.cjs'])) process.exit(1);
  const tests = fs.readdirSync(path.join(root, 'test')).filter((name) => name.endsWith('.test.cjs')).map((name) => 'test/' + name);
  process.exit(await node(['--test', '--test-concurrency=3', '--test-timeout=60000', ...tests]) ? 0 : 1);
})();
