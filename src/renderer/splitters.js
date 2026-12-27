(() => {
  const workspace = document.querySelector('.workspace');
  const sidebarPanel = document.getElementById('sidebar');
  const terminalPanel = document.getElementById('terminal-panel');
  const browserPanel = document.getElementById('browser-panel');
  const handles = {
    sidebar: document.getElementById('sidebar-splitter'),
    terminal: document.getElementById('terminal-splitter'),
    browser: document.getElementById('browser-splitter'),
    pair: document.getElementById('split-panel-divider'),
  };
  const overlay = matchMedia('(max-width: 880px)');
  const stacked = matchMedia('(max-width: 680px)');
  const defaults = { sidebar: 205, terminalWidth: null, terminalHeight: null, browserWidth: null, pairRatio: 0.5 };
  const preferred = { ...defaults };
  // The sizes the user dragged to (sidebar, panels, the split between two views) are kept for the next start.
  const storeKey = 'relay-layout-sizes';
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey) ?? '{}');
    for (const key of Object.keys(defaults)) if (key in saved && (saved[key] === null || Number.isFinite(saved[key]))) preferred[key] = saved[key];
    if (!(preferred.pairRatio >= 0.2 && preferred.pairRatio <= 0.8)) preferred.pairRatio = defaults.pairRatio;
  } catch { /* defaults */ }
  let saveTimer;
  const remember = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(storeKey, JSON.stringify(preferred)); } catch { /* not kept */ } }, 300);
  };
  // The chat always keeps room for its composer; the browser may take everything else.
  const minChatWidth = 400;
  const minSidebar = 184;
  const minTerminalWidth = 230;
  const minTerminalHeight = 100;
  const minBrowser = 300;
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  let ranges;
  // The whiteboard takes the browser's width (and the other way round) so switching panels does not move the chat.
  window.relayPanelWidth = {
    get: () => parseFloat(workspace.style.getPropertyValue('--browser-width')) || null,
    set: (value) => { preferred.browserWidth = Math.round(value); updateLayout(); remember(); },
  };

  function updateLayout() {
    const width = workspace.clientWidth;
    const height = workspace.clientHeight;
    const sideTerminal = terminalPanel.parentElement === workspace && !terminalPanel.hidden && !stacked.matches;
    // The chat list is replaced by Home (hidden with CSS), so it takes no room.
    const dockedSidebar = !sidebarPanel.hidden && !overlay.matches && getComputedStyle(sidebarPanel).display !== 'none';
    const dockedBrowser = !browserPanel.hidden && !browserPanel.hasAttribute('data-expanded');
    const narrowChatMin = overlay.matches ? Math.min(260, Math.round(width * 0.5)) : minChatWidth;
    const narrowBrowserMin = overlay.matches ? Math.min(220, Math.round(width * 0.44)) : minBrowser;
    const sidebarSpace = overlay.matches ? width - 48 : width - minChatWidth;
    const sidebarMax = Math.max(minSidebar, Math.min(440, sidebarSpace - (!overlay.matches && sideTerminal ? minTerminalWidth : 0)
      - (dockedBrowser ? narrowBrowserMin : 0)));
    const sidebarWidth = clamp(preferred.sidebar, minSidebar, sidebarMax);
    // The terminal may take room from the browser (down to its minimum), and the browser then makes way for it:
    // neither panel is stuck at its smallest size because the other one was dragged wide first.
    const terminalMax = Math.max(minTerminalWidth, width - narrowChatMin - (dockedSidebar ? sidebarWidth : 0) - (dockedBrowser ? narrowBrowserMin : 0));
    const terminalWidth = clamp(preferred.terminalWidth ?? Math.round(clamp(width * 0.38, 280, 640)), minTerminalWidth, terminalMax);
    const browserMax = Math.max(narrowBrowserMin,
      width - narrowChatMin - (dockedSidebar ? sidebarWidth : 0) - (sideTerminal ? terminalWidth : 0));
    const browserWidth = clamp(preferred.browserWidth ?? Math.round(Math.min(width * (overlay.matches ? 0.46 : 0.43), 570)), narrowBrowserMin, browserMax);
    const terminalHeightMax = Math.max(minTerminalHeight, height - 144);
    const terminalHeight = clamp(preferred.terminalHeight ?? Math.round(height * 0.46), minTerminalHeight, terminalHeightMax);

    workspace.style.setProperty('--sidebar-width', `${sidebarWidth}px`);
    workspace.style.setProperty('--terminal-width', `${terminalWidth}px`);
    workspace.style.setProperty('--terminal-height', `${terminalHeight}px`);
    workspace.style.setProperty('--browser-width', `${browserWidth}px`);
    workspace.style.setProperty('--pair-ratio', String(preferred.pairRatio));

    const sidebarDragMax = Math.max(minSidebar, Math.min(sidebarMax, sidebarSpace - (!overlay.matches && sideTerminal ? terminalWidth : 0)
      - (dockedBrowser ? browserWidth : 0)));
    ranges = {
      sidebar: { key: 'sidebar', axis: 'x', direction: 1, value: sidebarWidth, min: minSidebar, max: sidebarDragMax },
      browser: { key: 'browserWidth', axis: 'x', direction: -1, value: browserWidth, min: minBrowser, max: browserMax },
      pair: { key: 'pairRatio', axis: 'x', direction: 1, value: width * preferred.pairRatio,
        min: width * 0.2, max: width * 0.8, scale: width || 1 },
      terminal: stacked.matches
        ? { key: 'terminalHeight', axis: 'y', direction: -1, value: terminalHeight, min: minTerminalHeight, max: terminalHeightMax }
        : { key: 'terminalWidth', axis: 'x', direction: -1, value: terminalWidth, min: minTerminalWidth, max: terminalMax },
    };

    for (const [name, handle] of Object.entries(handles)) {
      const { axis, min, max, value } = ranges[name];
      handle.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(max));
      handle.setAttribute('aria-valuenow', String(value));
    }
  }

  function resize(range, value) {
    preferred[range.key] = clamp(value, range.min, range.max) / (range.scale ?? 1);
    updateLayout();
    remember();
  }

  function installHandle(name, handle) {
    let drag;
    const coordinate = (event, axis) => axis === 'x' ? event.clientX : event.clientY;

    handle.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0 || workspace.dataset.resizing) return;
      updateLayout();
      const range = ranges[name];
      drag = { id: event.pointerId, key: range.key, start: coordinate(event, range.axis), size: range.value };
      handle.setPointerCapture(event.pointerId);
      handle.dataset.dragging = '';
      workspace.dataset.resizing = range.axis;
      event.preventDefault();
    });

    function dragTo(event) {
      const range = ranges[name];
      if (drag?.id !== event.pointerId || range.key !== drag.key) return;
      const delta = coordinate(event, range.axis) - drag.start;
      resize(range, drag.size + delta * range.direction);
    }

    function endDrag(event) {
      if (!drag || (event.type !== 'blur' && event.pointerId !== drag.id)) return;
      if (event.type === 'pointerup') dragTo(event);
      const { id } = drag;
      drag = undefined;
      delete handle.dataset.dragging;
      delete workspace.dataset.resizing;
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    }

    window.addEventListener('pointermove', (event) => {
      if (event.buttons & 1) dragTo(event);
      else endDrag(event);
    }, true);
    for (const event of ['pointerup', 'pointercancel']) {
      window.addEventListener(event, endDrag, true);
    }
    window.addEventListener('blur', endDrag);

    handle.addEventListener('keydown', (event) => {
      const range = ranges[name];
      const previous = range.axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
      const next = range.axis === 'x' ? 'ArrowRight' : 'ArrowDown';
      let size;
      if (event.key === previous) size = range.value - 16 * range.direction;
      else if (event.key === next) size = range.value + 16 * range.direction;
      else if (event.key === 'Home') size = range.min;
      else if (event.key === 'End') size = range.max;
      else return;
      event.preventDefault();
      resize(range, size);
    });
  }

  updateLayout();
  for (const [name, handle] of Object.entries(handles)) installHandle(name, handle);
  document.getElementById('reset-layout').addEventListener('click', () => {
    Object.assign(preferred, defaults);
    updateLayout();
    remember();
  });
  new ResizeObserver(updateLayout).observe(workspace);
  const visibility = new MutationObserver(updateLayout);
  for (const panel of [sidebarPanel, terminalPanel, browserPanel]) {
    visibility.observe(panel, { attributes: true, attributeFilter: ['hidden', 'data-expanded'] });
  }
})();
