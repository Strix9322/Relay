// The memory of each model app, read where that app keeps it; nothing is copied. A model only gets its own app's memory:
// Codex and Antigravity load theirs themselves, Claude Code is also told where its notes from other folders are.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const read = (file) => { try { return fs.readFileSync(file, 'utf8').slice(0, 20000); } catch { return ''; } };
const list = (directory) => { try { return fs.readdirSync(directory); } catch { return []; } };
const field = (text, name) => new RegExp('^' + name + ':[ \\t]*(.+)$', 'm').exec(text)?.[1].trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\\"/g, '"') ?? '';

function readClaudeMemory(home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const notes = [];
  const global = path.join(home, 'CLAUDE.md');
  const text = read(global).trim();
  if (text) notes.push({ project: '', name: 'CLAUDE.md', description: 'Instructions for every project', file: global, text, at: 0 });
  const projects = path.join(home, 'projects');
  for (const project of list(projects)) {
    const directory = path.join(projects, project, 'memory');
    for (const name of list(directory)) {
      // MEMORY.md only lists the notes beside it.
      if (!name.endsWith('.md') || name === 'MEMORY.md') continue;
      const file = path.join(directory, name);
      const content = read(file);
      const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
      let at = 0;
      try { at = fs.statSync(file).mtimeMs; } catch { continue; }
      notes.push({ project, name: field(header?.[1] ?? '', 'name') || name.slice(0, -3), description: field(header?.[1] ?? '', 'description'),
        file, text: content.slice(header?.[0].length ?? 0).trim(), at });
    }
  }
  return notes.sort((a, b) => b.at - a.at);
}

// What Settings → Memory shows for each app.
function readAppMemory(homes = {}, user = os.homedir()) {
  const files = (directory, depth = 2) => list(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (name.endsWith('.md')) return [file];
    return depth ? files(file, depth - 1) : [];
  });
  const notes = (paths) => paths.map((file) => ({ name: path.basename(file), description: '', file, text: read(file).trim() })).filter((note) => note.text);
  const codex = homes.codex || path.join(user, '.codex');
  const gemini = path.join(user, '.gemini');
  let config = '';
  try { config = fs.readFileSync(path.join(codex, 'config.toml'), 'utf8'); } catch { /* no config */ }
  const codexOn = /^\s*(?:features\.)?memories\s*=\s*true/m.test(config);
  return [
    { id: 'claude', name: 'Claude Code', note: '', notes: readClaudeMemory(homes.claude || undefined) },
    { id: 'codex', name: 'Codex', note: codexOn ? '' : 'Memories are turned off in Codex.',
      notes: notes([path.join(codex, 'AGENTS.md'), ...files(path.join(codex, 'memories'))]) },
    { id: 'antigravity', name: 'Antigravity', note: '',
      notes: notes([path.join(gemini, 'GEMINI.md'), ...['antigravity', 'antigravity-cli'].flatMap((app) => files(path.join(gemini, app, 'knowledge')))]) },
  ];
}

// What Claude is told: where the notes of its other folders are. A list of them would be read again at every step.
function memoryPointer(notes, home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  return notes.length ? `Your Claude Code memory from other folders is in ${path.join(home, 'projects')} (*/memory/*.md). When a request refers to earlier work or preferences, search it with Grep.` : '';
}

const isMemoryFile = (file, home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) => {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return false;
  const parts = path.relative(path.join(home, 'projects'), path.resolve(file)).split(path.sep);
  return parts.length === 3 && parts[0] !== '..' && parts[1] === 'memory' && parts[2].endsWith('.md');
};

module.exports = { readClaudeMemory, readAppMemory, memoryPointer, isMemoryFile };
