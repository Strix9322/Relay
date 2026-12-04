const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { openStore } = require('../src/main/history-store.cjs');

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-history-'));
  const store = openStore(path.join(dir, 'h.sqlite'));
  return { store, done() { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const chat = (id, extra = {}) => ({ id, title: id, updatedAt: 1, messages: [], chatMessages: [], ...extra });

test('saves, reloads in order and survives a reorder', () => {
  const { store, done } = tempStore();
  try {
    store.save([chat('a'), chat('b')]);
    assert.deepEqual(store.load().map((record) => record.id), ['a', 'b']);
    store.save([chat('b'), chat('a', { title: 'A2' })]);
    assert.deepEqual(store.load().map((record) => record.title), ['b', 'A2']);
  } finally { done(); }
});

test('conversations missing from a save are deleted, records without an id are ignored', () => {
  const { store, done } = tempStore();
  try {
    store.save([chat('a'), chat('b')]);
    store.save([chat('b'), { title: 'no id' }]);
    assert.deepEqual(store.load().map((record) => record.id), ['b']);
    store.clear();
    assert.equal(store.count(), 0);
  } finally { done(); }
});

test('large conversations round-trip intact (no 5 MB localStorage ceiling)', () => {
  const { store, done } = tempStore();
  try {
    const big = chat('big', { messages: [{ role: 'user', content: 'x'.repeat(8_000_000) }] });
    store.save([big]);
    assert.equal(store.load()[0].messages[0].content.length, 8_000_000);
  } finally { done(); }
});
