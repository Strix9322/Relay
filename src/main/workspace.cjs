const { app, BrowserWindow, dialog, shell } = require('electron');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const maxText = 256 * 1024;
const versionOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

const ignoredDirectories = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', '.cache', 'target',
  '__pycache__', '.venv', 'venv', '.idea', '.vs', 'coverage', 'vendor', 'bin', 'obj']);
const binaryExtension = /\.(?:png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|7z|rar|exe|dll|so|dylib|wasm|woff2?|ttf|otf|mp[34]|mov|avi|lock|bin|node|class|jar|pyc)$/i;

function globMatcher(pattern) {
  let source = '';
  const text = pattern.replaceAll('\\', '/').replace(/^\.\//, '');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '*' && text[index + 1] === '*') {
      source += text[index + 2] === '/' ? '(?:.*/)?' : '.*';
      index += text[index + 2] === '/' ? 2 : 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (char === '{') {
      const end = text.indexOf('}', index);
      if (end < 0) { source += '\\{'; continue; }
      source += '(?:' + text.slice(index + 1, end).split(',').map((part) => part.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|') + ')';
      index = end;
    } else source += char.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  const expression = new RegExp('^' + source + '$', 'i');
  // A bare pattern such as *.js matches at any depth, like most editors.
  return text.includes('/') ? (file) => expression.test(file) : (file) => expression.test(file.split('/').at(-1));
}

class UnsupportedTextFile extends Error {
  constructor() { super('Only UTF-8 text files up to 256 KB can be edited.'); }
}

function fileSegments(relative) {
  if (typeof relative !== 'string' || relative.length > 1024) throw new Error('Enter a relative workspace path.');
  const parts = relative.replaceAll('\\', '/').split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[:*?"<>|\x00-\x1f]/.test(part)
      || /[ .]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Use a path inside the workspace, such as src/readme.md.');
  }
  return parts;
}

function ensureInside(root, absolute) {
  const relative = path.relative(root, absolute);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The path points outside the workspace.');
  }
  return absolute;
}

class Workspace {
  constructor(root) {
    this.root = root;
    this.pending = Promise.resolve();
  }

  mutate(work) {
    const operation = this.pending.then(work);
    this.pending = operation.catch(() => {});
    return operation;
  }

  async target(relative, allowMissing = false) {
    const candidate = path.resolve(this.root, ...fileSegments(relative));
    const parent = ensureInside(this.root, await fs.realpath(path.dirname(candidate)));
    const target = path.join(parent, path.basename(candidate));
    const stat = await fs.lstat(target).catch((error) => {
      if (error.code === 'ENOENT' && allowMissing) return null;
      throw error;
    });
    if (stat?.isSymbolicLink()) throw new Error('Symbolic links cannot be opened or edited.');
    if (stat) ensureInside(this.root, await fs.realpath(target));
    return { target, stat };
  }

