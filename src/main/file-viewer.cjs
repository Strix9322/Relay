// File viewer: the page asks for the bytes of a file (to show a PDF, a document, a picture ...) and can hand it to the
// system. A path relative to the workspace stays inside it. A file elsewhere on this computer is reached only by its full
// path, the way a link in the chat names it.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { videoMime, mediaUrl } = require('./media.cjs');
// The agents' tool bridge loads this file as plain Node, where the packed app has no 'electron' and never opens files.
let shell;
try { ({ shell } = require('electron')); } catch { shell = undefined; }

const maxBytes = 60 * 1024 * 1024;
const maxInlineTotal = 14 * 1024 * 1024;
// Opening hands the file to the system, so only documents and pictures go: never something that would run.
const openable = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|md|markdown|csv|tsv|json|png|jpe?g|gif|webp|bmp|svg|html?|mp4|m4v|mov|webm|mp3|wav|ogg)$/i;
const assetMimes = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
};
const isLocalRef = (ref) => typeof ref === 'string' && ref.trim() && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref.trim());
const cleanRef = (ref) => ref.trim().split(/[?#]/, 1)[0];

// Inline local workspace CSS, JS and media referenced by an HTML file so sandboxed blob previews render with full styling and assets.
async function inlineWorkspaceHtml(root, htmlTarget, html) {
  let budget = maxInlineTotal;
  const htmlDir = path.dirname(htmlTarget);
  const readAsset = async (baseDir, ref) => {
    if (!isLocalRef(ref) || budget <= 0) return null;
    const rel = cleanRef(ref);
    if (!rel) return null;
    let decoded;
    try { decoded = decodeURIComponent(rel); } catch { decoded = rel; }
    const resolved = decoded.startsWith('/') ? path.join(root, decoded.slice(1)) : path.resolve(baseDir, decoded);
    try {
      const { target } = await insideWorkspace(root, resolved);
      const stat = await fs.stat(target);
      if (!stat.isFile() || stat.size > budget) return null;
      const bytes = await fs.readFile(target);
      budget -= bytes.length;
      return { target, bytes };
    } catch { return null; }
  };
  const toDataUri = (target, bytes) => {
    const ext = path.extname(target).slice(1).toLowerCase();
    const mime = assetMimes[ext] || 'application/octet-stream';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  };
  const replaceAsync = async (input, regex, fn) => {
    const matches = [...input.matchAll(regex)];
    if (!matches.length) return input;
    let out = '';
    let last = 0;
    for (const match of matches) {
      out += input.slice(last, match.index);
      out += await fn(match);
      last = match.index + match[0].length;
    }
    return out + input.slice(last);
  };
  const inlineCssUrls = async (cssText, cssDir) => replaceAsync(
    cssText,
    /url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi,
    async (match) => {
      const asset = await readAsset(cssDir, match[2]);
      return asset ? `url("${toDataUri(asset.target, asset.bytes)}")` : match[0];
    },
  );

  // 1. Stylesheet links
  let result = await replaceAsync(
    html,
    /<link\b[^>]*>/gi,
    async (match) => {
      const tag = match[0];
      if (!/\brel\s*=\s*(?:["'][^"']*stylesheet[^"']*["']|stylesheet\b)/i.test(tag)) return tag;
      const href = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
      const ref = href?.[1] ?? href?.[2] ?? href?.[3];
      const asset = await readAsset(htmlDir, ref);
      if (!asset) return tag;
      const css = await inlineCssUrls(asset.bytes.toString('utf8'), path.dirname(asset.target));
      return `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`;
    },
  );
  // 2. Inline <style> blocks url(...)
  result = await replaceAsync(
    result,
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    async (match) => match[1] + (await inlineCssUrls(match[2], htmlDir)) + match[3],
  );
  // 3. External local <script src="...">
  result = await replaceAsync(
    result,
    /<script\b([^>]*?)\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))([^>]*)>\s*<\/script>/gi,
    async (match) => {
      const ref = match[2] ?? match[3] ?? match[4];
      const asset = await readAsset(htmlDir, ref);
      if (!asset) return match[0];
      const attrs = (match[1] + ' ' + match[5]).trim();
      const js = asset.bytes.toString('utf8').replace(/<\/script/gi, '<\\/script');
      return `<script${attrs ? ' ' + attrs : ''}>${js}</script>`;
    },
  );
  // 4. Local images/media in src="..." and poster="..."
  result = await replaceAsync(
    result,
    /(\b(?:src|poster)\s*=\s*)(?:"([^"]+)"|'([^']+)')/gi,
    async (match) => {
      const ref = match[2] ?? match[3];
      const asset = await readAsset(htmlDir, ref);
      return asset ? `${match[1]}"${toDataUri(asset.target, asset.bytes)}"` : match[0];
    },
  );
  // 5. Inline style="...url(...)..."
  result = await replaceAsync(
    result,
    /(\bstyle\s*=\s*)(?:"([^"]*url\([^"]*)"|'([^']*url\([^']*)')/gi,
    async (match) => {
      const quote = match[2] !== undefined ? '"' : "'";
      const raw = match[2] ?? match[3] ?? '';
      const updated = await inlineCssUrls(raw, htmlDir);
      return `${match[1]}${quote}${updated}${quote}`;
    },
  );
  return result;
}

// A path of the page (relative to the workspace, or absolute inside it) -> an absolute path inside the workspace.
async function insideWorkspace(root, requested, { allowRoot = false } = {}) {
  if (typeof requested !== 'string' || !requested || requested.length > 1000 || requested.includes('\0')) throw new Error('Choose a file.');
  const base = await fs.realpath(root);
  const candidate = path.resolve(base, requested);
  const relativeToWorkspace = (target) => {
    const relative = path.relative(base, target);
    if ((!relative && !allowRoot) || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('That location is outside the selected workspace.');
    }
    return relative;
  };
  relativeToWorkspace(candidate);
  const target = await fs.realpath(candidate);
  const relative = relativeToWorkspace(target);
  return { target, relative: relative.split(path.sep).join('/') };
}

// Where a link or a card points: inside the workspace as insideWorkspace sees it, or a full path outside it. Network
// shares are refused: only looking at one would already send the Windows sign-in to that server.
async function locate(root, requested, options) {
  try {
    return await insideWorkspace(root, requested, options);
  } catch (error) {
    if (typeof requested !== 'string' || !path.isAbsolute(requested) || requested.length > 1000 || requested.includes('\0') || /^[\\/]{2}/.test(requested)) throw error;
    const target = await fs.realpath(path.resolve(requested));
    if (/^[\\/]{2}/.test(target)) throw error;
    return { target, relative: target.split(path.sep).join('/') };
  }
}

function attachViewer(contents, pagePath, getWorkspace) {
  const pageUrl = pathToFileURL(pagePath).href;
  const allow = (event) => { if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid request.'); };
  const need = (event) => {
    allow(event);
    const workspace = getWorkspace();
    if (!workspace) throw new Error('Choose a workspace folder first.');
    return workspace.root;
  };
  // A picture saved from the chat goes straight to the Downloads folder; a name that is taken gets a number.
  contents.ipc.handle('viewer:save-download', async (event, name, bytes) => {
    allow(event);
    if (!(bytes instanceof Uint8Array) || bytes.length > 250 * 1024 * 1024) throw new Error('That file cannot be saved.');
    const clean = path.basename(String(name ?? 'image.png')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'image.png';
    const folder = require('electron').app.getPath('downloads');
    const { name: stem, ext } = path.parse(clean);
    for (let attempt = 0; attempt < 200; attempt++) {
      const target = path.join(folder, attempt ? stem + ' (' + attempt + ')' + ext : clean);
      try { await fs.writeFile(target, bytes, { flag: 'wx' }); return { path: target }; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    throw new Error('Too many files with that name.');
  });
  // Sizes of several files at once (for the cards under a message); a file that is gone is simply left out.
  contents.ipc.handle('viewer:stat', async (event, paths) => {
    const root = need(event);
    const sizes = {};
    for (const requested of Array.isArray(paths) ? paths.slice(0, 20) : []) {
      try { const { target, relative } = await locate(root, requested); sizes[relative] = (await fs.stat(target)).size; } catch { /* skipped */ }
    }
    return sizes;
  });
  contents.ipc.handle('viewer:read', async (event, requested) => {
    const root = need(event);
    const { target, relative } = await locate(root, requested);
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw new Error('That is not a file.');
    if (stat.size > maxBytes) throw new Error('The file is too large to preview (limit 60 MB).');
    const raw = await fs.readFile(target);
    const previewHtml = /\.html?$/i.test(target) ? await inlineWorkspaceHtml(root, target, raw.toString('utf8')).catch(() => null) : null;
    return { name: path.basename(target), path: relative, size: stat.size, modified: stat.mtimeMs, bytes: new Uint8Array(raw), ...(previewHtml ? { previewHtml } : {}) };
  });
  // The address a video of the chat plays from.
  contents.ipc.handle('viewer:media', async (event, requested) => {
    const { target } = await locate(need(event), requested);
    if (!videoMime(target) || !(await fs.stat(target)).isFile()) throw new Error('That is not a video Relay can play.');
    return mediaUrl(target);
  });
  // A file attached to a message is saved in the workspace (folder relay-attachments), so the AI can open, run or unpack it and the
  // viewer can show it. The same content under the same name is saved once.
  contents.ipc.handle('viewer:save-attachment', async (event, name, bytes) => {
    const root = need(event);
    if (!(bytes instanceof Uint8Array) || bytes.length > 250 * 1024 * 1024) throw new Error('That file cannot be saved.');
    const clean = path.basename(String(name ?? 'file')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';
    const folder = path.join(await fs.realpath(root), 'relay-attachments');
    await fs.mkdir(folder, { recursive: true });
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    const { name: stem, ext } = path.parse(clean);
    for (let attempt = 0; attempt < 200; attempt++) {
      const target = path.join(folder, attempt ? stem + ' (' + attempt + ')' + ext : clean);
      let existing = null;
      try { existing = await fs.readFile(target); } catch { /* free name */ }
      if (existing === null) { await fs.writeFile(target, bytes, { flag: 'wx' }); return { path: 'relay-attachments/' + path.basename(target), size: bytes.length }; }
      if (crypto.createHash('sha256').update(existing).digest('hex') === digest) return { path: 'relay-attachments/' + path.basename(target), size: bytes.length };
    }
    throw new Error('Too many files with that name.');
  });
  // Opens the file with the program the system uses for it (the viewer cannot show every kind of file).
  contents.ipc.handle('viewer:open', async (event, requested) => {
    const { target } = await locate(need(event), requested);
    if (!openable.test(target)) throw new Error('Relay only opens documents and pictures with other programs.');
    const failure = await shell.openPath(target);
    if (failure) throw new Error(failure);
    return true;
  });
  contents.ipc.handle('viewer:reveal', async (event, requested) => {
    const { target } = await locate(need(event), requested, { allowRoot: true });
    shell.showItemInFolder(target);
    return true;
  });
  contents.ipc.handle('viewer:follow-link', async (event, requested) => {
    const root = need(event);
    if (typeof requested !== 'string' || !path.isAbsolute(requested)) throw new Error('Choose an absolute path.');
    const { target } = await locate(root, requested, { allowRoot: true });
    const stat = await fs.stat(target);
    if (stat.isFile()) return target;
    if (!stat.isDirectory()) throw new Error('Choose a file or folder.');
    const failure = await shell.openPath(target);
    if (failure) throw new Error(failure);
    return null;
  });
}

module.exports = { attachViewer, insideWorkspace, locate, maxPreviewBytes: maxBytes };
