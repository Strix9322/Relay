const test = require('node:test');
const assert = require('node:assert/strict');
const { partitionFor } = require('../src/main/browser.cjs');

test('profiles map to cookie jars: the usual one, a kept named one, or one in memory only', () => {
  assert.equal(partitionFor(undefined), 'persist:relay-browser');
  assert.equal(partitionFor('default'), 'persist:relay-browser');
  assert.equal(partitionFor('profile:work'), 'persist:relay-profile-work');
  assert.equal(partitionFor('private:ab12-cd'), 'relay-private-ab12-cd');
  for (const bad of ['profile:../x', 'private:', 'profile:A B', 'persist:relay-browser', 'x']) assert.equal(partitionFor(bad), 'persist:relay-browser', bad);
});
