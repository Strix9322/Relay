// Every tool description is sent with every message, so growth costs money and attention on each turn. Raise a limit
// only on purpose, together with the change that needs it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { toolsFor } = require('../src/main/agent-tools.cjs');

for (const [mode, limit] of [['chat', 26000], ['auto', 33000]]) {
  test(`tool definitions in ${mode} mode stay within ${limit} characters`, () => {
    const size = JSON.stringify(toolsFor(mode)).length;
    assert.ok(size <= limit, `${size} characters: shorten a description, or load the tools only when needed`);
  });
}
