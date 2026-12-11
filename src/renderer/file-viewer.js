// File viewer: a side panel that shows a file the agent made (or any workspace file) next to the chat. PDF, pictures,
// Markdown, text and code, CSV, web pages, Word, Excel and PowerPoint are drawn here; anything else can be opened with the
// system's own program. At the end of a message the files the agent created show up as cards (renderFileCards) that
// open this panel. It shares the right-hand place with the browser, the whiteboard and the virtual machine.
(() => {
  const byId = (id) => document.getElementById(id);
  const api = window.relayViewer;
  const panel = byId('viewer-panel');
  if (!panel || !api) return;
  const workspace = document.querySelector('.workspace');
  const browserPanel = byId('browser-panel');
  const body = byId('viewer-body');
  const nameLabel = byId('viewer-name');
  const metaLabel = byId('viewer-meta');
  const tile = byId('viewer-tile');
  const sourceToggle = byId('viewer-source');
  const boardButton = byId('viewer-board');
  let closing = false;
  let current = null;       // { path, urls: [blob urls to free], token }
  let loadToken = 0;
  const active = () => !panel.hidden && !closing;
  const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

  // ---------- what a file is
  const extensionOf = (name) => (/\.([^.\\/]+)$/.exec(name)?.[1] ?? '').toLowerCase();
  const imageTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif' };
  const codeLanguages = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', jsx: 'javascript', tsx: 'typescript', json: 'json', css: 'css', xml: 'xml', py: 'python',
    sh: 'bash', ps1: 'powershell', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', java: 'java', sql: 'sql', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', lua: 'lua', luau: 'lua' };
  const textTypes = new Set(['txt', 'log', 'text']);
  function kindOf(name) {
    const ext = extensionOf(name);
    if (ext === 'pdf') return 'pdf';
    if (imageTypes[ext]) return 'image';
    if (ext === 'md' || ext === 'markdown') return 'markdown';
    if (ext === 'csv' || ext === 'tsv') return 'csv';
    if (ext === 'html' || ext === 'htm') return 'html';
    if (ext === 'docx') return 'docx';
    if (ext === 'xlsx') return 'xlsx';
    if (ext === 'pptx') return 'pptx';
    if (codeLanguages[ext] || textTypes.has(ext)) return 'text';
    return 'other';
  }
  // Files worth a card at the end of a message: documents, not source code.
  const documentPattern = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|md|markdown|txt|csv|tsv|html?|json)$/i;
  const skipPath = /(?:^|\/)(?:node_modules|\.git|__pycache__|\.venv|venv|dist|build)\/|(?:^|\/)\.relay-|(?:^|\/)package(?:-lock)?\.json$|(?:^|\/)tsconfig\.json$/i;
  const isDocument = (path) => documentPattern.test(path) && !skipPath.test(path);

  // ---------- helpers for the drawing
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.filter(Boolean));
    return node;
  };
  const loadedScripts = new Map();
  function loadScript(src) {
    if (!loadedScripts.has(src)) {
      loadedScripts.set(src, new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = () => { loadedScripts.delete(src); reject(new Error('Could not load the document reader.')); };
        document.head.append(script);
      }));
    }
    return loadedScripts.get(src);
  }
  const blobUrl = (bytes, type) => {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    current?.urls.push(url);
    return url;
  };
  const decode = (bytes) => new TextDecoder('utf-8').decode(bytes);
  const sanitize = (html) => DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'link', 'meta'], FORBID_ATTR: ['style', 'target'], RETURN_DOM_FRAGMENT: true });
  const note = (text) => el('div', { class: 'viewer-note', text });

  // A table from rows of text cells.
  function tableOf(rows, { header = true, limit = 500, columns = 40 } = {}) {
    const wide = Math.min(columns, Math.max(1, ...rows.map((row) => row.length)));
    const shown = rows.slice(0, limit);
    const table = el('table', { class: 'viewer-table' });
    shown.forEach((row, index) => {
      const tr = el('tr');
      for (let i = 0; i < wide; i++) tr.append(el(header && index === 0 ? 'th' : 'td', { text: row[i] ?? '' }));
      (header && index === 0 ? table.tHead ?? table.createTHead() : table.tBodies[0] ?? table.createTBody()).append(tr);
    });
    const wrap = el('div', { class: 'viewer-table-wrap' }, table);
    if (rows.length > limit) wrap.append(note(`Showing the first ${limit} of ${rows.length} rows. Open the file to see everything.`));
    return wrap;
  }
  function parseDelimited(text, delimiter) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false; else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === delimiter) { row.push(cell); cell = ''; }
      else if (char === '\n' || char === '\r') { if (char === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length > 5000) break; }
      else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // ---------- Office files are zip archives of XML
  const xml = (text) => new DOMParser().parseFromString(text, 'application/xml');
  const local = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  async function readXlsx(bytes) {
    await loadScript('../../vendor/jszip.min.js');
    const zip = await window.JSZip.loadAsync(bytes);
    const read = async (name) => { const file = zip.file(name); return file ? xml(await file.async('string')) : null; };
    const shared = (await read('xl/sharedStrings.xml'));
    const strings = shared ? local(shared, 'si').map((item) => local(item, 't').map((t) => t.textContent).join('')) : [];
    const book = await read('xl/workbook.xml');
    const rels = await read('xl/_rels/workbook.xml.rels');
    const targets = new Map(rels ? local(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]) : []);
    const sheets = [];
    for (const sheet of book ? local(book, 'sheet') : []) {
      const target = targets.get(sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? sheet.getAttribute('r:id')) ?? '';
      const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      const doc = await read(path);
      if (!doc) continue;
      const grid = [];
      for (const row of local(doc, 'row')) {
        const rowIndex = Number(row.getAttribute('r')) - 1;
        if (!(rowIndex >= 0) || rowIndex > 2000) continue;
        for (const cell of local(row, 'c')) {
          const ref = /^([A-Z]+)/.exec(cell.getAttribute('r') ?? '')?.[1] ?? '';
          const column = [...ref].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
          if (!(column >= 0) || column > 60) continue;
          const type = cell.getAttribute('t');
          const value = local(cell, 'v')[0]?.textContent ?? '';
          const text = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ? local(cell, 't').map((t) => t.textContent).join('') : type === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : value;
          (grid[rowIndex] ??= [])[column] = text;
        }
      }
      sheets.push({ name: sheet.getAttribute('name') ?? 'Sheet', rows: Array.from(grid, (row) => row ?? []) });
    }
    return sheets;
  }
  async function readPptx(bytes) {
    await loadScript('../../vendor/jszip.min.js');
    const zip = await window.JSZip.loadAsync(bytes);
    const slides = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
    const result = [];
    for (const name of slides) {
      const doc = xml(await zip.file(name).async('string'));
      const paragraphs = local(doc, 'p').map((p) => local(p, 't').map((t) => t.textContent).join('')).filter((text) => text.trim());
      result.push(paragraphs);
    }
    return result;
  }

  window.relayDocReaders = { readXlsx, readPptx, loadScript }; // also used to read attachments (file-reader.js)

  // ---------- renderers: each returns what goes into the panel
  const renderers = {
    // PDFs are drawn by PDF.js with Relay's own toolbar (pages, zoom, fit width, rotate). The page list scrolls, only the
    // pages near the screen are rendered and the text can be selected. A pen, a highlighter and an eraser draw on the
    // pages (kept for the file); "Add to whiteboard" in the header puts the current page, with the drawing, on the board.
    async pdf(file) {
      const pdfjs = await import('../../vendor/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdf.worker.min.mjs', document.baseURI).href;
      const doc = await pdfjs.getDocument({ data: file.bytes.slice(), useSystemFonts: true, isEvalSupported: false, enableHWA: true }).promise;
      const here = current;
      here?.cleanups.push(() => { void doc.destroy(); });
      const total = doc.numPages;
      const pageLimit = 400;
      const shownPages = Math.min(total, pageLimit);
      const cssPerPoint = 96 / 72;
      const icon = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });
      const tool = (name, label, handler) => { const node = el('button', { type: 'button', class: 'icon-button', title: label, 'aria-label': label }, icon(name)); node.addEventListener('click', handler); return node; };
      const pageInput = el('input', { class: 'pdf-page-input', type: 'text', inputmode: 'numeric', 'aria-label': 'Page', value: '1' });
      const pageCount = el('span', { class: 'pdf-page-count', text: '/ ' + total });
      const zoomLabel = el('span', { class: 'pdf-zoom', text: '' });
      const scroller = el('div', { class: 'pdf-scroll' });
      let scale = 1, rotation = 0;
      const sizes = [];      // [width, height] of every page in points, before rotation
      const holders = [];
      const rendered = new Map();   // page index -> render mark

      // ----- drawing: strokes live in page space (points, unrotated), so they follow zoom and rotation
      const inkKey = 'relay-pdf-ink:' + (here?.path ?? '');
      let strokes = {};
      try { strokes = JSON.parse(localStorage.getItem(inkKey) || '{}') || {}; } catch { strokes = {}; }
      const history = [];
      let annotating = false, inkTool = 'pen', inkColor = '#ef4444', inkSize = 1;
      const saveInk = () => { try { if (Object.values(strokes).some((list) => list.length)) localStorage.setItem(inkKey, JSON.stringify(strokes)); else localStorage.removeItem(inkKey); } catch { /* not remembered */ } };
      const remember = () => { history.push(JSON.stringify(strokes)); if (history.length > 40) history.shift(); };
      const toBase = (index, u, v) => { const [w, h] = sizes[index]; return rotation === 90 ? [v, h - u] : rotation === 180 ? [w - u, h - v] : rotation === 270 ? [w - v, u] : [u, v]; };
      const toDisplay = (index, x, y) => { const [w, h] = sizes[index]; return rotation === 90 ? [h - y, x] : rotation === 180 ? [w - x, h - y] : rotation === 270 ? [y, w - x] : [x, y]; };
      function paint(ctx, index, k) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const stroke of strokes[index] ?? []) {
          ctx.beginPath();
          for (let i = 0; i < stroke.p.length; i += 2) {
            const [u, v] = toDisplay(index, stroke.p[i], stroke.p[i + 1]);
            if (i) ctx.lineTo(u * k, v * k); else ctx.moveTo(u * k, v * k);
          }
          if (stroke.p.length === 2) { const [u, v] = toDisplay(index, stroke.p[0], stroke.p[1]); ctx.lineTo(u * k + 0.01, v * k); }
          ctx.lineWidth = stroke.w * k;
          ctx.strokeStyle = stroke.c;
          ctx.globalAlpha = stroke.t === 'hl' ? 0.38 : 1;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      function makeInk(index, width, height, ratio) {
        const canvas = el('canvas', { class: 'pdf-ink' });
        canvas.width = Math.floor(width * ratio);
        canvas.height = Math.floor(height * ratio);
        canvas.style.width = Math.floor(width) + 'px';
        canvas.style.height = Math.floor(height) + 'px';
        const redraw = () => { const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height); paint(ctx, index, scale * ratio); };
        redraw();
        let live = null;
        const point = (event) => { const r = canvas.getBoundingClientRect(); return [(event.clientX - r.left) / scale, (event.clientY - r.top) / scale]; };
        const erase = (event) => {
          const [u, v] = point(event);
          const reach = 10 / scale;
          const list = strokes[index] ?? [];
          const kept = list.filter((stroke) => !stroke.p.some((_, i) => i % 2 === 0 && Math.hypot(toDisplay(index, stroke.p[i], stroke.p[i + 1])[0] - u, toDisplay(index, stroke.p[i], stroke.p[i + 1])[1] - v) < reach + stroke.w / 2));
          if (kept.length !== list.length) { strokes[index] = kept; redraw(); }
        };
        canvas.addEventListener('pointerdown', (event) => {
          if (!annotating || event.button !== 0) return;
          event.preventDefault();
          canvas.setPointerCapture(event.pointerId);
          remember();
          if (inkTool === 'eraser') { live = 'erase'; erase(event); return; }
          const [x, y] = toBase(index, ...point(event));
          live = { t: inkTool, c: inkColor, w: (inkTool === 'hl' ? 11 : 1.6) * inkSize, p: [x, y] };
          (strokes[index] ??= []).push(live);
          redraw();
        });
        canvas.addEventListener('pointermove', (event) => {
          if (!live) return;
          if (live === 'erase') { erase(event); return; }
          const [x, y] = toBase(index, ...point(event));
          const n = live.p.length;
          if (Math.hypot(x - live.p[n - 2], y - live.p[n - 1]) < 0.4) return;
          live.p.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
          redraw();
        });
        const finish = (event) => { if (!live) return; try { canvas.releasePointerCapture(event.pointerId); } catch { /* released */ } live = null; saveInk(); };
        canvas.addEventListener('pointerup', finish);
        canvas.addEventListener('pointercancel', finish);
        canvas.redraw = redraw;
        return canvas;
      }

      const sized = (index) => { const [w, h] = sizes[index]; return rotation % 180 ? [h, w] : [w, h]; };
      // Page sizes change at once; what is already drawn is stretched to the new size (a little soft) instead of leaving
      // blank pages, and the sharp pages are drawn once the zooming has paused. A turn of the pages starts from blank ones.
      let sharpTimer = 0;
      function layout({ blank = false, now = false } = {}) {
        holders.forEach((holder, index) => {
          const [w, h] = sized(index);
          const width = Math.round(w * scale), height = Math.round(h * scale);
          holder.style.width = width + 'px';
          holder.style.height = height + 'px';
          if (blank) { holder.replaceChildren(); return; }
          for (const node of holder.children) {
            if (node.classList.contains('textLayer')) node.hidden = true;
            else { node.style.width = width + 'px'; node.style.height = height + 'px'; }
          }
        });
        zoomLabel.textContent = Math.round(scale / cssPerPoint * 100) + '%';
        clearTimeout(sharpTimer);
        sharpTimer = setTimeout(() => { rendered.clear(); update(); }, blank || now ? 0 : 160);
      }
      async function draw(index) {
        if (rendered.has(index)) return;
        const mark = { scale, rotation };
        rendered.set(index, mark);
        const page = await doc.getPage(index + 1);
        if (rendered.get(index) !== mark) return;
        const viewport = page.getViewport({ scale, rotation });
        // A very large page is drawn with fewer pixels than the screen has: it would cost far more than it shows.
        let ratio = window.devicePixelRatio || 1;
        if (viewport.width * viewport.height * ratio * ratio > 12e6) ratio = Math.sqrt(12e6 / (viewport.width * viewport.height));
        const canvas = el('canvas');
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = Math.floor(viewport.width) + 'px';
        canvas.style.height = Math.floor(viewport.height) + 'px';
        const holder = holders[index];
        const text = el('div', { class: 'textLayer' });
        text.style.setProperty('--scale-factor', String(scale));
        text.style.setProperty('--total-scale-factor', String(scale));
        text.style.width = canvas.style.width;
        text.style.height = canvas.style.height;
        try {
          await page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
          if (rendered.get(index) !== mark) return;
          holder.replaceChildren(canvas, text, makeInk(index, viewport.width, viewport.height, ratio));
          // The picture is on screen; the selectable text is built in a free moment, and only if the page is still wanted.
          await new Promise((resolve) => (window.requestIdleCallback ? requestIdleCallback(resolve, { timeout: 700 }) : setTimeout(resolve, 60)));
          if (rendered.get(index) !== mark) return;
          await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport }).render();
        } catch { /* a page that cannot be drawn stays blank */ }
      }
      // Which pages are on screen is worked out from where they sit (a binary search, since the pages follow each other): no
      // observer and no walk over all pages on every scroll.
      const firstBelow = (y) => { let low = 0, high = holders.length - 1, found = holders.length; while (low <= high) { const mid = (low + high) >> 1; if (holders[mid].offsetTop + holders[mid].offsetHeight >= y) { found = mid; high = mid - 1; } else low = mid + 1; } return found; };
      const lastAbove = (y) => { let low = 0, high = holders.length - 1, found = -1; while (low <= high) { const mid = (low + high) >> 1; if (holders[mid].offsetTop <= y) { found = mid; low = mid + 1; } else high = mid - 1; } return found; };
      const queue = new Set();
      let drawing = 0, lastScroll = 0, waiting = 0;
      function pump() {
        // While the pages are moving nothing new is started (drawing a page blocks the page for a moment and would make the
        // scroll stutter); it begins when they stop. One page at a time, the one nearest to the reader first.
        const moving = performance.now() - lastScroll < 110;
        if (moving && queue.size) { clearTimeout(waiting); waiting = setTimeout(pump, 120); return; }
        while (drawing < 1 && queue.size) {
          const centre = currentPage();
          let best = -1;
          for (const index of queue) if (best < 0 || Math.abs(index - centre) < Math.abs(best - centre)) best = index;
          queue.delete(best);
          drawing++;
          draw(best).finally(() => { drawing--; pump(); });
        }
      }
      function update() {
        const top = scroller.scrollTop, bottom = top + scroller.clientHeight;
        const from = firstBelow(top - 900), to = lastAbove(bottom + 900);
        for (const index of queue) if (index < from || index > to) queue.delete(index);
        for (let index = from; index <= to; index++) if (!rendered.has(index)) queue.add(index);
        // Pages far from the screen give their pictures back, so a long document does not fill the memory.
        const farFrom = firstBelow(top - 3200), farTo = lastAbove(bottom + 3200);
        for (const index of [...rendered.keys()]) if (index < farFrom || index > farTo) { rendered.delete(index); holders[index]?.replaceChildren(); }
        pump();
      }
      here?.cleanups.push(() => { clearTimeout(sharpTimer); queue.clear(); });
      function currentPage() {
        const top = scroller.scrollTop + scroller.clientHeight * 0.3;
        let low = 0, high = holders.length - 1, found = 0;
        while (low <= high) { const mid = (low + high) >> 1; if (holders[mid].offsetTop <= top) { found = mid; low = mid + 1; } else high = mid - 1; }
        return found;
      }
      const goTo = (index) => { const target = Math.min(Math.max(index, 0), shownPages - 1); holders[target]?.scrollIntoView({ block: 'start' }); pageInput.value = String(target + 1); };
      function fitWidth() { scale = Math.max(0.3, (scroller.clientWidth - 32) / sized(0)[0]); }
      // Zooming keeps the point under the pointer (or the middle of the view) where it is, rather than jumping to a page top.
      function zoom(factor, anchor = scroller.clientHeight / 2) {
        const before = scale;
        scale = Math.min(6, Math.max(0.3, scale * factor));
        if (scale === before) return;
        const target = (scroller.scrollTop + anchor) * (scale / before) - anchor;
        layout();
        scroller.scrollTop = target;
      }
      let scrollFrame = 0;
      scroller.addEventListener('scroll', () => {
        lastScroll = performance.now();
        if (scrollFrame) return;
        scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; if (document.activeElement !== pageInput) pageInput.value = String(currentPage() + 1); update(); });
      }, { passive: true });
      pageInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { goTo(parseInt(pageInput.value, 10) - 1); pageInput.blur(); } });
      pageInput.addEventListener('focus', () => pageInput.select());
      scroller.addEventListener('wheel', (event) => { if (event.ctrlKey) { event.preventDefault(); zoom(Math.exp(-event.deltaY * 0.0022), event.clientY - scroller.getBoundingClientRect().top); } }, { passive: false });

      // ----- the drawing bar (compact, under the page bar)
      const redrawAll = () => { for (const canvas of scroller.querySelectorAll('.pdf-ink')) canvas.redraw?.(); };
      const pick = (group, value) => { for (const node of group) node.setAttribute('aria-pressed', String(node.dataset.value === value)); };
      const toolButtons = ['pen', 'hl', 'eraser'].map((value) => {
        const node = el('button', { type: 'button', class: 'icon-button', 'data-value': value, title: { pen: 'Pen', hl: 'Highlighter', eraser: 'Eraser' }[value], 'aria-label': { pen: 'Pen', hl: 'Highlighter', eraser: 'Eraser' }[value], 'aria-pressed': String(value === inkTool) }, icon({ pen: 'pencil-simple-line', hl: 'highlighter', eraser: 'eraser' }[value]));
        node.addEventListener('click', () => { inkTool = value; if (value === 'hl' && inkColor === '#ef4444') setColor('#facc15'); pick(toolButtons, value); });
        return node;
      });
      const palette = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#111111', '#ffffff'];
      const swatches = palette.map((value) => {
        const node = el('button', { type: 'button', class: 'pdf-swatch', 'data-value': value, title: 'Colour', 'aria-label': 'Colour ' + value, 'aria-pressed': String(value === inkColor) });
        node.style.setProperty('--swatch', value);
        node.addEventListener('click', () => { setColor(value); if (inkTool === 'eraser') { inkTool = 'pen'; pick(toolButtons, 'pen'); } });
        return node;
      });
      function setColor(value) { inkColor = value; pick(swatches, value); }
      const sizeButton = el('button', { type: 'button', class: 'icon-button', title: 'Line width', 'aria-label': 'Line width' }, el('span', { class: 'pdf-size-dot' }));
      const sizes3 = [1, 2, 3.5];
      sizeButton.addEventListener('click', () => { inkSize = sizes3[(sizes3.indexOf(inkSize) + 1) % sizes3.length]; sizeButton.firstChild.style.setProperty('--dot', 2 + sizes3.indexOf(inkSize) * 2 + 'px'); });
      sizeButton.firstChild.style.setProperty('--dot', '2px');
      const undo = tool('arrow-u-up-left', 'Undo', () => { const last = history.pop(); if (last === undefined) return; strokes = JSON.parse(last); redrawAll(); saveInk(); });
      const clear = tool('trash', 'Clear the drawing', () => { if (!Object.values(strokes).some((list) => list.length)) return; remember(); strokes = {}; redrawAll(); saveInk(); });
      const inkBar = el('div', { class: 'pdf-ink-bar', hidden: '' }, ...toolButtons, el('span', { class: 'pdf-sep' }), ...swatches, sizeButton, el('span', { class: 'vm-spacer' }), undo, clear);
      const draw2 = tool('pencil-simple-line', 'Draw on the pages', () => {
        annotating = !annotating;
        draw2.setAttribute('aria-pressed', String(annotating));
        inkBar.hidden = !annotating;
        view.toggleAttribute('data-annotating', annotating);
      });
      draw2.setAttribute('aria-pressed', 'false');
      const bar = el('div', { class: 'pdf-bar' },
        tool('caret-up', 'Previous page', () => goTo(currentPage() - 1)),
        tool('caret-down', 'Next page', () => goTo(currentPage() + 1)),
        pageInput, pageCount,
        el('span', { class: 'vm-spacer' }),
        tool('minus', 'Zoom out', () => zoom(1 / 1.2)), zoomLabel, tool('plus', 'Zoom in', () => zoom(1.2)),
        tool('arrows-out-line-horizontal', 'Fit to width', () => { const keep = currentPage(); fitWidth(); layout({ now: true }); goTo(keep); }),
        tool('arrow-clockwise', 'Rotate', () => { const keep = currentPage(); rotation = (rotation + 90) % 360; layout({ blank: true }); goTo(keep); }),
        draw2);
      const view = el('div', { class: 'pdf-view' }, bar, inkBar, scroller);

      // The current page as a picture, with what was drawn on it (for the whiteboard).
      const boardPage = async (index) => {
        const page = await doc.getPage(index + 1);
        const [w, h] = sized(index);
        const k = Math.min(2.5, 1800 / Math.max(w, h));
        const viewport = page.getViewport({ scale: k, rotation });
        const canvas = el('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, canvas, viewport }).promise;
        paint(ctx, index, k);
        return canvas.toDataURL('image/webp', 0.92);
      };
      if (here) {
        here.boardSource = () => boardPage(currentPage());
        here.boardPages = { count: shownPages, current: () => currentPage(), render: boardPage };
      }

      // The page sizes are read first so the scroll bar is right from the start.
      for (let i = 0; i < shownPages; i++) {
        const page = await doc.getPage(i + 1);
        const viewport = page.getViewport({ scale: 1 });
        sizes.push([viewport.width, viewport.height]);
        const holder = el('div', { class: 'pdf-page' });
        holders.push(holder);
        scroller.append(holder);
      }
      if (total > pageLimit) scroller.append(note(`Showing the first ${pageLimit} of ${total} pages. Open the file to see everything.`));
      // PDFs open at 56 %; the rotate button keeps the zoom, "Fit to width" is one click away.
      requestAnimationFrame(() => { scale = 0.56 * cssPerPoint; layout({ now: true }); });
      return view;
    },
    image(file) {
      const type = imageTypes[extensionOf(file.name)] ?? 'image/png';
      const picture = el('img', { class: 'viewer-image', alt: file.name, src: blobUrl(file.bytes, type) });
      if (current) current.boardSource = () => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(new Blob([file.bytes], { type })); });
      return el('div', { class: 'viewer-center' }, picture);
    },
    markdown(file) {
      const prose = el('div', { class: 'viewer-prose' });
      const text = decode(file.bytes);
      renderMessage(prose, text);
      const source = el('pre', { class: 'viewer-source', hidden: '' }, el('code', { text }));
      return el('div', { class: 'viewer-stack' }, prose, source);
    },
    text(file) {
      const ext = extensionOf(file.name);
      const text = decode(file.bytes.length > 600000 ? file.bytes.subarray(0, 600000) : file.bytes);
      const code = el('code', { text });
      const language = codeLanguages[ext];
      if (language && window.hljs?.getLanguage(language) && text.length <= 200000) { code.className = 'language-' + language; window.hljs.highlightElement(code); }
      const pre = el('pre', { class: 'viewer-source' }, code);
      return el('div', { class: 'viewer-stack' }, pre, file.bytes.length > 600000 ? note('Only the first 600 KB are shown. Open the file to see the rest.') : null);
    },
    csv(file) {
      const text = decode(file.bytes);
      const delimiter = extensionOf(file.name) === 'tsv' ? '\t' : (text.split('\n', 1)[0].split(';').length > text.split('\n', 1)[0].split(',').length ? ';' : ',');
      return el('div', { class: 'viewer-stack' }, tableOf(parseDelimited(text, delimiter)));
    },
    html(file) {
      const text = decode(file.bytes);
      // Sandboxed without allow-same-origin so the page stays isolated while local CSS, images and scripts work.
      const frame = el('iframe', { class: 'viewer-frame light', sandbox: 'allow-scripts allow-forms', title: file.name, src: blobUrl(file.previewHtml ?? text, 'text/html') });
      const source = el('pre', { class: 'viewer-source', hidden: '' }, el('code', { text }));
      return el('div', { class: 'viewer-stack fill' }, frame, source);
    },
    async docx(file) {
      await loadScript('../../vendor/mammoth.browser.min.js');
      const { value } = await window.mammoth.convertToHtml({ arrayBuffer: file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength) });
      const paper = el('article', { class: 'viewer-paper' });
      paper.append(sanitize(value));
      return el('div', { class: 'viewer-stack' }, paper);
    },
    async xlsx(file) {
      const sheets = await readXlsx(file.bytes);
      if (!sheets.length) return note('This workbook has no readable sheets.');
      const holder = el('div', { class: 'viewer-sheet' });
      const tabs = el('div', { class: 'viewer-tabs', role: 'tablist' });
      const show = (index) => {
        [...tabs.children].forEach((button, i) => button.setAttribute('aria-selected', String(i === index)));
        holder.replaceChildren(sheets[index].rows.length ? tableOf(sheets[index].rows, { header: false, limit: 1000 }) : note('This sheet is empty.'));
      };
      sheets.forEach((sheet, index) => {
        const button = el('button', { type: 'button', role: 'tab', text: sheet.name });
        button.addEventListener('click', () => show(index));
        tabs.append(button);
      });
      show(0);
      return el('div', { class: 'viewer-stack' }, sheets.length > 1 ? tabs : null, holder);
    },
    async pptx(file) {
      const slides = await readPptx(file.bytes);
      if (!slides.length) return note('This presentation has no readable slides.');
      return el('div', { class: 'viewer-stack viewer-slides' }, note('Text of the slides (pictures and layout are not drawn here). Open the file for the full presentation.'),
        ...slides.map((paragraphs, index) => el('section', { class: 'viewer-slide' }, el('small', { text: `Slide ${index + 1}` }),
          ...paragraphs.map((text, i) => el(i === 0 ? 'h4' : 'p', { text })))));
    },
    other(file) {
      return el('div', { class: 'viewer-center' }, note('This kind of file cannot be shown here.'), el('button', { type: 'button', class: 'action-button', text: 'Open with the default app' }));
    },
  };

  // ---------- the panel
  function freeCurrent() {
    for (const url of current?.urls ?? []) URL.revokeObjectURL(url);
    for (const cleanup of current?.cleanups ?? []) { try { cleanup(); } catch { /* already gone */ } }
    current = null;
  }
  const meta = (file, label) => [label, window.fileSize ? window.fileSize(file.size) : Math.round(file.size / 1024) + ' KB'].filter(Boolean).join(' · ');
  function setHeader(name, label, size) {
    const info = typeof describeFile === 'function' ? describeFile({ name, type: '' }) : { kind: 'file', icon: 'file', label: '' };
    nameLabel.textContent = typeof displayFileName === 'function' ? displayFileName(name) : name;
    nameLabel.title = name;
    metaLabel.textContent = [label || info.label, size].filter(Boolean).join(' · ');
    tile.dataset.kind = info.kind;
    // The tile shows the logo of the language of a source file (and goes back to the plain icon for other files).
    tile.classList.remove('logo', 'lang');
    tile.removeAttribute('style');
    tile.replaceChildren(Object.assign(document.createElement('i'), { className: 'ph-fill ph-' + info.icon }));
    if (typeof paintFileTile === 'function') paintFileTile(tile, name);
  }
  async function show(path) {
    const token = ++loadToken;
    freeCurrent();
    current = { path, urls: [], cleanups: [], token };
    const name = path.split(/[\\/]/).at(-1);
    setHeader(name, '', '');
    panel.dataset.kind = 'loading';
    boardButton.hidden = true;
    sourceToggle.hidden = true;
    sourceToggle.setAttribute('aria-pressed', 'false');
    body.replaceChildren(el('div', { class: 'viewer-center' }, el('i', { class: 'ph ph-circle-notch spin', 'aria-hidden': 'true' })));
    try {
      const file = await api.read(path);
      if (token !== loadToken) return;
      const kind = kindOf(file.name);
      setHeader(file.name, '', typeof fileSize === 'function' ? fileSize(file.size) : '');
      panel.dataset.kind = kind;
      const view = await renderers[kind](file);
      if (token !== loadToken) return;
      body.replaceChildren(view);
      boardButton.hidden = !current?.boardSource;
      if (kind === 'other') view.querySelector('button')?.addEventListener('click', () => openExternally());
      sourceToggle.hidden = !(kind === 'markdown' || kind === 'html');
      for (const link of body.querySelectorAll('.viewer-prose a[href]')) link.addEventListener('click', (event) => { event.preventDefault(); void window.relayApp.openExternal(link.getAttribute('href')); });
    } catch (error) {
      if (token !== loadToken) return;
      body.replaceChildren(el('div', { class: 'viewer-center' }, note(errorText(error)), el('button', { type: 'button', class: 'action-button', text: 'Open with the default app' })));
      body.querySelector('button')?.addEventListener('click', () => openExternally());
    }
  }
  const openExternally = () => { if (current?.path) void api.open(current.path).catch((error) => window.showToast?.(errorText(error), { key: 'viewer-open', kind: 'info', duration: 5000 })); };

  // The panel takes the width of the browser/whiteboard (so the chat does not move when they swap places).
  const splitter = byId('viewer-splitter');
  const chatMin = 400;
  const panelMin = 380;
  let preferredWidth = null;
  const widthKey = 'relay-viewer-width';
  try { preferredWidth = Number(localStorage.getItem(widthKey)) || null; } catch { /* default width */ }
  function applyWidth() {
    const total = workspace.clientWidth;
    const sidebar = byId('sidebar');
    const sideWidth = sidebar && !sidebar.hidden ? sidebar.getBoundingClientRect().width : 0;
    const max = Math.max(panelMin, total - chatMin - sideWidth);
    const wanted = window.relayPanelWidth?.get() ?? preferredWidth ?? Math.round(total * 0.5);
    workspace.style.setProperty('--viewer-width', Math.min(Math.max(wanted, panelMin), max) + 'px');
  }
  new ResizeObserver(applyWidth).observe(workspace);
  splitter.addEventListener('pointerdown', (event) => { if (event.button === 0) { splitter.setPointerCapture(event.pointerId); splitter.dataset.dragging = ''; event.preventDefault(); } });
  splitter.addEventListener('pointermove', (event) => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    preferredWidth = Math.round(workspace.getBoundingClientRect().right - event.clientX);
    try { localStorage.setItem(widthKey, String(preferredWidth)); } catch { /* not remembered */ }
    window.relayPanelWidth?.set(preferredWidth);
    applyWidth();
  });
  splitter.addEventListener('pointerup', (event) => { delete splitter.dataset.dragging; splitter.releasePointerCapture(event.pointerId); });

  function setViewer(on) {
    if (on === active()) return;
    if (on) {
      let swap = false;
      if (!browserPanel.hidden && typeof window.hideBrowserNow === 'function') { window.hideBrowserNow(); swap = true; }
      if (document.body.dataset.board === 'on' && typeof window.hideBoardNow === 'function') { window.hideBoardNow(); swap = true; }
      if (window.hideVmNow?.()) swap = true;
      if (window.hideOfficeNow?.()) swap = true;
      closing = false;
      applyWidth();
      document.body.dataset.viewer = 'on';
      void window.slidePanel(panel, true, { fade: swap });
    } else {
      closing = true;
      document.body.dataset.viewer = 'off';
      void window.slidePanel(panel, false).then(() => { closing = false; freeCurrent(); body.replaceChildren(); });
    }
  }
  // The browser, the whiteboard and the machine call this when they take the place: the panel is gone at once.
  window.hideViewerNow = () => {
    if (!active()) return false;
    panel._slide?.cancel();
    panel.classList.remove('sliding');
    panel.style.removeProperty('--slide-w');
    closing = false;
    panel.hidden = true;
    document.body.dataset.viewer = 'off';
    freeCurrent();
    body.replaceChildren();
    return true;
  };
  // Spreadsheets, documents and presentations open in their editors beside the chat, not in the file viewer.
  const officeKinds = { xlsx: 'sheet', docx: 'doc', pptx: 'slide' };
  const baseName = (path) => String(path ?? '').split(/[\\/]/).at(-1).toLowerCase();
  async function openInOffice(path) {
    const kind = officeKinds[baseName(path).split('.').at(-1)];
    if (!kind || !window.relayTabs?.openOfficeBesideCurrent) return false;
    const root = document.getElementById('workspace-root')?.dataset.root ?? '';
    const full = /^(?:[a-z]:[\\/]|[\\/])/i.test(path) || !root ? path : root.replace(/[\\/]+$/, '') + (root.includes('\\') ? '\\' : '/') + path;
    const same = (value) => String(value ?? '').replace(/\\/g, '/').toLowerCase();
    const open = window.relayTabs.model.tabs.find((tab) => tab.kind === 'office' && same(tab.path) === same(full));
    // A file the editors may not read (outside the workspace, or gone) is shown by the viewer as before.
    if (!open) { try { await window.relayOfficeFiles.read(full); } catch { return false; } }
    window.hideViewerNow?.();
    return window.relayTabs.openOfficeBesideCurrent({ ...(open && { id: open.docId }), kind, title: String(path).split(/[\\/]/).at(-1), path: open?.path ?? full });
  }
  window.openFileViewer = async (path) => { if (await openInOffice(path)) return; setViewer(true); return show(path); };
  window.isViewableFile = (path) => kindOf(path) !== 'other';
  // A picture of the chat (generated, attached) in the same side panel as files.
  window.openPictureViewer = (src, name = 'Picture') => {
    setViewer(true);
    ++loadToken;
    freeCurrent();
    current = { path: null, urls: [], cleanups: [], boardSource: async () => src };
    setHeader(name, '', '');
    panel.dataset.kind = 'image';
    sourceToggle.hidden = true;
    boardButton.hidden = false;
    body.replaceChildren(el('div', { class: 'viewer-center' }, el('img', { class: 'viewer-image', alt: name, src })));
  };
  window.openTextViewer = (name, text) => {
    setViewer(true);
    ++loadToken;
    freeCurrent();
    current = { path: null, urls: [], cleanups: [] };
    setHeader(name || 'Attachment', '', '');
    panel.dataset.kind = 'text';
    sourceToggle.hidden = true;
    boardButton.hidden = true;
    body.replaceChildren(el('div', { class: 'viewer-stack' }, el('pre', { class: 'viewer-source', text: String(text ?? '') })));
  };
  // Where a file from the chat can be opened. HTML opens in the browser by default; the choice is remembered per kind of file.
  // "Run" opens a terminal beside the chat and starts the program in it.
  const openMethods = { browser: { label: 'Browser', icon: 'globe' }, editor: { label: 'Code editor', icon: 'code' }, viewer: { label: 'Preview', icon: 'eye' }, photo: { label: 'Photo Editor', icon: 'paint-brush' },
    run: { label: 'Run in terminal', icon: 'play', title: 'Run in a terminal beside the chat' } };
  const openWithKey = 'relay.openWith.v1';
  const extOf = (path) => baseName(path).split('.').at(-1).toLowerCase();
  // How a program is started in the terminal (PowerShell): by the kind of file. `file` is already quoted.
  const compiled = (compiler, file) => `${compiler} ${file} -o "$env:TEMP\\relay-run.exe"; if ($?) { & "$env:TEMP\\relay-run.exe" }`;
  const runners = {
    py: (file) => `$p = if (Get-Command py -ErrorAction SilentlyContinue) { 'py' } else { 'python' }; & $p ${file}`,
    pyw: (file) => `$p = if (Get-Command py -ErrorAction SilentlyContinue) { 'py' } else { 'python' }; & $p ${file}`,
    js: (file) => `node ${file}`, mjs: (file) => `node ${file}`, cjs: (file) => `node ${file}`,
    ts: (file) => `npx tsx ${file}`,
    ps1: (file) => `& ${file}`, bat: (file) => `& ${file}`, cmd: (file) => `& ${file}`,
    sh: (file) => `bash ${file}`, bash: (file) => `bash ${file}`,
    go: (file) => `go run ${file}`, rb: (file) => `ruby ${file}`, php: (file) => `php ${file}`, lua: (file) => `lua ${file}`,
    r: (file) => `Rscript ${file}`, java: (file) => `java ${file}`,
    c: (file) => compiled('gcc', file), cpp: (file) => compiled('g++', file), cc: (file) => compiled('g++', file), cxx: (file) => compiled('g++', file),
    rs: (file) => compiled('rustc', file),
  };
  const quoted = (text) => "'" + String(text).replace(/'/g, "''") + "'";
  const runCommandFor = (path) => runners[extOf(path)]?.(quoted(path)) ?? null;
  const openWithKeyFor = (path) => (extOf(path) === 'htm' ? 'html' : extOf(path));
  const openChoices = (path) => {
    const ext = extOf(path);
    if (officeKinds[ext]) return [];
    if (ext === 'html' || ext === 'htm') return ['browser', 'viewer', 'editor'];
    // Pictures the Photo Editor can edit; the preview stays the default.
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext) && window.relayPhoto) return ['viewer', 'photo', 'editor'];
    const base = window.isViewableFile(path) ? ['viewer', 'editor'] : [];
    if (!runners[ext]) return base;
    return base.length ? [...base, 'run'] : ['editor', 'run'];
  };
  const rememberedOpen = () => { try { return JSON.parse(localStorage.getItem(openWithKey) ?? '{}') ?? {}; } catch { return {}; } };
  const preferredOpen = (path) => {
    const choices = openChoices(path);
    const saved = rememberedOpen()[openWithKeyFor(path)];
    if (choices.includes(saved)) return saved;
    if (!choices.length) return null;
    if (choices[0] === 'browser') return 'browser';
    const isCode = Boolean(codeLanguages[extOf(path)] && !isDocument(path));
    const wanted = (isCode || window.relayTabs?.hasEditorChatSplit?.()) ? 'editor' : 'viewer';
    return choices.includes(wanted) ? wanted : choices[0];
  };
  window.openFileChoices = openChoices;
  const fullPathOf = (path) => {
    const root = document.getElementById('workspace-root')?.dataset.root ?? '';
    return /^(?:[a-z]:[\\/]|[\\/])/i.test(path) || !root ? path : root.replace(/[\\/]+$/, '') + (root.includes('\\') ? '\\' : '/') + path;
  };
  async function openWith(path, method) {
    if (method === 'browser') {
      if (!(await window.relayTabs?.showBrowserBesideChat?.())) throw new Error('The browser panel could not be opened here.');
      await window.relayBrowser.openFile(fullPathOf(path));
    } else if (method === 'editor') {
      window.relayTabs?.open?.('editor');
      window.hideViewerNow?.();
      await window.relayEditor?.openFromWindow(fullPathOf(path));
    } else if (method === 'photo') {
      window.hideViewerNow?.();
      await window.relayPhoto.ensureOpen();
      await window.relayPhoto.openImage(fullPathOf(path));
    } else if (method === 'run') {
      const file = fullPathOf(path);
      const command = runCommandFor(file);
      if (!command || !window.relayTerminalView?.run) throw new Error('This kind of file cannot be run.');
      const folder = file.replace(/[\\/][^\\/]*$/, '');
      const label = typeof displayFileName === 'function' ? displayFileName(baseName(file)) : baseName(file);
      const started = await window.relayTerminalView.run({ name: 'Run ' + label, command: `Clear-Host; Set-Location -LiteralPath ${quoted(folder)}; ${command}` });
      if (!started) throw new Error('The terminal could not be started.');
    } else { await window.openFileViewer(path); }
  }
  window.openWorkspaceFile = async (path, method) => {
    try {
      if (await openInOffice(path)) return;
      const choice = method ?? preferredOpen(path);
      if (choice && openChoices(path).includes(choice)) { await openWith(path, choice); return; }
      if (await window.relayEditor?.openFromChat(path)) return;
      if (window.isViewableFile(path)) await window.openFileViewer(path);
      else await api.reveal(path);
    } catch (error) {
      window.showToast?.(errorText(error), { key: 'workspace-link', kind: 'info', duration: 5000 });
    }
  };
  window.isDocumentFile = isDocument;

  // Puts the picture (the current PDF page with its drawing, or the image) on the whiteboard, opening the board if needed.
  async function sendToBoard(makeSources) {
    if (boardButton.disabled) return;
    boardButton.disabled = true;
    try {
      const src = await makeSources();   // made first: opening the board takes this panel's place
      if (!window.relayBoard?.active()) {
        byId('whiteboard-mode')?.click();
        for (let waited = 0; waited < 3000 && !window.relayBoard?.active(); waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!(await window.relayBoard?.addPicture(src))) throw new Error('The whiteboard did not take the picture.');
    } catch (error) {
      window.showToast?.(errorText(error), { key: 'viewer-board', kind: 'info', duration: 5000 });
    } finally { boardButton.disabled = false; }
  }
  // "1-3, 5" -> [0, 1, 2, 4]; pages outside the document are left out.
  function pageList(text, count) {
    const picked = new Set();
    for (const part of String(text).split(/[,;]+/).map((piece) => piece.trim()).filter(Boolean)) {
      const range = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part);
      if (!range) return null;
      const from = Number(range[1]), to = Number(range[2] ?? range[1]);
      for (let page = Math.min(from, to); page <= Math.max(from, to); page++) if (page >= 1 && page <= count) picked.add(page - 1);
    }
    return [...picked].sort((a, b) => a - b);
  }
  const boardPagesMenu = (() => {
    const menu = el('div', { class: 'board-pages', popover: 'auto', role: 'menu', 'aria-label': 'Pages to add to the whiteboard' });
    const choice = (label, hint, run) => { const node = el('button', { type: 'button', role: 'menuitem', class: 'board-pages-choice' }, el('span', { text: label }), el('small', { text: hint })); node.addEventListener('click', () => { menu.hidePopover(); run(); }); return node; };
    const input = el('input', { type: 'text', class: 'board-pages-input', placeholder: 'Pages, e.g. 1-3, 5', 'aria-label': 'Pages' });
    const add = el('button', { type: 'submit', class: 'action-button' }, 'Add');
    const form = el('form', { class: 'board-pages-form' }, input, add);
    const limit = 12;
    const addPages = (indices) => {
      if (!indices?.length) { window.showToast?.('Type pages such as 1-3, 5.', { key: 'viewer-board', kind: 'info', duration: 4000 }); return; }
      const wanted = indices.slice(0, limit);
      if (indices.length > limit) window.showToast?.('Added the first ' + limit + ' of ' + indices.length + ' pages.', { key: 'viewer-board', kind: 'info', duration: 4000 });
      void sendToBoard(async () => { const out = []; for (const index of wanted) out.push(await current.boardPages.render(index)); return out; });
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const list = pageList(input.value, current?.boardPages?.count ?? 0);
      if (list === null || !list.length) { input.setCustomValidity?.(''); window.showToast?.('Type pages such as 1-3, 5.', { key: 'viewer-board', kind: 'info', duration: 4000 }); return; }
      menu.hidePopover();
      addPages(list);
    });
    menu.addEventListener('toggle', () => { if (menu.matches(':popover-open')) setTimeout(() => input.focus(), 30); });
    document.body.append(menu);
    return {
      show() {
        const pages = current.boardPages;
        const here = pages.current() + 1;
        menu.replaceChildren(
          choice('This page', 'page ' + here, () => addPages([here - 1])),
          choice('All pages', pages.count + (pages.count > limit ? ' (first ' + limit + ')' : ''), () => addPages([...Array(pages.count).keys()])),
          el('div', { class: 'board-pages-or', text: 'or choose' }),
          form,
        );
        input.value = '';
        const box = boardButton.getBoundingClientRect();
        Object.assign(menu.style, { top: Math.round(box.bottom + 8) + 'px', right: Math.round(Math.max(8, innerWidth - box.right)) + 'px', left: 'auto' });
        menu.showPopover();
      },
    };
  })();
  boardButton.addEventListener('click', () => {
    if (!current?.boardSource || boardButton.disabled) return;
    if (current.boardPages?.count > 1) { boardPagesMenu.show(); return; }
    void sendToBoard(() => current.boardSource());
  });
  byId('viewer-close').addEventListener('click', () => setViewer(false));
  byId('viewer-open').addEventListener('click', openExternally);
  byId('viewer-reveal').addEventListener('click', () => { if (current?.path) void api.reveal(current.path).catch(() => {}); });
  sourceToggle.addEventListener('click', () => {
    const on = sourceToggle.getAttribute('aria-pressed') !== 'true';
    sourceToggle.setAttribute('aria-pressed', String(on));
    const stack = body.querySelector('.viewer-stack');
    stack?.querySelector('.viewer-prose, .viewer-frame')?.toggleAttribute('hidden', on);
    stack?.querySelector('.viewer-source')?.toggleAttribute('hidden', !on);
  });

  // ---------- cards at the end of a message
  const statusLabel = { added: 'Created', modified: 'Updated' };
  // The Open button of a card, with "Open with…" on its arrow (preview, code editor, run in a terminal ...). `pathOf` gives the file
  // (it may not be known: a pasted text that was not saved), and a click on the button itself is a click on the card.
  window.addOpenButton = (card, pathOf) => {
    const more = el('span', { class: 'file-open-more', title: 'Open with…', role: 'button', 'aria-label': 'Open with…' }, el('i', { class: 'ph ph-caret-down', 'aria-hidden': 'true' }));
    card.append(el('span', { class: 'file-open' }, el('span', { class: 'file-open-main' }, el('i', { class: 'ph ph-arrow-square-out', 'aria-hidden': 'true' }), 'Open'), more));
    // The button shows the way this file will open; files with only one way keep a plain Open.
    const showMethod = () => {
      const path = pathOf();
      const method = path ? preferredOpen(path) : null;
      const choices = path ? openChoices(path) : [];
      card.querySelector('.file-open-main i').className = 'ph ph-' + (openMethods[method]?.icon ?? 'arrow-square-out');
      card.querySelector('.file-open-main').title = openMethods[method] ? (openMethods[method].title ?? 'Open in ' + openMethods[method].label) : 'Open';
      more.hidden = choices.length < 2;
    };
    showMethod();
    let moreWasOpen = false;
    more.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      moreWasOpen = document.getElementById('context-menu')?.matches(':popover-open') ?? false;
    });
    more.addEventListener('click', (event) => {
      event.stopPropagation();
      if (moreWasOpen) { moreWasOpen = false; return; }
      const path = pathOf();
      if (!path) return;
      const box = more.getBoundingClientRect();
      const current = preferredOpen(path);
      const items = openChoices(path).map((method) => ({ label: openMethods[method].label + (method === current ? '  ✓' : ''), icon: openMethods[method].icon,
        run: () => {
          try { localStorage.setItem(openWithKey, JSON.stringify({ ...rememberedOpen(), [openWithKeyFor(path)]: method })); } catch { /* not remembered */ }
          showMethod();
        } }));
      window.openRelayContextMenu?.(items, box.left, box.bottom + 4);
    });
  };
  window.renderFileCards = (row, files) => {
    row.querySelector(':scope > .file-cards')?.remove();
    const list = (files ?? []).filter((file) => file?.path);
    if (!list.length) return;
    const wrap = el('div', { class: 'file-cards' });
    for (const file of list) {
      const name = file.path.split(/[\\/]/).at(-1);
      // The Results panel (and its icon in the top bar) lists them too, also when the chat is opened again.
      if (typeof recordArtifact === 'function') recordArtifact({ kind: 'file', path: file.path, name, row });
      const info = typeof describeFile === 'function' ? describeFile({ name, type: '' }) : { kind: 'file', icon: 'file', label: '' };
      const tile = el('span', { class: 'file-tile' }, el('i', { class: 'ph-fill ph-' + info.icon, 'aria-hidden': 'true' }));
      if (typeof paintFileTile === 'function') paintFileTile(tile, name);
      const card = el('button', { type: 'button', class: 'file-card', 'data-kind': info.kind, title: file.path },
        tile,
        el('span', { class: 'file-text' }, el('strong', { text: typeof displayFileName === 'function' ? displayFileName(name) : name }), el('small', { text: [info.label, Number.isFinite(file.size) && typeof fileSize === 'function' ? fileSize(file.size) : ''].filter(Boolean).join(' · ') })));
      window.addOpenButton(card, () => file.path);
      card.addEventListener('click', () => { void window.openWorkspaceFile(file.path); });
      wrap.append(card);
    }
    const anchor = row.querySelector(':scope > .message-actions') ?? row.querySelector(':scope > .run-interrupted');
    if (anchor) anchor.before(wrap); else row.append(wrap);
    mergeCards(row);
  };
  // A document made in an editor and saved as a file is one thing: it gets one card (the file's).
  function mergeCards(row) {
    const files = new Set([...row.querySelectorAll(':scope > .file-cards:not(.office-cards) > .file-card')].map((card) => baseName(card.title)));
    for (const card of row.querySelectorAll(':scope > .office-cards > .file-card')) card.hidden = files.has(card.dataset.file);
    for (const wrap of row.querySelectorAll(':scope > .office-cards')) wrap.hidden = [...wrap.children].every((card) => card.hidden);
  }

  const officeCardMeta = {
    doc: { kind: 'doc', icon: 'file-text', label: 'Document' },
    sheet: { kind: 'sheet', icon: 'table', label: 'Spreadsheet' },
    slide: { kind: 'slides', icon: 'presentation-chart', label: 'Presentation' },
  };
  window.renderOfficeCards = (row, docs) => {
    row.querySelector(':scope > .office-cards')?.remove();
    const list = (docs ?? []).filter((doc) => doc && (doc.id || doc.path));
    if (!list.length) return;
    const wrap = el('div', { class: 'file-cards office-cards' });
    for (const doc of list) {
      const info = officeCardMeta[doc.kind] ?? officeCardMeta.doc;
      const title = doc.title || info.label;
      const file = doc.path ? doc.path.split(/[\\/]/).at(-1) : '';
      const sub = [info.label, !file ? 'Open beside chat' : file.toLowerCase() === title.toLowerCase() ? '' : file].filter(Boolean).join(' · ');
      const card = el('button', { type: 'button', class: 'file-card', 'data-kind': info.kind, title: 'Open ' + title + ' beside chat' },
        el('span', { class: 'file-tile' }, el('i', { class: 'ph-fill ph-' + info.icon, 'aria-hidden': 'true' })),
        el('span', { class: 'file-text' }, el('strong', { text: title }), el('small', { text: sub })),
        el('span', { class: 'file-open', text: 'Open' }));
      card.dataset.file = baseName(doc.path || '');
      card.addEventListener('click', () => { void window.relayTabs?.openOfficeBesideCurrent?.(doc); });
      wrap.append(card);
    }
    const anchor = row.querySelector(':scope > .message-actions') ?? row.querySelector(':scope > .run-interrupted');
    if (anchor) anchor.before(wrap); else row.append(wrap);
    mergeCards(row);
  };
})();
