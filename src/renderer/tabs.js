// Tabs in the title bar. Every view is a tab: a Chat or Code conversation, the browser, the whiteboard, the virtual machine.
// Drag a tab into the workspace to join it with the view on screen.
//
// The views themselves (conversation, browser panel, board, VM panel) are the same ones as before. The tabs decide which of them
// is on screen by driving their old toggle buttons, which live on in a hidden strip (#tab-handles), and they follow panels that
// are opened or closed from elsewhere (the AI, a slash command, the panel's own close button).
(() => {
  const $ = (id) => document.getElementById(id);
  const strip = $('tab-strip');
  if (!strip || typeof createTabModel !== 'function') return;
  // The strip never glides under the wheel (the wheel switches tabs, see stepTabs); the tab on screen is kept in view, and a soft
  // fade at an edge shows that more tabs wait behind it.
  const fadeEdges = () => {
    strip.toggleAttribute('data-fade-left', strip.scrollLeft > 2);
    strip.toggleAttribute('data-fade-right', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
  };
  const revealActive = () => {
    const cell = strip.querySelector('.tab-cell[data-active]');
    if (cell) {
      const from = cell.getBoundingClientRect(), box = strip.getBoundingClientRect(), pad = 28;
      if (from.left < box.left + pad) strip.scrollLeft -= box.left + pad - from.left;
      else if (from.right > box.right - pad) strip.scrollLeft += from.right - (box.right - pad);
    }
    fadeEdges();
  };
  strip.addEventListener('scroll', fadeEdges, { passive: true });
  new ResizeObserver(fadeEdges).observe(strip);

  const model = createTabModel();
  const meta = {
    chat: { icon: 'code', label: 'Session' },
    code: { icon: 'code', label: 'Session' },
    editor: { icon: 'code-block', label: 'Code Editor', handle: 'toggle-editor' },
    browser: { icon: 'globe', label: 'Browser', handle: 'toggle-browser' },
    whiteboard: { icon: 'chalkboard-simple', label: 'Whiteboard', handle: 'whiteboard-mode' },
    vm: { icon: 'desktop-tower', label: 'Virtual machine', handle: 'toggle-vm' },
    office: { icon: 'table', label: 'Spreadsheet', handle: 'toggle-office' },
    design3d: { icon: 'cube', label: '3D Design', handle: 'toggle-design3d' },
    pcb: { icon: 'cpu', label: 'PCB Design', handle: 'toggle-pcb' },
  };
  const docLabels = { sheet: 'Spreadsheet', doc: 'Document', slide: 'Presentation' };
  const docIcons = { sheet: 'table', doc: 'file-text', slide: 'presentation-chart' };
  const panelOpen = {
    browser: () => $('toggle-browser').getAttribute('aria-expanded') === 'true',
    vm: () => $('toggle-vm').getAttribute('aria-expanded') === 'true',
    whiteboard: () => document.body.dataset.board === 'on',
    editor: () => !$('files-dialog').hidden,
    office: () => $('toggle-office').getAttribute('aria-expanded') === 'true',
    design3d: () => $('toggle-design3d')?.getAttribute('aria-expanded') === 'true',
    pcb: () => $('toggle-pcb')?.getAttribute('aria-expanded') === 'true',
  };
  const say = (text) => window.showToast?.(text, { key: 'tabs', kind: 'info', duration: 4000 });
  const icon = (name, extra = '') => { const node = document.createElement('i'); node.className = `ph ph-${name} ${extra}`.trim(); node.setAttribute('aria-hidden', 'true'); return node; };
  let applying = 0;
  let dragId = null;
  let collapsedPane = null;
  const workspace = document.querySelector('.workspace');
  const splitToggle = $('split-panel-toggle');
  const splitDivider = $('split-panel-divider');
  const conversationPane = workspace.querySelector(':scope > main');
  const panelElement = (kind) => $(kind === 'editor' ? 'files-dialog' : kind + '-panel');
  const paneElement = (tab) => model.isMain(tab) ? conversationPane : panelElement(tab.kind);
  const shownMembers = (members = model.layout().members) => members.filter(tab => tab.id !== collapsedPane || members.length === 1);
  // Several chats are laid out by chat-grid.js, without the two-pane divider and toggle.
  function positionSplit(members = model.layout().members) {
    const right = members.filter(model.isMain).length > 1 ? null : members[1];
    splitToggle.hidden = !right;
    if (!right) return;
    const collapsed = collapsedPane === right.id;
    const rect = workspace.getBoundingClientRect();
    const boundary = collapsed ? rect.right : paneElement(right).getBoundingClientRect().left;
    const edge = boundary - rect.left - splitToggle.offsetWidth - 3;
    splitToggle.style.left = Math.max(0, edge) + 'px';
    const label = (collapsed ? 'Show ' : 'Hide ') + labelOf(right);
    splitToggle.title = label;
    splitToggle.setAttribute('aria-label', label);
    splitToggle.setAttribute('aria-expanded', String(!collapsed));
    splitToggle.firstElementChild.className = 'ph ph-caret-' + (collapsed ? 'left' : 'right');
  }
  splitToggle.addEventListener('click', () => {
    const right = model.layout().members[1];
    if (!right) return;
    collapsedPane = collapsedPane === right.id ? null : right.id;
    apply();
    render();
  });
  const splitResize = new ResizeObserver(() => positionSplit());
  splitResize.observe(workspace);
  splitResize.observe(conversationPane);
  for (const kind of Object.keys(panelOpen)) splitResize.observe(panelElement(kind));

  // ----- Conversations -----
  const freshConversation = (kind) => ({ title: defaultTitle, updatedAt: Date.now(), mode: kind });
  // The tab and the composer under it must say the same: a chat that has started decides by its history, an empty one
  // follows its tab.
  function syncMode(tab) {
    const shown = composer.dataset.mode === 'code' ? 'code' : 'chat';
    if (shown === tab.kind) return;
    if (messages.length || chatMessages.length) tab.kind = shown;
    else { setWorkspaceMode(tab.kind, false); tab.conv.mode = tab.kind; }
  }
  function showConversation(tab) {
    if (tab.conv === currentConversation) {
      window.restoreConversationModel?.(tab.conv);
      syncMode(tab);
      return true;
    }
    const target = tab.conv;
    selectConversation(target);
    if (currentConversation !== target) return false;
    syncMode(tab);
    return true;
  }

  // Browsers and whiteboards can be opened several times: the second and later ones are numbered.
  // Panels docked to a conversation keep their clean base label (e.g. "Browser") instead of incrementing on every reopen.
  const made = {};
  function addTab(kind, props = {}) {
    if (props.ownerConvId) return model.add(kind, { n: 1, ...props });
    made[kind] = (made[kind] ?? 0) + 1;
    return model.add(kind, { n: made[kind], ...props });
  }
  function labelOf(tab) {
    if (tab.name) return tab.name;
    if (model.isMain(tab)) return tab.conv?.title || defaultTitle;
    if (tab.kind === 'office') {
      const label = docLabels[tab.docKind] ?? 'Document';
      return model.tabs.filter((entry) => entry.kind === 'office' && entry.docKind === tab.docKind).length > 1 ? label + ' ' + (tab.n ?? 1) : label;
    }
    if (tab.ownerConvId) return meta[tab.kind].label;
    const several = model.tabs.filter((entry) => entry.kind === tab.kind).length > 1 || (tab.n ?? 1) > 1;
    return several ? meta[tab.kind].label + ' ' + (tab.n ?? 1) : meta[tab.kind].label;
  }

  // What a side view tab shows. A whiteboard or browser opened from the + menu has contents of its own; one that an agent or
  // a command opened has none of its own and works with the open conversation, as these views always did.
  const loaded = { browser: null, whiteboard: null };
  let binding = Promise.resolve();
  function bindInstance(tab) {
    if (tab.kind === 'office') { void window.relayOffice?.show(tab); return; }
    if (tab.kind === 'design3d') { void window.relayDesign3d?.show(tab); return; }
    if (tab.kind === 'pcb') { void window.relayPcb?.show(tab); return; }
    if (tab.kind === 'whiteboard') {
      if (loaded.whiteboard === tab.id) return;
      loaded.whiteboard = tab.id;
      window.relayBoard?.attach?.(tab.boardId ?? null);
    } else if (tab.kind === 'browser') {
      if (loaded.browser === tab.id) return;
      const pages = window.relayBrowserSession;
      if (!pages) return;
      const previous = model.get(loaded.browser);
      if (previous?.session) previous.session = pages.snapshot();
      loaded.browser = tab.id;
      if (tab.adoptSessionId) {
        const adoptId = tab.adoptSessionId;
        delete tab.adoptSessionId;
        tab.sessionId = adoptId;
        pages.bound = true;
        pages.sessionId = adoptId;
        binding = Promise.resolve();
      } else if (tab.session) {
        tab.sessionId = tab.id;
        pages.bound = true;
        binding = pages.switchSession(tab.id, tab.session, tab.profile ?? 'default');
      } else {
        pages.bound = false;
        const fallbackSessionId = tab.ownerConvId ? 'conv:' + tab.ownerConvId : tab.id;
        tab.sessionId = fallbackSessionId;
        binding = pages.switchSession(fallbackSessionId, currentConversation.browser ?? null, 'default');
      }
    }
  }
  const busyOf = (tab) => model.isMain(tab) && Boolean(tab.conv === currentConversation ? activeTurn : tab.conv?.turn);
  const unreadOf = (tab) => model.isMain(tab) && Boolean(tab.conv?.unread) && tab.conv !== currentConversation;

  // ----- Putting the active tab on screen -----
  function click(id) { $(id)?.click(); }
  function apply() {
    applying++;
    try {
      const { members } = model.layout();
      const visible = shownMembers(members);
      const focused = model.layout().main;
      const main = visible.includes(focused) ? focused : visible.find(model.isMain);
      window.relayChatGrid?.leaving(main);
      if (main && !showConversation(main)) return false;
      const panels = visible.filter((tab) => !model.isMain(tab));
      const chats = visible.filter(model.isMain);
      for (const kind of Object.keys(panelOpen)) delete panelElement(kind).dataset.float;
      if (chats.length > 1) for (const panel of panels) panelElement(panel.kind).dataset.float = '';
      // The terminal is no tab, but over several chats it floats like the other tools.
      const terminal = $('terminal-panel');
      if (terminal) { if (chats.length > 1) terminal.dataset.float = ''; else delete terminal.dataset.float; }
      const wanted = new Set(panels.map((tab) => tab.kind));
      const resizablePair = visible.length === 2 && chats.length < 2 && (!main || ['editor', 'pcb'].includes(panels[0]?.kind));
      if (resizablePair && main) window.hideViewerNow?.();
      workspace.toggleAttribute('data-panel-pair', resizablePair);
      splitDivider.hidden = !resizablePair;
      delete conversationPane.dataset.splitSide;
      for (const kind of Object.keys(panelOpen)) delete panelElement(kind).dataset.splitSide;
      if (resizablePair) visible.forEach((tab, index) => { paneElement(tab).dataset.splitSide = index ? 'right' : 'left'; });
      if (main) delete document.body.dataset.solo;
      else document.body.dataset.solo = panels[0]?.kind ?? '';
      for (const panel of panels) bindInstance(panel);
      // The wanted view opens first: it takes the place of another side view with a cross-fade, instead of two slide animations.
      window.relayKeepPanels = panels.length === 2;
      for (const kind of wanted) if (!panelOpen[kind]()) click(meta[kind].handle);
      for (const kind of Object.keys(panelOpen)) if (!wanted.has(kind) && panelOpen[kind]()) click(meta[kind].handle);
      positionSplit(members);
      if (chats.length > 1) {
        window.relayChatGrid?.show(chats, main, {
          select: showConversation,
          focus: (tab, view) => {
            if (!model.get(tab.id)) return;
            model.setActive(tab.id);
            apply();
            render();
            window.setChatTab?.(view);
            if (view === 'chat') $('prompt')?.focus();
          },
        });
      } else window.relayChatGrid?.hide();
      if (!main && $('toggle-terminal').getAttribute('aria-expanded') === 'true') click('toggle-terminal');
      return true;
    } finally { window.relayKeepPanels = false; applying--; }
  }

  function slideIn(direction) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const area = document.querySelector('.workspace');
    area._tabSlide?.cancel();
    // The page of the browser panel is a native layer that cannot move with the interface: it is hidden while the area slides.
    document.body.dataset.tabSwitch = '1';
    window.dispatchEvent(new Event('resize'));
    const animation = area.animate([{ transform: 'translateX(' + direction * 56 + 'px)', opacity: 0.15 }, { transform: 'translateX(0)', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22, .8, .3, 1)' });
    area._tabSlide = animation;
    const done = () => {
      if (area._tabSlide !== animation) return;
      area._tabSlide = null;
      delete document.body.dataset.tabSwitch;
      window.dispatchEvent(new Event('resize'));
    };
    animation.onfinish = done;
    animation.oncancel = done;
  }

  function activate(id) {
    const wasHome = home;
    setHome(false);
    const before = model.active();
    const from = model.tabs.indexOf(before);
    model.setActive(id);
    if (collapsedPane === id) collapsedPane = null;
    const target = model.get(id);
    const sameView = !wasHome && before && target && model.membersOf(target).includes(before);
    const switchingView = !sameView && from >= 0 && target;
    // The workspace animates between views. Revealing a collapsed panel within the same view uses its own slide.
    window.relayInstantPanels = Boolean(switchingView);
    let shown;
    try { shown = apply(); } finally { window.relayInstantPanels = false; }
    if (!shown) {
      if (before) model.setActive(before.id);
      render();
      return false;
    }
    render();
    if (switchingView) slideIn(model.tabs.indexOf(target) >= from ? 1 : -1);
    return true;
  }

  function ownerTabForTurn(turnId) {
    if (!turnId || typeof turns === 'undefined') return null;
    const turn = turns.get(turnId);
    if (!turn?.owner) return null;
    return model.tabs.find((entry) => model.isMain(entry) && entry.conv === turn.owner) ?? null;
  }
  function isTurnOnScreen(turnId) {
    if (!turnId) return !home;
    const ownerTab = ownerTabForTurn(turnId);
    if (ownerTab) return !home && shownMembers().includes(ownerTab);
    // A chat with no tab of its own works in the background: nothing of it may open beside what the user is looking at.
    const owner = typeof turns === 'undefined' ? null : turns.get(turnId)?.owner;
    return !home && (!owner || owner === currentConversation);
  }
  function officeTabForTurn(turnId, kind = null) {
    const ownerTab = ownerTabForTurn(turnId);
    if (!ownerTab) return null;
    return model.membersOf(ownerTab).find((entry) => entry.kind === 'office' && (!kind || (entry.docKind ?? 'sheet') === kind)) ?? null;
  }
  function design3dTabForTurn(turnId) {
    const ownerTab = ownerTabForTurn(turnId);
    if (!ownerTab) return null;
    return model.membersOf(ownerTab).find((entry) => entry.kind === 'design3d')
      ?? (ownerTab.conv?.id ? model.tabs.find((entry) => entry.kind === 'design3d' && !entry.group && entry.ownerConvId === ownerTab.conv.id) : null)
      ?? null;
  }
  const design3dTab = (designId) => model.tabs.find((tab) => tab.kind === 'design3d' && tab.designId === designId);
  function openDesign3d({ designId, name, besideChat = true, turnId } = {}) {
    const ownerTab = turnId ? ownerTabForTurn(turnId) : null;
    const inBackground = Boolean(turnId && !isTurnOnScreen(turnId));
    if (!inBackground) setHome(false);
    let tab = designId ? design3dTab(designId) : null;
    if (!tab) {
      tab = addTab('design3d', {
        designId: designId || crypto.randomUUID(),
        ...(name ? { name } : {}),
        ...(ownerTab?.conv?.id ? { ownerConvId: ownerTab.conv.id } : {}),
      });
    } else if (name && !tab.name) {
      tab.name = name;
    }
    if (inBackground) {
      if (ownerTab) {
        recordChatTool(ownerTab.conv, toolEntryFromTab(tab));
        if (!model.membersOf(ownerTab).includes(tab)) {
          const existingPanel = model.membersOf(ownerTab).find((entry) => !model.isMain(entry));
          if (existingPanel) parkChatPanel(ownerTab, existingPanel);
          model.detach(tab);
          model.merge(tab.id, ownerTab.id, { activate: false });
        }
      }
      render();
      return tab;
    }
    if (besideChat) {
      let targetMain = ownerTab ?? model.layout().main;
      if (!targetMain) targetMain = model.add('code', { conv: freshConversation('code') });
      if (targetMain.conv?.id && !tab.ownerConvId) tab.ownerConvId = targetMain.conv.id;
      recordChatTool(targetMain.conv, toolEntryFromTab(tab));
      if (!model.membersOf(targetMain).includes(tab)) {
        const existingPanel = model.membersOf(targetMain).find((entry) => !model.isMain(entry));
        if (existingPanel) parkChatPanel(targetMain, existingPanel);
        model.detach(tab);
        if (model.merge(tab.id, targetMain.id).ok) {
          if (collapsedPane === tab.id) collapsedPane = null;
          if (apply()) { render(); return tab; }
        }
      } else {
        if (collapsedPane === tab.id) collapsedPane = null;
        activate(targetMain.id);
        return tab;
      }
    }
    activate(tab.id);
    return tab;
  }
  // The "Attach" button of 3D Design and PCB Design: beside a Code tab (the one it came from, else a new one), or on its own again.
  function toggleAttach(kind, designId) {
    const tab = model.tabs.find((entry) => entry.kind === kind && entry.designId === designId);
    if (!tab) return;
    if (tab.group) { model.ungroup(tab.id); collapsedPane = null; activate(tab.id); return; }
    const free = (entry) => entry.kind === 'code' && !model.membersOf(entry).some((other) => !model.isMain(other));
    const conversation = (tab.ownerConvId ? model.tabs.find((entry) => model.isMain(entry) && entry.conv?.id === tab.ownerConvId && !entry.group) : null)
      ?? model.tabs.findLast(free) ?? model.add('code', { conv: freshConversation('code') });
    if (conversation.conv?.id) tab.ownerConvId = conversation.conv.id;
    model.detach(tab);
    model.merge(tab.id, conversation.id);
    collapsedPane = null;
    activate(conversation.id);
  }
  async function revealDesign3d(designId, turnId) {
    if (turnId && !isTurnOnScreen(turnId)) return false;
    const tab = design3dTab(designId);
    if (!tab) return false;
    const ownerTab = turnId ? ownerTabForTurn(turnId) : model.layout().main;
    if (ownerTab && !model.membersOf(ownerTab).includes(tab)) {
      const existingPanel = model.membersOf(ownerTab).find((entry) => !model.isMain(entry));
      if (existingPanel) parkChatPanel(ownerTab, existingPanel);
      model.detach(tab);
      model.merge(tab.id, ownerTab.id);
    }
    if (collapsedPane === tab.id) collapsedPane = null;
    setHome(false);
    if (ownerTab) {
      if (apply()) { render(); return true; }
    }
    return activate(tab.id);
  }

  // ----- Opening and closing tabs -----
  // A spreadsheet (later also documents and presentations) as a tab of its own. A file opens as it is; a new one starts empty.
  const normOfficePath = (file) => String(file ?? '').replaceAll('/', '\\').toLowerCase();
  function openOffice(docKind, props = {}) {
    const { besideChat, turnId, ...rest } = props;
    const ownerTab = turnId ? ownerTabForTurn(turnId) : null;
    const inBackground = Boolean(turnId && !isTurnOnScreen(turnId));
    if (!inBackground) setHome(false);
    const holder = ownerTab ?? (besideChat ? model.layout().main : null);
    const wantedPath = rest.path ? normOfficePath(rest.path) : '';
    let tab = (rest.docId ? model.tabs.find((entry) => entry.kind === 'office' && entry.docId === rest.docId) : null)
      ?? (wantedPath ? model.tabs.find((entry) => entry.kind === 'office' && entry.path && normOfficePath(entry.path) === wantedPath) : null);
    if (tab) {
      if (rest.name && !tab.name) tab.name = rest.name;
      if (rest.path && !tab.path) tab.path = rest.path;
      if (holder?.conv?.id && !tab.ownerConvId) tab.ownerConvId = holder.conv.id;
    } else {
      made['o-' + docKind] = (made['o-' + docKind] ?? 0) + 1;
      tab = addTab('office', { docKind, docId: crypto.randomUUID(), n: made['o-' + docKind], ...(holder?.conv?.id ? { ownerConvId: holder.conv.id } : {}), ...rest });
    }
    if (holder?.conv) recordChatTool(holder.conv, toolEntryFromTab(tab));
    if (inBackground) {
      if (ownerTab) {
        const existingPanel = model.membersOf(ownerTab).find((entry) => !model.isMain(entry));
        if (existingPanel) parkChatPanel(ownerTab, existingPanel);
        model.detach(tab);
        model.merge(tab.id, ownerTab.id, { activate: false });
      }
      render();
      return tab;
    }
    if (besideChat) {
      const targetMain = ownerTab ?? model.layout().main;
      const panel = targetMain ? model.membersOf(targetMain).find((entry) => !model.isMain(entry)) : null;
      if (targetMain && panel !== tab) {
        if (panel) parkChatPanel(targetMain, panel);
        model.detach(tab);
        if (model.merge(tab.id, targetMain.id).ok && apply()) { render(); return tab; }
      }
    }
    activate(tab.id);
    return tab;
  }
  const docKindOf = (file) => (/\.xlsx?$|\.csv$/i.test(file) ? 'sheet' : /\.docx?$/i.test(file) ? 'doc' : /\.pptx?$/i.test(file) ? 'slide' : null);
  async function openOfficeFile(kind) {
    const file = await window.relayOffice?.chooseFile(kind);
    if (!file) return;
    const docKind = docKindOf(file.name);
    if (!docKind) { say('This kind of file cannot be opened here.'); return; }
    const existing = model.tabs.find((entry) => entry.kind === 'office' && entry.path === file.path);
    if (existing) { activate(existing.id); return; }
    openOffice(docKind, { path: file.path, name: file.name });
  }
  function openKind(kind) {
    if (kind === 'sheet' || kind === 'doc' || kind === 'slide') { openOffice(kind); return; }
    // With a conversation on screen, "Whiteboard" means that conversation's board.
    const beside = kind === 'whiteboard' && !home ? model.layout().main : null;
    if (beside?.conv) {
      if (model.layout().panel?.kind !== 'whiteboard') toggleBarPanel('whiteboard');
      return;
    }
    setHome(false);
    if (kind === 'chat' || kind === 'code') {
      kind = 'code'; // one kind of session: it can work with files and commands
      const tab = model.add(kind, { conv: freshConversation(kind) });
      if (!activate(tab.id)) model.remove(tab.id);
      render();
      return;
    }
    if (kind === 'vm' || kind === 'editor') {
      const existing = model.tabs.find((tab) => tab.kind === kind);
      if (existing) {
        if (kind === 'editor') model.detach(existing);
        activate(existing.id);
        return;
      }
      activate(addTab(kind).id);
      return;
    }
    if (kind === 'design3d' || kind === 'pcb') {
      // A window of its own; its "Attach" button puts it beside a conversation.
      activate(addTab(kind, { designId: crypto.randomUUID() }).id);
      return;
    }
    // Every browser and whiteboard from the + menu is a new one.
    const tab = addTab(kind, kind === 'whiteboard' ? { boardId: crypto.randomUUID() } : { session: { tabs: [], active: 0 } });
    activate(tab.id);
  }

  // A browser tab with a profile of its own ("private:<id>" leaves nothing behind, "profile:<name>" keeps its own sign-ins).
  function openBrowser({ profile, name } = {}) {
    setHome(false);
    const tab = addTab('browser', { session: { tabs: [], active: 0 }, profile: profile ?? 'default', ...(name ? { name } : {}) });
    activate(tab.id);
  }
  function withEditorChat() {
    const editor = model.tabs.find((tab) => tab.kind === 'editor');
    if (!editor) return;
    const conversation = model.layout().main ?? model.tabs.find((tab) => tab.kind === 'code')
      ?? addTab('code', { conv: freshConversation('code') });
    if (!conversation.group || conversation.group !== editor.group) {
      model.ungroup(conversation.id);
      model.merge(editor.id, conversation.id);
    }
    collapsedPane = null;
    activate(conversation.id);
  }
  const iconOf = (tab) => (tab.kind === 'office' ? docIcons[tab.docKind] ?? 'file' : tab.conv?.incognito ? 'ghost' : String(tab.profile ?? '').startsWith('private:') ? 'detective' : String(tab.profile ?? '').startsWith('profile:') ? 'user-circle' : meta[tab.kind].icon);

  // The tabs closed lately, newest last, so "Reopen closed tab" (Ctrl+Shift+T) can bring them back.
  const closed = [];
  function rememberClosed(tab) {
    if (tab.conv?.incognito || (model.isMain(tab) && !tab.conv)) return; // an incognito chat cannot be reopened
    const live = loaded.browser === tab.id && window.relayBrowserSession ? window.relayBrowserSession.snapshot() : tab.session;
    closed.push({ kind: tab.kind, docKind: tab.docKind, docId: tab.docId, designId: tab.designId, path: tab.path, n: tab.n, name: tab.name, boardId: tab.boardId, profile: tab.profile, pinned: tab.pinned, conv: tab.conv, session: live });
    if (closed.length > 15) closed.shift();
  }
  function reopenClosed() {
    const entry = closed.pop();
    if (!entry) return;
    setHome(false);
    const tab = addTab(entry.kind, Object.fromEntries(Object.entries(entry).filter(([key, value]) => key !== 'kind' && key !== 'n' && value !== undefined)));
    if (!activate(tab.id)) model.remove(tab.id);
    render();
  }
  const incognitoHasMessages = (tab) => Boolean(tab?.conv?.incognito && (tab.conv === currentConversation ? chatMessages.length || messages.length : tab.conv.chatMessages?.length || tab.conv.messages?.length));
  function confirmCloseIncognito(list) {
    const count = list.filter(incognitoHasMessages).length;
    if (!count) return true;
    return window.relayConfirm(count === 1 ? 'Its messages will be discarded.' : 'Their messages will be discarded.',
      { title: count === 1 ? 'Close this incognito chat?' : `Close ${count} incognito chats?`, ok: 'Close', danger: true });
  }
  async function closeSide(id, side) {
    const tab = model.get(id);
    if (!tab) return;
    const index = model.tabs.indexOf(tab);
    const mates = model.membersOf(tab);
    const targets = model.tabs.filter((entry, position) => !mates.includes(entry) && !entry.pinned && (side === 'left' ? position < index : position > index));
    if (targets.some(incognitoHasMessages) && !await confirmCloseIncognito(targets)) return;
    for (const other of targets) {
      rememberClosed(other);
      model.remove(other.id);
    }
    setHome(false);
    apply();
    render();
    setTimeout(() => window.forgetClosedIncognito?.(), 0);
  }

  // The pages of a browser belong to the chat it stood beside: closing it keeps them, and the next browser opened beside
  // that chat gets them back (also after a restart).
  const chatBrowsersKey = 'relay-chat-browsers-v1';
  const chatBrowsers = () => { try { return JSON.parse(localStorage.getItem(chatBrowsersKey) ?? '{}') ?? {}; } catch { return {}; } };
  const writeChatBrowsers = (map) => { try { localStorage.setItem(chatBrowsersKey, JSON.stringify(map)); } catch { /* not remembered */ } };
  function keepChatBrowser(tab) {
    if (String(tab.profile ?? '').startsWith('private:')) return;
    const convId = tab.ownerConvId ?? model.membersOf(tab).find((entry) => entry !== tab && model.isMain(entry))?.conv?.id;
    if (!convId) return;
    const live = loaded.browser === tab.id && window.relayBrowserSession ? window.relayBrowserSession.snapshot() : tab.session;
    const map = chatBrowsers();
    if (live?.tabs?.length) map[convId] = { tabs: live.tabs.slice(0, 30), active: live.active ?? 0 }; else delete map[convId];
    const keys = Object.keys(map);
    for (const key of keys.slice(0, Math.max(0, keys.length - 60))) delete map[key];
    writeChatBrowsers(map);
  }
  function takeChatBrowser(convId) {
    const map = chatBrowsers();
    const saved = map[convId];
    if (!saved) return { tabs: [], active: 0 };
    delete map[convId];
    writeChatBrowsers(map);
    return saved;
  }

  // ----- Per-chat tool bar (opposite Chat | Trajectory): 1 slot per tool type, replacing in place instead of duplicating -----
  const activeAiTools = new Map(); // convId -> Set<toolSlotKey>
  const toolSlotKey = (entry) => {
    if (!entry) return '';
    if (entry.kind === 'office') return 'office:' + (entry.docKind || 'doc');
    return entry.kind || entry.key || '';
  };
  const toolIconName = (entry) => {
    if (entry.kind === 'office') return docIcons[entry.docKind] ?? 'file-text';
    return meta[entry.kind]?.icon ?? 'wrench';
  };
  function toolEntryFromTab(tab) {
    if (!tab || model.isMain(tab)) return null;
    if (tab.kind === 'office') {
      const docKind = tab.docKind || 'doc';
      return { key: 'office:' + docKind, kind: 'office', docKind, docId: tab.docId, path: tab.path, name: tab.name || labelOf(tab) };
    }
    if (['design3d', 'pcb'].includes(tab.kind)) {
      return { key: tab.kind, kind: tab.kind, designId: tab.designId, name: tab.name || labelOf(tab) };
    }
    return { key: tab.kind, kind: tab.kind, name: meta[tab.kind]?.label ?? tab.kind };
  }
  function recordChatTool(conv, entry) {
    if (!conv || !entry) return;
    const slot = toolSlotKey(entry);
    if (!slot) return;
    conv.id ??= crypto.randomUUID();
    const list = conv.usedTools ??= [];
    let changed = false;
    // Collapse any legacy duplicates that map to the same tool slot.
    let existing = null;
    for (let i = list.length - 1; i >= 0; i--) {
      if (toolSlotKey(list[i]) === slot) {
        if (!existing) existing = list[i];
        else { list.splice(i, 1); changed = true; }
      }
    }
    if (existing) {
      if (existing.key !== slot) { existing.key = slot; changed = true; }
      for (const field of ['docKind', 'docId', 'designId', 'path', 'name']) {
        if (entry[field] && existing[field] !== entry[field]) { existing[field] = entry[field]; changed = true; }
      }
    } else {
      list.push({
        key: slot, kind: entry.kind,
        ...(entry.docKind ? { docKind: entry.docKind } : {}),
        ...(entry.docId ? { docId: entry.docId } : {}),
        ...(entry.designId ? { designId: entry.designId } : {}),
        ...(entry.path ? { path: entry.path } : {}),
        ...(entry.name ? { name: entry.name } : {}),
      });
      changed = true;
    }
    if (changed && typeof saveConversations === 'function') void saveConversations();
    renderChatToolsBar();
  }
  const boardHasContent = (boardId) => {
    if (!boardId) return false;
    try { return (JSON.parse(localStorage.getItem('relay-whiteboard:' + boardId) ?? 'null')?.objects?.length ?? 0) > 0; } catch { return false; }
  };
  const isBrowserTabUsed = (tab) => {
    if (!tab || tab.kind !== 'browser') return false;
    const live = loaded.browser === tab.id && window.relayBrowserSession ? window.relayBrowserSession.snapshot() : tab.session;
    return Boolean(live?.tabs?.some((entry) => entry?.url));
  };
  const isPanelTabUsed = (tab) => {
    if (!tab || model.isMain(tab)) return false;
    if (tab.kind === 'browser') return isBrowserTabUsed(tab);
    if (tab.kind === 'whiteboard') return boardHasContent(tab.boardId);
    return true;
  };
  function backfillChatTools(conv) {
    if (!conv) return [];
    const map = new Map();
    const put = (entry) => {
      const slot = toolSlotKey(entry);
      if (!slot) return;
      const prev = map.get(slot);
      const clean = Object.fromEntries(Object.entries(entry).filter(([, v]) => v));
      map.set(slot, prev ? { ...prev, ...clean, key: slot } : { ...clean, key: slot });
    };
    for (const entry of conv.usedTools ?? []) put(entry);
    if (conv.browser?.tabs?.some((t) => t?.url) || (conv.id && chatBrowsers()[conv.id]?.tabs?.some((t) => t?.url))) {
      put({ key: 'browser', kind: 'browser', name: 'Browser' });
    }
    if (boardHasContent(conv.boardId)) put({ key: 'whiteboard', kind: 'whiteboard', name: 'Whiteboard' });
    const allMsgs = [...(conv.messages ?? []), ...(conv.chatMessages ?? [])];
    for (const msg of allMsgs) {
      for (const doc of msg.officeDocs ?? []) {
        if (!doc?.id && !doc?.path) continue;
        const docKind = doc.kind || 'doc';
        put({ key: 'office:' + docKind, kind: 'office', docKind, docId: doc.id, path: doc.path, name: doc.title || doc.name || 'Document' });
      }
      for (const design of msg.designs ?? []) {
        if (!design?.id) continue;
        put({ key: 'design3d', kind: 'design3d', designId: design.id, name: design.title || '3D Design' });
      }
    }
    const { main, panel } = model.layout();
    if (main?.conv === conv && panel && isPanelTabUsed(panel)) put(toolEntryFromTab(panel));
    return [...map.values()];
  }
  // Parks a chat's current side panel cleanly (saving its state and keeping its icon in #chat-tools-bar)
  // instead of detaching it into an orphan top-bar tab.
  function parkChatPanel(main, panel) {
    if (!panel || model.isMain(panel)) return;
    if (main?.conv && isPanelTabUsed(panel)) recordChatTool(main.conv, toolEntryFromTab(panel));
    if (panel.kind === 'browser') {
      keepChatBrowser(panel);
      void window.relayBrowserSession?.destroySession?.(panel.id);
    }
    if (collapsedPane === panel.id) collapsedPane = null;
    model.remove(panel.id);
  }
  async function openChatTool(entry) {
    if (!entry) return;
    setHome(false);
    const { main, panel } = model.layout();
    if (!main) return;
    const conv = main.conv;
    const convId = conv ? (conv.id ??= crypto.randomUUID()) : '';
    const currentKey = panel ? toolEntryFromTab(panel)?.key : '';
    if (panel && currentKey === entry.key) {
      if (collapsedPane === panel.id) { collapsedPane = null; apply(); render(); return; }
      parkChatPanel(main, panel);
      apply();
      render();
      return;
    }
    if (entry.kind === 'office') {
      await openOfficeBesideCurrent({ id: entry.docId, kind: entry.docKind || 'doc', title: entry.name, path: entry.path });
      return;
    }
    if (entry.kind === 'design3d') {
      openDesign3d({ designId: entry.designId, name: entry.name, besideChat: true });
      return;
    }
    if (panel) parkChatPanel(main, panel);
    let tab = null;
    if (entry.kind === 'browser') {
      tab = (convId ? model.tabs.find((t) => t.kind === 'browser' && t.ownerConvId === convId) : null)
        ?? addTab('browser', { session: convId ? takeChatBrowser(convId) : { tabs: [], active: 0 }, ...(convId ? { ownerConvId: convId } : {}) });
    } else if (entry.kind === 'whiteboard') {
      tab = chatBoardTab(main);
    } else if (entry.kind === 'pcb') {
      tab = (entry.designId ? model.tabs.find((t) => t.kind === entry.kind && t.designId === entry.designId) : null)
        ?? addTab(entry.kind, { designId: entry.designId || crypto.randomUUID(), ...(entry.name ? { name: entry.name } : {}), ...(convId ? { ownerConvId: convId } : {}) });
    } else if (entry.kind === 'editor' || entry.kind === 'vm') {
      tab = model.tabs.find((t) => t.kind === entry.kind)
        ?? addTab(entry.kind, { ...(convId ? { ownerConvId: convId } : {}) });
    }
    if (!tab) return;
    model.detach(tab);
    if (!model.merge(tab.id, main.id).ok) model.setActive(tab.id);
    collapsedPane = null;
    apply();
    render();
  }
  function renderChatToolsBar() {
    const bar = $('chat-tools-bar');
    if (!bar) return;
    const { main, panel } = model.layout();
    const conv = main?.conv ?? (typeof currentConversation !== 'undefined' ? currentConversation : null);
    if (home || !conv) { bar.hidden = true; bar.replaceChildren(); return; }
    const entries = backfillChatTools(conv);
    if (!entries.length) { bar.hidden = true; bar.replaceChildren(); return; }
    const activeSet = conv.id ? activeAiTools.get(conv.id) : null;
    const openKey = panel && collapsedPane !== panel.id ? toolEntryFromTab(panel)?.key : '';
    bar.replaceChildren(...entries.map((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-tool-btn';
      btn.setAttribute('aria-pressed', String(entry.key === openKey));
      const label = entry.name || meta[entry.kind]?.label || entry.kind;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const isAiActive = Boolean(activeSet && (activeSet.has(entry.key) || activeSet.has(entry.kind)));
      if (isAiActive) btn.dataset.aiActive = 'true';
      btn.innerHTML = `<i class="ph ph-${toolIconName(entry)}" aria-hidden="true"></i>`;
      btn.addEventListener('click', () => void openChatTool(entry));
      return btn;
    }));
    bar.hidden = false;
  }
  window.relayChatTools = {
    record: recordChatTool,
    onBrowserUsed() {
      const { main, panel } = model.layout();
      if (main?.conv && panel?.kind === 'browser' && isBrowserTabUsed(panel)) {
        recordChatTool(main.conv, { key: 'browser', kind: 'browser', name: 'Browser' });
      }
    },
    setActive(conv, key, entry) {
      if (!conv) return;
      conv.id ??= crypto.randomUUID();
      if (entry) recordChatTool(conv, entry);
      let set = activeAiTools.get(conv.id);
      if (!set) activeAiTools.set(conv.id, set = new Set());
      set.add(key);
      if (entry?.key) set.add(entry.key);
      renderChatToolsBar();
    },
    clearActive(conv) {
      if (!conv?.id) return;
      if (activeAiTools.delete(conv.id)) renderChatToolsBar();
    },
    render: renderChatToolsBar,
  };
  document.addEventListener('relay:conversation', renderChatToolsBar);

  async function closeTab(id) {
    if (!model.get(id)) return;
    const closing = model.get(id);
    // Without a question to ask, the tab is closed before this function returns.
    if (incognitoHasMessages(closing) && !await confirmCloseIncognito([closing])) return;
    const hostMain = model.membersOf(closing).find((entry) => entry !== closing && model.isMain(entry));
    if (!hostMain && closing.kind === 'office' && window.relayOffice?.doc(closing.docId)?.dirty
      && !await window.relayConfirm('Its unsaved changes are kept on this computer, but not in a file.', { title: 'Close "' + labelOf(closing) + '" without saving?', ok: 'Close', danger: true })) return;
    if (!model.get(id)) return;
    setHome(false);
    rememberClosed(model.get(id));
    if (hostMain?.conv && isPanelTabUsed(closing)) recordChatTool(hostMain.conv, toolEntryFromTab(closing));
    if (closing.kind === 'browser') keepChatBrowser(closing);
    model.remove(id);
    // Keep saved state for chat-owned documents so their icon in #chat-tools-bar reopens them with saved state.
    if (!hostMain && closing.kind === 'office' && !window.relayOffice?.doc(closing.docId)?.dirty) window.relayOffice?.forget(closing.docId);
    if (closing.kind === 'browser') void window.relayBrowserSession?.destroySession?.(closing.id);
    if (!model.tabs.length) {
      const fresh = model.add('code', { conv: freshConversation('code') });
      model.setActive(fresh.id);
    }
    apply();
    render();
    setTimeout(() => window.forgetClosedIncognito?.(), 0);
  }

  async function closeOthers(id) {
    const targets = model.tabs.filter((tab) => tab.id !== id);
    if (targets.some(incognitoHasMessages) && !await confirmCloseIncognito(targets)) return;
    for (const tab of targets) model.remove(tab.id);
    if (model.get(id)) model.setActive(id);
    apply();
    render();
    setTimeout(() => window.forgetClosedIncognito?.(), 0);
  }

  // Any tab can be renamed. A conversation's name is its title (it is saved with the chat); the other tabs keep the name here,
  // and an empty name brings the default back.
  const renamable = (tab) => !(model.isMain(tab) && (!tab.conv || tab.conv.incognito));
  function rename(tab, title) {
    const clean = title.trim().slice(0, 120);
    if (!model.isMain(tab)) { tab.name = clean && clean !== meta[tab.kind].label ? clean : ''; return; }
    if (!clean || !tab.conv || clean === tab.conv.title) return;
    if (tab.conv === currentConversation) {
      $('chat-title').value = clean;
      $('chat-title').dispatchEvent(new Event('input'));
      $('chat-title').dispatchEvent(new Event('blur'));
    } else {
      tab.conv.title = clean;
      saveConversations();
    }
  }

  // ----- Panels opened or closed from elsewhere -----
  // The AI, a slash command or the panel's own close button changes a side view without asking the tabs. The tabs follow:
  // a side view that appears joins the conversation on screen; one that was closed loses its tab.
  function reconcile() {
    if (applying) return;
    const { main, panel } = model.layout();
    const wanted = shownMembers().filter((tab) => !model.isMain(tab));
    const open = Object.keys(panelOpen).filter((kind) => panelOpen[kind]());
    const stray = open.find((kind) => !wanted.some((tab) => tab.kind === kind));
    const closedPanel = wanted.find((tab) => !open.includes(tab.kind));
    if (!stray && !closedPanel) return;
    if (stray) {
      setHome(false);
      let tab = model.get(loaded[stray]) ?? model.tabs.find((entry) => entry.kind === stray);
      if (!tab) {
        if (stray === 'browser') {
          const pages = window.relayBrowserSession;
          const liveSnapshot = pages?.snapshot?.() ?? { tabs: [], active: 0 };
          tab = addTab('browser', { session: liveSnapshot, ...(pages?.sessionId ? { adoptSessionId: pages.sessionId } : {}) });
        } else {
          tab = stray === 'office' ? addTab('office', { docKind: 'sheet', docId: crypto.randomUUID() }) : addTab(stray);
        }
      }
      if (main) {
        if (panel) model.detach(panel);
        model.detach(tab);
        if (!model.merge(tab.id, main.id).ok) model.setActive(tab.id);
      } else model.setActive(tab.id);
      apply();
      render();
      return;
    }
    // The side view on screen was closed: its tab goes with it.
    model.remove(closedPanel.id);
    apply();
    render();
  }
  let reconcileTimer = 0;
  const schedule = () => { clearTimeout(reconcileTimer); reconcileTimer = setTimeout(reconcile, 70); };
  const watcher = new MutationObserver(schedule);
  watcher.observe($('toggle-browser'), { attributes: true, attributeFilter: ['aria-expanded'] });
  watcher.observe($('toggle-vm'), { attributes: true, attributeFilter: ['aria-expanded'] });
  watcher.observe($('toggle-office'), { attributes: true, attributeFilter: ['aria-expanded'] });
  if ($('toggle-design3d')) watcher.observe($('toggle-design3d'), { attributes: true, attributeFilter: ['aria-expanded'] });
  if ($('toggle-pcb')) watcher.observe($('toggle-pcb'), { attributes: true, attributeFilter: ['aria-expanded'] });
  watcher.observe(document.body, { attributes: true, attributeFilter: ['data-board'] });

  // A conversation chosen elsewhere (the chat list, New chat, branching) is shown by the tab on screen.
  function followConversation() {
    const conversation = currentConversation;
    const mode = composer.dataset.mode === 'code' ? 'code' : 'chat';
    const { main, members } = model.layout();
    const owner = model.tabs.find((tab) => model.isMain(tab) && tab.conv === conversation);
    if (owner) {
      owner.kind = mode;
      if (!members.includes(owner)) { model.setActive(owner.id); apply(); }
    } else if (main) {
      const previous = main.conv;
      main.conv = conversation;
      main.kind = mode;
      // A whiteboard beside the tab belongs to the chat that was in it: the board of the chat that is in it now takes its place.
      const board = model.membersOf(main).find((entry) => entry.kind === 'whiteboard');
      if (board?.ownerConvId && board.ownerConvId === previous?.id) {
        model.remove(board.id);
        pairBoard(main, chatBoardTab(main));
        model.setActive(main.id);
        apply();
      }
    } else {
      const tab = model.add(mode, { conv: conversation });
      model.setActive(tab.id);
      apply();
    }
    render();
  }
  document.addEventListener('relay:conversation', () => { if (!applying) followConversation(); });
  const browserAudioKey = (tab) => tab?.sessionId || (tab?.session ? tab.id : tab?.ownerConvId ? 'conv:' + tab.ownerConvId : tab?.id);
  const browserAudioOf = (tab) => {
    const key = browserAudioKey(tab);
    const entry = key ? window.relayBrowserAudio?.get(key) : null;
    if (entry) return { key, audible: Boolean(entry.audible), muted: Boolean(entry.muted) };
    if (tab?.id === loaded.browser) {
      return { key, audible: Boolean(window.relayBrowserAudible), muted: Boolean(window.relayBrowserMuted) };
    }
    return { key, audible: false, muted: false };
  };
  const browserSoundPrev = new Map();
  const browserSoundAnims = new Map(); // sessionKey -> { dir: 'in' | 'out', at: number }
  document.addEventListener('relay:browser-audio', (event) => {
    const changed = event?.detail?.sessionId;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (const tab of model.tabs) {
      if (tab.kind !== 'browser') continue;
      const info = browserAudioOf(tab);
      if (changed && info.key !== changed && tab.id !== loaded.browser) continue;
      const hasSound = info.audible || info.muted;
      const prev = browserSoundPrev.get(info.key) ?? false;
      if (hasSound !== prev) {
        browserSoundPrev.set(info.key, hasSound);
        if (reduced) browserSoundAnims.delete(info.key);
        else browserSoundAnims.set(info.key, { dir: hasSound ? 'in' : 'out', at: Date.now() });
      }
    }
    render();
  });
  composer.addEventListener('workspace-mode', () => {
    if (applying) return;
    const { main } = model.layout();
    if (main && main.conv === currentConversation) { main.kind = composer.dataset.mode === 'code' ? 'code' : 'chat'; render(); }
  });

  // ----- Menus -----
  const menu = document.createElement('div');
  menu.className = 'tab-menu';
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'menu');
  document.body.append(menu);
  let menuOwner = null;
  let closedOwner = null;
  let closedAt = 0;
  menu.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    menuOwner?.setAttribute?.('aria-expanded', 'false');
    closedOwner = menuOwner;
    closedAt = performance.now();
    menuOwner = null;
  });

  // A menu is a list of rows; a row with `submenu` opens a second list beside it (hover, click or the right arrow).
  const submenu = document.createElement('div');
  submenu.className = 'tab-menu tab-submenu';
  submenu.setAttribute('popover', 'auto');
  submenu.setAttribute('role', 'menu');

  function fill(container, items, level) {
    container.replaceChildren(...items.map((item) => {
      if (item === '-') return document.createElement('hr');
      if (item.heading) { const heading = document.createElement('small'); heading.textContent = item.heading; if (item.icon) heading.append(icon(item.icon)); return heading; }
      if (item.node) return item.node; // a row of its own (the browser's zoom)
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      if (item.id) button.id = item.id;
      button.disabled = Boolean(item.disabled);
      const label = document.createElement('span');
      label.textContent = item.label;
      button.append(item.icon ? icon(item.icon) : document.createElement('i'), label);
      if (item.hint) { const hint = document.createElement('kbd'); hint.textContent = item.hint; button.append(hint); }
      if (item.check) button.append(icon('check', 'tab-menu-check'));
      if (item.submenu) {
        button.append(icon('caret-right', 'tab-menu-more'));
        button.setAttribute('aria-haspopup', 'menu');
        button.addEventListener('click', () => showSub(button, item.submenu));
        button.addEventListener('pointerenter', () => showSub(button, item.submenu));
      } else {
        if (level === 0) button.addEventListener('pointerenter', () => { if (submenu.matches(':popover-open')) submenu.hidePopover(); });
        button.addEventListener('click', () => {
          menuOwner?.setAttribute('aria-expanded', 'false');
          menuOwner = null;
          menu.hidePopover();
          if (item.run) setTimeout(item.run, 0);
        });
      }
      if (!item.trailing) return button;
      const row = document.createElement('div');
      row.className = 'tab-menu-row';
      row.setAttribute('role', 'group');
      row.append(button, item.trailing);
      return row;
    }));
  }

  function showSub(row, items) {
    if (row.disabled) return;
    fill(submenu, items, 1);
    menu.append(submenu);
    if (!submenu.matches(':popover-open')) submenu.showPopover();
    const rowBox = row.getBoundingClientRect();
    const menuBox = menu.getBoundingClientRect();
    const box = submenu.getBoundingClientRect();
    const left = menuBox.right + box.width + 6 > window.innerWidth ? menuBox.left - box.width - 2 : menuBox.right - 2;
    submenu.style.left = Math.max(6, left) + 'px';
    submenu.style.top = Math.max(6, Math.min(rowBox.top - 6, window.innerHeight - box.height - 6)) + 'px';
    submenu.dataset.row = [...menu.querySelectorAll(':scope > button')].indexOf(row);
  }

  function openMenu(items, owner, point) {
    if (owner && owner === closedOwner && performance.now() - closedAt < 250) return; // the click that closed it
    if (submenu.matches(':popover-open')) submenu.hidePopover();
    fill(menu, items, 0);
    if (menuOwner !== owner) menuOwner?.setAttribute('aria-expanded', 'false');
    menuOwner = owner;
    owner?.setAttribute?.('aria-expanded', 'true');
    menu.showPopover();
    const box = menu.getBoundingClientRect();
    const rect = owner?.getBoundingClientRect?.();
    const x = point ? point.x : rect.left;
    const y = point ? point.y : rect.bottom + 4;
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - box.width - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - box.height - 6)) + 'px';
    menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  menu.addEventListener('keydown', (event) => {
    const inSub = submenu.contains(document.activeElement);
    if (event.key === 'ArrowRight' && !inSub && document.activeElement?.getAttribute?.('aria-haspopup')) {
      event.preventDefault();
      document.activeElement.click();
      submenu.querySelector('button:not(:disabled)')?.focus();
      return;
    }
    if (event.key === 'ArrowLeft' && inSub) {
      event.preventDefault();
      const row = menu.querySelectorAll(':scope > button')[Number(submenu.dataset.row)];
      submenu.hidePopover();
      row?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const list = inSub ? submenu : menu;
    const buttons = [...list.querySelectorAll(inSub ? 'button:not(:disabled)' :
      ':scope > button:not(:disabled), :scope > .tab-menu-row > button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    event.preventDefault();
  });

  $('tab-add').addEventListener('click', () => openMenu([
    { heading: 'Sessions', icon: 'chats-circle' },
    { label: 'New session', icon: 'code', run: () => openKind('chat') },
    { heading: 'Documents', icon: 'files' },
    { label: 'Document', icon: 'file-text', run: () => openKind('doc') },
    { label: 'Spreadsheet', icon: 'table', run: () => openKind('sheet') },
    { label: 'Presentation', icon: 'presentation-chart', run: () => openKind('slide') },
    { heading: 'Designs', icon: 'pencil-simple' },
    { label: '3D Design', icon: 'cube', run: () => openKind('design3d') },
    { label: 'PCB Design', icon: 'cpu', run: () => openKind('pcb') },
    { label: 'Whiteboard', icon: 'chalkboard-simple', run: () => openKind('whiteboard') },
    { heading: 'Tools', icon: 'wrench' },
    { label: 'Browser', icon: 'globe', run: () => openKind('browser') },
    { label: 'Code Editor', icon: 'code-block', run: () => openKind('editor') },
    ...($('vm-panel') ? [{ label: 'Virtual machine', icon: 'desktop-tower', run: () => openKind('vm') }] : []),
    { heading: 'Files', icon: 'folder' },
    { label: 'Open file…', icon: 'folder-open', run: () => openOfficeFile() },
  ], $('tab-add')));

  // The menu button: an application menu like a desktop app's (File, Edit, View, Go, Window, Help).
  const key = (id) => $(id)?.hidden;
  const editCommand = (name) => () => { document.execCommand(name); };
  const pasteText = async () => {
    try { const text = await navigator.clipboard.readText(); if (text) document.execCommand('insertText', false, text); } catch { /* clipboard not readable */ }
  };
  function appMenuItems() {
    const shown = model.layout().members;
    const tab = model.active();
    return [
      { heading: 'Relay' },
      { label: 'File', icon: 'file', submenu: [
        { label: 'New session', icon: 'code', hint: 'Ctrl+T', run: () => openKind('chat') },
        { label: 'Add project folder…', icon: 'folder-plus', run: () => { setHome(false); click('add-workspace'); } },
        '-',
        { label: 'Close tab', icon: 'x', hint: 'Ctrl+W', disabled: !tab, run: () => tab && closeTab(tab.id) },
        '-',
        { label: 'Settings', icon: 'gear', hint: 'Ctrl+,', run: () => click('sidebar-settings') },
        { label: 'Restart Relay', icon: 'arrow-clockwise', run: async () => { persist(); await saveConversations(); window.relayApp?.restart?.(); } },
        { label: 'Exit', icon: 'sign-out', run: async () => { persist(); await saveConversations(); window.relayApp?.quit?.(); } },
      ] },
      { label: 'Edit', icon: 'pencil-simple', submenu: [
        { label: 'Undo', icon: 'arrow-u-up-left', hint: 'Ctrl+Z', run: editCommand('undo') },
        { label: 'Redo', icon: 'arrow-u-up-right', hint: 'Ctrl+Y', run: editCommand('redo') },
        '-',
        { label: 'Cut', icon: 'scissors', hint: 'Ctrl+X', run: editCommand('cut') },
        { label: 'Copy', icon: 'copy', hint: 'Ctrl+C', run: editCommand('copy') },
        { label: 'Paste', icon: 'clipboard-text', hint: 'Ctrl+V', run: pasteText },
        { label: 'Select all', icon: 'selection-all', hint: 'Ctrl+A', run: editCommand('selectAll') },
      ] },
      { label: 'View', icon: 'eye', submenu: [
        { label: 'Terminal', icon: 'terminal-window', disabled: key('toggle-terminal'), run: () => click('toggle-terminal') },
        { label: 'Results and sources', icon: 'list-bullets', disabled: key('toggle-results'), run: () => click('toggle-results') },
        { label: 'Project tools', icon: 'git-diff', disabled: key('open-dev-tools'), run: () => click('open-dev-tools') },
        '-',
        { label: 'Token usage', icon: 'chart-bar', run: () => click('sidebar-usage') },
        { label: 'Skills', icon: 'books', run: () => click('open-skills') },
      ] },
      { label: 'Go', icon: 'compass', submenu: [
        { label: 'Home', icon: 'squares-four', hint: 'Ctrl+B', run: () => setHome(true) },
        { label: 'Search sessions', icon: 'magnifying-glass', run: () => { setHome(true); homeSearch.focus(); } },
        { label: 'Choose model', icon: 'cpu', hint: 'Ctrl+M', run: () => { setHome(false); click('model-picker'); } },
        '-',
        { label: 'Next tab', icon: 'arrow-right', hint: 'Ctrl+Tab', run: () => { const next = model.step(1); if (next) activate(next.id); } },
        { label: 'Previous tab', icon: 'arrow-left', hint: 'Ctrl+Shift+Tab', run: () => { const next = model.step(-1); if (next) activate(next.id); } },
      ] },
      { label: 'Window', icon: 'app-window', submenu: [
        { label: 'Browser', icon: 'globe', run: () => openKind('browser') },
        { label: 'Whiteboard', icon: 'chalkboard-simple', run: () => openKind('whiteboard') },
        { label: 'Code Editor', icon: 'code-block', run: () => openKind('editor') },
        ...($('vm-panel') ? [{ label: 'Virtual machine', icon: 'desktop-tower', run: () => openKind('vm') }] : []),
        '-',
        { label: 'Ungroup tabs', icon: 'columns', disabled: !tab || model.membersOf(tab).length < 2, run: () => { model.ungroup(tab.id); apply(); render(); } },
        { label: 'Close other tabs', icon: 'x-square', disabled: !tab || model.tabs.length < 2, run: () => closeOthers(tab.id) },
        '-',
        { heading: 'Open tabs' },
        ...model.tabs.map((entry) => ({ label: labelOf(entry), icon: iconOf(entry), check: !home && shown.includes(entry), run: () => activate(entry.id) })),
      ] },
      { label: 'Help', icon: 'question', submenu: [
        { label: 'Keyboard shortcuts', icon: 'keyboard', run: () => (typeof openSettings === 'function' ? openSettings('shortcuts') : click('sidebar-settings')) },
        { label: 'Skills', icon: 'books', run: () => click('open-skills') },
      ] },
    ];
  }
  $('app-menu').addEventListener('click', () => openMenu(appMenuItems(), $('app-menu')));
  // ----- Home: search, projects, attachments and recent sessions (the squares button) -----
  let home = false;
  let homeProject = null;
  let homeProjectTab = 'sessions'; // 'sessions' | 'connectors' | 'attachments'
  let homeSection = 'sessions'; // 'sessions' | 'attachments' | 'connectors'
  let homeAttachType = 'all'; // 'all' | 'image' | 'document' | 'code' | 'other'
  let homeAttachSort = 'recent'; // 'recent' | 'oldest' | 'name' | 'type'
  // How the session list is ordered; remembered.
  const homeView_ = { sort: 'recent', group: false };
  try { Object.assign(homeView_, JSON.parse(localStorage.getItem('relay-home-view') ?? '{}')); } catch { /* defaults */ }
  if (!['recent', 'oldest', 'name'].includes(homeView_.sort)) homeView_.sort = 'recent';
  homeView_.group = Boolean(homeView_.group);
  const homeView = document.createElement('section');
  homeView.id = 'home-view';
  homeView.hidden = true;
  homeView.setAttribute('aria-label', 'Home');
  homeView.innerHTML = `
    <div class="home-inner">
      <label class="home-search"><i class="ph ph-magnifying-glass" aria-hidden="true"></i><input id="home-search" type="search" placeholder="Search sessions" aria-label="Search sessions" autocomplete="off" spellcheck="false"></label>
      <aside class="home-side">
        <header><h2>Projects</h2><button type="button" id="home-add-project" class="icon-button" aria-label="Add a project folder" title="Add a project folder"><i class="ph ph-folder-plus" aria-hidden="true"></i></button></header>
        <div id="home-projects" class="home-projects"></div>
        <nav class="home-links">
          <button type="button" id="home-attachments"><i class="ph ph-paperclip" aria-hidden="true"></i><span>Attachments</span><span id="home-attachments-count" class="home-link-count" hidden></span></button>
          <button type="button" id="home-connectors"><i class="ph ph-plugs-connected" aria-hidden="true"></i><span>Connectors</span></button>
          <button type="button" id="home-skills"><i class="ph ph-sparkle" aria-hidden="true"></i><span>Skills</span><span id="home-skills-count" class="home-link-count" hidden></span></button>
          <button type="button" id="home-settings"><i class="ph ph-gear" aria-hidden="true"></i>Settings</button>
          <button type="button" id="home-help"><i class="ph ph-question" aria-hidden="true"></i>Help</button>
        </nav>
      </aside>
      <div class="home-main">
        <header><h2 id="home-main-heading">Recent sessions</h2><button type="button" id="home-sort" class="home-new" aria-haspopup="menu" aria-expanded="false" title="Sort and group"><i class="ph ph-sliders-horizontal" aria-hidden="true"></i><span id="home-sort-label"></span></button></header>
        <div id="home-project-tabs" class="conn-project-tabs" role="tablist" aria-label="Project tabs" hidden></div>
        <div id="home-filters" class="home-filters" hidden></div>
        <div id="home-sessions" class="home-sessions"></div>
      </div>
    </div>`;
  document.body.append(homeView);
  const homeSearch = homeView.querySelector('#home-search');
  const homeMainHeading = homeView.querySelector('#home-main-heading');
  const homeProjectTabs = homeView.querySelector('#home-project-tabs');
  // The block under the search bar keeps its width, but sits centred under the bar (it is wider than the bar).
  const homeMainBlock = homeView.querySelector('.home-main');
  const centreHomeMain = () => {
    if (homeView.hidden) return;
    homeMainBlock.style.transform = '';
    const sideColumn = homeView.querySelector('.home-side');
    if (sideColumn) sideColumn.style.transform = '';
    const bar = homeView.querySelector('.home-search').getBoundingClientRect();
    if (!bar.width || window.innerWidth <= 760) return;
    // The real extent of what is shown (the box itself can be narrower than its content).
    let left = Infinity, right = -Infinity;
    for (const node of homeMainBlock.querySelectorAll('header, #home-project-tabs, .home-row, .home-attach-card, .home-group > h3, .home-empty')) {
      const rect = node.getBoundingClientRect();
      if (!rect.width) continue;
      left = Math.min(left, rect.left); right = Math.max(right, rect.right);
    }
    if (!Number.isFinite(left)) return;
    let shift = Math.round((left + right) / 2 - (bar.left + bar.right) / 2);
    // The Projects column moves with it, but stays on screen.
    const side = sideColumn?.getBoundingClientRect();
    if (side?.width && shift > 0) shift = Math.max(0, Math.min(shift, Math.round(side.left - 16 - homeView.getBoundingClientRect().left)));
    if (shift) { homeMainBlock.style.transform = `translateX(${-shift}px)`; if (sideColumn) sideColumn.style.transform = `translateX(${-shift}px)`; }
  };
  new ResizeObserver(centreHomeMain).observe(homeMainBlock);
  window.addEventListener('resize', centreHomeMain);
  // Too narrow for all of them: the tabs scroll sideways with the wheel.
  homeProjectTabs.addEventListener('wheel', (event) => {
    if (homeProjectTabs.scrollWidth <= homeProjectTabs.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    homeProjectTabs.scrollLeft += event.deltaY;
  }, { passive: false });
  const homeFilters = homeView.querySelector('#home-filters');
  const homeSortBtn = homeView.querySelector('#home-sort');
  const homeConnectorsBtn = homeView.querySelector('#home-connectors');
  const homeSkillsBtn = homeView.querySelector('#home-skills');
  const homeSkillsCount = homeView.querySelector('#home-skills-count');
  const homeAttachBtn = homeView.querySelector('#home-attachments');
  const homeAttachCount = homeView.querySelector('#home-attachments-count');

  const attachPreviewDialog = document.createElement('dialog');
  attachPreviewDialog.className = 'home-attach-preview';
  attachPreviewDialog.setAttribute('closedby', 'any');
  document.body.append(attachPreviewDialog);

  const DOC_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'tsv', 'txt', 'md', 'markdown', 'rtf', 'odt', 'ods', 'odp', 'epub', 'log']);
  const CODE_EXTS = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'json', 'xml', 'yaml', 'yml', 'toml', 'ini', 'env', 'sql', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'c', 'h', 'cpp', 'cc', 'hpp', 'cs', 'java', 'kt', 'go', 'rs', 'rb', 'php', 'swift', 'dart', 'lua', 'r', 'vue', 'svelte', 'graphql', 'dockerfile', 'makefile']);
  const IMG_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'ico', 'avif']);
  const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi']);
  const attachCategoryInfo = {
    all: { label: 'All', icon: 'squares-four' },
    image: { label: 'Images', icon: 'image' },
    generated: { label: 'Generated images', icon: 'sparkle' },
    document: { label: 'Documents', icon: 'file-text' },
    code: { label: 'Code', icon: 'file-code' },
    other: { label: 'Media & Other', icon: 'file' },
  };
  function classifyAttachment(name = '', mime = '', forced) {
    if (forced) return forced;
    const ext = String(name).split('.').pop()?.toLowerCase() ?? '';
    if (mime?.startsWith('image/') || IMG_EXTS.has(ext)) return 'image';
    if (CODE_EXTS.has(ext)) return 'code';
    if (DOC_EXTS.has(ext) || mime === 'application/pdf' || mime?.startsWith('text/')) return 'document';
    if (mime?.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'other';
    return 'other';
  }
  // Attachments the user removed from this list. The chat itself and files on disk stay as they are.
  const attachHidden = (() => { try { return new Set(JSON.parse(localStorage.getItem('relay-attach-hidden') || '[]')); } catch { return new Set(); } })();
  const hideAttachments = (list) => {
    for (const item of list) {
      attachHidden.add(item.key);
      if (item.officePath) { try { localStorage.setItem('relay-office-recent', JSON.stringify(JSON.parse(localStorage.getItem('relay-office-recent') || '[]').filter((entry) => entry.path !== item.officePath))); } catch { /* none */ } }
    }
    try { localStorage.setItem('relay-attach-hidden', JSON.stringify([...attachHidden].slice(-3000))); } catch { /* not remembered */ }
    renderHome();
  };
  let shownAttachments = [];
  function collectHomeAttachments() {
    const items = [];
    const seen = new Set();
    const list = conversations.filter((entry) => !entry.incognito && hasMessages(entry));
    const pushItem = (item) => {
      const key = `${item.conversation.id ?? item.conversation.title}:${item.category}:${item.name}:${item.imageId ?? item.thumb ?? item.path ?? item.order}`;
      if (seen.has(key)) return;
      seen.add(key);
      item.key = key;
      if (!attachHidden.has(key)) items.push(item);
    };
    for (const conv of list) {
      const active = conv === currentConversation;
      const histories = active ? [messages, chatMessages] : [conv.messages ?? [], conv.chatMessages ?? []];
      const baseTime = conv.updatedAt ?? 0;
      let order = 0;
      for (const history of histories) {
        for (const msg of history) {
          order += 1;
          const stamp = msg.usage?.at ?? baseTime;
          const thumbs = Array.isArray(msg.thumbnails) ? msg.thumbnails : [];
          const imgIds = Array.isArray(msg.imageIds) ? msg.imageIds : [];
          const imgCount = Math.max(thumbs.length, imgIds.length);
          for (let i = 0; i < imgCount; i += 1) {
            const thumb = thumbs[i];
            const name = thumb?.name || `image-${i + 1}.png`;
            pushItem({
              name, ext: (name.split('.').pop() || 'png').toLowerCase(),
              category: 'image', source: 'Attached', conversation: conv, stamp, order,
              thumb: thumb?.src ?? null, imageId: imgIds[i] ?? null, inlineData: msg.images?.[i] ?? null,
              mime: /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : 'image/png',
            });
          }
          for (const gen of msg.generatedImages ?? []) {
            const name = gen.name || 'generated-image.png';
            pushItem({
              name, ext: (name.split('.').pop() || 'png').toLowerCase(),
              category: 'image', source: gen.generated === true || Number.isFinite(gen.cost) || /^[a-z0-9:_.]+-\d{12,}\.(?:png|jpe?g|webp|gif)$/i.test(gen.name ?? '') ? 'Generated' : 'Shown', conversation: conv, stamp, order,
              thumb: gen.data ? `data:${gen.mime || 'image/png'};base64,${gen.data}` : null,
              imageId: gen.id ?? null, inlineData: gen.data ?? null, mime: gen.mime || 'image/png',
            });
          }
          const recordedNames = new Set();
          for (const file of msg.attachedFiles ?? []) {
            const name = file.name || 'attachment.txt';
            recordedNames.add(name);
            pushItem({
              name, ext: (name.includes('.') ? name.split('.').pop() : 'txt').toLowerCase(),
              category: classifyAttachment(name, file.mime), source: 'Attached', conversation: conv, stamp, order,
              size: file.size, mime: file.mime || 'text/plain', preview: file.preview ?? null,
            });
          }
          // Recover text/code/document attachments from earlier messages saved before attachedFiles metadata existed.
          if (msg.role === 'user' && typeof msg.content === 'string' && msg.content.includes('\n\n--- ')) {
            const regex = /\n\n--- ([^\n]{1,160}?) ---\n([\s\S]*?)(?=\n\n--- [^\n]{1,160}? ---\n|$)/g;
            for (const match of msg.content.matchAll(regex)) {
              const name = match[1].trim();
              if (!name || recordedNames.has(name)) continue;
              recordedNames.add(name);
              pushItem({
                name, ext: (name.includes('.') ? name.split('.').pop() : 'txt').toLowerCase(),
                category: classifyAttachment(name, ''), source: 'Attached', conversation: conv, stamp, order,
                preview: match[2].slice(0, 6000),
              });
            }
          }
          for (const vid of msg.videos ?? []) {
            const name = vid.name || 'video.mp4';
            pushItem({
              name, ext: (name.split('.').pop() || 'mp4').toLowerCase(),
              category: 'other', source: 'Video', conversation: conv, stamp, order,
              path: vid.path, mime: vid.mime || 'video/mp4',
            });
          }
        }
      }
    }
    try {
      for (const entry of JSON.parse(localStorage.getItem('relay-office-recent') || '[]')) {
        const ext = (entry.path.split('.').pop() || '').toLowerCase();
        if (!attachHidden.has('office:' + entry.path)) items.push({ key: 'office:' + entry.path, name: entry.name?.includes('.') ? entry.name : entry.name + '.' + ext, ext, category: 'document', source: 'Document', conversation: { title: 'Document' }, stamp: entry.at ?? 0, order: 0, officePath: entry.path, officeKind: entry.kind, officePreview: entry.preview ?? '' });
      }
    } catch { /* none */ }
    return items;
  }
  async function resolveAttachmentDataUrl(item) {
    if (item.inlineData) return item.inlineData.startsWith('data:') ? item.inlineData : `data:${item.mime || 'image/png'};base64,${item.inlineData}`;
    if (item.imageId && window.relayHistoryImages?.read) {
      const raw = await window.relayHistoryImages.read(item.imageId);
      if (raw) return raw.startsWith('data:') ? raw : `data:${item.mime || 'image/png'};base64,${raw}`;
    }
    return item.thumb || null;
  }
  async function downloadAttachment(item) {
    if (item.category === 'image') {
      const url = await resolveAttachmentDataUrl(item);
      if (!url) { say('Image data is no longer available.'); return; }
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name || 'image.png';
      a.click();
      return;
    }
    if (item.preview !== null && item.preview !== undefined) {
      const blob = new Blob([item.preview], { type: item.mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name || 'attachment.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    openConversation(item.conversation);
  }
  async function previewAttachment(item) {
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = item.name;
    const goBtn = document.createElement('button');
    goBtn.type = 'button';
    goBtn.className = 'home-new';
    goBtn.append(icon('chat-circle'), 'Open chat');
    goBtn.addEventListener('click', () => { attachPreviewDialog.close(); openConversation(item.conversation); });
    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'home-new';
    dlBtn.append(icon('download-simple'), 'Download');
    dlBtn.addEventListener('click', () => void downloadAttachment(item));
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.append(icon('x'));
    closeBtn.addEventListener('click', () => attachPreviewDialog.close());
    header.append(title, goBtn, dlBtn, closeBtn);
    const body = document.createElement('div');
    body.className = 'home-attach-preview-body';
    if (item.category === 'image') {
      const img = document.createElement('img');
      img.alt = item.name;
      img.src = (await resolveAttachmentDataUrl(item)) || '';
      body.append(img);
    } else if (item.preview) {
      const pre = document.createElement('pre');
      pre.textContent = item.preview;
      body.append(pre);
    } else {
      const p = document.createElement('p');
      p.className = 'home-empty';
      p.style.padding = '16px';
      p.textContent = `From chat "${item.conversation.title || defaultTitle}". Open the chat to view this attachment.`;
      body.append(p);
    }
    attachPreviewDialog.replaceChildren(header, body);
    if (!attachPreviewDialog.open) attachPreviewDialog.showModal();
  }

  // Today shows the time; earlier days the date (with the year when it is not this year).
  function shortDate(stamp) {
    if (!Number.isFinite(stamp)) return '';
    const date = new Date(stamp);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return date.toLocaleDateString('en-GB', date.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const fullDate = (stamp) => (Number.isFinite(stamp) ? new Date(stamp).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' }) : '');

  window.relayApp?.deviceName?.().then(name => {
    window.relayDesktopName = name;
    if (home) renderHome();
  }).catch(() => {});

  function renderHome() {
    queueMicrotask(() => requestAnimationFrame(centreHomeMain));
    setTimeout(centreHomeMain, 200);
    const filter = homeSearch.value.trim().toLowerCase();
    const all = conversations.filter((entry) => !entry.incognito && hasMessages(entry));
    const designSessions = (window.relayDesign3d?.listSessions?.() ?? []).map((entry) => ({ ...entry, isDesign3d: true }));
    const pcbSessions = (window.relayPcb?.listSessions?.() ?? []).map((entry) => ({ ...entry, isPcb: true }));
    const names = [...new Set([
      ...all.map((entry) => entry.project),
      ...designSessions.map((entry) => entry.project),
      ...pcbSessions.map((entry) => entry.project),
      document.getElementById('workspace-root')?.dataset.project,
    ].filter(Boolean))];
    const list = homeView.querySelector('#home-projects');
    list.replaceChildren(...names.map((name) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'home-project';
      if (homeSection === 'sessions' && homeProject === name) row.dataset.on = '';
      const badge = document.createElement('span');
      badge.className = 'home-badge';
      badge.textContent = name.trim().charAt(0).toUpperCase() || 'P';
      const label = document.createElement('span');
      label.textContent = name;
      row.append(badge, label);
      row.addEventListener('click', () => {
        if (homeSection !== 'sessions') { homeSection = 'sessions'; homeProject = name; homeProjectTab = 'sessions'; }
        else if (homeProject === name && homeProjectTab === 'sessions') { homeProject = null; }
        else { homeProject = name; homeProjectTab = 'sessions'; }
        renderHome();
      });
      return row;
    }));
    if (!names.length) { const empty = document.createElement('p'); empty.className = 'home-empty'; empty.textContent = 'No projects yet'; list.append(empty); }
    const allAttachments = collectHomeAttachments();
    homeAttachCount.textContent = String(allAttachments.length);
    homeAttachCount.hidden = allAttachments.length === 0;
    if (homeSection === 'attachments') homeAttachBtn.dataset.on = ''; else delete homeAttachBtn.dataset.on;
    if (homeSection === 'connectors') homeConnectorsBtn.dataset.on = ''; else delete homeConnectorsBtn.dataset.on;
    if (homeSection === 'skills') homeSkillsBtn.dataset.on = ''; else delete homeSkillsBtn.dataset.on;
    const skillCount = window.relaySkills?.enabledCount?.() ?? 0;
    homeSkillsCount.textContent = String(skillCount);
    homeSkillsCount.hidden = skillCount === 0;

    const sessions = homeView.querySelector('#home-sessions');
    const inProject = homeSection === 'sessions' && Boolean(homeProject);
    // The tabs (Sessions, 3D Design, Documents, ...) are the normal view; a chosen project only narrows them to its folder.
    const tabbed = homeSection === 'sessions';
    const tabTitle = { sessions: 'Recent sessions', design3d: 'Recent 3D designs', doc: 'Recent documents', sheet: 'Recent sheets', slide: 'Recent presentations', attachments: 'Attachments' }[homeProjectTab] ?? 'Recent sessions';
    const setHeading = (text) => { if (inProject) homeMainHeading.replaceChildren(icon('folder-open'), text); else homeMainHeading.textContent = text; };

    // Project page tabs: Sessions | Connectors | Attachments
    if (tabbed) {
      homeProjectTabs.hidden = false;
      const projTabs = [
        { id: 'sessions', label: 'Sessions', icon: 'chats' },
        { id: 'design3d', label: '3D Design', icon: 'cube' },
        { id: 'doc', label: 'Documents', icon: 'file-text' },
        { id: 'sheet', label: 'Sheets', icon: 'table' },
        { id: 'slide', label: 'Presentations', icon: 'presentation-chart' },
        { id: 'attachments', label: 'Attachments', icon: 'paperclip' },
      ];
      const inScope = (entry) => !homeProject || entry.project === homeProject;
      const tabCounts = {
        sessions: [...all, ...pcbSessions].filter(inScope).length,
        design3d: designSessions.filter(inScope).length,
        doc: allAttachments.filter((item) => item.officeKind === 'doc').length,
        sheet: allAttachments.filter((item) => item.officeKind === 'sheet').length,
        slide: allAttachments.filter((item) => item.officeKind === 'slide').length,
        attachments: allAttachments.filter((item) => !homeProject || item.conversation.project === homeProject).length,
      };
      homeProjectTabs.replaceChildren(...projTabs.map((t) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'conn-project-tab';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(homeProjectTab === t.id));
        btn.append(icon(t.icon), t.label, Object.assign(document.createElement('span'), { className: 'home-link-count', textContent: String(tabCounts[t.id] ?? 0) }));
        btn.addEventListener('click', () => { homeProjectTab = t.id; renderHome(); });
        return btn;
      }));
    } else {
      homeProjectTabs.hidden = true;
    }

    // Global Connectors Library + Logs view
    if (homeSection === 'connectors') {
      homeMainHeading.textContent = 'Connectors';
      homeSortBtn.hidden = true;
      homeSearch.placeholder = 'Search connectors';
      homeSearch.setAttribute('aria-label', homeSearch.placeholder);
      homeFilters.hidden = true;
      void window.relayConnectorsUI?.render({ bodyEl: sessions, searchQuery: homeSearch.value });
      return;
    }

    // Provider-scoped Skills Manager
    if (homeSection === 'skills') {
      homeMainHeading.textContent = 'Skills';
      homeSortBtn.hidden = true;
      homeSearch.placeholder = 'Search skills';
      homeSearch.setAttribute('aria-label', homeSearch.placeholder);
      homeFilters.hidden = true;
      window.relaySkillsUI?.render({ bodyEl: sessions, searchQuery: homeSearch.value, context: 'home' });
      return;
    }

    homeSortBtn.hidden = false;
    const officeTab = tabbed && ['doc', 'sheet', 'slide'].includes(homeProjectTab) ? homeProjectTab : null;
    const showingAttachments = homeSection === 'attachments' || (tabbed && (homeProjectTab === 'attachments' || Boolean(officeTab)));
    homeSearch.placeholder = officeTab ? 'Search files' : showingAttachments ? 'Search attachments' : 'Search sessions';
    homeSearch.setAttribute('aria-label', homeSearch.placeholder);

    if (showingAttachments) {
      const scopedAttachments = officeTab
        ? allAttachments.filter((item) => item.officeKind === officeTab)
        : inProject
          ? allAttachments.filter((item) => item.conversation.project === homeProject)
          : allAttachments;
      setHeading(inProject ? homeProject : homeSection === 'attachments' ? 'Attachments' : tabTitle);
      homeFilters.hidden = Boolean(officeTab);
      const counts = { all: scopedAttachments.length, image: 0, generated: 0, document: 0, code: 0, other: 0 };
      for (const item of scopedAttachments) { counts[item.category] = (counts[item.category] ?? 0) + 1; if (item.source === 'Generated') counts.generated += 1; }
      homeFilters.replaceChildren(...Object.entries(attachCategoryInfo).map(([key, info]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'home-filter';
        chip.setAttribute('aria-pressed', String(homeAttachType === key));
        chip.append(icon(info.icon), info.label, Object.assign(document.createElement('small'), { textContent: String(counts[key] ?? 0) }));
        chip.addEventListener('click', () => { homeAttachType = key; renderHome(); });
        return chip;
      }));
      homeView.querySelector('#home-sort-label').textContent = ({ recent: 'Recent', oldest: 'Oldest', name: 'Name', type: 'By type' })[homeAttachSort];
      const shown = scopedAttachments
        .filter((item) => officeTab || homeAttachType === 'all' || (homeAttachType === 'generated' ? item.source === 'Generated' : item.category === homeAttachType))
        .filter((item) => !filter || `${item.name} ${item.ext} ${item.category} ${item.conversation.title ?? ''} ${item.conversation.project ?? ''}`.toLowerCase().includes(filter))
        .toSorted(homeAttachSort === 'name'
          ? (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
          : homeAttachSort === 'oldest' ? (a, b) => (a.stamp - b.stamp) || (a.order - b.order)
          : homeAttachSort === 'type' ? (a, b) => a.category.localeCompare(b.category) || a.ext.localeCompare(b.ext) || (b.stamp - a.stamp)
          : (a, b) => (b.stamp - a.stamp) || (b.order - a.order))
        .slice(0, 300);
      shownAttachments = shown;
      const cardOf = (item) => {
        const card = document.createElement('article');
        card.className = 'home-attach-card';
        const thumb = document.createElement('div');
        thumb.className = 'home-attach-thumb';
        thumb.title = 'Preview ' + item.name;
        thumb.addEventListener('click', () => (item.officePath ? openOffice(item.officeKind, { path: item.officePath, name: item.name }) : void previewAttachment(item)));
        if (item.officePath) {
          const page = document.createElement('div');
          page.className = 'home-attach-page';
          page.textContent = item.officePreview || 'Empty';
          thumb.append(page);
        } else if (item.category === 'image') {
          const img = document.createElement('img');
          img.alt = item.name;
          img.loading = 'lazy';
          if (item.thumb) img.src = item.thumb;
          else if (item.imageId) void resolveAttachmentDataUrl(item).then((url) => { if (url && img.isConnected) img.src = url; });
          thumb.append(img);
        } else {
          thumb.append(icon(attachCategoryInfo[item.category]?.icon || 'file'));
        }
        const badge = document.createElement('span');
        badge.className = 'home-attach-badge';
        badge.textContent = item.ext || item.category;
        thumb.append(badge);
        const metaBox = document.createElement('div');
        metaBox.className = 'home-attach-meta';
        const title = document.createElement('span');
        title.className = 'home-attach-name';
        title.textContent = item.name;
        title.title = item.name;
        const sub = document.createElement('span');
        sub.className = 'home-attach-sub';
        sub.textContent = item.officePath ? `${item.officeKind === 'doc' ? 'Document' : item.officeKind === 'slide' ? 'Presentation' : 'Spreadsheet'}${item.stamp ? ' · ' + shortDate(item.stamp) : ''}` : `${item.conversation.title || defaultTitle}${item.stamp ? ' · ' + shortDate(item.stamp) : ''}`;
        sub.title = sub.textContent;
        metaBox.append(title, sub);
        const actions = document.createElement('div');
        actions.className = 'home-attach-actions';
        const chatBtn = document.createElement('button');
        chatBtn.type = 'button';
        chatBtn.append(icon(item.officePath ? 'folder-open' : 'chat-circle'), item.officePath ? 'Open' : 'Chat');
        chatBtn.addEventListener('click', () => (item.officePath ? openOffice(item.officeKind, { path: item.officePath, name: item.name }) : openConversation(item.conversation)));
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.append(icon('download-simple'), 'Save');
        saveBtn.addEventListener('click', () => void downloadAttachment(item));
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'home-attach-delete';
        deleteBtn.title = 'Remove from this list';
        deleteBtn.setAttribute('aria-label', 'Remove ' + item.name);
        deleteBtn.append(icon('trash'));
        deleteBtn.addEventListener('click', () => hideAttachments([item]));
        if (item.officePath) actions.append(chatBtn, deleteBtn); else actions.append(chatBtn, saveBtn, deleteBtn);
        card.append(thumb, metaBox, actions);
        return card;
      };
      if (!shown.length) {
        sessions.replaceChildren(Object.assign(document.createElement('p'), { className: 'home-empty', textContent: filter || homeAttachType !== 'all' ? 'No attachments match this filter.' : 'No attachments found in your chats yet.' }));
      } else if (homeAttachSort === 'type' && homeAttachType === 'all') {
        const groups = new Map();
        for (const item of shown) {
          if (!groups.has(item.category)) groups.set(item.category, []);
          groups.get(item.category).push(item);
        }
        sessions.replaceChildren(...[...groups].map(([cat, entries]) => {
          const section = document.createElement('section');
          section.className = 'home-group';
          const heading = document.createElement('h3');
          heading.append(icon(attachCategoryInfo[cat]?.icon || 'file'), `${attachCategoryInfo[cat]?.label || cat} (${entries.length})`);
          const grid = document.createElement('div');
          grid.className = 'home-attach-grid';
          grid.append(...entries.map(cardOf));
          section.append(heading, grid);
          return section;
        }));
      } else {
        const grid = document.createElement('div');
        grid.className = 'home-attach-grid';
        grid.append(...shown.map(cardOf));
        sessions.replaceChildren(grid);
      }
      return;
    }

    setHeading(inProject ? homeProject : tabTitle);
    homeFilters.hidden = true;
    const combined = [...all, ...designSessions, ...pcbSessions];
    const shown = combined
      .filter((entry) => !homeProject || entry.project === homeProject)
      .filter((entry) => !tabbed || (homeProjectTab === 'design3d' ? entry.isDesign3d === true : !entry.isDesign3d))
      .filter((entry) => `${entry.title} ${entry.project ?? ''} ${conversationDevice(entry).name ?? ''} ${entry.isDesign3d ? '3d design model' : ''} ${entry.isPcb ? 'pcb design board schematic' : ''}`.toLowerCase().includes(filter))
      .toSorted(homeView_.sort === 'name'
        ? (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' })
        : homeView_.sort === 'oldest' ? (a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0)
        : (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, 150);
    homeView.querySelector('#home-sort-label').textContent = ({ recent: 'Recent', oldest: 'Oldest', name: 'Name' })[homeView_.sort] + (homeView_.group ? ' · by project' : '');
    const sessionModelOf = (entry) => {
      if (entry.isDesign3d || entry.isPcb) return entry.model?.model ? entry.model : null;
      if (entry.assignedModel?.model) return entry.assignedModel;
      const msgs = entry === currentConversation ? (typeof chatMessages !== 'undefined' ? chatMessages : entry.messages) : entry.messages;
      const last = Array.isArray(msgs) ? msgs.findLast((m) => m?.role === 'assistant' && m.model) : null;
      return last ? { provider: last.provider || 'local', model: last.model } : null;
    };
    const sessionRow = (entry) => {
      const is3d = entry.isDesign3d === true;
      const isPcb = entry.isPcb === true;
      const isSpecial = is3d || isPcb;
      const kind = is3d ? 'design3d' : isPcb ? 'pcb' : conversationKind(entry);
      const wrap = document.createElement('div');
      wrap.className = 'home-row';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'home-session';
      const badge = document.createElement('span');
      badge.className = 'home-badge' + (is3d ? ' home-badge-3d' : isPcb ? ' home-badge-pcb' : '');
      badge.append(icon(is3d ? 'cube' : isPcb ? 'cpu' : 'code'));
      if (!isSpecial && (entry.turn || (entry === currentConversation && activeTurn))) badge.dataset.busy = '';
      else if (!isSpecial && entry.unread) badge.dataset.unread = '';
      const title = document.createElement('strong');
      title.textContent = entry.title || (is3d ? '3D Design' : isPcb ? 'PCB Design' : defaultTitle);
      const modelRef = sessionModelOf(entry);
      let modelBadge = null;
      if (modelRef?.model && typeof modelMark === 'function') {
        modelBadge = document.createElement('span');
        modelBadge.className = 'home-model-mark';
        modelBadge.title = typeof modelDisplay === 'function' ? modelDisplay(modelRef.model, modelRef.provider).label : modelRef.model;
        modelBadge.append(modelMark(modelRef.model, modelRef.provider, 14));
      }
      const kindPill = is3d
        ? Object.assign(document.createElement('span'), { className: 'home-kind-pill', textContent: '3D Design' })
        : isPcb
          ? Object.assign(document.createElement('span'), { className: 'home-kind-pill home-kind-pill-pcb', textContent: 'PCB Design' })
          : null;
      const where = document.createElement('span');
      where.className = 'home-where';
      if (isSpecial) where.textContent = entry.project ?? '';
      else {
        const device = conversationDevice(entry);
        const phone = window.relayPhoneDevice;
        const isPhone = device.kind === 'phone';
        const name = device.name || window.relayDesktopName || 'Desktop';
        const state = !isPhone ? 'online'
          : phone?.name !== name ? 'offline' : phone.connected ? 'online' : 'waiting';
        const label = { online: 'Online', waiting: 'Waiting for phone', offline: 'Offline' }[state];
        where.classList.add('home-device');
        where.dataset.state = state;
        where.textContent = name;
        where.title = name + ' · ' + label;
        where.setAttribute('aria-label', where.title);
      }
      const when = document.createElement('time');
      when.className = 'home-date';
      when.textContent = shortDate(entry.updatedAt);
      when.title = fullDate(entry.updatedAt);
      row.append(badge, title, ...(modelBadge ? [modelBadge] : []), ...(kindPill ? [kindPill] : []), where, when);
      row.addEventListener('click', () => {
        if (is3d) window.relayDesign3d?.openSession?.(entry.id);
        else if (isPcb) window.relayPcb?.openSession?.(entry.id);
        else openConversation(entry);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'home-del';
      remove.setAttribute('aria-label', 'Delete ' + (entry.title || 'session'));
      remove.title = 'Delete';
      remove.append(icon('trash'));
      remove.addEventListener('click', () => {
        if (is3d) {
          const openTab = model.tabs.find((t) => t.kind === 'design3d' && t.designId === entry.id);
          if (openTab) closeTab(openTab.id);
          window.relayDesign3d?.forget?.(entry.id);
          renderHome();
          return;
        }
        if (isPcb) {
          const openTab = model.tabs.find((t) => t.kind === 'pcb' && t.designId === entry.id);
          if (openTab) closeTab(openTab.id);
          window.relayPcb?.forget?.(entry.id);
          renderHome();
          return;
        }
        if (entry === currentConversation ? activeTurn : entry.turn) { say('Wait for the answer to finish before deleting.'); return; }
        deleteConversation(entry);
        renderHome();
      });
      wrap.append(row, remove);
      return wrap;
    };
    if (homeView_.group) {
      const groups = new Map();
      for (const entry of shown) {
        const name = entry.project || 'No folder';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(entry);
      }
      sessions.replaceChildren(...[...groups].map(([name, entries]) => {
        const section = document.createElement('section');
        section.className = 'home-group';
        const heading = document.createElement('h3');
        heading.append(icon('folder-open'), name);
        section.append(heading, ...entries.map(sessionRow));
        return section;
      }));
    } else sessions.replaceChildren(...shown.map(sessionRow));
    if (!shown.length) { const empty = document.createElement('p'); empty.className = 'home-empty'; empty.textContent = filter || homeProject ? 'No sessions match' : 'No sessions yet. Start a chat and it appears here.'; sessions.append(empty); }
  }

  function setHome(on) {
    if (home === on) { if (on) renderHome(); return; }
    home = on;
    if (on) document.body.dataset.home = '1'; else delete document.body.dataset.home;
    homeView.hidden = !on;
    $('tab-overview').setAttribute('aria-pressed', String(on));
    if (on) {
      for (const popup of document.querySelectorAll('.of-menu')) popup.remove();
      homeSearch.value = '';
      homeProject = null;
      homeProjectTab = 'sessions';
      homeSection = 'sessions';
      renderHome();
      homeSearch.focus();
    }
    window.dispatchEvent(new Event('resize'));
    render();
  }
  $('tab-overview').addEventListener('click', () => setHome(!home));
  homeSearch.addEventListener('input', renderHome);
  window.addEventListener('relay:sessions-changed', () => { if (home) renderHome(); });
  window.addEventListener('relay:device-status', () => { if (home) renderHome(); });
  window.addEventListener('relay:open-connectors', () => {
    setHome(true); // opens on the sessions list
    homeSection = 'connectors'; homeProject = null; homeProjectTab = 'sessions';
    renderHome();
  });
  window.addEventListener('relay:open-skills', () => {
    setHome(true);
    homeSection = 'skills'; homeProject = null; homeProjectTab = 'sessions';
    renderHome();
  });
  window.addEventListener('relay:skills-changed', () => {
    const skillCount = window.relaySkills?.enabledCount?.() ?? 0;
    homeSkillsCount.textContent = String(skillCount);
    homeSkillsCount.hidden = skillCount === 0;
  });
  homeConnectorsBtn.addEventListener('click', () => {
    homeSection = homeSection === 'connectors' ? 'sessions' : 'connectors';
    if (homeSection === 'connectors') { homeProject = null; homeProjectTab = 'sessions'; }
    renderHome();
  });
  homeSkillsBtn.addEventListener('click', () => {
    homeSection = homeSection === 'skills' ? 'sessions' : 'skills';
    if (homeSection === 'skills') { homeProject = null; homeProjectTab = 'sessions'; }
    renderHome();
  });
  homeAttachBtn.addEventListener('click', () => {
    homeSection = homeSection === 'attachments' ? 'sessions' : 'attachments';
    if (homeSection === 'attachments') { homeProject = null; homeProjectTab = 'sessions'; }
    renderHome();
  });
  homeView.querySelector('#home-add-project').addEventListener('click', () => { setHome(false); click('add-workspace'); });
  homeView.querySelector('#home-settings').addEventListener('click', () => click('sidebar-settings'));
  homeView.querySelector('#home-help').addEventListener('click', () => (typeof openSettings === 'function' ? openSettings('shortcuts') : click('sidebar-settings')));
  homeView.querySelector('#home-sort').addEventListener('click', (event) => {
    if (homeSection === 'attachments' || (homeSection === 'sessions' && ['attachments', 'doc', 'sheet', 'slide'].includes(homeProjectTab))) {
      const pick = (sort) => () => { homeAttachSort = sort; renderHome(); };
      openMenu([
        { heading: 'Sort attachments by' },
        { label: 'Recent', icon: 'clock', check: homeAttachSort === 'recent', run: pick('recent') },
        { label: 'Oldest', icon: 'clock-counter-clockwise', check: homeAttachSort === 'oldest', run: pick('oldest') },
        { label: 'Name', icon: 'text-aa', check: homeAttachSort === 'name', run: pick('name') },
        { label: 'Type (grouped)', icon: 'squares-four', check: homeAttachSort === 'type', run: pick('type') },
        '-',
        { label: 'Remove all shown', icon: 'trash', disabled: !shownAttachments.length, run: () => hideAttachments(shownAttachments) },
      ], event.currentTarget);
      return;
    }
    const choose = (patch) => () => { Object.assign(homeView_, patch); try { localStorage.setItem('relay-home-view', JSON.stringify(homeView_)); } catch { /* not remembered */ } renderHome(); };
    openMenu([
      { heading: 'Sort by' },
      { label: 'Recent', icon: 'clock', check: homeView_.sort === 'recent', run: choose({ sort: 'recent' }) },
      { label: 'Oldest', icon: 'clock-counter-clockwise', check: homeView_.sort === 'oldest', run: choose({ sort: 'oldest' }) },
      { label: 'Name', icon: 'text-aa', check: homeView_.sort === 'name', run: choose({ sort: 'name' }) },
      '-',
      { label: 'Group by project', icon: 'folder-open', check: homeView_.group, run: choose({ group: !homeView_.group }) },
    ], event.currentTarget);
  });
  document.addEventListener('keydown', (event) => {
    if (home && event.key === 'Escape' && !document.querySelector('dialog[open]') && !menu.matches(':popover-open')) setHome(false);
  });

  // A session from the list opens in the tab on screen when that one is still empty, else in a tab of its own.
  function openConversation(conversation) {
    const kind = conversationKind(conversation);
    const mode = kind === 'both' ? (conversation.mode ?? 'chat') : kind === 'code' ? 'code' : 'chat';
    conversation.mode = mode;
    const owner = model.tabs.find((entry) => model.isMain(entry) && entry.conv === conversation);
    if (owner) { owner.kind = mode; activate(owner.id); return; }
    const { main } = model.layout();
    if (main && !hasMessages(main.conv)) {
      const before = { conv: main.conv, kind: main.kind };
      main.conv = conversation;
      main.kind = mode;
      if (!activate(main.id)) Object.assign(main, before);
      render();
      return;
    }
    const tab = model.add(mode, { conv: conversation });
    if (!activate(tab.id)) { model.remove(tab.id); render(); }
  }

  function setPinned(tab, pinned) {
    tab.pinned = pinned;
    // Pinned tabs sit together at the start.
    if (pinned) model.shift(tab.id, -Infinity);
    render();
  }

  // A copy of a browser or whiteboard tab: the same pages, or a copy of the board.
  function duplicateTab(tab) {
    setHome(false);
    model.setActive(tab.id);
    if (tab.kind === 'browser') {
      const pages = loaded.browser === tab.id && window.relayBrowserSession ? window.relayBrowserSession.snapshot() : (tab.session ?? { tabs: [], active: 0 });
      activate(addTab('browser', { session: structuredClone(pages), profile: tab.profile && !String(tab.profile).startsWith('private:') ? tab.profile : 'default', ...(tab.name ? { name: tab.name } : {}) }).id);
    } else if (tab.kind === 'whiteboard') {
      const boardId = crypto.randomUUID();
      try { const data = tab.boardId ? localStorage.getItem('relay-whiteboard:' + tab.boardId) : null; if (data) localStorage.setItem('relay-whiteboard:' + boardId, data); } catch { /* an empty board */ }
      activate(addTab('whiteboard', { boardId, ...(tab.name ? { name: tab.name } : {}) }).id);
    }
  }

  function tabMenu(tab, event) {
    const grouped = model.membersOf(tab).length > 1;
    const onScreen = model.layout().members.includes(tab) && !home;
    const index = model.tabs.indexOf(tab);
    const copyable = tab.kind === 'browser' || tab.kind === 'whiteboard';
    openMenu([
      { label: 'New tab to the right', icon: 'plus', run: () => { model.setActive(tab.id); openKind(model.isMain(tab) ? tab.kind : tab.kind === 'vm' ? 'chat' : tab.kind); } },
      ...(grouped ? [
        collapsedPane === tab.id
          ? { label: 'Show tab', icon: 'eye', run: () => { collapsedPane = null; apply(); render(); } }
          : { label: 'Hide tab', icon: 'eye-slash', run: () => { collapsedPane = tab.id; apply(); render(); } },
        { label: 'Ungroup', icon: 'columns', run: () => { model.ungroup(tab.id); apply(); render(); } },
      ] : []),
      '-',
      ...(!grouped && tab.designId && ['design3d', 'pcb'].includes(tab.kind) ? [{ label: 'Attach beside a chat', icon: 'push-pin', run: () => toggleAttach(tab.kind, tab.designId) }] : []),
      ...(tab.kind === 'browser' ? [{ label: 'Reload tab', icon: 'arrow-clockwise', disabled: !onScreen, run: () => click('browser-reload') }] : []),
      ...(renamable(tab) ? [{ label: 'Rename', icon: 'pencil-simple', run: () => startRename(tab) }] : []),
      { label: tab.pinned ? 'Unpin tab' : 'Pin tab', icon: 'push-pin', run: () => setPinned(tab, !tab.pinned) },
      ...(copyable ? [{ label: 'Duplicate tab', icon: 'copy', run: () => duplicateTab(tab) }] : []),
      '-',
      { label: 'Move tab', icon: 'arrows-left-right', submenu: [
        { label: 'Move to start', icon: 'arrow-line-left', disabled: index === 0, run: () => { model.shift(tab.id, -Infinity); render(); } },
        { label: 'Move left', icon: 'arrow-left', disabled: index === 0, run: () => { model.shift(tab.id, -1); render(); } },
        { label: 'Move right', icon: 'arrow-right', disabled: index === model.tabs.length - 1, run: () => { model.shift(tab.id, 1); render(); } },
        { label: 'Move to end', icon: 'arrow-line-right', disabled: index === model.tabs.length - 1, run: () => { model.shift(tab.id, Infinity); render(); } },
      ] },
      '-',
      { label: 'Close tab', icon: 'x', hint: 'Ctrl+W', run: () => closeTab(tab.id) },
      { label: 'Close multiple tabs', icon: 'x-square', submenu: [
        { label: 'Close tabs to the left', icon: 'arrow-line-left', disabled: index === 0, run: () => closeSide(tab.id, 'left') },
        { label: 'Close tabs to the right', icon: 'arrow-line-right', disabled: index === model.tabs.length - 1, run: () => closeSide(tab.id, 'right') },
        { label: 'Close other tabs', icon: 'x', disabled: model.tabs.length < 2, run: () => closeOthers(tab.id) },
      ] },
      { label: 'Reopen closed tab', icon: 'clock-counter-clockwise', hint: 'Ctrl+Shift+T', disabled: !closed.length, run: reopenClosed },
    ], null, { x: event.clientX, y: event.clientY });
  }

  // ----- The strip -----
  function startRename(tab) {
    const title = strip.querySelector(`.tab[data-id="${tab.id}"] .tab-title`);
    if (!title) return;
    const input = document.createElement('input');
    input.className = 'tab-title-edit';
    input.value = labelOf(tab);
    input.maxLength = 120;
    input.setAttribute('aria-label', 'Tab title');
    title.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      document.removeEventListener('pointerdown', outside, true);
      const value = input.value;
      // The field leaves first: the strip is not redrawn while one is in it.
      input.replaceWith(title);
      if (save) rename(tab, value);
      render();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    // Some places keep the focus where it is when pressed: a press anywhere else ends the renaming too.
    function outside(event) { if (event.target !== input) finish(true); }
    document.addEventListener('pointerdown', outside, true);
  }

  function tabElement(tab, active) {
    const element = document.createElement('div');
    element.className = 'tab';
    element.setAttribute('role', 'tab');
    element.setAttribute('aria-selected', String(active));
    element.tabIndex = 0;
    element.draggable = true;
    element.dataset.id = tab.id;
    if (tab.pinned) element.dataset.pinned = '';
    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = labelOf(tab);
    element.title = labelOf(tab);
    element.append(icon(iconOf(tab), 'tab-icon'), title);
    if (tab.kind === 'browser') {
      const now = Date.now();
      const info = browserAudioOf(tab);
      const hasSound = info.audible || info.muted;
      const muted = info.muted;
      const anim = browserSoundAnims.get(info.key) ?? null;
      const exiting = !hasSound && anim?.dir === 'out' && now - anim.at < 220;
      if (hasSound || exiting) {
        const sound = document.createElement('button');
        sound.type = 'button';
        sound.className = 'tab-sound';
        sound.dataset.state = muted ? 'muted' : 'playing';
        sound.title = muted ? 'Unmute browser' : 'Mute browser';
        sound.setAttribute('aria-label', sound.title);
        sound.addEventListener('click', (event) => { event.stopPropagation(); window.relayToggleBrowserSound?.(info.key); });
        sound.innerHTML = muted ? '<i class="ph ph-speaker-slash" aria-hidden="true"></i>' : '<svg class="tab-sound-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.2h2.7L9.5 5v10l-3.8-3.2H3z"/><path class="wave w1" d="M12.6 7.4a3.6 3.6 0 0 1 0 5.2"/><path class="wave w2" d="M15 5.2a6.6 6.6 0 0 1 0 9.6"/></svg>';
        if (hasSound && anim?.dir === 'in' && now - anim.at < 240) {
          sound.dataset.anim = 'in';
          const elapsed = now - anim.at;
          if (elapsed > 0) sound.style.animationDelay = `-${elapsed}ms`;
          sound.addEventListener('animationend', () => { browserSoundAnims.delete(info.key); delete sound.dataset.anim; sound.style.animationDelay = ''; }, { once: true });
        } else if (exiting) {
          sound.dataset.anim = 'out';
          sound.setAttribute('aria-hidden', 'true');
          const elapsed = now - anim.at;
          if (elapsed > 0) sound.style.animationDelay = `-${elapsed}ms`;
          sound.addEventListener('animationend', () => { browserSoundAnims.delete(info.key); sound.remove(); }, { once: true });
        } else if (anim) {
          browserSoundAnims.delete(info.key);
        }
        element.append(sound);
      } else if (anim) {
        browserSoundAnims.delete(info.key);
      }
    }
    if (busyOf(tab)) { const busy = document.createElement('span'); busy.className = 'tab-busy'; busy.title = 'Working'; element.append(busy); }
    else if (unreadOf(tab)) { const dot = document.createElement('span'); dot.className = 'tab-unread'; dot.title = 'New reply'; element.append(dot); }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.tabIndex = -1;
    close.setAttribute('aria-label', 'Close ' + labelOf(tab));
    close.append(icon('x'));
    close.addEventListener('click', (event) => { event.stopPropagation(); closeTab(tab.id); });
    element.append(close);

    element.addEventListener('click', () => { if (!element.querySelector('.tab-title-edit')) activate(tab.id); });
    element.addEventListener('auxclick', (event) => { if (event.button === 1 && !tab.pinned) { event.preventDefault(); closeTab(tab.id); } });
    element.addEventListener('keydown', (event) => {
      if (event.target !== element) return;
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(tab.id); }
      else if (event.key === 'Delete') closeTab(tab.id);
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); stepTabs(event.key === 'ArrowRight' ? 1 : -1, true); }
    });
    title.addEventListener('dblclick', () => { if (renamable(tab)) startRename(tab); });
    element.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); tabMenu(tab, event); });
    element.addEventListener('dragstart', (event) => {
      dragId = tab.id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', tab.id);
      // A tab on its own slides along the strip; one of a joined group only marks where it would land.
      const cell = element.closest('.tab-cell');
      if (cell && !cell.dataset.ids.includes(' ')) {
        const box = cell.getBoundingClientRect();
        dragCell = cell;
        grab = event.clientX - box.left;
        event.dataTransfer.setDragImage(cell, grab, event.clientY - box.top);
      }
      // Set one frame later: changing the page inside dragstart can cancel the drag.
      requestAnimationFrame(() => {
        if (!dragId) return;
        element.dataset.dragging = '';
        document.body.dataset.tabDrag = '1';
        window.dispatchEvent(new Event('resize'));
      });
    });
    element.addEventListener('dragend', endDrag);
    return element;
  }

  let lastSignature = '';
  const signature = () => model.tabs.map((tab) => {
    const audio = tab.kind === 'browser' ? browserAudioOf(tab) : null;
    return [tab.id, tab.kind, tab.group, labelOf(tab), busyOf(tab), unreadOf(tab), tab.conv?.incognito, tab.name, tab.pinned, audio ? `${audio.audible ? 1 : 0}${audio.muted ? 1 : 0}` : ''].join('|');
  }).join('~') + '#' + model.active()?.id + home;

  function render() {
    if (dragId || strip.querySelector('.tab-title-edit')) return;
    lastSignature = signature();
    const shown = home ? [] : model.layout().members;
    const seen = new Set();
    const cells = [];
    for (const tab of model.tabs) {
      if (seen.has(tab)) continue;
      const members = model.membersOf(tab);
      for (const member of members) seen.add(member);
      const cell = document.createElement('div');
      cell.className = 'tab-cell';
      cell.dataset.ids = members.map((member) => member.id).join(' ');
      if (members.length > 1) cell.dataset.group = '';
      const active = members.some((member) => shown.includes(member));
      if (active) cell.dataset.active = '';
      members.forEach((member, index) => {
        if (index) { const separator = document.createElement('span'); separator.className = 'tab-sep'; cell.append(separator); }
        const element = tabElement(member, !home && member.id === model.active()?.id);
        if (members.length > 1 && member.id === collapsedPane) element.dataset.hidden = '';
        cell.append(element);
      });
      cells.push(cell);
    }
    strip.replaceChildren(...cells);
    revealActive();
    renderChatToolsBar();
  }
  setInterval(() => { if (!dragId && signature() !== lastSignature) render(); }, 700);

  // ----- Dragging: reorder in the strip, or drop on the conversation to open beside it -----
  const drop = document.createElement('div');
  drop.id = 'tab-drop';
  const hint = document.createElement('div');
  hint.className = 'tab-drop-hint';
  drop.append(hint);
  document.body.append(drop);

  let dragCell = null;
  let grab = 0; // where along the tab the pointer holds it

  // The other tabs flow to their new places instead of jumping.
  function glide(reorder) {
    const cells = [...strip.children];
    const from = cells.map((cell) => cell.getBoundingClientRect().left);
    reorder();
    cells.forEach((cell, index) => {
      for (const running of cell.getAnimations()) if (running.id === 'glide') running.cancel();
      const shift = from[index] - cell.getBoundingClientRect().left;
      if (shift) cell.animate([{ translate: shift + 'px' }, { translate: '0px' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' }).id = 'glide';
    });
  }

  // A neighbour gives way once the dragged tab's leading edge passes its middle. The neighbour is the one moved in the
  // page, so the dragged element stays put there and the drag is not lost.
  function slide(clientX) {
    const left = clientX - strip.getBoundingClientRect().left + strip.scrollLeft - grab;
    const right = left + dragCell.offsetWidth;
    const middle = (cell) => cell.offsetLeft + cell.offsetWidth / 2;
    for (;;) {
      const next = dragCell.nextElementSibling;
      const previous = dragCell.previousElementSibling;
      if (next && right > middle(next)) glide(() => dragCell.before(next));
      else if (previous && left < middle(previous)) glide(() => dragCell.after(previous));
      else return;
    }
  }

  function endDrag() {
    dragId = null;
    dragCell = null;
    delete document.body.dataset.tabDrag;
    for (const cell of strip.querySelectorAll('[data-drop]')) delete cell.dataset.drop;
    drop.dataset.over = 'false';
    window.dispatchEvent(new Event('resize'));
    render();
  }

  // Where a dragged tab would land: before or after the tab at the pointer (only sideways counts, the pointer may be lower).
  function plan(event) {
    const at = (elements) => [...elements].find((element) => { const box = element.getBoundingClientRect(); return event.clientX >= box.left && event.clientX <= box.right; });
    const cell = at(strip.querySelectorAll('.tab-cell'));
    const last = model.tabs.at(-1);
    if (!cell) return last ? { cell: null, target: last, side: 'after' } : null;
    const ids = cell.dataset.ids.split(' ');
    const hovered = at(cell.querySelectorAll('.tab'));
    const target = model.get(hovered?.dataset.id ?? ids[0]);
    const box = cell.getBoundingClientRect();
    const fraction = (event.clientX - box.left) / Math.max(1, box.width);
    return { cell, target, side: fraction < 0.5 ? 'before' : 'after' };
  }
  // The whole bar takes the drag, so a tab can be pulled past the last one.
  const bar = strip.parentElement;
  function reorder(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragCell) { slide(event.clientX); return; }
    for (const cell of strip.querySelectorAll('[data-drop]')) delete cell.dataset.drop;
    const where = plan(event);
    if (where?.cell) where.cell.dataset.drop = where.side;
  }
  bar.addEventListener('dragover', (event) => { if (dragId) reorder(event); });
  // Where the sliding tab was left, said the way the model takes it.
  function slidPlace() {
    const next = dragCell.nextElementSibling;
    const previous = dragCell.previousElementSibling;
    if (next) return { target: model.get(next.dataset.ids.split(' ')[0]), side: 'before' };
    return previous ? { target: model.get(previous.dataset.ids.split(' ').at(-1)), side: 'after' } : null;
  }
  function settle(event) {
    event.preventDefault();
    const where = dragCell ? slidPlace() : plan(event);
    const id = dragId;
    endDrag();
    if (!where) return;
    if (model.move(id, where.target.id, where.side)) { apply(); render(); }
  }
  bar.addEventListener('drop', (event) => { if (dragId) settle(event); });

  function dropTarget() { return model.active(); }
  // Joining is meant only when the tab is pulled well into the page, and never for the view on screen itself. A pointer that
  // slips a little under the strip while a tab is moved sideways still moves it.
  const pullDepth = 60;
  function joins(event) {
    const dragged = model.get(dragId), target = dropTarget();
    if (!dragged || !target || dragged.id === target.id || (dragged.group && dragged.group === target.group)) return false;
    return event.clientY - bar.getBoundingClientRect().bottom > pullDepth;
  }
  drop.addEventListener('dragover', (event) => {
    if (!dragId) return;
    if (!joins(event)) { drop.dataset.over = 'false'; reorder(event); return; }
    for (const cell of strip.querySelectorAll('[data-drop]')) delete cell.dataset.drop;
    const target = dropTarget();
    const reason = model.whyNot(dragId, target.id);
    drop.dataset.ok = String(!reason);
    drop.dataset.over = 'true';
    hint.textContent = reason ?? `Open “${labelOf(model.get(dragId))}” beside “${labelOf(target)}”`;
    if (!reason) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } else event.dataTransfer.dropEffect = 'none';
  });
  drop.addEventListener('dragleave', (event) => { if (event.target === drop) drop.dataset.over = 'false'; });
  drop.addEventListener('drop', (event) => {
    if (!dragId) return;
    if (!joins(event)) { settle(event); return; }
    event.preventDefault();
    const id = dragId;
    const target = dropTarget();
    endDrag();
    const result = model.merge(id, target.id);
    if (!result.ok) say(result.reason);
    else { apply(); render(); }
  });
  window.addEventListener('blur', () => { if (dragId) endDrag(); });

  // ----- Shortcuts -----
  document.addEventListener('keydown', (event) => {
    if (!event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    if (key === 't' && !event.shiftKey) { event.preventDefault(); openKind('chat'); }
    else if (key === 't' && event.shiftKey) { event.preventDefault(); reopenClosed(); }
    else if (key === 'w' && !event.shiftKey) { event.preventDefault(); const active = model.active(); if (active) closeTab(active.id); }
  });

  // Moving to the next or previous tab (the group on screen counts as one): Ctrl+Tab and Ctrl+Shift+Tab, Ctrl+PageDown and
  // Ctrl+PageUp, Ctrl+Alt+Right and Ctrl+Alt+Left, the arrow keys on a tab, the mouse wheel over the tabs. The page of the
  // browser panel passes these keys on too (see browser.cjs), since it keeps the keyboard while it is in front.
  function stepTabs(delta, focus = false) {
    const next = model.step(delta);
    if (!next) return;
    activate(next.id);
    if (focus) requestAnimationFrame(() => strip.querySelector('.tab[data-id="' + next.id + '"]')?.focus());
  }
  window.addEventListener('keydown', (event) => {
    if (event.metaKey || document.querySelector('dialog[open]')) return;
    let delta = 0;
    if (event.ctrlKey && !event.altKey && event.key === 'Tab') delta = event.shiftKey ? -1 : 1;
    else if (event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === 'PageDown' || event.key === 'PageUp')) delta = event.key === 'PageDown' ? 1 : -1;
    else if (event.ctrlKey && event.altKey && !event.shiftKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) delta = event.key === 'ArrowRight' ? 1 : -1;
    if (!delta) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stepTabs(delta);
  }, true);
  let wheelAt = 0;
  strip.addEventListener('wheel', (event) => {
    const amount = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (!amount) return;
    event.preventDefault();
    if (performance.now() - wheelAt < 110) return;
    wheelAt = performance.now();
    stepTabs(amount > 0 ? 1 : -1);
  }, { passive: false });
  window.relayApp?.onTabStep?.((delta) => stepTabs(delta > 0 ? 1 : -1));

  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'b' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setHome(!home);
    }
  }, true);

  // ----- Remembering the tabs between runs -----
  // The open tabs, their order and groups, and what each one shows (the saved chat, the board, the browser pages) come back
  // the next time Relay starts. Only chats that have messages are remembered; an empty tab opens as a fresh one.
  const storeKey = 'relay-tabs-v1';
  let lastSaved = '';
  function persist() {
    try {
      const owner = model.get(loaded.browser);
      if (owner?.session && window.relayBrowserSession) owner.session = window.relayBrowserSession.snapshot();
      const items = [];
      let active = 0;
      for (const tab of model.tabs) {
        if (model.isMain(tab) && (!tab.conv || tab.conv.incognito)) continue;
        if (String(tab.profile ?? '').startsWith('private:')) continue; // a private window is not kept
        if (tab.id === model.active()?.id) active = items.length;
        const effectiveKind = model.isMain(tab) && tab.conv && hasMessages(tab.conv)
          ? (() => {
              const k = conversationKind(tab.conv);
              return k === 'both' ? tab.kind : k === 'code' ? 'code' : 'chat';
            })()
          : tab.kind;
        items.push({
          kind: effectiveKind, docKind: tab.docKind, docId: tab.docId, designId: tab.designId, path: tab.path, group: tab.group, n: tab.n, name: tab.name || undefined, boardId: tab.boardId, session: tab.session, profile: tab.profile, pinned: tab.pinned || undefined,
          conv: model.isMain(tab) ? (hasMessages(tab.conv) ? (tab.conv.id ??= crypto.randomUUID()) : null) : undefined,
        });
      }
      const text = JSON.stringify({ active, items });
      if (text !== lastSaved) { lastSaved = text; localStorage.setItem(storeKey, text); }
    } catch { /* not remembered */ }
  }
  setInterval(persist, 1500);
  window.addEventListener('pagehide', persist);

  function restoreTabs() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storeKey) ?? 'null'); } catch { saved = null; }
    if (!Array.isArray(saved?.items) || !saved.items.length) return false;
    let spare = currentConversation; // the fresh chat the app opened with goes to the first tab that has none of its own
    const items = [];
    const origin = [];
    saved.items.forEach((item, index) => {
      if (!meta[item?.kind]) return;
      const tab = { kind: item.kind, docKind: item.docKind, docId: item.docId, designId: item.designId, path: item.path, group: item.group ?? null, n: item.n, name: item.name, boardId: item.boardId, session: item.session, profile: item.profile, pinned: item.pinned === true };
      if (item.kind === 'chat' || item.kind === 'code') {
        const found = item.conv ? conversations.find((entry) => entry.id === item.conv) : null;
        if (item.conv && !found) return; // that chat was deleted
        tab.conv = found ?? (spare && !hasMessages(spare) ? spare : freshConversation(item.kind));
        if (tab.conv === spare) spare = null;
        if (found) {
          const kind = conversationKind(found);
          const effectiveMode = kind === 'both' ? (item.kind || found.mode || 'chat') : kind === 'code' ? 'code' : 'chat';
          tab.kind = effectiveMode;
          tab.conv.mode = effectiveMode;
        } else {
          tab.conv.mode = item.kind;
        }
      }
      items.push(tab);
      origin.push(index);
    });
    if (!items.length) return false;
    // The tab that was on screen, or the next one that is left.
    const wanted = origin.findIndex((index) => index >= (Number(saved.active) || 0));
    const active = wanted < 0 ? items.length - 1 : wanted;
    for (const item of items) made[item.kind] = Math.max(made[item.kind] ?? 0, item.n ?? 1);
    model.load(items, Math.min(active, items.length - 1));
    return true;
  }

  // ----- Start -----
  if (restoreTabs()) {
    if (!apply()) { /* the conversation on screen could not be left; the tabs show it as they are */ }
    render();
  } else {
    const first = model.add(composer.dataset.mode === 'code' ? 'code' : 'chat', { conv: currentConversation });
    model.setActive(first.id);
    render();
  }
  // ----- What the AI can see and use -----
  // The AI is told which tabs are open and can bring any of them on screen, even one that is not shown at the moment; its
  // browser and whiteboard tools then work on that tab.
  const clip = (text, size = 60) => (String(text ?? '').length > size ? String(text).slice(0, size - 1) + '…' : String(text ?? ''));
  function detailOf(tab) {
    try {
      if (tab.kind === 'office') {
        const doc = window.relayOffice?.doc(tab.docId);
        return (docLabels[tab.docKind] ?? 'document') + (doc ? ': ' + doc.title + (doc.path ? ' (' + doc.path + ')' : '') + (doc.dirty ? ', unsaved changes' : '') : '');
      }
      if (tab.kind === 'browser') {
        if (String(tab.profile ?? '').startsWith('private:')) return 'private';
        const pages = (loaded.browser === tab.id && window.relayBrowserSession) ? window.relayBrowserSession.snapshot().tabs
          : tab.session ? tab.session.tabs : (currentConversation.browser?.tabs ?? []);
        return pages.length ? pages.length + (pages.length === 1 ? ' page: ' : ' pages: ') + pages.slice(0, 4).map((page) => clip(page.title || page.url, 40)).join(', ') : 'empty';
      }
      if (tab.kind === 'whiteboard') {
        const items = loaded.whiteboard === tab.id ? window.relayBoard?.info?.().items
          : tab.boardId ? JSON.parse(localStorage.getItem('relay-whiteboard:' + tab.boardId) ?? 'null')?.objects?.length : undefined;
        return items === undefined ? '' : items ? items + ' items on the board' : 'empty board';
      }
      if (tab.kind === 'editor') return window.relayEditor?.context?.()?.path ?? '';
      if (tab.kind === 'design3d') {
        const info = window.relayDesign3d?.info?.(tab.designId);
        return info ? `${info.title} (${info.parts} parts)` : (tab.name || '3D Design');
      }
      if (model.isMain(tab)) return hasMessages(tab.conv) ? (tab.kind === 'code' ? 'code session' : 'chat') : 'new, empty';
    } catch { /* no details */ }
    return '';
  }
  function describe() {
    const shown = shownMembers();
    return { tabs: model.tabs.map((tab) => ({ id: tab.id, kind: tab.kind, name: labelOf(tab), onScreen: !home && shown.includes(tab), detail: detailOf(tab) })) };
  }
  // Brings a tab on screen. A browser or whiteboard goes next to the conversation that is open, like one an agent opens itself.
  async function selectTab(reference) {
    const wanted = String(reference ?? '').trim().toLowerCase();
    const tab = model.tabs.find((entry) => entry.id.toLowerCase() === wanted) ?? model.tabs.find((entry) => labelOf(entry).toLowerCase() === wanted)
      ?? (wanted ? model.tabs.find((entry) => labelOf(entry).toLowerCase().includes(wanted)) : undefined);
    if (!tab) return { error: 'There is no open tab called "' + reference + '". Open tabs: ' + model.tabs.map(labelOf).join(', ') + '.' };
    setHome(false);
    const { main, panel } = model.layout();
    const failed = { error: 'The tab could not be shown right now.' };
    if (!model.isMain(tab) && main && panel !== tab) {
      if (panel) parkChatPanel(main, panel);
      model.detach(tab);
      if (!model.merge(tab.id, main.id).ok) model.setActive(tab.id);
      if (main.conv && isPanelTabUsed(tab)) recordChatTool(main.conv, toolEntryFromTab(tab));
      if (!apply()) return failed;
      render();
    } else if (!activate(tab.id)) return failed;
    await binding;
    await new Promise((resolve) => setTimeout(resolve, 350));
    return { selected: labelOf(tab), kind: tab.kind, ...describe() };
  }
  // For the AI's relay_panel / whiteboard / browser tools: the tab of that kind that is open (the one whose contents are loaded,
  // else the first), or a new one, brought on screen.
  async function showKind(kind) {
    if (!meta[kind]) return false; // an unknown kind would leave a tab nothing can draw
    let tab = model.get(loaded[kind]) ?? model.tabs.find((entry) => entry.kind === kind);
    if (!tab && ['chat', 'code', 'office'].includes(kind)) { if (kind === 'office') openOffice('sheet'); else openKind(kind); return true; } // these need a conversation or a document
    if (!tab && kind === 'design3d') tab = addTab('design3d', { designId: crypto.randomUUID() });
    if (!tab) tab = addTab(kind);
    return selectTab(tab.id);
  }
  function ensureBrowserTabForTurn(turnId) {
    if (!turnId) return model.get(loaded.browser) ?? model.tabs.find((entry) => entry.kind === 'browser') ?? null;
    const ownerTab = ownerTabForTurn(turnId);
    if (!ownerTab) {
      // A chat that is not open in a tab (it works in the background) has its own browser session: never the one on screen.
      const owner = typeof turns !== 'undefined' ? turns.get(turnId)?.owner : null;
      if (owner) {
        const convId = (owner.id ??= crypto.randomUUID());
        return model.tabs.find((entry) => entry.kind === 'browser' && entry.ownerConvId === convId) ?? { id: 'chat-' + convId, kind: 'browser', virtual: true };
      }
      return model.get(loaded.browser) ?? model.tabs.find((entry) => entry.kind === 'browser') ?? null;
    }
    const convId = ownerTab.conv?.id;
    let tab = model.membersOf(ownerTab).find((entry) => entry.kind === 'browser')
      ?? (convId ? model.tabs.find((entry) => entry.kind === 'browser' && entry.ownerConvId === convId) : null);
    if (!tab) {
      tab = addTab('browser', { session: { tabs: [], active: 0 }, ...(convId ? { ownerConvId: convId } : {}) });
    }
    return tab;
  }
  // A conversation has one whiteboard, the same for the user and the AI: the conversation keeps its id, and the board tab
  // beside it shows that board. A board the user already put beside the chat (with drawings on it) becomes the chat's board.
  function chatBoardTab(main) {
    const conv = main?.conv;
    if (!conv) return null;
    conv.id ??= crypto.randomUUID();
    const tab = model.membersOf(main).find((entry) => entry.kind === 'whiteboard' && (!entry.ownerConvId || entry.ownerConvId === conv.id))
      ?? model.tabs.find((entry) => entry.kind === 'whiteboard' && entry.ownerConvId === conv.id)
      ?? addTab('whiteboard', { ownerConvId: conv.id });
    tab.ownerConvId = conv.id;
    // An incognito chat's board is only in memory: its tab has no board of its own and follows the open conversation.
    let board;
    if (!conv.incognito) {
      const drawn = (id) => { try { return JSON.parse(localStorage.getItem('relay-whiteboard:' + id) ?? 'null')?.objects?.length ?? 0; } catch { return 0; } };
      if (!conv.boardId || (tab.boardId && tab.boardId !== conv.boardId && (drawn(tab.boardId) || !drawn(conv.boardId)))) {
        conv.boardId = tab.boardId || crypto.randomUUID();
        if (typeof saveConversations === 'function') saveConversations();
      }
      board = conv.boardId;
    }
    if (tab.boardId !== board) {
      tab.boardId = board;
      if (loaded.whiteboard === tab.id) loaded.whiteboard = null;
    }
    return tab;
  }
  // Puts the board beside its conversation (instead of another side view), without detaching the previous panel.
  function pairBoard(main, tab, { activate = true } = {}) {
    if (main?.conv) recordChatTool(main.conv, { key: 'whiteboard', kind: 'whiteboard', name: 'Whiteboard' });
    if (model.membersOf(main).includes(tab)) return true;
    const existingPanel = model.membersOf(main).find((entry) => !model.isMain(entry));
    if (existingPanel) parkChatPanel(main, existingPanel);
    model.detach(tab);
    return model.merge(tab.id, main.id, { activate }).ok;
  }
  // The AI uses the whiteboard: the board of its chat opens beside that chat.
  async function prepareBoard(turnId) {
    const main = (turnId ? ownerTabForTurn(turnId) : null) ?? model.layout().main;
    const tab = chatBoardTab(main);
    if (!tab) return null;
    if (isTurnOnScreen(turnId)) {
      if (!pairBoard(main, tab)) return { error: 'The whiteboard could not be opened.' };
      if (collapsedPane === tab.id) collapsedPane = null;
      apply();
      bindInstance(tab);
      render();
      await binding;
      // The panel slides in; the canvas has its size once that is done.
      await new Promise((resolve) => setTimeout(resolve, 350));
    } else {
      // The user is somewhere else: the board is worked on behind the scenes, unless another board is on screen right now.
      if (!home && shownMembers().some((entry) => entry.kind === 'whiteboard' && entry !== tab)) return { error: 'The user is looking at another whiteboard. This chat\'s board can be used once they come back to the chat.' };
      if (!model.membersOf(main).some((entry) => !model.isMain(entry))) pairBoard(main, tab, { activate: false });
      bindInstance(tab);
      await binding;
      render();
    }
    return { ready: true };
  }
  async function prepareKind(kind, turnId) {
    if (!['browser', 'whiteboard'].includes(kind)) return { error: 'Unknown background panel.' };
    if (kind === 'whiteboard') {
      const prepared = await prepareBoard(turnId);
      if (prepared) return prepared;
    }
    if (kind === 'browser' && turnId) {
      const ownerTab = ownerTabForTurn(turnId);
      const tab = ensureBrowserTabForTurn(turnId);
      if (tab) {
        const onScreen = isTurnOnScreen(turnId);
        if (ownerTab && !model.membersOf(ownerTab).includes(tab)) {
          const existingPanel = model.membersOf(ownerTab).find((entry) => !model.isMain(entry));
          if (!existingPanel) {
            model.detach(tab);
            model.merge(tab.id, ownerTab.id, { activate: onScreen });
          }
          render();
        }
        if (onScreen && shownMembers().includes(tab)) {
          bindInstance(tab);
          await binding;
        }
        return { ready: true, sessionId: tab.id };
      }
    }
    if (panelOpen[kind]()) return { ready: true, ...(kind === 'browser' && loaded.browser ? { sessionId: loaded.browser } : {}) };
    const tab = model.get(loaded[kind]) ?? model.tabs.find((entry) => entry.kind === kind);
    if (tab) { bindInstance(tab); await binding; }
    return { ready: Boolean(tab), ...(kind === 'browser' && tab ? { sessionId: tab.id } : {}) };
  }
  window.relayMenu = { open: openMenu };
  function hasEditorChatSplit() {
    const shown = shownMembers();
    return !home && shown.some(model.isMain) && shown.some(tab => tab.kind === 'editor');
  }
  // Home is on screen, or another view than the browser stands beside the chat.
  // The AI uses the browser: each chat gets its own isolated Browser tab paired beside it (without hijacking another chat!).
  async function revealBrowser(turnId) {
    const ownerTab = turnId ? ownerTabForTurn(turnId) : null;
    if (ownerTab?.conv) recordChatTool(ownerTab.conv, { key: 'browser', kind: 'browser', name: 'Browser' });
    const tab = ensureBrowserTabForTurn(turnId);
    if (!tab) return { open: false };
    if (tab.virtual) return { open: false, sessionId: tab.id };
    const onScreen = isTurnOnScreen(turnId);
    if (ownerTab && !model.membersOf(ownerTab).includes(tab)) {
      const existingPanel = model.membersOf(ownerTab).find((entry) => !model.isMain(entry));
      if (existingPanel) parkChatPanel(ownerTab, existingPanel);
      model.detach(tab);
      model.merge(tab.id, ownerTab.id, { activate: onScreen });
    }
    if (!onScreen) {
      render();
      return { open: false, sessionId: tab.id };
    }
    if (panelOpen.browser() && shownMembers().includes(tab) && loaded.browser === tab.id && collapsedPane !== tab.id) {
      return { open: true, sessionId: tab.id };
    }
    if (collapsedPane === tab.id) collapsedPane = null;
    bindInstance(tab);
    apply();
    render();
    await new Promise((resolve) => setTimeout(resolve, 120));
    await binding;
    return { open: panelOpen.browser(), sessionId: tab.id };
  }
  // Quick titlebar icons for Browser and Whiteboard (beside the current chat, or toggle off if already open beside it).
  function toggleBarPanel(kind) {
    setHome(false);
    const { main, panel } = model.layout();
    if (panel?.kind === kind) {
      if (collapsedPane === panel.id) { collapsedPane = null; apply(); render(); }
      else closeTab(panel.id);
      return;
    }
    if (main) {
      const convId = main.conv?.id;
      let tab = kind === 'whiteboard' ? chatBoardTab(main)
        : (convId ? model.tabs.find((entry) => entry.kind === 'browser' && entry.ownerConvId === convId) : null);
      tab ??= addTab(kind, { session: kind === 'browser' && convId ? takeChatBrowser(convId) : { tabs: [], active: 0 }, ...(convId ? { ownerConvId: convId } : {}) });
      if (panel && panel !== tab) parkChatPanel(main, panel);
      if (main.conv && isPanelTabUsed(tab)) recordChatTool(main.conv, toolEntryFromTab(tab));
      model.detach(tab);
      if (!model.merge(tab.id, main.id).ok) model.setActive(tab.id);
      collapsedPane = null;
      apply();
      render();
      return;
    }
    openKind(kind);
  }
  // Shows the browser beside the open chat (never closes it) and waits until its pages are in place.
  async function showBrowserBesideChat() {
    const { panel } = model.layout();
    if (panel?.kind === 'browser') { if (collapsedPane === panel.id) { collapsedPane = null; apply(); render(); } } else toggleBarPanel('browser');
    await new Promise((resolve) => setTimeout(resolve, 150));
    await binding;
    return model.layout().panel?.kind === 'browser';
  }
  const sideTaken = () => home || shownMembers().some((tab) => !model.isMain(tab) && tab.kind !== 'browser');
  async function revealEditor(turnId) {
    if (panelOpen.editor()) return true;
    if (home || (turnId && activeTurn?.id !== turnId)) return false;
    if (shownMembers().some((tab) => !model.isMain(tab) && tab.kind !== 'editor')) return false;
    const result = await showKind('editor');
    return Boolean(result && !result.error);
  }
  async function revealOffice(docId, turnId) {
    if (turnId && !isTurnOnScreen(turnId)) return false;
    const tab = officeTab(docId);
    if (!tab) return false;
    if (!home && shownMembers().includes(tab) && window.relayOffice?.active?.() && window.relayOffice.current()?.id === docId) return true;
    const result = await selectTab(tab.id);
    return Boolean(result && !result.error);
  }
  async function openOfficeBesideCurrent({ id, kind = 'doc', title, path } = {}) {
    setHome(false);
    const wantedPath = path ? normOfficePath(path) : '';
    let tab = (id ? officeTab(id) : null)
      ?? (wantedPath ? model.tabs.find((entry) => entry.kind === 'office' && entry.path && normOfficePath(entry.path) === wantedPath) : null);
    if (!tab) {
      tab = openOffice(kind, { ...(id ? { docId: id } : {}), ...(title ? { name: title } : {}), ...(path ? { path } : {}), besideChat: true });
      return Boolean(tab);
    }
    const { main, panel } = model.layout();
    if (main && panel !== tab) {
      if (panel) parkChatPanel(main, panel);
      if (main.conv && isPanelTabUsed(tab)) recordChatTool(main.conv, toolEntryFromTab(tab));
      model.detach(tab);
      if (!model.merge(tab.id, main.id).ok) model.setActive(tab.id);
      apply();
      render();
    } else {
      activate(tab.id);
    }
    return true;
  }
  // The office panel tells the tab what happened to its document.
  const officeTab = (docId) => model.tabs.find((tab) => tab.kind === 'office' && tab.docId === docId);
  function documentSaved(docId, { path, name }) {
    const tab = officeTab(docId);
    if (tab) { tab.path = path; tab.name = name; }
    const docKind = tab?.docKind || 'doc';
    const owner = model.tabs.find((entry) => model.isMain(entry) && entry.conv?.usedTools?.some((tool) => tool.docId === docId));
    if (owner?.conv) recordChatTool(owner.conv, { key: 'office:' + docKind, kind: 'office', docKind, docId, path, name });
    render();
  }
  function documentRenamed(docId, title) {
    const tab = officeTab(docId);
    if (tab) tab.name = title;
    const docKind = tab?.docKind || 'doc';
    const owner = model.tabs.find((entry) => model.isMain(entry) && entry.conv?.usedTools?.some((tool) => tool.docId === docId));
    if (owner?.conv) recordChatTool(owner.conv, { key: 'office:' + docKind, kind: 'office', docKind, docId, name: title });
    render();
  }
  window.relayTabs = { showBrowserBesideChat, revealBrowser, revealEditor, revealOffice, revealDesign3d, openOffice, openOfficeFile, openOfficeBesideCurrent, openDesign3d, toggleAttach, isTurnOnScreen, officeTabForTurn, design3dTabForTurn, documentSaved, documentRenamed, hasEditorChatSplit, show: showKind, prepare: prepareKind, withEditorChat, openBrowser, describe, select: selectTab, home: setHome, model, open: openKind, activate, close: closeTab, reconcile, render, current: () => model.active() };
})();

