const test = require('node:test');
const assert = require('node:assert/strict');
const { connectorTitle, toolTitle, describeCall } = require('../src/main/connectors.cjs');
const { connectorEvent } = require('../src/main/cli-helpers.cjs');

test('connector names lose the claude.ai and plugin prefixes', () => {
  assert.equal(connectorTitle('claude_ai_ElevenLabs'), 'ElevenLabs');
  assert.equal(connectorTitle('claude.ai Google Drive'), 'Google Drive');
  assert.equal(connectorTitle('plugin_sales_slack'), 'Slack');
  assert.equal(connectorTitle('Roblox_Studio'), 'Roblox Studio');
});

test('tool names read as a short action', () => {
  assert.equal(toolTitle('creative_generate_speech'), 'Creative generate speech');
  assert.equal(toolTitle('_agents_list'), 'Agents list');
  assert.equal(toolTitle(''), 'tool');
});

test('a Claude Code connector call is shown by its service', () => {
  assert.deepEqual(describeCall({ tool: 'mcp__claude_ai_ElevenLabs__creative_generate_speech' }), { name: 'ElevenLabs', tool: 'Creative generate speech' });
  const events = [];
  connectorEvent((event) => events.push(event), { id: 'a', tool: 'mcp__claude_ai_Canva__create-design' }, true);
  assert.equal(events[0].connector.name, 'Canva');
  assert.equal(events[0].connector.tool, 'create-design');
  assert.equal(events[0].connector.toolTitle, 'Create design');
});

test('a Codex server call keeps its server name', () => {
  assert.equal(describeCall({ server: 'node_repl', tool: 'js' }).name, 'Node Repl');
});
