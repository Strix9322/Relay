// Answers the AI's requests to open or close one of Relay's panels by pressing the same buttons the user would.
(() => {
  const api = window.relayUi;
  if (!api) return;
  const byId = (id) => document.getElementById(id);
  const pressed = (id, attribute) => byId(id)?.getAttribute(attribute) === 'true';
  const panels = {
    terminal: { button: 'toggle-terminal', isOpen: () => pressed('toggle-terminal', 'aria-expanded') },
    browser: { button: 'toggle-browser', isOpen: () => pressed('toggle-browser', 'aria-expanded') },
    vm: { button: 'toggle-vm', isOpen: () => pressed('toggle-vm', 'aria-expanded') },
    whiteboard: { button: 'whiteboard-mode', isOpen: () => Boolean(window.relayBoard?.active()), close: 'board-close' },
    editor: { button: 'toggle-editor', isOpen: () => !byId('files-dialog').hidden },
    design3d: { button: 'toggle-design3d', isOpen: () => pressed('toggle-design3d', 'aria-expanded') },
  };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // True when the chat that asks is not the one on screen: the user's view is then left as it is.
  const away = (turnId) => Boolean(turnId && window.relayTabs?.isTurnOnScreen && !window.relayTabs.isTurnOnScreen(turnId));
  // One spreadsheet request at a time: they share which chat is asking.
  let officeQueue = Promise.resolve();

  api.onRequest(async (id, { panel, action, turnId, tabs, office, design3d }) => {
    // The open tabs: listed for the AI, or one of them brought on screen.
    if (office) {
      if (!window.relayOfficeApi) return api.respond(id, { error: 'Spreadsheets are not available.' });
      const done = officeQueue.then(() => window.relayOfficeApi.run(office));
      officeQueue = done.catch(() => {});
      return api.respond(id, await done);
    }
    if (design3d) {
      if (!window.relayDesign3d?.runTool) return api.respond(id, { error: '3D Design Studio is not available.' });
      return api.respond(id, await window.relayDesign3d.runTool(design3d));
    }
    if (tabs) {
      if (!window.relayTabs) return api.respond(id, { error: 'Tabs are not available.' });
      if (tabs.action === 'select') {
        if (away(turnId)) return api.respond(id, { error: 'The user is in another tab, so the view was not switched. Carry on without it.' });
        return api.respond(id, await window.relayTabs.select(tabs.tab).catch((error) => ({ error: String(error?.message ?? error) })));
      }
      if (tabs.action === 'reveal') return api.respond(id, await window.relayTabs.revealBrowser(turnId).catch((error) => ({ error: String(error?.message ?? error) })));
      if (tabs.action === 'prepare') {
        try {
          const prepared = await window.relayTabs.prepare(tabs.kind, turnId);
          if (tabs.kind === 'whiteboard' && turnId && !prepared?.error) window.relayBoard?.retarget(turnId);
          return api.respond(id, prepared);
        } catch (error) { return api.respond(id, { error: error.message }); }
      }
      return api.respond(id, window.relayTabs.describe());
    }
    const entry = panels[panel];
    const button = entry && byId(entry.button);
    if (!entry || !button) return api.respond(id, { error: 'There is no such panel.' });
    // The browser, whiteboard and VM buttons live in a hidden strip (the tabs drive them), so "not shown" says nothing about them.
    const inHandles = Boolean(button.closest('#tab-handles'));
    if (!inHandles && (button.hidden || button.offsetParent === null && !button.getClientRects().length)) return api.respond(id, { error: 'The ' + panel + ' panel is not available in this mode.' });
    const want = action === 'open';
    // Asked from a chat in the background (a board is prepared behind the scenes below, a browser beside its own chat).
    if (away(turnId) && !(panel === 'whiteboard' && want)) {
      if (panel === 'browser' && want) await window.relayTabs.revealBrowser(turnId).catch(() => {});
      return api.respond(id, { panel, open: false, changed: false, deferred: true, note: 'The user is in another tab, so their view was left as it is. Carry on; do not ask them to switch.' });
    }
    // "Open the whiteboard" means the board of the chat that asks.
    if (panel === 'whiteboard' && want && turnId && window.relayTabs?.prepare) {
      const was = entry.isOpen();
      const prepared = await window.relayTabs.prepare('whiteboard', turnId).catch((error) => ({ error: error.message }));
      if (prepared?.error) return api.respond(id, prepared);
      window.relayBoard?.retarget(turnId);
      return api.respond(id, { panel, open: entry.isOpen(), changed: was !== entry.isOpen() });
    }
    const before = entry.isOpen();
    if (want && inHandles && window.relayTabs?.show) {
      // The tab of that kind that is open (even when it is not on screen) comes on screen beside the conversation; with none open, a new one.
      const shown = await window.relayTabs.show(panel);
      if (shown?.error) return api.respond(id, shown);
      for (let tries = 0; tries < 12 && entry.isOpen() !== want; tries++) await wait(120);
    } else if (before !== want) {
      (want ? button : byId(entry.close) ?? button).click();
      for (let tries = 0; tries < 12 && entry.isOpen() !== want; tries++) await wait(120);
      await wait(250);
    }
    // A whiteboard that was opened in the middle of a request still has to be readable and drawable by that request.
    if (panel === 'whiteboard' && want && turnId && entry.isOpen() && !window.relayBoard?.hasTurn?.(turnId)) window.relayBoard?.beginTurn(turnId);
    const open = entry.isOpen();
    const layout = !open ? 'hidden' : window.relayTabs?.hasEditorChatSplit?.() ? 'beside-chat' : 'standalone';
    api.respond(id, { panel, open, changed: before !== open, ...(panel === 'editor' && { layout }) });
  });
})();
