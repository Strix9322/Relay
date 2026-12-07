'use strict';
// Relay's own engine for local models: llama.cpp's llama-server, tuned for one user on one graphics card, with the GGUF
// files in <root>/models. It answers in Ollama's shape (tags, show, chat as NDJSON), so the rest of Relay uses it like any
// local model.
//
// <root>/engine/<build>/llama-server.exe   the engine (the newest build folder is used)
// <root>/models/*.gguf                     the models ("mmproj*" files add pictures; "MTP" in a name: speculative decoding)
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');

const DEFAULT_CTX = 32768;    // a window that is enough for an agent and leaves the card room for everything else
const HEADROOM_MB = 768;      // graphics memory left to the desktop, the browser and Relay itself: without it Windows stutters
const DEFAULT_IDLE = 10 * 60000;
const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';

function idleMs(keepAlive) {
  if (keepAlive === -1 || keepAlive === '-1') return Infinity;
  if (keepAlive === 0 || keepAlive === '0') return 0;
  const match = /^(\d+)([smh])$/.exec(String(keepAlive ?? ''));
  return match ? Number(match[1]) * { s: 1000, m: 60000, h: 3600000 }[match[2]] : DEFAULT_IDLE;
}

// Ollama's messages in the OpenAI shape llama-server takes.
function toOpenAI(messages, { vision = false } = {}) {
  const waiting = [];
  let next = 0;
  return messages.map((message, index) => {
    if (message.role === 'assistant') {
      const out = { role: 'assistant', content: message.content ?? '' };
      if (message.thinking) out.reasoning_content = message.thinking;
      if (message.tool_calls?.length) {
        out.tool_calls = message.tool_calls.map((call) => {
          const id = call.id || 'call_' + (next++);
          waiting.push({ id, name: call.function.name });
          const args = call.function.arguments;
          return { id, type: 'function', function: { name: call.function.name, arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) } };
        });
      }
      return out;
    }
    if (message.role === 'tool') {
      const at = waiting.findIndex((item) => (message.tool_call_id ? item.id === message.tool_call_id : item.name === message.tool_name));
      const match = at >= 0 ? waiting.splice(at, 1)[0] : null;
      return { role: 'tool', tool_call_id: message.tool_call_id || match?.id || 'call_0', content: String(message.content ?? '') };
    }
    // Chat templates accept one system message, at the start: a later one is passed on as the user's.
    const role = message.role === 'system' && index > 0 ? 'user' : message.role;
    if (message.images?.length) {
      if (!vision) return { role, content: (message.content ?? '') + '\n[A picture was attached; this model cannot see it.]' };
      return { role, content: [{ type: 'text', text: message.content ?? '' },
        ...message.images.map((data) => ({ type: 'image_url', image_url: { url: `data:${data.startsWith('/9j/') ? 'image/jpeg' : 'image/png'};base64,${data}` } }))] };
    }
    return { role, content: message.content ?? '' };
  });
}

function requestBody(body, options) {
  const predict = body.options?.num_predict;
  return {
    messages: toOpenAI(body.messages ?? [], options),
    stream: true,
    stream_options: { include_usage: true },
    cache_prompt: true,
    ...(body.tools?.length && { tools: body.tools, parallel_tool_calls: true }),
    ...(Number.isFinite(predict) && predict > 0 && { max_tokens: predict }),
    ...(Number.isFinite(body.options?.temperature) && { temperature: body.options.temperature }),
    ...(body.think !== undefined && { chat_template_kwargs: { enable_thinking: body.think !== false } }),
  };
}

async function* serverEvents(stream) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const bytes of stream) {
    buffer += decoder.decode(bytes, { stream: true });
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line.startsWith('data:') && line !== 'data: [DONE]') yield JSON.parse(line.slice(5));
    }
  }
}

