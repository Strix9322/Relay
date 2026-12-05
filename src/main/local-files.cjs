// Lets the browser panel show a local HTML file (a quiz, a page the AI wrote). The page is served from 127.0.0.1 under a
// random-looking path that stands for one folder, so only that file and its neighbours (CSS, scripts, pictures) can be
// fetched, only by this computer. The folders are remembered, so a saved browser tab still works after a restart.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const types = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
const preferredPort = 47615;

function createLocalFiles(storePath) {
  let folders = {};
  try { folders = JSON.parse(fs.readFileSync(storePath, 'utf8')) ?? {}; } catch { folders = {}; }
  const save = () => { try { fs.writeFileSync(storePath, JSON.stringify(folders)); } catch { /* the folders are not remembered */ } };
  let starting = null;

  function serve(request, response) {
    try {
      const match = /^\/f\/([a-f0-9]{24})\/(.*)$/.exec((request.url ?? '').split('?')[0]);
      const folder = match && folders[match[1]];
      if (request.method !== 'GET' || !folder) { response.writeHead(404).end(); return; }
      const file = path.resolve(folder, decodeURIComponent(match[2]));
      if (file !== folder && !file.startsWith(folder + path.sep)) { response.writeHead(404).end(); return; }
      const stat = fs.statSync(file);
      if (!stat.isFile()) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': stat.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
    } catch { response.writeHead(404).end(); }
  }

  function start() {
    starting ??= new Promise((resolve, reject) => {
      const listen = (port) => {
        const server = http.createServer(serve);
        server.once('error', () => { if (port) listen(0); else reject(new Error('The local file server could not start.')); });
        server.listen(port, '127.0.0.1', () => resolve(server.address().port));
      };
      listen(preferredPort);
    });
    return starting;
  }

  async function urlFor(file) {
    const full = fs.realpathSync(String(file));
    if (!/\.html?$/i.test(full) || !fs.statSync(full).isFile()) throw new Error('Only an HTML file can be opened in the browser.');
    const folder = path.dirname(full);
    const id = crypto.createHash('sha256').update(folder).digest('hex').slice(0, 24);
    if (folders[id] !== folder) { folders[id] = folder; save(); }
    return `http://127.0.0.1:${await start()}/f/${id}/${encodeURIComponent(path.basename(full))}`;
  }
  // After a restart the old port may be gone; a saved tab is sent to the server as it runs now.
  async function ensure() { await start(); }
  return { urlFor, ensure };
}

module.exports = { createLocalFiles };
