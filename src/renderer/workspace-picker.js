// The workspace picker at the bottom left of the Code composer: the folder the agent works in, a menu of the folders used
// so far (a click switches to one) and "Add workspace…" (the usual folder dialog).
(() => {
  const button = document.getElementById('workspace-picker');
  const menu = document.getElementById('workspace-menu');
  const name = document.getElementById('workspace-picker-name');
  const label = document.getElementById('workspace-root');
  const api = window.relayWorkspace;
  if (!button || !menu || !name || !label || !api?.known) return;

  let selectedRoot = '';
  const composer = document.getElementById('composer') ?? button.closest('.composer');
  // A session without a folder is a plain chat; choosing a folder turns it into a session that works in that folder.
  const inFolder = () => composer?.dataset.mode === 'code';
  const refresh = (root = label.dataset.root) => {
    selectedRoot = root ?? '';
    name.textContent = (inFolder() && selectedRoot.split(/[\\/]/).filter(Boolean).at(-1)) || 'No folder';
    button.title = inFolder() && selectedRoot ? 'Workspace folder: ' + selectedRoot : 'Choose a folder to work in';
  };
  composer?.addEventListener('workspace-mode', () => refresh());
  // The folder dialog answers later: the session switches when the folder has really changed.
  let enterOnChange = 0;
  const enterFolderMode = () => { if (composer?.dataset.mode !== 'code') window.relaySwitchMode?.('code'); };
  new MutationObserver(() => { refresh(); if (enterOnChange > Date.now() && selectedRoot) { enterOnChange = 0; enterFolderMode(); } }).observe(label, { attributes: true, attributeFilter: ['data-project', 'data-root'] });
  refresh();
  void api.current().then(root => { if (!selectedRoot) refresh(root); }).catch(() => {});

  const close = () => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); };
  const item = (iconName, text, handler, extra) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.setAttribute('role', 'menuitem');
    const icon = document.createElement('i');
    icon.className = 'ph ph-' + iconName;
    icon.setAttribute('aria-hidden', 'true');
    const span = document.createElement('span');
    span.textContent = text;
    node.append(span);
    if (extra) node.append(extra);
    node.prepend(icon);
    node.addEventListener('click', handler);
    return node;
  };
  async function open() {
    let folders = [];
    try { folders = await api.known(); } catch { /* an empty list */ }
    const current = selectedRoot;
    const same = (a, b) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
    menu.replaceChildren(
      ...folders.map((folder) => {
        const active = current && same(folder.path, current);
        const mark = document.createElement('i');
        mark.className = 'ph ph-check';
        mark.setAttribute('aria-hidden', 'true');
        const entry = item('folder-simple', folder.name, async () => {
          close();
          if (active || await window.relayEditor?.confirmWorkspaceChange?.() === false) return;
          try { refresh(await api.use(folder.path)); enterFolderMode(); } catch (error) { window.showToast?.(String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''), { key: 'workspace-use', kind: 'info', duration: 5000 }); }
        }, active ? mark : null);
        entry.title = folder.path;
        return entry;
      }),
      ...(folders.length ? [document.createElement('hr')] : []),
      item('plus', 'Add workspace…', () => { close(); enterOnChange = Date.now() + 120000; document.getElementById('choose-workspace')?.click(); }));
    menu.hidden = false;
    const btnRect = button.getBoundingClientRect();
    const openDown = (innerHeight - btnRect.bottom - 16) >= Math.min(menu.offsetHeight || 220, 260);
    if (openDown) {
      menu.style.top = (button.offsetTop + button.offsetHeight + 6) + 'px';
      menu.style.bottom = 'auto';
    } else {
      menu.style.top = 'auto';
      menu.style.bottom = '-8px';
    }
    button.setAttribute('aria-expanded', 'true');
  }
  button.addEventListener('click', (event) => { event.stopPropagation(); if (menu.hidden) void open(); else close(); });
  document.addEventListener('click', (event) => { if (!menu.hidden && !menu.contains(event.target)) close(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !menu.hidden) close(); });
})();
