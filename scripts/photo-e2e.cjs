// End-to-end check of the Photo Editor's AI tools in a real (separate, empty-profile) Relay window: runs the multi-step
// edits an AI would send through window.relayPhoto.runTool and checks the result pixel by pixel. Image generation is
// replaced by a local stand-in, so nothing leaves the computer.
//   node scripts/run-photo-e2e.cjs   (starts Electron with this file as RELAY_SHOTS)
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const out = process.env.PHOTO_E2E_OUT || path.join(require('node:os').tmpdir(), 'relay-photo-e2e');
fs.mkdirSync(out, { recursive: true });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let win;

const run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true);
const tool = (request) => run((request) => window.relayPhoto.runTool(request), request);

// Colour at (x, y) of the visible picture (or of a region/layer look), read from the JPEG the tool returns.
async function pixels(lookRequest, points) {
  const look = await tool({ action: 'look', guides: false, ...lookRequest });
  if (look.error) throw new Error('look failed: ' + look.error);
  return run(async (image, mime, points) => {
    const img = new Image();
    img.src = `data:${mime};base64,${image}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return { width: img.width, height: img.height, colours: points.map(([x, y]) => [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data]) };
  }, look.image, look.image_mime, points);
}
const near = (actual, expected, tolerance = 40) => expected.every((value, i) => Math.abs(actual[i] - value) <= tolerance);

async function check(name, body) {
  const started = Date.now();
  try {
    await body();
    results.push({ name, ok: true, ms: Date.now() - started });
  } catch (error) {
    results.push({ name, ok: false, error: String(error?.message ?? error).slice(0, 400) });
  }
  try { fs.writeFileSync(path.join(out, name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png'), (await win.webContents.capturePage()).toPNG()); } catch { /* picture is optional */ }
}
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const edit = async (steps, extra = {}) => tool({ action: 'edit', steps, ...extra });
const ok = (result, label) => { expect(result && !result.error, `${label}: ${result?.error ?? 'no result'}`); return result; };
const layerNamed = (state, name) => (state.layers ?? state.read?.layers ?? []).find((layer) => layer.name === name);

async function scenarios() {
  await check('open editor', async () => {
    const state = ok(await tool({ action: 'read' }), 'read');
    expect(Number.isFinite(state.width) && Number.isFinite(state.height), 'read has no canvas size');
  });

  await check('poster in one batch', async () => {
    const result = ok(await edit([
      { op: 'new_document', width: 800, height: 600, background: '#102030' },
      { op: 'shape', kind: 'rect', x: 100, y: 100, width: 200, height: 150, fill: '#ff0000', name: 'Red box' },
      { op: 'shape', kind: 'ellipse', x: 500, y: 300, width: 200, height: 200, fill: '#00ff00', name: 'Green dot' },
      { op: 'text', text: 'HELLO', x: 400, y: 40, size: 64, color: '#ffffff', align: 'center', weight: 'bold', name: 'Title' },
    ]), 'poster');
    const state = ok(await tool({ action: 'read' }), 'read');
    expect(state.width === 800 && state.height === 600, `canvas is ${state.width}x${state.height}, wanted 800x600`);
    for (const name of ['Red box', 'Green dot', 'Title']) expect(layerNamed(state, name), `layer "${name}" missing; layers: ${state.layers.map((l) => l.name).join(', ')}`);
    expect(result.done?.length === 4, 'done should list 4 steps');
    const { width } = await pixels({}, [[0, 0]]);
    const scale = width / 800;
    const scaled = await pixels({}, [[200 * scale, 175 * scale], [600 * scale, 400 * scale], [20 * scale, 580 * scale]]);
    expect(near(scaled.colours[0], [255, 0, 0]), `red box pixel is ${scaled.colours[0]}`);
    expect(near(scaled.colours[1], [0, 255, 0]), `green dot pixel is ${scaled.colours[1]}`);
    expect(near(scaled.colours[2], [16, 32, 48]), `background pixel is ${scaled.colours[2]}`);
  });

  await check('centred text really is centred', async () => {
    const state = ok(await tool({ action: 'read' }), 'read');
    const title = layerNamed(state, 'Title');
    expect(title, 'no Title layer');
    const middle = title.x + title.width / 2;
    expect(Math.abs(middle - 400) <= 6, `Title centre is at x=${middle}, wanted 400`);
  });

  await check('move, opacity, blend, rename', async () => {
    ok(await edit([
      { op: 'update_layer', layer: 'Red box', x: 0, y: 0, opacity: 50, name: 'Faded box' },
      { op: 'update_layer', layer: 'Green dot', blend: 'multiply' },
    ]), 'update');
    const state = ok(await tool({ action: 'read' }), 'read');
    const box = layerNamed(state, 'Faded box');
    expect(box && box.x === 0 && box.y === 0 && box.opacity === 50, `Faded box is ${JSON.stringify(box)}`);
    expect(layerNamed(state, 'Green dot')?.blend === 'multiply', 'blend not applied');
  });

  await check('order: move to top / bottom', async () => {
    ok(await edit([{ op: 'move_layer', layer: 'Faded box', to: 'top' }]), 'move top');
    let state = ok(await tool({ action: 'read' }), 'read');
    expect(state.layers.at(-1).name === 'Faded box', `top layer is ${state.layers.at(-1).name}`);
    ok(await edit([{ op: 'move_layer', layer: 'Faded box', to: 'bottom' }]), 'move bottom');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(state.layers[0].name === 'Faded box', `bottom layer is ${state.layers[0].name}`);
  });

  await check('adjust on a named layer', async () => {
    ok(await edit([
      { op: 'new_document', width: 200, height: 200, background: '#808080' },
      { op: 'add_layer', name: 'Grey', fill: '#808080' },
      { op: 'adjust', layer: 'Grey', brightness: 150 },
    ]), 'adjust');
    const { colours } = await pixels({}, [[100, 100]]);
    expect(colours[0][0] > 150, `brightened grey is ${colours[0]}`);
  });

  await check('crop, resize, rotate, flip', async () => {
    ok(await edit([
      { op: 'new_document', width: 400, height: 200, background: '#000000' },
      { op: 'fill_area', layer: 'Background', x: 0, y: 0, width: 100, height: 200, color: '#ff0000' },
    ]), 'setup');
    let state = ok(await tool({ action: 'read' }), 'read');
    const background = state.layers[0];
    ok(await edit([{ op: 'flip', direction: 'horizontal' }]), 'flip');
    let { colours } = await pixels({}, [[390, 100], [10, 100]]);
    expect(near(colours[0], [255, 0, 0]) && near(colours[1], [0, 0, 0]), `after flip: right ${colours[0]}, left ${colours[1]}`);
    ok(await edit([{ op: 'rotate', degrees: 90 }]), 'rotate');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(state.width === 200 && state.height === 400, `after rotate canvas is ${state.width}x${state.height}`);
    ok(await edit([{ op: 'resize_image', width: 100, height: 200 }]), 'resize');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(state.width === 100 && state.height === 200, `after resize canvas is ${state.width}x${state.height}`);
    ok(await edit([{ op: 'crop', x: 0, y: 0, width: 100, height: 100 }]), 'crop');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(state.width === 100 && state.height === 100, `after crop canvas is ${state.width}x${state.height}`);
    void background;
  });

  await check('gradient, duplicate, merge, flatten', async () => {
    ok(await edit([
      { op: 'new_document', width: 300, height: 100, background: '#ffffff' },
      { op: 'gradient', x1: 0, y1: 0, x2: 300, y2: 0, stops: [['#000000', 0], ['#ffffff', 1]] },
    ]), 'gradient');
    const { colours } = await pixels({}, [[5, 50], [295, 50]]);
    expect(colours[0][0] < 40 && colours[1][0] > 215, `gradient ends are ${colours[0]} and ${colours[1]}`);
    let state = ok(await tool({ action: 'read' }), 'read');
    const top = state.layers.at(-1);
    ok(await edit([{ op: 'duplicate_layer', layer: top.id, name: 'Copy' }]), 'duplicate');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(layerNamed(state, 'Copy'), 'no Copy layer');
    const before = state.layers.length;
    ok(await edit([{ op: 'merge_down', layer: 'Copy' }]), 'merge');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(state.layers.length === before - 1, `merge left ${state.layers.length} layers (was ${before})`);
    ok(await edit([{ op: 'flatten' }]), 'flatten');
    state = ok(await tool({ action: 'read' }), 'read');
    expect(state.layers.length === 1, `flatten left ${state.layers.length} layers`);
  });

  await check('errors are precise and stop the batch', async () => {
    ok(await edit([{ op: 'new_document', width: 100, height: 100, background: '#000000' }]), 'setup');
    const result = await edit([
      { op: 'add_layer', name: 'One' },
      { op: 'update_layer', layer: 'Nope', opacity: 10 },
      { op: 'add_layer', name: 'Never' },
    ]);
    expect(result.error, 'an unknown layer must fail');
    expect(result.failed_step === 2, `failed_step is ${result.failed_step}`);
    expect(/One/.test(result.error) || /Background/.test(result.error), `the error should list the layers: ${result.error}`);
    const state = ok(await tool({ action: 'read' }), 'read');
    expect(layerNamed(state, 'One') && !layerNamed(state, 'Never'), 'steps before the failure stay, steps after it do not run');
    const bad = await edit([{ op: 'explode' }]);
    expect(bad.error && /explode/.test(bad.error), `unknown op error: ${bad.error}`);
    const badNumber = await edit([{ op: 'update_layer', layer: 'One', opacity: 'lots' }]);
    expect(badNumber.error && /opacity/i.test(badNumber.error), `bad number error: ${badNumber.error}`);
  });

  await check('undo reverts a batch', async () => {
    ok(await edit([{ op: 'new_document', width: 100, height: 100, background: '#000000' }]), 'setup');
    const before = ok(await tool({ action: 'read' }), 'read').layers.length;
    ok(await edit([{ op: 'add_layer', name: 'A' }, { op: 'add_layer', name: 'B' }]), 'two layers');
    ok(await edit([{ op: 'undo' }]), 'undo');
    const after = ok(await tool({ action: 'read' }), 'read').layers.length;
    expect(after === before, `after undo there are ${after} layers, wanted ${before} (one batch = one undo step)`);
  });

  await check('ai_edit on a region comes back in place', async () => {
    ok(await edit([{ op: 'new_document', width: 400, height: 300, background: '#000000' }]), 'setup');
    const result = ok(await edit([{ op: 'ai_edit', prompt: 'make it blue', x: 100, y: 50, width: 200, height: 100 }]), 'ai_edit');
    const state = ok(await tool({ action: 'read' }), 'read');
    const layer = state.layers.at(-1);
    expect(layer.x === 100 && layer.y === 50 && layer.width === 200 && layer.height === 100, `AI layer is at ${JSON.stringify(layer)}`);
    const { colours } = await pixels({}, [[200, 100], [20, 20]]);
    expect(near(colours[0], [0, 0, 255]) && near(colours[1], [0, 0, 0]), `inside ${colours[0]}, outside ${colours[1]}`);
    void result;
  });

  await check('ai_generate fills the canvas', async () => {
    ok(await edit([{ op: 'new_document', width: 320, height: 200, background: '#000000' }, { op: 'ai_generate', prompt: 'blue sky', name: 'Sky' }]), 'generate');
    const state = ok(await tool({ action: 'read' }), 'read');
    const sky = layerNamed(state, 'Sky');
    expect(sky && sky.width === 320 && sky.height === 200, `Sky layer is ${JSON.stringify(sky)}`);
  });

  // The way the AI's tools reach the editor: the main process asks the window over ui:request and waits for ui:response.
  await check('main process round trip (ui:request)', async () => {
    const id = 'e2e-' + Date.now();
    const answer = new Promise((resolve) => {
      const listener = (_event, replyId, result) => { if (replyId === id) { win.webContents.ipc.removeListener('ui:response', listener); resolve(result); } };
      win.webContents.ipc.on('ui:response', listener);
      setTimeout(() => resolve({ error: 'no answer in 20 s' }), 20000);
    });
    win.webContents.send('ui:request', id, { photo: { action: 'edit', steps: [{ op: 'new_document', width: 120, height: 80, background: '#336699' }] } });
    const result = await answer;
    expect(result && !result.error, 'edit over IPC: ' + (result?.error ?? 'nothing'));
    const state = ok(await tool({ action: 'read' }), 'read');
    expect(state.width === 120 && state.height === 80, 'IPC edit did not reach the editor: ' + state.width + 'x' + state.height);
  });

  await check('export data', async () => {
    const data = await tool({ action: 'export_data' });
    expect(data && !data.error && typeof data.data === 'string' && data.data.length > 100, `export_data: ${data?.error ?? 'empty'}`);
  });
}

app.whenReady().then(async () => {
  try {
    for (let tries = 0; tries < 60 && !win; tries++) { await delay(500); win = BrowserWindow.getAllWindows().find((item) => !item.isDestroyed()); }
    if (!win) throw new Error('no window');
    win.webContents.on('console-message', (event, ...rest) => { const level = event?.level ?? rest[0]; const message = String(event?.message ?? rest[1] ?? ''); if (level === 'error' || level === 3) console.log('[page error]', message.slice(0, 300)); });
    win.show();
    await delay(4000);
    await run(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Get started')?.click(); });
    await delay(1500);
    await run(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skip for now')?.click(); });
    await delay(1500);
    // Local stand-in for image generation: a solid blue picture of the requested shape, answered by the main process
    // in place of the real handler (the page's relayAI object cannot be changed).
    const { nativeImage } = require('electron');
    win.webContents.ipc.removeHandler('images:list');
    win.webContents.ipc.handle('images:list', async () => [{ id: 'gemini:stand-in', name: 'Stand-in', detail: 'Local test picture', transparent: false }]);
    win.webContents.ipc.removeHandler('ai:imageRetry');
    win.webContents.ipc.handle('ai:imageRetry', async (_event, { aspect } = {}) => {
      const [w, h] = aspect === 'landscape' ? [768, 512] : aspect === 'portrait' ? [512, 768] : [512, 512];
      const bitmap = Buffer.alloc(w * h * 4);
      for (let at = 0; at < bitmap.length; at += 4) { bitmap[at] = 255; bitmap[at + 3] = 255; } // BGRA: blue
      return { image: { mime: 'image/png', data: nativeImage.createFromBitmap(bitmap, { width: w, height: h }).toPNG().toString('base64'), name: 'stand-in.png' } };
    });
    const ready = await run(() => Boolean(window.relayPhoto?.runTool && window.relayPhotoOps?.run));
    if (!ready) throw new Error('window.relayPhoto / window.relayPhotoOps are not loaded');
    await scenarios();
  } catch (error) {
    results.push({ name: 'harness', ok: false, error: String(error?.message ?? error) });
  }
  const failed = results.filter((item) => !item.ok);
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  for (const item of results) console.log(item.ok ? 'PASS' : 'FAIL', item.name, item.ok ? '' : '- ' + item.error);
  console.log(`${results.length - failed.length}/${results.length} passed; pictures in ${out}`);
  app.exit(failed.length ? 1 : 0);
});
