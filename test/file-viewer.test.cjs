const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

const opened = [];
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { shell: { openPath: async (target) => { opened.push(target); return ''; } } };
  return load.call(this, request, ...rest);
};
const { attachViewer } = require('../src/main/file-viewer.cjs');
Module._load = load;

test('chat links open workspace folders and resolve files without launching them', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-file-link-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = await fs.realpath(await fs.mkdir(path.join(temp, 'Workspace One'), { recursive: true }));
  const outside = await fs.realpath(await fs.mkdir(path.join(temp, 'Workspace Two'), { recursive: true }));
  const file = path.join(root, 'Scene render.png');
  await fs.writeFile(file, '');
  const escape = path.join(root, 'escape');
  await fs.symlink(outside, escape, process.platform === 'win32' ? 'junction' : 'dir');

  const handlers = new Map();
  let selected = { root };
  const page = path.join(temp, 'index.html');
  attachViewer({ ipc: { handle: (name, handler) => handlers.set(name, handler) } }, page, () => selected);
  const follow = handlers.get('viewer:follow-link');
  const event = { senderFrame: { parent: null, url: pathToFileURL(page).href } };

  assert.equal(await follow(event, file), file);
  assert.equal(await follow(event, root), null);
  assert.deepEqual(opened, [root]);
  await assert.rejects(follow(event, escape), /outside the selected workspace/);
  await assert.rejects(follow(event, path.join(outside, 'missing.png')), /outside the selected workspace/);
  await assert.rejects(follow(event, 'Scene render.png'), /absolute/);
  await assert.rejects(follow({ senderFrame: { ...event.senderFrame, parent: {} } }, root), /Invalid request/);
  selected = { root: outside };
  await assert.rejects(follow(event, file), /outside the selected workspace/);
});
