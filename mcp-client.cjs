const { spawn } = require('node:child_process');

const tools = [
  { name: 'mcp_list_tools', description: 'List the tools of a configured MCP server. Use this before calling the server. Omit server to list configured servers.',
    parameters: { type: 'object', properties: { server: { type: 'string' }, query: { type: 'string', description: 'Filter by tool name or description.' } } } },
  { name: 'mcp_call_tool', description: 'Call a tool returned by mcp_list_tools, using its exact name and arguments. Auto mode runs the call without an approval prompt.',
    parameters: { type: 'object', properties: { server: { type: 'string' }, tool: { type: 'string' }, arguments: { type: 'object' } }, required: ['server', 'tool'] } },
];

// The servers in the usual "mcpServers" format (the one Claude Code, Cursor and others use):
// a local program ({ command, args, env }) or a remote server ({ type: "http", url, headers }), each can be turned off with "disabled".
function stringMap(value, what, keyPattern) {
  if (value == null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 40) throw new Error(`${what} must be an object of up to 40 text values.`);
  for (const [key, item] of Object.entries(value)) {
    if (!keyPattern.test(key) || typeof item !== 'string' || item.length > 8192) throw new Error(`${what}: "${String(key).slice(0, 40)}" is not valid.`);
  }
  return Object.keys(value).length ? { ...value } : undefined;
}
function normalizeServers(value) {
  const servers = value?.mcpServers ?? value;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers) || Object.keys(servers).length > 32) throw new Error('Enter an object with up to 32 MCP servers.');
  return Object.fromEntries(Object.entries(servers).map(([name, spec]) => {
    if (!/^[\w.-]{1,64}$/.test(name)) throw new Error(`"${String(name).slice(0, 40)}": use letters, digits, dots, dashes and underscores for a server name.`);
    if (!spec || typeof spec !== 'object') throw new Error(`${name}: the settings must be an object.`);
    const disabled = spec.disabled === true ? { disabled: true } : {};
    const remote = spec.url != null || ['http', 'streamable-http', 'sse'].includes(spec.type);
    if (remote) {
      let url;
      try { url = new URL(String(spec.url)); } catch { throw new Error(`${name}: enter the server address (https://…).`); }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error(`${name}: the address must start with https:// (or http:// on this computer).`);
      if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error(`${name}: use https:// for a server on another computer.`);
      const headers = stringMap(spec.headers, `${name} headers`, /^[A-Za-z0-9-]{1,100}$/);
      return [name, { type: 'http', url: url.href, ...(headers && { headers }), ...disabled }];
    }
    if (spec.type && spec.type !== 'stdio') throw new Error(`${name}: the type must be "stdio" or "http".`);
    if (typeof spec.command !== 'string' || !spec.command.trim() || spec.command.length > 1024) throw new Error(`${name}: enter the program to start (for example npx, uvx, node or a path to an .exe).`);
    if (spec.args !== undefined && (!Array.isArray(spec.args) || spec.args.length > 64 || spec.args.some(arg => typeof arg !== 'string' || arg.length > 4096))) throw new Error(`${name}: arguments must be a list of text values.`);
    const env = stringMap(spec.env, `${name} environment`, /^[A-Za-z_][A-Za-z0-9_]{0,99}$/);
    const cwd = typeof spec.cwd === 'string' && spec.cwd.trim() ? { cwd: spec.cwd.trim().slice(0, 1024) } : {};
    return [name, { command: spec.command.trim(), args: spec.args ?? [], ...(env && { env }), ...cwd, ...disabled }];
  }));
}
const enabledServers = (servers) => Object.fromEntries(Object.entries(servers).filter(([, spec]) => !spec.disabled));

