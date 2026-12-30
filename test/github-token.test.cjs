const test = require('node:test');
const assert = require('node:assert/strict');
const github = require('../src/main/github-token.cjs');
const { toolsFor } = require('../src/main/agent-tools.cjs');

test('without a saved token commands are left as they are', () => {
  assert.deepEqual(github.env({}), {});
  assert.equal(github.redact('nothing to hide'), 'nothing to hide');
  assert.equal(github.configured(), false);
});

test('the token card is offered only where commands can run', () => {
  const names = (mode, options) => toolsFor(mode, options).map((tool) => tool.function.name);
  assert.ok(names('auto').includes('request_github_token'));
  assert.ok(!names('plan').includes('request_github_token'));
  assert.ok(!names('chat').includes('request_github_token'));
});
