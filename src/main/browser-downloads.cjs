// Files the browser panel downloads. They are saved in the user's Downloads folder under a safe, unused name and listed in the
// panel's Downloads menu. Nothing is opened automatically, and files that can run code are never opened from here.
const fs = require('node:fs');
const path = require('node:path');

const risky = /\.(?:exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|hta|lnk|reg|jar|dll|cpl|msc|iso)$/i;
const reserved = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;

// A file name from a web page, made safe for a Windows folder.
function safeFileName(name) {
  let clean = String(name ?? '').split(/[\\/]/).pop().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').replace(/[ .]+$/, '').slice(0, 150);
  if (!clean || reserved.test(clean)) clean = 'download' + (path.extname(clean) || '');
  return clean;
}

// folder/name, or folder/name (2) when that exists.
function uniquePath(folder, name, exists = fs.existsSync) {
  const extension = path.extname(name);
  const base = name.slice(0, name.length - extension.length);
  for (let number = 1; number < 1000; number++) {
    const candidate = path.join(folder, number === 1 ? name : `${base} (${number})${extension}`);
    if (!exists(candidate)) return candidate;
  }
  return path.join(folder, `${base} (${Date.now()})${extension}`);
}

function createDownloads({ folder, send, shell, exists = fs.existsSync, limit = 40 }) {
  let counter = 0;
  const entries = new Map();
  let timer = null;

  const view = (entry) => ({ id: entry.id, name: entry.name, from: entry.from, received: entry.received, total: entry.total, state: entry.state, risky: entry.risky, startedAt: entry.startedAt, retry: Boolean(entry.retry) });
  const list = () => [...entries.values()].map(view).reverse();
  function publish(now = false) {
    clearTimeout(timer);
    timer = null;
    const run = () => { timer = null; send(list()); };
    if (now) run(); else timer = setTimeout(run, 150);
  }

  // Called for each file the page starts to download.
  function add(item, retry = null) {
    let from = '';
    try { from = new URL(item.getURL()).hostname; } catch { /* no address */ }
    const name = safeFileName(item.getFilename());
    const target = uniquePath(folder(), name, exists);
    item.setSavePath(target);
    const entry = { id: ++counter, name: path.basename(target), from, path: target, received: 0, total: item.getTotalBytes(), state: 'progressing', risky: risky.test(target), startedAt: Date.now(), item, retry };
    entries.set(entry.id, entry);
    for (const old of [...entries.keys()].slice(0, Math.max(0, entries.size - limit))) if (entries.get(old).state !== 'progressing') entries.delete(old);
    item.on('updated', (_event, state) => {
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      entry.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      publish();
    });
    item.once('done', (_event, state) => {
      entry.received = item.getReceivedBytes();
      entry.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted';
      entry.item = null;
      publish(true);
    });
    publish(true);
    return entry.id;
  }

  // What the user chose in the menu.
  function act(request = {}) {
    const entry = entries.get(Number(request.id));
    switch (request.action) {
      case 'open':
        if (entry && entry.state === 'completed' && !entry.risky && exists(entry.path)) void shell.openPath(entry.path);
        break;
      case 'show':
        if (entry && exists(entry.path)) shell.showItemInFolder(entry.path);
        break;
      case 'cancel':
        if (entry?.item) entry.item.cancel();
        break;
      case 'retry':
        // Started again as a new entry; the failed one leaves the list.
        if (entry && entry.retry && entry.state !== 'progressing' && entry.state !== 'completed') { entries.delete(entry.id); try { entry.retry(); } catch { /* the page is gone */ } }
        break;
      case 'remove':
        if (entry && entry.state !== 'progressing') entries.delete(entry.id);
        break;
      case 'clear':
        for (const [id, other] of entries) if (other.state !== 'progressing') entries.delete(id);
        break;
      case 'folder':
        void shell.openPath(folder());
        break;
      default:
    }
    publish(true);
    return list();
  }

  return { add, act, list };
}

module.exports = { createDownloads, safeFileName, uniquePath, risky };
