const test = require('node:test');
const assert = require('node:assert/strict');
const { validKey } = require('../src/main/computer-use.cjs');

test('plain keys and common shortcuts are accepted', () => {
  for (const key of ['enter', 'Tab', 'escape', 'f5', 'F12', 'a', '7', 'ctrl+a', 'Ctrl+C', 'ctrl+shift+n', 'alt+f4', 'alt+tab', 'win+e', 'shift+delete', 'ctrl+alt+t', 'ArrowLeft', 'ctrl+home'])
    assert(validKey(key), key);
});

test('commands that open a shell or lock the session are refused', () => {
  for (const key of ['win+r', 'Win+R', 'meta+r', 'win+x', 'win+l', 'ctrl+shift+esc', 'ctrl+shift+escape', 'ctrl+alt+delete', 'alt+ctrl+del'])
    assert(!validKey(key), key);
});

test('nonsense is refused', () => {
  for (const key of ['', 'ctrl+', 'ctrl+shift+alt+win+a', 'hello', 'ctrl+f13', 'x'.repeat(50), 5, null])
    assert(!validKey(key), String(key));
});
