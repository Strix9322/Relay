const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const declared = new Set(Object.keys(pkg.dependencies ?? {}));

// Files that ship in the app (see "build.files"): the main process and the code it loads from the mobile folder.
const shipped = [];
const walk = (directory) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(?:cjs|js|mjs)$/.test(entry.name)) shipped.push(full);
  }
};
walk(path.join(root, 'src'));
shipped.push(path.join(root, 'mobile', 'wire.js'));

test('every package the app requires is a dependency, so a fresh install starts', () => {
  const missing = new Set();
  for (const file of shipped) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/require\(\s*['"]([^'"./][^'"]*)['"]\s*\)/g)) {
      const name = match[1];
      if (name.startsWith('node:') || name === 'electron' || builtinModules.includes(name.split('/')[0])) continue;
      const base = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0];
      if (!declared.has(base)) missing.add(`${base} (${path.relative(root, file)})`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('the files the mobile bridge loads from outside src are packaged', () => {
  const files = pkg.build?.files ?? [];
  assert.ok(files.includes('mobile/wire.js'), 'mobile/wire.js must be listed in build.files');
});