// A remote server over Streamable HTTP: each request is a POST; the answer is JSON or an event stream.
function connectHttp(spec, signal) {
  signal.throwIfAborted();
  let session = null;
  let closed = false;
  let id = 0;
  const controller = new AbortController();
  const abort = () => close();
  signal.addEventListener('abort', abort, { once: true });
  function close() {
    if (closed) return;
    closed = true;
    controller.abort();
    signal.removeEventListener('abort', abort);
    if (session) void fetch(spec.url, { method: 'DELETE', headers: { ...(spec.headers ?? {}), 'Mcp-Session-Id': session } }).catch(() => {});
  }
  async function post(body, timeout) {
    if (closed) throw new Error('MCP server disconnected.');
    const response = await fetch(spec.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
      headers: { ...(spec.headers ?? {}), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(session && { 'Mcp-Session-Id': session }) },
      body: JSON.stringify(body),
    });
    session = response.headers.get('mcp-session-id') ?? session;
    if (response.status === 401 || response.status === 403) throw new Error('The MCP server refused access (HTTP ' + response.status + '). Check the authorization header.');
    if (!response.ok && response.status !== 202) throw new Error('The MCP server answered HTTP ' + response.status + '.');
    return response;
  }
  async function request(method, params, timeout = 15000) {
    const requestId = ++id;
    const response = await post({ jsonrpc: '2.0', id: requestId, method, params }, timeout);
    const type = response.headers.get('content-type') ?? '';
    let message = null;
    if (type.includes('text/event-stream')) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!message) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 4_000_000) throw new Error('MCP response exceeded the size limit.');
        let end;
        while (!message && (end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
          try { const parsed = JSON.parse(data); if (parsed?.id === requestId) message = parsed; } catch { /* another event */ }
        }
      }
      void reader.cancel().catch(() => {});
    } else {
      const text = await response.text();
      if (text.length > 4_000_000) throw new Error('MCP response exceeded the size limit.');
      const parsed = JSON.parse(text);
      message = Array.isArray(parsed) ? parsed.find(item => item?.id === requestId) : parsed;
    }
    if (!message) throw new Error('The MCP server sent no answer.');
    if (message.error) throw new Error(String(message.error.message).slice(0, 400));
    return message.result;
  }
  return { close, request, async ready() {
    const result = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Relay', version: '1.0' } });
    if (!result?.capabilities?.tools) throw new Error('The MCP server did not advertise tools.');
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, 10000).catch(() => {});
  } };
}

// Starts a server, lists its tools and stops it again: the "Test" button in Settings.
async function testServer(spec, cwd) {
  const signal = AbortSignal.timeout(30000);
  const client = spec.type === 'http' ? connectHttp(spec, signal) : connect(spec, cwd, signal);
  try {
    await client.ready();
    const names = [];
    let cursor;
    for (let page = 0; page < 5; page++) {
      const result = await client.request('tools/list', cursor ? { cursor } : {});
      names.push(...(result?.tools ?? []).map(tool => tool?.name).filter(name => typeof name === 'string'));
      cursor = result?.nextCursor;
      if (!cursor) break;
    }
    return { ok: true, tools: names.slice(0, 200) };
  } catch (error) {
    return { ok: false, error: signal.aborted ? 'The server did not answer within 30 seconds.' : error.message };
  } finally { client.close(); }
}