// The server's stream as Ollama's NDJSON entries. Tool calls arrive in pieces and are handed over whole at the end.
async function* ollamaEntries(stream, model) {
  const calls = [];
  let usage = null, timings = null, reason = 'stop';
  for await (const event of serverEvents(stream)) {
    if (event.error) throw new Error(event.error.message ?? String(event.error));
    if (event.usage) usage = event.usage;
    if (event.timings) timings = event.timings;
    const choice = event.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) reason = choice.finish_reason === 'length' ? 'length' : 'stop';
    const delta = choice.delta ?? {};
    for (const piece of delta.tool_calls ?? []) {
      const call = calls[piece.index ?? 0] ??= { id: piece.id || 'call_' + crypto.randomUUID().slice(0, 12), name: '', arguments: '' };
      if (piece.function?.name) call.name += piece.function.name;
      if (piece.function?.arguments) call.arguments += piece.function.arguments;
    }
    if (delta.content || delta.reasoning_content) {
      yield { model, message: { role: 'assistant', content: delta.content ?? '', ...(delta.reasoning_content && { thinking: delta.reasoning_content }) }, done: false };
    }
  }
  const toolCalls = calls.filter(Boolean).map((call) => {
    let args = {};
    try { args = JSON.parse(call.arguments || '{}'); } catch { args = { _unparsed: call.arguments }; }
    return { id: call.id, function: { name: call.name, arguments: args } };
  });
  yield {
    model, message: { role: 'assistant', content: '', ...(toolCalls.length && { tool_calls: toolCalls }) }, done: true, done_reason: reason,
    prompt_eval_count: usage?.prompt_tokens ?? 0, eval_count: usage?.completion_tokens ?? 0,
    prompt_cache_count: timings?.cache_n ?? usage?.prompt_tokens_details?.cached_tokens ?? 0,
    ...(timings && { timings }),
  };
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

