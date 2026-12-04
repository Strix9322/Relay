'use strict';
// What an agent may read in Chat mode without asking: the chat's own folder, attached files, and its own app's history,
// notes and skills (connector results are saved there too). Anything else on the computer needs the user's yes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const readTools = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);

function chatRoots({ app, scratch, temp = os.tmpdir(), home = os.homedir(), configHome }) {
  const own = app === 'Antigravity'
    ? ['antigravity', 'antigravity-cli'].flatMap((folder) => ['brain', 'conversations', 'skills', 'knowledge'].map((name) => path.join(configHome || path.join(home, '.gemini'), folder, name)))
    : [...new Set([configHome, path.join(home, '.claude')].filter(Boolean))].flatMap((folder) => ['projects', 'skills', 'plugins'].map((name) => path.join(folder, name)));
  return [scratch, path.join(temp, 'relay-attachments'), ...own].filter(Boolean);
}

// The real place a path leads to, also through links; for a file that does not exist, that of its nearest folder.
function real(target) {
  try { return fs.realpathSync.native(target); } catch {
    const parent = path.dirname(target);
    return parent === target ? target : path.join(real(parent), path.basename(target));
  }
}
const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
};

// The paths a read tool would look at, and the first of them that is outside the roots (or null).
function outsideChat(toolName, input = {}, { cwd, roots, home = os.homedir() }) {
  if (!readTools.has(toolName)) return null;
  const base = input.file_path ?? input.notebook_path ?? input.path;
  const asked = [input.file_path, input.notebook_path, input.path].filter((value) => typeof value === 'string' && value);
  // A file pattern can leave the folder by itself: the part before its first wildcard counts.
  const pattern = toolName === 'Glob' ? input.pattern : input.glob;
  if (typeof pattern === 'string' && (/^(?:~|[\\/]|[A-Za-z]:)/.test(pattern) || /(?:^|[\\/{,])\.\.(?:[\\/},]|$)/.test(pattern))) {
    if (/(?:^|[\\/{,])\.\.(?:[\\/},]|$)/.test(pattern)) return pattern;
    const fixed = pattern.split(/[*?[{]/)[0];
    asked.push(/[\\/]$/.test(fixed) || fixed === pattern ? fixed : path.dirname(fixed));
  }
  if (!asked.length) asked.push(typeof base === 'string' && base ? base : cwd);
  const allowed = roots.map((root) => real(path.resolve(root)));
  for (const value of asked) {
    // Network paths are never part of a chat.
    if (/^[\\/]{2}/.test(value)) return value;
    const full = path.resolve(cwd, value.replace(/^~(?=$|[\\/])/, home));
    const target = real(full);
    if (!allowed.some((root) => inside(root, target))) return full;
  }
  return null;
}

module.exports = { chatRoots, outsideChat };
