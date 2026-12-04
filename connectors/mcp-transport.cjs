'use strict';

// MCP client supporting both local `stdio` servers and remote Streamable HTTP
// (`remote-http`) servers, producing normalized ToolSpec entries and calling tools
// with timeouts, abort handling, and auth headers.

const { spawn } = require('child_process');
const path = require('path');

const MCP_PROTOCOL_VERSION = '2025-06-18';
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_LIST_PAGES = 25;

function normalizeToolSpec(raw) {
  if (!raw || typeof raw !== 'object' || !raw.name) return null;
  const schema = raw.inputSchema && typeof raw.inputSchema === 'object'
    ? raw.inputSchema
    : { type: 'object', properties: {} };
  const spec = {
    name: String(raw.name),
    description: typeof raw.description === 'string' ? raw.description : '',
    jsonSchema: schema,
  };
  if (raw.annotations && typeof raw.annotations === 'object') {
    spec.annotations = { ...raw.annotations };
  }
  return spec;
}

function formatCallResult(result) {
  if (!result || typeof result !== 'object') {
    return { content: String(result ?? ''), isError: false, raw: result };
  }
  const parts = [];
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item.type === 'resource' && item.resource) {
        if (typeof item.resource.text === 'string') parts.push(item.resource.text);
        else if (item.resource.uri) parts.push(`[resource: ${item.resource.uri}]`);
      } else if (item.type === 'image') {
        parts.push(`[image: ${item.mimeType || 'image/*'}]`);
      } else {
        try { parts.push(JSON.stringify(item)); } catch {}
      }
    }
  } else if (typeof result.content === 'string') {
    parts.push(result.content);
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    try { parts.push(JSON.stringify(result.structuredContent)); } catch {}
  }
  return {
    content: parts.join('\n'),
    isError: Boolean(result.isError),
    raw: result,
  };
}

function expandArgs(args, workspace) {
  if (!Array.isArray(args)) return [];
  const ws = workspace || process.cwd();
  return args.map((a) => String(a).replace(/\$\{workspace\}/g, ws));
}

function parseSseMessages(rawText) {
  const messages = [];
  const events = String(rawText || '').split(/\r?\n\r?\n/);
  for (const evt of events) {
    const dataLines = [];
    for (const line of evt.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      messages.push(JSON.parse(payload));
    } catch {
      // Ignore malformed SSE comment/data frames
    }
  }
  return messages;
}

function parseWwwAuthenticate(headerValue) {
  const out = { raw: String(headerValue || '') };
  if (!headerValue) return out;
  const re = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match;
  while ((match = re.exec(headerValue))) {
    out[match[1]] = match[2];
  }
  return out;
}

async function readResponseTextBounded(res, maxBytes) {
  const limit = maxBytes || DEFAULT_MAX_RESPONSE_BYTES;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > limit) {
      throw new Error(`MCP response exceeded ${limit} byte limit`);
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch {}
        throw new Error(`MCP response exceeded ${limit} byte limit`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks).toString('utf8');
}

