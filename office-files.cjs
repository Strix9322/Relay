// Files of the office editors (spreadsheets, documents, presentations): the open and save dialogs and reading and writing
// the file's bytes. The page asks; only files the user picked (or that are in the workspace) are read, and only office types.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { dialog } = require('electron');

const kinds = {
  sheet: { label: 'Spreadsheet', extensions: ['xlsx', 'csv'] },
  doc: { label: 'Document', extensions: ['docx'] },
  slide: { label: 'Presentation', extensions: ['pptx'] },
};
const allExtensions = new Set(Object.values(kinds).flatMap((kind) => kind.extensions));
const maxBytes = 120 * 1024 * 1024;

const extensionOf = (file) => path.extname(file).slice(1).toLowerCase();
// A file name from a document title, safe for Windows.
function fileNameFor(title, extension) {
  const clean = String(title ?? '').replace(/\.(?:xlsx|docx|pptx|csv|pdf)$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[ .]+$/, '').slice(0, 120) || 'Untitled';
  return clean + '.' + extension;
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
async function makePdf({ html, kind, style = '', page = {}, folder }) {
  const { BrowserWindow } = require('electron');
  const number = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const size = { width: number(page.width, 8.27), height: number(page.height, 11.69) };
  const css = ['word.css', 'excel.css'].map((name) => fs.readFileSync(path.join(folder, name), 'utf8')).join('\n');
  const temporary = path.join(require('node:os').tmpdir(), 'relay-pdf-' + process.pid + '-' + Date.now() + '.html');
  const color = /^#[0-9a-f]{6}$/i.test(page.background ?? '') ? page.background : '#fff';
  fs.writeFileSync(temporary, '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:"><style>' + css
    + 'html,body{margin:0;background:' + color + ';-webkit-print-color-adjust:exact}body{font-family:Calibri,Carlito,sans-serif}.word-surface{position:static!important}.word-page-break{border:0!important;margin:0!important;break-after:page}.word-page-break::after{display:none}.pp-slide{position:relative!important;break-after:page;transform:none!important}.word-editor table,.word-editor img{break-inside:avoid-page}</style>'
    + (kind === 'slide' ? html : '<div class="word-surface" style="' + escapeHtml(style) + '">' + html + '</div>'));
  const hidden = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'relay-pdf' } });
  try {
    hidden.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await hidden.loadURL(pathToFileURL(temporary).href);
    const line = (text) => '<div style="font:9px Calibri,sans-serif;width:100%;text-align:center;color:#7a7a7a">' + text + '</div>';
    return await hidden.webContents.printToPDF({
      pageSize: size, printBackground: true, preferCSSPageSize: false,
      margins: kind === 'slide' ? { top: 0, bottom: 0, left: 0, right: 0 } : { top: number(page.margins?.top, 1), bottom: number(page.margins?.bottom, 1), left: number(page.margins?.left, 1), right: number(page.margins?.right, 1) },
      displayHeaderFooter: kind !== 'slide' && Boolean(page.header || page.footer || page.numbers),
      headerTemplate: line(escapeHtml(page.header)), footerTemplate: line(escapeHtml(page.footer) + (page.numbers ? ' <span class="pageNumber"></span>' : '')),
    });
  } finally { hidden.destroy(); fs.rmSync(temporary, { force: true }); }
}

