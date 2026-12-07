// Browser extensions manager for Relay's built-in Chromium panel:
// - Built-in smart Dark Mode extension (leaves natively dark sites untouched, smoothly darkens light sites without inverting media)
// - Custom CSS/JS extensions created by the user or AI (live-injected into matching pages with instant toggle/cleanup)
// - Unpacked Chrome extensions loaded from disk into Electron's browser sessions
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_EXTENSIONS = 50;
const MAX_CODE_BYTES = 100_000;

const DARK_MODE_ID = 'dark-mode';

// Dynamic Dark Mode CSS: activates only on light pages marked with data-relay-dark="dynamic".
// Avoids CSS filter:invert on <html> so position:fixed headers, images, videos, and canvas stay native.
const DARK_MODE_CSS = `
html[data-relay-dark="dynamic"],
html[data-relay-dark="dynamic"] body {
  background-color: #141416 !important;
  color: #e4e4e7 !important;
  color-scheme: dark !important;
}
html[data-relay-dark="dynamic"] input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html[data-relay-dark="dynamic"] textarea,
html[data-relay-dark="dynamic"] select {
  background-color: #1e1e23 !important;
  color: #e4e4e7 !important;
  border-color: #34343c !important;
}
html[data-relay-dark="dynamic"] ::placeholder {
  color: #8b8b98 !important;
}
html[data-relay-dark="dynamic"] hr {
  border-color: #2c2c34 !important;
}
html[data-relay-dark="dynamic"] ::selection {
  background: #35528a !important;
  color: #ffffff !important;
}
`;

