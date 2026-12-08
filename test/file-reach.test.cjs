const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runTool } = require('../src/main/agent-tools.cjs');
const { Workspace } = require('../src/main/workspace.cjs');

const temp = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));

test('a file goes to the chat only when the AI shares it', async () => {
  const root = temp('relay-share-');
  fs.writeFileSync(path.join(root, 'report.md'), 'done');
  const workspace = new Workspace(root);
  const reports = [];
  const context = { mode: 'auto', commandMode: 'auto', workspace, getWorkspace: () => workspace, signal: new AbortController().signal, report: (action) => reports.push(action) };
  const call = (name, args) => runTool({ function: { name, arguments: args } }, context);
  try {
    await call('write_file', { path: 'notes.txt', content: 'x' });
    assert.ok(reports.every((action) => !action.sharedFile));
    assert.equal((await call('share_file', { path: path.join(root, 'report.md') })).shared, 'report.md');
    assert.deepEqual(reports.at(-1).sharedFile, { path: 'report.md', size: 4 });
    assert.match((await call('share_file', { path: path.join(os.tmpdir(), 'elsewhere.txt') })).error, /workspace/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AI file tools reach full paths outside the workspace; relative paths stay in it', async () => {
  const root = temp('relay-ws-');
  const other = temp('relay-other-');
  fs.writeFileSync(path.join(root, 'in.txt'), 'inside');
  fs.writeFileSync(path.join(other, 'settings.ini'), 'fullscreen=1');
  const workspace = new Workspace(root);
  const context = { mode: 'auto', commandMode: 'auto', workspace, getWorkspace: () => workspace, signal: new AbortController().signal, report() {} };
  const call = (name, args) => runTool({ function: { name, arguments: args } }, context);
  const outside = path.join(other, 'settings.ini');
  try {
    assert.match((await call('read_file', { path: 'in.txt' })).text, /inside/);
    assert.match((await call('read_file', { path: path.join(root, 'in.txt') })).text, /inside/);
    assert.match((await call('read_file', { path: outside })).text, /fullscreen=1/);
    assert.deepEqual((await call('list_files', { path: other })).entries, [outside]);
    assert.deepEqual((await call('find_files', { pattern: '*.ini', path: other })).files, [outside]);
    assert.match((await call('search_files', { pattern: 'fullscreen', path: other })).matches[0], /settings\.ini:1:/);
    assert.equal((await call('replace_text', { path: outside, old_text: '=1', new_text: '=0' })).written, outside);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'fullscreen=0');
    await call('write_file', { path: 'new.txt', content: 'made' });
    assert.equal(fs.readFileSync(path.join(root, 'new.txt'), 'utf8'), 'made');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(other, { recursive: true, force: true });
  }
});
