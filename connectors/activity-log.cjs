'use strict';

// Local metadata-only activity log for connector tool calls.
// Strictly excludes tokens, secrets, email bodies, file contents, and raw tool
// arguments/outputs, enforces a byte size cap, and supports filtering + clear.

const fs = require('fs');
const path = require('path');
const { sanitizeErrorMessage } = require('./permissions.cjs');

const VALID_STATUSES = new Set(['ok', 'error', 'denied', 'needs_confirmation']);
const DEFAULT_MAX_BYTES = 512 * 1024; // 512 KB

function createActivityLog(filePath, options = {}) {
  const maxBytes = typeof options.maxBytes === 'number' && options.maxBytes >= 1024
    ? options.maxBytes
    : DEFAULT_MAX_BYTES;

  function ensureDir() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  function trimToCap() {
    let stat;
    try { stat = fs.statSync(filePath); } catch { return; }
    if (stat.size <= maxBytes) return;

    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    const targetBytes = Math.floor(maxBytes * 0.75);
    const kept = [];
    let total = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const len = Buffer.byteLength(lines[i] + '\n', 'utf8');
      if (total + len > targetBytes && kept.length > 0) break;
      kept.push(lines[i]);
      total += len;
    }
    kept.reverse();
    fs.writeFileSync(filePath, kept.join('\n') + (kept.length ? '\n' : ''), 'utf8');
  }

  function append(rawEntry = {}) {
    ensureDir();
    const status = VALID_STATUSES.has(rawEntry.status) ? rawEntry.status : 'error';
    const record = {
      timestamp: rawEntry.timestamp || new Date().toISOString(),
      provider: String(rawEntry.provider || 'unknown').slice(0, 64),
      model: String(rawEntry.model || 'unknown').slice(0, 128),
      connectorId: String(rawEntry.connectorId || 'unknown').slice(0, 64),
      connectorName: String(rawEntry.connectorName || rawEntry.connectorId || 'unknown').slice(0, 80),
      tool: String(rawEntry.tool || 'unknown').slice(0, 80),
      durationMs: Math.max(0, Math.round(Number(rawEntry.durationMs) || 0)),
      status,
    };
    if (rawEntry.error) {
      record.error = sanitizeErrorMessage(rawEntry.error, 200);
    }

    fs.appendFileSync(filePath, JSON.stringify(record) + '\n', 'utf8');
    trimToCap();
    return record;
  }

  function readAll() {
    if (!fs.existsSync(filePath)) return [];
    let raw = '';
    try { raw = fs.readFileSync(filePath, 'utf8'); } catch { return []; }
    const items = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        items.push(JSON.parse(trimmed));
      } catch {
        // Ignore corrupted line
      }
    }
    return items;
  }

  function query(filters = {}) {
    const all = readAll();
    const limit = typeof filters.limit === 'number' && filters.limit > 0 ? filters.limit : 200;
    const connectorId = filters.connectorId ? String(filters.connectorId) : '';
    const provider = filters.provider ? String(filters.provider).toLowerCase() : '';
    const status = filters.status ? String(filters.status) : '';

    const out = [];
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (connectorId && item.connectorId !== connectorId) continue;
      if (provider && String(item.provider || '').toLowerCase() !== provider) continue;
      if (status && item.status !== status) continue;
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }

  function clear() {
    ensureDir();
    fs.writeFileSync(filePath, '', 'utf8');
  }

  function getSizeBytes() {
    try { return fs.statSync(filePath).size; } catch { return 0; }
  }

  return {
    filePath,
    maxBytes,
    append,
    query,
    clear,
    getSizeBytes,
  };
}

module.exports = {
  VALID_STATUSES,
  DEFAULT_MAX_BYTES,
  createActivityLog,
};
