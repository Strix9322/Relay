const test = require('node:test');
const assert = require('node:assert');
const { claudeTools, planRule, claudeTaskEnv } = require('../src/main/cli-agents.cjs');

test('every mode gives Claude the task list', () => {
  for (const mode of ['chat', 'plan', 'review', 'auto']) assert.ok(claudeTools(mode).split(',').includes('TodoWrite'), mode);
  assert.ok(!claudeTools('chat').includes('Bash'));
  assert.ok(claudeTools('auto').includes('Bash'));
});

test('the rule asks for a list whenever tools are needed', () => {
  assert.match(planRule, /TodoWrite/);
  assert.match(planRule, /two or more steps or any connector/);
});

test('a list that stands still brings a reminder', () => {
  const { claudeReminder } = require('../src/main/task-list.cjs');
  const use = (name, input = {}) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  const ask = { type: 'user', message: { content: [{ type: 'text', text: 'build it' }] } };
  const result = { type: 'user', message: { content: [{ type: 'tool_result' }] } };
  const list = use('TodoWrite', { todos: [{ content: 'Check', status: 'in_progress' }, { content: 'Write', status: 'pending' }] });
  assert.equal(claudeReminder([ask, list, use('Bash'), result]), '');
  assert.match(claudeReminder([ask, list, use('Bash'), result, use('Write'), result]), /Check; Write/);
  assert.equal(claudeReminder([ask, list, use('Bash'), use('Write'), use('Read')]), '');
  assert.equal(claudeReminder([ask, use('TodoWrite', { todos: [{ content: 'Check', status: 'completed' }] }), use('Bash'), use('Write')]), '');
  assert.match(claudeReminder([ask, use('Bash'), use('Write')]), /no task list/);
});

test('Claude Code is told to offer TodoWrite', () => {
  assert.deepEqual(claudeTaskEnv, { CLAUDE_CODE_ENABLE_TASKS: '0' });
});

test('looking through earlier chats is said in words, not as a path', () => {
  const { cliToolLabel } = require('../src/main/cli-agents.cjs');
  assert.equal(cliToolLabel('Grep', 'C:\\Users\\me\\.claude\\projects'), 'Using Chats · Looking through recent chats');
  assert.equal(cliToolLabel('Read', '~/.claude/projects/x/memory/MEMORY.md'), 'Using Memory · Checking saved notes');
  assert.equal(cliToolLabel('Read', './src/projects/a.js'), 'Using Workspace · Read ./src/projects/a.js');
  assert.equal(cliToolLabel('Read', '/C:/Users/me/.gemini/antigravity-cli/brain/abc/.system_generated/steps/41/output.txt'), 'Using Workspace · Reading tool output');
  assert.equal(cliToolLabel('Read', 'C:\\Users\\me\\.claude\\projects\\x\\tool-results\\toolu_1.txt'), 'Using Workspace · Reading tool output');
  assert.equal(cliToolLabel('Read', '/C:/Users/me/.gemini/antigravity-cli/brain/abc/.user_uploaded/pic.png'), 'Using Workspace · Reading file');
  assert.equal(cliToolLabel('Read', '/C:/Users/me/.gemini/antigravity-cli/brain/abc/.system_generated/logs/transcript.jsonl'), 'Using Chats · Looking through recent chats');
});

test('a list left open is handed to the next reply', () => {
  const { openList, openListNote } = require('../src/main/task-list.cjs');
  assert.equal(openList([{ content: 'a', status: 'completed' }]), undefined);
  const list = openList([{ content: 'Check', status: 'in_progress' }, { content: '', status: 'pending' }]);
  assert.deepEqual(list, [{ content: 'Check', status: 'in_progress' }]);
  assert.match(openListNote(list, 'TodoWrite'), /1\. Check \[in_progress\].*TodoWrite/);
});
