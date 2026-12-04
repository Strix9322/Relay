const test = require('node:test');
const assert = require('node:assert/strict');
global.document = { createElement: () => ({ classList: { contains() { return false; } }, append() {}, setAttribute() {}, dataset: {} }) };
const { shortenPaths } = require('../src/renderer/activity-view.js');
const B = String.fromCharCode(92);

test('paths shrink to the file name', () => {
  assert.equal(shortenPaths('Read .' + B + 'hellish_hammer' + B + 'render.png'), 'Read render.png');
  assert.equal(shortenPaths('Edit src/a/b.js'), 'Edit b.js');
  assert.equal(shortenPaths('Write C:' + B + 'Users' + B + 'test' + B + 'radio.blend'), 'Write radio.blend');
});

test('URLs and plain text with a slash are left alone', () => {
  assert.equal(shortenPaths('Fetching https://developers.openai.com/api/docs/pricing'), 'Fetching https://developers.openai.com/api/docs/pricing');
  assert.equal(shortenPaths('Searched the web for "a/b testing"'), 'Searched the web for "a/b testing"');
});
