// Videos shown in the chat are streamed to the page from disk, so they play at once, can be seeked and are never
// copied. The page only gets an address for a file that was checked first, never a path it could change.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const SCHEME = 'relay-media';
const videoMimes = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm' };
const videoMime = (file) => videoMimes[path.extname(String(file)).toLowerCase()];
const files = new Map();
const ids = new Map();
let serving = false;

// "bytes=10-20", "bytes=10-" or "bytes=-500" within a file of `size` bytes; null when it cannot be served.
function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end, partial: true } : null;
}

async function respond(request) {
  const file = files.get(new URL(request.url).hostname);
  if (!file) return new Response('Not found', { status: 404 });
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const { size } = await handle.stat();
    const range = byteRange(request.headers.get('range'), size);
    if (!range) {
      await handle.close();
      return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${size}` } });
    }
    let position = range.start;
    const body = new ReadableStream({
      async pull(controller) {
        const buffer = Buffer.alloc(Math.min(256 * 1024, range.end + 1 - position));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        position += bytesRead;
        if (bytesRead) controller.enqueue(new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead));
        if (!bytesRead || position > range.end) { await handle.close(); controller.close(); }
      },
      async cancel() { await handle.close(); },
    });
    return new Response(body, {
      status: range.partial ? 206 : 200,
      headers: {
        'content-type': videoMime(file), 'content-length': String(range.end + 1 - range.start), 'accept-ranges': 'bytes', 'cache-control': 'no-store',
        // The app's own page reads frames of a video (the poster sent to the phone); addresses cannot be guessed.
        'access-control-allow-origin': '*',
        ...(range.partial && { 'content-range': `bytes ${range.start}-${range.end}/${size}` }),
      },
    });
  } catch {
    await handle?.close().catch(() => {});
    return new Response('Not found', { status: 404 });
  }
}

// Call once the app is ready and before a window loads: a page never sees a handler added after it was loaded.
function serve() {
  if (serving) return;
  require('electron').protocol.handle(SCHEME, respond);
  serving = true;
}

// The address under which the page plays this file.
function mediaUrl(file) {
  let id = ids.get(file);
  if (!id) {
    id = randomUUID();
    ids.set(file, id);
    files.set(id, file);
  }
  return `${SCHEME}://${id}/video`;
}

module.exports = { SCHEME, videoMime, byteRange, respond, serve, mediaUrl };
