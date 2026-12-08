const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildVisual } = require('../src/main/visual-spec.cjs');

test('a long quiz keeps every question', () => {
  const questions = Array.from({ length: 50 }, (_, index) => ({ question: 'Question ' + index, options: ['a', 'b'], answer: 0 }));
  assert.equal(buildVisual({ kind: 'quiz', title: 'Long', questions }).spec.questions.length, 50);
});
