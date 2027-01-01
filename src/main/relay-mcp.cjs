// A minimal MCP stdio server that gives Codex and Claude Code access to Relay's built-in
// Chromium panel. Each call is forwarded to the running Relay app over a loopback bridge,
// where the normal Relay approval rules apply. Started with ELECTRON_RUN_AS_NODE=1.
const url = process.env.RELAY_BRIDGE_URL;
const token = process.env.RELAY_BRIDGE_TOKEN;
const { tools: externalTools } = require('./mcp-client.cjs');
const mcpTurnId = process.env.RELAY_MCP_TURN;
const boardTurnId = process.env.RELAY_WHITEBOARD_TURN;
const searchTurnId = process.env.RELAY_SEARCH_TURN;
const turnId = process.env.RELAY_TURN;
const limited = process.env.RELAY_MCP_LIMITED === '1';
const compactSchemas = process.env.RELAY_MCP_COMPACT === '1';
const hidePermission = process.env.RELAY_MCP_NO_PERMISSION === '1';
const { whiteboardTool, whiteboardDrawTool } = require('./whiteboard-bridge.cjs');
const { visualParameters } = require('./visual-spec.cjs');
const { vmToolDefinitions } = require('./vm-tools.cjs');
const { uiToolDefinitions } = require('./ui-tools.cjs');
const { officeToolDefinitions } = require('./office-tools.cjs');
const { design3dToolDefinitions } = require('./design3d-tools.cjs');
const { computerTool } = require('./computer-tools.cjs');
const { delegationTool, messageTool, waitTool, workerBuild, workerFiles, workerWeb } = require('./subagents.cjs');
const workerMode = Boolean(process.env.RELAY_WORKER_TOOLS);
const lazyTools = process.env.RELAY_MCP_LAZY === '1' && !workerMode;
const loadedGroups = new Set();
const LAZY_GROUPS = ['browser', 'office', 'design3d', 'vm', 'whiteboard', 'computer', 'delegation'];
function toolGroup(name) {
  if (typeof name !== 'string') return null;
  if (name.startsWith('browser_')) return 'browser';
  if (/^(?:sheet|doc|slide|office)_/.test(name)) return 'office';
  if (name.startsWith('design3d_')) return 'design3d';
  if (name.startsWith('vm_')) return 'vm';
  if (name === whiteboardTool.name || name === whiteboardDrawTool.name) return 'whiteboard';
  if (name === computerTool[0]) return 'computer';
  if ([delegationTool.function.name, waitTool.function.name, messageTool.function.name].includes(name)) return 'delegation';
  return null;
}
const workerTools = workerMode ? JSON.parse(process.env.RELAY_WORKER_TOOLS).filter(name => [...workerFiles, ...workerWeb, ...workerBuild].includes(name) || name.startsWith('browser_')) : [];
const available = (name) => workerMode ? name === 'permission' || workerTools.includes(name)
  : name === delegationTool.function.name || name === waitTool.function.name || name === messageTool.function.name ? process.env.RELAY_DELEGATES === '1'
  : externalTools.some(tool => tool.name === name) ? Boolean(mcpTurnId) : ['search_web', 'fetch_url'].includes(name) ? Boolean(searchTurnId)
  : name === 'show_visual' || name === 'show_image' || name === 'share_file' || name === 'ask_user' ? true
  : name === 'show_video' ? process.env.RELAY_VIDEO === '1'
  // Searching is the harness's own job; the browser search is only the way there when its own search is switched off.
  : name === 'browser_search' ? !limited && process.env.RELAY_BROWSER_SEARCH === '1'
  : name === 'request_github_token' ? !limited
  : name === 'update_tasks' ? process.env.RELAY_TASKS === '1'
  : ['schedule_wakeup', 'wait_for_command', 'wait_for_process', 'cancel_wakeup'].includes(name) ? Boolean(process.env.RELAY_TURN)
  : name === 'suggest_code_mode' ? process.env.RELAY_CODE_SUGGEST === '1'
  : name === computerTool[0] ? (process.env.RELAY_COMPUTER === '1' || !limited)
  : name === 'permission' ? !hidePermission && !limited
  : name === whiteboardTool.name || name === whiteboardDrawTool.name ? Boolean(boardTurnId) : name.startsWith('vm_') ? process.env.RELAY_VM === '1' : name === 'relay_panel' ? process.env.RELAY_UI === '1' : /^(?:sheet|doc|slide|office)_/.test(name) ? process.env.RELAY_OFFICE === '1' : name.startsWith('design3d_') ? process.env.RELAY_DESIGN3D === '1' : !limited;