// Dynamic DOM color transformer: leaves natively dark sites alone, darkens light surfaces & borders,
// lightens dark text while preserving link/accent hues, and keeps images/videos/fixed bars untouched.
const DARK_MODE_JS = `(() => {
  const root = document.documentElement;
  if (!root) return;

  const SKIP_TAGS = new Set(['SCRIPT','STYLE','LINK','META','HEAD','TITLE','NOSCRIPT','IMG','PICTURE','SOURCE','VIDEO','AUDIO','CANVAS','IFRAME','OBJECT','EMBED']);
  const RGB_RE = /rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(\\d+(?:\\.\\d+)?)(?:\\s*[,\\/]\\s*([\\d.]+%?))?\\s*\\)/gi;

  const parseRgba = (str) => {
    if (!str || str === 'transparent' || str === 'none') return null;
    RGB_RE.lastIndex = 0;
    const m = RGB_RE.exec(String(str));
    if (!m) return null;
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [Number(m[1]), Number(m[2]), Number(m[3]), Number.isFinite(a) ? a : 1];
  };

  const relLum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  const rgbToHsl = (r, g, b) => {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return [h, s, l];
  };

  const hslToRgba = (h, s, l, a = 1) => {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const R = Math.round((r + m) * 255);
    const G = Math.round((g + m) * 255);
    const B = Math.round((b + m) * 255);
    return a >= 0.995 ? 'rgb(' + R + ', ' + G + ', ' + B + ')' : 'rgba(' + R + ', ' + G + ', ' + B + ', ' + Number(a.toFixed(3)) + ')';
  };

  const darkenColor = (r, g, b, a) => {
    const [h, s, l] = rgbToHsl(r, g, b);
    const newL = Math.max(0.085, Math.min(0.20, 0.085 + (1 - l) * 0.22));
    const newS = s < 0.12 ? Math.min(s, 0.08) : Math.min(s * 0.35, 0.30);
    return hslToRgba(h, newS, newL, a);
  };

  const lightenColor = (r, g, b, a) => {
    const [h, s, l] = rgbToHsl(r, g, b);
    if (s < 0.16) {
      const newL = Math.max(0.62, Math.min(0.90, 0.92 - l * 0.60));
      return hslToRgba(h, Math.min(s, 0.08), newL, a);
    }
    const newS = Math.min(0.85, Math.max(s, 0.55));
    const newL = Math.max(0.64, Math.min(0.78, 0.80 - l * 0.28));
    return hslToRgba(h, newS, newL, a);
  };

  const darkenBorder = (r, g, b, a) => {
    const [h, s, l] = rgbToHsl(r, g, b);
    const newL = Math.max(0.18, Math.min(0.32, 0.18 + (1 - l) * 0.20));
    return hslToRgba(h, Math.min(s * 0.35, 0.28), newL, a);
  };

  const state = window.__relayDark || (window.__relayDark = {
    active: false,
    saved: new Map(),
    processed: new WeakSet(),
    keptBright: new WeakSet(),
    pending: new Set(),
    queue: [],
    queueIdx: 0,
    raf: 0,
    timers: [],
    observer: null,
  });

  const setProp = (el, prop, value) => {
    if (!el.style) return;
    let rec = state.saved.get(el);
    if (!rec) { rec = Object.create(null); state.saved.set(el, rec); }
    if (!(prop in rec)) {
      rec[prop] = { val: el.style.getPropertyValue(prop), prio: el.style.getPropertyPriority(prop) };
    }
    el.style.setProperty(prop, value, 'important');
  };

  const onKeptBright = (el) => {
    let cur = el;
    for (let i = 0; cur && i < 4; i++) {
      if (state.keptBright.has(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  // Read-only pass per element: collects style mutations into writes[] so reads and writes
  // never interleave (eliminates O(N) forced synchronous layout reflows).
  const collectEl = (el, writes) => {
    if (!el || el.nodeType !== 1 || SKIP_TAGS.has(el.tagName) || state.processed.has(el)) return;
    if (el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg') return;
    state.processed.add(el);
    const cs = getComputedStyle(el);
    if (!cs || cs.display === 'none') return;

    // 1. Darken light/bright backgrounds (preserving small saturated CTA buttons & photo backgrounds)
    const bgImg = cs.backgroundImage || '';
    const hasPhotoUrl = bgImg.includes('url(');
    const bg = parseRgba(cs.backgroundColor);
    if (bg && bg[3] >= 0.08) {
      const lum = relLum(bg[0], bg[1], bg[2]);
      const [, s, l] = rgbToHsl(bg[0], bg[1], bg[2]);
      if (lum > 0.34 || l > 0.42) {
        const isBtnTag = el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button';
        let kept = false;
        if (isBtnTag && s > 0.48 && l < 0.58) {
          const w = el.offsetWidth || 0;
          const h = el.offsetHeight || 0;
          if (w > 0 && w < 240 && h > 0 && h < 56) kept = true;
        }
        if (kept) {
          state.keptBright.add(el);
        } else if (!hasPhotoUrl) {
          writes.push([el, 'background-color', darkenColor(bg[0], bg[1], bg[2], bg[3])]);
        } else {
          const w = el.offsetWidth || 0;
          const h = el.offsetHeight || 0;
          if (w > window.innerWidth * 0.85 && h > window.innerHeight * 0.6) {
            writes.push([el, 'background-color', darkenColor(bg[0], bg[1], bg[2], bg[3])]);
          } else {
            state.keptBright.add(el);
          }
        }
      }
    }

    // 2. Darken light CSS gradients (e.g. white fade overlays, light header gradients)
    if (!hasPhotoUrl && bgImg && bgImg !== 'none' && /gradient\\(/i.test(bgImg)) {
      let hasLight = false;
      const replaced = bgImg.replace(RGB_RE, (match, r, g, b, aRaw) => {
        const R = Number(r), G = Number(g), B = Number(b);
        const a = aRaw === undefined ? 1 : (aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw));
        if (relLum(R, G, B) > 0.36) {
          hasLight = true;
          return darkenColor(R, G, B, Number.isFinite(a) ? a : 1);
        }
        return match;
      });
      if (hasLight) writes.push([el, 'background-image', replaced]);
    }

    // 3. Lighten dark text unless inside an intentionally preserved bright button/photo
    if (!onKeptBright(el)) {
      const fg = parseRgba(cs.color);
      if (fg && fg[3] >= 0.2) {
        const lum = relLum(fg[0], fg[1], fg[2]);
        if (lum < 0.50) {
          writes.push([el, 'color', lightenColor(fg[0], fg[1], fg[2], fg[3])]);
        }
      }
    }

    // 4. Darken harsh light borders
    for (const side of ['top', 'right', 'bottom', 'left']) {
      if (cs['border' + side[0].toUpperCase() + side.slice(1) + 'Style'] === 'none') continue;
      if (cs['border' + side[0].toUpperCase() + side.slice(1) + 'Width'] === '0px') continue;
      const bc = parseRgba(cs['border' + side[0].toUpperCase() + side.slice(1) + 'Color']);
      if (bc && bc[3] >= 0.08 && relLum(bc[0], bc[1], bc[2]) > 0.38) {
        writes.push([el, 'border-' + side + '-color', darkenBorder(bc[0], bc[1], bc[2], bc[3])]);
      }
    }

    // 5. Monochrome dark inline SVG icons
    if (el.tagName.toLowerCase() === 'svg' && !onKeptBright(el)) {
      const fill = parseRgba(cs.fill);
      if (fill && fill[3] >= 0.3 && relLum(fill[0], fill[1], fill[2]) < 0.25) {
        const w = parseFloat(cs.width) || 0;
        const h = parseFloat(cs.height) || 0;
        if (w > 0 && w <= 44 && h > 0 && h <= 44) {
          writes.push([el, 'fill', '#d4d4d8']);
        }
      }
    }
  };

  const drainQueue = () => {
    state.raf = 0;
    if (!state.active) return;
    if (state.pending.size) {
      for (const n of state.pending) {
        if (!n.isConnected || state.processed.has(n)) continue;
        state.queue.push(n);
        const list = n.querySelectorAll('*');
        for (let i = 0; i < list.length; i++) {
          if (!state.processed.has(list[i])) state.queue.push(list[i]);
        }
      }
      state.pending.clear();
    }
    const writes = [];
    const deadline = performance.now() + 8;
    let count = 0;
    while (state.queueIdx < state.queue.length && count < 240) {
      const el = state.queue[state.queueIdx++];
      if (el && el.isConnected) collectEl(el, writes);
      count++;
      if ((count & 31) === 0 && performance.now() >= deadline) break;
    }
    for (let i = 0; i < writes.length; i++) {
      const w = writes[i];
      setProp(w[0], w[1], w[2]);
    }
    if (state.queueIdx >= state.queue.length) {
      state.queue = [];
      state.queueIdx = 0;
    } else {
      state.raf = requestAnimationFrame(drainQueue);
    }
  };

  const enqueueSubtree = (node) => {
    if (!node || node.nodeType !== 1) return;
    state.pending.add(node);
    if (!state.raf) state.raf = requestAnimationFrame(drainQueue);
  };

  const detectAlreadyDark = () => {
    if (root.getAttribute('data-relay-dark') === 'dynamic') return false;
    const findOpaqueBg = (start) => {
      let cur = start;
      while (cur && cur.nodeType === 1) {
        const c = parseRgba(getComputedStyle(cur).backgroundColor);
        if (c && c[3] >= 0.4) return c;
        cur = cur.parentElement;
      }
      return null;
    };
    const mid = document.elementFromPoint(Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2));
    const surface = findOpaqueBg(mid) || findOpaqueBg(document.body) || findOpaqueBg(root);
    if (surface) return relLum(surface[0], surface[1], surface[2]) < 0.28;
    const scheme = (getComputedStyle(root).colorScheme || '').toLowerCase();
    const bodyFg = document.body ? parseRgba(getComputedStyle(document.body).color) : null;
    return scheme.includes('dark') && !scheme.includes('light') && Boolean(bodyFg && relLum(bodyFg[0], bodyFg[1], bodyFg[2]) > 0.6);
  };

  const start = () => {
    if (!document.body) return;
    if (!state.active) {
      if (detectAlreadyDark()) {
        root.setAttribute('data-relay-dark', 'native');
        return;
      }
      state.active = true;
      root.setAttribute('data-relay-dark', 'dynamic');
    }
    enqueueSubtree(document.body);
    if (!state.observer) {
      state.observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const n of m.addedNodes) {
            if (n.nodeType === 1 && !state.processed.has(n)) state.pending.add(n);
          }
        }
        if (state.pending.size && !state.raf) {
          state.raf = requestAnimationFrame(drainQueue);
        }
      });
      state.observer.observe(document.body, { childList: true, subtree: true });
    }
  };

  start();
  for (const t of state.timers) clearTimeout(t);
  state.timers = [setTimeout(start, 450), setTimeout(start, 1400)];
})();`;

