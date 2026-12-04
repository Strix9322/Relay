const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createDownloads, safeFileName, uniquePath, risky } = require('../src/main/browser-downloads.cjs');

test('file names from a page become safe Windows names', () => {
  assert.equal(safeFileName('..\\..\\evil.txt'), 'evil.txt');
  assert.equal(safeFileName('../../etc/passwd'), 'passwd');
  assert.equal(safeFileName('a<b>:c?.pdf'), 'a_b__c_.pdf');
  assert.equal(safeFileName('con.txt'), 'download.txt');
  assert.equal(safeFileName(''), 'download');
  assert.equal(safeFileName('report. '), 'report');
  assert.ok(safeFileName('x'.repeat(400) + '.zip').length <= 150);
});

test('an existing file is never overwritten', () => {
  const taken = new Set([path.join('D', 'a.zip'), path.join('D', 'a (2).zip')]);
  assert.equal(uniquePath('D', 'a.zip', (file) => taken.has(file)), path.join('D', 'a (3).zip'));
  assert.equal(uniquePath('D', 'b.zip', (file) => taken.has(file)), path.join('D', 'b.zip'));
});

test('files that can run code are recognised', () => {
  for (const name of ['setup.exe', 'x.MSI', 'run.ps1', 'a.bat', 'b.js', 'link.lnk']) assert.ok(risky.test(name), name);
  for (const name of ['photo.png', 'doc.pdf', 'data.csv', 'archive.zip']) assert.ok(!risky.test(name), name);
});

function fakeItem(name = 'file.pdf') {
  const handlers = {};
  return {
    handlers, saved: null, cancelled: false, received: 0,
    getURL: () => 'https://example.com/f', getFilename: () => name, getTotalBytes: () => 100, getReceivedBytes() { return this.received; },
    setSavePath(target) { this.saved = target; }, cancel() { this.cancelled = true; },
    on(event, fn) { handlers[event] = fn; }, once(event, fn) { handlers[event] = fn; },
  };
}

test('a download is saved under a safe path and listed with its progress', () => {
  const sent = [];
  const opened = [];
  const saved = new Set();
  const downloads = createDownloads({ folder: () => 'D', send: (list) => sent.push(list), shell: { openPath: (file) => opened.push(file), showItemInFolder: (file) => opened.push('show ' + file) }, exists: (file) => saved.has(file) });
  const item = fakeItem('../report.pdf');
  const id = downloads.add(item);
  assert.equal(item.saved, path.join('D', 'report.pdf'));
  saved.add(item.saved);
  assert.deepEqual(downloads.list().map(({ name, from, state }) => [name, from, state]), [['report.pdf', 'example.com', 'progressing']]);
  item.received = 40;
  item.handlers.updated({}, 'progressing');
  item.received = 100;
  item.handlers.done({}, 'completed');
  assert.equal(downloads.list()[0].state, 'completed');
  downloads.act({ action: 'open', id });
  assert.deepEqual(opened, [path.join('D', 'report.pdf')]);
  assert.ok(sent.length >= 2);
});

test('a program file is not opened from the list and a running download can be cancelled', () => {
  const opened = [];
  const downloads = createDownloads({ folder: () => 'D', send() {}, shell: { openPath: (file) => opened.push(file), showItemInFolder() {} }, exists: () => true });
  const program = fakeItem('setup.exe');
  const running = fakeItem('big.iso');
  const first = downloads.add(program);
  program.handlers.done({}, 'completed');
  const second = downloads.add(running);
  downloads.act({ action: 'open', id: first });
  assert.deepEqual(opened, []);
  downloads.act({ action: 'cancel', id: second });
  assert.equal(running.cancelled, true);
  downloads.act({ action: 'remove', id: second });
  assert.equal(downloads.list().length, 2); // still running: it is not removed
  running.handlers.done({}, 'cancelled');
  downloads.act({ action: 'clear' });
  assert.equal(downloads.list().length, 0);
});
