'use strict';
// Add-ons: themes, styles and plugins that Relay downloads from GitHub. A store lists them from registries
// (an index.json in a GitHub repository); an add-on is a folder with a relay-addon.json manifest and its files.
// Installed add-ons live in <userData>/addons/<id>/ and their files are served to the window as relay-addon://<id>/<file>.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SCHEME = 'relay-addon';
const DEFAULT_SOURCE = { repo: 'Strix9322/Relay', ref: 'main', path: 'addons/index.json', builtin: true };
const TYPES = new Set(['theme', 'style', 'plugin']);
const MAX_FILE = 2 * 1024 * 1024;
const MAX_FILES = 40;
const TYPES_BY_EXT = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

const ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const REF = /^[A-Za-z0-9_./-]{1,200}$/;

// A relative file inside the add-on folder: no parent steps, no absolute paths, only known file types.
function safeFile(file) {
  if (typeof file !== 'string' || !file || file.length > 200) return null;
  const clean = file.replace(/\\/g, '/').replace(/^\.\//, '');
  if (clean.startsWith('/') || clean.split('/').some((part) => !part || part === '.' || part === '..')) return null;
  if (!Object.hasOwn(TYPES_BY_EXT, path.extname(clean).toLowerCase())) return null;
  return clean;
}

const hex = /^#[0-9a-f]{6}$/i;
// The manifest, checked and reduced to the fields Relay uses.
function validateManifest(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('relay-addon.json is not an object.');
  const id = String(raw.id || '').toLowerCase();
  if (!ID.test(id)) throw new Error('The add-on id must be lowercase letters, digits and dashes.');
  const type = String(raw.type || '');
  if (!TYPES.has(type)) throw new Error('The add-on type must be theme, style or plugin.');
  const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const name = text(raw.name, 60);
  if (!name) throw new Error('The add-on has no name.');
  const list = (value) => (Array.isArray(value) ? value : value ? [value] : []).map(safeFile);
  const styles = list(raw.styles);
  const scripts = list(raw.scripts);
  const assets = list(raw.files);
  if ([...styles, ...scripts, ...assets].some((file) => !file)) throw new Error('A file of the add-on has an unsafe or unsupported path.');
  if (styles.some((f) => !f.endsWith('.css')) || scripts.some((f) => !f.endsWith('.js'))) throw new Error('styles must be .css files and scripts .js files.');
  if (scripts.length && type !== 'plugin') throw new Error('Only a plugin can run scripts.');
  const manifest = {
    id, type, name,
    version: text(raw.version, 20) || '1.0.0',
    description: text(raw.description, 300),
    author: text(raw.author, 60),
    homepage: /^https:\/\//.test(raw.homepage || '') ? String(raw.homepage).slice(0, 300) : '',
    icon: /^[a-z0-9-]{1,40}$/.test(raw.icon || '') ? raw.icon : '',
    styles, scripts,
    files: [...new Set([...styles, ...scripts, ...assets])],
  };
  if (manifest.files.length > MAX_FILES) throw new Error('An add-on can have at most ' + MAX_FILES + ' files.');
  if (type === 'theme') {
    const tones = raw.theme?.tones || {};
    for (const key of ['paper', 'ink', 'accent', 'accentInk']) if (!hex.test(tones[key] || '')) throw new Error('A theme needs theme.tones.' + key + ' as #rrggbb.');
    manifest.theme = { light: Boolean(raw.theme.light), tones: { paper: tones.paper, ink: tones.ink, accent: tones.accent, accentInk: tones.accentInk } };
  }
  return manifest;
}

// "owner/repo", "https://github.com/owner/repo", ".../tree/<ref>/<path>" or ".../blob/<ref>/<path>/relay-addon.json".
function parseGithub(input) {
  const value = String(input || '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
  if (REPO.test(value)) return { repo: value, ref: '', path: '' };
  let url;
  try { url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value); } catch { return null; }
  if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts.length < 2) return null;
  const repo = parts[0] + '/' + parts[1];
  if (!REPO.test(repo)) return null;
  if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
    let rest = parts.slice(4);
    if (rest.length && /\.json$/i.test(rest[rest.length - 1])) rest = rest.slice(0, -1);
    return { repo, ref: parts[3], path: rest.join('/') };
  }
  return { repo, ref: '', path: '' };
}

function rawUrl(repo, ref, file) {
  return 'https://raw.githubusercontent.com/' + repo + '/' + encodeURIComponent(ref || 'HEAD').replace(/%2F/g, '/') + '/' + file.split('/').map(encodeURIComponent).join('/');
}

