// Writes THIRD_PARTY_NOTICES.txt: every library that is shipped (the app's dependencies and those bundled into vendor/office).
// Run it after changing dependencies: npm run notices
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

function collect(project, found) {
  const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const locate = (name, from) => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, 'node_modules', name);
      if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
      if (dir === project || path.dirname(dir) === dir) return null;
    }
  };
  const queue = Object.keys(read(project).dependencies ?? {}).map((name) => [name, project]);
  const seen = new Set();
  while (queue.length) {
    const [name, from] = queue.pop();
    const dir = locate(name, from);
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const info = read(dir);
    found.set(info.name + '@' + info.version, { dir, info });
    for (const next of Object.keys({ ...info.dependencies, ...info.optionalDependencies })) queue.push([next, dir]);
  }
}
const found = new Map();
collect(root, found);
collect(path.join(root, 'office-build'), found);

const missing = [];
const parts = [...found].sort(([a], [b]) => a.localeCompare(b)).map(([id, { dir, info }]) => {
  const license = typeof info.license === 'string' ? info.license : info.license?.type ?? info.licenses?.map((item) => item.type).join(' OR ') ?? 'not stated in the package';
  const files = fs.readdirSync(dir).filter((name) => /^(licen[cs]e|copying|notice|thirdpartynotices)/i.test(name) && fs.statSync(path.join(dir, name)).isFile());
  if (!files.length) missing.push(id + ' (' + license + ')');
  const source = typeof info.repository === 'string' ? info.repository : info.repository?.url ?? info.homepage ?? '';
  return [id, 'License: ' + license, source && 'Source: ' + source, ...files.map((name) => '\n' + fs.readFileSync(path.join(dir, name), 'utf8').trim())].filter(Boolean).join('\n');
});
for (const name of ['jszip', 'mammoth', 'pdfjs']) parts.push(name + ' (vendor)\n\n' + fs.readFileSync(path.join(root, 'vendor', name + '.LICENSE'), 'utf8').trim());
// The Photo Editor's engine (vendor/photo-editor), with the licences of what its bundle contains.
parts.push('miniPaint@4.14.3 (vendor/photo-editor)\nLicense: MIT\nSource: https://github.com/viliusle/miniPaint\n\n'
  + fs.readFileSync(path.join(root, 'vendor', 'photo-editor', 'MIT-LICENSE.txt'), 'utf8').trim()
  + '\n\nBundled in it:\n' + fs.readFileSync(path.join(root, 'vendor', 'photo-editor', 'dist', 'bundle.js.LICENSE.txt'), 'utf8').trim());
fs.writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.txt'), 'Relay includes the following third-party software. Electron and Chromium licenses are installed with the app.\n\n' + parts.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n');
console.log(found.size + ' packages, without a license file: ' + missing.length);
for (const id of missing) console.log('  ' + id);
