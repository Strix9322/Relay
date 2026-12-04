'use strict';

// Home → Connectors: what Claude Code, Codex and Antigravity each have connected. Relay only shows them; they are
// added, signed in and removed in the connectors page of that app.
(() => {
  const api = window.relayConnectors;
  if (!api) return;
  const labels = { connected: 'Connected', configured: 'Configured', 'needs-auth': 'Needs sign-in', failed: 'Not responding', off: 'Off' };
  const usable = new Set(['connected', 'configured']);
  let groups = null, loading = null, failure = '', view = null, stale = false;
  const openFolds = new Set();

  function el(tag, className = '', ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter(Boolean));
    return node;
  }
  const icon = (name) => { const node = el('i', 'ph ph-' + name); node.setAttribute('aria-hidden', 'true'); return node; };
  function button(className, name, text, action) {
    const node = el('button', className, icon(name), text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function load(force) {
    loading ??= api.list(force).then((value) => { groups = value; failure = ''; }, (error) => { failure = String(error?.message ?? error); })
      .finally(() => { loading = null; draw(); });
    draw();
  }

  function row(item) {
    const mark = typeof connectorMark === 'function' ? connectorMark(item.title, 18) : icon('plug');
    const state = el('span', 'conn-state', labels[item.status] ?? item.status);
    state.dataset.status = item.status;
    return el('li', 'conn-row', el('span', 'conn-mark', mark), el('span', 'conn-name', item.title), el('small', 'conn-source', item.source), state);
  }

  function section(group, query) {
    const shown = group.connectors.filter((item) => !query || `${item.title} ${item.source} ${labels[item.status]}`.toLowerCase().includes(query));
    if (query && !shown.length) return null;
    const ready = shown.filter((item) => usable.has(item.status));
    const rest = shown.filter((item) => !usable.has(item.status));
    const manage = button('conn-manage', 'arrow-square-out', 'Manage in ' + group.app, async () => {
      stale = true;
      try { await api.open(group.id); if (group.hint) say(group.hint); } catch { say('Could not open ' + group.app + '. Check that the desktop app is installed.'); }
    });
    const add = button('conn-manage', 'plus', 'Add MCP', async () => {
      stale = true;
      try { await api.open(group.id, 'mcp'); if (group.mcpHint) say(group.mcpHint); } catch { say('Could not open ' + group.app + '. Check that the desktop app is installed.'); }
    });
    const header = el('header', '', el('h3', '', group.name), el('small', '', group.error ? '' : `${group.connectors.filter((item) => usable.has(item.status)).length} ready`), add, manage);
    let fold = null;
    if (rest.length) {
      fold = el('details', 'conn-rest', el('summary', '', `Not connected (${rest.length})`), el('ul', '', ...rest.map(row)));
      fold.open = Boolean(query) || openFolds.has(group.id);
      fold.addEventListener('toggle', () => { if (fold.open) openFolds.add(group.id); else openFolds.delete(group.id); });
    }
    const empty = group.error ? `Could not read the list. Check that ${group.name} is installed and signed in.` : shown.length ? '' : 'No connectors yet.';
    return el('section', 'conn-app', header, ready.length ? el('ul', '', ...ready.map(row)) : null, empty ? el('p', 'conn-empty', empty) : null, fold);
  }

  const say = (text) => window.showToast?.(text);

  function draw() {
    if (!view || !view.root.isConnected) return;
    view.refresh.disabled = Boolean(loading);
    if (!groups) {
      view.list.replaceChildren(el('p', 'conn-empty', failure || 'Checking Claude Code, Codex and Antigravity…'));
      return;
    }
    const sections = groups.map((group) => section(group, view.query)).filter(Boolean);
    view.list.replaceChildren(...(sections.length ? sections : [el('p', 'conn-empty', 'No connectors match your search.')]));
  }

  function render({ bodyEl, searchQuery = '' }) {
    if (!view || view.root.parentElement !== bodyEl) {
      const note = el('p', 'conn-note', 'Each model uses the connectors of its own app. Add and sign in to them there.');
      const refresh = button('conn-manage', 'arrows-clockwise', 'Refresh', () => load(true));
      const list = el('div', 'conn-list');
      view = { note, refresh, list, root: el('div', 'conn-view', el('div', 'conn-top', note, refresh), list) };
      bodyEl.replaceChildren(view.root);
      load(false);
    }
    view.query = searchQuery.trim().toLowerCase();
    draw();
  }

  // Back from the app: read the lists again.
  window.addEventListener('focus', () => {
    if (!stale || !view?.root.isConnected || !view.root.offsetParent) return;
    stale = false;
    load(true);
  });

  window.relayConnectorsUI = { render };
})();
