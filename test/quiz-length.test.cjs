const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('a long quiz keeps every question', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/main/visual-spec.cjs'), 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', 'require', source + '
module.exports.cleanQuiz = cleanQuiz;')(module, module.exports, require);
  const asked = Array.from({ length: 50 }, (_, index) => ({ question: 'Question ' + index, options: ['a', 'b'], answer: 0 }));
  assert.equal(module.exports.cleanQuiz(asked).length, 50);
});