const integer = { type: 'integer' };
let imageConfig = null;
try { imageConfig = process.env.RELAY_IMAGE_TOOL ? JSON.parse(process.env.RELAY_IMAGE_TOOL) : null; } catch { imageConfig = null; }
const string = { type: 'string' };
const definition = ({ name, description, parameters }) => [name, description, parameters.properties, parameters.required];
function compactSchemaNode(node, depth = 0) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((item) => compactSchemaNode(item, depth));
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'description' && typeof value === 'string') {
      if (depth >= 1) continue;
      const limit = 85;
      out[key] = value.length > limit ? value.slice(0, limit - 1).trimEnd() + '…' : value;
    } else {
      const nextDepth = key === 'properties' || key === 'items' ? depth + 1 : depth;
      out[key] = compactSchemaNode(value, nextDepth);
    }
  }
  return out;
}
function finalizeTool([name, description, properties, required]) {
  const cleanDesc = compactSchemas && typeof description === 'string' && description.length > 175
    ? description.slice(0, 174).trimEnd() + '…'
    : description;
  const cleanProps = compactSchemas ? compactSchemaNode(properties, 0) : properties;
  return { name, description: cleanDesc, inputSchema: { type: 'object', properties: cleanProps, required } };
}
const tools = [
  ...(workerMode ? require('./agent-tools.cjs').toolsFor('auto', { commandMode: 'auto' }).filter(tool => [...workerFiles, ...workerBuild].includes(tool.function.name)).map(tool => definition(tool.function)) : []),
  definition(delegationTool.function),
  definition(waitTool.function),
  definition(messageTool.function),
  ...(process.env.RELAY_CODE_SUGGEST === '1' ? [definition(require('./agent-tools.cjs').codeSuggestTool)] : []),
  ...(process.env.RELAY_TASKS === '1' ? require('./agent-tools.cjs').toolsFor('auto').filter(tool => tool.function.name === 'update_tasks').map(tool => definition(tool.function)) : []),
  // Wake-ups: start this agent again in the same chat later (a timer, or when a background process ends).
  ...(process.env.RELAY_TURN ? require('./agent-tools.cjs').toolsFor('auto').filter(tool => ['schedule_wakeup', 'wait_for_command', 'wait_for_process', 'cancel_wakeup'].includes(tool.function.name)).map(tool => definition(tool.function)) : []),
  definition(require('./agent-tools.cjs').githubTokenTool),
  ['ask_user', 'Ask the user 1 to 5 short clarifying questions (2 to 4 choices each) above the input box only when the request is truly ambiguous and a wrong guess would waste real work or cannot be undone. Never use for greetings, typos, short or vague messages or anything you can reasonably assume: just reply or proceed. The user can skip all questions; if skipped, proceed with sensible defaults.', { questions: { type: 'array', items: { type: 'object', properties: { question: string, options: { type: 'array', items: { type: 'object', properties: { label: string, description: string }, required: ['label'] } }, multi_select: { type: 'boolean' } }, required: ['question', 'options'] } } }, ['questions']],
  ['show_visual', 'Interactive in-chat visual: chart, slides, quiz (scored, ONLY when asked for a quiz/test), html (static HTML+CSS+SVG), interactive (ONLY on explicit user request for in-chat interactivity, live HTML+CSS+JS+SVG/Canvas), layers, flow, tree, timeline, or table.', visualParameters.properties, visualParameters.required],
  ['show_image', 'Display an existing PNG, JPEG or WebP file from the selected workspace directly in the reply. Use a relative path.', { path: string }, ['path']],
  ['share_file', 'Hand the user a file of the workspace: it appears as a card under your reply. Only for a finished result they would want to open (a report, document, export, a file they asked for), never for files you merely created or edited as part of the work and never for pictures (use show_image: a picture appears as a picture, not as a file card).', { path: string }, ['path']],
  ['show_video', 'Show an existing MP4 (H.264) or WebM video as a player in the reply. The path is relative to the workspace, or a full path to a file anywhere on this computer: never copy a video just to show it.', { path: string }, ['path']],
  ['search_web', 'Search the public web for source links and excerpts. Cite relevant results in the reply. Supply a public query without private data or secrets.', { query: string }, ['query']],
  ['show_web_images', "Show real pictures from the web in the chat as a row of captioned tiles of the same size. Find the pictures with your own web search and fetch tools, then pass one entry per picture with a caption (a short label of 1-4 words, in the user's language), url (a direct link to a JPEG, PNG or WebP file; Relay downloads it) and page: the address of the web page the picture is on (the product, model or article, not the image file); a click on the tile opens it. Use it when the user wants to see how something looks or to compare things visually. Pictures marked missing in the result were not found: retry them with another url. Do not mention the source or the captions in your reply; add at most one short sentence.", { title: string, images: { type: 'array', items: { type: 'object', properties: { url: string, page: string, caption: string }, required: ['url', 'caption'] } } }, ['images']],
  ['fetch_url', 'Read a public web page or text file as plain text (no JavaScript, no login). Use it after search_web on the one or two best sources. Pass find with a few keywords (for example "price per million tokens") to get only the matching passages of a long page. Pages are cached, so never fetch the same address twice; continue long pages with offset.', { url: string, find: string, offset: integer }, ['url']],
  ['browser_search', 'Search the web in the Relay browser panel (visible to the user). Returns page text and numbered result links.', { query: string }, ['query']],
  ['browser_open', 'Open an http(s) URL in the Relay browser panel, which the user sees next to the chat. Use this instead of launching any external browser.', { url: string }, ['url']],
  ['browser_read', 'Read the active Relay browser tab: text, link IDs, button IDs and form field IDs. Use offset to continue long pages.', { offset: integer }, []],
  ['browser_follow', 'Open a link by its ID from the latest browser_read result.', { id: integer }, ['id']],
  ['browser_click', 'Click a button by its ID from the latest browser_read result. The user may need to approve.', { id: integer }, ['id']],
  ['browser_type', 'Type into a form field by its ID from the latest browser_read result; set submit to press Enter. Never type passwords or private data.', { id: integer, text: string, submit: { type: 'boolean' } }, ['id', 'text']],
  ['browser_back', 'Go back in the active Relay browser tab.', {}, []],
  ['browser_screenshot', 'Screenshot of the Relay browser panel as an image, plus visible clickable elements with x,y coordinates. Use when an element has no ID or a click by ID fails.', {}, []],
  ['browser_click_at', 'Move the mouse to x,y (CSS pixels from browser_screenshot) and click like a person. Works on any element.', { x: integer, y: integer, double: { type: 'boolean' }, button: { type: 'string', enum: ['left', 'right', 'middle'] }, modifiers: { type: 'array', items: string } }, ['x', 'y']],
  ['browser_hover', 'Move the mouse to x,y (CSS pixels) and leave it there to open hover menus and tooltips.', { x: integer, y: integer }, ['x', 'y']],
  ['browser_drag', 'Press at from_x,from_y, move to to_x,to_y and release, like a person dragging. Works for HTML5 drag and drop, sortable lists, sliders, resize handles and canvases. Take a screenshot first for coordinates and verify afterwards.', { from_x: integer, from_y: integer, to_x: integer, to_y: integer, steps: integer, button: { type: 'string', enum: ['left', 'right', 'middle'] } }, ['from_x', 'from_y', 'to_x', 'to_y']],
  ['browser_draw', "Draw with the mouse like a person: press at the first point of each stroke, move along its points and release. Use it for freehand lines, signatures, sketches and irregular shapes on canvases and drawing pages (Excalidraw, paint-style apps, signature boxes). strokes is 1-12 strokes, each a list of [x, y] points in CSS pixels (from browser_screenshot). closed joins the last point to the first (a shape); smooth rounds the corners into a curve (a blob or a hand-drawn line). Take a screenshot first, and verify the result afterwards.", { strokes: { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, closed: { type: 'boolean' }, smooth: { type: 'boolean' }, button: { type: 'string', enum: ['left', 'right', 'middle'] } }, ['strokes']],
  ['browser_forward', 'Go forward in the active Relay browser tab.', {}, []],
  ['browser_reload', 'Reload the current page in the Relay browser panel.', {}, []],
  ['browser_tabs', 'Manage Relay browser tabs: action list (pages of this browser by 1-based index, plus every tab open in Relay: other browsers, whiteboards, chats and what is in them), new (optional url), switch (index; or tab set to a Relay tab name such as "Browser 2" or "Whiteboard 1" to bring that tab on screen even when it is not shown, so the browser and whiteboard tools work on it) or close (index, default active page).', { action: { type: 'string', enum: ['list', 'new', 'switch', 'close'] }, index: integer, url: string, tab: string }, ['action']],
  ['browser_wait', 'Wait until text appears on the page (up to timeout seconds, max 20) or simply wait some seconds for loading and animations.', { text: string, seconds: { type: 'number' } }, []],
  ['browser_find_text', 'Find where text appears on the current page; scrolls the first match into view and returns centre coordinates to click, hover or drag.', { text: string }, ['text']],
  ['browser_inspect', "Read the developer-tools data of the page open in the Relay browser panel (read-only). what: page (properties: URL, title, language, meta tags, headings, forms, scripts, timing, cookie names and flags), element (details of the first match of a CSS selector: attributes, text, position, computed styles; index picks another match), html (the HTML of a selector, default the whole page), console (messages and errors; selector filters by level or text), network (requests with status; selector filters by URL text, type, status or \"failed\"), storage (localStorage and sessionStorage keys and values; credentials and cookie values are never shown). Prefer this to browser_run_script for reading.", { what: { type: 'string', enum: ['page', 'element', 'html', 'console', 'network', 'storage'] }, selector: string, index: integer, limit: integer }, ['what']],
  ['browser_run_script', 'Run JavaScript in the current page and return its JSON result (the body may use await and return a value). For state the other tools cannot reach. Never read credentials or private data.', { script: string }, ['script']],
  ['browser_extension', 'Manage Relay browser extensions (built-in dark mode, custom CSS/JS extensions, or unpacked Chrome extensions). action: list, create (name, description, matches, css, js), update (id, ...), toggle (id e.g. "dark-mode", enabled), remove (id), load_unpacked (path). Applies live.', { action: { type: 'string', enum: ['list', 'create', 'update', 'toggle', 'remove', 'load_unpacked'] }, id: string, name: string, description: string, matches: { type: 'array', items: string }, css: string, js: string, enabled: { type: 'boolean' }, path: string }, ['action']],
  ['browser_type_text', 'Type text with the keyboard into the focused element in the Relay browser panel.', { text: string }, ['text']],
  ['browser_press_key', 'Press a key (Enter, Tab, Escape, Backspace, arrows, PageDown…) with optional modifiers.', { key: string, modifiers: { type: 'array', items: string } }, ['key']],
  ...(process.env.RELAY_AUTO_MEMORY === '1' ? [['remember_fact', 'Save one short fact to the user\'s long-term memory: when they ask you to remember something, or state a lasting preference or fact about themselves or their project. One self-contained sentence, never secrets.', { text: string }, ['text']],
    ['forget_fact', 'Remove something from the user\'s long-term memory when they ask you to forget it or say it is no longer true.', { text: string }, ['text']]] : []),
  ...(process.env.RELAY_COMMAND_TOOL === '1' ? [['run_command', 'Run a PowerShell or shell command, test, build, or script. Follow the current Relay mode and use only for the user’s task.', { command: string, timeout_seconds: integer }, ['command']]] : []),
  ...(process.env.RELAY_COMMAND_TOOL === '1' ? [
    ['start_process', 'Start a long-running command in the background (dev server, watcher) and return its id and first output. Use run_command for commands that finish on their own. Printed local URLs can be opened with browser_open.', { command: string, name: string }, ['command']],
    ['process_output', 'Read output of a background process; pass since (the total from the previous result) for only new output and wait_seconds (max 30) to wait for it.', { id: string, since: integer, wait_seconds: integer }, ['id']],
    ['stop_process', 'Stop a background process.', { id: string }, ['id']],
    ['list_processes', 'List background processes with status and detected URLs.', {}, []],
  ] : []),
  ...(process.env.RELAY_VM === '1' ? vmToolDefinitions('auto') : []),
  ...(process.env.RELAY_UI === '1' ? uiToolDefinitions : []),
  ...(process.env.RELAY_OFFICE === '1' ? officeToolDefinitions : []),
  ...(process.env.RELAY_DESIGN3D === '1' ? design3dToolDefinitions : []),
  computerTool,
  ...(boardTurnId ? [[whiteboardTool.name, whiteboardTool.description, whiteboardTool.parameters.properties, whiteboardTool.parameters.required],
    [whiteboardDrawTool.name, whiteboardDrawTool.description, whiteboardDrawTool.parameters.properties, whiteboardDrawTool.parameters.required]] : []),
  ['permission', 'Internal: Relay decides whether Claude Code may use a tool. Not for direct use.', { tool_name: string, input: { type: 'object' }, tool_use_id: string }, ['tool_name']],
  ['browser_scroll', 'Scroll the page by amount pixels (negative scrolls up), optionally at x,y.', { amount: integer, x: integer, y: integer }, ['amount']],
  ...(imageConfig ? [['generate_image', 'Create images (shown in Relay\'s chat). For several pictures make ONE call with prompts (up to 10, generated in parallel); for one use prompt. Write detailed visual prompts. Optional aspect (square, landscape, portrait), transparent_background, save_as (relative .png path in the workspace) and generator.',
    { prompt: string, prompts: { type: 'array', items: string, maxItems: 10, description: 'Several pictures at once: one prompt per picture, instead of prompt.' }, aspect: { type: 'string', enum: ['square', 'landscape', 'portrait'] }, transparent_background: { type: 'boolean' }, save_as: string,
      reference: { type: 'string', enum: ['whiteboard', 'whiteboard_full', 'attachment', 'last_generated'], description: 'Edit an existing picture instead of creating from nothing: the user\'s whiteboard drawing (visible part or all), the attached image, or the previous generated image. The prompt then describes the result; what it does not mention is kept.' },
      generator: { type: 'string', enum: imageConfig.generators.map((item) => item.id),
        description: 'Optional. ' + imageConfig.generators.map((item) => `${item.id} = ${item.name}${item.id === imageConfig.defaultGenerator ? ' (default)' : ''}`).join('; ') + '. Omit for the default; pick another only when the user names it.' } }, []]] : []),
].filter(([name]) => available(name))
  .map(finalizeTool);

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
function fail(id, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } }) + '\n');
}

