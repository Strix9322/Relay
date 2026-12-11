'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalFiles } = require('../src/main/local-files.cjs');

test('a PDF is served alone with byte ranges; other files of its folder are not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-lf-'));
  fs.writeFileSync(path.join(dir, 'a.pdf'), Buffer.from('0123456789'));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'nope');
  fs.writeFileSync(path.join(dir, 'x.bin'), 'bin');
  const files = createLocalFiles(path.join(dir, 'store.json'));
  const url = await files.urlFor(path.join(dir, 'a.pdf'));
  const whole = await fetch(url);
  assert.equal(whole.headers.get('content-type'), 'application/pdf');
  assert.equal(await whole.text(), '0123456789');
  const part = await fetch(url, { headers: { Range: 'bytes=2-4' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await part.text(), '234');
  const neighbour = await fetch(url.replace('a.pdf', 'secret.txt'));
  assert.notEqual(await neighbour.text(), 'nope', 'the neighbouring file is never served');
  const download = await fetch(await files.urlFor(path.join(dir, 'x.bin')));
  assert.match(download.headers.get('content-disposition'), /^attachment/);
  const outside = await fetch(url.replace(/\/o\/[a-f0-9]{24}\//, '/o/' + '0'.repeat(24) + '/'));
  assert.equal(outside.status, 404);
});
