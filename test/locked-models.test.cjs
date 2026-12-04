const test = require('node:test');
const assert = require('node:assert/strict');
const { withLocked } = require('../src/main/cli-helpers.cjs');

test('Models missing from the account stay listed with a lock', () => {
  const day = 86400000;
  const first = withLocked('antigravity', [{ id: 'a', displayName: 'A' }, { id: 'b', displayName: 'B' }], {}, 100 * day);
  assert.equal(first.models.some((model) => model.locked), false);
  const second = withLocked('antigravity', [{ id: 'b', displayName: 'B' }], first.seen, 101 * day);
  assert.deepEqual(second.models.map((model) => [model.id, Boolean(model.locked)]), [['b', false], ['a', true]]);
  assert.equal(withLocked('antigravity', [{ id: 'a', displayName: 'A' }, { id: 'b', displayName: 'B' }], second.seen, 102 * day).models.some((model) => model.locked), false);
  assert.deepEqual(withLocked('antigravity', [{ id: 'b', displayName: 'B' }], second.seen, 300 * day).models.map((model) => model.id), ['b']);
  assert.ok(withLocked('codex', [{ id: 'gpt-6-luna', displayName: 'L' }]).models.find((model) => model.id === 'gpt-6.2-sol').locked);
});
