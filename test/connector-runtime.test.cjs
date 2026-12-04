'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { createConnectorRuntime } = require('../src/main/connectors/index.cjs');

test('connector runtime blocks unverified endpoints, connects after verification, enforces permissions, and logs metadata only', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer my-secret-api-key') {
        res.writeHead(401);
        res.end('Unauthorized');
        return;
      }
      const msg = JSON.parse(body || '{}');
      if (msg.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      if (msg.method === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'test-http' } } }));
        return;
      }
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [
              { name: 'list_notes', description: 'List notes', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
              { name: 'delete_note', description: 'Delete a note', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },
            ],
          },
        }));
        return;
      }
      if (msg.method === 'tools/call') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: `ran:${msg.params.name}` }] },
        }));
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-conn-rt-'));

  try {
    const rt = createConnectorRuntime({ userDataDir: tmpDir, appRootDir: tmpDir });

    // Unverified built-in connector cannot be enabled in a project before confirmation
    const blocked = rt.toggleProjectConnector('RelayProjects', 'notion', true);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.needsVerification, true);

    // Local stdio install requires explicit approved: true
    await assert.rejects(
      () => rt.installStdioPackage('mcp-filesystem', { approved: false }),
      /approval/i
    );

    // Add custom remote connector with API key stored in encrypted secret store
    const added = rt.addCustomConnector({
      connector: {
        id: 'notes-srv',
        name: 'Notes MCP',
        publisher: 'Self',
        description: 'Local test notes MCP',
        category: 'Productivity',
        transport: 'remote-http',
        url: `http://127.0.0.1:${port}/mcp`,
        auth: 'api_key',
        verified: false,
      },
      secrets: { apiKey: 'my-secret-api-key' },
    });
    assert.equal(added.needsVerification, true);

    // Confirm endpoint -> connect -> discover tools
    rt.confirmEndpoint('notes-srv', `http://127.0.0.1:${port}/mcp`);
    const connected = await rt.connectConnector('notes-srv');
    assert.equal(connected.status, 'connected');
    assert.equal(connected.tools.length, 2);

    // Enable for project
    const toggled = rt.toggleProjectConnector('RelayProjects', 'notes-srv', true);
    assert.equal(toggled.ok, true);

    const { specs, bySanitizedName } = await rt.getToolsForProject('C:\\work\\RelayProjects');
    assert.equal(specs.length, 2);
    assert.ok(bySanitizedName.has('notes-srv__list_notes'));
    assert.ok(bySanitizedName.has('notes-srv__delete_note'));

    // Read-only tool runs automatically without calling approve
    let approveCalls = 0;
    const readRes = await rt.executeToolCall(bySanitizedName.get('notes-srv__list_notes'), {}, {
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      approve: async () => { approveCalls++; return true; },
    });
    assert.equal(approveCalls, 0);
    assert.ok(readRes.output.includes('<untrusted_tool_output'));
    assert.ok(readRes.output.includes('ran:list_notes'));

    // Destructive tool prompts approval; declining denies and logs status 'denied'
    const denyRes = await rt.executeToolCall(bySanitizedName.get('notes-srv__delete_note'), { id: '42' }, {
      provider: 'openai',
      model: 'gpt-4.1',
      approve: async () => { approveCalls++; return false; },
    });
    assert.equal(approveCalls, 1);
    assert.equal(denyRes.denied, true);

    const logs = rt.activityLog.query({});
    assert.equal(logs.length, 2);
    assert.equal(logs[0].status, 'denied');
    assert.equal(logs[1].status, 'ok');

    // Ensure secret API key never leaked into registry.json or activity.jsonl
    const regText = fs.readFileSync(path.join(tmpDir, 'connectors', 'registry.json'), 'utf8');
    const logText = fs.readFileSync(path.join(tmpDir, 'connectors', 'activity.jsonl'), 'utf8');
    assert.ok(!regText.includes('my-secret-api-key'));
    assert.ok(!logText.includes('my-secret-api-key'));

    await rt.closeAll();
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
