const { WebContentsView, BrowserWindow, screen, Menu, clipboard, app, shell, dialog, session: electronSession } = require('electron');
const path = require('node:path');
const { createDownloads, safeFileName } = require('./browser-downloads.cjs');
const { createCookieImport } = require('./cookie-import.cjs');
const { createDiagnostics, inspectPage } = require('./browser-inspect.cjs');
const { createPageStateStore, normalizeStateUrl, sanitizeState, buildCaptureScript, buildRestoreScript } = require('./browser-page-state.cjs');
const { createBrowserExtensions } = require('./browser-extensions.cjs');
const { actorLogo } = require('./actor-logo.cjs');

// Signed-in sessions (imported or made in the panel) are kept between launches.
const browserPartition = 'persist:relay-browser';

// Which cookie jar the pages use. "default" is the usual one (kept between launches); "profile:<name>" is a separate kept one;
// "private:<id>" lives in memory only and is wiped when the browser tab leaves it.
function partitionFor(profile) {
  const key = String(profile ?? 'default');
  if (/^private:[a-z0-9-]{1,40}$/.test(key)) return 'relay-' + key.replace(':', '-');
  const named = /^profile:([a-z0-9-]{1,40})$/.exec(key);
  return named ? 'persist:relay-profile-' + named[1] : browserPartition;
}
const { browserUrl, isPrivateUrl, isNetworkUrl, isLocalUrl } = require('./browser-address.cjs');
const { createPrompts } = require('./browser-prompts.cjs');
const { setTimeout: delay } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { createLocalFiles } = require('./local-files.cjs');

const agentMethods = ['setActor', 'open', 'prepare', 'read', 'follow', 'back', 'search', 'activePage', 'messageTarget', 'sendMessage', 'buttonTarget', 'clickButton', 'fieldTarget', 'typeField', 'privateActive', 'screenshot', 'clickAt', 'typeText', 'pressKey', 'scroll', 'hover', 'drag', 'forward', 'reload', 'tabAction', 'waitFor', 'findText', 'runScript', 'inspect', 'extensions'];

