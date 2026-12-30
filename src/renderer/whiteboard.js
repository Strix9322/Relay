// Whiteboard mode: chat on the left, a vector whiteboard on the right.
(() => {
  const byId = (id) => document.getElementById(id);
  const panel = byId('whiteboard-panel');
  const canvas = byId('board-canvas');
  const stage = byId('board-stage');
  const textBox = byId('board-text');
  const empty = byId('board-empty');
  const modeButton = byId('whiteboard-mode');
  const widthInput = byId('board-width');
  const workspace = document.querySelector('.workspace');
  const context = canvas.getContext('2d');

  const palette = ['#1b1b1f', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5'];
  const backgrounds = ['dots', 'grid', 'lines', 'blank'];
  const extraShapes = ['rounded', 'pill', 'hexagon', 'parallelogram', 'cylinder', 'cloud', 'star', 'bubble'];
  const boxShapes = ['rect', 'ellipse', 'diamond', 'triangle', ...extraShapes];
  const strokes = ['pen', 'highlighter'];
  const hasBox = (type) => boxShapes.includes(type) || type === 'line' || type === 'arrow' || type === 'image';
  const state = { objects: [], undo: [], redo: [], tool: 'pen', color: palette[0], width: 3, fill: false, dash: false,
    view: { x: 0, y: 0, scale: 1 }, background: 'dots', paper: '#ffffff', selection: [] };
  let draft = null; // object being drawn
  let animBase = null; // while the AI draws or moves things: what the board shows (instead of the objects), step by step
  let aiDraft = null; // the part of the AI's current object that is drawn so far
  let gesture = null; // pointer gesture in progress
  let spaceDown = false;
  let frame = 0;
  let editing = null;
  let lastTool = 'pen';

  // ----- Persistence: one board per conversation -----
  const legacyKey = 'relay-whiteboard-v1';
  const indexKey = 'relay-whiteboard-index';
  const maxBoards = 60;
  let activeConversation = null;
  let activeKey = null; // localStorage key of the board on screen (null for incognito chats)
  let dirty = false;

  const readStore = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
  function boardKeyFor(conversation) {
    if (conversation.incognito) return null;
    if (!conversation.boardId) {
      conversation.boardId = crypto.randomUUID();
      if (typeof saveConversations === 'function') queueMicrotask(saveConversations);
    }
    return 'relay-whiteboard:' + conversation.boardId;
  }

  // Pasted pictures are too big for localStorage, so their pixels live in IndexedDB and the board only keeps a key.
  const imageDb = (() => {
    let opened;
    const open = () => opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('relay-whiteboard-images', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('images');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const run = async (mode, work) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('images', mode);
        const request = work(transaction.objectStore('images'));
        transaction.oncomplete = () => resolve(request?.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    };
    return {
      put: (key, value) => run('readwrite', (store) => store.put(value, key)),
      get: (key) => run('readonly', (store) => store.get(key)),
      keys: () => run('readonly', (store) => store.getAllKeys()),
      remove: (key) => run('readwrite', (store) => store.delete(key)),
    };
  })();
  const stored = new Set();
  function persistImage(item) {
    if (!item.src || !item.key || stored.has(item.key)) return;
    stored.add(item.key);
    imageDb.put(item.key, item.src).catch(() => stored.delete(item.key));
  }
  // Pictures nobody refers to any more (deleted boards, removed images) are dropped once per start.
  async function sweepImages() {
    try {
      const keys = await imageDb.keys();
      if (!keys.length) return;
      const used = new Set();
      for (const key of readStore(indexKey) ?? []) for (const item of readStore(key)?.objects ?? []) if (item?.key) used.add(item.key);
      for (const key of keys) if (!used.has(key) && !stored.has(key)) imageDb.remove(key).catch(() => {});
    } catch { /* nothing to clean */ }
  }
  setTimeout(sweepImages, 8000);

  function writeBoard() {
    clearTimeout(save.timer);
    if (!dirty) return;
    dirty = false;
    const data = { objects: state.objects, view: state.view, background: state.background, paper: state.paper };
    if (!activeKey) { if (activeConversation) activeConversation.boardData = structuredClone(data); return; }
    try {
      for (const item of state.objects) if (item.type === 'image') persistImage(item);
      const slim = { ...data, objects: state.objects.map((item) => item.type === 'image' && item.key ? { ...item, src: undefined } : item) };
      localStorage.setItem(activeKey, JSON.stringify(slim));
      // Remember which boards were used last and drop the oldest ones.
      const order = (readStore(indexKey) ?? []).filter((key) => key !== activeKey);
      order.unshift(activeKey);
      for (const old of order.splice(maxBoards)) localStorage.removeItem(old);
      localStorage.setItem(indexKey, JSON.stringify(order));
    } catch { /* storage full or blocked: the board stays in memory */ }
  }
  function save() {
    dirty = true;
    clearTimeout(save.timer);
    save.timer = setTimeout(writeBoard, 400);
  }
  function resetView(saved) {
    state.objects = Array.isArray(saved?.objects) ? saved.objects.filter((item) => item && typeof item.type === 'string') : [];
    state.view = saved?.view && Number.isFinite(saved.view.scale) ? saved.view : { x: 0, y: 0, scale: 1 };
    if (backgrounds.includes(saved?.background)) state.background = saved.background;
    state.paper = /^#[0-9a-f]{6}$/i.test(saved?.paper ?? '') ? saved.paper : '#ffffff';
    state.undo = [];
    state.redo = [];
    state.selection = [];
    for (const item of state.objects) {
      if (item.type === 'image' && !item.src && item.key) imageDb.get(item.key).then((src) => { if (src) { item.src = src; redraw(); } }).catch(() => {});
    }
  }
  // Shows the board that belongs to the conversation that is open now.
  function loadForConversation() {
    const conversation = typeof currentConversation === 'undefined' ? null : currentConversation;
    if (!conversation) return;
    activeConversation = conversation;
    activeKey = boardKeyFor(conversation);
    let saved = activeKey ? readStore(activeKey) : conversation.boardData;
    if (!saved && activeKey) {
      // The single board from before boards were per conversation moves into the first chat that is opened.
      const legacy = readStore(legacyKey);
      if (legacy) { saved = legacy; try { localStorage.removeItem(legacyKey); } catch { /* keep it */ } dirty = true; }
    }
    resetView(saved);
    if (dirty) writeBoard();
  }
  loadForConversation();
  // A whiteboard tab can own its board (an id of its own); then switching conversations leaves it alone.
  // Without an id the board follows the open conversation, as it always did.
  let ownedBoard = null;
  function attachBoard(id) {
    const next = id || null;
    if (next === ownedBoard) return;
    finishText();
    gesture = null;
    draft = null;
    writeBoard();
    ownedBoard = next;
    if (next) {
      activeConversation = typeof currentConversation === 'undefined' ? null : currentConversation;
      activeKey = 'relay-whiteboard:' + next;
      resetView(readStore(activeKey));
    } else loadForConversation();
    syncToolbar();
    redraw();
  }
  // Conversation switched (another chat, a new chat): keep the old board, show the new one.
  document.addEventListener('relay:conversation', () => {
    if (ownedBoard) return;
    finishText();
    gesture = null;
    draft = null;
    writeBoard();
    loadForConversation();
    syncToolbar();
    redraw();
  });

  // ----- Pictures -----
  const pictures = new Map();
  function pictureFor(item) {
    if (!item.src) return null;
    const id = item.key ?? item.id;
    let entry = pictures.get(id);
    if (!entry || entry.src !== item.src) {
      const img = new Image();
      entry = { img, src: item.src, done: new Promise((resolve) => { img.onload = img.onerror = () => { redraw(); resolve(); }; }) };
      img.src = item.src;
      pictures.set(id, entry);
    }
    return entry;
  }
  const imagesReady = () => Promise.race([
    Promise.all(state.objects.filter((item) => item.type === 'image').map((item) => pictureFor(item)?.done)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);

  // ----- Geometry helpers -----
  const uid = () => Math.random().toString(36).slice(2, 10);
  const toWorld = (event) => {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left - state.view.x) / state.view.scale, (event.clientY - rect.top - state.view.y) / state.view.scale];
  };
  const centerOfView = () => [(canvas.clientWidth / 2 - state.view.x) / state.view.scale, (canvas.clientHeight / 2 - state.view.y) / state.view.scale];
  const textLines = (item) => String(item.text).split('\n');
  function textBox2(item) {
    context.font = `${item.size}px "Segoe UI", system-ui, sans-serif`;
    const lines = textLines(item);
    return { x: item.x, y: item.y, w: Math.max(...lines.map((line) => context.measureText(line).width), 8), h: lines.length * item.size * 1.3 };
  }
  function bounds(item) {
    let box;
    if (strokes.includes(item.type)) {
      const xs = item.points.map((point) => point[0]);
      const ys = item.points.map((point) => point[1]);
      box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    } else if (item.type === 'text') box = textBox2(item);
    else box = { x: Math.min(item.x1, item.x2), y: Math.min(item.y1, item.y2), w: Math.abs(item.x2 - item.x1), h: Math.abs(item.y2 - item.y1) };
    const pad = (item.width ?? 0) / 2;
    return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
  }
  function union(boxes) {
    const minX = Math.min(...boxes.map((box) => box.x));
    const minY = Math.min(...boxes.map((box) => box.y));
    return { x: minX, y: minY, w: Math.max(...boxes.map((box) => box.x + box.w)) - minX, h: Math.max(...boxes.map((box) => box.y + box.h)) - minY };
  }
  function segmentDistance(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function shapePath(item) {
    const x = Math.min(item.x1, item.x2);
    const y = Math.min(item.y1, item.y2);
    const w = Math.abs(item.x2 - item.x1);
    const h = Math.abs(item.y2 - item.y1);
    const path = new Path2D();
    if (item.type === 'rect') path.rect(x, y, w, h);
    else if (item.type === 'ellipse') path.ellipse(x + w / 2, y + h / 2, Math.max(w / 2, 0.5), Math.max(h / 2, 0.5), 0, 0, Math.PI * 2);
    else if (item.type === 'diamond') { path.moveTo(x + w / 2, y); path.lineTo(x + w, y + h / 2); path.lineTo(x + w / 2, y + h); path.lineTo(x, y + h / 2); path.closePath(); }
    else if (item.type === 'rounded') path.roundRect(x, y, w, h, Math.min(w, h) * 0.22);
    else if (item.type === 'pill') path.roundRect(x, y, w, h, Math.min(w, h) / 2);
    else if (item.type === 'hexagon') { const k = Math.min(w * 0.25, h * 0.5); path.moveTo(x + k, y); path.lineTo(x + w - k, y); path.lineTo(x + w, y + h / 2); path.lineTo(x + w - k, y + h); path.lineTo(x + k, y + h); path.lineTo(x, y + h / 2); path.closePath(); }
    else if (item.type === 'parallelogram') { const k = w * 0.22; path.moveTo(x + k, y); path.lineTo(x + w, y); path.lineTo(x + w - k, y + h); path.lineTo(x, y + h); path.closePath(); }
    else if (item.type === 'cylinder') { const r = Math.min(h * 0.14, w * 0.5); path.moveTo(x, y + r); path.ellipse(x + w / 2, y + r, w / 2, r, 0, Math.PI, 0); path.lineTo(x + w, y + h - r); path.ellipse(x + w / 2, y + h - r, w / 2, r, 0, 0, Math.PI); path.closePath(); path.moveTo(x, y + r); path.ellipse(x + w / 2, y + r, w / 2, r, 0, Math.PI, Math.PI * 3); }
    else if (item.type === 'cloud') { path.moveTo(x + w * 0.25, y + h * 0.85); path.bezierCurveTo(x - w * 0.05, y + h * 0.85, x - w * 0.03, y + h * 0.42, x + w * 0.22, y + h * 0.45); path.bezierCurveTo(x + w * 0.16, y + h * 0.05, x + w * 0.55, y - h * 0.02, x + w * 0.58, y + h * 0.28); path.bezierCurveTo(x + w * 0.72, y + h * 0.05, x + w * 1.02, y + h * 0.2, x + w * 0.88, y + h * 0.5); path.bezierCurveTo(x + w * 1.08, y + h * 0.62, x + w * 0.98, y + h * 0.9, x + w * 0.75, y + h * 0.85); path.closePath(); }
    else if (item.type === 'star') { for (let index = 0; index < 10; index++) { const angle = -Math.PI / 2 + index * Math.PI / 5; const radius = index % 2 ? 0.2 : 0.5; const px = x + w / 2 + Math.cos(angle) * radius * w * 1.0; const py = y + h / 2 + Math.sin(angle) * radius * h * 1.0; if (index) path.lineTo(px, py); else path.moveTo(px, py); } path.closePath(); }
    else if (item.type === 'bubble') { const r = Math.min(w, h) * 0.18; const bh = h * 0.8; path.roundRect(x, y, w, bh, r); path.moveTo(x + w * 0.22, y + bh); path.lineTo(x + w * 0.16, y + h); path.lineTo(x + w * 0.4, y + bh); }
    else { path.moveTo(x + w / 2, y); path.lineTo(x + w, y + h); path.lineTo(x, y + h); path.closePath(); }
    return path;
  }
  const probe = document.createElement('canvas').getContext('2d');
  function hit(item, x, y, radius) {
    const slack = radius + (item.width ?? 2) / 2;
    if (strokes.includes(item.type)) {
      const points = item.points;
      if (points.length === 1) return Math.hypot(x - points[0][0], y - points[0][1]) <= slack;
      for (let index = 1; index < points.length; index++) {
        if (segmentDistance(x, y, points[index - 1][0], points[index - 1][1], points[index][0], points[index][1]) <= slack) return true;
      }
      if (item.closed && points.length > 2) {
        if (segmentDistance(x, y, points.at(-1)[0], points.at(-1)[1], points[0][0], points[0][1]) <= slack) return true;
        if (item.fill) {
          let inside = false;
          for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
            if ((points[a][1] > y) !== (points[b][1] > y) && x < ((points[b][0] - points[a][0]) * (y - points[a][1])) / (points[b][1] - points[a][1]) + points[a][0]) inside = !inside;
          }
          if (inside) return true;
        }
      }
      return false;
    }
    if (item.type === 'line' || item.type === 'arrow') return segmentDistance(x, y, item.x1, item.y1, item.x2, item.y2) <= slack;
    if (boxShapes.includes(item.type)) {
      const path = shapePath(item);
      probe.lineWidth = Math.max(slack * 2, 1);
      return (Boolean(item.fill) && probe.isPointInPath(path, x, y)) || probe.isPointInStroke(path, x, y);
    }
    if (item.type === 'image') {
      const box = bounds({ ...item, width: 0 });
      return x >= box.x - radius && x <= box.x + box.w + radius && y >= box.y - radius && y <= box.y + box.h + radius;
    }
    if (item.type === 'text') {
      const box = textBox2(item);
      return x >= box.x - radius && x <= box.x + box.w + radius && y >= box.y - radius && y <= box.y + box.h + radius;
    }
    return false;
  }
  const topItemAt = (x, y, radius) => [...state.objects].reverse().find((item) => hit(item, x, y, radius));
  function translated(item, dx, dy) {
    const copy = structuredClone(item);
    if (copy.points) copy.points = copy.points.map(([px, py]) => [px + dx, py + dy]);
    else if (copy.type === 'text') { copy.x += dx; copy.y += dy; } else { copy.x1 += dx; copy.x2 += dx; copy.y1 += dy; copy.y2 += dy; }
    return copy;
  }
  // Maps an item from one rectangle onto another (resizing a selection).
  function transformed(item, from, to) {
    const sx = from.w > 1e-6 ? to.w / from.w : 1;
    const sy = from.h > 1e-6 ? to.h / from.h : 1;
    const mx = (value) => to.x + (value - from.x) * sx;
    const my = (value) => to.y + (value - from.y) * sy;
    const copy = structuredClone(item);
    if (copy.points) copy.points = copy.points.map(([px, py]) => [mx(px), my(py)]);
    else if (copy.type === 'text') { copy.x = mx(copy.x); copy.y = my(copy.y); copy.size = Math.max(6, copy.size * (sx + sy) / 2); } else {
      copy.x1 = mx(copy.x1); copy.x2 = mx(copy.x2); copy.y1 = my(copy.y1); copy.y2 = my(copy.y2);
    }
    return copy;
  }

  // ----- Selection -----
  const selected = () => state.objects.filter((item) => state.selection.includes(item.id));
  const selectionBox = () => { const items = selected(); return items.length ? union(items.map(bounds)) : null; };
  function select(ids) {
    state.selection = ids;
    syncToolbar();
    redraw();
  }
  const handleDirs = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
  const handleCursors = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
  const handlePoint = (box, [dx, dy]) => [box.x + (dx + 1) / 2 * box.w, box.y + (dy + 1) / 2 * box.h];
  // A lone shape or line can be stretched from any side; pictures, text and groups only keep their proportions.
  function proportional() {
    const items = selected();
    return items.length > 1 || items[0]?.type === 'image' || items[0]?.type === 'text';
  }
  const handleNames = () => proportional() ? ['nw', 'ne', 'se', 'sw'] : Object.keys(handleDirs);
  function handleAt(x, y) {
    const box = selectionBox();
    if (!box) return null;
    const reach = 9 / state.view.scale;
    return handleNames().find((name) => {
      const [hx, hy] = handlePoint(box, handleDirs[name]);
      return Math.abs(x - hx) <= reach && Math.abs(y - hy) <= reach;
    }) ?? null;
  }
  function resizedBox(old, dir, px, py, lock) {
    const min = 6 / state.view.scale;
    let { x, y, w, h } = old;
    if (dir[0] === 1) w = Math.max(min, px - old.x);
    else if (dir[0] === -1) { x = Math.min(px, old.x + old.w - min); w = old.x + old.w - x; }
    if (dir[1] === 1) h = Math.max(min, py - old.y);
    else if (dir[1] === -1) { y = Math.min(py, old.y + old.h - min); h = old.y + old.h - y; }
    if (lock && dir[0] && dir[1] && old.w > 0 && old.h > 0) {
      const factor = Math.max(w / old.w, h / old.h);
      w = old.w * factor;
      h = old.h * factor;
      if (dir[0] === -1) x = old.x + old.w - w;
      if (dir[1] === -1) y = old.y + old.h - h;
    }
    return { x, y, w, h };
  }

  // ----- Drawing -----
  function drawItem(ctx, item) {
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle = item.color;
    ctx.lineWidth = item.width;
    if (item.type === 'highlighter') { ctx.globalAlpha = 0.32; ctx.lineWidth = item.width * 4; ctx.lineCap = 'butt'; }
    if (item.dash && item.type !== 'pen' && item.type !== 'highlighter') ctx.setLineDash([item.width * 3, item.width * 2.2]);
    if (item.type === 'pen' || item.type === 'highlighter') {
      const points = item.points;
      ctx.beginPath();
      if (points.length === 1) { ctx.arc(points[0][0], points[0][1], ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); }
      else if (item.closed && points.length > 2) {
        // An irregular shape: the outline closes on itself (rounded between the points, or with straight edges), optionally filled.
        const count = points.length;
        if (item.sharp) { ctx.moveTo(points[0][0], points[0][1]); for (let index = 1; index < count; index++) ctx.lineTo(points[index][0], points[index][1]); } else {
          ctx.moveTo((points[count - 1][0] + points[0][0]) / 2, (points[count - 1][1] + points[0][1]) / 2);
          for (let index = 0; index < count; index++) {
            const next = points[(index + 1) % count];
            ctx.quadraticCurveTo(points[index][0], points[index][1], (points[index][0] + next[0]) / 2, (points[index][1] + next[1]) / 2);
          }
        }
        ctx.closePath();
        if (item.fill) { ctx.fillStyle = item.fill; ctx.fill(); }
        ctx.stroke();
      } else {
        ctx.moveTo(points[0][0], points[0][1]);
        if (item.sharp) for (let index = 1; index < points.length; index++) ctx.lineTo(points[index][0], points[index][1]);
        else {
          for (let index = 1; index < points.length - 1; index++) {
            const midX = (points[index][0] + points[index + 1][0]) / 2;
            const midY = (points[index][1] + points[index + 1][1]) / 2;
            ctx.quadraticCurveTo(points[index][0], points[index][1], midX, midY);
          }
          const last = points.at(-1);
          ctx.lineTo(last[0], last[1]);
        }
        ctx.stroke();
      }
    } else if (item.type === 'line' || item.type === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(item.x1, item.y1);
      ctx.lineTo(item.x2, item.y2);
      ctx.stroke();
      if (item.type === 'arrow') {
        const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
        const head = 10 + item.width * 2.2;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(item.x2 - head * Math.cos(angle - 0.45), item.y2 - head * Math.sin(angle - 0.45));
        ctx.lineTo(item.x2, item.y2);
        ctx.lineTo(item.x2 - head * Math.cos(angle + 0.45), item.y2 - head * Math.sin(angle + 0.45));
        ctx.stroke();
      }
    } else if (boxShapes.includes(item.type)) {
      const path = shapePath(item);
      if (item.fill) { ctx.fillStyle = item.fill; ctx.fill(path); }
      ctx.stroke(path);
    } else if (item.type === 'image') {
      const entry = pictureFor(item);
      const box = bounds({ ...item, width: 0 });
      if (entry?.img.complete && entry.img.naturalWidth) ctx.drawImage(entry.img, box.x, box.y, box.w, box.h);
      else { ctx.fillStyle = '#e4e7ec'; ctx.fillRect(box.x, box.y, box.w, box.h); }
    } else if (item.type === 'text') {
      ctx.font = `${item.size}px "Segoe UI", system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      textLines(item).forEach((line, index) => ctx.fillText(line, item.x, item.y + index * item.size * 1.3));
    }
    ctx.restore();
  }

  const isDark = (hex) => {
    const value = parseInt(hex.slice(1), 16);
    return ((value >> 16) * 0.299 + ((value >> 8) & 255) * 0.587 + (value & 255) * 0.114) < 110;
  };
  function drawBackground(ctx, width, height) {
    const { x, y, scale } = state.view;
    ctx.fillStyle = state.paper;
    ctx.fillRect(0, 0, width, height);
    if (state.background === 'blank') return;
    const step = 28 * scale;
    if (step < 7) return;
    const startX = ((x % step) + step) % step;
    const startY = ((y % step) + step) % step;
    ctx.fillStyle = ctx.strokeStyle = isDark(state.paper) ? '#5b616d' : '#c9ced6';
    ctx.lineWidth = 1;
    if (state.background === 'dots') {
      for (let px = startX; px < width; px += step) for (let py = startY; py < height; py += step) ctx.fillRect(px - 0.75, py - 0.75, 1.5, 1.5);
    } else if (state.background === 'grid') {
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      for (let px = startX; px < width; px += step) { ctx.moveTo(Math.round(px) + 0.5, 0); ctx.lineTo(Math.round(px) + 0.5, height); }
      for (let py = startY; py < height; py += step) { ctx.moveTo(0, Math.round(py) + 0.5); ctx.lineTo(width, Math.round(py) + 0.5); }
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else {
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      for (let py = startY; py < height; py += step) { ctx.moveTo(0, Math.round(py) + 0.5); ctx.lineTo(width, Math.round(py) + 0.5); }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function render() {
    frame = 0;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawBackground(context, width, height);
    context.save();
    context.translate(state.view.x, state.view.y);
    context.scale(state.view.scale, state.view.scale);
    for (const item of animBase ?? state.objects) if (!(editing && item.id === editing.id)) drawItem(context, item);
    if (draft) drawItem(context, draft);
    if (aiDraft) drawItem(context, aiDraft);
    const chosen = selected();
    if (chosen.length && !editing) {
      const unit = 1 / state.view.scale;
      context.strokeStyle = '#4c8dff';
      context.lineWidth = 1.5 * unit;
      context.setLineDash([6 * unit, 4 * unit]);
      if (chosen.length > 1) for (const item of chosen) { const box = bounds(item); context.strokeRect(box.x, box.y, box.w, box.h); }
      const box = union(chosen.map(bounds));
      context.strokeRect(box.x - 3 * unit, box.y - 3 * unit, box.w + 6 * unit, box.h + 6 * unit);
      context.setLineDash([]);
      context.fillStyle = '#ffffff';
      context.lineWidth = 1.5 * unit;
      const size = 8 * unit;
      for (const name of handleNames()) {
        const [hx, hy] = handlePoint(box, handleDirs[name]);
        context.fillRect(hx - size / 2, hy - size / 2, size, size);
        context.strokeRect(hx - size / 2, hy - size / 2, size, size);
      }
    }
    if (gesture?.rect) {
      const { x1, y1, x2, y2 } = gesture.rect;
      context.fillStyle = '#4c8dff22';
      context.strokeStyle = '#4c8dff';
      context.lineWidth = 1 / state.view.scale;
      context.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      context.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    }
    context.restore();
    empty.hidden = state.objects.length > 0 || Boolean(draft) || Boolean(editing);
    byId('board-zoom').textContent = Math.round(state.view.scale * 100) + '%';
    byId('board-undo').disabled = !state.undo.length;
    byId('board-redo').disabled = !state.redo.length;
  }
  const redraw = () => { if (!frame) frame = requestAnimationFrame(render); };

  // The pointer is a dot that shows the real size and colour of the pen (a ring for the eraser).
  function updateCursor() {
    const { tool, color, width, view } = state;
    let svg = null;
    if (['pen', 'line', 'arrow', 'highlighter', ...boxShapes].includes(tool)) {
      const diameter = tool === 'highlighter' ? width * 4 * view.scale : tool === 'pen' ? width * view.scale : 4;
      const size = Math.min(Math.max(Math.round(diameter), 6), 64);
      const box = size + 4;
      svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}"><circle cx="${box / 2}" cy="${box / 2}" r="${size / 2}" fill="${color}" fill-opacity="${tool === 'highlighter' ? 0.5 : 1}" stroke="#ffffff" stroke-width="1.5"/><circle cx="${box / 2}" cy="${box / 2}" r="${size / 2 + 0.75}" fill="none" stroke="#00000055" stroke-width="1"/></svg>`;
      canvas.style.setProperty('--board-cursor', `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${box / 2} ${box / 2}, crosshair`);
    } else if (tool === 'eraser') {
      const size = Math.min(Math.max(Math.round((8 + width * 1.5) * 2 * view.scale), 14), 120);
      const box = size + 4;
      svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}"><circle cx="${box / 2}" cy="${box / 2}" r="${size / 2}" fill="#ffffff80" stroke="#555" stroke-width="1.5"/></svg>`;
      canvas.style.setProperty('--board-cursor', `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${box / 2} ${box / 2}, cell`);
    } else canvas.style.removeProperty('--board-cursor');
  }

  // ----- History -----
  const snapshot = () => ({ objects: state.objects, paper: state.paper });
  function commit(next, { keepRedo = false, paper } = {}) {
    state.undo.push(snapshot());
    if (state.undo.length > 150) state.undo.shift();
    if (!keepRedo) state.redo = [];
    state.objects = next;
    if (paper) state.paper = paper;
    save();
    redraw();
  }
  function restore(entry) {
    state.objects = entry.objects;
    state.paper = entry.paper;
    state.selection = state.selection.filter((id) => state.objects.some((item) => item.id === id));
    syncToolbar();
    save();
    redraw();
  }
  function undo() {
    if (!state.undo.length) return;
    finishText();
    state.redo.push(snapshot());
    restore(state.undo.pop());
  }
  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshot());
    restore(state.redo.pop());
  }

  // ----- Text -----
  function placeText(item, x, y) {
    finishText();
    editing = item ?? { id: uid(), type: 'text', x, y, color: state.color, size: 14 + state.width * 3, text: '' };
    editing.isNew = !item;
    const rect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    textBox.hidden = false;
    textBox.value = editing.text;
    textBox.style.left = rect.left - stageRect.left + state.view.x + editing.x * state.view.scale + 'px';
    textBox.style.top = rect.top - stageRect.top + state.view.y + editing.y * state.view.scale + 'px';
    textBox.style.font = `${editing.size * state.view.scale}px "Segoe UI", system-ui, sans-serif`;
    textBox.style.lineHeight = '1.3';
    textBox.style.color = editing.color;
    textBox.rows = Math.max(1, editing.text.split('\n').length);
    requestAnimationFrame(() => textBox.focus());
    redraw();
  }
  function finishText() {
    if (!editing) return;
    const item = editing;
    editing = null;
    textBox.hidden = true;
    const text = textBox.value.replace(/\s+$/g, '');
    if (item.isNew) {
      if (text) commit([...state.objects, { ...item, text, isNew: undefined }]);
    } else if (!text) commit(state.objects.filter((entry) => entry.id !== item.id));
    else if (text !== item.text) commit(state.objects.map((entry) => entry.id === item.id ? { ...item, text, isNew: undefined } : entry));
    redraw();
  }
  textBox.addEventListener('input', () => { textBox.rows = Math.max(1, textBox.value.split('\n').length); });
  textBox.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') { textBox.value = editing?.isNew ? '' : editing?.text ?? ''; finishText(); canvas.focus(); }
    else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); finishText(); canvas.focus(); }
  });
  textBox.addEventListener('blur', finishText);

  // ----- Pointer handling -----
  const isShape = (tool) => ['line', 'arrow', ...boxShapes].includes(tool);
  const toHex = (r, g, b) => '#' + [r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('');
  // On Linux a middle click pastes the selected text (the X11 "primary selection"). The middle button pans the board here,
  // so it must never paste: a stray piece of text from anywhere else would land on the board.
  let lastMiddle = 0;
  for (const type of ['mousedown', 'mouseup', 'auxclick']) canvas.addEventListener(type, (event) => { if (event.button === 1) { lastMiddle = Date.now(); event.preventDefault(); } });
  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
    canvas.focus();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic or already released pointer */ }
    const [x, y] = toWorld(event);
    const tool = event.button === 1 || spaceDown ? 'hand' : state.tool;
    gesture = { id: event.pointerId, tool, startX: x, startY: y, screenX: event.clientX, screenY: event.clientY, view: { ...state.view } };
    if (tool === 'hand') { canvas.dataset.cursor = 'grabbing'; return; }
    if (tool === 'text') { gesture = null; const existing = [...state.objects].reverse().find((item) => item.type === 'text' && hit(item, x, y, 4)); placeText(existing, x, y); return; }
    finishText();
    if (tool === 'pen' || tool === 'highlighter') {
      draft = { id: uid(), type: tool, color: state.color, width: state.width, points: [[x, y]] };
    } else if (isShape(tool)) {
      draft = { id: uid(), type: tool, color: state.color, width: state.width, x1: x, y1: y, x2: x, y2: y };
      if (state.dash) draft.dash = true;
      if (state.fill && boxShapes.includes(tool)) draft.fill = state.color;
    } else if (tool === 'eraser') {
      gesture.erased = new Set();
      eraseAt(x, y);
    } else if (tool === 'bucket') {
      gesture = null;
      paintAt(x, y, event.altKey);
      return;
    } else if (tool === 'picker') {
      gesture = null;
      pickColor(event);
      return;
    } else if (tool === 'select') startSelect(event, x, y);
    redraw();
  });

  function startSelect(event, x, y) {
    const handle = handleAt(x, y);
    if (handle) {
      const box = selectionBox();
      gesture.mode = 'resize';
      gesture.handle = handle;
      gesture.box = box;
      gesture.snapshot = state.objects;
      gesture.originals = new Map(selected().map((item) => [item.id, item]));
      gesture.lock = proportional();
      return;
    }
    const found = topItemAt(x, y, 6 / state.view.scale);
    if (found) {
      if (event.shiftKey) {
        select(state.selection.includes(found.id) ? state.selection.filter((id) => id !== found.id) : [...state.selection, found.id]);
        gesture = null;
        return;
      }
      if (!state.selection.includes(found.id)) select([found.id]);
      gesture.mode = 'move';
      gesture.snapshot = state.objects;
      gesture.originals = new Map(selected().map((item) => [item.id, item]));
      return;
    }
    if (!event.shiftKey) select([]);
    gesture.mode = 'marquee';
    gesture.base = state.selection;
    gesture.rect = { x1: x, y1: y, x2: x, y2: y };
  }

  // The paint bucket fills a closed shape, recolours anything else, and colours the paper when it hits empty space.
  function paintAt(x, y, remove) {
    // A shape counts as hit anywhere inside it, not only on its outline: that is what the bucket is for.
    const radius = 4 / state.view.scale;
    const found = [...state.objects].reverse().find((item) => hit(item, x, y, radius) || (boxShapes.includes(item.type) && probe.isPointInPath(shapePath(item), x, y)));
    if (!found) { if (state.color !== state.paper) commit(state.objects, { paper: state.color }); return; }
    const next = boxShapes.includes(found.type)
      ? { ...found, fill: remove ? undefined : state.color }
      : found.type === 'image' ? found : { ...found, color: state.color };
    if (JSON.stringify(next) !== JSON.stringify(found)) commit(state.objects.map((item) => item.id === found.id ? next : item));
  }
  // The eyedropper reads the colour of the pixel under the pointer, pictures included.
  function pickColor(event) {
    render();
    const rect = canvas.getBoundingClientRect();
    const ratio = canvas.width / canvas.clientWidth;
    const px = Math.min(canvas.width - 1, Math.max(0, Math.round((event.clientX - rect.left) * ratio)));
    const py = Math.min(canvas.height - 1, Math.max(0, Math.round((event.clientY - rect.top) * ratio)));
    const [r, g, b] = context.getImageData(px, py, 1, 1).data;
    setColor(toHex(r, g, b), { apply: false });
    setTool(lastTool === 'picker' ? 'pen' : lastTool);
  }

  function eraseAt(x, y) {
    const radius = (8 + state.width * 1.5) / state.view.scale;
    const doomed = state.objects.filter((item) => !gesture.erased.has(item.id) && hit(item, x, y, radius));
    if (!doomed.length) return;
    if (!gesture.erased.size) gesture.snapshot = state.objects;
    for (const item of doomed) gesture.erased.add(item.id);
    state.objects = state.objects.filter((item) => !gesture.erased.has(item.id));
    redraw();
  }

  canvas.addEventListener('pointermove', (event) => {
    if (!gesture) { hoverCursor(event); return; }
    if (event.pointerId !== gesture.id) return;
    const events = event.getCoalescedEvents?.() ?? [event];
    for (const sample of events.length ? events : [event]) {
      const [x, y] = toWorld(sample);
      if (gesture.tool === 'hand') {
        state.view.x = gesture.view.x + (sample.clientX - gesture.screenX);
        state.view.y = gesture.view.y + (sample.clientY - gesture.screenY);
      } else if (draft?.points) {
        const last = draft.points.at(-1);
        if (Math.hypot(x - last[0], y - last[1]) * state.view.scale >= 1.2) draft.points.push([x, y]);
      } else if (draft) {
        let endX = x;
        let endY = y;
        if (sample.shiftKey) {
          if (draft.type === 'line' || draft.type === 'arrow') {
            const angle = Math.round(Math.atan2(y - draft.y1, x - draft.x1) / (Math.PI / 4)) * (Math.PI / 4);
            const length = Math.hypot(x - draft.x1, y - draft.y1);
            endX = draft.x1 + length * Math.cos(angle);
            endY = draft.y1 + length * Math.sin(angle);
          } else {
            const size = Math.max(Math.abs(x - draft.x1), Math.abs(y - draft.y1));
            endX = draft.x1 + size * Math.sign(x - draft.x1 || 1);
            endY = draft.y1 + size * Math.sign(y - draft.y1 || 1);
          }
        }
        draft.x2 = endX;
        draft.y2 = endY;
      } else if (gesture.tool === 'eraser') eraseAt(x, y);
      else if (gesture.mode === 'move') {
        const dx = x - gesture.startX;
        const dy = y - gesture.startY;
        if (!gesture.moved && Math.hypot(dx, dy) * state.view.scale < 3) continue;
        gesture.moved = true;
        state.objects = gesture.snapshot.map((item) => gesture.originals.has(item.id) ? translated(gesture.originals.get(item.id), dx, dy) : item);
      } else if (gesture.mode === 'resize') {
        const lock = gesture.lock !== Boolean(sample.shiftKey);
        const target = resizedBox(gesture.box, handleDirs[gesture.handle], x, y, lock);
        gesture.moved = true;
        state.objects = gesture.snapshot.map((item) => gesture.originals.has(item.id) ? transformed(gesture.originals.get(item.id), gesture.box, target) : item);
      } else if (gesture.mode === 'marquee') {
        gesture.rect.x2 = x;
        gesture.rect.y2 = y;
      }
    }
    redraw();
  });
  function hoverCursor(event) {
    if (state.tool !== 'select') { canvas.style.cursor = ''; return; }
    const [x, y] = toWorld(event);
    const handle = handleAt(x, y);
    canvas.style.cursor = handle ? handleCursors[handle] : topItemAt(x, y, 6 / state.view.scale) ? 'move' : '';
  }

  function endGesture(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const done = gesture;
    gesture = null;
    delete canvas.dataset.cursor;
    if (done.tool === 'hand') { save(); return; }
    if (draft) {
      const item = draft;
      draft = null;
      const tiny = !item.points && Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < 2;
      if (!tiny) commit([...state.objects, item]);
    } else if (done.tool === 'eraser' && done.erased?.size) {
      const after = state.objects;
      state.objects = done.snapshot;
      commit(after);
    } else if ((done.mode === 'move' || done.mode === 'resize') && done.moved) {
      const after = state.objects;
      state.objects = done.snapshot;
      commit(after);
    } else if (done.mode === 'marquee') {
      const { x1, y1, x2, y2 } = done.rect;
      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      const right = Math.max(x1, x2);
      const bottom = Math.max(y1, y2);
      if (right - left > 2 || bottom - top > 2) {
        const inside = state.objects.filter((item) => {
          const box = bounds(item);
          return box.x <= right && box.x + box.w >= left && box.y <= bottom && box.y + box.h >= top;
        }).map((item) => item.id);
        select([...new Set([...done.base, ...inside])]);
      }
    }
    redraw();
  }
  canvas.addEventListener('pointerup', endGesture);
  canvas.addEventListener('pointercancel', endGesture);
  canvas.addEventListener('lostpointercapture', endGesture);
  canvas.addEventListener('dblclick', (event) => {
    const [x, y] = toWorld(event);
    const found = [...state.objects].reverse().find((item) => item.type === 'text' && hit(item, x, y, 4));
    if (found) placeText(found);
  });

  // ----- View -----
  function zoomAt(factor, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
    const scale = Math.min(6, Math.max(0.1, state.view.scale * factor));
    state.view.x = px - (px - state.view.x) * (scale / state.view.scale);
    state.view.y = py - (py - state.view.y) * (scale / state.view.scale);
    state.view.scale = scale;
    updateCursor();
    save();
    redraw();
  }
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) zoomAt(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
    else { state.view.x -= event.deltaX; state.view.y -= event.deltaY; save(); redraw(); }
  }, { passive: false });
  byId('board-zoom-in').addEventListener('click', () => zoomAt(1.25));
  byId('board-zoom-out').addEventListener('click', () => zoomAt(0.8));
  function fit() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!state.objects.length) { state.view = { x: 0, y: 0, scale: 1 }; save(); redraw(); return; }
    const box = union(state.objects.map(bounds));
    const scale = Math.min(2, Math.max(0.1, Math.min((width - 80) / Math.max(box.w, 1), (height - 80) / Math.max(box.h, 1))));
    state.view = { scale, x: (width - box.w * scale) / 2 - box.x * scale, y: (height - box.h * scale) / 2 - box.y * scale };
    updateCursor();
    save();
    redraw();
  }
  byId('board-zoom').addEventListener('click', fit);

  // ----- Toolbar -----
  function setTool(tool) {
    finishText();
    if (state.tool !== tool) lastTool = state.tool;
    state.tool = tool;
    for (const button of document.querySelectorAll('.board-tool')) button.setAttribute('aria-checked', String(button.dataset.tool === tool));
    byId('board-shape-more')?.setAttribute('aria-pressed', String(extraShapes.includes(tool)));
    canvas.dataset.tool = tool;
    canvas.style.cursor = '';
    if (tool !== 'select') state.selection = [];
    syncToolbar();
    updateCursor();
    redraw();
  }
  for (const button of document.querySelectorAll('.board-tool')) button.addEventListener('click', () => setTool(button.dataset.tool));

  // More shapes: a small menu beside the basic ones (rounded box, pill, hexagon, parallelogram, cylinder, cloud, star, speech bubble).
  const shapeMenu = byId('board-shape-menu');
  const shapeMore = byId('board-shape-more');
  if (shapeMenu && shapeMore) {
    const entries = [['rounded', 'Rounded box', 'square'], ['pill', 'Pill', 'rectangle'], ['hexagon', 'Hexagon', 'hexagon'], ['parallelogram', 'Parallelogram', 'parallelogram'],
      ['cylinder', 'Cylinder (database)', 'cylinder'], ['cloud', 'Cloud', 'cloud'], ['star', 'Star', 'star'], ['bubble', 'Speech bubble', 'chat-circle']];
    for (const [type, label, glyph] of entries) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'board-shape-choice';
      choice.title = label;
      choice.setAttribute('aria-label', label);
      choice.dataset.shape = type;
      choice.innerHTML = '<i class="ph ph-' + glyph + '" aria-hidden="true"></i>';
      choice.addEventListener('click', () => {
        shapeMenu.hidePopover();
        shapeMore.querySelector('i').className = 'ph ph-' + glyph;
        shapeMore.title = label + ' (more shapes)';
        setTool(type);
      });
      shapeMenu.append(choice);
    }
    shapeMore.addEventListener('click', () => {
      if (extraShapes.includes(state.tool) && !shapeMenu.matches(':popover-open')) { /* the chosen shape stays; open the list again */ }
      const box = shapeMore.getBoundingClientRect();
      shapeMenu.showPopover();
      shapeMenu.style.left = Math.max(8, Math.min(innerWidth - shapeMenu.offsetWidth - 8, box.left)) + 'px';
      shapeMenu.style.top = (box.bottom + 6) + 'px';
    });
  }

  const colors = byId('board-colors');
  const customColor = byId('board-color-custom');
  function syncToolbar() {
    for (const swatch of colors.querySelectorAll('.board-swatch')) swatch.setAttribute('aria-checked', String(swatch.dataset.color === state.color));
    const custom = !palette.includes(state.color);
    customColor.value = state.color;
    customColor.dataset.active = String(custom);
    customColor.style.setProperty('--swatch', state.color);
    byId('board-fill').setAttribute('aria-pressed', String(state.fill));
    byId('board-dash').setAttribute('aria-pressed', String(state.dash));
    byId('board-selection').hidden = !state.selection.length;
    showOptions();
  }
  // Colour, width, fill and dashes belong to a tool: only those it uses are shown, in a box under its button.
  // With the select tool they follow what is selected.
  const options = byId('board-options');
  const optionsBar = options.parentElement;
  const widthField = widthInput.closest('.board-width');
  function showOptions() {
    const selecting = state.tool === 'select';
    const kinds = selecting ? selected().map((item) => item.type) : [state.tool];
    const uses = {
      color: kinds.some((kind) => !['select', 'hand', 'picker', 'eraser', 'image'].includes(kind)),
      // The width of a new text sets its size; a written one keeps it.
      width: kinds.some((kind) => ['pen', 'highlighter', 'eraser', 'line', 'arrow'].includes(kind) || boxShapes.includes(kind) || (kind === 'text' && !selecting)),
      fill: kinds.some((kind) => boxShapes.includes(kind)),
      dash: kinds.some((kind) => kind === 'line' || kind === 'arrow' || boxShapes.includes(kind)),
    };
    colors.hidden = !uses.color;
    widthField.hidden = !uses.width;
    byId('board-fill').hidden = !uses.fill;
    byId('board-dash').hidden = !uses.dash;
    options.hidden = !Object.values(uses).some(Boolean);
    placeOptions();
  }
  function placeOptions() {
    if (options.hidden || !optionsBar.clientWidth) return;
    const anchor = extraShapes.includes(state.tool) ? byId('board-shape-more') : document.querySelector('.board-tool[data-tool="' + state.tool + '"]');
    const bar = optionsBar.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const left = box.left - bar.left + box.width / 2 - options.offsetWidth / 2;
    options.style.left = Math.max(8, Math.min(optionsBar.clientWidth - options.offsetWidth - 8, left)) + 'px';
  }
  new ResizeObserver(placeOptions).observe(optionsBar);
  // Out of the way while something is being drawn under it.
  canvas.addEventListener('pointerdown', () => { optionsBar.dataset.drawing = 'true'; });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { delete optionsBar.dataset.drawing; });
  function setColor(color, { apply = true } = {}) {
    state.color = color;
    updateCursor();
    syncToolbar();
    const chosen = selected();
    if (apply && chosen.length && chosen.some((item) => item.color !== color && item.type !== 'image')) {
      commit(state.objects.map((item) => state.selection.includes(item.id) && item.type !== 'image'
        ? { ...item, color, ...(item.fill ? { fill: color } : {}) } : item));
    }
  }
  for (const color of palette) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'board-swatch';
    swatch.dataset.color = color;
    swatch.style.setProperty('--swatch', color);
    swatch.setAttribute('role', 'radio');
    swatch.setAttribute('aria-label', 'Colour ' + color);
    swatch.addEventListener('click', () => setColor(color));
    colors.append(swatch);
  }
  colors.append(customColor);
  customColor.addEventListener('input', () => setColor(customColor.value));
  setColor(palette[0]);
  widthInput.addEventListener('input', () => {
    state.width = Number(widthInput.value);
    updateCursor();
    const chosen = selected().filter((item) => item.type !== 'text' && item.type !== 'image');
    if (chosen.length) commit(state.objects.map((item) => chosen.includes(item) ? { ...item, width: state.width } : item));
  });
  byId('board-fill').addEventListener('click', () => {
    state.fill = !state.fill;
    syncToolbar();
    const chosen = selected().filter((item) => boxShapes.includes(item.type));
    if (chosen.length) commit(state.objects.map((item) => chosen.includes(item) ? { ...item, fill: state.fill ? state.color : undefined } : item));
  });
  byId('board-dash').addEventListener('click', () => {
    state.dash = !state.dash;
    syncToolbar();
    const chosen = selected().filter((item) => hasBox(item.type) && item.type !== 'image');
    if (chosen.length) commit(state.objects.map((item) => chosen.includes(item) ? { ...item, dash: state.dash || undefined } : item));
  });

  byId('board-undo').addEventListener('click', undo);
  byId('board-redo').addEventListener('click', redo);
  byId('board-background').addEventListener('click', () => {
    state.background = backgrounds[(backgrounds.indexOf(state.background) + 1) % backgrounds.length];
    byId('board-background').title = 'Background: ' + state.background;
    save();
    redraw();
  });
  byId('board-clear').addEventListener('click', async () => {
    if (!state.objects.length) return;
    if (await window.relayConfirm('You can undo this.', { title: 'Clear the whole board?', ok: 'Clear' })) { finishText(); state.selection = []; commit([]); syncToolbar(); }
  });

  // ----- Selected objects: copy, paste, duplicate, order, delete -----
  let clip = null;
  let clipId = '';
  let pasteStep = 0;
  const copies = (items, offset) => items.map((item) => ({ ...translated(item, offset, offset), id: uid() }));
  function addAndSelect(items) {
    commit([...state.objects, ...items]);
    setTool('select');
    select(items.map((item) => item.id));
  }
  function deleteSelected() {
    if (!state.selection.length) return;
    const doomed = new Set(state.selection);
    commit(state.objects.filter((item) => !doomed.has(item.id)));
    select([]);
  }
  function duplicateSelected() {
    const items = selected();
    if (items.length) addAndSelect(copies(items, 24));
  }
  function reorder(toFront) {
    const chosen = selected();
    if (!chosen.length) return;
    const rest = state.objects.filter((item) => !state.selection.includes(item.id));
    commit(toFront ? [...rest, ...chosen] : [...chosen, ...rest]);
  }
  async function pngOf(item) {
    const entry = pictureFor(item);
    await entry?.done;
    if (!entry?.img.naturalWidth) return null;
    const picture = document.createElement('canvas');
    picture.width = entry.img.naturalWidth;
    picture.height = entry.img.naturalHeight;
    picture.getContext('2d').drawImage(entry.img, 0, 0);
    return toBlob(picture, 'image/png');
  }
  async function copySelected(cut) {
    const items = selected();
    if (!items.length) return;
    clip = structuredClone(items);
    clipId = 'relay-board:' + uid();
    pasteStep = 0;
    try {
      const parts = { 'text/plain': new Blob([clipId], { type: 'text/plain' }) };
      const png = items.length === 1 && items[0].type === 'image' ? await pngOf(items[0]) : null;
      if (png) parts['image/png'] = png;
      await navigator.clipboard.write([new ClipboardItem(parts)]);
    } catch { try { await navigator.clipboard.writeText(clipId); } catch { /* the board still pastes its own copy */ } }
    if (cut) deleteSelected();
  }
  function pasteCopied() {
    if (!clip) return;
    pasteStep += 1;
    addAndSelect(copies(clip, 24 * pasteStep));
  }
  function pasteText(text) {
    const [x, y] = centerOfView();
    const item = { id: uid(), type: 'text', x, y, color: state.color, size: 14 + state.width * 3, text: text.trim().slice(0, 4000) };
    addAndSelect([item]);
  }

  // ----- Pictures: paste, drop, pick a file -----
  // Big pictures are scaled down so that a board stays light; the pixels are kept as WebP/PNG/JPEG data.
  // A vector picture (SVG) is kept as vector: the board draws it sharply at any zoom, instead of from a small bitmap.
  // It has no pixels of its own, so small ones (icons) get a comfortable size.
  async function prepareVector(blob) {
    if (blob.size > 6 * 1024 * 1024) return null;
    const text = await blob.text();
    if (!/<svg[s>]/i.test(text)) return null;
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('The SVG could not be read.')); img.src = src; });
    const width = img.naturalWidth || 300, height = img.naturalHeight || 150;
    const grow = Math.max(width, height) < 400 ? 600 / Math.max(width, height) : 1;
    return { src, width: width * grow, height: height * grow };
  }
  async function prepareImage(blob) {
    if (blob.type === 'image/svg+xml' || /.svg$/i.test(blob.name ?? '')) { const vector = await prepareVector(blob); if (vector) return vector; }
    const bitmap = await createImageBitmap(blob);
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, 1600 / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    let src;
    if (scale === 1 && blob.size < 700 * 1024 && /^image\/(png|jpeg|webp)$/.test(blob.type)) {
      src = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    } else {
      const picture = document.createElement('canvas');
      picture.width = width;
      picture.height = height;
      picture.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      src = picture.toDataURL(blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', 0.92);
    }
    bitmap.close?.();
    return { src, width, height };
  }
  // Puts a picture on the board, centred on `at` (or on the visible area), small enough to be seen whole.
  async function addImage(blob, at, index = 0) {
    let picture;
    try { picture = await prepareImage(blob); } catch { window.showToast?.('That file is not a picture Relay can read.'); return; }
    const [cx, cy] = at ?? centerOfView();
    const fitScale = Math.min(1, (canvas.clientWidth * 0.6) / state.view.scale / picture.width, (canvas.clientHeight * 0.6) / state.view.scale / picture.height);
    const w = picture.width * fitScale;
    const h = picture.height * fitScale;
    const shift = index * 28;
    return { id: uid(), key: uid(), type: 'image', src: picture.src, x1: cx - w / 2 + shift, y1: cy - h / 2 + shift, x2: cx + w / 2 + shift, y2: cy + h / 2 + shift, color: '#000000', width: 0 };
  }
  async function addImages(blobs, at, { row = false } = {}) {
    const items = [];
    for (const [index, blob] of blobs.entries()) { const item = await addImage(blob, at, row ? 0 : index); if (item) items.push(item); }
    if (!items.length) return;
    if (row && items.length > 1) {
      // Pages of one document go side by side, in order, the whole row centered on the view.
      const gap = 28;
      const [cx, cy] = at ?? centerOfView();
      const total = items.reduce((sum, item) => sum + (item.x2 - item.x1), 0) + gap * (items.length - 1);
      let left = cx - total / 2;
      for (const item of items) {
        const w = item.x2 - item.x1, h = item.y2 - item.y1;
        Object.assign(item, { x1: left, x2: left + w, y1: cy - h / 2, y2: cy + h / 2 });
        left += w + gap;
      }
    }
    for (const item of items) await pictureFor(item).done;
    addAndSelect(items);
    canvas.focus();
  }
  const imageFiles = (list) => [...(list ?? [])].filter((file) => file.type.startsWith('image/'));
  document.addEventListener('paste', (event) => {
    if (!active() || event.target === textBox || !panel.contains(document.activeElement)) return;
    if (Date.now() - lastMiddle < 600) { event.preventDefault(); event.stopPropagation(); return; }
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    event.stopPropagation();
    const text = data.getData('text/plain');
    const files = imageFiles(data.files);
    if (clip && text === clipId) pasteCopied();
    else if (files.length) addImages(files);
    else if (text.trim() && !text.startsWith('relay-board:')) pasteText(text);
  }, true);
  stage.addEventListener('dragover', (event) => {
    if ([...(event.dataTransfer?.types ?? [])].includes('Files')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; stage.classList.add('dropping'); }
  });
  stage.addEventListener('dragleave', (event) => { if (!stage.contains(event.relatedTarget)) stage.classList.remove('dropping'); });
  stage.addEventListener('drop', (event) => {
    stage.classList.remove('dropping');
    const files = imageFiles(event.dataTransfer?.files);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    addImages(files, toWorld(event));
  });
  const fileInput = byId('board-image-file');
  byId('board-add-image').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { addImages(imageFiles(fileInput.files)); fileInput.value = ''; });
  byId('board-duplicate').addEventListener('click', duplicateSelected);
  byId('board-front').addEventListener('click', () => reorder(true));
  byId('board-back').addEventListener('click', () => reorder(false));
  byId('board-delete').addEventListener('click', deleteSelected);

  // ----- Export / snapshot for the AI -----
  // `only` limits the picture to the area of those objects (everything is still drawn, so context shows).
  function renderPicture(maxSide, margin, only = state.objects, draw = state.objects) {
    if (!state.objects.length || !only.length) return null;
    const area = union(only.map(bounds));
    const minX = area.x - margin;
    const minY = area.y - margin;
    const width = area.w + margin * 2;
    const height = area.h + margin * 2;
    const scale = Math.min(2, maxSide / Math.max(width, height));
    const picture = document.createElement('canvas');
    picture.width = Math.max(1, Math.round(width * scale));
    picture.height = Math.max(1, Math.round(height * scale));
    const ctx = picture.getContext('2d');
    ctx.fillStyle = state.paper;
    ctx.fillRect(0, 0, picture.width, picture.height);
    ctx.scale(scale, scale);
    ctx.translate(-minX, -minY);
    for (const item of draw) drawItem(ctx, item);
    return picture;
  }
  const toBlob = (picture, type, quality) => new Promise((resolve) => picture.toBlob(resolve, type, quality));
  byId('board-export').addEventListener('click', async () => {
    await imagesReady();
    const picture = renderPicture(3200, 40);
    if (!picture) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await toBlob(picture, 'image/png'));
    link.download = 'whiteboard.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  });

  // ----- Keyboard -----
  const keys = { v: 'select', p: 'pen', h: 'highlighter', e: 'eraser', b: 'bucket', i: 'picker', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', d: 'diamond', g: 'triangle', t: 'text' };
  const nudges = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  panel.addEventListener('keydown', (event) => {
    if (event.target === textBox || event.target.matches('input[type="text"], input[type="search"], textarea')) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const onCanvas = event.target === canvas;
    if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (mod && key === 'y') { event.preventDefault(); redo(); }
    else if (mod && onCanvas && key === 'c') { event.preventDefault(); copySelected(false); }
    else if (mod && onCanvas && key === 'x') { event.preventDefault(); copySelected(true); }
    else if (mod && onCanvas && key === 'd') { event.preventDefault(); duplicateSelected(); }
    else if (mod && onCanvas && key === 'a') { event.preventDefault(); setTool('select'); select(state.objects.map((item) => item.id)); }
    else if (event.key === ' ' && onCanvas) { event.preventDefault(); if (!spaceDown) { spaceDown = true; canvas.dataset.cursor = 'grab'; } }
    else if ((event.key === 'Delete' || event.key === 'Backspace') && state.selection.length) { event.preventDefault(); deleteSelected(); }
    else if (onCanvas && nudges[event.key] && state.selection.length) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const [dx, dy] = nudges[event.key];
      commit(state.objects.map((item) => state.selection.includes(item.id) ? translated(item, dx * step, dy * step) : item));
    } else if (event.key === 'Escape') { select([]); }
    else if (!mod && !event.altKey && keys[key] && onCanvas) { event.preventDefault(); setTool(keys[key]); }
  });
  panel.addEventListener('keyup', (event) => {
    if (event.key === ' ' && spaceDown) { spaceDown = false; if (!gesture) delete canvas.dataset.cursor; }
  });
  canvas.addEventListener('blur', () => { spaceDown = false; });

  // ----- Panel visibility, layout -----
  let sidebarWasOpen = null;
  const sidebar = byId('sidebar');
  const browserPanel = byId('browser-panel');
  // Closing keeps the panel in place until it has slid away, so it counts as closed from the start.
  let closing = false;
  const active = () => !panel.hidden && !closing;

  function setBoard(on) {
    if (on === active()) return;
    if (on) {
      // Replacing the browser: it leaves at once and the board fades in at the same width, so the chat stays put.
      let swap = false;
      if (!window.relayKeepPanels) {
        if (!browserPanel.hidden && typeof window.hideBrowserNow === 'function') { window.hideBrowserNow(); swap = true; }
        else if (!browserPanel.hidden) byId('browser-close').click();
        if (window.hideVmNow?.()) swap = true;
        if (window.hideOfficeNow?.()) swap = true;
      }
      if (window.hideViewerNow?.()) swap = true; // and the file viewer
      sidebarWasOpen = !sidebar.hidden;
      if (!sidebar.hidden) showSidebar(false, true);
      closing = false;
      applyWidth();
      void window.slidePanel(panel, true, { fade: swap, after: () => { render(); canvas.focus(); } });
    } else {
      finishText();
      closing = true;
      void window.slidePanel(panel, false).then(() => { closing = false; });
      if (sidebarWasOpen && sidebar.hidden) showSidebar(true, true);
      sidebarWasOpen = null;
    }
    document.body.dataset.board = on ? 'on' : 'off';
    modeButton.setAttribute('aria-pressed', String(on));
    if (on) requestAnimationFrame(() => { render(); canvas.focus(); });
  }
  // Hides the board at once (no slide), for when the browser takes its place.
  window.hideBoardNow = () => {
    if (!active()) return;
    finishText();
    panel._slide?.cancel();
    panel.classList.remove('sliding');
    panel.style.removeProperty('--slide-w');
    closing = false;
    panel.hidden = true;
    document.body.dataset.board = 'off';
    modeButton.setAttribute('aria-pressed', 'false');
  };
  modeButton.addEventListener('click', () => setBoard(!active()));
  byId('board-close').addEventListener('click', () => setBoard(false));
  // The board works in both Chat and Code mode and stays open when the mode is switched.
  // The browser panel and the board share the same space.
  new MutationObserver(() => { if (!panel.dataset.splitSide && !browserPanel.hidden && active()) setBoard(false); }).observe(browserPanel, { attributes: true, attributeFilter: ['hidden'] });
  new ResizeObserver(redraw).observe(stage);

  // Resize handle between chat and board. Neither side may become unusably narrow.
  const splitter = byId('board-splitter');
  const chatMin = 400;
  const boardMin = 420;
  const widthKey = 'relay-whiteboard-width';
  let preferredWidth = null;
  try { preferredWidth = Number(localStorage.getItem(widthKey)) || null; } catch { /* default width */ }
  const widthRange = () => {
    const total = workspace.clientWidth;
    return { min: boardMin, max: Math.max(boardMin, total - chatMin), total };
  };
  function applyWidth() {
    const { min, max, total } = widthRange();
    // Same width as the browser whenever it fits; the board's own saved width is only a fallback.
    const wanted = window.relayPanelWidth?.get() ?? preferredWidth ?? Math.round(total * 0.56);
    const value = Math.min(Math.max(wanted, min), max) + 'px';
    workspace.style.setProperty('--board-width', value);
    document.documentElement.style.setProperty('--board-width', value);
    redraw();
  }
  function setWidth(value) {
    preferredWidth = Math.round(value);
    try { localStorage.setItem(widthKey, String(preferredWidth)); } catch { /* not remembered */ }
    window.relayPanelWidth?.set(preferredWidth);
    applyWidth();
  }
  new ResizeObserver(applyWidth).observe(workspace);
  splitter.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    splitter.setPointerCapture(event.pointerId);
    splitter.dataset.dragging = '';
    event.preventDefault();
  });
  splitter.addEventListener('pointermove', (event) => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    setWidth(workspace.getBoundingClientRect().right - event.clientX);
  });
  splitter.addEventListener('pointerup', (event) => { delete splitter.dataset.dragging; splitter.releasePointerCapture(event.pointerId); });
  splitter.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : event.key === 'Home' ? 'min' : event.key === 'End' ? 'max' : 0;
    if (!step) return;
    event.preventDefault();
    const range = widthRange();
    setWidth(step === 'min' ? range.min : step === 'max' ? range.max : panel.getBoundingClientRect().width + step);
  });
  splitter.setAttribute('aria-valuemin', String(boardMin));

  // Hide the chat to give the board the whole window.
  const chatToggle = byId('board-chat-toggle');
  const chatKey = 'relay-whiteboard-chat-hidden';
  function setChatHidden(hidden) {
    document.body.dataset.chat = hidden ? 'hidden' : 'shown';
    chatToggle.setAttribute('aria-pressed', String(hidden));
    chatToggle.title = chatToggle.ariaLabel = hidden ? 'Show chat' : 'Hide chat (full-width board)';
    chatToggle.firstElementChild.className = hidden ? 'ph ph-chats' : 'ph ph-sidebar-simple';
    try { localStorage.setItem(chatKey, hidden ? '1' : '0'); } catch { /* not remembered */ }
    requestAnimationFrame(() => { redraw(); });
  }
  chatToggle.addEventListener('click', () => setChatHidden(document.body.dataset.chat !== 'hidden'));
  let startHidden = false;
  try { startHidden = localStorage.getItem(chatKey) === '1'; } catch { /* chat shown */ }
  setChatHidden(startHidden);

  setTool('pen');

  // The board belongs to the renderer. Only a matching turn can request a snapshot.
  const signature = (item) => { const text = JSON.stringify(item, (name, value) => name === 'src' ? undefined : value); let hash = 5381; for (let index = 0; index < text.length; index++) hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0; return String(hash); };
  const revision = () => ({
    items: Object.fromEntries(state.objects.map((item) => [item.id, signature(item)])),
    viewport: [state.view.x, state.view.y, state.view.scale, canvas.clientWidth, canvas.clientHeight, state.background, state.paper].join('/'),
  });
  const intersectsView = (item) => {
    const box = bounds(item);
    const { x, y, scale } = state.view;
    const left = -x / scale;
    const top = -y / scale;
    return box.x + box.w >= left && box.x <= left + canvas.clientWidth / scale && box.y + box.h >= top && box.y <= top + canvas.clientHeight / scale;
  };
  function renderScreen(maxSide = 1800) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = Math.min(2, maxSide / Math.max(width, height));
    const picture = document.createElement('canvas');
    picture.width = Math.max(1, Math.round(width * ratio));
    picture.height = Math.max(1, Math.round(height * ratio));
    const ctx = picture.getContext('2d');
    ctx.scale(ratio, ratio);
    drawBackground(ctx, width, height);
    ctx.translate(state.view.x, state.view.y);
    ctx.scale(state.view.scale, state.view.scale);
    for (const item of state.objects) drawItem(ctx, item);
    return picture;
  }
  let boardTurn;
  function beginTurn(id, previous, background = false) {
    if (!active() && !background) return { open: false, canOpen: true };
    finishText();
    boardTurn = { id, board: activeKey ?? activeConversation, previous, background, observations: new Map(), requests: Promise.resolve() };
    const now = revision();
    return {
      open: true,
      items: state.objects.length,
      onScreen: state.objects.filter(intersectsView).length,
      lastScope: previous?.scope,
      changedSinceLastLook: previous && (state.objects.some(({ id }) => previous.items[id] !== now.items[id])
        || Object.keys(previous.items).some(id => !Object.hasOwn(now.items, id))),
      viewportChanged: previous && previous.viewport !== now.viewport,
    };
  }
  // The AI's request continues on the board that is attached now (the board of its chat was just brought up).
  function retarget(id) {
    if (boardTurn?.id !== id) { beginTurn(id, undefined, true); return; }
    const board = activeKey ?? activeConversation;
    if (boardTurn.board !== board) { boardTurn.board = board; boardTurn.previous = boardTurn.observation = undefined; }
    boardTurn.background = true;
  }
  function finishTurn(id, readId) {
    if (boardTurn?.id !== id) return;
    const observation = boardTurn.observations.get(readId);
    boardTurn = undefined;
    return observation;
  }
  async function view(turn, id, scope) {
    if (turn !== boardTurn || turn.board !== (activeKey ?? activeConversation)) return { error: 'The whiteboard turn is no longer active.' };
    if (!active() && scope === 'screen') scope = 'full';
    finishText();
    await imagesReady();
    const now = revision();
    const result = { scope, items: state.objects.length };
    const round = (value) => Math.round(value);
    result.viewport = { left: round(-state.view.x / state.view.scale), top: round(-state.view.y / state.view.scale), width: round(canvas.clientWidth / state.view.scale), height: round(canvas.clientHeight / state.view.scale) };
    result.objects = state.objects.slice(-80).map((item) => {
      const box = bounds(item);
      return { id: item.id, type: item.type, box: [round(box.x), round(box.y), round(box.w), round(box.h)], ...(item.type === 'text' && { text: String(item.text).slice(0, 60) }), ...(item.latex && { type: 'latex', text: item.latex.slice(0, 200) }) };
    });
    let picture;
    if (!state.objects.length) {
      result.note = 'The whiteboard is empty.';
    } else if (scope === 'changes') {
      const previous = turn.previous ?? turn.observation;
      if (!previous) return { ...result, note: 'There is no earlier whiteboard reading to compare with. Choose screen or full for the initial look.' };
      const touched = state.objects.filter(({ id }) => previous.items[id] !== now.items[id]);
      const removed = Object.keys(previous.items).filter(id => !Object.hasOwn(now.items, id)).length;
      if (!touched.length && !removed) return { ...result, note: 'No board content has changed since your last look. If you need to see content now, choose screen or full.' };
      result.removed = removed;
      result.note = touched.length ? 'Only added or edited items are shown. Unchanged items are omitted.' : 'Only deletions were made. Choose screen or full if you need to verify what remains.';
      if (touched.length) picture = renderPicture(1800, 60, touched, touched);
    } else if (scope === 'screen') {
      if (!state.objects.some(intersectsView)) return { ...result, note: 'The visible area is empty. Choose full if you need the off-screen content.' };
      result.note = 'The visible area of the whiteboard at the user’s current pan and zoom.';
      picture = renderScreen();
    } else {
      result.note = 'The entire whiteboard, including off-screen items.';
      picture = renderPicture(1800, 40);
    }
    if (picture) {
      let blob = await toBlob(picture, 'image/png');
      if (blob?.size > 3.5 * 1024 * 1024) blob = await toBlob(picture, 'image/jpeg', 0.9);
      if (!blob) return { error: 'Could not render the whiteboard.' };
      result.image = new Uint8Array(await blob.arrayBuffer()).toBase64();
      result.image_mime = blob.type;
    }
    if (turn !== boardTurn) return { error: 'The whiteboard turn is no longer active.' };
    turn.observation = { ...now, scope };
    turn.observations.set(id, turn.observation);
    result.observed = true;
    return result;
  }
  // ----- The AI draws on the board (whiteboard_draw) -----
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const finite = (value) => typeof value === 'number' && Number.isFinite(value);
  const hexColor = (value) => typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim() : null;
  function cleanObject(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type;
    const base = { id: uid(), type, color: hexColor(raw.color) ?? palette[0], width: clamp(finite(raw.width) ? raw.width : 3, 1, 20) };
    if (raw.dash === true) base.dash = true;
    if (type === 'text') {
      const text = typeof raw.text === 'string' ? raw.text.slice(0, 500) : '';
      if (!text.trim() || !finite(raw.x) || !finite(raw.y)) return null;
      return { id: base.id, type, color: base.color, x: raw.x, y: raw.y, size: clamp(finite(raw.size) ? raw.size : 20, 8, 200), text };
    }
    if (type === 'pen' || type === 'freeform') {
      const points = (Array.isArray(raw.points) ? raw.points : []).slice(0, 2000).filter((point) => Array.isArray(point) && finite(point[0]) && finite(point[1])).map((point) => [point[0], point[1]]);
      if (!points.length) return null;
      const item = { ...base, type: 'pen', points };
      // An irregular shape (freeform): the outline closes on itself and can be filled; sharp keeps straight edges.
      if ((type === 'freeform' || raw.closed === true) && points.length > 2) { item.closed = true; if (hexColor(raw.fill)) item.fill = hexColor(raw.fill); }
      if (raw.sharp === true) item.sharp = true;
      return item;
    }
    if (hasBox(type) && type !== 'image') {
      if (![raw.x1, raw.y1, raw.x2, raw.y2].every(finite)) return null;
      const item = { ...base, x1: raw.x1, y1: raw.y1, x2: raw.x2, y2: raw.y2 };
      if (boxShapes.includes(type) && hexColor(raw.fill)) item.fill = hexColor(raw.fill);
      return item;
    }
    return null;
  }
  // SVG markup becomes one picture. It is rendered as an image, so it cannot run scripts or load anything.
  async function svgPicture(args) {
    const svg = args.svg.trim();
    if (svg.length > 300000) return { error: 'The SVG is too large (limit 300 KB).' };
    if (!/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(svg)) return { error: 'svg must be a complete <svg> element.' };
    if (/<image\b[^>]*(?:xlink:)?href\s*=\s*["']\s*(?:file:|https?:|\/|[a-zA-Z]:[\\/])/i.test(svg)) {
      return { error: 'SVG cannot reference external or local file images. Pass local files via pictures: [{ path: "..." }] or source: "last_generated" instead.' };
    }
    const img = new Image();
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The SVG took too long to render.')), 5000);
        img.onload = () => { clearTimeout(timer); resolve(); };
        img.onerror = () => { clearTimeout(timer); reject(new Error('The SVG could not be rendered. Check that it is valid XML with an xmlns.')); };
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      });
    } catch (error) { return { error: error.message }; }
    const naturalWidth = img.naturalWidth || 300;
    const naturalHeight = img.naturalHeight || 300;
    const width = clamp(finite(args.width) ? args.width : Math.min(naturalWidth, canvas.clientWidth / state.view.scale * 0.6), 20, 4000);
    const height = width * naturalHeight / naturalWidth;
    const [cx, cy] = centerOfView();
    const x = finite(args.x) ? args.x : cx - width / 2;
    const y = finite(args.y) ? args.y : cy - height / 2;
    return { id: uid(), key: uid(), type: 'image', src: img.src, x1: x, y1: y, x2: x + width, y2: y + height, color: '#000000', width: 0 };
  }
  // Formulas and text with formulas: typeset by KaTeX and placed as one picture. The picture keeps its source, so the AI
  // reads it back as text. A text without $ is one formula; otherwise the $…$ and $$…$$ parts are formulas.
  const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function mathHtml(source) {
    const typeset = (math, display) => window.katex.renderToString(math, { output: 'html', displayMode: display, throwOnError: true, strict: 'ignore', trust: false, maxExpand: 500, maxSize: 40 });
    if (!source.includes('$')) return typeset(source, false);
    return source.split(/(\$\$[\s\S]+?\$\$|(?<!\\)\$(?:\\.|[^$\\])+\$)/).map((part, index) => {
      if (index % 2 === 0) return escapeHtml(part.replace(/\\\$/g, '$'));
      return part.startsWith('$$') ? typeset(part.slice(2, -2), true) : typeset(part.slice(1, -1), false);
    }).join('');
  }
  async function latexPicture(raw, css) {
    const source = typeof raw.text === 'string' ? raw.text.trim().slice(0, 2000) : '';
    if (!source || !finite(raw.x) || !finite(raw.y)) return { error: 'A latex object needs x, y and text.' };
    if (!window.katex || !css) return { error: 'Formulas are not available right now.' };
    const size = clamp(finite(raw.size) ? raw.size : 24, 8, 120);
    const color = hexColor(raw.color) ?? palette[0];
    const box = document.createElement('div');
    box.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    const style = `display:inline-block;white-space:pre;padding:4px 6px;font:${size}px/1.5 'Segoe UI',sans-serif;color:${color}`;
    try { box.innerHTML = mathHtml(source); }
    catch (error) { return { error: 'LaTeX error in "' + source.slice(0, 120) + '": ' + error.message }; }
    // Measured in the page, then drawn from a self-contained SVG with the same styles and fonts.
    box.style.cssText = style + ';position:fixed;left:-20000px;top:0;visibility:hidden';
    document.body.append(box);
    await document.fonts.ready;
    const rect = box.getBoundingClientRect();
    box.remove();
    box.style.cssText = style;
    const width = Math.ceil(rect.width) + 4;
    const height = Math.ceil(rect.height) + 4;
    if (width > 4000 || height > 4000) return { error: 'The formula is too large. Split it into several objects.' };
    const scale = Math.min(3, 2400 / Math.max(width, height));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}"><style><![CDATA[${css}\n.katex-display{margin:.2em 0}]]></style><foreignObject width="${width}" height="${height}">${new XMLSerializer().serializeToString(box)}</foreignObject></svg>`;
    const img = new Image();
    try {
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      // The fonts inside the picture may need one more moment after its first decode.
      await new Promise((resolve) => setTimeout(resolve, 120));
      const picture = document.createElement('canvas');
      picture.width = Math.max(1, Math.round(width * scale));
      picture.height = Math.max(1, Math.round(height * scale));
      picture.getContext('2d').drawImage(img, 0, 0, picture.width, picture.height);
      return { id: uid(), key: uid(), type: 'image', latex: source, src: picture.toDataURL('image/png'), x1: raw.x, y1: raw.y, x2: raw.x + width, y2: raw.y + height, color: '#000000', width: 0 };
    } catch { return { error: 'The formula could not be drawn.' }; }
  }
  // Pictures from the web (already downloaded by Relay): laid out in rows unless the model gave positions, each with a caption.
  async function picturesOnBoard(list) {
    const entries = (Array.isArray(list) ? list : []).slice(0, 8)
      .filter((entry) => entry && typeof entry.src === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(entry.src) && entry.src.length < 4 * 1024 * 1024);
    if (!entries.length) return [];
    const loaded = await Promise.all(entries.map((entry) => new Promise((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve(null), 5000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = entry.src;
    })));
    const [cx, cy] = centerOfView();
    const viewWidth = canvas.clientWidth / state.view.scale;
    const perRow = Math.min(entries.length, 4);
    const defaultWidth = clamp((viewWidth * 0.9 - (perRow - 1) * 30) / perRow, 80, 320);
    const items = [];
    let slot = 0;
    entries.forEach((entry, index) => {
      const img = loaded[index];
      if (!img || !img.naturalWidth) return;
      const width = clamp(finite(entry.width) ? entry.width : defaultWidth, 40, 2000);
      const height = width * img.naturalHeight / img.naturalWidth;
      let x = entry.x, y = entry.y;
      if (!finite(x) || !finite(y)) {
        const column = slot % perRow, row = Math.floor(slot / perRow);
        const rowWidth = Math.min(perRow, entries.length - row * perRow) * defaultWidth + (Math.min(perRow, entries.length - row * perRow) - 1) * 30;
        x = cx - rowWidth / 2 + column * (defaultWidth + 30);
        y = cy - defaultWidth * 0.4 + row * (defaultWidth * 0.75 + 80);
        slot++;
      }
      items.push({ id: uid(), key: uid(), type: 'image', src: entry.src, x1: x, y1: y, x2: x + width, y2: y + height, color: '#000000', width: 0 });
      const caption = typeof entry.caption === 'string' ? entry.caption.trim().slice(0, 80) : '';
      const label = caption && cleanObject({ type: 'text', x, y: y + height + 10, text: caption, size: clamp(width / 12, 14, 28) });
      if (label) items.push(label);
    });
    return items;
  }
  // ----- The AI's pointer: it travels over the board while it draws and drags, so the user watches it work -----
  let aiEl = null, aiKey = '', aiHide = 0;
  const aiWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const ease = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function aiPointer(actor) {
    const key = actor ? (actor.svg ? 's' + actor.svg.length : 'p' + String(actor.png).length) : '';
    if (aiEl && aiKey === key) return aiEl;
    aiEl?.remove();
    aiKey = key;
    aiEl = document.createElement('div');
    aiEl.className = 'board-ai';
    aiEl.setAttribute('aria-hidden', 'true');
    aiEl.innerHTML = '<div class="board-ai-aura"></div><svg class="board-ai-arrow" viewBox="0 0 24 24" width="24" height="24"><path d="M5 4.4 L10.5 18.3 L12.8 12.7 L18.3 10.7 Z" fill="#111" stroke="#111" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/><path d="M5 4.4 L10.5 18.3 L12.8 12.7 L18.3 10.7 Z" fill="#55afff" stroke="#55afff" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>';
    if (actor && (actor.svg || actor.png)) {
      const chip = document.createElement('div');
      chip.className = 'board-ai-chip';
      const image = new Image();
      image.alt = '';
      image.src = actor.svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(actor.svg.replace('<svg', '<svg color="#000"')) : 'data:image/png;base64,' + actor.png;
      if (actor.mono) image.style.filter = 'invert(1)';
      chip.append(image);
      aiEl.append(chip);
    }
    stage.append(aiEl);
    return aiEl;
  }
  // The pointer's tip goes to a place on the board (world units).
  function aiPlace(x, y) {
    if (!aiEl) return;
    const [sx, sy] = [state.view.x + x * state.view.scale, state.view.y + y * state.view.scale];
    aiEl.style.transform = 'translate(' + (sx - 13) + 'px,' + (sy - 12) + 'px)';
    aiEl.style.opacity = '1';
    aiEl.dataset.x = String(x);
    aiEl.dataset.y = String(y);
    clearTimeout(aiHide);
    aiHide = setTimeout(() => { if (aiEl) aiEl.style.opacity = '0'; }, 2400);
  }
  // Runs a movement of duration ms: step(t) gets the eased progress (0..1) on every frame; stops early if the turn goes away.
  function aiRun(turn, ms, step, { linear = false } = {}) {
    return new Promise((resolve) => {
      const started = performance.now();
      const tick = (now) => {
        if (turn !== boardTurn) return resolve(false);
        const raw = Math.min(1, (now - started) / Math.max(1, ms));
        step(linear ? raw : ease(raw));
        if (raw < 1) requestAnimationFrame(tick); else resolve(true);
      };
      requestAnimationFrame(tick);
    });
  }
  // Slides the pointer from where it is to (x, y).
  async function aiGo(turn, x, y, ms = 0) {
    const fromX = Number(aiEl?.dataset.x), fromY = Number(aiEl?.dataset.y);
    if (!Number.isFinite(fromX)) { aiPlace(x, y); await aiWait(160); return; }
    const distance = Math.hypot(x - fromX, y - fromY) * state.view.scale;
    await aiRun(turn, ms || clamp(180 + distance * 0.7, 220, 650), (t) => aiPlace(fromX + (x - fromX) * t, fromY + (y - fromY) * t));
  }
  // The points the pointer follows to draw an item, and what part of the item is there at progress t.
  function aiPlan(item) {
    if (item.type === 'pen') {
      const points = item.closed ? [...item.points, item.points[0]] : item.points;
      const lengths = [0];
      for (let index = 1; index < points.length; index++) lengths.push(lengths[index - 1] + Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
      const total = lengths.at(-1) || 1;
      const at = (t) => {
        const want = total * t;
        let index = 1;
        while (index < points.length - 1 && lengths[index] < want) index++;
        const span = lengths[index] - lengths[index - 1] || 1;
        const k = Math.max(0, Math.min(1, (want - lengths[index - 1]) / span));
        return [points[index - 1][0] + (points[index][0] - points[index - 1][0]) * k, points[index - 1][1] + (points[index][1] - points[index - 1][1]) * k, index, k];
      };
      return { start: points[0], ms: clamp(total * state.view.scale * 1.1, 300, 1500), linear: true,
        step: (t) => {
          const [x, y, index, k] = at(t);
          // A shape gets its fill only when its outline is complete.
          aiDraft = t >= 1 ? null : { ...item, fill: undefined, closed: false, points: [...points.slice(0, index), [x, y]] };
          aiPlace(x, y);
        } };
    }
    if (item.type === 'text') {
      const box = textBox2(item);
      return { start: [item.x, item.y + item.size * 0.5], ms: clamp(item.text.length * 45, 300, 1400), linear: true,
        step: (t) => { aiDraft = { ...item, text: item.text.slice(0, Math.max(0, Math.ceil(item.text.length * t))) }; aiPlace(item.x + box.w * t, item.y + item.size * 0.5); } };
    }
    if (item.type === 'image') {
      return { start: [item.x1, item.y1], ms: 420, step: (t) => { aiDraft = null; aiPlace(item.x1 + (item.x2 - item.x1) * t, item.y1 + (item.y2 - item.y1) * t); } };
    }
    // Lines, arrows and shapes are dragged out from one corner to the other, like with the mouse.
    const length = Math.hypot(item.x2 - item.x1, item.y2 - item.y1);
    return { start: [item.x1, item.y1], ms: clamp(length * state.view.scale * 0.9, 300, 900),
      step: (t) => { const x2 = item.x1 + (item.x2 - item.x1) * t, y2 = item.y1 + (item.y2 - item.y1) * t; aiDraft = { ...item, x2, y2 }; aiPlace(x2, y2); } };
  }
  // Draws the new items one after another with the pointer (the ones that fit the time budget and are on screen; the rest just appear).
  async function aiDrawAll(turn, base, added, actor) {
    if (!added.length) return;
    aiPointer(actor);
    animBase = [...base];
    let budget = 5200;
    try {
      for (const item of added) {
        if (turn !== boardTurn) break;
        if (budget <= 0 || !intersectsView(item)) { animBase.push(item); continue; }
        const plan = aiPlan(item);
        const started = performance.now();
        await aiGo(turn, plan.start[0], plan.start[1]);
        await aiRun(turn, plan.ms, plan.step, { linear: plan.linear });
        aiDraft = null;
        animBase.push(item);
        redraw();
        budget -= performance.now() - started;
      }
    } finally { aiDraft = null; animBase = null; redraw(); }
  }
  // Drags an existing item: the pointer goes to it, takes hold and carries it to its new place.
  async function aiMoveItem(turn, base, item, dx, dy, actor) {
    const box = bounds(item);
    const grab = [box.x + box.w / 2, box.y + box.h / 2];
    aiPointer(actor);
    animBase = base.filter((other) => other.id !== item.id);
    try {
      if (intersectsView(item)) {
        await aiGo(turn, grab[0], grab[1]);
        aiEl?.classList.add('pressed');
        await aiRun(turn, clamp(Math.hypot(dx, dy) * state.view.scale * 0.9, 350, 1300), (t) => { aiDraft = translated(item, dx * t, dy * t); aiPlace(grab[0] + dx * t, grab[1] + dy * t); });
        aiEl?.classList.remove('pressed');
      }
    } finally { aiDraft = null; animBase = null; aiEl?.classList.remove('pressed'); redraw(); }
  }

  async function drawOnBoard(turn, args) {
    if (turn !== boardTurn || turn.board !== (activeKey ?? activeConversation)) return { error: 'The whiteboard turn is no longer active.' };
    if (!active() && !turn.background) return { error: 'The whiteboard is closed.' };
    finishText();
    let next = state.objects;
    const added = [];
    let removedIds = [];
    if (args.mode === 'clear') next = [];
    else if (args.mode === 'remove') {
      const doomed = new Set((Array.isArray(args.ids) ? args.ids : []).map(String));
      removedIds = state.objects.filter((item) => doomed.has(item.id)).map((item) => item.id);
      next = state.objects.filter((item) => !doomed.has(item.id));
      if (!removedIds.length) return { error: 'None of those ids is on the board. Use whiteboard_view to see the current ids.' };
    } else if (args.mode === 'move') {
      // Items dragged to a new place: by dx,dy, or so that their middle lands on to_x,to_y.
      next = [...state.objects];
      const movedIds = [];
      for (const move of (Array.isArray(args.moves) ? args.moves : []).slice(0, 40)) {
        const index = next.findIndex((item) => item.id === String(move?.id));
        if (index < 0) continue;
        const item = next[index];
        const box = bounds(item);
        const dx = finite(move.to_x) && finite(move.to_y) ? move.to_x - (box.x + box.w / 2) : finite(move.dx) ? move.dx : 0;
        const dy = finite(move.to_x) && finite(move.to_y) ? move.to_y - (box.y + box.h / 2) : finite(move.dy) ? move.dy : 0;
        if (!dx && !dy) continue;
        if (turn !== boardTurn || turn.board !== (activeKey ?? activeConversation) || (!active() && !turn.background)) return { error: 'The whiteboard turn is no longer active.' };
        await aiMoveItem(turn, next, item, dx, dy, args.actor);
        next[index] = translated(item, dx, dy);
        movedIds.push(item.id);
      }
      if (!movedIds.length) return { error: 'Nothing to move: give moves with the id of an item (from whiteboard_view) and dx,dy or to_x,to_y.' };
      commit(next);
      select([]);
      return { ok: true, moved: movedIds.length, ids: movedIds, items: next.length, note: 'Moved. Call whiteboard_view to check how it looks if that matters.' };
    } else {
      if (args.mode === 'replace') next = [];
      for (const raw of (Array.isArray(args.objects) ? args.objects : []).slice(0, 200)) {
        const item = raw?.type === 'latex' ? await latexPicture(raw, args.latexCss) : cleanObject(raw);
        if (item?.error) return item;
        if (item) added.push(item);
      }
      if (typeof args.svg === 'string' && args.svg.trim()) {
        const picture = await svgPicture(args);
        if (picture.error) return picture;
        added.push(picture);
      }
      if (Array.isArray(args.images) && args.images.length) added.push(...await picturesOnBoard(args.images));
      if (!added.length) return { error: 'Nothing valid to draw: give objects (with type and coordinates), svg or pictures.' };
      if (turn !== boardTurn || turn.board !== (activeKey ?? activeConversation) || (!active() && !turn.background)) return { error: 'The whiteboard turn is no longer active.' };
      await aiDrawAll(turn, next, added, args.actor);
      if (turn !== boardTurn || turn.board !== (activeKey ?? activeConversation) || (!active() && !turn.background)) return { error: 'The whiteboard turn is no longer active.' };
      next = [...next, ...added];
    }
    commit(next);
    select([]);
    // Something drawn outside the visible area would go unnoticed: bring it into view.
    if (added.length && !added.some(intersectsView)) fit();
    if (args.mode === 'remove') {
      return { ok: true, removed: removedIds.length, removedIds, items: next.length, note: `Removed ${removedIds.length} item${removedIds.length === 1 ? '' : 's'} from the board.` };
    }
    if (args.mode === 'clear') {
      return { ok: true, cleared: true, items: 0, note: 'Cleared the board.' };
    }
    const formulas = added.filter((item) => item.latex).map((item) => ({ id: item.id, box: [item.x1, item.y1, item.x2 - item.x1, item.y2 - item.y1].map(Math.round) }));
    return { ok: true, added: added.length, ids: added.map((item) => item.id), items: next.length, ...(formulas.length && { formulas }), note: 'Drawn. Call whiteboard_view to check how it looks if that matters.' };
  }
  window.relayBoardBridge?.onRequest(async (id, { turnId, scope, draw, reference: asReference }) => {
    if (asReference) {
      window.relayBoardBridge.respond(id, (await reference(scope).catch(() => null)) ?? { error: 'The whiteboard is empty or closed.' });
      return;
    }
    const turn = boardTurn;
    if (!turn || turn.id !== turnId) {
      window.relayBoardBridge.respond(id, { error: 'The whiteboard turn is no longer active.' });
      return;
    }
    const result = turn.requests.then(() => draw ? drawOnBoard(turn, draw) : view(turn, id, scope)).catch(error => ({ error: error.message }));
    turn.requests = result;
    window.relayBoardBridge.respond(id, await result);
  });

  // A picture of the board to use as input for an image generator (sketch -> polished picture), and a
  // light status for the composer's image mode. Independent of the chat turns above.
  async function reference(scope = 'screen') {
    if (!active() || !state.objects.length) return null;
    finishText();
    await imagesReady();
    const picture = scope === 'full' ? renderPicture(1800, 40) : renderScreen();
    let blob = await toBlob(picture, 'image/png');
    if (blob?.size > 3.5 * 1024 * 1024) blob = await toBlob(picture, 'image/jpeg', 0.9);
    return blob ? { data: new Uint8Array(await blob.arrayBuffer()).toBase64(), mime: blob.type || 'image/png' } : null;
  }
  const info = () => ({ open: active(), items: state.objects.length });

  // A picture from elsewhere in Relay (a PDF page, an image of the file viewer) as a data: address.
  async function addPicture(src) {
    const sources = Array.isArray(src) ? src : [src];
    const blobs = [];
    for (const one of sources) {
      const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(one));
      if (!match) return false;
      blobs.push(new Blob([Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0))], { type: match[1] }));
    }
    await addImages(blobs, undefined, { row: blobs.length > 1 });
    return blobs.length > 0;
  }
  window.relayBoard = { attach: attachBoard, active, retarget, beginTurn, finishTurn, reference, info, addPicture, hasTurn: (id) => boardTurn?.id === id };
})();
