const test = require('node:test');
const assert = require('node:assert');
const { noteFile, ownChanges } = require('../src/renderer/chat-changes.js');

const changes = [{ path: 'knife/bayonet.py' }, { path: 'village.py' }];

test('two chats in one folder each see their own files', () => {
  const knife = {}, village = {};
  noteFile(knife, 'C:\\Projects\\knife\\bayonet.py');
  noteFile(village, 'village.py');
  assert.deepEqual(ownChanges(knife, changes), [changes[0]]);
  assert.deepEqual(ownChanges(village, changes), [changes[1]]);
});

test('a chat that changed nothing sees nothing', () => {
  assert.deepEqual(ownChanges({}, changes), []);
});

test('a name alone matches, a longer name does not', () => {
  const chat = {};
  noteFile(chat, 'bayonet.py');
  noteFile(chat, 'my-village.py');
  assert.deepEqual(ownChanges(chat, changes), [changes[0]]);
});
