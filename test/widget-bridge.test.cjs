const test = require('node:test');
const assert = require('node:assert');
const { createBridge, storedWidget } = require('../src/renderer/connector-widget.js');

function fake() {
  const sent = [], opened = [], heights = [], calls = [], said = [];
  const bridge = createBridge({
    widget: { server: 's', tool: 'speak', uri: 'ui://s/view', input: { text: 'hi' }, result: { content: 'ready', structuredContent: { id: 7 } } },
    post: (message) => sent.push(message),
    call: async (tool, args) => { calls.push([tool, args]); return { content: [] }; },
    openLink: (url) => opened.push(url),
    resize: (height) => heights.push(height),
    say: (text) => said.push(text),
  });
  return { bridge, sent, opened, heights, calls, said };
}
const rpc = (id, method, params) => ({ jsonrpc: '2.0', ...(id !== undefined && { id }), method, params });

test('answers the handshake, then sends the input and the result', async () => {
  const { bridge, sent } = fake();
  await bridge(rpc(1, 'ui/initialize', { protocolVersion: '2026-01-26' }));
  assert.equal(sent[0].id, 1);
  assert.equal(sent[0].result.protocolVersion, '2026-01-26');
  assert.ok(sent[0].result.hostCapabilities.serverTools);
  await bridge(rpc(undefined, 'ui/notifications/initialized'));
  assert.deepEqual(sent[1], { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: { text: 'hi' } } });
  assert.equal(sent[2].method, 'ui/notifications/tool-result');
  assert.deepEqual(sent[2].params, { content: [{ type: 'text', text: 'ready' }], structuredContent: { id: 7 } });
});

test('forwards tool calls', async () => {
  const { bridge, sent, calls } = fake();
  await bridge(rpc(2, 'tools/call', { name: 'status', arguments: { a: 1 } }));
  assert.deepEqual(calls, [['status', { a: 1 }]]);
  assert.deepEqual(sent[0], { jsonrpc: '2.0', id: 2, result: { content: [] } });
});

test('opens only web links', async () => {
  const { bridge, sent, opened } = fake();
  await bridge(rpc(3, 'ui/open-link', { url: 'https://example.com/a' }));
  await bridge(rpc(4, 'ui/open-link', { url: 'file:///C:/x' }));
  assert.deepEqual(opened, ['https://example.com/a']);
  assert.ok(sent[1].error || sent[1].result.isError);
});

test('a message from the window is only put in the message box', async () => {
  const { bridge, said } = fake();
  await bridge(rpc(5, 'ui/message', { role: 'user', content: [{ type: 'text', text: 'change the voice' }] }));
  assert.deepEqual(said, ['change the voice']);
});

test('keeps the height between 80 and 900', async () => {
  const { bridge, heights } = fake();
  for (const height of [10, 400, 5000, 'x']) await bridge(rpc(undefined, 'ui/notifications/size-changed', { height }));
  assert.deepEqual(heights, [80, 400, 900]);
});

test('unknown requests get an error, junk is ignored', async () => {
  const { bridge, sent } = fake();
  await bridge(rpc(6, 'sampling/createMessage', {}));
  assert.equal(sent[0].error.code, -32601);
  await bridge(null);
  await bridge({ method: 'tools/call', id: 9 });
  assert.equal(sent.length, 1);
});

test('a saved window keeps its data unless it is huge', () => {
  const widget = { id: 'a', server: 's', tool: 't', uri: 'ui://s/v', input: { q: 1 }, result: { content: 'ok', structuredContent: { n: 1 } } };
  assert.deepEqual(storedWidget(widget), widget);
  const huge = storedWidget({ ...widget, result: { content: 'x'.repeat(300000), structuredContent: { n: 1 } } });
  assert.deepEqual(huge.result, { structuredContent: { n: 1 } });
});

test('pictures from Claude Code reach the window in the MCP shape', async () => {
  const claude = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const sent = [];
  const bridge = createBridge({ widget: { result: { content: [claude] } }, post: (message) => sent.push(message), call: async () => ({ content: [claude, { type: 'tool_reference', tool_name: 'x' }, { type: 'text', text: 'ok' }], structuredContent: { a: 1 } }) });
  await bridge(rpc(undefined, 'ui/notifications/initialized'));
  const mcp = { type: 'image', data: 'AAAA', mimeType: 'image/png' };
  assert.deepEqual(sent[1].params.content, [mcp]);
  await bridge(rpc(1, 'tools/call', { name: 'job' }));
  assert.deepEqual(sent[2].result, { content: [mcp, { type: 'text', text: 'ok' }], structuredContent: { a: 1 } });
});
