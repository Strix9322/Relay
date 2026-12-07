// Remembers each browser page's exact position (scroll coordinates, visible text anchor,
// inner scrollable containers, and zoom level) across tab switches and app restarts.
const fs = require('node:fs');
const path = require('node:path');

const MAX_ENTRIES = 300;

function normalizeStateUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    return u.origin + u.pathname + u.search + u.hash;
  } catch {
    return '';
  }
}

function sanitizeState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const scrollX = Number.isFinite(Number(raw.scrollX)) ? Math.max(0, Math.round(Number(raw.scrollX))) : 0;
  const scrollY = Number.isFinite(Number(raw.scrollY)) ? Math.max(0, Math.round(Number(raw.scrollY))) : 0;
  const scrollRatio = Number.isFinite(Number(raw.scrollRatio)) ? Math.min(1, Math.max(0, Number(raw.scrollRatio))) : 0;
  const zoomLevel = Number.isFinite(Number(raw.zoomLevel)) ? Math.min(5, Math.max(-3, Number(raw.zoomLevel))) : 0;
  const anchor = raw.anchor && typeof raw.anchor === 'object' && typeof raw.anchor.text === 'string' && raw.anchor.text.trim()
    ? {
        tag: String(raw.anchor.tag ?? '').toLowerCase().slice(0, 20),
        text: raw.anchor.text.trim().slice(0, 120),
        top: Number.isFinite(Number(raw.anchor.top)) ? Math.round(Number(raw.anchor.top)) : 0,
      }
    : null;
  const containers = Array.isArray(raw.containers)
    ? raw.containers.slice(0, 4).filter((c) => c && typeof c === 'object' && (Number(c.scrollTop) > 0 || Number(c.scrollLeft) > 0)).map((c) => ({
        id: typeof c.id === 'string' ? c.id.slice(0, 80) : '',
        tag: typeof c.tag === 'string' ? c.tag.toLowerCase().slice(0, 20) : '',
        cls: typeof c.cls === 'string' ? c.cls.slice(0, 120) : '',
        idx: Number.isSafeInteger(c.idx) && c.idx >= 0 ? c.idx : 0,
        scrollTop: Math.max(0, Math.round(Number(c.scrollTop) || 0)),
        scrollLeft: Math.max(0, Math.round(Number(c.scrollLeft) || 0)),
      }))
    : [];
  const hasPosition = scrollX > 0 || scrollY > 0 || Math.abs(zoomLevel) > 0.001 || containers.length > 0;
  if (!hasPosition && !anchor) return null;
  return { scrollX, scrollY, scrollRatio, zoomLevel, ...(anchor ? { anchor } : {}), ...(containers.length ? { containers } : {}), updatedAt: Date.now() };
}

function samePosition(a, b) {
  if (!a || !b) return false;
  if (a.scrollX !== b.scrollX || a.scrollY !== b.scrollY) return false;
  if (Math.abs((a.zoomLevel ?? 0) - (b.zoomLevel ?? 0)) > 0.001) return false;
  if ((a.anchor?.text ?? '') !== (b.anchor?.text ?? '') || (a.anchor?.top ?? 0) !== (b.anchor?.top ?? 0)) return false;
  const ac = a.containers ?? [];
  const bc = b.containers ?? [];
  if (ac.length !== bc.length) return false;
  for (let i = 0; i < ac.length; i++) {
    if (ac[i].scrollTop !== bc[i].scrollTop || ac[i].scrollLeft !== bc[i].scrollLeft) return false;
  }
  return true;
}

