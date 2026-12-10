// The browser's settings, as a page of their own over the browser panel (like a browser's settings tab) instead of small pop-ups:
// appearance, search engine, privacy, downloads and extensions (with a full editor for a new one). The controls that already exist
// (search engine, history, the extension list and form, the download buttons) are moved into it, so they keep working as before.
(() => {
  const $ = (id) => document.getElementById(id);
  const panel = $('browser-panel');
  const surface = $('browser-surface');
  if (!panel || !surface || typeof syncBrowserBounds !== 'function') return;

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'text') node.textContent = value;
      else if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  };
  const icon = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });

  // A row of a card: a title and a line under it on the left, the control on the right.
  const rows = [];
  const row = (title, description, control, keywords = '') => {
    const node = el('div', { class: 'bsp-row' },
      el('div', { class: 'bsp-row-text' }, el('strong', { text: title }), description ? el('small', { text: description }) : null),
      control ? el('div', { class: 'bsp-row-control' }, control) : null);
    node.dataset.search = (title + ' ' + (description ?? '') + ' ' + keywords).toLowerCase();
    rows.push(node);
    return node;
  };
  const button = (label, onclick, kind = '') => el('button', { type: 'button', class: 'action-button ' + kind, onclick, text: label });
  const proxy = (id) => () => $(id)?.click();

  // ----- Appearance
  const darkSwitch = el('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Dark mode for web pages' });
  const darkButton = $('browser-dark-mode');
  const syncDark = () => { darkSwitch.checked = darkButton?.getAttribute('aria-pressed') === 'true'; };
  if (darkButton) {
    syncDark();
    new MutationObserver(syncDark).observe(darkButton, { attributes: true, attributeFilter: ['aria-pressed'] });
    darkSwitch.addEventListener('change', () => darkButton.click());
  }
  const appearance = el('section', { id: 'bsp-appearance', 'data-section': '' },
    el('h3', { text: 'Appearance' }),
    el('div', { class: 'bsp-card' }, row('Dark mode for web pages', 'Pages are shown with a dark color scheme, whatever their own.', darkSwitch, 'theme night')));

  // ----- Search engine and privacy (the existing controls move here)
  const engine = $('browser-search-engine');
  const history = $('browser-remember-history');
  if (history) history.classList.add('switch');
  const syncSaved = () => {
    try {
      const saved = localStorage.getItem('relay-browser-search-engine');
      if (engine && [...engine.options].some((option) => option.value === saved)) engine.value = saved;
      if (history) history.checked = localStorage.getItem('relay-browser-history-enabled') !== 'false';
    } catch { /* the defaults stay */ }
  };
  syncSaved();
  const search = el('section', { id: 'bsp-search', 'data-section': '' },
    el('h3', { text: 'Search engine' }),
    el('div', { class: 'bsp-card' }, row('Search engine used in the address bar', 'What you type that is not an address is searched with it.', engine, 'google bing duckduckgo')));
  const privacy = el('section', { id: 'bsp-privacy', 'data-section': '' },
    el('h3', { text: 'Privacy and security' }),
    el('div', { class: 'bsp-card' },
      row('Save browsing history', 'The pages you visit are listed in the menu under History.', history, 'remember'),
      row('Import sign-ins from another browser', 'Copies the cookies of Chrome, Edge, Brave, Vivaldi or Firefox on this computer, so pages open already signed in. Nothing leaves this device.',
        button('Import…', (event) => {
          window._cookieAnchor = event.currentTarget;
          const popover = $('cookie-popover');
          if (popover && !popover.matches(':popover-open')) popover.showPopover();
        }), 'cookies sessions login')));

  // ----- Downloads
  const downloads = el('section', { id: 'bsp-downloads', 'data-section': '' },
    el('h3', { text: 'Downloads' }),
    el('div', { class: 'bsp-card' },
      row('Downloaded files', 'Shows what the browser has downloaded.', button('Show', proxy('browser-downloads'))),
      row('Downloads folder', 'Opens the folder the files are saved to.', button('Open folder', proxy('downloads-folder'))),
      row('Clear the list', 'Removes the entries from the list; the files stay where they are.', button('Clear', proxy('downloads-clear')))));

  // ----- Extensions
  const extList = $('extensions-list');
  const extForm = $('extension-form');
  const extNew = $('extensions-new');
  const extLoad = $('extensions-load');
  let extensions = null;
  if (extList && extForm && extNew && extLoad) {
    extNew.className = 'action-button';
    extNew.textContent = 'New script';
    extLoad.className = 'action-button';
    extLoad.textContent = 'Load unpacked';
    extForm.classList.add('bsp-editor');
    for (const field of extForm.querySelectorAll('textarea')) field.rows = 9;
    const heading = el('div', { class: 'bsp-editor-head' }, el('strong', { text: 'Extension script' }), el('small', { text: 'A name, the sites it runs on (* for all), and the CSS and JavaScript it adds to the pages.' }));
    extForm.prepend(heading);
    new MutationObserver(() => { if (!extForm.hidden) extForm.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }).observe(extForm, { attributes: true, attributeFilter: ['hidden'] });
    extensions = el('section', { id: 'bsp-extensions', 'data-section': '' },
      el('div', { class: 'bsp-title-row' }, el('h3', { text: 'Extensions' }), el('div', { class: 'bsp-actions' }, extNew, extLoad)),
      extForm,
      el('div', { class: 'bsp-card bsp-extensions' }, extList));
    extForm.dataset.search = 'extension script css javascript';
    extList.dataset.search = 'extensions dark mode userscript unpacked';
  }

  // ----- About
  const chromium = /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '';
  const electron = /Electron\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '';
  const about = el('section', { id: 'bsp-about', 'data-section': '' },
    el('h3', { text: 'About' }),
    el('div', { class: 'bsp-card' },
      row('Relay browser', 'Each chat has its own isolated browser session.', el('span', { class: 'bsp-version', text: [chromium && 'Chromium ' + chromium.split('.')[0], electron && 'Electron ' + electron.split('.')[0]].filter(Boolean).join(' · ') }), 'version chromium electron')));

  const sections = [
    ['bsp-appearance', 'paint-brush', 'Appearance', appearance],
    ['bsp-search', 'magnifying-glass', 'Search engine', search],
    ['bsp-privacy', 'shield-check', 'Privacy and security', privacy],
    ['bsp-downloads', 'download-simple', 'Downloads', downloads],
    ...(extensions ? [['bsp-extensions', 'puzzle-piece', 'Extensions', extensions]] : []),
    ['bsp-about', 'info', 'About', about],
  ];

  // ----- The page
  const nav = el('nav', { class: 'bsp-nav', 'aria-label': 'Settings sections' },
    el('div', { class: 'bsp-nav-head' }, el('h2', { text: 'Settings' }), el('button', { type: 'button', class: 'icon-button bsp-close', 'aria-label': 'Close settings', title: 'Close (Esc)', onclick: () => close() }, icon('x'))),
    ...sections.map(([id, glyph, label]) => el('button', { type: 'button', 'data-target': id, 'aria-current': 'false', onclick: () => go(id) }, icon(glyph), el('span', { text: label }))));
  const searchField = el('input', { class: 'bsp-search-field', type: 'search', placeholder: 'Search settings', 'aria-label': 'Search settings', autocomplete: 'off', spellcheck: 'false' });
  const empty = el('p', { class: 'bsp-empty', text: 'No settings found.', hidden: true });
  const content = el('div', { class: 'bsp-content' }, ...sections.map((entry) => entry[3]), empty);
  const scroll = el('div', { class: 'bsp-scroll' }, content);
  const main = el('div', { class: 'bsp-main' }, el('div', { class: 'bsp-search' }, icon('magnifying-glass'), searchField), scroll);
  const page = el('div', { id: 'browser-settings-page', class: 'bsp', role: 'region', 'aria-label': 'Browser settings', hidden: true }, nav, main);
  surface.append(page);

  const navButtons = [...nav.querySelectorAll('button[data-target]')];
  const markCurrent = (id) => navButtons.forEach((node) => node.setAttribute('aria-current', String(node.dataset.target === id)));
  markCurrent(sections[0][0]);
  window.relayGlide?.({ host: nav, item: 'button[data-target]', isActive: (node) => node.getAttribute('aria-current') === 'true', kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor' });
  // A section picked in the list stays the current one until the user scrolls by hand (the last ones cannot reach the top).
  let pinned = null;
  function go(id) {
    pinned = id;
    markCurrent(id);
    const target = $(id);
    if (target) scroll.scrollTo({ top: target.offsetTop - 8, behavior: 'smooth' });
  }
  // The section being read lights up in the list.
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) scroll.addEventListener(type, () => { pinned = null; }, { passive: true });
  scroll.addEventListener('scroll', () => {
    if (pinned) { markCurrent(pinned); return; }
    let current = sections[0][0];
    for (const [id] of sections) { const node = $(id); if (node && !node.hidden && node.offsetTop - 40 <= scroll.scrollTop) current = id; }
    markCurrent(current);
  }, { passive: true });

  searchField.addEventListener('input', () => {
    const query = searchField.value.trim().toLowerCase();
    let any = false;
    for (const [, , , section] of sections) {
      let visible = !query;
      for (const node of rows) if (section.contains(node)) { const match = !query || node.dataset.search.includes(query); node.hidden = !match; visible ||= match; }
      for (const node of section.querySelectorAll('[data-search]')) if (!rows.includes(node)) { const match = !query || node.dataset.search.includes(query); visible ||= match; }
      if (query && section.querySelector('h3')?.textContent.toLowerCase().includes(query)) visible = true;
      section.hidden = !visible;
      any ||= visible;
    }
    empty.hidden = any || !query;
  });

  function open(section) {
    syncSaved();
    page.hidden = false;
    panel.dataset.settings = 'on';
    syncBrowserBounds();
    if (section && $(section)) requestAnimationFrame(() => go(section));
    else scroll.scrollTop = 0;
  }
  function close() {
    if (page.hidden) return;
    page.hidden = true;
    delete panel.dataset.settings;
    searchField.value = '';
    searchField.dispatchEvent(new Event('input'));
    syncBrowserBounds();
  }
  window.openBrowserSettings = (section) => open(section ? 'bsp-' + section : undefined);
  window.closeBrowserSettings = close;
  page.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); } });
  // Going to a page (a tab, the address bar, a new tab) leaves the settings.
  $('browser-tabs')?.addEventListener('click', close);
  $('browser-new-tab')?.addEventListener('click', close);
  $('browser-address')?.addEventListener('submit', close);
})();
