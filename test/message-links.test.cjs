const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createSiteIcons } = require('../src/main/connector-icons.cjs');

const names = require('../src/renderer/link-names.js');
const pathOf = (href) => names.fileTarget(href, 'C:\\work\\app');
const allowed = (href) => names.allowed.test(href);

test('A file link is read in every form models write it', () => {
  const expected = 'C:/work/app/src/a b.js';
  for (const href of ['relay-file:C:/work/app/src/a%20b.js', 'file:///C:/work/app/src/a%20b.js', 'C:/work/app/src/a%20b.js', 'C:%5Cwork%5Capp%5Csrc%5Ca%20b.js', '/C:/work/app/src/a%20b.js', 'src/a%20b.js', './src/a%20b.js']) assert.equal(pathOf(href), expected, href);
  assert.equal(pathOf('/home/me/a.js#L3'), '/home/me/a.js#L3');
});

test('Other addresses never become files', () => {
  for (const href of ['https://a.test/x.js', 'mailto:a@b.test', '//server/share/a.js', 'file://server/share/a.js', 'relay-file://server/a.js', '%5C%5Cserver%5Cshare', '#part', 'javascript:alert(1)', 'data:text/html,x', 'relay-file:a.js', 'word']) assert.equal(pathOf(href), null, href);
  assert.equal(allowed('javascript:alert(1)'), false);
  assert.equal(allowed('data:text/html,x'), false);
});

test('The line is split from the path, and labels are kept when they say something else', () => {
  const { splitLine, saysName, folderLabel } = names;
  const split = (value) => { const { path: file, line } = splitLine(value); return [file, line]; };
  assert.deepEqual(['C:/a.css#L428', 'C:/a.css:12', 'C:/a.css:12:4', 'C:/a.css#L3-L9', 'C:/a.css'].map(split), [['C:/a.css', 428], ['C:/a.css', 12], ['C:/a.css', 12], ['C:/a.css', 3], ['C:/a.css', 0]]);
  for (const label of ['styles.css', 'src/styles.css', 'src\\styles.css:42', 'styles.css#L4', 'styles.css (line 42)', 'styles.css · L42']) assert.ok(saysName(label, 'styles.css'), label);
  for (const label of ['the full report', 'new styles', 'see src/styles.css']) assert.ok(!saysName(label, 'styles.css'), label);
  assert.equal(folderLabel('C:/work/app/mobile/README.md', ['C:/work/app/README.md']), 'app/mobile');
  assert.equal(folderLabel('C:/one/app/src/a.js', ['C:/two/app/src/a.js']), 'one/app/src');
});

test('A site is asked for its icon once, by its own name only, and an incognito look-up leaves nothing on disk', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-sites-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const get = async (url) => { calls.push(url); return url.endsWith('.ico') ? { bytes: png, url } : { bytes: Buffer.from('<html>'), url }; };
  const icons = createSiteIcons({ directory, get });
  const first = await icons.icon('https://secret-words.docs.example.com/a?b=c', { keep: false });
  assert.match(first, /^data:image\/png;base64,/);
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.equal(await icons.icon('https://example.com/other'), first);
  assert.deepEqual(calls, ['https://example.com/', 'https://example.com/favicon.ico']);
  assert.equal(await icons.icon('http://127.0.0.1:3000/'), null);
  await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => icons.icon('https://' + name + '.test/')));
  assert.equal(fs.readdirSync(directory).length, 6);
});

test('Files that share a name are told apart by folder', () => {
  const link = (path, line = 0, text = names.nameOf(path)) => ({ path, line, text });
  assert.deepEqual(names.labels([link('C:/x/app/README.md'), link('C:/x/app/mobile/README.md', 7), link('C:/x/a.css', 3), link('C:/x/a.css', 9), link('C:/x/r.pdf', 0, 'the report')]),
    ['README.md · x/app', 'README.md · app/mobile · L7', 'a.css · L3', 'a.css · L9', 'the report']);
  assert.equal(names.fileTarget('./src/a.js#L2', ''), 'src/a.js#L2');
});

test('mobile/linkMarks.js is up to date (run: node scripts/mobile-links.cjs)', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'mobile-links.cjs'), '--check'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  assert.equal(result.status, 0);
});
