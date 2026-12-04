const test = require('node:test');
const assert = require('node:assert/strict');
const { computerRequested } = require('../src/main/computer-tools.cjs');

test('Computer Use: every way of asking for it, and refusing it', () => {
  for (const text of ['teraz uruchom computer use, wejdz w pulpit', 'use computer use', 'nie uzywaj vm tylko computer use', 'nie używaj VM, tylko computer use', 'włącz Computer Use', 'use my computer'])
    assert.equal(computerRequested(text), true, text);
  for (const text of ['nie używaj computer use', 'stop using the computer', 'zrób to bez computer use', 'napisz wiersz'])
    assert.equal(computerRequested(text), false, text);
  assert.equal(computerRequested('zamknij okno', ['użyj computer use']), true);
  assert.equal(computerRequested('zamknij okno', ['użyj computer use', 'nie używaj computer use']), false);
});