function createLocalEngine({ root, threads = Math.max(4, Math.floor(os.cpus().length / 2)), speculative, extraArgs = [] }) {
  const modelsDir = path.join(root, 'models');
  const pidFile = path.join(root, 'engine.pid');
  const stateFile = path.join(root, 'engine-state.json');
  let running = null;           // { name, child, port, key, ctx, requested, vision, spec, ready }
  let loading = null;
  let active = 0;
  let idleTimer = null;
  let idleAfter = DEFAULT_IDLE;
  const waiters = [];

  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const writeState = (state) => { try { fs.writeFileSync(stateFile, JSON.stringify(state)); } catch { /* only a hint */ } };

  function binary() {
    try {
      return fs.readdirSync(path.join(root, 'engine')).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        .map((build) => path.join(root, 'engine', build, exe)).find((file) => fs.existsSync(file)) ?? null;
    } catch { return null; }
  }

  function list() {
    if (!binary()) return [];
    let files;
    try { files = fs.readdirSync(modelsDir); } catch { return []; }
    const projector = files.find((file) => /^mmproj.*\.gguf$/i.test(file));
    const size = (file) => fs.statSync(path.join(modelsDir, file)).size;
    return files.flatMap((name) => {
      if (!/\.gguf$/i.test(name) || /^mmproj/i.test(name)) return [];
      // A model in several files is one entry (its first file; the engine finds the rest), offered when all are there.
      const shard = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i.exec(name);
      if (shard && Number(shard[2]) !== 1) return [];
      const parts = shard ? files.filter((other) => other.startsWith(shard[1] + '-') && other.endsWith('-of-' + shard[3] + '.gguf')) : [name];
      if (shard && parts.length !== Number(shard[3])) return [];
      return [{ name, file: path.join(modelsDir, name), size: parts.reduce((total, part) => total + size(part), 0),
        // Qwen4 carries its drafting layer inside every file.
        mtp: /mtp|^qwen4/i.test(name), projector: projector && !shard ? path.join(modelsDir, projector) : null }];
    });
  }
  const find = (name) => list().find((model) => model.name === name) ?? null;
  const has = (name) => typeof name === 'string' && /\.gguf$/i.test(name) && Boolean(find(name));

  // A server left behind by a crash would keep the graphics memory.
  function killStale() {
    let pid, owner;
    try { [pid, owner] = fs.readFileSync(pidFile, 'utf8').split(' ').map(Number); } catch { return; }
    // Another Relay that is still running keeps its server.
    if (owner > 0) { try { process.kill(owner, 0); return; } catch { /* that one is gone */ } }
    fs.rmSync(pidFile, { force: true });
    if (!Number.isSafeInteger(pid) || pid <= 0 || process.platform !== 'win32') return;
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (error, out) => {
      if (!error && out.toLowerCase().includes(exe)) { try { process.kill(pid); } catch { /* gone */ } }
    });
  }

  // The speed set-up. The layers put on the card are fitted by the engine to the free memory of the moment, keeping
  // HEADROOM_MB free; what does not fit runs on the processor instead of swapping graphics memory (which freezes Windows).
  function argumentsFor(model, { port, ctx, spec, vision }) {
    return ['-m', model.file, '--host', '127.0.0.1', '--port', String(port), '--no-ui', '--jinja',
      '-np', '1',                                   // one user: the whole window and no memory split between slots
      '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0',  // flash attention and an 8-bit KV cache: half the memory per token
      '-t', String(threads), '-b', '2048', '-ub', '512',
      '--cache-ram', '2048', '--ctx-checkpoints', '32', '--cache-reuse', '256', // earlier turns are not read again
      '--reasoning-format', 'deepseek',
      // Qwen4 keeps a large word-pair table (engram): it is read from the disk as needed instead of filling memory.
      ...(/^qwen4/i.test(model.name) ? ['--load-mode', 'mmap', '--lazy-mode', 'on', '-ot', 'per_layer_token_embd=CPU'] : []),
      '-c', String(ctx || DEFAULT_CTX), '--fit-target', String(HEADROOM_MB),
      ...(spec === 'mtp' ? ['--spec-type', 'draft-mtp,ngram-mod', '--spec-draft-n-max', '3'] : spec === 'ngram' ? ['--spec-type', 'ngram-mod'] : []),
      ...(vision && model.projector ? ['--mmproj', model.projector, '--no-mmproj-offload'] : []), ...extraArgs];
  }

  async function startServer(model, options, signal) {
    const port = await freePort();
    const key = crypto.randomBytes(24).toString('hex');
    const log = path.join(root, 'engine.log');
    const out = fs.openSync(log, 'w');
    // The key goes in the environment, not on the command line other programs can read.
    const child = spawn(binary(), argumentsFor(model, { port, ...options }), { windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, LLAMA_API_KEY: key } });
    fs.closeSync(out);
    let exited = false;
    child.once('exit', () => { exited = true; if (running?.child === child) running = null; });
    child.once('error', () => { exited = true; });
    fs.writeFileSync(pidFile, (child.pid ?? '') + ' ' + process.pid);
    // Loading and sampling must not take the processor away from the interface.
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* normal priority then */ }
    const url = `http://127.0.0.1:${port}`;
    const headers = { Authorization: 'Bearer ' + key };
    const deadline = Date.now() + 240000;
    for (;;) {
      if (signal?.aborted) { child.kill(); signal.throwIfAborted(); }
      if (exited || Date.now() > deadline) {
        child.kill();
        let tail = '';
        try { tail = fs.readFileSync(log, 'utf8').split('\n').filter((line) => /error|fail|out of memory/i.test(line)).slice(-3).join(' ').slice(0, 400); } catch { /* no log */ }
        throw new Error('The local engine could not load ' + model.name + (tail ? ': ' + tail : '.'));
      }
      const healthy = await fetch(url + '/health', { headers, signal: AbortSignal.timeout(2000) }).then((response) => response.ok).catch(() => false);
      if (healthy) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const props = await fetch(url + '/props', { headers }).then((response) => response.json()).catch(() => ({}));
    return { child, url, headers, ctx: props.default_generation_settings?.n_ctx ?? options.ctx ?? DEFAULT_CTX };
  }

  const idle = () => (active ? new Promise((resolve) => waiters.push(resolve)) : Promise.resolve());

  async function unload() {
    clearTimeout(idleTimer);
    const old = running;
    running = null;
    if (!old) return;
    await new Promise((resolve) => { old.child.once('exit', resolve); if (!old.child.kill()) resolve(); setTimeout(resolve, 5000); });
    fs.rmSync(pidFile, { force: true });
  }

  // The model loaded and ready. A window the user chose (ctx) reloads it when it differs from the one running.
  async function ensure(name, { ctx, signal } = {}) {
    while (loading) await loading.catch(() => {});
    if (running?.name === name && (!ctx || ctx === running.requested || ctx === running.ctx)) return running;
    const model = find(name);
    if (!model) throw new Error(`The model ${name} is not in ${modelsDir}.`);
    loading = (async () => {
      await idle();
      await unload();
      // Fall back step by step when the card cannot take the full set-up (other programs may hold its memory).
      const plans = speculative !== undefined ? [speculative] : [model.mtp && 'mtp', 'ngram', null].filter((value, index, all) => value !== false && all.indexOf(value) === index);
      let failure;
      for (const spec of plans) {
        try {
          const server = await startServer(model, { ctx, spec, vision: Boolean(model.projector) }, signal);
          running = { ...server, name, requested: ctx, spec, vision: Boolean(model.projector) };
          writeState({ ...readState(), [name]: { ctx: server.ctx } });
          return running;
        } catch (error) { failure = error; if (signal?.aborted) throw error; }
      }
      throw failure;
    })();
    try { return await loading; } finally { loading = null; }
  }

  function arm() {
    clearTimeout(idleTimer);
    if (active || !running || idleAfter === Infinity) return;
    idleTimer = setTimeout(() => { if (!active) void unload(); }, idleAfter);
    idleTimer.unref?.();
  }
  const release = () => { active -= 1; if (!active) { for (const resolve of waiters.splice(0)) resolve(); arm(); } };

  async function chat(body, signal) {
    if (body.keep_alive !== undefined) idleAfter = idleMs(body.keep_alive);
    const server = await ensure(body.model, { signal });
    clearTimeout(idleTimer);
    active += 1;
    let response;
    try {
      response = await fetch(server.url + '/v1/chat/completions', { method: 'POST', signal,
        headers: { ...server.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody(body, { vision: server.vision })) });
      if (!response.ok) {
        const text = await response.text();
        let message = text;
        try { message = JSON.parse(text).error?.message ?? text; } catch { /* plain text */ }
        throw new Error(/context|exceed/i.test(message) ? `The conversation is larger than the model's window (${server.ctx} tokens). Use /compact or start a new chat.` : 'Local engine: ' + String(message).slice(0, 300));
      }
    } catch (error) { release(); throw error; }
    const entries = ollamaEntries(response.body, body.model);
    if (body.stream === false) {
      try {
        let content = '', thinking = '', last = null;
        for await (const entry of entries) { content += entry.message.content; thinking += entry.message.thinking ?? ''; last = entry; }
        return new Response(JSON.stringify({ ...last, message: { ...last.message, content, ...(thinking && { thinking }) } }));
      } finally { release(); }
    }
    let done = false;
    const finish = () => { if (!done) { done = true; release(); } };
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({
      async pull(controller) {
        try {
          const { value, done: end } = await entries.next();
          if (end) { finish(); controller.close(); return; }
          controller.enqueue(encoder.encode(JSON.stringify(value) + '\n'));
        } catch (error) { finish(); controller.error(error); }
      },
      async cancel() { finish(); await entries.return?.(); },
    }));
  }

  function show(name) {
    const model = find(name);
    const ctx = running?.name === name ? running.ctx : readState()[name]?.ctx ?? DEFAULT_CTX;
    return {
      capabilities: ['completion', 'tools', 'thinking', ...(model?.projector ? ['vision'] : [])],
      thinking: { values: [false, true] },
      model_info: { 'relay.context_length': ctx },
    };
  }

  const describe = (model) => ({ name: model.name, model: model.name, size: model.size, capabilities: ['completion'],
    details: { family: 'Relay engine', parameter_size: '', quantization_level: /(I?Q\d[\w]*?)\.gguf$/i.exec(model.name)?.[1] ?? '' } });

  // The Ollama routes Relay uses, for this engine's models.
  async function request(route, { body, signal } = {}) {
    if (route === 'chat') return chat(body, signal);
    if (route === 'show') return new Response(JSON.stringify(show(body.model)));
    if (route === 'generate' && body.keep_alive === 0) { if (running?.name === body.model) await unload(); return new Response('{}'); }
    throw new Error('The local engine does not offer "' + route + '".');
  }

  function stop() {
    clearTimeout(idleTimer);
    try { running?.child.kill(); } catch { /* gone */ }
    running = null;
    fs.rmSync(pidFile, { force: true });
  }

  killStale();
  return {
    root, list, has, request, ensure, unload, stop,
    isLoaded: (name) => running?.name === name,
    models: () => list().map(describe),
    running: () => (running ? [{ ...describe(find(running.name)), size_vram: find(running.name).size, context: running.ctx, speculative: running.spec }] : []),
    async context(name, options) { return (await ensure(name, options)).ctx; },
  };
}

module.exports = { createLocalEngine, toOpenAI, requestBody, ollamaEntries, idleMs };