  async list(relative = '') {
    const directory = relative ? (await this.target(relative)).target : this.root;
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() || entry.isFile())
      .map((entry) => ({ name: entry.name, path: relative ? `${relative}/${entry.name}` : entry.name, directory: entry.isDirectory() }))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  }

  // Walks the workspace without following links and skips dependency and build folders.
  async *walk(relative = '', budget = { files: 4000 }) {
    const directory = relative ? (await this.target(relative)).target : this.root;
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (budget.files <= 0) return;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (ignoredDirectories.has(entry.name) || entry.name.startsWith('.relay-')) continue;
        yield* this.walk(child, budget);
      } else if (entry.isFile()) {
        budget.files--;
        yield child;
      }
    }
  }

  async glob(pattern, base = '') {
    const matcher = globMatcher(typeof pattern === 'string' && pattern.trim() ? pattern.trim() : '**/*');
    const matches = [];
    for await (const file of this.walk(base)) {
      if (matcher(file)) matches.push(file);
      if (matches.length >= 200) break;
    }
    return matches;
  }

  async search(pattern, { glob, base = '', ignoreCase = true, limit = 60 } = {}) {
    if (typeof pattern !== 'string' || !pattern || pattern.length > 300) throw new Error('Enter a search pattern up to 300 characters.');
    let expression;
    try { expression = new RegExp(pattern, ignoreCase ? 'i' : ''); } catch {
      expression = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ignoreCase ? 'i' : '');
    }
    const matcher = glob ? globMatcher(glob) : () => true;
    const matches = [];
    let files = 0;
    for await (const file of this.walk(base)) {
      if (!matcher(file) || binaryExtension.test(file)) continue;
      const { target, stat } = await this.target(file).catch(() => ({}));
      if (!stat || stat.size > maxText) continue;
      const bytes = await fs.readFile(target).catch(() => null);
      if (!bytes || bytes.includes(0)) continue;
      files++;
      const lines = bytes.toString('utf8').split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        if (!expression.test(lines[index])) continue;
        matches.push({ path: file, line: index + 1, text: lines[index].trim().slice(0, 200) });
        if (matches.length >= limit) return { matches, truncated: true, files_searched: files };
      }
    }
    return { matches, truncated: false, files_searched: files };
  }

  // A compact project outline, the cheap first step of a repository map.
  async outline(maxEntries = 70) {
    const lines = [];
    const visit = async (relative, depth) => {
      const entries = await this.list(relative).catch(() => []);
      for (const entry of entries) {
        if (lines.length >= maxEntries) return;
        if (entry.directory && ignoredDirectories.has(entry.name)) continue;
        lines.push('  '.repeat(depth) + entry.name + (entry.directory ? '/' : ''));
        if (entry.directory && depth < 1) await visit(entry.path, depth + 1);
      }
    };
    await visit('', 0);
    return lines.join('\n');
  }

  async instructions() {
    const read = name => this.read(name).catch(() => null);
    const codex = await read('AGENTS.override.md');
    const files = [codex?.content.trim() ? codex : await read('AGENTS.md'),
      await read('CLAUDE.md'), await read('.claude/CLAUDE.md'), await read('CLAUDE.local.md')].filter(Boolean);
    if (!files.length) files.push(await read('.cursorrules') || await read('GEMINI.md'));
    const rules = files.filter(Boolean);
    return rules.length ? { name: rules.map(f => f.path).join(', '),
      text: rules.map(f => f.path + '\n' + f.content).join('\n\n').slice(0, 32768) } : null;
  }

  async read(relative) {
    const { target, stat } = await this.target(relative);
    if (!stat.isFile()) throw new Error('Choose a regular file.');
    if (stat.size > maxText) throw new UnsupportedTextFile();
    const bytes = await fs.readFile(target);
    if (bytes.length > maxText || bytes.includes(0)) throw new UnsupportedTextFile();
    try {
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      return { path: relative, content, version: versionOf(bytes) };
    } catch {
      throw new UnsupportedTextFile();
    }
  }

  async inspect(relative) {
    try { return await this.read(relative); } catch (error) {
      if (error instanceof UnsupportedTextFile) return { path: relative, editable: false };
      throw error;
    }
  }

  async write(relative, content, expected) {
    if (typeof content !== 'string' || Buffer.byteLength(content) > maxText || content.includes('\0')) {
      throw new Error('Enter UTF-8 text up to 256 KB.');
    }
    const { target, stat } = await this.target(relative, true);
    if (expected === null && stat) throw new Error('A file or folder already exists at that path.');
    if (expected !== null && (!stat?.isFile() || typeof expected !== 'string')) {
      throw new Error('Open the file again before saving.');
    }
    const temporary = path.join(path.dirname(target), `.relay-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, content, { flag: 'wx', mode: stat ? stat.mode & 0o777 : 0o666 });
      if (expected === null) {
        await fs.link(temporary, target);
      } else {
        if ((await this.read(relative)).version !== expected) throw new Error('The file changed on disk. Open it again before saving.');
        await fs.rename(temporary, target);
      }
    } finally {
      await fs.rm(temporary, { force: true });
    }
    return this.read(relative);
  }

  async mkdir(relative) {
    const { target, stat } = await this.target(relative, true);
    if (stat) throw new Error('A file or folder already exists at that path.');
    await fs.mkdir(target);
    return { path: relative };
  }

  async move(from, to) {
    const source = await this.target(from);
    const destination = await this.target(to, true);
    if (source.stat.isDirectory()) {
      const caseOnly = process.platform === 'win32' && source.target !== destination.target
        && source.target.toLowerCase() === destination.target.toLowerCase();
      if (destination.stat && !caseOnly) throw new Error('The destination already exists.');
      await fs.rename(source.target, destination.target);
      return { path: to };
    }
    if (!source.stat.isFile()) throw new Error('Choose a file or folder to move.');
    if (process.platform === 'win32' && source.target !== destination.target && source.target.toLowerCase() === destination.target.toLowerCase()) {
      await fs.rename(source.target, destination.target);
    } else {
      if (destination.stat) throw new Error('The destination already exists.');
      await fs.link(source.target, destination.target);
      try { await fs.unlink(source.target); } catch (error) {
        await fs.unlink(destination.target);
        throw error;
      }
    }
    return { path: to };
  }

  async copy(from, to) {
    const source = await this.target(from);
    if (!source.stat.isFile()) throw new Error('Choose a file to copy.');
    const destination = await this.target(to, true);
    await fs.copyFile(source.target, destination.target, fsSync.constants.COPYFILE_EXCL);
    return { path: to };
  }

  async trash(relative) {
    const { target, stat } = await this.target(relative);
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('Choose a file or folder to move to the Recycle Bin.');
    await shell.trashItem(target);
  }
}

function attachWorkspace(contents, pagePath, initialRoot) {
  const pageUrl = pathToFileURL(pagePath).href;
  let workspace = null;
  let watcherVersion = 0;
  let watchers = [];
  let rootWatcher = null;
  let watchTimer;
  let treeTimer;
  const changedPaths = new Set();
  const changedTreeDirs = new Set();
  const changedTreePaths = new Set();
  let activeWatchedFiles = new Map(); // normalizedRelative -> relative
  const filenameKey = (name) => process.platform === 'win32' ? name.toLowerCase() : name;
  const ignoredEvent = (relative) => {
    const parts = relative.split('/');
    return parts.some((part) => ignoredDirectories.has(part) || part.startsWith('.relay-'));
  };
  function closeWatchers() {
    clearTimeout(watchTimer);
    clearTimeout(treeTimer);
    changedPaths.clear();
    changedTreeDirs.clear();
    changedTreePaths.clear();
    activeWatchedFiles.clear();
    for (const watcher of watchers) watcher.close();
    watchers = [];
    if (rootWatcher) { try { rootWatcher.close(); } catch { /* already closed */ } rootWatcher = null; }
  }
  function scheduleFileNotify(root) {
    if (!changedPaths.size) return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      if (!contents.isDestroyed() && changedPaths.size) contents.send('workspace:files-changed', root, [...changedPaths]);
      changedPaths.clear();
    }, 75);
  }
  function scheduleTreeNotify(root) {
    if (!changedTreeDirs.size && !changedTreePaths.size) return;
    clearTimeout(treeTimer);
    treeTimer = setTimeout(() => {
      if (!contents.isDestroyed() && (changedTreeDirs.size || changedTreePaths.size)) {
        contents.send('workspace:tree-changed', root, [...changedTreeDirs], [...changedTreePaths]);
      }
      changedTreeDirs.clear();
      changedTreePaths.clear();
    }, 150);
  }
  function startRootWatcher(selected) {
    if (rootWatcher || !selected || contents.isDestroyed()) return;
    try {
      const watcher = fsSync.watch(selected.root, { persistent: false, recursive: true }, (_kind, rawName) => {
        if (workspace !== selected || contents.isDestroyed()) return;
        if (!rawName) {
          changedTreeDirs.add('');
          scheduleTreeNotify(selected.root);
          return;
        }
        const relative = String(rawName).replaceAll('\\', '/').replace(/^\.\//, '');
        if (!relative || ignoredEvent(relative)) return;
        const watched = activeWatchedFiles.get(filenameKey(relative));
        if (watched) {
          changedPaths.add(watched);
          scheduleFileNotify(selected.root);
        }
        const slash = relative.lastIndexOf('/');
        changedTreeDirs.add(slash >= 0 ? relative.slice(0, slash) : '');
        changedTreePaths.add(relative);
        scheduleTreeNotify(selected.root);
      });
      watcher.on('error', () => { try { watcher.close(); } catch { /* closed */ } if (rootWatcher === watcher) rootWatcher = null; });
      rootWatcher = watcher;
    } catch { /* recursive watch unsupported on this platform; per-folder watchers still handle open tabs */ }
  }
  function resetWatchers() {
    watcherVersion++;
    closeWatchers();
  }
  contents.once('destroyed', resetWatchers);
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) resetWatchers();
  });
  // Remember the chosen folder across launches.
  const memoryFile = path.join(app.getPath('userData'), 'workspace.json');
  // The folders used so far (newest first): the page lists them in the workspace picker, and may switch only to these.
  const knownFile = path.join(app.getPath('userData'), 'workspaces.json');
  const sameFolder = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const readKnown = () => { try { const list = JSON.parse(fsSync.readFileSync(knownFile, 'utf8')); return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []; } catch { return []; } };
  const rememberFolder = (folder) => {
    try { fsSync.writeFileSync(knownFile, JSON.stringify([folder, ...readKnown().filter((item) => !sameFolder(item, folder))].slice(0, 12))); } catch { /* not remembered */ }
  };
  try {
    const saved = initialRoot ?? JSON.parse(fsSync.readFileSync(memoryFile, 'utf8')).root;
    if (typeof saved === 'string' && fsSync.statSync(saved).isDirectory()) { workspace = new Workspace(fsSync.realpathSync(saved)); rememberFolder(workspace.root); }
  } catch { /* No remembered folder, or it no longer exists. */ }
  const allow = ({ senderFrame }) => {
    if (senderFrame?.parent !== null || senderFrame.url !== pageUrl) throw new Error('Invalid workspace request.');
  };
  contents.ipc.handle('workspace:watch-files', async (event, root, paths) => {
    allow(event);
    const selected = workspace;
    if (!selected || selected.root !== root || !Array.isArray(paths)) return;
    const version = ++watcherVersion;
    const folders = new Map();
    const watchedMap = new Map();
    for (const relative of new Set(paths)) {
      const location = await selected.target(relative, true).catch(() => null);
      if (!location || (location.stat && !location.stat.isFile())) continue;
      watchedMap.set(filenameKey(relative), relative);
      const dir = path.dirname(location.target);
      if (!folders.has(dir)) folders.set(dir, new Map());
      folders.get(dir).set(filenameKey(path.basename(location.target)), relative);
    }
    if (watcherVersion !== version || workspace !== selected || contents.isDestroyed()) return;
    closeWatchers();
    activeWatchedFiles = watchedMap;
    startRootWatcher(selected);
    for (const [dir, files] of folders) {
      try {
        const watcher = fsSync.watch(dir, { persistent: false }, (_kind, name) => {
          if (workspace !== selected || contents.isDestroyed()) return;
          const matches = name ? [files.get(filenameKey(name))].filter(Boolean) : files.values();
          for (const file of matches) changedPaths.add(file);
          scheduleFileNotify(root);
        });
        watcher.on('error', () => watcher.close());
        watchers.push(watcher);
      } catch { /* the directory disappeared */ }
    }
  });
  contents.ipc.handle('workspace:choose', async (event) => {
    allow(event);
    const window = BrowserWindow.fromWebContents(contents);
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
    if (result.canceled) return null;
    const selected = await fs.realpath(result.filePaths[0]);
    resetWatchers();
    workspace = new Workspace(selected);
    rememberFolder(workspace.root);
    await fs.writeFile(memoryFile, JSON.stringify({ root: workspace.root })).catch(() => {});
    return workspace.root;
  });
  contents.ipc.handle('workspace:pick-file', async (event) => {
    allow(event);
    const selected = workspace;
    if (!selected) throw new Error('Choose a workspace folder first.');
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(contents), {
      defaultPath: selected.root, properties: ['openFile'],
    });
    if (result.canceled || selected !== workspace) return null;
    const relative = path.relative(selected.root, result.filePaths[0]).split(path.sep).join('/');
    const { stat } = await selected.target(relative);
    if (!stat.isFile()) throw new Error('Select a file inside the workspace.');
    return relative;
  });
  contents.ipc.handle('workspace:current', (event) => {
    allow(event);
    return workspace?.root ?? null;
  });
  // Switches to another folder, for example a git worktree. Callers must validate the path.
  const getter = () => workspace;
  getter.use = async (folder) => {
    const real = await fs.realpath(folder);
    if (!(await fs.stat(real)).isDirectory()) throw new Error('Choose a folder.');
    resetWatchers();
    workspace = new Workspace(real);
    rememberFolder(real);
    await fs.writeFile(memoryFile, JSON.stringify({ root: real })).catch(() => {});
    if (!contents.isDestroyed()) contents.send('workspace:changed', real);
    return real;
  };
  contents.ipc.handle('workspace:known', async (event) => {
    allow(event);
    const list = [];
    for (const folder of readKnown()) {
      try { if ((await fs.stat(folder)).isDirectory()) list.push({ path: folder, name: path.basename(folder) || folder }); } catch { /* the folder is gone */ }
    }
    return list;
  });
  // Switching is only to a folder that was chosen before with the folder dialog.
  contents.ipc.handle('workspace:use', async (event, folder) => {
    allow(event);
    if (typeof folder !== 'string' || !readKnown().some((item) => sameFolder(item, folder))) throw new Error('Choose a folder from the list.');
    return getter.use(folder);
  });
  contents.ipc.handle('workspace:search', (event, pattern, glob, base = '') => {
    allow(event);
    if (!workspace) throw new Error('Choose a workspace folder first.');
    return workspace.search(pattern, { base, glob: typeof glob === 'string' && glob.trim() ? glob.trim() : undefined, limit: 200 });
  });
  for (const action of ['list', 'inspect', 'write', 'mkdir', 'move', 'copy', 'trash']) {
    contents.ipc.handle(`workspace:${action}`, (event, ...args) => {
      allow(event);
      if (!workspace) throw new Error('Choose a workspace folder first.');
      const selected = workspace;
      return ['list', 'inspect'].includes(action)
        ? selected[action](...args) : selected.mutate(() => selected[action](...args));
    });
  }
  return getter;
}

// Where the path of an AI file tool leads. A relative path stays in the workspace; a full path (or one that climbs out
// with "..") reaches that place anywhere on the computer. The workspace is where the work lives, not a fence.
function reach(workspace, given, folder = false) {
  const text = typeof given === 'string' ? given.trim().replace(/^~(?=[\\/]|$)/, () => os.homedir()) : '';
  const stay = { space: workspace, relative: text, outside: false };
  if (!text || text === '.') return { ...stay, relative: '' };
  let absolute = path.resolve(workspace.root, text);
  const inside = path.relative(workspace.root, absolute);
  if (inside !== '..' && !inside.startsWith('..' + path.sep) && !path.isAbsolute(inside)) {
    return path.isAbsolute(text) ? { ...stay, relative: inside.replaceAll('\\', '/') } : stay;
  }
  if (folder) {
    try { absolute = fsSync.realpathSync(absolute); } catch { /* the listing reports it */ }
    return { space: new Workspace(absolute), relative: '', outside: true, shown: absolute };
  }
  const drive = path.parse(absolute).root;
  return { space: new Workspace(drive), relative: absolute.slice(drive.length).replaceAll('\\', '/'), outside: true, shown: absolute };
}

module.exports = { attachWorkspace, Workspace, fileSegments, ensureInside, reach };
