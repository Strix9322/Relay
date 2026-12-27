const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const source = readFileSync(path.join(__dirname, '..', 'src', 'main', 'browser.cjs'), 'utf8');
const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

test('AI browser interactions never steal Electron window focus with page.focus() or focusPage()', () => {
  assert.doesNotMatch(codeOnly, /\bfocusPage\s*\(/);
  assert.doesNotMatch(codeOnly, /\bpage\.focus\s*\(/);
  assert.match(codeOnly, /async function withDebugger\(/);
  assert.match(codeOnly, /Input\.insertText/);
  assert.match(codeOnly, /Input\.dispatchKeyEvent/);
  assert.match(codeOnly, /Input\.dispatchMouseEvent/);
});
