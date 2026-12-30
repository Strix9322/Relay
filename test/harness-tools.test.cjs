// Claude Code, Codex and the other harnesses use their own file and web tools; Relay's MCP server only adds what is
// Relay's (its panels, cards and browser).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

async function listed(env) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'main', 'relay-mcp.cjs')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', RELAY_BRIDGE_URL: 'http://127.0.0.1:1', RELAY_BRIDGE_TOKEN: 'test', ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    let output = '';
    const answer = new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => { output += chunk; if (output.includes('\n')) resolve(JSON.parse(output.split('\n')[0])); });
      child.on('error', reject);
      child.on('exit', () => reject(new Error('relay-mcp stopped')));
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
    return (await answer).result.tools;
  } finally { child.kill(); }
}
const names = (tools) => tools.map((tool) => tool.name);

test('a harness gets no file or search tools from Relay', { timeout: 20000 }, async () => {
  const tools = await listed({});
  for (const name of ['read_file', 'write_file', 'list_files', 'search_files', 'search_web', 'fetch_url', 'browser_search']) assert.ok(!names(tools).includes(name), name);
  assert.ok(names(tools).includes('browser_open'));
  const pictures = tools.find((tool) => tool.name === 'show_web_images').inputSchema.properties.images.items;
  assert.deepEqual(pictures.required, ['url', 'caption']);
  assert.equal(pictures.properties.query, undefined);
  assert.ok(names(await listed({ RELAY_BROWSER_SEARCH: '1' })).includes('browser_search'), 'the way there when its own search is off');
});

test('a harness helper is given only what Relay adds', { timeout: 20000 }, async () => {
  assert.deepEqual(names(await listed({ RELAY_WORKER_TOOLS: '[]' })), ['permission']);
});
