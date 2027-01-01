// Antigravity through the Agent Client Protocol server of Google's own CLI ("agy acp"): no app window, text as it is
// written, Relay's tools and Relay's approvals. The CLI keeps the sign-in; Relay never sees it.
const { spawn, execFile } = require('node:child_process');

const mimeOf = (data) => data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('UklGR') ? 'image/webp' : 'image/png';
const audioMime = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', webm: 'audio/webm', ogg: 'audio/ogg' };
const textOf = (content) => (content ?? []).map((part) => part?.content?.text ?? part?.text ?? '').filter(Boolean).join('\n');

// What the CLI wants to do, as one of the tool names Relay's mode rules know.
function permissionFor(toolCall = {}) {
  const raw = toolCall.rawInput && typeof toolCall.rawInput === 'object' ? toolCall.rawInput : {};
  const pick = (...keys) => keys.map((key) => raw[key]).find((value) => typeof value === 'string' && value);
  const file = toolCall.locations?.[0]?.path ?? pick('path', 'Path', 'file_path', 'AbsolutePath', 'TargetFile') ?? toolCall.title ?? '';
  const title = String(toolCall.title ?? '');
  if (relayTool(toolCall)) return { name: 'mcp__relay__' + title, input: raw };
  const tool = String(toolCall.name ?? '');
  if (tool === 'search_web') return { name: 'WebSearch', input: { query: pick('query', 'Query') ?? title } };
  if (tool === 'read_url_content' || tool === 'view_content_chunk') return { name: 'WebFetch', input: { url: pick('Url', 'url', 'DocumentId') ?? title } };
  if (tool === 'write_file' || tool === 'edit_file') {
    const diff = (toolCall.content ?? []).find((part) => part?.type === 'diff');
    return { name: 'Edit', input: { file_path: diff?.path ?? file, new_string: diff?.newText ?? '', created: tool === 'write_file' } };
  }
  switch (toolCall.kind) {
    case 'read': return { name: 'Read', input: { file_path: file } };
    case 'search': return { name: 'Grep', input: raw };
    case 'edit': case 'write': case 'delete': case 'move': {
      const diff = (toolCall.content ?? []).find((part) => part?.type === 'diff');
      return { name: 'Edit', input: { file_path: diff?.path ?? file, new_string: diff?.newText ?? '', created: toolCall.kind === 'write' } };
    }
    case 'execute': return { name: 'Bash', input: { command: pick('command', 'CommandLine', 'commandLine') ?? title } };
    case 'fetch': return { name: 'WebFetch', input: { url: pick('url', 'Url', 'query') ?? title } };
    default: return { name: 'Antigravity: ' + (title || 'tool'), input: raw }; // never a name the rules would let through
  }
}
// A tool of the MCP server Relay itself passes in (its server name is told by the CLI, never by the model's text).
function relayTool(toolCall) {
  // The CLI names MCP tools mcp_<server>_<tool>; what the model writes into the arguments does not count.
  return toolCall.kind === 'other' && /^mcp_relay_/.test(toolCall.name ?? '');
}

// The CLI's own plumbing around Relay's tools, which show their steps themselves: reading a tool's description file
// before using it, and the "MCP Tool <name>" entry it files as a shell command. Only what is shown changes.
const relayFiles = /[\\/]\.gemini[\\/]+antigravity[a-z-]*[\\/]+mcp[\\/]+relay(?:[\\/]|$)/i;
function plumbingStep(name, input = {}) {
  if (['Read', 'Glob', 'Grep', 'LS'].includes(name)) return relayFiles.test(String(input.file_path ?? input.path ?? ''));
  return name === 'Bash' && /^MCP Tool [a-z0-9_]+$/i.test(String(input.command ?? '').trim());
}

// gemini-4-hydrogen-high, -medium … become one model with reasoning levels.
const levelNames = ['low', 'medium', 'high', 'xhigh', 'max'];
function groupModels(list) {
  const models = new Map();
  for (const { modelId, name } of list ?? []) {
    if (typeof modelId !== 'string') continue;
    const level = levelNames.find((item) => modelId.endsWith('-' + item));
    const base = level ? modelId.slice(0, -level.length - 1) : modelId;
    const entry = models.get(base) ?? { id: base, displayName: String(name ?? base).replace(/\s*\((?:low|medium|high|xhigh|extra|max)\)\s*$/i, ''), variants: {} };
    if (level) entry.variants[level] = modelId; else entry.only = modelId;
    models.set(base, entry);
  }
  return [...models.values()].map((entry) => ({ ...entry, levels: levelNames.filter((level) => entry.variants[level]) }));
}
function variantOf(entry, think) {
  if (!entry) return undefined;
  if (!entry.levels?.length) return entry.only ?? entry.id;
  return entry.variants[think] ?? entry.variants.medium ?? entry.variants[entry.levels.at(-1)];
}

