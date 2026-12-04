// Checkpoints: a snapshot of the workspace is taken before every agent turn so the user can review
// everything the agent changed (including edits made by Claude Code or Codex with their own tools)
// and undo it. Files up to 256 KB are stored by content hash; larger files are compared by size/time.
const { app, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { structuredPatch } = require('diff');
const { fileSegments, ensureInside } = require('./workspace.cjs');

const maxStored = 256 * 1024;
const maxCheckpoints = 10;
const maxChanges = 300;

const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isText = (bytes) => !bytes.includes(0);

class Checkpoints {
  constructor(directory) {
    this.directory = directory;
    this.cache = new Map();
  }

  indexFile(root) { return path.join(this.directory, createHash('sha1').update(root).digest('hex') + '.json'); }
  blobFile(hash) { return path.join(this.directory, 'blobs', hash); }

  async load(root) {
    if (this.cache.has(root)) return this.cache.get(root);
    let items = [];
    try { items = JSON.parse(await fs.readFile(this.indexFile(root), 'utf8')).checkpoints ?? []; } catch { /* none yet */ }
    this.cache.set(root, items);
    return items;
  }

  async save(root) {
    await fs.mkdir(path.join(this.directory, 'blobs'), { recursive: true });
    await fs.writeFile(this.indexFile(root), JSON.stringify({ root, checkpoints: this.cache.get(root) ?? [] }));
  }

  async storeBlob(bytes) {
    const hash = hashOf(bytes);
    await fs.mkdir(path.join(this.directory, 'blobs'), { recursive: true });
    await fs.writeFile(this.blobFile(hash), bytes, { flag: 'wx' }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    return hash;
  }

  // Deletes stored file contents that no checkpoint of any workspace refers to any more.
  async collect() {
    const used = new Set();
    let names = [];
    try { names = await fs.readdir(this.directory); } catch { return; }
    for (const name of names.filter((item) => item.endsWith('.json'))) {
      try {
        for (const item of JSON.parse(await fs.readFile(path.join(this.directory, name), 'utf8')).checkpoints ?? []) {
          for (const file of Object.values(item.files)) if (file.hash) used.add(file.hash);
        }
      } catch { /* ignore a damaged index */ }
    }
    for (const hash of await fs.readdir(path.join(this.directory, 'blobs')).catch(() => [])) {
      if (used.has(hash)) continue;
      // Recent blobs may belong to a comparison in progress that no checkpoint refers to yet.
      const stat = await fs.stat(this.blobFile(hash)).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > 10 * 60 * 1000) await fs.rm(this.blobFile(hash), { force: true });
    }
  }

  absolute(workspace, relative) { return path.join(workspace.root, ...fileSegments(relative)); }

  // Lists the current files, hashing only those whose size or modification time changed.
  async scan(workspace, previous = {}) {
    const files = {};
    for await (const relative of workspace.walk('', { files: 4000 })) {
      let stat;
      try { stat = await fs.lstat(this.absolute(workspace, relative)); } catch { continue; }
      if (!stat.isFile()) continue;
      const before = previous[relative];
      if (before && before.size === stat.size && before.mtimeMs === stat.mtimeMs) { files[relative] = before; continue; }
      let hash = null;
      if (stat.size <= maxStored) {
        try { hash = await this.storeBlob(await fs.readFile(this.absolute(workspace, relative))); } catch { continue; }
      }
      files[relative] = { size: stat.size, mtimeMs: stat.mtimeMs, hash };
    }
    return files;
  }

  async list(root) {
    return (await this.load(root)).map(({ id, time, label, auto }) => ({ id, time, label, auto })).reverse();
  }

  async begin(workspace, label, auto = true) {
    const items = await this.load(workspace.root);
    const files = await this.scan(workspace, items.at(-1)?.files);
    const checkpoint = { id: randomUUID(), time: Date.now(), label: String(label ?? '').slice(0, 120) || 'Checkpoint', auto, files };
    items.push(checkpoint);
    while (items.length > maxCheckpoints) items.shift();
    await this.save(workspace.root);
    void this.collect().catch(() => {});
    return checkpoint.id;
  }

  async find(workspace, id) {
    const checkpoint = (await this.load(workspace.root)).find((item) => item.id === id);
    if (!checkpoint) throw new Error('That checkpoint no longer exists.');
    return checkpoint;
  }

  async stored(hash) { return hash ? fs.readFile(this.blobFile(hash)).catch(() => null) : null; }

  // What differs between the checkpoint and the files on disk now.
  async compare(workspace, id) {
    const checkpoint = await this.find(workspace, id);
    const now = await this.scan(workspace, checkpoint.files);
    const changes = [];
    let truncated = false;
    const consider = async (file, before, after) => {
      if (changes.length >= maxChanges) { truncated = true; return; }
      const status = !before ? 'added' : !after ? 'deleted' : 'modified';
      const restorable = status === 'added' || Boolean(before?.hash);
      const change = { path: file, status, restorable, text: false, add: 0, del: 0 };
      const old = before?.hash ? await this.stored(before.hash) : null;
      const current = after?.hash ? await this.stored(after.hash) : null;
      if ((!before || old) && (!after || current) && (!old || isText(old)) && (!current || isText(current))) {
        change.text = true;
        const patch = structuredPatch(file, file, old?.toString('utf8') ?? '', current?.toString('utf8') ?? '', '', '', { context: 0, timeout: 100 });
        for (const line of (patch?.hunks ?? []).flatMap((hunk) => hunk.lines)) {
          if (line[0] === '+') change.add++;
          else if (line[0] === '-') change.del++;
        }
      }
      changes.push(change);
    };
    for (const file of Object.keys(now).sort()) {
      const before = checkpoint.files[file];
      const after = now[file];
      if (before && before.hash && after.hash ? before.hash === after.hash : before && before.size === after.size && before.mtimeMs === after.mtimeMs) continue;
      await consider(file, before, after);
    }
    for (const file of Object.keys(checkpoint.files).sort()) if (!now[file]) await consider(file, checkpoint.files[file], null);
    return { id, time: checkpoint.time, label: checkpoint.label, changes, truncated };
  }

  async diff(workspace, id, file) {
    const checkpoint = await this.find(workspace, id);
    const old = await this.stored(checkpoint.files[file]?.hash);
    let current = null;
    try {
      const bytes = await fs.readFile(this.absolute(workspace, file));
      if (bytes.length <= maxStored) current = bytes;
    } catch { /* deleted */ }
    if ((old && !isText(old)) || (current && !isText(current))) return { binary: true };
    const patch = structuredPatch(file, file, old?.toString('utf8') ?? '', current?.toString('utf8') ?? '', '', '', { context: 3, timeout: 200 });
    return { hunks: patch?.hunks ?? [] };
  }

  async place(workspace, relative, bytes) {
    const target = this.absolute(workspace, relative);
    ensureInside(workspace.root, target);
    let ancestor = path.dirname(target);
    while (true) {
      try { ensureInside(workspace.root, await fs.realpath(ancestor)); break; } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        ancestor = path.dirname(ancestor);
      }
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temporary = path.join(path.dirname(target), `.relay-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, bytes, { flag: 'wx' });
      await fs.rename(temporary, target);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  async revert(workspace, id, paths) {
    const { changes } = await this.compare(workspace, id);
    const checkpoint = await this.find(workspace, id);
    const wanted = new Set(paths);
    const results = { restored: 0, removed: 0, skipped: [] };
    for (const change of changes.filter((item) => wanted.has(item.path))) {
      if (!change.restorable) { results.skipped.push(change.path); continue; }
      if (change.status === 'added') {
        const target = this.absolute(workspace, change.path);
        ensureInside(workspace.root, target);
        await shell.trashItem(target);
        results.removed++;
      } else {
        const bytes = await this.stored(checkpoint.files[change.path].hash);
        if (!bytes) { results.skipped.push(change.path); continue; }
        await this.place(workspace, change.path, bytes);
        results.restored++;
      }
    }
    return results;
  }

  // Keep the current version of these files: the checkpoint is updated so they are no longer listed.
  async accept(workspace, id, paths) {
    const checkpoint = await this.find(workspace, id);
    for (const file of paths) {
      const target = this.absolute(workspace, file);
      let stat;
      try { stat = await fs.lstat(target); } catch { delete checkpoint.files[file]; continue; }
      if (!stat.isFile()) continue;
      const hash = stat.size <= maxStored ? await this.storeBlob(await fs.readFile(target)) : null;
      checkpoint.files[file] = { size: stat.size, mtimeMs: stat.mtimeMs, hash };
    }
    await this.save(workspace.root);
  }

  async drop(workspace, id) {
    const items = await this.load(workspace.root);
    const index = items.findIndex((item) => item.id === id);
    if (index >= 0) items.splice(index, 1);
    await this.save(workspace.root);
    void this.collect().catch(() => {});
  }
}

function attachChanges(contents, pagePath, getWorkspace) {
  const pageUrl = pathToFileURL(pagePath).href;
  const store = new Checkpoints(path.join(app.getPath('userData'), 'checkpoints'));
  const need = (event) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid request.');
    const workspace = getWorkspace();
    if (!workspace) throw new Error('Choose a workspace folder first.');
    return workspace;
  };
  const text = (value) => { if (typeof value !== 'string' || !value || value.length > 80) throw new Error('Invalid checkpoint.'); return value; };
  const files = (value) => {
    if (!Array.isArray(value) || value.length > 1000) throw new Error('Invalid file list.');
    return value.map((item) => { fileSegments(item); return item; });
  };
  const updated = () => { if (!contents.isDestroyed()) contents.send('changes:updated'); };
  // Without a workspace there is simply nothing to list (the page asks on every refresh, so this must not be an error).
  contents.ipc.handle('changes:list', (event) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid request.');
    const workspace = getWorkspace();
    return workspace ? store.list(workspace.root) : [];
  });
  contents.ipc.handle('changes:compare', (event, id) => store.compare(need(event), text(id)));
  contents.ipc.handle('changes:diff', (event, id, file) => { fileSegments(file); return store.diff(need(event), text(id), file); });
  contents.ipc.handle('changes:create', async (event, label) => {
    const workspace = need(event);
    const id = await workspace.mutate(() => store.begin(workspace, typeof label === 'string' ? label : 'Manual checkpoint', false));
    updated();
    return id;
  });
  contents.ipc.handle('changes:revert', async (event, id, paths) => {
    const workspace = need(event);
    const result = await workspace.mutate(() => store.revert(workspace, text(id), files(paths)));
    updated();
    return result;
  });
  contents.ipc.handle('changes:accept', async (event, id, paths) => {
    const workspace = need(event);
    await workspace.mutate(() => store.accept(workspace, text(id), files(paths)));
    updated();
  });
  contents.ipc.handle('changes:drop', async (event, id) => {
    await store.drop(need(event), text(id));
    updated();
  });
  return {
    // Called before an agent turn that may change files.
    async begin(workspace, label) {
      if (!workspace) return;
      try { await workspace.mutate(() => store.begin(workspace, label, true)); } catch { /* never block a turn */ }
      updated();
    },
    updated,
  };
}

module.exports = { attachChanges, Checkpoints };