// Runs inside isolated world 1001 of a WebContentsView to snapshot exact scroll position,
// a visible heading/paragraph anchor (resilient to dynamic ad/layout shifts), and scrolled containers.
function buildCaptureScript() {
  return `(() => {
    const doc = document.documentElement;
    const body = document.body;
    const scrollX = Math.max(0, Math.round(window.scrollX || doc?.scrollLeft || body?.scrollLeft || 0));
    const scrollY = Math.max(0, Math.round(window.scrollY || doc?.scrollTop || body?.scrollTop || 0));
    const maxY = Math.max(0, (doc?.scrollHeight || body?.scrollHeight || 0) - window.innerHeight);
    const scrollRatio = maxY > 0 ? Math.min(1, Math.max(0, scrollY / maxY)) : 0;
    let anchor = null;
    if (scrollY > 20) {
      const limitY = Math.max(220, window.innerHeight * 0.45);
      const candidates = document.querySelectorAll('h1, h2, h3, h4, p, li, blockquote, dt');
      const maxCandidates = Math.min(candidates.length, 300);
      for (let i = 0; i < maxCandidates; i++) {
        const el = candidates[i];
        const rect = el.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 12) continue;
        if (rect.top < -8 || rect.top > limitY) continue;
        const text = (el.innerText || '').replace(/\\s+/g, ' ').trim();
        if (text.length < 16) continue;
        anchor = { tag: el.tagName.toLowerCase(), text: text.slice(0, 120), top: Math.round(rect.top) };
        break;
      }
    }
    const containers = [];
    const seen = new Set();
    const divs = document.querySelectorAll('main, article, section, div');
    const maxDivs = Math.min(divs.length, 1500);
    for (let i = 0; i < maxDivs; i++) {
      const el = divs[i];
      if (el.scrollTop <= 10 && el.scrollLeft <= 10) continue;
      if (el.scrollHeight <= el.clientHeight + 20 && el.scrollWidth <= el.clientWidth + 20) continue;
      const st = getComputedStyle(el);
      if (!/(auto|scroll|overlay)/.test(st.overflowY + ' ' + st.overflowX)) continue;
      if (el.clientHeight < 120 || el.clientWidth < 120) continue;
      const key = el.id || (el.tagName + '|' + (typeof el.className === 'string' ? el.className.trim().slice(0, 80) : ''));
      if (seen.has(key)) continue;
      seen.add(key);
      const idx = el.id ? 0 : Array.from(document.querySelectorAll(el.tagName)).indexOf(el);
      containers.push({
        id: el.id ? el.id.slice(0, 80) : '',
        tag: el.tagName.toLowerCase(),
        cls: typeof el.className === 'string' ? el.className.trim().slice(0, 120) : '',
        idx: Math.max(0, idx),
        scrollTop: Math.round(el.scrollTop),
        scrollLeft: Math.round(el.scrollLeft),
      });
      if (containers.length >= 4) break;
    }
    return { scrollX, scrollY, scrollRatio, anchor, containers };
  })()`;
}

