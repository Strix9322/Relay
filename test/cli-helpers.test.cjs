const test = require('node:test');
const assert = require('node:assert/strict');
const { connectorEvent, reportWebSearch } = require('../src/main/cli-helpers.cjs');

test('connector events report the running and the finished state', () => {
  const events = [];
  connectorEvent((event) => events.push(event), { id: '1', tool: 'mcp__Roblox_Studio__execute_luau' }, true);
  connectorEvent((event) => events.push(event), { id: '1', tool: 'mcp__Roblox_Studio__execute_luau', error: true }, false);
  assert.deepEqual(events.map((event) => event.connector.status), ['Running', 'Failed']);
  assert.equal(events[0].connector.tool, 'execute_luau');
});

test('web search progress is reported with the query', () => {
  const events = [];
  reportWebSearch((event) => events.push(event), 'gpt pricing', true);
  reportWebSearch((event) => events.push(event), 'gpt pricing', false);
  assert.equal(events[0].searchQuery, 'gpt pricing');
  assert.equal(events[0].label, 'Using Web · Searching…');
  assert.equal(events[1].label, 'Using Web · Searched for “gpt pricing”');
});
