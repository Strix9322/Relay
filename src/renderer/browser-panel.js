const browserPanel = document.getElementById('browser-panel');
const browserSurface = document.getElementById('browser-surface');
const browserPageSurface = document.getElementById('browser-page-surface');
const browserDevtoolsDock = document.getElementById('browser-devtools-dock');
const browserDevtoolsSurface = document.getElementById('browser-devtools-surface');
const browserDevtools = document.getElementById('browser-devtools');
let browserDevtoolsState = 'closed';
const browserToggle = document.getElementById('toggle-browser');
const browserAddress = document.getElementById('browser-url');
const browserStatus = document.getElementById('browser-status');
const browserBack = document.getElementById('browser-back');
const browserForward = document.getElementById('browser-forward');
const browserReload = document.getElementById('browser-reload');
const browserTabs = document.getElementById('browser-tabs');
const browserEmpty = document.getElementById('browser-empty');
const browserExpand = document.getElementById('browser-expand');
const browserBridge = window.relayBrowser;
const browserSearchEngines = {
  google: 'https://www.google.com/search',
  bing: 'https://www.bing.com/search',
  duckduckgo: 'https://duckduckgo.com/',
};
const browserSearchKey = 'relay-browser-search-engine';
const browserHistoryEnabledKey = 'relay-browser-history-enabled';
let browserLayout = 0;
const browserFreeze = document.getElementById('browser-freeze');
let browserFrozen = false;
let browserFreezeToken = 0;
let browserTabId;

function syncBrowserBounds() {
  cancelAnimationFrame(browserLayout);
  browserLayout = requestAnimationFrame(() => {
    const { x, y, width, height } = browserSurface.getBoundingClientRect();
    // The page view is a native layer above the interface: it is hidden for modal dialogs, and for
    // pop-ups only when they actually overlap it (the usage or thinking menus sit over the chat).
    const overlapped = [...document.querySelectorAll(':popover-open:not(#toasts)')].some((popup) => {
      const box = popup.getBoundingClientRect();
      return box.right > x && box.left < x + width && box.bottom > y && box.top < y + height;
    });
    const dialogOpen = Boolean(document.querySelector('dialog[open]'));
    const blocked = browserPanel.hidden || browserPanel.dataset.animating || browserPanel.dataset.settings === 'on' || overlapped || dialogOpen || document.querySelector('.workspace[data-resizing]') || document.body.dataset.tabDrag || document.body.dataset.home || document.body.dataset.tabSwitch;
    const measure = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return width >= 1 && height >= 1 ? { x: Math.round(x), y: Math.round(y), width: Math.ceil(width), height: Math.ceil(height) } : null;
    };
    const rect = blocked ? null : measure(browserPageSurface);
    const devtools = rect && !browserDevtoolsDock.hidden ? measure(browserDevtoolsSurface) : null;
    // While the panel slides in the page cannot be shown yet, but it can already be drawn at the size it will have.
    const opening = browserPanel.dataset.animating === 'in' && !dialogOpen && !document.body.dataset.home && browserPanel.dataset.settings !== 'on' ? measure(browserPageSurface) : null;
    const send = (value) => browserBridge.bounds({ rect: value, devtools: value ? devtools : null, panelOpen: !browserPanel.hidden, opening }).catch(showBrowserError);
    // While a menu or dialog covers the page, a picture of the page takes its place, so it does not vanish.
    const coverable = !browserPanel.hidden && !browserPanel.dataset.animating && (overlapped || dialogOpen) && width >= 1 && height >= 1;
    if (browserPanel.hidden || !blocked && !browserFrozen) {
      if (browserPanel.hidden) {
        browserFrozen = false;
        browserFreezeToken++;
        browserFreeze.hidden = true;
      }
      void send(rect);
      return;
    }
    if (coverable) {
      if (browserFrozen) return;
      browserFrozen = true;
      const token = ++browserFreezeToken;
      browserBridge.snapshot().then((url) => {
        if (token !== browserFreezeToken) return;
        if (url) { browserFreeze.src = url; browserFreeze.hidden = false; }
        void send(null);
      }).catch(() => { if (token === browserFreezeToken) void send(null); });
      return;
    }
    if (!blocked && browserFrozen) {
      browserFrozen = false;
      browserFreezeToken++;
      void send(rect).then(() => setTimeout(() => { if (!browserFrozen) browserFreeze.hidden = true; }, 90));
      return;
    }
    if (browserFrozen) { browserFrozen = false; browserFreezeToken++; browserFreeze.hidden = true; }
    void send(rect);
  });
}

// The message bar can be dismissed with its X; the X follows the bar's visibility.
const browserStatusClose = document.getElementById('browser-status-close');
const syncStatusClose = () => { browserStatusClose.hidden = browserStatus.hidden; syncBrowserBounds(); };
new MutationObserver(syncStatusClose).observe(browserStatus, { attributes: true, attributeFilter: ['hidden'] });
browserStatusClose.addEventListener('click', () => {
  browserStatus.textContent = '';
  browserStatus.hidden = true;
});

function showBrowserError(error) {
  browserStatus.textContent = typeof error === 'string' ? error : aiError(error);
  browserStatus.hidden = !browserStatus.textContent;
}

// Hides the panel at once (no slide), for when the whiteboard takes its place.
window.hideBrowserNow = () => {
  browserPanel._slide?.cancel();
  browserPanel.classList.remove('sliding');
  browserPanel.style.removeProperty('--slide-w');
  delete browserPanel.dataset.animating;
  browserPanel.hidden = true;
  browserToggle.setAttribute('aria-expanded', 'false');
  syncBrowserBounds();
};

function showBrowser(visible) {
  browserToggle.setAttribute('aria-expanded', String(visible));
  if (visible === !browserPanel.hidden && !browserPanel.classList.contains('sliding')) { syncBrowserBounds(); return; }
  const swapped = visible && !window.relayKeepPanels && [
    Boolean(window.hideVmNow?.()),
    Boolean(window.hideViewerNow?.()),
    Boolean(window.hideOfficeNow?.()),
    document.body.dataset.board === 'on' && typeof window.hideBoardNow === 'function' ? (window.hideBoardNow(), true) : false,
  ].some(Boolean);
  if (swapped) {
    // Another side panel handed its place over: no second slide, the browser just fades in at the same width.
    browserPanel.dataset.animating = 'in';
    syncBrowserBounds();
    void window.slidePanel(browserPanel, true, { fade: true }).then(() => {
      delete browserPanel.dataset.animating;
      syncBrowserBounds();
    });
    return;
  }
  // The page view is a native layer, so it is hidden while the panel slides and shown when it has settled.
  browserPanel.dataset.animating = visible ? 'in' : 'out';
  syncBrowserBounds();
  void window.slidePanel(browserPanel, visible).then(() => {
    delete browserPanel.dataset.animating;
    syncBrowserBounds();
  });
}