async function fetchRaw(url, { json = false, limit = MAX_FILE } = {}) {
  const response = await fetch(url, { headers: { 'user-agent': 'Relay-addons' }, signal: AbortSignal.timeout(20000), cache: 'no-store' });
  if (response.status === 404) { const error = new Error('Not found on GitHub: ' + url); error.code = 404; throw error; }
  if (!response.ok) throw new Error('GitHub answered ' + response.status + ' for ' + url);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > limit) throw new Error('A file is larger than ' + Math.round(limit / 1048576) + ' MB: ' + url);
  if (!json) return bytes;
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Not valid JSON: ' + url); }
}

// Dotted versions compared part by part (1.10.0 > 1.9.2).
function newer(a, b) {
  const pa = String(a).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

function joinPath(...parts) { return parts.filter(Boolean).join('/').replace(/\/+/g, '/').replace(/^\//, ''); }

function createStore(root, fetcher = fetchRaw) {
  const stateFile = path.join(root, 'addons.json');
  let state;
  const load = () => {
    if (state) return state;
    try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { state = {}; }
    if (!state.installed || typeof state.installed !== 'object') state.installed = {};
    if (!Array.isArray(state.sources)) state.sources = [];
    return state;
  };
  const save = () => {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(stateFile + '.tmp', JSON.stringify(state, null, 2));
    fs.renameSync(stateFile + '.tmp', stateFile);
  };
  const sources = () => [DEFAULT_SOURCE, ...load().sources];

  // Every registry's add-ons, each with its install state. A registry that fails is reported, the others still show.
  async function catalog() {
    const items = new Map();
    const errors = [];
    await Promise.all(sources().map(async (source) => {
      try {
        const index = await fetcher(rawUrl(source.repo, source.ref, source.path), { json: true, limit: 1024 * 1024 });
        for (const entry of Array.isArray(index?.addons) ? index.addons.slice(0, 500) : []) {
          const id = String(entry?.id || '').toLowerCase();
          if (!ID.test(id) || items.has(id) || !TYPES.has(entry.type)) continue;
          const repo = REPO.test(entry.repo || '') ? entry.repo : source.repo;
          const ref = REF.test(entry.ref || '') ? entry.ref : (entry.repo ? '' : source.ref);
          const dir = String(entry.path ?? '').replace(/^\/+|\/+$/g, '');
          if (dir && dir.split('/').some((p) => !p || p === '..' || p === '.')) continue;
          const tones = entry.theme?.tones;
          items.set(id, {
            id, type: entry.type, repo, ref, path: dir,
            name: String(entry.name || id).slice(0, 60), version: String(entry.version || '1.0.0').slice(0, 20),
            description: String(entry.description || '').slice(0, 300), author: String(entry.author || '').slice(0, 60),
            icon: /^[a-z0-9-]{1,40}$/.test(entry.icon || '') ? entry.icon : '',
            tags: Array.isArray(entry.tags) ? entry.tags.slice(0, 6).map((t) => String(t).slice(0, 20)) : [],
            tones: tones && ['paper', 'ink', 'accent', 'accentInk'].every((k) => hex.test(tones[k] || '')) ? tones : null,
            light: Boolean(entry.theme?.light),
            source: source.repo,
          });
        }
      } catch (error) {
        errors.push({ source: source.repo, message: error.message });
      }
    }));
    const installed = load().installed;
    const list = [...items.values()].map((item) => {
      const mine = installed[item.id];
      return { ...item, installed: Boolean(mine), enabled: Boolean(mine?.enabled), installedVersion: mine?.manifest.version || '', update: Boolean(mine && newer(item.version, mine.manifest.version)) };
    });
    return { items: list, errors, sources: sources().map(({ repo, ref, path: file, builtin }) => ({ repo, ref, path: file, builtin: Boolean(builtin) })) };
  }

  function list() {
    return Object.values(load().installed).map(({ manifest, enabled, source, installedAt }) => ({ ...manifest, enabled: Boolean(enabled), source, installedAt }));
  }

  // Downloads the manifest and every file it names, into a fresh folder that replaces the old one only when all arrived.
  async function install({ repo, ref = '', path: dir = '' }) {
    if (!REPO.test(repo || '')) throw new Error('Give a GitHub repository as owner/repo.');
    if (ref && !REF.test(ref)) throw new Error('Invalid branch or tag.');
    const cleanDir = String(dir || '').replace(/^\/+|\/+$/g, '');
    if (cleanDir && cleanDir.split('/').some((p) => !p || p === '..' || p === '.')) throw new Error('Invalid folder in the repository.');
    const manifest = validateManifest(await fetcher(rawUrl(repo, ref, joinPath(cleanDir, 'relay-addon.json')), { json: true, limit: 256 * 1024 }));
    const target = path.join(root, manifest.id);
    const temp = target + '.download';
    fs.rmSync(temp, { recursive: true, force: true });
    fs.mkdirSync(temp, { recursive: true });
    try {
      for (const file of manifest.files) {
        const bytes = await fetcher(rawUrl(repo, ref, joinPath(cleanDir, file)));
        const out = path.join(temp, ...file.split('/'));
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, bytes);
      }
      fs.writeFileSync(path.join(temp, 'relay-addon.json'), JSON.stringify(manifest, null, 2));
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(temp, target);
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true });
      throw error;
    }
    const previous = load().installed[manifest.id];
    // A theme turns on when installed; a plugin also, since installing it is the user's choice to run it.
    state.installed[manifest.id] = { manifest, enabled: previous ? previous.enabled : true, source: { repo, ref, path: cleanDir }, installedAt: new Date().toISOString() };
    save();
    return { ...manifest, enabled: state.installed[manifest.id].enabled };
  }

  // An address from the user: a registry (index.json) becomes a source, an add-on folder is installed.
  async function installFromUrl(input) {
    const target = parseGithub(input);
    if (!target) throw new Error('Paste a GitHub address, like https://github.com/owner/repo or owner/repo.');
    try {
      return { installed: await install(target) };
    } catch (error) {
      if (error.code !== 404) throw error;
    }
    const indexPath = joinPath(target.path, 'index.json');
    try {
      await fetcher(rawUrl(target.repo, target.ref, indexPath), { json: true, limit: 1024 * 1024 });
    } catch (error) {
      if (error.code === 404) throw new Error('No relay-addon.json or index.json at ' + target.repo + (target.path ? '/' + target.path : '') + '.');
      throw error;
    }
    return { source: addSource({ repo: target.repo, ref: target.ref, path: indexPath }) };
  }

  function addSource({ repo, ref = '', path: file = 'index.json' }) {
    if (!REPO.test(repo || '') || (ref && !REF.test(ref)) || !/\.json$/.test(file) || file.split('/').includes('..')) throw new Error('Invalid registry.');
    const source = { repo, ref, path: file };
    const all = load().sources;
    if (![DEFAULT_SOURCE, ...all].some((s) => s.repo === repo && s.path === file && (s.ref || '') === ref)) { all.push(source); save(); }
    return source;
  }
  function removeSource({ repo, path: file }) {
    const all = load().sources;
    state.sources = all.filter((s) => !(s.repo === repo && s.path === file));
    save();
  }

  function uninstall(id) {
    if (!ID.test(id || '')) throw new Error('Invalid add-on.');
    fs.rmSync(path.join(root, id), { recursive: true, force: true });
    delete load().installed[id];
    save();
  }
  function setEnabled(id, enabled) {
    const entry = load().installed[id];
    if (!entry) throw new Error('The add-on is not installed.');
    entry.enabled = Boolean(enabled);
    save();
  }

  // The bytes of a file of an enabled add-on, or null.
  function file(id, name) {
    const entry = load().installed[id];
    const clean = safeFile(name);
    if (!entry?.enabled || !clean || !entry.manifest.files.includes(clean)) return null;
    try { return { bytes: fs.readFileSync(path.join(root, id, ...clean.split('/'))), type: TYPES_BY_EXT[path.extname(clean).toLowerCase()] }; } catch { return null; }
  }

  async function updateAll() {
    const { items } = await catalog();
    const done = [];
    for (const item of items.filter((i) => i.update)) {
      const source = load().installed[item.id]?.source || item;
      done.push(await install(source));
    }
    return done;
  }

  return { catalog, list, install, installFromUrl, addSource, removeSource, uninstall, setEnabled, file, updateAll, sources };
}

