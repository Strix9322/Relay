const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseClaudeList, parseCodexList, parseAntigravityList } = require('../src/main/app-connectors.cjs');
const { readClaudeMemory, memoryPointer, isMemoryFile } = require('../src/main/claude-memory.cjs');

test('Claude connectors keep their status; only Relay is left out', () => {
  const items = parseClaudeList([
    'Checking MCP server health…', '',
    'claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected',
    'claude.ai ForgeGui: https://forgegui.com/mcp - ! Needs authentication',
    'plugin:sales:gmail:  (HTTP) - - Not configured',
    'plugin:sales:slack: https://mcp.slack.com/mcp (HTTP) - ✗ Failed to connect',
    'Roblox_Studio: cmd.exe /c cd /d %LOCALAPPDATA%\\Roblox && .\\mcp.bat - ✔ Connected',
    'relay: node relay-mcp.cjs - ✔ Connected',
  ].join('\n'));
  assert.deepStrictEqual(items.map(({ title, source, status }) => [title, source, status]), [
    ['Gmail', 'claude.ai', 'connected'], ['ForgeGui', 'claude.ai', 'needs-auth'], ['Gmail', 'sales plugin', 'off'], ['Slack', 'sales plugin', 'failed'], ['Roblox Studio', 'MCP server', 'connected'],
  ]);
});

test('Codex and Antigravity show every server of their own, except Relay', () => {
  const codex = parseCodexList(JSON.stringify([{ name: 'node_repl', enabled: true }, { name: 'figma', enabled: false }, { name: 'linear', enabled: true, auth_status: 'not_logged_in' }, { name: 'relay' }]));
  assert.deepStrictEqual(codex.map((item) => [item.name, item.status]), [['node_repl', 'configured'], ['figma', 'off'], ['linear', 'needs-auth']]);
  const agy = parseAntigravityList('NAME           TYPE   STATUS    COMMAND/URL\nRoblox_Studio  stdio  enabled   cmd.exe /c x\nfs             stdio  disabled  npx fs\nrelay          stdio  enabled   node');
  assert.deepStrictEqual(agy.map((item) => [item.title, item.status]), [['Roblox Studio', 'configured'], ['Fs', 'off']]);
  assert.deepStrictEqual(parseCodexList('nonsense'), []);
  assert.deepStrictEqual(parseAntigravityList(null), []);
});

test('Claude memory of every project is found; only memory notes count as memory files', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-memory-'));
  try {
    for (const project of ['a', 'b']) {
      const directory = path.join(home, 'projects', project, 'memory');
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'MEMORY.md'), '- index');
      fs.writeFileSync(path.join(directory, 'note-' + project + '.md'), `---\nname: note-${project}\ndescription: "About ${project}"\n---\n\nBody ${project}`);
    }
    const notes = readClaudeMemory(home);
    assert.deepStrictEqual(notes.map((note) => note.name).sort(), ['note-a', 'note-b']);
    assert.strictEqual(notes.find((note) => note.name === 'note-a').text, 'Body a');
    assert.ok(memoryPointer(notes, home).includes(path.join(home, 'projects')));
    assert.strictEqual(memoryPointer([], home), '');
    assert.ok(isMemoryFile(path.join(home, 'projects', 'a', 'memory', 'new.md'), home));
    assert.ok(!isMemoryFile(path.join(home, 'projects', 'a', 'memory', '..', '..', 'b.md'), home));
    assert.ok(!isMemoryFile(path.join(home, 'settings.json'), home));
    assert.ok(!isMemoryFile('memory/new.md', home));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
