const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plumbingStep } = require('../src/main/antigravity-acp.cjs');

test('plumbing around Relay tools is hidden, real work is not', () => {
  const home = 'C:\\Users\\a\\.gemini\\antigravity-cli\\mcp\\relay\\';
  assert.ok(plumbingStep('Read', { file_path: home + 'doc_edit.json' }));
  assert.ok(plumbingStep('Bash', { command: 'MCP Tool office_list' }));
  assert.ok(!plumbingStep('Read', { file_path: 'C:\\project\\doc_edit.json' }));
  assert.ok(!plumbingStep('Edit', { file_path: home + 'doc_edit.json' }));
  assert.ok(!plumbingStep('Bash', { command: 'echo MCP Tool office_list' }));
  assert.ok(!plumbingStep('Bash', { command: 'npm test' }));
});
