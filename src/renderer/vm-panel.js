// The VM panel: a Linux virtual machine next to the chat. A console (what the AI runs shows up here too), the machine's
// screen, its files and the connection settings. Shares the right-hand place with the browser and the whiteboard.
(() => {
  const byId = (id) => document.getElementById(id);
  const vmApi = window.relayVm;
  const panel = byId('vm-panel');
  const toggle = byId('toggle-vm');
  if (!panel || !toggle || !vmApi) return;
  const workspace = document.querySelector('.workspace');
  const browserPanel = byId('browser-panel');
  const select = byId('vm-select');
  const stateLabel = byId('vm-state');
  const power = byId('vm-power');
  const notice = byId('vm-notice');
  const log = byId('vm-log');
  const commandInput = byId('vm-command');
  const settingsForm = byId('vm-settings');
  const tabs = [...panel.querySelectorAll('[role="tab"]')];
  const panes = { console: byId('vm-console'), screen: byId('vm-screen'), files: byId('vm-files') };
  const state = { status: null, tab: 'screen', cwd: '~', history: [], historyIndex: -1, screenBusy: false };
  let pollTimer = 0;
  let closing = false;
  const active = () => !panel.hidden && !closing;
  const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  // The message has an X to dismiss it.
  const showNotice = (text, kind = 'info') => {
    notice.replaceChildren();
    if (text) {
      const message = document.createElement('span');
      message.textContent = text;
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'vm-notice-close';
      close.title = close.ariaLabel = 'Dismiss';
      close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
      close.addEventListener('click', () => showNotice(''));
      notice.append(message, close);
    }
    notice.dataset.kind = kind;
    notice.hidden = !text;
  };
  const guarded = (work) => async (...args) => { try { return await work(...args); } catch (error) { showNotice(errorText(error), 'error'); } };

  // ----- Status -----
  const labels = { running: 'running', poweroff: 'off', saved: 'saved', paused: 'paused', starting: 'starting…', stopping: 'stopping…', aborted: 'stopped abnormally', 'aborted-saved': 'stopped abnormally, state kept', none: 'no machine', missing: 'not found', unavailable: 'VirtualBox missing' };
  function render(status) {
    state.status = status;
    const names = status.vms ?? [];
    select.replaceChildren(new Option(names.length ? 'Choose a machine' : 'No machines found', ''), ...names.map((name) => new Option(name, name)));
    select.value = names.includes(status.config?.name) ? status.config.name : '';
    const current = status.state ?? 'none';
    stateLabel.textContent = labels[current] ?? current;
    stateLabel.title = stateLabel.textContent;
    stateLabel.dataset.state = ['running', 'starting', 'stopping'].includes(current) ? current : /^aborted/.test(current) ? 'error' : 'off';
    const running = current === 'running';
    const busy = /ing$/.test(current) && !running;
    power.firstElementChild.className = running ? 'ph-fill ph-stop' : busy ? 'ph ph-circle-notch' : 'ph-fill ph-play';
    power.classList.toggle('busy', busy);
    power.disabled = !status.config?.name || !['running', 'poweroff', 'saved', 'aborted', 'aborted-saved'].includes(current);
    power.title = running ? 'Shut down (hold Shift to switch off at once)' : 'Start the machine';
    power.setAttribute('aria-label', running ? 'Shut down the machine' : 'Start the machine');
    commandInput.disabled = !running || !status.configured;
    commandInput.placeholder = !status.installed ? 'VirtualBox is not installed' : !status.config?.name ? 'Choose a machine above' : !status.configured ? 'Enter the guest user name and password in settings' : running ? 'Type a command and press Enter' : 'Start the machine first';
    if (!status.installed) showNotice('VirtualBox was not found on this computer. Install it to use a virtual machine.', 'error');
    else if (status.config?.name && !status.configured && state.tab !== 'screen') { showNotice('Open the settings (gear) and enter the user name and password of the guest system. They are kept encrypted.', 'info'); }
    else if (notice.dataset.kind !== 'error') showNotice('');
    if (document.activeElement !== byId('vm-user')) byId('vm-user').value = status.config?.user ?? '';
    byId('vm-password').placeholder = status.config?.hasPassword ? 'saved (type to change)' : 'password';
    byId('vm-start-mode').value = status.config?.startMode ?? 'headless';
    byId('vm-allow-download').checked = Boolean(status.config?.allowDownload);
    byId('vm-save-on-exit').checked = status.config?.saveOnExit !== false;
    syncTabs();
  }
  const refresh = guarded(async () => { render(await vmApi.status()); });
  function startPolling() { clearInterval(pollTimer); void refresh(); pollTimer = setInterval(() => { if (active()) void refresh(); }, 3000); }

  select.addEventListener('change', guarded(async () => { await vmApi.config({ name: select.value }); await refresh(); }));
  power.addEventListener('click', guarded(async (event) => {
    power.disabled = true;
    let started = null;
    if (state.status?.state === 'running') { const stopped = await vmApi.stop(event.shiftKey); if (stopped?.forced) window.showToast?.('The system did not shut down by itself, so the machine was switched off.', { key: 'vm-state', kind: 'info', duration: 6000 }); } else { started = await vmApi.start(); state.tab = 'screen'; }
    if (started?.discardedState) window.showToast?.('The saved state of the machine was damaged, so it started from scratch.', { key: 'vm-state', kind: 'info', duration: 8000 });
    showNotice('');
    await refresh();
    setTimeout(() => { if (active()) void refresh(); }, 2500);
  }));
  byId('vm-settings-toggle').addEventListener('click', () => { settingsForm.hidden = !settingsForm.hidden; });
  settingsForm.addEventListener('submit', guarded(async (event) => {
    event.preventDefault();
    const password = byId('vm-password').value;
    const user = byId('vm-user').value.trim();
    await vmApi.config({ user, ...(password && { password }), startMode: byId('vm-start-mode').value,
      allowDownload: byId('vm-allow-download').checked, saveOnExit: byId('vm-save-on-exit').checked });
    byId('vm-password').value = '';
    settingsForm.hidden = true;
    showNotice('');
    await refresh();
    if (!state.status?.configured) { showNotice('Enter both the user name and the password.', 'error'); return; }
    if (state.status.state !== 'running') { showNotice('Saved. Start the machine to use the console and the files.', 'info'); return; }
    showNotice('Checking the login…');
    try {
      await vmApi.ready();
      showNotice('Logged in to the machine as ' + user + '.');
      setTimeout(() => { if (notice.textContent.startsWith('Logged in')) showNotice(''); }, 4000);
    } catch (error) { showNotice(errorText(error), 'error'); }
  }));

  // ----- Tabs -----
  function syncTabs() {
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.tab === state.tab));
    for (const [name, pane] of Object.entries(panes)) pane.hidden = name !== state.tab;
    void updateScreen();
  }
  for (const tab of tabs) tab.addEventListener('click', () => {
    state.tab = tab.dataset.tab;
    syncTabs();
    if (state.tab === 'files') void loadFiles(state.cwd);
    if (state.tab === 'console') commandInput.focus();
  });

  // ----- Console -----
  const blocks = new Map();
  const stick = () => { log.scrollTop = log.scrollHeight; };
  function line(text, className) {
    const node = document.createElement('div');
    node.className = 'vm-line ' + (className ?? '');
    node.textContent = text;
    log.append(node);
    while (log.children.length > 400) log.firstElementChild.remove();
    stick();
    return node;
  }
  vmApi.onEvent((event) => {
    if (event.kind === 'note') { line(event.text, 'vm-note'); return; }
    if (event.kind === 'start') {
      const block = document.createElement('div');
      block.className = 'vm-block';
      block.dataset.source = event.source;
      const head = document.createElement('div');
      head.className = 'vm-cmd';
      const who = document.createElement('span');
      who.className = 'vm-who';
      who.textContent = event.source === 'ai' ? 'AI' : 'you';
      const text = document.createElement('code');
      text.textContent = event.command;
      const badge = document.createElement('span');
      badge.className = 'vm-exit';
      badge.textContent = 'running…';
      head.append(who, text, badge);
      const output = document.createElement('pre');
      output.className = 'vm-output';
      block.append(head, output);
      log.append(block);
      blocks.set(event.id, { output, badge });
      while (log.children.length > 400) log.firstElementChild.remove();
      stick();
    } else if (event.kind === 'chunk') {
      const entry = blocks.get(event.id);
      if (entry) { entry.output.textContent += event.text; if (entry.output.textContent.length > 60000) entry.output.textContent = entry.output.textContent.slice(-40000); stick(); }
    } else if (event.kind === 'end') {
      const entry = blocks.get(event.id);
      if (entry) {
        entry.badge.textContent = event.error ? 'failed' : event.exit === null ? 'stopped' : 'exit ' + event.exit;
        entry.badge.dataset.ok = String(event.exit === 0);
        if (event.error) entry.output.textContent = event.error;
        entry.output.hidden = !entry.output.textContent.trim();
        blocks.delete(event.id);
      }
      stick();
    }
  });
  byId('vm-command-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const command = commandInput.value.trim();
    if (!command) return;
    commandInput.value = '';
    state.history.push(command);
    state.historyIndex = state.history.length;
    if (command === 'clear') { log.replaceChildren(); return; }
    try { await vmApi.run(command); } catch (error) { line(errorText(error), 'vm-error'); }
  });
  commandInput.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    state.historyIndex = Math.min(Math.max(state.historyIndex + (event.key === 'ArrowUp' ? -1 : 1), 0), state.history.length);
    commandInput.value = state.history[state.historyIndex] ?? '';
  });

  // ----- Screen: the machine in the tab, used with the mouse and the keyboard -----
  const stage = byId('vm-stage');
  const canvas = byId('vm-canvas');
  const stageMessage = byId('vm-stage-message');
  const drawing = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const frame = { w: 0, h: 0 };
  let latest = null;
  let decoding = false;
  let firstFrame = true;
  const pressed = new Set();
  let screenOn = false;
  let interactive = false;
  let stageNote = '';
  let resizeTimer = 0;
  const showStageMessage = (text) => { stageMessage.textContent = text; stageMessage.hidden = !text; };
  // Frames arrive as JPEG bytes and are decoded off the main thread; only the newest one is ever drawn.
  function drawFrame(message) {
    if (message.off) { showStageMessage('The machine is off. Press Start.'); return; }
    showStageMessage(interactive ? '' : stageNote);
    latest = message;
    if (!decoding) void decodeLatest();
  }
  async function decodeLatest() {
    decoding = true;
    while (latest) {
      const message = latest;
      latest = null;
      try {
        const bitmap = await createImageBitmap(new Blob([message.bytes], { type: message.mime }));
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas.width = bitmap.width; canvas.height = bitmap.height; }
        frame.w = bitmap.width;
        frame.h = bitmap.height;
        drawing.drawImage(bitmap, 0, 0);
        bitmap.close();
        if (firstFrame) { firstFrame = false; sendResize(); }
      } catch { /* a damaged frame is skipped */ }
    }
    decoding = false;
  }
  vmApi.onFrame((message) => { if (screenOn) drawFrame(message); });

  // The picture is centred and scaled to fit, so a pointer position is mapped back to the machine's own pixels.
  function toGuest(event) {
    const rect = canvas.getBoundingClientRect();
    if (!frame.w || !rect.width || !rect.height) return null;
    const scale = Math.min(rect.width / frame.w, rect.height / frame.h);
    return { x: (event.clientX - rect.left - (rect.width - frame.w * scale) / 2) / scale, y: (event.clientY - rect.top - (rect.height - frame.h * scale) / 2) / scale };
  }
  const sendPointer = (event, dz = 0) => {
    const point = toGuest(event);
    if (point) vmApi.pointer({ x: point.x, y: point.y, dz, buttons: event.buttons });
  };
  let moveFrame = 0;
  let lastMove = null;
  stage.addEventListener('pointermove', (event) => {
    if (!interactive) return;
    lastMove = event;
    if (!moveFrame) moveFrame = requestAnimationFrame(() => { moveFrame = 0; if (lastMove) sendPointer(lastMove); });
  });
  stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.vm-stage-tools')) return;
    stage.focus();
    try { stage.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
    if (interactive) sendPointer(event);
    event.preventDefault();
  });
  stage.addEventListener('pointerup', (event) => {
    if (interactive) sendPointer(event);
    try { stage.releasePointerCapture(event.pointerId); } catch { /* not captured */ }
  });
  stage.addEventListener('contextmenu', (event) => event.preventDefault());
  stage.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (interactive) sendPointer(event, Math.sign(event.deltaY));
  }, { passive: false });
  // Every key goes to the machine while the screen has the focus; click anywhere else to leave it.
  stage.addEventListener('keydown', (event) => {
    if (!interactive || event.isComposing) return;
    event.preventDefault();
    // Ctrl+Shift+V types the text on this computer's clipboard into the machine.
    if (event.ctrlKey && event.shiftKey && event.code === 'KeyV') {
      void navigator.clipboard.readText().then((text) => text && vmApi.paste(text)).catch((error) => showNotice(errorText(error), 'error'));
      return;
    }
    pressed.add(event.code);
    vmApi.inputKey({ code: event.code, down: true });
  });
  stage.addEventListener('keyup', (event) => {
    if (!interactive) return;
    event.preventDefault();
    pressed.delete(event.code);
    vmApi.inputKey({ code: event.code, down: false });
  });
  const releaseKeys = () => { for (const code of pressed) vmApi.inputKey({ code, down: false }); pressed.clear(); };
  stage.addEventListener('blur', releaseKeys);
  byId('vm-cad').addEventListener('click', guarded(() => vmApi.combo('ctrl+alt+delete')));

  // The machine's display follows the size of the screen area in real pixels (it needs the guest additions), like a
  // resizable window: a wide panel gives a large display, and it never gets smaller than a usable minimum.
  function sendResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      // While the settings are open the screen area is smaller for a moment: the machine keeps its size.
      if (!screenOn || !interactive || !frame.w || !settingsForm.hidden) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 150) return;
      // The guest is never given more than about 1.4 million pixels: a bigger picture is slow to draw, encode and send,
      // and the panel scales it to fit anyway. Screen scaling is ignored for the same reason.
      let width = Math.floor(rect.width);
      let height = Math.floor(rect.height);
      const shrink = Math.min(1, Math.sqrt(1400000 / (width * height)));
      width = Math.max(1024, Math.floor(width * shrink / 2) * 2);
      height = Math.max(600, Math.floor(height * shrink / 2) * 2);
      if (Math.abs(width - frame.w) > 8 || Math.abs(height - frame.h) > 8) void vmApi.resize(width, height).catch(() => {});
    }, 450);
  }
  new ResizeObserver(sendResize).observe(stage);
  async function updateScreen() {
    const want = active() && state.tab === 'screen';
    if (want === screenOn) return;
    screenOn = want;
    applyWidth();
    if (!want) { releaseKeys(); void vmApi.screenStop().catch(() => {}); return; }
    firstFrame = true;
    try {
      const result = await vmApi.screenStart();
      interactive = result.interactive;
      stageNote = result.interactive ? '' : 'You can watch the screen here, but the mouse and keyboard need Windows with VirtualBox' + (result.error ? ' (' + result.error + ')' : '') + '.';
      showStageMessage(stageNote);
      sendResize();
    } catch (error) { showStageMessage(errorText(error)); }
  }
  byId('vm-expand').addEventListener('click', () => {
    const expanded = panel.toggleAttribute('data-expanded');
    const button = byId('vm-expand');
    button.setAttribute('aria-pressed', String(expanded));
    button.setAttribute('aria-label', expanded ? 'Restore the virtual machine panel' : 'Expand the virtual machine panel');
    button.querySelector('i').className = expanded ? 'ph ph-arrows-in-simple' : 'ph ph-arrows-out-simple';
  });

  // ----- Files -----
  const sizeText = (bytes) => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
  async function loadFiles(dir) {
    const list = byId('vm-file-list');
    try {
      if (state.status?.state !== 'running') { list.replaceChildren(Object.assign(document.createElement('li'), { className: 'vm-empty', textContent: 'Start the machine to see its files.' })); return; }
      const listing = await vmApi.list(dir);
      state.cwd = listing.path;
      byId('vm-path').value = listing.path;
      const rows = listing.entries.map((entry) => {
        const row = document.createElement('li');
        row.className = 'vm-file';
        row.dataset.type = entry.type;
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'vm-file-name';
        const icon = document.createElement('i');
        icon.className = 'ph ' + (entry.type === 'dir' ? 'ph-folder' : entry.type === 'link' ? 'ph-link' : 'ph-file');
        const name = document.createElement('span');
        name.textContent = entry.name;
        open.append(icon, name);
        const meta = document.createElement('small');
        meta.textContent = entry.type === 'dir' ? entry.modified : sizeText(entry.size) + ' · ' + entry.modified;
        row.append(open, meta);
        const fullPath = listing.path.replace(/\/$/, '') + '/' + entry.name;
        if (entry.type === 'dir' || entry.type === 'link') open.addEventListener('click', () => void loadFiles(fullPath));
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'icon-button';
        save.title = 'Save to this computer';
        save.setAttribute('aria-label', 'Save ' + entry.name + ' to this computer');
        save.innerHTML = '<i class="ph ph-download-simple" aria-hidden="true"></i>';
        save.addEventListener('click', guarded(async () => {
          const result = await vmApi.download(fullPath);
          if (!result.cancelled) showNotice('Saved ' + result.saved.join(', ') + ' to ' + result.to, 'info');
        }));
        row.append(save);
        return row;
      });
      list.replaceChildren(...rows);
      if (!rows.length) list.append(Object.assign(document.createElement('li'), { className: 'vm-empty', textContent: 'This folder is empty.' }));
    } catch (error) { showNotice(errorText(error), 'error'); }
  }
  byId('vm-path-form').addEventListener('submit', (event) => { event.preventDefault(); void loadFiles(byId('vm-path').value.trim() || '~'); });
  byId('vm-up').addEventListener('click', () => void loadFiles(state.cwd.replace(/\/[^/]*$/, '') || '/'));
  byId('vm-reload').addEventListener('click', () => void loadFiles(state.cwd));
  byId('vm-upload').addEventListener('click', guarded(async () => {
    const result = await vmApi.upload(state.cwd);
    if (result.cancelled) return;
    showNotice('Sent ' + result.uploaded.join(', ') + ' to ' + result.to, 'info');
    await loadFiles(state.cwd);
  }));

  // ----- Opening and closing, width -----
  const splitter = byId('vm-splitter');
  const sidebar = byId('sidebar');
  const terminal = byId('terminal-panel');
  const overlay = matchMedia('(max-width: 880px)');
  const chatMin = 400;
  const panelMin = 420;
  const widthKey = 'relay-vm-width';
  let preferredWidth = null;
  try { preferredWidth = Number(localStorage.getItem(widthKey)) || null; } catch { /* default width */ }

  function widthRange() {
    const total = workspace.clientWidth;
    if (overlay.matches) {
      const max = Math.max(0, total - 24);
      return { min: Math.min(panelMin, max), max, fallback: Math.min(680, max) };
    }
    const terminalWidth = terminal.parentElement === workspace ? terminal.offsetWidth : 0;
    const max = Math.max(panelMin, total - chatMin - sidebar.offsetWidth - terminalWidth);
    const fallback = state.tab === 'screen' ? max : window.relayPanelWidth?.get() ?? Math.round(total * 0.5);
    return { min: panelMin, max, fallback };
  }

  function applyWidth() {
    const { min, max, fallback } = widthRange();
    const width = Math.min(Math.max(preferredWidth ?? fallback, min), max);
    workspace.style.setProperty('--vm-width', width + 'px');
    splitter.setAttribute('aria-valuemin', String(min));
    splitter.setAttribute('aria-valuemax', String(max));
    splitter.setAttribute('aria-valuenow', String(width));
  }

  function resizePanel(value) {
    const { min, max } = widthRange();
    preferredWidth = Math.min(Math.max(Math.round(value), min), max);
    window.relayPanelWidth?.set(preferredWidth);
    applyWidth();
    try { localStorage.setItem(widthKey, String(preferredWidth)); } catch { /* not remembered */ }
  }

  const layoutObserver = new ResizeObserver(applyWidth);
  for (const element of [workspace, sidebar, terminal]) layoutObserver.observe(element);
  let drag;
  splitter.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || workspace.dataset.resizing) return;
    drag = { id: event.pointerId, x: event.clientX, width: panel.getBoundingClientRect().width };
    try { splitter.setPointerCapture(event.pointerId); } catch { /* window listeners still track the drag */ }
    splitter.dataset.dragging = '';
    workspace.dataset.resizing = 'x';
    event.preventDefault();
  });

  function endDrag(event) {
    if (!drag || (event.type !== 'blur' && event.pointerId !== drag.id)) return;
    if (event.type === 'pointerup') event.stopPropagation();
    drag = undefined;
    delete splitter.dataset.dragging;
    delete workspace.dataset.resizing;
  }

  window.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.id) return;
    if (!(event.buttons & 1)) { endDrag(event); return; }
    event.stopPropagation();
    resizePanel(drag.width + drag.x - event.clientX);
  }, true);
  for (const event of ['pointerup', 'pointercancel']) window.addEventListener(event, endDrag, true);
  window.addEventListener('blur', endDrag);
  splitter.addEventListener('lostpointercapture', endDrag);
  splitter.addEventListener('keydown', (event) => {
    const { min, max } = widthRange();
    const width = panel.getBoundingClientRect().width;
    if (event.key === 'ArrowLeft') resizePanel(width + 16);
    else if (event.key === 'ArrowRight') resizePanel(width - 16);
    else if (event.key === 'Home') resizePanel(min);
    else if (event.key === 'End') resizePanel(max);
    else return;
    event.preventDefault();
  });

  function setVm(on) {
    if (on === active()) return;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.setAttribute('aria-expanded', String(on));
    if (on) {
      let swap = false;
      if (!window.relayKeepPanels) {
        if (!browserPanel.hidden && typeof window.hideBrowserNow === 'function') { window.hideBrowserNow(); swap = true; }
        if (document.body.dataset.board === 'on' && typeof window.hideBoardNow === 'function') { window.hideBoardNow(); swap = true; }
        if (window.hideOfficeNow?.()) swap = true;
      }
      if (window.hideViewerNow?.()) swap = true;
      closing = false;
      applyWidth();
      void window.slidePanel(panel, true, { fade: swap, after: () => { startPolling(); void updateScreen(); if (!commandInput.disabled && state.tab === 'console') commandInput.focus(); } });
      document.body.dataset.vm = 'on';
    } else {
      closing = true;
      clearInterval(pollTimer);
      document.body.dataset.vm = 'off';
      void window.slidePanel(panel, false).then(() => { closing = false; });
      void updateScreen();
    }
  }
  // The browser and the whiteboard call this when they take the place: no slide, the panel is gone at once.
  window.hideVmNow = () => {
    if (!active()) return false;
    panel._slide?.cancel();
    panel.classList.remove('sliding');
    panel.style.removeProperty('--slide-w');
    closing = false;
    panel.hidden = true;
    clearInterval(pollTimer);
    document.body.dataset.vm = 'off';
    toggle.setAttribute('aria-pressed', 'false');
    toggle.setAttribute('aria-expanded', 'false');
    void updateScreen();
    return true;
  };
  toggle.addEventListener('click', () => setVm(!active()));
  byId('vm-close').addEventListener('click', () => setVm(false));
  syncTabs();
})();
