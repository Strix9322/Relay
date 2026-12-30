// The connectors of the model apps (Claude Code, Codex, Antigravity), each read from that app's own environment.
// Relay installs nothing itself: adding, signing in and removing happens in the connectors page of the desktop app.
const { connectorTitle, codexApps } = require('./connectors.cjs');
const { siteOf } = require('./connector-names.cjs');

// Where each desktop app manages its connectors (url) and adds MCP servers (mcpUrl). Claude Code has no settings page
// for MCP servers, so its desktop app opens a Code session with the request typed in; Antigravity has no page links.
const addRequest = 'Add an MCP server to Claude Code with "claude mcp add --scope user". Name and URL or command: ';
const apps = {
  claude: { name: 'Claude Code', app: 'Claude', url: 'claude://claude.ai/customize/connectors',
    mcpUrl: 'claude://code/new?q=' + encodeURIComponent(addRequest), mcpHint: 'Complete the request in Claude and send it.' },
  codex: { name: 'Codex', app: 'ChatGPT', url: 'codex://plugins', mcpUrl: 'codex://settings/mcp-settings' },
  antigravity: { name: 'Antigravity', app: 'Antigravity', url: 'antigravity://', mcpUrl: 'antigravity://',
    hint: 'In Antigravity open Settings → Customizations.', mcpHint: 'In Antigravity open Settings → Customizations → MCP servers.' },
};

// The lines of "claude mcp list": "NAME: address - status".
function parseClaudeList(output) {
  const items = [];
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const match = /^(.+?): (.*) - (.+)$/.exec(line);
    if (!match) continue;
    const [, raw, address, state] = match;
    const site = siteOf(address.split(' ')[0]);
    if (raw === 'relay') continue;
    const plugin = /^plugin:([^:]+):/.exec(raw)?.[1];
    items.push({
      name: raw, title: connectorTitle(raw),
      source: plugin ? plugin + ' plugin' : /^claude\.ai /.test(raw) ? 'claude.ai' : 'MCP server',
      status: /not configured/i.test(state) ? 'off' : /needs auth/i.test(state) ? 'needs-auth' : /connected/i.test(state) && !/failed|not /i.test(state) ? 'connected' : 'failed',
      ...(site && { site }),
    });
  }
  return items;
}

function parseCodexList(output) {
  let list;
  try { list = JSON.parse(output); } catch { return []; }
  return (Array.isArray(list) ? list : []).filter((server) => server?.name && server.name !== 'relay').map((server) => ({
    name: server.name, title: connectorTitle(server.name), source: 'MCP server',
    status: server.enabled === false ? 'off' : server.auth_status === 'not_logged_in' ? 'needs-auth' : 'configured',
    ...(siteOf(server.transport?.url) && { site: siteOf(server.transport.url) }),
  }));
}

// The table of "agy mcp list": NAME  TYPE  STATUS  COMMAND/URL.
function parseAntigravityList(output) {
  return String(output ?? '').split(/\r?\n/).map((line) => /^(\S+)\s+(stdio|http|sse)\s+(\S+)/i.exec(line)).filter((match) => match && match[1] !== 'relay')
    .map(([, name, , state]) => ({ name, title: connectorTitle(name), source: 'MCP server', status: /^enabled$/i.test(state) ? 'configured' : 'off' }));
}

const order = { connected: 0, configured: 1, 'needs-auth': 2, failed: 3, off: 4 };
const sorted = (items) => items.sort((a, b) => order[a.status] - order[b.status] || a.title.localeCompare(b.title));

// cliOutput(id, args) runs that CLI in its own environment and gives its output, or null when it cannot.
function createAppConnectors({ cliOutput }) {
  let cache = null;
  async function read() {
    const [claude, codex, antigravity] = await Promise.all([cliOutput('claude', ['mcp', 'list']), cliOutput('codex', ['mcp', 'list', '--json']), cliOutput('antigravity', ['mcp', 'list'])]);
    const chatgpt = [...codexApps().values()].filter((app) => !/^connector_openai_(?!pages)/.test(String(app.id ?? '')))
      .map((app) => ({ name: app.name, title: app.name, source: 'ChatGPT app', status: 'connected' }));
    const found = {
      claude: claude === null ? null : parseClaudeList(claude),
      codex: codex === null && !chatgpt.length ? null : [...chatgpt, ...parseCodexList(codex)],
      antigravity: antigravity === null ? null : parseAntigravityList(antigravity),
    };
    return Object.entries(apps).map(([id, info]) => ({ id, name: info.name, app: info.app, hint: info.hint ?? '', mcpHint: info.mcpHint ?? '', error: found[id] === null, connectors: sorted(found[id] ?? []) }));
  }
  function list(force = false) {
    if (!force && cache && Date.now() - cache.at < 60000) return cache.value;
    const value = read();
    cache = { at: Date.now(), value };
    value.catch(() => { cache = null; });
    return value;
  }
  return { list };
}

module.exports = { apps, parseClaudeList, parseCodexList, parseAntigravityList, createAppConnectors };