function createStdioMcpClient(connector, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const cwd = options.cwd || process.cwd();
  const env = { ...process.env, ...(connector.env || {}), ...(options.env || {}) };

  let proc = null;
  let nextId = 1;
  let buffer = '';
  let initialized = false;
  let closed = false;
  let serverInfo = null;
  const pending = new Map();
  let stderrTail = '';

  function rejectAll(err) {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    pending.clear();
  }

  function sendRaw(obj) {
    if (!proc || closed || !proc.stdin || proc.stdin.destroyed) {
      throw new Error('MCP stdio process is not running');
    }
    proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    // Server-initiated request (e.g., ping)
    if (msg.id !== undefined && msg.method && !Object.prototype.hasOwnProperty.call(msg, 'result') && !msg.error) {
      if (msg.method === 'ping') {
        try { sendRaw({ jsonrpc: '2.0', id: msg.id, result: {} }); } catch {}
      } else {
        try {
          sendRaw({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32601, message: `Method not supported by client: ${msg.method}` },
          });
        } catch {}
      }
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (entry.onAbort && entry.signal) {
        entry.signal.removeEventListener('abort', entry.onAbort);
      }
      if (msg.error) {
        const err = new Error(msg.error.message || 'MCP JSON-RPC error');
        err.code = msg.error.code;
        err.data = msg.error.data;
        entry.reject(err);
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  function ensureStarted() {
    if (proc && !closed) return;
    closed = false;
    const cmd = connector.command;
    const args = expandArgs(connector.args || [], cwd);
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    const needsWinShim = process.platform === 'win32' && !path.isAbsolute(cmd) && !cmd.includes('\\') && !cmd.includes('/') && /^(npx|npm|uvx|pnpm|yarn)$/i.test(cmd);
    const spawnCmd = needsWinShim ? `${cmd}.cmd` : cmd;

    proc = spawn(spawnCmd, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: isWinCmd || needsWinShim,
    });

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        try {
          handleMessage(JSON.parse(line));
        } catch {
          // Ignore non-JSON debug lines on stdout
        }
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-2000);
    });

    proc.on('error', (err) => {
      closed = true;
      rejectAll(err);
    });

    proc.on('exit', (code, sig) => {
      closed = true;
      const tail = stderrTail.trim();
      const detail = tail ? `: ${tail.split('\n').slice(-2).join(' | ')}` : '';
      rejectAll(new Error(`MCP server exited (${code ?? sig})${detail}`));
    });
  }

  function request(method, params, reqOpts = {}) {
    ensureStarted();
    const callTimeout = reqOpts.timeoutMs || timeoutMs;
    const signal = reqOpts.signal || options.signal;
    if (signal && signal.aborted) {
      return Promise.reject(new Error('MCP request aborted'));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          if (onAbort && signal) signal.removeEventListener('abort', onAbort);
          const err = new Error(`MCP request "${method}" timed out after ${callTimeout}ms`);
          err.code = 'ETIMEDOUT';
          reject(err);
        }
      }, callTimeout);

      const onAbort = () => {
        if (pending.has(id)) {
          pending.delete(id);
          clearTimeout(timer);
          reject(new Error(`MCP request "${method}" aborted`));
        }
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      pending.set(id, { resolve, reject, timer, signal, onAbort });
      try {
        sendRaw({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    });
  }

  async function initialize(reqOpts = {}) {
    if (initialized && proc && !closed) return serverInfo;
    const res = await request('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'Relay', version: '1.0.0' },
    }, reqOpts);
    serverInfo = res || {};
    try {
      sendRaw({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    } catch {}
    initialized = true;
    return serverInfo;
  }

  async function listTools(reqOpts = {}) {
    await initialize(reqOpts);
    const specs = [];
    let cursor;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const params = cursor ? { cursor } : {};
      const res = await request('tools/list', params, reqOpts);
      const list = Array.isArray(res?.tools) ? res.tools : [];
      for (const raw of list) {
        const spec = normalizeToolSpec(raw);
        if (spec) specs.push(spec);
      }
      if (!res?.nextCursor || res.nextCursor === cursor) break;
      cursor = res.nextCursor;
    }
    return specs;
  }

  async function callTool(name, args = {}, reqOpts = {}) {
    await initialize(reqOpts);
    const res = await request('tools/call', { name, arguments: args || {} }, reqOpts);
    return formatCallResult(res);
  }

  async function close() {
    closed = true;
    initialized = false;
    rejectAll(new Error('MCP client closed'));
    if (proc) {
      const p = proc;
      proc = null;
      try { p.stdin?.end(); } catch {}
      try { p.kill(); } catch {}
    }
  }

  return {
    transport: 'stdio',
    initialize,
    listTools,
    callTool,
    close,
    getServerInfo: () => serverInfo,
  };
}