const DARK_MODE_CLEANUP_JS = `(() => {
  const state = window.__relayDark;
  if (state) {
    state.active = false;
    if (state.observer) { state.observer.disconnect(); state.observer = null; }
    if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
    for (const t of state.timers || []) clearTimeout(t);
    state.timers = [];
    state.pending?.clear?.();
    state.queue = [];
    state.queueIdx = 0;
    for (const [el, rec] of state.saved.entries()) {
      if (!el?.style) continue;
      for (const prop of Object.keys(rec)) {
        const orig = rec[prop];
        if (orig.val) el.style.setProperty(prop, orig.val, orig.prio || '');
        else el.style.removeProperty(prop);
      }
    }
    state.saved.clear();
    delete window.__relayDark;
  }
  document.documentElement?.removeAttribute('data-relay-dark');
})();`;

const BUILTIN_DARK_MODE = {
  id: DARK_MODE_ID,
  kind: 'script',
  builtin: true,
  author: 'builtin',
  name: 'Dark Mode',
  description: '',
  matches: ['*'],
  enabled: false,
  css: DARK_MODE_CSS,
  js: DARK_MODE_JS,
};

function normalizeId(raw) {
  const clean = String(raw ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return clean || ('ext-' + randomUUID().slice(0, 8));
}

function normalizeMatches(raw) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(/[\s,]+/) : []);
  const cleaned = [...new Set(list.map((p) => String(p ?? '').trim().slice(0, 200)).filter(Boolean))].slice(0, 20);
  return cleaned.length ? cleaned : ['*'];
}

