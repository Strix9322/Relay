'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { toolsFor, runTool } = require('../src/main/agent-tools.cjs');
const { photoToolDefinitions, photoToolNames, photoChatGuidance, photoExportFormat, sniffImage, photoLabel, photoRequested } = require('../src/main/photo-tools.cjs');
const { groupOf, groupInfo } = require('../src/main/tool-groups.cjs');
const ops = require('../src/renderer/photo-ops.js');

test('photo tools are offered with the design3d flag in every mode and grouped under photo', () => {
  assert.deepEqual(photoToolNames, ['photo_read', 'photo_edit', 'photo_look', 'photo_export']);
  assert.ok(groupInfo.photo);
  for (const name of photoToolNames) assert.equal(groupOf(name), 'photo');
  for (const mode of ['chat', 'auto', 'review', 'ask', 'plan']) {
    const names = toolsFor(mode, { design3d: true, photo: true }).map((t) => t.function.name);
    for (const name of photoToolNames) assert.ok(names.includes(name), `${name} in ${mode}`);
    const without = toolsFor(mode, {}).map((t) => t.function.name);
    for (const name of photoToolNames) assert.ok(!without.includes(name), `${name} hidden without the flag in ${mode}`);
  }
});

test('every op the validator knows is described in photo_edit, and the guidance names the layout helpers', () => {
  const description = photoToolDefinitions.find(([name]) => name === 'photo_edit')[1];
  for (const op of ops._test.OPS_LIST) assert.ok(description.includes('- ' + op + ' {'), 'op ' + op + ' missing in the description');
  for (const word of ['align', 'distribute', 'fit_text', 'guides', 'warnings']) assert.ok(photoChatGuidance.includes(word) || description.includes(word), word);
  assert.match(photoToolDefinitions.find(([name]) => name === 'photo_look')[1], /guides/);
});

test('export formats follow the file name and the bytes are sniffed', () => {
  assert.equal(photoExportFormat('a/b.PNG').format, 'png');
  assert.equal(photoExportFormat('x.jpeg').format, 'jpeg');
  assert.equal(photoExportFormat('x.jpg').mime, 'image/jpeg');
  assert.equal(photoExportFormat('x.webp').format, 'webp');
  assert.ok(photoExportFormat('x.gif').error);
  assert.ok(photoExportFormat('noext').error);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(20)]);
  assert.equal(sniffImage(png), 'png');
  assert.equal(sniffImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20)])), 'jpeg');
  assert.equal(sniffImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)])), 'webp');
  assert.equal(sniffImage(Buffer.from('hello world, not an image')), null);
});

test('labels count the steps', () => {
  assert.equal(photoLabel('photo_edit', { done: [{}, {}, {}] }), 'Edited (3 steps)');
  assert.equal(photoLabel('photo_edit', { done: [{}] }), 'Edited (1 step)');
  assert.equal(photoLabel('photo_edit', { error: 'x' }), 'Failed');
  assert.equal(photoLabel('photo_export', { saved: 'a.png' }), 'Saved Image a.png');
});

const makeContext = (overrides = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-photo-'));
  const workspace = {
    root,
    async target(relative, allowMissing = false) {
      const target = path.resolve(root, relative);
      if (path.relative(root, target).startsWith('..')) throw new Error('outside');
      if (!fs.existsSync(path.dirname(target))) { const e = new Error('missing'); e.code = 'ENOENT'; throw e; }
      let stat = null;
      try { stat = fs.statSync(target); } catch (error) { if (!allowMissing) throw error; }
      return { target, stat };
    },
    mutate: (work) => Promise.resolve().then(work),
  };
  const calls = [];
  const reports = [];
  const context = { mode: 'chat', turnId: 't1', workspace, getWorkspace: () => workspace, signal: new AbortController().signal, report: (e) => reports.push(e), approve: async () => true,
    photoAllowed: true, tabsUi: { photo: async (payload) => { calls.push(payload); return overrides.answer ? overrides.answer(payload) : { done: [{}, {}] }; } }, ...overrides.context };
  return { root, context, calls, reports };
};

