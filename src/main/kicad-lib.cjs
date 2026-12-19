'use strict';
// The official KiCad libraries for PCB Design: footprints (kicad-footprints), schematic symbols (kicad-symbols) and
// 3D models (kicad-packages3D, VRML). Files are fetched on demand and kept on disk, so each part downloads once.
// Footprints and symbols are turned into the JSON that pcb-library.js / pcb-studio.js use.

const fs = require('node:fs/promises');
const path = require('node:path');

const SOURCES = {
  footprints: { tree: 'https://api.github.com/repos/KiCad/kicad-footprints/git/trees/master?recursive=1', raw: 'https://raw.githubusercontent.com/KiCad/kicad-footprints/master/' },
  models: { tree: 'https://api.github.com/repos/KiCad/kicad-packages3D/git/trees/master?recursive=1', raw: 'https://raw.githubusercontent.com/KiCad/kicad-packages3D/master/' },
  step: { api: 'https://gitlab.com/api/v4/projects/kicad%2Flibraries%2Fkicad-packages3D/repository/tree', raw: 'https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/master/' },
  symbols: { api: 'https://gitlab.com/api/v4/projects/kicad%2Flibraries%2Fkicad-symbols/repository/tree', raw: 'https://gitlab.com/kicad/libraries/kicad-symbols/-/raw/master/' },
};
const MAX_AGE = 14 * 24 * 3600 * 1000;
const HEADERS = { 'User-Agent': 'RelayDesktop/1.0 (PCB Design)', Accept: 'application/json' };

