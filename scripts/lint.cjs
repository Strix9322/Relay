// Relay's own rules: mistakes that have happened before, or would break its look or its safety. Also checks that every
// script parses. Run on its own with: node scripts/lint.cjs
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const rules = [
  { in: /^src\/renderer\//, find: /(?:^|[^.\w$])(?:window\.)?(?:alert|confirm)\(|window\.prompt\(/, say: 'Native dialogs look foreign: use relayConfirm or showToast.' },
  { in: /^src\//, find: /nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false/, say: 'Do not weaken the window sandbox.' },
  { in: /^(?:src|mobile)\/(?!.*visualsPage)/, find: /\bghp_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}|\bsk-ant-[A-Za-z0-9_-]{30,}/, say: 'This looks like a real secret.' },
];

function files(folder) {
  return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const name = folder + '/' + entry.name;
    if (entry.isDirectory()) return ['node_modules', 'vendor'].includes(entry.name) ? [] : files(name);
    return /\.(?:c?js|mjs)$/.test(entry.name) && !entry.name.endsWith('.min.js') ? [name] : [];
  });
}

const problems = [];
for (const name of [...files('src'), ...files('scripts'), ...files('test')]) {
  const source = fs.readFileSync(path.join(root, name), 'utf8').replace(/^#!.*/, '');
  try {
    // Modules cannot be compiled as a function body; node checks those itself.
    if (name.endsWith('.mjs') || /^(?:import|export)\s/m.test(source)) execFileSync(process.execPath, ['--check', path.join(root, name)], { stdio: 'pipe' });
    else vm.compileFunction(source, [], { filename: name });
  } catch (error) { problems.push(`${name}: ${String(error.stderr || error.message).trim()}`); }
  for (const rule of rules) {
    if (!rule.in.test(name)) continue;
    source.split('\n').forEach((line, index) => {
      if (!/^\s*(?:\/\/|\*)/.test(line) && rule.find.test(line)) problems.push(`${name}:${index + 1}: ${rule.say}`);
    });
  }
}
for (const problem of problems) console.log(problem);
console.log(problems.length ? `${problems.length} problem(s)` : 'Lint passed');
process.exitCode = problems.length ? 1 : 0;
