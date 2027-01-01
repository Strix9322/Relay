'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseRawToolCalls, removeRawToolMarkup, rawToolMarker } = require('../src/main/ai.cjs');
const { providerCatalog } = require('../src/main/providers.cjs');
const { delegationGuidance } = require('../src/main/subagents.cjs');

describe('Raw XML tool call recovery', () => {
  const tools = [
    { function: { name: 'browser_click_at' } },
    { function: { name: 'read_file' } },
  ];

  it('recovers GLM session-suffixed XML tool calls and strips markup cleanly', () => {
    const sample = `I'm testing now.\n<tool_calls:6124c78e> <tool_call:6124c78e>browser_click_at<arg_key:6124c78e>x</arg_key:6124c78e>\n<arg_value:6124c78e>936</arg_value:6124c78e> <arg_key:6124c78e>y</arg_key:6124c78e>\n<arg_value:6124c78e>41</arg_value:6124c78e> </tool_call:6124c78e> </tool_calls:6124c78e>`;
    assert.equal(rawToolMarker.test(sample), true);
    const calls = parseRawToolCalls(sample, tools);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].function.name, 'browser_click_at');
    assert.deepEqual(calls[0].function.arguments, { x: 936, y: 41 });
    assert.equal(removeRawToolMarkup(sample), "I'm testing now.");
  });

  it('recovers Qwen/Hermes JSON <tool_call> blocks', () => {
    const sample = '<tool_call>{"name": "read_file", "arguments": {"path": "index.html"}}</tool_call>';
    assert.equal(rawToolMarker.test(sample), true);
    const calls = parseRawToolCalls(sample, tools);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].function.name, 'read_file');
    assert.deepEqual(calls[0].function.arguments, { path: 'index.html' });
    assert.equal(removeRawToolMarkup(sample), '');
  });
});

describe('Provider catalog coverage & subagent policy', () => {
  it('includes all major AI model makers, inference providers, and custom OpenAI-compatible', () => {
    for (const id of [
      'openai', 'anthropic', 'gemini', 'xai_api', 'deepseek', 'qwen', 'moonshot', 'zhipu',
      'tencent', 'minimax', 'bytedance', 'baidu', 'stepfun', 'yi', 'mistral', 'meta',
      'amazon', 'microsoft', 'cohere', 'perplexity', 'nvidia', 'upstage', 'ai21', 'inception',
      'inflection', 'liquid', 'nous', 'aionlabs', 'cerebras', 'sambanova', 'together',
      'fireworks', 'deepinfra', 'huggingface', 'hyperbolic', 'novita', 'siliconflow', 'chutes',
      'baseten', 'venice', 'openrouter', 'custom',
    ]) {
      assert.ok(Object.hasOwn(providerCatalog, id), `Missing provider: ${id}`);
    }
  });

  it('forbids spawning subagents without explicit user delegation', () => {
    assert.match(delegationGuidance, /NEVER call delegate_subagents on your own/i);
  });
});