// Runs inside isolated world 1001 to restore exact scroll position and stabilize against late-loading
// ads/images while cancelling immediately if the user interacts with the page.
function buildRestoreScript(saved, { stabilize = false } = {}) {
  const payload = JSON.stringify({
    scrollX: saved.scrollX ?? 0,
    scrollY: saved.scrollY ?? 0,
    scrollRatio: saved.scrollRatio ?? 0,
    anchor: saved.anchor ?? null,
    containers: saved.containers ?? [],
    stabilize: Boolean(stabilize),
  });
  return `((state) => {
    try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch {}
    if (window.__relayRestoreCancel) { try { window.__relayRestoreCancel(); } catch {} }
    let cancelled = false;
    const timers = [];
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      for (const id of timers) clearTimeout(id);
      timers.length = 0;
      for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        window.removeEventListener(ev, cancel, true);
      }
    };
    window.__relayRestoreCancel = cancel;
    for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(ev, cancel, { capture: true, passive: true });
    }
    const restoreContainers = () => {
      for (const c of state.containers || []) {
        let target = c.id ? document.getElementById(c.id) : null;
        if (!target && c.tag) {
          const nodes = document.querySelectorAll(c.tag);
          if (c.cls) {
            target = Array.from(nodes).find((n) => typeof n.className === 'string' && n.className.trim().slice(0, 120) === c.cls && (n.scrollHeight > n.clientHeight + 20 || n.scrollWidth > n.clientWidth + 20));
          }
          if (!target && nodes[c.idx]) target = nodes[c.idx];
        }
        if (target) {
          if (c.scrollTop > 0) target.scrollTop = c.scrollTop;
          if (c.scrollLeft > 0) target.scrollLeft = c.scrollLeft;
        }
      }
    };
    const alignAnchor = () => {
      if (!state.anchor?.text) return false;
      const needle = state.anchor.text.slice(0, 64);
      const selector = state.anchor.tag && /^[a-z0-9]+$/.test(state.anchor.tag) ? state.anchor.tag : 'h1, h2, h3, h4, p, li, blockquote, dt';
      const nodes = document.querySelectorAll(selector);
      for (const el of nodes) {
        const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
        if (!txt || !txt.startsWith(needle)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 8) continue;
        const drift = rect.top - (state.anchor.top ?? 0);
        if (Math.abs(drift) > 32) {
          window.scrollBy({ left: 0, top: drift, behavior: 'instant' });
        }
        return true;
      }
      return false;
    };
    const apply = (useAnchor) => {
      if (cancelled) return;
      const maxY = Math.max(0, (document.documentElement?.scrollHeight || document.body?.scrollHeight || 0) - window.innerHeight);
      const targetY = state.scrollY > 0 ? Math.min(state.scrollY, maxY || state.scrollY) : 0;
      if (state.scrollX > 0 || targetY > 0) {
        window.scrollTo({ left: state.scrollX, top: targetY, behavior: 'instant' });
      }
      restoreContainers();
      if (useAnchor && state.scrollY > 20) alignAnchor();
    };
    apply(true);
    if (state.stabilize) {
      for (const ms of [250, 700, 1400]) {
        timers.push(setTimeout(() => apply(true), ms));
      }
      timers.push(setTimeout(cancel, 1600));
    }
    return true;
  })(${payload})`;
}

function createPageStateStore(filePath) {
  let entries = new Map(); // key -> sanitized state
  let writeTimer = null;
  let dirty = false;

  function load() {
    if (!filePath) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        for (const [key, value] of Object.entries(parsed)) {
          const clean = sanitizeState(value);
          if (clean) entries.set(key, { ...clean, updatedAt: Number(value?.updatedAt) || clean.updatedAt });
        }
      }
    } catch { /* no saved state yet */ }
  }
  load();

  function trim() {
    if (entries.size <= MAX_ENTRIES) return;
    const sorted = [...entries.entries()].sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
    entries = new Map(sorted.slice(0, MAX_ENTRIES));
  }

  function flushSync() {
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
    if (!dirty || !filePath) return;
    dirty = false;
    trim();
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = filePath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries)), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch { /* ignore write errors */ }
  }

  function scheduleWrite() {
    dirty = true;
    if (!filePath || writeTimer) return;
    writeTimer = setTimeout(() => {
      writeTimer = null;
      flushSync();
    }, 1200);
    writeTimer.unref?.();
  }

  function set(url, rawState, sessionKey = '') {
    const norm = normalizeStateUrl(url);
    if (!norm) return null;
    const clean = sanitizeState(rawState);
    const scopedKey = sessionKey ? sessionKey + '|' + norm : '';
    if (!clean) {
      // User scrolled back to top at 100% zoom: clear saved position so reload starts at top.
      let removed = false;
      if (scopedKey && entries.delete(scopedKey)) removed = true;
      if (entries.delete(norm)) removed = true;
      if (removed) scheduleWrite();
      return null;
    }
    const prev = (scopedKey && entries.get(scopedKey)) || entries.get(norm);
    const changed = !samePosition(prev, clean);
    if (scopedKey) entries.set(scopedKey, clean);
    entries.set(norm, clean);
    if (changed) scheduleWrite();
    return clean;
  }

  function get(url, sessionKey = '') {
    const norm = normalizeStateUrl(url);
    if (!norm) return null;
    if (sessionKey) {
      const exact = entries.get(sessionKey + '|' + norm);
      if (exact) return exact;
    }
    return entries.get(norm) ?? null;
  }

  return { get, set, flushSync, normalizeStateUrl };
}

module.exports = { createPageStateStore, normalizeStateUrl, sanitizeState, buildCaptureScript, buildRestoreScript };
