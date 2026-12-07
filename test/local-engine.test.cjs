const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalEngine, toOpenAI, requestBody, ollamaEntries, idleMs } = require('../src/main/local-engine.cjs');

test('Ollama messages become OpenAI messages with matching tool call ids', () => {
  const out = toOpenAI([
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hi', images: ['abc'] },
    { role: 'assistant', content: '', thinking: 'hm', tool_calls: [{ function: { name: 'a', arguments: { x: 1 } } }, { id: 'z', function: { name: 'b', arguments: {} } }] },
    { role: 'tool', tool_name: 'b', tool_call_id: 'z', content: 'B' },
    { role: 'tool', tool_name: 'a', content: 'A' },
    { role: 'system', content: 'late note' },
  ]);
  assert.match(out[1].content, /cannot see it/);
  assert.equal(out[2].reasoning_content, 'hm');
  assert.equal(out[2].tool_calls[0].function.arguments, '{"x":1}');
  assert.equal(out[3].tool_call_id, 'z');
  assert.equal(out[4].tool_call_id, out[2].tool_calls[0].id);
  assert.equal(out[5].role, 'user');
});

test('thinking, length and temperature are passed on', () => {
  const body = requestBody({ messages: [], think: false, options: { num_predict: 100, temperature: 0.2 } }, {});
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(body.max_tokens, 100);
  assert.equal(body.temperature, 0.2);
  assert.equal(requestBody({ messages: [], think: 'high' }, {}).chat_template_kwargs.enable_thinking, true);
  assert.equal('chat_template_kwargs' in requestBody({ messages: [] }, {}), false);
});

test('the server stream becomes Ollama entries; tool calls arrive whole', async () => {
  const lines = [
    { choices: [{ delta: { reasoning_content: 'think' } }] },
    { choices: [{ delta: { content: 'Hello' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{"pa' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }] }, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 50, completion_tokens: 7 }, timings: { cache_n: 40 } },
  ].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n';
  const bytes = new TextEncoder().encode(lines);
  const stream = (async function* () { yield bytes.slice(0, 25); yield bytes.slice(25); })();
  const entries = [];
  for await (const entry of ollamaEntries(stream, 'm.gguf')) entries.push(entry);
  assert.equal(entries[0].message.thinking, 'think');
  assert.equal(entries[1].message.content, 'Hello');
  const last = entries.at(-1);
  assert.equal(last.done, true);
  assert.deepEqual(last.message.tool_calls, [{ id: 'c1', function: { name: 'read', arguments: { path: 'a' } } }]);
  assert.deepEqual([last.prompt_eval_count, last.eval_count, last.prompt_cache_count], [50, 7, 40]);
});

test('only GGUF files next to an engine are offered', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-engine-'));
  fs.mkdirSync(path.join(root, 'models'));
  for (const name of ['A-MTP-Q4_K_M.gguf', 'mmproj-F16.gguf', 'B.gguf.part']) fs.writeFileSync(path.join(root, 'models', name), 'x');
  const engine = createLocalEngine({ root });
  assert.deepEqual(engine.list(), []);
  const build = path.join(root, 'engine', 'b1');
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(build, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'), '');
  assert.deepEqual(engine.list().map((model) => [model.name, model.mtp, Boolean(model.projector)]), [['A-MTP-Q4_K_M.gguf', true, true]]);
  assert.equal(engine.has('A-MTP-Q4_K_M.gguf'), true);
  assert.equal(engine.has('qwen3.5:9b'), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('keep-alive values', () => {
  assert.equal(idleMs(-1), Infinity);
  assert.equal(idleMs('0'), 0);
  assert.equal(idleMs('30m'), 1800000);
  assert.equal(idleMs(undefined), 600000);
});