function open(binary, env, cwd) {
  const child = spawn(binary, ['acp'], { env, cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  const connection = { child, onUpdate() {}, async onPermission() { return null; } };
  let nextId = 0, buffer = '', stderr = '', closed = null;
  const send = (message) => { if (child.stdin.writable) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); };
  const fail = (error) => { closed ??= error; connection.dead = true; for (const { reject } of waiting.values()) reject(error); waiting.clear(); };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text) => { stderr = (stderr + text).slice(-2000); });
  child.stdin.on('error', () => {});
  child.on('error', fail);
  child.on('close', () => fail(new Error('Antigravity closed' + (stderr.trim() ? ': ' + stderr.trim().split('\n').at(-1).slice(0, 200) : '.'))));
  child.stdout.on('data', (text) => {
    buffer += text;
    for (let at; (at = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.method === 'session/update') connection.onUpdate(message.params?.update ?? {});
      else if (message.method === 'session/request_permission') {
        void Promise.resolve(connection.onPermission(message.params ?? {})).catch(() => null).then((optionId) => send({ id: message.id,
          result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } }));
      } else if (message.method) { if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: 'Not supported' } }); }
      else if (waiting.has(message.id)) {
        const { resolve, reject } = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.error) reject(Object.assign(new Error(String(message.error.data?.message ?? message.error.message ?? 'Antigravity reported an error.').slice(0, 400)), { code: message.error.code }));
        else resolve(message.result ?? {});
      }
    }
  });
  connection.notify = (method, params) => send({ method, params });
  connection.call = (method, params, timeout = 30000) => new Promise((resolve, reject) => {
    if (closed) { reject(closed); return; }
    const id = ++nextId;
    const timer = timeout ? setTimeout(() => { waiting.delete(id); reject(new Error('Antigravity did not answer in time.')); }, timeout) : null;
    const done = (run) => (value) => { clearTimeout(timer); run(value); };
    waiting.set(id, { resolve: done(resolve), reject: done(reject) });
    send({ id, method, params });
  });
  connection.close = () => {
    try { child.stdin.end(); } catch { /* already closed */ }
    setTimeout(() => { if (child.exitCode === null) child.kill(); }, 1500).unref?.();
  };
  // Stop: the calls still waiting end now, and the CLI goes with everything it started (a plain kill leaves its
  // children running and holding the pipes, so the process would never count as closed).
  connection.kill = () => {
    fail(new Error('Stopped.'));
    if (child.exitCode !== null) return;
    if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else child.kill();
  };
  connection.start = () => connection.call('initialize', { protocolVersion: 1, clientInfo: { name: 'relay', title: 'Relay', version: '1' },
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
  return connection;
}

// Models and sign-in. "agy models" sends no message and, unlike opening a session, leaves no empty conversation behind.
function parseModels(text) {
  return groupModels(text.split('\n').map((line) => line.trim().split('\t')).filter(([id, name]) => name && /^[\w.-]+$/.test(id)).map(([modelId, name]) => ({ modelId, name })));
}
async function probe({ binary, env, cwd }) {
  const call = (args) => new Promise((resolve) => {
    const child = execFile(binary, args, { env, cwd, windowsHide: true, timeout: 30000 }, (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr) }));
    child.stdin?.on('error', () => {});
    child.stdin?.end();
  });
  const [version, list] = await Promise.all([call(['--version']), call(['models'])]);
  const models = list.ok ? parseModels(list.stdout) : [];
  return { version: version.stdout.trim().match(/\d+\.\d+\.\d+/)?.[0] ?? '', authenticated: models.length > 0, models,
    error: models.length ? '' : (list.stderr.trim().split('\n').at(-1) ?? '').slice(0, 200) };
}

