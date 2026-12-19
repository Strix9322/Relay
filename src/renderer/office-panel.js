// The office panel: spreadsheets (Univer Sheets) next to the conversation or on its own, like the browser and the whiteboard.
// Each document is a tab (kind "office"); the panel shows the one whose tab is on screen. Files are .xlsx, read and written
// through ExcelJS so that they look the same in Excel (see office-build/src/xlsx.js).
(() => {
  const byId = (id) => document.getElementById(id);
  const panel = byId('office-panel');
  const toggle = byId('toggle-office');
  if (!panel || !toggle) return;
  const host = byId('office-host');
  const titleInput = byId('office-title');
  const statusText = byId('office-status');
  const files = window.relayOfficeFiles;

  const docs = new Map(); // docId -> { id, kind, title, path, editor, container, dirty, ready }
  let currentId = null;
  // The sun/moon button's choice of light or dark pages is remembered. A light app theme keeps the documents light too,
  // without changing the saved choice.
  const savedOfficeTheme = () => { try { return localStorage.getItem('relay-office-theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } };
  const appIsLight = () => document.documentElement.hasAttribute('data-light');
  let officeTheme = appIsLight() ? 'light' : savedOfficeTheme();
  const syncThemeButton = (btn) => {
    if (!btn) return;
    const isLight = officeTheme === 'light';
    btn.title = isLight ? 'Switch to dark mode' : 'Switch to light mode';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', String(isLight));
    btn.innerHTML = `<i class="ph ph-${isLight ? 'moon' : 'sun'}" aria-hidden="true"></i>`;
  };
  const applyDocTheme = (doc) => {
    if (!doc?.container) return;
    const isLight = officeTheme === 'light';
    if (doc.kind === 'doc') {
      if (isLight) doc.container.removeAttribute('data-page-dark');
      else doc.container.setAttribute('data-page-dark', '');
    } else if (doc.kind === 'sheet') {
      try { doc.editor?.univerAPI?.toggleDarkMode?.(!isLight); } catch { /* univer not ready */ }
    }
    syncThemeButton(doc.container.querySelector('.office-theme-toggle'));
  };
  const setOfficeTheme = (next, remember = true) => {
    officeTheme = next === 'light' ? 'light' : 'dark';
    panel.dataset.officeTheme = officeTheme;
    document.body.dataset.officeTheme = officeTheme;
    try { if (remember) localStorage.setItem('relay-office-theme', officeTheme); } catch { /* ignore */ }
    for (const doc of docs.values()) applyDocTheme(doc);
  };
  const attachThemeToggle = (doc) => {
    if (!doc?.container) return;
    if (doc.container.querySelector('.office-theme-toggle')) { applyDocTheme(doc); return; }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = (doc.kind === 'doc' ? 'word-button' : 'xl-button') + ' office-theme-toggle';
    btn.addEventListener('click', () => setOfficeTheme(officeTheme === 'light' ? 'dark' : 'light'));
    syncThemeButton(btn);
    if (doc.kind === 'doc') {
      const saveBtn = doc.container.querySelector('.word-titlebar > button[title*="Save"]');
      if (saveBtn && saveBtn.parentElement) {
        const right = document.createElement('div');
        right.className = 'word-title-right';
        saveBtn.before(right);
        right.append(btn, saveBtn);
      }
    } else {
      const right = doc.container.querySelector('.xl-title-right');
      if (right) right.prepend(btn);
    }
    applyDocTheme(doc);
  };
  panel.dataset.officeTheme = officeTheme;
  document.body.dataset.officeTheme = officeTheme;
  window.addEventListener('relay:theme', () => setOfficeTheme(appIsLight() ? 'light' : savedOfficeTheme(), false));
  const say = (text, kind = 'info') => window.showToast?.(text, { key: 'office', kind, duration: 5000 });
  const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const pathKey = (file) => String(file ?? '').replaceAll('/', '\\').toLowerCase();
  const syncOfficeWatches = () => {
    const watched = [...docs.values()].map((doc) => doc.path).filter(Boolean);
    void files?.watch?.(watched).catch(() => {});
  };
  function flashLive(doc, label = 'Updated by AI') {
    if (!doc?.container) return;
    let badge = doc.container.querySelector(':scope > .office-live-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'office-live-badge';
      badge.setAttribute('aria-live', 'polite');
      const dot = document.createElement('span');
      dot.className = 'office-live-dot';
      const text = document.createElement('span');
      badge.append(dot, text);
      doc.container.append(badge);
    }
    badge.lastElementChild.textContent = label;
    badge.classList.add('show');
    doc.container.setAttribute('data-ai-live', '1');
    clearTimeout(doc.liveTimer);
    doc.liveTimer = setTimeout(() => {
      badge.classList.remove('show');
      doc.container.removeAttribute('data-ai-live');
    }, 2400);
  }

  // ----- The engine is loaded on the first document (it is large) -----
  let engineLoading = null;
  function loadEngine() {
    engineLoading ??= new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '../../vendor/office/office.css';
      document.head.append(link);
      const script = document.createElement('script');
      script.src = '../../vendor/office/office.js';
      script.onload = () => (window.relayUniver && window.relayWord ? resolve() : reject(new Error('The editor did not start.')));
      script.onerror = () => reject(new Error('The spreadsheet engine could not be loaded.'));
      document.head.append(script);
    });
    return engineLoading;
  }

  // ----- Unsaved work is kept on this computer until it is saved to a file -----
  const database = (() => {
    let opened;
    const open = () => opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('relay-office', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('docs');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const run = async (mode, work) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('docs', mode);
        const request = work(transaction.objectStore('docs'));
        transaction.oncomplete = () => resolve(request?.result);
        transaction.onerror = () => reject(transaction.error);
      });
    };
    return { put: (key, value) => run('readwrite', (store) => store.put(value, key)), get: (key) => run('readonly', (store) => store.get(key)), remove: (key) => run('readwrite', (store) => store.delete(key)) };
  })();

  const blankWorkbook = (title) => ({
    id: 'wb-' + crypto.randomUUID().slice(0, 8), name: title, appVersion: '1.0.0', locale: 'enUS', styles: {}, defaultStyle: { ff: 'Calibri', fs: 11 }, sheetOrder: ['sheet-1'],
    sheets: { 'sheet-1': { id: 'sheet-1', name: 'Sheet1', rowCount: 1000, columnCount: 100, defaultRowHeight: 20, defaultColumnWidth: 64, cellData: {}, showGridlines: 1 } },
  });
  // Comma or semicolon separated text as a workbook; numbers become numbers.
  function workbookFromCsv(text, title) {
    const clean = text.replace(/^\ufeff/, '');
    const firstLine = clean.slice(0, (clean.indexOf('\n') + 1 || clean.length + 1) - 1);
    const separator = [';', '\t', ','].map((char) => [char, firstLine.split(char).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [[]];
    let field = '', quoted = false;
    for (let at = 0; at < clean.length; at++) {
      const char = clean[at];
      if (quoted) { if (char === '"') { if (clean[at + 1] === '"') { field += '"'; at++; } else quoted = false; } else field += char; }
      else if (char === '"' && field === '') quoted = true;
      else if (char === separator) { rows.at(-1).push(field); field = ''; }
      else if (char === '\n') { rows.at(-1).push(field.replace(/\r$/, '')); field = ''; rows.push([]); }
      else field += char;
    }
    rows.at(-1).push(field);
    if (rows.at(-1).length === 1 && rows.at(-1)[0] === '') rows.pop();
    const book = blankWorkbook(title);
    const sheet = book.sheets['sheet-1'];
    rows.forEach((row, r) => row.forEach((value, c) => {
      if (value === '') return;
      const number = /^-?(?:0|[1-9]\d*)(?:[.]\d+)?$/.test(value) ? Number(value) : separator === ';' && /^-?(?:0|[1-9]\d*),\d+$/.test(value) ? Number(value.replace(',', '.')) : null;
      (sheet.cellData[r] ??= {})[c] = number !== null && String(value).length < 16 ? { v: number, t: 2 } : { v: value, t: 1 };
    }));
    sheet.rowCount = Math.max(1000, rows.length + 100);
    sheet.columnCount = Math.max(sheet.columnCount, ...rows.slice(0, 1000).map((row) => row.length + 10));
    return book;
  }
  const base64ToBytes = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  const bytesToBase64 = (buffer) => new Uint8Array(buffer).toBase64();

  // ----- A document -----
  function describeDoc(doc) {
    return { id: doc.id, kind: doc.kind, title: doc.title, path: doc.path ?? null, unsaved: doc.dirty };
  }
  const refreshStatus = () => {
    const doc = docs.get(currentId);
    statusText.textContent = !doc ? '' : doc.loading ? 'Loading…' : doc.error ? 'Could not open' : doc.dirty ? 'Unsaved changes' : doc.path ? 'Saved' : 'Not saved to a file yet';
    statusText.dataset.state = doc?.dirty ? 'dirty' : 'clean';
    byId('office-save').disabled = !doc || doc.loading || Boolean(doc.error);
    byId('office-save-as').disabled = byId('office-save').disabled;
    byId('office-share').disabled = byId('office-save').disabled;
    panel.dataset.kind = doc?.kind ?? '';
    const appIcon = byId('office-app-icon');
    if (appIcon) { appIcon.dataset.kind = doc?.kind ?? ''; appIcon.firstElementChild.className = 'ph ph-' + ({ sheet: 'table', doc: 'file-text', slide: 'presentation-chart' }[doc?.kind] ?? 'file'); }
    if (doc) document.dispatchEvent(new CustomEvent('relay:office-status', { detail: { id: doc.id, title: doc.title, status: statusText.textContent, dirty: doc.dirty } }));
  };

  async function startDoc(tab) {
    const doc = { id: tab.docId, kind: tab.docKind ?? 'sheet', title: tab.name || tab.title || 'Untitled', path: tab.path ?? null, dirty: false, loading: true, tabId: tab.id };
    docs.set(doc.id, doc);
    doc.container = document.createElement('div');
    doc.container.className = 'office-doc';
    doc.container.id = 'office-doc-' + doc.id;
    doc.container.hidden = true;
    host.append(doc.container);
    doc.ready = (async () => {
    try {
      await loadEngine();
      const saved = await database.get(doc.id).catch(() => null);
      const changed = () => { if (!doc.dirty) { doc.dirty = true; refreshStatus(); } scheduleKeep(doc); clearTimeout(doc.versionTimer); doc.versionTimer = setTimeout(() => void keepVersion(doc, 'You', 'your changes'), 2500); };
      doc.changed = changed;
      await loadVersions(doc);
      doc.container.hidden = currentId !== doc.id;
      if (doc.kind === 'doc') {
        let content = null;
        if (saved?.word) { content = saved.word; doc.dirty = Boolean(saved.dirty); doc.title = saved.title ?? doc.title; }
        else if (doc.path) {
          const file = await files.read(doc.path);
          content = await window.relayWord.fromDocx(base64ToBytes(file.data).buffer);
          doc.title = file.name;
        }
        doc.editor = window.relayWord.createWordEditor(doc.container, { ...(content ?? { doc: null, meta: { title: doc.title } }), docId: doc.id, title: doc.title });
        doc.editor.onChange(changed);
      } else if (doc.kind === 'slide') {
        let deck = null;
        if (saved?.deck) { deck = saved.deck; doc.dirty = Boolean(saved.dirty); doc.title = saved.title ?? doc.title; }
        else if (doc.path) {
          const file = await files.read(doc.path);
          deck = await window.relaySlides.fromPptx(base64ToBytes(file.data).buffer);
          doc.title = file.name;
        }
        doc.editor = window.relaySlides.createSlideEditor(doc.container, { docId: doc.id, title: doc.title, deck });
        doc.editor.onChange(changed);
      } else {
        let data = null;
        if (saved?.workbook) { data = saved.workbook; doc.dirty = Boolean(saved.dirty); doc.title = saved.title ?? doc.title; }
        else if (doc.path) {
          const file = await files.read(doc.path);
          data = /\.csv$/i.test(doc.path) ? workbookFromCsv(new TextDecoder().decode(base64ToBytes(file.data)), file.name.replace(/\.csv$/i, '')) : await window.relayXlsx.fromXlsx(base64ToBytes(file.data).buffer, file.name);
          doc.title = file.name;
        }
        data ??= blankWorkbook(doc.title);
        doc.editor = window.relayUniver.createSheetEditor(doc.container, data, { docId: doc.id, title: doc.title });
        doc.editor.onChange(changed);
      }
      window.relayOfficeAi?.attach(doc);
      attachThemeToggle(doc);
      if (doc.path && !saved) void keepVersion(doc, 'You', 'opening the file', { every: 0 });
    } catch (error) {
      doc.error = errorText(error);
      doc.container.textContent = doc.error;
      doc.container.className = 'office-doc office-doc-error';
    }
    doc.loading = false;
    refreshStatus();
    syncOfficeWatches();
    return doc;
    })();
    return doc.ready;
  }

  const keepTimers = new Map();
  function scheduleKeep(doc) {
    clearTimeout(keepTimers.get(doc.id));
    keepTimers.set(doc.id, setTimeout(() => keep(doc), 1500));
  }
  // ----- versions: from before each AI change and now and then while the user works -----
  const versionLimit = 60, versionBytes = 80 * 1024 * 1024;
  const snapshotOf = (doc) => JSON.stringify(doc.kind === 'slide' ? doc.editor.getDeck() : doc.kind === 'doc' ? doc.editor.getDocument() : doc.editor.workbook.save());
  async function loadVersions(doc) { if (!doc.versions) { doc.versions = []; const kept = await database.get('versions:' + doc.id).catch(() => null); doc.versions = Array.isArray(kept) ? kept : []; } return doc.versions; }
  async function keepVersion(doc, by, what, { every = by === 'AI' ? 20000 : 300000 } = {}) {
    if (!doc?.editor) return;
    const list = await loadVersions(doc);
    const last = list.findLast((entry) => entry.by === by);
    if (last && Date.now() - last.at < every) return;
    const data = snapshotOf(doc);
    if (list.at(-1)?.data === data) return;
    list.push({ n: (list.at(-1)?.n ?? 0) + 1, at: Date.now(), by, what, data });
    let size = list.reduce((sum, entry) => sum + entry.data.length, 0);
    while (list.length > 1 && (list.length > versionLimit || size > versionBytes)) size -= list.shift().data.length;
    void database.put('versions:' + doc.id, list).catch(() => {});
    document.dispatchEvent(new CustomEvent('relay:office-versions', { detail: { id: doc.id } }));
  }
  async function restoreVersion(doc, n) {
    const wanted = (await loadVersions(doc)).find((entry) => entry.n === n);
    if (!wanted) throw new Error('This version is no longer kept.');
    await keepVersion(doc, 'You', 'restoring an earlier version', { every: 0 });
    await rebuild(doc, JSON.parse(wanted.data));
    doc.dirty = true;
    refreshStatus();
    scheduleKeep(doc);
  }
  // The editor again, with other content.
  async function rebuild(doc, data) {
    try { doc.editor.dispose?.(); } catch { /* already gone */ }
    doc.container.replaceChildren();
    doc.container.className = 'office-doc';
    if (doc.kind === 'doc') doc.editor = window.relayWord.createWordEditor(doc.container, { ...data, docId: doc.id, title: doc.title });
    else if (doc.kind === 'slide') doc.editor = window.relaySlides.createSlideEditor(doc.container, { docId: doc.id, title: doc.title, deck: data });
    else doc.editor = window.relayUniver.createSheetEditor(doc.container, { ...data, id: 'wb-' + crypto.randomUUID().slice(0, 8) }, { docId: doc.id, title: doc.title });
    doc.editor.onChange(doc.changed);
    window.relayOfficeAi?.attach(doc);
    attachThemeToggle(doc);
    window.dispatchEvent(new Event('resize'));
  }
  async function keep(doc) {
    if (!doc.editor) return;
    try { await database.put(doc.id, doc.kind === 'slide' ? { deck: doc.editor.getDeck(), dirty: doc.dirty, title: doc.title } : doc.kind === 'doc' ? { word: doc.editor.getDocument(), dirty: doc.dirty, title: doc.title } : { workbook: doc.editor.workbook.save(), dirty: doc.dirty, title: doc.title }); } catch { /* storage full: the file save still works */ }
  }

  // The tab on screen: show its document.
  async function show(tab) {
    if (!tab.docId) return;
    currentId = tab.docId;
    let doc = docs.get(tab.docId);
    for (const other of docs.values()) other.container.hidden = other.id !== tab.docId;
    if (!doc) doc = await startDoc(tab);
    else await doc.ready;
    doc.container.hidden = currentId !== doc.id;
    if (document.activeElement !== titleInput) titleInput.value = doc.title;
    refreshStatus();
    window.dispatchEvent(new Event('resize'));
  }

  // ----- Save, save as, export -----
  // The start of each saved document, for the cards in Attachments > Documents.
  function previewOf(doc) {
    try {
      if (doc.kind === 'doc') return (doc.editor.editor?.getText?.({ blockSeparator: '\n' }) ?? '').slice(0, 700);
      if (doc.kind === 'slide') return (doc.editor.getDeck().slides[0]?.elements ?? []).filter((item) => item.type === 'text').map((item) => (item.text ?? []).map((line) => (line.runs ?? []).map((run) => run.text).join('')).join('\n')).join('\n').slice(0, 400);
      const sheet = Object.values(doc.editor.workbook.save().sheets ?? {})[0]?.cellData ?? {};
      return Array.from({ length: 8 }, (_, r) => Array.from({ length: 5 }, (_, c) => sheet[r]?.[c]?.v ?? '').join('\t')).join('\n').trim().slice(0, 500);
    } catch { return ''; }
  }
  function rememberRecent(doc) {
    try {
      const list = JSON.parse(localStorage.getItem('relay-office-recent') || '[]').filter((entry) => entry.path !== doc.path);
      list.unshift({ path: doc.path, name: doc.title, kind: doc.kind, at: Date.now(), preview: previewOf(doc) });
      localStorage.setItem('relay-office-recent', JSON.stringify(list.slice(0, 80)));
    } catch { /* not remembered */ }
  }
  async function save({ saveAs = false, id = currentId, quiet = false, auto = false } = {}) {
    const doc = docs.get(id);
    if (!doc?.editor) return null;
    if (id === currentId && !auto) statusText.textContent = 'Saving…';
    try {
      const extension = { doc: 'docx', slide: 'pptx' }[doc.kind] ?? 'xlsx';
      // A .csv opened here is saved as an Excel file next to it: it can hold formats, formulas and several sheets.
      const target = doc.path && doc.path.toLowerCase().endsWith('.' + extension) ? doc.path : null;
      const buffer = doc.kind === 'doc' ? await doc.editor.toDocx() : doc.kind === 'slide' ? await doc.editor.toPptx() : await window.relayXlsx.toXlsx(doc.editor.workbook.save());
      const result = await files.save({ path: target, title: doc.title, extension, data: bytesToBase64(buffer), saveAs, auto });
      if (!result) { refreshStatus(); return null; }
      doc.path = result.path;
      doc.title = result.name;
      doc.dirty = false;
      if (id === currentId && document.activeElement !== titleInput) titleInput.value = doc.title;
      window.relayTabs?.documentSaved?.(doc.id, { path: doc.path, name: doc.title });
      rememberRecent(doc);
      await keep(doc);
      refreshStatus();
      syncOfficeWatches();
      return result;
    } catch (error) {
      if (!quiet) say('Could not save: ' + errorText(error), 'error');
      refreshStatus();
      if (quiet) throw error;
      return null;
    }
  }
  byId('office-save').addEventListener('click', () => void save());
  byId('office-save-as').addEventListener('click', () => void save({ saveAs: true }));
  byId('office-share').addEventListener('click', () => void save({ saveAs: true }));
  titleInput.addEventListener('change', () => {
    const doc = docs.get(currentId);
    const title = titleInput.value.trim();
    if (!doc || !title) { if (doc) titleInput.value = doc.title; return; }
    doc.title = title;
    window.relayTabs?.documentRenamed?.(doc.id, title);
    scheduleKeep(doc);
  });
  titleInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') titleInput.blur(); });
  // The spreadsheet's formula bar is a one-line field: the wheel does not scroll its text away.
  document.addEventListener('wheel', (event) => { if (event.target instanceof Element && event.target.closest('[data-u-comp="formula-editor"]')) { event.stopPropagation(); event.preventDefault(); } }, { capture: true, passive: false });
  document.addEventListener('keydown', (event) => {
    if (!event.ctrlKey || event.altKey || event.key.toLowerCase() !== 's' || panel.hidden || !panel.contains(document.activeElement)) return;
    event.preventDefault();
    void save({ saveAs: event.shiftKey });
  });

  // ----- The panel itself: opens and closes like the other side panels -----
  const active = () => toggle.getAttribute('aria-expanded') === 'true';
  function setOffice(on) {
    if (on === active()) return;
    toggle.setAttribute('aria-expanded', String(on));
    if (on) {
      applyWidth(); // another panel may have been resized meanwhile
      let swap = false;
      if (window.relayKeepPanels !== true) {
        if (document.body.dataset.board === 'on' && window.hideBoardNow) { window.hideBoardNow(); swap = true; }
        if (window.hideVmNow?.()) swap = true;
        if (window.hideViewerNow?.()) swap = true;
        const browser = byId('browser-panel');
        if (browser && !browser.hidden && window.hideBrowserNow) { window.hideBrowserNow(); swap = true; }
      }
      void window.slidePanel(panel, true, { fade: swap, after: () => window.dispatchEvent(new Event('resize')) });
      document.body.dataset.office = 'on';
    } else {
      document.body.dataset.office = 'off';
      void window.slidePanel(panel, false);
    }
  }
  // Hides the office panel immediately (no slide), for when another side panel takes its place.
  window.hideOfficeNow = () => {
    if (!active() && panel.hidden) return false;
    panel._slide?.cancel();
    panel.classList.remove('sliding');
    panel.style.removeProperty('--slide-w');
    panel.hidden = true;
    document.body.dataset.office = 'off';
    toggle.setAttribute('aria-expanded', 'false');
    return true;
  };
  toggle.addEventListener('click', () => setOffice(!active()));
  byId('office-close').addEventListener('click', () => setOffice(false));

  // Width: like the other side panels.
  function applyWidth() {
    const total = document.querySelector('.workspace').clientWidth;
    const wanted = window.relayPanelWidth?.get() ?? Math.round(total * 0.56);
    panel.style.setProperty('--office-width', Math.min(Math.max(wanted, 420), Math.max(420, total - 400)) + 'px');
  }
  new ResizeObserver(applyWidth).observe(document.querySelector('.workspace'));
  applyWidth();
  // The edge between the chat and the document is dragged like that of the other side panels.
  const splitter = document.createElement('div');
  splitter.className = 'splitter office-splitter';
  splitter.tabIndex = 0;
  splitter.setAttribute('role', 'separator');
  splitter.setAttribute('aria-label', 'Resize document panel');
  splitter.setAttribute('aria-orientation', 'vertical');
  panel.prepend(splitter);
  const setWidth = (value) => { window.relayPanelWidth?.set(Math.max(420, value)); applyWidth(); };
  splitter.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    splitter.setPointerCapture(event.pointerId);
    splitter.dataset.dragging = '';
    event.preventDefault();
  });
  splitter.addEventListener('pointermove', (event) => {
    if (splitter.hasPointerCapture(event.pointerId)) setWidth(document.querySelector('.workspace').getBoundingClientRect().right - event.clientX);
  });
  splitter.addEventListener('lostpointercapture', () => { delete splitter.dataset.dragging; window.dispatchEvent(new Event('resize')); });
  splitter.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
    if (!step) return;
    event.preventDefault();
    setWidth(panel.getBoundingClientRect().width + step);
  });

  // ----- Opening files and new documents (the tab bar asks for these) -----
  async function chooseFile(kind) {
    try { return await files.open(kind); } catch (error) { say(errorText(error), 'error'); return null; }
  }
  window.relayOffice = {
    show, save, chooseFile, active,
    getTheme: () => officeTheme, setTheme: setOfficeTheme,
    rename(id, title) { const doc = docs.get(id); const clean = String(title ?? '').trim(); if (!doc || !clean) return; doc.title = clean; if (currentId === id) titleInput.value = clean; window.relayTabs?.documentRenamed?.(id, clean); scheduleKeep(doc); refreshStatus(); },
    // The AI changed the document: it is unsaved now.
    versions: (doc) => (doc.versions ?? []).map(({ data, ...entry }) => entry), keepVersion, restoreVersion, flashLive,
    touched(doc) { doc.dirty = true; refreshStatus(); scheduleKeep(doc); },
    // A document that is not on screen (a background tab) is loaded too, so the AI can use it.
    ensure: async (tab) => { const known = docs.get(tab.docId); return known ? (await known.ready, known) : startDoc(tab); },
    current: () => (docs.get(currentId) ? describeDoc(docs.get(currentId)) : null),
    list: () => [...docs.values()].map(describeDoc),
    doc: (id) => docs.get(id) ?? null,
    forget(id) {
      const doc = docs.get(id);
      if (!doc) return;
      try { doc.editor?.dispose?.(); } catch { /* already gone */ }
      doc.container.remove();
      docs.delete(id);
      clearTimeout(doc.versionTimer);
      clearTimeout(doc.liveTimer);
      void database.remove('versions:' + id).catch(() => {});
      void database.remove('chat:' + id).catch(() => {});
      void database.remove(id).catch(() => {});
      window.relayOfficeAi?.forget?.(id);
      if (currentId === id) currentId = null;
      syncOfficeWatches();
    },
  };
  files?.onFileChanged?.(async (changedPath) => {
    const key = pathKey(changedPath);
    const matches = [...docs.values()].filter((doc) => doc.path && pathKey(doc.path) === key);
    for (const doc of matches) {
      if (!doc.editor || doc.loading || doc.reloading) continue;
      if (doc.dirty) {
        say('Changed on disk: ' + doc.title + '. Your unsaved edits are still in the editor.', 'info');
        continue;
      }
      doc.reloading = true;
      try {
        const scrollTop = doc.editor.stage?.scrollTop;
        const file = await files.read(doc.path);
        const bytes = base64ToBytes(file.data);
        const fresh = doc.kind === 'doc'
          ? await window.relayWord.fromDocx(bytes.buffer)
          : doc.kind === 'slide'
            ? await window.relaySlides.fromPptx(bytes.buffer)
            : /\.csv$/i.test(doc.path)
              ? workbookFromCsv(new TextDecoder().decode(bytes), file.name.replace(/\.csv$/i, ''))
              : await window.relayXlsx.fromXlsx(bytes.buffer, file.name);
        await rebuild(doc, fresh);
        if (doc.editor.stage && Number.isFinite(scrollTop)) doc.editor.stage.scrollTop = scrollTop;
        doc.dirty = false;
        refreshStatus();
        flashLive(doc, 'Updated from disk');
      } catch { /* file mid-write or locked; next event or open will catch it */ }
      finally { doc.reloading = false; }
    }
  });
  window.addEventListener('pagehide', () => { for (const doc of docs.values()) if (doc.dirty) void keep(doc); });
  setInterval(() => {
    for (const doc of docs.values()) {
      if (!doc.dirty) continue;
      void keep(doc);
      if (doc.editor && !doc.autosaving) { doc.autosaving = true; save({ id: doc.id, quiet: true, auto: true }).catch(() => {}).finally(() => { doc.autosaving = false; }); }
    }
  }, 8000);
})();
