// Connectors the user has already connected in Claude Code (the claude.ai connectors of the account, MCP servers and
// plugins) and in Codex (the ChatGPT apps). Relay lists them, shows their calls as "Using ElevenLabs" and lets the agents
// use them: the CLI agents bring their own connection, so nothing is signed in again here.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

// "claude_ai_ElevenLabs" -> "ElevenLabs", "plugin_sales_slack" -> "Slack", "Roblox_Studio" -> "Roblox Studio".
function connectorTitle(raw) {
  let name = String(raw ?? '').trim()
    .replace(/^claude[ _.]?ai[ _:]+/i, '')
    .replace(/^plugin[_:][a-z0-9-]+[_:]/i, '')
    .replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (name && name === name.toLowerCase()) name = name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  return name;
}
// "creative_generate_speech" -> "Generate speech" (the group before the verb is dropped when the name has three parts).
function toolTitle(raw) {
  const words = String(raw ?? '').replace(/^_+/, '').split(/[_\-.]+/).filter(Boolean);
  if (!words.length) return 'tool';
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ChatGPT apps known to Codex: namespace ("elevenlabs") -> { name: "ElevenLabs", id }. Read from Codex's own cache.
let appCache = null;
function codexApps() {
  if (appCache && Date.now() - appCache.at < 60000) return appCache.value;
  const value = new Map();
  try {
    const dir = path.join(codexHome(), 'cache', 'codex_apps_tools');
    const files = fs.readdirSync(dir).filter((file) => file.endsWith('.json'));
    files.sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
    const data = files.length ? readJson(path.join(dir, files[0])) : null;
    for (const tool of data?.tools ?? []) {
      const space = String(tool.tool_namespace ?? '').replace(/^codex_apps__/, '');
      if (space && tool.connector_name && !value.has(space)) value.set(space, { name: String(tool.connector_name), id: tool.connector_id, space });
    }
  } catch { /* no Codex cache: no apps to list */ }
  appCache = { at: Date.now(), value };
  return value;
}
// The built-in OpenAI services of Codex are not connectors the user connected.
const internalApp = (app) => /^connector_openai_/.test(String(app.id ?? '')) && app.id !== 'connector_openai_pages';

// Everything the user can use: [{ provider, name, title, status, source, appId? }].
function listConnectors() {
  const items = [];
  const claude = readJson(path.join(os.homedir(), '.claude.json')) ?? {};
  const needsAuth = readJson(path.join(os.homedir(), '.claude', 'mcp-needs-auth-cache.json')) ?? {};
  for (const name of Array.isArray(claude.claudeAiMcpEverConnected) ? claude.claudeAiMcpEverConnected : [])
    items.push({ provider: 'claude', name, title: connectorTitle(name), source: 'claude.ai', status: needsAuth[name] ? 'needs-auth' : 'connected' });
  for (const name of Object.keys(claude.mcpServers ?? {}))
    items.push({ provider: 'claude', name, title: connectorTitle(name), source: 'mcp', status: needsAuth[name] ? 'needs-auth' : 'connected' });
  for (const app of codexApps().values()) {
    if (internalApp(app)) continue;
    items.push({ provider: 'codex', name: app.name, title: app.name, source: 'chatgpt', status: 'connected', appId: app.id });
  }
  return items;
}

// What the page shows for a connector call: { name: "ElevenLabs", tool: "Generate speech" }.
function describeCall(item) {
  const server = String(item.server ?? '');
  const parts = String(item.tool ?? 'tool').split('__');
  let tool = parts.pop() || 'tool';
  let name = parts.pop() || server || 'MCP';
  if (name === 'codex_apps' || server === 'codex_apps') {
    // "elevenlabs_agents_list": the app is the namespace the tool starts with.
    const key = tool.replace(/^_+/, '');
    const app = [...codexApps().values()].sort((a, b) => b.space.length - a.space.length).find((entry) => key === entry.space || key.startsWith(entry.space + '_'));
    if (app) { name = app.name; tool = key.slice(app.space.length).replace(/^_+/, '') || key; }
    else name = connectorTitle(parts.pop() || 'ChatGPT app');
  } else name = connectorTitle(name);
  return { name: name || 'Connector', tool: toolTitle(tool) };
}

const plain = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// The connector the model named: exact title first, then a title that contains it (or is contained in it).
function findConnector(list, wanted) {
  const key = plain(wanted);
  if (!key) return null;
  const usable = list.filter((item) => item.status === 'connected');
  return usable.find((item) => plain(item.title) === key) ?? usable.find((item) => plain(item.title).includes(key) || key.includes(plain(item.title))) ?? null;
}

// The tool that lets Relay's own models (any API provider, Ollama) use the connectors: the work is done by Claude Code or
// Codex, which hold the connection, and only the result comes back.
function connectorTool(list) {
  const names = [...new Set(list.map((item) => item.title))];
  return { type: 'function', function: {
    name: 'use_connector',
    description: 'Use one of the user\'s connected services (connectors from their Claude Code and ChatGPT accounts) to carry out a request: ' + names.join(', ')
      + '. Give the connector name and a complete, self-contained request with every detail it needs (ids, names, text, files). Relay runs it through the user\'s own subscription and returns what the connector did. Use it only when the user asks for that service or the task clearly needs it.',
    parameters: { type: 'object', properties: {
      connector: { type: 'string', description: 'The connector name, for example ' + (names[0] ?? 'ElevenLabs') },
      request: { type: 'string', description: 'What to do with it, complete and self-contained.' },
    }, required: ['connector', 'request'] },
  } };
}

module.exports = { codexHome, connectorTitle, toolTitle, listConnectors, describeCall, codexApps, findConnector, connectorTool };
