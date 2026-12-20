const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, validateManifest, parseGithub, safeFile, newer, rawUrl } = require('../src/main/addons.cjs');

const repoRoot = path.join(__dirname, '..');

test('github addresses', () => {
  assert.deepStrictEqual(parseGithub('owner/repo'), { repo: 'owner/repo', ref: '', path: '' });
  assert.deepStrictEqual(parseGithub('https://github.com/owner/repo.git'), { repo: 'owner/repo', ref: '', path: '' });
  assert.deepStrictEqual(parseGithub('github.com/a/b/tree/dev/addons/x'), { repo: 'a/b', ref: 'dev', path: 'addons/x' });
  assert.deepStrictEqual(parseGithub('https://github.com/a/b/blob/main/x/relay-addon.json'), { repo: 'a/b', ref: 'main', path: 'x' });
  assert.strictEqual(parseGithub('https://evil.com/a/b'), null);
  assert.strictEqual(rawUrl('a/b', '', 'x/y.json'), 'https://raw.githubusercontent.com/a/b/HEAD/x/y.json');
});

test('unsafe files and manifests are refused', () => {
  assert.strictEqual(safeFile('../x.js'), null);
  assert.strictEqual(safeFile('/x.js'), null);
  assert.strictEqual(safeFile('a/./x.js'), null);
  assert.strictEqual(safeFile('x.exe'), null);
  assert.strictEqual(safeFile('lib/x.js'), 'lib/x.js');
  assert.throws(() => validateManifest({ id: 'Bad Id', type: 'plugin', name: 'x' }));
  assert.throws(() => validateManifest({ id: 'x', type: 'style', name: 'x', scripts: ['a.js'] }), /Only a plugin/);
  assert.throws(() => validateManifest({ id: 'x', type: 'theme', name: 'x', theme: { tones: { paper: 'red' } } }));
  assert.ok(newer('1.10.0', '1.9.2'));
  assert.ok(!newer('1.0.0', '1.0.0'));
});

test('every add-on in the built-in store is valid and has its files', () => {
  const index = JSON.parse(fs.readFileSync(path.join(repoRoot, 'addons/index.json'), 'utf8'));
  assert.ok(index.addons.length >= 5);
  for (const entry of index.addons) {
    const manifest = validateManifest(JSON.parse(fs.readFileSync(path.join(repoRoot, entry.path, 'relay-addon.json'), 'utf8')));
    assert.strictEqual(manifest.id, entry.id);
    assert.strictEqual(manifest.type, entry.type);
    assert.strictEqual(manifest.version, entry.version, entry.id + ' has the same version in index.json');
    for (const file of manifest.files) assert.ok(fs.existsSync(path.join(repoRoot, entry.path, file)), entry.id + '/' + file);
  }
});

test('install, enable, serve and uninstall from a registry', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-addons-'));
  // Serves this repository's addons/ folder as if it were GitHub.
  const fetcher = async (url, { json } = {}) => {
    const match = /^https:\/\/raw\.githubusercontent\.com\/Strix9322\/Relay\/[^/]+\/(.+)$/.exec(url);
    const file = match && path.join(repoRoot, decodeURIComponent(match[1]));
    if (!file || !fs.existsSync(file)) { const error = new Error('404'); error.code = 404; throw error; }
    const bytes = fs.readFileSync(file);
    return json ? JSON.parse(bytes.toString('utf8')) : bytes;
  };
  const store = createStore(root, fetcher);
  const { items, errors } = await store.catalog();
  assert.deepStrictEqual(errors, []);
  const plugin = items.find((i) => i.id === 'word-count');
  assert.ok(plugin && !plugin.installed);
  await store.install(plugin);
  assert.ok(store.file('word-count', 'main.js').bytes.toString().includes("RelayAddons.define('word-count'"));
  assert.strictEqual(store.file('word-count', '../addons.json'), null);
  store.setEnabled('word-count', false);
  assert.strictEqual(store.file('word-count', 'main.js'), null);
  const result = await store.installFromUrl('https://github.com/Strix9322/Relay/tree/main/addons/ocean');
  assert.strictEqual(result.installed.theme.tones.accent, '#4fb3d9');
  assert.deepStrictEqual(store.list().map((a) => a.id).sort(), ['ocean', 'word-count']);
  store.uninstall('word-count');
  assert.ok(!fs.existsSync(path.join(root, 'word-count')));
  assert.deepStrictEqual(store.list().map((a) => a.id), ['ocean']);
  fs.rmSync(root, { recursive: true, force: true });
});
