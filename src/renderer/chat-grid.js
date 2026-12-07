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

  function place() {
    if (!tabs.length) return;
    pane.style.margin = '';
    pane.style.borderLeft = '';
    // Layout positions (offset*), which a tab-switch animation does not move.
    const cell = { left: pane.offsetLeft, top: pane.offsetTop, width: pane.offsetWidth, height: pane.offsetHeight };
    const width = cell.width / tabs.length;
    tabs.forEach((tab, index) => {
      const x = Math.round(index * width);
      const w = Math.round((index + 1) * width) - x;
      const divider = index ? '1px solid var(--line-strong)' : '';
      if (tab.id === focusedId) {
        pane.style.margin = `0 ${Math.max(0, cell.width - x - w)}px 0 ${x}px`;
        pane.style.borderLeft = divider;
        return;
      }
      const column = columns.get(tab.id);
      if (column) Object.assign(column.root.style, { left: cell.left + x + 'px', top: cell.top + 'px', width: w + 'px', height: cell.height + 'px', borderLeft: divider });
    });
  }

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
    pane.style.margin = '';
    pane.style.borderLeft = '';
    delete workspace.dataset.chatGrid;
    window.dispatchEvent(new Event('resize'));
  }

  new ResizeObserver(() => place()).observe(workspace);
  window.relayChatGrid = { show, hide, leaving };
})();
