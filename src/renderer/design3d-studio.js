'use strict';

// Relay 3D Design Studio (inspired by Claude 3D Artifacts):
// Standalone non-joinable tab with a narrow 1/5 AI chat sidebar on the left and a
// full 4/5 Three.js PBR studio viewport on the right. Supports procedural PBR models,
// live parametric sliders/color pickers, raycast outliner selection, clay/wire/x-ray
// shading, exploded view, section cut, studio lighting presets, GLB/STL/OBJ import & export,
// PNG snapshot, Blueprint JSON live editing, and multimodal AI refinement.

(() => {
  const panel = document.getElementById('design3d-panel');
  const toggle = document.getElementById('toggle-design3d');
  if (!panel || !toggle) return;

  // A new design starts empty; the first request to the AI builds the model.
  function defaultScene() {
    return {
      title: '3D Design',
      units: 'cm',
      environment: 'studio',
      background: '#111216',
      ground: { show: true, grid: true, color: '#181a20' },
      camera: { position: [3.6, 2.8, 4.2], target: [0, 1, 0], fov: 40 },
      controls: [],
      materials: {},
      parts: [],
    };
  }

  // ----- Safe zero-eval parametric expression evaluator (CSP safe) -----
  function evalExpr(expr, params = {}, t = 0, vars = null) {
    if (typeof expr === 'number') return Number.isFinite(expr) ? expr : 0;
    if (typeof expr === 'boolean') return expr ? 1 : 0;
    if (typeof expr !== 'string') return 0;
    const raw = expr.trim();
    if (!raw) return 0;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
    if (raw.startsWith('$') && /^\$[a-zA-Z_][a-zA-Z0-9_]*$/.test(raw)) {
      const val = params[raw.slice(1)];
      if (typeof val === 'boolean') return val ? 1 : 0;
      const num = Number(val);
      return Number.isFinite(num) ? num : 0;
    }
    const tokens = [];
    let i = 0;
    while (i < raw.length) {
      const ch = raw[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        let j = i;
        while (j < raw.length && /[0-9.]/.test(raw[j])) j++;
        tokens.push({ type: 'num', val: Number(raw.slice(i, j)) || 0 });
        i = j; continue;
      }
      if (ch === '$') {
        let j = i + 1;
        while (j < raw.length && /[a-zA-Z0-9_]/.test(raw[j])) j++;
        const v = params[raw.slice(i + 1, j)];
        tokens.push({ type: 'num', val: typeof v === 'boolean' ? (v ? 1 : 0) : (Number(v) || 0) });
        i = j; continue;
      }
      if (/[a-zA-Z_]/.test(ch)) {
        let j = i;
        while (j < raw.length && /[a-zA-Z0-9_]/.test(raw[j])) j++;
        const id = raw.slice(i, j);
        if (id === 't') tokens.push({ type: 'num', val: Number(t) || 0 });
        else if (id === 'pi' || id === 'PI') tokens.push({ type: 'num', val: Math.PI });
        else if (id === 'true') tokens.push({ type: 'num', val: 1 });
        else if (id === 'false') tokens.push({ type: 'num', val: 0 });
        else if (vars && Object.hasOwn(vars, id) && raw[j] !== '(') tokens.push({ type: 'num', val: Number(vars[id]) || 0 });
        else tokens.push({ type: 'id', val: id });
        i = j; continue;
      }
      const two = raw.slice(i, i + 2);
      if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) { tokens.push({ type: 'op', val: two }); i += 2; continue; }
      if ('+-*/%()?,:<>!'.includes(ch)) { tokens.push({ type: 'op', val: ch }); i++; continue; }
      i++;
    }
    let pos = 0;
    const peek = () => tokens[pos];
    const take = () => tokens[pos++];
    function pTernary() {
      const c = pOr();
      if (peek()?.type === 'op' && peek().val === '?') {
        take(); const y = pTernary();
        if (peek()?.type === 'op' && peek().val === ':') take();
        const n = pTernary(); return c ? y : n;
      }
      return c;
    }
    function pOr() { let l = pAnd(); while (peek()?.val === '||') { take(); const r = pAnd(); l = (l || r) ? 1 : 0; } return l; }
    function pAnd() { let l = pCmp(); while (peek()?.val === '&&') { take(); const r = pCmp(); l = (l && r) ? 1 : 0; } return l; }
    function pCmp() {
      let l = pAdd();
      while (peek()?.type === 'op' && ['>', '<', '>=', '<=', '==', '!='].includes(peek().val)) {
        const op = take().val; const r = pAdd();
        l = op === '>' ? +(l > r) : op === '<' ? +(l < r) : op === '>=' ? +(l >= r) : op === '<=' ? +(l <= r) : op === '==' ? +(l == r) : +(l != r);
      }
      return l;
    }
    function pAdd() { let l = pMul(); while (peek()?.val === '+' || peek()?.val === '-') { const op = take().val; const r = pMul(); l = op === '+' ? l + r : l - r; } return l; }
    function pMul() {
      let l = pUnary();
      while (peek()?.val === '*' || peek()?.val === '/' || peek()?.val === '%') {
        const op = take().val; const r = pUnary();
        l = op === '*' ? l * r : op === '/' ? (r === 0 ? 0 : l / r) : (r === 0 ? 0 : l % r);
      }
      return l;
    }
    function pUnary() {
      if (peek()?.val === '-') { take(); return -pUnary(); }
      if (peek()?.val === '+') { take(); return pUnary(); }
      if (peek()?.val === '!') { take(); return pUnary() ? 0 : 1; }
      return pPrim();
    }
    function pPrim() {
      const tok = peek();
      if (!tok) return 0;
      if (tok.type === 'num') { take(); return tok.val; }
      if (tok.val === '(') { take(); const v = pTernary(); if (peek()?.val === ')') take(); return v; }
      if (tok.type === 'id') {
        const fn = take().val.toLowerCase();
        const args = [];
        if (peek()?.val === '(') {
          take();
          while (peek() && peek().val !== ')') { args.push(pTernary()); if (peek()?.val === ',') take(); }
          if (peek()?.val === ')') take();
        }
        const [a = 0, b = 0, c = 0] = args;
        if (fn === 'sin') return Math.sin(a);
        if (fn === 'cos') return Math.cos(a);
        if (fn === 'tan') return Math.tan(a);
        if (fn === 'abs') return Math.abs(a);
        if (fn === 'sqrt') return Math.sqrt(Math.max(0, a));
        if (fn === 'min') return Math.min(...(args.length ? args : [0]));
        if (fn === 'max') return Math.max(...(args.length ? args : [0]));
        if (fn === 'pow') return Math.pow(a, b);
        if (fn === 'floor') return Math.floor(a);
        if (fn === 'ceil') return Math.ceil(a);
        if (fn === 'round') return Math.round(a);
        if (fn === 'clamp') return Math.max(b, Math.min(c, a));
        if (fn === 'exp') return Math.exp(Math.min(50, a));
        if (fn === 'log') return a > 0 ? Math.log(a) : 0;
        if (fn === 'atan2') return Math.atan2(a, b);
        if (fn === 'asin') return Math.asin(Math.max(-1, Math.min(1, a)));
        if (fn === 'acos') return Math.acos(Math.max(-1, Math.min(1, a)));
        if (fn === 'atan') return Math.atan(a);
        if (fn === 'sign') return Math.sign(a);
        if (fn === 'mix' || fn === 'lerp') return a + (b - a) * c;
        if (fn === 'smoothstep') { const x = Math.max(0, Math.min(1, (c - a) / ((b - a) || 1))); return x * x * (3 - 2 * x); }
        return a;
      }
      take();
      return 0;
    }
    try { const out = pTernary(); return Number.isFinite(out) ? out : 0; } catch { return 0; }
  }

  function resolveColor(val, params = {}, fallback = '#cccccc', depth = 0) {
    if (typeof val !== 'string') return fallback;
    const raw = val.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (/^\$[a-zA-Z_][a-zA-Z0-9_]*$/.test(raw)) {
      const value = params[raw.slice(1)];
      return value === undefined ? fallback : resolveColor(String(value), params, fallback, depth + 1);
    }
    // condition ? colour : colour (the first ? and its matching : at the top level)
    const ask = raw.indexOf('?');
    if (ask > 0 && depth < 6) {
      let level = 0, at = -1;
      for (let i = ask + 1; i < raw.length; i++) {
        if (raw[i] === '?') level++;
        else if (raw[i] === ':') { if (level === 0) { at = i; break; } level--; }
      }
      if (at > 0) return resolveColor(evalExpr(raw.slice(0, ask), params) ? raw.slice(ask + 1, at) : raw.slice(at + 1), params, fallback, depth + 1);
    }
    return /^(#[0-9a-f]{3,8}|rgb|hsl|[a-z]+$)/i.test(raw) ? raw : fallback;
  }

  function applyPatch(baseScene, patch) {
    const next = JSON.parse(JSON.stringify(baseScene || defaultScene()));
    if (!patch || typeof patch !== 'object') return next;
    if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
    if (typeof patch.environment === 'string') next.environment = patch.environment;
    if (patch.sun && typeof patch.sun === 'object') next.sun = { ...(next.sun || {}), ...patch.sun };
    if (typeof patch.background === 'string') next.background = patch.background;
    if (patch.ground && typeof patch.ground === 'object') next.ground = { ...(next.ground || {}), ...patch.ground };
    if (patch.camera && typeof patch.camera === 'object') next.camera = { ...(next.camera || {}), ...patch.camera };
    if (Array.isArray(patch.controls)) next.controls = patch.controls;
    if (patch.materials && typeof patch.materials === 'object') next.materials = { ...(next.materials || {}), ...patch.materials };
    if (patch.glow !== undefined) next.glow = patch.glow;
    // Sequences are added or replaced by their id.
    if (Array.isArray(patch.sequences) || Array.isArray(patch.removeSequenceIds)) {
      const drop = new Set((patch.removeSequenceIds || []).map(String));
      const list = (Array.isArray(next.sequences) ? next.sequences : []).filter((q) => q && !drop.has(String(q.id)));
      for (const sequence of patch.sequences || []) {
        const at = list.findIndex((q) => String(q.id) === String(sequence?.id));
        if (at >= 0) list[at] = sequence; else if (sequence) list.push(sequence);
      }
      next.sequences = list;
    }
    if (!Array.isArray(next.parts)) next.parts = [];
    if (Array.isArray(patch.removePartIds) && patch.removePartIds.length) {
      const drop = new Set(patch.removePartIds.map(String));
      const prune = (list) => list
        .filter((p) => p && !drop.has(String(p.id)))
        .map((p) => (Array.isArray(p.children) ? { ...p, children: prune(p.children) } : p));
      next.parts = prune(next.parts);
    }
    if (Array.isArray(patch.upsertParts)) {
      for (const part of patch.upsertParts) {
        if (!part || !part.id) continue;
        let replaced = false;
        const walk = (list) => list.map((item) => {
          if (item.id === part.id) { replaced = true; return part; }
          if (Array.isArray(item.children)) return { ...item, children: walk(item.children) };
          return item;
        });
        next.parts = walk(next.parts);
        if (!replaced) next.parts.push(part);
      }
    }
    return next;
  }

  // ----- Lazy load bundled Three.js studio -----
  let enginePromise = null;
  function loadThreeEngine() {
    if (window.relayThreeStudio) return Promise.resolve(window.relayThreeStudio);
    enginePromise ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '../../vendor/design3d/three-studio.js';
      script.onload = () => (window.relayThreeStudio ? resolve(window.relayThreeStudio) : reject(new Error('3D engine failed to initialize.')));
      script.onerror = () => reject(new Error('Could not load ../../vendor/design3d/three-studio.js.'));
      document.head.append(script);
    });
    return enginePromise;
  }

  // ----- IndexedDB persistence per 3D Design tab -----
  const dbStore = (() => {
    let opened;
    const open = () => opened ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('relay-design3d', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('designs');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const run = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('designs', mode);
        const req = fn(tx.objectStore('designs'));
        tx.oncomplete = () => resolve(req?.result);
        tx.onerror = () => reject(tx.error);
      });
    };
    return {
      get: (id) => run('readonly', (s) => s.get(id)),
      put: (id, val) => run('readwrite', (s) => s.put(val, id)),
      del: (id) => run('readwrite', (s) => s.delete(id)),
      entries: async () => {
        const db = await open();
        return new Promise((resolve, reject) => {
          const out = [];
          const tx = db.transaction('designs', 'readonly');
          const req = tx.objectStore('designs').openCursor();
          req.onsuccess = () => {
            const cur = req.result;
            if (!cur) return;
            out.push([cur.key, cur.value]);
            cur.continue();
          };
          tx.oncomplete = () => resolve(out);
          tx.onerror = () => reject(tx.error);
        });
      },
    };
  })();

  // ----- DOM helper -----
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const ch of children.flat()) {
      if (ch === null || ch === undefined || ch === false) continue;
      node.append(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  };
  const ph = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });

  // ----- Procedural CanvasTextures for PBR materials -----
  const textureCache = new Map();
  function getProceduralTexture(THREE, kind, baseColor = '#888888', screenText = '') {
    const key = `${kind}:${baseColor}:${screenText}`;
    if (textureCache.has(key)) return textureCache.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = baseColor || '#888888';
    ctx.fillRect(0, 0, 512, 512);

    if (kind === 'wood') {
      for (let y = 0; y < 512; y += 2) {
        const wave = Math.sin(y * 0.04) * 14 + Math.sin(y * 0.17) * 5;
        ctx.fillStyle = (Math.floor((y + wave) / 8) % 2 === 0) ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(0, y, 512, 2);
      }
    } else if (kind === 'brushedMetal') {
      for (let y = 0; y < 512; y++) {
        const alpha = 0.03 + ((y * 73) % 19) * 0.004;
        ctx.fillStyle = (y % 2 === 0) ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
        ctx.fillRect(0, y, 512, 1);
      }
    } else if (kind === 'carbon') {
      ctx.fillStyle = '#181a1f';
      ctx.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 512; y += 16) {
        for (let x = 0; x < 512; x += 16) {
          ctx.fillStyle = ((x / 16 + y / 16) % 2 === 0) ? '#262932' : '#111318';
          ctx.fillRect(x, y, 14, 7);
          ctx.fillStyle = '#1d2028';
          ctx.fillRect(x + 2, y + 8, 12, 6);
        }
      }
    } else if (kind === 'checker') {
      for (let y = 0; y < 512; y += 64) {
        for (let x = 0; x < 512; x += 64) {
          if (((x / 64) + (y / 64)) % 2 === 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.18)';
            ctx.fillRect(x, y, 64, 64);
          }
        }
      }
    } else if (kind === 'marble') {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      for (let k = 0; k < 18; k++) {
        ctx.lineWidth = 1 + (k % 3);
        ctx.beginPath();
        let x = (k * 41) % 512;
        ctx.moveTo(x, 0);
        for (let y = 0; y <= 512; y += 32) {
          x += Math.sin(y * 0.02 + k) * 22;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else if (kind === 'fabric') {
      for (let i = 0; i < 512; i += 6) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(i, 0, 2, 512);
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        ctx.fillRect(0, i, 512, 2);
      }
    } else if (kind === 'grid') {
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 2;
      for (let i = 0; i <= 512; i += 32) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
      }
    } else if (kind === 'concrete') {
      for (let n = 0; n < 3500; n++) {
        const x = (n * 197) % 512;
        const y = (n * 353) % 512;
        ctx.fillStyle = (n % 2 === 0) ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect(x, y, 3, 3);
      }
    } else if (kind === 'screen') {
      ctx.fillStyle = '#0c1118';
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 4;
      ctx.strokeRect(18, 18, 476, 476);
      ctx.fillStyle = '#e0f2fe';
      ctx.font = 'bold 48px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(screenText || 'RELAY 3D', 256, 256);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
  }

  // ----- Parse AI JSON answer safely -----
  function parseAiAnswer(text) {
    if (window.relayJsonRepair?.parseDesignJson) {
      return window.relayJsonRepair.parseDesignJson(text, { keys: ['scene', 'patch'] });
    }
    const source = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try {
      const whole = JSON.parse(source);
      if (whole && typeof whole === 'object' && !Array.isArray(whole)) return whole;
    } catch {}
    return { say: String(text ?? '').trim(), noChange: true };
  }

  function chosenModel() {
    return (typeof selectedModel === 'string' && selectedModel)
      ? { model: selectedModel, provider: selectedProvider }
      : null;
  }

  function chosenModelLabel(m) {
    if (!m) return 'Choose model';
    try { return (typeof modelDisplay === 'function' ? modelDisplay(m.model, m.provider)?.label : '') || m.model; }
    catch { return m.model; }
  }

  function formatUsageFooter(usage) {
    if (!usage) return null;
    const total = (usage.input ?? 0) + (usage.output ?? 0);
    const fmt = typeof usageFormat !== 'undefined' ? usageFormat : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
    const cost = typeof messageCost === 'function' ? messageCost(usage) : null;
    const costText = cost === null ? '' : cost === 0 ? 'Free' : (typeof money === 'function' ? money(cost) : '$' + cost.toFixed(4));
    const when = usage.at && typeof friendlyTime === 'function' ? friendlyTime(usage.at) : '';
    const parts = [];
    if (total > 0) parts.push(`${fmt.format(total)} tok${costText ? ' · ' + costText : ''}`);
    else if (costText) parts.push(costText);
    if (when) parts.push(when);
    return parts.join(' · ') || null;
  }

  function renderMd(target, text) {
    if (typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') {
      target.innerHTML = DOMPurify.sanitize(marked.parse(String(text || '')));
    } else {
      target.textContent = String(text || '');
    }
  }

  // ----- Session / State per 3D Design tab -----
  const sessions = new Map(); // designId -> session state
  let currentDesignId = null;
  let threeReady = false;
  let uiMounted = false;

  // Shared single WebGL Studio instance (swaps scenes seamlessly when switching 3D tabs)
  let studio = null;

  function createEmptySession(designId, tabName) {
    const scene = defaultScene();
    if (tabName) scene.title = tabName;
    const params = {};
    for (const c of scene.controls || []) params[c.id] = c.value;
    return {
      id: designId,
      scene,
      params,
      undoStack: [],
      log: [], // chat log entries { role, text, images?, badge?, error?, usage?, canUndo? }
      apiMessages: [],
      running: false,
      askId: null,
      pendingFiles: [],
      queue: [],
      includeViewportShot: true,
      shading: 'pbr',
      showGrid: true,
      turntable: false,
      explode: 0,
      clipAxis: 'none',
      clipPos: 1.0,
      viewMode: '3d', // '3d' | 'code'
      hudOpen: true,
      hudTab: 'controls', // 'controls' | 'outliner'
      selectedPartId: null,
      hiddenPartIds: new Set(),
      importedObject: null,
      loadedFromDb: false,
    };
  }

  const indexKey = 'relay.design3d.index.v1';
  function readSessionIndex() {
    try { const list = JSON.parse(localStorage.getItem(indexKey) || '[]'); return Array.isArray(list) ? list : []; }
    catch { return []; }
  }
  function writeSessionIndex(list) {
    try { localStorage.setItem(indexKey, JSON.stringify(list.slice(0, 120))); } catch { /* optional */ }
  }
  function upsertSessionIndex(sess) {
    if (!sess?.id) return;
    const project = sess.project || document.getElementById('workspace-root')?.dataset?.project || '';
    sess.project = project;
    const model = sess.model?.model ? sess.model : chosenModel();
    const list = readSessionIndex().filter((entry) => entry?.id && entry.id !== sess.id);
    list.unshift({
      id: sess.id,
      title: sess.scene?.title || '3D Design',
      project,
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
  // Backfill existing 3D Design sessions stored in IndexedDB so they appear in Home -> Recent sessions right away.
  void dbStore.entries().then((rows) => {
    if (!rows?.length) return;
    const existing = new Map(readSessionIndex().filter((e) => e?.id).map((e) => [e.id, e]));
    let changed = false;
    for (const [id, saved] of rows) {
      if (!id || !saved?.scene) continue;
      const hasWork = (saved.log?.length > 0) || ((saved.scene.parts?.length > 0) && saved.scene.title !== 'Atelier Desk Lamp');
      if (!hasWork) continue;
      if (!existing.has(id)) {
        const lastAt = saved.log?.findLast?.((m) => m?.usage?.at)?.usage?.at ?? saved.updatedAt ?? Date.now();
        existing.set(id, {
          id,
          title: saved.scene.title || '3D Design',
          project: saved.project || '',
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

  function saveSession(sess) {
    if (!sess) return;
    clearTimeout(sess._saveTimer);
    sess._saveTimer = setTimeout(() => {
      const payload = {
        scene: sess.scene,
        params: sess.params,
        project: sess.project || document.getElementById('workspace-root')?.dataset?.project || '',
        log: sess.log.slice(-60).map(({ images, ...rest }) => rest),
        apiMessages: sess.apiMessages.slice(-24),
        shading: sess.shading,
        showGrid: sess.showGrid,
        model: sess.model,
      };
      void dbStore.put(sess.id, payload).catch(() => {});
      upsertSessionIndex(sess);
    }, 500);
  }

  function syncTabTitle(sess) {
    if (!sess || !window.relayTabs?.model) return;
    const tab = window.relayTabs.model.tabs.find((t) => t.kind === 'design3d' && t.designId === sess.id);
    if (tab) {
      tab.name = sess.scene?.title || '3D Design';
      window.relayTabs.render?.();
    }
    upsertSessionIndex(sess);
  }

  // ----- Build Studio UI & Three.js WebGL Engine -----
  function mountStudioUI() {
    if (uiMounted) return;
    uiMounted = true;

    // 1. Left 1/5 AI Chat Sidebar
    const modelLabelEl = el('span', {}, chosenModelLabel(chosenModel()));
    const modelBtn = el('button', {
      type: 'button',
      class: 'd3-model-btn',
      title: 'Choose AI model',
      onClick: () => { if (typeof openModelMenu === 'function') void openModelMenu(undefined, modelBtn); else document.getElementById('model-picker')?.click(); },
    }, modelLabelEl, ph('caret-down'));

    const newChatBtn = el('button', {
      type: 'button',
      class: 'd3-icon-btn',
      title: 'Clear 3D chat history',
      onClick: () => {
        const s = sessions.get(currentDesignId);
        if (!s || s.running) return;
        s.log = [];
        s.apiMessages = [];
        renderChat(s);
        saveSession(s);
      },
    }, ph('plus'));

    const resetBtn = el('button', {
      type: 'button',
      class: 'd3-icon-btn',
      title: 'Reset to starter desk lamp',
      onClick: () => {
        const s = sessions.get(currentDesignId);
        if (!s) return;
        s.undoStack.push(JSON.parse(JSON.stringify(s.scene)));
        s.importedObject = null;
        s.scene = defaultScene();
        s.params = {};
        for (const c of s.scene.controls || []) s.params[c.id] = c.value;
        s.hiddenPartIds.clear();
        s.selectedPartId = null;
        rebuildCurrentScene(true);
        saveSession(s);
      },
    }, ph('arrow-counter-clockwise'));

    const chatBody = el('div', { class: 'd3-chat-body' });
    const attachBar = el('div', { class: 'd3-attach-bar', hidden: true });
    const fileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true });
    const importInput = el('input', { type: 'file', accept: '.glb,.gltf,.stl,.obj', hidden: true });

    const lookCheckbox = el('input', {
      type: 'checkbox',
      checked: true,
      onChange: (e) => {
        const s = sessions.get(currentDesignId);
        if (s) s.includeViewportShot = e.target.checked;
      },
    });

    const promptArea = el('textarea', {
      rows: 1,
      placeholder: 'Describe a 3D model or edit…',
      onInput: () => {
        promptArea.style.height = 'auto';
        promptArea.style.height = Math.min(96, promptArea.scrollHeight) + 'px';
        updateSendButton();
      },
      onKeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          void sendPrompt();
        }
      },
      onPaste: async (e) => {
        const fromFiles = [...(e.clipboardData?.files || [])];
        const fromItems = fromFiles.length ? [] : [...(e.clipboardData?.items || [])]
          .filter((item) => item.kind === 'file')
          .map((item) => item.getAsFile())
          .filter(Boolean);
        const files = (fromFiles.length ? fromFiles : fromItems).filter((f) => f.type.startsWith('image/'));
        if (files.length) { e.preventDefault(); await addChatImages(files); }
      },
    });

    const attachBtn = el('button', {
      type: 'button',
      class: 'd3-icon-btn',
      title: 'Attach reference image or sketch',
      onClick: () => fileInput.click(),
    }, ph('plus'));


    const stopBtn = el('button', {
      type: 'button',
      class: 'd3-send-btn d3-stop-btn',
      title: 'Stop generating',
      hidden: true,
      onClick: () => {
        const s = sessions.get(currentDesignId);
        if (s?.running && s.askId) {
          s.stopRequested = true;
          window.relayAI?.cancelDesign3dAsk?.(s.askId);
        }
      },
    }, ph('stop'));

    const sendBtn = el('button', {
      type: 'button',
      class: 'd3-send-btn',
      title: 'Send (Enter)',
      disabled: true,
      onClick: () => {
        const s = sessions.get(currentDesignId);
        const hasInput = Boolean(promptArea.value.trim() || s?.pendingFiles?.length);
        if (s?.running && !hasInput && s.askId) {
          s.stopRequested = true;
          window.relayAI?.cancelDesign3dAsk?.(s.askId);
          return;
        }
        void sendPrompt();
      },
    }, ph('arrow-up'));

    fileInput.addEventListener('change', async () => {
      const files = [...(fileInput.files || [])];
      fileInput.value = '';
      if (files.length) await addChatImages(files);
    });

    const splitter = el('div', { class: 'd3-splitter', title: 'Drag to resize chat sidebar' });
    const chatSidebar = el('aside', { class: 'd3-chat', 'aria-label': '3D Design AI Chat' },
      el('header', { class: 'd3-chat-head' },
        el('span', { class: 'd3-chat-title' }, ph('cube'), '3D Design'),
        el('div', { class: 'd3-head-actions' }, newChatBtn, resetBtn)
      ),
      chatBody,
      el('div', { class: 'd3-compose-wrap' },
        attachBar,
        el('div', { class: 'd3-compose-box' }, fileInput, promptArea,
          el('div', { class: 'd3-compose-bar' }, attachBtn, modelBtn, stopBtn, sendBtn))
      ),
      splitter
    );

    // Drag splitter to resize narrow chat sidebar (default 20% = 1/5)
    splitter.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      splitter.dataset.dragging = '1';
      splitter.setPointerCapture(ev.pointerId);
      const rect = panel.getBoundingClientRect();
      const onMove = (m) => {
        const w = Math.max(220, Math.min(rect.width * 0.42, m.clientX - rect.left));
        chatSidebar.style.flexBasis = w + 'px';
        chatSidebar.style.width = w + 'px';
        studio?.resize();
      };
      const onUp = () => {
        delete splitter.dataset.dragging;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        studio?.resize();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    // 2. Right 4/5 3D Studio Viewer
    const titleInput = el('input', {
      type: 'text',
      class: 'd3-title-input',
      value: 'Atelier Desk Lamp',
      spellcheck: false,
      onChange: () => {
        const s = sessions.get(currentDesignId);
        if (!s) return;
        s.scene.title = titleInput.value.trim() || '3D Design';
        syncTabTitle(s);
        saveSession(s);
      },
    });

    const view3dBtn = el('button', { type: 'button', 'aria-pressed': 'true', onClick: () => setViewMode('3d') }, '3D View');
    const viewCodeBtn = el('button', { type: 'button', 'aria-pressed': 'false', onClick: () => setViewMode('code') }, 'Blueprint');

    const shadeBtns = {};
    const shadeGroup = el('div', { class: 'd3-seg', title: 'Shading mode' },
      ...[['pbr', 'PBR'], ['clay', 'Clay'], ['wireframe', 'Wire'], ['xray', 'X-Ray']].map(([id, lbl]) => {
        const b = el('button', { type: 'button', 'aria-pressed': String(id === 'pbr'), onClick: () => setShading(id) }, lbl);
        shadeBtns[id] = b;
        return b;
      })
    );

    const envSelect = el('select', {
      class: 'd3-select',
      title: 'Lighting & Studio environment',
      onChange: () => {
        const s = sessions.get(currentDesignId);
        if (!s) return;
        s.scene.environment = envSelect.value;
        // A light picked by hand brings its own backdrop and sun position.
        delete s.scene.background;
        delete s.scene.sun;
        studio?.applyEnvironment(s.scene);
        renderHud(s);
        saveSession(s);
      },
    },
      el('option', { value: 'studio' }, 'Studio HDRI'),
      el('option', { value: 'daylight' }, 'Daylight'),
      el('option', { value: 'sun' }, 'Sun'),
      el('option', { value: 'sunset' }, 'Sunset'),
      el('option', { value: 'night' }, 'Moonlight'),
      el('option', { value: 'dramatic' }, 'Dramatic Rim'),
      el('option', { value: 'neon' }, 'Neon Dark'),
      el('option', { value: 'blueprint' }, 'Blueprint CAD')
    );

    const gridBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn',
      'aria-pressed': 'true',
      title: 'Toggle ground grid',
      onClick: () => {
        const s = sessions.get(currentDesignId);
        if (!s) return;
        s.showGrid = !s.showGrid;
        gridBtn.setAttribute('aria-pressed', String(s.showGrid));
        studio?.setGridVisible(s.showGrid);
      },
    }, ph('grid-four'), 'Grid');

    const renderBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn',
      title: 'Photo render of this view (path traced)',
      onClick: async () => {
        const s = sessions.get(currentDesignId);
        if (!s?.scene || !studio || renderBtn.disabled) return;
        const label = renderBtn.lastChild;
        renderBtn.disabled = true;
        label.textContent = 'Preparing…';
        try {
          const shot = await studio.renderPhoto(s, { view: 'current', width: 1920, height: 1200, samples: 256, seconds: 90, onProgress: (done) => { label.textContent = Math.round(done * 100) + '%'; } });
          const title = s.scene.title || '3D Design';
          openPicture([{ image: shot.url, title, source: 'Photo render · ' + shot.samples + ' samples' }], 0);
          const a = document.createElement('a');
          a.href = shot.url;
          a.download = (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'relay-3d') + '-render.png';
          a.click();
        } catch (error) {
          window.showToast?.(String(error?.message ?? error), { key: 'd3-render', kind: 'error', duration: 8000 });
        } finally {
          renderBtn.disabled = false;
          label.textContent = 'Render';
        }
      },
    }, ph('camera'), el('span', {}, 'Render'));

    const spinBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn',
      'aria-pressed': 'false',
      title: 'Toggle turntable auto-rotate',
      onClick: () => {
        const s = sessions.get(currentDesignId);
        if (!s) return;
        s.turntable = !s.turntable;
        spinBtn.setAttribute('aria-pressed', String(s.turntable));
        studio?.setTurntable(s.turntable);
      },
    }, ph('arrows-clockwise'), 'Spin');

    const hudToggleBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn',
      'aria-pressed': 'true',
      title: 'Toggle Controls & Outliner panel',
      onClick: () => {
        const s = sessions.get(currentDesignId);
        if (!s) return;
        s.hudOpen = !s.hudOpen;
        hudToggleBtn.setAttribute('aria-pressed', String(s.hudOpen));
        hudBox.hidden = !s.hudOpen;
      },
    }, ph('sliders-horizontal'), 'Studio');

    const importBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn',
      title: 'Import GLB / GLTF / STL / OBJ file',
      onClick: () => importInput.click(),
    }, ph('upload-simple'), 'Import');

    const exportBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn',
      title: 'Export 3D model or PNG snapshot',
      onClick: (ev) => openExportMenu(ev.currentTarget),
    }, ph('download-simple'), 'Export');

    importInput.addEventListener('change', async () => {
      const f = importInput.files?.[0];
      importInput.value = '';
      if (f) await importModelFile(f);
    });

    const chatPairBtn = el('button', {
      type: 'button',
      class: 'd3-pill-btn d3-chat-pair-btn',
      title: 'Attach beside a conversation, or detach into its own window',
      onClick: () => window.relayTabs?.toggleAttach?.('design3d', currentDesignId),
    }, ph('push-pin'), el('span', { class: 'd3-when-solo' }, 'Attach'), el('span', { class: 'd3-when-joined' }, 'Detach'));

    const topbar = el('header', { class: 'd3-topbar' },
      ph('cube'),
      titleInput,
      el('span', { class: 'd3-sep' }),
      el('div', { class: 'd3-seg' }, view3dBtn, viewCodeBtn),
      shadeGroup,
      envSelect,
      gridBtn,
      renderBtn,
      spinBtn,
      el('span', { class: 'd3-spacer' }),
      chatPairBtn,
      hudToggleBtn,
      resetBtn,
      importInput,
      importBtn,
      exportBtn
    );

    const canvasHost = el('div', { class: 'd3-canvas-host' });

    const camBar = el('div', { class: 'd3-cam-bar', 'aria-label': 'Camera presets' },
      ...[['fit', 'Fit'], ['iso', 'Iso'], ['front', 'Front'], ['right', 'Side'], ['top', 'Top']].map(([preset, lbl]) =>
        el('button', { type: 'button', onClick: () => studio?.setCameraPreset(preset) }, lbl)
      )
    );

    const statsEl = el('div', { class: 'd3-stats' }, 'Loading 3D Studio…');

    const hudTabControls = el('button', { type: 'button', 'aria-selected': 'true', onClick: () => setHudTab('controls') }, 'Controls');
    const hudTabOutliner = el('button', { type: 'button', 'aria-selected': 'false', onClick: () => setHudTab('outliner') }, 'Parts');
    const hudBody = el('div', { class: 'd3-hud-body' });
    const hudBox = el('aside', { class: 'd3-hud', 'aria-label': 'Model controls and outliner' },
      el('div', { class: 'd3-hud-tabs' }, hudTabControls, hudTabOutliner),
      hudBody
    );

    const codeEditor = el('textarea', { class: 'd3-code-editor', spellcheck: false });
    const codeStatus = el('span', {}, 'Edit the procedural 3D JSON blueprint and click Apply.');
    const codeView = el('div', { class: 'd3-code-view', hidden: true },
      el('div', { class: 'd3-code-bar' },
        codeStatus,
        el('button', {
          type: 'button',
          class: 'd3-pill-btn',
          onClick: () => {
            const s = sessions.get(currentDesignId);
            if (!s) return;
            try {
              const parsed = JSON.parse(codeEditor.value);
              s.undoStack.push(JSON.parse(JSON.stringify(s.scene)));
              s.importedObject = null;
              s.scene = parsed;
              for (const c of s.scene.controls || []) {
                if (s.params[c.id] === undefined) s.params[c.id] = c.value;
              }
              rebuildCurrentScene(true);
              setViewMode('3d');
              saveSession(s);
              codeStatus.textContent = 'Applied blueprint.';
            } catch (err) {
              codeStatus.textContent = 'Invalid JSON: ' + err.message;
            }
          },
        }, ph('check'), 'Apply Blueprint')
      ),
      codeEditor
    );

    const viewport = el('div', { class: 'd3-viewport' },
      canvasHost,
      camBar,
      hudBox,
      statsEl,
      codeView
    );

    // Drag & drop 3D files onto viewport
    viewport.addEventListener('dragover', (e) => {
      if ([...(e.dataTransfer?.types || [])].includes('Files')) {
        e.preventDefault();
        viewport.dataset.drop = '1';
      }
    });
    viewport.addEventListener('dragleave', (e) => {
      if (e.target === viewport) delete viewport.dataset.drop;
    });
    viewport.addEventListener('drop', async (e) => {
      e.preventDefault();
      delete viewport.dataset.drop;
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      if (/\.(glb|gltf|stl|obj)$/i.test(f.name)) await importModelFile(f);
      else if (f.type.startsWith('image/')) await addChatImages([f]);
    });

    const setPanelWidth = (wanted) => {
      const total = document.querySelector('.workspace')?.clientWidth || window.innerWidth;
      panel.style.setProperty('--design3d-width', Math.min(Math.max(wanted, 420), Math.max(420, total - 360)) + 'px');
      studio?.resize();
    };
    const panelSplitter = el('div', {
      class: 'splitter design3d-splitter',
      role: 'separator',
      tabindex: 0,
      'aria-label': 'Resize 3D Design panel',
      'aria-orientation': 'vertical',
    });
    panelSplitter.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      panelSplitter.setPointerCapture(event.pointerId);
      panelSplitter.dataset.dragging = '';
    });
    panelSplitter.addEventListener('pointermove', (event) => {
      if (panelSplitter.hasPointerCapture(event.pointerId)) {
        setPanelWidth((document.querySelector('.workspace')?.getBoundingClientRect().right ?? window.innerWidth) - event.clientX);
      }
    });
    panelSplitter.addEventListener('lostpointercapture', () => {
      delete panelSplitter.dataset.dragging;
      studio?.resize();
      window.dispatchEvent(new Event('resize'));
    });
    panelSplitter.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      setPanelWidth(panel.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 40 : -40));
    });

    const stageWrap = el('div', { class: 'd3-stage-wrap' }, topbar, viewport);
    panel.replaceChildren(panelSplitter, stageWrap);

    // Sync model button label whenever Relay's active model changes
    const syncModelLabel = () => {
      const chosen = chosenModel();
      if (chosen && typeof renderModelLabel === 'function') renderModelLabel(modelLabelEl, chosen.model, '', chosen.provider);
      else modelLabelEl.textContent = chosenModelLabel(chosen);
    };
    const modelTextEl = document.getElementById('active-model');
    if (modelTextEl) {
      new MutationObserver(syncModelLabel).observe(modelTextEl, { childList: true, subtree: true, characterData: true });
    }

    function updateSendButton() {
      const s = sessions.get(currentDesignId);
      const hasInput = Boolean(promptArea.value.trim() || s?.pendingFiles?.length);
      if (s?.running) {
        if (hasInput) {
          stopBtn.hidden = false;
          delete sendBtn.dataset.stop;
          sendBtn.disabled = false;
          sendBtn.replaceChildren(ph('arrow-up'));
          sendBtn.title = 'Queue message for the AI (Enter)';
        } else {
          stopBtn.hidden = true;
          sendBtn.disabled = false;
          sendBtn.dataset.stop = '1';
          sendBtn.replaceChildren(ph('stop'));
          sendBtn.title = 'Stop generating';
        }
      } else {
        stopBtn.hidden = true;
        delete sendBtn.dataset.stop;
        sendBtn.disabled = !hasInput;
        sendBtn.replaceChildren(ph('arrow-up'));
        sendBtn.title = 'Send (Enter)';
      }
    }

    function setViewMode(mode) {
      const s = sessions.get(currentDesignId);
      if (!s) return;
      s.viewMode = mode;
      view3dBtn.setAttribute('aria-pressed', String(mode === '3d'));
      viewCodeBtn.setAttribute('aria-pressed', String(mode === 'code'));
      codeView.hidden = mode !== 'code';
      if (mode === 'code') {
        codeEditor.value = JSON.stringify(s.scene, null, 2);
      } else {
        studio?.resize();
      }
    }

    function setShading(mode) {
      const s = sessions.get(currentDesignId);
      if (!s) return;
      s.shading = mode;
      for (const [id, b] of Object.entries(shadeBtns)) b.setAttribute('aria-pressed', String(id === mode));
      studio?.applyShading(mode);
      saveSession(s);
    }

    function setHudTab(tab) {
      const s = sessions.get(currentDesignId);
      if (!s) return;
      s.hudTab = tab;
      hudTabControls.setAttribute('aria-selected', String(tab === 'controls'));
      hudTabOutliner.setAttribute('aria-selected', String(tab === 'outliner'));
      renderHud(s);
    }

    function renderAttachBar(s) {
      const list = s?.pendingFiles || [];
      attachBar.hidden = list.length === 0;
      attachBar.replaceChildren(...list.map((item, idx) =>
        el('span', { class: 'd3-attach-pill' },
          ph('image'),
          el('span', {}, item.name),
          el('button', { type: 'button', ariaLabel: 'Remove', onClick: () => { list.splice(idx, 1); renderAttachBar(s); updateSendButton(); } }, ph('x'))
        )
      ));
    }

    async function addChatImages(files) {
      const s = sessions.get(currentDesignId);
      if (!s) return;
      for (const file of files) {
        if (s.pendingFiles.length >= 4) break;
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
      updateSendButton();
    }

    // Messages look and behave like the normal chat: "Working for 12s" with the dots, the steps behind a fold with their
    // icons, the model's thinking, the reply, and Copy / Regenerate / Undo with tokens and the time. The parts come from
    // activity-view.js (showActivity, stepRow, setActivityLine, finishActivity, foldActivity, formatWorkDuration).
    if (typeof toolIcons === 'object' && toolIcons) toolIcons['3D'] = 'ph-cube';
    const action = (icon, title, run) => el('button', { type: 'button', class: 'message-action', title, 'aria-label': title, onClick: run }, ph(icon));
    // While the model writes its JSON answer, only its message ("say") is readable; the rest is the model being built.
    function readableAnswer(text) {
      if (window.relayJsonRepair?.readableStream) {
        return window.relayJsonRepair.readableStream(text, ['scene', 'patch']);
      }
      const trimmed = String(text || '').trim();
      if (!/^(?:```|\{)/.test(trimmed)) return { say: trimmed, building: false };
      const match = /"say"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(trimmed);
      let say = '';
      if (match) { try { say = JSON.parse('"' + match[1].replace(/\\$/, '') + '"'); } catch { say = match[1]; } }
      return { say, building: true };
    }
    function userView(entry) {
      const row = el('article', { class: 'chat-message user d3-turn' });
      if (entry.thumbs?.length) row.append(el('div', { class: 'message-images' }, ...entry.thumbs.map((src) => el('img', { src, alt: 'Reference' }))));
      row.append(el('div', { class: 'message-body' }, entry.text));
      return row;
    }
    function thinkingDetails(turn) {
      if (turn.thinkingBlock) return turn.thinkingBlock;
      const block = el('details', { class: 'thinking-block', 'data-has-text': 'false', 'data-thinking-step': '' },
        el('summary', {}, el('span', {}, 'Thinking'), el('i', { class: 'ph ph-caret-down thinking-caret', 'aria-hidden': 'true' })),
        el('div', { class: 'thinking-text' }));
      showActivity(turn).prepend(block);
      turn.thinkingBlock = block;
      return block;
    }
    function addThinking(turn, text) {
      const block = thinkingDetails(turn);
      const box = block.querySelector('.thinking-text');
      const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
      box.textContent += text;
      block.dataset.hasText = 'true';
      if (follow) box.scrollTop = box.scrollHeight;
      if (!turn.wrote) setActivityLine(turn, 'Thinking…', false);
    }
    function addStep(turn, label) {
      if (turn.lastStep === label) return;
      turn.lastStep = label;
      showActivity(turn).append(stepRow(label));
      setActivityLine(turn, label);
    }
    // A picture opened in the middle of the window: its name, zoom (wheel, buttons, double click), drag to move, arrows for the next one.
    const viewer = el('dialog', { class: 'd3-viewer', closedby: 'any', 'aria-label': 'Reference photo' });
    document.body.append(viewer);
    function openPicture(pictures, start) {
      let index = start, zoom = 1, x = 0, y = 0;
      const img = el('img', { alt: '', draggable: 'false' });
      const stage = el('div', { class: 'd3-viewer-stage' }, img);
      const name = el('strong');
      const count = el('small');
      const level = el('span', { class: 'd3-viewer-zoom' });
      const place = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`; level.textContent = Math.round(zoom * 100) + '%'; stage.dataset.zoomed = zoom > 1 ? '1' : '0'; };
      const setZoom = (value) => { zoom = Math.min(8, Math.max(1, value)); if (zoom === 1) { x = 0; y = 0; } place(); };
      const show = (to) => {
        index = (to + pictures.length) % pictures.length;
        const item = pictures[index];
        img.src = item.image || item.thumb;
        img.alt = item.title;
        name.textContent = item.title;
        count.textContent = item.source ?? (pictures.length > 1 ? `${index + 1} / ${pictures.length} · Wikimedia Commons` : 'Wikimedia Commons');
        setZoom(1);
      };
      const button = (icon, label, run) => el('button', { type: 'button', class: 'd3-viewer-btn', title: label, 'aria-label': label, onClick: run }, ph(icon));
      const head = el('header', { class: 'd3-viewer-head' }, el('div', { class: 'd3-viewer-name' }, name, count),
        button('magnifying-glass-minus', 'Zoom out', () => setZoom(zoom / 1.5)), level, button('magnifying-glass-plus', 'Zoom in', () => setZoom(zoom * 1.5)),
        button('arrows-in', 'Fit', () => setZoom(1)), button('x', 'Close', () => viewer.close()));
      const nav = pictures.length > 1 ? [el('button', { type: 'button', class: 'd3-viewer-nav prev', 'aria-label': 'Previous', onClick: () => show(index - 1) }, ph('caret-left')),
        el('button', { type: 'button', class: 'd3-viewer-nav next', 'aria-label': 'Next', onClick: () => show(index + 1) }, ph('caret-right'))] : [];
      stage.addEventListener('wheel', (event) => { event.preventDefault(); setZoom(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2)); }, { passive: false });
      stage.addEventListener('dblclick', () => setZoom(zoom > 1 ? 1 : 2.5));
      stage.addEventListener('pointerdown', (event) => {
        if (zoom === 1) return;
        const from = { px: event.clientX - x, py: event.clientY - y };
        stage.setPointerCapture(event.pointerId);
        const move = (e) => { x = e.clientX - from.px; y = e.clientY - from.py; place(); };
        stage.addEventListener('pointermove', move);
        stage.addEventListener('pointerup', () => stage.removeEventListener('pointermove', move), { once: true });
      });
      viewer.onkeydown = (event) => {
        if (event.key === 'ArrowLeft' && pictures.length > 1) show(index - 1);
        else if (event.key === 'ArrowRight' && pictures.length > 1) show(index + 1);
        else if (event.key === '+' || event.key === '=') setZoom(zoom * 1.5);
        else if (event.key === '-') setZoom(zoom / 1.5);
        else if (event.key === '0') setZoom(1);
      };
      viewer.replaceChildren(head, stage, ...nav);
      show(start);
      if (!viewer.open) viewer.showModal();
    }
    // The reference photos the web research found, as a row of thumbnails above the reply text.
    function showReferences(turn, references) {
      turn.refs?.remove();
      const pictures = references.filter((item) => typeof item?.thumb === 'string' && item.thumb.startsWith('data:image/'));
      if (!pictures.length) return;
      turn.refs = el('div', { class: 'd3-refs', 'aria-label': 'Reference photos' },
        ...pictures.map((item, index) => el('button', { type: 'button', title: item.title + ' · Wikimedia Commons', 'aria-label': 'Open ' + item.title, onClick: () => openPicture(pictures, index) },
          el('img', { src: item.thumb, alt: item.title }))));
      turn.body.before(turn.refs);
    }
    // A new reply: the same article the chat uses, with the live line under the text.
    function turnView(started) {
      const row = el('article', { class: 'chat-message assistant d3-turn' });
      const body = el('div', { class: 'message-body formatted-message' });
      const workDots = el('span', { class: 'work-dots', 'data-phase': 'thinking', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
      const workTime = el('span');
      const workStatus = el('div', { class: 'work-status', 'data-working': '' }, workDots, workTime);
      row.append(workStatus, body);
      const turn = { row, body, response: { row, body }, workStatus, workDots, workTime, started };
      turn.tick = () => { workTime.textContent = 'Working for ' + formatWorkDuration(Date.now() - started); };
      turn.tick();
      return turn;
    }
    function finishTurn(turn, entry, s, idx) {
      clearInterval(turn.timer);
      turn.workStatus.removeAttribute('data-working');
      turn.workDots.hidden = true;
      const seconds = entry.seconds ?? Math.max(1, Math.round((Date.now() - turn.started) / 1000));
      turn.workTime.textContent = 'Worked for ' + formatWorkDuration(seconds * 1000);
      if (entry.badge) addStep(turn, 'Using 3D · ' + entry.badge + (entry.parts ? ' · ' + entry.parts + ' parts' : ''));
      if (entry.error) turn.body.append(el('div', { class: 'd3-msg-err' }, entry.error));
      if (typeof finishActivity === 'function' && turn.activity) finishActivity(turn);
      if (typeof foldActivity === 'function') foldActivity(turn);
      const actions = el('div', { class: 'message-actions' }, action('copy', 'Copy', () => navigator.clipboard?.writeText(entry.text || '')));
      if (idx === s.log.length - 1 && !s.running) {
        actions.append(action('arrows-clockwise', 'Regenerate', () => {
          const lastUser = s.log.slice(0, idx).findLast((m) => m.role === 'user');
          if (!lastUser) return;
          s.log.splice(idx, 1);
          if (s.apiMessages.at(-1)?.role === 'assistant') s.apiMessages.pop();
          void runAiTurn(s, lastUser.text, [], true);
        }));
      }
      if (entry.canUndo && s.undoStack.length > 0) {
        actions.append(action('arrow-u-up-left', 'Undo this change to the model', () => {
          const prev = s.undoStack.pop();
          if (!prev) return;
          s.scene = prev;
          s.params = {};
          for (const c of s.scene.controls || []) s.params[c.id] = c.value;
          rebuildCurrentScene(true);
          renderChat(s);
          saveSession(s);
        }));
      }
      const usage = entry.usage;
      if (usage) {
        const total = (usage.input ?? 0) + (usage.output ?? 0);
        const cost = typeof messageCost === 'function' ? messageCost(usage) : null;
        const costText = cost === null ? '' : cost === 0 ? 'Free' : (typeof money === 'function' ? money(cost) : '');
        const fmt = typeof usageFormat !== 'undefined' ? usageFormat : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
        if (total) actions.append(el('span', { class: 'message-usage', title: `${(usage.input ?? 0).toLocaleString('en')} input · ${(usage.output ?? 0).toLocaleString('en')} output` }, `${fmt.format(total)} tokens${costText ? ' · ' + costText : ''}`));
        if (usage.at && typeof friendlyTime === 'function') actions.append(el('span', { class: 'message-date', title: new Date(usage.at).toLocaleString('en-GB') }, friendlyTime(usage.at)));
      }
      turn.row.append(actions);
    }
    // A saved reply is drawn the same way, already finished.
    function assistantView(entry, s, idx) {
      const turn = turnView(Date.now() - (entry.seconds ?? 0) * 1000);
      renderMd(turn.body, entry.text || '');
      if (entry.thinking) addThinking(turn, entry.thinking);
      for (const step of entry.steps ?? []) addStep(turn, step);
      if (entry.references?.length) showReferences(turn, entry.references);
      finishTurn(turn, entry, s, idx);
      return turn.row;
    }
    // The reply being written: one view kept for the whole request, changed in place as pieces arrive.
    function startLive(s) {
      const turn = turnView(s.runStarted || Date.now());
      turn.timer = setInterval(turn.tick, 250);
      showActivity(turn);
      setActivityLine(turn, 'Working…', false);
      s.liveTurn = turn;
      return turn;
    }
    function liveEvent(s, event) {
      const turn = s.liveTurn;
      if (!turn) return;
      const atBottom = chatBody.scrollHeight - chatBody.scrollTop - chatBody.clientHeight < 60;
      // The model asked for a web search: what it wrote so far was that request, not the answer.
      if (event.reset) { s.live.text = ''; turn.shownSay = ''; renderMd(turn.body, ''); turn.buildRow?.remove(); turn.buildRow = null; turn.wrote = false; }
      if (event.thinking) { s.live.thinking += event.thinking; addThinking(turn, event.thinking); }
      if (event.step) { s.live.steps.push(event.step); addStep(turn, event.step); }
      if (Array.isArray(event.references) && event.references.length) { s.live.references = event.references.slice(0, 4); showReferences(turn, s.live.references); }
      if (event.text) {
        if (!s.live.review) s.live.text += event.text;
        turn.wrote = true;
        turn.workDots.dataset.phase = 'writing';
        const answer = readableAnswer(s.live.text);
        if (s.live.review) { s.live.reviewText = (s.live.reviewText ?? 0) + event.text.length; setActivityLine(turn, 'Using 3D · Fixing the model · ' + (s.live.reviewText / 1024).toFixed(1) + ' KB', false); return; }
        if (answer.say !== turn.shownSay) { turn.shownSay = answer.say; renderMd(turn.body, answer.say); }
        if (answer.building) {
          const label = 'Using 3D · Building the model · ' + (s.live.text.length / 1024).toFixed(1) + ' KB';
          if (!turn.buildRow) { turn.buildRow = stepRow(label); showActivity(turn).append(turn.buildRow); turn.activitySteps++; }
          else turn.buildRow.querySelector('.step-target').textContent = label.replace('Using 3D · ', '');
          setActivityLine(turn, label, false);
          turn.lastStep = label;
        }
      }
      if (atBottom) chatBody.scrollTop = chatBody.scrollHeight;
    }
    window.relayAI?.onDesign3dProgress?.((askId, event) => {
      const s = [...sessions.values()].find((item) => item.askId === askId);
      if (s?.live && event) liveEvent(s, event);
    });

    function queuedView(s, item) {
      const row = userView({ text: item.text, thumbs: item.files.map((img) => img.dataUrl) });
      row.classList.add('queued');
      const bar = el('div', { class: 'message-actions queued-actions' },
        el('button', {
          type: 'button',
          class: 'queued-send',
          onClick: () => {
            s.sendNext = true;
            s.stopRequested = true;
            if (s.askId) window.relayAI?.cancelDesign3dAsk?.(s.askId);
          },
        }, 'Send now'),
        action('pencil-simple', 'Edit', () => {
          s.queue = (s.queue || []).filter((x) => x !== item);
          promptArea.value = promptArea.value.trim() ? (promptArea.value.trim() + '\n' + item.text).trim() : item.text;
          s.pendingFiles.push(...item.files);
          renderAttachBar(s);
          renderChat(s);
          updateSendButton();
          promptArea.focus();
        }),
        action('trash', 'Delete', () => {
          s.queue = (s.queue || []).filter((x) => x !== item);
          renderChat(s);
        })
      );
      row.append(bar);
      return row;
    }

    function renderChat(s) {
      if (!s) return;
      const nodes = s.log.map((entry, idx) => entry.role === 'user' ? userView(entry) : assistantView(entry, s, idx));
      if (s.running) nodes.push((s.liveTurn ?? startLive(s)).row);
      for (const item of s.queue ?? []) nodes.push(queuedView(s, item));
      chatBody.replaceChildren(...nodes);
      chatBody.scrollTop = chatBody.scrollHeight;
    }

    // The parts a part contains and the groups it sits in, read from the outliner order (a group comes first, its parts follow deeper).
    function familyOf(items, id) {
      const at = items.findIndex((item) => item.id === id);
      if (at < 0) return new Set();
      const family = new Set([id]);
      for (let i = at + 1; i < items.length && items[i].depth > items[at].depth; i++) family.add(items[i].id);
      for (let i = at - 1, depth = items[at].depth; i >= 0 && depth > 0; i--) if (items[i].depth < depth) { family.add(items[i].id); depth = items[i].depth; }
      return family;
    }
    function applyHidden(s) {
      for (const item of studio?.getOutlinerItems() || []) studio?.setPartVisibility(item.id, !s.hiddenPartIds.has(item.id));
      renderHud(s);
    }
    const parts = {
      hideSelected(s) { if (!s.selectedPartId) return; s.hiddenPartIds.add(s.selectedPartId); s.selectedPartId = null; studio?.highlightPart(null); applyHidden(s); },
      showAll(s) { s.hiddenPartIds.clear(); applyHidden(s); },
      // Only this part stays visible (with the groups around it); everything else is hidden. Again: show everything.
      isolate(s, id = s.selectedPartId) {
        if (!id) return;
        const items = studio?.getOutlinerItems() || [];
        const keep = familyOf(items, id);
        const already = items.every((item) => keep.has(item.id) || s.hiddenPartIds.has(item.id)) && s.hiddenPartIds.size > 0;
        s.hiddenPartIds.clear();
        if (!already) for (const item of items) if (!keep.has(item.id)) s.hiddenPartIds.add(item.id);
        applyHidden(s);
      },
    };
    panel.addEventListener('keydown', (event) => {
      if (event.target.closest('input, textarea, select, [contenteditable]') || event.ctrlKey || event.metaKey) return;
      const s = sessions.get(currentDesignId);
      if (!s || event.key.toLowerCase() !== 'h') return;
      event.preventDefault();
      if (event.altKey) parts.showAll(s);
      else if (event.shiftKey) parts.isolate(s);
      else parts.hideSelected(s);
    });

    function renderHud(s) {
      if (!s) return;
      hudTabControls.setAttribute('aria-selected', String(s.hudTab === 'controls'));
      hudTabOutliner.setAttribute('aria-selected', String(s.hudTab === 'outliner'));

      if (s.hudTab === 'outliner') {
        const items = studio?.getOutlinerItems() || [];
        if (!items.length) {
          hudBody.replaceChildren(el('small', { style: { color: 'var(--text-muted)' } }, 'No parts in scene.'));
          return;
        }
        s.collapsedGroups ??= new Set();
        const list = el('div', { class: 'd3-tree', role: 'tree' });
        const filter = el('input', {
          type: 'search', class: 'd3-tree-filter', placeholder: 'Search', 'aria-label': 'Search parts', value: s.outlinerFilter || '', spellcheck: false,
          onInput: (e) => { s.outlinerFilter = e.target.value; drawTree(); },
        });
        const iconFor = (item) => item.isGroup ? (s.collapsedGroups.has(item.id) ? 'folder-simple' : 'folder-simple-dashed') : /light/.test(item.type) ? 'lightbulb' : 'triangle';
        function drawTree() {
          const query = (s.outlinerFilter || '').trim().toLowerCase();
          const rows = [];
          let hideBelow = Infinity; // depth of a folded group whose parts are not shown
          for (const item of items) {
            if (item.depth > hideBelow) continue;
            hideBelow = Infinity;
            const folded = item.isGroup && s.collapsedGroups.has(item.id);
            if (folded && !query) hideBelow = item.depth;
            if (query && !item.name.toLowerCase().includes(query)) continue;
            const hidden = s.hiddenPartIds.has(item.id);
            const insideHidden = !hidden && [...familyOf(items, item.id)].some((other) => other !== item.id && s.hiddenPartIds.has(other) && items.find((x) => x.id === other)?.depth < item.depth);
            const caret = item.isGroup
              ? el('button', { type: 'button', class: 'd3-tree-caret', 'aria-label': folded ? 'Expand' : 'Collapse', onClick: (ev) => {
                  ev.stopPropagation();
                  if (folded) s.collapsedGroups.delete(item.id); else s.collapsedGroups.add(item.id);
                  drawTree();
                } }, ph(folded ? 'caret-right' : 'caret-down'))
              : el('span', { class: 'd3-tree-caret' });
            const row = el('div', {
              class: 'd3-tree-row', role: 'treeitem', title: item.name,
              dataset: { selected: s.selectedPartId === item.id ? '1' : '0', hidden: hidden || insideHidden ? '1' : '0', kind: item.isGroup ? 'group' : /light/.test(item.type) ? 'light' : 'mesh', id: item.id },
              onClick: () => {
                s.selectedPartId = s.selectedPartId === item.id ? null : item.id;
                studio?.highlightPart(s.selectedPartId);
                drawTree();
              },
            },
              caret,
              el('i', { class: 'ph-fill ph-' + iconFor(item) + ' d3-tree-icon', 'aria-hidden': 'true' }),
              el('span', { class: 'd3-tree-name' }, item.name),
              item.isGroup && item.count ? el('small', { class: 'd3-tree-count' }, String(item.count)) : null,
              el('button', {
                type: 'button', class: 'd3-tree-solo', title: 'Show only this (Shift+H)', 'aria-label': 'Show only ' + item.name,
                onClick: (ev) => { ev.stopPropagation(); s.selectedPartId = item.id; studio?.highlightPart(item.id); parts.isolate(s, item.id); },
              }, ph('crosshair-simple')),
              el('button', {
                type: 'button', class: 'd3-tree-eye', title: hidden ? 'Show (eye)' : 'Hide (H)', 'aria-label': (hidden ? 'Show ' : 'Hide ') + item.name,
                onClick: (ev) => {
                  ev.stopPropagation();
                  if (s.hiddenPartIds.has(item.id)) s.hiddenPartIds.delete(item.id);
                  else s.hiddenPartIds.add(item.id);
                  applyHidden(s);
                },
              }, ph(hidden ? 'eye-closed' : 'eye')));
            row.style.setProperty('--depth', String(query ? 0 : item.depth)); // a custom property needs setProperty
            rows.push(row);
          }
          list.replaceChildren(...(rows.length ? rows : [el('small', { class: 'd3-tree-empty' }, 'No part matches.')]));
          list.querySelector('[data-selected="1"]')?.scrollIntoView({ block: 'nearest' });
        }
        drawTree();
        const focused = document.activeElement?.classList.contains('d3-tree-filter');
        const hiddenCount = s.hiddenPartIds.size;
        const bar = el('div', { class: 'd3-tree-bar' },
          el('small', {}, hiddenCount ? hiddenCount + ' hidden' : items.length + ' parts'),
          el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Hide the selected part (H)', disabled: !s.selectedPartId, onClick: () => parts.hideSelected(s) }, ph('eye-closed')),
          el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Show only the selected part (Shift+H)', disabled: !s.selectedPartId, onClick: () => parts.isolate(s) }, ph('crosshair-simple')),
          el('button', { type: 'button', class: 'd3-tree-barbtn', title: 'Show everything (Alt+H)', disabled: !hiddenCount, onClick: () => parts.showAll(s) }, ph('eye')));
        hudBody.replaceChildren(el('label', { class: 'd3-tree-search' }, ph('magnifying-glass'), filter), bar, list);
        if (focused) { filter.focus(); filter.setSelectionRange(filter.value.length, filter.value.length); }
        return;
      }

      // Controls tab: AI parametric controls + Studio Explode & Section Cut
      const nodes = [];
      const controls = Array.isArray(s.scene?.controls) ? s.scene.controls : [];
      for (const ctrl of controls) {
        const val = s.params[ctrl.id] ?? ctrl.value;
        if (ctrl.type === 'color') {
          nodes.push(el('div', { class: 'd3-ctrl' },
            el('div', { class: 'd3-ctrl-head' },
              el('span', {}, ctrl.label || ctrl.id),
              el('input', {
                type: 'color',
                value: String(val || '#d97757'),
                onInput: (e) => { s.params[ctrl.id] = e.target.value; scheduleParamRebuild(s); },
              })
            )
          ));
        } else if (ctrl.type === 'boolean') {
          nodes.push(el('div', { class: 'd3-ctrl' },
            el('label', { class: 'd3-ctrl-head', style: { cursor: 'pointer' } },
              el('span', {}, ctrl.label || ctrl.id),
              el('input', {
                type: 'checkbox',
                checked: Boolean(val),
                onChange: (e) => { s.params[ctrl.id] = e.target.checked; scheduleParamRebuild(s); },
              })
            )
          ));
        } else if (ctrl.type === 'select' && Array.isArray(ctrl.options)) {
          nodes.push(el('div', { class: 'd3-ctrl' },
            el('div', { class: 'd3-ctrl-head' }, el('span', {}, ctrl.label || ctrl.id)),
            el('select', {
              onChange: (e) => { s.params[ctrl.id] = e.target.value; scheduleParamRebuild(s); },
            }, ...ctrl.options.map((opt) => el('option', { value: opt, selected: String(val) === String(opt) }, String(opt))))
          ));
        } else {
          const valLbl = el('small', {}, String(val));
          nodes.push(el('div', { class: 'd3-ctrl' },
            el('div', { class: 'd3-ctrl-head' }, el('span', {}, ctrl.label || ctrl.id), valLbl),
            el('input', {
              type: 'range',
              min: ctrl.min ?? 0,
              max: ctrl.max ?? 10,
              step: ctrl.step ?? 0.05,
              value: Number(val) || 0,
              onInput: (e) => {
                const n = Number(e.target.value);
                s.params[ctrl.id] = n;
                valLbl.textContent = String(n);
                scheduleParamRebuild(s);
              },
            })
          ));
        }
      }

      const sun = window.relayD3Craft.sunFor(s.scene?.environment, s.scene?.sun);
      if (sun) {
        const slider = (key, label, min, max) => {
          const value = el('small', {}, `${Math.round(sun[key])}°`);
          return el('div', { class: 'd3-ctrl' },
            el('div', { class: 'd3-ctrl-head' }, el('span', {}, label), value),
            el('input', {
              type: 'range', min, max, step: 1, value: Math.round(sun[key]), 'aria-label': label,
              onInput: (e) => {
                sun[key] = Number(e.target.value);
                value.textContent = `${sun[key]}°`;
                s.scene.sun = { azimuth: sun.azimuth, elevation: sun.elevation };
                studio?.applyEnvironment(s.scene);
              },
              onChange: () => saveSession(s),
            }));
        };
        nodes.push(slider('azimuth', 'Sun Direction', -180, 180), slider('elevation', 'Sun Height', 2, 89));
      }

      if (nodes.length > 0) nodes.push(el('div', { class: 'd3-hud-divider' }));

      // Built-in Studio Inspection Controls: Exploded View & Section Cut
      const expLbl = el('small', {}, `${Math.round(s.explode * 100)}%`);
      nodes.push(el('div', { class: 'd3-ctrl' },
        el('div', { class: 'd3-ctrl-head' }, el('span', {}, 'Exploded View'), expLbl),
        el('input', {
          type: 'range', min: 0, max: 1, step: 0.02, value: s.explode,
          onInput: (e) => {
            s.explode = Number(e.target.value);
            expLbl.textContent = `${Math.round(s.explode * 100)}%`;
            studio?.setExplode(s.explode);
          },
        })
      ));

      const clipSel = el('select', {
        onChange: (e) => {
          s.clipAxis = e.target.value;
          studio?.setClipPlane(s.clipAxis, s.clipPos);
          renderHud(s);
        },
      },
        el('option', { value: 'none', selected: s.clipAxis === 'none' }, 'Off'),
        el('option', { value: 'y', selected: s.clipAxis === 'y' }, 'Horizontal (Y)'),
        el('option', { value: 'x', selected: s.clipAxis === 'x' }, 'Side (X)'),
        el('option', { value: 'z', selected: s.clipAxis === 'z' }, 'Front (Z)')
      );
      nodes.push(el('div', { class: 'd3-ctrl' },
        el('div', { class: 'd3-ctrl-head' }, el('span', {}, 'Section Cut')),
        clipSel
      ));
      if (s.clipAxis !== 'none') {
        const clipLbl = el('small', {}, `${Math.round(s.clipPos * 100)}%`);
        nodes.push(el('div', { class: 'd3-ctrl' },
          el('div', { class: 'd3-ctrl-head' }, el('span', {}, 'Cut Depth'), clipLbl),
          el('input', {
            type: 'range', min: 0, max: 1, step: 0.01, value: s.clipPos,
            onInput: (e) => {
              s.clipPos = Number(e.target.value);
              clipLbl.textContent = `${Math.round(s.clipPos * 100)}%`;
              studio?.setClipPlane(s.clipAxis, s.clipPos);
            },
          })
        ));
      }

      hudBody.replaceChildren(...nodes);
    }

    async function sendPrompt() {
      const s = sessions.get(currentDesignId);
      if (!s) return;
      const text = promptArea.value.trim();
      const attached = [...s.pendingFiles];
      if (!text && !attached.length) return;
      promptArea.value = '';
      promptArea.style.height = 'auto';
      s.pendingFiles = [];
      renderAttachBar(s);
      updateSendButton();
      if (s.running) {
        (s.queue ??= []).push({ text: text || 'Recreate the attached reference image as a detailed 3D model.', files: attached });
        renderChat(s);
        return;
      }
      await runAiTurn(s, text || 'Recreate the attached reference image as a detailed 3D model.', attached, false);
    }

    async function reviewModel(s, model, request) {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const views = studio.captureViews();
      if (!views) return null;
      if (s.live) { s.live.review = true; liveEvent(s, { step: 'Using 3D · Checking the model from 4 views' }); }
      const content = `You built this 3D scene for the request: ${JSON.stringify(request)}\n\nScene JSON:\n${JSON.stringify(s.scene).slice(0, 60000)}\n\n`
        + 'The attached picture shows it rendered from the FRONT, the RIGHT SIDE, the TOP and in PERSPECTIVE. Critique it like a senior industrial / hard-surface 3D artist: '
        + 'parts floating in mid-air or misaligned, parts on the wrong axis, gaps where joints should meet, accidental interpenetration, OVER-ROUNDED blobby/puffy primitives that should have crisp machined edges or subtle chamfers, stiff boxy stacking, missing panel seams/recesses/key silhouette details, or flat uniform materials. '
        + 'If it looks genuinely sharp, cohesive, and accurate, answer {"say": "...", "noChange": true}. Otherwise answer with a "patch" whose "upsertParts" hold the complete corrected parts (same ids) and any improved "materials", plus "say" listing what you refined.';
      s.askId = crypto.randomUUID();
      try {
        const res = await window.relayAI.design3dAsk({ id: s.askId, provider: model.provider, model: model.model, messages: [{ role: 'user', content, images: [views] }],
          think: typeof thinkingLevel !== 'undefined' && !thinkingLevel.disabled && thinkingLevel.value ? thinkingLevel.value : undefined });
        if (!res || res.cancelled || res.error) return null;
        const parsed = parseAiAnswer(res.text || '');
        if (parsed.noChange || !(parsed.patch || parsed.scene)) return { fixed: false, usage: res.usage };
        s.scene = parsed.scene && typeof parsed.scene === 'object' ? parsed.scene : applyPatch(s.scene, parsed.patch);
        for (const c of s.scene.controls || []) if (s.params[c.id] === undefined) s.params[c.id] = c.value;
        if (s.id === currentDesignId) rebuildCurrentScene(false);
        return { fixed: true, say: parsed.say || 'Fixed what the check found.', usage: res.usage };
      } catch { return null; }
    }

    async function runAiTurn(s, text, attachedImages = [], isRetry = false) {
      const model = chosenModel();
      if (!model) {
        window.showToast?.('Choose a model first.', { key: 'd3-model', kind: 'info' });
        return;
      }
      if (!isRetry) {
        s.log.push({ role: 'user', text, thumbs: attachedImages.map((img) => img.dataUrl) });
      }
      s.running = true;
      s.runStarted = Date.now();
      s.live = { thinking: '', text: '', steps: [] };
      s.askId = crypto.randomUUID();
      renderChat(s);
      updateSendButton();

      const images = attachedImages.map((i) => i.base64);
      if (studio && s.scene?.parts?.length) {
        const shot = studio.captureJpegBase64();
        if (shot) images.push(shot);
      }

      const sceneSummary = JSON.stringify(s.scene).slice(0, 60000);
      const priorNotes = s.researchNotes ? `\n\nPrior reference research from earlier in this session (reuse it, do not search the same thing again):\n${s.researchNotes.slice(-8000)}` : '';
      const userContent = `Current 3D scene JSON:\n${sceneSummary}\n\nCurrent parameter values: ${JSON.stringify(s.params)}${priorNotes}\n\nUser request:\n${text}`;
      const history = [...s.apiMessages.slice(-10), { role: 'user', content: userContent, ...(images.length ? { images } : {}) }];

      const isFreshBuild = !(s.scene?.parts?.length);
      const wantsNewModel = /\b(?:build|create|design|make|model|replace|redesign|new)\b|\b(?:zrob|zr[oó]b|stworz|stw[oó]rz|zbuduj|zaprojektuj|nowy|now[aą])\b/i.test(text);
      // The model is told it may search only if the user asked for it, and judges that itself.
      const offerResearch = Boolean(text);

      const startedAt = Date.now();
      try {
        const res = await window.relayAI.design3dAsk({
          id: s.askId,
          provider: model.provider,
          model: model.model,
          messages: history,
          ...(offerResearch && { research: text }),
          // The reasoning level chosen for this model in the normal chat.
          think: typeof thinkingLevel !== 'undefined' && !thinkingLevel.disabled && thinkingLevel.value ? thinkingLevel.value : undefined,
        });
        if (res?.researchNotes) {
          s.researchNotes = [s.researchNotes, res.researchNotes].filter(Boolean).join('\n\n').slice(-16000);
        }
        if (res?.cancelled) {
          s.log.push({ role: 'assistant', text: 'Stopped.' });
        } else if (res?.error) {
          s.log.push({ role: 'assistant', text: '', error: res.error });
        } else {
          let parsed = parseAiAnswer(res?.text || '');
          let combinedUsage = res?.usage ? { ...res.usage } : null;
          let failedJson = false;
          if (parsed.parseFailed && !s.cancelled) {
            if (s.live) liveEvent(s, { step: 'Using 3D · Fixing JSON formatting' });
            s.askId = crypto.randomUUID();
            const repair = await window.relayAI.design3dAsk({
              id: s.askId,
              provider: model.provider,
              model: model.model,
              noLookup: true,
              messages: [
                ...history.slice(-4),
                { role: 'assistant', content: String(res.text || '').slice(0, 120000) },
                { role: 'user', content: 'Your previous reply contained invalid JSON so Relay could not render the 3D scene. Do NOT search the web or redesign from scratch. Output ONLY the exact same 3D scene as valid RFC 8259 JSON (escape any double quotes inside "say" as \\").' },
              ],
              think: typeof thinkingLevel !== 'undefined' && !thinkingLevel.disabled && thinkingLevel.value ? thinkingLevel.value : undefined,
            }).catch(() => null);
            if (repair?.usage) {
              if (!combinedUsage) combinedUsage = { ...repair.usage };
              else for (const key of ['input', 'output', 'cached', 'cacheWrite']) combinedUsage[key] = (combinedUsage[key] ?? 0) + (repair.usage[key] ?? 0);
            }
            if (repair && !repair.error && !repair.cancelled) {
              const reparsed = parseAiAnswer(repair.text || '');
              if (!reparsed.parseFailed) parsed = reparsed;
            }
            if (parsed.parseFailed) failedJson = true;
          }
          let badge = null;
          let canUndo = false;
          if (!parsed.noChange && (parsed.scene || parsed.patch)) {
            s.undoStack.push(JSON.parse(JSON.stringify(s.scene)));
            if (s.undoStack.length > 25) s.undoStack.shift();
            s.importedObject = null;
            if (parsed.scene && typeof parsed.scene === 'object') {
              s.scene = parsed.scene;
              if (parsed.title && !s.scene.title) s.scene.title = parsed.title;
              s.params = {};
              for (const c of s.scene.controls || []) s.params[c.id] = c.value;
              badge = `Built "${s.scene.title || '3D Model'}"`;
            } else if (parsed.patch) {
              s.scene = applyPatch(s.scene, parsed.patch);
              for (const c of s.scene.controls || []) {
                if (s.params[c.id] === undefined) s.params[c.id] = c.value;
              }
              badge = `Updated "${s.scene.title || '3D Model'}"`;
            }
            s.hiddenPartIds.clear();
            s.selectedPartId = null;
            canUndo = true;
            if (s.id === currentDesignId) rebuildCurrentScene(Boolean(parsed.scene));
          }
          const usage = combinedUsage
            ? { ...combinedUsage, provider: model.provider, model: model.model, at: Date.now(), seconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)) }
            : { provider: model.provider, model: model.model, at: Date.now() };
          let say = parsed.say || badge || (failedJson ? '' : 'Done.');
          // A model that sees pictures checks its own work once: four views of the result, and a patch for what is off.
          if (badge && model.provider !== 'local' && studio && s.id === currentDesignId && !s.cancelled) {
            const review = await reviewModel(s, model, text);
            if (review?.fixed) { say += '\n\n' + review.say; badge = `Built and checked "${s.scene.title || '3D Model'}"`; }
            if (review?.usage && usage) for (const key of ['input', 'output', 'cached', 'cacheWrite']) usage[key] = (usage[key] ?? 0) + (review.usage[key] ?? 0);
          }
          s.apiMessages.push({ role: 'user', content: text });
          s.apiMessages.push({ role: 'assistant', content: (say || badge || 'Updated 3D scene.').slice(0, 4000) });
          s.log.push({ role: 'assistant', text: say, badge, canUndo, usage, ...(failedJson && { error: 'The model returned malformed JSON that could not be applied to the 3D scene. Click Regenerate to retry.', rawFailedJson: String(res.text || '').slice(0, 180000) }) });
        }
      } catch (err) {
        s.log.push({ role: 'assistant', text: '', error: String(err?.message ?? err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^TimeoutError: .*/, 'The model took too long and was stopped. Try again, or pick a faster model.') });
      } finally {
        const last = s.log.at(-1);
        if (last?.role === 'assistant' && s.live) {
          if (s.live.thinking) last.thinking = s.live.thinking.slice(-20000);
          const steps = s.live.steps.slice(-12);
          if (/^(?:```|\{)/.test(s.live.text.trim())) steps.push('Using 3D · Wrote the model · ' + (s.live.text.length / 1024).toFixed(1) + ' KB');
          if (steps.length) last.steps = steps;
          if (s.live.references?.length) last.references = s.live.references;
          last.seconds = Math.max(1, Math.round((Date.now() - (s.runStarted || Date.now())) / 1000));
          if (last.badge) last.parts = s.scene?.parts?.length || 0;
        }
        clearInterval(s.liveTurn?.timer);
        s.liveTurn = null;
        s.live = null;
        s.running = false;
        s.askId = null;
        const queued = [...(s.queue ?? [])];
        const sendNext = Boolean(s.sendNext);
        const stopped = Boolean(s.stopRequested);
        s.stopRequested = false;
        s.sendNext = false;
        if (s.id === currentDesignId) {
          renderChat(s);
          updateSendButton();
        }
        saveSession(s);
        if (queued.length) {
          s.queue = [];
          if (stopped && !sendNext) {
            promptArea.value = [promptArea.value.trim(), ...queued.map((q) => q.text)].filter(Boolean).join('\n');
            for (const q of queued) s.pendingFiles.push(...q.files);
            if (s.id === currentDesignId) { renderAttachBar(s); renderChat(s); updateSendButton(); }
          } else {
            const mergedText = queued.map((q) => q.text).filter(Boolean).join('\n');
            const mergedFiles = queued.flatMap((q) => q.files || []);
            void runAiTurn(s, mergedText || 'Apply the attached images.', mergedFiles, false);
          }
        }
      }
    }

    function openExportMenu(anchor) {
      document.querySelectorAll('.d3-export-menu').forEach((m) => m.remove());
      const rect = anchor.getBoundingClientRect();
      const menu = el('div', {
        class: 'd3-export-menu',
        style: { top: (rect.bottom + 4) + 'px', left: Math.max(8, Math.min(rect.left, window.innerWidth - 170)) + 'px' },
      },
        el('button', { type: 'button', onClick: () => { menu.remove(); void exportModel('glb'); } }, ph('cube'), 'Export GLB (.glb)'),
        el('button', { type: 'button', onClick: () => { menu.remove(); void exportModel('stl'); } }, ph('printer'), 'Export STL (3D Print)'),
        el('button', { type: 'button', onClick: () => { menu.remove(); void exportModel('obj'); } }, ph('polygon'), 'Export OBJ (.obj)'),
        el('button', { type: 'button', onClick: () => { menu.remove(); void exportModel('png'); } }, ph('camera'), 'Save PNG Snapshot'),
        el('button', { type: 'button', onClick: () => { menu.remove(); void exportModel('json'); } }, ph('code'), 'Download Blueprint JSON')
      );
      document.body.append(menu);
      const dismiss = (e) => { if (!menu.contains(e.target) && e.target !== anchor) { menu.remove(); window.removeEventListener('pointerdown', dismiss, true); } };
      setTimeout(() => window.addEventListener('pointerdown', dismiss, true), 0);
    }

    function triggerDownload(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }

    async function exportModel(fmt) {
      const s = sessions.get(currentDesignId);
      if (!s || !studio) return;
      const slug = (s.scene?.title || 'relay-3d').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'relay-3d';
      if (fmt === 'json') {
        triggerDownload(new Blob([JSON.stringify(s.scene, null, 2)], { type: 'application/json' }), `${slug}.json`);
        return;
      }
      if (fmt === 'png') {
        const dataUrl = studio.capturePngDataUrl();
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `${slug}.png`;
        a.click();
        return;
      }
      await studio.exportFormat(fmt, slug, triggerDownload);
    }

    async function importModelFile(file) {
      const s = sessions.get(currentDesignId);
      if (!s || !studio) return;
      try {
        await studio.importFile(file, s);
        titleInput.value = s.scene.title;
        syncTabTitle(s);
        renderHud(s);
        saveSession(s);
        window.showToast?.(`Imported "${file.name}" into 3D Studio.`, { key: 'd3-imp', kind: 'info' });
      } catch (err) {
        window.showToast?.('Import failed: ' + String(err?.message ?? err), { key: 'd3-imp', kind: 'error' });
      }
    }

    // Store UI hooks on panel for session switching
    panel._d3ui = {
      canvasHost, statsEl, titleInput, envSelect, gridBtn, spinBtn, hudToggleBtn, hudBox,
      codeEditor, codeView, view3dBtn, viewCodeBtn, shadeBtns, lookCheckbox,
      renderChat, renderHud, renderAttachBar, updateSendButton, syncModelLabel, setViewMode,
    };
  }

  // ----- Three.js Studio Renderer & Scene Builder -----
  function initThreeStudio(engine, ui) {
    const { THREE, OrbitControls, RoomEnvironment, RoundedBoxGeometry, GLTFExporter, STLExporter, OBJExporter, GLTFLoader, STLLoader, OBJLoader, MarchingCubes, ParametricGeometry, mergeVertices, toCreasedNormals } = engine;

    // The picture is drawn again just before a snapshot, so the drawing buffer need not be kept.
    let needsRender = true; // set by anything that changes the picture; the loop draws only then
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is gone from this three.js
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.localClippingEnabled = true;
    ui.canvasHost.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 500);
    camera.position.set(3.6, 2.8, 4.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.addEventListener('change', () => { needsRender = true; });
    controls.dampingFactor = 0.07;
    controls.maxDistance = 120;
    controls.minDistance = 0.3;

    const pmrem = new THREE.PMREMGenerator(renderer);
    // Soft boxes around the model: the same light the photo render uses.
    const craft = window.relayD3Craft;
    const reflections = new Map();
    const lightFrom = (name) => {
      if (!reflections.has(name)) reflections.set(name, pmrem.fromEquirectangular(craft.studioEquirect(THREE, name)).texture);
      return reflections.get(name);
    };
    scene.environment = lightFrom('studio');

    // Studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xf5f7ff, 0x262832, 0.55);
    const keyLight = new THREE.DirectionalLight(0xfff7ec, 2.2);
    keyLight.position.set(5, 8, 6);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(4096, 4096);
    keyLight.shadow.bias = -0.0002;
    keyLight.shadow.radius = 4;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 40;
    const d = 8;
    keyLight.shadow.camera.left = -d; keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d; keyLight.shadow.camera.bottom = -d;

    const fillLight = new THREE.DirectionalLight(0xbfd8ff, 0.75);
    fillLight.position.set(-6, 4, -4);
    const rimLight = new THREE.DirectionalLight(0xffd2b8, 0.9);
    rimLight.position.set(-2, 5, -7);
    scene.add(hemiLight, keyLight, fillLight, rimLight);

    // Ground stage + shadow catcher + subtle grid
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.36 });
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const gridHelper = new THREE.GridHelper(20, 20, 0x3b3f4c, 0x232630);
    gridHelper.position.y = 0.001;
    scene.add(gridHelper);

    const modelRoot = new THREE.Group();
    modelRoot.name = 'ModelRoot';
    scene.add(modelRoot);

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);
    let activeClipPlanes = [];

    let animEntries = [];
    let partMap = new Map(); // partId -> Object3D
    let explodeItems = [];   // { obj, basePos, dir }
    let outlinerItems = [];
    let currentShading = 'pbr';
    let selectionBox = null;
    let modelBounds = new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));

    const clayMat = new THREE.MeshStandardMaterial({ color: 0xd6d2c8, roughness: 0.78, metalness: 0.02 });
    const wireMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true });
    const xrayMat = new THREE.MeshPhysicalMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.24, roughness: 0.1, depthWrite: false, side: THREE.DoubleSide });

    let retired = [];
    function disposeObject(obj) {
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m !== clayMat && m !== wireMat && m !== xrayMat) m.dispose?.();
          }
        }
      });
    }

    let shownBackground = '#111216';
    let sunNow = null;
    let ownGround = false;
    function applyEnvironment(sceneSpec) {
      const env = sceneSpec?.environment || 'studio';
      const bg = sceneSpec?.background || ({
        studio: '#111216',
        daylight: '#dce4ee',
        dramatic: '#090a0e',
        neon: '#080712',
        blueprint: '#0b192c',
      })[env] || craft.sunFor(env)?.background || '#111216';
      scene.background = new THREE.Color(bg);
      shownBackground = bg;
      scene.environment = lightFrom(env);
      sunNow = craft.sunFor(env, sceneSpec?.sun);
      keyLight.shadow.radius = sunNow ? 2 : 4;
      if (sunNow) {
        // One hard source; the others only keep the shaded side readable.
        hemiLight.intensity = env === 'night' ? 0.35 : 0.7; keyLight.intensity = sunNow.intensity; keyLight.color.set(sunNow.color);
        fillLight.intensity = 0.2; fillLight.color.set(env === 'sunset' ? '#8a7ad8' : '#bfd8ff');
        rimLight.intensity = 0;
        renderer.toneMappingExposure = sunNow.exposure;
      } else if (env === 'daylight') {
        hemiLight.intensity = 0.9; keyLight.intensity = 2.6; keyLight.color.set('#fffbf2');
        fillLight.intensity = 1.0; rimLight.intensity = 0.5;
        renderer.toneMappingExposure = 1.08;
      } else if (env === 'dramatic') {
        hemiLight.intensity = 0.2; keyLight.intensity = 3.2; keyLight.color.set('#ffebd2');
        fillLight.intensity = 0.25; rimLight.intensity = 2.0; rimLight.color.set('#7aa2ff');
        renderer.toneMappingExposure = 1.0;
      } else if (env === 'neon') {
        hemiLight.intensity = 0.22; keyLight.intensity = 1.5; keyLight.color.set('#c084fc');
        fillLight.intensity = 1.2; fillLight.color.set('#38bdf8');
        rimLight.intensity = 2.2; rimLight.color.set('#f472b6');
        renderer.toneMappingExposure = 1.12;
      } else if (env === 'blueprint') {
        hemiLight.intensity = 0.7; keyLight.intensity = 1.8; keyLight.color.set('#e0f2fe');
        fillLight.intensity = 0.8; rimLight.intensity = 0.7;
        renderer.toneMappingExposure = 1.0;
      } else {
        hemiLight.intensity = 0.55; keyLight.intensity = 2.2; keyLight.color.set('#fff7ec');
        fillLight.intensity = 0.75; fillLight.color.set('#bfd8ff');
        rimLight.intensity = 0.9; rimLight.color.set('#ffd2b8');
        renderer.toneMappingExposure = 1.05;
      }
      // The environment now carries the soft light; the flat sky light only lifts the darkest corners.
      hemiLight.intensity *= 0.3;
      fillLight.intensity *= 0.6;
      gridHelper.visible = sceneSpec?.ground?.grid !== false && (sessions.get(currentDesignId)?.showGrid !== false) && !ownGround;
      floorMesh.visible = sceneSpec?.ground?.show !== false && !ownGround;
      fitLight();
      needsRender = true;
    }

    function createMaterial(spec, matLib, params) {
      const def = typeof spec === 'string' ? (matLib?.[spec] || { color: spec.startsWith('#') ? spec : '#b8bcc8' }) : (spec || {});
      const colorHex = resolveColor(def.color, params, '#c4c8d4');
      const metalness = def.metalness !== undefined ? evalExpr(def.metalness, params) : 0.2;
      const roughness = def.roughness !== undefined ? evalExpr(def.roughness, params) : 0.45;
      const opacity = def.opacity !== undefined ? evalExpr(def.opacity, params) : 1;
      const transmission = def.transmission !== undefined ? evalExpr(def.transmission, params) : 0;
      const clearcoat = def.clearcoat !== undefined ? evalExpr(def.clearcoat, params) : 0;
      const emissiveIntensity = def.emissiveIntensity !== undefined ? evalExpr(def.emissiveIntensity, params) : (def.emissive ? 1 : 0);

      const usePhysical = transmission > 0 || clearcoat > 0 || def.ior !== undefined;
      const opts = {
        color: new THREE.Color(colorHex),
        metalness: Math.max(0, Math.min(1, metalness)),
        roughness: Math.max(0.02, Math.min(1, roughness)),
        flatShading: Boolean(def.flatShading),
        side: def.side === 'double' ? THREE.DoubleSide : THREE.FrontSide,
        clippingPlanes: activeClipPlanes,
        clipShadows: true,
      };
      if (def.emissive) {
        opts.emissive = new THREE.Color(resolveColor(def.emissive, params, '#ffffff'));
        opts.emissiveIntensity = Math.max(0, emissiveIntensity);
      }
      if (opacity < 0.99 || transmission > 0) {
        opts.transparent = true;
        opts.opacity = Math.max(0.05, Math.min(1, opacity));
      }
      if (def.texture) {
        opts.map = getProceduralTexture(THREE, def.texture, colorHex, def.screenText || '');
      }
      const finish = def.finish ? craft.finishMaps(THREE, def.finish, Math.max(0.1, Math.min(3, Number(def.finishStrength ?? 1) || 1))) : null;
      if (finish) { opts.normalMap = finish.normalMap; opts.roughnessMap = finish.roughnessMap; }
      if (usePhysical) {
        if (clearcoat > 0) { opts.clearcoat = clearcoat; opts.clearcoatRoughness = def.clearcoatRoughness ?? 0.15; }
        if (transmission > 0) { opts.transmission = transmission; opts.ior = def.ior ?? 1.48; opts.thickness = def.thickness ?? 0.35; }
        return new THREE.MeshPhysicalMaterial(opts);
      }
      return new THREE.MeshStandardMaterial(opts);
    }

    // A closed 2D outline: [x, y] points, [x, y, r] rounds that corner with radius r, smooth: true runs a curve through them.
    function cleanOutlinePoints(points, params) {
      if (!Array.isArray(points)) return [];
      const raw = [];
      for (const pt of points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = evalExpr(pt[0], params);
        const y = evalExpr(pt[1], params);
        const r = Math.max(0, evalExpr(pt[2] ?? 0, params));
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const prev = raw.at(-1);
        if (prev && Math.hypot(x - prev[0], y - prev[1]) < 1e-4) continue;
        raw.push([x, y, Number.isFinite(r) ? r : 0]);
      }
      while (raw.length > 1 && Math.hypot(raw[0][0] - raw.at(-1)[0], raw[0][1] - raw.at(-1)[1]) < 1e-4) raw.pop();
      return raw;
    }

    function outline(points, params, smooth, target = new THREE.Shape()) {
      const pts = cleanOutlinePoints(points, params);
      if (pts.length < 3) return null;
      if (smooth) {
        target.moveTo(pts[0][0], pts[0][1]);
        target.splineThru([...pts.slice(1), pts[0]].map(([x, y]) => new THREE.Vector2(x, y)));
        target.closePath();
        return target;
      }
      const count = pts.length;
      let started = false;
      for (let i = 0; i < count; i++) {
        const [x, y, r] = pts[i];
        const prev = pts[(i - 1 + count) % count];
        const next = pts[(i + 1) % count];
        if (r > 1e-4) {
          const inLen = Math.hypot(x - prev[0], y - prev[1]);
          const outLen = Math.hypot(next[0] - x, next[1] - y);
          const d = Math.min(r, inLen * 0.45, outLen * 0.45);
          if (d > 1e-4 && inLen > 1e-4 && outLen > 1e-4) {
            const a = [x + (prev[0] - x) / inLen * d, y + (prev[1] - y) / inLen * d];
            const b = [x + (next[0] - x) / outLen * d, y + (next[1] - y) / outLen * d];
            if (!started) { target.moveTo(a[0], a[1]); started = true; } else target.lineTo(a[0], a[1]);
            target.quadraticCurveTo(x, y, b[0], b[1]);
            continue;
          }
        }
        if (!started) { target.moveTo(x, y); started = true; } else target.lineTo(x, y);
      }
      target.closePath();
      return target;
    }

    function safeExtrude(part, params) {
      const n = (v, fb) => (v !== undefined ? evalExpr(v, params) : fb);
      const depth = Math.max(0.005, n(part.depth, 0.2));
      const baseOpts = {
        depth,
        bevelEnabled: part.bevelEnabled !== false,
        bevelThickness: Math.max(0, n(part.bevelThickness, 0.025)),
        bevelSize: Math.max(0, n(part.bevelSize, 0.025)),
        bevelSegments: Math.max(1, Math.round(n(part.bevelSegments, 4))),
        curveSegments: Math.max(4, Math.round(n(part.curveSegments, 16))),
      };
      const build = (smooth, withHoles, opts) => {
        const shape = outline(part.shape, params, smooth);
        if (!shape) return null;
        if (withHoles && Array.isArray(part.holes)) {
          for (const holePts of part.holes) {
            const hole = outline(holePts, params, smooth, new THREE.Path());
            if (hole) shape.holes.push(hole);
          }
        }
        const geo = new THREE.ExtrudeGeometry(shape, opts);
        if (!geo.attributes?.position?.count) throw new Error('empty extrude');
        geo.computeBoundingBox();
        if (geo.boundingBox && Number.isFinite(geo.boundingBox.min.z) && Number.isFinite(geo.boundingBox.max.z)) {
          geo.translate(0, 0, -(geo.boundingBox.min.z + geo.boundingBox.max.z) / 2);
        }
        return geo;
      };
      const attempts = [
        () => build(Boolean(part.smoothShape), true, baseOpts),
        () => build(Boolean(part.smoothShape), false, { ...baseOpts, bevelEnabled: false }),
        () => build(false, false, { ...baseOpts, bevelEnabled: false }),
      ];
      for (const attempt of attempts) {
        try {
          const geo = attempt();
          if (geo) return geo;
        } catch { /* retry simpler polygon/bevel so earcut never crashes the whole model */ }
      }
      const pts = cleanOutlinePoints(part.shape, params);
      if (pts.length >= 2) {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const w = Math.max(0.02, Math.max(...xs) - Math.min(...xs));
        const h = Math.max(0.02, Math.max(...ys) - Math.min(...ys));
        const geo = new THREE.BoxGeometry(w, h, depth);
        geo.translate((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0);
        return geo;
      }
      return new THREE.BoxGeometry(0.2, 0.2, depth);
    }

    // Metaballs: spheres and capsules melt into one smooth body where they meet (organic joints, handles, grips, creatures).
    function blobGeometry(part, params) {
      const n = (v, fb) => (v !== undefined ? evalExpr(v, params) : fb);
      const balls = (Array.isArray(part.balls) ? part.balls : []).map((b) => [n(b[0], 0), n(b[1], 0), n(b[2], 0), Math.max(0.005, n(b[3], 0.2))]);
      for (const seg of Array.isArray(part.capsules) ? part.capsules : []) {
        const a = [n(seg[0], 0), n(seg[1], 0), n(seg[2], 0)];
        const b = [n(seg[3], 0), n(seg[4], 0), n(seg[5], 0)];
        const r = Math.max(0.005, n(seg[6], 0.1));
        const steps = Math.max(2, Math.min(40, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / (r * 0.5))));
        for (let k = 0; k <= steps; k++) balls.push([a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps, a[2] + (b[2] - a[2]) * k / steps, r]);
      }
      if (!balls.length || !MarchingCubes) return new THREE.SphereGeometry(0.3, 24, 16);
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      // Room around every ball (the blend makes them grow), plus a margin: a surface that reaches the edge of the grid gets holes.
      const blendGrow = Math.max(0.3, Math.min(3, n(part.blend, 1)));
      for (const [x, y, z, r] of balls) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], [x, y, z][k] - r * (1.4 + blendGrow)); max[k] = Math.max(max[k], [x, y, z][k] + r * (1.4 + blendGrow)); }
      const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 1.12;
      const center = min.map((v, k) => (v + max[k]) / 2);
      const resolution = Math.max(24, Math.min(96, Math.round(n(part.resolution, 56))));
      const mc = new MarchingCubes(resolution, new THREE.MeshBasicMaterial(), false, false, 400000);
      mc.isolation = 80;
      const subtract = 12;
      const blend = Math.max(0.3, Math.min(3, n(part.blend, 1))); // larger melts the shapes together more
      mc.reset();
      for (const [x, y, z, r] of balls) {
        const rn = r / size;
        mc.addBall((x - center[0]) / size + 0.5, (y - center[1]) / size + 0.5, (z - center[2]) / size + 0.5, rn * rn * (mc.isolation + subtract) * blend, subtract);
      }
      mc.update();
      const geo = new THREE.BufferGeometry();
      const positions = mc.positionArray.slice(0, mc.count * 3);
      for (let i = 0; i < positions.length; i += 3) {
        positions[i] = positions[i] * size / 2 + center[0];
        positions[i + 1] = positions[i + 1] * size / 2 + center[1];
        positions[i + 2] = positions[i + 2] * size / 2 + center[2];
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(mc.normalArray.slice(0, mc.count * 3), 3));
      mc.geometry.dispose();
      return geo;
    }

    // Bend, twist and taper along an axis, like Blender's Simple Deform; then smooth normals so joints read as one surface.
    function deformGeometry(geo, part, params) {
      const spec = part.deform;
      if (spec && typeof spec === 'object') {
        const n = (v, fb) => (v !== undefined ? evalExpr(v, params) : fb);
        const axis = ['x', 'y', 'z'].includes(spec.axis) ? spec.axis : 'y';
        const [ai, bi, ci] = axis === 'x' ? [0, 1, 2] : axis === 'z' ? [2, 0, 1] : [1, 0, 2];
        geo.computeBoundingBox();
        const lo = geo.boundingBox.min.getComponent(ai), hi = geo.boundingBox.max.getComponent(ai);
        const length = hi - lo || 1;
        const taper = n(spec.taper, 1), twist = n(spec.twist, 0) * Math.PI / 180, bend = n(spec.bend, 0) * Math.PI / 180;
        const position = geo.attributes.position;
        const p = [0, 0, 0];
        for (let i = 0; i < position.count; i++) {
          p[0] = position.getX(i); p[1] = position.getY(i); p[2] = position.getZ(i);
          const f = (p[ai] - lo) / length; // 0 at the start of the axis, 1 at its end
          const scale = 1 + (taper - 1) * f;
          let b = p[bi] * scale, c = p[ci] * scale;
          if (twist) { const a = twist * f, cs = Math.cos(a), sn = Math.sin(a); [b, c] = [b * cs - c * sn, b * sn + c * cs]; }
          let along = p[ai];
          if (Math.abs(bend) > 1e-4) {
            const radius = length / bend, angle = bend * f;
            const r = radius - b;
            along = lo + Math.sin(angle) * r;
            b = radius - Math.cos(angle) * r;
          }
          p[ai] = along; p[bi] = b; p[ci] = c;
          position.setXYZ(i, p[0], p[1], p[2]);
        }
        position.needsUpdate = true;
        geo.computeVertexNormals();
      }
      if (part.smooth && mergeVertices && toCreasedNormals) {
        const angle = (typeof part.smooth === 'number' ? part.smooth : 40) * Math.PI / 180;
        return toCreasedNormals(geo, angle);
      }
      return geo;
    }

    function createGeometry(part, params) {
      const made = createBaseGeometry(part, params);
      return part.deform || part.smooth ? deformGeometry(made, part, params) : made;
    }

    function createBaseGeometry(part, params) {
      const n = (v, fb) => (v !== undefined ? evalExpr(v, params) : fb);
      const t = String(part.type || 'box').toLowerCase();
      if (t === 'box') {
        const sz = Array.isArray(part.size) ? part.size : [1, 1, 1];
        return new THREE.BoxGeometry(Math.max(0.005, n(sz[0], 1)), Math.max(0.005, n(sz[1], 1)), Math.max(0.005, n(sz[2], 1)));
      }
      if (t === 'roundedbox') {
        const sz = Array.isArray(part.size) ? part.size : [1, 1, 1];
        const w = Math.max(0.01, n(sz[0], 1)), h = Math.max(0.01, n(sz[1], 1)), d = Math.max(0.01, n(sz[2], 1));
        const r = Math.min(Math.min(w, h, d) * 0.48, Math.max(0.002, n(part.radius, 0.06)));
        return new RoundedBoxGeometry(w, h, d, Math.max(1, Math.round(n(part.smoothness, 4))), r);
      }
      // A straight round bar between two points (legs, rods, stretchers): the AI gives the ends, Relay works out length and angle.
      if (['strut', 'beam', 'rod'].includes(t)) {
        const from = (Array.isArray(part.from) ? part.from : [0, 0, 0]).map((v) => n(v, 0));
        const to = (Array.isArray(part.to) ? part.to : [0, 1, 0]).map((v) => n(v, 0));
        const length = Math.max(0.005, Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]));
        const r = n(part.radius, 0.04);
        return new THREE.CylinderGeometry(Math.max(0, n(part.radiusTo, r)), Math.max(0, n(part.radiusFrom, r)), length, Math.max(6, Math.round(n(part.radialSegments, 24))), 1, Boolean(part.openEnded));
      }
      if (t === 'cylinder') {
        return new THREE.CylinderGeometry(
          Math.max(0, n(part.radiusTop ?? part.radius, 0.5)),
          Math.max(0, n(part.radiusBottom ?? part.radius, 0.5)),
          Math.max(0.005, n(part.height, 1)),
          Math.max(6, Math.round(n(part.radialSegments, 32))),
          1,
          Boolean(part.openEnded)
        );
      }
      if (t === 'cone') {
        return new THREE.ConeGeometry(Math.max(0.005, n(part.radius, 0.5)), Math.max(0.005, n(part.height, 1)), Math.max(6, Math.round(n(part.radialSegments, 32))));
      }
      if (t === 'sphere') {
        return new THREE.SphereGeometry(
          Math.max(0.005, n(part.radius, 0.5)),
          Math.max(8, Math.round(n(part.widthSegments, 32))),
          Math.max(6, Math.round(n(part.heightSegments, 24))),
          0,
          part.phiLength ? n(part.phiLength, Math.PI * 2) : Math.PI * 2,
          0,
          part.thetaLength ? n(part.thetaLength, Math.PI) : Math.PI
        );
      }
      if (t === 'capsule') {
        return new THREE.CapsuleGeometry(Math.max(0.005, n(part.radius, 0.2)), Math.max(0.005, n(part.length, 0.6)), Math.max(4, Math.round(n(part.capSegments, 10))), Math.max(8, Math.round(n(part.radialSegments, 24))));
      }
      if (t === 'torus') {
        return new THREE.TorusGeometry(Math.max(0.01, n(part.radius, 0.5)), Math.max(0.004, n(part.tube, 0.1)), Math.max(6, Math.round(n(part.radialSegments, 20))), Math.max(12, Math.round(n(part.tubularSegments, 48))), part.arc ? n(part.arc, Math.PI * 2) : Math.PI * 2);
      }
      if (t === 'torusknot') {
        return new THREE.TorusKnotGeometry(Math.max(0.01, n(part.radius, 0.5)), Math.max(0.005, n(part.tube, 0.12)), 96, 18, Math.round(n(part.p, 2)), Math.round(n(part.q, 3)));
      }
      if (t === 'ring') {
        return new THREE.RingGeometry(Math.max(0.005, n(part.innerRadius, 0.3)), Math.max(0.01, n(part.outerRadius, 0.5)), Math.max(8, Math.round(n(part.thetaSegments, 32))));
      }
      if (t === 'plane') {
        const sz = Array.isArray(part.size) ? part.size : [1, 1];
        return new THREE.PlaneGeometry(Math.max(0.01, n(sz[0], 1)), Math.max(0.01, n(sz[1], 1)));
      }
      if (t === 'icosahedron') return new THREE.IcosahedronGeometry(Math.max(0.01, n(part.radius, 0.5)), Math.round(n(part.detail, 0)));
      if (t === 'dodecahedron') return new THREE.DodecahedronGeometry(Math.max(0.01, n(part.radius, 0.5)), Math.round(n(part.detail, 0)));
      if (t === 'octahedron') return new THREE.OctahedronGeometry(Math.max(0.01, n(part.radius, 0.5)), Math.round(n(part.detail, 0)));
      if (t === 'lathe' && Array.isArray(part.points) && part.points.length >= 2) {
        let pts = part.points.map((pt) => new THREE.Vector2(Math.max(0, n(pt[0], 0.1)), n(pt[1], 0)));
        // smooth: a curve through the profile points, so a vase or a grip has no visible kinks.
        if (part.smooth && pts.length >= 3) pts = new THREE.SplineCurve(pts).getPoints(Math.max(24, pts.length * 8)).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
        return new THREE.LatheGeometry(pts, Math.max(12, Math.round(n(part.segments, 48))));
      }
      if (t === 'extrude' && Array.isArray(part.shape) && part.shape.length >= 3) {
        return safeExtrude(part, params);
      }
      if (t === 'tube' && Array.isArray(part.path) && part.path.length >= 2) {
        const pts = [];
        for (const pt of part.path) {
          if (!Array.isArray(pt) || pt.length < 3) continue;
          const v = new THREE.Vector3(n(pt[0], 0), n(pt[1], 0), n(pt[2], 0));
          if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) continue;
          if (!pts.length || pts.at(-1).distanceToSquared(v) > 1e-8) pts.push(v);
        }
        if (pts.length >= 2) {
          const curve = new THREE.CatmullRomCurve3(pts, Boolean(part.closed));
          return new THREE.TubeGeometry(curve, Math.max(12, Math.round(n(part.tubularSegments, 48))), Math.max(0.004, n(part.radius, 0.04)), Math.max(6, Math.round(n(part.radialSegments, 14))), Boolean(part.closed));
        }
      }
      // A profile (rounded corners allowed) swept along a smooth 3D path: frames, trigger guards, handles, rails, pipes with a shape.
      if (t === 'sweep' && Array.isArray(part.profile) && part.profile.length >= 3 && Array.isArray(part.path) && part.path.length >= 2) {
        const pts = [];
        for (const pt of part.path) {
          if (!Array.isArray(pt) || pt.length < 3) continue;
          const v = new THREE.Vector3(n(pt[0], 0), n(pt[1], 0), n(pt[2], 0));
          if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) continue;
          if (!pts.length || pts.at(-1).distanceToSquared(v) > 1e-8) pts.push(v);
        }
        const profile = outline(part.profile, params, part.smoothShape) || outline(part.profile, params, false);
        if (profile && pts.length >= 2) {
          try {
            const curve = new THREE.CatmullRomCurve3(pts, Boolean(part.closed), 'centripetal');
            return new THREE.ExtrudeGeometry(profile, {
              steps: Math.max(8, Math.round(n(part.steps, 64))), bevelEnabled: false, extrudePath: curve, curveSegments: 12,
            });
          } catch { /* fall through to fallback box */ }
        }
      }
      if (t === 'blob') return blobGeometry(part, params);
      // A skin through cross-sections: blades with their grinds, hulls, grips whose section changes.
      if (t === 'loft' && Array.isArray(part.sections)) {
        const sections = part.sections.map((s) => ({ at: n(s?.at, 0), shape: (s?.shape || []).map((p) => [n(p?.[0], 0), n(p?.[1], 0)]) }));
        const geo = craft.loftGeometry(engine, sections, part.axis, Math.max(0, Math.min(180, n(part.crease, 28))));
        if (geo) return geo;
      }
      // A surface from formulas of u and v (both 0..1): shells, blades, fenders, organic panels.
      if (t === 'surface' && part.x !== undefined && part.y !== undefined && part.z !== undefined && ParametricGeometry) {
        const vars = { u: 0, v: 0 };
        const fn = (u, v, target) => { vars.u = u; vars.v = v; target.set(evalExpr(part.x, params, 0, vars), evalExpr(part.y, params, 0, vars), evalExpr(part.z, params, 0, vars)); };
        const geo = new ParametricGeometry(fn, Math.max(4, Math.min(160, Math.round(n(part.slices, 48)))), Math.max(4, Math.min(160, Math.round(n(part.stacks, 32)))));
        geo.computeVertexNormals();
        return geo;
      }
      return new THREE.BoxGeometry(0.5, 0.5, 0.5);
    }

    function applyTransform(obj, part, params) {
      if (Array.isArray(part.position)) {
        obj.position.set(evalExpr(part.position[0], params), evalExpr(part.position[1], params), evalExpr(part.position[2], params));
      }
      if (Array.isArray(part.rotation)) {
        const deg = Math.PI / 180;
        obj.rotation.set(evalExpr(part.rotation[0], params) * deg, evalExpr(part.rotation[1], params) * deg, evalExpr(part.rotation[2], params) * deg);
      }
      if (Array.isArray(part.scale)) {
        obj.scale.set(evalExpr(part.scale[0], params) || 1, evalExpr(part.scale[1], params) || 1, evalExpr(part.scale[2], params) || 1);
      } else if (part.scale !== undefined) {
        const s = evalExpr(part.scale, params) || 1;
        obj.scale.set(s, s, s);
      }
    }

    const originalMaterials = new WeakMap(); // mesh -> its own material while Clay, Wire or X-Ray is shown
    // A finish needs the same grain size on every part, whatever shape its own texture coordinates have.
    function withFinishUv(geo, spec) {
      const finish = craft.finishes[spec?.finish];
      if (!finish) return geo;
      const scaled = craft.boxUv(engine, geo, finish.scale / Math.max(0.05, Number(spec.finishScale ?? 1) || 1));
      if (scaled !== geo) geo.dispose();
      return scaled;
    }
    // The ground a model already has: the widest part built so far that is flat or only rolls a little (a meadow, a dune).
    function findGround() {
      let best = null, bestArea = 0;
      const box = new THREE.Box3(), size = new THREE.Vector3();
      for (const object of partMap.values()) {
        let solid = false;
        object.traverse((o) => { if (o.isMesh && !o.userData?.isFx) solid = true; });
        if (!solid) continue;
        object.updateMatrixWorld(true);
        box.setFromObject(object);
        if (box.isEmpty()) continue;
        box.getSize(size);
        const area = size.x * size.z;
        if (size.y <= Math.max(size.x, size.z) * 0.12 && area > bestArea) { best = object; bestArea = area; }
      }
      return best;
    }

    function buildPartNode(part, matLib, params, depth, hiddenSet) {
      if (!part || typeof part !== 'object') return null;
      try {
        return buildPartNodeInner(part, matLib, params, depth, hiddenSet);
      } catch (err) {
        console.warn('[design3d] Skipped malformed part:', part?.id || part?.name || part?.type, err);
        return null;
      }
    }

    function buildPartNodeInner(part, matLib, params, depth, hiddenSet) {
      const id = String(part.id || ('part_' + Math.random().toString(36).slice(2, 7)));
      const name = String(part.name || id);
      const t = String(part.type || 'box').toLowerCase();
      const outlinerEntry = { id, name, depth, isGroup: t === 'group', type: t, count: Array.isArray(part.children) ? part.children.length : 0 };
      outlinerItems.push(outlinerEntry);

      let baseObj;
      if (t === 'group') {
        baseObj = new THREE.Group();
        for (const child of (part.children || [])) {
          const chObj = buildPartNode(child, matLib, params, depth + 1, hiddenSet);
          if (chObj) baseObj.add(chObj);
        }
      } else if (t === 'boolean') {
        // The pieces are built like any part (with their arrays and mirrors), then merged into one mesh.
        const listed = outlinerItems.length;
        const base = buildPartNode(part.base, matLib, params, depth + 1, hiddenSet);
        const tools = (part.tools || []).map((tool) => buildPartNode(tool, matLib, params, depth + 1, hiddenSet)).filter(Boolean);
        outlinerItems.length = listed;
        const made = base && craft.combine(engine, String(part.op || 'subtract'), base, tools);
        for (const piece of [base, ...tools]) piece?.traverse((o) => { o.geometry?.dispose(); partMap.delete(o.userData.partId); });
        if (!made) return null;
        let mat = part.material ? createMaterial(part.material, matLib, params) : made.material;
        let geo = made.geometry;
        const rawMat = typeof part.material === 'string' ? matLib?.[part.material] : part.material ?? (typeof part.base?.material === 'string' ? matLib?.[part.base.material] : part.base?.material);
        geo = withFinishUv(geo, rawMat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        originalMaterials.set(mesh, mat);
        mesh.userData.partId = id;
        baseObj = mesh;
      } else if (t === 'pointlight') {
        const light = new THREE.PointLight(
          new THREE.Color(resolveColor(part.color, params, '#fff4dc')),
          Math.max(0, evalExpr(part.intensity ?? 2, params)),
          Math.max(0, evalExpr(part.distance ?? 10, params))
        );
        baseObj = light;
      } else if (t === 'spotlight') {
        const light = new THREE.SpotLight(
          new THREE.Color(resolveColor(part.color, params, '#ffffff')),
          Math.max(0, evalExpr(part.intensity ?? 2.5, params)),
          Math.max(0, evalExpr(part.distance ?? 15, params))
        );
        baseObj = light;
      } else if (t === 'aura') {
        const shape = String(part.shape || 'sphere').toLowerCase();
        const r = Math.max(0.05, evalExpr(part.radius ?? 1.0, params));
        const h = Math.max(0.1, evalExpr(part.height ?? r * 2, params));
        const geo = shape === 'torus' ? new THREE.TorusGeometry(r, Math.max(0.02, evalExpr(part.tube ?? r * 0.14, params)), 24, 64)
          : shape === 'cylinder' ? new THREE.CylinderGeometry(r, r, h, 40, 16, true)
          : shape === 'cone' ? new THREE.ConeGeometry(r, h, 40, 16, true)
          : new THREE.SphereGeometry(r, 40, 32);
        const outer = new THREE.Color(resolveColor(part.color, params, '#60a5fa'));
        const inner = new THREE.Color(resolveColor(part.innerColor, params, '#e0f2fe'));
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uColor: { value: outer },
            uInner: { value: inner },
            uIntensity: { value: Math.max(0.1, evalExpr(part.intensity ?? 1.4, params)) },
            uOpacity: { value: Math.min(1, Math.max(0.05, evalExpr(part.opacity ?? 0.55, params))) },
            uSpeed: { value: Math.max(0, evalExpr(part.pulseSpeed ?? 2.2, params)) },
          },
          vertexShader: [
            'varying vec3 vNormal; varying vec3 vViewPos; varying vec3 vLocal;',
            'void main() {',
            '  vLocal = position;',
            '  vNormal = normalize(normalMatrix * normal);',
            '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
            '  vViewPos = -mv.xyz;',
            '  gl_Position = projectionMatrix * mv;',
            '}',
          ].join('\n'),
          fragmentShader: [
            'uniform float uTime; uniform vec3 uColor; uniform vec3 uInner; uniform float uIntensity; uniform float uOpacity; uniform float uSpeed;',
            'varying vec3 vNormal; varying vec3 vViewPos; varying vec3 vLocal;',
            'void main() {',
            '  vec3 n = normalize(vNormal); vec3 v = normalize(vViewPos);',
            '  float fresnel = pow(1.0 - abs(dot(n, v)), 2.2);',
            '  float wave = 0.78 + 0.22 * sin(vLocal.y * 5.0 - uTime * uSpeed + sin(vLocal.x * 4.0 + uTime));',
            '  float pulse = 0.85 + 0.15 * sin(uTime * uSpeed * 0.7);',
            '  vec3 col = mix(uInner, uColor, clamp(fresnel * 1.15, 0.0, 1.0)) * uIntensity * wave * pulse;',
            '  gl_FragColor = vec4(col, clamp((fresnel * 0.85 + 0.15) * uOpacity * wave, 0.0, 1.0));',
            '}',
          ].join('\n'),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData.partId = id;
        mesh.userData.isFx = true;
        originalMaterials.set(mesh, mat);
        animEntries.push({ obj: mesh, spec: { _fxAura: mat }, basePos: new THREE.Vector3(), baseRot: new THREE.Euler(), baseScale: new THREE.Vector3(1, 1, 1) });
        baseObj = mesh;
      } else if (t === 'energyring') {
        const r = Math.max(0.05, evalExpr(part.radius ?? 0.9, params));
        const tube = Math.max(0.005, evalExpr(part.tube ?? 0.025, params));
        const geo = new THREE.TorusGeometry(r, tube, 16, 72);
        const col = new THREE.Color(resolveColor(part.color, params, '#38bdf8'));
        const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: Math.min(1, Math.max(0.1, evalExpr(part.opacity ?? 0.85, params))), blending: THREE.AdditiveBlending, depthWrite: false });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData.partId = id;
        mesh.userData.isFx = true;
        originalMaterials.set(mesh, mat);
        animEntries.push({
          obj: mesh,
          spec: { _fxRing: { mat, expand: evalExpr(part.expand ?? 0.18, params), speed: evalExpr(part.pulseSpeed ?? 2.0, params), baseOpacity: mat.opacity } },
          basePos: new THREE.Vector3(), baseRot: new THREE.Euler(), baseScale: new THREE.Vector3(1, 1, 1),
        });
        baseObj = mesh;
      } else if (t === 'particles') {
        const count = Math.max(12, Math.min(1500, Math.round(evalExpr(part.count ?? 200, params))));
        const radius = Math.max(0.1, evalExpr(part.radius ?? 1.2, params));
        const height = Math.max(0.1, evalExpr(part.height ?? 1.6, params));
        const size = Math.max(0.01, evalExpr(part.size ?? 0.06, params));
        const mode = String(part.mode || 'swirl').toLowerCase();
        const speed = Math.max(0, evalExpr(part.speed ?? 1.0, params));
        const c1 = new THREE.Color(resolveColor(part.color, params, '#7dd3fc'));
        const c2 = new THREE.Color(resolveColor(part.colorEnd, params, part.color || '#c084fc'));
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const seeds = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const dist = radius * (0.25 + 0.75 * Math.sqrt(Math.random()));
          const y = (Math.random() - 0.5) * height;
          const phase = Math.random() * Math.PI * 2;
          seeds[i * 4] = angle; seeds[i * 4 + 1] = dist; seeds[i * 4 + 2] = y; seeds[i * 4 + 3] = phase;
          positions[i * 3] = Math.cos(angle) * dist;
          positions[i * 3 + 1] = y;
          positions[i * 3 + 2] = Math.sin(angle) * dist;
          const mixCol = c1.clone().lerp(c2, Math.random());
          colors[i * 3] = mixCol.r; colors[i * 3 + 1] = mixCol.g; colors[i * 3 + 2] = mixCol.b;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const sprite = (() => {
          const c = document.createElement('canvas'); c.width = c.height = 64;
          const ctx = c.getContext('2d');
          const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
          g.addColorStop(0, 'rgba(255,255,255,1)');
          g.addColorStop(0.35, 'rgba(255,255,255,0.75)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
          return new THREE.CanvasTexture(c);
        })();
        const mat = new THREE.PointsMaterial({ size, map: sprite, vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
        const points = new THREE.Points(geo, mat);
        points.userData.partId = id;
        points.userData.isFx = true;
        animEntries.push({
          obj: points,
          spec: { _fxParticles: { geo, seeds, count, radius, height, mode, speed } },
          basePos: new THREE.Vector3(), baseRot: new THREE.Euler(), baseScale: new THREE.Vector3(1, 1, 1),
        });
        baseObj = points;
      } else {
        const mat = createMaterial(part.material, matLib, params);
        // Thin shells (parametric surfaces, planes, rings) have no thickness and LLMs frequently invert (u,v) winding:
        // render both sides so curved shells (e.g. mouse body / side walls) never vanish from backface culling.
        const rawMat = typeof part.material === 'string' ? matLib?.[part.material] : part.material;
        if (['surface', 'plane', 'ring'].includes(t) && rawMat?.side !== 'front') mat.side = THREE.DoubleSide;
        const mesh = new THREE.Mesh(withFinishUv(createGeometry(part, params), rawMat), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        originalMaterials.set(mesh, mat);
        mesh.userData.partId = id;
        baseObj = mesh;
      }

      baseObj.name = name;
      baseObj.userData.partId = id;
      applyTransform(baseObj, part, params);
      if (['strut', 'beam', 'rod'].includes(t)) {
        const point = (list, fb) => new THREE.Vector3(...(Array.isArray(list) ? list : fb).map((v) => evalExpr(v, params)));
        const from = point(part.from, [0, 0, 0]);
        const to = point(part.to, [0, 1, 0]);
        baseObj.position.copy(from).add(to).multiplyScalar(0.5);
        const direction = to.clone().sub(from);
        if (direction.lengthSq() > 1e-10) baseObj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      }

      // Modifiers: mirror / radialArray / linearArray
      const ensureDoubleSide = (obj) => {
        obj.traverse((o) => {
          if (!o.isMesh || !o.material) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const next = mats.map((m) => {
            if (!m || m.side === THREE.DoubleSide) return m;
            const copy = m.clone();
            copy.side = THREE.DoubleSide;
            return copy;
          });
          o.material = Array.isArray(o.material) ? next : next[0];
          originalMaterials.set(o, o.material);
        });
      };
      const registerOriginals = (obj) => {
        obj.traverse((o) => {
          if (o.isMesh && o.material && !originalMaterials.has(o)) originalMaterials.set(o, o.material);
        });
      };
      let finalObj = baseObj;
      if (part.mirror && ['x', 'y', 'z'].includes(String(part.mirror).toLowerCase())) {
        const axis = String(part.mirror).toLowerCase();
        const wrap = new THREE.Group();
        wrap.name = name;
        wrap.userData.partId = id;
        wrap.add(baseObj);
        // True reflection across the axis=0 plane (mirrors both position and rotation), with DoubleSide so inverted winding never culls faces.
        const mirrorWrap = new THREE.Group();
        mirrorWrap.scale[axis] = -1;
        const clone = baseObj.clone(true);
        ensureDoubleSide(clone);
        mirrorWrap.add(clone);
        wrap.add(mirrorWrap);
        finalObj = wrap;
      } else if (part.radialArray && typeof part.radialArray === 'object') {
        const ra = part.radialArray;
        const count = Math.max(2, Math.min(64, Math.round(evalExpr(ra.count ?? 6, params))));
        const radius = evalExpr(ra.radius ?? 0, params);
        const span = (evalExpr(ra.angleSpan ?? 360, params) * Math.PI) / 180;
        const axis = String(ra.axis || 'y').toLowerCase();
        const wrap = new THREE.Group();
        wrap.name = name;
        wrap.userData.partId = id;
        // When radius > 0, the array orbits around part.position (e.g. knurling around a scroll wheel), not around world (0,0,0)!
        if (Math.abs(radius) > 1e-6) {
          wrap.position.copy(baseObj.position);
          baseObj.position.set(0, 0, 0);
        }
        // All copies are taken before any is moved: copying a moved one would put the rest at twice the radius.
        const copies = Array.from({ length: count }, (_, k) => (k === 0 ? baseObj : baseObj.clone(true)));
        for (let k = 0; k < count; k++) {
          const angle = (k / count) * span;
          const item = copies[k];
          registerOriginals(item);
          const holder = new THREE.Group();
          if (ra.rotateItems !== false) {
            // The copy turns with its holder around the array's centre, so a slanted leg stays slanted outwards.
            if (axis === 'x') item.position.y += radius; else item.position.x += radius;
            if (axis === 'y') holder.rotation.y = -angle;
            else if (axis === 'z') holder.rotation.z = angle;
            else holder.rotation.x = angle;
          } else if (axis === 'y') {
            item.position.x += Math.cos(angle) * radius;
            item.position.z += Math.sin(angle) * radius;
          } else if (axis === 'z') {
            item.position.x += Math.cos(angle) * radius;
            item.position.y += Math.sin(angle) * radius;
          } else {
            item.position.y += Math.cos(angle) * radius;
            item.position.z += Math.sin(angle) * radius;
          }
          holder.add(item);
          wrap.add(holder);
        }
        finalObj = wrap;
      } else if (part.scatter && typeof part.scatter === 'object') {
        const sc = part.scatter;
        const wrap = new THREE.Group();
        wrap.name = name;
        wrap.userData.partId = id;
        // "on": the copies stand on that part (a terrain built earlier), wherever its surface is. Without it they stand on the
        // ground the model already has (the widest flat or rolling part built before), so nothing hangs in the air over a dune.
        // "onSurface": the copies grow out of that part's skin (spines on a trunk, studs, hairs), turned along its normal.
        const stickTo = sc.onSurface ? partMap.get(String(sc.onSurface)) : null;
        const land = stickTo ? null : sc.on ? partMap.get(String(sc.on)) : sc.ground === false ? null : findGround();
        land?.updateMatrixWorld(true);
        stickTo?.updateMatrixWorld(true);
        const ray = new THREE.Raycaster();
        baseObj.updateMatrixWorld(true);
        const baseBox = new THREE.Box3().setFromObject(baseObj);
        const heightOf = Math.max(0.001, baseBox.max.y - baseBox.min.y);
        // How far the item's bottom lies below its pivot, and how deep it is sunk into what it stands on (a slope would show a gap).
        const bottomOffset = baseBox.min.y - baseObj.position.y;
        const sink = Math.max(0, Number(sc.sink ?? 0.06)) * heightOf;
        let places = craft.scatterPoints(sc);
        let pointers = null;
        if (stickTo) {
          const box = new THREE.Box3().setFromObject(stickTo);
          const centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
          const reach = Math.max(size.x, size.z) * 0.5 + 1;
          const up = new THREE.Vector3(0, 1, 0);
          pointers = [];
          for (const place of places) {
            // Rays from outside toward the part's axis at a random height and angle; where one hits, an item grows.
            const around = place.angle, y = box.min.y + ((Math.abs(Math.sin(place.x * 12.9898 + place.z * 78.233)) * 43758.5453) % 1) * size.y;
            ray.set(new THREE.Vector3(centre.x + Math.cos(around) * reach, y, centre.z + Math.sin(around) * reach), new THREE.Vector3(-Math.cos(around), 0, -Math.sin(around)));
            const hit = ray.intersectObject(stickTo, true)[0];
            if (!hit?.face) { pointers.push(null); continue; }
            const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
            pointers.push({ point: hit.point.clone(), normal, quaternion: new THREE.Quaternion().setFromUnitVectors(up, normal) });
          }
        }
        const copies = places.map((_, k) => (k === 0 ? baseObj : baseObj.clone(true)));
        places.forEach((place, k) => {
          const item = copies[k];
          registerOriginals(item);
          if (pointers) {
            const stick = pointers[k];
            if (!stick) return;
            const size = place.scale;
            // Roll around the normal for variety, bottom on the skin and a little inside it.
            item.quaternion.copy(stick.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), place.angle));
            item.scale.multiplyScalar(size);
            item.position.copy(stick.point).addScaledVector(stick.normal, -bottomOffset * size - sink * size);
            wrap.add(item);
            return;
          }
          item.position.x += place.x;
          item.position.z += place.z;
          if (land) {
            ray.set(new THREE.Vector3(item.position.x, 10000, item.position.z), new THREE.Vector3(0, -1, 0));
            const hit = ray.intersectObject(land, true)[0];
            // Past the edge of the land there is nothing to stand on.
            if (!hit) { if (sc.on) return; } else item.position.y += hit.point.y - sink * place.scale;
          }
          if (sc.rotate !== false) item.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), place.angle);
          item.scale.multiplyScalar(place.scale);
          wrap.add(item);
        });
        finalObj = wrap;
      } else if (part.linearArray && typeof part.linearArray === 'object') {
        const la = part.linearArray;
        const count = Math.max(2, Math.min(48, Math.round(evalExpr(la.count ?? 4, params))));
        const off = Array.isArray(la.offset) ? la.offset.map((v) => evalExpr(v, params)) : [0.3, 0, 0];
        const wrap = new THREE.Group();
        wrap.name = name;
        wrap.userData.partId = id;
        for (let k = 0; k < count; k++) {
          const item = k === 0 ? baseObj : baseObj.clone(true);
          registerOriginals(item);
          item.position.x += off[0] * k;
          item.position.y += off[1] * k;
          item.position.z += off[2] * k;
          wrap.add(item);
        }
        finalObj = wrap;
      }

      finalObj.visible = !hiddenSet.has(id);
      partMap.set(id, finalObj);

      if (part.animate && typeof part.animate === 'object') {
        animEntries.push({
          obj: finalObj,
          spec: part.animate,
          basePos: finalObj.position.clone(),
          baseRot: finalObj.rotation.clone(),
          baseScale: finalObj.scale.clone(),
        });
      }
      return finalObj;
    }

    function computeStatsAndExplode(sess) {
      // Only what is shown counts: a part switched off by a control does not stretch the size.
      modelBounds = new THREE.Box3();
      modelRoot.updateMatrixWorld(true);
      modelRoot.traverseVisible((obj) => { if (obj.isMesh && obj.geometry && !obj.userData?.isFx) modelBounds.expandByObject(obj); });
      if (modelBounds.isEmpty()) modelBounds.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      modelBounds.getSize(size);
      modelBounds.getCenter(center);
      // With a ground of its own the model needs no second one: the invisible shadow floor would draw shadows past its edges.
      ownGround = false;
      const part = new THREE.Box3(), extent = new THREE.Vector3();
      modelRoot.traverseVisible((obj) => {
        if (!obj.isMesh || !obj.geometry || obj.userData?.isFx || obj.isInstancedMesh) return;
        part.setFromObject(obj).getSize(extent);
        const ground = craft.isGround(extent.toArray(), size.toArray());
        obj.castShadow = !ground && !craft.isFlat(extent.toArray());
        if (ground) ownGround = true;
      });
      floorMesh.visible = sess.scene?.ground?.show !== false && !ownGround;
      // The grid would lie across the model's own ground.
      gridHelper.visible = sess.scene?.ground?.grid !== false && sess.showGrid !== false && !ownGround;

      let tris = 0;
      let meshes = 0;
      modelRoot.traverse((obj) => {
        if (obj.isMesh && obj.geometry) {
          meshes++;
          const g = obj.geometry;
          tris += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
        }
      });

      explodeItems = [];
      for (const child of modelRoot.children) {
        const b = new THREE.Box3().setFromObject(child);
        const c = new THREE.Vector3();
        b.getCenter(c);
        const dir = c.sub(center);
        if (dir.lengthSq() < 0.001) dir.set(0, 1, 0);
        else dir.normalize();
        explodeItems.push({ obj: child, basePos: child.position.clone(), dir, dist: Math.max(size.length() * 0.45, 0.8) });
      }
      setExplode(sess.explode || 0);
      setClipPlane(sess.clipAxis || 'none', sess.clipPos ?? 1);

      const unit = sess.scene?.units || 'cm';
      const fmt = (n) => n.toFixed(2);
      if (!meshes) { ui.statsEl.textContent = 'Empty scene · describe a model in the chat'; return; }
      ui.statsEl.innerHTML = `<strong>${fmt(size.x)} × ${fmt(size.y)} × ${fmt(size.z)}</strong> ${unit} · ${meshes} meshes · ${Math.round(tris).toLocaleString('en')} tris`;
    }

    function applyShading(mode) {
      currentShading = mode;
      modelRoot.traverse((obj) => {
        if (!obj.isMesh || obj.userData?.isFx) return;
        if (!originalMaterials.has(obj)) originalMaterials.set(obj, obj.material);
        if (mode === 'clay') obj.material = clayMat;
        else if (mode === 'wireframe') obj.material = wireMat;
        else if (mode === 'xray') obj.material = xrayMat;
        else obj.material = originalMaterials.get(obj);
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) { m.clippingPlanes = activeClipPlanes; m.clipShadows = true; }
      });
    }

    function setExplode(amount) {
      for (const item of explodeItems) {
        item.obj.position.copy(item.basePos).addScaledVector(item.dir, amount * item.dist);
      }
    }

    function setClipPlane(axis, normPos) {
      if (axis === 'none') {
        activeClipPlanes = [];
      } else {
        const min = modelBounds.min[axis];
        const max = modelBounds.max[axis];
        const val = min + (max - min) * normPos + 0.05;
        if (axis === 'y') clipPlane.set(new THREE.Vector3(0, -1, 0), val);
        else if (axis === 'x') clipPlane.set(new THREE.Vector3(-1, 0, 0), val);
        else clipPlane.set(new THREE.Vector3(0, 0, -1), val);
        activeClipPlanes = [clipPlane];
      }
      modelRoot.traverse((obj) => {
        if (!obj.isMesh || obj.userData?.isFx) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) { m.clippingPlanes = activeClipPlanes; m.clipShadows = true; }
      });
    }

    function fitCamera(customCam) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      modelBounds.getSize(size);
      modelBounds.getCenter(center);
      if (customCam?.position && customCam?.target) {
        camera.fov = Number(customCam.fov) || 42;
        camera.position.set(customCam.position[0], customCam.position[1], customCam.position[2]);
        controls.target.set(customCam.target[0], customCam.target[1], customCam.target[2]);
        // A camera written inside the model is pulled back along its own direction until the model fits. A close-up from
        // outside stays as written: in a long scene (a car on a street) the subject would shrink to a dot.
        if (modelBounds.containsPoint(camera.position)) {
          const needed = (Math.max(0.1, size.length() * 0.5) / Math.sin((camera.fov * Math.PI) / 360)) * 1.05;
          const offset = camera.position.clone().sub(controls.target);
          if (offset.length() < needed) camera.position.copy(controls.target).add(offset.setLength(needed));
        }
        camera.updateProjectionMatrix();
        controls.update();
        return;
      }
      const radius = Math.max(0.5, size.length() * 0.55);
      const dist = radius / Math.sin((camera.fov * Math.PI) / 360);
      camera.position.set(center.x + dist * 0.72, center.y + dist * 0.48, center.z + dist * 0.85);
      controls.target.copy(center);
      controls.update();
    }

    function setCameraPreset(preset) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      modelBounds.getSize(size);
      modelBounds.getCenter(center);
      const dist = Math.max(1.2, size.length() * 1.45);
      if (preset === 'fit' || preset === 'iso') {
        camera.position.set(center.x + dist * 0.68, center.y + dist * 0.52, center.z + dist * 0.68);
      } else if (preset === 'front') {
        camera.position.set(center.x, center.y, center.z + dist);
      } else if (preset === 'right') {
        camera.position.set(center.x + dist, center.y, center.z);
      } else if (preset === 'top') {
        camera.position.set(center.x, center.y + dist, center.z + 0.01);
      }
      controls.target.copy(center);
      controls.update();
    }

    function highlightPart(partId) {
      if (selectionBox) { scene.remove(selectionBox); selectionBox = null; }
      if (!partId || !partMap.has(partId)) return;
      const obj = partMap.get(partId);
      selectionBox = new THREE.BoxHelper(obj, 0xe4e4e7);
      scene.add(selectionBox);
    }

    function buildFromSession(sess, refitCamera = false) {
      if (selectionBox) { scene.remove(selectionBox); selectionBox = null; }
      while (modelRoot.children.length) {
        const ch = modelRoot.children[0];
        modelRoot.remove(ch);
        // Freed after the new model is drawn: its materials then reuse the compiled shaders instead of compiling them again.
        if (ch !== sess.importedObject) retired.push(ch);
      }
      animEntries = [];
      partMap.clear();
      outlinerItems = [];

      applyEnvironment(sess.scene);

      if (sess.importedObject) {
        modelRoot.add(sess.importedObject);
        let idx = 0;
        sess.importedObject.traverse((o) => {
          if (o.isMesh) {
            const id = o.userData.partId || ('mesh_' + ++idx);
            o.userData.partId = id;
            partMap.set(id, o);
            outlinerItems.push({ id, name: o.name || `Mesh ${idx}`, depth: 0, isGroup: false });
          }
        });
      } else {
        const matLib = sess.scene?.materials || {};
        for (const part of (sess.scene?.parts || [])) {
          const obj = buildPartNode(part, matLib, sess.params || {}, 0, sess.hiddenPartIds);
          if (obj) modelRoot.add(obj);
        }
      }

      player.load(sess.id, sess.importedObject ? [] : sess.scene?.sequences, partMap, sess.hiddenPartIds);
      motionBar.setAnimated(animEntries.length > 0);
      applyShading(sess.shading || 'pbr');
      computeStatsAndExplode(sess);
      fitLight();
      setPasses(sess.scene);
      if (refitCamera) fitCamera(sess.scene?.camera);
      highlightPart(sess.selectedPartId);
    }

    // Raycast click to pick part in 3D
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPt = null;
    renderer.domElement.addEventListener('pointerdown', (e) => { downPt = { x: e.clientX, y: e.clientY }; });
    renderer.domElement.addEventListener('pointerup', (e) => {
      if (!downPt || Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) > 5) return;
      const s = sessions.get(currentDesignId);
      if (!s) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(modelRoot.children, true);
      if (hits.length) {
        let cur = hits[0].object;
        while (cur && !cur.userData.partId && cur !== modelRoot) cur = cur.parent;
        const pid = cur?.userData?.partId || null;
        s.selectedPartId = pid;
        highlightPart(pid);
        if (s.hudTab === 'outliner') ui.renderHud(s);
      } else if (s.selectedPartId) {
        s.selectedPartId = null;
        highlightPart(null);
        if (s.hudTab === 'outliner') ui.renderHud(s);
      }
    });

    // Motion sequences and their bar under the model.
    let motionBar = null;
    const player = window.relayD3Motion.createPlayer({
      THREE,
      materialOf: (mesh) => {
        const shared = originalMaterials.get(mesh) ?? mesh.material;
        if (!shared || Array.isArray(shared) || !shared.clone) return null;
        if (shared.userData.ownedBy === mesh.uuid) return shared;
        const own = shared.clone();
        own.userData.ownedBy = mesh.uuid;
        if (mesh.material === shared) mesh.material = own;
        originalMaterials.set(mesh, own);
        return own;
      },
      onChange: () => { needsRender = true; motionBar?.draw(); },
    });
    motionBar = window.relayD3Motion.createBar(ui.viewport ?? ui.canvasHost.parentElement, player, { onInput: () => { needsRender = true; } });

    // The key light's shadow covers just the model, so its edges stay fine.
    function fitLight() {
      const centre = modelBounds.getCenter(new THREE.Vector3());
      const radius = Math.max(0.6, modelBounds.getSize(new THREE.Vector3()).length() * 0.6);
      keyLight.target.position.copy(centre);
      keyLight.target.updateMatrixWorld();
      keyLight.position.fromArray(sunNow?.direction ?? [5, 8, 6]).setLength(radius * 4).add(centre);
      // A low sun throws long shadows: the shadow covers more ground.
      const reach = radius * (sunNow ? Math.max(1.6, Math.min(4, 1 / Math.sin((sunNow.elevation * Math.PI) / 180))) : 1.6);
      Object.assign(keyLight.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: radius * 0.5, far: radius * 12 });
      keyLight.shadow.camera.updateProjectionMatrix();
      // The offset follows the size of one shadow pixel: less than that stripes surfaces the light only grazes.
      keyLight.shadow.normalBias = (reach * 2 / keyLight.shadow.mapSize.x) * 2.5;
    }

    // Contact shadows (ambient occlusion) for every solid model, bloom only for scenes that ask for it.
    let composer = null, bloom = null, occlusion = null;
    function setPasses(sceneSpec) {
      const { EffectComposer, RenderPass, UnrealBloomPass, GTAOPass, OutputPass } = engine;
      composer?.dispose(); bloom?.dispose?.(); occlusion?.dispose?.();
      composer = bloom = occlusion = null;
      if (!EffectComposer) return;
      const glow = sceneSpec?.glow;
      // See-through effects have no depth of their own: occlusion would draw them as dark solids.
      let effects = false;
      modelRoot.traverse((o) => { if (o.userData?.isFx) effects = true; });
      const shaded = !effects && (sessions.get(currentDesignId)?.shading ?? 'pbr') !== 'wireframe' && sessions.get(currentDesignId)?.shading !== 'xray';
      if (!glow && !(shaded && GTAOPass)) return;
      const size = renderer.getSize(new THREE.Vector2());
      const width = Math.max(1, size.x), height = Math.max(1, size.y);
      const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      composer = new EffectComposer(renderer, target);
      composer.addPass(new RenderPass(scene, camera));
      if (shaded && GTAOPass) {
        const reach = Math.max(0.05, modelBounds.getSize(new THREE.Vector3()).length() * 0.045);
        occlusion = new GTAOPass(scene, camera, width, height);
        occlusion.updateGtaoMaterial({ radius: reach, distanceExponent: 1, thickness: reach * 1.5, scale: 1.2, samples: 16 });
        occlusion.updatePdMaterial({ radius: 6, samples: 16 });
        occlusion.blendIntensity = 0.9;
        composer.addPass(occlusion);
      }
      if (glow) {
        // Kept within limits that glow without washing the model out.
        const value = (key, fallback, max) => Math.min(max, Math.max(0, Number(glow[key] ?? fallback) || 0));
        bloom = new UnrealBloomPass(size.clone(), value('strength', 0.8, 1.6) * 0.45, value('radius', 0.4, 0.6), Math.max(0.9, value('threshold', 0.9, 5)));
        composer.addPass(bloom);
      }
      composer.addPass(new OutputPass());
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(width, height);
    }
    // The passes tone map the whole picture, the backdrop too: it is cleared with a colour that comes out as asked.
    const draw = () => {
      if (!composer) return renderer.render(scene, camera);
      const asked = scene.background;
      if (asked?.isColor) scene.background = new THREE.Color(...['r', 'g', 'b'].map((k) => craft.beforeToneMapping(asked[k], renderer.toneMappingExposure)));
      composer.render();
      scene.background = asked;
    };

    // A path-traced picture of the model, from the current view or a framed one.
    async function renderPhoto(sess, options = {}) {
      // The photo renderer builds its own picture of every triangle on the page's thread: a huge model freezes the app.
      let triangles = 0;
      modelRoot.traverseVisible((o) => { if (o.isMesh && o.geometry) triangles += ((o.geometry.index?.count ?? o.geometry.attributes.position?.count ?? 0) / 3) * (o.isInstancedMesh ? o.count : 1); });
      if (triangles > craft.photoTriangleLimit) throw new Error(`This model is too heavy for the photo render (${Math.round(triangles / 1000)}k triangles, the limit is ${craft.photoTriangleLimit / 1000}k). Check it with the viewer (design3d_look), or lower the detail: fewer copies, segments and slices.`);
      const keep = { position: camera.position.clone(), target: controls.target.clone(), fov: camera.fov };
      const view = String(options.view || 'current');
      const shot = camera.clone();
      const target = controls.target.clone();
      if (view !== 'current') {
        const centre = modelBounds.getCenter(new THREE.Vector3());
        const [azimuth, elevation] = { hero: [30, 18], front: [0, 4], side: [90, 4], back: [180, 12], top: [0, 85] }[view] ?? [30, 18];
        shot.fov = 28;
        const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180;
        const direction = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
        const right = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
        const up = direction.clone().cross(right);
        const { min, max } = modelBounds;
        const corners = Array.from({ length: 8 }, (_, i) => [(i & 1 ? max.x : min.x) - centre.x, (i & 2 ? max.y : min.y) - centre.y, (i & 4 ? max.z : min.z) - centre.z]);
        const aspect = (options.width || 1600) / (options.height || 1000);
        const distance = craft.fitDistance(corners, direction.toArray(), right.toArray(), up.toArray(), Math.tan((shot.fov * Math.PI) / 360), aspect);
        shot.position.copy(direction).multiplyScalar(distance).add(centre);
        target.copy(centre);
        shot.lookAt(target);
      }
      camera.position.copy(keep.position);
      const spec = sess.scene || {};
      return craft.photo(engine, {
        root: modelRoot, camera: shot, target, environment: spec.environment || 'studio', sun: spec.sun,
        background: shownBackground,
        ...options,
      });
    }

    function resize() {
      const w = ui.canvasHost.clientWidth;
      const h = ui.canvasHost.clientHeight;
      if (w < 10 || h < 10) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer?.setSize(w, h);
      needsRender = true;
    }
    new ResizeObserver(resize).observe(ui.canvasHost);
    resize();

    // Drawn only when something changed (a still model costs nothing); animated parts and the turntable keep it drawing.
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    const startLoop = () => {
      if (!rafId && !panel.hidden && !document.hidden) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };
    const invalidate = () => { needsRender = true; startLoop(); };
    let renderFailed = false;
    renderer.domElement.addEventListener('pointerdown', invalidate);
    renderer.domElement.addEventListener('wheel', invalidate, { passive: true });
    renderer.domElement.addEventListener('webglcontextlost', (event) => { event.preventDefault(); });
    renderer.domElement.addEventListener('webglcontextrestored', () => { resize(); invalidate(); });
    new MutationObserver(() => { if (!panel.hidden) { resize(); startLoop(); } }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !panel.hidden) startLoop(); });
    // Animation loop
    function tick(now) {
      rafId = 0;
      if (panel.hidden || document.hidden) { lastTime = now; return; }
      rafId = requestAnimationFrame(tick);
      const step = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      // Paused: loops, auras and particles hold still as well.
      const dt = player.frozen ? 0 : step * (player.state.sequences.length ? 1 : player.speed);
      elapsed += dt;

      for (const a of animEntries) {
        if (a.spec._fxAura) {
          a.spec._fxAura.uniforms.uTime.value = elapsed;
          continue;
        }
        if (a.spec._fxRing) {
          const r = a.spec._fxRing;
          const phase = (elapsed * r.speed) % (Math.PI * 2);
          const s = 1 + (0.5 - 0.5 * Math.cos(phase)) * r.expand;
          a.obj.scale.set(s, s, s);
          r.mat.opacity = r.baseOpacity * (0.55 + 0.45 * Math.sin(phase));
          continue;
        }
        if (a.spec._fxParticles) {
          const p = a.spec._fxParticles;
          const arr = p.geo.attributes.position.array;
          const halfH = p.height * 0.5;
          for (let i = 0; i < p.count; i++) {
            const ang0 = p.seeds[i * 4];
            const dist = p.seeds[i * 4 + 1];
            const y0 = p.seeds[i * 4 + 2];
            const ph0 = p.seeds[i * 4 + 3];
            if (p.mode === 'rise') {
              const y = ((y0 + halfH + elapsed * p.speed * 0.45) % p.height) - halfH;
              const sway = 0.08 * Math.sin(elapsed * p.speed + ph0);
              arr[i * 3] = Math.cos(ang0 + elapsed * p.speed * 0.25) * dist + sway;
              arr[i * 3 + 1] = y;
              arr[i * 3 + 2] = Math.sin(ang0 + elapsed * p.speed * 0.25) * dist + sway;
            } else if (p.mode === 'orbit') {
              const ang = ang0 + elapsed * p.speed * (0.6 + 0.4 * Math.sin(ph0));
              arr[i * 3] = Math.cos(ang) * dist;
              arr[i * 3 + 1] = y0 + Math.sin(elapsed * p.speed + ph0) * 0.12;
              arr[i * 3 + 2] = Math.sin(ang) * dist;
            } else if (p.mode === 'spark') {
              const cycle = ((elapsed * p.speed * 0.7 + ph0) % 1);
              const r = dist * (0.2 + cycle * 1.1);
              arr[i * 3] = Math.cos(ang0) * r;
              arr[i * 3 + 1] = y0 + cycle * halfH * 0.6;
              arr[i * 3 + 2] = Math.sin(ang0) * r;
            } else if (p.mode === 'float') {
              arr[i * 3] = Math.cos(ang0) * dist + Math.sin(elapsed * p.speed * 0.6 + ph0) * 0.12;
              arr[i * 3 + 1] = y0 + Math.cos(elapsed * p.speed * 0.8 + ph0) * 0.16;
              arr[i * 3 + 2] = Math.sin(ang0) * dist + Math.cos(elapsed * p.speed * 0.5 + ph0) * 0.12;
            } else {
              // swirl
              const ang = ang0 + elapsed * p.speed * (0.7 + (halfH - y0) * 0.25);
              const y = ((y0 + halfH + elapsed * p.speed * 0.22) % p.height) - halfH;
              arr[i * 3] = Math.cos(ang) * dist;
              arr[i * 3 + 1] = y;
              arr[i * 3 + 2] = Math.sin(ang) * dist;
            }
          }
          p.geo.attributes.position.needsUpdate = true;
          continue;
        }
        const deg = Math.PI / 180;
        if (Array.isArray(a.spec.keyframes) && a.spec.keyframes.length >= 2) {
          const duration = Math.max(0.1, Number(a.spec.duration) || 4.0);
          const frames = a.spec.keyframes;
          const u = a.spec.loop === false ? Math.min(1, elapsed / duration) : ((elapsed % duration) / duration);
          let k0 = frames[0], k1 = frames[frames.length - 1];
          for (let i = 0; i < frames.length - 1; i++) {
            const t0 = Number(frames[i].t ?? (i / (frames.length - 1)));
            const t1 = Number(frames[i + 1].t ?? ((i + 1) / (frames.length - 1)));
            if (u >= t0 && u <= t1) { k0 = frames[i]; k1 = frames[i + 1]; break; }
          }
          const t0 = Number(k0.t ?? 0), t1 = Number(k1.t ?? 1);
          const rawAlpha = t1 > t0 ? Math.min(1, Math.max(0, (u - t0) / (t1 - t0))) : 0;
          const alpha = a.spec.easing === 'linear' ? rawAlpha : rawAlpha * rawAlpha * (3 - 2 * rawAlpha);
          const lerp3 = (v0, v1, base) => [
            (v0?.[0] ?? base[0]) + ((v1?.[0] ?? base[0]) - (v0?.[0] ?? base[0])) * alpha,
            (v0?.[1] ?? base[1]) + ((v1?.[1] ?? base[1]) - (v0?.[1] ?? base[1])) * alpha,
            (v0?.[2] ?? base[2]) + ((v1?.[2] ?? base[2]) - (v0?.[2] ?? base[2])) * alpha,
          ];
          if (k0.position || k1.position) {
            const p = lerp3(k0.position, k1.position, [0, 0, 0]);
            a.obj.position.set(a.basePos.x + p[0], a.basePos.y + p[1], a.basePos.z + p[2]);
          }
          if (k0.rotation || k1.rotation) {
            const r = lerp3(k0.rotation, k1.rotation, [0, 0, 0]);
            a.obj.rotation.set(a.baseRot.x + r[0] * deg, a.baseRot.y + r[1] * deg, a.baseRot.z + r[2] * deg);
          }
          if (k0.scale || k1.scale) {
            const bs = a.baseScale || new THREE.Vector3(1, 1, 1);
            const s = lerp3(k0.scale, k1.scale, [1, 1, 1]);
            a.obj.scale.set(bs.x * s[0], bs.y * s[1], bs.z * s[2]);
          }
        }
        if (Array.isArray(a.spec.spin)) {
          a.obj.rotation.x += (a.spec.spin[0] || 0) * deg * dt;
          a.obj.rotation.y += (a.spec.spin[1] || 0) * deg * dt;
          a.obj.rotation.z += (a.spec.spin[2] || 0) * deg * dt;
        }
        if (a.spec.bob) {
          const axis = a.spec.bob.axis || 'y';
          const amp = Number(a.spec.bob.amp) || 0.08;
          const speed = Number(a.spec.bob.speed) || 1.5;
          a.obj.position[axis] = a.basePos[axis] + Math.sin(elapsed * speed + (a.spec.bob.phase || 0)) * amp;
        }
        if (a.spec.oscillate) {
          const axis = a.spec.oscillate.axis || 'y';
          const amp = (Number(a.spec.oscillate.amp) || 10) * deg;
          const speed = Number(a.spec.oscillate.speed) || 1.2;
          a.obj.rotation[axis] = a.baseRot[axis] + Math.sin(elapsed * speed + (a.spec.oscillate.phase || 0)) * amp;
        }
        if (a.spec.orbit) {
          const rad = Number(a.spec.orbit.radius) || 1.0;
          const spd = Number(a.spec.orbit.speed) || 1.0;
          const ph0 = Number(a.spec.orbit.phase) || 0;
          const tilt = (Number(a.spec.orbit.tilt) || 0) * deg;
          const ang = elapsed * spd + ph0;
          const ox = Math.cos(ang) * rad;
          const oz = Math.sin(ang) * rad;
          a.obj.position.set(a.basePos.x + ox, a.basePos.y + Math.sin(ang) * rad * Math.sin(tilt), a.basePos.z + oz * Math.cos(tilt));
        }
        if (a.spec.pulse) {
          const spd = Number(a.spec.pulse.speed) || 2.2;
          const ph0 = Number(a.spec.pulse.phase) || 0;
          const wave = Math.sin(elapsed * spd + ph0);
          if (a.spec.pulse.scale) {
            const bs = a.baseScale || new THREE.Vector3(1, 1, 1);
            const f = 1 + wave * Number(a.spec.pulse.scale);
            a.obj.scale.set(bs.x * f, bs.y * f, bs.z * f);
          }
          if (a.spec.pulse.emissive && a.obj.material && 'emissiveIntensity' in a.obj.material) {
            a.obj.material.emissiveIntensity = Math.max(0.05, Number(a.spec.pulse.emissive) * (0.65 + 0.35 * wave));
          }
        }
      }
      // The sequence moves its parts after the loops, so it wins where both touch a part.
      const played = player.advance(step);
      if (played) motionBar.draw();
      else if (animEntries.length) player.hold();
      const moved = controls.update();
      if (!needsRender && !moved && !played && !(animEntries.length && !player.frozen) && !controls.autoRotate) return;
      needsRender = false;
      if (selectionBox) selectionBox.update();
      try {
        draw();
        renderFailed = false;
      } catch (error) {
        // A broken part must not leave a silent black view: say so once, and keep the rest of the app working.
        if (!renderFailed) ui.statsEl.textContent = 'This model could not be drawn: ' + String(error?.message ?? error).slice(0, 140);
        renderFailed = true;
      }
      if (retired.length) { for (const old of retired) disposeObject(old); retired = []; }
    }
    startLoop();

    async function importFile(file, sess) {
      const ext = file.name.split('.').pop().toLowerCase();
      const buf = await file.arrayBuffer();
      let loadedObj;
      if (ext === 'glb' || ext === 'gltf') {
        const loader = new GLTFLoader();
        const gltf = await new Promise((res, rej) => loader.parse(buf, '', res, rej));
        loadedObj = gltf.scene;
      } else if (ext === 'stl') {
        const geo = new STLLoader().parse(buf);
        geo.computeVertexNormals();
        loadedObj = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.25 }));
      } else if (ext === 'obj') {
        const text = new TextDecoder().decode(buf);
        loadedObj = new OBJLoader().parse(text);
      } else {
        throw new Error('Unsupported format. Use .glb, .gltf, .stl or .obj.');
      }
      // Normalize scale & rest on y = 0
      const b = new THREE.Box3().setFromObject(loadedObj);
      const sz = new THREE.Vector3();
      const ct = new THREE.Vector3();
      b.getSize(sz);
      b.getCenter(ct);
      const maxDim = Math.max(sz.x, sz.y, sz.z, 0.001);
      const sc = 3.0 / maxDim;
      loadedObj.scale.multiplyScalar(sc);
      loadedObj.position.set(-ct.x * sc, -b.min.y * sc, -ct.z * sc);
      loadedObj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      sess.importedObject = loadedObj;
      sess.scene = { ...sess.scene, title: file.name.replace(/\.[^.]+$/, ''), controls: [], parts: [] };
      buildFromSession(sess, true);
    }

    async function exportFormat(fmt, slug, downloadFn) {
      if (fmt === 'glb') {
        const exporter = new GLTFExporter();
        const glb = await new Promise((res, rej) => exporter.parse(modelRoot, res, rej, { binary: true }));
        downloadFn(new Blob([glb], { type: 'model/gltf-binary' }), `${slug}.glb`);
      } else if (fmt === 'stl') {
        const exporter = new STLExporter();
        const stl = exporter.parse(modelRoot, { binary: true });
        downloadFn(new Blob([stl], { type: 'application/octet-stream' }), `${slug}.stl`);
      } else if (fmt === 'obj') {
        const exporter = new OBJExporter();
        const objText = exporter.parse(modelRoot);
        downloadFn(new Blob([objText], { type: 'text/plain;charset=utf-8' }), `${slug}.obj`);
      }
    }

    // Every change made from outside (rebuild, shading, light, camera, cut, selection) is drawn on the next frame.
    const api = {
      resize,
      buildFromSession,
      applyEnvironment,
      applyShading: (mode) => { applyShading(mode); setPasses(sessions.get(currentDesignId)?.scene); },
      setGridVisible: (v) => { gridHelper.visible = v; },
      setTurntable: (v) => { controls.autoRotate = v; controls.autoRotateSpeed = 2.0; },
      setExplode,
      setClipPlane,
      setCameraPreset,
      highlightPart,
      setPartVisibility: (id, vis) => { const o = partMap.get(id); if (o) o.visible = vis; },
      getOutlinerItems: () => outlinerItems,
      capturePngDataUrl: () => { draw(); return renderer.domElement.toDataURL('image/png'); },
      // Shows one moment of a sequence (the AI checks a pose with it).
      pose: (id, time) => { if (id !== undefined && !player.select(id, { play: false })) return false; player.seek(Number(time) || 0); return true; },
      markMotion: () => player.mark(),
      backMotion: (mark) => player.back(mark),
      captureViews: () => {
        try {
          const keep = { position: camera.position.clone(), target: controls.target.clone(), aspect: camera.aspect };
          const tile = 512;
          const sheet = document.createElement('canvas');
          sheet.width = tile * 2; sheet.height = tile * 2;
          const pen = sheet.getContext('2d');
          const size = renderer.getSize(new THREE.Vector2());
          renderer.setSize(tile, tile, false);
          composer?.setSize(tile, tile);
          camera.aspect = 1;
          camera.updateProjectionMatrix();
          const views = [['front', 'FRONT (looking along -Z)'], ['right', 'RIGHT SIDE (looking along -X)'], ['top', 'TOP (looking down -Y)'], ['iso', 'PERSPECTIVE']];
          views.forEach(([preset, label], index) => {
            setCameraPreset(preset);
            draw();
            const x = (index % 2) * tile, y = Math.floor(index / 2) * tile;
            pen.drawImage(renderer.domElement, x, y, tile, tile);
            pen.fillStyle = '#000a'; pen.fillRect(x, y, tile, 26);
            pen.fillStyle = '#fff'; pen.font = '600 15px sans-serif'; pen.fillText(label, x + 8, y + 18);
          });
          renderer.setSize(size.x, size.y, false);
          composer?.setSize(Math.max(1, size.x), Math.max(1, size.y));
          camera.aspect = keep.aspect;
          camera.position.copy(keep.position);
          controls.target.copy(keep.target);
          camera.updateProjectionMatrix();
          controls.update();
          return sheet.toDataURL('image/jpeg', 0.82).split(',')[1] || null;
        } catch { return null; }
      },
      captureJpegBase64: () => {
        try {
          draw();
          return renderer.domElement.toDataURL('image/jpeg', 0.78).split(',')[1] || null;
        } catch { return null; }
      },
      importFile,
      exportFormat,
      renderPhoto,
    };
    for (const [name, fn] of Object.entries(api)) api[name] = (...args) => { needsRender = true; const result = fn(...args); needsRender = true; return result; };
    return api;
  }

  // Dragging a slider asks for many rebuilds: one per frame is enough, and the panel with the slider is not redrawn.
  let paramFrame = 0;
  function scheduleParamRebuild(s) {
    saveSession(s);
    if (paramFrame) return;
    paramFrame = requestAnimationFrame(() => {
      paramFrame = 0;
      const current = sessions.get(currentDesignId);
      if (current && studio) studio.buildFromSession(current, false);
    });
  }

  function rebuildCurrentScene(refitCamera = false) {
    const s = sessions.get(currentDesignId);
    if (!s || !panel._d3ui) return;
    panel._d3ui.titleInput.value = s.scene?.title || '3D Design';
    panel._d3ui.envSelect.value = s.scene?.environment || 'studio';
    syncTabTitle(s);
    if (studio) studio.buildFromSession(s, refitCamera);
    panel._d3ui.renderHud(s);
    if (s.viewMode === 'code') panel._d3ui.codeEditor.value = JSON.stringify(s.scene, null, 2);
  }

  // ----- Panel visibility controlled by tabs.js (#toggle-design3d) -----
  const active = () => toggle.getAttribute('aria-expanded') === 'true';
  function setDesign3d(on) {
    if (on === active()) return;
    toggle.setAttribute('aria-expanded', String(on));
    panel.hidden = !on;
    document.body.dataset.design3d = on ? 'on' : 'off';
    if (on) {
      requestAnimationFrame(() => studio?.resize());
    }
  }
  toggle.addEventListener('click', () => setDesign3d(!active()));

  async function showTab(tab) {
    if (!tab) return;
    const designId = tab.designId || (tab.designId = crypto.randomUUID());
    currentDesignId = designId;
    mountStudioUI();

    let sess = sessions.get(designId);
    if (!sess) {
      sess = createEmptySession(designId, tab.name);
      sessions.set(designId, sess);
      const saved = await dbStore.get(designId).catch(() => null);
      const untouchedShowcase = saved?.scene?.title === 'Atelier Desk Lamp' && !(saved.log?.length);
      if (saved?.scene && !untouchedShowcase) {
        sess.scene = saved.scene;
        sess.params = saved.params || {};
        for (const c of sess.scene.controls || []) {
          if (sess.params[c.id] === undefined) sess.params[c.id] = c.value;
        }
        sess.log = Array.isArray(saved.log) ? saved.log : [];
        sess.apiMessages = Array.isArray(saved.apiMessages) ? saved.apiMessages : [];
        if (saved.project) sess.project = saved.project;
        if (saved.shading) sess.shading = saved.shading;
        if (typeof saved.showGrid === 'boolean') sess.showGrid = saved.showGrid;
        if (saved.model?.model) sess.model = saved.model;
      }
      sess.loadedFromDb = true;
    }

    if (!threeReady) {
      try {
        const engine = await loadThreeEngine();
        studio = initThreeStudio(engine, panel._d3ui);
        threeReady = true;
      } catch (err) {
        panel._d3ui.statsEl.textContent = String(err?.message ?? err);
      }
    }

    if (currentDesignId !== designId) return;
    const ui = panel._d3ui;
    ui.titleInput.value = sess.scene?.title || '3D Design';
    ui.envSelect.value = sess.scene?.environment || 'studio';
    ui.gridBtn.setAttribute('aria-pressed', String(sess.showGrid));
    ui.spinBtn.setAttribute('aria-pressed', String(sess.turntable));
    ui.hudToggleBtn.setAttribute('aria-pressed', String(sess.hudOpen));
    ui.hudBox.hidden = !sess.hudOpen;
    for (const [id, b] of Object.entries(ui.shadeBtns)) b.setAttribute('aria-pressed', String(id === sess.shading));
    ui.setViewMode(sess.viewMode);
    rebuildCurrentScene(true);
    studio?.setTurntable(sess.turntable);
    studio?.resize();
  }

  function countPartsDeep(list) {
    if (!Array.isArray(list)) return 0;
    let total = 0;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      total += 1;
      if (Array.isArray(item.children)) total += countPartsDeep(item.children);
    }
    return total;
  }

  function listPartSummary(list, out = []) {
    if (!Array.isArray(list)) return out;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      out.push({ id: item.id, name: item.name || item.id, type: item.type });
      if (Array.isArray(item.children)) listPartSummary(item.children, out);
    }
    return out;
  }

  async function ensureSessionLoaded(designId, tabName) {
    let sess = sessions.get(designId);
    if (!sess) {
      sess = createEmptySession(designId, tabName);
      sessions.set(designId, sess);
      const saved = await dbStore.get(designId).catch(() => null);
      const untouchedShowcase = saved?.scene?.title === 'Atelier Desk Lamp' && !(saved.log?.length);
      if (saved?.scene && !untouchedShowcase) {
        sess.scene = saved.scene;
        sess.params = saved.params || {};
        for (const c of sess.scene.controls || []) {
          if (sess.params[c.id] === undefined) sess.params[c.id] = c.value;
        }
        sess.log = Array.isArray(saved.log) ? saved.log : [];
        sess.apiMessages = Array.isArray(saved.apiMessages) ? saved.apiMessages : [];
        if (saved.project) sess.project = saved.project;
        if (saved.shading) sess.shading = saved.shading;
        if (typeof saved.showGrid === 'boolean') sess.showGrid = saved.showGrid;
        if (saved.model?.model) sess.model = saved.model;
      }
      sess.loadedFromDb = true;
    }
    return sess;
  }

  async function ensureThreeReady() {
    mountStudioUI();
    if (!threeReady) {
      const engine = await loadThreeEngine();
      studio = initThreeStudio(engine, panel._d3ui);
      threeReady = true;
    }
    return studio;
  }

  function findTabForTool(turnId) {
    const model = window.relayTabs?.model;
    if (!model) return null;
    if (turnId) {
      const owned = window.relayTabs?.design3dTabForTurn?.(turnId);
      if (owned) return owned;
    }
    if (active() && !panel.hidden && currentDesignId) {
      const visible = model.tabs.find((t) => t.kind === 'design3d' && t.designId === currentDesignId);
      if (visible) return visible;
    }
    const all = model.tabs.filter((t) => t.kind === 'design3d');
    return all.length === 1 ? all[0] : null;
  }

  function parseObjectArg(value) {
    if (value && typeof value === 'object') return value;
    if (typeof value === 'string' && value.trim()) {
      const repaired = window.relayJsonRepair?.parseJson?.(value);
      if (repaired && typeof repaired === 'object') return repaired;
      try { const parsed = JSON.parse(value); if (parsed && typeof parsed === 'object') return parsed; } catch { /* ignore */ }
    }
    return null;
  }

  async function runTool(req = {}) {
    try {
      const action = String(req.action || '');
      const turnId = req.turnId;

      if (action === 'context') {
        const tab = turnId
          ? window.relayTabs?.design3dTabForTurn?.(turnId)
          : (active() && !panel.hidden && currentDesignId
            ? window.relayTabs?.model?.tabs?.find((t) => t.kind === 'design3d' && t.designId === currentDesignId)
            : null);
        if (!tab) return { open: false };
        const sess = await ensureSessionLoaded(tab.designId, tab.name);
        return {
          open: true,
          id: tab.designId,
          title: sess.scene?.title || tab.name || '3D Design',
          environment: sess.scene?.environment || 'studio',
          parts: countPartsDeep(sess.scene?.parts),
          partNames: listPartSummary(sess.scene?.parts).slice(0, 60),
          controls: (sess.scene?.controls || []).map((c) => ({ id: c.id, label: c.label, type: c.type, value: sess.params?.[c.id] ?? c.value })),
          sequences: (sess.scene?.sequences || []).map((q) => ({ id: q.id, name: q.name, duration: q.duration })),
        };
      }

      if (action === 'read') {
        const tab = findTabForTool(turnId);
        if (!tab) return { error: 'No 3D Design viewer is open for this chat yet. Call design3d_build to create a 3D model and open the viewer automatically.' };
        const sess = await ensureSessionLoaded(tab.designId, tab.name);
        return {
          id: tab.designId,
          title: sess.scene?.title || tab.name || '3D Design',
          parts: countPartsDeep(sess.scene?.parts),
          params: sess.params,
          scene: sess.scene,
        };
      }

      if (action === 'build') {
        const scene = parseObjectArg(req.scene);
        if (!scene || !Array.isArray(scene.parts)) {
          return { error: 'Provide a valid 3D scene object containing a parts array.' };
        }
        if (typeof req.title === 'string' && req.title.trim()) scene.title = req.title.trim();
        if (!scene.title) scene.title = '3D Design';
        if (!scene.environment) scene.environment = 'studio';

        let tab = req.new_tab === true ? null : findTabForTool(turnId);
        if (!tab) {
          tab = window.relayTabs?.openDesign3d?.({ name: scene.title, besideChat: true, turnId });
        } else {
          await window.relayTabs?.revealDesign3d?.(tab.designId, turnId);
        }
        if (!tab) return { error: 'Could not open the 3D Design viewer.' };

        const sess = await ensureSessionLoaded(tab.designId, scene.title);
        sess.undoStack.push(JSON.parse(JSON.stringify(sess.scene)));
        sess.importedObject = null;
        sess.scene = scene;
        sess.params = {};
        for (const c of sess.scene.controls || []) sess.params[c.id] = c.value;
        sess.hiddenPartIds.clear();
        sess.selectedPartId = null;
        if (!sess.project) sess.project = document.getElementById('workspace-root')?.dataset?.project || '';
        syncTabTitle(sess);
        saveSession(sess);

        const onScreen = !turnId || window.relayTabs?.isTurnOnScreen?.(turnId);
        if (onScreen || currentDesignId === sess.id) {
          await ensureThreeReady();
          currentDesignId = sess.id;
          rebuildCurrentScene(true);
          studio?.setTurntable(sess.turntable);
          studio?.resize();
        }
        return {
          ok: true,
          written: true,
          id: sess.id,
          title: sess.scene.title,
          parts: countPartsDeep(sess.scene.parts),
          controls: (sess.scene.controls || []).map((c) => c.id),
          motion: window.relayD3Motion.check(sess.scene),
        };
      }

      if (action === 'patch') {
        const patch = parseObjectArg(req.patch);
        if (!patch) return { error: 'Provide a valid patch object.' };
        const tab = findTabForTool(turnId);
        if (!tab) return { error: 'No 3D Design model is open yet. Call design3d_build first to create a 3D model.' };
        await window.relayTabs?.revealDesign3d?.(tab.designId, turnId);

        const sess = await ensureSessionLoaded(tab.designId, tab.name);
        sess.undoStack.push(JSON.parse(JSON.stringify(sess.scene)));
        sess.importedObject = null;
        const defaults = new Map((sess.scene.controls || []).map((c) => [c.id, c.value]));
        sess.scene = applyPatch(sess.scene, patch);
        if (typeof req.title === 'string' && req.title.trim()) sess.scene.title = req.title.trim();
        for (const c of sess.scene.controls || []) {
          // A control the patch gave a new value takes it; the others keep what the user set.
          if (sess.params[c.id] === undefined || defaults.get(c.id) !== c.value) sess.params[c.id] = c.value;
        }
        syncTabTitle(sess);
        saveSession(sess);

        const onScreen = !turnId || window.relayTabs?.isTurnOnScreen?.(turnId);
        if (onScreen || currentDesignId === sess.id) {
          await ensureThreeReady();
          currentDesignId = sess.id;
          rebuildCurrentScene(Boolean(req.refit));
          studio?.resize();
        }
        return {
          ok: true,
          written: true,
          id: sess.id,
          title: sess.scene.title,
          parts: countPartsDeep(sess.scene.parts),
          motion: window.relayD3Motion.check(sess.scene),
        };
      }

      if (action === 'look') {
        const tab = findTabForTool(turnId);
        if (!tab) return { error: 'No 3D Design viewer is open to inspect.' };
        const sess = await ensureSessionLoaded(tab.designId, tab.name);
        await ensureThreeReady();
        const prevDesignId = currentDesignId;
        const needSwap = prevDesignId !== sess.id;
        if (needSwap) studio.buildFromSession(sess, true);
        const motion = studio.markMotion();
        if (req.sequence !== undefined || req.time !== undefined) {
          if (!studio.pose(req.sequence === undefined ? undefined : String(req.sequence), req.time)) return { error: 'There is no sequence "' + req.sequence + '" in this scene.' };
        }
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const image = studio.captureViews();
        studio.backMotion(motion);
        if (needSwap && prevDesignId && sessions.has(prevDesignId)) {
          studio.buildFromSession(sessions.get(prevDesignId), false);
        }
        if (!image) return { error: 'Could not capture 4-view render of the 3D scene.' };
        const title = sess.scene?.title || tab.name || '3D Design';
        return {
          image,
          image_mime: 'image/jpeg',
          caption: `[Relay] 4-view render of 3D model "${title}" (FRONT, RIGHT SIDE, TOP, PERSPECTIVE). Inspect silhouette, proportions, edge crispness, joints, and materials; use design3d_patch to fix any flaws.`,
          id: sess.id,
          title,
          parts: countPartsDeep(sess.scene?.parts),
        };
      }

      if (action === 'render') {
        const tab = findTabForTool(turnId);
        if (!tab) return { error: 'No 3D Design model is open yet. Call design3d_build first.' };
        const sess = await ensureSessionLoaded(tab.designId, tab.name);
        await ensureThreeReady();
        const previous = currentDesignId;
        const swap = previous !== sess.id;
        if (swap) studio.buildFromSession(sess, true);
        let shot;
        try {
          shot = await studio.renderPhoto(sess, { view: String(req.view || 'hero'), width: 1280, height: 800, samples: 128, seconds: 45 });
        } finally {
          if (swap && previous && sessions.has(previous)) studio.buildFromSession(sessions.get(previous), false);
        }
        const picture = new Image();
        picture.src = shot.url;
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.width; canvas.height = picture.height;
        canvas.getContext('2d').drawImage(picture, 0, 0);
        const title = sess.scene?.title || tab.name || '3D Design';
        return {
          image: canvas.toDataURL('image/jpeg', 0.9).split(',')[1], image_mime: 'image/jpeg',
          caption: `[Relay] Photo render (${shot.samples} samples) of "${title}". Judge materials, surface finish, light and silhouette like a product photographer; patch what looks flat or toy-like.`,
          id: sess.id, title,
        };
      }

      return { error: 'Unknown 3D Design action.' };
    } catch (err) {
      return { error: String(err?.message ?? err) };
    }
  }

  window.relayDesign3d = {
    show: showTab,
    active,
    runTool,
    info: (id) => {
      const s = sessions.get(id);
      if (s?.scene) return { title: s.scene.title || '3D Design', parts: countPartsDeep(s.scene.parts) };
      const entry = readSessionIndex().find((x) => x.id === id);
      return entry ? { title: entry.title || '3D Design', parts: 0 } : null;
    },
    listSessions: readSessionIndex,
    openSession: (id) => {
      if (!id || !window.relayTabs?.model) return;
      const existing = window.relayTabs.model.tabs.find((t) => t.kind === 'design3d' && t.designId === id);
      window.relayTabs.home?.(false);
      if (existing) { window.relayTabs.activate(existing.id); return; }
      const entry = readSessionIndex().find((s) => s.id === id);
      window.relayTabs.openDesign3d?.({ designId: id, ...(entry?.title ? { name: entry.title } : {}), besideChat: false });
    },
    forget: (id) => { sessions.delete(id); removeSessionIndex(id); void dbStore.del(id).catch(() => {}); },
  };
})();