test('photo_edit goes to the window with the action and turn id, and reports the steps', async () => {
  const { context, calls, reports } = makeContext();
  const result = await runTool({ function: { name: 'photo_edit', arguments: { steps: [{ op: 'flatten' }] } } }, context);
  assert.equal(result.done.length, 2);
  assert.equal(calls[0].action, 'edit');
  assert.equal(calls[0].turnId, 't1');
  assert.match(reports[0].label, /Using Photo Editor · Edited \(2 steps\)/);
});

test('only photo_export needs a mode that may change files; editing the open picture works in every mode', async () => {
  const { context } = makeContext({ context: { mode: 'ask' } });
  assert.doesNotMatch(String((await runTool({ function: { name: 'photo_edit', arguments: { steps: [] } } }, context)).error ?? ''), /Chat, Review or Auto/);
  assert.match((await runTool({ function: { name: 'photo_export', arguments: { path: 'a.png' } } }, context)).error, /Chat, Review or Auto/);
  assert.equal((await runTool({ function: { name: 'photo_read', arguments: {} } }, context)).done.length, 2);
  assert.equal((await runTool({ function: { name: 'photo_look', arguments: {} } }, context)).done.length, 2);
});

test('photo_export writes the picture the window returns inside the workspace, after approval', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
  const asked = [];
  const { root, context, calls } = makeContext({ answer: () => ({ data: png.toString('base64'), mime: 'image/png', width: 10, height: 20 }), context: { commandMode: 'review' } });
  context.approve = async (request) => { asked.push(request); return true; };
  const result = await runTool({ function: { name: 'photo_export', arguments: { path: 'out/poster.png', quality: 0.8 } } }, context);
  assert.equal(result.saved, 'out/poster.png');
  assert.equal(result.width, 10);
  assert.equal(calls[0].action, 'export_data');
  assert.equal(calls[0].format, 'png');
  assert.equal(calls[0].quality, 0.8);
  assert.equal(asked.length, 1);
  assert.deepEqual(fs.readFileSync(path.join(root, 'out', 'poster.png')), png);
});

test('photo_export refuses other file types, a denied save, and bytes that do not match the format', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
  const { root, context } = makeContext({ answer: () => ({ data: png.toString('base64'), mime: 'image/png' }), context: { commandMode: 'review' } });
  assert.match((await runTool({ function: { name: 'photo_export', arguments: { path: 'a.gif' } } }, context)).error, /\.png/);
  context.approve = async () => false;
  assert.equal((await runTool({ function: { name: 'photo_export', arguments: { path: 'a.png' } } }, context)).denied, true);
  assert.ok(!fs.existsSync(path.join(root, 'a.png')));
  context.approve = async () => true;
  const bad = await runTool({ function: { name: 'photo_export', arguments: { path: 'a.webp' } } }, context);
  assert.match(bad.error, /WEBP/);
  assert.ok(!fs.existsSync(path.join(root, 'a.webp')));
});

test('photo_export passes through an error of the window and writes nothing', async () => {
  const { root, context } = makeContext({ answer: () => ({ error: 'The document is empty: nothing to save.' }) });
  const result = await runTool({ function: { name: 'photo_export', arguments: { path: 'a.png' } } }, context);
  assert.match(result.error, /empty/);
  assert.ok(!fs.existsSync(path.join(root, 'a.png')));
});

test('the Photo Editor is only for a picture the user asked to edit', async () => {
  for (const text of ['zrób mi plakat na koncert', 'usuń tło z tego zdjęcia', 'popraw to zdjęcie', 'dodaj napis na obrazku', 'open the photo editor']) assert.ok(photoRequested([text]), text);
  for (const text of ['zrob mi to do wydruku 3d', 'wyrenderuj podglądy i przekaż pliki', 'napraw błąd w kodzie', 'pokaż render']) assert.ok(!photoRequested([text]), text);
  const without = toolsFor('auto', { design3d: true }).map((t) => t.function.name);
  assert.ok(without.includes('view_image') && !without.includes('photo_edit'));
  const { context, calls } = makeContext({ context: { photoAllowed: false } });
  const refused = await runTool({ function: { name: 'photo_edit', arguments: { steps: [{ op: 'open_image', path: 'preview.png' }] } } }, context);
  assert.match(refused.error, /view_image/);
  assert.equal(calls.length, 0);
});
