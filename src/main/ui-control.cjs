// The AI's hands on Relay's own window: the main process asks the page to open or close a panel and waits for the answer.
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { panels } = require('./ui-tools.cjs');

function attachUi(contents, pagePath) {
  const pageUrl = pathToFileURL(pagePath).href;
  const pending = new Map();
  contents.ipc.on('ui:response', (event, id, result) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) return;
    pending.get(id)?.(result && typeof result === 'object' ? result : { error: 'The window returned nothing.' });
  });
  const failAll = () => { for (const finish of [...pending.values()]) finish({ error: 'The window is no longer available.' }); };
  contents.once('destroyed', failAll);
  contents.on('render-process-gone', failAll);

  function ask(payload, { signal, timeout = 8000 } = {}) {
    if (signal?.aborted || contents.isDestroyed()) return Promise.resolve({ error: 'The window is no longer available.' });
    const id = randomUUID();
    return new Promise((resolve) => {
      const finish = (result) => { pending.delete(id); clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(result); };
      const abort = () => finish({ error: 'Stopped.' });
      const timer = setTimeout(() => finish({ error: 'The window did not answer.' }), timeout);
      pending.set(id, finish);
      signal?.addEventListener('abort', abort, { once: true });
      try { contents.send('ui:request', id, payload); } catch { finish({ error: 'The window is no longer available.' }); }
    });
  }

  function panel(name, action, { turnId, signal } = {}) {
    if (!panels.includes(name) || !['open', 'close'].includes(action)) return Promise.resolve({ error: 'Choose a panel (browser, whiteboard, terminal, vm, editor or design3d) and open or close.' });
    return ask({ panel: name, action, turnId: typeof turnId === 'string' ? turnId : undefined }, { signal });
  }

  // The tabs open in the window: { action: 'list' } or { action: 'select', tab: 'Browser 2' }.
  function tabs(request = {}, { signal, timeout } = {}) {
    const action = ['select', 'prepare', 'reveal'].includes(request.action) ? request.action : 'list';
    if (action === 'select' && !String(request.tab ?? '').trim()) return Promise.resolve({ error: 'Say which tab (its name, as in the list).' });
    const payload = action === 'reveal' ? { turnId: request.turnId, tabs: { action } } : action === 'prepare'
      ? { turnId: request.turnId, tabs: { action, kind: request.kind } }
      : { tabs: { action, tab: action === 'select' ? String(request.tab).slice(0, 120) : undefined } };
    return ask(payload, { signal, timeout: timeout ?? (action === 'select' ? 12000 : 3000) });
  }
  // The spreadsheets: a request for the window's spreadsheet code (see office-api.js).
  function office(request = {}, { signal, timeout = 40000 } = {}) {
    return ask({ office: request }, { signal, timeout });
  }
  // The 3D Design viewer: build, patch, read or inspect the 3D scene in the window (see design3d-studio.js).
  function design3d(request = {}, { signal, timeout = 40000 } = {}) {
    return ask({ design3d: request }, { signal, timeout });
  }
  // The Photo Editor: read, edit, look at or export the picture in the window (see photo-ops.js).
  function photo(request = {}, { signal, timeout = 120000 } = {}) {
    return ask({ photo: request }, { signal, timeout });
  }
  // A picture of a part of the window (page pixels).
  async function picture(rect = {}) {
    const box = Object.fromEntries(['x', 'y', 'width', 'height'].map((key) => [key, Math.max(0, Math.round(Number(rect[key]) || 0))]));
    if (box.width < 8 || box.height < 8 || contents.isDestroyed()) return { error: 'The document is not on screen.' };
    // A hidden window does not draw, and then the picture would never come.
    let image = await Promise.race([contents.capturePage(box, { stayHidden: true }), new Promise((resolve) => setTimeout(() => resolve(null), 6000))]);
    if (!image) return { error: 'The window is hidden, so there is no picture. Check the content by reading it instead.' };
    if (image.isEmpty()) return { error: 'The window is hidden or minimised, so there is no picture.' };
    if (image.getSize().width > 1100) image = image.resize({ width: 1100 });
    return { image: image.toJPEG(72).toString('base64'), image_mime: 'image/jpeg' };
  }
  return { panel, tabs, office, design3d, photo, picture };
}

module.exports = { attachUi };
