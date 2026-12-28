const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let respond;
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { protocol: { handle: (scheme, handler) => { respond = handler; } } };
  return load.call(this, request, ...rest);
};
const { serve, mediaUrl, videoMime, byteRange } = require('../src/main/media.cjs');
test.after(() => { Module._load = load; });

test('a chat video is streamed whole or by the range the player asks for', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-media-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const file = path.join(temp, 'clip.mp4');
  await fs.writeFile(file, '0123456789');
  serve();
  const url = mediaUrl(file);
  assert.equal(mediaUrl(file), url);
  const whole = await respond(new Request(url));
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/mp4');
  assert.equal(await whole.text(), '0123456789');
  const part = await respond(new Request(url, { headers: { range: 'bytes=2-5' } }));
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await part.text(), '2345');
  assert.equal((await respond(new Request(url, { headers: { range: 'bytes=20-' } }))).status, 416);
  assert.equal((await respond(new Request('relay-media://unknown/video'))).status, 404);
  assert.deepEqual(byteRange('bytes=-3', 10), { start: 7, end: 9, partial: true });
  assert.equal(videoMime('a.WEBM'), 'video/webm');
  assert.equal(videoMime('a.exe'), undefined);
});
