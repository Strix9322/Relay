const test = require('node:test');
const assert = require('node:assert/strict');
const { insertionText } = require('../src/main/editor-completion-text.cjs');

test('a completion contains only the characters missing at the cursor', () => {
  assert.equal(insertionText('if', 'if', ''), '');
  assert.equal(insertionText('if __name__ == "__main__":', 'if', ''), ' __name__ == "__main__":');
  assert.equal(insertionText('    print("Hello")', '    print(', ')'), '"Hello"');
  assert.equal(insertionText('name.trim()', 'const user = name', ''), '.trim()');
  assert.equal(insertionText('hello_world()', 'hel', ''), 'lo_world()');
});

test('short multiline suggestions retain indentation and discard repeated output', () => {
  assert.equal(insertionText('\r\n    print("Hello")', 'def hello():', ''), '\n    print("Hello")');
  assert.equal(insertionText('hello()\nhello()\nhello()', 'def hello():\n    pass\n', ''), 'hello()');
  assert.equal(insertionText('def fn():\n    first()\n    second()', '', '').split('\n').length, 3);
  assert.equal(insertionText(Array.from({ length: 20 }, (_, i) => 'line' + i).join('\n'), '', '').split('\n').length, 8);
});