// The CLI counts what came from the cache apart; everywhere in Relay the input is the whole of it.
const inputOf = (usage) => (usage.inputTokens ?? 0) + (usage.cachedReadTokens ?? 0) + (usage.cachedWriteTokens ?? 0);

// Antigravity stays running between the messages of a chat (one ACP session per chat, as in T3 Code): the next message is
// another session/prompt on the session it already has open. Model and mode are set on it for every message anyway.
const liveSessions = new Map(); // session id -> { connection, key, info, mcp, sessionId, busy, idle, usedAt }
const LIVE_IDLE_MS = 10 * 60 * 1000;
const LIVE_MAX = 3;
let warmDictation = null;
function dropDictation(entry) {
  if (!entry || entry.dropped) return;
  entry.dropped = true;
  if (warmDictation === entry) warmDictation = null;
  clearTimeout(entry.idle);
  entry.connection.close();
}
function parkDictation(entry) {
  entry.busy = false;
  entry.connection.onUpdate = () => {};
  entry.connection.onPermission = async () => null;
  warmDictation = entry;
  entry.usedAt = Date.now();
  clearTimeout(entry.idle);
  entry.idle = setTimeout(() => dropDictation(entry), LIVE_IDLE_MS);
  entry.idle.unref?.();
}
function dropLive(entry) {
  if (!entry || entry.dropped) return;
  entry.dropped = true;
  if (liveSessions.get(entry.sessionId) === entry) liveSessions.delete(entry.sessionId);
  clearTimeout(entry.idle);
  entry.connection.close();
}
function parkLive(entry) {
  entry.busy = false;
  entry.connection.onUpdate = () => {};
  entry.connection.onPermission = async () => null;
  // Another process that held this session would otherwise stay behind until its idle time is over.
  const former = liveSessions.get(entry.sessionId);
  if (former && former !== entry && !former.busy) dropLive(former);
  liveSessions.set(entry.sessionId, entry);
  entry.usedAt = Date.now();
  clearTimeout(entry.idle);
  entry.idle = setTimeout(() => dropLive(entry), LIVE_IDLE_MS);
  entry.idle.unref?.();
  const idle = [...liveSessions.values()].filter((other) => !other.busy && other !== entry).sort((a, b) => a.usedAt - b.usedAt);
  while (liveSessions.size > LIVE_MAX && idle.length) dropLive(idle.shift());
}
// What a session was opened with, without the turn ids of Relay's tool server (they are mapped to each new turn).
function liveKey(binary, cwd, env, mcp) {
  const ids = new Set(['RELAY_TURN', 'RELAY_MCP_TURN', 'RELAY_WHITEBOARD_TURN', 'RELAY_SEARCH_TURN']);
  const tools = mcp ? { ...mcp, env: Object.fromEntries(Object.entries(mcp.env ?? {}).map(([name, value]) => [name, ids.has(name) ? Boolean(value) : value])) } : null;
  return JSON.stringify([binary, cwd, Object.keys(env ?? {}).sort().map((name) => [name, env[name]]), tools]);
}