browserToggle.addEventListener('click', () => {
  showBrowser(browserPanel.hidden);
  if (!browserPanel.hidden) browserAddress.focus();
});
document.getElementById('browser-close').addEventListener('click', () => showBrowser(false));
browserExpand.addEventListener('click', () => {
  const expanded = browserPanel.toggleAttribute('data-expanded');
  browserExpand.setAttribute('aria-pressed', String(expanded));
  browserExpand.setAttribute('aria-label', expanded ? 'Restore browser panel' : 'Expand browser');
  browserExpand.querySelector('i').className = expanded ? 'ph ph-arrows-in-simple' : 'ph ph-arrows-out-simple';
  syncBrowserBounds();
});
document.getElementById('browser-new-tab').addEventListener('click', () => {
  void browserBridge.tabs({ action: 'new' }).then(() => browserAddress.focus(), showBrowserError);
});
browserBridge.onReveal(() => showBrowser(true));
// The open pages belong to the chat: they are kept on the conversation, saved with it and put back when it is opened.
let restoringBrowser = false;
let browserSaveTimer;
// A browser tab of its own (see tabs.js) keeps its pages itself; the conversation then neither saves nor restores them.
let lastBrowserState = { tabs: [], activeTab: null };
window.relayBrowserSession = {
  bound: false,
  sessionId: 'default',
  profile: 'default', // the cookie jar the pages use: default, profile:<name> or private:<id>
  snapshot() {
    const open = lastBrowserState.tabs.filter((tab) => tab.url && !tab.private);
    return { tabs: open.map(({ url, title }) => ({ url, title })), active: Math.max(0, open.findIndex((tab) => tab.id === lastBrowserState.activeTab)) };
  },
  async switchSession(sessionId, saved, profile = 'default') {
    restoringBrowser = true;
    const id = String(sessionId || 'default');
    window.relayBrowserSession.sessionId = id;
    window.relayBrowserSession.profile = profile;
    try { await browserBridge.session({ action: 'switch', sessionId: id, tabs: saved?.tabs ?? [], active: saved?.active ?? 0, profile }); }
    catch { /* the browser keeps whatever it had */ }
    finally { restoringBrowser = false; }
  },
  async destroySession(sessionId) {
    if (!sessionId) return;
    window.relayBrowserAudio?.delete(String(sessionId));
    document.dispatchEvent(new CustomEvent('relay:browser-audio', { detail: { sessionId: String(sessionId) } }));
    try { await browserBridge.session({ action: 'destroy', sessionId: String(sessionId) }); } catch { /* best effort */ }
  },
  async restore(saved, profile = 'default') {
    restoringBrowser = true;
    window.relayBrowserSession.profile = profile;
    try { await browserBridge.session({ action: 'restore', sessionId: window.relayBrowserSession.sessionId, tabs: saved?.tabs ?? [], active: saved?.active ?? 0, profile }); }
    catch { /* the browser keeps whatever it had */ }
    finally { restoringBrowser = false; }
  },
};
function trackBrowserTabs(tabs, activeTab) {
  lastBrowserState = { tabs, activeTab };
  if (restoringBrowser || window.relayBrowserSession.bound || typeof currentConversation === 'undefined' || currentConversation.incognito) return;
  const open = tabs.filter((tab) => tab.url && !tab.private);
  const next = open.length ? { tabs: open.map(({ url, title }) => ({ url, title })), active: Math.max(0, open.findIndex((tab) => tab.id === activeTab)) } : undefined;
  if (JSON.stringify(next) === JSON.stringify(currentConversation.browser)) return;
  currentConversation.browser = next;
  clearTimeout(browserSaveTimer);
  browserSaveTimer = setTimeout(() => saveConversations(), 800);
}
// Called when another chat is opened: swaps the browser tabs for that chat's saved ones.
async function restoreBrowserTabs(saved, hadTabs) {
  if (window.relayBrowserSession.bound || (!saved?.tabs?.length && !hadTabs)) return;
  restoringBrowser = true;
  window.relayBrowserSession.profile = 'default';
  try { await browserBridge.session({ action: 'restore', sessionId: window.relayBrowserSession.sessionId, tabs: saved?.tabs ?? [], active: saved?.active ?? 0, profile: 'default' }); }
  catch { /* the browser keeps whatever it had */ }
  finally { restoringBrowser = false; }
}

const browserAudioBySession = (window.relayBrowserAudio ??= new Map());
function updateSessionAudio(sessionId, audible, muted) {
  if (!sessionId) return;
  const key = String(sessionId);
  const prev = browserAudioBySession.get(key);
  if (prev && prev.audible === audible && prev.muted === muted) return;
  if (!audible && !muted) browserAudioBySession.delete(key);
  else browserAudioBySession.set(key, { audible, muted });
  document.dispatchEvent(new CustomEvent('relay:browser-audio', { detail: { sessionId: key } }));
}
window.relayToggleBrowserSound = (sessionId) => {
  const target = sessionId || window.relayBrowserSession?.sessionId;
  if (browserBridge.toggleSound) {
    void browserBridge.toggleSound(target).catch(showBrowserError);
    return;
  }
  const activePlaying = (lastBrowserState.tabs ?? []).filter((page) => page.audible && !page.muted).map((page) => page.id);
  const activeMuted = (lastBrowserState.tabs ?? []).filter((page) => page.muted).map((page) => page.id);
  for (const id of activePlaying.length ? activePlaying : activeMuted) void browserBridge.tabs({ action: 'mute', id }).catch(showBrowserError);
};
browserBridge.onSessionAudio?.((info) => {
  if (!info?.sessionId) return;
  updateSessionAudio(info.sessionId, Boolean(info.audible), Boolean(info.muted));
});