function createKicadLibrary(cacheRoot) {
  const dir = (...parts) => path.join(cacheRoot, ...parts);
  const safe = (p) => String(p).replace(/[^\w.+-]/g, '_');
  async function fetchText(url, timeout = 30000) {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`The KiCad library answered HTTP ${res.status}.`);
    return res.text();
  }
  async function cached(kind, key, load, maxAge = Infinity) {
    const file = dir(kind, safe(key));
    try {
      const stat = await fs.stat(file);
      if (Date.now() - stat.mtimeMs < maxAge) return await fs.readFile(file, 'utf8');
    } catch { /* not cached yet */ }
    const text = await load();
    if (text !== null && text !== undefined) { await fs.mkdir(dir(kind), { recursive: true }); await fs.writeFile(file, text); }
    return text;
  }

  // ----- Indexes -----
  const indexes = {};
  async function treeIndex(kind, extension) {
    if (indexes[kind]) return indexes[kind];
    indexes[kind] = (async () => {
      const text = await cached('index', kind + '.json', async () => {
        const data = JSON.parse(await fetchText(SOURCES[kind].tree, 60000));
        return JSON.stringify((data.tree ?? []).map((entry) => entry.path).filter((p) => p.endsWith(extension)));
      }, MAX_AGE);
      return JSON.parse(text ?? '[]');
    })().catch((error) => { delete indexes[kind]; throw error; });
    return indexes[kind];
  }
  async function footprintIndex() {
    const paths = await treeIndex('footprints', '.kicad_mod');
    return paths.map((p) => { const [libDir, file] = p.split('/'); return { lib: libDir.replace(/\.pretty$/, ''), name: file.replace(/\.kicad_mod$/, ''), path: p }; });
  }
  const symbolLibs = { list: null, dirs: new Map() };
  async function symbolLibraries() {
    symbolLibs.list ??= (async () => JSON.parse(await cached('index', 'symbol-libs.json', async () => {
      const names = [];
      for (let page = 1; page <= 6; page++) {
        const data = JSON.parse(await fetchText(`${SOURCES.symbols.api}?per_page=100&page=${page}`));
        if (!Array.isArray(data) || !data.length) break;
        names.push(...data.filter((e) => e.type === 'tree' && e.name.endsWith('.kicad_symdir')).map((e) => e.name.replace(/\.kicad_symdir$/, '')));
        if (data.length < 100) break;
      }
      return JSON.stringify(names);
    }, MAX_AGE) ?? '[]'))().catch((error) => { symbolLibs.list = null; throw error; });
    return symbolLibs.list;
  }
  async function symbolsIn(lib) {
    if (!symbolLibs.dirs.has(lib)) {
      symbolLibs.dirs.set(lib, (async () => JSON.parse(await cached('index', 'symbols-' + lib + '.json', async () => {
        const names = [];
        for (let page = 1; page <= 20; page++) {
          const data = JSON.parse(await fetchText(`${SOURCES.symbols.api}?path=${encodeURIComponent(lib + '.kicad_symdir')}&per_page=100&page=${page}`));
          if (!Array.isArray(data) || !data.length) break;
          names.push(...data.filter((e) => e.name.endsWith('.kicad_sym')).map((e) => e.name.replace(/\.kicad_sym$/, '')));
          if (data.length < 100) break;
        }
        return JSON.stringify(names);
      }, MAX_AGE) ?? '[]'))().catch((error) => { symbolLibs.dirs.delete(lib); throw error; }));
    }
    return symbolLibs.dirs.get(lib);
  }

  // ----- Search: every word of the query in the name (and the library), shortest names first -----
  const words = (q) => String(q).toLowerCase().replace(/[^a-z0-9.+-]+/g, ' ').trim().split(' ').filter(Boolean);
  async function searchFootprints(query, limit = 30) {
    const want = words(query);
    if (!want.length) return [];
    const all = await footprintIndex();
    const hits = all.filter((e) => { const hay = (e.lib + ' ' + e.name).toLowerCase().replace(/_/g, ' '); return want.every((w) => hay.includes(w) || hay.replace(/ /g, '').includes(w)); });
    hits.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
    return hits.slice(0, limit).map((e) => e.lib + ':' + e.name);
  }
  async function searchSymbols(query, limit = 30) {
    const want = words(query);
    if (!want.length) return [];
    const libs = await symbolLibraries();
    // The libraries whose name fits the query are searched first (a full search would ask for all of them).
    const scored = libs.map((lib) => [lib, want.filter((w) => lib.toLowerCase().includes(w)).length]).sort((a, b) => b[1] - a[1]);
    const order = [...scored.filter(([, s]) => s > 0).map(([l]) => l), 'Device', 'Connector', 'Connector_Generic', 'MCU_Microchip_ATmega', 'MCU_ST_STM32F1', 'RF_Module', 'Regulator_Linear', 'Regulator_Switching', 'Interface_USB', 'Sensor', 'Power_Protection', 'Transistor_FET', 'Diode', 'LED', 'Switch', 'Timer', 'Amplifier_Operational', 'Memory_Flash', 'Display_Character'].filter((l, i, a) => libs.includes(l) && a.indexOf(l) === i).slice(0, 10);
    const out = [];
    for (const lib of order) {
      let names = [];
      try { names = await symbolsIn(lib); } catch { continue; }
      for (const name of names) if (want.every((w) => (lib + ' ' + name).toLowerCase().includes(w))) out.push(lib + ':' + name);
      if (out.length >= limit) break;
    }
    return out.slice(0, limit);
  }

  // ----- S-expressions -----
  function parseSexpr(text) {
    let i = 0;
    const n = text.length;
    function value() {
      while (i < n && /\s/.test(text[i])) i++;
      if (text[i] === '(') {
        i++;
        const list = [];
        for (;;) {
          while (i < n && /\s/.test(text[i])) i++;
          if (i >= n) return list;
          if (text[i] === ')') { i++; return list; }
          list.push(value());
        }
      }
      if (text[i] === '"') {
        let s = '';
        i++;
        while (i < n && text[i] !== '"') { if (text[i] === '\\' && i + 1 < n) { i++; s += text[i] === 'n' ? '\n' : text[i]; } else s += text[i]; i++; }
        i++;
        return { s };
      }
      const start = i;
      while (i < n && !/[\s()]/.test(text[i])) i++;
      return text.slice(start, i);
    }
    return value();
  }
  const str = (v) => (v && typeof v === 'object' && 's' in v ? v.s : v);
  const kids = (node, tag) => (Array.isArray(node) ? node.filter((c) => Array.isArray(c) && c[0] === tag) : []);
  const kid = (node, tag) => kids(node, tag)[0];
  const num = (v) => +str(v) || 0;
  const xy = (node, tag) => { const k = kid(node, tag); return k ? [num(k[1]), num(k[2])] : null; };

  // A .kicad_mod becomes { name, lib, pads, silk, courtyard, body, model }.
  function footprintFromKicad(text, lib) {
    const root = parseSexpr(text);
    const name = str(root[1]);
    const pads = [];
    for (const p of kids(root, 'pad')) {
      const [, number, kind, shape] = p;
      const at = kid(p, 'at') ?? [];
      const size = kid(p, 'size') ?? [];
      let w = num(size[1]), h = num(size[2]);
      let rot = num(at[3]);
      if (Math.abs(((rot % 180) + 180) % 180 - 90) < 0.01) { [w, h] = [h, w]; rot = 0; }
      else if (Math.abs(rot % 180) < 0.01) rot = 0;
      const drillNode = kid(p, 'drill');
      const drill = drillNode ? (str(drillNode[1]) === 'oval' ? Math.min(num(drillNode[2]), num(drillNode[3] ?? drillNode[2])) : num(drillNode[1])) : undefined;
      const layers = (kid(p, 'layers') ?? []).slice(1).map(str);
      const type = kind === 'thru_hole' ? 'thru' : kind === 'np_thru_hole' ? 'npth' : 'smd';
      const padShape = ['rect', 'roundrect', 'circle', 'oval'].includes(shape) ? shape : 'rect';
      pads.push({ num: str(number) ?? '', x: num(at[1]), y: num(at[2]), w, h, shape: padShape, type, ...(drill && { drill }), ...(rot && { rot }), ...(type === 'smd' && layers.some((l) => l.startsWith('B.')) && !layers.some((l) => l.startsWith('F.')) && { bottom: true }) });
    }
    const silk = [], court = [], fab = [];
    const layerOf = (g) => str(kid(g, 'layer')?.[1]);
    const add = (layer, segs) => { const list = /SilkS|Silkscreen/.test(layer) && layer.startsWith('F.') ? silk : /CrtYd|Courtyard/.test(layer) && layer.startsWith('F.') ? court : /Fab/.test(layer) && layer.startsWith('F.') ? fab : null; if (list) list.push(...segs); };
    for (const g of kids(root, 'fp_line')) { const a = xy(g, 'start'), b = xy(g, 'end'); if (a && b) add(layerOf(g), [[...a, ...b]]); }
    for (const g of kids(root, 'fp_rect')) { const a = xy(g, 'start'), b = xy(g, 'end'); if (a && b) add(layerOf(g), [[a[0], a[1], b[0], a[1]], [b[0], a[1], b[0], b[1]], [b[0], b[1], a[0], b[1]], [a[0], b[1], a[0], a[1]]]); }
    for (const g of kids(root, 'fp_poly')) { const pts = (kid(g, 'pts') ?? []).filter((c) => Array.isArray(c) && c[0] === 'xy').map((c) => [num(c[1]), num(c[2])]); add(layerOf(g), pts.map((p, i) => [...p, ...pts[(i + 1) % pts.length]])); }
    for (const g of kids(root, 'fp_circle')) { const c = xy(g, 'center'), e = xy(g, 'end'); if (!c || !e) continue; const r = Math.hypot(e[0] - c[0], e[1] - c[1]); const seg = []; for (let k = 0; k < 24; k++) { const a1 = (k / 24) * Math.PI * 2, a2 = ((k + 1) / 24) * Math.PI * 2; seg.push([c[0] + r * Math.cos(a1), c[1] + r * Math.sin(a1), c[0] + r * Math.cos(a2), c[1] + r * Math.sin(a2)]); } add(layerOf(g), seg); }
    for (const g of kids(root, 'fp_arc')) {
      const s = xy(g, 'start'), m = xy(g, 'mid'), e = xy(g, 'end');
      if (!s || !e) continue;
      if (!m) { add(layerOf(g), [[...s, ...e]]); continue; }
      // The circle through three points, then short segments along the arc.
      const ax = s[0], ay = s[1], bx = m[0], by = m[1], cx = e[0], cy = e[1];
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-9) { add(layerOf(g), [[...s, ...e]]); continue; }
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
      const r = Math.hypot(ax - ux, ay - uy);
      let a0 = Math.atan2(ay - uy, ax - ux), a1 = Math.atan2(by - uy, bx - ux), a2 = Math.atan2(cy - uy, cx - ux);
      const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const ccw = norm(a1 - a0) < norm(a2 - a0);
      const sweep = ccw ? norm(a2 - a0) : -norm(a0 - a2);
      const seg = [];
      for (let k = 0; k < 12; k++) { const t1 = a0 + (sweep * k) / 12, t2 = a0 + (sweep * (k + 1)) / 12; seg.push([ux + r * Math.cos(t1), uy + r * Math.sin(t1), ux + r * Math.cos(t2), uy + r * Math.sin(t2)]); }
      add(layerOf(g), seg);
    }
    const bbox = (segs) => { if (!segs.length) return null; const xs = segs.flatMap((s) => [s[0], s[2]]), ys = segs.flatMap((s) => [s[1], s[3]]); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }; };
    const c = bbox(court), f = bbox(fab) ?? c ?? { x: 0, y: 0, w: 2, h: 2 };
    const modelNode = kid(root, 'model');
    const model = modelNode ? {
      path: String(str(modelNode[1])).replace(/^\$\{[^}]+\}\//, ''),
      offset: (kid(kid(modelNode, 'offset'), 'xyz') ?? []).slice(1).map(num),
      scale: (kid(kid(modelNode, 'scale'), 'xyz') ?? []).slice(1).map(num),
      rotate: (kid(kid(modelNode, 'rotate'), 'xyz') ?? []).slice(1).map(num),
    } : null;
    const descr = str(kid(root, 'descr')?.[1]) ?? str(kids(root, 'property').find((p) => str(p[1]) === 'Description')?.[2]) ?? '';
    return {
      name, lib, pads, silk: silk.map((s) => s.map((v) => Math.round(v * 1e4) / 1e4)),
      courtyard: c ? { x: c.x, y: c.y, w: c.w, h: c.h } : undefined,
      body: { w: f.w, h: f.h, x: f.x, y: f.y, height: bodyHeight(lib, name), kind: bodyKind(lib, name) },
      model, description: descr, source: 'kicad',
    };
  }
  function bodyKind(lib, name) {
    if (/^Resistor_SMD/.test(lib)) return 'res-chip';
    if (/^Capacitor_SMD/.test(lib)) return /^CP_Elec/.test(name) ? 'elec-smd' : 'cap-chip';
    if (/^Inductor_SMD/.test(lib)) return /^L_\d{4}/.test(name) ? 'ind-chip' : 'inductor';
    if (/^LED_SMD/.test(lib)) return 'led-chip';
    if (/^Diode_SMD/.test(lib)) return 'diode';
    if (/^Package_TO_SOT_SMD/.test(lib)) return /SOT-223|TO-252|TO-263|SOT-89/.test(name) ? 'sot223' : 'sot';
    if (/^Package_(SO|SON)\b/.test(lib) || /^Package_SO$/.test(lib)) return 'ic-gull';
    if (/^Package_DFN_QFN/.test(lib)) return 'qfn';
    if (/^Package_QFP/.test(lib)) return 'ic-quad';
    if (/^Package_DIP/.test(lib)) return 'dip';
    if (/PinHeader/.test(lib)) return 'header';
    if (/PinSocket/.test(lib)) return 'socket';
    if (/JST/.test(lib)) return 'jst';
    if (/USB/.test(lib)) return /Micro/.test(name) ? 'usb-micro' : 'usb-c';
    if (/^Crystal/.test(lib)) return /HC49/.test(name) ? 'hc49' : 'crystal-smd';
    if (/^Button_Switch/.test(lib)) return 'button';
    if (/^RF_Module|Module/.test(lib)) return 'module';
    if (/MountingHole|TestPoint|Fiducial/.test(lib)) return 'none';
    if (/TerminalBlock/.test(lib)) return 'terminal';
    return 'box';
  }
  function bodyHeight(lib, name) {
    const m = /_H([\d.]+)mm/.exec(name);
    if (m) return +m[1];
    if (/Resistor_SMD|Capacitor_SMD|LED_SMD|Inductor_SMD/.test(lib)) return 0.5;
    if (/DFN_QFN/.test(lib)) return 0.9;
    if (/PinHeader/.test(lib)) return 2.5;
    if (/USB/.test(lib)) return 3.2;
    if (/RF_Module/.test(lib)) return 3.1;
    return 1.6;
  }

  // A symbol becomes { name, lib, pins: [{ num, name, type, x, y, angle, length, unit, hidden }], shapes: [...], units }.
  function symbolFromKicad(text, wanted) {
    const root = parseSexpr(text);
    const symbols = kids(root, 'symbol');
    const top = symbols.find((s) => str(s[1]) === wanted) ?? symbols[0];
    if (!top) return null;
    const extendsName = str(kid(top, 'extends')?.[1]);
    const prop = (name) => str(kids(top, 'property').find((p) => str(p[1]) === name)?.[2]) ?? '';
    const pins = [], shapes = [];
    let units = 1;
    for (const part of kids(top, 'symbol')) {
      const m = /_(\d+)_(\d+)$/.exec(str(part[1]));
      const unit = m ? +m[1] : 0, style = m ? +m[2] : 1;
      if (style > 1) continue;
      units = Math.max(units, unit);
      for (const pin of kids(part, 'pin')) {
        const at = kid(pin, 'at') ?? [];
        pins.push({ type: pin[1], num: str(kid(pin, 'number')?.[1]) ?? '', name: str(kid(pin, 'name')?.[1]) ?? '', x: num(at[1]), y: num(at[2]), angle: num(at[3]), length: num(kid(pin, 'length')?.[1]) || 2.54, unit, hidden: pin.includes('hide') || Boolean(kid(pin, 'hide')) });
      }
      for (const g of part.slice(2)) {
        if (!Array.isArray(g)) continue;
        const fill = str(kid(kid(g, 'fill'), 'type')?.[1]) ?? 'none';
        if (g[0] === 'rectangle') shapes.push({ unit, kind: 'rect', a: xy(g, 'start'), b: xy(g, 'end'), fill });
        else if (g[0] === 'polyline') shapes.push({ unit, kind: 'poly', pts: (kid(g, 'pts') ?? []).filter((c) => Array.isArray(c) && c[0] === 'xy').map((c) => [num(c[1]), num(c[2])]), fill });
        else if (g[0] === 'circle') shapes.push({ unit, kind: 'circle', c: xy(g, 'center'), r: num(kid(g, 'radius')?.[1]), fill });
        else if (g[0] === 'arc') shapes.push({ unit, kind: 'arc', a: xy(g, 'start'), m: xy(g, 'mid'), b: xy(g, 'end') });
        else if (g[0] === 'text') { const at = kid(g, 'at') ?? []; shapes.push({ unit, kind: 'text', text: str(g[1]), at: [num(at[1]), num(at[2])] }); }
      }
    }
    return { name: str(top[1]), extends: extendsName, pins, shapes, units, value: prop('Value'), footprint: prop('Footprint'), datasheet: prop('Datasheet'), description: prop('Description'), source: 'kicad' };
  }

  // ----- Public -----
  async function footprint(ref) {
    const raw = String(ref ?? '').trim();
    if (!raw) return null;
    let [lib, name] = raw.includes(':') ? raw.split(':') : [null, raw];
    const all = await footprintIndex();
    let entry = lib ? all.find((e) => e.lib === lib && e.name === name) : null;
    entry ??= all.find((e) => e.name === name) ?? all.find((e) => e.name.toLowerCase() === name.toLowerCase());
    if (!entry) return null;
    const text = await cached('footprints', entry.path, () => fetchText(SOURCES.footprints.raw + entry.path.split('/').map(encodeURIComponent).join('/')));
    return text ? footprintFromKicad(text, entry.lib) : null;
  }
  // The STEP models of one folder of the current library (GitLab): newer parts only have STEP, no VRML.
  const stepFolders = new Map();
  function stepList(folder) {
    if (!stepFolders.has(folder)) {
      stepFolders.set(folder, (async () => JSON.parse(await cached('index', 'step-' + folder + '.json', async () => {
        const names = [];
        for (let page = 1; page <= 40; page++) {
          const data = JSON.parse(await fetchText(`${SOURCES.step.api}?path=${encodeURIComponent(folder)}&per_page=100&page=${page}`));
          if (!Array.isArray(data) || !data.length) break;
          names.push(...data.filter((e) => /\.(step|stp)$/i.test(e.name)).map((e) => folder + '/' + e.name));
          if (data.length < 100) break;
        }
        return JSON.stringify(names);
      }, MAX_AGE) ?? '[]'))().catch((error) => { stepFolders.delete(folder); throw error; }));
    }
    return stepFolders.get(folder);
  }
  async function fetchBytes(url, timeout = 90000) {
    const res = await fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'] }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`The KiCad library answered HTTP ${res.status}.`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 40 * 1024 * 1024) throw new Error('This 3D model is too large.');
    return bytes;
  }
  function stepToMesh(bytes) {
    const { Worker } = require('node:worker_threads');
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'step-mesh-worker.cjs'), { workerData: bytes });
      const timer = setTimeout(() => { void worker.terminate(); reject(new Error('Reading the STEP model took too long.')); }, 120000);
      worker.once('message', (message) => { clearTimeout(timer); void worker.terminate(); message?.mesh ? resolve(message.mesh) : reject(new Error(message?.error ?? 'STEP conversion failed.')); });
      worker.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
  }
  // The closest model in a list: the exact name, else names cut at "_" or "-" (SOT-223-3_TabPin2 -> SOT-223), the
  // one sharing most words with the wanted name first, then the shortest.
  function closest(paths, folder, base, ext) {
    const candidates = paths.filter((p) => p.startsWith(folder + '/')).map((p) => [p, p.slice(folder.length + 1).replace(ext, '')]);
    const words = new Set(base.toLowerCase().split(/[_-]/));
    // Most parts named without a direction lie flat; a USB-C receptacle without a pin count is the full 16-pin one.
    if (!words.has('vertical')) words.add('horizontal');
    if (/^USB_C_Receptacle/i.test(base) && !/_\d+P(_|$)/i.test(base)) words.add('16p').add('topmnt');
    const shared = (name) => name.toLowerCase().split(/[_-]/).filter((w) => words.has(w)).length;
    const cuts = [base, ...[...base.matchAll(/[_-]/g)].map((m) => base.slice(0, m.index)).reverse()].filter((c) => c.length > 3);
    for (const [depth, cut] of cuts.entries()) {
      const exact = candidates.find(([, b]) => b === cut);
      if (exact) return { path: exact[0], depth };
      const near = candidates.filter(([, b]) => b.startsWith(cut + '_') || b.startsWith(cut + '-')).sort((x, y) => shared(y[1]) - shared(x[1]) || x[1].length - y[1].length)[0];
      if (near) return { path: near[0], depth };
    }
    return null;
  }
  async function model(modelPath) {
    if (!modelPath) return null;
    const wanted = String(modelPath).replace(/\.(wrl|step|stp)$/i, '');
    const [folder, file] = wanted.split('/');
    const base = file ?? '';
    const wrlPaths = await treeIndex('models', '.wrl').catch(() => []);
    const stepPaths = folder ? await stepList(folder).catch(() => []) : [];
    const wrl = closest(wrlPaths, folder, base, /\.wrl$/);
    const step = closest(stepPaths, folder, base, /\.(step|stp)$/i);
    // The nearer match wins; on a tie the VRML (smaller, already in colour).
    if (wrl && (!step || wrl.depth <= step.depth)) {
      const text = await cached('models', wrl.path, () => fetchText(SOURCES.models.raw + wrl.path.split('/').map(encodeURIComponent).join('/'), 60000));
      if (text) return { path: wrl.path, text };
    }
    if (!step) return null;
    // Converted once and kept on disk, so the part is ready the next time on any board.
    const json = await cached('models', step.path + '.mesh.json', async () => {
      const bytes = await fetchBytes(SOURCES.step.raw + step.path.split('/').map(encodeURIComponent).join('/'));
      return bytes ? JSON.stringify(await stepToMesh(bytes)) : null;
    });
    return json ? { path: step.path, mesh: JSON.parse(json), units: 'mm' } : null;
  }
  async function symbol(ref) {
    const raw = String(ref ?? '').trim();
    if (!raw.includes(':')) return null;
    const [lib, name] = raw.split(':');
    const load = async (n) => cached('symbols', lib + '/' + n, () => fetchText(SOURCES.symbols.raw + encodeURIComponent(lib + '.kicad_symdir') + '/' + encodeURIComponent(n) + '.kicad_sym'));
    let text = await load(name);
    if (!text) {
      const names = await symbolsIn(lib).catch(() => []);
      const close = names.find((n) => n.toLowerCase() === name.toLowerCase()) ?? names.find((n) => n.toLowerCase().startsWith(name.toLowerCase()));
      if (!close) return null;
      text = await load(close);
    }
    if (!text) return null;
    let result = symbolFromKicad(text, name);
    // A derived symbol takes the drawing and pins of its parent.
    for (let depth = 0; result?.extends && !result.pins.length && depth < 3; depth++) {
      const parentText = await load(result.extends);
      const parent = parentText ? symbolFromKicad(parentText, result.extends) : null;
      if (!parent) break;
      result = { ...parent, name: result.name, value: result.value || parent.value, footprint: result.footprint || parent.footprint, description: result.description || parent.description, extends: parent.extends };
    }
    return result ? { ...result, lib, ref: lib + ':' + result.name } : null;
  }
  // A short text about parts for the AI: matches, pads and pins.
  async function describe({ search = [], footprints = [], symbols = [] } = {}) {
    const lines = [];
    for (const q of search.slice(0, 6)) {
      const [fps, syms] = await Promise.all([searchFootprints(q, 12).catch(() => []), searchSymbols(q, 8).catch(() => [])]);
      lines.push(`SEARCH "${q}": footprints: ${fps.join(', ') || 'none'}; symbols: ${syms.join(', ') || 'none'}`);
    }
    for (const ref of footprints.slice(0, 10)) {
      const fp = await footprint(ref).catch(() => null);
      if (!fp) { lines.push(`FOOTPRINT ${ref}: not in the KiCad library (define it yourself in "footprints").`); continue; }
      const pads = fp.pads.map((p) => `${p.num || '(mech)'}@(${p.x.toFixed(2)},${p.y.toFixed(2)}) ${p.type}${p.drill ? ' d' + p.drill : ''} ${p.w}x${p.h}`);
      lines.push(`FOOTPRINT ${fp.lib}:${fp.name} (${fp.description || 'no description'}), courtyard ${fp.courtyard ? fp.courtyard.w.toFixed(2) + 'x' + fp.courtyard.h.toFixed(2) + ' mm' : '?'}, ${fp.pads.length} pads: ${pads.join('; ').slice(0, 3000)}`);
    }
    for (const ref of symbols.slice(0, 10)) {
      const sym = await symbol(ref).catch(() => null);
      if (!sym) { lines.push(`SYMBOL ${ref}: not found.`); continue; }
      lines.push(`SYMBOL ${sym.ref} (${sym.description || ''}; footprint ${sym.footprint || 'any'}): pins ${sym.pins.map((p) => `${p.num} ${p.name} (${p.type})`).join(', ').slice(0, 2500)}`);
    }
    return lines.join('\n');
  }
  return { footprint, model, symbol, searchFootprints, searchSymbols, describe, footprintFromKicad, symbolFromKicad };
}

module.exports = { createKicadLibrary };