function connect(spec, cwd, signal) {
  signal.throwIfAborted();
  const env = { ...process.env, ...(spec.env ?? {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  // npx, uvx and other .cmd launchers need the shell on Windows; the arguments are quoted for it.
  const shell = process.platform === 'win32' && !/\.exe$/i.test(spec.command);
  const quote = (value) => (/^[\w@%+=:,./\\-]+$/.test(value) ? value : '"' + value.replace(/"/g, '\\"') + '"');
  const child = shell
    ? spawn([spec.command, ...spec.args].map(quote).join(' '), { cwd: spec.cwd || cwd, env, windowsHide: true, shell: true, stdio: ['pipe', 'pipe', 'ignore'] })
    : spawn(spec.command, spec.args, { cwd: spec.cwd || cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let closed = false;
  let id = 0;
  let buffer = '';
  function close(reason = 'MCP server disconnected.') {
    if (closed) return;
    closed = true;
    child.kill();
    signal.removeEventListener('abort', abort);
    for (const request of pending.values()) request(new Error(reason));
  }
  const abort = () => close('Stopped.');
  signal.addEventListener('abort', abort, { once: true });
  child.on('error', error => close('Could not launch MCP server: ' + error.message));
  child.on('close', () => close());
  child.stdin.on('error', () => close());
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 4_000_000) { close('MCP response exceeded the size limit.'); return; }
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message?.jsonrpc !== '2.0') continue;
      if (message.method && message.id != null) {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: message.id,
          ...(message.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Method not supported' } }) }) + '\n');
      } else pending.get(message.id)?.(message.error ? new Error(String(message.error.message).slice(0, 400)) : null, message.result);
    }
  });
  function request(method, params, timeout = 10000) {
    if (closed) return Promise.reject(new Error('MCP server disconnected.'));
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close('MCP server timed out.'), timeout);
      pending.set(requestId, (error, result) => {
        clearTimeout(timer);
        pending.delete(requestId);
        if (error) reject(error); else resolve(result);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n');
    });
  }
  return { close, request, async ready() {
    const result = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Relay', version: '1.0' } });
    if (!result?.capabilities?.tools) throw new Error('The MCP server did not advertise tools.');
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  } };
}

function createMcpTurn(allServers, cwd, signal) {
  const servers = enabledServers(allServers);
  const clients = new Map();
  const listed = new Map();
  return {
    enabled: Object.keys(servers).length > 0,
    close() { for (const client of clients.values()) client.close(); },
    async run(name, args, approve, report, mode) {
      try {
        if (name === 'mcp_list_tools' && !args?.server) return { servers: Object.keys(servers) };
        if (!Object.hasOwn(servers, args?.server)) return { error: 'Unknown MCP server.' };
        const server = args.server;
        if (name === 'mcp_list_tools') {
          if (!clients.has(server)) {
            const client = servers[server].type === 'http' ? connectHttp(servers[server], signal) : connect(servers[server], cwd, signal);
            clients.set(server, client);
            try { await client.ready(); } catch (error) {
              client.close();
              clients.delete(server);
              throw error;
            }
          }
          const capabilities = [];
          let cursor;
          for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
            const page = await clients.get(server).request('tools/list', cursor ? { cursor } : {});
            capabilities.push(...(page?.tools ?? []));
            cursor = page?.nextCursor;
            if (!cursor || capabilities.length >= 200) break;
          }
          const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
          const matches = capabilities.filter(tool => typeof tool?.name === 'string' &&
            `${tool.name} ${tool.description ?? ''}`.toLowerCase().includes(query));
          const tools = [];
          let budget = 17000;
          for (const { name, description, inputSchema } of matches) {
            const tool = {
              name, description: typeof description === 'string' ? description.slice(0, 600) : '',
              inputSchema,
            };
            const size = JSON.stringify(tool).length;
            if (size > budget && tools.length) break;
            if (size > budget) continue;
            budget -= size + 1;
            tools.push(tool);
          }
          const allowedTools = listed.get(server) ?? new Set();
          for (const tool of tools) allowedTools.add(tool.name);
          listed.set(server, allowedTools);
      report({ label: 'Using MCP · Loaded Tools · ' + server });
          return { tools, ...(cursor || tools.length < matches.length ? { note: 'Tool list shortened. Use query to find a specific tool.' } : {}) };
        }
        if (!listed.get(server)?.has(args.tool)) return { error: 'List the server tools before calling one.' };
        const input = args.arguments ?? {};
        if (typeof input !== 'object' || Array.isArray(input)) return { error: 'MCP arguments must be an object.' };
        if (mode !== 'auto' && !await approve({ title: 'Approve MCP tool', subject: server + ' / ' + args.tool,
          description: 'Allow Relay to call this tool?', preview: JSON.stringify(input).slice(0, 2000) })) return { error: 'MCP tool call declined.' };
        signal.throwIfAborted();
        report({ label: 'Using MCP · ' + server + ' / ' + args.tool });
        const result = await clients.get(server).request('tools/call', { name: args.tool, arguments: input }, 90000);
        const image = result?.content?.find(block => block.type === 'image' && /^image\/(?:png|jpeg|webp)$/.test(block.mimeType));
        const text = (result?.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n');
        return { text: (text || JSON.stringify(result?.structuredContent ?? '')).slice(0, 20000),
          ...(result?.isError && { error: 'MCP tool reported an error.' }),
          ...(image && { image: image.data, image_mime: image.mimeType, caption: 'Image returned by ' + server }) };
      } catch (error) { return { error: error.message }; }
    },
  };
}

module.exports = { normalizeServers, createMcpTurn, testServer, tools };
