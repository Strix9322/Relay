// What the AI's spreadsheet tools do inside the window (see office-tools.cjs). Every call answers with a small plain object:
// what was read, or what was done, or { error }.
(() => {
  // What one read returns is kept small: every answer stays in the conversation and is paid for again on each later step.
  const maxReadRows = 80;
  const maxReadColumns = 26;
  // Every answer stays in the conversation and is paid for again at each later step, so a read is kept to what is needed.
  const maxReadBlocks = 60;
  const maxReadChars = 6000;
  let officeCalls = 0; // counts the calls of this window: a repeated identical read right after the first one is not sent again
  const round2 = (n) => (Number.isFinite(Number(n)) ? Math.round(Number(n) * 100) / 100 : n);
  const trimRow = (row) => { let end = row.length; while (end > 0 && (row[end - 1] === '' || row[end - 1] === null || row[end - 1] === undefined)) end--; return row.slice(0, end); };
  const trimGrid = (rows) => { const trimmed = rows.map(trimRow); let end = trimmed.length; while (end > 1 && trimmed[end - 1].length === 0) end--; return trimmed.slice(0, end); };
  const compactPageMeta = (meta) => {
    const out = {};
    if (meta.pageSize && meta.pageSize !== 'A4') out.pageSize = meta.pageSize;
    if (meta.orientation && meta.orientation !== 'portrait') out.orientation = meta.orientation;
    if (meta.margins) {
      const m = meta.margins;
      if (m.top !== 2.54 || m.bottom !== 2.54 || m.left !== 2.54 || m.right !== 2.54) out.margins = m;
    }
    if (meta.header) out.header = meta.header;
    if (meta.footer) out.footer = meta.footer;
    if (meta.pageNumbers) out.pageNumbers = true;
    if (meta.columns > 1) out.columns = meta.columns;
    if (meta.pageColor) out.pageColor = meta.pageColor;
    if (meta.pageBorders) out.pageBorders = true;
    if (meta.lineNumbers) out.lineNumbers = true;
    if (meta.font && meta.font !== 'Calibri') out.font = meta.font;
    if (meta.fontSize && meta.fontSize !== 11) out.fontSize = meta.fontSize;
    return out;
  };
  const formatBlockLine = (block) => {
    const type = block.node.type;
    const tag = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule'].includes(type) ? '' : ` [${type}]`;
    return `${block.n}${tag}: ${block.markdown}`;
  };

  const columnLetters = (index) => { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };
  const columnIndex = (letters) => [...letters.toUpperCase()].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
  const cellName = (row, column) => columnLetters(column) + (row + 1);
  const parseCell = (text) => {
    const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(String(text ?? '').trim());
    return match ? { row: Number(match[2]) - 1, column: columnIndex(match[1]) } : null;
  };
  // "A1", "A1:C5", "B:B", "3:5" -> { row, column, rows, columns } (zero-based; open ends use the sheet's size)
  function parseRange(text, sheet) {
    const raw = String(text ?? '').trim().replace(/^'[^']*'!|^[^!]+!/, '');
    const [first, second = first] = raw.split(':');
    const a = parseCell(first);
    const b = parseCell(second);
    if (a && b) return { row: Math.min(a.row, b.row), column: Math.min(a.column, b.column), rows: Math.abs(b.row - a.row) + 1, columns: Math.abs(b.column - a.column) + 1 };
    const columns = /^\$?([A-Za-z]{1,3})$/.exec(first) && /^\$?([A-Za-z]{1,3})$/.exec(second);
    if (columns) {
      const from = columnIndex(columns[1]);
      const to = columnIndex(/^\$?([A-Za-z]{1,3})$/.exec(second)[1]);
      return { row: 0, column: Math.min(from, to), rows: sheet.getMaxRows(), columns: Math.abs(to - from) + 1 };
    }
    const rows = /^(\d+)$/.exec(first) && /^(\d+)$/.exec(second);
    if (rows) {
      const from = Number(first) - 1;
      const to = Number(second) - 1;
      return { row: Math.min(from, to), column: 0, rows: Math.abs(to - from) + 1, columns: sheet.getMaxColumns() };
    }
    return null;
  }
  const rangeOf = (sheet, area) => sheet.getRange(area.row, area.column, area.rows, area.columns);

  let activeOfficeTurnId = null;
  let lastTouchedDoc = null;

  const kindNames = { sheet: 'spreadsheet', doc: 'document', slide: 'presentation' };
  // The document the call is about: by title or id, else the originating chat's open doc, else the one on screen, else the only one of its kind open. kind null: any kind.
  async function documentFor(reference, kind = 'sheet') {
    const kindName = kindNames[kind] ?? 'document';
    const tabs = window.relayTabs.model.tabs.filter((tab) => tab.kind === 'office' && (!kind || (tab.docKind ?? 'sheet') === kind));
    const wanted = String(reference ?? '').trim().toLowerCase();
    let tab = wanted ? tabs.find((entry) => entry.docId === reference || (entry.name ?? '').toLowerCase() === wanted || window.relayOffice.doc(entry.docId)?.title.toLowerCase() === wanted)
      ?? tabs.find((entry) => (window.relayOffice.doc(entry.docId)?.title ?? entry.name ?? '').toLowerCase().includes(wanted)) : null;
    if (!tab && !wanted && activeOfficeTurnId) {
      tab = window.relayTabs?.officeTabForTurn?.(activeOfficeTurnId, kind) ?? null;
    }
    if (!tab && !wanted) tab = tabs.find((entry) => entry.docId === window.relayOffice.current()?.id) ?? (tabs.length === 1 ? tabs[0] : null);
    if (!tab) throw new Error(tabs.length ? 'Say which ' + kindName + ': ' + tabs.map((entry) => '"' + (window.relayOffice.doc(entry.docId)?.title ?? entry.name ?? 'Untitled') + '"').join(', ') + '.' : 'No spreadsheet is open. Create one with sheet_create or open a file with office_open.');
    const doc = await window.relayOffice.ensure(tab);
    if (!doc?.editor) throw new Error(doc?.error ?? 'The ' + kindName + ' is not ready.');
    return { tab, doc };
  }
  function sheetFor(doc, name) {
    const workbook = doc.editor.workbook;
    const found = name ? workbook.getSheetByName(String(name)) : workbook.getActiveSheet();
    if (!found) throw new Error('There is no sheet called "' + name + '". Sheets: ' + workbook.getSheets().map((entry) => entry.getSheetName()).join(', ') + '.');
    return found;
  }
  const markChanged = (doc, label = 'Updated by AI') => {
    lastTouchedDoc = doc;
    holdView(doc);
    doc.dirty = true;
    window.relayOffice.touched?.(doc);
    window.relayOffice.flashLive?.(doc, label);
  };
  // While the AI edits, the editor must not scroll to its selection (that is what yanks the page away from a reader).
  function holdView(doc) {
    const tip = doc?.editor?.editor;
    if (!doc || !tip?.setOptions) return;
    doc.aiTouchUntil = Date.now() + 5000;
    if (doc.viewGuard) return;
    doc.viewGuard = true;
    try { tip.setOptions({ editorProps: { ...(tip.options?.editorProps ?? {}), handleScrollToSelection: () => Date.now() < (doc.aiTouchUntil || 0) } }); } catch { doc.viewGuard = false; }
  }
  async function revealDoc(doc) {
    if (!doc) return;
    holdView(doc);
    if (activeOfficeTurnId && !window.relayTabs?.isTurnOnScreen?.(activeOfficeTurnId)) return;
    if (!window.relayOffice.active() || window.relayOffice.current()?.id !== doc.id) {
      await window.relayTabs?.revealOffice?.(doc.id, activeOfficeTurnId);
    }
  }
  // A green rounded frame around the part of the text the AI is working on; it slides to the next place and fades out shortly after the last change.
  const workBoxes = new WeakMap();
  function showWorkBox(doc, nodes) {
    const view = doc?.editor?.editor?.view;
    const page = view?.dom?.closest?.('.word-page');
    if (!page || !nodes.length) return;
    let state = workBoxes.get(doc);
    if (!state || !state.box.isConnected) {
      state?.timer && clearInterval(state.timer);
      const box = document.createElement('div');
      box.className = 'word-ai-box';
      box.setAttribute('aria-hidden', 'true');
      page.append(box);
      state = { box, nodes: [], timer: 0, hide: 0 };
      workBoxes.set(doc, state);
    }
    state.nodes = nodes;
    const place = () => {
      const live = state.nodes.filter((node) => node.isConnected);
      if (!live.length) return;
      const area = page.getBoundingClientRect();
      const scale = page.offsetWidth ? area.width / page.offsetWidth : 1;
      let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
      for (const node of live) { const r = node.getBoundingClientRect(); top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); left = Math.min(left, r.left); right = Math.max(right, r.right); }
      const pad = 6;
      const style = state.box.style;
      style.left = ((left - area.left) / scale - pad) + 'px';
      style.top = ((top - area.top) / scale - pad) + 'px';
      style.width = ((right - left) / scale + pad * 2) + 'px';
      style.height = ((bottom - top) / scale + pad * 2) + 'px';
    };
    place();
    state.box.classList.add('show');
    // It stays until the AI moves on to another place or its answer is over (without a known answer: a few seconds after the last change).
    const turnId = activeOfficeTurnId;
    const finish = () => {
      clearInterval(state.timer);
      clearTimeout(state.hide);
      state.box.classList.remove('show');
      setTimeout(() => { if (!state.box.classList.contains('show')) state.box.remove(); }, 400);
    };
    const over = () => { try { return !turns.has(turnId); } catch { return true; } };
    clearInterval(state.timer);
    state.timer = setInterval(() => { place(); if (turnId && over()) { clearInterval(state.timer); state.hide = setTimeout(finish, 900); } }, 150);
    clearTimeout(state.hide);
    if (!turnId) state.hide = setTimeout(finish, 4500);
    // The view stays where the user put it: the frame shows where the AI works, and the user scrolls there when they want to.
  }
  function highlightWordBlocks(doc, firstBlock, lastBlock = firstBlock) {
    const root = doc?.editor?.editor?.view?.dom;
    if (!root) return;
    const nodes = [...root.children].filter((node) => !node.classList.contains('word-page-gap'));
    const start = Math.max(0, Math.min(nodes.length - 1, Math.round(firstBlock) - 1));
    const end = Math.max(start, Math.min(nodes.length - 1, Math.round(lastBlock) - 1));
    showWorkBox(doc, nodes.slice(start, Math.min(end + 1, start + 24)));
  }
  function highlightWordPositions(doc, positions) {
    const view = doc?.editor?.editor?.view;
    if (!view || !positions?.length) return;
    const seen = new Set();
    const blocks = [];
    for (const pos of positions.slice(0, 24)) {
      try {
        const at = view.domAtPos(Math.max(0, Math.min(pos, view.state.doc.content.size)));
        let node = at.node.nodeType === 1 ? at.node : at.node.parentElement;
        while (node && node.parentElement && node.parentElement !== view.dom) node = node.parentElement;
        if (node && node.parentElement === view.dom && !seen.has(node)) { seen.add(node); blocks.push(node); }
      } catch { /* position out of bounds */ }
    }
    showWorkBox(doc, blocks);
  }

  // ----- helpers of documents and presentations -----
  async function createDocument(kind, title) {
    const name = String(title ?? 'Untitled').trim().slice(0, 120) || 'Untitled';
    const docId = crypto.randomUUID();
    window.relayTabs.openOffice(kind, { docId, name, besideChat: true, turnId: activeOfficeTurnId });
    const tab = window.relayTabs.model.tabs.find((entry) => entry.docId === docId);
    const doc = await window.relayOffice.ensure(tab);
    if (!doc?.editor) throw new Error(doc?.error ?? 'The ' + kindNames[kind] + ' could not be created.');
    doc.title = name;
    lastTouchedDoc = doc;
    return doc;
  }
  const selectionOf = (doc) => {
    if (doc.kind === 'doc') { const { from, to, ...info } = doc.editor.selectionInfo(); return { ...info, text: info.text.slice(0, 20000) }; }
    if (doc.kind === 'slide') { const deck = doc.editor.getDeck(); const ids = doc.editor.selectedIds(); const slide = deck.slides[doc.editor.current()]; return { slide: doc.editor.current() + 1, total_slides: deck.slides.length, elements: slide.elements.filter((item) => ids.includes(item.id)).map((item) => ({ id: item.id, type: item.type, role: item.role, text: item.text?.map((p) => p.runs.map((run) => run.text).join('')).join('\n') })) }; }
    const sheet = doc.editor.workbook.getActiveSheet();
    const b = doc.editor.selectionBox();
    const used = sheet.getDataRange().getRange();
    const rows = Math.max(1, Math.min(b.rows, used.endRow - b.row + 1, 60)), columns = Math.max(1, Math.min(b.columns, used.endColumn - b.column + 1, 30));
    const area = sheet.getRange(b.row, b.column, rows, columns);
    return { sheet: sheet.getSheetName(), range: cellName(b.row, b.column) + (b.rows * b.columns > 1 ? ':' + cellName(b.row + b.rows - 1, b.column + b.columns - 1) : ''), values: area.getDisplayValues(), ...(area.getFormulas().flat().some(Boolean) && { formulas: area.getFormulas() }) };
  };
  const commentsOf = (doc, sheet) => sheet.getComments().map((entry) => ({ cell: entry.getRange()?.getA1Notation(), text: doc.editor.commentText(entry), by: entry.getCommentData().authorName || (entry.getCommentData().personId === 'AI' ? 'AI' : 'You'), resolved: Boolean(entry.getCommentData().resolved), replies: (entry.getReplies() ?? []).map((reply) => doc.editor.commentText(reply)) }));
  const shapesOf = (sheet) => (sheet.getAllFloatDoms?.() ?? []).filter((entry) => entry.componentKey === 'RelayShape' && !entry.data?.points).map((entry) => ({ id: entry.id, shape: entry.data?.shape, text: entry.data?.text || undefined }));
  // One paragraph replaced as a tracked change: the old text struck out, the new text added after it.
  function trackedReplace(doc, n, node) {
    const { editor } = doc.editor;
    let position = 0;
    for (let index = 0; index < n - 1; index += 1) position += editor.state.doc.child(index).nodeSize;
    const block = editor.state.doc.child(n - 1);
    if (!block.isTextblock) throw new Error('Block ' + n + ' is not a paragraph or heading; write without track.');
    const date = new Date().toISOString();
    const { schema } = editor;
    const from = position + 1, to = position + 1 + block.content.size;
    const tr = editor.state.tr.setMeta('preventUpdate', true);
    if (to > from) tr.addMark(from, to, schema.marks.deletion.create({ author: 'AI', date }));
    const added = (node.content ?? []).map((part) => schema.nodeFromJSON(part)).map((part) => (part.isText ? part.mark(schema.marks.insertion.create({ author: 'AI', date }).addToSet(part.marks)) : part));
    tr.insert(to, added);
    editor.view.dispatch(tr);
    markChanged(doc);
    return { ok: true, tracked_block: n };
  }
  // "Text with **bold**" as runs; leading spaces make the level.
  function richLines(lines, base) {
    return (Array.isArray(lines) ? lines : String(lines ?? '').split('\n')).map((line) => {
      const text = String(line ?? '');
      const level = Math.min(4, Math.floor(/^\s*/.exec(text)[0].replace(/\t/g, '  ').length / 2));
      const runs = text.trim().replace(/^[-*•]\s+/, '').split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) => (/^\*\*[^*]+\*\*$/.test(part) ? { ...base.run, text: part.slice(2, -2), bold: true } : { ...base.run, text: part }));
      return { ...base.paragraph, ...(level && { level }), runs: runs.length ? runs.map((run) => ({ ...run, ...(level && base.run.size && { size: Math.max(12, Math.round(base.run.size * (1 - 0.14 * Math.min(level, 3)))) }) })) : [{ ...base.run, text: '' }] };
    });
  }
  const fill = (item, lines, shrink) => {
    const { runs, ...paragraph } = item.text[0];
    const run = { ...runs[0] };
    const list = Array.isArray(lines) ? lines : [lines];
    // A long text gets smaller letters, like PowerPoint's fitting.
    if (shrink) { const rows = list.reduce((sum, line) => sum + Math.max(1, Math.ceil((String(line).length * run.size * 0.5) / 72 / (item.w - 0.4))), 0); while (run.size > 14 && (rows * run.size * 1.25) / 72 > item.h - 0.2) run.size -= 2; }
    item.text = richLines(list, { paragraph, run });
  };
  function buildSlide(deck, content = {}) {
    const layout = content.layout ?? (content.right ? 'two' : content.table || content.chart ? (content.bullets?.length ? 'two' : 'titleOnly') : content.subtitle ? 'title' : 'content');
    const slide = window.relaySlides.newSlide(deck, layout);
    if (content.background) slide.background = content.background;
    if (content.notes) slide.notes = String(content.notes);
    const title = slide.elements.find((item) => item.role === 'title');
    if (title && content.title) fill(title, String(content.title), true);
    const subtitle = slide.elements.find((item) => item.role === 'subtitle');
    if (subtitle && (content.subtitle || content.bullets?.length)) fill(subtitle, content.subtitle ?? content.bullets, true);
    let bodies = slide.elements.filter((item) => item.role === 'body');
    if (layout === 'comparison') { if (content.left_heading) fill(bodies[0], String(content.left_heading), true); if (content.right_heading) fill(bodies[2], String(content.right_heading), true); bodies = [bodies[1], bodies[3]]; }
    if (content.bullets?.length && bodies[0]) fill(bodies[0], content.bullets, true);
    if (content.right?.length && bodies[1]) fill(bodies[1], content.right, true);
    const free = bodies.find((item, index) => !(index === 0 ? content.bullets?.length : content.right?.length));
    let box = free ? { x: free.x, y: free.y, w: free.w, h: free.h } : { x: deck.size.w * 0.069, y: deck.size.h * 0.266, w: deck.size.w * 0.8625, h: deck.size.h * 0.634 };
    if ((content.table || content.chart) && free) slide.elements = slide.elements.filter((item) => item !== free);
    if (content.table?.rows?.length && content.chart) { const half = { ...box, w: box.w / 2 - 0.15 }; slide.elements.push(makeElement(deck, { type: 'table', ...half, rows: content.table.rows, header: content.table.header })); box = { ...half, x: box.x + box.w / 2 + 0.15 }; }
    else if (content.table?.rows?.length) slide.elements.push(makeElement(deck, { type: 'table', ...box, h: Math.min(box.h, content.table.rows.length * 0.55), rows: content.table.rows, header: content.table.header }));
    if (content.chart) slide.elements.push(makeElement(deck, { type: 'chart', ...box, chart: content.chart }));
    return slide;
  }
  function cleanChart(chart = {}) {
    const series = (chart.series ?? []).map((entry, index) => ({ name: String(entry.name ?? 'Series ' + (index + 1)), values: (entry.values ?? []).map((value) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null)) }));
    if (!series.length || !series.some((entry) => entry.values.length)) throw new Error('A chart needs labels and at least one series of numbers.');
    const count = Math.max(...series.map((entry) => entry.values.length));
    return { type: chart.type ?? 'column', title: String(chart.title ?? ''), labels: Array.from({ length: count }, (_, index) => String(chart.labels?.[index] ?? index + 1)), series };
  }
  function makeElement(deck, values = {}) {
    const type = values.type ?? (values.rows ? 'table' : values.chart ? 'chart' : values.shape ? 'shape' : 'text');
    const place = { x: Number(values.x ?? 1), y: Number(values.y ?? 1), w: Number(values.w ?? 4), h: Number(values.h ?? (type === 'text' ? 0.6 : 2.5)), rotation: Number(values.rotation) || 0 };
    const id = 'e' + crypto.randomUUID().slice(0, 8);
    if (type === 'table') { const columns = Math.max(1, ...values.rows.map((row) => row.length)); const size = Number(values.size) || Math.max(10, Math.min(18, Math.floor(((place.h / values.rows.length) * 72) / 1.9), Math.floor((place.w / columns) * 9))); return { id, type, ...place, rows: values.rows.map((row) => Array.from({ length: columns }, (_, index) => String(row[index] ?? ''))), header: values.header !== false, headerFill: values.fill ?? deck.theme.accents[0], size }; }
    if (type === 'chart') return { id, type, ...place, chart: cleanChart(values.chart) };
    if (type === 'image') { if (!/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(values.src ?? '')) throw new Error('An image needs path (workspace image) or attachment (1-based index of an attached image).'); return { id, type, ...place, src: values.src, alt: String(values.alt ?? ''), ...(Number.isFinite(values.opacity) && { opacity: Math.max(0, Math.min(1, values.opacity)) }) }; }
    if (type === 'text' || type === 'shape') {
      const item = type === 'text' ? { ...window.relaySlides.newText(deck, { ...place, size: Number(values.size) || 18 }), id } : { id, type, shape: values.shape ?? 'rect', ...place, fill: values.shape === 'line' ? undefined : deck.theme.accents[0], line: values.shape === 'line' ? { color: deck.theme.accents[0], width: 2 } : undefined, text: [], valign: 'middle' };
      setValues(deck, item, values);
      return item;
    }
    throw new Error('type must be text, shape, table, chart or image.');
  }
  function setValues(deck, item, values) {
    for (const key of ['x', 'y', 'w', 'h', 'rotation']) if (Number.isFinite(values[key])) item[key] = values[key];
    if (Number.isFinite(values.opacity)) item.opacity = Math.max(0, Math.min(1, values.opacity));
    if (typeof values.locked === 'boolean') item.locked = values.locked;
    if (values.alt !== undefined && item.type === 'image') item.alt = String(values.alt);
    if (values.valign) item.valign = values.valign;
    if (values.shape && item.type === 'shape') item.shape = values.shape;
    if (values.fill) { if (item.type === 'table') item.headerFill = values.fill; else if (values.fill === 'none') delete item.fill; else item.fill = values.fill; }
    if (values.line_color === 'none') delete item.line; else if (values.line_color || values.line_width) item.line = { color: values.line_color ?? item.line?.color ?? '#000000', width: Number(values.line_width) || item.line?.width || 1 };
    if (item.type === 'table') { if (Array.isArray(values.rows)) { const columns = Math.max(1, ...values.rows.map((row) => row.length)); item.rows = values.rows.map((row) => Array.from({ length: columns }, (_, index) => String(row[index] ?? ''))); } if (Number(values.size)) item.size = Number(values.size); if (typeof values.header === 'boolean') item.header = values.header; return; }
    if (item.type === 'chart') { if (values.chart) item.chart = cleanChart({ ...item.chart, ...values.chart }); return; }
    if (item.type !== 'text' && item.type !== 'shape') return;
    const onDark = (hex) => { const n = parseInt(String(hex ?? '#FFFFFF').slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 150; };
    const base = item.text?.[0] ?? { align: 'center', runs: [{ text: '', size: 18, color: item.fill ? (onDark(item.fill) ? '#FFFFFF' : '#000000') : deck.theme.text, font: deck.theme.body }] };
    if (values.text !== undefined) { const { runs, ...paragraph } = base; const { bold, ...run } = runs[0]; item.text = richLines(values.text, { paragraph, run }); }
    for (const paragraph of item.text ?? []) {
      if (values.align) paragraph.align = values.align;
      if (Number(values.line_spacing) > 0) paragraph.spacing = Number(values.line_spacing);
      if (values.bullet === false) delete paragraph.bullet; else if (values.bullet) paragraph.bullet = values.bullet === 'number' ? 'number' : 'bullet';
      for (const run of paragraph.runs) { if (Number(values.size)) run.size = Number(values.size); if (values.color) run.color = values.color; if (values.font) run.font = values.font; for (const key of ['bold', 'italic', 'underline']) if (typeof values[key] === 'boolean') run[key] = values[key]; if (typeof values.strikethrough === 'boolean') run.strike = values.strikethrough; else if (typeof values.strike === 'boolean') run.strike = values.strike; }
    }
  }
  function applyTheme(deck, name) {
    const theme = window.relaySlides.themes.find((entry) => entry.name === name);
    if (!theme) throw new Error('Themes: ' + window.relaySlides.themes.map((entry) => entry.name).join(', ') + '.');
    const old = deck.theme;
    const map = new Map([[old.text.toUpperCase(), theme.text], ...old.accents.map((color, index) => [String(color).toUpperCase(), theme.accents[index]])]);
    const swap = (color) => (color ? map.get(String(color).toUpperCase()) ?? color : color);
    for (const entry of deck.slides) {
      if (String(entry.background).toUpperCase() === String(old.background).toUpperCase()) entry.background = theme.background;
      for (const item of entry.elements) {
        if (item.fill) item.fill = swap(item.fill);
        if (item.line) item.line.color = swap(item.line.color);
        if (item.headerFill) item.headerFill = swap(item.headerFill);
        for (const paragraph of item.text ?? []) for (const run of paragraph.runs) { if (!item.fill) run.color = swap(run.color); run.font = item.role === 'title' ? theme.head : theme.body; }
      }
    }
    deck.theme = structuredClone(theme);
  }

  const operations = {
    async office_list() {
      const tabs = window.relayTabs.model.tabs.filter((tab) => tab.kind === 'office');
      const shown = window.relayOffice.current()?.id;
      const documents = [];
      for (const tab of tabs) {
        const doc = window.relayOffice.doc(tab.docId);
        const inside = !doc?.editor ? {} : doc.kind === 'sheet' ? { sheets: doc.editor.workbook.getSheets().map((entry) => entry.getSheetName()) } : doc.kind === 'doc' ? { blocks: doc.editor.blocks().length, headings: doc.editor.blocks().filter((block) => block.node.type === 'heading').slice(0, 30).map((block) => block.n + ': ' + block.markdown) } : { slides: doc.editor.deck.slides.length, on_slide: doc.editor.current() + 1 };
        documents.push({ title: doc?.title ?? tab.name ?? 'Untitled', id: tab.docId, type: tab.docKind, path: doc?.path ?? tab.path ?? null, unsaved: Boolean(doc?.dirty), onScreen: tab.docId === shown && window.relayOffice.active(), ...inside });
      }
      return { documents };
    },

    async office_selection({ doc: reference }) {
      const { doc } = await documentFor(reference, null);
      return { title: doc.title, type: doc.kind, selection: selectionOf(doc) };
    },
    // The document on screen, in short: the main process tells the model what the user is looking at.
    async context() {
      const doc = window.relayOffice.active() ? window.relayOffice.doc(window.relayOffice.current()?.id) : null;
      if (!doc?.editor) return { open: null };
      const selection = selectionOf(doc);
      const short = doc.kind === 'sheet' ? { sheet: selection.sheet, selected: selection.range, ...(selection.values.length * selection.values[0].length <= 40 && { values: selection.values }) } : doc.kind === 'doc' ? { at_block: selection.from_block, ...(selection.text && { selected_text: selection.text.slice(0, 1500) }) } : { slide: selection.slide, of: selection.total_slides, selected: selection.elements.map(({ id, type }) => type + ' ' + id) };
      return { open: { title: doc.title, type: kindNames[doc.kind], ...short } };
    },
    // Puts the document on screen and answers where it is; the main process takes the picture.
    async office_look({ doc: reference, slide }) {
      const { doc, tab } = await documentFor(reference, null);
      if (activeOfficeTurnId && !window.relayTabs?.isTurnOnScreen?.(activeOfficeTurnId)) {
        return { error: 'The user switched to another chat, so the document is in the background. Verify its content with doc_read, sheet_read or slide_read instead.' };
      }
      if (!window.relayOffice.active() || window.relayOffice.current()?.id !== doc.id) { await window.relayTabs.select(tab.id); await new Promise((resolve) => setTimeout(resolve, 700)); }
      let about = { title: doc.title };
      let node = doc.container;
      if (doc.kind === 'slide') { const deck = doc.editor.getDeck(); const n = slide === undefined ? doc.editor.current() + 1 : Math.round(Number(slide)); if (!(n >= 1 && n <= deck.slides.length)) throw new Error('There are slides 1 to ' + deck.slides.length + '.'); doc.editor.goTo(n - 1); node = doc.container.querySelector('.pp-canvas'); about = { slide: n, total_slides: deck.slides.length }; }
      else if (doc.kind === 'doc') { node = doc.editor.stage; about = { title: doc.title, note: 'The part of the document on screen.' }; }
      else { node = doc.editor.body; about = { sheet: doc.editor.workbook.getActiveSheet().getSheetName(), note: 'The part of the sheet on screen.' }; }
      doc.container.setAttribute('data-look', '');
      await new Promise((resolve) => setTimeout(resolve, 250));
      const r = node.getBoundingClientRect();
      const x = Math.max(0, r.left), y = Math.max(0, r.top);
      const ratio = window.relayZoom?.() ?? 1;
      return { rect: { x: x * ratio, y: y * ratio, width: (Math.min(innerWidth, r.right) - x) * ratio, height: (Math.min(innerHeight, r.bottom) - y) * ratio }, about };
    },
    async look_done() { for (const node of document.querySelectorAll('[data-look]')) node.removeAttribute('data-look'); return { ok: true }; },
    async office_history({ doc: reference, op, version }) {
      const { doc } = await documentFor(reference, null);
      const list = window.relayOffice.versions(doc);
      if (op === 'restore') { const wanted = list.find((entry) => entry.n === Math.round(Number(version))); if (!wanted) throw new Error('There is no version ' + version + '.'); await window.relayOffice.restoreVersion(doc, wanted.n); return { ok: true, restored: wanted.n }; }
      return { title: doc.title, versions: list.map(({ n, at, by, what }) => ({ version: n, at: new Date(at).toISOString(), by, before: what })) };
    },

    async sheet_read({ doc: reference, sheet: sheetName, range, find }) {
      const { doc } = await documentFor(reference);
      const sheet = sheetFor(doc, sheetName);
      const lastRow = sheet.getLastRow();
      const lastColumn = sheet.getLastColumn();
      const allSheets = doc.editor.workbook.getSheets().map((entry) => entry.getSheetName());
      const needle = typeof find === 'string' ? find.trim().toLowerCase() : '';
      if (needle && lastRow >= 0) {
        const scanRows = Math.min(lastRow + 1, 2000);
        const scanCols = Math.max(1, Math.min(lastColumn + 1, maxReadColumns));
        const grid = rangeOf(sheet, { row: 0, column: 0, rows: scanRows, columns: scanCols }).getDisplayValues();
        const header = trimRow(grid[0] ?? []);
        const matches = [];
        for (let r = 0; r < grid.length && matches.length < 50; r++) {
          if (grid[r].some((cell) => String(cell ?? '').toLowerCase().includes(needle))) {
            matches.push({ row: r + 1, values: trimRow(grid[r]) });
          }
        }
        return {
          sheet: sheet.getSheetName(),
          ...(allSheets.length > 1 && { sheets: allSheets }),
          sheet_size: cellName(lastRow, Math.max(lastColumn, 0)),
          ...(header.length && { header }),
          matches,
          ...(!matches.length && { note: `No cells matched "${find.slice(0, 60)}".` }),
        };
      }
      let area = range ? parseRange(range, sheet) : null;
      if (range && !area) throw new Error('Use A1 notation for the range, for example A1:D20.');
      if (!area) area = { row: 0, column: 0, rows: Math.max(1, Math.min(lastRow + 1, maxReadRows)), columns: Math.max(1, Math.min(lastColumn + 1, maxReadColumns)) };
      const clipped = area.rows > maxReadRows || area.columns > maxReadColumns;
      area = { ...area, rows: Math.min(area.rows, maxReadRows), columns: Math.min(area.columns, maxReadColumns) };
      const target = rangeOf(sheet, area);
      // Formulas are calculated a moment after they were written: wait for them.
      for (let tries = 0; tries < 12; tries++) {
        const shown = target.getDisplayValues();
        const pending = target.getFormulas().some((row, r) => row.some((formula, c) => formula && shown[r][c] === ''));
        if (!pending) break;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const displayGrid = target.getDisplayValues();
      const values = range ? displayGrid.map(trimRow) : trimGrid(displayGrid);
      const formulas = target.getFormulas();
      const found = [];
      formulas.forEach((row, r) => row.forEach((formula, c) => { if (formula) found.push([cellName(area.row + r, area.column + c), formula]); }));
      const rawNumbers = {};
      let rawCount = 0;
      const rawGrid = target.getRawValues();
      for (let r = 0; r < rawGrid.length && rawCount < 200; r++) {
        for (let c = 0; c < rawGrid[r].length && rawCount < 200; c++) {
          const cell = rawGrid[r][c];
          if (typeof cell === 'number' && String(cell) !== displayGrid[r][c]) {
            rawNumbers[cellName(area.row + r, area.column + c)] = cell;
            rawCount++;
          }
        }
      }
      const objects = doc.editor.listObjects?.(sheet) ?? { charts: [], shapes: shapesOf(sheet), images: [] };
      const freeze = sheet.getFreeze?.();
      const filterRange = sheet.getFilter?.()?.getRange?.()?.getA1Notation?.();
      const comments = commentsOf(doc, sheet);
      return {
        sheet: sheet.getSheetName(),
        ...(allSheets.length > 1 && { sheets: allSheets }),
        range: cellName(area.row, area.column) + ':' + cellName(area.row + values.length - 1, area.column + Math.max(0, area.columns - 1)),
        sheet_size: lastRow >= 0 ? cellName(lastRow, Math.max(lastColumn, 0)) : 'empty',
        values,
        ...(found.length && { formulas: Object.fromEntries(found) }),
        ...(rawCount > 0 && { raw_numbers: rawNumbers }),
        ...(freeze && (freeze.ySplit || freeze.xSplit) && { frozen: { rows: freeze.ySplit || 0, columns: freeze.xSplit || 0 } }),
        ...(filterRange && { filter: filterRange }),
        ...(comments.length && { comments }),
        ...(objects.charts?.length && { charts: objects.charts }),
        ...(objects.images?.length && { images: objects.images }),
        ...(objects.shapes?.length && { shapes: objects.shapes }),
        ...(clipped && { note: 'Showing first ' + maxReadRows + ' rows x ' + maxReadColumns + ' cols; pass range or find for more.' }),
      };
    },

    async sheet_write({ doc: reference, sheet: sheetName, start = 'A1', values }) {
      if (!Array.isArray(values) || !values.length || !values.every(Array.isArray)) throw new Error('values must be a grid: a list of rows, each a list of cells.');
      const { doc } = await documentFor(reference);
      await revealDoc(doc);
      const sheet = sheetFor(doc, sheetName);
      if (doc.editor.workbook.getActiveSheet().getSheetId() !== sheet.getSheetId()) doc.editor.workbook.setActiveSheet(sheet);
      const origin = parseCell(start);
      if (!origin) throw new Error('start must be a cell such as B2.');
      const width = Math.max(...values.map((row) => row.length));
      if (values.length * width > 20000) throw new Error('That is too much to write at once (limit 20,000 cells).');
      const grid = values.map((row) => Array.from({ length: width }, (_, index) => (index < row.length ? row[index] : null)));
      if (origin.row + grid.length > sheet.getMaxRows()) sheet.setRowCount(origin.row + grid.length + 20);
      if (origin.column + width > sheet.getMaxColumns()) sheet.setColumnCount(origin.column + width + 5);
      const target = sheet.getRange(origin.row, origin.column, grid.length, width);
      // Text starting with = is a formula; anything else is a value (numbers stay numbers).
      const cells = grid.map((row) => row.map((value) => (value === null || value === undefined ? { v: null } : typeof value === 'string' && value.startsWith('=') ? { f: value } : { v: value })));
      target.setValues(cells);
      try { target.activate?.(); } catch { /* optional focus */ }
      markChanged(doc, 'Updated by AI');
      return { ok: true, sheet: sheet.getSheetName(), written: cellName(origin.row, origin.column) + ':' + cellName(origin.row + grid.length - 1, origin.column + width - 1) };
    },

    async sheet_format({ doc: reference, sheet: sheetName, range, ...style }) {
      const { doc } = await documentFor(reference);
      await revealDoc(doc);
      const sheet = sheetFor(doc, sheetName);
      if (doc.editor.workbook.getActiveSheet().getSheetId() !== sheet.getSheetId()) doc.editor.workbook.setActiveSheet(sheet);
      const area = parseRange(range, sheet);
      if (!area) throw new Error('range must be in A1 notation, for example A1:D1.');
      const target = rangeOf(sheet, area);
      const api = doc.editor.univerAPI;
      const done = [];
      const apply = (label, run) => { run(); done.push(label); };
      if (style.clear) apply('cleared ' + style.clear, () => { if (style.clear === 'contents') target.clearContent(); else if (style.clear === 'formats') target.clearFormat(); else target.clear(); });
      if (typeof style.bold === 'boolean') apply('bold', () => target.setFontWeight(style.bold ? 'bold' : 'normal'));
      if (typeof style.italic === 'boolean') apply('italic', () => target.setFontStyle(style.italic ? 'italic' : 'normal'));
      if (typeof style.underline === 'boolean') apply('underline', () => target.setFontLine(style.underline ? 'underline' : 'none'));
      if (typeof style.strikethrough === 'boolean') apply('strikethrough', () => target.setFontLine(style.strikethrough ? 'line-through' : 'none'));
      if (style.font) apply('font', () => target.setFontFamily(String(style.font)));
      if (Number.isFinite(style.size)) apply('size', () => target.setFontSize(style.size));
      if (style.color) apply('text colour', () => target.setFontColor(String(style.color)));
      if (style.background) apply('fill', () => target.setBackground(style.background === 'none' ? '' : String(style.background)));
      if (style.number_format) apply('number format', () => target.setNumberFormat(String(style.number_format)));
      // The facade refuses "right", so the command Univer's own toolbar uses does the alignment.
      if (style.align) apply('alignment', () => api.executeCommand('sheet.command.set-horizontal-text-align', {
        value: { left: 1, center: 2, right: 3 }[style.align] ?? 1, unitId: doc.editor.workbook.getId(), subUnitId: sheet.getSheetId(),
        range: { startRow: area.row, endRow: area.row + area.rows - 1, startColumn: area.column, endColumn: area.column + area.columns - 1 },
      }));
      if (style.vertical_align) apply('vertical alignment', () => target.setVerticalAlignment(style.vertical_align));
      if (typeof style.wrap === 'boolean') apply('wrapping', () => target.setWrap(style.wrap));
      if (style.borders) {
        const kinds = api.Enum.BorderType;
        const thin = api.Enum.BorderStyleTypes.THIN;
        apply('borders', () => {
          if (style.borders === 'none') target.setBorder(kinds.NONE, thin, '#000000');
          else target.setBorder({ all: kinds.ALL, outside: kinds.OUTSIDE, bottom: kinds.BOTTOM, top: kinds.TOP }[style.borders] ?? kinds.ALL, thin, '#000000');
        });
      }
      if (typeof style.merge === 'boolean') apply(style.merge ? 'merged' : 'unmerged', () => { if (style.merge) target.merge(); else target.breakApart(); });
      if (Number.isFinite(style.column_width)) apply('column width', () => { for (let c = 0; c < area.columns; c++) sheet.setColumnWidth(area.column + c, Math.round(style.column_width * 7 + 5)); });
      if (Number.isFinite(style.row_height)) apply('row height', () => { for (let r = 0; r < Math.min(area.rows, 1000); r++) sheet.setRowHeight(area.row + r, Math.round(style.row_height * 4 / 3)); });
      if (!done.length) throw new Error('Nothing to change: give at least one formatting property.');
      try { target.activate?.(); } catch { /* optional focus */ }
      markChanged(doc, 'Formatted by AI');
      return { ok: true, sheet: sheet.getSheetName(), range, changed: done };
    },

    async sheet_edit({ doc: reference, sheet: sheetName, op, name, at, to, count = 1, rows, columns, range, sort_column, ascending = true, list, color, line_color, line_width, text, condition, value, value2, shape, element, type, title, description, left, top, width, height, rotation, opacity, order, src, in_cell, url, on }) {
      const { doc } = await documentFor(reference);
      await revealDoc(doc);
      const workbook = doc.editor.workbook;
      const api = doc.editor.univerAPI;
      const sheet = op === 'add_sheet' ? null : sheetFor(doc, sheetName);
      if (sheet && workbook.getActiveSheet().getSheetId() !== sheet.getSheetId()) workbook.setActiveSheet(sheet);
      const position = Number.isFinite(at) ? at - 1 : null;
      const need = (val, label) => { if (val === null || val === undefined) throw new Error(label + ' is required for ' + op + '.'); return val; };
      const boxFromSpec = (spec) => {
        if (!spec || typeof spec !== 'string') return null;
        const parsed = parseRange(spec, sheet);
        if (!parsed) throw new Error('Placement must be a cell or range like F2 or F2:L16.');
        const multi = parsed.rows > 1 || parsed.columns > 1;
        const measured = doc.editor.cellBox(sheet, parsed);
        return { ...parsed, left: measured.left, top: measured.top, ...(multi && { width: measured.width, height: measured.height }) };
      };
      let result;
      switch (op) {
        case 'add_sheet': { const created = workbook.insertSheet(name ? String(name) : undefined); result = { added: created.getSheetName() }; break; }
        case 'rename_sheet': sheet.setName(String(need(name, 'name'))); result = { renamed: sheet.getSheetName() }; break;
        case 'delete_sheet': if (workbook.getSheets().length < 2) throw new Error('A workbook needs at least one sheet.'); workbook.deleteSheet(sheet); result = { deleted: String(sheetName ?? '') }; break;
        case 'duplicate_sheet': { const copy = workbook.duplicateSheet(sheet); if (name) copy.setName(String(name)); result = { added: copy.getSheetName() }; break; }
        case 'move_sheet': workbook.moveSheet(sheet, Math.max(0, Math.min(workbook.getSheets().length - 1, Math.round(Number(need(to, 'to'))) - 1))); result = { moved_sheet: sheet.getSheetName(), to }; break;
        case 'hide_sheet': sheet.hideSheet(); result = { hidden_sheet: sheet.getSheetName() }; break;
        case 'show_sheet': sheet.showSheet(); result = { shown_sheet: sheet.getSheetName() }; break;
        case 'gridlines': sheet.setHiddenGridlines(on === false); result = { gridlines: on !== false }; break;
        case 'insert_rows': sheet.insertRows(need(position, 'at'), count); result = { inserted_rows: count, at }; break;
        case 'delete_rows': sheet.deleteRows(need(position, 'at'), count); result = { deleted_rows: count, at }; break;
        case 'insert_columns': sheet.insertColumns(need(position, 'at'), count); result = { inserted_columns: count, at }; break;
        case 'delete_columns': sheet.deleteColumns(need(position, 'at'), count); result = { deleted_columns: count, at }; break;
        case 'freeze': sheet.setFrozenRows(Number(rows) || 0); sheet.setFrozenColumns(Number(columns) || 0); result = { frozen_rows: Number(rows) || 0, frozen_columns: Number(columns) || 0 }; break;
        case 'hide_rows': sheet.hideRows(need(position, 'at'), count); result = { hidden_rows: count }; break;
        case 'show_rows': sheet.showRows(need(position, 'at'), count); result = { shown_rows: count }; break;
        case 'hide_columns': sheet.hideColumns(need(position, 'at'), count); result = { hidden_columns: count }; break;
        case 'show_columns': sheet.showColumns(need(position, 'at'), count); result = { shown_columns: count }; break;
        case 'autofit_columns': sheet.autoResizeColumns(position ?? 0, count > 1 || position !== null ? count : Math.max(1, sheet.getLastColumn() + 1)); result = { autofit: true }; break;
        case 'autofit_rows': sheet.autoResizeRows(position ?? 0, count > 1 || position !== null ? count : Math.max(1, sheet.getLastRow() + 1)); result = { autofit_rows: true }; break;
        case 'tab_color': sheet.setTabColor(String(need(color, 'color'))); result = { tab_color: color }; break;
        case 'sort': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be in A1 notation.');
          rangeOf(sheet, area).sort({ column: Math.min(area.columns, Math.max(1, Number(sort_column) || 1)) - 1, ascending: Boolean(ascending) }); // counted inside the range
          result = { sorted: range, ascending: Boolean(ascending) };
          break;
        }
        case 'remove_duplicates': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be in A1 notation.');
          const vals = rangeOf(sheet, area).getRawValues();
          const seen = new Set();
          const doomed = [];
          vals.forEach((rowVals, idx) => { const key = JSON.stringify(rowVals); if (seen.has(key)) doomed.push(idx); else seen.add(key); });
          for (const idx of doomed.toReversed()) sheet.getRange(area.row + idx, area.column, 1, area.columns).deleteCells(api.Enum.Dimension.ROWS);
          result = { removed_duplicates: doomed.length };
          break;
        }
        case 'clear_filter': { const f = sheet.getFilter(); if (f) f.remove(); result = { cleared_filter: true }; break; }
        case 'clear_conditional_formatting': {
          const area = range ? parseRange(range, sheet) : null;
          if (area) rangeOf(sheet, area).clearConditionalFormatRules?.();
          else sheet.clearConditionalFormatRules?.();
          result = { cleared_conditional_formatting: range ?? 'sheet' };
          break;
        }
        case 'clear_validation': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be in A1 notation.');
          rangeOf(sheet, area).setDataValidation(null);
          result = { cleared_validation: range };
          break;
        }
        case 'hyperlink': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be a cell.');
          const cell = sheet.getRange(area.row, area.column);
          const linkText = String(text ?? (cell.getDisplayValue?.() || url || 'Link'));
          const rich = api.newRichText().insertLink(linkText, String(need(url, 'url')));
          cell.setRichTextValueForCell(rich);
          result = { hyperlink: range, url };
          break;
        }
        case 'dropdown': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area || !Array.isArray(list) || !list.length) throw new Error('dropdown needs a range and a list of values.');
          rangeOf(sheet, area).setDataValidation(api.newDataValidation().requireValueInList(list.map(String), false, true).build());
          result = { dropdown: range, values: list };
          break;
        }
        case 'comment': case 'resolve_comment': case 'delete_comment': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be a cell.');
          const cell = sheet.getRange(area.row, area.column);
          const known = cell.getComment();
          if (op === 'resolve_comment') { if (!known) throw new Error('There is no comment on ' + range + '.'); await known.resolveAsync(on !== false); result = { resolved: range }; break; }
          if (op === 'delete_comment') { if (!known) throw new Error('There is no comment on ' + range + '.'); await known.deleteAsync(); result = { deleted_comment: range }; break; }
          const body = String(need(text, 'text'));
          const ok = known ? await known.replyAsync(api.newTheadComment().setContent(api.newRichText().insertText(body)).setPersonId('AI')) : await doc.editor.addComment(cell, body, 'AI');
          if (!ok) throw new Error('The comment could not be added.');
          result = { [known ? 'replied' : 'commented']: range };
          break;
        }
        case 'delete_note': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be a cell.');
          sheet.getRange(area.row, area.column).deleteNote?.();
          result = { deleted_note: range };
          break;
        }
        case 'move_chart': case 'update_chart': case 'delete_chart': {
          const chartOp = op === 'delete_chart' ? 'delete' : op === 'move_chart' ? 'move' : 'update';
          return await operations.sheet_chart({ doc: doc.id, sheet: sheet.getSheetName(), op: chartOp, element: need(element, 'element'), range, type, title, at: typeof at === 'string' ? at : range, left, top, width, height });
        }
        case 'shape': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be in A1 notation.');
          const { tab } = await documentFor(reference);
          if ((!activeOfficeTurnId || window.relayTabs?.isTurnOnScreen?.(activeOfficeTurnId)) && window.relayOffice.current()?.id !== doc.id) { await window.relayTabs.revealOffice(doc.id, activeOfficeTurnId); await new Promise((resolve) => setTimeout(resolve, 400)); }
          if (workbook.getActiveSheet().getSheetId() !== sheet.getSheetId()) { workbook.setActiveSheet(sheet); await new Promise((resolve) => setTimeout(resolve, 300)); }
          const measured = doc.editor.cellBox(sheet, area);
          const made = { ...doc.editor.newShape(shape ?? 'rect'), ...(color && shape !== 'line' && { fill: color, line: { color: line_color ?? color, width: Number(line_width) || 1 }, color: ((n) => ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000)(parseInt(String(color).slice(1), 16)) > 150 ? '#000000' : '#FFFFFF' }), ...(color && shape === 'line' && { line: { color, width: Number(line_width) || 2.25 } }), ...(line_color && { line: { color: line_color, width: Number(line_width) || 1.5 } }), text: String(text ?? '') };
          result = { shape: doc.editor.addShape(made, { x: Number.isFinite(left) ? left : measured.left, y: Number.isFinite(top) ? top : measured.top, w: Number.isFinite(width) ? width : measured.width, h: Number.isFinite(height) ? height : measured.height }) };
          break;
        }
        case 'move_shape': case 'update_shape': {
          const id = String(need(element, 'element'));
          const existing = sheet.getFloatDomById?.(id);
          if (!existing) throw new Error('There is no shape with id ' + id + '.');
          const placed = boxFromSpec(typeof at === 'string' ? at : range);
          const patchData = { ...existing.data };
          if (shape) patchData.shape = shape;
          if (text !== undefined) patchData.text = String(text);
          if (color) patchData.fill = color === 'none' ? undefined : color;
          if (line_color === 'none') delete patchData.line;
          else if (line_color || Number.isFinite(line_width)) patchData.line = { color: line_color ?? patchData.line?.color ?? '#000000', width: Number(line_width) || patchData.line?.width || 1.5 };
          doc.editor.updateFloatObject(id, {
            data: patchData,
            left: Number.isFinite(left) ? left : placed?.left,
            top: Number.isFinite(top) ? top : placed?.top,
            width: Number.isFinite(width) ? width : placed?.width,
            height: Number.isFinite(height) ? height : placed?.height,
            angle: Number.isFinite(rotation) ? rotation : undefined,
          }, sheet);
          result = { updated_shape: id };
          break;
        }
        case 'delete_shape': sheet.removeFloatDom(String(need(element, 'element'))); result = { deleted: element }; break;
        case 'insert_image': {
          const placed = boxFromSpec(typeof at === 'string' ? at : (range || 'A1'));
          result = await doc.editor.insertImageOnSheet({
            src: String(need(src, 'src')),
            row: placed?.row ?? 0,
            column: placed?.column ?? 0,
            width: Number.isFinite(width) ? width : placed?.width,
            height: Number.isFinite(height) ? height : placed?.height,
            title,
            description: description ?? text,
            inCell: Boolean(in_cell),
          }, sheet);
          break;
        }
        case 'move_image': case 'update_image': {
          const id = String(need(element, 'element'));
          const placed = boxFromSpec(typeof at === 'string' ? at : range);
          await doc.editor.updateImageOnSheet(id, {
            row: placed?.row,
            column: placed?.column,
            left: Number.isFinite(left) ? left : undefined,
            top: Number.isFinite(top) ? top : undefined,
            width: Number.isFinite(width) ? width : placed?.width,
            height: Number.isFinite(height) ? height : placed?.height,
            rotation: Number.isFinite(rotation) ? rotation : undefined,
            title,
            description: description !== undefined ? description : text,
            opacity: Number.isFinite(opacity) ? opacity : undefined,
          }, sheet);
          result = { updated_image: id };
          break;
        }
        case 'delete_image': {
          const id = String(need(element, 'element'));
          doc.editor.deleteImageOnSheet(id, sheet);
          result = { deleted_image: id };
          break;
        }
        case 'place_in_cell': {
          const id = String(need(element, 'element'));
          const placed = boxFromSpec(typeof at === 'string' ? at : range);
          result = await doc.editor.placeImageInCellOnSheet(id, placed?.row, placed?.column, sheet);
          break;
        }
        case 'arrange': {
          const id = String(need(element, 'element'));
          doc.editor.arrangeDrawing(id, String(need(order, 'order')), sheet);
          result = { arranged: id, order };
          break;
        }
        case 'filter': case 'checkbox': case 'note': case 'highlight': case 'color_scale': case 'data_bars': {
          const area = parseRange(need(range, 'range'), sheet);
          if (!area) throw new Error('range must be in A1 notation.');
          const target = rangeOf(sheet, area);
          if (op === 'filter') { const filter = sheet.getFilter(); if (filter) filter.remove(); target.createFilter(); }
          else if (op === 'checkbox') target.setDataValidation(api.newDataValidation().requireCheckbox().build());
          else if (op === 'note') sheet.getRange(area.row, area.column).createOrUpdateNote({ note: String(need(text, 'text')), width: 180, height: 80 });
          else {
            const base = sheet.newConditionalFormattingRule();
            let rule;
            if (op === 'color_scale') rule = base.setColorScale([{ index: 0, color: '#F8696B', value: { type: 'min' } }, { index: 1, color: '#FFEB84', value: { type: 'percentile', value: 50 } }, { index: 2, color: '#63BE7B', value: { type: 'max' } }]);
            else if (op === 'data_bars') rule = base.setDataBar({ min: { type: 'min' }, max: { type: 'max' }, positiveColor: color ?? '#638EC6', nativeColor: '#FF0000', isGradient: true, isShowValue: true });
            else {
              const figure = () => { const n = Number(value); if (!Number.isFinite(n)) throw new Error('highlight needs a number in value.'); return n; };
              rule = { greater: () => base.whenNumberGreaterThan(figure()), less: () => base.whenNumberLessThan(figure()), equal: () => base.whenNumberEqualTo(figure()), between: () => base.whenNumberBetween(figure(), Number(value2)), contains: () => base.whenTextContains(String(text ?? value)), duplicate: () => base.setDuplicateValues(), formula: () => base.whenFormulaSatisfied(String(value)) }[need(condition, 'condition')]?.();
              if (!rule) throw new Error('Unknown condition.');
              rule = rule.setBackground(color ?? '#FFC7CE');
              if (!color) rule = rule.setFontColor('#9C0006');
            }
            sheet.addConditionalFormattingRule(rule.setRanges([target.getRange()]).build());
          }
          result = { [op]: range };
          break;
        }
        default: throw new Error('Unknown op ' + op + '.');
      }
      markChanged(doc);
      return { ok: true, ...result };
    },

    async sheet_create({ title, sheet: sheetName, values, header = false, path }) {
      const name = String(title ?? 'Untitled').trim().slice(0, 120) || 'Untitled';
      const docId = crypto.randomUUID();
      window.relayTabs.openOffice('sheet', { docId, name, besideChat: true, turnId: activeOfficeTurnId });
      const tab = window.relayTabs.model.tabs.find((entry) => entry.docId === docId);
      const doc = await window.relayOffice.ensure(tab);
      if (!doc?.editor) throw new Error(doc?.error ?? 'The spreadsheet could not be created.');
      doc.title = name;
      lastTouchedDoc = doc;
      if (sheetName) doc.editor.workbook.getActiveSheet().setName(String(sheetName).slice(0, 31));
      if (Array.isArray(values) && values.length) {
        await operations.sheet_write({ doc: docId, values });
        const columns = Math.max(...values.map((row) => row.length));
        const sheet = doc.editor.workbook.getActiveSheet();
        if (header) {
          const top = sheet.getRange(0, 0, 1, columns);
          top.setFontWeight('bold'); top.setFontColor('#FFFFFF'); top.setBackground('#1F4E78');
          sheet.setFrozenRows(1);
        }
        sheet.autoResizeColumns(0, columns);
      }
      markChanged(doc);
      return { ok: true, doc: name, id: docId };
    },

    async sheet_chart({ doc: reference, sheet: sheetName, op = 'add', element, id, range, type, title, at, left, top, width, height }) {
      const { doc, tab } = await documentFor(reference);
      await revealDoc(doc);
      const sheet = sheetFor(doc, sheetName);
      if ((!activeOfficeTurnId || window.relayTabs?.isTurnOnScreen?.(activeOfficeTurnId)) && window.relayOffice.current()?.id !== doc.id) { await window.relayTabs.revealOffice(doc.id, activeOfficeTurnId); await new Promise((resolve) => setTimeout(resolve, 400)); }
      if (doc.editor.workbook.getActiveSheet().getSheetId() !== sheet.getSheetId()) { doc.editor.workbook.setActiveSheet(sheet); await new Promise((resolve) => setTimeout(resolve, 300)); }
      const chartId = element ?? id;
      const placementOf = (spec) => {
        if (!spec || typeof spec !== 'string') return {};
        const box = parseRange(spec, sheet);
        if (!box) throw new Error('at must be a cell or range like F2 or F2:L16.');
        const measured = doc.editor.cellBox(sheet, box);
        const multi = box.rows > 1 || box.columns > 1;
        return { left: measured.left, top: measured.top, ...(multi && { width: measured.width, height: measured.height }) };
      };
      if (op === 'delete') {
        if (!chartId) throw new Error('element (chart id from sheet_read) is required to delete a chart.');
        sheet.removeFloatDom(String(chartId));
        markChanged(doc, 'Deleted chart');
        return { ok: true, deleted_chart: String(chartId), sheet: sheet.getSheetName() };
      }
      if (op === 'move' || op === 'update') {
        if (!chartId) throw new Error('element (chart id from sheet_read) is required for ' + op + '.');
        const current = sheet.getFloatDomById?.(String(chartId));
        if (!current || current.componentKey !== 'RelayChart') throw new Error('There is no chart with id ' + chartId + '.');
        let nextData = current.data;
        if (range) {
          const area = parseRange(range, sheet);
          if (!area) throw new Error('range must be in A1 notation, for example A1:C6.');
          nextData = doc.editor.chartSpec(String(type || current.data.type), area, title !== undefined ? String(title) : current.data.title);
        } else if (type || title !== undefined) {
          nextData = { ...current.data, ...(type && { type: String(type) }), ...(title !== undefined && { title: String(title) }) };
        }
        const placed = placementOf(at);
        doc.editor.updateFloatObject(String(chartId), {
          data: nextData,
          left: Number.isFinite(left) ? left : placed.left,
          top: Number.isFinite(top) ? top : placed.top,
          width: Number.isFinite(width) ? width : placed.width,
          height: Number.isFinite(height) ? height : placed.height,
        }, sheet);
        markChanged(doc, 'Updated chart');
        return { ok: true, id: String(chartId), chart: nextData.type, ...(at && { at }), sheet: sheet.getSheetName() };
      }
      const area = parseRange(range, sheet);
      if (!area) throw new Error('range must be in A1 notation, for example A1:C6.');
      const placed = placementOf(at);
      const createdId = doc.editor.insertChart(String(type || 'column'), area, {
        title: title ? String(title) : undefined,
        left: Number.isFinite(left) ? left : placed.left,
        top: Number.isFinite(top) ? top : placed.top,
        width: Number.isFinite(width) ? width : placed.width,
        height: Number.isFinite(height) ? height : placed.height,
      });
      markChanged(doc, 'Added chart');
      return { ok: true, id: createdId, chart: type || 'column', range, ...(at && { at }), sheet: sheet.getSheetName() };
    },

    // ----- documents -----
    async doc_read(args) {
      const { doc } = await documentFor(args.doc, 'doc');
      const key = JSON.stringify([args.from, args.to, args.find, args.outline]);
      const state = doc.editor.editor.state.doc;
      // The same read of an unchanged document a moment ago is still in front of the model: say so instead of sending it again.
      if (doc.lastRead && doc.lastRead.key === key && doc.lastRead.state === state && officeCalls - doc.lastRead.at <= 4) {
        return { title: doc.title, unchanged: true, note: 'Same blocks as your read a moment ago, and the document has not changed since. Use that result.' };
      }
      const out = await operations._readBlocks(args);
      doc.lastRead = { key, state, at: officeCalls };
      return out;
    },
    async _readBlocks({ doc: reference, from = 1, to, find, outline }) {
      const { doc } = await documentFor(reference, 'doc');
      const blocks = doc.editor.blocks();
      if (outline) {
        const headings = blocks.filter((b) => b.node.type === 'heading').map((b) => `${b.n}: ${b.markdown}`);
        const page = compactPageMeta(doc.editor.meta);
        return {
          title: doc.title,
          total_blocks: blocks.length,
          headings,
          ...(Object.keys(page).length && { page }),
          ...(doc.editor.comments().length && { comments_count: doc.editor.comments().length }),
          note: 'Pass from/to or find to read specific blocks.',
        };
      }
      const needle = typeof find === 'string' ? find.trim().toLowerCase() : '';
      if (needle) {
        const words = needle.split(/\s+/).filter((w) => w.length >= 2);
        const keep = new Set();
        let size = 0;
        for (let i = 0; i < blocks.length; i++) {
          const hay = blocks[i].markdown.toLowerCase();
          const hit = hay.includes(needle) || (words.length > 1 && words.every((w) => hay.includes(w)));
          if (!hit) continue;
          for (let j = Math.max(0, i - 1); j <= Math.min(blocks.length - 1, i + 1); j++) {
            if (!keep.has(j)) {
              const line = formatBlockLine(blocks[j]);
              if (size + line.length > maxReadChars && keep.size) break;
              keep.add(j);
              size += line.length + 1;
            }
          }
          if (size >= maxReadChars) break;
        }
        const ordered = [...keep].sort((a, b) => a - b);
        const lines = [];
        let prev = -2;
        for (const idx of ordered) {
          if (idx !== prev + 1 && lines.length) lines.push('…');
          lines.push(formatBlockLine(blocks[idx]));
          prev = idx;
        }
        return {
          title: doc.title,
          total_blocks: blocks.length,
          matched_blocks: ordered.length,
          content: lines.join('\n'),
          ...(!ordered.length && { note: `No blocks matched "${find.slice(0, 60)}".` }),
        };
      }
      const first = Math.max(1, Math.round(Number(from) || 1));
      const last = Math.min(blocks.length, Math.round(Number(to) || first + maxReadBlocks - 1), first + maxReadBlocks - 1);
      let size = 0;
      const shown = [];
      for (const block of blocks.slice(first - 1, last)) {
        const line = formatBlockLine(block);
        size += line.length + 1;
        if (size > maxReadChars && shown.length) break;
        shown.push(line);
      }
      const includeMeta = first === 1;
      const page = includeMeta ? compactPageMeta(doc.editor.meta) : {};
      const changes = includeMeta ? doc.editor.listChanges() : [];
      const comments = includeMeta ? doc.editor.comments() : [];
      const images = [];
      const tables = [];
      if (includeMeta) {
        blocks.forEach((b) => {
          if (b.node.type === 'table') tables.push({ block: b.n, rows: b.node.content?.length ?? 0, cols: b.node.content?.[0]?.content?.length ?? 0 });
          const scanImages = (node) => {
            if (node?.type === 'image') images.push({ index: images.length + 1, block: b.n, ...(node.attrs?.alt && { alt: node.attrs.alt }), ...(node.attrs?.width && { width_cm: Math.round((node.attrs.width / 37.7953) * 10) / 10 }), ...(node.attrs?.height && { height_cm: Math.round((node.attrs.height / 37.7953) * 10) / 10 }) });
            for (const child of node?.content ?? []) scanImages(child);
          };
          scanImages(b.node);
        });
      }
      const bms = includeMeta ? (doc.editor.bookmarks?.() ?? []).map((entry) => entry.name) : [];
      const endBlock = first + shown.length - 1;
      return {
        title: doc.title,
        total_blocks: blocks.length,
        range: `${first}-${endBlock}`,
        content: shown.join('\n'),
        ...(Object.keys(page).length && { page }),
        ...(images.length && { images }),
        ...(tables.length && { tables }),
        ...(bms.length && { bookmarks: bms }),
        ...(comments.length && { comments: comments.map((entry) => ({ id: entry.id, on: entry.on, text: entry.text, by: entry.author, ...(entry.replies?.length && { replies: entry.replies.map((reply) => ({ text: reply.text, by: reply.author })) }), ...(entry.resolved && { resolved: true }) })) }),
        ...(changes.length && { tracked_changes: changes.slice(0, 60).map((change, idx) => ({ index: idx + 1, type: change.type, text: change.text, by: change.author })) }),
        ...(endBlock < blocks.length && { next_from: endBlock + 1, note: `Blocks ${first}-${endBlock} of ${blocks.length}. Pass from=${endBlock + 1} or find to read more.` }),
      };
    },

    async doc_write({ doc: reference, content, mode = 'append', at, to_block, track }) {
      const { doc } = await documentFor(reference, 'doc');
      await revealDoc(doc);
      const fresh = doc.editor.markdownBlocks(String(content ?? ''));
      if (!fresh.length) throw new Error('content is empty.');
      const total = doc.editor.blocks().length;
      const block = (value) => { const n = Math.round(Number(value)); if (!(n >= 1 && n <= total)) throw new Error('There are blocks 1 to ' + total + '.'); return n; };
      const emptyEnd = (() => { const last = doc.editor.blocks().at(-1)?.node; return last?.type === 'paragraph' && !last.content?.length; })();
      const place = { append: () => (emptyEnd ? [total - 1, 1] : [total, 0]), start: () => (total === 1 && emptyEnd ? [0, 1] : [0, 0]), after: () => [block(at), 0], replace: () => [block(at) - 1, Math.max(1, block(to_block ?? at) - block(at) + 1)], replace_all: () => [0, total] }[mode];
      if (!place) throw new Error('mode must be append, start, after, replace or replace_all.');
      if (track && !(mode === 'replace' && fresh.length === 1 && fresh[0].type === 'paragraph' && (to_block ?? at) === at)) {
        const tracking = doc.editor.editor.storage.trackChanges;
        const [from] = place();
        if (mode === 'replace' || mode === 'replace_all') { const first = mode === 'replace' ? block(at) : 1, last = mode === 'replace' ? Math.max(first, block(to_block ?? at)) : total; let start = 0, end = 0; doc.editor.editor.state.doc.forEach((node, offset, index) => { if (index === first - 1) start = offset; if (index === last - 1) end = offset + node.nodeSize; }); doc.editor.trackedReplace(start, end, fresh); highlightWordBlocks(doc, first, first + fresh.length - 1); }
        else { const was = { on: tracking.on, author: tracking.author }; tracking.on = true; tracking.author = 'AI'; try { doc.editor.replaceBlocks(from, 0, fresh); } finally { tracking.on = was.on; tracking.author = was.author; } highlightWordBlocks(doc, from + 1, from + fresh.length); }
        markChanged(doc, 'Updated by AI');
        return { ok: true, doc: doc.title, tracked: true, total_blocks: doc.editor.blocks().length };
      }
      if (track && mode === 'replace' && fresh.length === 1 && fresh[0].type === 'paragraph' && (to_block ?? at) === at) {
        const n = block(at);
        const out = trackedReplace(doc, n, fresh[0]);
        highlightWordBlocks(doc, n, n);
        return out;
      }
      const [from, count] = place();
      doc.editor.replaceBlocks(from, count, fresh);
      highlightWordBlocks(doc, from + 1, from + fresh.length);
      markChanged(doc, 'Updated by AI');
      return { ok: true, doc: doc.title, written_blocks: fresh.length, from_block: from + 1, total_blocks: doc.editor.blocks().length };
    },

    async doc_edit({ doc: reference, op, find, replace, at, to_block, target, text, on, content, track, name, src, width, height, alt, id, index, table_op, row, col, values, url, ...style }) {
      const { doc } = await documentFor(reference, 'doc');
      await revealDoc(doc);
      const { editor } = doc.editor;
      const total = editor.state.doc.childCount;
      const block = (value, label = 'at') => { const n = Math.round(Number(value)); if (!(n >= 1 && n <= total)) throw new Error(label + ' must be a block from 1 to ' + total + '.'); return n; };
      const startOf = (n) => { let position = 0; for (let idx = 0; idx < n - 1; idx += 1) position += editor.state.doc.child(idx).nodeSize; return position; };
      const occurrences = (needle) => {
        const found = [];
        if (!needle) throw new Error('find is required.');
        editor.state.doc.descendants((node, position) => {
          if (!node.isTextblock) return;
          const whole = node.textBetween(0, node.content.size, undefined, '\ufffc');
          for (let idx = whole.indexOf(needle); idx >= 0; idx = whole.indexOf(needle, idx + needle.length)) found.push({ from: position + 1 + idx, to: position + 1 + idx + needle.length });
          return false;
        });
        return found;
      };
      const locateImage = () => {
        const list = [];
        editor.state.doc.descendants((node, pos) => { if (node.type.name === 'image') list.push({ node, pos, block: editor.state.doc.resolve(pos).index(0) + 1 }); });
        if (Number(index) >= 1) return list[Math.round(Number(index)) - 1] ?? null;
        if (Number(at) >= 1) return list.find((entry) => entry.block === Math.round(Number(at))) ?? null;
        return list[0] ?? null;
      };
      const commentId = () => {
        if (id) return String(id);
        if (find) return doc.editor.comments().find((c) => c.on?.includes(String(find)) || c.text?.includes(String(find)))?.id ?? null;
        return null;
      };
      let result = {};
      let flashRange = null;
      let flashPositions = null;
      if (op === 'replace_selection') {
        const { from, to } = doc.editor.selectionInfo();
        if (from === to) throw new Error('Nothing is selected.');
        const fresh = doc.editor.markdownBlocks(String(content ?? ''));
        if (!fresh.length) throw new Error('content is empty.');
        if (track) doc.editor.trackedReplace(from, to, fresh);
        else if (fresh.length === 1 && fresh[0].type === 'paragraph') editor.chain().insertContentAt({ from, to }, fresh[0].content ?? []).run();
        else editor.chain().insertContentAt({ from, to }, fresh).run();
        flashPositions = [from];
        result = { replaced: true };
      } else if (op === 'image') {
        const size = await new Promise((resolve) => { const probe = new Image(); probe.onload = () => resolve(probe); probe.onerror = () => resolve(null); probe.src = String(src ?? ''); });
        if (!size) throw new Error('The picture could not be read.');
        const room = doc.editor.surfaceWidth();
        const wide = Math.round(Math.min(room, Number(width) > 0 ? Number(width) * 37.7953 : size.naturalWidth));
        const tall = Number(height) > 0 ? Math.round(Number(height) * 37.7953) : Math.round((wide * size.naturalHeight) / size.naturalWidth);
        const insertAt = at === undefined ? total : block(at);
        doc.editor.replaceBlocks(insertAt, 0, [{ type: 'paragraph', content: [{ type: 'image', attrs: { src, width: wide, height: tall, alt: String(alt ?? '') } }] }]);
        flashRange = [insertAt + 1, insertAt + 1];
        result = { image: true, block: insertAt + 1 };
      } else if (op === 'update_image' || op === 'resize_image') {
        const foundImg = locateImage();
        if (!foundImg) throw new Error('There is no matching image in the document.');
        const attrs = { ...foundImg.node.attrs };
        const ratio = (attrs.height && attrs.width) ? attrs.height / attrs.width : 0.75;
        if (Number(width) > 0) { attrs.width = Math.round(Number(width) * 37.7953); if (!(Number(height) > 0)) attrs.height = Math.round(attrs.width * ratio); }
        if (Number(height) > 0) attrs.height = Math.round(Number(height) * 37.7953);
        if (alt !== undefined) attrs.alt = String(alt);
        editor.view.dispatch(editor.state.tr.setNodeMarkup(foundImg.pos, undefined, attrs));
        flashRange = [foundImg.block, foundImg.block];
        result = { updated_image: foundImg.block };
      } else if (op === 'delete_image') {
        const foundImg = locateImage();
        if (!foundImg) throw new Error('There is no matching image in the document.');
        const parent = editor.state.doc.child(foundImg.block - 1);
        if (parent.childCount === 1) doc.editor.replaceBlocks(foundImg.block - 1, 1, total === 1 ? [{ type: 'paragraph' }] : []);
        else editor.view.dispatch(editor.state.tr.delete(foundImg.pos, foundImg.pos + foundImg.node.nodeSize));
        result = { deleted_image: foundImg.block };
      } else if (op === 'table_edit') {
        const n = block(at);
        const json = editor.getJSON();
        const tbl = json.content?.[n - 1];
        if (!tbl || tbl.type !== 'table') throw new Error('Block ' + n + ' is not a table.');
        const tableCopy = structuredClone(tbl);
        const tRows = tableCopy.content ?? [];
        const makeCell = (cellText, headerCell = false) => {
          const parsed = doc.editor.markdownBlocks(String(cellText ?? ''));
          return { type: headerCell ? 'tableHeader' : 'tableCell', content: parsed.length ? parsed : [{ type: 'paragraph' }] };
        };
        if (table_op === 'delete_table') {
          doc.editor.replaceBlocks(n - 1, 1, total === 1 ? [{ type: 'paragraph' }] : []);
          result = { deleted_table: n };
        } else if (table_op === 'set_cell') {
          const r = Math.round(Number(row)) - 1, c = Math.round(Number(col)) - 1;
          if (!(r >= 0 && r < tRows.length) || !(c >= 0 && c < (tRows[r].content?.length ?? 0))) throw new Error('row/col out of table bounds.');
          const isHeader = tRows[r].content[c].type === 'tableHeader';
          tRows[r].content[c] = makeCell(text ?? content ?? '', isHeader);
          doc.editor.replaceBlocks(n - 1, 1, [tableCopy]);
          flashRange = [n, n];
          result = { updated_cell: [r + 1, c + 1] };
        } else if (table_op === 'add_row') {
          const colsCount = tRows[0]?.content?.length ?? 1;
          const vals = Array.isArray(values) ? values : [];
          const newRow = { type: 'tableRow', content: Array.from({ length: colsCount }, (_, idx) => makeCell(vals[idx] ?? '', false)) };
          const insertRow = Number(row) >= 1 ? Math.min(tRows.length, Math.round(Number(row)) - 1) : tRows.length;
          tRows.splice(insertRow, 0, newRow);
          doc.editor.replaceBlocks(n - 1, 1, [tableCopy]);
          flashRange = [n, n];
          result = { added_row: insertRow + 1, rows: tRows.length };
        } else if (table_op === 'delete_row') {
          const r = Math.round(Number(row)) - 1;
          if (!(r >= 0 && r < tRows.length) || tRows.length < 2) throw new Error('Cannot delete that row.');
          tRows.splice(r, 1);
          doc.editor.replaceBlocks(n - 1, 1, [tableCopy]);
          flashRange = [n, n];
          result = { deleted_row: r + 1, rows: tRows.length };
        } else if (table_op === 'add_column') {
          const colsCount = tRows[0]?.content?.length ?? 1;
          const insertCol = Number(col) >= 1 ? Math.min(colsCount, Math.round(Number(col)) - 1) : colsCount;
          const vals = Array.isArray(values) ? values : [];
          tRows.forEach((rNode, rIdx) => rNode.content.splice(insertCol, 0, makeCell(vals[rIdx] ?? '', rIdx === 0 && rNode.content[0]?.type === 'tableHeader')));
          doc.editor.replaceBlocks(n - 1, 1, [tableCopy]);
          flashRange = [n, n];
          result = { added_column: insertCol + 1 };
        } else if (table_op === 'delete_column') {
          const colsCount = tRows[0]?.content?.length ?? 0;
          const c = Math.round(Number(col)) - 1;
          if (!(c >= 0 && c < colsCount) || colsCount < 2) throw new Error('Cannot delete that column.');
          tRows.forEach((rNode) => rNode.content.splice(c, 1));
          doc.editor.replaceBlocks(n - 1, 1, [tableCopy]);
          flashRange = [n, n];
          result = { deleted_column: c + 1 };
        } else throw new Error('table_op must be set_cell, add_row, delete_row, add_column, delete_column or delete_table.');
      } else if (op === 'bookmark') {
        const match = occurrences(String(find ?? ''))[0];
        if (!match || !String(name ?? '').trim()) throw new Error('bookmark needs find (text in the document) and name.');
        doc.editor.setBookmark(String(name).trim().replace(/\s+/g, '_'), match.from, match.to);
        flashPositions = [match.from];
        result = { bookmark: String(name).trim().replace(/\s+/g, '_') };
      } else if (op === 'remove_bookmark') {
        if (!String(name ?? '').trim()) throw new Error('name is required.');
        doc.editor.removeBookmark?.(String(name).trim());
        result = { removed_bookmark: String(name).trim() };
      } else if (op === 'link') {
        let ranges;
        if (find) { ranges = occurrences(String(find)); if (!ranges.length) throw new Error('That text is not in the document.'); flashPositions = ranges.map((m) => m.from); }
        else { const n = block(at); ranges = [{ from: startOf(n) + 1, to: startOf(n) + editor.state.doc.child(n - 1).nodeSize - 1 }]; flashRange = [n, n]; }
        for (const match of ranges) {
          const chain = editor.chain().setTextSelection(match);
          if (!url || url === 'none') chain.unsetLink().run();
          else chain.setLink({ href: String(url) }).run();
        }
        result = { linked: ranges.length, url: url || null };
      } else if (op === 'footnote' || op === 'endnote') {
        if (!String(text ?? '').trim()) throw new Error('text is required.');
        let pos;
        if (find) { const m = occurrences(String(find))[0]; if (!m) throw new Error('That text is not in the document.'); pos = m.to; flashPositions = [m.from]; }
        else { const n = block(at); pos = startOf(n) + editor.state.doc.child(n - 1).nodeSize - 1; flashRange = [n, n]; }
        editor.chain().insertContentAt(pos, { type: 'note', attrs: { text: String(text).trim(), kind: op } }).run();
        result = { [op]: true };
      } else if (op === 'page_break' || op === 'toc') {
        const insertAt = at === undefined ? total : block(at);
        doc.editor.replaceBlocks(insertAt, 0, [{ type: op === 'toc' ? 'contents' : 'pageBreak' }]);
        flashRange = [insertAt + 1, insertAt + 1];
        result = { [op]: insertAt + 1 };
      } else if (op === 'clear_formatting') {
        const first = block(at), last = Math.max(first, block(to_block ?? at, 'to_block'));
        editor.chain().setTextSelection({ from: startOf(first) + 1, to: startOf(last) + editor.state.doc.child(last - 1).nodeSize - 1 }).unsetAllMarks().setParagraph().run();
        flashRange = [first, last];
        result = { cleared_formatting: [first, last] };
      } else if (op === 'replace_text' && track) {
        const found = occurrences(String(find ?? ''));
        for (const match of found.toReversed()) doc.editor.trackedReplace(match.from, match.to, [{ type: 'paragraph', content: replace ? [{ type: 'text', text: String(replace) }] : [] }]);
        flashPositions = found.map((m) => m.from);
        result = { replaced: found.length, tracked: true };
      } else if (op === 'replace_text') {
        const found = occurrences(String(find ?? ''));
        const tr = editor.state.tr;
        for (const match of found.toReversed()) { const marks = editor.state.doc.resolve(match.from).nodeAfter?.marks ?? []; if (replace) tr.replaceWith(match.from, match.to, editor.schema.text(String(replace), marks)); else tr.delete(match.from, match.to); }
        if (found.length) editor.view.dispatch(tr);
        flashPositions = found.map((m) => m.from);
        result = { replaced: found.length };
      } else if (op === 'delete_blocks') { const first = block(at), last = Math.max(first, block(to_block ?? at, 'to_block')); doc.editor.replaceBlocks(first - 1, last - first + 1, total === last - first + 1 ? [{ type: 'paragraph' }] : []); flashRange = [Math.min(first, doc.editor.blocks().length), Math.min(first, doc.editor.blocks().length)]; result = { deleted: last - first + 1 }; }
      else if (op === 'move_block') { const from = block(at); const before = Math.max(1, Math.min(total + 1, Math.round(Number(target)) || 1)); if (before === from || before === from + 1) return { ok: true, moved: 0 }; const node = editor.state.doc.child(from - 1); const start = startOf(from); const tr = editor.state.tr; const goal = startOf(before); tr.delete(start, start + node.nodeSize); tr.insert(tr.mapping.map(goal), node); editor.view.dispatch(tr); const landed = before > from ? before - 1 : before; flashRange = [landed, landed]; result = { moved: from }; }
      else if (op === 'comment') { const match = occurrences(String(find ?? ''))[0]; if (!match) throw new Error('That text is not in the document.'); if (!String(text ?? '').trim()) throw new Error('text is required.'); const cid = doc.editor.addCommentAt(match.from, match.to, String(text).trim(), 'AI'); flashPositions = [match.from]; result = { commented: find, id: cid }; }
      else if (op === 'reply_comment') { const cid = commentId(); if (!cid || !String(text ?? '').trim()) throw new Error('reply_comment needs id (from doc_read) and text.'); doc.editor.replyComment(cid, String(text).trim(), 'AI'); result = { replied: cid }; }
      else if (op === 'resolve_comment') { const cid = commentId(); if (!cid) throw new Error('resolve_comment needs id (from doc_read).'); doc.editor.resolveComment(cid, on !== false); result = { resolved: cid }; }
      else if (op === 'delete_comment') { const cid = commentId(); if (!cid) throw new Error('delete_comment needs id (from doc_read).'); doc.editor.deleteComment(cid); result = { deleted_comment: cid }; }
      else if (op === 'track_changes') { doc.editor.setTracking(on !== false); result = { tracking: on !== false }; }
      else if (op === 'accept_changes' || op === 'reject_changes') result = { settled: doc.editor.settleChanges(op === 'accept_changes') };
      else if (op === 'accept_change' || op === 'reject_change') {
        const list = doc.editor.listChanges();
        const chosen = list[Math.round(Number(index)) - 1];
        if (!chosen) throw new Error('There is no tracked change at index ' + index + '.');
        result = { settled: doc.editor.settleChanges(op === 'accept_change', [chosen]) };
      } else if (op === 'format') {
        let ranges;
        if (find) { ranges = occurrences(String(find)); if (!ranges.length) throw new Error('That text is not in the document.'); flashPositions = ranges.map((m) => m.from); }
        else { const first = block(at), last = Math.max(first, block(to_block ?? at, 'to_block')); ranges = [{ from: startOf(first) + 1, to: startOf(last) + editor.state.doc.child(last - 1).nodeSize - 1 }]; flashRange = [first, last]; }
        const done = [];
        for (const [idx, match] of ranges.entries()) {
          const chain = editor.chain().setTextSelection(match);
          const apply = (label, work) => { work(); if (!idx) done.push(label); };
          if (style.style) apply('style', () => (style.style === 'normal' ? chain.setParagraph() : chain.setHeading({ level: Number(style.style.slice(7)) })));
          if (style.align) apply('alignment', () => chain.setTextAlign(style.align));
          for (const [key, mark] of [['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['strikethrough', 'strike'], ['superscript', 'superscript'], ['subscript', 'subscript']]) if (typeof style[key] === 'boolean') apply(key, () => (style[key] ? chain.setMark(mark) : chain.unsetMark(mark)));
          if (style.font) apply('font', () => chain.setFontFamily(String(style.font)));
          if (Number(style.size) > 0) apply('size', () => chain.setFontSize(Number(style.size) + 'pt'));
          if (style.color) apply('colour', () => chain.setColor(String(style.color)));
          if (style.highlight) apply('highlight', () => (style.highlight === 'none' ? chain.unsetHighlight() : chain.setHighlight({ color: String(style.highlight) })));
          const attrs = {};
          if (Number(style.line_spacing) > 0) attrs.lineHeight = String(style.line_spacing);
          if (Number.isFinite(style.space_before)) attrs.spaceBefore = style.space_before;
          if (Number.isFinite(style.space_after)) attrs.spaceAfter = style.space_after;
          if (Number.isFinite(style.indent)) attrs.indentLeft = Math.round(style.indent * 37.7953) || null;
          if (Number.isFinite(style.indent_right)) attrs.indentRight = Math.round(style.indent_right * 37.7953) || null;
          if (style.borders) attrs.borders = style.borders === 'none' ? null : style.borders;
          if (style.shading) attrs.shading = style.shading === 'none' ? null : style.shading;
          if (Object.keys(attrs).length) apply(Object.keys(attrs).join(', '), () => chain.updateAttributes('paragraph', attrs).updateAttributes('heading', attrs));
          chain.run();
        }
        if (!done.length) throw new Error('Nothing to change: give at least one formatting property.');
        result = { formatted: ranges.length, changed: done };
      } else throw new Error('Unknown op ' + op + '.');
      if (flashRange) highlightWordBlocks(doc, flashRange[0], flashRange[1]);
      else if (flashPositions) highlightWordPositions(doc, flashPositions);
      markChanged(doc, op === 'format' ? 'Formatted by AI' : 'Updated by AI');
      return { ok: true, ...result };
    },

    async doc_page({ doc: reference, ...page }) {
      const { doc } = await documentFor(reference, 'doc');
      await revealDoc(doc);
      const patch = {};
      if (page.size) patch.pageSize = page.size;
      if (page.orientation) patch.orientation = page.orientation;
      if (page.margins) patch.margins = { ...doc.editor.meta.margins, ...Object.fromEntries(Object.entries(page.margins).filter(([, cm]) => Number(cm) >= 0 && Number(cm) <= 10).map(([side, cm]) => [side, Number(cm)])) };
      if (Number(page.columns) >= 1) patch.columns = Math.min(3, Math.round(page.columns));
      for (const [key, name] of [['header', 'header'], ['footer', 'footer'], ['font', 'font']]) if (typeof page[key] === 'string') patch[name] = page[key];
      for (const [key, name] of [['page_numbers', 'pageNumbers'], ['page_borders', 'pageBorders'], ['line_numbers', 'lineNumbers']]) if (typeof page[key] === 'boolean') patch[name] = page[key];
      if (page.page_color) patch.pageColor = page.page_color === 'none' ? '' : page.page_color;
      if (Number(page.font_size) > 0) patch.fontSize = Number(page.font_size);
      if (!Object.keys(patch).length) throw new Error('Nothing to change.');
      doc.editor.setMeta(patch);
      markChanged(doc, 'Page layout updated');
      return { ok: true, page: Object.fromEntries(Object.entries(doc.editor.meta).filter(([key]) => key !== 'comments')) };
    },

    async doc_create({ title, content }) {
      const doc = await createDocument('doc', title);
      if (content) doc.editor.replaceBlocks(0, 1, doc.editor.markdownBlocks(String(content)));
      markChanged(doc, 'Created by AI');
      return { ok: true, doc: doc.title, id: doc.id, total_blocks: doc.editor.blocks().length };
    },

    // ----- presentations -----
    async slide_read({ doc: reference, slide, full }) {
      const { doc } = await documentFor(reference, 'slide');
      const deck = doc.editor.getDeck();
      const textOfItem = (item) => item.text?.map((p) => (p.level ? '  '.repeat(p.level) : '') + p.runs.map((run) => (run.bold && run.text.trim() ? '**' + run.text + '**' : run.text)).join('')).join('\n') || '';
      const plain = (item) => {
        const run0 = item.text?.[0]?.runs?.[0];
        const defaultFont = item.role === 'title' ? deck.theme?.head : deck.theme?.body;
        return {
          id: item.id, type: item.type, ...(item.role && { role: item.role }),
          x: round2(item.x), y: round2(item.y), w: round2(item.w), h: round2(item.h),
          ...(item.rotation && { rotation: round2(item.rotation) }),
          ...(item.opacity !== undefined && item.opacity !== 1 && { opacity: round2(item.opacity) }),
          ...(item.locked && { locked: true }), ...(item.shape && { shape: item.shape }), ...(item.fill && { fill: item.fill }),
          ...(item.line && { line: item.line }), ...(item.valign && item.valign !== 'top' && { valign: item.valign }), ...(item.headerFill && { headerFill: item.headerFill }),
          ...(item.text?.length && {
            text: textOfItem(item),
            ...(run0?.size && { size: run0.size }),
            ...(run0?.color && run0.color !== deck.theme?.text && { color: run0.color }),
            ...(run0?.font && run0.font !== defaultFont && { font: run0.font }),
            ...(item.text[0].align && item.text[0].align !== 'left' && { align: item.text[0].align }),
          }),
          ...(item.rows && { rows: item.rows }), ...(item.chart && { chart: item.chart }), ...(item.alt && { alt: item.alt }),
        };
      };
      const wanted = Number(slide);
      if (!wanted && !full && deck.slides.length > 8) {
        const summary = deck.slides.slice(0, 60).map((entry, index) => {
          const titleItem = entry.elements.find((item) => item.role === 'title');
          const preview = entry.elements.filter((item) => item !== titleItem && item.text?.length).map(textOfItem).join(' | ').slice(0, 220);
          return {
            slide: index + 1,
            ...(entry.hidden && { hidden: true }),
            ...(titleItem && { title: textOfItem(titleItem).slice(0, 120) }),
            ...(preview && { text: preview }),
            elements: entry.elements.length,
            ...(entry.notes && { has_notes: true }),
          };
        });
        return {
          title: doc.title, size: deck.size, theme: deck.theme?.name ?? deck.theme, on_slide: doc.editor.current() + 1,
          total_slides: deck.slides.length, slides: summary,
          note: 'Summary shown to save tokens. Pass slide=N for full element IDs/coordinates, or full=true for all slides.',
        };
      }
      const indices = wanted ? [wanted - 1].filter((i) => i >= 0 && i < deck.slides.length) : deck.slides.slice(0, 60).map((_, i) => i);
      const slides = indices.map((index) => {
        const entry = deck.slides[index];
        return {
          slide: index + 1,
          ...(entry.hidden && { hidden: true }),
          ...(entry.transition && { transition: entry.transition }),
          ...(entry.background && entry.background !== deck.theme?.background && { background: entry.background }),
          ...(entry.notes && { notes: entry.notes }),
          ...(entry.animations?.length && { animations: entry.animations.map((anim, i) => ({ index: i + 1, ...anim })) }),
          elements: entry.elements.map(plain),
        };
      });
      return { title: doc.title, size: deck.size, theme: deck.theme?.name ?? deck.theme, on_slide: doc.editor.current() + 1, total_slides: deck.slides.length, slides };
    },

    async slide_add({ doc: reference, at, slides }) {
      const { doc } = await documentFor(reference, 'slide');
      await revealDoc(doc);
      if (!Array.isArray(slides) || !slides.length) throw new Error('slides must be a list.');
      const deck = doc.editor.getDeck();
      const fresh = slides.slice(0, 100).map((content) => buildSlide(deck, content));
      const place = Number(at) >= 1 ? Math.min(deck.slides.length, Math.round(at) - 1) : deck.slides.length;
      deck.slides.splice(place, 0, ...fresh);
      doc.editor.setDeck(deck, place);
      markChanged(doc, 'Added slides');
      return { ok: true, added: fresh.length, from_slide: place + 1, total_slides: deck.slides.length };
    },

    async slide_edit({ doc: reference, op, slide, to, at, content, element, values = {}, notes, color, all, transition, theme, ratio, on, effect, start = 'click', duration, delay, by_paragraph, order, table_op, row, col, text, layout }) {
      const { doc } = await documentFor(reference, 'slide');
      await revealDoc(doc);
      const deck = doc.editor.getDeck();
      const n = slide === undefined ? doc.editor.current() + 1 : Math.round(Number(slide));
      if (!(n >= 1 && n <= deck.slides.length)) throw new Error('There are slides 1 to ' + deck.slides.length + '.');
      const entry = deck.slides[n - 1];
      let show = n - 1;
      let extra = {};
      const targets = all ? deck.slides : [entry];
      switch (op) {
        case 'set_content': { const fresh = buildSlide(deck, { layout: entry.layout, ...(content ?? {}) }); fresh.id = entry.id; fresh.transition = entry.transition; fresh.hidden = entry.hidden; if (content?.notes === undefined) fresh.notes = entry.notes; if (!content?.background) fresh.background = entry.background; fresh.elements = [...entry.elements.filter((item) => item.locked || ['image', 'ink'].includes(item.type) || (item.type === 'shape')), ...fresh.elements]; deck.slides[n - 1] = fresh; break; }
        case 'set_element': { const item = entry.elements.find((candidate) => candidate.id === element); if (!item) throw new Error('There is no element ' + element + ' on slide ' + n + '.'); setValues(deck, item, values); break; }
        case 'add_element': { const item = makeElement(deck, values); if (item.type === 'image') { const size = await new Promise((resolve) => { const probe = new Image(); probe.onload = () => resolve(probe); probe.onerror = () => resolve(null); probe.src = item.src; }); if (!size) throw new Error('The picture could not be read.'); if (!Number.isFinite(values.h)) item.h = (item.w * size.naturalHeight) / size.naturalWidth; } entry.elements.push(item); extra = { element: item.id }; break; }
        case 'delete_element': { const before = entry.elements.length; entry.elements = entry.elements.filter((item) => item.id !== element); if (entry.elements.length === before) throw new Error('There is no element ' + element + ' on slide ' + n + '.'); break; }
        case 'duplicate_element': {
          const orig = entry.elements.find((candidate) => candidate.id === element);
          if (!orig) throw new Error('There is no element ' + element + ' on slide ' + n + '.');
          const copy = structuredClone(orig);
          copy.id = 'e' + crypto.randomUUID().slice(0, 8);
          copy.x = Number.isFinite(values?.x) ? values.x : copy.x + 0.35;
          copy.y = Number.isFinite(values?.y) ? values.y : copy.y + 0.35;
          entry.elements.push(copy);
          extra = { element: copy.id };
          break;
        }
        case 'arrange_element': {
          const idx = entry.elements.findIndex((candidate) => candidate.id === element);
          if (idx < 0) throw new Error('There is no element ' + element + ' on slide ' + n + '.');
          const [moved] = entry.elements.splice(idx, 1);
          const goal = order === 'bring_to_front' ? entry.elements.length : order === 'bring_forward' ? Math.min(entry.elements.length, idx + 1) : order === 'send_to_back' ? 0 : order === 'send_backward' ? Math.max(0, idx - 1) : -1;
          if (goal < 0) throw new Error('order must be bring_to_front, bring_forward, send_to_back or send_backward.');
          entry.elements.splice(goal, 0, moved);
          extra = { z_index: goal + 1 };
          break;
        }
        case 'table_edit': {
          const item = entry.elements.find((candidate) => candidate.id === element && candidate.type === 'table');
          if (!item) throw new Error('There is no table element ' + element + ' on slide ' + n + '.');
          const colsCount = item.rows?.[0]?.length ?? 1;
          if (table_op === 'set_cell') {
            const r = Math.round(Number(row)) - 1, c = Math.round(Number(col)) - 1;
            if (!(r >= 0 && r < item.rows.length) || !(c >= 0 && c < colsCount)) throw new Error('row/col out of table bounds.');
            item.rows[r][c] = String(text ?? values?.text ?? '');
          } else if (table_op === 'add_row') {
            const insertRow = Number(row) >= 1 ? Math.min(item.rows.length, Math.round(Number(row)) - 1) : item.rows.length;
            const list = Array.isArray(values?.rows) ? values.rows : Array.isArray(values) ? values : [];
            item.rows.splice(insertRow, 0, Array.from({ length: colsCount }, (_, idx) => String(list[idx] ?? '')));
          } else if (table_op === 'delete_row') {
            const r = Math.round(Number(row)) - 1;
            if (!(r >= 0 && r < item.rows.length) || item.rows.length < 2) throw new Error('Cannot delete that row.');
            item.rows.splice(r, 1);
          } else if (table_op === 'add_column') {
            const insertCol = Number(col) >= 1 ? Math.min(colsCount, Math.round(Number(col)) - 1) : colsCount;
            const list = Array.isArray(values) ? values : [];
            item.rows.forEach((rArr, rIdx) => rArr.splice(insertCol, 0, String(list[rIdx] ?? '')));
          } else if (table_op === 'delete_column') {
            const c = Math.round(Number(col)) - 1;
            if (!(c >= 0 && c < colsCount) || colsCount < 2) throw new Error('Cannot delete that column.');
            item.rows.forEach((rArr) => rArr.splice(c, 1));
          } else throw new Error('table_op must be set_cell, add_row, delete_row, add_column or delete_column.');
          break;
        }
        case 'apply_layout': {
          const fresh = window.relaySlides.newSlide(deck, layout || 'content');
          const oldTitle = entry.elements.find((item) => item.role === 'title')?.text;
          const oldBodies = entry.elements.filter((item) => item.role === 'body' || item.role === 'subtitle').map((item) => item.text);
          const kept = entry.elements.filter((item) => item.locked || ['image', 'chart', 'table', 'shape', 'ink'].includes(item.type));
          const newTitle = fresh.elements.find((item) => item.role === 'title');
          if (newTitle && oldTitle) newTitle.text = oldTitle;
          fresh.elements.filter((item) => item.role === 'body' || item.role === 'subtitle').forEach((slot, idx) => { if (oldBodies[idx]) slot.text = oldBodies[idx]; });
          entry.layout = fresh.layout;
          entry.elements = [...kept, ...fresh.elements];
          break;
        }
        case 'clear_slide': entry.elements = entry.elements.filter((item) => item.locked); break;
        case 'delete_slide': deck.slides.splice(n - 1, 1); show = Math.max(0, n - 2); break;
        case 'move_slide': { const goal = Math.max(1, Math.min(deck.slides.length, Math.round(Number(to)) || 1)); deck.slides.splice(goal - 1, 0, ...deck.slides.splice(n - 1, 1)); show = goal - 1; break; }
        case 'duplicate_slide': { const copy = structuredClone(entry); copy.id = 's' + crypto.randomUUID().slice(0, 8); for (const item of copy.elements) item.id = 'e' + crypto.randomUUID().slice(0, 8); deck.slides.splice(n, 0, copy); show = n; break; }
        case 'hide_slide': entry.hidden = on !== false; break;
        case 'notes': entry.notes = String(notes ?? ''); break;
        case 'background': for (const target of targets) target.background = color || deck.theme.background; break;
        case 'transition': for (const target of targets) { if (!transition || transition === 'none') delete target.transition; else target.transition = transition; } break;
        case 'animate': { if (!entry.elements.some((item) => item.id === element)) throw new Error('There is no element ' + element + ' on slide ' + n + '.'); if (!effect) throw new Error('effect is required for animate.'); const item = entry.elements.find((candidate) => candidate.id === element); const one = { el: element, effect, start, dur: Number(duration) || 0.5, delay: Math.max(0, Number(delay) || 0) }; (entry.animations ??= []).push(...(by_paragraph && item.text?.length > 1 ? item.text.map((p, para) => ({ ...one, para })).filter(({ para }) => item.text[para].runs.some((run) => run.text)) : [one])); extra = { animations: entry.animations.length }; break; }
        case 'delete_animation': { const idx = Math.round(Number(at)) - 1; if (!entry.animations || !(idx >= 0 && idx < entry.animations.length)) throw new Error('There is no animation at index ' + at + '.'); entry.animations.splice(idx, 1); extra = { animations: entry.animations.length }; break; }
        case 'clear_animations': entry.animations = element ? (entry.animations ?? []).filter((item) => item.el !== element) : []; break;
        case 'theme': applyTheme(deck, theme); break;
        case 'size': { const size = { '16:9': { w: 13.333, h: 7.5 }, '4:3': { w: 10, h: 7.5 }, '9:16': { w: 7.5, h: 13.333 } }[ratio]; if (!size) throw new Error('ratio must be 16:9, 4:3 or 9:16.'); const sx = size.w / deck.size.w, sy = size.h / deck.size.h; for (const target of deck.slides) for (const item of target.elements) { item.x *= sx; item.w *= sx; item.y *= sy; item.h *= sy; } deck.size = size; break; }
        case 'show': doc.editor.goTo(n - 1); return { ok: true, on_slide: n };
        default: throw new Error('Unknown op ' + op + '.');
      }
      doc.editor.setDeck(deck, show);
      markChanged(doc);
      return { ok: true, slide: show + 1, total_slides: deck.slides.length, ...extra };
    },

    async slide_create({ title, theme, slides, transition }) {
      const doc = await createDocument('slide', title);
      const deck = doc.editor.getDeck();
      if (theme) deck.theme = structuredClone(window.relaySlides.themes.find((entry) => entry.name === theme) ?? deck.theme);
      if (Array.isArray(slides) && slides.length) deck.slides = slides.slice(0, 100).map((content, index) => buildSlide(deck, index === 0 && !content?.layout && !content?.bullets ? { layout: 'title', ...content } : content));
      if (transition && transition !== 'none') for (const entry of deck.slides) entry.transition = transition;
      doc.editor.setDeck(deck, 0);
      markChanged(doc);
      return { ok: true, doc: doc.title, id: doc.id, total_slides: deck.slides.length };
    },

    // An HTML presentation (written by the AI) becomes a real, editable presentation; see html-slides.js.
    async slide_from_html({ title, html, theme, transition }) {
      if (typeof html !== 'string' || !html.trim()) throw new Error('Give the HTML of the presentation (html) or the file in the workspace (file).');
      const parsed = await window.relayHtmlSlides.extract(html);
      if (!parsed.length) throw new Error('No slides found: put every slide in <section class="slide">.');
      const doc = await createDocument('slide', title);
      const deck = doc.editor.getDeck();
      if (theme) deck.theme = structuredClone(window.relaySlides.themes.find((entry) => entry.name === theme) ?? deck.theme);
      deck.slides = parsed.slice(0, 100).map((entry) => {
        const slide = window.relaySlides.newSlide(deck, 'blank');
        slide.elements = [];
        slide.background = entry.background;
        slide.notes = entry.notes;
        const ids = entry.elements.map((values) => { const item = makeElement(deck, values); slide.elements.push(item); return item.id; });
        // elements with data-step appear one by one: the first of a step on click, the rest together with it
        const steps = [...new Set(entry.animations.map((animation) => animation.step))].sort((a, b) => a - b);
        for (const step of steps) entry.animations.filter((animation) => animation.step === step).forEach((animation, index) => (slide.animations ??= []).push({ el: ids[animation.index], effect: 'fade', start: index === 0 ? 'click' : 'with', dur: 0.5, delay: 0 }));
        if (transition && transition !== 'none') slide.transition = transition;
        return slide;
      });
      doc.editor.setDeck(deck, 0);
      markChanged(doc);
      return { ok: true, doc: doc.title, id: doc.id, total_slides: deck.slides.length };
    },

    async office_open({ path }) {
      throw new Error('Opening happens in the main process: ' + path); // answered by ui-control.cjs (it reads the file, then calls open_bytes)
    },
    // Called by the main process with a file it has read: opens it as a tab.
    async open_bytes({ path, name, data }) {
      const existing = window.relayTabs.model.tabs.find((tab) => tab.kind === 'office' && tab.path === path);
      if (existing) {
        const existingDoc = await window.relayOffice.ensure(existing);
        lastTouchedDoc = existingDoc;
        await revealDoc(existingDoc);
        return { ok: true, doc: name, id: existing.docId };
      }
      const docId = crypto.randomUUID();
      const kind = /\.docx$/i.test(path) ? 'doc' : /\.pptx$/i.test(path) ? 'slide' : 'sheet';
      window.relayTabs.openOffice(kind, { docId, path, name, besideChat: true, turnId: activeOfficeTurnId });
      const tab = window.relayTabs.model.tabs.find((entry) => entry.docId === docId);
      const doc = await window.relayOffice.ensure(tab);
      if (doc?.error) throw new Error(doc.error);
      lastTouchedDoc = doc;
      return { ok: true, doc: name, id: docId, ...(kind === 'sheet' ? { sheets: doc.editor.workbook.getSheets().map((entry) => entry.getSheetName()) } : kind === 'doc' ? { blocks: doc.editor.blocks().length } : { slides: doc.editor.deck.slides.length }) };
    },

    // Called by the main process after it approved a path: writes the file.
    async save_to({ doc: reference, path }) {
      const { doc } = await documentFor(reference, null);
      const extension = { sheet: 'xlsx', doc: 'docx', slide: 'pptx' }[doc.kind];
      if (!String(path).toLowerCase().endsWith('.' + extension)) throw new Error('A ' + kindNames[doc.kind] + ' is saved as .' + extension + '.');
      const previous = doc.path;
      doc.path = path;
      let result = null;
      try { result = await window.relayOffice.save({ id: doc.id, quiet: true }); } finally { if (!result) doc.path = previous; }
      if (!result) throw new Error('The file could not be saved.');
      lastTouchedDoc = doc;
      return { ok: true, saved: result.path };
    },
  };

  window.relayOfficeApi = {
    async run(request) {
      officeCalls++;
      // Many small changes in one call (formatting block after block, say): one answer instead of one per change, so the
      // conversation the model re-reads at every step stays short.
      if (request?.action === 'doc_edit' && Array.isArray(request.ops) && request.ops.length) {
        const { ops, ...shared } = request;
        const results = [];
        let officeDoc;
        for (const item of ops.slice(0, 80)) {
          if (!item || typeof item !== 'object') continue;
          const one = await window.relayOfficeApi.run({ ...shared, ...item, _batched: results.length > 0 });
          if (one?.officeDoc) officeDoc = one.officeDoc;
          const { officeDoc: ignored, ok, ...rest } = one ?? {};
          results.push(one?.error ? { op: item.op, error: one.error } : { op: item.op, ...rest });
          if (one?.error) break;
        }
        return { ok: !results.some((entry) => entry.error), done: results.length, of: Math.min(ops.length, 80), results, ...(officeDoc && { officeDoc }) };
      }
      const run = operations[request?.action];
      if (!run || String(request?.action).startsWith('_')) return { error: 'Unknown office action.' };
      const prevTurnId = activeOfficeTurnId;
      const prevTouched = lastTouchedDoc;
      activeOfficeTurnId = typeof request?.turnId === 'string' && request.turnId ? request.turnId : null;
      lastTouchedDoc = null;
      try {
        // A version from before the AI's change, so that it can be taken back as a whole.
        const changing = /^(?:sheet_(?:write|format|edit|chart)|doc_(?:write|edit|page)|slide_(?:add|edit))$/.test(request.action) && request.op !== 'show';
        if (changing && !request._batched) { try { const { doc } = await documentFor(request.doc, { s: 'sheet', d: 'doc' }[request.action[0]] && !request.action.startsWith('slide') ? (request.action.startsWith('sheet') ? 'sheet' : 'doc') : 'slide'); await window.relayOffice.keepVersion?.(doc, 'AI', request.what ?? 'AI change'); } catch { /* the operation itself says what is wrong */ } }
        const out = await run(request);
        if (out && !out.error && lastTouchedDoc) {
          out.officeDoc = {
            id: lastTouchedDoc.id,
            kind: lastTouchedDoc.kind,
            title: lastTouchedDoc.title || 'Untitled',
            path: lastTouchedDoc.path ?? null,
          };
        }
        return out;
      } catch (error) {
        return { error: String(error?.message ?? error) };
      } finally {
        activeOfficeTurnId = prevTurnId;
        lastTouchedDoc = prevTouched;
      }
    },
  };
})();