function attachBrowser(window, pagePath) {
  const contents = window.webContents;
  const pageUrl = pathToFileURL(pagePath).href;
  let bounds = null;
  let devtoolsBounds = null;
  let panelOpen = false;
  let openingSize = null; // the size of the page area while the panel is still sliding in
  const configuredSessions = new WeakSet();
  const diagnostics = createDiagnostics();
  const prompts = createPrompts(window);
  // Files a page downloads go to the Downloads folder and appear in the panel's Downloads menu.
  const downloads = createDownloads({ folder: () => app.getPath('downloads'), shell, send: (list) => { if (!contents.isDestroyed()) contents.send('browser:downloads', list); } });
  const sessions = new Map();
  let visibleSessionId = 'default';
  // Hidden browser views live inside an unshown, non-focusable window so autofocus, scripts, and AI
  // input in background tabs can never steal OS/keyboard focus from the active Relay tab.
  let parkHost = null;
  const viewHost = new WeakMap();
  let aiActionDepth = 0;
  let aiSavedAppFocus = false;
  function getParkHost() {
    if (window.isDestroyed()) return null;
    if (parkHost && !parkHost.isDestroyed()) return parkHost;
    parkHost = new BrowserWindow({
      width: Math.max(320, bounds?.width || 1050),
      height: Math.max(240, bounds?.height || 720),
      show: false,
      focusable: false,
      skipTaskbar: true,
    });
    parkHost.on('closed', () => { parkHost = null; });
    return parkHost;
  }
  function attachViewTo(item, targetWindow, nextBounds) {
    const prev = viewHost.get(item);
    if (prev && prev !== targetWindow && !prev.isDestroyed()) {
      try { prev.contentView.removeChildView(item); } catch { /* already removed */ }
    }
    if (prev !== targetWindow && targetWindow && !targetWindow.isDestroyed()) {
      targetWindow.contentView.addChildView(item);
      viewHost.set(item, targetWindow);
    }
    if (nextBounds) item.setBounds(nextBounds);
  }
  function detachView(item) {
    const prev = viewHost.get(item) ?? window;
    viewHost.delete(item);
    if (prev && !prev.isDestroyed()) {
      try { prev.contentView.removeChildView(item); } catch { /* already removed */ }
    }
  }
  function parkView(item) {
    if (!item || item.webContents.isDestroyed()) return;
    const host = getParkHost();
    if (!host) return;
    attachViewTo(item, host, { x: 0, y: 0, width: Math.max(320, bounds?.width || 1050), height: Math.max(240, bounds?.height || 720) });
    item.setVisible(true);
  }
  const pageState = createPageStateStore(path.join(app.getPath('userData'), 'browser-page-state.json'));
  const captureCode = buildCaptureScript();
  const restoringUntil = new WeakMap();
  const activeElectronSessions = new Set();
  const extensions = createBrowserExtensions({
    filePath: path.join(app.getPath('userData'), 'browser-extensions.json'),
    send: (list) => { if (!contents.isDestroyed()) contents.send('browser:extensions', list); },
  });
  async function syncExtensionsEverywhere() {
    await Promise.all([...activeElectronSessions].map((ses) => extensions.syncSession(ses).catch(() => {})));
    const jobs = [];
    for (const entry of sessions.values()) jobs.push(entry.applyExtensions?.());
    await Promise.all(jobs);
  }
  async function runExtensionAction(req = {}, { fromAi = false } = {}) {
    const action = String(req?.action ?? 'list');
    if (action === 'list') return { extensions: extensions.list(), darkMode: extensions.isDarkMode() };
    let res;
    if (action === 'create') {
      res = extensions.create({ ...req, author: fromAi ? 'ai' : (req.author || 'user') });
    } else if (action === 'update') {
      res = extensions.update(req);
    } else if (action === 'toggle') {
      res = extensions.toggle(req.id, req.enabled);
    } else if (action === 'remove') {
      res = extensions.remove(req.id);
    } else if (action === 'load_unpacked') {
      let folder = typeof req.path === 'string' ? req.path.trim() : '';
      if (!folder && req.pick === true && !fromAi) {
        const picked = await dialog.showOpenDialog(window, {
          title: 'Load unpacked Chrome extension (select folder with manifest.json)',
          properties: ['openDirectory'],
        });
        if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true, extensions: extensions.list() };
        folder = picked.filePaths[0];
      }
      res = extensions.registerUnpacked(folder);
    } else {
      return { error: 'Unknown extension action. Use list, create, update, toggle, remove or load_unpacked.' };
    }
    if (!res?.error) await syncExtensionsEverywhere();
    return { ...res, extensions: extensions.list(), darkMode: extensions.isDarkMode() };
  }

  function createSession(sessionId) {
  let view;
  let links = [];
  let controls;
  const devtools = new Map();
  let nextTabId = 1;
  let activeTab = 1;
  const tabs = new Map([[activeTab, null]]);
  // Tabs restored for a chat: their address is known but the page is only loaded once the panel is open and the tab is shown.
  const pending = new Map();
  let partition = browserPartition;
  // A private tab is a page tab of this browser whose cookies, cache and history live in memory only: the tabs share one jar that is
  // wiped when the last of them closes. They are never saved with a chat, and the AI's browser tools refuse to use them.
  const privateTabs = new Set();
  const privateContents = new WeakSet();
  const lastKnownPage = new WeakMap();
  let privatePartition = null;
  const privateJar = () => (privatePartition ??= 'relay-private-' + randomUUID().slice(0, 12));
  function wipePrivate() {
    if (!privatePartition) return;
    const jar = electronSession.fromPartition(privatePartition);
    privatePartition = null;
    void jar.clearStorageData().catch(() => {});
    void jar.clearCache().catch(() => {});
  }

  let lastViewKey = '';
  function syncView() {
    const shown = sessionId === visibleSessionId;
    for (const [page, entry] of devtools) {
      if (entry.floating) continue;
      const rect = shown && view?.webContents === page && bounds && devtoolsBounds;
      const dtKey = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : 'hidden';
      if (entry._lastKey !== dtKey) {
        entry._lastKey = dtKey;
        if (rect) entry.view.setBounds(rect);
        entry.view.setVisible(Boolean(rect));
      }
    }
    if (!view) { lastViewKey = ''; return; }
    const showMain = Boolean(shown && bounds && browserUrl(view.webContents.getURL()));
    // Chromium does not draw a page of a hidden window. A page that is about to be shown (the panel slides in, or the address has
    // not answered yet) therefore waits in the bottom right corner of this window at its final size, one pixel of it inside (Chromium also skips a page that is
    // completely outside), so its first picture is ready in time.
    const stage = shown && panelOpen ? openingSize ?? bounds : null;
    const staged = !showMain && Boolean(stage);
    const corner = staged ? window.getContentSize().map((side) => side - 1) : null;
    const key = showMain ? `${view.webContents.id}|${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
      : staged ? `${view.webContents.id}|staged|${corner},${stage.width},${stage.height}` : `${view.webContents.id}|hidden`;
    if (key === lastViewKey) return;
    lastViewKey = key;
    if (showMain) {
      attachViewTo(view, window, bounds);
      view.setVisible(true);
    } else if (staged) {
      attachViewTo(view, window, { x: corner[0], y: corner[1], width: stage.width, height: stage.height });
      view.setVisible(true);
    } else {
      parkView(view);
    }
  }

  const AUDIBLE_HOLD_MS = 2500;
  const audibleHold = new Map();
  function clearAudibleHold(id) {
    const entry = audibleHold.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    audibleHold.delete(id);
  }
  function isTabAudible(id, item) {
    if (!item || item.webContents.isDestroyed() || item.webContents.isAudioMuted()) {
      clearAudibleHold(id);
      return false;
    }
    if (item.webContents.isCurrentlyAudible()) {
      const prev = audibleHold.get(id);
      if (prev?.timer) clearTimeout(prev.timer);
      audibleHold.set(id, { active: true, timer: null });
      return true;
    }
    const entry = audibleHold.get(id);
    if (!entry) return false;
    if (entry.active) {
      entry.active = false;
      entry.timer = setTimeout(() => {
        audibleHold.delete(id);
        emitSessionAudio();
        state();
      }, AUDIBLE_HOLD_MS);
    }
    return true;
  }

  let lastAudioKey = '';
  function emitSessionAudio(force = false) {
    let audible = false;
    let mutedAny = false;
    for (const [id, item] of tabs) {
      if (!item || item.webContents.isDestroyed()) continue;
      if (item.webContents.isAudioMuted()) mutedAny = true;
      else if (isTabAudible(id, item)) audible = true;
    }
    const muted = !audible && mutedAny;
    const key = `${audible ? 1 : 0}|${muted ? 1 : 0}`;
    if (!force && key === lastAudioKey) return;
    lastAudioKey = key;
    if (!contents.isDestroyed()) contents.send('browser:session-audio', { sessionId, audible, muted });
  }
  function toggleSound() {
    const playing = [];
    const silenced = [];
    for (const [id, item] of tabs) {
      if (!item || item.webContents.isDestroyed()) continue;
      if (item.webContents.isAudioMuted()) silenced.push(id);
      else if (isTabAudible(id, item)) playing.push(id);
    }
    const targets = playing.length ? playing : silenced;
    for (const id of targets) {
      const item = tabs.get(id);
      if (item && !item.webContents.isDestroyed()) item.webContents.setAudioMuted(playing.length > 0);
    }
    state();
    emitSessionAudio(true);
  }
  function state() {
    const page = view?.webContents;
    for (const id of [...audibleHold.keys()]) {
      if (!tabs.has(id)) clearAudibleHold(id);
    }
    emitSessionAudio();
    if (sessionId !== visibleSessionId || contents.isDestroyed()) return;
    syncView();
    contents.send('browser:state', {
      sessionId,
      url: browserUrl(page?.getURL()) ?? pending.get(activeTab)?.url ?? '',
      back: page?.navigationHistory.canGoBack(),
      forward: page?.navigationHistory.canGoForward(),
      loading: page?.isLoading(),
      devtools: devtools.has(page) ? (devtools.get(page).floating ? 'detached' : 'docked') : 'closed',
      activeTab,
      tabs: [...tabs].map(([id, item]) => {
        const live = item && browserUrl(item.webContents.getURL());
        return {
          id, private: privateTabs.has(id), muted: Boolean(item && !item.webContents.isDestroyed() && item.webContents.isAudioMuted()), audible: isTabAudible(id, item), url: live || pending.get(id)?.url || '',
          title: live ? item.webContents.getTitle() || 'Loading…' : pending.get(id) ? pending.get(id).title || pending.get(id).url : 'New tab',
        };
      }),
    });
  }

  function browserPage() {
    if (view) return view.webContents;
    view = new WebContentsView({ webPreferences: {
      partition: privateTabs.has(activeTab) ? privateJar() : partition, sandbox: true, contextIsolation: true, nodeIntegration: false,
    } });
    const host = getParkHost();
    if (host) {
      attachViewTo(view, host, { x: 0, y: 0, width: Math.max(320, bounds?.width || 1050), height: Math.max(240, bounds?.height || 720) });
      view.setVisible(true);
    } else {
      view.setVisible(false);
      if (!bounds) view.setBounds({ x: 0, y: 0, width: 1050, height: 720 });
      window.contentView.addChildView(view);
      viewHost.set(view, window);
    }
    tabs.set(activeTab, view);
    const page = view.webContents;
    page.on('focus', () => {
      if (aiActionDepth > 0 && aiSavedAppFocus && !contents.isDestroyed() && !window.isDestroyed() && window.isFocused()) {
        contents.focus();
      }
    });
    if (privateTabs.has(activeTab)) privateContents.add(page);
    diagnostics.watchPage(page);
    prompts.watch(page);
    page.setWindowOpenHandler(({ url, disposition, postBody }) => {
      const target = browserUrl(url);
      if (target && !postBody && panelOpen && view?.webContents === page
          && ['foreground-tab', 'background-tab'].includes(disposition)) {
        const sourceTab = activeTab;
        setImmediate(async () => {
          if (contents.isDestroyed() || !panelOpen || activeTab !== sourceTab || view?.webContents !== page) return;
          try {
            newTab();
            const loading = open(target);
            if (disposition === 'background-tab') selectTab(sourceTab);
            await loading;
          } catch (error) {
            if (!contents.isDestroyed()) contents.send('browser:state', { error: error.message });
          }
        });
      }
      return { action: 'deny' };
    });
    if (!configuredSessions.has(page.session)) {
      configuredSessions.add(page.session);
      activeElectronSessions.add(page.session);
      void extensions.syncSession(page.session);
      diagnostics.watchSession(page.session);
      // Pages get no permissions, except pointer lock: games (a mouse-look camera) need it, it needs a click on the page to start,
      // and Esc always gives the mouse back. Everything else (camera, location, notifications...) stays refused.
      page.session.setPermissionRequestHandler((_page, permission, callback) => callback(permission === 'pointerLock'));
      page.session.setPermissionCheckHandler((_page, permission) => permission === 'pointerLock');
      page.session.on('will-download', (event, item, source) => {
        if (privateContents.has(source)) { event.preventDefault(); return; } // a private tab leaves no files behind
        let protocol = '';
        try { protocol = new URL(item.getURL()).protocol; } catch { /* no address */ }
        if (!['http:', 'https:', 'blob:'].includes(protocol)) { event.preventDefault(); return; }
        // A failed download can be tried again from the Downloads menu, in the same browser session (http and https only).
        const address = item.getURL();
        downloads.add(item, protocol === 'blob:' ? null : () => page.session.downloadURL(address));
      });
      page.session.webRequest.onBeforeRequest((details, callback) => {
        // The developer tools (opened by the user) load their own devtools:// pages in this session.
        // The built-in PDF viewer loads its own pages (chrome-extension:// and chrome-untrusted://) next to the document.
        const devtools = details.url.startsWith('devtools://') || details.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/') || details.url.startsWith('chrome-untrusted://pdf/');
        // A public page may not put a device of the local network in a frame.
        const intrusion = details.resourceType === 'subFrame' && isPrivateUrl(details.url) && !isPrivateUrl(details.frame?.top?.url ?? '');
        callback({ cancel: ['mainFrame', 'subFrame'].includes(details.resourceType) && !devtools && (!browserUrl(details.url) || intrusion) });
      });
    }
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading']) {
      page.on(event, () => {
        const liveUrl = browserUrl(page.getURL());
        if (liveUrl) lastKnownPage.set(page, { url: liveUrl, title: page.getTitle() || liveUrl });
        if (view?.webContents === page) {
          links = [];
          controls = undefined;
        }
        state();
      });
    }
    page.on('dom-ready', () => { void extensions.applyToPage(page, { reset: true }); });
    page.on('did-finish-load', () => { if (extensions.isDarkMode()) void extensions.applyToPage(page, { forceScripts: true }); });
    page.on('did-navigate-in-page', () => { void extensions.applyToPage(page); });
    page.on('did-stop-loading', state);
    page.on('will-navigate', () => {
      const ownerId = [...tabs.entries()].find(([, item]) => item?.webContents === page)?.[0];
      if (ownerId !== undefined) void captureTab(ownerId);
    });
    page.on('audio-state-changed', state);
    page.on('page-title-updated', state);
    page.on('found-in-page', (_event, result) => {
      if (view?.webContents === page && !contents.isDestroyed()) contents.send('browser:found', { active: result.activeMatchOrdinal, total: result.matches });
    });
    page.on('context-menu', (_event, params) => showPageMenu(page, params));
    // F12 and Ctrl+Shift+I open the developer tools of the page, like in any browser.
    page.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      // Moving between Relay's tabs works while the page has the keyboard too.
      if (input.control && !input.meta) {
        const delta = input.key === 'Tab' && !input.alt ? (input.shift ? -1 : 1)
          : !input.shift && !input.alt && (input.key === 'PageDown' || input.key === 'PageUp') ? (input.key === 'PageDown' ? 1 : -1)
          : input.alt && !input.shift && (input.key === 'ArrowRight' || input.key === 'ArrowLeft') ? (input.key === 'ArrowRight' ? 1 : -1) : 0;
        if (delta && !contents.isDestroyed()) { event.preventDefault(); contents.send('app:tab-step', delta); return; }
      }
      if (input.key === 'F12' || ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i')) {
        event.preventDefault();
        toggleDevTools(page);
      }
    });
    page.on('render-process-gone', () => {
      const ownerId = [...tabs.entries()].find(([, item]) => item?.webContents === page)?.[0];
      const saved = lastKnownPage.get(page);
      if (ownerId !== undefined && saved?.url && !pending.has(ownerId)) {
        pending.set(ownerId, { url: saved.url, title: String(saved.title || saved.url).slice(0, 120) });
      }
      if (view?.webContents !== page) return;
      links = [];
      if (!contents.isDestroyed()) contents.send('browser:state', { error: 'The browser page stopped. Open the address again.' });
    });
    return page;
  }

  // Right-click menu of the page: copy things, or send them to the chat composer.
  const sendToChat = (payload) => { if (!contents.isDestroyed()) contents.send('browser:contextAction', payload); };
  async function sendImageToChat(page, source) {
    try {
      let type;
      let bytes;
      if (/^https?:/i.test(source)) {
        const response = await page.session.fetch(source, { credentials: 'include' });
        type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!response.ok) throw new Error('The image could not be downloaded.');
        bytes = Buffer.from(await response.arrayBuffer());
      } else {
        // data: and blob: pictures only exist inside the page, so the page itself reads them.
        const read = await page.executeJavaScript(`fetch(${JSON.stringify(source)}).then((r) => r.blob()).then((b) => new Promise((done, fail) => { const f = new FileReader(); f.onload = () => done({ type: b.type, data: String(f.result).split(',')[1] }); f.onerror = fail; f.readAsDataURL(b); }))`);
        type = String(read?.type ?? '').toLowerCase();
        bytes = Buffer.from(String(read?.data ?? ''), 'base64');
      }
      if (!/^image\/(?:png|jpeg|webp|gif)$/.test(type)) throw new Error('This image format cannot be attached. Use Copy image instead.');
      if (bytes.length > 6 * 1024 * 1024) throw new Error('That image is larger than 6 MB.');
      const extension = type === 'image/jpeg' ? 'jpg' : type.slice(6);
      const name = (decodeURIComponent(/^https?:/i.test(source) ? new URL(source).pathname.split('/').pop() || 'image' : 'image').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w.-]+/g, '_').slice(0, 40) || 'image') + '.' + extension;
      sendToChat({ type: 'image', name, mime: type, data: bytes.toString('base64') });
    } catch (error) {
      sendToChat({ type: 'error', message: error.message });
    }
  }
  // One DevTools frontend per inspected page. Moving the view preserves the live inspector session.
  function openDevTools(page, inspectAt) {
    const tools = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const frontend = tools.webContents;
    const entry = { view: tools, floating: null };
    devtools.set(page, entry);
    tools.setVisible(false);
    window.contentView.addChildView(tools);
    frontend.setWindowOpenHandler(() => ({ action: 'deny' }));
    frontend.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') {
        event.preventDefault();
        closeDevTools(page);
      }
    });
    const cleanup = () => {
      if (devtools.get(page) !== entry) return;
      devtools.delete(page);
      page.removeListener('devtools-closed', cleanup);
      page.removeListener('destroyed', cleanup);
      if (entry.floating && !entry.floating.isDestroyed()) entry.floating.destroy();
      else if (!window.isDestroyed()) window.contentView.removeChildView(tools);
      if (!frontend.isDestroyed()) frontend.close();
      state();
    };
    entry.cleanup = cleanup;
    page.once('devtools-closed', cleanup);
    page.once('destroyed', cleanup);
    if (inspectAt) page.once('devtools-opened', () => {
      if (devtools.get(page) === entry) page.inspectElement(inspectAt.x, inspectAt.y);
    });
    try {
      page.setDevToolsWebContents(frontend);
      page.openDevTools({ mode: 'detach', activate: false });
    } catch (error) {
      cleanup();
      throw error;
    }
    state();
  }

  function closeDevTools(page) {
    const entry = devtools.get(page);
    if (!entry) return;
    if (!page.isDestroyed()) page.closeDevTools();
    entry.cleanup();
  }

  function toggleDevTools(page, inspectAt) {
    if (!page || page.isDestroyed() || !browserUrl(page.getURL())) return;
    const entry = devtools.get(page);
    if (!entry) return openDevTools(page, inspectAt);
    if (!inspectAt) return closeDevTools(page);
    page.inspectElement(inspectAt.x, inspectAt.y);
    entry.floating?.focus();
  }

  async function detachDevTools(page, point) {
    const entry = devtools.get(page);
    if (!entry || entry.floating) return;
    const cursor = Number.isFinite(point?.x) && Number.isFinite(point?.y)
      ? { x: Math.round(point.x), y: Math.round(point.y) } : screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    const width = Math.min(720, area.width);
    const height = Math.min(740, area.height);
    const x = Math.max(area.x, Math.min(cursor.x - 40, area.x + area.width - width));
    const y = Math.max(area.y, Math.min(cursor.y - 16, area.y + area.height - height));
    const headerHeight = 34;
    const floating = new BrowserWindow({
      x, y, width, height, show: false, backgroundColor: '#242424',
      title: 'DevTools – ' + (page.getTitle() || page.getURL()).slice(0, 80),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'devtools-window-preload.cjs') },
    });
    const headerPath = path.join(__dirname, 'devtools-window.html');
    const headerUrl = pathToFileURL(headerPath).href;
    floating.removeMenu();
    entry.floating = floating;
    window.contentView.removeChildView(entry.view);
    floating.contentView.addChildView(entry.view);
    function resize() {
      if (entry.floating !== floating) return;
      const [width, height] = floating.getContentSize();
      entry.view.setBounds({ x: 0, y: headerHeight, width, height: Math.max(0, height - headerHeight) });
    }
    let drag;
    let closing = false;
    floating.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    floating.webContents.on('will-navigate', (event) => event.preventDefault());
    floating.webContents.ipc.on('devtools:drag', (event, request) => {
      if (entry.floating !== floating || event.senderFrame?.parent !== null || event.senderFrame.url !== headerUrl) return;
      const { action, x, y } = request ?? {};
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (action === 'start') {
        const [left, top] = floating.getPosition();
        drag = { x, y, left, top };
        return;
      }
      if (!drag) return;
      const dx = x - drag.x, dy = y - drag.y;
      if (action === 'move' && Math.hypot(dx, dy) >= 5 && !floating.isMaximized()) {
        floating.setPosition(Math.round(drag.left + dx), Math.round(drag.top + dy));
      } else if (action === 'drop' || action === 'cancel') {
        drag = null;
        if (action !== 'drop' || Math.hypot(dx, dy) < 5 || !bounds || !panelOpen || !window.isVisible() || window.isMinimized()) return;
        const content = window.getContentBounds();
        const left = content.x + bounds.x, top = content.y + bounds.y;
        if (x < left || x >= left + bounds.width || y < top || y >= top + bounds.height) return;
        const tab = [...tabs].find(([, item]) => item?.webContents === page)?.[0];
        if (tab === undefined) return;
        selectTab(tab);
        dockDevTools(page);
        window.focus();
      }
    });
    floating.on('resize', resize);
    floating.once('close', () => { closing = true; });
    floating.once('closed', () => { if (entry.floating === floating) closeDevTools(page); });
    resize();
    entry.view.setVisible(true);
    try {
      await floating.loadFile(headerPath);
      if (entry.floating !== floating || closing) return;
      floating.show();
      state();
    } catch (error) {
      if (entry.floating !== floating || closing || floating.isDestroyed()) return;
      dockDevTools(page);
      throw error;
    }
  }

  function dockDevTools(page) {
    const entry = devtools.get(page);
    const floating = entry?.floating;
    if (!floating || floating.isDestroyed()) return;
    entry.floating = null;
    floating.contentView.removeChildView(entry.view);
    entry.view.setVisible(false);
    window.contentView.addChildView(entry.view);
    floating.destroy();
    state();
  }

  function showPageMenu(page, params) {
    if (view?.webContents !== page || contents.isDestroyed()) return;
    const items = [];
    const separator = () => { if (items.length && items.at(-1).type !== 'separator') items.push({ type: 'separator' }); };
    const link = params.linkURL && browserUrl(params.linkURL) ? params.linkURL : '';
    const text = String(params.selectionText ?? '').trim();
    if (params.isEditable) {
      items.push({ role: 'cut', enabled: params.editFlags.canCut }, { role: 'copy', enabled: params.editFlags.canCopy }, { role: 'paste', enabled: params.editFlags.canPaste }, { role: 'selectAll' });
      separator();
    }
    if (text && !params.isEditable) {
      items.push({ role: 'copy' }, { label: 'Add selection to chat', click: () => sendToChat({ type: 'text', text: text.slice(0, 20000) }) });
      separator();
    }
    if (link) {
      items.push({ label: 'Open link in new tab', click: () => { try { newTab(); void open(link).catch(() => {}); } catch (error) { sendToChat({ type: 'error', message: error.message }); } } },
        { label: 'Copy link address', click: () => clipboard.writeText(link) },
        { label: 'Add link to chat', click: () => sendToChat({ type: 'link', url: link, text: String(params.linkText ?? '').trim().slice(0, 200) }) });
      separator();
    }
    if (params.mediaType === 'image' && params.srcURL && /^(?:https?|blob):|^data:image\//i.test(params.srcURL)) {
      items.push({ label: 'Add image to chat', click: () => void sendImageToChat(page, params.srcURL) },
        { label: 'Copy image', click: () => page.copyImageAt(params.x, params.y) });
      if (/^https?:/i.test(params.srcURL)) items.push({ label: 'Copy image address', click: () => clipboard.writeText(params.srcURL) });
      separator();
    }
    items.push({ label: 'Back', enabled: page.navigationHistory.canGoBack(), click: () => page.navigationHistory.goBack() },
      { label: 'Forward', enabled: page.navigationHistory.canGoForward(), click: () => page.navigationHistory.goForward() },
      { label: 'Reload', click: () => page.reload() });
    separator();
    const address = browserUrl(page.getURL());
    items.push({ label: 'Add page to chat', enabled: Boolean(address), click: () => sendToChat({ type: 'page', url: address, title: page.getTitle() }) });
    separator();
    items.push({ label: 'Inspect', enabled: Boolean(address), click: () => toggleDevTools(page, { x: params.x, y: params.y }) });
    Menu.buildFromTemplate(items).popup({ window });
  }

  function isPrivateTab(id, page) {
    return privateTabs.has(id) || (page && privateContents.has(page)) || !partition.startsWith('persist:');
  }
  async function captureTab(id = activeTab, { force = false } = {}) {
    const item = tabs.get(id);
    const page = item?.webContents;
    if (!page || page.isDestroyed() || isPrivateTab(id, page)) return;
    if (!force && (page.isLoading() || Date.now() < (restoringUntil.get(page) ?? 0))) return;
    const url = browserUrl(page.getURL());
    if (!url) return;
    try {
      const snap = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: captureCode }]);
      if (!page.isDestroyed() && browserUrl(page.getURL()) === url && snap && typeof snap === 'object') {
        pageState.set(url, { ...snap, zoomLevel: page.getZoomLevel() }, sessionId);
      }
    } catch { /* page navigated or closed */ }
  }
  function captureAll(options) {
    return Promise.all([...tabs.keys()].map((id) => captureTab(id, options)));
  }
  function scheduleRestore(page, targetUrl, saved) {
    const stateToApply = sanitizeState(saved) ?? pageState.get(targetUrl, sessionId);
    if (!stateToApply || page.isDestroyed()) return;
    const expectedNorm = normalizeStateUrl(targetUrl);
    if (!expectedNorm) return;
    restoringUntil.set(page, Date.now() + 3500);
    const matchesTarget = () => !page.isDestroyed() && normalizeStateUrl(page.getURL()) === expectedNorm;
    const applyZoom = () => {
      if (!matchesTarget()) return;
      if (Number.isFinite(stateToApply.zoomLevel) && Math.abs(stateToApply.zoomLevel) > 0.001) {
        try { page.setZoomLevel(stateToApply.zoomLevel); } catch { /* ignore */ }
      }
    };
    const onDomReady = () => {
      if (!matchesTarget()) return;
      applyZoom();
      void page.executeJavaScriptInIsolatedWorld(1001, [{ code: buildRestoreScript(stateToApply, { stabilize: false }) }]).catch(() => {});
    };
    const onFinishLoad = () => {
      if (!matchesTarget()) return;
      applyZoom();
      restoringUntil.set(page, Date.now() + 1800);
      void page.executeJavaScriptInIsolatedWorld(1001, [{ code: buildRestoreScript(stateToApply, { stabilize: true }) }]).catch(() => {});
    };
    page.once('dom-ready', onDomReady);
    page.once('did-finish-load', onFinishLoad);
  }

  // Loads the saved address of the shown tab, but only while the panel is open.
  function loadPending() {
    const entry = pending.get(activeTab);
    if (!entry || !panelOpen || tabs.get(activeTab)) return;
    pending.delete(activeTab);
    void open(entry.url, { restoreState: entry.state ?? true }).catch(() => {});
  }
  async function prepare(signal) {
    const entry = pending.get(activeTab);
    if (!entry || tabs.get(activeTab)) return;
    pending.delete(activeTab);
    try { await open(entry.url, { signal, restoreState: entry.state ?? true }); } catch (error) {
      if (signal?.aborted) throw error;
    }
  }

  function selectTab(id) {
    if (!tabs.has(id) || id === activeTab) return;
    void captureTab(activeTab);
    parkView(view);
    lastViewKey = '';
    activeTab = id;
    view = tabs.get(id);
    links = [];
    controls = undefined;
    loadPending();
    state();
  }

  function newTab({ private: makePrivate = false } = {}) {
    if (tabs.size >= 12) throw new Error('Close a tab before opening another.');
    const id = ++nextTabId;
    tabs.set(id, null);
    if (makePrivate) privateTabs.add(id);
    selectTab(id);
  }

  function closeTab(id) {
    if (!tabs.has(id)) return;
    const item = tabs.get(id);
    tabs.delete(id);
    pending.delete(id);
    if (!tabs.size) tabs.set(++nextTabId, null);
    if (id === activeTab) selectTab([...tabs.keys()].at(-1));
    if (item) {
      detachView(item);
      item.webContents.close();
    }
    if (privateTabs.delete(id) && !privateTabs.size) wipePrivate();
    state();
  }

  function preconnect(target) {
    const ses = view && !view.webContents.isDestroyed() ? view.webContents.session : electronSession.fromPartition(privateTabs.has(activeTab) ? privateJar() : partition);
    ses.preconnect({ url: new URL(target).origin, numSockets: 1 });
  }

  async function open(url, { reveal = false, signal, restoreState = false } = {}) {
    const target = browserUrl(url);
    if (!target) throw new Error('Enter an HTTP or HTTPS address.');
    signal?.throwIfAborted();
    const page = browserPage();
    if (restoreState && !isPrivateTab(activeTab, page)) {
      scheduleRestore(page, target, restoreState === true ? null : restoreState);
    }
    if (reveal && sessionId === visibleSessionId) contents.send('browser:reveal');
    const deadline = AbortSignal.timeout(isPrivateUrl(target) ? 120000 : 20000);
    const stop = () => { if (!page.isDestroyed()) page.stop(); };
    deadline.addEventListener('abort', stop, { once: true });
    signal?.addEventListener('abort', stop, { once: true });
    try {
      await page.loadURL(target);
      signal?.throwIfAborted();
      return { title: page.getTitle(), url: page.getURL() };
    } catch (error) {
      if (deadline.aborted) throw new Error('The page took too long to load.');
      throw error;
    } finally {
      deadline.removeEventListener('abort', stop);
      signal?.removeEventListener('abort', stop);
    }
  }

  async function read(offset, signal, provider) {
    signal?.throwIfAborted();
    const page = view?.webContents;
    const url = browserUrl(page?.getURL());
    if (!url) throw new Error('Open a page and wait for it to load first.');
    const start = Number.isSafeInteger(offset) && offset >= 0 && offset < 1_000_000 ? offset : 0;
    const selector = provider === 'Bing' ? '#b_results .b_algo h2 a[href]'
      : provider === 'Google' ? 'a[href]:has(h3)' : 'a[href]';
    const snapshot = await page.executeJavaScriptInIsolatedWorld(1001, [{ code:
      '(() => {' +
      ' const main = document.querySelector("#search, #b_results, main, article") || document.body;' +
      ' const text = (main?.innerText || "").replace(/[ \\t]+/g, " ").replace(/ ?\\n ?/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim();' +
      ' const start = ' + start + ';' +
      ' const links = start > 0 ? [] : Array.from(document.querySelectorAll(' + JSON.stringify(selector) + ')).slice(0, 250)' +
      '   .filter(a => a.getClientRects().length && a.innerText.trim())' +
      '   .map(a => ({ title: a.innerText.trim().replace(/\\s+/g, " ").slice(0, 120), url: a.href.slice(0, 512) }));' +
      ' const consent = Boolean(document.querySelector(\'form[action*="consent.google"], iframe[src*="consent.google"]\'))' +
      '   || /Before you continue to Google|Zanim przejdziesz do Google/i.test(document.body?.innerText.slice(0, 1200) ?? "");' +
      ' return { text: text.slice(start, start + 8000), length: text.length, links, consent };' +
      '})()',
    }]);
    signal?.throwIfAborted();
    if (view?.webContents !== page || browserUrl(page.getURL()) !== url) throw new Error('The page changed. Read it again.');
    if (provider === 'Google' && (snapshot.consent || new URL(url).pathname !== '/search')) {
      throw new Error('Google needs user interaction before its results can be read.');
    }
    if (start === 0) {
      links = snapshot.links.filter((link) => browserUrl(link.url))
        .filter((link, index, all) => all.findIndex((other) => other.url === link.url) === index).slice(0, 25);
    }
    const interactive = (provider || start > 0) ? { buttons: [], fields: [] } : await readButtons(page, url);
    return {
      title: page.getTitle(), url, text: snapshot.text,
      next_offset: start + snapshot.text.length < snapshot.length ? start + snapshot.text.length : null,
      ...(start === 0 && links.length ? { links: links.map((link, index) => ({ ...link, id: index + 1 })) } : {}),
      ...(interactive.buttons.length ? { buttons: interactive.buttons } : {}),
      ...(interactive.fields.length ? { fields: interactive.fields } : {}),
    };
  }

  async function readButtons(page, url) {
    const token = randomUUID();
    const buttons = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (token) {
      const labelOf = (element) => (element.getAttribute('aria-label') || element.innerText
        || element.value || element.title || '').trim().replace(/\s+/g, ' ').slice(0, 180);
      const available = (element) => element?.isConnected && !element.disabled && !element.closest('[inert], [aria-hidden="true"]')
        && element.getAttribute('aria-disabled') !== 'true' && element.checkVisibility({ visibilityProperty: true });
      const list = [...document.querySelectorAll('button,[role="button"],input[type="button"],input[type="submit"]')]
        .filter((element) => available(element) && labelOf(element))
        .sort((a, b) => Number(Boolean(b.closest('dialog,[role="dialog"],[aria-modal="true"]')))
          - Number(Boolean(a.closest('dialog,[role="dialog"],[aria-modal="true"]')))).slice(0, 40);
      const labels = list.map(labelOf);
      globalThis.relayClickButton = (requestedToken, index) => {
        const element = list[index];
        if (requestedToken !== token || !available(element) || labelOf(element) !== labels[index]) return false;
        element.click();
        return true;
      };
      const fieldLabel = (element) => (element.getAttribute('aria-label') || element.labels?.[0]?.innerText
        || element.getAttribute('placeholder') || element.getAttribute('name') || element.id || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      const fields = [...document.querySelectorAll('input,textarea,select,[contenteditable="true"],[role="textbox"],[role="searchbox"],[role="combobox"]')]
        .filter((element) => available(element) && !element.readOnly
          && !/^(?:hidden|password|file|button|submit|reset|image|checkbox|radio)$/i.test(element.type ?? '')
          && !/password|passwd|card|cvc|cvv|iban|token|secret|otp/i.test(element.getAttribute('autocomplete') + ' ' + fieldLabel(element))
          && !element.parentElement?.closest('[contenteditable="true"]')).slice(0, 25);
      const fieldLabels = fields.map(fieldLabel);
      globalThis.relayFillField = (requestedToken, index) => {
        const element = fields[index];
        if (requestedToken !== token || !available(element) || fieldLabel(element) !== fieldLabels[index]) return false;
        element.focus();
        if ('value' in element && element.tagName !== 'SELECT') element.select?.();
        else if (element.isContentEditable) document.getSelection()?.selectAllChildren(element);
        globalThis.relayActiveField = element;
        return document.activeElement === element ? (element.tagName === 'SELECT' ? 'select' : 'text') : false;
      };
      globalThis.relaySelectOption = (value) => {
        const element = globalThis.relayActiveField;
        const option = [...(element?.options ?? [])].find((item) => item.value === value || item.text.trim() === value);
        if (!option) return false;
        element.value = option.value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      };
      const center = (element) => {
        const box = element.getBoundingClientRect();
        const x = Math.round(box.left + box.width / 2);
        const y = Math.round(box.top + box.height / 2);
        return x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight ? { x, y } : { offscreen: true };
      };
      return {
        buttons: labels.map((label, index) => ({ id: index + 1, label, ...center(list[index]) })),
        fields: fieldLabels.map((label, index) => ({
          id: index + 1, label: label || '(unlabeled)', ...center(fields[index]), kind: fields[index].tagName === 'SELECT' ? 'select' : fields[index].type || 'text',
          ...(fields[index].tagName === 'SELECT' && { options: [...fields[index].options].slice(0, 20).map((option) => option.text.trim()) }),
        })),
      };
    } + ')(' + JSON.stringify(token) + ')' }]);
    if (view?.webContents !== page || browserUrl(page.getURL()) !== url) throw new Error('The page changed. Read it again.');
    controls = { page, url, token, buttons: buttons.buttons, fields: buttons.fields };
    return buttons;
  }

  function buttonTarget(id) {
    const button = Number.isSafeInteger(id) ? controls?.buttons[id - 1] : null;
    if (!button || view?.webContents !== controls.page || browserUrl(controls.page.getURL()) !== controls.url) {
      throw new Error('Read the current page and use a button ID from that result.');
    }
    return { ...controls, ...button };
  }

  async function clickButton(target, signal) {
    signal.throwIfAborted();
    if (controls?.token !== target.token || view?.webContents !== target.page || browserUrl(target.page.getURL()) !== target.url) {
      throw new Error('The page changed after approval. Read it again.');
    }
    const clicked = await target.page.executeJavaScriptInIsolatedWorld(1001, [{ code:
      'Boolean(globalThis.relayClickButton?.(' + JSON.stringify(target.token) + ', ' + (target.id - 1) + '))',
    }]);
    if (!clicked) throw new Error('The button changed before it could be clicked. Read the page again.');
    controls = undefined;
    return { clicked: true, label: target.label, url: target.url };
  }

  // Deliver AI pointer and keyboard events through the DevTools protocol so Electron never steals
  // OS/app focus or moves the user's cursor out of the chat box while the AI works in the browser.
  async function withDebugger(page, fn) {
    const debug = page.debugger;
    let attachedHere = false;
    if (!debug.isAttached()) { debug.attach('1.3'); attachedHere = true; }
    try { return await fn(debug); }
    finally { if (attachedHere) { try { debug.detach(); } catch { /* already detached */ } } }
  }
  function cdpModifiers(mods = []) {
    let mask = 0;
    for (const mod of mods) {
      if (mod === 'alt') mask |= 1;
      else if (mod === 'control' || mod === 'ctrl') mask |= 2;
      else if (mod === 'meta' || mod === 'command') mask |= 4;
      else if (mod === 'shift') mask |= 8;
    }
    return mask;
  }
  const cdpKeys = {
    Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
    Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
    Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
    Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
    Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
    Up: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
    Down: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
    Left: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
    Right: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
    PageUp: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
    PageDown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
    Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
    End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  };
  async function insertTextNoFocus(page, text) {
    try {
      await withDebugger(page, (debug) => debug.sendCommand('Input.insertText', { text }));
      return;
    } catch { /* fall back to WebContents insertText without calling page.focus() */ }
    await page.insertText(text);
  }
  async function sendKeyNoFocus(page, name, mods = []) {
    const modMask = cdpModifiers(mods);
    const printable = !mods.some((mod) => mod !== 'shift');
    const meta = cdpKeys[name] ?? (name.length === 1 ? {
      key: name,
      code: /^[a-z]$/i.test(name) ? 'Key' + name.toUpperCase() : /^[0-9]$/.test(name) ? 'Digit' + name : '',
      windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0),
      text: name,
    } : null);
    if (meta) {
      const sendText = printable && Boolean(meta.text);
      try {
        await withDebugger(page, async (debug) => {
          await debug.sendCommand('Input.dispatchKeyEvent', {
            type: sendText ? 'keyDown' : 'rawKeyDown',
            key: meta.key, code: meta.code,
            windowsVirtualKeyCode: meta.windowsVirtualKeyCode,
            nativeVirtualKeyCode: meta.windowsVirtualKeyCode,
            modifiers: modMask,
            ...(sendText ? { text: meta.text, unmodifiedText: meta.text } : {}),
          });
          await debug.sendCommand('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: meta.key, code: meta.code,
            windowsVirtualKeyCode: meta.windowsVirtualKeyCode,
            nativeVirtualKeyCode: meta.windowsVirtualKeyCode,
            modifiers: modMask,
          });
        });
        return;
      } catch { /* fall back to sendInputEvent without calling page.focus() */ }
    }
    page.sendInputEvent({ type: 'keyDown', keyCode: name, modifiers: mods });
    if (name.length === 1 && printable) page.sendInputEvent({ type: 'char', keyCode: name, modifiers: mods });
    page.sendInputEvent({ type: 'keyUp', keyCode: name, modifiers: mods });
  }

  // ----- Pointer-level control: works on any element, like a person using the mouse. -----
  function activeView() {
    const page = view?.webContents;
    const url = browserUrl(page?.getURL());
    if (!page || !url) throw new Error('Open a page in the browser panel first.');
    return { page, url };
  }

  // Visible clickable things in the viewport with their centre points, for models without vision.
  async function viewportElements(page) {
    return page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function () {
      const seen = new Set();
      const out = [];
      const selector = 'a[href],button,input,textarea,select,summary,label,[role],[onclick],[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
      for (const element of document.querySelectorAll(selector)) {
        if (out.length >= 60) break;
        if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const box = element.getBoundingClientRect();
        if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) continue;
        const x = Math.round(Math.min(Math.max(box.left + box.width / 2, 1), innerWidth - 1));
        const y = Math.round(Math.min(Math.max(box.top + box.height / 2, 1), innerHeight - 1));
        if (document.elementFromPoint(x, y)?.closest(selector) !== element && !element.contains(document.elementFromPoint(x, y))) continue;
        const label = (element.getAttribute('aria-label') || element.innerText || element.value || element.placeholder
          || element.title || element.getAttribute('alt') || '').trim().replace(/\s+/g, ' ').slice(0, 80);
        const key = label + x + ',' + y;
        if (!label || seen.has(key)) continue;
        seen.add(key);
        out.push({ label, role: element.getAttribute('role') || element.tagName.toLowerCase(), x, y });
      }
      return { elements: out, viewport: { width: innerWidth, height: innerHeight } };
    } + ')()' }]);
  }

  // Waits for a navigation to finish and for the page to paint, so what is captured or read is what the
  // page shows now and not the frame from before the last action.
  async function settle(page, signal, limit = 3500) {
    const end = Date.now() + limit;
    while (!page.isDestroyed() && page.isLoading() && Date.now() < end) await delay(100, undefined, { signal });
    if (page.isDestroyed()) return;
    await Promise.race([
      page.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))').catch(() => {}),
      delay(600, undefined, { signal }),
    ]);
  }

  // A screenshot taken through the DevTools protocol renders a fresh frame even when the view is
  // occluded or was hidden for a moment, which capturePage does not (it can return an old frame).
  async function captureFresh(page, viewport) {
    let attachedHere = false;
    try {
      if (!page.debugger.isAttached()) { page.debugger.attach('1.3'); attachedHere = true; }
      const { data } = await page.debugger.sendCommand('Page.captureScreenshot', {
        format: 'jpeg', quality: 72, fromSurface: true,
        clip: { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: 1 },
      });
      return data ? Buffer.from(data, 'base64') : null;
    } catch {
      return null;
    } finally {
      if (attachedHere) { try { page.debugger.detach(); } catch { /* already detached */ } }
    }
  }

  async function screenshot(signal) {
    const { page, url } = activeView();
    await settle(page, signal);
    const layout = await viewportElements(page);
    const fresh = await captureFresh(page, layout.viewport);
    if (fresh) {
      return { title: page.getTitle(), url, viewport: layout.viewport, elements: layout.elements,
        note: 'Coordinates are CSS pixels of the viewport; (0,0) is the top-left corner of the page view.',
        image: fresh.toString('base64'), image_mime: 'image/jpeg' };
    }
    // capturePage can fail transiently (for example UnknownVizError before the next frame), so retry.
    let capture = null;
    let lastError = null;
    for (let attempt = 0; attempt < 5 && !capture; attempt++) {
      try {
        page.invalidate();
        const image = await page.capturePage(undefined, { stayHidden: true, stayAwake: true });
        if (!image.isEmpty()) capture = image;
      } catch (error) { lastError = error; }
      if (!capture) await delay(200 + attempt * 150, undefined, { signal });
    }
    if (!capture) throw new Error('Could not capture the browser panel' + (lastError ? ` (${lastError.message})` : '') + '. Use the elements list instead.');
    const { width, height } = layout.viewport;
    const image = capture.getSize().width > width ? capture.resize({ width, height, quality: 'good' }) : capture;
    return {
      title: page.getTitle(), url, viewport: layout.viewport, elements: layout.elements,
      note: 'Coordinates are CSS pixels of the viewport; (0,0) is the top-left corner of the page view.',
      image: image.toJPEG(72).toString('base64'), image_mime: 'image/jpeg',
    };
  }

  // The AI that is acting (its maker's logo travels with the pointer). Set by the chat for each turn.
  let actor = null;
  function setActor(next) { actor = next && next.model ? { provider: String(next.provider ?? ''), model: String(next.model) } : null; }

  // The AI's pointer: a soft rounded arrow in Relay's blue (the same one the AI has on the desktop and the whiteboard) with a glow under it and the logo of the model that is acting beside it.
  // It shows up where the AI acts, glides from the previous spot to the new one, and fades away when the AI is idle.
  // Returns how long the glide takes, so the caller waits for the arrival before it clicks.
  async function showPointer(page, x, y, options = {}) {
    const logo = actor ? actorLogo(actor.provider, actor.model) : null;
    const payload = { ms: options.ms, path: options.path, linear: options.linear === true, press: options.press, click: options.click === true, ripple: options.ripple !== false, hold: options.hold,
      key: actor ? actor.provider + ':' + actor.model : '', logo };
    try {
      const glide = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (x, y, o) {
        const svgNS = 'http://www.w3.org/2000/svg';
        const parse = (markup) => { const doc = new DOMParser().parseFromString(markup, 'image/svg+xml'); return doc.documentElement.localName === 'svg' ? document.importNode(doc.documentElement, true) : null; };
        let pointer = document.getElementById('__relay_pointer');
        const first = !pointer;
        if (first) {
          pointer = document.createElement('div');
          pointer.id = '__relay_pointer';
          pointer.setAttribute('aria-hidden', 'true');
          pointer.style.cssText = 'position:fixed;z-index:2147483647;left:0;top:0;width:52px;height:44px;pointer-events:none;opacity:0;transition:opacity 240ms ease';
          const aura = document.createElement('div');
          aura.style.cssText = 'position:absolute;left:-2px;top:-3px;width:42px;height:42px;border-radius:50%;'
            + 'background:radial-gradient(circle,rgba(85,175,255,.62) 0%,rgba(85,175,255,.22) 42%,rgba(85,175,255,0) 72%);filter:blur(1.5px)';
          pointer.append(aura);
          try { aura.animate([{ opacity: .75, transform: 'scale(.88)' }, { opacity: 1, transform: 'scale(1.1)' }], { duration: 1500, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }); } catch (error) { /* the glow just stays still */ }
          const arrow = document.createElement('div');
          arrow.className = 'arrow';
          arrow.style.cssText = 'position:absolute;left:8px;top:8px;width:24px;height:24px;transform-origin:5px 4px;transition:transform 130ms ease;filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))';
          // One outline, drawn twice: a wide dark one under, a lime one over it; the round joins and caps round every corner.
          const svg = document.createElementNS(svgNS, 'svg');
          svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '24'); svg.setAttribute('height', '24');
          for (const [fill, width] of [['#111', 5], ['#55afff', 2.6]]) {
            const path = document.createElementNS(svgNS, 'path');
            path.setAttribute('d', 'M5 4.4 L10.5 18.3 L12.8 12.7 L18.3 10.7 Z');
            path.setAttribute('fill', fill); path.setAttribute('stroke', fill); path.setAttribute('stroke-width', String(width));
            path.setAttribute('stroke-linejoin', 'round'); path.setAttribute('stroke-linecap', 'round');
            svg.append(path);
          }
          arrow.append(svg);
          pointer.append(arrow);
          document.documentElement.append(pointer);
        }
        // The logo of the model that acts, on a small dark chip with a blue edge.
        if (pointer.dataset.key !== o.key) {
          pointer.dataset.key = o.key;
          pointer.querySelector('.chip')?.remove();
          if (o.logo) {
            const chip = document.createElement('div');
            chip.className = 'chip';
            chip.style.cssText = 'position:absolute;left:27px;top:23px;width:21px;height:21px;border-radius:7px;display:grid;place-items:center;overflow:hidden;'
              + 'background:rgba(14,15,12,.95);border:1px solid rgba(85,175,255,.4);box-shadow:0 2px 8px rgba(0,0,0,.45),0 0 10px rgba(85,175,255,.18)';
            const mark = document.createElement('div');
            mark.style.cssText = 'width:13px;height:13px;display:block;line-height:0' + (o.logo.mono ? ';filter:invert(1);color:#000' : '');
            if (o.logo.svg) { const svg = parse(o.logo.svg); if (svg) mark.append(svg); }
            else if (o.logo.png) {
              try {
                const bytes = Uint8Array.from(atob(o.logo.png), (char) => char.charCodeAt(0));
                // A bitmap drawn on a canvas, so a page's image rules (CSP) cannot block it.
                createImageBitmap(new Blob([bytes], { type: 'image/png' })).then((bitmap) => {
                  const canvas = document.createElement('canvas');
                  canvas.width = canvas.height = 52;
                  canvas.style.cssText = 'width:13px;height:13px;display:block';
                  const side = Math.max(bitmap.width, bitmap.height);
                  canvas.getContext('2d').drawImage(bitmap, (52 - bitmap.width * 52 / side) / 2, (52 - bitmap.height * 52 / side) / 2, bitmap.width * 52 / side, bitmap.height * 52 / side);
                  mark.append(canvas);
                }).catch(() => {});
              } catch (error) { /* no logo then */ }
            }
            chip.append(mark);
            pointer.append(chip);
          }
        }
        const had = pointer.dataset.x !== undefined;
        const fromX = Number(pointer.dataset.x), fromY = Number(pointer.dataset.y);
        const place = (px, py) => 'translate(' + (px - 13) + 'px,' + (py - 12) + 'px)';
        let glide = 0;
        pointer.getAnimations().forEach((animation) => { if (animation.effect?.target === pointer) animation.cancel(); });
        if (had) {
          const distance = Math.hypot(x - fromX, y - fromY);
          glide = o.ms ?? (distance < 3 ? 0 : Math.max(240, Math.min(720, Math.round(190 + distance * 0.75))));
          if (glide > 0 && distance >= 1 && !(o.path && o.path.length > 1)) pointer.animate([{ transform: place(fromX, fromY) }, { transform: place(x, y) }], { duration: glide, easing: o.linear ? 'linear' : 'cubic-bezier(.45,.05,.2,1)' });
        }
        // A drawn stroke: the pointer follows every point of the path (evenly spaced, so it moves at a steady speed).
        if (o.path && o.path.length > 1 && o.ms > 0) { glide = o.ms; pointer.animate(o.path.map((point) => ({ transform: place(point[0], point[1]) })), { duration: o.ms, easing: 'linear' }); }
        pointer.style.transform = place(x, y);
        pointer.dataset.x = String(x); pointer.dataset.y = String(y);
        pointer.style.opacity = '1';
        const arrow = pointer.querySelector('.arrow');
        if (arrow && o.press !== undefined) arrow.style.transform = o.press ? 'scale(.84)' : 'scale(1)';
        if (o.click && arrow) {
          setTimeout(() => { arrow.style.transform = 'scale(.8)'; }, glide + 20);
          setTimeout(() => { arrow.style.transform = 'scale(1)'; }, glide + 190);
        }
        clearTimeout(window.__relayPointerHide);
        window.__relayPointerHide = setTimeout(() => { pointer.style.opacity = '0'; }, glide + (o.hold ?? 2600));
        if (o.ripple) {
          const ripple = document.createElement('div');
          ripple.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;left:' + (x - 14) + 'px;top:' + (y - 14) + 'px;width:28px;height:28px;'
            + 'border-radius:50%;border:2px solid #55afff;opacity:0;transition:transform 380ms ease-out,opacity 380ms ease-out;transform:scale(.4)';
          document.documentElement.append(ripple);
          setTimeout(() => { ripple.style.opacity = '1'; ripple.style.transform = 'scale(1.3)'; }, glide + 40);
          setTimeout(() => { ripple.style.opacity = '0'; }, glide + 300);
          setTimeout(() => ripple.remove(), glide + 700);
        }
        return glide;
      } + ')(' + Number(x) + ',' + Number(y) + ',' + JSON.stringify(payload) + ')' }]);
      return Number.isFinite(glide) ? glide : 0;
    } catch { return 0; }
  }

  async function clickAt(x, y, { double = false, button = 'left', modifiers = [] } = {}, signal) {
    const { page, url } = activeView();
    const size = view.getBounds();
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x > size.width || y > size.height) {
      throw new Error(`Coordinates must be inside the page view (0–${size.width} × 0–${size.height}).`);
    }
    if (!['left', 'right', 'middle'].includes(button)) button = 'left';
    const glide = await showPointer(page, x, y, { click: true });
    await delay(glide + 90, undefined, { signal });
    const px = Math.round(x), py = Math.round(y);
    const mods = (Array.isArray(modifiers) ? modifiers : []).map((mod) => String(mod).toLowerCase()).filter((mod) => ['shift', 'control', 'alt', 'meta'].includes(mod));
    const btnMask = { left: 1, right: 2, middle: 4 }[button] ?? 1;
    const modMask = cdpModifiers(mods);
    try {
      await withDebugger(page, async (debug) => {
        await debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button: 'none', buttons: 0, modifiers: modMask });
        for (let count = 1; count <= (double ? 2 : 1); count++) {
          await debug.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button, buttons: btnMask, clickCount: count, modifiers: modMask });
          await debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button, buttons: 0, clickCount: count, modifiers: modMask });
        }
      });
    } catch {
      page.sendInputEvent({ type: 'mouseMove', x: px, y: py, modifiers: mods });
      for (let count = 1; count <= (double ? 2 : 1); count++) {
        page.sendInputEvent({ type: 'mouseDown', x: px, y: py, button, clickCount: count, modifiers: mods });
        page.sendInputEvent({ type: 'mouseUp', x: px, y: py, button, clickCount: count, modifiers: mods });
      }
    }
    controls = undefined;
    await delay(450, undefined, { signal });
    await settle(page, signal, 2500);
    return { clicked: true, x: Math.round(x), y: Math.round(y), url: browserUrl(page.getURL()) ?? url, title: page.getTitle() };
  }

  // ---------- Fuller control: hover, drag and drop, tabs, waiting, finding text, scripts ----------
  function pointInView(x, y) {
    const size = view.getBounds();
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x > size.width || y > size.height) {
      throw new Error(`Coordinates must be inside the page view (0–${size.width} × 0–${size.height}).`);
    }
    return [Math.round(x), Math.round(y)];
  }

  async function hover(x, y, signal) {
    const { page, url } = activeView();
    [x, y] = pointInView(x, y);
    const glide = await showPointer(page, x, y);
    await delay(glide + 70, undefined, { signal });
    // A few intermediate moves, because menus and tooltips react to a moving pointer. The DevTools
    // protocol moves the pointer reliably even when the window is not focused.
    const debug = page.debugger;
    let attachedHere = false;
    try {
      if (!debug.isAttached()) { debug.attach('1.3'); attachedHere = true; }
      for (let step = 1; step <= 5; step++) {
        await debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - (5 - step) * 4, y: y - (5 - step) * 3, button: 'none', buttons: 0 });
        await delay(30, undefined, { signal });
      }
    } catch {
      for (let step = 1; step <= 4; step++) page.sendInputEvent({ type: 'mouseMove', x: x - (4 - step) * 3, y: y - (4 - step) * 2 });
      page.sendInputEvent({ type: 'mouseMove', x, y });
    } finally {
      if (attachedHere) { try { debug.detach(); } catch { /* already detached */ } }
    }
    controls = undefined;
    await delay(400, undefined, { signal });
    await settle(page, signal, 1500);
    return { hovered: true, x, y, url: browserUrl(page.getURL()) ?? url };
  }

  // Press at one point, move to another, release. HTML5 drag and drop is driven through the DevTools
  // protocol (the operating system's own drag loop would block); everything else (sliders, sortable
  // lists, canvases, resizers) gets ordinary mouse events along the path.
  async function drag(from, to, { steps = 24, button = 'left' } = {}, signal) {
    const { page, url } = activeView();
    const [x1, y1] = pointInView(Number(from?.x), Number(from?.y));
    const [x2, y2] = pointInView(Number(to?.x), Number(to?.y));
    if (!['left', 'right', 'middle'].includes(button)) button = 'left';
    const flag = { left: 1, right: 2, middle: 4 }[button];
    const count = Math.max(4, Math.min(80, Number.isSafeInteger(steps) ? steps : 24));
    const glide = await showPointer(page, x1, y1, { ripple: false });
    await delay(glide + 110, undefined, { signal });
    const debug = page.debugger;
    let attachedHere = false;
    let intercepted = null;
    const onMessage = (_event, method, params) => { if (method === 'Input.dragIntercepted') intercepted = params?.data ?? null; };
    const send = (method, params) => debug.sendCommand(method, params);
    const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    let mode = 'mouse';
    try {
      if (!debug.isAttached()) { debug.attach('1.3'); attachedHere = true; }
      debug.on('message', onMessage);
      await send('Input.setInterceptDrags', { enabled: true });
      await mouse('mouseMoved', x1, y1, 0);
      await mouse('mousePressed', x1, y1, flag);
      // The shown pointer presses and travels the same path while the real mouse events run.
      const travel = count * 26;
      const travelStart = Date.now();
      void showPointer(page, x2, y2, { ms: travel, linear: true, press: true, ripple: false, hold: 4000 });
      for (let step = 1; step <= count && !intercepted; step++) {
        signal?.throwIfAborted();
        await mouse('mouseMoved', Math.round(x1 + ((x2 - x1) * step) / count), Math.round(y1 + ((y2 - y1) * step) / count), flag);
        await delay(18, undefined, { signal });
      }
      await delay(Math.max(0, travel - (Date.now() - travelStart)), undefined, { signal });
      if (intercepted) {
        mode = 'html5';
        for (const type of ['dragEnter', 'dragOver']) await send('Input.dispatchDragEvent', { type, x: x2, y: y2, data: intercepted });
        await delay(60, undefined, { signal });
        await send('Input.dispatchDragEvent', { type: 'drop', x: x2, y: y2, data: intercepted });
      }
      await mouse('mouseReleased', x2, y2, 0);
      void showPointer(page, x2, y2, { press: false, click: false, ms: 0 });
    } catch (error) {
      try { await mouse('mouseReleased', x2, y2, 0); } catch { /* the page is gone */ }
      throw new Error('Drag failed: ' + error.message);
    } finally {
      try { await send('Input.setInterceptDrags', { enabled: false }); } catch { /* detached */ }
      debug.removeListener('message', onMessage);
      if (attachedHere) { try { debug.detach(); } catch { /* already detached */ } }
    }
    controls = undefined;
    await delay(350, undefined, { signal });
    await settle(page, signal, 2500);
    return { dragged: true, mode, from: { x: x1, y: y1 }, to: { x: x2, y: y2 }, url: browserUrl(page.getURL()) ?? url, title: page.getTitle() };
  }

  // Evenly spaced points along a polyline, so a stroke is drawn (and the pointer moves) at a steady speed.
  function resamplePath(points, spacing = 7, limit = 700) {
    const out = [points[0]];
    let carried = 0;
    for (let index = 1; index < points.length; index++) {
      const [ax, ay] = points[index - 1], [bx, by] = points[index];
      const length = Math.hypot(bx - ax, by - ay);
      let at = spacing - carried;
      while (at <= length && out.length < limit) { out.push([ax + ((bx - ax) * at) / length, ay + ((by - ay) * at) / length]); at += spacing; }
      carried = length - (at - spacing);
    }
    const last = points.at(-1);
    if (Math.hypot(last[0] - out.at(-1)[0], last[1] - out.at(-1)[1]) > 0.5) out.push(last);
    return out.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  }
  // Rounds the corners: a smooth curve through the points (Catmull-Rom), closed when asked.
  function smoothPath(points, closed) {
    const n = points.length;
    if (n < 3) return points;
    const at = (index) => closed ? points[(index + n) % n] : points[Math.max(0, Math.min(n - 1, index))];
    const out = [];
    const segments = closed ? n : n - 1;
    for (let index = 0; index < segments; index++) {
      const [p0, p1, p2, p3] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
      for (let step = 0; step < 8; step++) {
        const t = step / 8, t2 = t * t, t3 = t2 * t;
        out.push([0, 1].map((axis) => 0.5 * ((2 * p1[axis]) + (-p0[axis] + p2[axis]) * t + (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * t2 + (-p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis]) * t3)));
      }
    }
    out.push(closed ? points[0] : points[n - 1]);
    return out;
  }

  // Draw with the mouse: press at the first point of every stroke, move along the points, release. Freehand lines, sketches and
  // irregular shapes on canvases and drawing pages. The pointer on the page travels the same path.
  async function draw(strokes, { button = 'left', closed = false, smooth = false } = {}, signal) {
    const { page, url } = activeView();
    if (!Array.isArray(strokes) || !strokes.length || strokes.length > 12) throw new Error('Give 1–12 strokes, each a list of [x, y] points.');
    if (!['left', 'right', 'middle'].includes(button)) button = 'left';
    const flag = { left: 1, right: 2, middle: 4 }[button];
    const paths = strokes.map((stroke) => {
      if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length > 600) throw new Error('Each stroke is 2–600 points.');
      let points = stroke.map((point) => pointInView(Number(point?.[0]), Number(point?.[1])));
      if (closed && points.length > 2) points = smooth ? points : [...points, points[0]];
      if (smooth) points = smoothPath(points, closed && points.length > 2);
      return resamplePath(points, 6);
    });
    const debug = page.debugger;
    let attachedHere = false;
    const mouse = (type, x, y, buttons) => debug.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    let drawn = 0;
    try {
      if (!debug.isAttached()) { debug.attach('1.3'); attachedHere = true; }
      for (const path of paths) {
        signal?.throwIfAborted();
        const glide = await showPointer(page, path[0][0], path[0][1], { ripple: false, hold: 4000 });
        await delay(glide + 90, undefined, { signal });
        await mouse('mouseMoved', path[0][0], path[0][1], 0);
        await mouse('mousePressed', path[0][0], path[0][1], flag);
        const travel = Math.max(200, path.length * 14);
        const started = Date.now();
        void showPointer(page, path.at(-1)[0], path.at(-1)[1], { path, ms: travel, press: true, ripple: false, hold: 4000 });
        try {
          for (let index = 1; index < path.length; index++) {
            signal?.throwIfAborted();
            await mouse('mouseMoved', path[index][0], path[index][1], flag);
            await delay(Math.max(4, (travel * index) / path.length - (Date.now() - started)), undefined, { signal });
          }
        } finally {
          try { await mouse('mouseReleased', path.at(-1)[0], path.at(-1)[1], 0); } catch { /* the page is gone */ }
        }
        void showPointer(page, path.at(-1)[0], path.at(-1)[1], { press: false, ms: 0, ripple: false });
        drawn++;
        await delay(120, undefined, { signal });
      }
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new Error('Drawing failed: ' + error.message);
    } finally {
      if (attachedHere) { try { debug.detach(); } catch { /* already detached */ } }
    }
    controls = undefined;
    await delay(250, undefined, { signal });
    await settle(page, signal, 2000);
    return { drew: true, strokes: drawn, points: paths.reduce((sum, path) => sum + path.length, 0), url: browserUrl(page.getURL()) ?? url, title: page.getTitle() };
  }

  async function forward(signal) {
    const page = view?.webContents;
    if (!page?.navigationHistory.canGoForward()) throw new Error('There is no next page in this tab.');
    page.navigationHistory.goForward();
    await delay(500, undefined, { signal });
    await settle(page, signal);
    return { title: page.getTitle(), url: browserUrl(page.getURL()) };
  }

  async function reload(signal) {
    const { page } = activeView();
    page.reload();
    await delay(400, undefined, { signal });
    await settle(page, signal, 8000);
    links = [];
    controls = undefined;
    return { title: page.getTitle(), url: browserUrl(page.getURL()) };
  }

  function tabList() {
    return [...tabs].map(([id, item], index) => ({
      index: index + 1, active: id === activeTab, private: privateTabs.has(id),
      title: item ? item.webContents.getTitle() || 'Loading…' : 'New tab',
      url: item ? browserUrl(item.webContents.getURL()) ?? '' : '',
    }));
  }

  async function tabAction({ action = 'list', index, url } = {}, signal) {
    const ids = [...tabs.keys()];
    const target = Number.isSafeInteger(index) ? ids[index - 1] : undefined;
    if (action === 'new') {
      newTab();
      if (url) await open(url, { signal });
    } else if (action === 'switch') {
      if (target === undefined) throw new Error('Choose a tab index from the list (1 is the first tab).');
      selectTab(target);
    } else if (action === 'close') {
      closeTab(target ?? activeTab);
    } else if (action !== 'list') throw new Error('Use action list, new, switch or close.');
    links = [];
    controls = undefined;
    return { tabs: tabList() };
  }

  async function waitFor({ text, seconds } = {}, signal) {
    const { page } = activeView();
    const limit = Math.min(Math.max(Number(seconds) || 5, 0.2), 20) * 1000;
    const end = Date.now() + limit;
    if (typeof text === 'string' && text.trim()) {
      const needle = text.trim().slice(0, 200).toLowerCase();
      while (Date.now() < end) {
        signal?.throwIfAborted();
        const found = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (needle) {
          return (document.body?.innerText ?? '').toLowerCase().includes(needle);
        } + ')(' + JSON.stringify(needle) + ')' }]).catch(() => false);
        if (found) return { found: true, waitedMs: Math.round(limit - (end - Date.now())), url: browserUrl(page.getURL()) };
        await delay(250, undefined, { signal });
      }
      return { found: false, waitedMs: Math.round(limit), note: 'The text did not appear in time.' };
    }
    await delay(limit, undefined, { signal });
    await settle(page, signal, 1500);
    return { waitedMs: Math.round(limit), url: browserUrl(page.getURL()) };
  }

  // Where does this text appear on the page? Returns centre points the agent can click or drag.
  async function findText(query, { scroll = true } = {}, signal) {
    const { page } = activeView();
    const text = String(query ?? '').trim().slice(0, 200);
    if (!text) throw new Error('Enter the text to find.');
    const found = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (needle, shouldScroll) {
      const lower = needle.toLowerCase();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const out = [];
      let total = 0;
      while (walker.nextNode() && total < 200) {
        const node = walker.currentNode;
        const index = node.nodeValue.toLowerCase().indexOf(lower);
        if (index < 0 || !node.parentElement) continue;
        const style = getComputedStyle(node.parentElement);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        total++;
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + needle.length);
        out.push({ node, range, context: node.nodeValue.trim().slice(0, 100) });
      }
      if (shouldScroll && out[0]) out[0].node.parentElement.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return {
        total,
        matches: out.slice(0, 10).map(({ range, context }) => {
          const box = range.getBoundingClientRect();
          const x = Math.round(box.left + box.width / 2);
          const y = Math.round(box.top + box.height / 2);
          return { context, x, y, visible: box.width > 0 && x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight };
        }),
      };
    } + ')(' + JSON.stringify(text) + ',' + (scroll ? 'true' : 'false') + ')' }]).catch((error) => ({ total: 0, matches: [], error: error.message }));
    await delay(120, undefined, { signal });
    return found;
  }

  // Runs JavaScript in the page and returns its JSON-serialisable result. For reading or changing page
  // state that the other tools cannot reach.
  async function runScript(script, signal) {
    const { page } = activeView();
    const code = String(script ?? '');
    if (!code.trim() || code.length > 6000) throw new Error('Enter a script up to 6000 characters.');
    const run = page.executeJavaScript('(async () => { ' + code + '\n})()', true)
      .then((value) => ({ value }), (error) => ({ error: String(error?.message ?? error) }));
    const timed = new Promise((resolve) => setTimeout(() => resolve({ error: 'The script took longer than 8 seconds.' }), 8000));
    const outcome = await Promise.race([run, timed]);
    signal?.throwIfAborted();
    controls = undefined;
    if (outcome.error) return { error: outcome.error };
    let text;
    try { text = JSON.stringify(outcome.value ?? null); } catch { text = String(outcome.value); }
    return { result: text.length > 12000 ? text.slice(0, 12000) + '…' : text, truncated: text.length > 12000 || undefined };
  }

  // Read-only developer-tools view of the page for the AI: properties, an element, HTML, console, network, storage.
  async function inspect(args, signal) {
    const { page } = activeView();
    const outcome = await Promise.race([
      inspectPage(page, diagnostics, args).catch((error) => ({ error: String(error?.message ?? error) })),
      new Promise((resolve) => setTimeout(() => resolve({ error: 'The page did not answer within 8 seconds.' }), 8000)),
    ]);
    signal?.throwIfAborted();
    return outcome;
  }

  async function typeText(text, signal) {
    const { page } = activeView();
    await insertTextNoFocus(page, text);
    await delay(150, undefined, { signal });
    return { typed: true, characters: text.length };
  }

  const keyNames = { enter: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace', delete: 'Delete', space: 'Space',
    arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
    pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End' };
  async function pressKey(key, modifiers, signal) {
    const { page } = activeView();
    const name = keyNames[String(key).toLowerCase().replace(/[\s_-]/g, '')] ?? (/^[a-z0-9]$/i.test(key) ? key : null);
    if (!name) throw new Error('Use Enter, Tab, Escape, Backspace, Delete, Space, arrows, PageUp, PageDown, Home, End or a single letter or digit.');
    const mods = (Array.isArray(modifiers) ? modifiers : []).map((mod) => String(mod).toLowerCase()).filter((mod) => ['shift', 'control', 'alt', 'meta'].includes(mod));
    await sendKeyNoFocus(page, name, mods);
    await delay(250, undefined, { signal });
    return { pressed: [...mods, name].join('+'), url: browserUrl(page.getURL()) };
  }

  async function scroll(amount, x, y, signal) {
    const { page } = activeView();
    const size = view.getBounds();
    const px = Number.isFinite(x) ? x : Math.round(size.width / 2);
    const py = Number.isFinite(y) ? y : Math.round(size.height / 2);
    const delta = Math.max(-5000, Math.min(5000, Number(amount) || 600));
    // Scroll the nearest scrollable container under the point, or the page itself.
    const moved = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (x, y, delta) {
      let element = document.elementFromPoint(x, y);
      while (element && element !== document.body && element !== document.documentElement) {
        const style = getComputedStyle(element);
        if (/(auto|scroll|overlay)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 2) break;
        element = element.parentElement;
      }
      const target = element && element !== document.body && element !== document.documentElement ? element : document.scrollingElement;
      const before = target.scrollTop;
      target.scrollBy({ top: delta, behavior: 'instant' });
      return Math.round(target.scrollTop - before);
    } + ')(' + px + ',' + py + ',' + delta + ')' }]).catch(() => 0);
    if (!moved) page.sendInputEvent({ type: 'mouseWheel', x: px, y: py, deltaX: 0, deltaY: -delta, canScroll: true });
    await delay(300, undefined, { signal });
    controls = undefined;
    return { scrolled: delta };
  }

  function fieldTarget(id) {
    const field = Number.isSafeInteger(id) ? controls?.fields?.[id - 1] : null;
    if (!field || view?.webContents !== controls.page || browserUrl(controls.page.getURL()) !== controls.url) {
      throw new Error('Read the current page and use a field ID from that result.');
    }
    return { ...controls, ...field };
  }

  async function typeField(target, text, submit, signal) {
    signal.throwIfAborted();
    const { page } = target;
    if (controls?.token !== target.token || view?.webContents !== page || browserUrl(page.getURL()) !== target.url) {
      throw new Error('The page changed after approval. Read it again.');
    }
    const kind = await page.executeJavaScriptInIsolatedWorld(1001, [{ code:
      'globalThis.relayFillField?.(' + JSON.stringify(target.token) + ', ' + (target.id - 1) + ') ?? false',
    }]);
    if (!kind) throw new Error('The field changed before typing. Read the page again.');
    if (kind === 'select') {
      const chosen = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: 'globalThis.relaySelectOption(' + JSON.stringify(text) + ')' }]);
      if (!chosen) throw new Error('That option is not in the list.');
    } else {
      await insertTextNoFocus(page, text);
    }
    if (submit) {
      await sendKeyNoFocus(page, 'Enter');
    }
    controls = undefined;
    return { typed: true, field: target.label, submitted: Boolean(submit), url: target.url };
  }

  async function back(signal) {
    const page = view?.webContents;
    if (!page?.navigationHistory.canGoBack()) throw new Error('There is no previous page in this tab.');
    page.navigationHistory.goBack();
    await delay(900, undefined, { signal });
    return { title: page.getTitle(), url: browserUrl(page.getURL()) };
  }

  function follow(id, signal) {
    const target = Number.isSafeInteger(id) ? links[id - 1] : null;
    if (!target) throw new Error('Read the current page and use a link ID from that result.');
    return open(target.url, { signal });
  }

  function messageTarget() {
    const page = view?.webContents;
    const url = browserUrl(page?.getURL());
    if (!url) throw new Error('Open the chat website in the active Chromium tab first.');
    return { page, url };
  }

  function activePage() {
    const page = view?.webContents;
    const url = browserUrl(page?.getURL());
    return panelOpen && url && !privateTabs.has(activeTab) ? { title: page.getTitle(), url } : null;
  }

  async function sendMessage(target, text, signal) {
    const { page, url } = target;
    function checkPage() {
      signal.throwIfAborted();
      if (page.isDestroyed() || view?.webContents !== page || browserUrl(page.getURL()) !== url) {
        throw new Error('The browser tab changed after approval. Ask the user to try again.');
      }
    }
    checkPage();
    const ready = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (expected) {
      const inputs = [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')]
        .filter((element) => element.getClientRects().length && !element.disabled && !element.readOnly
          && !element.matches('input, [aria-disabled="true"], [aria-readonly="true"]')
          && !element.parentElement?.closest('[contenteditable="true"]')
          && !/search|password|email|login|token/i.test([
            element.getAttribute('placeholder'), element.getAttribute('aria-label'), element.getAttribute('name'),
          ].join(' ')));
      const matching = inputs.filter((element) => /ask|chat|message|prompt|wiadomość|zapytaj/i.test([
        element.getAttribute('placeholder'), element.getAttribute('aria-label'), element.getAttribute('data-placeholder'),
        element.getAttribute('data-testid'),
      ].join(' ')));
      const choices = matching.length ? matching : inputs;
      if (choices.length !== 1) return 'Could not identify a single chat input on this page.';
      const input = choices[0];
      const draft = (input.value ?? input.innerText ?? '').trim();
      if (draft && draft !== expected) return 'The chat input contains a different draft.';
      input.focus();
      if (document.activeElement !== input) return 'Could not focus the chat input.';
      globalThis.relayMessageInput = input;
      return Boolean(draft);
    } + ')(' + JSON.stringify(text) + ')' }]);
    if (typeof ready === 'string') throw new Error(ready);
    checkPage();
    if (!ready) await insertTextNoFocus(page, text);
    checkPage();
    const action = await page.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + function (expected) {
      const input = document.activeElement;
      if (input !== globalThis.relayMessageInput) return 'changed';
      const actual = (input.value ?? input.innerText ?? '').replace(/\r\n/g, '\n').trimEnd();
      if (actual !== expected) return 'changed';
      if (location.hostname === 'qwen.ai' && input.matches('[class*="MessageInput__TextArea--"]')) {
        const arrow = input.parentElement?.querySelector('[class*="MessageInput__Submit--"]');
        if (arrow?.getClientRects().length && arrow.getAttribute('aria-disabled') !== 'true') {
          arrow.click();
          return 'clicked';
        }
      }
      const buttons = [...(input.closest('form') ?? document).querySelectorAll('button,[role="button"]')];
      const submit = buttons.filter((button) => button.getClientRects().length && !button.disabled
        && button.getAttribute('aria-disabled') !== 'true' && /^send(?:[-_ ](?:message|prompt))?$|^wyślij(?: wiadomość)?$/i.test(
          (button.getAttribute('aria-label') || button.getAttribute('title')
            || button.getAttribute('data-testid') || button.innerText || '').trim()));
      if (submit.length === 1) {
        submit[0].click();
        return 'clicked';
      }
      return 'enter';
    } + ')(' + JSON.stringify(text) + ')' }]);
    if (action === 'changed') throw new Error('The chat input changed before submission. Check the browser tab.');
    if (action === 'enter') {
      checkPage();
      await sendKeyNoFocus(page, 'Enter');
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      await delay(150, undefined, { signal });
      if (page.isDestroyed() || view?.webContents !== page || browserUrl(page.getURL()) !== url) break;
      const cleared = await page.executeJavaScriptInIsolatedWorld(1001, [{ code:
        'Boolean(globalThis.relayMessageInput?.isConnected && !(globalThis.relayMessageInput.value ?? globalThis.relayMessageInput.innerText ?? "").trim())',
      }]).catch(() => false);
      if (cleared) return { submitted: true, delivery_verified: false, url };
    }
    return { submitted: false, url, error: 'The website did not confirm submission. Check the active tab. Do not claim the message was sent or retry automatically.' };
  }

  async function search(query, options = {}) {
    if (typeof query !== 'string' || !query.trim() || query.length > 300) throw new Error('Enter a search query up to 300 characters.');
    const tab = activeTab;
    for (const provider of ['Google', 'Bing']) {
      const url = new URL(provider === 'Google' ? 'https://www.google.com/search' : 'https://www.bing.com/search');
      url.searchParams.set('q', query.trim());
      try {
        await open(url.href, options);
        if (tab !== activeTab) throw new Error('The browser tab changed during search.');
        const page = await read(0, options.signal, provider);
        if (page.links.length) return { ...page, provider };
      } catch (error) {
        options.signal?.throwIfAborted();
        if (tab !== activeTab || provider === 'Bing') throw error;
      }
    }
    throw new Error('Chromium did not receive readable search results.');
  }

  function getSessionData() {
    const list = [...tabs].map(([id, item]) => {
      const live = item && browserUrl(item.webContents.getURL());
      return { id, url: live || pending.get(id)?.url || '', title: live ? item.webContents.getTitle() : pending.get(id)?.title || '' };
    }).filter((tab) => tab.url);
    return { tabs: list.map(({ url, title }) => ({ url, title })), active: Math.max(0, list.findIndex((tab) => tab.id === activeTab)) };
  }
  function hasLivePages() {
    return [...tabs.values()].some((item) => item && !item.webContents.isDestroyed() && browserUrl(item.webContents.getURL())) || pending.size > 0;
  }
  function restoreSessionData(saved, active, profile) {
    for (const item of tabs.values()) {
      if (!item) continue;
      detachView(item);
      item.webContents.close();
    }
    tabs.clear();
    pending.clear();
    privateTabs.clear();
    wipePrivate();
    view = null;
    links = [];
    controls = undefined;
    const next = partitionFor(profile);
    if (next !== partition) {
      const old = partition;
      partition = next;
      if (!old.startsWith('persist:')) {
        const jar = electronSession.fromPartition(old);
        void jar.clearStorageData().catch(() => {});
        void jar.clearCache().catch(() => {});
      }
    }
    const list = (Array.isArray(saved) ? saved : []).slice(0, 12).filter((tab) => typeof tab?.url === 'string' && browserUrl(tab.url));
    const ids = [];
    for (const tab of list) {
      const id = ++nextTabId;
      ids.push(id);
      tabs.set(id, null);
      const savedState = sanitizeState(tab.state);
      pending.set(id, { url: tab.url, title: String(tab.title ?? '').slice(0, 120), ...(savedState ? { state: savedState } : {}) });
    }
    if (!ids.length) { ids.push(++nextTabId); tabs.set(ids[0], null); }
    activeTab = ids[Math.min(Math.max(Number.isSafeInteger(active) ? active : 0, 0), ids.length - 1)];
    if (sessionId === visibleSessionId) loadPending();
    state();
  }
  function moveTab(id, to) {
    if (!tabs.has(id) || !Number.isSafeInteger(to)) return;
    const ids = [...tabs.keys()].filter((other) => other !== id);
    ids.splice(Math.min(Math.max(to, 0), ids.length), 0, id);
    const entries = ids.map((other) => [other, tabs.get(other)]);
    tabs.clear();
    for (const [other, item] of entries) tabs.set(other, item);
    state();
  }
  function handleTabs({ action, id, after, to, private: makePrivate } = {}) {
    if (action === 'new') {
      newTab({ private: makePrivate === true });
      if (tabs.has(after)) moveTab(activeTab, [...tabs.keys()].indexOf(after) + 1);
    } else if (action === 'reload') {
      const item = tabs.get(id);
      if (item && !item.webContents.isDestroyed() && browserUrl(item.webContents.getURL())) item.webContents.reload();
    } else if (action === 'mute') {
      const item = tabs.get(id);
      if (item && !item.webContents.isDestroyed()) { item.webContents.setAudioMuted(!item.webContents.isAudioMuted()); state(); }
    } else if (action === 'move') moveTab(id, to);
    else if (action === 'duplicate') {
      const source = tabs.get(id);
      const url = (source && !source.webContents.isDestroyed() && browserUrl(source.webContents.getURL())) || pending.get(id)?.url;
      if (!tabs.has(id)) return;
      newTab({ private: privateTabs.has(id) });
      moveTab(activeTab, [...tabs.keys()].indexOf(id) + 1);
      if (url) void open(url).catch(() => {});
    }
    else if (action === 'select') selectTab(id);
    else if (action === 'close') closeTab(id);
    else if (action === 'list') state();
  }
  function destroy() {
    for (const page of devtools.keys()) closeDevTools(page);
    for (const entry of audibleHold.values()) if (entry.timer) clearTimeout(entry.timer);
    audibleHold.clear();
    for (const item of tabs.values()) {
      if (item && !item.webContents.isDestroyed()) {
        detachView(item);
        item.webContents.close();
      }
    }
    tabs.clear();
    pending.clear();
    privateTabs.clear();
    wipePrivate();
    view = null;
    lastAudioKey = '0|0';
    if (!contents.isDestroyed()) contents.send('browser:session-audio', { sessionId, audible: false, muted: false });
  }
  function applyExtensions() {
    return Promise.all([...tabs.values()].map((item) => (item && !item.webContents.isDestroyed() ? extensions.applyToPage(item.webContents) : null)));
  }
  return {
    get partition() { return partition; },
    get page() { return view?.webContents ?? null; },
    syncView, state, toggleSound, loadPending, getSessionData, hasLivePages, restoreSessionData, handleTabs, destroy, preconnect, captureTab, captureAll, applyExtensions,
    toggleDevTools, detachDevTools, dockDevTools, closeDevTools,
    open, prepare, read, follow, back, search, activePage, messageTarget, sendMessage, buttonTarget, clickButton, fieldTarget, typeField,
    privateActive: () => privateTabs.has(activeTab),
    setActor, screenshot, clickAt, typeText, pressKey, scroll, hover, drag, draw, forward, reload, tabAction, waitFor, findText, runScript, inspect,
  };
  }

  function getSession(id = visibleSessionId) {
    const key = String(id || 'default');
    let entry = sessions.get(key);
    if (!entry) {
      entry = createSession(key);
      sessions.set(key, entry);
    }
    return entry;
  }
  function switchSession(id, { tabs: saved, active, profile } = {}) {
    const key = String(id || 'default');
    const existed = sessions.has(key);
    if (key !== visibleSessionId) {
      const previous = sessions.get(visibleSessionId);
      void previous?.captureTab();
      visibleSessionId = key;
      previous?.syncView();
    }
    const current = getSession(key);
    const wantedPartition = partitionFor(profile);
    if ((!existed && Array.isArray(saved) && saved.length) || (!current.hasLivePages() && wantedPartition !== current.partition)) {
      current.restoreSessionData(saved, active, profile);
    } else {
      if (panelOpen) current.loadPending();
      current.syncView();
      current.state();
    }
  }
  function destroySession(id) {
    const key = String(id || '');
    if (!key || !sessions.has(key)) return;
    const target = sessions.get(key);
    sessions.delete(key);
    if (visibleSessionId === key) visibleSessionId = 'default';
    target.syncView();
    const finish = () => { pageState.flushSync(); target.destroy(); };
    Promise.race([target.captureAll({ force: true }), delay(250)]).then(finish, finish);
  }

  function handle(channel, run) {
    contents.ipc.handle('browser:' + channel, (event, argument) => {
      if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid browser request.');
      return run(argument);
    });
  }
  const cookieImport = createCookieImport(() => electronSession.fromPartition(getSession().partition));
  // A still picture of the page, shown in its place while a menu or dialog covers the (native) page view.
  handle('snapshot', async () => {
    const page = getSession().page;
    if (!page || page.isDestroyed() || !browserUrl(page.getURL())) return null;
    const image = await Promise.race([page.capturePage().catch(() => null), delay(800).then(() => null)]);
    return !image || image.isEmpty() ? null : 'data:image/jpeg;base64,' + image.toJPEG(82).toString('base64');
  });
  handle('cookieSources', () => cookieImport.sources());
  handle('importCookies', (request) => cookieImport.import({ id: typeof request?.id === 'string' ? request.id : '', domains: typeof request?.domains === 'string' ? request.domains.slice(0, 600) : '' }));
  handle('clearCookies', () => cookieImport.clear());
  handle('bounds', ({ rect: next, devtools: nextDevtools, panelOpen: opened, opening } = {}) => {
    if (window.isDestroyed() || contents.isDestroyed()) return;
    panelOpen = opened === true;
    const current = getSession();
    const zoom = contents.getZoomFactor() || 1;
    const side = (value) => Math.min(Math.max(Math.round(value * zoom), 1), 8000);
    openingSize = !next && panelOpen && Number.isFinite(opening?.width) && Number.isFinite(opening?.height) ? { width: side(opening.width), height: side(opening.height) } : null;
    if (panelOpen) current.loadPending();
    if (!next) {
      bounds = null;
      devtoolsBounds = null;
      current.syncView();
      return;
    }
    // The page reports CSS pixels; the native view uses window pixels, which differ when the app is zoomed.
    const factor = contents.getZoomFactor() || 1;
    const [maxWidth, maxHeight] = window.getContentSize();
    // Clamp into the window instead of ignoring an out-of-range rectangle: ignoring it left the view
    // where it was, which is how it ended up outside the panel after the window was resized.
    function clampRect(rect) {
      if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null;
      const x = Math.min(Math.max(Math.round(rect.x * factor), 0), Math.max(maxWidth - 1, 0));
      const y = Math.min(Math.max(Math.round(rect.y * factor), 0), Math.max(maxHeight - 1, 0));
      const width = Math.max(1, Math.min(Math.floor(rect.width * factor), maxWidth - x));
      const height = Math.max(1, Math.min(Math.floor(rect.height * factor), maxHeight - y));
      return { x, y, width, height };
    }
    bounds = clampRect(next);
    devtoolsBounds = clampRect(nextDevtools);
    current.syncView();
  });
  handle('open', (url) => getSession().open(url));
  // The mouse button went down on a link: connect to its site, so the click finds the connection ready.
  handle('preconnect', (url) => { const target = browserUrl(url); if (target && !isPrivateUrl(target)) getSession().preconnect(target); });
  // A local HTML file (from a chat card) opens as a new page of this chat's browser.
  const localFiles = createLocalFiles(path.join(app.getPath('userData'), 'browser-local-files.json'));
  // A path typed in the address bar: C:\\Users\\me\\a.pdf, \\\\server\\share\\a.pdf, /home/me/a.pdf, ~/a.pdf or file:///home/me/a.pdf.
  const toPath = (value) => {
    let text = String(value ?? '').trim().replace(/^"(.*)"$/, '$1');
    if (/^file:/i.test(text)) { try { text = require('node:url').fileURLToPath(text); } catch { throw new Error('That file address is not valid.'); } }
    if (text === '~' || text.startsWith('~/')) text = path.join(require('node:os').homedir(), text.slice(1));
    return text;
  };
  handle('openFile', async (file) => getSession().tabAction({ action: 'new', url: await localFiles.urlFor(toPath(file)) }));
  // The "Open file…" entry of the browser menu: a file picker, then the file opens in a new tab.
  handle('openFileDialog', async () => {
    const picked = await dialog.showOpenDialog(window, { title: 'Open file', properties: ['openFile'] });
    if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true };
    await getSession().tabAction({ action: 'new', url: await localFiles.urlFor(picked.filePaths[0]) });
    return { opened: true };
  });
  handle('search', (query) => getSession().search(query));
  // The open tabs of a chat: read them to save them with the chat, switch between live sessions, restore or destroy.
  handle('session', ({ action, sessionId, tabs: saved, active, profile } = {}) => {
    if (action === 'switch') { switchSession(sessionId, { tabs: saved, active, profile }); return; }
    if (action === 'destroy') { destroySession(sessionId); return; }
    if (action === 'get') return getSession(sessionId).getSessionData();
    if (action === 'restore') { getSession(sessionId).restoreSessionData(saved, active, profile); }
  });
  handle('tabs', (req) => getSession(req?.sessionId || visibleSessionId).handleTabs(req));
  handle('toggleSound', (sessionId) => getSession(sessionId || visibleSessionId).toggleSound());
  handle('navigation', (action) => {
    const current = getSession();
    const page = current.page;
    if (!page) return;
    if (action === 'back' && page.navigationHistory.canGoBack()) page.navigationHistory.goBack();
    if (action === 'forward' && page.navigationHistory.canGoForward()) page.navigationHistory.goForward();
    if (action === 'reload' && browserUrl(page.getURL())) page.reload();
    if (action === 'devtools') current.toggleDevTools(page);
  });
  handle('devtools', ({ action, point } = {}) => {
    const current = getSession();
    const page = current.page;
    if (action === 'detach') return current.detachDevTools(page, point);
    else if (action === 'dock') current.dockDevTools(page);
    else if (action === 'close') current.closeDevTools(page);
  });
  // Print, save, find: things the page menu offers for the page on screen.
  handle('page', async (request = {}) => {
    const page = getSession().page;
    if (!page || page.isDestroyed() || !browserUrl(page.getURL())) return { error: 'Open a page first.' };
    if (request.action === 'print') { page.print({ printBackground: true }); return {}; }
    if (request.action === 'save') {
      const base = safeFileName(page.getTitle() || 'page').replace(/\.html?$/i, '');
      const result = await dialog.showSaveDialog(window, { title: 'Save page as', defaultPath: path.join(app.getPath('downloads'), base + '.html'),
        filters: [{ name: 'Web page, complete', extensions: ['html'] }, { name: 'Web page, HTML only', extensions: ['html'] }] });
      if (result.canceled || !result.filePath) return { canceled: true };
      await page.savePage(result.filePath, result.filterIndex === 1 ? 'HTMLOnly' : 'HTMLComplete');
      return { saved: result.filePath };
    }
    if (request.action === 'find') {
      const text = String(request.text ?? '').slice(0, 200);
      if (!text) page.stopFindInPage('clearSelection');
      else page.findInPage(text, { forward: request.forward !== false, findNext: request.next === true });
      return {};
    }
    if (request.action === 'stopFind') page.stopFindInPage('clearSelection');
    return {};
  });
  handle('downloads', (request) => downloads.act(request && typeof request === 'object' ? request : {}));
  handle('extensions', (request) => runExtensionAction(request && typeof request === 'object' ? request : {}, { fromAi: false }));
  // Page zoom of the browser panel: in, out or reset. Returns the new percentage.
  handle('zoom', (action) => {
    const page = getSession().page;
    if (!page || page.isDestroyed()) return 100;
    let level = page.getZoomLevel();
    if (action === 'in') level = Math.min(5, level + 0.5);
    else if (action === 'out') level = Math.max(-3, level - 0.5);
    else if (action === 'reset') level = 0;
    page.setZoomLevel(level);
    void getSession().captureTab(undefined, { force: true });
    return Math.round(Math.pow(1.2, level) * 100);
  });
  const scrollTimer = setInterval(() => {
    if (!panelOpen || window.isDestroyed() || !window.isVisible() || window.isMinimized()) return;
    void sessions.get(visibleSessionId)?.captureTab();
  }, 4000);
  scrollTimer.unref?.();
  const flushStates = () => pageState.flushSync();
  window.on('blur', () => {
    if (panelOpen && !window.isDestroyed()) void sessions.get(visibleSessionId)?.captureTab().finally(flushStates);
  });
  window.on('close', () => {
    for (const entry of sessions.values()) void entry.captureAll({ force: true }).finally(flushStates);
    pageState.flushSync();
  });
  app.on('before-quit', flushStates);
  window.on('closed', () => {
    clearInterval(scrollTimer);
    app.removeListener('before-quit', flushStates);
    pageState.flushSync();
    for (const entry of sessions.values()) entry.destroy();
    sessions.clear();
    if (parkHost && !parkHost.isDestroyed()) { parkHost.destroy(); parkHost = null; }
  });
  const aiFocusMethods = new Set(['open', 'prepare', 'follow', 'back', 'forward', 'reload', 'search', 'clickButton', 'typeField', 'sendMessage', 'clickAt', 'hover', 'drag', 'draw', 'typeText', 'pressKey', 'scroll', 'runScript', 'tabAction', 'screenshot']);
  function withAiFocusGuard(result) {
    if (!result?.then) return result;
    if (aiActionDepth === 0) aiSavedAppFocus = !contents.isDestroyed() && !window.isDestroyed() && window.isFocused() && contents.isFocused();
    aiActionDepth++;
    const release = () => {
      aiActionDepth = Math.max(0, aiActionDepth - 1);
      if (aiActionDepth === 0) {
        if (aiSavedAppFocus && !contents.isDestroyed() && !window.isDestroyed() && window.isFocused() && !contents.isFocused()) {
          contents.focus();
        }
        aiSavedAppFocus = false;
      }
    };
    return result.then((value) => { release(); return value; }, (error) => { release(); throw error; });
  }
  // The AI's way in. A device of the local network is open to the AI only after the user allowed that host (until Relay closes).
  const allowedHosts = new Set();
  const localHost = (url) => (isNetworkUrl(url) ? new URL(url).hostname : null);
  const needsConsent = (url) => { const host = localHost(url); return host && !allowedHosts.has(host) ? host : null; };
  const localNetwork = 'This page is in the user\'s local network and the user has not allowed the AI to use it yet. Call browser_read to ask them.';
  function forAgent(id) {
    const session = () => getSession(id);
    const agent = {};
    for (const method of agentMethods) {
      agent[method] = (...args) => {
        const current = session();
        // Only loads a saved tab; what the AI then does with it is checked by the call that follows.
        if (method === 'setActor') return current.setActor(...args);
        if (method === 'prepare') return current.prepare(...args);
        if (method === 'extensions') return runExtensionAction(args[0], { fromAi: true });
        if (method === 'open' && needsConsent(args[0])) return Promise.reject(new Error(localNetwork));
        if (method === 'tabAction' && needsConsent(args[0]?.url)) return Promise.reject(new Error(localNetwork));
        const closed = () => Boolean(needsConsent(current.page?.getURL() ?? ''));
        // These leave the page or only manage tabs; everything else looks at the page on screen or acts on it.
        // The page offered to the AI along with a message is simply left out.
        if (method === 'activePage' && closed()) return null;
        if (!['open', 'search', 'back', 'forward', 'tabAction', 'privateActive'].includes(method) && closed()) {
          const error = new Error(localNetwork);
          if (['messageTarget', 'buttonTarget', 'fieldTarget'].includes(method)) throw error;
          return Promise.reject(error);
        }
        const rawResult = current[method](...args);
        const result = aiFocusMethods.has(method) ? withAiFocusGuard(rawResult) : rawResult;
        // A redirect, a link or the history may have led there: its title and content stay with the user.
        return result?.then ? result.then((value) => {
          if (method === 'tabAction') return { ...value, tabs: value.tabs.map((tab) => (needsConsent(tab.url) ? { ...tab, url: '', title: 'Local network page' } : tab)) };
          if (closed()) throw new Error(localNetwork);
          return value;
        }) : result;
      };
    }
    // The host the user has to be asked about before a call for this address (or for the page on screen).
    agent.localTarget = (url) => needsConsent(url ?? session().page?.getURL() ?? '');
    agent.allowLocal = (host) => { allowedHosts.add(host); };
    return agent;
  }
  const api = { forSession: forAgent };
  for (const method of [...agentMethods, 'localTarget', 'allowLocal']) api[method] = (...args) => forAgent()[method](...args);
  return api;
}

module.exports = { attachBrowser, isLocalUrl, partitionFor };
