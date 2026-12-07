// Up to four chats side by side, each a whole chat: its messages, Chat/Trajectory, composer and counters. Relay has one
// working conversation view; it stands in the focused column. Every other column is a copy of that view as it was for its
// chat, holding the chat's own message elements (so a reply still being written keeps appearing). Clicking a column
// brings the working view there.
(() => {
  const workspace = document.querySelector('.workspace');
  const pane = workspace.querySelector(':scope > main');
  const layer = document.createElement('div');
  layer.id = 'chat-grid';
  layer.hidden = true;
  workspace.append(layer);

  let tabs = [];
  let focusedId = null;
  let actions = {};
  let building = false;
  const columns = new Map(); // tab id -> { tab, root, view }

  const viewOnScreen = () => pane.querySelector('#chat-tabs [aria-selected="true"]')?.dataset.tab ?? 'chat';

  // A copy of the working view for the chat that is on screen right now.
  function snapshot(tab) {
    columns.get(tab.id)?.root.remove();
    const root = pane.cloneNode(true);
    root.removeAttribute('style');
    root.removeAttribute('id');
    delete root.dataset.splitSide;
    root.classList.add('chat-column');
    root.querySelector('#chat-log')?.replaceChildren();
    // Typed text is not part of a copy.
    const typed = [...pane.querySelectorAll('textarea')];
    root.querySelectorAll('textarea').forEach((field, index) => { field.value = typed[index]?.value ?? ''; field.readOnly = true; });
    root.querySelectorAll('iframe, webview, video').forEach((node) => node.remove());
    const column = { tab, root, view: viewOnScreen() };
    root.addEventListener('click', (event) => {
      if (event.target.closest('a')) return;
      event.preventDefault();
      event.stopPropagation();
      const view = event.target.closest('#chat-tabs [data-tab]')?.dataset.tab ?? column.view;
      actions.focus?.(column.tab, view);
    }, true);
    columns.set(tab.id, column);
    return column;
  }

  // Before another chat takes the working view, the one in it keeps a copy.
  function leaving(next) {
    if (!tabs.length || building || !next || next.id === focusedId) return;
    const current = tabs.find((tab) => tab.id === focusedId);
    if (current && current.conv === currentConversation) snapshot(current);
  }

  // The columns fill the whole workspace right of the sidebar. The working view is taken out of the page's grid, so a
  // panel that opens, closes or floats cannot squeeze it or leave the columns measured for another width.
  const sidebar = workspace.querySelector(':scope > aside');
  const PLACED = ['position', 'left', 'top', 'width', 'height', 'margin', 'borderLeft'];
  function place() {
    if (!tabs.length) return;
    const left = sidebar && sidebar.offsetWidth ? sidebar.offsetLeft + sidebar.offsetWidth : 0;
    const area = { width: workspace.clientWidth - left, height: workspace.clientHeight };
    const width = area.width / tabs.length;
    tabs.forEach((tab, index) => {
      const x = Math.round(index * width);
      const box = { left: left + x + 'px', top: '0px', width: Math.round((index + 1) * width) - x + 'px', height: area.height + 'px', borderLeft: index ? '1px solid var(--line-strong)' : '' };
      if (tab.id === focusedId) Object.assign(pane.style, box, { position: 'absolute', margin: '0' });
      else if (columns.has(tab.id)) Object.assign(columns.get(tab.id).root.style, box);
    });
  }
  const unplace = () => { for (const name of PLACED) pane.style[name] = ''; };

  // The chat's own message elements go into its column.
  function fill(column) {
    const log = column.root.querySelector('#chat-log');
    const rows = column.tab.conv?.rows ?? [];
    if (!log || !rows.length) return;
    log.replaceChildren(...rows);
    if (column.view === 'chat') log.hidden = false;
    requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  }

  function show(chats, focused, handlers) {
    if (building) return;
    building = true;
    try {
      tabs = chats;
      focusedId = focused?.id ?? chats[0].id;
      actions = handlers;
      workspace.dataset.chatGrid = String(chats.length);
      layer.hidden = false;
      for (const [id, column] of columns) if (!chats.some((tab) => tab.id === id)) { column.root.remove(); columns.delete(id); }
      const focusedTab = chats.find((tab) => tab.id === focusedId);
      // A chat that has no copy yet is opened once, copied, and left again.
      const missing = chats.filter((tab) => tab.id !== focusedId && !columns.has(tab.id));
      for (const tab of missing) if (actions.select(tab)) snapshot(tab);
      if (missing.length) actions.select(focusedTab);
      const own = columns.get(focusedId);
      if (own) { own.root.remove(); columns.delete(focusedId); }
      for (const column of columns.values()) {
        column.tab = chats.find((tab) => tab.id === column.tab.id) ?? column.tab;
        fill(column);
        if (!column.root.isConnected) layer.append(column.root);
      }
      place();
    } finally { building = false; }
    requestAnimationFrame(() => { place(); window.dispatchEvent(new Event('resize')); });
  }

  function hide() {
    if (!tabs.length) return;
    tabs = [];
    columns.clear();
    layer.replaceChildren();
    layer.hidden = true;
    unplace();
    delete workspace.dataset.chatGrid;
    window.dispatchEvent(new Event('resize'));
  }

  const resized = new ResizeObserver(() => place());
  resized.observe(workspace);
  if (sidebar) resized.observe(sidebar);
  window.relayChatGrid = { show, hide, leaving };
})();
