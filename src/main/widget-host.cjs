'use strict';
// Connector windows (MCP Apps). Relay asks the user's own Claude Code, with control requests and no model call, which
// window a tool has, for the window's page and to run the tools the window uses. Sign-ins stay inside Claude Code.

const MAX_HTML = 2 * 1024 * 1024;
// A tool that only looks something up runs without a question. Everything else may change data or cost credits.
const READING = /^(?:(?:creative|agents|account)_)?(?:get|list|search|read|show|check|poll|estimate|describe)(?:[_-]|$)/i;

const normalName = (name) => String(name).replace(/[^A-Za-z0-9_-]/g, '_');
const uriOf = (tool) => {
  const uri = tool?._meta?.ui?.resourceUri ?? tool?._meta?.['ui/resourceUri'];
  return typeof uri === 'string' && uri.startsWith('ui://') ? uri : null;
};
const refused = (text) => ({ isError: true, content: [{ type: 'text', text }] });

// The content security policy of a window, from the sites its connector names. Only https and wss sites are accepted.
function widgetCsp(csp = {}) {
  const sites = (list) => (Array.isArray(list) ? list : []).filter((site) => typeof site === 'string' && /^(?:https|wss):\/\/(?:\*\.)?[a-z0-9.-]+(?::\d+)?$/i.test(site)).slice(0, 40);
  const files = sites(csp.resourceDomains);
  const join = (...parts) => parts.flat().join(' ');
  const or = (list) => (list.length ? list.join(' ') : "'none'");
  return [
    "default-src 'none'",
    'script-src ' + join("'unsafe-inline'", "'unsafe-eval'", 'blob:', files),
    'style-src ' + join("'unsafe-inline'", files),
    'img-src ' + join('data:', 'blob:', files),
    'media-src ' + join('data:', 'blob:', files),
    'font-src ' + join("'self'", 'data:', files),
    'worker-src blob:',
    'connect-src ' + or(sites(csp.connectDomains)),
    'frame-src ' + or(sites(csp.frameDomains)),
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ') + ';';
}

// start() opens a Claude Code process and gives { request(request), close() }. approve({ server, tool, args }) asks the user.
function createWidgetHost({ start, approve, idle = 60000, wait = 2000 }) {
  let client = null;
  let timer = null;
  let busy = 0;
  let cache = null;
  const pages = new Map();

  function close() {
    clearTimeout(timer);
    const open = client;
    client = null;
    void open?.then((value) => value.close(), () => {});
  }
  async function request(message) {
    clearTimeout(timer);
    busy++;
    try {
      client ??= start();
      return await (await client).request(message);
    } catch (error) {
      // A process that failed is not used again.
      if (!error?.answered) close();
      throw error;
    } finally {
      if (--busy === 0 && client) { timer = setTimeout(close, idle); timer.unref?.(); }
    }
  }
  // The connectors and their tools; kept ten minutes. A connector still connecting is waited for.
  async function servers(fresh = false) {
    if (!fresh && cache && Date.now() - cache.at < 600000) return cache.list;
    let list = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      list = (await request({ subtype: 'mcp_status' }))?.mcpServers ?? [];
      if (list.length && !list.some((server) => server.status === 'pending')) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    cache = { at: Date.now(), list };
    return list;
  }
  const serverNamed = async (name) => (await servers()).find((server) => server.name === name);

  async function describe(toolName) {
    const match = /^mcp__(.+?)__(.+)$/.exec(String(toolName));
    if (!match || match[1] === 'relay') return null;
    const server = (await servers()).find((entry) => normalName(entry.name) === match[1]);
    const tool = server?.tools?.find((entry) => entry.name === match[2]);
    const uri = uriOf(tool);
    return uri ? { server: server.name, tool: tool.name, uri } : null;
  }

  async function read({ server, uri } = {}) {
    const entry = await serverNamed(server);
    if (typeof uri !== 'string' || !entry?.tools?.some((tool) => uriOf(tool) === uri)) throw new Error('This connector has no such window.');
    const key = server + '\n' + uri;
    if (pages.has(key)) return pages.get(key);
    const answer = await request({ subtype: 'mcp_read_resource', serverName: server, uri });
    const content = answer?.contents?.find((item) => item.uri === uri) ?? answer?.contents?.[0];
    const html = typeof content?.text === 'string' ? content.text : typeof content?.blob === 'string' ? Buffer.from(content.blob, 'base64').toString('utf8') : '';
    if (!html || !String(content.mimeType ?? '').startsWith('text/html')) throw new Error('The connector window could not be read.');
    if (Buffer.byteLength(html) > MAX_HTML) throw new Error('The connector window is too large.');
    const page = { html, csp: content._meta?.ui?.csp ?? {} };
    pages.set(key, page);
    return page;
  }

  const isReading = (tool) => !tool.annotations?.destructive && (tool.annotations?.readOnly === true || READING.test(tool.name));
  // Whether a call needs the user's yes first (the phone asks on its own screen, then calls with approved = true).
  async function needsApproval({ server, uri } = {}, name) {
    const entry = await serverNamed(server);
    const tool = entry?.tools?.find((item) => item.name === name);
    return Boolean(tool && entry.tools.some((item) => uriOf(item) === uri) && !isReading(tool));
  }

  async function call({ server, uri } = {}, name, args = {}, approved = false) {
    const entry = await serverNamed(server);
    if (!entry?.tools?.some((tool) => uriOf(tool) === uri)) return refused('Unknown connector window.');
    const tool = entry.tools.find((item) => item.name === name);
    const visibility = tool?._meta?.ui?.visibility;
    if (!tool || (Array.isArray(visibility) && !visibility.includes('app'))) return refused('This window may not use that tool.');
    if (!approved && !isReading(tool) && !(await approve({ server, tool: tool.name, args }))) return refused('The user did not allow this action.');
    try {
      const answer = await request({ subtype: 'mcp_call', tool: `mcp__${normalName(server)}__${tool.name}`, arguments: args && typeof args === 'object' ? args : {} });
      const content = typeof answer?.content === 'string' ? [{ type: 'text', text: answer.content }] : answer?.content ?? [];
      return { content, ...(answer?.structuredContent !== undefined && { structuredContent: answer.structuredContent }), ...(answer?._meta && { _meta: answer._meta }), ...(answer?.isError && { isError: true }) };
    } catch (error) {
      return refused(String(error?.message ?? error).slice(0, 500));
    }
  }

  return { describe, read, call, needsApproval, close };
}

module.exports = { createWidgetHost, widgetCsp };
