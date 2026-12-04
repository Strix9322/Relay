'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { runConnectorToolLoop } = require('../src/main/connectors/tool-loop.cjs');
const { anthropicAdapter, openaiAdapter, geminiAdapter } = require('../src/main/connectors/adapters.cjs');

test('provider-agnostic tool loop runs multi-turn tool calls across OpenAI, Anthropic, and Gemini adapters', async () => {
  const toolSpecs = [{
    name: 'gmail__search_threads',
    originalName: 'search_threads',
    connectorId: 'gmail',
    connectorName: 'Gmail',
    description: 'Search Gmail',
    jsonSchema: { type: 'object', properties: { q: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  }];

  // 1. Anthropic adapter
  let anthTurn = 0;
  const anthLog = [];
  const anthResult = await runConnectorToolLoop({
    adapter: anthropicAdapter,
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: [{ role: 'user', content: 'Find invoices' }],
    toolSpecs,
    callModel: async ({ iteration }) => {
      anthTurn++;
      if (iteration === 1) {
        return {
          stop_reason: 'tool_use',
          content: [{ type: 'tool_use', id: 'tu_1', name: 'gmail__search_threads', input: { q: 'invoice' } }],
        };
      }
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Found 3 invoices.' }] };
    },
    executeTool: async (_spec, args) => ({ content: `3 emails matching ${args.q}` }),
    onActivity: (entry) => anthLog.push(entry),
  });
  assert.equal(anthTurn, 2);
  assert.equal(anthResult.text, 'Found 3 invoices.');
  assert.equal(anthLog.length, 1);
  assert.equal(anthLog[0].status, 'ok');
  assert.equal(anthLog[0].connectorId, 'gmail');

  // 2. OpenAI / DeepSeek adapter
  let oaiTurn = 0;
  const oaiResult = await runConnectorToolLoop({
    adapter: openaiAdapter,
    provider: 'deepseek',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'Find invoices' }],
    toolSpecs,
    callModel: async ({ iteration }) => {
      oaiTurn++;
      if (iteration === 1) {
        return {
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'c1', type: 'function', function: { name: 'gmail__search_threads', arguments: '{"q":"tax"}' } }],
            },
          }],
        };
      }
      return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done with tax search.' } }] };
    },
    executeTool: async () => ({ content: 'tax email' }),
  });
  assert.equal(oaiTurn, 2);
  assert.equal(oaiResult.text, 'Done with tax search.');

  // 3. Gemini adapter
  let gemTurn = 0;
  const gemResult = await runConnectorToolLoop({
    adapter: geminiAdapter,
    provider: 'gemini',
    model: 'gemini-2.5-pro',
    messages: [{ role: 'user', parts: [{ text: 'Find invoices' }] }],
    toolSpecs,
    callModel: async ({ iteration }) => {
      gemTurn++;
      if (iteration === 1) {
        return {
          candidates: [{ content: { parts: [{ functionCall: { name: 'gmail__search_threads', args: { q: 'receipt' } } }] } }],
        };
      }
      return { candidates: [{ content: { parts: [{ text: 'Receipt located.' }] } }] };
    },
    executeTool: async () => ({ content: 'receipt #42' }),
  });
  assert.equal(gemTurn, 2);
  assert.equal(gemResult.text, 'Receipt located.');
});

test('tool loop enforces maxIterations, per-call timeout, confirmation denial, and unsupported model notice', async () => {
  const specs = [
    {
      name: 'gmail__search_threads',
      originalName: 'search_threads',
      connectorId: 'gmail',
      description: 'Search',
      jsonSchema: { type: 'object', properties: {} },
    },
    {
      name: 'gmail__send_email',
      originalName: 'send_email',
      connectorId: 'gmail',
      description: 'Send email',
      jsonSchema: { type: 'object', properties: {} },
    },
  ];

  // Max iterations cap
  const capped = await runConnectorToolLoop({
    provider: 'openai',
    model: 'gpt-4.1',
    messages: [{ role: 'user', content: 'loop forever' }],
    toolSpecs: specs,
    maxIterations: 2,
    callModel: async () => ({
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          tool_calls: [{ id: 'c_loop', type: 'function', function: { name: 'gmail__search_threads', arguments: '{}' } }],
        },
      }],
    }),
    executeTool: async () => ({ content: 'ok' }),
  });
  assert.equal(capped.stoppedByMaxIterations, true);
  assert.equal(capped.iterations, 2);
  assert.match(capped.notice, /maximum of 2/i);

  // Per-call timeout + denied confirmation
  const log = [];
  let turn = 0;
  const res = await runConnectorToolLoop({
    provider: 'openai',
    model: 'gpt-4.1',
    messages: [{ role: 'user', content: 'do both' }],
    toolSpecs: specs,
    toolTimeoutMs: 50,
    confirmAction: async () => false,
    onActivity: (e) => log.push(e),
    callModel: async () => {
      turn++;
      if (turn === 1) {
        return {
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              tool_calls: [
                { id: 'c_slow', type: 'function', function: { name: 'gmail__search_threads', arguments: '{}' } },
                { id: 'c_send', type: 'function', function: { name: 'gmail__send_email', arguments: '{}' } },
              ],
            },
          }],
        };
      }
      return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Handled.' } }] };
    },
    executeTool: async () => new Promise((r) => setTimeout(() => r({ content: 'late' }), 400)),
  });
  assert.equal(res.text, 'Handled.');
  assert.equal(log[0].status, 'error');
  assert.match(log[0].error, /timed out/i);
  assert.equal(log[1].status, 'denied');

  // Unsupported model returns clear notice and sends no tools
  let receivedTools = null;
  const unsupported = await runConnectorToolLoop({
    provider: 'openai',
    model: 'o1-mini',
    messages: [{ role: 'user', content: 'hi' }],
    toolSpecs: specs,
    callModel: async ({ tools }) => {
      receivedTools = tools;
      return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Plain answer.' } }] };
    },
    executeTool: async () => ({ content: 'should not run' }),
  });
  assert.deepEqual(receivedTools, []);
  assert.equal(unsupported.unsupportedTools, true);
  assert.match(unsupported.notice, /does not support tool calling/i);
  assert.equal(unsupported.text, 'Plain answer.');
});
