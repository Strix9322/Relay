const test = require('node:test');
const assert = require('node:assert/strict');
const { codesFor, scancodesForText, scancodesForCombo } = require('../src/main/vm-display.cjs');

test('a key press and release become make and break scancodes', () => {
  assert.deepEqual(codesFor('KeyA', true), [0x1e]);
  assert.deepEqual(codesFor('KeyA', false), [0x9e]);
  assert.deepEqual(codesFor('ArrowUp', true), [0xe0, 0x48], 'grey keys carry the 0xE0 prefix');
  assert.deepEqual(codesFor('ArrowUp', false), [0xe0, 0xc8]);
  assert.deepEqual(codesFor('NoSuchKey', true), []);
});

test('text is typed with Shift around capitals and symbols', () => {
  assert.deepEqual(scancodesForText('a').codes, [0x1e, 0x9e]);
  assert.deepEqual(scancodesForText('A').codes, [0x2a, 0x1e, 0x9e, 0xaa]);
  assert.deepEqual(scancodesForText('!').codes, [0x2a, 0x02, 0x82, 0xaa]);
  assert.deepEqual(scancodesForText('a\n').codes.slice(-2), [0x1c, 0x9c], 'a newline is Enter');
  const polish = scancodesForText('zażółć');
  assert.equal(polish.skipped, 4, 'letters a US keyboard has no key for are counted, not typed wrongly');
});

test('combinations go down in order and come up in reverse', () => {
  assert.deepEqual(scancodesForCombo('ctrl+alt+t'), [0x1d, 0x38, 0x14, 0x94, 0xb8, 0x9d]);
  assert.deepEqual(scancodesForCombo('enter'), [0x1c, 0x9c]);
  assert.deepEqual(scancodesForCombo('ctrl+alt+delete'), [0x1d, 0x38, 0xe0, 0x53, 0xe0, 0xd3, 0xb8, 0x9d]);
  assert.deepEqual(scancodesForCombo('F5'), [0x3f, 0xbf]);
  assert.throws(() => scancodesForCombo('ctrl+banana'), /Unknown key/);
});
