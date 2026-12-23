'use strict';
// Relay PCB Design: a KiCad-like board designer in a tab laid out like 3D Design. On the left the AI chat; in the middle the
// schematic, the PCB editor (layers, routing with 45-degree corners, vias, copper zones, ratsnest, DRC markers) and the
// 3D view; on the right Layers / Parts / Nets / Checks / Inspect. Exports Gerber X2 + Excellon (ZIP for the factory),
// BOM, pick-and-place, KiCad .kicad_pcb, PNG and GLB.

(() => {
  const panel = document.getElementById('pcb-panel');
  const toggle = document.getElementById('toggle-pcb');
  const lib = window.relayPcbLib;
  const eng = window.relayPcbEngine;
  if (!panel || !toggle || !lib || !eng) return;

  // ----- Small helpers -----
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k === 'value') node.value = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
    return node;
  };
  const ph = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const round = (v, step = 0.001) => Math.round(v / step) * step;
  const say = (text, kind = 'info') => window.showToast?.(text, { key: 'pcb', kind, duration: kind === 'error' ? 7000 : 3500 });
  function renderMd(target, text) {
    if (typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') target.innerHTML = DOMPurify.sanitize(marked.parse(String(text || '')));
    else target.textContent = String(text || '');
  }
  const LAYER_COLORS = { 'F.Cu': '#c83434', 'In1.Cu': '#7fc87f', 'In2.Cu': '#ce7d2c', 'In3.Cu': '#4fcbcb', 'In4.Cu': '#db628b', 'B.Cu': '#4d7fc4', 'F.SilkS': '#f2eda1', 'B.SilkS': '#e8b2a7', 'F.CrtYd': '#ff26e2', 'B.CrtYd': '#26e9ff', 'F.Fab': '#afafaf', 'B.Fab': '#585d84', 'Edge.Cuts': '#d0d2cd', 'F.Mask': '#d864ff', 'B.Mask': '#02ffee' };
  const TH_COLOR = '#c2a334', VIA_COLOR = '#d6d6d6', BG = '#0c0f14';

  function defaultProject() {
    return { title: 'PCB Design', board: { width: 50, height: 40, cornerRadius: 1, layers: 2, thickness: 1.6, color: 'green', finish: 'HASL' }, rules: { ...eng.DEFAULT_RULES }, netClasses: {}, components: [], nets: [], tracks: [], vias: [], zones: [], texts: [], schematic: { positions: {} } };
  }
  function normalize(project) {
    const p = { ...defaultProject(), ...(project && typeof project === 'object' ? project : {}) };
    p.board = { ...defaultProject().board, ...(p.board ?? {}) };
    p.rules = { ...eng.DEFAULT_RULES, ...(p.rules ?? {}) };
    for (const key of ['components', 'nets', 'tracks', 'vias', 'zones', 'texts']) p[key] = Array.isArray(p[key]) ? p[key] : [];
    p.components = p.components.filter((c) => c && c.ref).map((c) => ({ ...c, ref: String(c.ref), x: +c.x || 0, y: +c.y || 0, rot: +c.rot || 0, side: c.side === 'bottom' ? 'bottom' : 'top', footprint: String(c.footprint ?? '') }));
    p.nets = p.nets.filter((n) => n && n.name).map((n) => ({ ...n, name: String(n.name), pins: [...new Set((n.pins ?? []).map(String))] }));
    p.tracks = p.tracks.filter((t) => Array.isArray(t?.points) && t.points.length >= 2).map((t) => ({ net: t.net ?? '', layer: t.layer ?? 'F.Cu', width: +t.width || p.rules.trackWidth, points: t.points.map(([x, y]) => [+x, +y]) }));
    p.vias = p.vias.filter((v) => Number.isFinite(+v?.x) && Number.isFinite(+v?.y)).map((v) => ({ ...v, x: +v.x, y: +v.y }));
    p.schematic = { positions: {}, ...(p.schematic ?? {}) };
    p.netClasses = p.netClasses ?? {};
    p.footprints = p.footprints && typeof p.footprints === 'object' && !Array.isArray(p.footprints) ? p.footprints : {};
    p.symbols = p.symbols && typeof p.symbols === 'object' && !Array.isArray(p.symbols) ? p.symbols : {};
    for (const [name, def] of Object.entries(p.footprints)) lib.define(name, def);
    return p;
  }
  function applyPatch(project, patch) {
    const p = clone(project);
    if (patch.title) p.title = patch.title;
    if (patch.board) p.board = { ...p.board, ...patch.board };
    if (patch.rules) p.rules = { ...p.rules, ...patch.rules };
    if (patch.netClasses) p.netClasses = { ...p.netClasses, ...patch.netClasses };
    if (patch.footprints && typeof patch.footprints === 'object') p.footprints = { ...(p.footprints ?? {}), ...patch.footprints };
    const removed = new Set(patch.removeComponents ?? []);
    if (removed.size) {
      p.components = p.components.filter((c) => !removed.has(c.ref));
      for (const net of p.nets) net.pins = net.pins.filter((pin) => !removed.has(pin.split('.')[0]));
    }
    for (const comp of patch.components ?? []) {
      const at = p.components.findIndex((c) => c.ref === comp.ref);
      if (at >= 0) p.components[at] = { ...p.components[at], ...comp }; else p.components.push(comp);
    }
    const removedNets = new Set(patch.removeNets ?? []);
    p.nets = p.nets.filter((n) => !removedNets.has(n.name));
    for (const net of patch.nets ?? []) {
      // A pin belongs to one net: taking it into this one takes it out of the others.
      for (const other of p.nets) if (other.name !== net.name) other.pins = other.pins.filter((pin) => !(net.pins ?? []).includes(pin));
      const at = p.nets.findIndex((n) => n.name === net.name);
      if (at >= 0) p.nets[at] = { ...p.nets[at], ...net }; else p.nets.push(net);
    }
    const ripped = new Set(patch.removeTracks ?? []);
    if (ripped.size) { p.tracks = p.tracks.filter((t) => !ripped.has(t.net)); p.vias = p.vias.filter((v) => !ripped.has(v.net)); }
    if (Array.isArray(patch.addTracks)) p.tracks.push(...patch.addTracks);
    if (Array.isArray(patch.tracks)) p.tracks = patch.tracks;
    if (Array.isArray(patch.addVias)) p.vias.push(...patch.addVias);
    if (Array.isArray(patch.vias)) p.vias = patch.vias;
    if (Array.isArray(patch.zones)) p.zones = patch.zones;
    if (Array.isArray(patch.texts)) p.texts = patch.texts;
    p.nets = p.nets.filter((n) => (n.pins ?? []).length);
    return normalize(p);
  }

  // ----- Storage: one entry per PCB tab -----
  const dbStore = (() => {
    let opened;
    const open = () => opened ??= new Promise((resolve, reject) => { const req = indexedDB.open('relay-pcb', 1); req.onupgradeneeded = () => req.result.createObjectStore('boards'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    const run = async (mode, fn) => { const db = await open(); return new Promise((resolve, reject) => { const tx = db.transaction('boards', mode); const req = fn(tx.objectStore('boards')); tx.oncomplete = () => resolve(req?.result); tx.onerror = () => reject(tx.error); }); };
    return {
      get: (id) => run('readonly', (s) => s.get(id)),
      put: (id, value) => run('readwrite', (s) => s.put(value, id)),
      del: (id) => run('readwrite', (s) => s.delete(id)),
      entries: async () => {
        const db = await open();
        return new Promise((resolve, reject) => {
          const out = [];
          const tx = db.transaction('boards', 'readonly');
          const req = tx.objectStore('boards').openCursor();
          req.onsuccess = () => { const cur = req.result; if (!cur) return; out.push([cur.key, cur.value]); cur.continue(); };
          tx.oncomplete = () => resolve(out);
          tx.onerror = () => reject(tx.error);
        });
      },
    };
  })();
  const pcbIndexKey = 'relay.pcb.index.v1';
  function readSessionIndex() {
    try { const list = JSON.parse(localStorage.getItem(pcbIndexKey) || '[]'); return Array.isArray(list) ? list : []; }
    catch { return []; }
  }
  function writeSessionIndex(list) {
    try { localStorage.setItem(pcbIndexKey, JSON.stringify(list.slice(0, 120))); } catch { /* optional */ }
  }
  function upsertSessionIndex(s) {
    if (!s?.id) return;
    const hasWork = (s.log?.length > 0) || (s.project?.components?.length > 0);
    if (!hasWork) return;
    const projectName = s.projectName || document.getElementById('workspace-root')?.dataset?.project || '';
    s.projectName = projectName;
    const model = s.model?.model ? s.model : (typeof selectedModel === 'string' && selectedModel ? { provider: selectedProvider || 'local', model: selectedModel } : null);
    const list = readSessionIndex().filter((entry) => entry?.id && entry.id !== s.id);
    list.unshift({
      id: s.id,
      title: s.project?.title || 'PCB Design',
      project: projectName,
      updatedAt: Date.now(),
      ...(model?.model ? { model: { provider: model.provider || 'local', model: model.model } } : {}),
    });
    writeSessionIndex(list);
    window.dispatchEvent(new CustomEvent('relay:sessions-changed'));
  }
  function removeSessionIndex(id) {
    writeSessionIndex(readSessionIndex().filter((entry) => entry?.id !== id));
    window.dispatchEvent(new CustomEvent('relay:sessions-changed'));
  }
  // Backfill existing PCB boards stored in IndexedDB so they appear in Home -> Recent sessions right away.
  void dbStore.entries().then((rows) => {
    if (!rows?.length) return;
    const existing = new Map(readSessionIndex().filter((e) => e?.id).map((e) => [e.id, e]));
    let changed = false;
    for (const [id, saved] of rows) {
      if (!id || !saved?.project) continue;
      const hasWork = (saved.log?.length > 0) || (saved.project.components?.length > 0);
      if (!hasWork) continue;
      if (!existing.has(id)) {
        const lastAt = saved.updatedAt ?? saved.log?.findLast?.((m) => m?.usage?.at)?.usage?.at ?? Date.now();
        existing.set(id, {
          id,
          title: saved.project.title || 'PCB Design',
          project: saved.projectName || '',
          updatedAt: lastAt,
          ...(saved.model?.model ? { model: saved.model } : {}),
        });
        changed = true;
      }
    }
    if (changed) {
      writeSessionIndex([...existing.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)));
      window.dispatchEvent(new CustomEvent('relay:sessions-changed'));
    }
  }).catch(() => {});
  const sessions = new Map();
  let current = null; // the session on screen
  function newSession(id) {
    return { id, project: defaultProject(), projectName: '', log: [], apiMessages: [], pendingFiles: [], queue: [], researchNotes: '', undo: [], redo: [], view: 'pcb', cam: {}, layerVis: {}, activeLayer: 'F.Cu', selected: null, highlightNet: null, hudTab: 'layers', issues: null, showRatsnest: true, running: false, askId: null, live: null, liveTurn: null };
  }
  function saveSession(s) {
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(() => {
      void dbStore.put(s.id, { project: s.project, projectName: s.projectName || document.getElementById('workspace-root')?.dataset?.project || '', log: s.log.slice(-60), apiMessages: s.apiMessages.slice(-16), researchNotes: String(s.researchNotes || '').slice(-24000), view: s.view, cam: s.cam, layerVis: s.layerVis, activeLayer: s.activeLayer, model: s.model, updatedAt: Date.now() }).catch(() => {});
      upsertSessionIndex(s);
    }, 400);
    const tab = window.relayTabs?.model?.tabs.find((t) => t.kind === 'pcb' && t.designId === s.id);
    if (tab && tab.name !== s.project.title) { tab.name = s.project.title; window.relayTabs.render?.(); }
  }
  // Every change goes through here: undo point, the caches, redraw and save.
  let version = 0;
  function change(s, mutate, { undo = true } = {}) {
    if (undo) { s.undo.push(JSON.stringify(s.project)); if (s.undo.length > 80) s.undo.shift(); s.redo = []; }
    mutate(s.project);
    s.project = normalize(s.project);
    version++;
    s.issues = null;
    refreshAll(s);
    saveSession(s);
  }
  function undo(s) { if (!s.undo.length) return; s.redo.push(JSON.stringify(s.project)); s.project = JSON.parse(s.undo.pop()); version++; s.selected = null; s.issues = null; refreshAll(s); saveSession(s); }
  function redo(s) { if (!s.redo.length) return; s.undo.push(JSON.stringify(s.project)); s.project = JSON.parse(s.redo.pop()); version++; s.selected = null; s.issues = null; refreshAll(s); saveSession(s); }

  // Pads and connectivity are cached per change.
  const cache = { key: -1, pads: [], conn: null };
  function padsOf(s) { if (cache.key !== version) { cache.key = version; cache.pads = eng.pads(s.project); cache.conn = null; } return cache.pads; }
  function connOf(s) { padsOf(s); return (cache.conn ??= eng.connectivity(s.project)); }
  const copperOf = (s) => eng.copperLayers(s.project);
  const visible = (s, layer) => s.layerVis[layer] !== false;
  const netWidth = (p, net) => { for (const cls of Object.values(p.netClasses ?? {})) if ((cls.nets ?? []).includes(net) && cls.trackWidth) return +cls.trackWidth; return p.rules?.trackWidth ?? 0.25; };

  // The autorouter runs in a worker, so the window stays responsive.
  let worker = null, workerJobs = new Map(), workerId = 0;
  function routeInWorker(project, opts = {}) {
    try { worker ??= new Worker('pcb-worker.js'); } catch { return Promise.resolve(eng.autorouteBest(project, opts)); }
    worker.onmessage = (event) => { const job = workerJobs.get(event.data.id); if (!job) return; if (event.data.progress) job.progress?.(event.data.progress); else { workerJobs.delete(event.data.id); event.data.error ? job.reject(new Error(event.data.error)) : job.resolve(event.data.result); } };
    const id = ++workerId;
    return new Promise((resolve, reject) => { workerJobs.set(id, { resolve, reject, progress: opts.onProgress }); worker.postMessage({ id, task: 'autoroute', project, opts: { nets: opts.nets, maxMs: opts.maxMs ?? 45000 } }); });
  }

  // ----- The official KiCad library: each footprint (and symbol) a part names is fetched once and kept in the project -----
  const tried = new Set();
  async function resolveParts(s) {
    const p = s.project;
    if (!window.relayAI?.kicadFootprint) return 0;
    let loaded = 0;
    const jobs = [];
    for (const comp of p.components) {
      const name = String(comp.footprint ?? '').trim();
      const key = lib.keyOf(name);
      if (name && !p.footprints[key] && !tried.has(name)) {
        tried.add(name);
        jobs.push(window.relayAI.kicadFootprint(name).then((fp) => { if (fp?.pads?.length) { p.footprints[key] = fp; lib.define(key, fp); loaded++; } }).catch(() => {}));
      }
      const sym = String(comp.symbol ?? '').trim();
      if (sym && !p.symbols[sym] && !tried.has('symbol:' + sym)) {
        tried.add('symbol:' + sym);
        jobs.push(window.relayAI.kicadSymbol(sym).then((found) => { if (found?.pins?.length) { p.symbols[sym] = found; loaded++; } }).catch(() => {}));
      }
    }
    await Promise.all(jobs);
    if (loaded && sessions.get(s.id) === s) { version++; s.issues = null; refreshAll(s); saveSession(s); }
    return loaded;
  }

  // ===================================================== UI =====================================================
  let ui = null;
  function mount() {
    if (ui) return ui;
    // --- Chat (the same look as 3D Design) ---
    const chatBody = el('div', { class: 'd3-chat-body', role: 'log', 'aria-live': 'polite' });
    const attachBar = el('div', { class: 'd3-attach-bar', hidden: true });
    const promptArea = el('textarea', { class: 'd3-prompt', rows: '1', placeholder: 'Describe a board or a change…', 'aria-label': 'Describe a board or a change' });
    const modelLabel = el('span', { class: 'model-label' });
    const modelBtn = el('button', { type: 'button', class: 'd3-model-btn', title: 'Choose AI model', onClick: () => { if (typeof openModelMenu === 'function') void openModelMenu(undefined, modelBtn); } }, modelLabel, ph('caret-down'));
    const stopBtn = el('button', {
      type: 'button',
      class: 'd3-send-btn d3-stop-btn',
      title: 'Stop generating',
      hidden: true,
      onClick: () => {
        if (current?.running && current.askId) {
          current.stopRequested = true;
          window.relayAI?.cancelPcbAsk?.(current.askId);
        }
      },
    }, ph('stop'));
    const sendBtn = el('button', {
      type: 'button',
      class: 'd3-send-btn',
      title: 'Send (Enter)',
      disabled: true,
      onClick: () => {
        const hasInput = Boolean(ui.promptArea.value.trim() || current?.pendingFiles?.length);
        if (current?.running && !hasInput && current.askId) {
          current.stopRequested = true;
          window.relayAI?.cancelPcbAsk?.(current.askId);
          return;
        }
        void send();
      },
    }, ph('arrow-up'));
    const fileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,.json,.kicad_pcb', multiple: true, hidden: true });
    const attachBtn = el('button', { type: 'button', class: 'd3-icon-btn', title: 'Attach image or open board (.json)', onClick: () => fileInput.click() }, ph('plus'));
    function renderAttachBar(s) {
      const list = s?.pendingFiles || [];
      attachBar.hidden = list.length === 0;
      attachBar.replaceChildren(...list.map((item, idx) =>
        el('span', { class: 'd3-attach-pill' },
          ph('image'),
          el('span', {}, item.name),
          el('button', { type: 'button', 'aria-label': 'Remove', onClick: () => { list.splice(idx, 1); renderAttachBar(s); updateSend(); } }, ph('x'))
        )
      ));
    }
    async function addChatImages(files) {
      const s = current;
      if (!s) return;
      s.pendingFiles ??= [];
      for (const file of files) {
        if (!file?.type?.startsWith('image/')) continue;
        if (s.pendingFiles.length >= 20) break;
        const base64 = typeof prepareImage === 'function' ? await prepareImage(file) : await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result).split(',')[1] || '');
          r.onerror = () => rej(r.error);
          r.readAsDataURL(file);
        });
        const mime = file.type || 'image/png';
        s.pendingFiles.push({ name: file.name || 'image.png', base64, dataUrl: `data:${mime};base64,${base64}` });
      }
      renderAttachBar(s);
      updateSend();
    }
    promptArea.addEventListener('input', () => { promptArea.style.height = 'auto'; promptArea.style.height = Math.min(180, promptArea.scrollHeight) + 'px'; updateSend(); });
    promptArea.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } });
    promptArea.addEventListener('paste', (e) => {
      const fromFiles = [...(e.clipboardData?.files || [])];
      const fromItems = fromFiles.length ? [] : [...(e.clipboardData?.items || [])]
        .filter((item) => item.kind === 'file')
        .map((item) => item.getAsFile())
        .filter(Boolean);
      const imgs = (fromFiles.length ? fromFiles : fromItems).filter((f) => f.type.startsWith('image/'));
      if (imgs.length) { e.preventDefault(); void addChatImages(imgs); }
    });
    fileInput.addEventListener('change', async () => {
      const picked = [...(fileInput.files || [])]; fileInput.value = '';
      if (!picked.length || !current) return;
      const imgs = picked.filter((f) => f.type.startsWith('image/'));
      const boards = picked.filter((f) => !f.type.startsWith('image/'));
      if (imgs.length) await addChatImages(imgs);
      if (boards[0]) {
        try { const parsed = JSON.parse(await boards[0].text()); change(current, (p) => Object.assign(p, normalize(parsed.project ?? parsed))); fitView(current); say('Opened ' + boards[0].name); }
        catch (error) { say('Could not open the board: ' + error.message, 'error'); }
      }
    });
    const newChatBtn = el('button', { type: 'button', class: 'd3-icon-btn', title: 'Clear the chat', onClick: () => { if (!current || current.running) return; current.log = []; current.apiMessages = []; current.researchNotes = ''; renderChat(current); saveSession(current); } }, ph('chat-circle-dots'));
    const resetBtn = el('button', { type: 'button', class: 'd3-icon-btn', title: 'New empty board', onClick: () => { if (!current || current.running) return; change(current, (p) => Object.assign(p, defaultProject())); current.selected = null; fitView(current); } }, ph('arrow-counter-clockwise'));
    const splitter = el('div', { class: 'd3-splitter', title: 'Drag to resize the chat' });
    const chat = el('aside', { class: 'd3-chat', 'aria-label': 'PCB Design AI chat' },
      el('header', { class: 'd3-chat-head' }, el('span', { class: 'd3-chat-title' }, ph('cpu'), 'PCB Design'), el('div', { class: 'd3-head-actions' }, newChatBtn, resetBtn)),
      chatBody,
      el('div', { class: 'd3-compose-wrap' }, attachBar, el('div', { class: 'd3-compose-box' }, fileInput, promptArea, el('div', { class: 'd3-compose-bar' }, attachBtn, modelBtn, stopBtn, sendBtn))),
      splitter);
    chat.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
    chat.addEventListener('drop', (e) => {
      e.preventDefault();
      const imgs = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
      if (imgs.length) void addChatImages(imgs);
    });
    splitter.addEventListener('pointerdown', (ev) => {
      ev.preventDefault(); splitter.dataset.dragging = '1'; splitter.setPointerCapture(ev.pointerId);
      const rect = panel.getBoundingClientRect();
      const move = (m) => { chat.style.flexBasis = Math.max(220, Math.min(rect.width * 0.42, m.clientX - rect.left)) + 'px'; resize(); };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', () => { splitter.removeEventListener('pointermove', move); delete splitter.dataset.dragging; }, { once: true });
    });

    // --- Top bar ---
    const titleInput = el('input', { class: 'd3-title-input', 'aria-label': 'Board name', spellcheck: 'false' });
    titleInput.addEventListener('change', () => { if (current) change(current, (p) => { p.title = titleInput.value.trim() || 'PCB Design'; }); });
    const viewBtns = Object.fromEntries([['sch', 'Schematic'], ['pcb', 'PCB'], ['3d', '3D']].map(([id, label]) => [id, el('button', { type: 'button', 'aria-pressed': 'false', onClick: () => setView(current, id) }, label)]));
    const layerSelect = el('select', { class: 'd3-select', title: 'Active copper layer (PgUp / PgDn)', 'aria-label': 'Active layer' });
    layerSelect.addEventListener('change', () => { if (current) { current.activeLayer = layerSelect.value; draw(); saveSession(current); } });
    const gridSelect = el('select', { class: 'd3-select', title: 'Grid', 'aria-label': 'Grid' }, ...[0.05, 0.1, 0.25, 0.5, 1, 1.27, 2.54].map((g) => el('option', { value: String(g) }, g + ' mm')));
    gridSelect.value = '0.25';
    gridSelect.addEventListener('change', draw);
    const pill = (icon, label, title, onClick) => el('button', { type: 'button', class: 'd3-pill-btn', title, onClick }, ph(icon), label);
    const ratsBtn = pill('graph', 'Ratsnest', 'Show the unrouted connections', () => { if (!current) return; current.showRatsnest = !current.showRatsnest; ratsBtn.setAttribute('aria-pressed', String(current.showRatsnest)); draw(); });
    const routeBtn = pill('path', 'Autoroute', 'Route every unrouted connection', () => void autoroute(current));
    const drcBtn = pill('shield-check', 'DRC', 'Design rule check and electrical rule check', () => { if (current) { runChecks(current); setHud(current, 'checks'); } });
    const exportBtn = pill('export', 'Export', 'Gerber, drill, BOM, pick and place, KiCad, image, 3D', (e) => openExport(e.currentTarget));
    const hudBtn = el('button', { type: 'button', class: 'd3-pill-btn', 'aria-pressed': 'true', title: 'Show or hide the side panel', onClick: () => { ui.hud.hidden = !ui.hud.hidden; hudBtn.setAttribute('aria-pressed', String(!ui.hud.hidden)); } }, ph('sidebar-simple'), 'Panel');
    const attachPanelBtn = el('button', { type: 'button', class: 'd3-pill-btn d3-chat-pair-btn', title: 'Attach beside a conversation, or detach into its own window', onClick: () => window.relayTabs?.toggleAttach?.('pcb', current?.id) },
      ph('push-pin'), el('span', { class: 'd3-when-solo' }, 'Attach'), el('span', { class: 'd3-when-joined' }, 'Detach'));
    const topbar = el('header', { class: 'd3-topbar' }, ph('cpu'), titleInput, el('span', { class: 'd3-sep' }), el('div', { class: 'd3-seg' }, viewBtns.sch, viewBtns.pcb, viewBtns['3d']), el('span', { class: 'd3-sep' }),
      layerSelect, gridSelect, ratsBtn, routeBtn, drcBtn, el('span', { class: 'd3-spacer' }), attachPanelBtn, hudBtn, exportBtn);

    // --- Canvas, tool palette, side panel, status ---
    const canvas = el('canvas', { class: 'pcb-canvas', tabindex: '0', 'aria-label': 'Board editor' });
    const host3d = el('div', { class: 'd3-canvas-host pcb-3d-host', hidden: true });
    const tools = [['select', 'cursor', 'Select and move (Esc)'], ['route', 'path', 'Route a track (X)'], ['via', 'circle-half', 'Place a via (V)'], ['zone', 'polygon', 'Draw a copper zone (Z)'], ['text', 'text-t', 'Add silkscreen text (T)'], ['measure', 'ruler', 'Measure (M)'], '-', ['add', 'plus-square', 'Add a part from the library (A)'], ['rotate', 'arrow-clockwise', 'Rotate the selection (R)'], ['flip', 'swap', 'Flip to the other side (F)'], ['delete', 'trash', 'Delete the selection (Del)'], '-', ['fit', 'corners-out', 'Fit the board (Home)']];
    const toolBtns = {};
    const palette = el('div', { class: 'pcb-tools', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical' }, ...tools.map((tool) => {
      if (tool === '-') return el('span', { class: 'pcb-tools-sep' });
      const [id, icon, title] = tool;
      return (toolBtns[id] = el('button', { type: 'button', title, 'aria-label': title, 'aria-pressed': 'false', onClick: () => toolAction(id) }, ph(icon)));
    }));
    const partsToggleBtn = el('button', {
      type: 'button',
      'aria-pressed': 'true',
      title: 'Show or hide 3D component models',
      onClick: () => {
        show3dParts = !show3dParts;
        partsToggleBtn.setAttribute('aria-pressed', String(show3dParts));
        partsToggleBtn.replaceChildren(ph('cube'), show3dParts ? '3D Parts' : '3D Parts (hidden)');
        refresh3d();
      },
    }, ph('cube'), '3D Parts');
    const camBar = el('div', { class: 'd3-cam-bar pcb-cam-bar', hidden: true }, ...[['fit', 'Fit'], ['top', 'Top'], ['bottom', 'Bottom'], ['front', 'Front']].map(([id, label]) => el('button', { type: 'button', onClick: () => three?.view(id, current.project) }, label)), partsToggleBtn);
    const status = el('div', { class: 'd3-stats pcb-status' });
    const hudTabs = Object.fromEntries([['layers', 'Layers'], ['parts', 'Parts'], ['nets', 'Nets'], ['checks', 'Checks'], ['inspect', 'Inspect']].map(([id, label]) => [id, el('button', { type: 'button', 'aria-selected': 'false', onClick: () => setHud(current, id) }, label)]));
    const hudBody = el('div', { class: 'd3-hud-body pcb-hud-body' });
    const hud = el('aside', { class: 'd3-hud pcb-hud', 'aria-label': 'Board panel' }, el('div', { class: 'd3-hud-tabs' }, ...Object.values(hudTabs)), hudBody);
    const viewport = el('div', { class: 'd3-viewport pcb-viewport' }, canvas, host3d, palette, camBar, hud, status);
    panel.replaceChildren(chat, el('div', { class: 'd3-stage-wrap' }, topbar, viewport));
    ui = { chatBody, attachBar, renderAttachBar, promptArea, stopBtn, sendBtn, modelLabel, titleInput, viewBtns, layerSelect, gridSelect, ratsBtn, canvas, host3d, palette, toolBtns, camBar, status, hud, hudTabs, hudBody, viewport };
    bindCanvas();
    new ResizeObserver(resize).observe(viewport);
    syncModel();
    return ui;
  }
  function syncModel() {
    if (!ui) return;
    const m = (typeof selectedModel === 'string' && selectedModel) ? { model: selectedModel, provider: selectedProvider } : null;
    if (m && typeof renderModelLabel === 'function') renderModelLabel(ui.modelLabel, m.model, '', m.provider);
    else ui.modelLabel.textContent = m?.model ?? 'Choose model';
  }
  // The model button follows the model chosen anywhere in Relay (the picker fires change; the label in the chat changes too).
  document.getElementById('model-picker')?.addEventListener('change', () => syncModel());
  const activeModelLabel = document.getElementById('active-model');
  if (activeModelLabel) new MutationObserver(() => syncModel()).observe(activeModelLabel, { childList: true, subtree: true, characterData: true });
  function updateSend() {
    if (!ui) return;
    const running = Boolean(current?.running);
    const hasInput = Boolean(ui.promptArea.value.trim() || current?.pendingFiles?.length);
    if (running) {
      if (hasInput) {
        ui.stopBtn.hidden = false;
        ui.sendBtn.disabled = false;
        ui.sendBtn.replaceChildren(ph('arrow-up'));
        ui.sendBtn.title = 'Queue message for the AI (Enter)';
        ui.sendBtn.classList.remove('stop');
      } else {
        ui.stopBtn.hidden = true;
        ui.sendBtn.disabled = false;
        ui.sendBtn.replaceChildren(ph('stop'));
        ui.sendBtn.title = 'Stop';
        ui.sendBtn.classList.add('stop');
      }
    } else {
      ui.stopBtn.hidden = true;
      ui.sendBtn.disabled = !hasInput;
      ui.sendBtn.replaceChildren(ph('arrow-up'));
      ui.sendBtn.title = 'Send (Enter)';
      ui.sendBtn.classList.remove('stop');
    }
  }

  // ----- View switching -----
  let three = null, show3dParts = true;
  function setView(s, view) {
    if (!s) return;
    s.view = view;
    for (const [id, btn] of Object.entries(ui.viewBtns)) btn.setAttribute('aria-pressed', String(id === view));
    ui.canvas.hidden = view === '3d';
    ui.host3d.hidden = view !== '3d';
    ui.palette.hidden = view === '3d';
    ui.camBar.hidden = view !== '3d';
    ui.layerSelect.hidden = view !== 'pcb';
    for (const id of ['route', 'via', 'zone', 'text', 'flip']) ui.toolBtns[id].hidden = view !== 'pcb';
    if (view === '3d') void open3d(s);
    if (view !== 'pcb' && ['route', 'via', 'zone', 'text'].includes(tool)) setTool('select');
    if (!s.cam[view] && view !== '3d') fitView(s);
    resize();
    saveSession(s);
  }
  async function open3d(s) {
    try {
      if (!window.relayThreeStudio) await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = '../../vendor/design3d/three-studio.js'; script.onload = resolve; script.onerror = () => reject(new Error('Could not load the 3D engine.')); document.head.append(script); });
      three ??= window.relayPcb3d.create(ui.host3d, eng);
      three.resize();
      refresh3d();
    } catch (error) { ui.status.textContent = String(error.message ?? error); }
  }
  function refresh3d() { if (three && current?.view === '3d') three.show(current.project, { showParts: show3dParts }); }
  function resize() {
    if (!ui || !current) return;
    const rect = ui.viewport.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    ui.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    ui.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    three?.resize();
    draw();
  }

  // ----- Camera (pan / zoom) of the 2D views -----
  const camOf = (s) => (s.cam[s.view === 'sch' ? 'sch' : 'pcb'] ??= { cx: 25, cy: 20, k: 10 });
  function fitView(s) {
    if (!ui) return;
    const rect = ui.viewport.getBoundingClientRect();
    const W = rect.width || 800, H = rect.height || 600;
    const box = s.view === 'sch' ? schBounds(s) : (() => { const o = eng.boardOutline(s.project); const xs = o.map((p) => p[0]), ys = o.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; })();
    const cam = camOf(s);
    cam.cx = (box[0] + box[2]) / 2; cam.cy = (box[1] + box[3]) / 2;
    const hudW = ui.hud.hidden ? 0 : 280;
    cam.k = Math.max(0.5, Math.min((W - hudW - 120) / Math.max(1, box[2] - box[0]), (H - 90) / Math.max(1, box[3] - box[1])) * 0.92);
    cam.cx += (hudW / 2) / cam.k;
    draw();
  }
  const toScreen = (cam, W, H, [x, y]) => [(x - cam.cx) * cam.k + W / 2, (y - cam.cy) * cam.k + H / 2];
  const toWorld = (cam, W, H, sx, sy) => [(sx - W / 2) / cam.k + cam.cx, (sy - H / 2) / cam.k + cam.cy];

  // ===================================================== Drawing =====================================================
  let drawQueued = false;
  function draw() { if (drawQueued) return; drawQueued = true; requestAnimationFrame(() => { drawQueued = false; paint(); }); }
  let zoneCanvas = null;
  function paint() {
    if (!ui || !current || current.view === '3d' || panel.hidden) return;
    const s = current, dpr = window.devicePixelRatio || 1;
    const ctx = ui.canvas.getContext('2d');
    const W = ui.canvas.width / dpr, H = ui.canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = s.view === 'sch' ? '#14161b' : BG;
    ctx.fillRect(0, 0, W, H);
    const cam = camOf(s);
    if (s.view === 'sch') paintSchematic(ctx, s, cam, W, H);
    else paintBoard(ctx, s, cam, W, H, dpr);
    paintStatus(s);
  }
  function pathPoly(ctx, cam, W, H, pts) { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = toScreen(cam, W, H, p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); }
  function fillGeom(ctx, cam, W, H, geom, grow = 0) {
    if (geom.circle) { const [x, y] = toScreen(cam, W, H, geom.circle); ctx.beginPath(); ctx.arc(x, y, Math.max(0.5, (geom.r + grow) * cam.k), 0, Math.PI * 2); ctx.fill(); return; }
    if (geom.seg) { strokeSeg(ctx, cam, W, H, geom.seg[0], geom.seg[1], (geom.r + grow) * 2); return; }
    pathPoly(ctx, cam, W, H, geom.poly); ctx.fill();
    if (grow > 0) { ctx.lineWidth = grow * 2 * cam.k; ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle; ctx.stroke(); }
  }
  function strokeSeg(ctx, cam, W, H, a, b, width) {
    const [x1, y1] = toScreen(cam, W, H, a), [x2, y2] = toScreen(cam, W, H, b);
    ctx.lineWidth = Math.max(1, width * cam.k); ctx.lineCap = 'round'; ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  function paintBoard(ctx, s, cam, W, H, dpr) {
    const p = s.project, rules = eng.rulesOf(p);
    const pads = padsOf(s);
    const outline = eng.boardOutline(p);
    // Board substrate and grid.
    ctx.fillStyle = '#0f1a14';
    pathPoly(ctx, cam, W, H, outline); ctx.fill();
    const grid = +ui.gridSelect.value;
    let step = grid; while (step * cam.k < 9) step *= 2;
    if (step * cam.k >= 9) {
      const [x0, y0] = toWorld(cam, W, H, 0, 0), [x1, y1] = toWorld(cam, W, H, W, H);
      ctx.fillStyle = '#ffffff22';
      const startX = Math.floor(x0 / step) * step, startY = Math.floor(y0 / step) * step;
      for (let x = startX; x <= x1; x += step) for (let y = startY; y <= y1; y += step) { const [sx, sy] = toScreen(cam, W, H, [x, y]); ctx.fillRect(Math.round(sx), Math.round(sy), 1, 1); }
    }
    // Copper layers: the active one last (on top), others dimmed.
    const layers = copperOf(s).filter((l) => visible(s, l));
    const order = [...layers.filter((l) => l !== s.activeLayer).reverse(), ...(layers.includes(s.activeLayer) ? [s.activeLayer] : [])];
    const hl = s.highlightNet;
    for (const layer of order) {
      const active = layer === s.activeLayer;
      const color = LAYER_COLORS[layer] ?? '#999';
      ctx.globalAlpha = active ? 0.92 : 0.5;
      // Zones, cut away around other nets on an offscreen canvas.
      const zones = p.zones.filter((z) => z.layer === layer && (z.polygon?.length ?? 0) >= 3);
      if (zones.length && visible(s, 'zones')) {
        zoneCanvas ??= document.createElement('canvas');
        zoneCanvas.width = ui.canvas.width; zoneCanvas.height = ui.canvas.height;
        const z = zoneCanvas.getContext('2d');
        z.setTransform(dpr, 0, 0, dpr, 0, 0);
        z.clearRect(0, 0, W, H);
        for (const zone of zones) {
          z.globalCompositeOperation = 'source-over';
          z.fillStyle = color; pathPoly(z, cam, W, H, zone.polygon); z.fill();
          z.globalCompositeOperation = 'destination-out'; z.fillStyle = '#000';
          for (const pad of pads) if (pad.layers.includes(layer) && pad.net !== zone.net) fillGeom(z, cam, W, H, pad.geom, rules.zoneClearance);
          for (const t of p.tracks) if (t.layer === layer && t.net !== zone.net) for (let i = 1; i < t.points.length; i++) strokeSeg(z, cam, W, H, t.points[i - 1], t.points[i], t.width + 2 * rules.zoneClearance);
          for (const v of p.vias) if (v.net !== zone.net) fillGeom(z, cam, W, H, { circle: [v.x, v.y], r: (v.diameter ?? rules.viaDiameter) / 2 }, rules.zoneClearance);
          z.lineWidth = rules.edgeClearance * 2 * cam.k; z.strokeStyle = '#000'; pathPoly(z, cam, W, H, outline); z.stroke();
        }
        ctx.globalAlpha = active ? 0.42 : 0.22;
        ctx.drawImage(zoneCanvas, 0, 0, W, H);
        ctx.globalAlpha = active ? 0.92 : 0.5;
      }
      ctx.fillStyle = color;
      for (const t of p.tracks) if (t.layer === layer) for (let i = 1; i < t.points.length; i++) strokeSeg(ctx, cam, W, H, t.points[i - 1], t.points[i], t.width);
      for (const pad of pads) if (pad.type === 'smd' && pad.layers.includes(layer)) fillGeom(ctx, cam, W, H, pad.geom);
    }
    ctx.globalAlpha = 1;
    // Through-hole pads and vias (all layers).
    for (const pad of pads) {
      if (pad.type === 'smd') continue;
      if (pad.type !== 'npth') { ctx.fillStyle = TH_COLOR; fillGeom(ctx, cam, W, H, pad.geom); }
      if (pad.drill) { ctx.fillStyle = BG; fillGeom(ctx, cam, W, H, { circle: [pad.x, pad.y], r: pad.drill / 2 }); }
    }
    for (const v of p.vias) {
      ctx.fillStyle = VIA_COLOR; fillGeom(ctx, cam, W, H, { circle: [v.x, v.y], r: (v.diameter ?? rules.viaDiameter) / 2 });
      ctx.fillStyle = BG; fillGeom(ctx, cam, W, H, { circle: [v.x, v.y], r: (v.drill ?? rules.viaDrill) / 2 });
    }
    // Net highlight: everything of the net drawn bright on top.
    if (hl) {
      ctx.fillStyle = '#ffffffb0';
      for (const t of p.tracks) if (t.net === hl && visible(s, t.layer)) for (let i = 1; i < t.points.length; i++) strokeSeg(ctx, cam, W, H, t.points[i - 1], t.points[i], t.width * 0.45);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5;
      for (const pad of pads) if (pad.net === hl) { if (pad.geom.circle) { const [x, y] = toScreen(cam, W, H, pad.geom.circle); ctx.beginPath(); ctx.arc(x, y, pad.geom.r * cam.k + 1.5, 0, Math.PI * 2); ctx.stroke(); } else { pathPoly(ctx, cam, W, H, pad.geom.poly); ctx.stroke(); } }
    }
    // Pad numbers when zoomed in.
    if (cam.k > 14) {
      ctx.fillStyle = '#ffffffd0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const pad of pads) {
        const size = Math.min(pad.w, pad.h) * cam.k * 0.55;
        if (size < 6 || !pad.num) continue;
        ctx.font = `600 ${Math.min(14, size)}px ui-monospace, monospace`;
        const [x, y] = toScreen(cam, W, H, [pad.x, pad.y]);
        ctx.fillText(pad.num, x, y);
        if (cam.k > 26 && pad.net) { ctx.font = `${Math.min(10, size * 0.6)}px ui-sans-serif, sans-serif`; ctx.fillStyle = '#ffffff90'; ctx.fillText(pad.net, x, y + Math.min(14, size) * 0.9); ctx.fillStyle = '#ffffffd0'; }
      }
    }
    // Silkscreen and courtyards.
    for (const side of ['bottom', 'top']) {
      const silk = side === 'top' ? 'F.SilkS' : 'B.SilkS', court = side === 'top' ? 'F.CrtYd' : 'B.CrtYd';
      for (const comp of p.components) {
        if ((comp.side ?? 'top') !== side) continue;
        const fp = eng.footprintOf(comp);
        if (visible(s, silk)) {
          ctx.globalAlpha = side === 'top' ? 1 : 0.6;
          ctx.strokeStyle = LAYER_COLORS[silk]; ctx.lineWidth = Math.max(1, 0.12 * cam.k); ctx.lineCap = 'round';
          ctx.beginPath();
          for (const [x1, y1, x2, y2] of fp.silk ?? []) { const a = toScreen(cam, W, H, eng.place(comp, [x1, y1])), b = toScreen(cam, W, H, eng.place(comp, [x2, y2])); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
          ctx.stroke();
          if (fp.pin1) { const [x, y] = toScreen(cam, W, H, eng.place(comp, [fp.pin1.x, fp.pin1.y])); ctx.fillStyle = LAYER_COLORS[silk]; ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, 0.15 * cam.k), 0, Math.PI * 2); ctx.fill(); }
          if (fp.body?.kind !== 'none') {
            const at = toScreen(cam, W, H, eng.refPosition(comp, fp));
            const size = 0.8 * cam.k;
            if (size >= 4) {
              ctx.save(); ctx.translate(at[0], at[1]); ctx.rotate((-eng.textAngle(comp.rot ?? 0) * Math.PI) / 180); if (side === 'bottom') ctx.scale(-1, 1);
              ctx.font = `600 ${size}px ui-monospace, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = LAYER_COLORS[silk];
              ctx.fillText(comp.ref, 0, 0); ctx.restore();
            }
          }
          ctx.globalAlpha = 1;
        }
        const selectedComp = s.selected?.type === 'comp' && s.selected.ref === comp.ref;
        if (visible(s, court) || selectedComp) {
          const c = fp.courtyard;
          ctx.strokeStyle = selectedComp ? '#ffffff' : LAYER_COLORS[court] + '90'; ctx.lineWidth = selectedComp ? 1.6 : 1;
          ctx.setLineDash(selectedComp ? [5, 3] : []);
          const [cx, cy] = eng.place(comp, [c.x ?? 0, c.y ?? 0]);
          pathPoly(ctx, cam, W, H, eng.rectPoly(cx, cy, c.w, c.h, comp.rot ?? 0)); ctx.stroke();
          ctx.setLineDash([]);
          if (!fp.known) { ctx.fillStyle = '#ff5b5b30'; ctx.fill(); }
        }
      }
    }
    for (const text of p.texts) {
      const layer = text.layer ?? 'F.SilkS';
      if (!visible(s, layer)) continue;
      ctx.strokeStyle = LAYER_COLORS[layer] ?? '#fff'; ctx.lineWidth = Math.max(1, (text.size ?? 1.2) * 0.12 * cam.k); ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of eng.textStrokes(text.text, text.x, text.y, text.size ?? 1.2, { rot: text.rot ?? 0, mirror: layer.startsWith('B.') })) { const [x1, y1] = toScreen(cam, W, H, a), [x2, y2] = toScreen(cam, W, H, b); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
    }
    // Board edge.
    if (visible(s, 'Edge.Cuts')) { ctx.strokeStyle = LAYER_COLORS['Edge.Cuts']; ctx.lineWidth = Math.max(1.2, 0.1 * cam.k); pathPoly(ctx, cam, W, H, outline); ctx.stroke(); }
    // Ratsnest.
    if (s.showRatsnest) {
      ctx.strokeStyle = '#a9c4ff'; ctx.lineWidth = 1; ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (const link of connOf(s).ratsnest) { if (hl && link.net !== hl) continue; const a = toScreen(cam, W, H, link.from), b = toScreen(cam, W, H, link.to); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke(); ctx.globalAlpha = 1;
    }
    // Selection of tracks, vias, zones.
    const sel = s.selected;
    if (sel?.type === 'track' && p.tracks[sel.index]) { const t = p.tracks[sel.index]; ctx.fillStyle = '#ffffff'; ctx.globalAlpha = 0.6; for (let i = 1; i < t.points.length; i++) strokeSeg(ctx, cam, W, H, t.points[i - 1], t.points[i], t.width + 0.25); ctx.globalAlpha = 1; ctx.fillStyle = LAYER_COLORS[t.layer]; for (let i = 1; i < t.points.length; i++) strokeSeg(ctx, cam, W, H, t.points[i - 1], t.points[i], t.width); }
    if (sel?.type === 'via' && p.vias[sel.index]) { const v = p.vias[sel.index]; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; const [x, y] = toScreen(cam, W, H, [v.x, v.y]); ctx.beginPath(); ctx.arc(x, y, (v.diameter ?? 0.6) / 2 * cam.k + 3, 0, Math.PI * 2); ctx.stroke(); }
    if (sel?.type === 'zone' && p.zones[sel.index]) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); pathPoly(ctx, cam, W, H, p.zones[sel.index].polygon); ctx.stroke(); ctx.setLineDash([]); }
    // DRC markers.
    if (s.issues && visible(s, 'drc')) {
      for (const issue of s.issues.filter((i) => i.x || i.y)) {
        const [x, y] = toScreen(cam, W, H, [issue.x, issue.y]);
        ctx.strokeStyle = issue.severity === 'error' ? '#ff4d4d' : '#ffb020'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
        if (s.selectedIssue === issue) { ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.stroke(); }
      }
    }
    paintToolPreview(ctx, s, cam, W, H);
  }
  function paintToolPreview(ctx, s, cam, W, H) {
    const p = s.project;
    if (tool === 'route' && route) {
      const pts = [...route.points, ...postureTo(route.points.at(-1), cursor)];
      ctx.fillStyle = LAYER_COLORS[route.layer]; ctx.globalAlpha = 0.8;
      for (let i = 1; i < pts.length; i++) strokeSeg(ctx, cam, W, H, pts[i - 1], pts[i], route.width);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      for (let i = 1; i < pts.length; i++) { const a = toScreen(cam, W, H, pts[i - 1]), b = toScreen(cam, W, H, pts[i]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    if (tool === 'zone' && zoneDraft.length) {
      ctx.strokeStyle = LAYER_COLORS[s.activeLayer]; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
      pathPoly(ctx, cam, W, H, [...zoneDraft, cursor]); ctx.stroke(); ctx.setLineDash([]);
    }
    if (tool === 'measure' && measureFrom) {
      const a = toScreen(cam, W, H, measureFrom), b = toScreen(cam, W, H, cursor);
      ctx.strokeStyle = '#ffe066'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      const d = Math.hypot(cursor[0] - measureFrom[0], cursor[1] - measureFrom[1]);
      ctx.font = '600 12px ui-sans-serif, sans-serif'; ctx.fillStyle = '#ffe066'; ctx.textAlign = 'left';
      ctx.fillText(`${d.toFixed(3)} mm  (dx ${(cursor[0] - measureFrom[0]).toFixed(2)}, dy ${(cursor[1] - measureFrom[1]).toFixed(2)})`, b[0] + 10, b[1] - 10);
    }
    if (tool === 'place' && placing) {
      const comp = { ...placing, x: cursor[0], y: cursor[1] };
      const fp = eng.footprintOf(comp);
      ctx.globalAlpha = 0.75;
      for (const pad of fp.pads) {
        const [x, y] = eng.place(comp, [pad.x, pad.y]);
        ctx.fillStyle = pad.type === 'smd' ? LAYER_COLORS['F.Cu'] : TH_COLOR;
        fillGeom(ctx, cam, W, H, pad.shape === 'circle' ? { circle: [x, y], r: pad.w / 2 } : { poly: eng.rectPoly(x, y, pad.w, pad.h, comp.rot ?? 0) });
      }
      ctx.globalAlpha = 1;
      const c = fp.courtyard; ctx.strokeStyle = '#ffffff'; ctx.setLineDash([4, 3]);
      const [cx, cy] = eng.place(comp, [c.x ?? 0, c.y ?? 0]); pathPoly(ctx, cam, W, H, eng.rectPoly(cx, cy, c.w, c.h, comp.rot ?? 0)); ctx.stroke(); ctx.setLineDash([]);
    }
    // The cursor cross.
    if (['route', 'via', 'zone', 'text', 'measure', 'place'].includes(tool)) {
      const [x, y] = toScreen(cam, W, H, cursor);
      ctx.strokeStyle = '#ffffff90'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 10, y); ctx.lineTo(x + 10, y); ctx.moveTo(x, y - 10); ctx.lineTo(x, y + 10); ctx.stroke();
    }
  }
  function paintStatus(s) {
    const p = s.project;
    const conn = connOf(s);
    const errors = s.issues ? s.issues.filter((i) => i.severity === 'error').length : null;
    const hover = hoverInfo ? ` · ${hoverInfo}` : '';
    ui.status.replaceChildren(
      el('strong', {}, `X ${cursor[0].toFixed(2)}  Y ${cursor[1].toFixed(2)} mm`),
      ` · ${p.board.width}×${p.board.height} mm · ${p.board.layers} layers · ${p.components.length} parts · ${p.nets.length} nets · `,
      el('span', { class: conn.ratsnest.length ? 'pcb-warn' : 'pcb-ok' }, conn.ratsnest.length ? `${conn.ratsnest.length} unrouted` : 'all routed'),
      errors === null ? '' : el('span', { class: errors ? 'pcb-bad' : 'pcb-ok' }, ` · DRC ${errors ? errors + ' errors' : 'clean'}`),
      hover);
  }

  // ----- Schematic: symbols from the parts, net labels on the pins, power symbols -----
  const PIN = 2.54;
  const isPower = (net) => /^(GND|AGND|DGND|PGND|VSS|VCC|VDD|VBUS|VIN|VBAT|\+?\d+V\d*|\+?\d+V|\+3V3|\+5V|\+12V|3V3|5V)$/i.test(net ?? '');
  const isGround = (net) => /^(GND|AGND|DGND|PGND|VSS|0V)$/i.test(net ?? '');
  // A KiCad symbol (Y up in its file): pins at their connection points, the drawing, several units side by side.
  function kicadSymbol(comp, sym, netOfPin) {
    const pins = [], shapes = [];
    const units = [...new Set([...sym.pins.map((p) => p.unit), ...sym.shapes.map((g) => g.unit)].filter((u) => u > 0))].sort((a, b) => a - b);
    if (!units.length) units.push(1);
    const bounds = (unit) => {
      const pts = [...sym.pins.filter((p) => p.unit === unit || p.unit === 0).map((p) => [p.x, p.y]), ...sym.shapes.filter((g) => g.unit === unit || g.unit === 0).flatMap((g) => g.kind === 'rect' ? [g.a, g.b] : g.kind === 'poly' ? g.pts : g.kind === 'circle' ? [[g.c[0] - g.r, g.c[1] - g.r], [g.c[0] + g.r, g.c[1] + g.r]] : g.kind === 'arc' ? [g.a, g.b, g.m].filter(Boolean) : [])];
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      return xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : [-2.54, -2.54, 2.54, 2.54];
    };
    let offset = 0;
    const flip = ([x, y]) => [x, -y];
    units.forEach((unit, index) => {
      const b = bounds(unit);
      const shift = index ? offset - b[0] : 0;
      for (const g of sym.shapes.filter((x) => x.unit === unit || (x.unit === 0 && index === 0))) {
        const move = (q) => (q ? flip([q[0] + shift, q[1]]) : q);
        shapes.push({ ...g, a: move(g.a), b: move(g.b), m: move(g.m), c: move(g.c), at: move(g.at), pts: g.pts?.map(move) });
      }
      for (const pin of sym.pins.filter((x) => x.unit === unit || (x.unit === 0 && index === 0))) {
        const a = (pin.angle * Math.PI) / 180;
        const [x, y] = flip([pin.x + shift, pin.y]);
        // Outward from the body: opposite of the pin's direction (KiCad: angle 0 points right, into the body on the right).
        pins.push({ num: pin.num, name: pin.name === '~' ? '' : pin.name, type: pin.type, hidden: pin.hidden, x, y, length: pin.length, dx: -Math.round(Math.cos(a)), dy: Math.round(Math.sin(a)), net: netOfPin(pin.num) });
      }
      offset = (index ? offset + (b[2] - b[0]) : b[2]) + 7.62;
    });
    const xs = [...pins.map((q) => q.x), ...shapes.flatMap((g) => [g.a?.[0], g.b?.[0], g.c?.[0]].filter((v) => v !== undefined))];
    const ys = [...pins.map((q) => q.y), ...shapes.flatMap((g) => [g.a?.[1], g.b?.[1], g.c?.[1]].filter((v) => v !== undefined))];
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    return { kind: 'kicad', w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), cx, cy, pins, shapes, units: units.length };
  }
  function symbolOf(comp, netOfPin, project) {
    const kicadSym = comp.symbol && project?.symbols?.[comp.symbol];
    if (kicadSym?.pins?.length) return kicadSymbol(comp, kicadSym, netOfPin);
    const fp = eng.footprintOf(comp);
    const kind = lib.symbolKind(comp.ref, fp);
    const nums = [...new Set(fp.pads.map((pad) => pad.num).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const names = comp.pinNames ?? {};
    if (['resistor', 'capacitor', 'capacitor-polarized', 'inductor', 'diode', 'led', 'fuse', 'crystal', 'switch', 'battery'].includes(kind) && nums.length <= 2) {
      return { kind, w: 7.62, h: 2.54 * 1.6, pins: [{ num: nums[0] ?? '1', x: -5.08, y: 0, dx: -1 }, { num: nums[1] ?? '2', x: 5.08, y: 0, dx: 1 }].map((pin) => ({ ...pin, name: names[pin.num] ?? '', net: netOfPin(pin.num) })) };
    }
    if (kind === 'testpoint') return { kind, w: 2.54, h: 2.54, pins: [{ num: nums[0] ?? '1', x: 0, y: 2.54, dy: 1, net: netOfPin(nums[0] ?? '1'), name: '' }] };
    if (kind === 'none') return null;
    // A box: power pins on top and bottom when named, the rest split left / right.
    const pins = nums.map((num) => ({ num, name: names[num] ?? '', net: netOfPin(num) }));
    let left = [], right = [];
    if (kind === 'connector') left = pins;
    else {
      const half = Math.ceil(pins.length / 2);
      left = pins.slice(0, half); right = pins.slice(half).reverse();
    }
    const rows = Math.max(left.length, right.length, 1);
    const longest = Math.max(4, ...pins.map((pin) => (pin.name || pin.num).length));
    const w = kind === 'connector' ? Math.max(5.08, longest * 1.1 + 2.54) : Math.max(10.16, Math.ceil((longest * 2 * 1.15 + 5) / PIN) * PIN);
    const h = rows * PIN + PIN;
    const out = [];
    left.forEach((pin, i) => out.push({ ...pin, x: -w / 2 - PIN, y: -h / 2 + PIN + i * PIN, dx: -1 }));
    right.forEach((pin, i) => out.push({ ...pin, x: w / 2 + PIN, y: -h / 2 + PIN + i * PIN, dx: 1 }));
    return { kind: kind === 'connector' ? 'connector' : 'box', w, h, pins: out };
  }
  function schematicLayout(s) {
    const p = s.project;
    const pos = (p.schematic ??= { positions: {} }).positions ??= {};
    const index = eng.netIndex(p);
    const symbols = new Map();
    for (const comp of p.components) {
      const sym = symbolOf(comp, (num) => index.get(comp.ref + '.' + num) ?? '', p);
      if (sym) symbols.set(comp.ref, sym);
    }
    // Parts without a place get one: boxes in a row, connectors on the left, small parts in columns on the right.
    const missing = p.components.filter((comp) => symbols.has(comp.ref) && !pos[comp.ref]);
    if (missing.length) {
      // Like a tidy KiCad sheet: the big symbols (connectors first, then chips) in a row, each with the small parts it
      // serves in columns beside it, and small parts that serve nothing in a row underneath.
      const natural = (a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true });
      const big = (c) => { const sym = symbols.get(c.ref); return sym && (sym.kind === 'box' || sym.kind === 'connector' || (sym.kind === 'kicad' && (sym.w > 9 || sym.h > 12))); };
      const isConn = (c) => /^(J|P|CN|USB)\d/i.test(c.ref);
      const chips = p.components.filter((c) => symbols.has(c.ref) && big(c)).sort((a, b) => Number(isConn(b)) - Number(isConn(a)) || natural(a, b));
      const netsOf = (ref) => new Set(p.nets.filter((n) => n.pins.some((pin) => pin.split('.')[0] === ref)).map((n) => n.name));
      const satellites = new Map(chips.map((c) => [c.ref, []]));
      const loose = [];
      for (const comp of missing.filter((c) => !big(c)).sort(natural)) {
        const mine = netsOf(comp.ref);
        const score = (chip) => { const theirs = netsOf(chip.ref); let v = 0; for (const n of mine) if (theirs.has(n)) v += isPower(n) ? 1 : 10; return v; };
        const anchor = chips.map((chip) => [chip, score(chip)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
        if (anchor) satellites.get(anchor.ref).push(comp); else loose.push(comp);
      }
      let x = 0, bottom = 0;
      for (const chip of chips) {
        const sym = symbols.get(chip.ref);
        const mine = satellites.get(chip.ref);
        const cols = Math.ceil(mine.length / 5);
        if (!pos[chip.ref]) pos[chip.ref] = [round(x + sym.w / 2 - (sym.cx ?? 0), PIN), round(-(sym.cy ?? 0), PIN)];
        const [cx] = pos[chip.ref];
        mine.forEach((comp, n) => { pos[comp.ref] = [round(cx + (sym.cx ?? 0) + sym.w / 2 + 22 + Math.floor(n / 5) * 17, PIN), round(-sym.h / 2 + 4 + (n % 5) * 11.43, PIN)]; });
        x += sym.w + 34 + cols * 17;
        bottom = Math.max(bottom, sym.h / 2, mine.length ? -sym.h / 2 + 4 + (Math.min(5, mine.length) - 1) * 11.43 + 6 : 0);
      }
      loose.forEach((comp, n) => { pos[comp.ref] = [round(n * 15, PIN), round(bottom + 22, PIN)]; });
    }
    return { symbols, pos };
  }
  function schBounds(s) {
    const { symbols, pos } = schematicLayout(s);
    let box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [ref, sym] of symbols) { const [x0, y0] = pos[ref]; const x = x0 + (sym.cx ?? 0), y = y0 + (sym.cy ?? 0); box = [Math.min(box[0], x - sym.w / 2 - 18), Math.min(box[1], y - sym.h / 2 - 10), Math.max(box[2], x + sym.w / 2 + 18), Math.max(box[3], y + sym.h / 2 + 10)]; }
    return Number.isFinite(box[0]) ? box : [-40, -30, 40, 30];
  }
  function paintSchematic(ctx, s, cam, W, H) {
    const { symbols, pos } = schematicLayout(s);
    const k = cam.k;
    const S = (x, y) => toScreen(cam, W, H, [x, y]);
    // Grid.
    let step = PIN; while (step * k < 10) step *= 2;
    const [x0, y0] = toWorld(cam, W, H, 0, 0), [x1, y1] = toWorld(cam, W, H, W, H);
    ctx.fillStyle = '#ffffff1c';
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) { const [sx, sy] = S(x, y); ctx.fillRect(Math.round(sx), Math.round(sy), 1, 1); }
    const body = '#d27b7b', fill = '#2b2224', wire = '#3fae49', label = '#7cc4ff', power = '#e3a54e', text = '#e6e6e9';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const line = (pts, color, width = 0.18) => { ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, width * k); ctx.beginPath(); pts.forEach(([x, y], i) => { const [sx, sy] = S(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); ctx.stroke(); };
    const write = (str, x, y, size, color, align = 'center', weight = 500) => { if (size * k < 4) return; ctx.font = `${weight} ${size * k}px ui-sans-serif, sans-serif`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; const [sx, sy] = S(x, y); ctx.fillText(str, sx, sy); };
    for (const comp of s.project.components) {
      const sym = symbols.get(comp.ref);
      if (!sym) continue;
      const [cx, cy] = pos[comp.ref];
      const selected = s.selected?.type === 'comp' && s.selected.ref === comp.ref;
      if (sym.kind === 'kicad') {
        for (const g of sym.shapes) {
          const at = (q) => [cx + q[0], cy + q[1]];
          ctx.strokeStyle = selected ? '#ffffff' : body; ctx.lineWidth = Math.max(1, 0.2 * k);
          const filled = g.fill === 'background' || g.fill === 'outline';
          ctx.fillStyle = g.fill === 'outline' ? body : fill;
          if (g.kind === 'rect' && g.a && g.b) { const [x1, y1] = S(...at(g.a)), [x2, y2] = S(...at(g.b)); if (filled) ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); }
          else if (g.kind === 'poly' && g.pts?.length) { ctx.beginPath(); g.pts.forEach((q, i) => { const [x, y] = S(...at(q)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (filled) { ctx.closePath(); ctx.fill(); } ctx.stroke(); }
          else if (g.kind === 'circle' && g.c) { const [x, y] = S(...at(g.c)); ctx.beginPath(); ctx.arc(x, y, g.r * k, 0, Math.PI * 2); if (filled) ctx.fill(); ctx.stroke(); }
          else if (g.kind === 'arc' && g.a && g.b) { const pts = [g.a, g.m ?? g.b, g.b].map((q) => S(...at(q))); ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.quadraticCurveTo(2 * pts[1][0] - (pts[0][0] + pts[2][0]) / 2, 2 * pts[1][1] - (pts[0][1] + pts[2][1]) / 2, pts[2][0], pts[2][1]); ctx.stroke(); }
          else if (g.kind === 'text' && g.at) write(g.text, ...at(g.at), 1.1, '#c9a0a0');
        }
        const top = cy + sym.cy - sym.h / 2, bottom = cy + sym.cy + sym.h / 2;
        write(comp.ref, cx + sym.cx - sym.w / 2, top - 1.4, 1.3, text, 'left', 700);
        write(comp.value ?? '', cx + sym.cx - sym.w / 2, bottom + 1.4, 1.15, '#a1a1aa', 'left');
      }
      // Pins, wires to their net labels.
      for (const pin of sym.pins) {
        const px = cx + pin.x, py = cy + pin.y;
        const len = pin.length ?? PIN;
        const ix = px - (pin.dx ?? 0) * len, iy = py - (pin.dy ?? 0) * len;
        if (!pin.hidden) line([[ix, iy], [px, py]], body, 0.15);
        if (sym.kind === 'kicad' && !pin.hidden) {
          if (pin.dy) write(pin.num, px + 0.6, (ix + px) / 2 + 0.0, 0.9, '#c9a0a0', 'left');
          else write(pin.num, (ix + px) / 2, py - 0.55, 0.9, '#c9a0a0');
          if (pin.name && pin.name !== pin.num) write(pin.name, ix - (pin.dx ?? 0) * 0.6, iy - (pin.dy ?? 0) * 0.9, 1.1, text, (pin.dx ?? 0) < 0 ? 'left' : (pin.dx ?? 0) > 0 ? 'right' : 'center');
        }
        if (sym.kind === 'box' || sym.kind === 'connector') {
          write(pin.num, (ix + px) / 2, py - 0.55, 0.9, '#c9a0a0');
          if (pin.name) write(pin.name, ix - (pin.dx ?? 0) * 0.7, py, 1.15, text, (pin.dx ?? 0) < 0 ? 'left' : 'right');
        }
        if (!pin.net) { if ((comp.nc ?? []).includes(pin.num)) { const [sx, sy] = S(px, py); ctx.strokeStyle = '#6b8cff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(sx - 4, sy - 4); ctx.lineTo(sx + 4, sy + 4); ctx.moveTo(sx + 4, sy - 4); ctx.lineTo(sx - 4, sy + 4); ctx.stroke(); } continue; }
        const dir = pin.dx ?? 0, dy = pin.dy ?? 0;
        const ex = px + dir * PIN, ey = py + dy * PIN;
        line([[px, py], [ex, ey]], wire, 0.15);
        const highlight = s.highlightNet === pin.net;
        // Up / down pins (test points) get KiCad power symbols; side pins a label flag, coloured by kind (ground, power, signal).
        if (dy && isGround(pin.net)) {
          line([[ex, ey], [ex, ey + 1.27]], power);
          line([[ex - 1.27, ey + 1.27], [ex + 1.27, ey + 1.27]], power, 0.22);
          line([[ex - 0.8, ey + 1.75], [ex + 0.8, ey + 1.75]], power, 0.22);
          line([[ex - 0.35, ey + 2.2], [ex + 0.35, ey + 2.2]], power, 0.22);
        } else {
          const tw = pin.net.length * 0.75 + 1.4;
          const sx = dir >= 0 ? ex : ex - tw;
          const shape = [[sx, ey - 0.75], [sx + tw, ey - 0.75], [sx + tw + (dir >= 0 ? 0.75 : 0), ey], [sx + tw, ey + 0.75], [sx, ey + 0.75], [sx - (dir < 0 ? 0.75 : 0), ey]];
          const tone = isGround(pin.net) ? '#a3a9b5' : isPower(pin.net) ? power : label;
          ctx.fillStyle = highlight ? '#1d3a57' : isGround(pin.net) ? '#1c1e23' : isPower(pin.net) ? '#2a2216' : '#16202b';
          ctx.beginPath(); shape.forEach(([x, y], i) => { const [a, b] = S(x, y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.closePath(); ctx.fill();
          line([...shape, shape[0]], highlight ? '#ffffff' : tone, 0.12);
          write(pin.net, sx + tw / 2, ey, 1.1, highlight ? '#ffffff' : tone, 'center', 600);
        }
      }
      // The body (a KiCad symbol drew its own above).
      if (sym.kind === 'kicad') continue;
      const [bx, by] = S(cx - sym.w / 2, cy - sym.h / 2);
      ctx.strokeStyle = selected ? '#ffffff' : body; ctx.lineWidth = Math.max(1, 0.25 * k);
      if (sym.kind === 'box' || sym.kind === 'connector') {
        ctx.fillStyle = fill; ctx.fillRect(bx, by, sym.w * k, sym.h * k); ctx.strokeRect(bx, by, sym.w * k, sym.h * k);
        write(comp.ref, cx - sym.w / 2, cy - sym.h / 2 - 1.2, 1.3, text, 'left', 700);
        write(comp.value ?? '', cx - sym.w / 2, cy + sym.h / 2 + 1.2, 1.15, '#a1a1aa', 'left');
      } else {
        drawTwoPin(ctx, sym.kind, cx, cy, S, k, selected ? '#ffffff' : body, fill);
        write(comp.ref, cx, cy - 2.4, 1.2, text, 'center', 700);
        write(comp.value ?? '', cx, cy + 2.5, 1.1, '#a1a1aa');
      }
    }
    // Title block.
    const box = schBounds(s);
    const [tx, ty] = S(box[2] - 36, box[3] + 2);
    if (k * 36 > 120) {
      ctx.strokeStyle = '#5a5f6b'; ctx.lineWidth = 1; ctx.strokeRect(tx, ty, 36 * k, 9 * k);
      write(s.project.title, box[2] - 35, box[3] + 4.5, 1.6, text, 'left', 700);
      write(`Relay PCB Design · ${new Date().toLocaleDateString('en-GB')} · Rev 1`, box[2] - 35, box[3] + 8, 1.1, '#a1a1aa', 'left');
    }
  }
  function drawTwoPin(ctx, kind, cx, cy, S, k, color, fill) {
    const line = (pts, width = 0.2) => { ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, width * k); ctx.beginPath(); pts.forEach(([x, y], i) => { const [sx, sy] = S(cx + x, cy + y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); ctx.stroke(); };
    const lead = (a, b) => { line([[-2.54, 0], [a, 0]]); line([[b, 0], [2.54, 0]]); };
    if (kind === 'resistor' || kind === 'fuse') { lead(-1.9, 1.9); const [x, y] = S(cx - 1.9, cy - 0.7); ctx.fillStyle = fill; ctx.fillRect(x, y, 3.8 * k, 1.4 * k); ctx.strokeRect(x, y, 3.8 * k, 1.4 * k); if (kind === 'fuse') line([[-1.9, 0], [1.9, 0]], 0.12); }
    else if (kind === 'capacitor' || kind === 'capacitor-polarized') { lead(-0.4, 0.4); line([[-0.4, -1.3], [-0.4, 1.3]], 0.3); if (kind === 'capacitor') line([[0.4, -1.3], [0.4, 1.3]], 0.3); else { line([[0.6, -1.3], [0.3, 0], [0.6, 1.3]], 0.3); line([[-1.6, -1.2], [-0.9, -1.2]]); line([[-1.25, -1.55], [-1.25, -0.85]]); } }
    else if (kind === 'inductor') { lead(-2, 2); ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, 0.2 * k); for (let i = 0; i < 4; i++) { const [x, y] = S(cx - 1.5 + i, cy); ctx.beginPath(); ctx.arc(x, y, 0.5 * k, Math.PI, 0); ctx.stroke(); } }
    else if (kind === 'diode' || kind === 'led') { lead(-0.9, 0.9); line([[0.9, -0.9], [0.9, 0.9]], 0.25); line([[-0.9, -0.9], [-0.9, 0.9], [0.9, 0], [-0.9, -0.9]]); if (kind === 'led') { line([[0.2, -1.3], [1.0, -2.1]], 0.12); line([[0.8, -1.1], [1.6, -1.9]], 0.12); } }
    else if (kind === 'crystal') { lead(-1.1, 1.1); line([[-1.1, -1.2], [-1.1, 1.2]], 0.25); line([[1.1, -1.2], [1.1, 1.2]], 0.25); const [x, y] = S(cx - 0.6, cy - 0.9); ctx.strokeRect(x, y, 1.2 * k, 1.8 * k); }
    else if (kind === 'switch') { lead(-1.3, 1.3); line([[-1.3, 0], [1.2, -1.0]]); }
    else if (kind === 'battery') { lead(-0.4, 0.4); line([[-0.4, -1.4], [-0.4, 1.4]], 0.25); line([[0.4, -0.7], [0.4, 0.7]], 0.4); }
    else lead(-1, 1);
  }

  // ===================================================== Interaction =====================================================
  let tool = 'select', cursor = [0, 0], hoverInfo = '';
  let route = null, zoneDraft = [], measureFrom = null, placing = null, drag = null;
  function setTool(id) {
    tool = id;
    for (const [key, btn] of Object.entries(ui.toolBtns)) btn.setAttribute('aria-pressed', String(key === id || (id === 'place' && key === 'add')));
    route = null; zoneDraft = []; measureFrom = null; if (id !== 'place') placing = null;
    ui.canvas.style.cursor = id === 'select' ? 'default' : 'crosshair';
    draw();
  }
  function toolAction(id) {
    const s = current; if (!s) return;
    if (['select', 'route', 'via', 'zone', 'text', 'measure'].includes(id)) return setTool(id);
    if (id === 'add') return openLibrary(s);
    if (id === 'rotate') return rotateSelection(s);
    if (id === 'flip') return flipSelection(s);
    if (id === 'delete') return deleteSelection(s);
    if (id === 'fit') return fitView(s);
  }
  const snap = (v) => { const g = +ui.gridSelect.value; return round(Math.round(v / g) * g, 0.0001); };
  // 45-degree routing: straight first, then the diagonal.
  function postureTo(from, to) {
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax < 1e-6 || ay < 1e-6 || Math.abs(ax - ay) < 1e-6) return [to];
    const d = Math.min(ax, ay);
    const mid = ax > ay ? [to[0] - Math.sign(dx) * d, from[1]] : [from[0], to[1] - Math.sign(dy) * d];
    return [mid, to];
  }
  function hitPad(s, at) { return padsOf(s).find((pad) => eng.gap(pad.geom, { circle: at, r: 0 }) <= 0 && (pad.layers.includes(s.activeLayer) || pad.type !== 'smd')) ?? padsOf(s).find((pad) => eng.gap(pad.geom, { circle: at, r: 0 }) <= 0); }
  function pick(s, at) {
    const p = s.project;
    const tol = 4 / camOf(s).k;
    if (s.view === 'sch') {
      const { symbols, pos } = schematicLayout(s);
      for (const comp of [...p.components].reverse()) { const sym = symbols.get(comp.ref); if (!sym) continue; const x = pos[comp.ref][0] + (sym.cx ?? 0), y = pos[comp.ref][1] + (sym.cy ?? 0); if (Math.abs(at[0] - x) <= sym.w / 2 + 1 && Math.abs(at[1] - y) <= sym.h / 2 + 1) return { type: 'comp', ref: comp.ref }; }
      return null;
    }
    const via = p.vias.findIndex((v) => Math.hypot(v.x - at[0], v.y - at[1]) <= (v.diameter ?? 0.6) / 2 + tol);
    if (via >= 0) return { type: 'via', index: via };
    const pad = hitPad(s, at);
    const trackHit = (layerFirst) => p.tracks.findIndex((t) => (layerFirst ? t.layer === s.activeLayer : true) && visible(s, t.layer) && t.points.some((pt, i) => i && eng.pointSeg(at, t.points[i - 1], pt) <= t.width / 2 + tol));
    const track = trackHit(true) >= 0 ? trackHit(true) : trackHit(false);
    if (pad && track < 0) return { type: 'comp', ref: pad.ref, pad };
    if (track >= 0) return { type: 'track', index: track };
    for (const comp of [...p.components].reverse()) {
      const fp = eng.footprintOf(comp), c = fp.courtyard;
      const [cx, cy] = eng.place(comp, [c.x ?? 0, c.y ?? 0]);
      if (eng.inPoly(at, eng.rectPoly(cx, cy, c.w, c.h, comp.rot ?? 0))) return { type: 'comp', ref: comp.ref };
    }
    const zone = p.zones.findIndex((z) => visible(s, z.layer) && eng.inPoly(at, z.polygon));
    if (zone >= 0) return { type: 'zone', index: zone };
    return null;
  }
  // Selecting something also lights up its net; the side panel shows it (Parts and Nets stay where they are).
  function select(s, item) {
    s.selected = item;
    s.highlightNet = item?.pad?.net || (item?.type === 'track' ? s.project.tracks[item.index]?.net : item?.type === 'via' ? s.project.vias[item.index]?.net : null) || null;
    if (item && !['inspect', 'parts', 'nets'].includes(s.hudTab)) setHud(s, 'inspect'); else renderHud(s);
    draw();
  }
  function bindCanvas() {
    const canvas = ui.canvas;
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const world = (e) => { const [sx, sy] = local(e); return toWorld(camOf(current), canvas.clientWidth, canvas.clientHeight, sx, sy); };
    canvas.addEventListener('wheel', (e) => {
      if (!current) return;
      e.preventDefault();
      const cam = camOf(current);
      const before = world(e);
      cam.k = Math.max(0.3, Math.min(400, cam.k * Math.pow(1.0015, -e.deltaY)));
      const after = world(e);
      cam.cx += before[0] - after[0]; cam.cy += before[1] - after[1];
      draw();
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      const s = current; if (!s) return;
      canvas.focus();
      const at = world(e);
      const pan = e.button === 1 || e.button === 2;
      if (pan) { drag = { pan: true, x: e.clientX, y: e.clientY, cam: { ...camOf(s) } }; canvas.setPointerCapture(e.pointerId); return; }
      if (e.button !== 0) return;
      if (s.view === 'sch') {
        const hit = pick(s, at);
        select(s, hit);
        if (hit?.type === 'comp') { const pos = schematicLayout(s).pos; drag = { sch: hit.ref, start: at, from: [...pos[hit.ref]], moved: false }; }
        else drag = { pan: true, x: e.clientX, y: e.clientY, cam: { ...camOf(s) } };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (tool === 'select') {
        const hit = pick(s, at);
        select(s, hit);
        if (hit?.type === 'comp') { const comp = s.project.components.find((c) => c.ref === hit.ref); drag = { comp: hit.ref, start: at, from: [comp.x, comp.y], moved: false }; }
        else drag = { pan: true, x: e.clientX, y: e.clientY, cam: { ...camOf(s) } };
        canvas.setPointerCapture(e.pointerId);
      } else clickTool(s, at, e);
    });
    canvas.addEventListener('pointermove', (e) => {
      const s = current; if (!s) return;
      const at = world(e);
      cursor = s.view === 'pcb' && tool !== 'select' ? snapCursor(s, at) : at;
      if (drag?.pan) { const cam = camOf(s); cam.cx = drag.cam.cx - (e.clientX - drag.x) / cam.k; cam.cy = drag.cam.cy - (e.clientY - drag.y) / cam.k; }
      else if (drag?.comp) {
        const comp = s.project.components.find((c) => c.ref === drag.comp);
        if (comp) {
          if (!drag.moved) { s.undo.push(JSON.stringify(s.project)); s.redo = []; drag.moved = true; }
          comp.x = snap(drag.from[0] + at[0] - drag.start[0]); comp.y = snap(drag.from[1] + at[1] - drag.start[1]);
          version++;
        }
      } else if (drag?.sch) {
        const pos = schematicLayout(s).pos;
        drag.moved = true;
        pos[drag.sch] = [round(drag.from[0] + at[0] - drag.start[0], PIN), round(drag.from[1] + at[1] - drag.start[1], PIN)];
      }
      const pad = s.view === 'pcb' ? hitPad(s, at) : null;
      hoverInfo = pad ? `${pad.ref}.${pad.num}${s.project.components.find((c) => c.ref === pad.ref)?.pinNames?.[pad.num] ? ' (' + s.project.components.find((c) => c.ref === pad.ref).pinNames[pad.num] + ')' : ''} · ${pad.net || 'no net'}` : '';
      draw();
    });
    canvas.addEventListener('pointerup', () => {
      const s = current;
      if (drag?.comp && drag.moved) { version++; s.issues = null; refreshAll(s); saveSession(s); }
      if (drag?.sch && drag.moved) saveSession(s);
      drag = null;
    });
    canvas.addEventListener('dblclick', () => { if (tool === 'route' && route) finishRoute(current); if (tool === 'zone' && zoneDraft.length >= 3) void finishZone(current); });
    canvas.addEventListener('keydown', (e) => onKey(e));
  }
  function snapCursor(s, at) {
    const pad = hitPad(s, at);
    if (pad && tool === 'route') return [pad.x, pad.y];
    return [snap(at[0]), snap(at[1])];
  }
  function clickTool(s, at, e) {
    const p = s.project;
    if (tool === 'place' && placing) {
      const comp = { ...placing, x: snap(at[0]), y: snap(at[1]) };
      change(s, (proj) => proj.components.push(comp));
      select(s, { type: 'comp', ref: comp.ref });
      if (e.shiftKey) { placing = { ...placing, ref: nextRef(p, placing.ref.replace(/\d+$/, '')) }; } else setTool('select');
      return;
    }
    if (tool === 'route') {
      const point = cursor;
      if (!route) {
        const pad = hitPad(s, at);
        const trackNet = !pad ? p.tracks.find((t) => t.layer === s.activeLayer && t.points.some((pt, i) => i && eng.pointSeg(at, t.points[i - 1], pt) <= t.width / 2 + 0.1))?.net : null;
        const viaNet = !pad && !trackNet ? p.vias.find((v) => Math.hypot(v.x - at[0], v.y - at[1]) <= (v.diameter ?? 0.6) / 2)?.net : null;
        const net = pad?.net ?? trackNet ?? viaNet ?? '';
        const layer = pad && pad.type === 'smd' ? pad.layers[0] : s.activeLayer;
        if (layer !== s.activeLayer) { s.activeLayer = layer; ui.layerSelect.value = layer; }
        route = { net, layer, width: netWidth(p, net), points: [pad ? [pad.x, pad.y] : point] };
        s.highlightNet = net || null;
        draw();
        return;
      }
      const target = hitPad(s, at);
      if (target && route.net && target.net && target.net !== route.net) { say(`That pad is on net ${target.net}, not ${route.net}.`, 'error'); return; }
      route.points.push(...postureTo(route.points.at(-1), point));
      if (target && (target.net === route.net || !route.net) && route.points.length > 1 && !(target.x === route.points[0][0] && target.y === route.points[0][1])) finishRoute(s);
      draw();
      return;
    }
    if (tool === 'via') {
      const track = p.tracks.find((t) => t.points.some((pt, i) => i && eng.pointSeg(at, t.points[i - 1], pt) <= t.width / 2 + 0.1));
      change(s, (proj) => proj.vias.push({ net: track?.net ?? '', x: cursor[0], y: cursor[1], diameter: proj.rules.viaDiameter, drill: proj.rules.viaDrill }));
      return;
    }
    if (tool === 'zone') {
      if (zoneDraft.length >= 3 && Math.hypot(zoneDraft[0][0] - cursor[0], zoneDraft[0][1] - cursor[1]) < 4 / camOf(s).k) { void finishZone(s); return; }
      zoneDraft.push(cursor); draw(); return;
    }
    if (tool === 'text') { void addText(s, cursor); return; }
    if (tool === 'measure') { measureFrom = measureFrom ? null : cursor; draw(); }
  }
  function finishRoute(s) {
    if (!route) return;
    const pts = route.points.filter((pt, i, all) => !i || Math.hypot(pt[0] - all[i - 1][0], pt[1] - all[i - 1][1]) > 1e-6);
    if (pts.length >= 2) change(s, (p) => p.tracks.push({ net: route.net, layer: route.layer, width: route.width, points: pts }));
    route = null;
    draw();
  }
  function routeVia(s) {
    if (!route) return;
    const at = route.points.at(-1);
    const pts = [...route.points];
    const layers = copperOf(s);
    const next = layers[(layers.indexOf(route.layer) === 0 ? layers.length - 1 : 0)];
    change(s, (p) => { if (pts.length >= 2) p.tracks.push({ net: route.net, layer: route.layer, width: route.width, points: pts }); p.vias.push({ net: route.net, x: at[0], y: at[1], diameter: p.rules.viaDiameter, drill: p.rules.viaDrill }); });
    route = { ...route, layer: next, points: [at] };
    s.activeLayer = next; ui.layerSelect.value = next;
    draw();
  }
  async function finishZone(s) {
    const polygon = zoneDraft.slice();
    zoneDraft = [];
    const nets = s.project.nets.map((n) => n.name);
    const values = await askDialog('Copper zone', [{ id: 'net', label: 'Net', type: 'select', options: nets.length ? nets : [''], value: nets.includes('GND') ? 'GND' : nets[0] ?? '' }, { id: 'layer', label: 'Layer', type: 'select', options: copperOf(s), value: s.activeLayer }]);
    if (!values) { draw(); return; }
    change(s, (p) => p.zones.push({ net: values.net, layer: values.layer, polygon }));
  }
  async function addText(s, at) {
    const values = await askDialog('Silkscreen text', [{ id: 'text', label: 'Text', value: '' }, { id: 'size', label: 'Size (mm)', type: 'number', value: 1.2 }, { id: 'layer', label: 'Layer', type: 'select', options: ['F.SilkS', 'B.SilkS'], value: 'F.SilkS' }]);
    if (!values?.text?.trim()) return;
    change(s, (p) => p.texts.push({ text: values.text.trim(), x: at[0], y: at[1], size: +values.size || 1.2, layer: values.layer }));
  }
  function rotateSelection(s) {
    const sel = s.selected;
    if (tool === 'place' && placing) { placing.rot = ((placing.rot ?? 0) + 90) % 360; draw(); return; }
    if (sel?.type !== 'comp') return;
    change(s, (p) => { const c = p.components.find((x) => x.ref === sel.ref); if (c) c.rot = ((c.rot ?? 0) + 90) % 360; });
  }
  function flipSelection(s) {
    const sel = s.selected;
    if (sel?.type !== 'comp') return;
    change(s, (p) => { const c = p.components.find((x) => x.ref === sel.ref); if (c) c.side = c.side === 'bottom' ? 'top' : 'bottom'; });
  }
  function deleteSelection(s) {
    const sel = s.selected;
    if (!sel) return;
    change(s, (p) => {
      if (sel.type === 'comp') { p.components = p.components.filter((c) => c.ref !== sel.ref); for (const n of p.nets) n.pins = n.pins.filter((pin) => pin.split('.')[0] !== sel.ref); p.nets = p.nets.filter((n) => n.pins.length); delete p.schematic?.positions?.[sel.ref]; }
      if (sel.type === 'track') p.tracks.splice(sel.index, 1);
      if (sel.type === 'via') p.vias.splice(sel.index, 1);
      if (sel.type === 'zone') p.zones.splice(sel.index, 1);
    });
    s.selected = null; s.highlightNet = null;
    renderHud(s); draw();
  }
  function onKey(e) {
    const s = current;
    if (!s || panel.hidden || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(s); else undo(s); return; }
    if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); redo(s); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const handled = () => e.preventDefault();
    if (key === 'escape') { if (route) { route = null; draw(); } else if (zoneDraft.length) { zoneDraft = []; draw(); } else if (tool !== 'select') setTool('select'); else select(s, null); return handled(); }
    if (key === 'delete' || key === 'backspace') { deleteSelection(s); return handled(); }
    if (key === 'enter' && route) { finishRoute(s); return handled(); }
    if (key === 'enter' && zoneDraft.length >= 3) { void finishZone(s); return handled(); }
    if (key === 'home') { fitView(s); return handled(); }
    if (key === 'pageup' || key === 'pagedown') { const layers = copperOf(s); const i = layers.indexOf(s.activeLayer); s.activeLayer = layers[(i + (key === 'pagedown' ? 1 : layers.length - 1)) % layers.length]; ui.layerSelect.value = s.activeLayer; if (route) routeVia(s); draw(); return handled(); }
    const map = { r: 'rotate', f: 'flip', a: 'add', x: 'route', z: 'zone', t: 'text', m: 'measure', s: 'select' };
    if (key === 'v') { if (route) routeVia(s); else setTool('via'); return handled(); }
    if (map[key] && s.view !== '3d') { toolAction(map[key]); return handled(); }
  }
  panel.addEventListener('keydown', (e) => { if (e.target === ui?.canvas) return; onKey(e); });

  // ----- A small form dialog (Electron has no prompt()) -----
  function askDialog(title, fields) {
    return new Promise((resolve) => {
      const inputs = {};
      const dialog = el('dialog', { class: 'modal pcb-ask', closedby: 'any' },
        el('form', { method: 'dialog' }, el('h3', {}, title),
          ...fields.map((f) => {
            const input = f.type === 'select' ? el('select', { class: 'resource-input' }, ...f.options.map((o) => el('option', { value: o }, o || '(no net)'))) : el('input', { class: 'resource-input', type: f.type ?? 'text', value: f.value ?? '', step: 'any' });
            if (f.type === 'select') input.value = f.value ?? '';
            inputs[f.id] = input;
            return el('label', { class: 'pcb-ask-row' }, el('span', {}, f.label), input);
          }),
          el('div', { class: 'resource-actions' }, el('button', { type: 'button', class: 'action-button', onClick: () => { dialog.close(); } }, 'Cancel'), el('button', { type: 'submit', class: 'action-button primary', value: 'ok' }, 'OK'))));
      document.body.append(dialog);
      dialog.addEventListener('close', () => { const ok = dialog.returnValue === 'ok'; dialog.remove(); resolve(ok ? Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.value])) : null); });
      dialog.showModal();
      Object.values(inputs)[0]?.focus();
    });
  }

  // ----- The parts library -----
  function nextRef(p, prefix) {
    let n = 1; const used = new Set(p.components.map((c) => c.ref));
    while (used.has(prefix + n)) n++;
    return prefix + n;
  }
  let libDialog = null;
  function openLibrary(s) {
    if (s.view === '3d') setView(s, 'pcb');
    libDialog?.remove();
    let chosen = lib.catalog[0].items[2], category = lib.catalog[0];
    const search = el('input', { class: 'resource-input', type: 'search', placeholder: 'Search footprints (e.g. QFN-32, 0603, USB-C, header 2x05)', 'aria-label': 'Search footprints' });
    const cats = el('div', { class: 'pcb-lib-cats' });
    const list = el('div', { class: 'pcb-lib-list', role: 'listbox' });
    const preview = el('canvas', { class: 'pcb-lib-preview', width: 520, height: 400 });
    const info = el('div', { class: 'pcb-lib-info' });
    const refInput = el('input', { class: 'resource-input', 'aria-label': 'Reference' });
    const valueInput = el('input', { class: 'resource-input', 'aria-label': 'Value', placeholder: 'e.g. 10k, 100nF, ATmega328P' });
    const custom = el('input', { class: 'resource-input', placeholder: 'Or type any KiCad-style name, e.g. PinHeader_1x12_P2.54mm_Vertical', 'aria-label': 'Footprint name' });
    const prefixFor = (name, cat) => (/^LED/.test(name) ? 'D' : /^(R|C|L)_/.test(name) ? name[0] : /^CP_/.test(name) ? 'C' : /^Fuse/.test(name) ? 'F' : /^Crystal/.test(name) ? 'Y' : /^(PinHeader|PinSocket|JST|Terminal|USB|Barrel)/.test(name) ? 'J' : /^SW/.test(name) ? 'SW' : /^Mounting/.test(name) ? 'H' : /^Fiducial/.test(name) ? 'FID' : /^TestPoint/.test(name) ? 'TP' : /^Battery/.test(name) ? 'BT' : /^Buzzer/.test(name) ? 'BZ' : /^Relay/.test(name) ? 'K' : cat?.prefix ?? 'U');
    const pickItem = (name, cat = category) => {
      chosen = name;
      refInput.value = nextRef(s.project, prefixFor(name, cat));
      for (const row of list.children) row.setAttribute('aria-selected', String(row.dataset.name === name));
      drawPreview();
    };
    function drawCats() {
      cats.replaceChildren(...lib.catalog.map((cat) => el('button', { type: 'button', 'aria-pressed': String(cat === category && !search.value), onClick: () => { category = cat; search.value = ''; drawCats(); drawList(); } }, cat.category, el('small', {}, String(cat.items.length)))));
    }
    let kicadHits = [], kicadTimer = 0, kicadQuery = '';
    function searchKicad() {
      clearTimeout(kicadTimer);
      const q = search.value.trim();
      if (q.length < 2 || !window.relayAI?.kicadSearch) { kicadHits = []; return; }
      kicadTimer = setTimeout(async () => {
        kicadQuery = q;
        try { const found = await window.relayAI.kicadSearch(q); if (kicadQuery === q) { kicadHits = found.footprints ?? []; drawList(); } } catch { kicadHits = []; }
      }, 300);
    }
    async function pickKicad(ref) {
      chosen = ref;
      for (const row of list.children) row.setAttribute('aria-selected', String(row.dataset.name === ref));
      info.textContent = 'Loading ' + ref + ' from the KiCad library…';
      const fp = await window.relayAI.kicadFootprint(ref).catch(() => null);
      if (!fp) { info.textContent = 'Could not load ' + ref + '.'; return; }
      lib.define(lib.keyOf(ref), fp);
      kicadLoaded.set(lib.keyOf(ref), fp);
      refInput.value = nextRef(s.project, prefixFor(fp.name, { prefix: /^(Connector|Button)/.test(fp.lib) ? 'J' : /Resistor/.test(fp.lib) ? 'R' : /Capacitor/.test(fp.lib) ? 'C' : /LED|Diode/.test(fp.lib) ? 'D' : 'U' }));
      drawPreview();
    }
    const kicadLoaded = new Map();
    function drawList() {
      const q = search.value.trim().toLowerCase().replace(/\s+/g, '');
      const items = q ? lib.catalog.flatMap((cat) => cat.items.map((name) => ({ name, cat }))).filter(({ name, cat }) => (name + cat.category).toLowerCase().replace(/[\s_]/g, '').includes(q.replace(/_/g, ''))) : category.items.map((name) => ({ name, cat: category }));
      list.replaceChildren(...items.slice(0, 200).map(({ name, cat }) => { const fp = lib.footprint(name); return el('button', { type: 'button', role: 'option', class: 'pcb-lib-item', dataset: { name }, 'aria-selected': String(name === chosen), onClick: () => pickItem(name, cat), onDblclick: () => place() }, el('strong', {}, name), el('small', {}, `${fp?.pinCount ?? '?'} pads · ${fp ? fp.courtyard.w.toFixed(1) + ' × ' + fp.courtyard.h.toFixed(1) + ' mm' : ''}`)); }));
      if (q && kicadHits.length) {
        list.append(el('div', { class: 'pcb-lib-group' }, ph('books'), `KiCad official library · ${kicadHits.length}`),
          ...kicadHits.map((ref) => el('button', { type: 'button', role: 'option', class: 'pcb-lib-item', dataset: { name: ref }, 'aria-selected': String(ref === chosen), onClick: () => void pickKicad(ref), onDblclick: () => place() }, el('strong', {}, ref.split(':')[1]), el('small', {}, ref.split(':')[0]))));
      } else if (q && search.value.trim().length >= 2) list.append(el('div', { class: 'pcb-lib-group' }, ph('books'), 'Searching the KiCad library…'));
    }
    function drawPreview() {
      const name = custom.value.trim() || chosen;
      const fp = lib.footprint(name);
      const ctx = preview.getContext('2d');
      ctx.fillStyle = BG; ctx.fillRect(0, 0, preview.width, preview.height);
      if (!fp) { info.textContent = 'Unknown footprint name.'; return; }
      const span = Math.max(fp.courtyard.w, fp.courtyard.h, 2);
      const k = Math.min(preview.width, preview.height) * 0.8 / span;
      const cam = { cx: fp.courtyard.x ?? 0, cy: fp.courtyard.y ?? 0, k };
      const W = preview.width, H = preview.height;
      for (const pad of fp.pads) { ctx.fillStyle = pad.type === 'smd' ? LAYER_COLORS['F.Cu'] : TH_COLOR; fillGeom(ctx, cam, W, H, pad.shape === 'circle' ? { circle: [pad.x, pad.y], r: pad.w / 2 } : { poly: eng.rectPoly(pad.x, pad.y, pad.w, pad.h, pad.rot ?? 0, pad.shape === 'roundrect' ? Math.min(pad.w, pad.h) * 0.25 : pad.shape === 'oval' ? Math.min(pad.w, pad.h) / 2 : 0) }); if (pad.drill) { ctx.fillStyle = BG; fillGeom(ctx, cam, W, H, { circle: [pad.x, pad.y], r: pad.drill / 2 }); } if (k > 18 && pad.num) { ctx.fillStyle = '#fff'; ctx.font = `600 ${Math.min(14, Math.min(pad.w, pad.h) * k * 0.5)}px ui-monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; const [x, y] = toScreen(cam, W, H, [pad.x, pad.y]); ctx.fillText(pad.num, x, y); } }
      ctx.strokeStyle = LAYER_COLORS['F.SilkS']; ctx.lineWidth = Math.max(1, 0.12 * k); ctx.beginPath(); for (const [x1, y1, x2, y2] of fp.silk) { const a = toScreen(cam, W, H, [x1, y1]), b = toScreen(cam, W, H, [x2, y2]); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke();
      ctx.strokeStyle = LAYER_COLORS['F.CrtYd']; ctx.lineWidth = 1; pathPoly(ctx, cam, W, H, eng.rectPoly(fp.courtyard.x ?? 0, fp.courtyard.y ?? 0, fp.courtyard.w, fp.courtyard.h, 0)); ctx.stroke();
      info.textContent = `${fp.lib ? fp.lib + ':' : ''}${fp.name} · ${fp.pinCount} pads (${fp.pads.some((p) => p.type === 'thru') ? 'through-hole' : 'SMD'}) · courtyard ${fp.courtyard.w.toFixed(2)} × ${fp.courtyard.h.toFixed(2)} mm · 3D: ${fp.model ? 'KiCad model' : fp.body?.kind ?? '–'}${fp.description ? ' · ' + fp.description : ''}`;
    }
    function place() {
      const name = custom.value.trim() || chosen;
      if (!lib.footprint(name)) { info.textContent = 'Unknown footprint name.'; return; }
      const ref = refInput.value.trim() || nextRef(s.project, 'U');
      if (s.project.components.some((c) => c.ref === ref)) { info.textContent = `${ref} already exists.`; return; }
      // A footprint from the KiCad library goes into the project with the part.
      const fromKicad = kicadLoaded.get(lib.keyOf(name));
      if (fromKicad && !s.project.footprints[lib.keyOf(name)]) s.project.footprints[lib.keyOf(name)] = fromKicad;
      placing = { ref, value: valueInput.value.trim() || lib.keyOf(name).split('_')[0], footprint: name, rot: 0, side: 'top' };
      libDialog.close();
      setTool('place');
      ui.canvas.focus();
    }
    search.addEventListener('input', () => { drawCats(); drawList(); searchKicad(); });
    custom.addEventListener('input', drawPreview);
    libDialog = el('dialog', { class: 'modal pcb-lib', closedby: 'any', 'aria-label': 'Add a part' },
      el('header', { class: 'pcb-lib-head' }, el('h3', {}, 'Add a part'), search, el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onClick: () => libDialog.close() }, ph('x'))),
      el('div', { class: 'pcb-lib-main' }, cats, list, el('div', { class: 'pcb-lib-side' }, preview, info, custom,
        el('div', { class: 'pcb-lib-fields' }, el('label', {}, 'Reference', refInput), el('label', {}, 'Value', valueInput)),
        el('div', { class: 'resource-actions' }, el('span', { class: 'modal-note' }, 'Click on the board to place it (R rotates, Shift+click places another).'), el('button', { type: 'button', class: 'action-button primary', onClick: place }, 'Place')))));
    document.body.append(libDialog);
    libDialog.addEventListener('close', () => libDialog?.remove());
    drawCats(); drawList(); pickItem(chosen);
    libDialog.showModal();
    search.focus();
  }

  // ===================================================== Side panel =====================================================
  function setHud(s, tab) { if (!s) return; s.hudTab = tab; ui.hud.hidden = false; renderHud(s); }
  function refreshAll(s) {
    if (!ui || s !== current) return;
    ui.titleInput.value = s.project.title;
    const layers = copperOf(s);
    if (!layers.includes(s.activeLayer)) s.activeLayer = 'F.Cu';
    ui.layerSelect.replaceChildren(...layers.map((l) => el('option', { value: l }, l)));
    ui.layerSelect.value = s.activeLayer;
    ui.ratsBtn.setAttribute('aria-pressed', String(s.showRatsnest));
    renderHud(s);
    refresh3d();
    draw();
  }
  const row = (...children) => el('div', { class: 'pcb-row' }, ...children);
  function field(label, value, onChange, { type = 'text', options, step = 'any', list } = {}) {
    const input = options ? el('select', { class: 'd3-select' }, ...options.map((o) => (Array.isArray(o) ? el('option', { value: o[0] }, o[1]) : el('option', { value: o }, o)))) : el('input', { class: 'pcb-input', type, step, value: value ?? '', list });
    if (options) input.value = String(value ?? '');
    input.addEventListener('change', () => onChange(type === 'number' ? +input.value : input.value));
    return el('label', { class: 'pcb-field' }, el('span', {}, label), input);
  }
  function renderHud(s) {
    if (!ui || s !== current) return;
    for (const [id, btn] of Object.entries(ui.hudTabs)) btn.setAttribute('aria-selected', String(id === s.hudTab));
    const body = ui.hudBody;
    const p = s.project;
    if (s.hudTab === 'layers') {
      const layerRow = (layer, label, color, copper) => el('div', { class: 'pcb-layer', 'data-active': String(layer === s.activeLayer) },
        el('button', { type: 'button', class: 'd3-tree-eye', title: visible(s, layer) ? 'Hide' : 'Show', onClick: () => { s.layerVis[layer] = !visible(s, layer); renderHud(s); draw(); saveSession(s); } }, ph(visible(s, layer) ? 'eye' : 'eye-closed')),
        el('span', { class: 'pcb-swatch', style: { background: color } }),
        el('button', { type: 'button', class: 'pcb-layer-name', disabled: !copper, title: copper ? 'Make this the active layer' : '', onClick: () => { s.activeLayer = layer; ui.layerSelect.value = layer; renderHud(s); draw(); } }, label));
      body.replaceChildren(
        el('small', { class: 'pcb-cap' }, 'Copper'), ...copperOf(s).map((l) => layerRow(l, l, LAYER_COLORS[l], true)),
        el('small', { class: 'pcb-cap' }, 'Technical'), ...['F.SilkS', 'B.SilkS', 'F.CrtYd', 'B.CrtYd', 'Edge.Cuts'].map((l) => layerRow(l, l, LAYER_COLORS[l], false)),
        el('small', { class: 'pcb-cap' }, 'Show'), layerRow('zones', 'Copper zones', '#c8343480', false), layerRow('drc', 'DRC markers', '#ff4d4d', false));
      return;
    }
    if (s.hudTab === 'parts') {
      const filter = el('input', { class: 'pcb-input', type: 'search', placeholder: 'Filter parts', 'aria-label': 'Filter parts' });
      const list = el('div', { class: 'pcb-list' });
      const draw_ = () => {
        const q = filter.value.trim().toLowerCase();
        const items = p.components.filter((c) => `${c.ref} ${c.value} ${c.footprint}`.toLowerCase().includes(q)).sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
        list.replaceChildren(...items.map((c) => el('button', { type: 'button', class: 'pcb-item', 'data-selected': String(s.selected?.type === 'comp' && s.selected.ref === c.ref), onClick: () => { select(s, { type: 'comp', ref: c.ref }); centerOn(s, [c.x, c.y]); } },
          el('strong', {}, c.ref), el('span', {}, c.value ?? ''), el('small', { title: c.footprint, class: eng.footprintOf(c).known ? '' : 'pcb-bad' }, c.footprint))));
        if (!items.length) list.append(el('p', { class: 'd3-tree-empty' }, p.components.length ? 'No match.' : 'No parts yet. Describe the board in the chat, or press A to add one.'));
      };
      filter.addEventListener('input', draw_);
      draw_();
      body.replaceChildren(el('div', { class: 'pcb-bar' }, el('small', {}, `${p.components.length} parts`), el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Add a part (A)', onClick: () => openLibrary(s) }, ph('plus'))), filter, list);
      return;
    }
    if (s.hudTab === 'nets') {
      const unrouted = new Map();
      for (const link of connOf(s).ratsnest) unrouted.set(link.net, (unrouted.get(link.net) ?? 0) + 1);
      const list = el('div', { class: 'pcb-list' }, ...[...p.nets].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((net) => el('div', { class: 'pcb-item pcb-net', 'data-selected': String(s.highlightNet === net.name) },
        el('button', { type: 'button', class: 'pcb-net-name', onClick: () => { s.highlightNet = s.highlightNet === net.name ? null : net.name; renderHud(s); draw(); } }, el('strong', {}, net.name), el('small', {}, `${net.pins.length} pins`)),
        unrouted.get(net.name) ? el('button', { type: 'button', class: 'pcb-chip pcb-warn', title: 'Route this net', onClick: () => void autoroute(s, [net.name]) }, `${unrouted.get(net.name)} open`) : el('span', { class: 'pcb-chip pcb-ok' }, ph('check')))));
      body.replaceChildren(el('div', { class: 'pcb-bar' }, el('small', {}, `${p.nets.length} nets · ${connOf(s).ratsnest.length} unrouted`), el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Autoroute all', onClick: () => void autoroute(s) }, ph('path'))), list);
      return;
    }
    if (s.hudTab === 'checks') {
      if (!s.issues) runChecks(s, false);
      const issues = s.issues;
      const errors = issues.filter((i) => i.severity === 'error').length, warnings = issues.length - errors;
      const list = el('div', { class: 'pcb-list' }, ...issues.map((issue) => el('button', { type: 'button', class: 'pcb-issue', 'data-severity': issue.severity, onClick: () => { s.selectedIssue = issue; if (issue.x || issue.y) { setView(s, 'pcb'); centerOn(s, [issue.x, issue.y], 25); } draw(); } }, ph(issue.severity === 'error' ? 'x-circle' : 'warning'), el('span', {}, issue.message))));
      if (!issues.length) list.append(el('p', { class: 'd3-tree-empty pcb-ok' }, 'No problems: the board passes DRC and ERC.'));
      body.replaceChildren(el('div', { class: 'pcb-bar' }, el('small', { class: errors ? 'pcb-bad' : 'pcb-ok' }, `${errors} errors · ${warnings} warnings`), el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Run DRC and ERC again', onClick: () => { runChecks(s); renderHud(s); } }, ph('arrows-clockwise')), el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Ask the AI to fix these', disabled: !issues.length, onClick: () => { ui.promptArea.value = 'Fix the DRC/ERC problems.'; void send(); } }, ph('sparkle'))), list);
      return;
    }
    // Inspect: the selection, or the board itself.
    const sel = s.selected;
    const set = (mutate) => change(s, mutate);
    if (sel?.type === 'comp') {
      const c = p.components.find((x) => x.ref === sel.ref);
      if (!c) { s.selected = null; return renderHud(s); }
      const fp = eng.footprintOf(c);
      const index = eng.netIndex(p);
      const footprints = el('datalist', { id: 'pcb-footprints' }, ...lib.catalog.flatMap((cat) => cat.items).map((n) => el('option', { value: n })));
      const netNames = el('datalist', { id: 'pcb-netnames' }, ...p.nets.map((n) => el('option', { value: n.name })));
      const pins = [...new Set(fp.pads.map((pad) => pad.num).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const setPinNet = (num, name) => set((proj) => {
        const pin = c.ref + '.' + num;
        for (const n of proj.nets) n.pins = n.pins.filter((x) => x !== pin);
        if (name.trim()) { let net = proj.nets.find((n) => n.name === name.trim()); if (!net) proj.nets.push(net = { name: name.trim(), pins: [] }); net.pins.push(pin); }
        proj.nets = proj.nets.filter((n) => n.pins.length);
      });
      body.replaceChildren(footprints, netNames,
        el('div', { class: 'pcb-bar' }, el('strong', {}, c.ref), el('small', {}, fp.known ? fp.name : 'unknown footprint')),
        field('Reference', c.ref, (v) => { const ref = String(v).trim(); if (!ref || p.components.some((x) => x.ref === ref)) return; set((proj) => { const comp = proj.components.find((x) => x.ref === c.ref); comp.ref = ref; for (const n of proj.nets) n.pins = n.pins.map((pin) => (pin.split('.')[0] === c.ref ? ref + '.' + pin.split('.').slice(1).join('.') : pin)); if (proj.schematic?.positions?.[c.ref]) { proj.schematic.positions[ref] = proj.schematic.positions[c.ref]; delete proj.schematic.positions[c.ref]; } }); s.selected = { type: 'comp', ref }; }),
        field('Value', c.value, (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).value = v; })),
        field('Footprint', c.footprint, (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).footprint = v; }), { list: 'pcb-footprints' }),
        row(field('X', c.x, (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).x = v; }), { type: 'number' }), field('Y', c.y, (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).y = v; }), { type: 'number' })),
        row(field('Rotation', c.rot ?? 0, (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).rot = +v; }), { options: ['0', '90', '180', '270'] }), field('Side', c.side ?? 'top', (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).side = v; }), { options: ['top', 'bottom'] })),
        row(field('MPN', c.mpn ?? '', (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).mpn = v; })), field('LCSC', c.lcsc ?? '', (v) => set((proj) => { proj.components.find((x) => x.ref === c.ref).lcsc = v; }))),
        el('small', { class: 'pcb-cap' }, 'Pins and nets'),
        el('div', { class: 'pcb-pins' }, ...pins.map((num) => {
          const input = el('input', { class: 'pcb-input', value: index.get(c.ref + '.' + num) ?? '', list: 'pcb-netnames', placeholder: (c.nc ?? []).includes(num) ? 'not connected' : 'net', 'aria-label': `Net of pin ${num}` });
          input.addEventListener('change', () => setPinNet(num, input.value));
          return el('div', { class: 'pcb-pin' }, el('b', {}, num), el('span', { title: c.pinNames?.[num] ?? '' }, c.pinNames?.[num] ?? ''), input);
        })),
        el('div', { class: 'resource-actions' }, el('button', { type: 'button', class: 'action-button', onClick: () => rotateSelection(s) }, 'Rotate'), el('button', { type: 'button', class: 'action-button', onClick: () => flipSelection(s) }, 'Flip'), el('button', { type: 'button', class: 'action-button', onClick: () => deleteSelection(s) }, 'Delete')));
      return;
    }
    if (sel?.type === 'track' && p.tracks[sel.index]) {
      const t = p.tracks[sel.index];
      const len = t.points.reduce((sum, pt, i) => (i ? sum + Math.hypot(pt[0] - t.points[i - 1][0], pt[1] - t.points[i - 1][1]) : 0), 0);
      body.replaceChildren(el('div', { class: 'pcb-bar' }, el('strong', {}, 'Track'), el('small', {}, `${t.net || 'no net'} · ${len.toFixed(2)} mm`)),
        field('Layer', t.layer, (v) => set((proj) => { proj.tracks[sel.index].layer = v; }), { options: copperOf(s) }),
        field('Width (mm)', t.width, (v) => set((proj) => { proj.tracks[sel.index].width = v; }), { type: 'number' }),
        el('div', { class: 'resource-actions' }, el('button', { type: 'button', class: 'action-button', onClick: () => deleteSelection(s) }, 'Delete track'), el('button', { type: 'button', class: 'action-button', onClick: () => { const net = t.net; set((proj) => { proj.tracks = proj.tracks.filter((x) => x.net !== net); proj.vias = proj.vias.filter((x) => x.net !== net); }); s.selected = null; renderHud(s); } }, 'Unroute net')));
      return;
    }
    if (sel?.type === 'via' && p.vias[sel.index]) {
      const v = p.vias[sel.index];
      body.replaceChildren(el('div', { class: 'pcb-bar' }, el('strong', {}, 'Via'), el('small', {}, v.net || 'no net')),
        field('Net', v.net, (val) => set((proj) => { proj.vias[sel.index].net = val; }), { options: ['', ...p.nets.map((n) => n.name)] }),
        row(field('Diameter', v.diameter ?? p.rules.viaDiameter, (val) => set((proj) => { proj.vias[sel.index].diameter = val; }), { type: 'number' }), field('Drill', v.drill ?? p.rules.viaDrill, (val) => set((proj) => { proj.vias[sel.index].drill = val; }), { type: 'number' })),
        el('div', { class: 'resource-actions' }, el('button', { type: 'button', class: 'action-button', onClick: () => deleteSelection(s) }, 'Delete via')));
      return;
    }
    if (sel?.type === 'zone' && p.zones[sel.index]) {
      const z = p.zones[sel.index];
      body.replaceChildren(el('div', { class: 'pcb-bar' }, el('strong', {}, 'Copper zone'), el('small', {}, `${z.polygon.length} corners`)),
        field('Net', z.net, (val) => set((proj) => { proj.zones[sel.index].net = val; }), { options: ['', ...p.nets.map((n) => n.name)] }),
        field('Layer', z.layer, (val) => set((proj) => { proj.zones[sel.index].layer = val; }), { options: copperOf(s) }),
        el('div', { class: 'resource-actions' }, el('button', { type: 'button', class: 'action-button', onClick: () => deleteSelection(s) }, 'Delete zone')));
      return;
    }
    const b = p.board, r = p.rules;
    const setBoard = (key) => (v) => set((proj) => { proj.board[key] = v; });
    const setRule = (key) => (v) => set((proj) => { proj.rules[key] = v; });
    body.replaceChildren(el('div', { class: 'pcb-bar' }, el('strong', {}, 'Board'), el('small', {}, 'Nothing selected')),
      row(field('Width', b.width, setBoard('width'), { type: 'number' }), field('Height', b.height, setBoard('height'), { type: 'number' })),
      row(field('Corner radius', b.cornerRadius ?? 0, setBoard('cornerRadius'), { type: 'number' }), field('Thickness', b.thickness ?? 1.6, setBoard('thickness'), { options: ['0.8', '1.0', '1.2', '1.6', '2.0'] })),
      row(field('Layers', b.layers ?? 2, (v) => set((proj) => { proj.board.layers = +v; }), { options: ['2', '4', '6'] }), field('Finish', b.finish ?? 'HASL', setBoard('finish'), { options: ['HASL', 'ENIG'] })),
      field('Solder mask', b.color ?? 'green', setBoard('color'), { options: ['green', 'black', 'blue', 'red', 'white', 'purple', 'yellow'] }),
      el('small', { class: 'pcb-cap' }, 'Design rules (mm)'),
      row(field('Clearance', r.clearance, setRule('clearance'), { type: 'number' }), field('Track width', r.trackWidth, setRule('trackWidth'), { type: 'number' })),
      row(field('Via diameter', r.viaDiameter, setRule('viaDiameter'), { type: 'number' }), field('Via drill', r.viaDrill, setRule('viaDrill'), { type: 'number' })),
      row(field('Min track', r.minTrack, setRule('minTrack'), { type: 'number' }), field('Edge clearance', r.edgeClearance, setRule('edgeClearance'), { type: 'number' })),
      row(field('Zone clearance', r.zoneClearance, setRule('zoneClearance'), { type: 'number' }), field('Hole clearance', r.holeClearance, setRule('holeClearance'), { type: 'number' })),
      el('div', { class: 'resource-actions' }, el('button', { type: 'button', class: 'action-button', onClick: () => set((proj) => { const bw = proj.board.width, bh = proj.board.height; const gnd = proj.nets.find((n) => /^GND$/i.test(n.name))?.name ?? proj.nets[0]?.name ?? ''; proj.zones = proj.zones.filter((z) => !(z.auto)); for (const layer of ['F.Cu', 'B.Cu']) proj.zones.push({ net: gnd, layer, auto: true, polygon: [[0.5, 0.5], [bw - 0.5, 0.5], [bw - 0.5, bh - 0.5], [0.5, bh - 0.5]] }); }) }, 'Add GND pour (both sides)')));
  }
  function centerOn(s, at, k) { const cam = camOf(s); cam.cx = at[0]; cam.cy = at[1]; if (k) cam.k = Math.max(cam.k, k); draw(); }

  // ===================================================== Checks and routing =====================================================
  function runChecks(s, redraw = true) {
    s.issues = [...eng.drc(s.project), ...eng.erc(s.project)];
    if (redraw) { renderHud(s); draw(); }
    return s.issues;
  }
  async function autoroute(s, nets) {
    if (!s) return;
    const before = connOf(s).ratsnest.filter((l) => !nets || nets.includes(l.net)).length;
    if (!before) { say('Everything is already routed.'); return; }
    ui.status.textContent = `Routing ${before} connections…`;
    try {
      const result = await routeInWorker(s.project, { nets, onProgress: (prog) => { ui.status.textContent = `Routing ${prog[0] + 1} / ${prog[1]}…`; } });
      change(s, (p) => { p.tracks.push(...result.tracks); p.vias.push(...result.vias); });
      runChecks(s);
      say(`Routed ${result.routed} of ${before} connections${result.failed.length ? ` · ${result.failed.length} could not be routed (${[...new Set(result.failed)].slice(0, 4).join(', ')})` : ''}.`, result.failed.length ? 'error' : 'info');
      return result;
    } catch (error) { say('Routing failed: ' + error.message, 'error'); }
  }

  // ===================================================== Export =====================================================
  function download(name, data, type = 'text/plain') {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const fileBase = (s) => String(s.project.title || 'board').replace(/[^\w-]+/g, '_');
  async function loadZip() { if (window.JSZip) return window.JSZip; await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = '../../vendor/jszip.min.js'; script.onload = resolve; script.onerror = reject; document.head.append(script); }); return window.JSZip; }
  function openExport(anchor) {
    const s = current; if (!s) return;
    document.querySelectorAll('.pcb-export-menu').forEach((m) => m.remove());
    const item = (icon, label, hint, run) => el('button', { type: 'button', onClick: async () => { menu.remove(); try { await run(); } catch (error) { say('Export failed: ' + (error.message ?? error), 'error'); } } }, ph(icon), el('span', {}, label, el('small', {}, hint)));
    const menu = el('div', { class: 'd3-export-menu pcb-export-menu', role: 'menu' },
      item('package', 'Fabrication files (ZIP)', 'Gerber X2 + Excellon drill, BOM and pick-and-place: upload to JLCPCB, PCBWay …', async () => {
        const issues = runChecks(s); const errors = issues.filter((i) => i.severity === 'error').length;
        if (errors) say(`Note: the board still has ${errors} DRC/ERC errors.`, 'error');
        const JSZip = await loadZip(); const zip = new JSZip();
        for (const [name, content] of Object.entries(eng.fabricationFiles(s.project))) zip.file(name, content);
        zip.file(fileBase(s) + '-BOM.csv', eng.bom(s.project)); zip.file(fileBase(s) + '-CPL.csv', eng.placement(s.project));
        download(fileBase(s) + '-fabrication.zip', await zip.generateAsync({ type: 'blob' }));
      }),
      item('file-csv', 'Bill of materials (CSV)', 'Grouped by value and footprint, with MPN and LCSC numbers', () => download(fileBase(s) + '-BOM.csv', eng.bom(s.project), 'text/csv')),
      item('crosshair', 'Pick and place (CSV)', 'Part centres and rotations for assembly', () => download(fileBase(s) + '-CPL.csv', eng.placement(s.project), 'text/csv')),
      item('circuitry', 'KiCad board (.kicad_pcb)', 'Open and continue in KiCad 7 or newer', () => download(fileBase(s) + '.kicad_pcb', eng.kicad(s.project))),
      item('image', 'Image (PNG)', 'The current view', async () => { if (s.view === '3d') download(fileBase(s) + '-3d.png', await (await fetch(three.snapshot())).blob()); else ui.canvas.toBlob((blob) => download(fileBase(s) + '-' + s.view + '.png', blob)); }),
      item('cube', '3D model (GLB)', 'The board with its parts', async () => { await open3d(s); download(fileBase(s) + '.glb', await three.exportGlb()); }),
      item('brackets-curly', 'Relay project (JSON)', 'Everything, to open again later', () => download(fileBase(s) + '.pcb.json', JSON.stringify(s.project, null, 1), 'application/json')));
    document.body.append(menu);
    const box = anchor.getBoundingClientRect();
    menu.style.top = box.bottom + 6 + 'px';
    menu.style.left = Math.max(8, box.right - 330) + 'px';
    setTimeout(() => document.addEventListener('pointerdown', function close(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', close); } }), 0);
  }

  // ===================================================== AI chat =====================================================
  if (typeof toolIcons === 'object' && toolIcons) toolIcons.PCB = 'ph-cpu';
  const action = (icon, title, run) => el('button', { type: 'button', class: 'message-action', title, 'aria-label': title, onClick: run }, ph(icon));
  function parseAnswer(text) {
    if (window.relayJsonRepair?.parseDesignJson) {
      return window.relayJsonRepair.parseDesignJson(text, { keys: ['project', 'patch'] });
    }
    const source = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { const whole = JSON.parse(source); if (whole && typeof whole === 'object') return whole; } catch { /* look inside */ }
    return { say: String(text ?? '').trim(), noChange: true };
  }
  function readable(text) {
    if (window.relayJsonRepair?.readableStream) {
      return window.relayJsonRepair.readableStream(text, ['project', 'patch']);
    }
    const trimmed = String(text || '').trim();
    if (!/^(?:```|\{)/.test(trimmed)) return { say: trimmed, building: false };
    const match = /"say"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(trimmed);
    let sayText = '';
    if (match) { try { sayText = JSON.parse('"' + match[1].replace(/\\$/, '') + '"'); } catch { sayText = match[1]; } }
    return { say: sayText, building: true };
  }
  const looksLikeRawJson = (text) => Boolean(window.relayJsonRepair?.looksLikeRawDesignJson?.(text));
  const isRetryOrShowRequest = (text) => /\b(?:try\s+again|retry|nothing\s+shows|doesn'?t\s+show|didn'?t\s+show|not\s+showing|show\s+(?:it|the\s+board)|apply\s+(?:it|the\s+board)|empty\s+board|blank|render\s+it)\b|\b(?:spr[oó]buj\s+ponownie|nic\s+nie\s+wida[cć]|nie\s+pokaz\w*|poka[zż]|zastosuj|pusta\s+p[lł]ytk\w*|jeszcze\s+raz)\b/i.test(String(text || ''));
  function findRecoverableReply(s) {
    for (let i = s.log.length - 1; i >= 0; i--) {
      const m = s.log[i];
      if (!m || m.role !== 'assistant' || m.undoTo || m.recovered) continue;
      if (m.rawFailedJson) return { entry: m, raw: m.rawFailedJson };
      if (looksLikeRawJson(m.text)) return { entry: m, raw: m.text };
    }
    return null;
  }
  function turnView(started) {
    const rowEl = el('article', { class: 'chat-message assistant d3-turn' });
    const body = el('div', { class: 'message-body formatted-message' });
    const workDots = el('span', { class: 'work-dots', 'data-phase': 'thinking', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    const workTime = el('span');
    const workStatus = el('div', { class: 'work-status', 'data-working': '' }, workDots, workTime);
    rowEl.append(workStatus, body);
    const turn = { row: rowEl, body, response: { row: rowEl, body }, workStatus, workDots, workTime, started };
    turn.tick = () => { workTime.textContent = 'Working for ' + formatWorkDuration(Date.now() - started); };
    turn.tick();
    return turn;
  }
  function thinking(turn, text) {
    if (!turn.thinkingBlock) { turn.thinkingBlock = el('details', { class: 'thinking-block', 'data-has-text': 'false', 'data-thinking-step': '' }, el('summary', {}, el('span', {}, 'Thinking'), ph('caret-down')), el('div', { class: 'thinking-text' })); showActivity(turn).prepend(turn.thinkingBlock); }
    const box = turn.thinkingBlock.querySelector('.thinking-text');
    const prevTop = box.scrollTop;
    const follow = box.scrollHeight - prevTop - box.clientHeight <= 24;
    box.append(document.createTextNode(text)); turn.thinkingBlock.dataset.hasText = 'true';
    box.scrollTop = follow ? box.scrollHeight : prevTop;
    if (!turn.wrote) setActivityLine(turn, 'Thinking…', false);
  }
  // A step of the running answer: shown now and kept with the reply.
  function liveStep(s, label) { s.live?.steps.push(label); if (s.liveTurn) step(s.liveTurn, label); }
  function step(turn, label) { if (turn.lastStep === label) return; turn.lastStep = label; showActivity(turn).append(stepRow(label)); setActivityLine(turn, label); }
  async function recoverSavedEntry(s, entry) {
    if (!s || s.running || !entry) return;
    const raw = entry.rawFailedJson || entry.text;
    const parsed = parseAnswer(raw);
    if (parsed.parseFailed || !(parsed.project || parsed.patch)) {
      say('Could not recover board JSON locally — ask the AI to fix it.', 'error');
      return;
    }
    const before = JSON.stringify(s.project);
    change(s, (p) => Object.assign(p, parsed.project ? normalize({ ...parsed.project, schematic: { positions: {} } }) : applyPatch(p, parsed.patch)));
    entry.undoTo = before;
    entry.recovered = true;
    delete entry.rawFailedJson;
    delete entry.error;
    if (looksLikeRawJson(entry.text)) entry.text = parsed.say || 'Applied the board.';
    if (parsed.project) { s.selected = null; s.cam = {}; fitView(s); }
    await resolveParts(s);
    if (parsed.autoroute) await autoroute(s, Array.isArray(parsed.autoroute) ? parsed.autoroute : undefined);
    const final = runChecks(s);
    entry.badge = `Board ready · ${s.project.components.length} parts · ${connOf(s).ratsnest.length ? connOf(s).ratsnest.length + ' unrouted' : 'routed'} · DRC ${final.filter((i) => i.severity === 'error').length ? final.filter((i) => i.severity === 'error').length + ' errors' : 'clean'}`;
    renderChat(s);
    saveSession(s);
    say('Recovered and applied the board.');
  }
  function finishTurn(turn, entry, s, idx) {
    clearInterval(turn.timer);
    turn.workStatus.removeAttribute('data-working'); turn.workDots.hidden = true;
    turn.workTime.textContent = 'Worked for ' + formatWorkDuration((entry.seconds ?? 1) * 1000);
    if (entry.badge) step(turn, 'Using PCB · ' + entry.badge);
    if (entry.error) turn.body.append(el('div', { class: 'd3-msg-err' }, entry.error));
    if (turn.activity) finishActivity(turn);
    foldActivity(turn);
    const actions = el('div', { class: 'message-actions' }, action('copy', 'Copy', () => navigator.clipboard?.writeText(entry.text || '')));
    if (!entry.undoTo && !entry.recovered && (entry.rawFailedJson || looksLikeRawJson(entry.text)) && !s.running) {
      actions.append(action('play', 'Apply board from this reply', () => void recoverSavedEntry(s, entry)));
    }
    if (idx === s.log.length - 1 && !s.running) actions.append(action('arrows-clockwise', 'Regenerate', () => { const last = s.log.slice(0, idx).findLast((m) => m.role === 'user'); if (!last) return; s.log.splice(idx, 1); if (s.apiMessages.at(-1)?.role === 'assistant') s.apiMessages.pop(); void runTurn(s, last.text); }));
    if (entry.undoTo) actions.append(action('arrow-u-up-left', 'Undo this change to the board', () => { s.undo.push(JSON.stringify(s.project)); s.project = JSON.parse(entry.undoTo); delete entry.undoTo; version++; s.issues = null; refreshAll(s); renderChat(s); saveSession(s); }));
    if (entry.usage) {
      const total = (entry.usage.input ?? 0) + (entry.usage.output ?? 0);
      const cost = typeof messageCost === 'function' ? messageCost(entry.usage) : null;
      const fmt = typeof usageFormat !== 'undefined' ? usageFormat : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
      if (total) actions.append(el('span', { class: 'message-usage' }, `${fmt.format(total)} tokens${cost ? ' · ' + (typeof money === 'function' ? money(cost) : '') : ''}`));
      if (entry.usage.at && typeof friendlyTime === 'function') actions.append(el('span', { class: 'message-date' }, friendlyTime(entry.usage.at)));
    }
    turn.row.append(actions);
  }
  function userBubble(entry) {
    const rowEl = el('article', { class: 'chat-message user d3-turn' });
    if (entry.thumbs?.length) rowEl.append(el('div', { class: 'message-images' }, ...entry.thumbs.map((src) => el('img', { src, alt: 'Attachment' }))));
    rowEl.append(el('div', { class: 'message-body' }, entry.text));
    return rowEl;
  }
  function queuedBubble(s, item) {
    const rowEl = userBubble({ text: item.text, thumbs: (item.files || []).map((f) => f.dataUrl) });
    rowEl.classList.add('queued');
    const bar = el('div', { class: 'message-actions queued-actions' },
      el('button', {
        type: 'button',
        class: 'queued-send',
        onClick: () => {
          s.sendNext = true;
          s.stopRequested = true;
          if (s.askId) window.relayAI?.cancelPcbAsk?.(s.askId);
        },
      }, 'Send now'),
      action('pencil-simple', 'Edit', () => {
        s.queue = (s.queue || []).filter((x) => x !== item);
        ui.promptArea.value = ui.promptArea.value.trim() ? (ui.promptArea.value.trim() + '\n' + item.text).trim() : item.text;
        s.pendingFiles.push(...(item.files || []));
        ui.renderAttachBar(s);
        renderChat(s);
        updateSend();
        ui.promptArea.focus();
      }),
      action('trash', 'Delete', () => {
        s.queue = (s.queue || []).filter((x) => x !== item);
        renderChat(s);
      })
    );
    rowEl.append(bar);
    return rowEl;
  }
  function renderChat(s) {
    if (!ui || s !== current) return;
    const nodes = s.log.map((entry, idx) => {
      if (entry.role === 'user') return userBubble(entry);
      const turn = turnView(Date.now() - (entry.seconds ?? 0) * 1000);
      const displayText = looksLikeRawJson(entry.text)
        ? (window.relayJsonRepair?.extractReadableSay?.(entry.text, ['project', 'patch']) || 'Board design response ready to apply.')
        : (entry.text || '');
      renderMd(turn.body, displayText);
      for (const label of entry.steps ?? []) step(turn, label);
      finishTurn(turn, entry, s, idx);
      return turn.row;
    });
    if (s.running && s.liveTurn) nodes.push(s.liveTurn.row);
    for (const item of s.queue ?? []) nodes.push(queuedBubble(s, item));
    ui.chatBody.replaceChildren(...nodes);
    ui.chatBody.scrollTop = ui.chatBody.scrollHeight;
    updateSend();
  }
  function liveEvent(s, event) {
    const turn = s.liveTurn; if (!turn) return;
    if (event.reset) { s.live.text = ''; turn.shownSay = ''; renderMd(turn.body, ''); turn.buildRow?.remove(); turn.buildRow = null; turn.wrote = false; }
    if (event.thinking) thinking(turn, event.thinking);
    if (event.step) { s.live.steps.push(event.step); step(turn, event.step); }
    if (event.text) {
      s.live.text += event.text;
      turn.wrote = true; turn.workDots.dataset.phase = 'writing';
      const answer = readable(s.live.text);
      if (answer.say !== turn.shownSay) { turn.shownSay = answer.say; renderMd(turn.body, answer.say); }
      if (answer.building) {
        const label = 'Using PCB · Designing the board · ' + (s.live.text.length / 1024).toFixed(1) + ' KB';
        if (!turn.buildRow) { turn.buildRow = stepRow(label); showActivity(turn).append(turn.buildRow); turn.activitySteps++; } else turn.buildRow.querySelector('.step-target').textContent = label.replace('Using PCB · ', '');
        setActivityLine(turn, label, false); turn.lastStep = label;
      }
    }
    ui.chatBody.scrollTop = ui.chatBody.scrollHeight;
  }
  window.relayAI?.onPcbProgress?.((askId, event) => { const s = [...sessions.values()].find((x) => x.askId === askId); if (s?.live && event) liveEvent(s, event); });
  const asksForWeb = /\b(?:search|look\s*up|datasheet|web|internet|online|google)\b|\b(?:wyszukaj|poszukaj|szukaj|internec\w*|w\s+sieci)\b/i;
  // What the model sees of the board: everything, with long track lists summarised.
  function boardForAi(p) {
    const copy = clone(p);
    delete copy.schematic;
    const text = JSON.stringify(copy);
    if (text.length < 60000) return text;
    copy.tracks = `(${p.tracks.length} tracks routed; send "removeTracks" for a net to reroute it)`;
    return JSON.stringify(copy).slice(0, 120000);
  }
  async function send() {
    const s = current; if (!s) return;
    const text = ui.promptArea.value.trim();
    const attached = [...(s.pendingFiles || [])];
    if (!text && !attached.length) return;
    ui.promptArea.value = ''; ui.promptArea.style.height = 'auto';
    s.pendingFiles = [];
    ui.renderAttachBar(s);
    updateSend();
    const promptText = text || 'Use the attached reference image(s) for the PCB design.';
    if (s.running) {
      (s.queue ??= []).push({ text: promptText, files: attached });
      renderChat(s);
      return;
    }
    await runTurn(s, promptText, attached);
  }
  async function ask(s, messages, opts = {}) {
    const model = (typeof selectedModel === 'string' && selectedModel) ? { model: selectedModel, provider: selectedProvider } : null;
    if (!model) throw new Error('Choose a model first (the button next to Send).');
    const options = typeof opts === 'string' ? { research: opts } : (opts || {});
    s.askId = crypto.randomUUID();
    const res = await window.relayAI.pcbAsk({
      id: s.askId,
      provider: model.provider,
      model: model.model,
      messages,
      ...(options.research ? { research: options.research } : {}),
      ...(options.noLookup ? { noLookup: true } : {}),
      think: typeof thinkingLevel !== 'undefined' && !thinkingLevel.disabled && thinkingLevel.value ? thinkingLevel.value : undefined,
    });
    if (res?.researchNotes) {
      s.researchNotes = [s.researchNotes, res.researchNotes].filter(Boolean).join('\n\n').slice(-24000);
    }
    return { res, model };
  }
  function addUsage(entry, usage) {
    if (!usage) return;
    if (!entry.usage) { entry.usage = { ...usage, at: Date.now() }; return; }
    for (const key of ['input', 'output', 'cached', 'cacheWrite']) entry.usage[key] = (entry.usage[key] ?? 0) + (usage[key] ?? 0);
  }
  // Every track and via removed and the board routed again; kept only when fewer connections stay open and no new
  // clearance errors appear (a route the AI drew by hand on purpose stays when the new one is not better).
  async function rerouteFromScratch(s) {
    const before = connOf(s).ratsnest.length;
    if (!before) return false;
    const bare = { ...s.project, tracks: [], vias: [] };
    let result;
    try { result = await routeInWorker(bare, {}); } catch { return false; }
    if (s.stopRequested) return false;
    const trial = { ...bare, tracks: result.tracks, vias: result.vias };
    const copperErrors = (p) => eng.drc(p).filter((i) => i.severity === 'error' && ['short', 'clearance', 'edge', 'hole'].includes(i.type)).length;
    if (eng.connectivity(trial).ratsnest.length >= before || copperErrors(trial) > copperErrors(s.project)) return false;
    change(s, (p) => { p.tracks = result.tracks; p.vias = result.vias; });
    runChecks(s);
    return true;
  }
  async function applyAndVerifyBoard(s, parsed, entry, { model, messages, rawText }) {
    const before = JSON.stringify(s.project);
    change(s, (p) => Object.assign(p, parsed.project ? normalize({ ...parsed.project, schematic: { positions: {} } }) : applyPatch(p, parsed.patch)));
    entry.undoTo = before;
    if (parsed.project) { s.selected = null; s.cam = {}; fitView(s); }
    const fromLibrary = await resolveParts(s);
    if (fromLibrary) liveStep(s, `Using PCB · Loaded ${fromLibrary} footprints and symbols from the KiCad library`);
    liveStep(s, `Using PCB · Placed ${s.project.components.length} parts · ${s.project.nets.length} nets`);
    const needsInitialRoute = parsed.autoroute || (parsed.project && !s.project.tracks.length && connOf(s).ratsnest.length > 0);
    if (needsInitialRoute && !s.stopRequested) {
      liveStep(s, `Using PCB · Routing ${connOf(s).ratsnest.length} connections`);
      const result = await autoroute(s, Array.isArray(parsed.autoroute) ? parsed.autoroute : undefined);
      if (result) liveStep(s, `Using PCB · Routed ${result.routed} connections${result.failed.length ? ' · ' + result.failed.length + ' failed' : ''}`);
    }
    // Routing the whole board again from scratch often connects what routing around the first tracks could not.
    if (connOf(s).ratsnest.length && !s.stopRequested) {
      liveStep(s, `Using PCB · Rerouting the board from scratch (${connOf(s).ratsnest.length} unrouted)`);
      if (await rerouteFromScratch(s)) liveStep(s, `Using PCB · Rerouted · ${connOf(s).ratsnest.length} unrouted`);
    }
    // Automatic multi-pass DRC/ERC + unrouted fix loop (no re-searching): iterate until clean or max 6 passes.
    let found = runChecks(s);
    let errors = found.filter((i) => i.severity === 'error');
    let unrouted = connOf(s).ratsnest;
    liveStep(s, `Using PCB · Checked DRC and ERC · ${errors.length} errors, ${found.length - errors.length} warnings, ${unrouted.length} unrouted`);

    const fixHistory = [...messages, { role: 'assistant', content: String(rawText || entry.text || '').slice(0, 50000) }];
    let stalledPasses = 0;
    for (let pass = 1; pass <= 6 && (errors.length > 0 || unrouted.length > 0) && model && model.provider !== 'local' && !s.stopRequested; pass++) {
      const prevScore = errors.length + unrouted.length;
      const errLines = errors.slice(0, 60).map((i) => '- [' + i.type + '] ' + i.message + (i.x || i.y ? ` at (${i.x.toFixed(2)}, ${i.y.toFixed(2)})` : '')).join('\n');
      const unroutedNets = [...new Set(unrouted.map((u) => `${u.net} (${u.fromPad.ref}.${u.fromPad.num} -> ${u.toPad.ref}.${u.toPad.num})`))].slice(0, 30);
      // If the user queued a message while we were working, deliver it directly into this fix step!
      let userSteerNote = '';
      if (s.queue?.length && !s.sendNext) {
        const steerItems = s.queue.splice(0);
        const steerText = steerItems.map((q) => q.text).filter(Boolean).join('\n');
        const steerThumbs = steerItems.flatMap((q) => (q.files || []).map((f) => f.dataUrl));
        if (steerText) {
          s.log.push({ role: 'user', text: steerText, ...(steerThumbs.length ? { thumbs: steerThumbs } : {}) });
          userSteerNote = `\n\nAdditional user note sent while you were working:\n${steerText}`;
          liveStep(s, 'Using PCB · Read follow-up message from user');
          renderChat(s);
        }
      }
      liveStep(s, `Using PCB · Auto-fixing DRC/routing (pass ${pass}/6 · ${errors.length} errors, ${unrouted.length} unrouted)`);
      const fixPrompt = `Relay applied your answer and ran DRC/ERC + autorouting. Do NOT claim "Fixed all DRC errors" — Relay will verify automatically.\n\nCurrent board JSON:\n${boardForAi(s.project)}\n\nRemaining DRC/ERC errors (${errors.length}):\n${errLines || '(none)'}\n\nUnrouted connections (${unrouted.length}):\n${unroutedNets.join('\n') || '(none)'}${userSteerNote}\n\nFix ALL remaining errors and unrouted connections with a patch: spread overlapping/crowded parts apart (>= 0.8 mm between courtyards), expand board width/height slightly if cramped, move pads >= edgeClearance from edges, fix missing pins/nets, include "removeTracks" for affected nets (or all routed nets) and set "autoroute": true. Answer ONLY valid JSON {"say": "short note on what this patch changed", "patch": {...}, "autoroute": true}.`;
      const fix = await ask(s, [...fixHistory.slice(-6), { role: 'user', content: fixPrompt }], { noLookup: true });
      addUsage(entry, fix.res?.usage);
      if (!fix.res || fix.res.error || fix.res.cancelled) break;
      const fixed = parseAnswer(fix.res.text);
      if (fixed.parseFailed || fixed.noChange || !(fixed.patch || fixed.project)) break;
      const movedParts = Boolean(fixed.patch?.components?.length || fixed.project);
      const hadTrackErrors = errors.some((e) => ['clearance', 'short', 'edge', 'hole', 'unconnected'].includes(e.type));
      change(s, (p) => {
        if (fixed.project) {
          Object.assign(p, normalize({ ...fixed.project, schematic: { positions: {} } }));
        } else {
          // If parts moved and the model didn't explicitly rip old tracks while track/clearance errors existed, rip tracks so autorouter produces clean paths.
          const patch = { ...fixed.patch };
          if (movedParts && hadTrackErrors && !patch.removeTracks?.length && !Array.isArray(patch.tracks)) {
            p.tracks = [];
            p.vias = [];
          }
          Object.assign(p, applyPatch(p, patch));
        }
      });
      await resolveParts(s);
      if (fixed.autoroute || (fixed.autoroute !== false && connOf(s).ratsnest.length > 0)) {
        await autoroute(s, Array.isArray(fixed.autoroute) ? fixed.autoroute : undefined);
      }
      if (connOf(s).ratsnest.length && !s.stopRequested) await rerouteFromScratch(s);
      found = runChecks(s);
      errors = found.filter((i) => i.severity === 'error');
      unrouted = connOf(s).ratsnest;
      liveStep(s, `Using PCB · Pass ${pass} check · ${errors.length} errors, ${unrouted.length} unrouted`);
      if (fixed.say) entry.text = [entry.text, fixed.say].filter(Boolean).join('\n\n');
      fixHistory.push({ role: 'user', content: `Fix pass ${pass} applied.` }, { role: 'assistant', content: String(fixed.say || 'Applied fix patch.').slice(0, 2000) });
      const nextScore = errors.length + unrouted.length;
      if (nextScore >= prevScore) stalledPasses++; else stalledPasses = 0;
      if (stalledPasses >= 2) break;
    }

    const finalIssues = s.issues ?? runChecks(s, false);
    const finalErrors = finalIssues.filter((i) => i.severity === 'error').length;
    const finalUnrouted = connOf(s).ratsnest.length;
    entry.badge = `Board ready · ${s.project.components.length} parts · ${finalUnrouted ? finalUnrouted + ' unrouted' : 'routed'} · DRC ${finalErrors ? finalErrors + ' errors' : 'clean'}`;
    if (finalErrors > 0 || finalUnrouted > 0) {
      entry.error = `Board still has ${finalErrors} DRC/ERC error${finalErrors === 1 ? '' : 's'}${finalUnrouted ? ` and ${finalUnrouted} unrouted connection${finalUnrouted === 1 ? '' : 's'}` : ''} after automatic fixing. Open the Checks panel or ask me to continue fixing.`;
    }
  }
  async function runTurn(s, text, attachedImages = []) {
    const thumbs = attachedImages.map((img) => img.dataUrl).filter(Boolean);
    s.log.push({ role: 'user', text, ...(thumbs.length ? { thumbs } : {}) });
    s.running = true; s.stopRequested = false; s.sendNext = false; s.live = { text: '', steps: [] };
    const started = Date.now();
    s.liveTurn = turnView(started); s.liveTurn.timer = setInterval(s.liveTurn.tick, 250);
    showActivity(s.liveTurn); setActivityLine(s.liveTurn, 'Working…', false);
    renderChat(s);
    const entry = { role: 'assistant', text: '' };
    try {
      // 1. If a previous reply already designed the board (e.g. raw JSON failed to parse earlier) and board is empty or user asked to retry/show, recover it immediately with ZERO re-searching!
      const recoverable = findRecoverableReply(s);
      if (recoverable && (s.project.components.length === 0 || isRetryOrShowRequest(text))) {
        const recoveredParsed = parseAnswer(recoverable.raw);
        if (!recoveredParsed.parseFailed && (recoveredParsed.project || recoveredParsed.patch)) {
          liveStep(s, 'Using PCB · Recovered board from previous reply');
          recoverable.entry.recovered = true;
          delete recoverable.entry.rawFailedJson;
          if (looksLikeRawJson(recoverable.entry.text)) recoverable.entry.text = recoveredParsed.say || 'Designed the board.';
          entry.text = recoveredParsed.say || 'Applied the board from the previous reply.';
          const model = (typeof selectedModel === 'string' && selectedModel) ? { model: selectedModel, provider: selectedProvider } : null;
          await applyAndVerifyBoard(s, recoveredParsed, entry, { model, messages: s.apiMessages.slice(-6), rawText: recoverable.raw });
          s.apiMessages.push({ role: 'user', content: text }, { role: 'assistant', content: (entry.text || 'Applied the board.').slice(0, 4000) });
          return;
        }
        // Raw JSON was genuinely corrupted/truncated: ask the model to ONLY fix the JSON syntax WITHOUT doing any web/KiCad searches!
        if (isRetryOrShowRequest(text)) {
          liveStep(s, 'Using PCB · Repairing previous board JSON without re-searching');
          const repairPrompt = `You already designed the board below, but your previous reply had invalid JSON so Relay could not display it. Do NOT search the web or KiCad library again. Output ONLY the exact same complete board as valid RFC 8259 JSON (keep "say" short and escape any double quotes inside "say" as \\").\n\nPrevious reply:\n${String(recoverable.raw).slice(0, 140000)}`;
          const { res, model } = await ask(s, [{ role: 'user', content: repairPrompt }], { noLookup: true });
          if (res?.cancelled) entry.text = 'Stopped.';
          else if (res?.error) entry.error = res.error;
          else {
            const parsed = parseAnswer(res.text);
            addUsage(entry, res.usage);
            if (!parsed.parseFailed && (parsed.project || parsed.patch)) {
              recoverable.entry.recovered = true;
              delete recoverable.entry.rawFailedJson;
              entry.text = parsed.say || 'Applied the repaired board.';
              await applyAndVerifyBoard(s, parsed, entry, { model, messages: [{ role: 'user', content: repairPrompt }], rawText: res.text });
              s.apiMessages.push({ role: 'user', content: text }, { role: 'assistant', content: (entry.text || 'Applied the board.').slice(0, 4000) });
            } else {
              entry.text = parsed.say || '';
              entry.rawFailedJson = String(res.text || '').slice(0, 180000);
              entry.error = 'The model returned malformed JSON that could not be applied to the board. Click Regenerate or try another model.';
            }
          }
          return;
        }
      }

      const issues = runChecks(s, false);
      const summary = `DRC/ERC now: ${issues.filter((i) => i.severity === 'error').length} errors, ${issues.length - issues.filter((i) => i.severity === 'error').length} warnings. Unrouted connections: ${connOf(s).ratsnest.length}.`;
      const priorResearch = s.researchNotes ? `\n\nPrior KiCad library & datasheet lookup notes from earlier in this session (reuse these, do NOT look them up again):\n${s.researchNotes.slice(-12000)}` : '';
      const content = `Current board JSON:\n${boardForAi(s.project)}\n\n${summary}${priorResearch}\n\nUser request:\n${text}`;
      const images = attachedImages.map((img) => img.base64).filter(Boolean);
      const messages = [...s.apiMessages.slice(-8), { role: 'user', content, ...(images.length ? { images } : {}) }];

      // Web research & KiCad lookup are offered on normal design turns (disabled on pure retry/formatting turns).
      const skipSearch = isRetryOrShowRequest(text) && !asksForWeb.test(text);
      const { res, model } = await ask(s, messages, skipSearch ? { noLookup: true } : { research: text });
      if (res?.cancelled) entry.text = 'Stopped.';
      else if (res?.error) entry.error = res.error;
      else {
        let parsed = parseAnswer(res.text);
        let rawUsed = res.text;
        addUsage(entry, res.usage);
        // Automatic one-shot JSON repair without re-searching if the model emitted broken JSON.
        if (parsed.parseFailed && !s.stopRequested) {
          liveStep(s, 'Using PCB · Fixing JSON formatting (without re-searching)');
          const repairPrompt = 'Your previous reply contained invalid JSON (for example an unescaped double quote inside "say" or truncated ending) so Relay could not apply the board. Do NOT search the web or KiCad library again. Output ONLY the exact same board as valid RFC 8259 JSON with a short "say" containing no unescaped quotes.';
          const repaired = await ask(s, [...messages.slice(-4), { role: 'assistant', content: String(res.text || '').slice(0, 140000) }, { role: 'user', content: repairPrompt }], { noLookup: true }).catch(() => null);
          addUsage(entry, repaired?.res?.usage);
          if (repaired?.res && !repaired.res.error && !repaired.res.cancelled) {
            const reparsed = parseAnswer(repaired.res.text);
            if (!reparsed.parseFailed) { parsed = reparsed; rawUsed = repaired.res.text; }
          }
        }
        entry.text = parsed.say || '';
        if (parsed.parseFailed) {
          entry.rawFailedJson = String(rawUsed || '').slice(0, 180000);
          entry.error = 'The model returned malformed JSON that could not be applied to the board. Click Regenerate or try again.';
        } else if (!parsed.noChange && (parsed.project || parsed.patch)) {
          await applyAndVerifyBoard(s, parsed, entry, { model, messages, rawText: rawUsed });
        }
        s.apiMessages.push({ role: 'user', content: text }, { role: 'assistant', content: (entry.text || 'Updated the board.').slice(0, 4000) });
      }
    } catch (error) {
      entry.error = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    } finally {
      entry.steps = s.live.steps.slice(-16);
      entry.seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
      s.log.push(entry);
      clearInterval(s.liveTurn?.timer);
      s.liveTurn = null; s.live = null; s.running = false; s.askId = null;
      const queued = [...(s.queue ?? [])];
      const sendNext = Boolean(s.sendNext);
      const stopped = Boolean(s.stopRequested);
      s.stopRequested = false; s.sendNext = false;
      renderChat(s);
      saveSession(s);
      if (queued.length) {
        s.queue = [];
        if (stopped && !sendNext) {
          ui.promptArea.value = [ui.promptArea.value.trim(), ...queued.map((q) => q.text)].filter(Boolean).join('\n');
          for (const q of queued) s.pendingFiles.push(...(q.files || []));
          ui.renderAttachBar(s);
          renderChat(s);
          updateSend();
        } else {
          const mergedText = queued.map((q) => q.text).filter(Boolean).join('\n');
          const mergedFiles = queued.flatMap((q) => q.files || []);
          void runTurn(s, mergedText || 'Apply the attached images.', mergedFiles);
        }
      }
    }
  }

  // ===================================================== The tab =====================================================
  const active = () => toggle.getAttribute('aria-expanded') === 'true';
  // Each board has its own model: a new one starts with the model on screen, and coming back to a board brings its model back.
  function useSessionModel(s) {
    if (!s.model?.model) { if (typeof selectedModel === 'string' && selectedModel) { s.model = { provider: selectedProvider, model: selectedModel }; saveSession(s); } return; }
    if (typeof chooseModel === 'function' && (s.model.model !== selectedModel || s.model.provider !== selectedProvider)) {
      window.relayRestoringModel = true;
      try { chooseModel(s.model.model, s.model.provider); } finally { window.relayRestoringModel = false; }
    }
    syncModel();
  }
  (window.relayModelOwners ??= []).push(() => (active() && current && !panel.hidden ? { assign: (choice) => { current.model = choice; saveSession(current); syncModel(); } } : null));
  function setOpen(on) {
    if (on === active()) return;
    toggle.setAttribute('aria-expanded', String(on));
    panel.hidden = !on;
    if (on) requestAnimationFrame(resize);
  }
  toggle.addEventListener('click', () => setOpen(!active()));
  async function show(tab) {
    if (!tab) return;
    const id = tab.designId || (tab.designId = crypto.randomUUID());
    mount();
    let s = sessions.get(id);
    if (!s) {
      s = newSession(id);
      sessions.set(id, s);
      const saved = await dbStore.get(id).catch(() => null);
      if (saved?.project) {
        s.project = normalize(saved.project);
        s.projectName = saved.projectName ?? '';
        s.log = saved.log ?? []; s.apiMessages = saved.apiMessages ?? [];
        s.researchNotes = saved.researchNotes ?? '';
        s.view = saved.view ?? 'pcb'; s.cam = saved.cam ?? {}; s.layerVis = saved.layerVis ?? {}; s.activeLayer = saved.activeLayer ?? 'F.Cu';
        if (saved.model?.model) s.model = saved.model;
      } else if (tab.name && tab.name !== 'PCB Design') s.project.title = tab.name;
    }
    current = s;
    version++;
    useSessionModel(s);
    void resolveParts(s);
    setTool('select');
    refreshAll(s);
    ui.renderAttachBar(s);
    renderChat(s);
    setView(s, s.view);
    syncModel();
  }
  window.relayPcb = {
    show, active,
    listSessions: readSessionIndex,
    openSession: (id) => {
      if (!id || !window.relayTabs?.model) return;
      const existing = window.relayTabs.model.tabs.find((t) => t.kind === 'pcb' && t.designId === id);
      window.relayTabs.home?.(false);
      if (existing) { window.relayTabs.activate(existing.id); return; }
      const entry = readSessionIndex().find((s) => s.id === id);
      const tab = window.relayTabs.model.add('pcb', { designId: id, ...(entry?.title ? { name: entry.title } : {}) });
      window.relayTabs.activate(tab.id);
      window.relayTabs.render?.();
    },
    forget: (id) => { sessions.delete(id); removeSessionIndex(id); void dbStore.del(id).catch(() => {}); },
    get session() { return current; },
    // Opens a project in the board on screen (used by tests and by files dropped on the tab).
    load(project) { if (!current) return false; change(current, (p) => Object.assign(p, normalize(project))); current.selected = null; current.cam = {}; fitView(current); return resolveParts(current); },
    setView: (view) => setView(current, view),
    autoroute: (nets) => autoroute(current, nets),
    checks: () => runChecks(current),
  };
})();
