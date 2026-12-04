const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const { chatRoots, outsideChat } = require('../src/main/chat-access.cjs');

const home = path.join(os.tmpdir(), 'relay-chat-home');
const scratch = path.join(home, 'scratch');
const roots = chatRoots({ app: 'Claude Code', scratch, temp: path.join(home, 'temp'), home });
const check = (tool, input) => outsideChat(tool, input, { cwd: scratch, roots, home });

test('Chat mode reads its own folder, attachments and the history of its app without asking', () => {
  assert.equal(check('Read', { file_path: 'notes.txt' }), null);
  assert.equal(check('Grep', { pattern: 'relay' }), null);
  assert.equal(check('Read', { file_path: path.join(home, 'temp', 'relay-attachments', 'a.png') }), null);
  assert.equal(check('Grep', { pattern: 'x', path: '~/.claude/projects' }), null);
  assert.equal(check('Glob', { pattern: '**/*.md' }), null);
});

test('everything else on the computer is asked about', () => {
  assert.ok(check('Read', { file_path: path.join(home, 'Documents', 'private.txt') }));
  assert.ok(check('Read', { file_path: '~/.claude/.credentials.json' }));
  assert.ok(check('Read', { file_path: '../outside.txt' }));
  assert.ok(check('Grep', { pattern: 'x', path: home }));
  assert.ok(check('Glob', { pattern: path.join(home, '**', '*') }));
  assert.ok(check('Glob', { pattern: '../**/*' }));
  assert.ok(check('Grep', { pattern: 'x', glob: '../*.env' }));
  assert.ok(check('Read', { file_path: '\\\\server\\share\\a.txt' }));
});

test('each app only gets its own history', () => {
  const antigravity = chatRoots({ app: 'Antigravity', scratch, home });
  assert.ok(outsideChat('Read', { file_path: '~/.claude/projects/a.jsonl' }, { cwd: scratch, roots: antigravity, home }));
  assert.ok(check('Read', { file_path: '~/.gemini/antigravity/brain/a.md' }));
});
