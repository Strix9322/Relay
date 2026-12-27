// Chats can be switched while a message waits for a compaction, and it is still sent with its own chat's history.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'chat.js'), 'utf8').replace(/\r\n/g, '\n');

test('waiting for a compaction does not block switching chats', () => {
  const guard = source.match(/if \((activeTurn && \(!activeTurn\.response[^\n]*)\) return;/)[1];
  const blocked = (turn) => Boolean(vm.runInNewContext(guard, { activeTurn: turn }));
  assert.equal(blocked({ response: {}, waitingForCompaction: {} }), false);
  assert.equal(blocked({ response: null }), true);
});

test('nothing sent after the wait reads the history of the chat on screen', () => {
  const after = source.slice(source.indexOf('const own = liveHistory();'), source.indexOf('window.relayBoard?.finishTurn(turn.id, result.boardReadId)'));
  assert.ok(after.includes('aiService.chat('));
  assert.doesNotMatch(after, /\(history\b|\bhistory\./);
});

test('a divider made for a background chat goes before its waiting message', () => {
  const code = source.slice(source.indexOf('function keepCompactDivider'), source.indexOf('const compactingByConv'));
  const context = { appendCompactDivider: () => ({ remove() {}, name: 'divider' }) };
  vm.createContext(context);
  vm.runInContext(code, context);
  const owner = { rows: ['old', 'message', 'reply'] };
  context.keepCompactDivider(owner, '', 'chat', 'message');
  assert.deepEqual(owner.rows.map((row) => row.name ?? row), ['old', 'divider', 'message', 'reply']);
});