function createRemoteHttpMcpClient(connector, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes || DEFAULT_MAX_RESPONSE_BYTES;
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available in this runtime');
  }

  let endpointUrl = connector.url;
  let nextId = 1;
  let sessionId = null;
  let initialized = false;
  let serverInfo = null;

  async function resolveHeaders() {
    const dynamic = typeof options.getHeaders === 'function'
      ? await options.getHeaders()
      : (options.headers || {});
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      ...(dynamic || {}),
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    return headers;
  }

  async function postJsonRpc(payload, reqOpts = {}, targetUrl = endpointUrl) {
    const callTimeout = reqOpts.timeoutMs || timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`MCP HTTP request timed out after ${callTimeout}ms`)), callTimeout);
    const externalSignal = reqOpts.signal || options.signal;
    const onExtAbort = () => controller.abort(new Error('MCP HTTP request aborted'));
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new Error('MCP HTTP request aborted');
      }
      externalSignal.addEventListener('abort', onExtAbort, { once: true });
    }

    try {
      const headers = await resolveHeaders();
      const res = await fetchImpl(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const sid = res.headers?.get?.('mcp-session-id');
      if (sid) sessionId = sid;

      if (res.status === 401 || res.status === 403) {
        const wwwAuth = res.headers?.get?.('www-authenticate') || '';
        const err = new Error(`MCP server authentication required (HTTP ${res.status})`);
        err.status = res.status;
        err.wwwAuthenticate = parseWwwAuthenticate(wwwAuth);
        throw err;
      }

      if (res.status === 202 || res.status === 204) {
        return null;
      }

      const text = await readResponseTextBounded(res, maxResponseBytes);

      if (!res.ok) {
        const err = new Error(`MCP HTTP ${res.status}: ${text.slice(0, 240)}`);
        err.status = res.status;
        throw err;
      }

      const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (contentType.includes('text/event-stream')) {
        const frames = parseSseMessages(text);
        const match = frames.find((f) => f && f.id === payload.id) || frames[frames.length - 1];
        if (!match) throw new Error('MCP SSE response contained no JSON-RPC message');
        if (match.error) {
          const err = new Error(match.error.message || 'MCP JSON-RPC error');
          err.code = match.error.code;
          err.data = match.error.data;
          throw err;
        }
        return match.result;
      }

      if (!text.trim()) return null;
      const parsed = JSON.parse(text);
      if (parsed && parsed.error) {
        const err = new Error(parsed.error.message || 'MCP JSON-RPC error');
        err.code = parsed.error.code;
        err.data = parsed.error.data;
        throw err;
      }
      return parsed?.result;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        const timeoutErr = new Error(`MCP HTTP request timed out after ${callTimeout}ms`);
        timeoutErr.code = 'ETIMEDOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExtAbort);
    }
  }

  async function request(method, params, reqOpts = {}) {
    const id = nextId++;
    return postJsonRpc({ jsonrpc: '2.0', id, method, params }, reqOpts);
  }

  async function initialize(reqOpts = {}) {
    if (initialized) return serverInfo;
    const initParams = {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'Relay', version: '1.0.0' },
    };
    try {
      serverInfo = await request('initialize', initParams, reqOpts) || {};
    } catch (err) {
      if (connector.fallbackUrl && connector.fallbackUrl !== endpointUrl && err.status !== 401 && err.status !== 403) {
        endpointUrl = connector.fallbackUrl;
        sessionId = null;
        serverInfo = await request('initialize', initParams, reqOpts) || {};
      } else {
        throw err;
      }
    }
    try {
      await postJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }, reqOpts);
    } catch {
      // Some servers do not require or acknowledge notifications/initialized
    }
    initialized = true;
    return serverInfo;
  }

  async function listTools(reqOpts = {}) {
    await initialize(reqOpts);
    const specs = [];
    let cursor;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const params = cursor ? { cursor } : {};
      const res = await request('tools/list', params, reqOpts);
      const list = Array.isArray(res?.tools) ? res.tools : [];
      for (const raw of list) {
        const spec = normalizeToolSpec(raw);
        if (spec) specs.push(spec);
      }
      if (!res?.nextCursor || res.nextCursor === cursor) break;
      cursor = res.nextCursor;
    }
    return specs;
  }

  async function callTool(name, args = {}, reqOpts = {}) {
    await initialize(reqOpts);
    const res = await request('tools/call', { name, arguments: args || {} }, reqOpts);
    return formatCallResult(res);
  }

  async function close() {
    if (sessionId) {
      try {
        const headers = await resolveHeaders();
        await fetchImpl(endpointUrl, { method: 'DELETE', headers });
      } catch {}
    }
    sessionId = null;
    initialized = false;
  }

  return {
    transport: 'remote-http',
    initialize,
    listTools,
    callTool,
    close,
    getEndpointUrl: () => endpointUrl,
    getSessionId: () => sessionId,
    getServerInfo: () => serverInfo,
  };
}

function createMcpClient(connector, options = {}) {
  if (!connector || typeof connector !== 'object') {
    throw new Error('Connector definition is required');
  }
  if (connector.transport === 'stdio') {
    return createStdioMcpClient(connector, options);
  }
  if (connector.transport === 'remote-http') {
    return createRemoteHttpMcpClient(connector, options);
  }
  throw new Error(`Unsupported MCP transport: ${connector.transport}`);
}

module.exports = {
  MCP_PROTOCOL_VERSION,
  normalizeToolSpec,
  formatCallResult,
  parseSseMessages,
  parseWwwAuthenticate,
  createStdioMcpClient,
  createRemoteHttpMcpClient,
  createMcpClient,
};
