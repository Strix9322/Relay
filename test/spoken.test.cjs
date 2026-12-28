const test = require('node:test');
const assert = require('node:assert');
const spoken = require('../src/renderer/spoken.js');

test('dictated text is marked for the model, typed text is not', () => {
  spoken.forget();
  spoken.remember(' zrób zielony i biały ');
  const parts = spoken.take('Proszę: zrób zielony i biały');
  assert.deepStrictEqual(parts, ['zrób zielony i biały']);
  assert.strictEqual(spoken.mark('Proszę: zrób zielony i biały', parts), 'Proszę: 🎤 (speech to text) *zrób zielony i biały*');
  assert.deepStrictEqual(spoken.take('zrób zielony i biały'), []); // it left with the message
});

test('a dictation edited away is not claimed, and a returned message keeps its mark', () => {
  spoken.forget();
  spoken.remember('jeden dwa');
  assert.deepStrictEqual(spoken.take('zupełnie co innego'), []);
  const parts = spoken.take('jeden dwa');
  spoken.restore(parts);
  assert.deepStrictEqual(spoken.take('jeden dwa'), ['jeden dwa']);
  assert.strictEqual(spoken.mark('bez dyktowania', []), 'bez dyktowania');
});
