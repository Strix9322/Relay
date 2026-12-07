const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createLocalFiles } = require('../src/main/local-files.cjs');

const get = (url, headers = {}) => new Promise((resolve, reject) => {
  http.get(url, { headers }, (response) => { let body = ''; response.on('data', (chunk) => { body += chunk; }); response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body })); }).on('error', reject);
});

test('a local page is served only under its secret path and only to this computer', async () => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-pages-')));
  fs.writeFileSync(path.join(folder, 'a.html'), '<p>hi</p>');
  const first = createLocalFiles(path.join(folder, 'one.json'));
  const url = await first.urlFor(path.join(folder, 'a.html'));
  const page = await get(url, { connection: 'close' });
  assert.equal(page.status, 200);
  assert.equal(page.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal((await get(url, { host: 'evil.example', connection: 'close' })).status, 404);
  assert.equal((await get(url.replace(/a\.html$/, '..%2Fa.html'), { connection: 'close' })).status, 404);
  // another installation makes another path for the same folder, so a path cannot be worked out from the folder's name
  const other = await createLocalFiles(path.join(folder, 'two.json')).urlFor(path.join(folder, 'a.html'));
  assert.notEqual(new URL(url).pathname, new URL(other).pathname);
});