let serving = null;
function attachAddons(window, pagePath) {
  const { app, protocol } = require('electron');
  const store = serving || createStore(path.join(app.getPath('userData'), 'addons'));
  if (!serving) {
    serving = store;
    protocol.handle(SCHEME, (request) => {
      const url = new URL(request.url);
      const found = store.file(url.hostname, decodeURIComponent(url.pathname.slice(1)));
      if (!found) return new Response('Not found', { status: 404 });
      return new Response(found.bytes, { headers: { 'content-type': found.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    });
  }
  const page = pathToFileURL(pagePath).href;
  const handle = (channel, fn) => window.webContents.ipc.handle(channel, (event, ...args) => {
    if (event.senderFrame?.url !== page) throw new Error('Invalid add-on request.');
    return fn(...args);
  });
  handle('addons:list', () => store.list());
  handle('addons:catalog', () => store.catalog());
  handle('addons:install', (target) => store.install(target || {}));
  handle('addons:install-url', (url) => store.installFromUrl(url));
  handle('addons:uninstall', (id) => store.uninstall(id));
  handle('addons:enable', (id, enabled) => store.setEnabled(id, enabled));
  handle('addons:add-source', (source) => store.addSource(source || {}));
  handle('addons:remove-source', (source) => store.removeSource(source || {}));
  handle('addons:update-all', () => store.updateAll());
}

module.exports = { SCHEME, createStore, validateManifest, parseGithub, rawUrl, safeFile, newer, attachAddons };