async function run({ resetReply, binary, env, cwd, modelId, mode, prompt, images = [], audio = [], resumeId, instructions, mcp, signal, progress, report, decide, toolLabel, webSearch, onSession, record, openTasks, helpers, incognito, noFiles, worker, rebindMcp, dictation = false }) {
  signal.throwIfAborted();
  // A chat that goes on uses its open session. Incognito chats, turns without file access and helpers get their own.
  // Dictation uses a dedicated warm connection slot so it never occupies or evicts chat sessions in liveSessions.
  const canLive = !incognito && !noFiles && !worker && !dictation;
  const key = canLive || dictation ? liveKey(binary, cwd, env, mcp) : '';
  let entry = null;
  let reused = false;
  let reusedConnection = false;
  if (dictation) {
    if (warmDictation && (warmDictation.dropped || warmDictation.busy || warmDictation.key !== key || warmDictation.connection.dead)) {
      if (!warmDictation.busy) dropDictation(warmDictation);
    } else if (warmDictation) {
      entry = warmDictation;
      warmDictation = null;
      entry.busy = true;
      clearTimeout(entry.idle);
      reusedConnection = true;
    }
  } else {
    entry = canLive && resumeId ? liveSessions.get(resumeId) : null;
    if (entry && (entry.dropped || entry.busy || entry.key !== key || entry.connection.dead)) { if (!entry.busy) dropLive(entry); entry = null; }
    reused = Boolean(entry);
    if (reused) { entry.busy = true; clearTimeout(entry.idle); rebindMcp?.(entry.mcp); }
  }
  const connection = reused || reusedConnection ? entry.connection : open(binary, env, cwd);
  let finished = false;
  let startedInfo = null;
  let sessionId = resumeId;
  let content = '', newMessage = false, thinking = false, live = false, contextTokens = 0, contextWindow = null;
  let suppressText = false, nudgeDidWork = false, planTodos = [], providerError = null;
  const started = Date.now();
  let firstOutput = null;
  const tools = new Map();
  const abort = () => {
    if (sessionId) connection.notify('session/cancel', { sessionId });
    setTimeout(() => connection.kill(), 800);
  };
  signal.addEventListener('abort', abort, { once: true });
  connection.onUpdate = (update) => {
    if (!live) return; // an earlier conversation being loaded is already in Relay
    if (update.sessionUpdate === 'agent_message_chunk') {
      if (suppressText && !nudgeDidWork) return;
      const part = typeof update.content?.text === 'string'
        ? update.content.text
        : Array.isArray(update.content)
          ? textOf(update.content)
          : (typeof update.text === 'string' ? update.text : '');
      if (!part) return;
      // A failed model request ("INVALID_ARGUMENT (code 400): ...") arrives as reply text; it is retried below instead of shown.
      if ((newMessage || !content || content.endsWith('\n')) && /^\W*[A-Z][A-Z_]{4,} \(code \d{3}\):/.test(part)) { providerError = part.replace(/^\W+/, '').trim(); return; }
      firstOutput ??= Date.now();
      if (newMessage && content && resetReply) { resetReply(); content = ''; }
      const text = (newMessage && content ? '\n\n' : '') + part;
      newMessage = false;
      content += text;
      progress(text);
    } else if (update.sessionUpdate === 'agent_thought_chunk') {
      if (suppressText && !nudgeDidWork) return;
      firstOutput ??= Date.now();
      if (!thinking) { thinking = true; report({ thinking: true, title: 'Thinking' }); }
      if (update.content?.text) report({ thinkingText: update.content.text });
    } else if (update.sessionUpdate === 'plan') {
      const mapped = (update.entries ?? []).map((item) => ({ content: String(item.content ?? ''), status: item.status }));
      planTodos = mapped;
      report({ todos: mapped });
    } else if (update.sessionUpdate === 'usage_update') {
      if (Number.isFinite(update.used)) contextTokens = update.used;
      if (Number.isFinite(update.size)) contextWindow = update.size;
    } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      newMessage = true;
      const known = tools.get(update.toolCallId);
      const call = { ...known, ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined && value !== null)) };
      tools.set(update.toolCallId, call);
      helpers?.antigravityCall(update.toolCallId, call);
      const ended = ['completed', 'failed'].includes(call.status);
      const { name, input } = permissionFor(call);
      if (suppressText && !/update_tasks/i.test(String(name ?? '') + ' ' + String(call.title ?? '')) && !plumbingStep(name, input)) nudgeDidWork = true;
      if (ended && !known?.ended && call.kind !== 'think') {
        const output = textOf(call.content) || call.rawOutput?.output || call.rawOutput || '';
        record?.({ id: update.toolCallId, tool: name === 'Unknown' || !name ? call.title ?? 'tool' : name, input: Object.keys(input ?? {}).length ? input : { title: call.title }, result: output, error: call.status === 'failed' });
        call.recorded = true;
      }
      if (relayTool(call) || plumbingStep(name, input)) { if (ended) call.ended = true; return; } // Relay shows its own tools itself
      if (!known?.shown) {
        call.shown = true;
        if (name === 'Bash') report({ runningCommand: { text: input.command } });
        else if (name === 'WebSearch') webSearch?.(String(input.query ?? ''), true);
        else if (name === 'WebFetch') report({ label: toolLabel(name, String(input.url ?? '').slice(0, 100)), ...(/^https?:/.test(input.url ?? '') && { url: input.url }) });
        else if (call.kind !== 'think') report({ label: toolLabel(name, String(input.file_path ?? call.title ?? '').replace(cwd, '.').slice(0, 100)) });
      }
      if (ended && !known?.ended) {
        call.ended = true;
        if (name === 'Bash') report({ command: { text: input.command, output: (textOf(call.content) || String(call.rawOutput?.output ?? call.rawOutput ?? '')).slice(-4000), exit: call.status === 'failed' ? 1 : 0 } });
        else if (name === 'WebSearch') webSearch?.(String(input.query ?? ''), false, call.status === 'failed');
        else if (name === 'Edit' && call.status === 'completed') {
          const diffs = (call.content ?? []).filter((part) => part?.type === 'diff' && part.path);
          const editedPaths = diffs.length ? [...new Set(diffs.map((part) => part.path))] : (input.file_path ? [input.file_path] : []);
          const verb = call.kind === 'delete' ? 'Deleted' : input.created ? 'Created' : 'Edited';
          for (const editedPath of editedPaths) report({ workspaceEdit: { root: cwd, path: editedPath, verb } });
        }
      }
    }
  };
  connection.onPermission = async ({ toolCall, options = [] }) => {
    const call = { ...tools.get(toolCall?.toolCallId), ...toolCall };
    const { name, input } = permissionFor(call);
    const allowed = !signal.aborted && await decide(name, input);
    // Only for this one time: Relay's mode decides again next time.
    // Never fall back to `cancelled` when a reject option exists: `cancelled` aborts the whole Antigravity turn without a reply.
    if (allowed) {
      return options.find((option) => option.kind === 'allow_once')?.optionId
        ?? options.find((option) => /^allow/i.test(option.kind ?? ''))?.optionId
        ?? null;
    }
    return options.find((option) => option.kind === 'reject_once')?.optionId
      ?? options.find((option) => /^(?:reject|deny)/i.test(option.kind ?? ''))?.optionId
      ?? null;
  };
  try {
    const info = reused || reusedConnection ? entry.info : await connection.start();
    startedInfo = info;
    if (audio.length && info.agentCapabilities?.promptCapabilities?.audio !== true) throw new Error('This Antigravity version does not accept recordings.');
    const mcpServers = mcp ? [{ name: 'relay', command: mcp.command, args: mcp.args, env: Object.entries(mcp.env).map(([name, value]) => ({ name, value: String(value) })) }] : [];
    if (reused) { /* the session is open already */ }
    else if (resumeId) {
      await connection.call(info.agentCapabilities?.sessionCapabilities?.resume ? 'session/resume' : 'session/load', { sessionId, cwd, mcpServers }, 60000);
    } else sessionId = (await connection.call('session/new', { cwd, mcpServers }, 60000)).sessionId;
    signal.throwIfAborted();
    if (modelId) await connection.call('session/set_model', { sessionId, modelId });
    await connection.call('session/set_mode', { sessionId, modeId: mode === 'plan' ? 'plan' : 'default' });
    live = true;
    onSession?.(sessionId);
    const text = [!resumeId && instructions, prompt].filter(Boolean).join('\n\n');
    let result = await connection.call('session/prompt', { sessionId, prompt: [
      ...images.map((data) => ({ type: 'image', mimeType: mimeOf(data), data })),
      ...audio.map(({ data, ext }) => ({ type: 'audio', mimeType: audioMime[ext] ?? 'audio/wav', data })),
      { type: 'text', text }] }, 0);
    signal.throwIfAborted();
    // Google's API sometimes refuses one request mid-turn; the same session usually goes on when asked to continue.
    for (let tries = 0; providerError && tries < 2; tries++) {
      providerError = null;
      report({ label: 'Retrying…' });
      result = await connection.call('session/prompt', { sessionId, prompt: [{ type: 'text', text: '[Relay] Your last model request failed with a temporary provider error. Continue the task from where you stopped; do not repeat finished steps.' }] }, 0);
      signal.throwIfAborted();
    }
    if (providerError && !content) throw new Error(providerError);
    if (!content && Array.isArray(result?.content)) {
      const fallback = textOf(result.content);
      if (fallback) { content = fallback; progress(fallback); }
    }
    // If Antigravity stopped after thinking or a rejected tool call without emitting text, nudge it once inside the same session
    // so its reasoning is not thrown away.
    if (!audio.length && !content && result?.stopReason !== 'refusal' && !signal.aborted && sessionId) {
      report({ label: 'Finishing reply…' });
      const nudge = await connection.call('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: 'Do NOT call any tools, files, or commands. Output your complete final reply directly as text right now.' }],
      }, 0).catch(() => null);
      signal.throwIfAborted();
      if (nudge) {
        if (!content && Array.isArray(nudge.content)) {
          const fallback = textOf(nudge.content);
          if (fallback) { content = fallback; progress(fallback); }
        }
        result = { ...result, usage: nudge.usage ?? result.usage, stopReason: nudge.stopReason ?? result.stopReason };
      }
    }
    const remaining = typeof openTasks === 'function'
      ? openTasks()
      : planTodos.map((item, idx) => ({ ...item, number: idx + 1 })).filter((item) => item.status !== 'completed');
    if (content && result?.stopReason !== 'refusal' && !signal.aborted && sessionId && remaining.length) {
      suppressText = true;
      const taskHint = remaining.map((item) => `${item.number}. ${item.content} (${item.status})`).join('; ');
      await connection.call('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: `[Relay] Your reply above was already sent to the user, but the task list still has open items: ${taskHint}. If those steps are actually finished (for example the visual/answer was already shown), call mcp_relay_update_tasks now with completed: [${remaining.map((item) => item.number).join(',')}] and output nothing. Only finish genuinely missing work, or if blocked/waiting on the user, output nothing.` }],
      }, 0).catch(() => null);
      suppressText = false;
      signal.throwIfAborted();
    }
    const usage = result?.usage ?? {};
    if (!content) throw new Error(result?.stopReason === 'refusal' ? 'Antigravity declined this request.' : 'Antigravity finished without a reply.');
    finished = true;
    return { content, sessionId, inputTokens: inputOf(usage), outputTokens: (usage.outputTokens ?? 0), cachedTokens: usage.cachedReadTokens ?? 0,
      cacheWriteTokens: usage.cachedWriteTokens ?? 0, steps: tools.size, generationMs: Date.now() - (firstOutput ?? started), contextTokens, contextWindow };
  } catch (error) {
    signal.throwIfAborted();
    throw error.code === -32000 ? new Error('Antigravity is not signed in. Open Settings → Providers → Antigravity and choose Sign in.') : error;
  } finally {
    signal.removeEventListener('abort', abort);
    // A turn that ended well leaves its session open for the next message; otherwise it is closed.
    if (dictation && finished && !signal.aborted && !connection.dead) {
      entry ??= { connection, key, info: null, mcp: null, sessionId: null };
      entry.info ??= startedInfo;
      parkDictation(entry);
    } else if (dictation) {
      if (entry) dropDictation(entry);
      else connection.close();
    } else if (canLive && finished && !signal.aborted && sessionId && !connection.dead) {
      entry ??= { connection, key, info: null, mcp, sessionId };
      entry.info ??= startedInfo;
      entry.sessionId = sessionId;
      parkLive(entry);
    } else if (entry) dropLive(entry);
    else connection.close();
  }
}