function matchesPattern(pattern, rawUrl) {
  if (!pattern || !rawUrl) return false;
  const p = String(pattern).trim();
  if (p === '*' || p === '<all_urls>' || p === '*://*/*') return /^https?:\/\//i.test(rawUrl);
  let url;
  try { url = new URL(rawUrl); } catch { return false; }
  if (!['http:', 'https:'].includes(url.protocol)) return false;
  // Bare hostname or domain (e.g. "bryk.pl" or "*.bryk.pl")
  if (!p.includes('://') && !p.includes('/')) {
    const host = url.hostname.toLowerCase();
    const target = p.replace(/^\*\./, '').toLowerCase();
    return host === target || host.endsWith('.' + target);
  }
  const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  try {
    return new RegExp('^' + escaped + '$', 'i').test(rawUrl);
  } catch {
    return false;
  }
}

function matchesUrl(patterns, rawUrl) {
  return normalizeMatches(patterns).some((pattern) => matchesPattern(pattern, rawUrl));
}

function publicView(ext) {
  return {
    id: ext.id,
    kind: ext.kind,
    builtin: Boolean(ext.builtin),
    author: ext.author || 'user',
    name: ext.name,
    description: ext.description || '',
    matches: ext.matches ?? ['*'],
    enabled: Boolean(ext.enabled),
    ...(ext.kind === 'script' && !ext.builtin ? { css: ext.css || '', js: ext.js || '' } : {}),
    ...(ext.kind === 'unpacked' ? { path: ext.path, version: ext.version || '' } : {}),
    updatedAt: ext.updatedAt ?? 0,
  };
}

