'use strict';
// PCB Design: the engine without any user interface. Where every pad is, what is connected (ratsnest), the design rule
// check (DRC) and electrical check (ERC), a grid autorouter, and the files a factory needs: Gerber X2 (RS-274X),
// Excellon drill, BOM, pick-and-place, and a KiCad .kicad_pcb board. Millimetres, Y down (as KiCad), board from (0, 0).

(function (root) {
  const lib = typeof module === 'object' && module.exports ? require('./pcb-library.js') : root.relayPcbLib;
  const COPPER = { 2: ['F.Cu', 'B.Cu'], 4: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], 6: ['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu'] };
  const copperLayers = (project) => COPPER[project?.board?.layers] ?? COPPER[2];
  const DEFAULT_RULES = { clearance: 0.2, trackWidth: 0.25, minTrack: 0.15, viaDiameter: 0.6, viaDrill: 0.3, minDrill: 0.2, minAnnular: 0.13, edgeClearance: 0.3, holeClearance: 0.25, zoneClearance: 0.3, maskExpansion: 0.05 };
  const rulesOf = (project) => ({ ...DEFAULT_RULES, ...(project?.rules ?? {}) });

  // ----- Geometry -----
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function pointSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    let t = len ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }
  function segsCross(a, b, c, d) {
    const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
  }
  const segSeg = (a, b, c, d) => (segsCross(a, b, c, d) ? 0 : Math.min(pointSeg(a, c, d), pointSeg(b, c, d), pointSeg(c, a, b), pointSeg(d, a, b)));
  function inPoly(p, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const edges = (pts) => pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);
  function polyPoint(pts, p) { return inPoly(p, pts) ? -1e-9 : Math.min(...edges(pts).map(([a, b]) => pointSeg(p, a, b))); }
  function polySeg(pts, a, b) { return inPoly(a, pts) || inPoly(b, pts) ? 0 : Math.min(...edges(pts).map(([c, d]) => segSeg(a, b, c, d))); }
  function polyPoly(p, q) { return p.some((v) => inPoly(v, q)) || q.some((v) => inPoly(v, p)) ? 0 : Math.min(...edges(p).flatMap(([a, b]) => edges(q).map(([c, d]) => segSeg(a, b, c, d)))); }
  // Edge-to-edge distance of two shapes: { seg: [a, b], r } (a track, r = width / 2), { circle: c, r }, { poly: points }.
  function gap(g, h) {
    if (g.poly && h.poly) return polyPoly(g.poly, h.poly);
    if (g.poly || h.poly) {
      const [poly, other] = g.poly ? [g, h] : [h, g];
      return other.seg ? polySeg(poly.poly, other.seg[0], other.seg[1]) - other.r : polyPoint(poly.poly, other.circle) - other.r;
    }
    const segA = g.seg ?? [g.circle, g.circle], segB = h.seg ?? [h.circle, h.circle];
    return segSeg(segA[0], segA[1], segB[0], segB[1]) - g.r - h.r;
  }
  function bboxOf(g) {
    if (g.poly) { const xs = g.poly.map((p) => p[0]), ys = g.poly.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
    const pts = g.seg ?? [g.circle]; const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs) - g.r, Math.min(...ys) - g.r, Math.max(...xs) + g.r, Math.max(...ys) + g.r];
  }
  const rotate = ([x, y], deg) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [x * c + y * s, -x * s + y * c]; };
  // A point of a footprint on the board: mirrored for the bottom side, rotated, moved.
  function place(comp, [x, y]) {
    const [rx, ry] = rotate([comp.side === 'bottom' ? -x : x, y], comp.rot ?? 0);
    return [rx + (comp.x ?? 0), ry + (comp.y ?? 0)];
  }
  function rectPoly(cx, cy, w, h, deg, corner = 0) {
    if (corner > 0.001) {
      const pts = [];
      const r = Math.min(corner, w / 2, h / 2);
      const centers = [[w / 2 - r, -h / 2 + r, -90], [w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 90], [-w / 2 + r, -h / 2 + r, 180]];
      for (const [x0, y0, start] of centers) for (let k = 0; k <= 4; k++) { const a = ((start + k * 22.5) * Math.PI) / 180; pts.push([x0 + r * Math.cos(a), y0 + r * Math.sin(a)]); }
      return pts.map((p) => { const [x, y] = rotate(p, deg); return [x + cx, y + cy]; });
    }
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map((p) => { const [x, y] = rotate(p, deg); return [x + cx, y + cy]; });
  }

  // ----- The board -----
  function boardOutline(project) {
    const b = project?.board ?? {};
    if (Array.isArray(b.outline) && b.outline.length >= 3) return b.outline.map(([x, y]) => [+x, +y]);
    const w = +b.width || 50, h = +b.height || 40, r = Math.max(0, Math.min(+b.cornerRadius || 0, w / 2, h / 2));
    return rectPoly(w / 2, h / 2, w, h, 0, r);
  }
  function netIndex(project) {
    const map = new Map();
    for (const net of project?.nets ?? []) for (const pin of net.pins ?? []) map.set(String(pin), net.name);
    return map;
  }
  const footprintOf = (comp) => lib.footprint(comp.footprint) ?? lib.fallback(comp.pins ?? 2);
  // Every pad on the board, where it is, its net and its layers.
  function pads(project) {
    const nets = netIndex(project);
    const layers = copperLayers(project);
    const out = [];
    for (const comp of project?.components ?? []) {
      const fp = footprintOf(comp);
      const bottom = comp.side === 'bottom';
      for (const pad of fp.pads) {
        const [x, y] = place(comp, [pad.x, pad.y]);
        const rot = (comp.rot ?? 0) + (pad.rot ?? 0);
        const copper = pad.type === 'smd' ? [bottom ? 'B.Cu' : 'F.Cu'] : pad.type === 'npth' ? [] : layers;
        const corner = pad.shape === 'roundrect' ? Math.min(pad.w, pad.h) * 0.25 : pad.shape === 'oval' ? Math.min(pad.w, pad.h) / 2 : 0;
        const geom = pad.shape === 'circle' || (pad.shape === 'oval' && Math.abs(pad.w - pad.h) < 0.01) ? { circle: [x, y], r: pad.w / 2 } : { poly: rectPoly(x, y, pad.w, pad.h, rot, corner) };
        out.push({ kind: 'pad', ref: comp.ref, num: pad.num, net: nets.get(comp.ref + '.' + pad.num) ?? '', x, y, w: pad.w, h: pad.h, rot, shape: pad.shape, type: pad.type, drill: pad.drill, layers: copper, side: bottom ? 'bottom' : 'top', geom });
      }
    }
    return out;
  }
  function trackSegments(project) {
    const out = [];
    (project?.tracks ?? []).forEach((track, index) => {
      const pts = track.points ?? [];
      for (let i = 1; i < pts.length; i++) out.push({ kind: 'track', index, net: track.net ?? '', layers: [track.layer ?? 'F.Cu'], width: track.width, geom: { seg: [pts[i - 1], pts[i]], r: (track.width ?? 0.25) / 2 } });
    });
    return out;
  }
  function viaItems(project) {
    const rules = rulesOf(project);
    return (project?.vias ?? []).map((via, index) => ({ kind: 'via', index, net: via.net ?? '', x: via.x, y: via.y, layers: copperLayers(project), diameter: via.diameter ?? rules.viaDiameter, drill: via.drill ?? rules.viaDrill, geom: { circle: [via.x, via.y], r: (via.diameter ?? rules.viaDiameter) / 2 } }));
  }
  function zoneItems(project) {
    return (project?.zones ?? []).filter((zone) => (zone.polygon?.length ?? 0) >= 3).map((zone, index) => ({ kind: 'zone', index, net: zone.net ?? '', layers: [zone.layer ?? 'B.Cu'], geom: { poly: zone.polygon } }));
  }
  const shareLayer = (a, b) => a.layers.some((layer) => b.layers.includes(layer));

  // ----- Connectivity and ratsnest -----
  function connectivity(project) {
    const items = [...pads(project), ...trackSegments(project), ...viaItems(project), ...zoneItems(project)];
    const parent = items.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const join = (a, b) => { parent[find(a)] = find(b); };
    const byNet = new Map();
    items.forEach((item, i) => { if (!item.net) return; if (!byNet.has(item.net)) byNet.set(item.net, []); byNet.get(item.net).push(i); });
    for (const list of byNet.values()) {
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const p = items[list[a]], q = items[list[b]];
        if (find(list[a]) === find(list[b]) || !shareLayer(p, q)) continue;
        if (gap(p.geom, q.geom) <= 0.005) join(list[a], list[b]);
      }
    }
    const ratsnest = [];
    for (const [net, list] of byNet) {
      const padList = list.filter((i) => items[i].kind === 'pad');
      if (padList.length < 2) continue;
      const clusters = new Map();
      for (const i of padList) { const c = find(i); if (!clusters.has(c)) clusters.set(c, []); clusters.get(c).push(items[i]); }
      if (clusters.size < 2) continue;
      // The shortest links that join the separate groups (Kruskal over the pads).
      const groups = [...clusters.values()];
      const gp = groups.map((_, i) => i);
      const gfind = (i) => { while (gp[i] !== i) i = gp[i] = gp[gp[i]]; return i; };
      const candidates = [];
      for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
        let best = null;
        for (const p of groups[a]) for (const q of groups[b]) { const d = dist([p.x, p.y], [q.x, q.y]); if (!best || d < best.d) best = { d, p, q }; }
        candidates.push({ a, b, ...best });
      }
      candidates.sort((x, y) => x.d - y.d);
      for (const c of candidates) {
        if (gfind(c.a) === gfind(c.b)) continue;
        gp[gfind(c.a)] = gfind(c.b);
        ratsnest.push({ net, from: [c.p.x, c.p.y], to: [c.q.x, c.q.y], fromPad: c.p, toPad: c.q, length: c.d });
      }
    }
    return { items, ratsnest };
  }

  // ----- Design rule check and electrical rule check -----
  function drc(project) {
    const rules = rulesOf(project);
    const issues = [];
    const add = (severity, type, message, at, extra = {}) => issues.push({ severity, type, message, x: at?.[0] ?? 0, y: at?.[1] ?? 0, ...extra });
    const { items, ratsnest } = connectivity(project);
    const copper = items.filter((item) => item.kind !== 'zone' && !(item.kind === 'pad' && item.type === 'npth'));
    // Clearance between copper of different nets, found through a coarse grid of buckets.
    const cell = 2.5, buckets = new Map();
    copper.forEach((item, i) => {
      const [x0, y0, x1, y1] = bboxOf(item.geom);
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) {
        const key = gx + ',' + gy; if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(i);
      }
    });
    const seen = new Set();
    const netKey = (item) => item.net || (item.kind === 'pad' ? '#' + item.ref + '.' + item.num : '#' + item.kind + item.index);
    for (const list of buckets.values()) for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const i = Math.min(list[a], list[b]), j = Math.max(list[a], list[b]);
      const key = i * 100000 + j;
      if (seen.has(key)) continue;
      seen.add(key);
      const p = copper[i], q = copper[j];
      if (netKey(p) === netKey(q) || !shareLayer(p, q)) continue;
      if (p.kind === 'pad' && q.kind === 'pad' && p.ref === q.ref) {
        // Pads of the same official footprint (e.g. 0.5 mm USB-C / QFN) define their own pin pitch: only flag actual shorts.
        if (p.num === q.num || gap(p.geom, q.geom) > 0) continue;
      }
      const g = gap(p.geom, q.geom);
      if (g < rules.clearance - 0.001) {
        const where = p.geom.circle ?? p.geom.seg?.[0] ?? [p.x, p.y];
        const name = (item) => (item.kind === 'pad' ? `pad ${item.ref}.${item.num}` : item.kind) + (item.net ? ` [${item.net}]` : '');
        add('error', g <= 0 ? 'short' : 'clearance', g <= 0 ? `Short circuit: ${name(p)} touches ${name(q)}` : `Clearance ${Math.max(0, g).toFixed(3)} mm < ${rules.clearance} mm: ${name(p)} and ${name(q)}`, q.geom.circle ?? q.geom.seg?.[0] ?? where);
      }
    }
    for (const seg of copper.filter((item) => item.kind === 'track')) if ((seg.width ?? rules.trackWidth) < rules.minTrack - 1e-6) add('error', 'track-width', `Track ${seg.width} mm is thinner than ${rules.minTrack} mm${seg.net ? ' [' + seg.net + ']' : ''}`, seg.geom.seg[0]);
    for (const via of copper.filter((item) => item.kind === 'via')) {
      if (via.drill < rules.minDrill) add('error', 'drill', `Via drill ${via.drill} mm < ${rules.minDrill} mm`, [via.x, via.y]);
      if ((via.diameter - via.drill) / 2 < rules.minAnnular - 1e-6) add('error', 'annular', `Via annular ring ${((via.diameter - via.drill) / 2).toFixed(3)} mm < ${rules.minAnnular} mm`, [via.x, via.y]);
    }
    // Board edge: copper too close to the edge, or outside the board.
    const outline = boardOutline(project);
    for (const item of copper) {
      const box = bboxOf(item.geom);
      const centre = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
      if (!inPoly(centre, outline)) { add('error', 'outside', `${item.kind === 'pad' ? item.ref + '.' + item.num : item.kind} is outside the board`, centre); continue; }
      const d = Math.min(...edges(outline).map(([a, b]) => gap(item.geom, { seg: [a, b], r: 0 })));
      if (d < rules.edgeClearance - 0.001) add('error', 'edge', `${item.kind === 'pad' ? 'Pad ' + item.ref + '.' + item.num : item.kind[0].toUpperCase() + item.kind.slice(1)} is ${Math.max(0, d).toFixed(2)} mm from the board edge (min ${rules.edgeClearance})`, centre);
    }
    // Holes too close together.
    const holes = [...copper.filter((item) => item.kind === 'via').map((v) => ({ c: [v.x, v.y], r: v.drill / 2, net: v.net })), ...pads(project).filter((p) => p.drill).map((p) => ({ c: [p.x, p.y], r: p.drill / 2, ref: p.ref }))];
    for (let a = 0; a < holes.length; a++) for (let b = a + 1; b < holes.length; b++) {
      if (holes[a].ref && holes[a].ref === holes[b].ref) continue;
      if (holes[a].net && holes[a].net === holes[b].net && dist(holes[a].c, holes[b].c) < 0.01) continue; // the same via twice
      const g = dist(holes[a].c, holes[b].c) - holes[a].r - holes[b].r;
      if (g < rules.holeClearance - 0.001) add('error', 'hole', `Holes only ${Math.max(0, g).toFixed(2)} mm apart (min ${rules.holeClearance})`, holes[a].c);
    }
    // Parts on top of each other (courtyards on the same side).
    const courts = (project?.components ?? []).map((comp) => {
      const fp = footprintOf(comp); const c = fp.courtyard;
      const [x, y] = place(comp, [c.x ?? 0, c.y ?? 0]);
      return { ref: comp.ref, side: comp.side ?? 'top', poly: rectPoly(x, y, c.w, c.h, comp.rot ?? 0), at: [x, y], hole: fp.body?.kind === 'hole' || fp.body?.kind === 'none' };
    });
    for (let a = 0; a < courts.length; a++) for (let b = a + 1; b < courts.length; b++) {
      const p = courts[a], q = courts[b];
      if (p.side !== q.side || p.hole || q.hole) continue;
      if (polyPoly(p.poly, q.poly) <= 0) {
        const overlap = polyArea(intersectRects(p.poly, q.poly));
        if (overlap > 0.25) add('error', 'courtyard', `${p.ref} and ${q.ref} overlap physically (courtyards overlap by ${overlap.toFixed(2)} mm²)`, q.at);
        else if (overlap > 0.05) add('warning', 'courtyard', `${p.ref} and ${q.ref} overlap slightly (courtyards)`, q.at);
      }
    }
    for (const link of ratsnest) add('error', 'unconnected', `Unconnected: ${link.fromPad.ref}.${link.fromPad.num} to ${link.toPad.ref}.${link.toPad.num} [${link.net}]`, link.from, { to: link.to });
    for (const comp of project?.components ?? []) if (!lib.footprint(comp.footprint)) add('warning', 'footprint', `${comp.ref}: footprint "${comp.footprint}" is not in the library (drawn as a placeholder)`, [comp.x ?? 0, comp.y ?? 0]);
    // One line per problem (a long track is several segments).
    const once = new Set();
    return issues.filter((issue) => { const key = issue.type + issue.message; if (once.has(key)) return false; once.add(key); return true; });
  }
  // Area check for overlap: clip one convex polygon with the other (Sutherland-Hodgman).
  function intersectRects(subject, clip) {
    let output = subject;
    for (let i = 0; i < clip.length && output.length; i++) {
      const a = clip[i], b = clip[(i + 1) % clip.length];
      const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
      const cross = (p, q) => { const d = (a[0] - b[0]) * (p[1] - q[1]) - (a[1] - b[1]) * (p[0] - q[0]); const t = ((a[0] - p[0]) * (p[1] - q[1]) - (a[1] - p[1]) * (p[0] - q[0])) / d; return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; };
      const input = output; output = [];
      for (let j = 0; j < input.length; j++) {
        const p = input[j], q = input[(j + 1) % input.length];
        if (inside(q)) { if (!inside(p)) output.push(cross(p, q)); output.push(q); } else if (inside(p)) output.push(cross(p, q));
      }
    }
    return output;
  }
  const polyArea = (pts) => Math.abs(pts.reduce((sum, p, i) => { const q = pts[(i + 1) % pts.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

  function erc(project) {
    const issues = [];
    const add = (severity, type, message) => issues.push({ severity, type, message, x: 0, y: 0 });
    const known = new Map((project?.components ?? []).map((comp) => [comp.ref, new Set(footprintOf(comp).pads.map((p) => p.num))]));
    const used = new Set();
    for (const net of project?.nets ?? []) {
      const pins = net.pins ?? [];
      if (pins.length === 1) add('warning', 'single-pin', `Net ${net.name} has only one pin (${pins[0]})`);
      for (const pin of pins) {
        const [ref, num] = String(pin).split('.');
        if (!known.has(ref)) add('error', 'missing-part', `Net ${net.name}: part ${ref} does not exist`);
        else if (!known.get(ref).has(num)) add('error', 'missing-pin', `Net ${net.name}: ${ref} has no pin ${num}`);
        if (used.has(pin)) add('error', 'two-nets', `Pin ${pin} is in more than one net`);
        used.add(pin);
      }
    }
    for (const comp of project?.components ?? []) {
      const fp = footprintOf(comp);
      const kind = lib.symbolKind(comp.ref, fp);
      if (kind === 'none') continue;
      const open = [...new Set(fp.pads.map((p) => p.num))].filter((num) => num && !used.has(comp.ref + '.' + num) && !(comp.nc ?? []).includes(num));
      if (!open.length) continue;
      if (kind === 'box' || kind === 'connector') { if (open.length <= 6) add('warning', 'unconnected-pin', `${comp.ref}: pin${open.length > 1 ? 's' : ''} ${open.join(', ')} not connected (mark them "nc" if intended)`); else add('warning', 'unconnected-pin', `${comp.ref}: ${open.length} pins not connected`); }
      else add('error', 'unconnected-pin', `${comp.ref}: pin ${open.join(', ')} not connected`);
    }
    return issues;
  }

  // ----- Autorouter: a two-layer (or more) grid router with A*, vias and clearance -----
  function autoroute(project, { nets: only, grid: gridSize, maxMs = 20000, onProgress, priority, order } = {}) {
    const rules = rulesOf(project);
    const layers = copperLayers(project);
    const outline = boardOutline(project);
    const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys), W = Math.max(...xs) - minX, H = Math.max(...ys) - minY;
    const g = gridSize ?? Math.max(0.2, Math.min(0.5, Math.sqrt((W * H) / 160000)));
    const cols = Math.ceil(W / g) + 1, rows = Math.ceil(H / g) + 1, size = cols * rows, L = layers.length;
    const netIds = new Map([['', 0]]);
    const idOf = (net) => { if (!netIds.has(net)) netIds.set(net, netIds.size); return netIds.get(net); };
    const classWidth = (net) => {
      for (const cls of Object.values(project?.netClasses ?? {})) if ((cls.nets ?? []).includes(net) && cls.trackWidth) return cls.trackWidth;
      return /^(GND|VCC|VDD|VIN|VBUS|\+?\d+V\d*|\+?3V3|\+?5V|VBAT|PWR)/i.test(net) ? Math.max(rules.trackWidth, 0.4) : rules.trackWidth;
    };
    const maxW = Math.max(rules.trackWidth, 0.5);
    // owner[layer][cell]: 0 free, k only net k is near, -1 blocked (several nets, or the board edge).
    const owner = layers.map(() => new Int32Array(size));
    const centre = (i) => [minX + (i % cols) * g, minY + Math.floor(i / cols) * g];
    const mark = (layerIndex, geom, id, extra) => {
      const [x0, y0, x1, y1] = bboxOf(geom);
      const r = extra;
      const c0 = Math.max(0, Math.floor((x0 - r - minX) / g)), c1 = Math.min(cols - 1, Math.ceil((x1 + r - minX) / g));
      const r0 = Math.max(0, Math.floor((y0 - r - minY) / g)), r1 = Math.min(rows - 1, Math.ceil((y1 + r - minY) / g));
      const grid = owner[layerIndex];
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
        const i = row * cols + col;
        if (grid[i] === -1 || grid[i] === id) continue;
        if (gap(geom, { circle: centre(i), r: 0 }) > r) continue;
        grid[i] = grid[i] === 0 ? id : -1;
      }
    };
    const clearOf = (w) => rules.clearance + w / 2;
    const allPads = pads(project);
    // Keep track of exact pad interior cells so adjacent fine-pitch pads (0.5mm USB-C / QFN) don't wall each other off with -1.
    const padCore = layers.map(() => new Int32Array(size));
    const markCore = (layerIndex, geom, id) => {
      const [x0, y0, x1, y1] = bboxOf(geom);
      const c0 = Math.max(0, Math.floor((x0 - minX) / g)), c1 = Math.min(cols - 1, Math.ceil((x1 - minX) / g));
      const r0 = Math.max(0, Math.floor((y0 - minY) / g)), r1 = Math.min(rows - 1, Math.ceil((y1 - minY) / g));
      const core = padCore[layerIndex];
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
        const i = row * cols + col;
        if (gap(geom, { circle: centre(i), r: 0 }) <= g * 0.2) core[i] = core[i] === 0 || core[i] === id ? id : -1;
      }
    };
    const markSafe = (layerIndex, geom, id, extra, preservePadCore = false) => {
      const [x0, y0, x1, y1] = bboxOf(geom);
      const r = extra;
      const c0 = Math.max(0, Math.floor((x0 - r - minX) / g)), c1 = Math.min(cols - 1, Math.ceil((x1 + r - minX) / g));
      const r0 = Math.max(0, Math.floor((y0 - r - minY) / g)), r1 = Math.min(rows - 1, Math.ceil((y1 + r - minY) / g));
      const grid = owner[layerIndex];
      const core = padCore[layerIndex];
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
        const i = row * cols + col;
        if (preservePadCore && core[i] > 0 && core[i] !== id) continue;
        if (grid[i] === -1 || grid[i] === id) continue;
        if (gap(geom, { circle: centre(i), r: 0 }) > r) continue;
        grid[i] = grid[i] === 0 ? id : -1;
      }
    };
    for (const pad of allPads) if (pad.type !== 'npth') for (const layer of pad.layers) markCore(layers.indexOf(layer), pad.geom, pad.net ? idOf(pad.net) : -1);
    // Margin accounts for grid discretization so diagonal steps and tracks stay >= rules.clearance from other nets.
    const gridMargin = g * 0.35 + 0.02;
    const markClear = clearOf(rules.trackWidth) + gridMargin;
    for (const pad of allPads) if (pad.type !== 'npth') for (const layer of pad.layers) {
      const l = layers.indexOf(layer), id = pad.net ? idOf(pad.net) : -1;
      markSafe(l, pad.geom, id, 0, false);
      markSafe(l, pad.geom, id, markClear, true);
    }
    for (const seg of trackSegments(project)) for (const layer of seg.layers) if (layers.includes(layer)) mark(layers.indexOf(layer), seg.geom, seg.net ? idOf(seg.net) : -1, markClear);
    for (const via of viaItems(project)) for (let l = 0; l < L; l++) mark(l, via.geom, via.net ? idOf(via.net) : -1, markClear);
    // Keep out of the edge and from non-plated holes.
    const viaEdgeMargin = rules.edgeClearance + Math.max(maxW / 2, rules.viaDiameter / 2) + 0.03;
    const edgeSafe = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      const p = centre(i);
      const edgeDist = inPoly(p, outline) ? Math.min(...edges(outline).map(([a, b]) => pointSeg(p, a, b))) : -1;
      if (edgeDist <= rules.edgeClearance + maxW / 2 + 0.02) {
        for (let l = 0; l < L; l++) owner[l][i] = -1;
      } else if (edgeDist > viaEdgeMargin) {
        edgeSafe[i] = 1;
      }
    }
    for (const comp of project?.components ?? []) {
      const fp = footprintOf(comp);
      if (fp.keepout) { const k = fp.keepout; const [x, y] = place(comp, [k.x + k.w / 2, k.y + k.h / 2]); for (let l = 0; l < L; l++) mark(l, { poly: rectPoly(x, y, k.w, k.h, comp.rot ?? 0) }, -1, 0); }
    }
    // Track copper zones per (net, layer) so GND/+3V3 pads on 4-layer boards can drop a single short fanout via into their plane!
    const zonesByNet = new Map();
    const planeLayers = new Set();
    for (const zone of project?.zones ?? []) {
      if ((zone.polygon?.length ?? 0) < 3 || !zone.net) continue;
      const l = layers.indexOf(zone.layer ?? 'B.Cu');
      if (l < 0) continue;
      if (!zonesByNet.has(zone.net)) zonesByNet.set(zone.net, []);
      zonesByNet.get(zone.net).push({ layer: l, polygon: zone.polygon });
      if (l > 0 && l < L - 1) planeLayers.add(l);
    }
    const viaR = Math.ceil((rules.viaDiameter / 2 + Math.max(rules.clearance, rules.holeClearance) + rules.trackWidth / 2 + g * 0.25) / g);
    const free = (l, i, id) => owner[l][i] === 0 || owner[l][i] === id;
    const viaOk = (i, id) => {
      if (!edgeSafe[i]) return false;
      const col = i % cols, row = (i / cols) | 0;
      for (let dy = -viaR; dy <= viaR; dy++) for (let dx = -viaR; dx <= viaR; dx++) {
        if (dx * dx + dy * dy > viaR * viaR) continue;
        const c = col + dx, r = row + dy;
        if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
        for (let l = 0; l < L; l++) if (!free(l, r * cols + c, id)) return false;
      }
      return true;
    };
    // Spatial index of all existing copper (pads, existing tracks, existing vias + newly routed ones) for exact DRC safety checks.
    const drcCell = 2.5;
    const drcBuckets = new Map();
    const drcItems = [];
    const addDrcItem = (item) => {
      const idx = drcItems.length;
      drcItems.push(item);
      const [x0, y0, x1, y1] = bboxOf(item.geom);
      for (let gx = Math.floor((x0 - rules.clearance - 1) / drcCell); gx <= Math.floor((x1 + rules.clearance + 1) / drcCell); gx++) {
        for (let gy = Math.floor((y0 - rules.clearance - 1) / drcCell); gy <= Math.floor((y1 + rules.clearance + 1) / drcCell); gy++) {
          const key = gx + ',' + gy;
          if (!drcBuckets.has(key)) drcBuckets.set(key, []);
          drcBuckets.get(key).push(idx);
        }
      }
    };
    for (const pad of allPads) if (pad.type !== 'npth') addDrcItem({ kind: 'pad', net: pad.net, ref: pad.ref, num: pad.num, layers: pad.layers, drill: pad.drill, geom: pad.geom });
    for (const seg of trackSegments(project)) addDrcItem({ kind: 'track', net: seg.net, layers: seg.layers, geom: seg.geom });
    for (const via of viaItems(project)) addDrcItem({ kind: 'via', net: via.net, layers: via.layers, drill: via.drill, x: via.x, y: via.y, geom: via.geom });
    const drcClean = (geom, itemLayers, net, drill = 0) => {
      const [x0, y0, x1, y1] = bboxOf(geom);
      const checked = new Set();
      for (let gx = Math.floor((x0 - rules.clearance - 0.5) / drcCell); gx <= Math.floor((x1 + rules.clearance + 0.5) / drcCell); gx++) {
        for (let gy = Math.floor((y0 - rules.clearance - 0.5) / drcCell); gy <= Math.floor((y1 + rules.clearance + 0.5) / drcCell); gy++) {
          const list = drcBuckets.get(gx + ',' + gy);
          if (!list) continue;
          for (const idx of list) {
            if (checked.has(idx)) continue;
            checked.add(idx);
            const other = drcItems[idx];
            if (drill && other.drill) {
              const oc = other.geom.circle ?? [other.x, other.y];
              const gc = geom.circle;
              if (oc && gc && !(other.net && other.net === net && dist(oc, gc) < 0.01)) {
                if (dist(oc, gc) - drill / 2 - other.drill / 2 < rules.holeClearance - 0.001) return false;
              }
            }
            if (other.net && other.net === net) continue;
            if (!itemLayers.some((l) => other.layers.includes(l))) continue;
            if (gap(geom, other.geom) < rules.clearance - 0.001) return false;
          }
        }
      }
      return true;
    };
    const padCells = (pad) => {
      const out = [];
      const [x0, y0, x1, y1] = bboxOf(pad.geom);
      for (let row = Math.max(0, Math.floor((y0 - minY) / g)); row <= Math.min(rows - 1, Math.ceil((y1 - minY) / g)); row++) for (let col = Math.max(0, Math.floor((x0 - minX) / g)); col <= Math.min(cols - 1, Math.ceil((x1 - minX) / g)); col++) {
        const i = row * cols + col;
        if (gap(pad.geom, { circle: centre(i), r: 0 }) <= 0) for (const layer of pad.layers) out.push(layers.indexOf(layer) * size + i);
      }
      if (!out.length) { const i = Math.round((pad.y - minY) / g) * cols + Math.round((pad.x - minX) / g); for (const layer of pad.layers) out.push(layers.indexOf(layer) * size + i); }
      return out;
    };
    // A* over (layer, cell) with a binary heap.
    const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    const VIA_COST = 10;
    const cost = new Float64Array(size * L), from = new Int32Array(size * L), stamp = new Int32Array(size * L);
    let run = 0;
    // A wider track (power) needs the cells around its centre line free too.
    let spread = 0;
    const wideFree = (l, i, id) => {
      if (!spread) return free(l, i, id);
      const col = i % cols, row = (i / cols) | 0;
      for (let dy = -spread; dy <= spread; dy++) for (let dx = -spread; dx <= spread; dx++) {
        const c = col + dx, r = row + dy;
        if (c < 0 || r < 0 || c >= cols || r >= rows || !free(l, r * cols + c, id)) return false;
      }
      return true;
    };
    function search(starts, goals, id, net, goalFn = null) {
      run++;
      const goalSet = new Set(goals);
      const gx = goals.length ? goals.map((s) => (s % size) % cols) : [0];
      const gy = goals.length ? goals.map((s) => ((s % size) / cols) | 0) : [0];
      const tx = gx.reduce((a, b) => a + b, 0) / gx.length, ty = gy.reduce((a, b) => a + b, 0) / gy.length;
      const heur = goalFn
        ? () => 0
        : (s) => { const i = s % size, dx = Math.abs((i % cols) - tx), dy = Math.abs(((i / cols) | 0) - ty); return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy); };
      const netZoneLayers = new Set((zonesByNet.get(net) ?? []).map((z) => z.layer));
      const heap = [];
      const push = (s, f) => { heap.push([f, s]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
      for (const s of starts) { stamp[s] = run; cost[s] = 0; from[s] = -1; push(s, heur(s)); }
      let expanded = 0;
      const maxExpand = goalFn ? 60000 : 400000;
      while (heap.length) {
        const [, s] = pop();
        if (goalSet.has(s) || (goalFn && goalFn(s))) { const path = []; for (let k = s; k !== -1; k = from[k]) path.push(k); return path.reverse(); }
        if (++expanded > maxExpand) return null;
        const l = Math.floor(s / size), i = s % size, col = i % cols, row = (i / cols) | 0;
        const here = cost[s];
        const step = (n, c) => { if (stamp[n] !== run || here + c < cost[n] - 1e-9) { stamp[n] = run; cost[n] = here + c; from[n] = s; push(n, here + c + heur(n)); } };
        for (const [dx, dy, c] of DIRS) {
          const nc = col + dx, nr = row + dy;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
          const ni = nr * cols + nc;
          if (!wideFree(l, ni, id) && !goalSet.has(l * size + ni)) continue;
          if (dx && dy && (!free(l, row * cols + nc, id) || !free(l, nr * cols + col, id)) && !goalSet.has(l * size + ni)) continue;
          // Prefer horizontal on top, vertical on bottom; discourage cutting through another net's dedicated inner power/GND plane.
          let bias = L === 2 ? ((l === 0 && dy && !dx) || (l === 1 && dx && !dy) ? 0.25 : 0) : 0;
          if (planeLayers.has(l) && !netZoneLayers.has(l)) bias += 1.5;
          step(l * size + ni, c + bias);
        }
        if (viaOk(i, id)) for (let nl = 0; nl < L; nl++) if (nl !== l) step(nl * size + i, VIA_COST);
      }
      return null;
    }
    const started = Date.now();
    const result = { tracks: [], vias: [], routed: 0, failed: [] };

    const commitPath = (path, net, width, fromPad, toPad) => {
      const id = idOf(net);
      const newTracks = [];
      const newVias = [];
      let runPts = [], layer = Math.floor(path[0] / size);
      const flushRun = () => {
        if (runPts.length < 2) { runPts = []; return; }
        newTracks.push({ net, layer: layers[layer], width, points: simplify(runPts) });
        runPts = [];
      };
      for (let k = 0; k < path.length; k++) {
        const s = path[k], l = Math.floor(s / size), p = centre(s % size).map((v) => Math.round(v * 1000) / 1000);
        if (l !== layer) {
          // If the pad cell switched layer immediately, bridge from pad centre to the via on the pad's layer so it stays connected.
          if (runPts.length === 1 && k === 1 && fromPad && fromPad.layers.includes(layers[layer]) && dist([fromPad.x, fromPad.y], p) > 0.005) {
            newTracks.push({ net, layer: layers[layer], width, points: [[fromPad.x, fromPad.y], p] });
            runPts = [];
          } else {
            flushRun();
          }
          const near = (v) => v.net === net && Math.hypot(v.x - p[0], v.y - p[1]) < rules.viaDiameter;
          if (!newVias.some(near) && !result.vias.some(near) && !(project.vias ?? []).some(near)) {
            newVias.push({ net, x: p[0], y: p[1], diameter: rules.viaDiameter, drill: rules.viaDrill });
          }
          layer = l;
          runPts = [p];
          continue;
        }
        runPts.push(p);
      }
      flushRun();
      // Connect cleanly to pad centres only when the lead-in segment is DRC-clean (no clipping neighbor pads).
      const firstTrack = newTracks[0];
      if (firstTrack && fromPad && fromPad.layers.includes(firstTrack.layer) && dist([fromPad.x, fromPad.y], firstTrack.points[0]) > 0.005) {
        const leadGeom = { seg: [[fromPad.x, fromPad.y], firstTrack.points[0]], r: width / 2 };
        if (drcClean(leadGeom, [firstTrack.layer], net)) firstTrack.points.unshift([fromPad.x, fromPad.y]);
      }
      const endTrack = newTracks.at(-1);
      if (endTrack && toPad && toPad.layers.includes(endTrack.layer) && dist(endTrack.points.at(-1), [toPad.x, toPad.y]) > 0.005) {
        const tailGeom = { seg: [endTrack.points.at(-1), [toPad.x, toPad.y]], r: width / 2 };
        if (drcClean(tailGeom, [endTrack.layer], net)) endTrack.points.push([toPad.x, toPad.y]);
      }
      // Verify every newly proposed via and track segment passes exact DRC clearance before committing!
      for (const via of newVias) {
        if (!drcClean({ circle: [via.x, via.y], r: via.diameter / 2 }, layers, net, via.drill)) return false;
      }
      for (const tr of newTracks) {
        tr.points = simplify(tr.points);
        for (let k = 1; k < tr.points.length; k++) {
          if (!drcClean({ seg: [tr.points[k - 1], tr.points[k]], r: tr.width / 2 }, [tr.layer], net)) return false;
        }
      }
      // Commit to result, routing grid, and exact DRC spatial index!
      for (const via of newVias) {
        result.vias.push(via);
        for (let l2 = 0; l2 < L; l2++) mark(l2, { circle: [via.x, via.y], r: via.diameter / 2 }, id, markClear);
        addDrcItem({ kind: 'via', net, layers, drill: via.drill, x: via.x, y: via.y, geom: { circle: [via.x, via.y], r: via.diameter / 2 } });
      }
      for (const tr of newTracks) {
        result.tracks.push(tr);
        const lIdx = layers.indexOf(tr.layer);
        for (let k = 1; k < tr.points.length; k++) {
          const segGeom = { seg: [tr.points[k - 1], tr.points[k]], r: tr.width / 2 };
          if (lIdx >= 0) mark(lIdx, segGeom, id, markClear);
          addDrcItem({ kind: 'track', net, layers: [tr.layer], geom: segGeom });
        }
      }
      return true;
    };

    // Phase 1: Plane-via fanout! For any SMD pad belonging to a net that has a copper zone (e.g. GND on In1.Cu/B.Cu, +3V3 on In2.Cu),
    // drop a short fanout trace + via straight into its copper plane instead of snaking thick power traces across F.Cu!
    const initialConn = connectivity(project);
    const padsByNet = new Map();
    for (const pad of allPads) {
      if (!pad.net || pad.type === 'npth') continue;
      if (only && !only.includes(pad.net)) continue;
      if (!zonesByNet.has(pad.net)) continue;
      if (!padsByNet.has(pad.net)) padsByNet.set(pad.net, []);
      padsByNet.get(pad.net).push(pad);
    }
    for (const [net, netPads] of padsByNet) {
      if (Date.now() - started > maxMs * 0.45) break;
      const zones = zonesByNet.get(net);
      const id = idOf(net);
      const width = Math.max(rules.minTrack, Math.min(classWidth(net), rules.trackWidth));
      spread = 0;
      const goalFn = (s) => {
        const l = Math.floor(s / size), i = s % size;
        const p = centre(i);
        return zones.some((z) => z.layer === l && inPoly(p, z.polygon));
      };
      for (const pad of netPads) {
        if (Date.now() - started > maxMs * 0.45) break;
        // Skip pads that already touch a zone layer directly (e.g. through-hole or already on that layer inside the zone).
        const alreadyOnZone = zones.some((z) => pad.layers.includes(layers[z.layer]) && inPoly([pad.x, pad.y], z.polygon));
        if (alreadyOnZone) continue;
        const starts = padCells(pad);
        const path = search(starts, [], id, net, goalFn);
        if (path && commitPath(path, net, width, pad, null)) result.routed++;
      }
    }

    // Recompute ratsnest after plane-via fanout so already plane-connected GND/+3V3 pads need 0 surface traces!
    const afterFanout = result.tracks.length || result.vias.length
      ? connectivity({ ...project, tracks: [...(project.tracks ?? []), ...result.tracks], vias: [...(project.vias ?? []), ...result.vias] })
      : initialConn;
    // Short links first (they leave room for the rest); nets that failed in an earlier attempt go before everything.
    // priority: net names, or a Map of net to weight (how often it failed before), the heaviest first.
    const first = priority instanceof Map ? priority : new Map((priority ?? []).map((net) => [net, 1]));
    const weight = (net) => first.get(net) ?? 0;
    const todo = afterFanout.ratsnest.filter((link) => !only || only.includes(link.net)).sort((a, b) => (weight(b.net) - weight(a.net)) || (order === 'long' ? b.length - a.length : a.length - b.length));
    const routeLink = (link, forceThin = false) => {
      const id = idOf(link.net);
      const baseWidth = classWidth(link.net);
      const width = forceThin ? rules.minTrack : baseWidth;
      spread = forceThin ? 0 : Math.max(0, Math.ceil((width - rules.trackWidth) / 2 / g + 0.5));
      const path = search(padCells(link.fromPad), padCells(link.toPad), id, link.net);
      if (!path) return false;
      if (!commitPath(path, link.net, width, link.fromPad, link.toPad)) return false;
      result.routed++;
      return true;
    };
    const retry = [];
    for (const [n, link] of todo.entries()) {
      if (Date.now() - started > maxMs) { result.failed.push(...todo.slice(n).map((l) => l.net)); break; }
      onProgress?.(n, todo.length);
      if (!routeLink(link, false)) retry.push(link);
    }
    // Second pass for blocked nets using minimum track width so fine-pitch / crowded pads can escape cleanly.
    for (const link of retry) {
      if (Date.now() - started > maxMs || !routeLink(link, true)) result.failed.push(link.net);
    }
    for (const track of result.tracks) track.points = simplify(track.points);
    return result;
  }
  // The autorouter several ways within one time budget, keeping the best result: the normal order, then the nets that
  // failed routed first (they usually lose space to the nets routed before them), then a finer grid for fine-pitch
  // pads, then the longest links first.
  function autorouteBest(project, opts = {}) {
    const budget = opts.maxMs ?? 25000;
    const started = Date.now();
    const left = () => budget - (Date.now() - started);
    const score = (r) => new Set(r.failed).size * 1000 + r.failed.length;
    let best = autoroute(project, { ...opts, maxMs: Math.max(3000, budget * 0.4) });
    const layers = copperLayers(project);
    const outline = boardOutline(project);
    const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
    const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    const normalGrid = Math.max(0.2, Math.min(0.5, Math.sqrt(area / 160000)));
    const fineGrid = Math.max(0.1, Math.round(normalGrid * 0.6 * 100) / 100);
    const attempts = [
      (failed) => ({ priority: failed }),
      (failed) => ({ priority: failed, grid: fineGrid }),
      (failed) => ({ priority: failed, order: 'long', grid: fineGrid }),
    ];
    // Every net that ever failed keeps a weight, so the nets that keep losing their space are routed earlier and
    // earlier (a simple form of negotiated routing); the attempts go on while time is left.
    const history = new Map();
    const remember = (r) => { for (const net of new Set(r.failed)) history.set(net, (history.get(net) ?? 0) + 1); };
    remember(best);
    const fineOk = (area / (fineGrid * fineGrid)) * layers.length <= 6e6;
    for (let round = 0; best.failed.length && left() > 2500 && round < 12; round++) {
      const make = attempts[round] ?? ((failed) => ({ priority: new Map(history), ...(round % 2 && fineOk ? { grid: fineGrid } : {}) }));
      const extra = make([...new Set(best.failed)]);
      // A very large fine grid would take too long (and too much memory) on a big board.
      if (extra.grid && !fineOk) continue;
      const result = autoroute(project, { ...opts, ...extra, maxMs: Math.min(left(), Math.max(4000, budget * 0.3)) });
      remember(result);
      if (score(result) < score(best)) best = result;
    }
    return best;
  }
  function simplify(points) {
    const out = [];
    for (const p of points) {
      if (out.length && dist(out.at(-1), p) < 1e-6) continue;
      if (out.length >= 2) {
        const a = out.at(-2), b = out.at(-1);
        const cross = (b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0]);
        if (Math.abs(cross) < 1e-6) { out[out.length - 1] = p; continue; }
      }
      out.push(p);
    }
    return out;
  }

  // ----- Text as strokes (silkscreen in Gerber and on screen): a 16-segment font -----
  const SEG = { a: [[0, 0], [1, 0]], b: [[1, 0], [2, 0]], c: [[2, 0], [2, 1.5]], d: [[2, 1.5], [2, 3]], e: [[1, 3], [2, 3]], f: [[0, 3], [1, 3]], g: [[0, 1.5], [0, 3]], h: [[0, 0], [0, 1.5]], k: [[0, 0], [1, 1.5]], m: [[1, 0], [1, 1.5]], n: [[2, 0], [1, 1.5]], u: [[0, 1.5], [1, 1.5]], p: [[1, 1.5], [2, 1.5]], r: [[1, 1.5], [0, 3]], s: [[1, 1.5], [1, 3]], t: [[1, 1.5], [2, 3]] };
  const GLYPH = { 0: 'abcdefghnr', 1: 'cdn', 2: 'abcupgfe', 3: 'abcpdfe', 4: 'hupcd', 5: 'abhuptfe', 6: 'abhupdgfe', 7: 'abcd', 8: 'abcdefghup', 9: 'abchupdfe', A: 'abcdghup', B: 'abcdefmsp', C: 'abhgfe', D: 'abcdefms', E: 'abhgfeu', F: 'abhgu', G: 'abhgfedp', H: 'hgcdup', I: 'abmsfe', J: 'cdefg', K: 'hgunt', L: 'hgfe', M: 'hgkncd', N: 'hgktdc', O: 'abcdefgh', P: 'abchgup', Q: 'abcdefght', R: 'abchgupt', S: 'abhupdfe', T: 'abms', U: 'hgfedc', V: 'hgrn', W: 'hgrtdc', X: 'knrt', Y: 'kns', Z: 'abnrfe', '-': 'up', '+': 'upms', '_': 'fe', '.': 'e', '/': 'nr', '(': 'nt', ')': 'kr', ':': 'ms', '=': 'upfe', '#': 'upmsfe', '*': 'knrtup', ' ': '' };
  function textStrokes(text, x, y, size = 1, { align = 'center', rot = 0, mirror = false } = {}) {
    const scale = size / 3, adv = 2.6 * scale;
    const chars = String(text).toUpperCase().split('');
    const width = chars.length * adv - 0.6 * scale;
    const x0 = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
    const strokes = [];
    chars.forEach((ch, i) => {
      for (const key of GLYPH[ch] ?? '') {
        const seg = SEG[key]; if (!seg) continue;
        strokes.push(seg.map(([sx, sy]) => {
          let px = x0 + i * adv + sx * scale, py = -size / 2 + sy * scale;
          if (mirror) px = -px;
          const [rx, ry] = rotate([px, py], rot);
          return [x + rx, y + ry];
        }));
      }
    });
    return strokes;
  }

  // ----- Fabrication files -----
  const fmt = (v) => String(Math.round(v * 1e6));
  const gx = (x) => 'X' + fmt(x), gy = (y) => 'Y' + fmt(-y);
  const fileFunction = {
    'F.Cu': 'Copper,L1,Top', 'B.Cu': (n) => `Copper,L${n},Bot`, 'In1.Cu': 'Copper,L2,Inr', 'In2.Cu': 'Copper,L3,Inr', 'In3.Cu': 'Copper,L4,Inr', 'In4.Cu': 'Copper,L5,Inr',
    'F.Mask': 'Soldermask,Top', 'B.Mask': 'Soldermask,Bot', 'F.Paste': 'Paste,Top', 'B.Paste': 'Paste,Bot', 'F.SilkS': 'Legend,Top', 'B.SilkS': 'Legend,Bot', 'Edge.Cuts': 'Profile,NP',
  };
  function gerber(project, layer) {
    const rules = rulesOf(project);
    const layers = copperLayers(project);
    const lines = [];
    const apertures = new Map();
    const ap = (def) => { if (!apertures.has(def)) apertures.set(def, 10 + apertures.size); return 'D' + apertures.get(def); };
    const body = [];
    const func = typeof fileFunction[layer] === 'function' ? fileFunction[layer](layers.length) : fileFunction[layer] ?? 'Other,User';
    const isCopper = layers.includes(layer);
    const side = layer.startsWith('B.') ? 'bottom' : 'top';
    const region = (pts) => { body.push('G36*'); body.push(gx(pts[0][0]) + gy(pts[0][1]) + 'D02*'); for (const p of pts.slice(1)) body.push(gx(p[0]) + gy(p[1]) + 'D01*'); body.push(gx(pts[0][0]) + gy(pts[0][1]) + 'D01*'); body.push('G37*'); };
    const line = (a, b, width) => { body.push(ap(`C,${width.toFixed(6)}`) + '*'); body.push(gx(a[0]) + gy(a[1]) + 'D02*'); body.push(gx(b[0]) + gy(b[1]) + 'D01*'); };
    const flashPad = (pad, grow = 0) => {
      const w = pad.w + 2 * grow, h = pad.h + 2 * grow;
      if (pad.geom.circle) { body.push(ap(`C,${w.toFixed(6)}`) + '*'); body.push(gx(pad.x) + gy(pad.y) + 'D03*'); return; }
      const right = Math.abs(((pad.rot % 90) + 90) % 90) < 0.01;
      if (pad.shape === 'rect' && right) {
        const swap = Math.round(pad.rot / 90) % 2 !== 0;
        body.push(ap(`R,${(swap ? h : w).toFixed(6)}X${(swap ? w : h).toFixed(6)}`) + '*'); body.push(gx(pad.x) + gy(pad.y) + 'D03*'); return;
      }
      if (pad.shape === 'oval' && right) {
        const swap = Math.round(pad.rot / 90) % 2 !== 0;
        body.push(ap(`O,${(swap ? h : w).toFixed(6)}X${(swap ? w : h).toFixed(6)}`) + '*'); body.push(gx(pad.x) + gy(pad.y) + 'D03*'); return;
      }
      const corner = pad.shape === 'roundrect' ? Math.min(w, h) * 0.25 : pad.shape === 'oval' ? Math.min(w, h) / 2 : 0;
      region(rectPoly(pad.x, pad.y, w, h, pad.rot, corner));
    };
    const allPads = pads(project);
    if (isCopper) {
      // Copper zones first, cleared around other nets (negative polarity), then all copper on top.
      const zones = (project?.zones ?? []).filter((zone) => zone.layer === layer && (zone.polygon?.length ?? 0) >= 3);
      if (zones.length) {
        body.push('%LPD*%');
        for (const zone of zones) region(zone.polygon);
        body.push('%LPC*%');
        const zc = rules.zoneClearance;
        for (const zone of zones) {
          for (const pad of allPads) if (pad.layers.includes(layer) && pad.net !== zone.net) flashPad(pad, zc);
          for (const track of project.tracks ?? []) if (track.layer === layer && track.net !== zone.net) for (let i = 1; i < track.points.length; i++) line(track.points[i - 1], track.points[i], (track.width ?? rules.trackWidth) + 2 * zc);
          for (const via of project.vias ?? []) if (via.net !== zone.net) { body.push(ap(`C,${((via.diameter ?? rules.viaDiameter) + 2 * zc).toFixed(6)}`) + '*'); body.push(gx(via.x) + gy(via.y) + 'D03*'); }
          for (const pad of allPads) if (pad.type === 'npth') { body.push(ap(`C,${(pad.drill + 2 * zc).toFixed(6)}`) + '*'); body.push(gx(pad.x) + gy(pad.y) + 'D03*'); }
        }
        // The board edge clearance of the zone.
        const outline = boardOutline(project);
        for (const [a, b] of edges(outline)) line(a, b, 2 * rules.edgeClearance);
        body.push('%LPD*%');
      }
      for (const pad of allPads) if (pad.layers.includes(layer)) flashPad(pad);
      for (const track of project.tracks ?? []) if (track.layer === layer) for (let i = 1; i < track.points.length; i++) line(track.points[i - 1], track.points[i], track.width ?? rules.trackWidth);
      for (const via of project.vias ?? []) { body.push(ap(`C,${(via.diameter ?? rules.viaDiameter).toFixed(6)}`) + '*'); body.push(gx(via.x) + gy(via.y) + 'D03*'); }
    } else if (layer.endsWith('.Mask')) {
      const copper = side === 'bottom' ? 'B.Cu' : 'F.Cu';
      for (const pad of allPads) if (pad.layers.includes(copper) || (pad.type === 'npth')) flashPad(pad, rules.maskExpansion);
    } else if (layer.endsWith('.Paste')) {
      const copper = side === 'bottom' ? 'B.Cu' : 'F.Cu';
      for (const pad of allPads) if (pad.type === 'smd' && pad.layers.includes(copper) && pad.num !== '') flashPad(pad, 0);
    } else if (layer.endsWith('.SilkS')) {
      const masked = allPads.filter((pad) => pad.layers.includes(side === 'bottom' ? 'B.Cu' : 'F.Cu'));
      const clearOfPads = (a, b) => !masked.some((pad) => gap(pad.geom, { seg: [a, b], r: 0.06 }) < 0.1);
      for (const comp of project.components ?? []) {
        if ((comp.side ?? 'top') !== side) continue;
        const fp = footprintOf(comp);
        for (const [x1, y1, x2, y2] of fp.silk ?? []) { const a = place(comp, [x1, y1]), b = place(comp, [x2, y2]); if (clearOfPads(a, b)) line(a, b, 0.12); }
        if (fp.pin1) { const p = place(comp, [fp.pin1.x, fp.pin1.y]); body.push(ap('C,0.300000') + '*'); body.push(gx(p[0]) + gy(p[1]) + 'D03*'); }
        if (comp.hideRef !== true && fp.body?.kind !== 'none') {
          const at = refPosition(comp, fp);
          for (const stroke of textStrokes(comp.ref, at[0], at[1], 0.8, { rot: textAngle(comp.rot ?? 0), mirror: side === 'bottom' })) line(stroke[0], stroke[1], 0.12);
        }
      }
      for (const text of project.texts ?? []) if ((text.layer ?? 'F.SilkS') === layer) for (const stroke of textStrokes(text.text, text.x, text.y, text.size ?? 1.2, { rot: text.rot ?? 0, mirror: side === 'bottom' })) line(stroke[0], stroke[1], Math.max(0.12, (text.size ?? 1.2) * 0.12));
    } else if (layer === 'Edge.Cuts') {
      for (const [a, b] of edges(boardOutline(project))) line(a, b, 0.05);
      for (const cut of project.board?.cutouts ?? []) if (cut.length >= 3) for (const [a, b] of edges(cut)) line(a, b, 0.05);
    }
    lines.push('G04 Relay PCB Design*', '%TF.GenerationSoftware,Relay,PCB Design,1.0*%', `%TF.CreationDate,${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}*%`, `%TF.ProjectId,${String(project?.title ?? 'board').replace(/[^\w-]/g, '_')},1,rev1*%`, `%TF.FileFunction,${func}*%`, `%TF.FilePolarity,${layer.endsWith('.Mask') ? 'Negative' : 'Positive'}*%`, '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G01*');
    for (const [def, code] of apertures) { const [shape, params] = def.split(','); lines.push(`%ADD${code}${shape},${params}*%`); }
    lines.push(...body, 'M02*');
    return lines.join('\n') + '\n';
  }
  const textAngle = (rot) => { const r = ((rot % 360) + 360) % 360; return r > 90 && r <= 270 ? r - 180 : r; };
  function refPosition(comp, fp) {
    const c = fp.courtyard;
    const offset = comp.refAt ?? [c.x ?? 0, (c.y ?? 0) - c.h / 2 - 0.6];
    return place(comp, offset);
  }
  function excellon(project, plated = true) {
    const rules = rulesOf(project);
    const holes = [];
    for (const via of project.vias ?? []) if (plated) holes.push({ d: via.drill ?? rules.viaDrill, x: via.x, y: via.y });
    for (const pad of pads(project)) if (pad.drill && (pad.type === 'npth') === !plated) holes.push({ d: pad.drill, x: pad.x, y: pad.y });
    const tools = [...new Set(holes.map((h) => h.d.toFixed(3)))].sort((a, b) => a - b);
    const out = ['M48', '; DRILL file Relay PCB Design', `; FORMAT={-:-/ absolute / metric / decimal}`, `; #@! TF.FileFunction,${plated ? 'Plated,1,' + copperLayers(project).length + ',PTH' : 'NonPlated,1,' + copperLayers(project).length + ',NPTH'}`, 'FMAT,2', 'METRIC'];
    tools.forEach((d, i) => out.push(`T${i + 1}C${d}`));
    out.push('%', 'G90', 'G05');
    tools.forEach((d, i) => { out.push(`T${i + 1}`); for (const h of holes.filter((h) => h.d.toFixed(3) === d)) out.push(`X${h.x.toFixed(3)}Y${(-h.y).toFixed(3)}`); });
    out.push('T0', 'M30');
    return out.join('\n') + '\n';
  }
  const csv = (rows) => rows.map((row) => row.map((cell) => { const s = String(cell ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
  function bom(project) {
    const groups = new Map();
    for (const comp of project.components ?? []) {
      if (comp.dnp) continue;
      const fp = footprintOf(comp);
      if (['hole', 'none'].includes(fp.body?.kind)) continue;
      const key = [comp.value ?? '', comp.footprint ?? '', comp.mpn ?? ''].join('|');
      if (!groups.has(key)) groups.set(key, { comp, refs: [] });
      groups.get(key).refs.push(comp.ref);
    }
    const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    return csv([['Comment', 'Designator', 'Footprint', 'Quantity', 'Manufacturer Part', 'LCSC Part', 'Description'],
      ...[...groups.values()].sort((a, b) => natural(a.refs[0], b.refs[0])).map(({ comp, refs }) => [comp.value ?? '', refs.sort(natural).join(','), comp.footprint ?? '', refs.length, comp.mpn ?? '', comp.lcsc ?? '', comp.description ?? ''])]);
  }
  function placement(project) {
    return csv([['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation'], ...(project.components ?? []).filter((comp) => !['hole', 'none'].includes(footprintOf(comp).body?.kind)).map((comp) => [comp.ref, (comp.x ?? 0).toFixed(3) + 'mm', (-(comp.y ?? 0)).toFixed(3) + 'mm', comp.side === 'bottom' ? 'Bottom' : 'Top', String(((comp.rot ?? 0) % 360 + 360) % 360)])]);
  }
  // A KiCad board (format 20221018, KiCad 7 and newer open it) with footprints, nets, tracks, vias, zones and the outline.
  function kicad(project) {
    const rules = rulesOf(project);
    const layers = copperLayers(project);
    const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    const n = (v) => String(Math.round(v * 1e6) / 1e6);
    const uuid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16)));
    const netNames = ['', ...new Set((project.nets ?? []).map((net) => net.name))];
    const netNo = new Map(netNames.map((name, i) => [name, i]));
    const pinNet = netIndex(project);
    const out = [];
    out.push('(kicad_pcb (version 20221018) (generator relay)');
    out.push(`  (general (thickness ${n(project.board?.thickness ?? 1.6)}))`, '  (paper "A4")');
    const layerDefs = [[0, 'F.Cu', 'signal'], ...layers.slice(1, -1).map((name, i) => [i + 1, name, 'signal']), [31, 'B.Cu', 'signal'], [32, 'B.Adhes', 'user', 'B.Adhesive'], [33, 'F.Adhes', 'user', 'F.Adhesive'], [34, 'B.Paste', 'user'], [35, 'F.Paste', 'user'], [36, 'B.SilkS', 'user', 'B.Silkscreen'], [37, 'F.SilkS', 'user', 'F.Silkscreen'], [38, 'B.Mask', 'user'], [39, 'F.Mask', 'user'], [40, 'Dwgs.User', 'user', 'User.Drawings'], [44, 'Edge.Cuts', 'user'], [45, 'Margin', 'user'], [46, 'B.CrtYd', 'user', 'B.Courtyard'], [47, 'F.CrtYd', 'user', 'F.Courtyard'], [48, 'B.Fab', 'user'], [49, 'F.Fab', 'user']];
    out.push('  (layers', ...layerDefs.map(([i, name, type, user]) => `    (${i} ${q(name)} ${type}${user ? ' ' + q(user) : ''})`), '  )');
    out.push('  (setup (pad_to_mask_clearance 0) (pcbplotparams (layerselection 0x00010fc_ffffffff) (outputformat 1) (outputdirectory "gerbers/")))');
    netNames.forEach((name, i) => out.push(`  (net ${i} ${q(name)})`));
    for (const comp of project.components ?? []) {
      const fp = footprintOf(comp);
      const bottom = comp.side === 'bottom';
      const L = (name) => (bottom ? name.replace(/^F\./, 'B.') : name);
      const lib = /^(R|C|L)_\d{4}/.test(fp.name) ? { R: 'Resistor_SMD', C: 'Capacitor_SMD', L: 'Inductor_SMD' }[fp.name[0]] : fp.name.startsWith('PinHeader') ? 'Connector_PinHeader_2.54mm' : 'Relay';
      out.push(`  (footprint ${q(lib + ':' + fp.name)} (layer ${q(bottom ? 'B.Cu' : 'F.Cu')}) (at ${n(comp.x ?? 0)} ${n(comp.y ?? 0)}${comp.rot ? ' ' + n(comp.rot) : ''})`);
      out.push(`    (property "Reference" ${q(comp.ref)}) (property "Value" ${q(comp.value ?? '')})`);
      const c = fp.courtyard;
      out.push(`    (fp_text reference ${q(comp.ref)} (at ${n(c.x ?? 0)} ${n((c.y ?? 0) - c.h / 2 - 0.6)}${comp.rot ? ' ' + n(comp.rot) : ''}) (layer ${q(L('F.SilkS'))}) (effects (font (size 0.8 0.8) (thickness 0.12))${bottom ? ' (justify mirror)' : ''}))`);
      out.push(`    (fp_text value ${q(comp.value ?? '')} (at 0 ${n((c.y ?? 0) + c.h / 2 + 0.6)}${comp.rot ? ' ' + n(comp.rot) : ''}) (layer ${q(L('F.Fab'))}) (effects (font (size 0.8 0.8) (thickness 0.12))${bottom ? ' (justify mirror)' : ''}))`);
      for (const [x1, y1, x2, y2] of fp.silk ?? []) out.push(`    (fp_line (start ${n(x1)} ${n(y1)}) (end ${n(x2)} ${n(y2)}) (stroke (width 0.12) (type solid)) (layer ${q(L('F.SilkS'))}))`);
      out.push(`    (fp_rect (start ${n((c.x ?? 0) - c.w / 2)} ${n((c.y ?? 0) - c.h / 2)}) (end ${n((c.x ?? 0) + c.w / 2)} ${n((c.y ?? 0) + c.h / 2)}) (stroke (width 0.05) (type solid)) (fill none) (layer ${q(L('F.CrtYd'))}))`);
      for (const pad of fp.pads) {
        const net = pinNet.get(comp.ref + '.' + pad.num);
        const type = pad.type === 'smd' ? 'smd' : pad.type === 'npth' ? 'np_thru_hole' : 'thru_hole';
        const shape = pad.shape === 'roundrect' ? 'roundrect' : pad.shape;
        const padLayers = pad.type === 'smd' ? [L('F.Cu'), L('F.Paste'), L('F.Mask')] : ['*.Cu', '*.Mask'];
        const padRot = (comp.rot ?? 0) + (pad.rot ?? 0);
        out.push(`    (pad ${q(pad.num)} ${type} ${shape} (at ${n(pad.x)} ${n(pad.y)}${padRot ? ' ' + n(padRot) : ''}) (size ${n(pad.w)} ${n(pad.h)})${pad.drill ? ` (drill ${n(pad.drill)})` : ''} (layers ${padLayers.map(q).join(' ')})${shape === 'roundrect' ? ' (roundrect_rratio 0.25)' : ''}${net ? ` (net ${netNo.get(net)} ${q(net)})` : ''})`);
      }
      out.push('  )');
    }
    for (const [a, b] of edges(boardOutline(project))) out.push(`  (gr_line (start ${n(a[0])} ${n(a[1])}) (end ${n(b[0])} ${n(b[1])}) (stroke (width 0.05) (type default)) (layer "Edge.Cuts"))`);
    for (const text of project.texts ?? []) out.push(`  (gr_text ${q(text.text)} (at ${n(text.x)} ${n(text.y)}${text.rot ? ' ' + n(text.rot) : ''}) (layer ${q(text.layer ?? 'F.SilkS')}) (effects (font (size ${n(text.size ?? 1.2)} ${n(text.size ?? 1.2)}) (thickness ${n((text.size ?? 1.2) * 0.15)}))))`);
    for (const track of project.tracks ?? []) for (let i = 1; i < (track.points ?? []).length; i++) out.push(`  (segment (start ${n(track.points[i - 1][0])} ${n(track.points[i - 1][1])}) (end ${n(track.points[i][0])} ${n(track.points[i][1])}) (width ${n(track.width ?? rules.trackWidth)}) (layer ${q(track.layer ?? 'F.Cu')}) (net ${netNo.get(track.net ?? '') ?? 0}) (tstamp ${uuid()}))`);
    for (const via of project.vias ?? []) out.push(`  (via (at ${n(via.x)} ${n(via.y)}) (size ${n(via.diameter ?? rules.viaDiameter)}) (drill ${n(via.drill ?? rules.viaDrill)}) (layers "F.Cu" "B.Cu") (net ${netNo.get(via.net ?? '') ?? 0}) (tstamp ${uuid()}))`);
    for (const zone of project.zones ?? []) {
      if ((zone.polygon?.length ?? 0) < 3) continue;
      out.push(`  (zone (net ${netNo.get(zone.net ?? '') ?? 0}) (net_name ${q(zone.net ?? '')}) (layer ${q(zone.layer ?? 'B.Cu')}) (tstamp ${uuid()}) (hatch edge 0.5)`);
      out.push(`    (connect_pads (clearance ${n(rules.zoneClearance)})) (min_thickness 0.25) (filled_areas_thickness no)`);
      out.push(`    (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5))`);
      out.push(`    (polygon (pts ${zone.polygon.map(([x, y]) => `(xy ${n(x)} ${n(y)})`).join(' ')}))`, '  )');
    }
    out.push(')');
    return out.join('\n') + '\n';
  }
  // Everything a factory (JLCPCB, PCBWay, OSH Park) needs, as named files.
  function fabricationFiles(project) {
    const base = String(project?.title || 'board').replace(/[^\w-]+/g, '_');
    const layers = copperLayers(project);
    const ext = { 'F.Cu': 'GTL', 'B.Cu': 'GBL', 'In1.Cu': 'G2', 'In2.Cu': 'G3', 'In3.Cu': 'G4', 'In4.Cu': 'G5', 'F.Mask': 'GTS', 'B.Mask': 'GBS', 'F.Paste': 'GTP', 'B.Paste': 'GBP', 'F.SilkS': 'GTO', 'B.SilkS': 'GBO', 'Edge.Cuts': 'GM1' };
    const files = {};
    for (const layer of [...layers, 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'Edge.Cuts']) files[`${base}-${layer.replace('.', '_')}.${ext[layer]}`] = gerber(project, layer);
    files[`${base}-PTH.drl`] = excellon(project, true);
    if (pads(project).some((pad) => pad.type === 'npth')) files[`${base}-NPTH.drl`] = excellon(project, false);
    return files;
  }

  const api = { copperLayers, rulesOf, DEFAULT_RULES, boardOutline, pads, trackSegments, viaItems, connectivity, drc, erc, autoroute, autorouteBest, gerber, excellon, bom, placement, kicad, fabricationFiles, textStrokes, refPosition, textAngle, place, rectPoly, inPoly, pointSeg, gap, footprintOf, netIndex };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.relayPcbEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
