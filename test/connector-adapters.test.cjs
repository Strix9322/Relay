'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  sanitizeToolName,
  buildToolRegistry,
  sanitizeSchemaForGemini,
  anthropicAdapter,
  openaiAdapter,
  geminiAdapter,
  getAdapter,
  supportsToolCalling,
} = require('../src/main/connectors/adapters.cjs');

test('sanitizeToolName prefixes with connector id, strips invalid chars, and enforces 64-char limit', () => {
  assert.equal(sanitizeToolName('gmail', 'search_threads'), 'gmail__search_threads');
  assert.equal(sanitizeToolName('github', 'issues.list/by:repo'), 'github__issues_list_by_repo');
  assert.match(sanitizeToolName('123-conn', 'do something!'), /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/);

  const longA = sanitizeToolName('atlassian', 'very_long_jira_issue_search_endpoint_with_extra_parameters_part_one');
  const longB = sanitizeToolName('atlassian', 'very_long_jira_issue_search_endpoint_with_extra_parameters_part_two');
  assert.ok(longA.length <= 64);
  assert.ok(longB.length <= 64);
  assert.notEqual(longA, longB);
  assert.match(longA, /^[a-zA-Z0-9_-]+$/);
});

test('sanitizeSchemaForGemini strips unsupported keywords and resolves nullable/anyOf/$ref', () => {
  const input = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    $defs: {
      Tag: { type: 'string', description: 'Tag name', default: 'general' },
    },
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 200, description: 'Search text' },
      limit: { anyOf: [{ type: 'integer', minimum: 1, maximum: 50 }, { type: 'null' }] },
      kind: { const: 'thread' },
      tag: { $ref: '#/$defs/Tag' },
      labels: { type: 'array', items: { type: ['string', 'null'] } },
    },
    required: ['query', 'missing_field'],
  };

  const out = sanitizeSchemaForGemini(input);
  assert.equal(out.$schema, undefined);
  assert.equal(out.additionalProperties, undefined);
  assert.equal(out.$defs, undefined);
  assert.deepEqual(out.required, ['query']);
  assert.equal(out.properties.query.minLength, undefined);
  assert.equal(out.properties.limit.type, 'integer');
  assert.equal(out.properties.limit.nullable, true);
  assert.deepEqual(out.properties.kind.enum, ['thread']);
  assert.equal(out.properties.tag.type, 'string');
  assert.equal(out.properties.tag.default, undefined);
  assert.equal(out.properties.labels.items.nullable, true);
});

test('Anthropic adapter formats tools, parses tool_use blocks, and emits tool_result user message', () => {
  const { specs } = buildToolRegistry([{
    connectorId: 'gmail',
    tools: [{ name: 'search_threads', description: 'Search mail', jsonSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } }],
  }]);

  const tools = anthropicAdapter.toProviderTools(specs);
  assert.equal(tools[0].name, 'gmail__search_threads');
  assert.equal(tools[0].input_schema.type, 'object');

  const response = {
    stop_reason: 'tool_use',
    content: [
      { type: 'text', text: 'Checking Gmail...' },
      { type: 'tool_use', id: 'toolu_01', name: 'gmail__search_threads', input: { q: 'from:alice' } },
    ],
  };
  assert.equal(anthropicAdapter.isToolCallStop(response), true);
  const parsed = anthropicAdapter.parseToolCalls(response);
  assert.equal(parsed.text, 'Checking Gmail...');
  assert.deepEqual(parsed.calls, [{ id: 'toolu_01', name: 'gmail__search_threads', arguments: { q: 'from:alice' } }]);

  const msgs = anthropicAdapter.toToolResultMessages([{ id: 'toolu_01', name: 'gmail__search_threads', content: '2 threads', isError: false }]);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].role, 'user');
  assert.equal(msgs[0].content[0].type, 'tool_result');
  assert.equal(msgs[0].content[0].tool_use_id, 'toolu_01');

  assert.equal(anthropicAdapter.isToolCallStop({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] }), false);
});

test('OpenAI / DeepSeek adapter formats function tools, parses tool_calls, and emits tool role messages', () => {
  const adapter = getAdapter('deepseek');
  assert.equal(adapter, openaiAdapter);

  const tools = adapter.toProviderTools([{
    name: 'github__list_prs',
    description: 'List PRs',
    jsonSchema: { type: 'object', properties: { repo: { type: 'string' } } },
  }]);
  assert.equal(tools[0].type, 'function');
  assert.equal(tools[0].function.name, 'github__list_prs');

  const response = {
    choices: [{
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: 'call_abc',
          type: 'function',
          function: { name: 'github__list_prs', arguments: '{"repo":"relay"}' },
        }],
      },
    }],
  };
  assert.equal(adapter.isToolCallStop(response), true);
  const parsed = adapter.parseToolCalls(response);
  assert.deepEqual(parsed.calls, [{ id: 'call_abc', name: 'github__list_prs', arguments: { repo: 'relay' } }]);

  const msgs = adapter.toToolResultMessages([{ id: 'call_abc', name: 'github__list_prs', content: 'PR #1' }]);
  assert.deepEqual(msgs, [{ role: 'tool', tool_call_id: 'call_abc', name: 'github__list_prs', content: 'PR #1' }]);
});

test('Gemini adapter formats functionDeclarations, parses functionCall, and emits functionResponse', () => {
  const adapter = getAdapter('gemini');
  assert.equal(adapter, geminiAdapter);

  const tools = adapter.toProviderTools([{
    name: 'notion__search',
    description: 'Search pages',
    jsonSchema: { type: 'object', additionalProperties: false, properties: { query: { type: 'string' } }, required: ['query'] },
  }]);
  assert.equal(tools[0].functionDeclarations[0].name, 'notion__search');
  assert.equal(tools[0].functionDeclarations[0].parameters.additionalProperties, undefined);

  const response = {
    candidates: [{
      finishReason: 'STOP',
      content: {
        parts: [{ functionCall: { name: 'notion__search', args: { query: 'roadmap' } } }],
      },
    }],
  };
  assert.equal(adapter.isToolCallStop(response), true);
  const parsed = adapter.parseToolCalls(response);
  assert.equal(parsed.calls.length, 1);
  assert.equal(parsed.calls[0].name, 'notion__search');
  assert.deepEqual(parsed.calls[0].arguments, { query: 'roadmap' });

  const msgs = adapter.toToolResultMessages([{ id: parsed.calls[0].id, name: 'notion__search', content: 'Roadmap page' }]);
  assert.equal(msgs[0].role, 'user');
  assert.equal(msgs[0].parts[0].functionResponse.name, 'notion__search');
  assert.deepEqual(msgs[0].parts[0].functionResponse.response, { result: 'Roadmap page' });
});

test('supportsToolCalling detects unsupported models and respects explicit capability flags', () => {
  assert.equal(supportsToolCalling('openai', 'gpt-4.1').supported, true);
  assert.equal(supportsToolCalling('openai', 'o1-mini').supported, false);
  assert.equal(supportsToolCalling('ollama', 'llama3', { tools: false }).supported, false);
  assert.equal(supportsToolCalling('ollama', 'qwen2.5', { tools: true }).supported, true);
});