function createBrowserExtensions({ filePath, send } = {}) {
  const items = new Map();
  items.set(DARK_MODE_ID, { ...BUILTIN_DARK_MODE });

  // Track inserted CSS keys per WebContents so disabling/updating cleans up live without page reload.
  const insertedCss = new WeakMap(); // WebContents -> Map<extId, cssKey>
  const ranScripts = new WeakMap();  // WebContents -> Map<extId, signature>
  const loadedChrome = new WeakMap(); // Electron.Session -> Map<extId, chromeExtId>

  function save() {
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const data = [...items.values()].map((ext) => (ext.builtin
        ? { id: ext.id, builtin: true, enabled: Boolean(ext.enabled) }
        : ext));
      const tmp = filePath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch { /* ignore write errors */ }
  }

  function load() {
    if (!filePath) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!Array.isArray(parsed)) return;
      for (const raw of parsed.slice(0, MAX_EXTENSIONS + 1)) {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') continue;
        if (raw.id === DARK_MODE_ID) {
          items.set(DARK_MODE_ID, { ...BUILTIN_DARK_MODE, enabled: raw.enabled === true });
        } else if (raw.kind === 'unpacked' && typeof raw.path === 'string' && raw.path.trim()) {
          items.set(raw.id, {
            id: normalizeId(raw.id),
            kind: 'unpacked',
            builtin: false,
            author: 'unpacked',
            name: String(raw.name ?? path.basename(raw.path)).slice(0, 80),
            description: String(raw.description ?? '').slice(0, 240),
            matches: ['*'],
            path: raw.path.trim(),
            version: String(raw.version ?? '').slice(0, 32),
            enabled: raw.enabled !== false,
            updatedAt: Number(raw.updatedAt) || Date.now(),
          });
        } else if (raw.kind === 'script') {
          items.set(raw.id, {
            id: normalizeId(raw.id),
            kind: 'script',
            builtin: false,
            author: raw.author === 'ai' ? 'ai' : 'user',
            name: String(raw.name ?? raw.id).slice(0, 80),
            description: String(raw.description ?? '').slice(0, 240),
            matches: normalizeMatches(raw.matches),
            css: typeof raw.css === 'string' ? raw.css.slice(0, MAX_CODE_BYTES) : '',
            js: typeof raw.js === 'string' ? raw.js.slice(0, MAX_CODE_BYTES) : '',
            enabled: raw.enabled !== false,
            updatedAt: Number(raw.updatedAt) || Date.now(),
          });
        }
      }
    } catch { /* fresh install */ }
  }
  load();

  function list() {
    return [...items.values()].map(publicView);
  }

  function notify() {
    save();
    send?.(list());
  }

  function create({ id, name, description = '', matches, css = '', js = '', enabled = true, author = 'user' } = {}) {
    if (items.size >= MAX_EXTENSIONS) return { error: `Maximum of ${MAX_EXTENSIONS} browser extensions reached.` };
    const cleanName = String(name ?? '').trim().slice(0, 80);
    if (!cleanName) return { error: 'Extension name is required.' };
    const cleanCss = typeof css === 'string' ? css.slice(0, MAX_CODE_BYTES) : '';
    const cleanJs = typeof js === 'string' ? js.slice(0, MAX_CODE_BYTES) : '';
    if (!cleanCss.trim() && !cleanJs.trim()) return { error: 'Provide CSS and/or JS code for the extension.' };
    let extId = normalizeId(id || cleanName);
    if (extId === DARK_MODE_ID) extId = extId + '-' + randomUUID().slice(0, 4);
    const entry = {
      id: extId,
      kind: 'script',
      builtin: false,
      author: author === 'ai' ? 'ai' : 'user',
      name: cleanName,
      description: String(description ?? '').trim().slice(0, 240),
      matches: normalizeMatches(matches),
      css: cleanCss,
      js: cleanJs,
      enabled: enabled !== false,
      updatedAt: Date.now(),
    };
    items.set(extId, entry);
    notify();
    return { ok: true, extension: publicView(entry) };
  }

  function update({ id, name, description, matches, css, js, enabled } = {}) {
    const ext = items.get(String(id ?? ''));
    if (!ext) return { error: 'Extension not found.' };
    if (ext.builtin) {
      if (typeof enabled === 'boolean') ext.enabled = enabled;
      ext.updatedAt = Date.now();
      notify();
      return { ok: true, extension: publicView(ext) };
    }
    if (ext.kind === 'script') {
      if (typeof name === 'string' && name.trim()) ext.name = name.trim().slice(0, 80);
      if (typeof description === 'string') ext.description = description.trim().slice(0, 240);
      if (matches !== undefined) ext.matches = normalizeMatches(matches);
      if (typeof css === 'string') ext.css = css.slice(0, MAX_CODE_BYTES);
      if (typeof js === 'string') ext.js = js.slice(0, MAX_CODE_BYTES);
      if (typeof enabled === 'boolean') ext.enabled = enabled;
      ext.updatedAt = Date.now();
      notify();
      return { ok: true, extension: publicView(ext) };
    }
    if (typeof enabled === 'boolean') ext.enabled = enabled;
    ext.updatedAt = Date.now();
    notify();
    return { ok: true, extension: publicView(ext) };
  }

  function toggle(id, enabled) {
    const ext = items.get(String(id ?? ''));
    if (!ext) return { error: 'Extension not found.' };
    ext.enabled = typeof enabled === 'boolean' ? enabled : !ext.enabled;
    ext.updatedAt = Date.now();
    notify();
    return { ok: true, extension: publicView(ext) };
  }

  function remove(id) {
    const key = String(id ?? '');
    const ext = items.get(key);
    if (!ext) return { error: 'Extension not found.' };
    if (ext.builtin) return { error: 'Built-in extensions cannot be deleted; disable it instead.' };
    items.delete(key);
    notify();
    return { ok: true, removed: key };
  }

  function registerUnpacked(dirPath) {
    const folder = typeof dirPath === 'string' ? path.resolve(dirPath.trim()) : '';
    if (!folder || !fs.existsSync(folder)) return { error: 'Extension folder not found.' };
    const manifestPath = path.join(folder, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return { error: 'No manifest.json found in that folder.' };
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
    catch { return { error: 'manifest.json is not valid JSON.' }; }
    const existing = [...items.values()].find((e) => e.kind === 'unpacked' && path.resolve(e.path).toLowerCase() === folder.toLowerCase());
    const id = existing ? existing.id : normalizeId(manifest.name || path.basename(folder));
    const entry = {
      id: id === DARK_MODE_ID ? 'ext-' + randomUUID().slice(0, 6) : id,
      kind: 'unpacked',
      builtin: false,
      author: 'unpacked',
      name: String(manifest.name || path.basename(folder)).slice(0, 80),
      description: String(manifest.description || '').slice(0, 240),
      matches: ['*'],
      path: folder,
      version: String(manifest.version || '').slice(0, 32),
      enabled: true,
      updatedAt: Date.now(),
    };
    items.set(entry.id, entry);
    notify();
    return { ok: true, extension: publicView(entry) };
  }

  async function syncSession(ses) {
    if (!ses) return;
    const extApi = ses.extensions ?? ses;
    if (typeof extApi.loadExtension !== 'function') return;
    let map = loadedChrome.get(ses);
    if (!map) loadedChrome.set(ses, map = new Map());
    // Unload removed or disabled unpacked extensions.
    for (const [extId, chromeId] of [...map.entries()]) {
      const entry = items.get(extId);
      if (!entry || entry.kind !== 'unpacked' || !entry.enabled) {
        try { extApi.removeExtension?.(chromeId); } catch { /* already unloaded */ }
        map.delete(extId);
      }
    }
    // Load enabled unpacked extensions.
    for (const entry of items.values()) {
      if (entry.kind !== 'unpacked' || !entry.enabled || map.has(entry.id)) continue;
      if (!fs.existsSync(entry.path)) continue;
      try {
        const loaded = await extApi.loadExtension(entry.path, { allowFileAccess: false });
        if (loaded?.id) map.set(entry.id, loaded.id);
      } catch { /* incompatible manifest or unsupported Chrome API */ }
    }
  }

  async function applyToPage(page, { forceScripts = false, reset = false } = {}) {
    if (!page || page.isDestroyed()) return;
    const url = page.getURL();
    if (!/^https?:\/\//i.test(url)) return;

    let cssMap = insertedCss.get(page);
    if (!cssMap) insertedCss.set(page, cssMap = new Map());
    let scriptMap = ranScripts.get(page);
    if (!scriptMap) ranScripts.set(page, scriptMap = new Map());
    if (reset) {
      cssMap.clear();
      scriptMap.clear();
    }

    const activeIds = new Set();
    for (const ext of items.values()) {
      if (ext.kind !== 'script') continue;
      const shouldRun = ext.enabled && matchesUrl(ext.matches, url);
      if (!shouldRun) {
        const old = cssMap.get(ext.id);
        if (old?.key) {
          cssMap.delete(ext.id);
          await page.removeInsertedCSS(old.key).catch(() => {});
        }
        if (ext.id === DARK_MODE_ID && scriptMap.has(DARK_MODE_ID)) {
          scriptMap.delete(DARK_MODE_ID);
          await page.executeJavaScriptInIsolatedWorld(1002, [{ code: DARK_MODE_CLEANUP_JS }]).catch(() => {});
        } else {
          scriptMap.delete(ext.id);
        }
        continue;
      }
      activeIds.add(ext.id);
      // Re-insert CSS when new or updated.
      const cssSig = `${ext.updatedAt}:${ext.css?.length ?? 0}`;
      const existingCss = cssMap.get(ext.id);
      if (ext.css && (!existingCss || existingCss.sig !== cssSig)) {
        if (existingCss?.key) await page.removeInsertedCSS(existingCss.key).catch(() => {});
        const key = await page.insertCSS(ext.css).catch(() => null);
        if (key) cssMap.set(ext.id, { key, sig: cssSig });
      } else if (!ext.css && existingCss?.key) {
        cssMap.delete(ext.id);
        await page.removeInsertedCSS(existingCss.key).catch(() => {});
      }
      // Run JS once per URL+version (or on forceScripts).
      const jsSig = `${url}|${ext.updatedAt}`;
      if (ext.js && (forceScripts || scriptMap.get(ext.id) !== jsSig)) {
        scriptMap.set(ext.id, jsSig);
        await page.executeJavaScriptInIsolatedWorld(1002, [{ code: ext.js }]).catch(() => {});
      }
    }
    // Remove CSS left behind by deleted extensions.
    for (const [extId, record] of [...cssMap.entries()]) {
      if (!activeIds.has(extId)) {
        cssMap.delete(extId);
        if (record?.key) await page.removeInsertedCSS(record.key).catch(() => {});
      }
    }
  }

  function isDarkMode() {
    return Boolean(items.get(DARK_MODE_ID)?.enabled);
  }

  return {
    DARK_MODE_ID,
    list,
    create,
    update,
    toggle,
    remove,
    registerUnpacked,
    syncSession,
    applyToPage,
    isDarkMode,
  };
}

module.exports = {
  DARK_MODE_ID,
  createBrowserExtensions,
  matchesUrl,
  matchesPattern,
  normalizeMatches,
  normalizeId,
};
