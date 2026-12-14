const test = require('node:test');
const assert = require('node:assert/strict');
const { nativeSubagents } = require('../src/main/native-subagents.cjs');

function harness(provider) {
  const rows = new Map();
  const tracker = nativeSubagents(provider, ({ subagent }) => rows.set(subagent.id, subagent));
  const send = (type, content, extra) => tracker.toolEvent({ type, message: { content }, ...extra }, name => name);
  return { rows, tracker, send, first: () => [...rows.values()][0] };
}

test('Claude native Agent keeps its step log and pairs background completion with the original call', () => {
  const { rows, send, first } = harness('claude');
  send('assistant', [{ type: 'tool_use', name: 'Agent', id: 'tool', input: { prompt: 'Check the file', run_in_background: true } }]);
  send('system', [], { subtype: 'task_started', tool_use_id: 'tool', task_id: 'task', description: 'Check file' });
  send('assistant', [{ type: 'tool_use', name: 'Read' }], { parent_tool_use_id: 'tool' });
  send('user', [{ type: 'tool_result', tool_use_id: 'tool', content: 'Launched' }]);
  assert.equal(first().status, 'running');
  send('system', [], { subtype: 'task_notification', task_id: 'task', status: 'completed', summary: 'File checked' });
  assert.equal(rows.size, 1);
  assert.equal(first().status, 'completed');
  assert.equal(first().findings, 'File checked');
  assert.deepEqual(first().log.map(step => step.activity), ['Starting assignment', 'Read']);
});

test('Codex correlates app-server spawn and exec wait events by child thread', () => {
  const { rows, tracker, first } = harness('codex');
  tracker.codexItem({ type: 'collabAgentToolCall', tool: 'spawnAgent', receiverThreadIds: ['child'], prompt: 'Check tests', agentsStates: { child: { status: 'running' } } }, true);
  tracker.codexItem({ type: 'subAgentActivity', agentThreadId: 'child', kind: 'started', agentPath: '/tester', model: 'gpt-test' }, true);
  tracker.codexItem({ type: 'collab_agent_tool_call', tool: 'wait', receiver_thread_ids: ['child'], agents_states: { child: { status: 'completed', message: 'Tests pass' } } }, true);
  tracker.codexItem({ type: 'collabAgentToolCall', tool: 'closeAgent', receiverThreadIds: ['child'], agentsStates: { child: { status: 'shutdown' } } }, true);
  assert.equal(rows.size, 1);
  assert.equal(first().model, 'gpt-test');
  assert.equal(first().status, 'completed');
  assert.equal(first().findings, 'Tests pass');
});

test('Antigravity merges invocation updates, and Grok keeps child state separate from its parent', () => {
  const agy = harness('antigravity');
  agy.tracker.antigravityCall('a', { name: 'invoke_subagent', status: 'pending', rawInput: { task: 'Review' } });
  agy.tracker.antigravityCall('a', { name: 'invoke_subagent', status: 'completed', content: [{ content: { text: 'Reviewed' } }] });
  agy.tracker.antigravityCall('x', { name: 'mcp_relay_delegate_subagents', status: 'completed' });
  assert.equal(agy.rows.size, 1);
  assert.equal(agy.first().findings, 'Reviewed');
  const grok = harness('xai');
  grok.send('assistant', [{ type: 'tool_use', name: 'spawn_subagent', id: 'g', input: { prompt: 'Review' } }]);
  grok.send('user', [{ type: 'tool_result', tool_use_id: 'g', content: '{"subagent_id":"child"}' }]);
  assert.equal(grok.first().status, 'running');
  grok.send('agent_notification', [], { subagent_id: 'child', status: 'completed', summary: 'Reviewed' });
  assert.equal(grok.first().status, 'completed');
  assert.equal(grok.first().findings, 'Reviewed');
  grok.send('assistant', [{ type: 'tool_use', name: 'spawn_subagent', id: 'another' }]);
  grok.tracker.finish(true);
  assert.deepEqual([...grok.rows.values()].map(row => row.status), ['completed', 'cancelled']);
});