// Plain http instead of fetch: a call can wait for the user's approval for many minutes, and fetch gives up after five.
function callRelay(name, args) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const body = JSON.stringify({ name, arguments: args ?? {}, boardTurnId, searchTurnId, mcpTurnId, turnId });
    const request = require('node:http').request({
      hostname: target.hostname, port: target.port, path: target.pathname + target.search, method: 'POST', timeout: 0,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: 'Bearer ' + token },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => { try { resolve(JSON.parse(text)); } catch { resolve({ error: 'Relay returned an invalid response.' }); } });
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(body);
  });
}

function visibleTools() {
  const all = [...tools, ...externalTools.filter(tool => available(tool.name)).map(({ name, description, parameters }) => ({ name, description, inputSchema: parameters }))];
  if (!lazyTools) return all;
  const groups = [...new Set(all.map(t => toolGroup(t.name)).filter(Boolean))];
  const shown = all.filter(t => {
    const group = toolGroup(t.name);
    return !group || loadedGroups.has(group);
  });
  if (groups.length) {
    shown.push({
      name: 'load_tools',
      description: 'Load Relay specialist tool schemas on demand (available groups: ' + groups.join(', ') + ', or "all"). Returns their schemas and refreshes the tool list.',
      inputSchema: { type: 'object', properties: { group: { type: 'string', enum: [...groups, 'all'] } }, required: ['group'] },
    });
    shown.push({
      name: 'run_tool',
      description: 'Invoke any enabled Relay tool by name and arguments (useful when your client does not refresh tools after load_tools).',
      inputSchema: { type: 'object', properties: { name: string, arguments: { type: 'object' } }, required: ['name'] },
    });
  }
  return shown;
}