browserBridge.onState(({ sessionId, url, back, forward, loading, error, tabs, activeTab, devtools = 'closed' }) => {
  if (error) { showBrowserError(error); return; }
  trackBrowserTabs(tabs, activeTab);
  window.relayBrowserVisit?.(tabs, activeTab);
  if (tabs?.some((tab) => tab.url)) window.relayChatTools?.onBrowserUsed?.();
  if (activeTab !== browserTabId) showBrowserError('');
  if (activeTab !== browserTabId || document.activeElement !== browserAddress) browserAddress.value = url;
  browserTabId = activeTab;
  browserEmpty.hidden = Boolean(url);
  browserBack.disabled = !back;
  browserForward.disabled = !forward;
  browserReload.disabled = !url;
  browserDevtools.disabled = !url;
  browserDevtools.setAttribute('aria-pressed', String(devtools !== 'closed'));
  if (browserDevtoolsState !== devtools) {
    browserDevtoolsState = devtools;
    browserDevtoolsDock.hidden = devtools !== 'docked';
    syncBrowserBounds();
  }
  browserPanel.setAttribute('aria-busy', String(Boolean(loading)));
  // The browser's tab in the strip shows a speaker too while any page of it plays sound.
  const playing = tabs.filter((page) => page.audible && !page.muted).map((page) => page.id);
  const silenced = tabs.filter((page) => page.muted).map((page) => page.id);
  const audible = playing.length > 0;
  const muted = !audible && silenced.length > 0;
  updateSessionAudio(sessionId || window.relayBrowserSession?.sessionId, audible, muted);
  if (window.relayBrowserAudible !== audible || window.relayBrowserMuted !== muted) {
    window.relayBrowserAudible = audible;
    window.relayBrowserMuted = muted;
    document.dispatchEvent(new CustomEvent('relay:browser-audio', { detail: { sessionId: sessionId || window.relayBrowserSession?.sessionId } }));
  }
  const signature = JSON.stringify([activeTab, tabs]);
  if (browserTabs.dataset.state === signature) return;
  browserTabs.dataset.state = signature;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const tabSoundState = (browserTabs._soundState ??= new Map());
  const tabSoundExit = (browserTabs._soundExit ??= new Map());
  const tabSoundEnter = (browserTabs._soundEnter ??= new Map());
  const now = Date.now();
  const liveIds = new Set(tabs.map((page) => page.id));
  for (const id of [...tabSoundState.keys()]) if (!liveIds.has(id)) tabSoundState.delete(id);
  for (const id of [...tabSoundExit.keys()]) if (!liveIds.has(id)) tabSoundExit.delete(id);
  for (const id of [...tabSoundEnter.keys()]) if (!liveIds.has(id)) tabSoundEnter.delete(id);
  const soundSvg = '<svg class="tab-sound-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.2h2.7L9.5 5v10l-3.8-3.2H3z"/><path class="wave w1" d="M12.6 7.4a3.6 3.6 0 0 1 0 5.2"/><path class="wave w2" d="M15 5.2a6.6 6.6 0 0 1 0 9.6"/></svg>';
  browserTabs.replaceChildren(...tabs.map((page) => {
    const { id, title, private: hidden } = page;
    const tab = document.createElement('div');
    tab.className = 'browser-tab';
    tab.dataset.ids = String(id); // lets the tab animation know which tab is new and which only moved
    if (hidden) tab.dataset.private = '';
    const select = document.createElement('button');
    select.type = 'button';
    select.className = 'browser-tab-title';
    select.textContent = select.title = title;
    if (hidden) { const mark = document.createElement('i'); mark.className = 'ph ph-detective tab-private-mark'; mark.setAttribute('aria-hidden', 'true'); select.prepend(mark); select.title = title + ' (private)'; }
    if (id === activeTab) select.setAttribute('aria-current', 'true');
    select.addEventListener('click', () => void browserBridge.tabs({ action: 'select', id }).catch(showBrowserError));
    // A page that makes sound (or is muted) shows a speaker next to its name; a click mutes or unmutes it.
    const nextSound = page.muted ? 'muted' : page.audible ? 'playing' : '';
    const prevSound = tabSoundState.get(id) || '';
    tabSoundState.set(id, nextSound);
    let speaker = null;
    if (nextSound) {
      tabSoundExit.delete(id);
      if (!prevSound && !reducedMotion) tabSoundEnter.set(id, now);
      const enterAt = tabSoundEnter.get(id);
      speaker = document.createElement('button');
      speaker.type = 'button';
      speaker.className = 'tab-sound';
      speaker.dataset.state = nextSound;
      if (enterAt && now - enterAt < 240) {
        speaker.dataset.anim = 'in';
        if (now - enterAt > 0) speaker.style.animationDelay = `-${now - enterAt}ms`;
        speaker.addEventListener('animationend', () => { tabSoundEnter.delete(id); delete speaker.dataset.anim; speaker.style.animationDelay = ''; }, { once: true });
      } else {
        tabSoundEnter.delete(id);
      }
      speaker.title = page.muted ? 'Unmute tab' : 'Mute tab';
      speaker.setAttribute('aria-label', speaker.title);
      speaker.innerHTML = page.muted ? '<i class="ph ph-speaker-slash" aria-hidden="true"></i>' : soundSvg;
      speaker.addEventListener('click', (event) => { event.stopPropagation(); void browserBridge.tabs({ action: 'mute', id }).catch(showBrowserError); });
    } else if (!reducedMotion) {
      tabSoundEnter.delete(id);
      if (prevSound) tabSoundExit.set(id, { state: prevSound, at: now });
      const exiting = tabSoundExit.get(id);
      if (exiting && now - exiting.at < 220) {
        speaker = document.createElement('button');
        speaker.type = 'button';
        speaker.className = 'tab-sound';
        speaker.dataset.state = exiting.state;
        speaker.dataset.anim = 'out';
        speaker.tabIndex = -1;
        speaker.setAttribute('aria-hidden', 'true');
        if (now - exiting.at > 0) speaker.style.animationDelay = `-${now - exiting.at}ms`;
        speaker.innerHTML = exiting.state === 'muted' ? '<i class="ph ph-speaker-slash" aria-hidden="true"></i>' : soundSvg;
        speaker.addEventListener('animationend', () => { tabSoundExit.delete(id); speaker.remove(); }, { once: true });
      } else {
        tabSoundExit.delete(id);
      }
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-button';
    close.setAttribute('aria-label', 'Close tab: ' + title);
    const icon = document.createElement('i');
    icon.className = 'ph ph-x';
    icon.setAttribute('aria-hidden', 'true');
    close.append(icon);
    // Closing the last page closes the browser itself (its tab goes away), like closing the last tab of a window.
    close.addEventListener('click', () => {
      if (tabs.length <= 1) { document.getElementById('browser-close').click(); return; }
      window.relayPageTabs?.remember(page);
      void browserBridge.tabs({ action: 'close', id }).catch(showBrowserError);
    });
    if (window.relayPageTabs?.pinned.has(id)) tab.dataset.pinned = '';
    tab.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); window.relayPageTabs?.menu(page, tabs, event); });
    tab.append(select, ...(speaker ? [speaker] : []), close);
    return tab;
  }));
  window.relayPageTabs?.forget(tabs);
});
browserTabs.addEventListener('wheel', (event) => {
  if (!event.deltaY || event.shiftKey || browserTabs.scrollWidth <= browserTabs.clientWidth) return;
  event.preventDefault();
  browserTabs.scrollLeft += event.deltaY;
}, { passive: false });
void browserBridge.tabs({ action: 'list' }).catch(showBrowserError);
document.getElementById('browser-address').addEventListener('submit', (event) => {
  event.preventDefault();
  const address = browserAddress.value.trim();
  if (!address) return;
  // Addresses of this computer and the local network open over http, as typed: an IP, localhost, router.lan, nas:8080, router/
  const local = /^(?:(?:[\w-]+\.)*localhost|(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)|\[[\da-f:.]+\]|(?:[\w-]+\.)+(?:local|lan|home|internal|home\.arpa))(?::\d{1,5})?(?:[/?#]\S*)?$|^[a-z][\w-]*(?::\d{2,5}(?:[/?#]\S*)?|\/)$/i.test(address);
  const scheme = !local && /^[a-z][\w+.-]*:/i.test(address);
  const host = /^[^\s/]+\.[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?$/i.test(address);
  showBrowserError('');
  browserAddress.blur();
  // A path on this computer opens the file instead of searching for it.
  if (/^file:\/\//i.test(address) || /^(?:[a-z]:[\\/]|\\\\[^\\/]|\/(?!\/)|~\/)/i.test(address)) {
    showBrowser(true);
    void browserBridge.openFile(address).catch(showBrowserError);
    return;
  }
  let url;
  if (scheme || host || local) {
    url = scheme ? address : (local ? 'http://' : 'https://') + address;
  } else {
    const engine = localStorage.getItem(browserSearchKey);
    const search = new URL(Object.hasOwn(browserSearchEngines, engine) ? browserSearchEngines[engine] : browserSearchEngines.google);
    search.searchParams.set('q', address);
    url = search.href;
  }
  const request = browserBridge.open(url);
  void request.catch(showBrowserError);
});
for (const [button, action] of [[browserBack, 'back'], [browserForward, 'forward'], [browserReload, 'reload'], [browserDevtools, 'devtools']]) {
  button.addEventListener('click', () => {
    showBrowser(true);
    showBrowserError('');
    void browserBridge.navigate(action).catch(showBrowserError);
  });
}
const devtoolsAction = (action, point) => void browserBridge.devtools({ action, point }).catch(showBrowserError);
document.getElementById('browser-devtools-detach').addEventListener('click', () => devtoolsAction('detach'));
document.getElementById('browser-devtools-close').addEventListener('click', () => devtoolsAction('close'));
const devtoolsGrip = document.getElementById('browser-devtools-grip');
devtoolsGrip.addEventListener('pointerdown', (event) => {
  if (event.button === 0 && event.isPrimary) devtoolsGrip.setPointerCapture(event.pointerId);
});
devtoolsGrip.addEventListener('pointerup', (event) => {
  if (!devtoolsGrip.hasPointerCapture(event.pointerId)) return;
  const { clientX, clientY, screenX, screenY } = event;
  if (clientX < 0 || clientY < 0 || clientX >= innerWidth || clientY >= innerHeight)
    devtoolsAction('detach', { x: screenX, y: screenY });
});
window.addEventListener('keydown', (event) => {
  if (!browserPanel.hidden && !browserDevtools.disabled && (event.key === 'F12' ||
      ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'i'))) {
    event.preventDefault();
    browserDevtools.click();
  }
});
const browserResizeObserver = new ResizeObserver(syncBrowserBounds);
browserResizeObserver.observe(browserSurface);
browserResizeObserver.observe(browserPageSurface);
browserResizeObserver.observe(browserDevtoolsSurface);
// The panel can move without changing size (sidebar, window resize, zoom, overlay layouts), which a
// ResizeObserver does not report, so poll position lightly only while the browser panel is visible.
let lastSurface = '';
let surfaceWatchTimer = 0;
function stopSurfaceWatch() {
  if (!surfaceWatchTimer) return;
  clearInterval(surfaceWatchTimer);
  surfaceWatchTimer = 0;
}
function checkSurfacePosition() {
  if (browserPanel.hidden || document.hidden) {
    lastSurface = '';
    stopSurfaceWatch();
    return;
  }
  if (browserPanel.dataset.animating) return;
  const { x, y, width, height } = browserSurface.getBoundingClientRect();
  const key = [x, y, width, height, devicePixelRatio].map((value) => Math.round(value * 10)).join() + '|' + document.querySelectorAll(':popover-open:not(#toasts), dialog[open]').length;
  if (key !== lastSurface) { lastSurface = key; syncBrowserBounds(); }
}
function syncSurfaceWatch() {
  if (browserPanel.hidden || document.hidden) { lastSurface = ''; stopSurfaceWatch(); return; }
  if (!surfaceWatchTimer) surfaceWatchTimer = setInterval(checkSurfacePosition, 160);
}
new MutationObserver(syncSurfaceWatch).observe(browserPanel, { attributes: true, attributeFilter: ['hidden'] });
document.addEventListener('visibilitychange', syncSurfaceWatch);
syncSurfaceWatch();
addEventListener('resize', syncBrowserBounds);
new MutationObserver((records) => {
  if (records.some((record) => record.attributeName === 'data-resizing' || record.target?.tagName === 'DIALOG')) syncBrowserBounds();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'data-resizing'] });
document.addEventListener('toggle', syncBrowserBounds, true);

// Import cookies from browsers on this computer.
(() => {
  const popover = document.getElementById('cookie-popover');
  const button = document.getElementById('browser-cookies');
  const select = document.getElementById('cookie-source');
  const domains = document.getElementById('cookie-domains');
  const importButton = document.getElementById('cookie-import');
  const clearButton = document.getElementById('cookie-clear');
  const status = document.getElementById('cookie-status');
  const say = (text, kind) => { status.textContent = text; status.dataset.kind = kind ?? ''; };
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  // Opened from the toolbar button, the window stands under that button (not under the settings row that opened it last time).
  button.addEventListener('click', () => { window._cookieAnchor = button; });

  popover.addEventListener('beforetoggle', async (event) => {
    if (event.newState !== 'open') return;
    const box = (window._cookieAnchor?.isConnected ? window._cookieAnchor : button).getBoundingClientRect();
    // Start at the button's left edge and stay fully on screen, wherever the button sits in the toolbar.
    const width = Math.min(340, window.innerWidth - 24);
    const top = Math.round(box.bottom + 6);
    popover.style.top = top + 'px';
    popover.style.left = Math.max(8, Math.min(Math.round(box.left), window.innerWidth - width - 8)) + 'px';
    popover.style.right = 'auto';
    popover.style.maxHeight = Math.max(160, window.innerHeight - top - 8) + 'px';
    popover.style.overflowY = 'auto';
    say('');
    try {
      const sources = await browserBridge.cookieSources();
      select.replaceChildren(...sources.map((source) => Object.assign(document.createElement('option'), { value: source.id, textContent: `${source.browser} · ${source.profile}${source.locked ? ' · running' : ''}` })));
      // A browser that is not running can be read right away, so that one is offered first.
      const ready = sources.find((source) => !source.locked);
      if (ready) select.value = ready.id;
      importButton.disabled = !sources.length;
      if (!sources.length) say('No supported browser profile found. Chrome, Edge, Brave, Vivaldi (Windows) and Firefox are supported.');
    } catch (error) { say(aiError(error), 'error'); }
    syncBrowserBounds();
  });
  popover.addEventListener('toggle', () => syncBrowserBounds());

  importButton.addEventListener('click', async () => {
    if (!select.value) return;
    importButton.disabled = true;
    say('Importing…');
    try {
      const importFrom = (closeBrowser) => browserBridge.importCookies({ id: select.value, domains: domains.value, closeBrowser });
      let result;
      try { result = await importFrom(false); }
      catch (error) {
        const locked = /\[relay-locked:([^\]]+)\]/.exec(String(error?.message ?? error));
        if (!locked) throw error;
        const name = locked[1];
        if (!await window.relayConfirm(`Relay can close ${name}, copy the cookies, and open ${name} again with your tabs restored.`, { title: `${name} keeps its cookie file locked`, ok: 'Continue' })) {
          say(`Cancelled. Close ${name} yourself and try again, or import from a browser that is not running.`, 'error');
          importButton.disabled = false;
          return;
        }
        say(`Closing ${name} and importing…`);
        result = await importFrom(true);
      }
      const notes = [];
      if (result.protectedCount) notes.push(`${plural(result.protectedCount, 'cookie is', 'cookies are')} protected by Chrome's app-bound encryption and cannot be copied (Firefox profiles have no such limit).`);
      if (result.failed + result.rejected) notes.push(`${result.failed + result.rejected} could not be read or were refused.`);
      say(result.imported ? `Imported ${plural(result.imported, 'cookie', 'cookies')} from ${result.browser}. ${notes.join(' ')}`.trim()
        : result.matched ? `Nothing could be imported. ${notes.join(' ')}`.trim() : 'No cookies matched.', result.imported ? 'ok' : 'error');
      if (result.imported) void browserBridge.navigate('reload').catch(() => {});
    } catch (error) { say(aiError(error), 'error'); }
    importButton.disabled = false;
  });

  clearButton.addEventListener('click', async () => {
    try {
      await browserBridge.clearCookies();
      say('All cookies in Relay\'s browser were removed.', 'ok');
      void browserBridge.navigate('reload').catch(() => {});
    } catch (error) { say(aiError(error), 'error'); }
  });
})();

