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
  // A full path reaches a file anywhere on this computer; a relative one never leaves the workspace.
  const elsewhere = path.join(outside, 'promo.mp4');
  await fs.writeFile(elsewhere, 'video');
  assert.equal(await follow(event, elsewhere), elsewhere);
  await assert.rejects(handlers.get('viewer:read')(event, '../Workspace Two/promo.mp4'), /outside the selected workspace/);
  assert.equal((await handlers.get('viewer:read')(event, elsewhere)).size, 5);
  await assert.rejects(follow(event, path.join(outside, 'missing.png')), /ENOENT/);
  // A network share, written the way this system writes a full path to one.
  const share = process.platform === 'win32' ? '\\\\server\\share\\a.png' : '//server/share/a.png';
  await assert.rejects(follow(event, share), /outside the selected workspace/);
  await assert.rejects(follow(event, 'Scene render.png'), /absolute/);
  await assert.rejects(follow({ senderFrame: { ...event.senderFrame, parent: {} } }, root), /Invalid request/);
  selected = { root: outside };
  assert.equal(await follow(event, file), file);
});

test('attached files are saved in the workspace once, under a safe name', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-attach-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = await fs.realpath(await fs.mkdir(path.join(temp, 'Workspace'), { recursive: true }));
  const handlers = new Map();
  const page = path.join(temp, 'index.html');
  attachViewer({ ipc: { handle: (name, handler) => handlers.set(name, handler) } }, page, () => ({ root }));
  const save = handlers.get('viewer:save-attachment');
  const event = { senderFrame: { parent: null, url: pathToFileURL(page).href } };
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const first = await save(event, 'Zasilacze obudowy.docx', bytes);
  assert.equal(first.path, 'relay-attachments/Zasilacze obudowy.docx');
  assert.deepEqual([...await fs.readFile(path.join(root, first.path))], [1, 2, 3, 4]);
  // the same content again: no copy; other content under the same name: a numbered one
  assert.equal((await save(event, 'Zasilacze obudowy.docx', bytes)).path, first.path);
  assert.equal((await save(event, 'Zasilacze obudowy.docx', new Uint8Array([9]))).path, 'relay-attachments/Zasilacze obudowy (1).docx');
  // a name cannot leave the folder
  assert.equal((await save(event, '..\..\evil.sh', bytes)).path, 'relay-attachments/evil.sh');
  await assert.rejects(save(event, 'x.bin', 'not bytes'), /cannot be saved/);
});
