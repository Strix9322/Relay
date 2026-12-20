// Add-ons: loads the installed themes, styles and plugins, gives plugins their API and draws the store in
// Settings → Add-ons. The files come from the main process (addons.cjs) as relay-addon://<id>/<file>.
(() => {
  const api = window.relayAddons;
  if (!api) return;
  const THEMES_KEY = 'relay.addon-themes.v1';
  const running = new Map(); // id → { disposers, nodes }
  const definitions = new Map(); // id → activate function from RelayAddons.define
  const waiting = new Map(); // id → resolve, while its script loads
  let installed = [];

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node && typeof value !== 'string') node[key] = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat().filter((child) => child != null && child !== false));
    return node;
  };
  const icon = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });
  const fileUrl = (id, file, bust) => 'relay-addon://' + id + '/' + file.split('/').map(encodeURIComponent).join('/') + (bust ? '?v=' + bust : '');
  const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full or unavailable */ } };

  // ---- The API a plugin gets ----
  function pluginApi(manifest, entry) {
    const own = (dispose) => { entry.disposers.push(dispose); return dispose; };
    const storeKey = 'relay.addon.' + manifest.id;
    return Object.freeze({
      id: manifest.id,
      version: manifest.version,
      // Extra CSS while the plugin runs.
      css(text) {
        const style = el('style', { dataset: { addon: manifest.id } }, String(text));
        document.head.append(style);
        return own(() => style.remove());
      },
      toast(message, options = {}) { window.showToast?.(String(message), { kind: options.kind, duration: options.duration }); },
      // A slash command in the input box: /name arguments.
      command(name, description, run) {
        const key = String(name).toLowerCase().replace(/^\//, '');
        if (!/^[a-z][a-z0-9-]{0,30}$/.test(key) || typeof run !== 'function') throw new Error('Invalid command name.');
        if (typeof localCommands === 'undefined' || Object.hasOwn(localCommands, key)) throw new Error('The command /' + key + ' already exists.');
        localCommands[key] = [String(description || manifest.name) + ' · ' + manifest.name, (value) => { try { return run(String(value ?? '')); } catch (error) { console.error(error); } }];
        return own(() => { delete localCommands[key]; });
      },
      // A button in the toolbar of the input box, left of the microphone.
      button({ icon: iconName = 'puzzle-piece', title = manifest.name, onClick } = {}) {
        const button = el('button', { type: 'button', class: 'icon-button addon-button', title, 'aria-label': title, dataset: { addon: manifest.id } }, icon(String(iconName).replace(/[^a-z0-9-]/g, '')));
        button.addEventListener('click', (event) => { try { onClick?.(event, button); } catch (error) { console.error(error); } });
        const actions = document.querySelector('.composer .toolbar .actions');
        actions?.insertBefore(button, document.getElementById('microphone'));
        return own(() => button.remove());
      },
      chat: Object.freeze({
        send: (text) => window.relayChatSend?.(String(text)),
        insert(text) {
          const prompt = document.getElementById('prompt');
          const start = prompt.selectionStart ?? prompt.value.length;
          prompt.setRangeText(String(text), start, prompt.selectionEnd ?? start, 'end');
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
          prompt.focus();
        },
        // The messages of the open chat, as { role, content } copies.
        messages: () => (typeof chatMessages !== 'undefined' ? chatMessages : []).map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : '' })),
        title: () => document.getElementById('chat-title')?.value || '',
        get prompt() { return document.getElementById('prompt').value; },
        set prompt(value) {
          const prompt = document.getElementById('prompt');
          prompt.value = String(value);
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
        },
      }),
      // Runs fn for every element matching the selector, now and when one appears later (chat messages, panels).
      observe(selector, fn) {
        const seen = new WeakSet();
        const visit = () => {
          for (const node of document.querySelectorAll(selector)) {
            if (seen.has(node)) continue;
            seen.add(node);
            try { fn(node); } catch (error) { console.error(error); }
          }
        };
        let queued = false;
        const observer = new MutationObserver(() => {
          if (queued) return;
          queued = true;
          requestAnimationFrame(() => { queued = false; visit(); });
        });
        observer.observe(document.body, { childList: true, subtree: true });
        visit();
        return own(() => observer.disconnect());
      },
      on(eventName, fn) {
        window.addEventListener(eventName, fn);
        return own(() => window.removeEventListener(eventName, fn));
      },
      storage: Object.freeze({
        get: (key, fallback) => readJson(storeKey, {})[key] ?? fallback,
        set(key, value) { const all = readJson(storeKey, {}); all[key] = value; writeJson(storeKey, all); },
      }),
      file: (name) => fileUrl(manifest.id, String(name)),
      onDispose: (fn) => own(fn),
    });
  }

  window.RelayAddons = Object.freeze({
    define(id, activate) {
      if (typeof activate !== 'function') return;
      definitions.set(String(id), activate);
      waiting.get(String(id))?.();
    },
  });

  async function start(manifest) {
    if (running.has(manifest.id) || manifest.type === 'theme' && !manifest.styles.length) return;
    const entry = { disposers: [], nodes: [] };
    running.set(manifest.id, entry);
    const bust = manifest.version + '-' + (manifest.installedAt || '');
    for (const file of manifest.styles) {
      const link = el('link', { rel: 'stylesheet', href: fileUrl(manifest.id, file, bust), dataset: { addon: manifest.id } });
      // A theme's CSS only applies while that theme is chosen; addons write it under :root[data-addon-theme='<id>'].
      document.head.append(link);
      entry.nodes.push(link);
    }
    if (manifest.type !== 'plugin') return;
    for (const file of manifest.scripts) {
      definitions.delete(manifest.id);
      const loaded = new Promise((resolve) => waiting.set(manifest.id, resolve));
      const script = el('script', { src: fileUrl(manifest.id, file, bust + '-' + Date.now()), dataset: { addon: manifest.id } });
      script.addEventListener('error', () => waiting.get(manifest.id)?.());
      document.head.append(script);
      entry.nodes.push(script);
      await Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 8000))]);
      waiting.delete(manifest.id);
      const activate = definitions.get(manifest.id);
      if (!activate) continue;
      try {
        const dispose = await activate(pluginApi(manifest, entry));
        if (typeof dispose === 'function') entry.disposers.push(dispose);
      } catch (error) {
        console.error('Add-on ' + manifest.id + ' failed to start', error);
        window.showToast?.(manifest.name + ' could not start: ' + (error?.message || error), { kind: 'error' });
      }
    }
  }

  function stop(id) {
    const entry = running.get(id);
    if (!entry) return;
    running.delete(id);
    for (const dispose of entry.disposers.reverse()) { try { dispose(); } catch (error) { console.error(error); } }
    for (const node of entry.nodes) node.remove();
  }

  // The tones of installed, enabled themes, which settings.js reads to offer and draw them.
  function syncThemes() {
    const themes = {};
    for (const addon of installed) if (addon.type === 'theme' && addon.enabled && addon.theme) themes[addon.id] = { name: addon.name, description: addon.description.split(/[.!]/)[0].slice(0, 40), light: addon.theme.light, tones: addon.theme.tones };
    writeJson(THEMES_KEY, themes);
    const select = document.getElementById('app-theme');
    if (typeof syncAddonThemeOptions === 'function') syncAddonThemeOptions();
    const saved = readJson('relay.settings.v1', {})['app-theme'];
    const has = (value) => [...select.options].some((option) => option.value === value);
    if (saved && has(saved)) {
      if (select.value !== saved || saved.startsWith('addon:')) { select.value = saved; if (typeof applyTheme === 'function') applyTheme(saved); }
    } else if (String(saved || '').startsWith('addon:')) {
      // The chosen add-on theme was removed or turned off.
      select.value = 'terracotta';
      select.dispatchEvent(new Event('change'));
    }
  }

  async function refreshInstalled() {
    installed = await api.list().catch(() => []);
    for (const id of [...running.keys()]) if (!installed.some((a) => a.id === id && a.enabled)) stop(id);
    for (const addon of installed) if (addon.enabled) await start(addon);
    syncThemes();
  }

  // ---- The store ----
  const ui = { tab: 'browse', filter: 'all', query: '', catalog: null, loading: false, error: '', busy: new Set(), confirm: '' };
  const typeLabel = { theme: 'Theme', style: 'Style', plugin: 'Plugin' };
  const typeIcon = { theme: 'palette', style: 'paint-brush', plugin: 'puzzle-piece' };

  async function loadCatalog(force) {
    if (ui.loading || ui.catalog && !force) return;
    ui.loading = true;
    ui.error = '';
    render();
    try { ui.catalog = await api.catalog(); } catch (error) { ui.error = error.message || String(error); }
    ui.loading = false;
    render();
  }

  async function run(id, task, done) {
    ui.busy.add(id);
    render();
    try {
      const result = await task();
      if (done) window.showToast?.(typeof done === 'function' ? done(result) : done, { kind: 'success' });
    } catch (error) {
      window.showToast?.(String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { kind: 'error' });
    }
    ui.busy.delete(id);
    await refreshInstalled();
    if (ui.catalog) ui.catalog = await api.catalog().catch(() => ui.catalog);
    render();
  }

  function swatch(item) {
    const tones = item.tones || item.theme?.tones;
    if (tones) {
      return el('div', { class: 'addon-art theme', style: `--p:${tones.paper};--i:${tones.ink};--a:${tones.accent}` },
        el('span', { class: 'addon-art-bar' }), el('span', { class: 'addon-art-line' }), el('span', { class: 'addon-art-line short' }), el('span', { class: 'addon-art-dot' }));
    }
    return el('div', { class: 'addon-art', dataset: { type: item.type } }, icon(item.icon || typeIcon[item.type]));
  }

  function actionsFor(item) {
    const mine = installed.find((a) => a.id === item.id);
    const busy = ui.busy.has(item.id);
    const target = mine?.source || { repo: item.repo, ref: item.ref, path: item.path };
    if (busy) return [el('button', { type: 'button', class: 'skills-btn subtle', disabled: true }, el('span', { class: 'addon-spin', 'aria-hidden': 'true' }), 'Working…')];
    if (!mine) {
      if (item.type === 'plugin' && ui.confirm !== item.id) {
        return [el('button', { type: 'button', class: 'skills-btn primary', onclick: () => { ui.confirm = item.id; render(); } }, icon('download-simple'), 'Install')];
      }
      const install = () => { ui.confirm = ''; void run(item.id, () => api.install(target), item.name + ' installed.'); };
      return [el('button', { type: 'button', class: 'skills-btn primary', onclick: install }, icon('download-simple'), ui.confirm === item.id ? 'Install anyway' : 'Install')];
    }
    const out = [];
    if (item.update) out.push(el('button', { type: 'button', class: 'skills-btn primary', onclick: () => run(item.id, () => api.install(target), item.name + ' updated to ' + item.version + '.') }, icon('arrow-circle-up'), 'Update'));
    if (mine.type === 'theme') {
      const select = document.getElementById('app-theme');
      const active = select.value === 'addon:' + mine.id;
      out.push(el('button', { type: 'button', class: 'skills-btn' + (active ? ' subtle' : ''), disabled: active || !mine.enabled, onclick: () => { select.value = 'addon:' + mine.id; select.dispatchEvent(new Event('change')); render(); } }, icon(active ? 'check' : 'paint-roller'), active ? 'In use' : 'Use'));
    } else {
      out.push(el('label', { class: 'addon-toggle', title: mine.enabled ? 'Turn off' : 'Turn on' },
        el('input', { type: 'checkbox', class: 'switch', checked: mine.enabled, onchange: (event) => run(item.id, () => api.enable(item.id, event.target.checked)) }),
        el('span', { class: 'sr-only' }, 'Enabled')));
    }
    out.push(el('button', { type: 'button', class: 'skills-link-btn addon-remove', title: 'Uninstall', 'aria-label': 'Uninstall ' + item.name, onclick: () => {
      if (mine.type === 'theme' && document.getElementById('app-theme').value === 'addon:' + mine.id) {
        const select = document.getElementById('app-theme');
        select.value = 'terracotta';
        select.dispatchEvent(new Event('change'));
      }
      void run(item.id, () => api.uninstall(item.id), item.name + ' removed.');
    } }, icon('trash')));
    return out;
  }

  function card(item) {
    const mine = installed.find((a) => a.id === item.id);
    const meta = [typeLabel[item.type], item.author && 'by ' + item.author, 'v' + (mine && !item.update ? mine.version : item.version)].filter(Boolean).join(' · ');
    return el('article', { class: 'addon-card', dataset: { type: item.type, installed: mine ? 'true' : null } },
      swatch(item),
      el('div', { class: 'addon-body' },
        el('div', { class: 'addon-title' }, el('strong', {}, item.name), mine && !item.update ? el('span', { class: 'addon-badge ok' }, icon('check'), 'Installed') : null, item.update ? el('span', { class: 'addon-badge' }, 'Update ' + item.version) : null),
        el('small', { class: 'addon-meta' }, meta),
        el('p', { class: 'addon-desc' }, item.description || 'No description.'),
        item.type === 'plugin' ? el('p', { class: 'addon-warn' + (ui.confirm === item.id ? ' strong' : '') }, icon('shield-warning'), ui.confirm === item.id ? 'Plugins run code inside Relay with the same access as Relay itself. Install only from authors you trust.' : 'Runs code') : null,
        el('div', { class: 'addon-actions' }, actionsFor(item), item.repo ? el('a', { class: 'skills-link-btn addon-source', href: 'https://github.com/' + item.repo + (item.path ? '/tree/' + (item.ref || 'HEAD') + '/' + item.path : ''), title: 'Open on GitHub', onclick: (event) => { event.preventDefault(); window.relayApp?.openExternal?.(event.currentTarget.href); } }, icon('github-logo'), item.repo) : null)));
  }

  function itemsFor() {
    const q = ui.query.trim().toLowerCase();
    let items;
    if (ui.tab === 'installed') {
      items = installed.map((addon) => {
        const listed = ui.catalog?.items.find((i) => i.id === addon.id);
        return { ...addon, repo: addon.source?.repo, ref: addon.source?.ref, path: addon.source?.path, tones: addon.theme?.tones, update: Boolean(listed?.update), version: listed?.update ? listed.version : addon.version };
      });
    } else items = ui.catalog?.items || [];
    return items.filter((item) => (ui.filter === 'all' || item.type === ui.filter)
      && (!q || [item.name, item.description, item.author, ...(item.tags || [])].join(' ').toLowerCase().includes(q)));
  }

  let mount = null;
  function render() {
    if (!mount?.isConnected) return;
    const counts = { all: 0, theme: 0, style: 0, plugin: 0 };
    const pool = ui.tab === 'installed' ? installed : ui.catalog?.items || [];
    for (const item of pool) { counts.all++; counts[item.type]++; }
    const updates = (ui.catalog?.items || []).filter((i) => i.update).length;
    const items = itemsFor();
    const list = el('div', { class: 'addon-grid' }, items.map(card));
    let empty = null;
    if (!items.length) {
      empty = el('div', { class: 'addon-empty' },
        icon(ui.loading ? 'circle-notch' : ui.tab === 'installed' ? 'package' : 'storefront'),
        el('strong', {}, ui.loading ? 'Loading the store…' : ui.error ? 'The store could not load' : ui.tab === 'installed' ? 'Nothing installed yet' : 'No add-ons match'),
        el('small', {}, ui.error || (ui.tab === 'installed' && !ui.loading ? 'Browse the store, or paste a GitHub address below.' : '')));
    }
    const sourceErrors = (ui.catalog?.errors || []).map((e) => el('p', { class: 'addon-error' }, icon('warning'), e.source + ': ' + e.message));
    const urlInput = el('input', { type: 'text', placeholder: 'github.com/owner/repo or owner/repo/tree/main/folder', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'GitHub address' });
    const installUrl = async (event) => {
      event.preventDefault();
      const value = urlInput.value.trim();
      if (!value) return urlInput.focus();
      await run('url', () => api.installUrl(value), (result) => result.installed ? result.installed.name + ' installed.' : 'Store added: ' + result.source.repo);
      ui.catalog = null;
      void loadCatalog(true);
    };
    mount.replaceChildren(
      el('div', { class: 'addon-store' },
        el('div', { class: 'skills-top' },
          el('p', { class: 'skills-intro' }, 'Themes, styles and plugins for Relay, downloaded from GitHub. Themes appear under Appearance; plugins add buttons, /commands and features.'),
          el('div', { class: 'skills-top-actions' },
            updates ? el('button', { type: 'button', class: 'skills-btn primary', disabled: ui.busy.has('all'), onclick: () => run('all', () => api.updateAll(), (done) => done.length + ' add-on' + (done.length === 1 ? '' : 's') + ' updated.') }, icon('arrow-circle-up'), 'Update all (' + updates + ')') : null,
            el('button', { type: 'button', class: 'skills-btn', disabled: ui.loading, onclick: () => loadCatalog(true) }, icon('arrows-clockwise'), 'Refresh'))),
        el('div', { class: 'addon-bar' },
          el('div', { class: 'memory-tabs addon-tabs', role: 'tablist' },
            ['browse', 'installed'].map((tab) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(ui.tab === tab), onclick: () => { ui.tab = tab; render(); } }, tab === 'browse' ? 'Browse' : 'Installed' + (installed.length ? ' · ' + installed.length : '')))),
          el('label', { class: 'skills-search addon-search' }, icon('magnifying-glass'),
            el('input', { type: 'search', placeholder: 'Search add-ons', value: ui.query, 'aria-label': 'Search add-ons', oninput: (event) => { ui.query = event.target.value; const pos = event.target.selectionStart; render(); const field = mount.querySelector('.addon-search input'); field.focus(); field.setSelectionRange(pos, pos); } }))),
        el('div', { class: 'skills-filters' },
          ['all', 'theme', 'style', 'plugin'].map((type) => el('button', { type: 'button', class: 'skills-filter-chip', 'aria-pressed': String(ui.filter === type), onclick: () => { ui.filter = type; render(); } },
            type === 'all' ? 'All' : typeLabel[type] + 's', el('small', {}, String(counts[type]))))),
        sourceErrors,
        empty || list,
        el('form', { class: 'addon-from-url', onsubmit: installUrl },
          el('div', { class: 'addon-from-url-head' }, icon('github-logo'), el('div', {}, el('strong', {}, 'Install from GitHub'), el('small', {}, 'A folder with relay-addon.json installs that add-on; a folder with index.json adds a whole store.'))),
          el('div', { class: 'addon-from-url-row' }, urlInput, el('button', { type: 'submit', class: 'skills-btn primary', disabled: ui.busy.has('url') }, ui.busy.has('url') ? 'Installing…' : 'Add'))),
        el('details', { class: 'addon-sources' },
          el('summary', {}, icon('stack'), 'Stores', el('small', {}, String(ui.catalog?.sources.length || 1))),
          (ui.catalog?.sources || []).map((s) => el('div', { class: 'addon-source-row' },
            el('span', {}, el('strong', {}, s.repo), el('small', {}, (s.ref || 'default branch') + ' · ' + s.path)),
            s.builtin ? el('small', { class: 'addon-meta' }, 'Built in') : el('button', { type: 'button', class: 'skills-link-btn', onclick: () => run('src', () => api.removeSource(s), 'Store removed.') }, icon('x'), 'Remove')))),
        el('details', { class: 'addon-sources addon-howto' },
          el('summary', {}, icon('book-open'), 'Make your own add-on'),
          el('p', {}, 'Put a relay-addon.json in a GitHub folder, list the files, and paste the folder address above. A theme needs only four colors; a plugin registers itself with RelayAddons.define and gets an API for buttons, /commands, CSS, the chat and storage. See addons/README.md in the Relay repository.')))
    );
  }

  window.relayAddonStore = { render: (body) => { mount = body; render(); void refreshInstalled().then(render); void loadCatalog(); }, refresh: refreshInstalled };
  if (typeof sectionRenderers === 'object') sectionRenderers.addons = () => window.relayAddonStore.render(document.getElementById('settings-addons-mount'));

  void refreshInstalled();
})();