function attachOffice(contents, pagePath, { app, getWorkspace } = {}) {
  const pageUrl = pathToFileURL(pagePath).href;
  const window = require('electron').BrowserWindow.fromWebContents(contents);
  const recentFile = () => path.join(app.getPath('userData'), 'office-recent.json');
  const known = new Set();
  try { for (const file of JSON.parse(fs.readFileSync(recentFile(), 'utf8'))) if (typeof file === 'string') known.add(file); } catch { /* none yet */ }
  const watchers = new Map(); // resolved -> { watcher, timer }
  const selfWrites = new Map(); // normalized -> timestamp
  const fileKey = (file) => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));
  const stopWatchers = () => {
    for (const entry of watchers.values()) { clearTimeout(entry.timer); try { entry.watcher.close(); } catch { /* closed */ } }
    watchers.clear();
  };
  contents.once('destroyed', stopWatchers);
  contents.on('did-start-navigation', (event) => { if (event.isMainFrame && !event.isSameDocument) stopWatchers(); });
  const watchPaths = (list) => {
    const wanted = new Map();
    for (const raw of Array.isArray(list) ? list : []) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const resolved = path.resolve(raw);
      if (!allExtensions.has(extensionOf(resolved))) continue;
      if (!known.has(resolved) && !inWorkspace(resolved)) continue;
      wanted.set(fileKey(resolved), resolved);
    }
    for (const [key, entry] of [...watchers]) {
      if (!wanted.has(key)) { clearTimeout(entry.timer); try { entry.watcher.close(); } catch { /* closed */ } watchers.delete(key); }
    }
    for (const [key, resolved] of wanted) {
      if (watchers.has(key)) continue;
      const dir = path.dirname(resolved);
      const base = path.basename(resolved);
      const baseKey = process.platform === 'win32' ? base.toLowerCase() : base;
      try {
        const entry = { timer: null, watcher: null };
        entry.watcher = fs.watch(dir, { persistent: false }, (_kind, name) => {
          if (contents.isDestroyed()) return;
          if (name && (process.platform === 'win32' ? name.toLowerCase() : name) !== baseKey) return;
          const savedAt = selfWrites.get(key) ?? 0;
          if (Date.now() - savedAt < 1200) return;
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => {
            if (!contents.isDestroyed()) contents.send('office:file-changed', resolved);
          }, 180);
        });
        entry.watcher.on('error', () => { clearTimeout(entry.timer); try { entry.watcher.close(); } catch { /* closed */ } watchers.delete(key); });
        watchers.set(key, entry);
      } catch { /* folder not watchable */ }
    }
  };
  const remember = (file) => {
    known.delete(file);
    known.add(file);
    try { fs.writeFileSync(recentFile(), JSON.stringify([...known].slice(-200))); } catch { /* not remembered */ }
  };
  const claudeProjectsRoot = path.resolve(require('node:os').homedir(), '.claude', 'projects');
  const inToolResults = (file) => {
    const relative = path.relative(claudeProjectsRoot, file);
    return Boolean(relative && !relative.startsWith('..') && !path.isAbsolute(relative) && relative.split(path.sep).includes('tool-results'));
  };
  const inWorkspace = (file) => {
    const root = getWorkspace?.()?.root;
    if (!root) return false;
    const relative = path.relative(root, file);
    return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
  };
  const handle = (channel, run) => contents.ipc.handle('office:' + channel, (event, argument) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid office request.');
    return run(argument ?? {});
  });

  function readChecked(file) {
    const resolved = path.resolve(String(file));
    if (!allExtensions.has(extensionOf(resolved))) throw new Error('That is not an office file.');
    if (!known.has(resolved) && !inWorkspace(resolved) && !inToolResults(resolved)) throw new Error('Open the file with the Open button first.');
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('The file is too large or not a file.');
    return { path: resolved, name: path.basename(resolved), data: fs.readFileSync(resolved).toString('base64') };
  }

  handle('open', async ({ kind }) => {
    const wanted = kinds[kind] ? [kinds[kind]] : Object.values(kinds);
    const result = await dialog.showOpenDialog(window, {
      title: 'Open', properties: ['openFile'],
      filters: [{ name: wanted.length === 1 ? wanted[0].label : 'Office files', extensions: wanted.flatMap((entry) => entry.extensions) }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    remember(path.resolve(result.filePaths[0]));
    return readChecked(result.filePaths[0]);
  });
  handle('read', ({ path: file }) => readChecked(file));
  handle('watch', ({ paths }) => { watchPaths(paths); return { ok: true }; });

  // Saves to the given path, or asks where to (Save as). The bytes come as base64.
  handle('save', async ({ path: target, title, extension, data, saveAs, auto }) => {
    const ext = String(extension ?? '').toLowerCase();
    if (!allExtensions.has(ext)) throw new Error('Unknown file type.');
    if (typeof data !== 'string' || data.length > maxBytes * 1.4) throw new Error('The document is too large to save.');
    let file = target && !saveAs ? path.resolve(String(target)) : null;
    if (file && (!known.has(file) && !inWorkspace(file))) file = null;
    if (!file && auto && !saveAs) {
      // A new document gets a file of its own at once, in the Relay folder of the user's documents.
      const folder = path.join(app.getPath('documents'), 'Relay documents');
      fs.mkdirSync(folder, { recursive: true });
      const base = fileNameFor(title, ext).slice(0, -(ext.length + 1));
      let n = 1;
      do { file = path.join(folder, base + (n > 1 ? ' (' + n + ')' : '') + '.' + ext); n += 1; } while (fs.existsSync(file) && n < 500);
    }
    if (!file) {
      const start = path.join(getWorkspace?.()?.root ?? app.getPath('documents'), fileNameFor(title, ext));
      const result = await dialog.showSaveDialog(window, { title: 'Save', defaultPath: start, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (result.canceled || !result.filePath) return null;
      file = path.resolve(result.filePath);
      if (extensionOf(file) !== ext) file += '.' + ext;
    }
    const temporary = file + '.relay-' + process.pid + '.tmp';
    selfWrites.set(fileKey(file), Date.now());
    fs.writeFileSync(temporary, Buffer.from(data, 'base64'));
    fs.renameSync(temporary, file);
    selfWrites.set(fileKey(file), Date.now());
    remember(file);
    return { path: file, name: path.basename(file) };
  });
  // A PDF of what the editor shows: printed from a hidden, scriptless, offline page.
  handle('pdf', async ({ title, html, kind, style, page = {} }) => {
    if (typeof html !== 'string' || html.length > maxBytes) throw new Error('The document is too large to export.');
    const start = path.join(getWorkspace?.()?.root ?? app.getPath('documents'), fileNameFor(title, 'pdf'));
    const result = await dialog.showSaveDialog(window, { title: 'Export as PDF', defaultPath: start, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (result.canceled || !result.filePath) return null;
    const file = extensionOf(result.filePath) === 'pdf' ? path.resolve(result.filePath) : path.resolve(result.filePath) + '.pdf';
    const buffer = await makePdf({ html, kind, style, page, folder: path.dirname(pagePath) });
    fs.writeFileSync(file, buffer);
    return { path: file };
  });
  return { readChecked, remember };
}

module.exports = { attachOffice, fileNameFor, kinds, makePdf };
