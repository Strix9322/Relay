const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// chat.js is a browser script, so only the saving function is taken out of it.
const source = fs.readFileSync(path.join(__dirname, '../src/renderer/chat.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('let historySaveFailed');
const end = source.indexOf('async function hydrateImages');

test('a failed save is sent again, and the notice goes away once it works', async () => {
  let full = true;
  const status = [];
  const timers = [];
  const context = vm.createContext({
    imageSaveQueue: Promise.resolve(), historyImagesNeedPrune: false, savedConvMeta: new Map([['a', 'meta'], ['b', 'meta']]),
    window: { relayHistory: { saveDelta: async () => { if (full) throw new Error('database or disk is full'); } } },
    historyEnabled: () => true, setChatStatus: (message) => status.push(message), localStorage: { removeItem() {} },
    flushSaveConversations: () => {}, setTimeout: (run) => timers.push(run), clearTimeout: () => {},
  });
  vm.runInContext(source.slice(start, end), context);
  const save = () => context.persistHistoryDelta({ upsert: [{ id: 'a' }], order: ['a', 'b'], sources: new Map(), pruneImages: false });

  await save();
  await save();
  assert.deepEqual([...context.savedConvMeta.keys()], ['b']);
  assert.equal(status.length, 1);
  assert.match(status[0], /disk is full/);
  assert.ok(timers.length >= 1);

  full = false;
  await save();
  assert.equal(status.at(-1), '');
});
