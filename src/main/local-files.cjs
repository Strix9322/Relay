// Lets the browser panel show a local HTML file (a quiz, a page the AI wrote). The page is served from 127.0.0.1 under a
// path made with a secret of this installation that stands for one folder, so only that file and its neighbours (CSS,
// scripts, pictures) can be fetched, only by this computer, and not by other sites. The folders are remembered, so a
// saved browser tab still works after a restart.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const types = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
// A single file other than a web page is served alone (never its neighbours); these types are shown, any other is downloaded.
const shown = { '.pdf': 'application/pdf', '.bmp': 'image/bmp', '.avif': 'image/avif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'text/xml; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const preferredPort = 47615;

function createLocalFiles(storePath) {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(storePath, 'utf8')) ?? {}; } catch { saved = {}; }
  const secret = typeof saved.secret === 'string' && saved.secret.length >= 32 ? saved.secret : crypto.randomBytes(32).toString('hex');
  const folders = saved.secret === secret ? saved.folders ?? {} : {};
  const files = saved.secret === secret ? saved.files ?? {} : {};
  const save = () => { try { fs.writeFileSync(storePath, JSON.stringify({ secret, folders, files })); } catch { /* the folders are not remembered */ } };
  let starting = null;
  let listening = 0;

  // One file, with byte ranges so that video and PDF can be scrubbed.
  function serveFile(file, request, response) {
    const stat = fs.statSync(file);
    if (!stat.isFile()) { response.writeHead(404).end(); return; }
    const extension = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': shown[extension] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (!shown[extension]) headers['Content-Disposition'] = 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(path.basename(file));
    let start = 0, end = stat.size - 1, status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
      else { start = Math.max(0, stat.size - Number(range[2])); }
      if (start > end || start >= stat.size) { response.writeHead(416, { 'Content-Range': 'bytes */' + stat.size }).end(); return; }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    headers['Content-Length'] = stat.size ? end - start + 1 : 0;
    response.writeHead(status, headers);
    if (!stat.size) { response.end(); return; }
    fs.createReadStream(file, { start, end }).on('error', () => response.destroy()).pipe(response);
  }

  function serve(request, response) {
    try {
      const single = /^\/o\/([a-f0-9]{24})\/(.*)$/.exec((request.url ?? '').split('?')[0]);
      if (single) {
        const target = files[single[1]];
        if (request.headers.host !== '127.0.0.1:' + listening || request.method !== 'GET' || !target) { response.writeHead(404).end(); return; }
        serveFile(target, request, response);
        return;
      }
      const match = /^\/f\/([a-f0-9]{24})\/(.*)$/.exec((request.url ?? '').split('?')[0]);
      const folder = match && folders[match[1]];
      // Asked under another host name (a web page's domain pointed at this computer), nothing is served.
      if (request.headers.host !== '127.0.0.1:' + listening || request.method !== 'GET' || !folder) { response.writeHead(404).end(); return; }
      const file = path.resolve(folder, decodeURIComponent(match[2]));
      if (file !== folder && !file.startsWith(folder + path.sep)) { response.writeHead(404).end(); return; }
      const stat = fs.statSync(file);
      if (!stat.isFile()) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': stat.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
      fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
    } catch { response.writeHead(404).end(); }
  }

  function start() {
    starting ??= new Promise((resolve, reject) => {
      const listen = (port) => {
        const server = http.createServer(serve);
        server.unref();   // never what keeps the program running
        server.once('error', () => { if (port) listen(0); else reject(new Error('The local file server could not start.')); });
        server.listen(port, '127.0.0.1', () => { listening = server.address().port; resolve(listening); });
      };
      listen(preferredPort);
    });
    return starting;
  }

  async function urlFor(file) {
    const full = fs.realpathSync(String(file));
    if (!fs.statSync(full).isFile()) throw new Error('That is not a file.');
    if (!/\.html?$/i.test(full)) {
      const id = crypto.createHmac('sha256', secret).update('file:' + full).digest('hex').slice(0, 24);
      if (files[id] !== full) { files[id] = full; save(); }
      return `http://127.0.0.1:${await start()}/o/${id}/${encodeURIComponent(path.basename(full))}`;
    }
    const folder = path.dirname(full);
    const id = crypto.createHmac('sha256', secret).update(folder).digest('hex').slice(0, 24);
    if (folders[id] !== folder) { folders[id] = folder; save(); }
    return `http://127.0.0.1:${await start()}/f/${id}/${encodeURIComponent(path.basename(full))}`;
  }
  // After a restart the old port may be gone; a saved tab is sent to the server as it runs now.
  async function ensure() { await start(); }
  return { urlFor, ensure };
}

module.exports = { createLocalFiles };
