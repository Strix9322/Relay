const test = require('node:test');
const assert = require('node:assert');
const { prepareNote } = require('../src/main/session-notes.cjs');

test('a session gets each instruction once, then only what is new or changed', () => {
  const first = prepareNote(['rules', 'web on', false], undefined);
  assert.strictEqual(first.text, 'rules\n\nweb on');
  const same = prepareNote(['rules', 'web on'], first.hashes);
  assert.strictEqual(same.text, '');
  assert.strictEqual(same.full, 'rules\n\nweb on');
  const off = prepareNote(['rules', 'web off'], same.hashes);
  assert.strictEqual(off.text, 'web off');
  // Switching back is a change again.
  assert.strictEqual(prepareNote(['rules', 'web on'], off.hashes).text, 'web on');
  assert.strictEqual(prepareNote('one string', undefined).text, 'one string');
  assert.strictEqual(prepareNote(undefined, undefined).text, '');
});
