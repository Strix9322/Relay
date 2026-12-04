'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { createMcpClient } = require('../src/main/connectors/mcp-transport.cjs');

test('stdio MCP client initializes, paginates tools/list, calls tools, and enforces timeouts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-mcp-stdio-'));
  const serverPath = path.join(dir, 'fake-mcp-server.cjs');
  fs.writeFileSync(serverPath, `
'use strict';
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\\n')) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { protocolVersion: '2025-06-18', serverInfo: { name: 'fake-stdio', version: '1.0.0' }, capabilities: { tools: {} } },
      }) + '\\n');
    } else if (msg.method === 'tools/list') {
      if (!msg.params?.cursor) {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [{ name: 'echo', description: 'Echo input', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }],
            nextCursor: 'page2',
          },
        }) + '\\n');
      } else {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [{ name: 'slow_op', description: 'Slow tool', inputSchema: { type: 'object', properties: {} } }],
          },
        }) + '\\n');
      }
    } else if (msg.method === 'tools/call') {
      if (msg.params.name === 'echo') {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: 'ECHO:' + (msg.params.arguments?.text || '') }] },
        }) + '\\n');
      } else if (msg.params.name === 'slow_op') {
        setTimeout(() => {
          process.stdout.write(JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { content: [{ type: 'text', text: 'done' }] },
          }) + '\\n');
        }, 600);
      }
    }
  }
});
`, 'utf8');

  const client = createMcpClient({
    id: 'fake-stdio',
    transport: 'stdio',
    command: process.execPath,
    args: [serverPath],
  }, {
    env: { ELECTRON_RUN_AS_NODE: '1' },
    timeoutMs: 5000,
  });

  try {
    const tools = await client.listTools();
    assert.equal(tools.length, 2);
    assert.deepEqual(tools.map((t) => t.name), ['echo', 'slow_op']);
    assert.equal(tools[0].jsonSchema.type, 'object');

    const callRes = await client.callTool('echo', { text: 'hello world' });
    assert.equal(callRes.isError, false);
    assert.equal(callRes.content, 'ECHO:hello world');

    await assert.rejects(
      () => client.callTool('slow_op', {}, { timeoutMs: 80 }),
      /timed out/i
    );
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('remote-http MCP client supports JSON + SSE responses, session header, bearer auth, fallback URL, and 401 detection', async () => {
  const seenAuth = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seenAuth.push(req.headers.authorization || '');
      if (req.url === '/mcp/v1') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('elicitation required');
        return;
      }
      if (req.url === '/mcp/protected') {
        res.writeHead(401, {
          'WWW-Authenticate': 'Bearer resource_metadata="http://127.0.0.1/.well-known/oauth-protected-resource"',
        });
        res.end('Unauthorized');
        return;
      }
      if (req.method === 'DELETE') {
        res.writeHead(204);
        res.end();
        return;
      }
      const msg = JSON.parse(body || '{}');
      if (msg.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      if (msg.method === 'initialize') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': 'sess-123',
        });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { protocolVersion: '2025-06-18', serverInfo: { name: 'fake-remote', version: '1.0.0' } },
        }));
        return;
      }
      if (msg.method === 'tools/list') {
        // Return via SSE framing to verify text/event-stream parsing
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('event: message\n');
        res.write('data: ' + JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [{
              name: 'search_threads',
              description: 'Search Gmail threads',
              inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
              annotations: { readOnlyHint: true },
            }],
          },
        }) + '\n\n');
        res.end();
        return;
      }
      if (msg.method === 'tools/call') {
        assert.equal(req.headers['mcp-session-id'], 'sess-123');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: `found:${msg.params.arguments.q}` }] },
        }));
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const client = createMcpClient({
      id: 'gmail',
      transport: 'remote-http',
      url: `http://127.0.0.1:${port}/mcp/v1`,
      fallbackUrl: `http://127.0.0.1:${port}/mcp/v1self`,
    }, {
      headers: { Authorization: 'Bearer test-token-xyz' },
      timeoutMs: 5000,
    });

    const tools = await client.listTools();
    assert.equal(client.getEndpointUrl(), `http://127.0.0.1:${port}/mcp/v1self`);
    assert.equal(client.getSessionId(), 'sess-123');
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, 'search_threads');
    assert.equal(tools[0].annotations.readOnlyHint, true);

    const callRes = await client.callTool('search_threads', { q: 'invoice' });
    assert.equal(callRes.content, 'found:invoice');
    assert.ok(seenAuth.every((h) => h === 'Bearer test-token-xyz'));
    await client.close();

    // Verify 401 returns parsed WWW-Authenticate metadata
    const authClient = createMcpClient({
      id: 'protected',
      transport: 'remote-http',
      url: `http://127.0.0.1:${port}/mcp/protected`,
    });
    await assert.rejects(
      () => authClient.initialize(),
      (err) => err.status === 401 && err.wwwAuthenticate?.resource_metadata === 'http://127.0.0.1/.well-known/oauth-protected-resource'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
