const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { groupModels, variantOf, permissionFor, run, closeLive } = require('../src/main/antigravity-acp.cjs');

test('Antigravity: variants of a model become reasoning levels', () => {
  const models = groupModels([{ modelId: 'gemini-x-high', name: 'Gemini X (High)' }, { modelId: 'gemini-x-xhigh', name: 'Gemini X (XHigh)' }, { modelId: 'gemini-x-low', name: 'Gemini X (Low)' }, { modelId: 'claude-y', name: 'Claude Y (Thinking)' }]);
  assert.deepEqual(models.map((model) => [model.id, model.displayName, model.levels]), [['gemini-x', 'Gemini X', ['low', 'high', 'xhigh']], ['claude-y', 'Claude Y (Thinking)', []]]);
  assert.equal(variantOf(models[0], 'xhigh'), 'gemini-x-xhigh');
  assert.equal(variantOf(models[0], undefined), 'gemini-x-xhigh');
  assert.equal(variantOf(models[1], 'high'), 'claude-y');
});

test('Antigravity: what it wants to do goes through the mode rules', () => {
  assert.equal(permissionFor({ kind: 'execute', rawInput: { CommandLine: 'dir' } }).input.command, 'dir');
  assert.equal(permissionFor({ kind: 'delete', locations: [{ path: 'a.txt' }] }).name, 'Edit');
  assert.equal(permissionFor({ kind: 'read', locations: [{ path: 'a.txt' }] }).name, 'Read');
  assert.equal(permissionFor({ kind: 'other', title: 'mcp__relay__x' }).name, 'Antigravity: mcp__relay__x');
  assert.equal(permissionFor({ kind: 'other', name: 'mcp_relay_show_visual', title: 'x' }).name, 'mcp__relay__x');
  assert.equal(permissionFor({ kind: 'execute', name: 'run_command', title: 'x', rawInput: { ServerName: 'relay', CommandLine: 'del x' } }).name, 'Bash');
  assert.equal(permissionFor({ kind: 'search', name: 'search_web', rawInput: { query: 'nvda' } }).name, 'WebSearch');
  assert.equal(permissionFor({ kind: 'execute', title: 'relay', rawInput: { command: 'rm x' } }).name, 'Bash');
});

test('Antigravity: plan limits, the 5-hour one first', () => {
  const { parseUsage } = require('../src/main/antigravity-acp.cjs');
  const list = parseUsage(JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', description: 'Gemini X', buckets: [
    { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.887, reset_time: '2026-12-02T20:13:22Z' },
    { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.5 }] }] } } }));
  assert.deepEqual(list.map((item) => [item.label, item.usedPercent]), [['5-hour limit', 50], ['Weekly limit', 11]]);
  assert.deepEqual(parseUsage('not json'), []);
});

test('Antigravity: the model list of the CLI', () => {
  const { parseModels } = require('../src/main/antigravity-acp.cjs');
  assert.deepEqual(parseModels('Fetching available models...\r\ngemini-x-low\tGemini X (Low)\r\n').map((model) => [model.id, model.displayName, model.levels]), [['gemini-x', 'Gemini X', ['low']]]);
  assert.deepEqual(parseModels('Error: authentication required'), []);
});

test('Antigravity: the cached part belongs to the input', () => {
  const { inputOf } = require('../src/main/antigravity-acp.cjs');
  assert.equal(inputOf({ inputTokens: 143916, cachedReadTokens: 1779200, cachedWriteTokens: 0 }), 1923116);
  assert.equal(inputOf({}), 0);
});

test('Antigravity sends no audio block for a text turn and one block per recording', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-acp-audio-'));
  const server = join(cwd, 'acp');
  t.after(() => { unlinkSync(server); rmdirSync(cwd); });
  writeFileSync(server, String.raw`
    process.chdir(require('node:os').tmpdir());
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params } = JSON.parse(line);
      let result = {};
      if (method === 'initialize') result = { agentCapabilities: { promptCapabilities: { audio: process.env.ACP_TEST_AUDIO === '1' } } };
      if (method === 'session/new') result = { sessionId: 'test' };
      if (method === 'session/prompt') result = { content: [{ type: 'text', text: JSON.stringify(params.prompt) }] };
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
    });
  `);
  const options = { binary: process.execPath, cwd, mode: 'chat', prompt: 'Hello',
    signal: AbortSignal.timeout(5000), progress() {}, report() {} };
  const withoutAudio = await run({ ...options, env: { ...process.env, ACP_TEST_AUDIO: '0' }, audio: [] });
  assert.deepEqual(JSON.parse(withoutAudio.content), [{ type: 'text', text: 'Hello' }]);

  const audio = [{ data: 'YWJj', ext: 'wav' }, { data: 'ZGVm', ext: 'mp3' }];
  const withAudio = await run({ ...options, env: { ...process.env, ACP_TEST_AUDIO: '1' }, audio });
  assert.deepEqual(JSON.parse(withAudio.content), [
    { type: 'audio', mimeType: 'audio/wav', data: 'YWJj' },
    { type: 'audio', mimeType: 'audio/mpeg', data: 'ZGVm' },
    { type: 'text', text: 'Hello' },
  ]);
  closeLive();
});

test('chat replaces progress after tools but keeps all chunks of the final message', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-acp-progress-'));
  const server = join(cwd, 'acp');
  t.after(() => { unlinkSync(server); rmdirSync(cwd); });
  writeFileSync(server, String.raw`
    process.chdir(require('node:os').tmpdir());
    const send = data => console.log(JSON.stringify({ jsonrpc: '2.0', ...data }));
    const update = update => send({ method: 'session/update', params: { update } });
    const text = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method } = JSON.parse(line);
      if (method === 'session/prompt') {
        for (let i = 0; i < 100; i++) {
          text('Progress ' + i);
          update({ sessionUpdate: 'tool_call', toolCallId: String(i), kind: 'read', title: 'Read' });
        }
        text('First.\n\n');
        text('Second.');
      }
      send({ id, result: method === 'session/new' ? { sessionId: 'progress' } : {} });
    });
  `);
  let visible = '', resets = 0;
  const result = await run({ binary: process.execPath, cwd, mode: 'chat', prompt: 'Test', incognito: true,
    signal: AbortSignal.timeout(5000), report() {}, toolLabel: () => 'Read',
    progress: text => { visible += text; }, resetReply: () => { visible = ''; resets++; } });
  assert.equal(resets, 100);
  assert.equal(visible, 'First.\n\nSecond.');
  assert.equal(result.content, visible);
});