function notifyToolsChanged() {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n');
}

async function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return reply(id, {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: lazyTools ? { listChanged: true } : {} },
      serverInfo: { name: 'relay', version: '1.0.0' },
      instructions: 'Web research and workspace tools for the Relay desktop app, where the user is chatting with you.',
    });
  }
  if (method === 'tools/list') return reply(id, { tools: visibleTools() });
  if (method === 'tools/call') {
    if (lazyTools && params?.name === 'load_tools') {
      const requested = params?.arguments?.group;
      const toLoad = requested === 'all' ? LAZY_GROUPS : LAZY_GROUPS.includes(requested) ? [requested] : [];
      if (!toLoad.length) return reply(id, { content: [{ type: 'text', text: JSON.stringify({ error: 'Unknown tool group.' }) }], isError: true });
      for (const group of toLoad) loadedGroups.add(group);
      const schemas = tools.filter(t => toLoad.includes(toolGroup(t.name)));
      notifyToolsChanged();
      return reply(id, { content: [{ type: 'text', text: JSON.stringify({ loaded: toLoad, count: schemas.length, tools: schemas }) }] });
    }
    const targetName = lazyTools && params?.name === 'run_tool' ? params?.arguments?.name : params?.name;
    const targetArgs = lazyTools && params?.name === 'run_tool' ? params?.arguments?.arguments : params?.arguments;
    if (!available(targetName)) return fail(id, 'Tool unavailable.');
    try {
      const result = await callRelay(targetName, targetArgs);
      if (targetName === 'permission') {
        const decision = result?.behavior ? result : { behavior: 'deny', message: result?.error ?? 'Relay could not decide.' };
        return reply(id, { content: [{ type: 'text', text: JSON.stringify(decision) }] });
      }
      const { image, image_mime: mimeType, screenshots, officeDoc: _officeDoc, ...rest } = result ?? {};
      let text = JSON.stringify(rest);
      if (text.length > 20000) text = JSON.stringify({ truncated: true, preview: text.slice(0, 19500) + '…' });
      const content = [{ type: 'text', text }];
      if (Array.isArray(screenshots) && screenshots.length > 1) {
        for (const shot of screenshots) {
          content.push({ type: 'text', text: `Monitor ${shot.display}${shot.primary ? ' (primary)' : ''}: ${shot.width}×${shot.height} px` });
          content.push({ type: 'image', data: shot.image, mimeType: shot.image_mime ?? 'image/jpeg' });
        }
      } else if (image) {
        content.unshift({ type: 'image', data: image, mimeType: mimeType ?? 'image/jpeg' });
      }
      return reply(id, { content, isError: Boolean(result?.error) });
    } catch (error) {
      return reply(id, { content: [{ type: 'text', text: 'Relay is not reachable: ' + error.message }], isError: true });
    }
  }
  if (method === 'ping') return reply(id, {});
  if (id !== undefined) fail(id, 'Unsupported method: ' + method);
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    void handle(message);
  }
});
process.stdin.on('end', () => process.exit(0));