// Downloads, the browser menu (hamburger), find in page, history, bookmarks and profiles: next to the address field.
(() => {
  const bridge = window.relayBrowser;
  if (!bridge?.downloads) return;
  const $ = (id) => document.getElementById(id);
  const downloadsPop = $('downloads-popover');
  const downloadsButton = $('browser-downloads');
  const settingsButton = $('browser-settings');
  const dot = $('browser-downloads-dot');
  const list = $('downloads-list');
  let items = [];
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered */ } };
  const clip = (text, size = 46) => (String(text ?? '').length > size ? String(text).slice(0, size - 1) + '…' : String(text ?? ''));
  const here = () => lastBrowserState.tabs.find((tab) => tab.id === lastBrowserState.activeTab) ?? null;

  // ----- Downloads -----
  function place(popover, anchor) {
    const box = anchor.getBoundingClientRect();
    const width = popover.getBoundingClientRect().width || 300;
    popover.style.top = Math.round(box.bottom + 6) + 'px';
    popover.style.left = Math.max(8, Math.min(Math.round(box.right - width), window.innerWidth - width - 8)) + 'px';
    popover.style.maxHeight = Math.max(160, window.innerHeight - box.bottom - 14) + 'px';
  }
  const settingsPop = $('browser-settings-popover');
  const searchEngine = $('browser-search-engine');
  const rememberHistory = $('browser-remember-history');
  settingsPop.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const engine = localStorage.getItem(browserSearchKey);
    searchEngine.value = Object.hasOwn(browserSearchEngines, engine) ? engine : 'google';
    rememberHistory.checked = localStorage.getItem(browserHistoryEnabledKey) !== 'false';
    place(settingsPop, settingsButton);
  });
  searchEngine.addEventListener('change', () => localStorage.setItem(browserSearchKey, searchEngine.value));
  rememberHistory.addEventListener('change', () => localStorage.setItem(browserHistoryEnabledKey, String(rememberHistory.checked)));
  downloadsPop.addEventListener('beforetoggle', (event) => { if (event.newState === 'open') place(downloadsPop, downloadsButton); });
  downloadsPop.addEventListener('toggle', (event) => { downloadsButton.setAttribute('aria-expanded', String(event.newState === 'open')); syncBrowserBounds(); });

  const size = (bytes) => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : bytes < 1073741824 ? (bytes / 1048576).toFixed(1) + ' MB' : (bytes / 1073741824).toFixed(2) + ' GB';
  const symbol = (name) => { const node = document.createElement('i'); node.className = 'ph ph-' + name; node.setAttribute('aria-hidden', 'true'); return node; };
  function action(name, title, request) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon-button';
    button.title = button.ariaLabel = title;
    button.append(symbol(name));
    button.addEventListener('click', () => void bridge.downloads(request).then(render, showBrowserError));
    return button;
  }
  function render(next) {
    if (Array.isArray(next)) items = next;
    dot.hidden = !items.some((entry) => entry.state === 'progressing');
    list.replaceChildren(...(items.length ? items.map((entry) => {
      const row = document.createElement('div');
      row.className = 'download';
      row.dataset.state = entry.state;
      const text = document.createElement('div');
      text.className = 'download-text';
      const name = document.createElement('strong');
      name.textContent = name.title = entry.name;
      const meta = document.createElement('small');
      const percent = entry.total > 0 ? Math.min(100, Math.round(entry.received / entry.total * 100)) : null;
      meta.textContent = entry.state === 'progressing' ? (percent === null ? size(entry.received) : `${size(entry.received)} of ${size(entry.total)} · ${percent}%`)
        : entry.state === 'completed' ? [size(entry.received), entry.from, entry.risky ? 'program file: not opened from here' : ''].filter(Boolean).join(' · ')
        : entry.state === 'cancelled' ? 'Cancelled' : 'Failed';
      meta.dataset.state = entry.state;
      text.append(name, meta);
      if (entry.state === 'progressing') {
        const bar = document.createElement('progress');
        bar.max = 100;
        if (percent !== null) bar.value = percent;
        text.append(bar);
      }
      const actions = document.createElement('div');
      actions.className = 'download-actions';
      if (entry.state === 'progressing') actions.append(action('x', 'Cancel', { action: 'cancel', id: entry.id }));
      else {
        // As in Chrome: try a failed file again, open a finished one or show it in its folder; removing from the list is the quiet last button.
        if (entry.state !== 'completed' && entry.retry) actions.append(action('arrow-clockwise', 'Try again', { action: 'retry', id: entry.id }));
        if (entry.state === 'completed') {
          if (!entry.risky) actions.append(action('arrow-square-out', 'Open', { action: 'open', id: entry.id }));
          actions.append(action('folder-open', 'Show in folder', { action: 'show', id: entry.id }));
        }
        actions.append(action('x', 'Remove from the list', { action: 'remove', id: entry.id }));
      }
      const kind = entry.risky ? 'app-window' : /.(png|jpe?g|gif|webp|svg)$/i.test(entry.name) ? 'file-image' : /.pdf$/i.test(entry.name) ? 'file-pdf' : /.(zip|rar|7z|tar|gz)$/i.test(entry.name) ? 'file-zip' : 'file';
      row.append(symbol(kind), text, actions);
      return row;
    }) : [Object.assign(document.createElement('p'), { className: 'downloads-empty', textContent: 'No downloads yet.' })]));
  }
  bridge.onDownloads((next) => render(next));
  void bridge.downloads({ action: 'list' }).then(render, () => {});
  const openDownloads = () => { if (!downloadsPop.matches(':popover-open')) downloadsPop.showPopover(); };
  downloadsButton.addEventListener('click', () => { if (downloadsPop.matches(':popover-open')) downloadsPop.hidePopover(); else openDownloads(); });
  $('downloads-folder').addEventListener('click', () => void bridge.downloads({ action: 'folder' }));
  $('downloads-clear').addEventListener('click', () => void bridge.downloads({ action: 'clear' }).then(render, showBrowserError));

  // ----- Extensions & Built-in Dark Mode -----
  const extPop = $('extensions-popover');
  const extButton = $('browser-extensions');
  const extList = $('extensions-list');
  const extQuickList = $('extensions-quick-list');
  const extForm = $('extension-form');
  const darkButton = $('browser-dark-mode');
  let extensionsState = [];
  if (extPop && extButton && bridge.extensions) {
    extPop.addEventListener('beforetoggle', (event) => { if (event.newState === 'open') place(extPop, extButton); });
    extPop.addEventListener('toggle', (event) => {
      extButton.setAttribute('aria-expanded', String(event.newState === 'open'));
      syncBrowserBounds();
    });
    const openExtensions = () => {
      if (extPop.matches(':popover-open')) extPop.hidePopover();
      window.openBrowserSettings?.('extensions');
    };
    extButton.addEventListener('click', (event) => {
      if (event.detail > 0) extButton.blur();
      if (extPop.matches(':popover-open')) extPop.hidePopover();
      else extPop.showPopover();
    });
    $('extensions-quick-settings')?.addEventListener('click', openExtensions);
    $('extensions-quick-new')?.addEventListener('click', () => {
      openExtensions();
      editExtension(null);
    });
    const resetExtForm = () => {
      extForm.hidden = true;
      $('ext-id').value = '';
      $('ext-name').value = '';
      $('ext-matches').value = '*';
      $('ext-css').value = '';
      $('ext-js').value = '';
    };
    const editExtension = (ext) => {
      extForm.hidden = false;
      $('ext-id').value = ext?.id ?? '';
      $('ext-name').value = ext?.name ?? '';
      $('ext-matches').value = (ext?.matches ?? ['*']).join(', ');
      $('ext-css').value = ext?.css ?? '';
      $('ext-js').value = ext?.js ?? '';
      $('ext-name').focus();
    };
    $('extensions-new')?.addEventListener('click', () => {
      if (!extForm.hidden && !$('ext-id').value) resetExtForm();
      else editExtension(null);
    });
    $('ext-cancel')?.addEventListener('click', resetExtForm);
    $('extensions-load')?.addEventListener('click', () => {
      void bridge.extensions({ action: 'load_unpacked', pick: true }).then((res) => {
        if (res?.error) showBrowserError(res.error);
        if (res?.extensions) renderExtensions(res.extensions);
      }, showBrowserError);
    });
    extForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const id = $('ext-id').value.trim();
      const payload = {
        action: id ? 'update' : 'create',
        ...(id ? { id } : {}),
        name: $('ext-name').value.trim(),
        matches: $('ext-matches').value.split(/[\s,]+/).filter(Boolean),
        css: $('ext-css').value,
        js: $('ext-js').value,
      };
      void bridge.extensions(payload).then((res) => {
        if (res?.error) { showBrowserError(res.error); return; }
        resetExtForm();
        if (res?.extensions) renderExtensions(res.extensions);
      }, showBrowserError);
    });
    function renderExtensions(next) {
      const listData = Array.isArray(next) ? next : (Array.isArray(next?.extensions) ? next.extensions : []);
      extensionsState = listData;
      const dark = listData.find((e) => e.id === 'dark-mode');
      const darkOn = Boolean(dark?.enabled);
      if (darkButton) {
        darkButton.setAttribute('aria-pressed', String(darkOn));
        darkButton.title = darkOn ? 'Dark mode: On' : 'Dark mode';
        darkButton.firstElementChild.className = darkOn ? 'ph-fill ph-moon' : 'ph ph-moon';
      }
      const makeRow = (ext, { compact = false } = {}) => {
        const row = document.createElement('div');
        row.className = 'ext-row';
        const ico = symbol(ext.id === 'dark-mode' ? 'moon' : ext.kind === 'unpacked' ? 'puzzle-piece' : 'code');
        const info = document.createElement('div');
        info.className = 'ext-info';
        const name = document.createElement('strong');
        name.textContent = ext.name;
        info.append(name);
        const detail = ext.builtin
          ? ''
          : ext.kind === 'unpacked'
            ? (ext.version ? 'v' + ext.version : '')
            : (!(ext.matches ?? ['*']).includes('*') ? (ext.matches ?? []).join(', ') : '');
        if (detail) {
          const sub = document.createElement('small');
          sub.textContent = detail;
          info.append(sub);
        }
        const controls = document.createElement('div');
        controls.className = 'ext-controls';
        if (!compact && !ext.builtin && ext.kind === 'script') {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'icon-button';
          editBtn.title = editBtn.ariaLabel = 'Edit';
          editBtn.append(symbol('pencil-simple'));
          editBtn.addEventListener('click', () => editExtension(ext));
          controls.append(editBtn);
        }
        if (!compact && !ext.builtin) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'icon-button';
          delBtn.title = delBtn.ariaLabel = 'Remove';
          delBtn.append(symbol('trash'));
          delBtn.addEventListener('click', () => void bridge.extensions({ action: 'remove', id: ext.id }).then((res) => { if (res?.extensions) renderExtensions(res.extensions); }, showBrowserError));
          controls.append(delBtn);
        }
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.className = 'switch';
        toggle.checked = Boolean(ext.enabled);
        toggle.setAttribute('aria-label', ext.name);
        toggle.addEventListener('change', () => {
          void bridge.extensions({ action: 'toggle', id: ext.id, enabled: toggle.checked }).then((res) => {
            if (res?.error) showBrowserError(res.error);
            if (res?.extensions) renderExtensions(res.extensions);
          }, showBrowserError);
        });
        controls.append(toggle);
        row.append(ico, info, controls);
        return row;
      };
      extList.replaceChildren(...listData.map((ext) => makeRow(ext)));
      if (extQuickList) extQuickList.replaceChildren(...listData.map((ext) => makeRow(ext, { compact: true })));
    }
    darkButton?.addEventListener('click', (event) => {
      if (event.detail > 0) darkButton.blur();
      void bridge.extensions({ action: 'toggle', id: 'dark-mode' }).then((res) => {
        if (res?.error) showBrowserError(res.error);
        if (res?.extensions) renderExtensions(res.extensions);
      }, showBrowserError);
    });
    bridge.onExtensions?.(renderExtensions);
    void bridge.extensions({ action: 'list' }).then((res) => { if (res?.extensions) renderExtensions(res.extensions); }, () => {});
    window._openBrowserExtensions = openExtensions;
    window._isBrowserDarkMode = () => Boolean(extensionsState.find((e) => e.id === 'dark-mode')?.enabled);
  }

  // ----- Find in page -----
  const findBar = $('browser-find');
  const findInput = $('browser-find-input');
  const findCount = $('browser-find-count');
  const find = (extra = {}) => void bridge.page({ action: 'find', text: findInput.value, ...extra }).then((result) => { if (result?.error) showBrowserError(result.error); }, showBrowserError);
  function openFind() {
    findBar.hidden = false;
    findInput.focus();
    findInput.select();
    if (findInput.value) find();
  }
  function closeFind() {
    findBar.hidden = true;
    findCount.textContent = '';
    void bridge.page({ action: 'stopFind' }).catch(() => {});
  }
  findInput.addEventListener('input', () => { findCount.textContent = ''; find(); });
  findInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); find({ next: true, forward: !event.shiftKey }); }
    else if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
  });
  $('browser-find-next').addEventListener('click', () => find({ next: true, forward: true }));
  $('browser-find-prev').addEventListener('click', () => find({ next: true, forward: false }));
  $('browser-find-close').addEventListener('click', closeFind);
  bridge.onFound(({ active, total }) => { findCount.textContent = total ? `${active}/${total}` : 'No matches'; });

  // ----- History and bookmarks (kept on this computer; a private window leaves no history) -----
  const historyKey = 'relay-browser-history';
  const bookmarksKey = 'relay-browser-bookmarks';
  window.relayBrowserVisit = (tabs, activeTab) => {
    if (localStorage.getItem(browserHistoryEnabledKey) === 'false') return;
    const page = tabs.find((tab) => tab.id === activeTab);
    if (!page?.url || page.private || !/^https?:/i.test(page.url)) return; // a private tab leaves no history
    const history = read(historyKey, []);
    if (history[0]?.url === page.url) {
      if (page.title && history[0].title !== page.title) { history[0].title = page.title; write(historyKey, history); }
      return;
    }
    history.unshift({ url: page.url, title: page.title || page.url, at: Date.now() });
    write(historyKey, history.slice(0, 300));
  };
  const open = (url) => void bridge.open(url).catch(showBrowserError);

  // ----- Profiles -----
  const profilesKey = 'relay-browser-profiles';
  const profilePop = document.createElement('div');
  profilePop.id = 'profile-popover';
  profilePop.className = 'browser-pop profile-pop';
  profilePop.setAttribute('popover', 'auto');
  profilePop.innerHTML = '<label for="profile-name"><strong>New profile</strong><small>Its own sign-ins and cookies, kept between launches. It opens in a new browser tab.</small></label><input id="profile-name" class="resource-input" maxlength="30" placeholder="Name, for example Work" autocomplete="off" spellcheck="false"><button type="button" id="profile-create" class="action-button primary">Create</button>';
  document.body.append(profilePop);
  const profileName = profilePop.querySelector('#profile-name');
  function createProfile() {
    const name = profileName.value.trim();
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
    if (!id) return;
    const profiles = read(profilesKey, []).filter((entry) => entry.id !== id);
    profiles.push({ id, name });
    write(profilesKey, profiles);
    profilePop.hidePopover();
    profileName.value = '';
    window.relayTabs?.openBrowser({ profile: 'profile:' + id, name });
  }
  profilePop.querySelector('#profile-create').addEventListener('click', createProfile);
  profileName.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); createProfile(); } });
  profilePop.addEventListener('beforetoggle', (event) => { if (event.newState === 'open') place(profilePop, settingsButton); });
  profilePop.addEventListener('toggle', (event) => { syncBrowserBounds(); if (event.newState === 'open') profileName.focus(); });

  // ----- The menu -----
  const zoomRow = document.createElement('div');
  zoomRow.className = 'browser-menu-zoom';
  zoomRow.setAttribute('role', 'group');
  zoomRow.setAttribute('aria-label', 'Zoom');
  const zoomValue = document.createElement('button');
  zoomValue.type = 'button';
  zoomValue.className = 'zoom-value';
  zoomValue.title = 'Reset zoom';
  zoomValue.textContent = '100%';
  const zoom = (change) => void bridge.zoom(change).then((percent) => { zoomValue.textContent = percent + '%'; }, showBrowserError);
  const zoomButton = (name, title, run) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'icon-button'; button.title = button.ariaLabel = title; button.append(symbol(name)); button.addEventListener('click', run); return button; };
  const zoomLabel = document.createElement('span');
  zoomLabel.append(symbol('magnifying-glass-plus'), 'Zoom');
  zoomValue.addEventListener('click', () => zoom('reset'));
  zoomRow.append(zoomLabel, zoomButton('minus', 'Zoom out', () => zoom('out')), zoomValue, zoomButton('plus', 'Zoom in', () => zoom('in')), zoomButton('arrows-out-simple', 'Expand the browser', () => $('browser-expand').click()));

  const menuItems = () => {
    const page = here();
    const url = page?.url ?? '';
    const bookmarks = read(bookmarksKey, []);
    const marked = bookmarks.some((entry) => entry.url === url);
    const history = read(historyKey, []).slice(0, 14);
    const profiles = read(profilesKey, []);
    const usable = Boolean(url);
    zoom('get');
    return [
      { label: 'Profiles', icon: 'user-circle', submenu: [
        ...profiles.map((entry) => ({ label: entry.name, icon: 'user', run: () => window.relayTabs?.openBrowser({ profile: 'profile:' + entry.id, name: entry.name }) })),
        ...(profiles.length ? ['-'] : []),
        { label: 'Create a new profile…', icon: 'user-plus', run: () => profilePop.showPopover() },
        '-',
        { label: 'Clear cookies of this profile…', run: async () => { if (await window.relayConfirm('All cookies and sign-ins of this browser profile will be removed.', { title: 'Clear cookies?', ok: 'Clear', danger: true })) void bridge.clearCookies().then(() => showBrowserError('Cookies cleared.'), showBrowserError); } },
      ] },
      '-',
      { label: 'New tab', icon: 'plus', run: () => $('browser-new-tab').click() },
      { label: 'New window', icon: 'app-window', run: () => window.relayTabs?.openBrowser({}) },
      { label: 'New private window', icon: 'detective', run: () => void bridge.tabs({ action: 'new', private: true }).catch(showBrowserError) },
      '-',
      { label: 'History', icon: 'clock-counter-clockwise', submenu: [
        ...(history.length ? history.map((entry) => ({ label: clip(entry.title), icon: 'globe-simple', run: () => open(entry.url) })) : [{ label: 'No history yet', icon: 'clock', disabled: true }]),
        '-',
        { label: 'Clear history', icon: 'trash', disabled: !history.length, run: () => write(historyKey, []) },
      ] },
      { label: 'Bookmarks', icon: 'bookmark-simple', submenu: [
        { label: marked ? 'Remove bookmark for this page' : 'Bookmark this page', icon: marked ? 'bookmark-simple' : 'bookmark-simple', disabled: !usable,
          run: () => write(bookmarksKey, marked ? bookmarks.filter((entry) => entry.url !== url) : [{ url, title: page.title || url }, ...bookmarks].slice(0, 200)) },
        ...(bookmarks.length ? ['-', ...bookmarks.map((entry) => ({ label: clip(entry.title), icon: 'bookmark', run: () => open(entry.url) }))] : []),
      ] },
      { label: 'Downloads', icon: 'download-simple', run: openDownloads },
      { label: 'Extensions…', icon: 'puzzle-piece', run: () => window._openBrowserExtensions?.() },
      { label: window._isBrowserDarkMode?.() ? 'Dark mode: On' : 'Dark mode: Off', icon: 'moon', run: () => $('browser-dark-mode')?.click() },
      '-',
      { label: 'Print…', icon: 'printer', disabled: !usable, run: () => void bridge.page({ action: 'print' }).catch(showBrowserError) },
      { label: 'Save page as…', icon: 'floppy-disk', disabled: !usable, run: () => void bridge.page({ action: 'save' }).then((result) => { if (result?.saved) showBrowserError('Saved to ' + result.saved); }, showBrowserError) },
      { label: 'Translate page…', icon: 'translate', disabled: !usable, run: () => open('https://translate.google.com/translate?sl=auto&tl=' + encodeURIComponent((navigator.language || 'en').split('-')[0]) + '&u=' + encodeURIComponent(url)) },
      { label: 'Open file…', icon: 'folder-open', run: () => { showBrowser(true); void browserBridge.openFileDialog().catch(showBrowserError); } },
      { label: 'Find in page…', icon: 'magnifying-glass', disabled: !usable, run: openFind },
      { node: zoomRow },
      '-',
      { label: 'Settings', icon: 'gear', run: () => window.openBrowserSettings?.() },
      { label: 'More tools', icon: 'wrench', submenu: [
        { label: 'Inspect page', icon: 'code', hint: 'F12', disabled: !usable, run: () => $('browser-devtools').click() },
        ...(browserDevtoolsState === 'detached' ? [{ label: 'Dock DevTools on the right', icon: 'sidebar-simple', run: () => devtoolsAction('dock') }] : []),
        { label: 'Reload page', icon: 'arrow-clockwise', disabled: !usable, run: () => $('browser-reload').click() },
        { label: 'Open page in your browser', icon: 'arrow-square-out', disabled: !usable, run: () => void window.relayApp?.openExternal?.(url) },
      ] },
      '-',
      { label: 'Exit', icon: 'sign-out', run: () => $('browser-close').click() },
    ];
  };
  settingsButton.addEventListener('click', () => window.relayMenu?.open(menuItems(), settingsButton));
})();