// The answer of "agy -p /usage": plan limits per group of models (which limits there are depends on the plan).
function parseUsage(text) {
  let data;
  try { data = JSON.parse(text).command?.data; } catch { return []; }
  return (data?.groups ?? []).flatMap((group) => (group.buckets ?? []).filter((bucket) => Number.isFinite(bucket.remaining_fraction)).map((bucket) => {
    const kind = String(bucket.window ?? '') + ' ' + String(bucket.name ?? '') + ' ' + String(bucket.id ?? '');
    const reset = Date.parse(bucket.reset_time ?? '');
    return { label: /week/i.test(kind) ? 'Weekly limit' : /5.?h|five.?h/i.test(kind) ? '5-hour limit' : String(bucket.name ?? 'Limit').replace(/ *remaining$/i, ''),
      group: String(group.name ?? ''), models: String(group.description ?? ''), usedPercent: Math.round(100 * (1 - bucket.remaining_fraction)), resetsAt: Number.isFinite(reset) ? reset : null };
  })).sort((a, b) => a.label.startsWith('5') === b.label.startsWith('5') ? 0 : a.label.startsWith('5') ? -1 : 1);
}

// Every open session ends with Relay (and at the end of a test).
function closeLive() {
  for (const entry of [...liveSessions.values()]) dropLive(entry);
  if (warmDictation) dropDictation(warmDictation);
}

module.exports = { plumbingStep, inputOf, mimeOf, parseUsage, parseModels, probe, run, groupModels, variantOf, permissionFor, closeLive };
