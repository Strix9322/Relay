'use strict';
// Relay Photo Editor: miniPaint (vendor/photo-editor) in an iframe, one per tab. Its look comes from photo-theme.js. The
// document of each tab is kept in IndexedDB and comes back when the tab is opened again. The AI works in the editor from the
// chat: its photo tools reach it through window.relayPhoto.runTool and make pictures with the generate helper below. A
// right-click on the canvas offers the AI actions (ask the chat, or edit / generate a region, remove the background).

(() => {
  const panel = document.getElementById('photo-panel');
  const toggle = document.getElementById('toggle-photo');
  if (!panel || !toggle) return;

  // ----- Small helpers -----
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  };
  const icon = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });
  const toast = (text, kind = 'info') => window.showToast?.(text, { key: 'photo', kind, duration: 5000 });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const editorUrl = '../../vendor/photo-editor/index.html';

  // ----- The saved documents (IndexedDB) and the small index of them -----
  const dbStore = (() => {
    let opened;
    const open = () => opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('relay-photo', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('docs');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const run = async (mode, work) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const request = work(db.transaction('docs', mode).objectStore('docs'));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    };
    return {
      get: (id) => run('readonly', (store) => store.get(id)),
      put: (id, value) => run('readwrite', (store) => store.put(value, id)),
      del: (id) => run('readwrite', (store) => store.delete(id)),
    };
  })();
  const indexKey = 'relay.photo.index.v1';
  function readSessionIndex() {
    try { const list = JSON.parse(localStorage.getItem(indexKey) || '[]'); return Array.isArray(list) ? list : []; }
    catch { return []; }
  }
  function writeSessionIndex(list) {
    try { localStorage.setItem(indexKey, JSON.stringify(list.slice(0, 120))); } catch { /* optional */ }
  }
  function upsertSessionIndex(s) {
    const list = readSessionIndex().filter((entry) => entry?.id && entry.id !== s.id);
    list.unshift({ id: s.id, title: titleOf(s), project: document.getElementById('workspace-root')?.dataset?.project || '', updatedAt: Date.now() });
    writeSessionIndex(list);
    window.dispatchEvent(new CustomEvent('relay:sessions-changed'));
  }

  // ----- The editor inside the iframe -----
  const layersOf = (win) => win.AppConfig?.layers ?? [];
  const isEmpty = (win) => layersOf(win).every((layer) => layer.type == null);
  const titleOf = (s) => s.tab?.name || layersOf(s.win).find((layer) => layer.type === 'image')?.name || 'Photo Editor';
  // The undo history of the editor tells what changed. It holds at most 50 steps, so its length stops growing: the step
  // on top is what tells one state from the next.
  const stepIds = new WeakMap();
  let stepCount = 0;
  function signature(s) {
    const state = s.win.State;
    const top = state.action_history[state.action_history_index - 1];
    if (!top) return 'none:' + state.action_history_index;
    if (!stepIds.has(top)) stepIds.set(top, ++stepCount);
    return stepIds.get(top) + ':' + state.action_history_index;
  }
  const loadImage = (win, src) => new Promise((resolve, reject) => {
    const image = new win.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The picture could not be read.'));
    image.src = src;
  });
  const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const imageMimes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };

  // A picture as the whole document: the canvas takes its size (one undo step).
  async function openAsDocument(s, dataUrl, name) {
    const { win } = s;
    const actions = win.MiniPaintApp?.Actions;
    if (!actions) { win.FileOpen.file_open_data_url_handler(dataUrl); return; }
    const image = await loadImage(win, dataUrl);
    const layer = { name, type: 'image', link: image, width: image.naturalWidth, height: image.naturalHeight, width_original: image.naturalWidth, height_original: image.naturalHeight };
    await win.State.do_action(new actions.Bundle_action('open_image', 'Open Image', [
      new actions.Insert_layer_action(layer),
      new actions.Autoresize_canvas_action(image.naturalWidth, image.naturalHeight, null, true, true),
    ]));
    // The information panel shows the canvas size only when it is told.
    try { win.Layers.render?.(); win.MiniPaintApp?.GUI?.GUI_information?.show_size?.(); } catch { /* cosmetic */ }
  }

  // ----- Pictures from the image models -----
  let generators = [];
  let generatorsLoading = null;
  function pickDefaultGenerator(list) {
    const preferred = list.find((item) => item.id === 'codex' || item.id === 'antigravity' || /^(?:gemini:|openrouter:|openai:gpt-image)/.test(item.id));
    return (preferred ?? list[0])?.id ?? '';
  }
  function loadGenerators() {
    if (typeof aiService === 'undefined' || !aiService.imageGenerators) return Promise.resolve();
    generatorsLoading ??= Promise.resolve(aiService.imageGenerators())
      .then((list) => { generators = (Array.isArray(list) ? list : []).filter((item) => item?.id && !item.locked); })
      .catch(() => { generatorsLoading = null; });
    return generatorsLoading;
  }
  // One image from the first suitable model. Used by the AI's photo tools; `session` is the editor that waits for it.
  async function generate({ prompt, references = [], transparent = false, aspect = 'square', generator, session } = {}) {
    if (typeof aiService === 'undefined' || !aiService.retryImage) throw new Error('Image generation is not available.');
    await loadGenerators();
    const choice = generator || pickDefaultGenerator(generators);
    if (!choice) throw new Error('There is no image model to use. Sign in to one in Settings.');
    const id = crypto.randomUUID();
    session?.inflight.add(id);
    try {
      const result = await aiService.retryImage({ id, generator: choice, prompt, aspect, transparent: Boolean(transparent), references });
      if (result?.cancelled) throw new Error('The image request was stopped.');
      if (!result?.image?.data) throw new Error('The image model did not return a picture.');
      return { mime: result.image.mime || 'image/png', data: result.image.data, name: result.image.name };
    } catch (error) {
      throw new Error(errorText(error));
    } finally {
      session?.inflight.delete(id);
    }
  }

  // ----- The right-click menu of the canvas -----
  // The point of the click in canvas pixels (the editor may be zoomed or scrolled).
  function canvasPoint(s, event) {
    const canvas = s.win.document.getElementById('canvas_minipaint');
    const box = canvas.getBoundingClientRect();
    const world = s.win.Layers.get_world_coords(event.clientX - box.left, event.clientY - box.top);
    return { x: Math.round(world.x), y: Math.round(world.y) };
  }
  // The rectangle of the selection tool, cut to the canvas, or null when nothing is selected.
  function selectionRect(win) {
    const picked = win.MiniPaintApp?.GUI?.GUI_tools?.tools_modules?.selection?.object?.selection;
    if (!picked || !picked.width || !picked.height || picked.x == null || picked.y == null) return null;
    const { width: W, height: H } = win.Layers.get_dimensions();
    const x1 = Math.max(0, Math.min(picked.x, picked.x + picked.width)), x2 = Math.min(W, Math.max(picked.x, picked.x + picked.width));
    const y1 = Math.max(0, Math.min(picked.y, picked.y + picked.height)), y2 = Math.min(H, Math.max(picked.y, picked.y + picked.height));
    if (x2 - x1 < 2 || y2 - y1 < 2) return null;
    return { x: Math.round(x1), y: Math.round(y1), width: Math.round(x2 - x1), height: Math.round(y2 - y1) };
  }
  // The selection, else a square of 512 pixels around the point, moved to lie inside the canvas.
  function regionAt(win, point) {
    const picked = selectionRect(win);
    if (picked) return picked;
    const { width: W, height: H } = win.Layers.get_dimensions();
    const width = Math.min(512, W), height = Math.min(512, H);
    return { x: Math.round(Math.max(0, Math.min(point.x - width / 2, W - width))), y: Math.round(Math.max(0, Math.min(point.y - height / 2, H - height))), width, height };
  }
  const selectedLayer = (win) => {
    const layer = win.AppConfig?.layer;
    return layer && layer.type != null ? layer : null;
  };

  // A small prompt next to the click: resolves to the text, or null when it is closed without sending.
  let closeAsk = () => {};
  function askPrompt({ title, placeholder, x, y }) {
    closeAsk();
    return new Promise((resolve) => {
      const input = el('input', { class: 'photo-ask-input', type: 'text', placeholder, 'aria-label': title, spellcheck: 'false', autocomplete: 'off' });
      const send = el('button', { type: 'submit', class: 'photo-ask-send', title: 'Send', 'aria-label': 'Send' }, icon('paper-plane-right'));
      const box = el('form', { class: 'photo-ask', popover: 'manual' }, el('div', { class: 'photo-ask-title' }, title), el('div', { class: 'photo-ask-row' }, input, send));
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        document.removeEventListener('pointerdown', outside, true);
        closeAsk = () => {};
        try { box.hidePopover(); } catch { /* already closed */ }
        box.remove();
        resolve(value);
      };
      const outside = (event) => { if (!box.contains(event.target)) finish(null); };
      closeAsk = () => finish(null);
      box.addEventListener('submit', (event) => { event.preventDefault(); const text = input.value.trim(); if (text) finish(text); });
      box.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); finish(null); } });
      document.body.append(box);
      box.showPopover();
      const size = box.getBoundingClientRect();
      box.style.left = Math.max(8, Math.min(x, window.innerWidth - size.width - 8)) + 'px';
      box.style.top = Math.max(8, Math.min(y, window.innerHeight - size.height - 8)) + 'px';
      input.focus();
      document.addEventListener('pointerdown', outside, true);
    });
  }

  // "Ask AI": the question goes to the chat beside this editor, with what the model needs to find the place.
  async function askChat(s, text, point) {
    const tabs = window.relayTabs;
    if (!tabs?.model || typeof window.relayChatSend !== 'function') { toast('A chat is needed: open one beside the Photo Editor.'); return; }
    const hasChat = () => tabs.model.membersOf(s.tab).some((entry) => tabs.model.isMain(entry));
    if (!hasChat()) { tabs.toggleAttach('photo', s.id); await wait(400); }
    if (!hasChat()) { toast('A chat is needed: open one beside the Photo Editor.'); return; }
    const layer = selectedLayer(s.win);
    const picked = selectionRect(s.win);
    const hidden = 'The user is working in the Photo Editor beside this chat and asks this about the picture. Use the photo_* tools (photo_read first, then photo_edit / photo_look) to do it precisely; canvas point of the right-click: ' + point.x + ',' + point.y
      + '; selected layer: ' + (layer ? layer.id + ' ' + layer.name : 'none') + (picked ? '; selection rectangle: x ' + picked.x + ', y ' + picked.y + ', ' + picked.width + ' x ' + picked.height : '') + '.';
    if (!window.relayChatSend(text, hidden)) toast('The chat cannot take the message right now: choose a model, or wait for the current answer to finish.');
  }

  // The quick actions run the same photo operations the AI uses, in the background: the editor stays usable.
  async function runQuick(s, label, step) {
    if (!window.relayPhotoOps?.run) { toast('Photo tools are not loaded.', 'error'); return; }
    window.showToast?.(label + '…', { key: 'photo-progress', kind: 'info', duration: 600000 });
    try {
      const result = await window.relayPhotoOps.run(s.win, { steps: [step] }, { generate: (options) => generate({ ...options, session: s }), readWorkspaceImage });
      window.dismissToast?.('photo-progress');
      if (result?.error) toast(errorText(result.error), 'error');
      else toast(label + ': done. The result is on a new layer (Ctrl+Z undoes it).');
    } catch (error) {
      window.dismissToast?.('photo-progress');
      toast(errorText(error), 'error');
    }
  }

  function canvasMenu(s, event) {
    const frame = s.iframe.getBoundingClientRect();
    const x = frame.left + event.clientX, y = frame.top + event.clientY;
    const point = canvasPoint(s, event);
    const layer = selectedLayer(s.win);
    const imageLayer = layer?.type === 'image';
    const ask = async (title, placeholder) => askPrompt({ title, placeholder, x, y });
    const items = [
      { label: 'Ask AI…', icon: 'sparkle', run: async () => { const text = await ask('Ask AI about the picture', 'What should be done?'); if (text) await askChat(s, text, point); } },
      { label: 'AI edit here…', icon: 'magic-wand', run: async () => {
        const text = await ask('AI edit' + (selectionRect(s.win) ? ' in the selection' : ' around this point'), 'What should change here?');
        if (text) await runQuick(s, 'AI edit', { op: 'ai_edit', prompt: text, layer: 'visible', ...regionAt(s.win, point), result: 'new_layer' });
      } },
      { label: 'Generate here…', icon: 'image', run: async () => {
        const text = await ask('Generate a picture here', 'Describe the picture');
        if (text) await runQuick(s, 'Generate', { op: 'ai_generate', prompt: text, ...regionAt(s.win, point) });
      } },
      { label: 'Remove background', icon: 'scissors', disabled: !imageLayer, run: () => runQuick(s, 'Remove background', { op: 'remove_background', layer: layer.id }) },
      '-',
      { label: 'Edit selected layer with AI…', icon: 'paint-brush', disabled: !imageLayer, run: async () => {
        const text = await ask('Edit "' + layer.name + '" with AI', 'What should change?');
        if (text) await runQuick(s, 'AI edit', { op: 'ai_edit', prompt: text, layer: layer.id, result: 'new_layer' });
      } },
    ];
    window.openRelayContextMenu?.(items, x, y);
  }
  function installMenu(s) {
    const doc = s.win.document;
    doc.addEventListener('contextmenu', (event) => {
      if (!(event.target instanceof s.win.Element) || !event.target.closest('#main_wrapper')) return;
      event.preventDefault();
      try { canvasMenu(s, event); } catch (error) { toast(errorText(error), 'error'); }
    }, true);
    // A click inside the editor never reaches this page, so it is passed on to close Relay's open menus.
    doc.addEventListener('mousedown', () => document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true);
  }

  // ----- Sessions: one editor per tab -----
  const sessions = new Map();
  let current = null; // the session that was last on screen
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  const visible = () => isOpen() && !panel.hidden;
  let visibleWaiters = [];
  const whenVisible = () => (visible() ? Promise.resolve() : new Promise((resolve) => visibleWaiters.push(resolve)));
  const tellResize = () => { try { current?.win?.dispatchEvent(new Event('resize')); } catch { /* not ready */ } };

  let stage = null;
  let resizeFrame = 0;
  function mount() {
    if (stage) return;
    stage = el('div', { class: 'photo-stage' });
    panel.append(stage);
    // The editor lays itself out from its window size, so it is told whenever the room for it changes.
    new ResizeObserver(() => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(tellResize); }).observe(stage);
  }

  function startSession(id, tab) {
    const iframe = el('iframe', { class: 'photo-frame', title: 'Photo Editor', allow: 'clipboard-read; clipboard-write' });
    const host = el('div', { class: 'photo-host', 'data-state': 'loading', hidden: true }, iframe);
    stage.append(host);
    const s = { id, tab, host, iframe, win: null, savedSig: '', saving: false, inflight: new Set(), missing: 0, ready: null };
    s.ready = (async () => {
      // The editor measures its window to size the canvas, so it starts only when the panel is on screen.
      await whenVisible();
      await new Promise((resolve) => { iframe.addEventListener('load', resolve, { once: true }); iframe.src = editorUrl; });
      let win = null;
      for (let tries = 0; tries < 100; tries++) {
        try {
          const candidate = iframe.contentWindow;
          if (candidate?.AppConfig?.WIDTH && candidate.AppConfig.layers?.length && candidate.Layers && candidate.State && candidate.FileOpen && candidate.FileSave) { win = candidate; break; }
        } catch (error) { throw new Error('The Photo Editor could not be reached (' + errorText(error) + ').'); }
        await wait(100);
      }
      if (!win) throw new Error('The Photo Editor did not start.');
      s.win = win;
      installMenu(s);
      const saved = await dbStore.get(id).catch(() => null);
      if (saved?.json) {
        try { await win.FileOpen.load_json(saved.json, false); }
        catch { toast('The saved picture could not be restored.', 'error'); }
      }
      s.savedSig = signature(s);
      host.removeAttribute('data-state');
      return s;
    })();
    s.ready.catch((error) => { host.dataset.state = 'failed'; toast(errorText(error), 'error'); });
    sessions.set(id, s);
    return s;
  }

  // Keeps the document of a session in IndexedDB when it changed since it was last kept.
  async function keep(s) {
    if (!s?.win || s.saving) return;
    try {
      if (s.win.closed) return;
      const sig = signature(s);
      if (sig === s.savedSig) return;
      s.saving = true;
      if (isEmpty(s.win)) { await dbStore.del(s.id).catch(() => {}); s.savedSig = sig; return; }
      const json = s.win.FileSave.export_as_json();
      await dbStore.put(s.id, { json, updatedAt: Date.now() });
      s.savedSig = sig;
      upsertSessionIndex(s);
    } catch { /* kept again on the next round */ } finally { s.saving = false; }
  }

  async function show(tab) {
    if (!tab) return;
    const id = tab.designId || (tab.designId = crypto.randomUUID());
    mount();
    if (current && current.id !== id) { void keep(current); current.host.hidden = true; }
    const s = sessions.get(id) ?? startSession(id, tab);
    s.tab = tab;
    current = s;
    s.host.hidden = false;
    s.ready.then(tellResize).catch(() => {});
  }
  function setOpen(on) {
    if (on === isOpen()) return;
    toggle.setAttribute('aria-expanded', String(on));
    panel.hidden = !on;
    if (on) {
      const waiting = visibleWaiters;
      visibleWaiters = [];
      for (const resolve of waiting) resolve();
      requestAnimationFrame(tellResize);
    } else void keep(current);
  }
  toggle.addEventListener('click', () => setOpen(!isOpen()));

  // Every few seconds: keep what changed, and let go of the editors of tabs that were closed (their document stays saved).
  setInterval(() => {
    if (visible()) void keep(current);
    if (!window.relayTabs?.model) return;
    const open = new Set(window.relayTabs.model.tabs.filter((tab) => tab.kind === 'photo').map((tab) => tab.designId));
    for (const [id, s] of sessions) {
      if (open.has(id) || (s === current && visible())) { s.missing = 0; continue; }
      if (++s.missing < 3 || s.inflight.size) continue;
      void keep(s).then(() => {
        if (open.has(id) || s.inflight.size) return;
        s.host.remove();
        sessions.delete(id);
        if (current === s) current = null;
      });
    }
  }, 3000);
  const keepAll = () => { for (const s of sessions.values()) void keep(s); };
  window.addEventListener('pagehide', keepAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keepAll(); });

  // ----- What the rest of the app uses -----
  // Brings a Photo Editor tab on screen beside the conversation (a new one when asked, or when there is none) and waits until
  // its editor is ready.
  async function ensureOpen({ newTab = false } = {}) {
    const tabs = window.relayTabs;
    if (!tabs?.model) throw new Error('Tabs are not available.');
    mount();
    const photoTabs = tabs.model.tabs.filter((entry) => entry.kind === 'photo');
    let tab = newTab ? null : photoTabs.find((entry) => entry.designId === current?.id) ?? photoTabs.at(-1) ?? null;
    const onScreen = Boolean(tab && current?.id === tab.designId && visible() && !current.host.hidden);
    if (!tab) tab = tabs.model.add('photo', { designId: crypto.randomUUID(), n: Math.max(0, ...photoTabs.map((entry) => entry.n ?? 1)) + 1 });
    tab.designId ||= crypto.randomUUID();
    if (!onScreen) {
      const shown = await tabs.select(tab.id);
      if (shown?.error) throw new Error(shown.error);
    }
    for (let tries = 0; tries < 50 && !sessions.get(tab.designId); tries++) await wait(100);
    const s = sessions.get(tab.designId);
    if (!s) throw new Error('The Photo Editor could not be opened.');
    await s.ready;
    return s;
  }
  async function readWorkspaceImage(path) {
    if (!window.relayViewer?.read) throw new Error('Files cannot be read here.');
    const file = await window.relayViewer.read(path);
    const ext = (/\.([^.\\/]+)$/.exec(file.name || path)?.[1] ?? '').toLowerCase();
    const mime = imageMimes[ext];
    if (!mime) throw new Error('"' + (file.name || path) + '" is not a picture the editor can open.');
    return blobToDataUrl(new Blob([file.bytes], { type: mime }));
  }
  // A picture (a workspace path or a data URL) as the document. A tab that already has work keeps it: the picture opens in a new tab.
  async function openImage(source) {
    let s = await ensureOpen();
    if (!isEmpty(s.win)) s = await ensureOpen({ newTab: true });
    const isData = /^data:/i.test(source);
    const dataUrl = isData ? source : await readWorkspaceImage(source);
    await openAsDocument(s, dataUrl, isData ? 'Picture' : String(source).split(/[\\/]/).at(-1));
    return { id: s.id };
  }
  async function runTool(request) {
    try {
      if (!window.relayPhotoOps?.run) return { error: 'Photo tools are not loaded.' };
      const s = await ensureOpen({ newTab: Boolean(request?.new_tab) });
      return await window.relayPhotoOps.run(s.win, request, {
        generate: (options) => generate({ ...options, session: s }),
        readWorkspaceImage,
      });
    } catch (error) {
      return { error: errorText(error) };
    }
  }

  window.relayPhoto = {
    show,
    active: isOpen,
    ensureOpen,
    current: () => (current?.win && visible() && !current.host.hidden ? { id: current.id, win: current.win, iframe: current.iframe } : null),
    openImage,
    runTool,
    listSessions: readSessionIndex,
    forget: (id) => {
      const s = sessions.get(id);
      if (s) { s.host.remove(); sessions.delete(id); if (current === s) current = null; }
      writeSessionIndex(readSessionIndex().filter((entry) => entry?.id !== id));
      void dbStore.del(id).catch(() => {});
    },
  };
})();