// Right-click menu on the browser's own page tabs.
(() => {
  const bridge = window.relayBrowser;
  if (!bridge?.tabs) return;
  const pinned = new Set();
  const closedPages = [];
  const bookmarksKey = 'relay-browser-bookmarks';
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
  const fail = (error) => showBrowserError(error);
  const ask = (request) => void bridge.tabs(request).catch(fail);
  // A closed page can come back (private ones are forgotten at once).
  function remember(page) {
    if (page.private || !page.url) return;
    closedPages.push({ url: page.url, title: page.title });
    if (closedPages.length > 15) closedPages.shift();
  }
  // Pages that are gone are no longer pinned.
  function forget(tabs) { for (const id of [...pinned]) if (!tabs.some((page) => page.id === id)) pinned.delete(id); }

  function menu(page, tabs, event) {
    const index = tabs.findIndex((entry) => entry.id === page.id);
    const marks = read(bookmarksKey, []);
    const marked = Boolean(page.url) && marks.some((entry) => entry.url === page.url);
    const pinnedCount = tabs.filter((entry) => pinned.has(entry.id)).length;
    const closeMany = (victims) => { for (const entry of victims) { remember(entry); ask({ action: 'close', id: entry.id }); } };
    window.relayMenu?.open([
      { label: 'New tab to the right', icon: 'plus', run: () => ask({ action: 'new', after: page.id, private: page.private === true }) },
      '-',
      { label: 'Reload tab', icon: 'arrow-clockwise', disabled: !page.url, run: () => ask({ action: 'reload', id: page.id }) },
      { label: page.muted ? 'Unmute tab' : 'Mute tab', icon: page.muted ? 'speaker-high' : 'speaker-slash', disabled: !page.url, run: () => ask({ action: 'mute', id: page.id }) },
      { label: pinned.has(page.id) ? 'Unpin tab' : 'Pin tab', icon: 'push-pin', run: () => {
        if (pinned.has(page.id)) { pinned.delete(page.id); ask({ action: 'move', id: page.id, to: pinned.size }); }
        else { pinned.add(page.id); ask({ action: 'move', id: page.id, to: pinnedCount }); }
      } },
      { label: 'Duplicate tab', icon: 'copy', disabled: !page.url, run: () => ask({ action: 'duplicate', id: page.id }) },
      '-',
      { label: marked ? 'Remove bookmark' : 'Bookmark tab', icon: 'bookmark-simple', disabled: !page.url || page.private, run: () => {
        try { localStorage.setItem(bookmarksKey, JSON.stringify(marked ? marks.filter((entry) => entry.url !== page.url) : [{ url: page.url, title: page.title || page.url }, ...marks].slice(0, 200))); } catch { /* not remembered */ }
      } },
      { label: 'Open in your browser', icon: 'arrow-square-out', disabled: !page.url, run: () => void window.relayApp?.openExternal?.(page.url) },
      { label: 'Move tab', icon: 'arrows-left-right', submenu: [
        { label: 'Move to start', icon: 'arrow-line-left', disabled: index === 0, run: () => ask({ action: 'move', id: page.id, to: 0 }) },
        { label: 'Move left', icon: 'arrow-left', disabled: index === 0, run: () => ask({ action: 'move', id: page.id, to: index - 1 }) },
        { label: 'Move right', icon: 'arrow-right', disabled: index === tabs.length - 1, run: () => ask({ action: 'move', id: page.id, to: index + 1 }) },
        { label: 'Move to end', icon: 'arrow-line-right', disabled: index === tabs.length - 1, run: () => ask({ action: 'move', id: page.id, to: tabs.length - 1 }) },
      ] },
      '-',
      { label: 'Close tab', icon: 'x', run: () => { if (tabs.length <= 1) document.getElementById('browser-close').click(); else { remember(page); ask({ action: 'close', id: page.id }); } } },
      { label: 'Close multiple tabs', icon: 'x-square', disabled: tabs.length < 2, submenu: [
        { label: 'Close tabs to the left', icon: 'arrow-line-left', disabled: index === 0, run: () => closeMany(tabs.slice(0, index)) },
        { label: 'Close tabs to the right', icon: 'arrow-line-right', disabled: index === tabs.length - 1, run: () => closeMany(tabs.slice(index + 1)) },
        { label: 'Close other tabs', icon: 'x', run: () => closeMany(tabs.filter((entry) => entry.id !== page.id)) },
      ] },
      { label: 'Reopen closed tab', icon: 'clock-counter-clockwise', disabled: !closedPages.length, run: () => {
        const last = closedPages.pop();
        if (!last) return;
        void bridge.tabs({ action: 'new' }).then(() => bridge.open(last.url)).catch(fail);
      } },
    ], null, { x: event.clientX, y: event.clientY });
  }
  window.relayPageTabs = { pinned, remember, forget, menu };
})();
