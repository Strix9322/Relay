// Conversation history in SQLite (node:sqlite) instead of one growing localStorage string.
// Each conversation is a row; a save rewrites only the rows whose content changed.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const path = require('node:path');

const maxRecords = 300;

function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA busy_timeout = 2000');
  db.exec(`CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0,
    hash TEXT NOT NULL,
    data TEXT NOT NULL
  )`);
  const selectAll = db.prepare('SELECT id, hash, position FROM chats');
  const upsert = db.prepare(`INSERT INTO chats (id, position, updated_at, hash, data) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at, hash = excluded.hash, data = excluded.data`);
  const move = db.prepare('UPDATE chats SET position = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM chats WHERE id = ?');
  const load = db.prepare('SELECT data FROM chats ORDER BY position');

  const transaction = (work) => {
    db.exec('BEGIN');
    try { work(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
  };

  return {
    // The saved conversations in display order. A damaged row is skipped instead of losing the rest.
    load() {
      const records = [];
      for (const { data } of load.all()) {
        try { records.push(JSON.parse(data)); } catch { /* skip an unreadable row */ }
      }
      return records;
    },
    count: () => db.prepare('SELECT COUNT(*) AS n FROM chats').get().n,
    save(records) {
      const list = (Array.isArray(records) ? records : []).slice(0, maxRecords).filter((record) => record && typeof record.id === 'string');
      const existing = new Map(selectAll.all().map((row) => [row.id, row]));
      transaction(() => {
        const keep = new Set();
        list.forEach((record, position) => {
          keep.add(record.id);
          const data = JSON.stringify(record);
          const hash = createHash('sha1').update(data).digest('hex');
          const row = existing.get(record.id);
          if (!row || row.hash !== hash) upsert.run(record.id, position, Number(record.updatedAt) || 0, hash, data);
          else if (row.position !== position) move.run(position, record.id);
        });
        for (const id of existing.keys()) if (!keep.has(id)) remove.run(id);
      });
    },
    // Incremental save: serializes and hashes only changed conversations while syncing order & deletions.
    saveDelta({ upsert: changed = [], order = [] } = {}) {
      const ids = (Array.isArray(order) ? order : []).filter((id) => typeof id === 'string' && id).slice(0, maxRecords);
      const posById = new Map(ids.map((id, position) => [id, position]));
      const byId = new Map();
      for (const record of (Array.isArray(changed) ? changed : [])) {
        if (record && typeof record.id === 'string' && posById.has(record.id)) byId.set(record.id, record);
      }
      const existing = new Map(selectAll.all().map((row) => [row.id, row]));
      transaction(() => {
        for (const [id, position] of posById) {
          const row = existing.get(id);
          const record = byId.get(id);
          if (record) {
            const data = JSON.stringify(record);
            const hash = createHash('sha1').update(data).digest('hex');
            if (!row || row.hash !== hash) upsert.run(id, position, Number(record.updatedAt) || 0, hash, data);
            else if (row.position !== position) move.run(position, id);
          } else if (row && row.position !== position) {
            move.run(position, id);
          }
        }
        for (const id of existing.keys()) if (!posById.has(id)) remove.run(id);
      });
    },
    clear() { transaction(() => db.exec('DELETE FROM chats')); },
    close() { db.close(); },
  };
}

// IPC for the renderer: a synchronous load at start-up (the chat list is needed before the first paint),
// asynchronous saves afterwards.
function attachHistory(contents, pagePath, { app }) {
  const { pathToFileURL } = require('node:url');
  const pageUrl = pathToFileURL(pagePath).href;
  const trusted = ({ senderFrame }) => senderFrame?.parent === null && senderFrame.url === pageUrl;
  let store;
  const open = () => store ??= openStore(path.join(app.getPath('userData'), 'relay-history.sqlite'));
  contents.ipc.on('history:load', (event) => {
    if (!trusted(event)) { event.returnValue = null; return; }
    try { event.returnValue = open().load(); } catch { event.returnValue = null; }
  });
  contents.ipc.handle('history:save', (event, records) => {
    if (!trusted(event)) throw new Error('Invalid history request.');
    open().save(records);
    return true;
  });
  contents.ipc.handle('history:save-delta', (event, delta) => {
    if (!trusted(event)) throw new Error('Invalid history request.');
    open().saveDelta(delta);
    return true;
  });
  contents.ipc.on('history:save-sync', (event, records) => {
    if (!trusted(event)) { event.returnValue = false; return; }
    try { open().save(records); event.returnValue = true; } catch { event.returnValue = false; }
  });
  contents.ipc.on('history:save-delta-sync', (event, delta) => {
    if (!trusted(event)) { event.returnValue = false; return; }
    try { open().saveDelta(delta); event.returnValue = true; } catch { event.returnValue = false; }
  });
  contents.ipc.handle('history:clear', (event) => {
    if (!trusted(event)) throw new Error('Invalid history request.');
    open().clear();
    return true;
  });
  contents.once('destroyed', () => { try { store?.close(); } catch { /* already closed */ } });
}

module.exports = { openStore, attachHistory };
