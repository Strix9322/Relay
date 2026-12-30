// The first-run screen: a welcome and a list of steps that tick themselves. Reopened from Settings → General.
(() => {
  const api = window.relaySetup;
  if (!api) return;
  const doneKey = 'relay.setup.v1';
  const providers = [['claude', 'Uses your Claude account'], ['codex', 'Uses your ChatGPT account'], ['xai', 'Uses your xAI account'], ['antigravity', 'Uses your Google account'], ['local', 'Local models, no account']];
  const extras = [['git', 'Version control for your projects', 'git-branch'], ['python', 'Run Python from the editor', 'file-py'], ['virtualbox', 'A Linux computer inside Relay. Windows will ask for permission', 'desktop-tower']];
  const themes = [['relay', 'Relay', '#000', '#aaff00'], ['graphite', 'Graphite', '#1e1e21', '#6f93e8'], ['violet', 'Violet', '#000', '#a855f7'], ['carbon', 'Carbon', '#0b0b0b', '#4c8dff'], ['slate', 'Slate', '#181818', '#ececec'], ['whiteout', 'Whiteout', '#ffffff', '#1d5fd6'], ['dune', 'Dune', '#f4e8d0', '#a64b17'], ['mocha', 'Catppuccin Mocha', '#1e1e2e', '#cba6f7'], ['latte', 'Catppuccin Latte', '#eff1f5', '#8839ef'], ['tokyo', 'Tokyo Night', '#1a1b26', '#7aa2f7'], ['rosepine', 'Rosé Pine', '#191724', '#ebbcba'], ['nord', 'Nord', '#2e3440', '#88c0d0'], ['gruvbox', 'Gruvbox', '#282828', '#fabd2f'], ['everforest', 'Everforest', '#2d353b', '#a7c080'], ['dracula', 'Dracula', '#282a36', '#ff79c6'], ['terracotta', 'Terracotta', '#191919', '#d97757'], ['terracotta-white', 'Terracotta White', '#191919', '#f2f2f2']];
  const noAccount = (id) => ['local', 'git', 'python', 'virtualbox'].includes(id);
  const dialog = document.createElement('dialog');
  dialog.id = 'setup-view';
  dialog.setAttribute('aria-label', 'Set up Relay');
  document.body.append(dialog);

  let status = { programs: {}, states: {}, winget: true };
  let checking = false;
  let apiList = [];
  let view = 'hello';
  let open = 0;
  let shown = -1;
  let seenExtras = false;
  let keyForm = false;
  const nameField = document.getElementById('display-name');
  const themeField = document.getElementById('app-theme');
  const rootLabel = document.getElementById('workspace-root');

  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const button = (text, run, primary) => { const node = make('button', 'action-button' + (primary ? ' primary' : ''), text); node.type = 'button'; node.addEventListener('click', run); return node; };
  const glyph = (name) => { const node = make('i', 'ph ph-' + name); node.setAttribute('aria-hidden', 'true'); return node; };
  const program = (id) => status.programs[id] ?? { installed: false, ready: false };
  const keys = () => apiList.filter((item) => item.configured);
  const readyCount = () => providers.filter(([id]) => program(id).ready).length + keys().length;
  const complain = (error) => window.showToast?.(aiError(error), { key: 'setup', kind: 'error' });
  const act = (action, id) => void api.action(action, id).catch(complain);

  async function refresh(force) {
    checking = true;
    if (dialog.open) draw();
    try { [status, apiList] = await Promise.all([api.status(force), window.relayProviders.status().catch(() => [])]); } catch (error) { complain(error); }
    checking = false;
    if (dialog.open) draw();
  }

  // ----- Rows (the buttons are also used in Settings → Providers) -----
  // A sign-in that ends with a code from the browser: a field for it, kept while the screen redraws.
  const typed = {};
  function codeForm(id) {
    const field = make('input', 'resource-input setup-code');
    field.type = 'text';
    field.placeholder = 'Code from the browser';
    field.setAttribute('aria-label', 'Sign-in code from the browser');
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.value = typed[id] ?? '';
    field.addEventListener('input', () => { typed[id] = field.value; });
    const send = () => {
      const code = field.value.trim();
      if (!code) return field.focus();
      delete typed[id];
      void api.action('code', id, code).catch(complain);
    };
    field.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); send(); } });
    const box = make('span', 'setup-code-form');
    box.append(field, button('Confirm', send, true), button('Cancel', () => act('cancel', id)));
    return box;
  }
  function controls(id) {
    const state = status.states[id];
    if (state?.needsCode) return codeForm(id);
    if (['waiting', 'installing', 'signing'].includes(state?.state)) return button('Cancel', () => act('cancel', id));
    const item = program(id);
    if (item.ready) { const ok = make('span', 'setup-ok', 'Ready'); ok.prepend(glyph('check')); return ok; }
    if (item.installed) return button(state?.state === 'error' ? 'Try again' : 'Sign in', () => act('login', id), true);
    if (!status.winget) return button('Download page', () => act('page', id));
    return button(state?.state === 'error' ? 'Try again' : 'Install', () => act('install', id));
  }
  function detail(id, blurb) {
    const state = status.states[id];
    const item = program(id);
    if (state?.state === 'waiting') return 'Waiting…';
    if (state?.state === 'installing') return 'Installing…' + (state.progress === null ? '' : ' ' + state.progress + '%');
    if (state?.needsCode) return 'Sign in in the browser, then paste the code it shows';
    if (state?.state === 'signing') return 'Waiting for the sign-in in your browser…';
    if (state?.state === 'error') return state.error;
    if (item.ready) return noAccount(id) ? 'Installed' : 'Signed in';
    if (item.installed) return 'Installed, not signed in';
    return checking && !status.programs[id] ? 'Checking…' : blurb;
  }
  function row(id, blurb, iconName) {
    const node = make('div', 'setup-row');
    const mark = make('span', 'setup-mark');
    mark.append(iconName ? glyph(iconName) : providerMark(id, 20));
    const text = make('div', 'setup-text');
    const name = status.programs[id]?.name ?? providerInfo[id]?.short ?? id;
    const line = make('small', '', detail(id, blurb));
    const state = status.states[id];
    if (state?.state === 'error') line.dataset.error = '';
    text.append(make('span', '', name), line);
    if (state?.state === 'installing') {
      const bar = make('div', 'setup-bar');
      const fill = make('i');
      if (state.progress === null) bar.dataset.unknown = ''; else fill.style.width = state.progress + '%';
      bar.append(fill);
      text.append(bar);
    }
    node.append(mark, text);
    if (status.programs[id]) {
      const control = controls(id);
      control.dataset.focus = id;
      if (control.tagName === 'BUTTON') control.setAttribute('aria-label', control.textContent + ' ' + name);
      node.append(control);
    }
    return node;
  }
  function plainRow(iconName, title, text, control) {
    const node = make('div', 'setup-row');
    const mark = make('span', 'setup-mark');
    mark.append(glyph(iconName));
    const box = make('div', 'setup-text');
    box.append(make('span', '', title), make('small', '', text));
    node.append(mark, box, control);
    return node;
  }
  function keyRow() {
    const add = button(keys().length ? 'Add another' : 'Add', () => { keyForm = !keyForm; draw(); dialog.querySelector('#setup-key')?.focus(); });
    add.dataset.focus = 'key-add';
    return plainRow('key', 'API key', keys().map((item) => item.name).join(', ') || 'DeepSeek, OpenAI, Gemini and more', add);
  }
  function keyPanel() {
    const form = make('form', 'setup-key');
    const select = make('select');
    select.setAttribute('aria-label', 'Provider');
    select.append(...apiList.filter((item) => !item.configured).map((item) => new Option(item.name, item.id)));
    const input = make('input', 'resource-input');
    Object.assign(input, { id: 'setup-key', type: 'password', placeholder: 'Paste API key', maxLength: 500, autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', 'API key');
    const save = button('Connect', () => {}, true);
    save.type = 'submit';
    const get = button('Get a key', () => void window.relayProviders.openConsole(select.value));
    get.className = 'link-button';
    const note = make('p', 'setup-note');
    note.setAttribute('role', 'status');
    form.append(select, input, save, get, note);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!input.value.trim() || save.disabled) return;
      save.disabled = true;
      note.textContent = 'Checking the key…';
      try {
        const id = select.value;
        catalogs.set(id, await window.relayProviders.configure(id, input.value.trim()));
        input.value = '';
        keyForm = false;
        await refresh(false);
        void refreshProviders();
      } catch (error) { note.textContent = aiError(error); save.disabled = false; }
    });
    return form;
  }

  // ----- Steps -----
  const folderName = () => (rootLabel?.dataset.root ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  const installedExtras = () => extras.filter(([id]) => program(id).installed).map(([id]) => program(id).name).join(', ');
  const steps = [
    { title: 'Your name', value: () => nameField.value.trim(), hint: '', done: () => nameField.value.trim(), body() {
      const input = make('input', 'resource-input');
      Object.assign(input, { id: 'setup-name', maxLength: 40, value: nameField.value, placeholder: 'Your name', autocomplete: 'off', spellcheck: false });
      input.setAttribute('aria-label', 'Your name');
      input.addEventListener('input', () => {
        nameField.value = input.value;
        nameField.dispatchEvent(new Event('input'));
        nameField.dispatchEvent(new Event('change'));
      });
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); forward(); } });
      return [input, make('p', 'setup-note', 'Used in the greeting on an empty chat.')];
    } },
    { title: 'AI providers', value: () => readyCount() ? readyCount() + ' connected' : '', hint: 'Choose', done: readyCount, body: () => [
      ...providers.map(([id, blurb]) => row(id, blurb)), keyRow(), ...(keyForm ? [keyPanel()] : []),
      make('p', 'setup-note', status.winget ? 'Installing a program accepts its own terms.' : 'The Windows package installer (winget) was not found, so programs open their download page.')] },
    { title: 'Extras', value: installedExtras, hint: 'Optional', done: () => installedExtras() || seenExtras, body: () => [
      ...extras.map(([id, blurb, iconName]) => row(id, blurb, iconName)), make('p', 'setup-note', 'All optional. You can come back to this from Settings.')] },
    { title: 'Workspace folder', value: folderName, hint: 'Choose', done: folderName, body() {
      const choose = button(folderName() ? 'Change' : 'Choose…', () => document.getElementById('choose-workspace')?.click());
      choose.dataset.focus = 'folder';
      return [plainRow('folder-simple', folderName() || 'No folder yet', rootLabel?.dataset.root || 'Where the AI can read and change files', choose)];
    } },
    { title: 'Look', value: () => relaySettings['app-theme'] ? themes.find(([id]) => id === themeField.value)?.[1] ?? '' : '', hint: 'Theme', done: () => relaySettings['app-theme'], body() {
      const grid = make('div', 'setup-themes');
      for (const [id, label, back, accent] of themes) {
        const node = make('button', '', label);
        node.type = 'button';
        node.dataset.focus = 'theme-' + id;
        node.setAttribute('aria-pressed', String(themeField.value === id));
        const swatch = make('i');
        swatch.style.background = `linear-gradient(90deg, ${back} 70%, ${accent} 70%)`;
        node.prepend(swatch);
        node.addEventListener('click', () => { themeField.value = id; themeField.dispatchEvent(new Event('change')); draw(); });
        grid.append(node);
      }
      return [grid];
    } },
  ];
  function forward() {
    if (open === 2) seenExtras = true;
    if (open >= steps.length - 1) view = 'end'; else open++;
    draw();
    focusStep();
  }
  function focusStep() {
    (dialog.querySelector('.setup-body input') ?? dialog.querySelector('.setup-step[aria-expanded="true"]') ?? dialog.querySelector('.action-button.primary'))?.focus({ preventScroll: true });
  }
  function finish() {
    try { localStorage.setItem(doneKey, 'done'); } catch { /* shown again next time */ }
    dialog.close();
    void refreshProviders(true).catch(() => {});
    document.getElementById('prompt')?.focus();
  }

  function draw() {
    const active = dialog.contains(document.activeElement) ? document.activeElement : null;
    const keep = active?.id && active !== dialog ? '#' + active.id : active?.dataset.focus ? `[data-focus="${active.dataset.focus}"]` : active?.dataset.step ? `[data-step="${active.dataset.step}"]` : '';
    const scroll = dialog.querySelector('.setup-scroll')?.scrollTop ?? 0;
    // A key being typed, its provider and the place of the cursor survive a redraw.
    const key = dialog.querySelector('#setup-key')?.value;
    const provider = dialog.querySelector('.setup-key select')?.value;
    const cursor = active?.tagName === 'INPUT' ? active.selectionStart : null;
    const page = make('div', 'setup-scroll');
    const inner = make('div', 'setup-inner');
    page.append(inner);
    if (view === 'hello') {
      inner.dataset.center = '';
      inner.append(make('h1', '', 'Welcome to Relay'),
        button('Get started', () => { view = 'list'; draw(); focusStep(); }, true));
    } else if (view === 'end') {
      const name = nameField.value.trim();
      const count = readyCount();
      inner.dataset.center = '';
      inner.append(make('h1', '', name ? 'You’re all set, ' + name : 'You’re all set'),
        make('p', 'setup-sub', count ? count + ' AI provider' + (count > 1 ? 's' : '') + ' ready.' : 'No AI provider yet. Add one any time in Settings.'), button('Start Relay', finish, true));
    } else {
      inner.append(make('h1', '', 'Set up Relay'));
      const list = make('div', 'setup-list');
      steps.forEach((step, index) => {
        const done = Boolean(step.done());
        const head = make('button', 'setup-step');
        head.type = 'button';
        head.dataset.step = index;
        head.dataset.state = done ? 'done' : index === open ? 'now' : 'todo';
        head.setAttribute('aria-expanded', String(index === open));
        const dot = make('i', 'setup-dot');
        dot.setAttribute('aria-hidden', 'true');
        if (done) dot.append(glyph('check'));
        head.append(dot, make('b', '', step.title), make('span', '', step.value() || step.hint));
        if (done) head.setAttribute('aria-label', step.title + ', done');
        head.addEventListener('click', () => { open = index === open ? -1 : index; draw(); });
        list.append(head);
        if (index === open) {
          const body = make('div', 'setup-body');
          if (open !== shown) body.dataset.enter = '';
          body.append(...step.body());
          list.append(body);
        }
      });
      shown = open;
      const foot = make('div', 'setup-foot');
      const skip = make('button', 'setup-skip', 'Skip for now');
      skip.type = 'button';
      skip.dataset.focus = 'skip';
      skip.addEventListener('click', finish);
      const next = button(open === steps.length - 1 ? 'Finish' : 'Continue', forward, true);
      next.dataset.focus = 'next';
      foot.append(skip, next);
      inner.append(list, foot);
    }
    if (provider && page.querySelector('.setup-key select')) page.querySelector('.setup-key select').value = provider;
    if (key && page.querySelector('#setup-key')) page.querySelector('#setup-key').value = key;
    dialog.replaceChildren(make('div', 'setup-drag'), page);
    page.scrollTop = scroll;
    const again = keep && dialog.querySelector(keep);
    if (again) {
      again.focus({ preventScroll: true });
      if (cursor !== null && again.tagName === 'INPUT') again.setSelectionRange(cursor, cursor);
    }
  }

  function show(start = 'hello') {
    for (const other of document.querySelectorAll('dialog[open]')) other.close();
    view = start;
    open = 0;
    shown = -1;
    draw();
    dialog.showModal();
    dialog.querySelector('.action-button.primary')?.focus({ preventScroll: true });
    void refresh(true);
  }
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  // Shortcuts of the app behind (a new tab, a new chat) stay off while the setup is on screen.
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  new MutationObserver(() => { if (dialog.open) draw(); }).observe(rootLabel, { attributes: true, attributeFilter: ['data-root'] });
  api.onChanged((states) => {
    const before = status.states;
    status.states = states;
    const kind = (list) => Object.keys(list).sort().map((id) => id + ':' + list[id].state).join();
    if (dialog.open) draw();
    for (const note of document.querySelectorAll('[data-setup-detail]')) note.textContent = status.states[note.dataset.setupDetail] ? detail(note.dataset.setupDetail, '') : 'Checking…';
    // A percentage changes nothing else; an action that ended can mean a new program or account.
    if (kind(before) === kind(states)) return;
    const ended = Object.keys(before).some((id) => !states[id] || states[id].state === 'error');
    void (async () => {
      if (ended) { await refresh(false); await refreshProviders(true); }
      if (settingsDialog.open) await renderProviderCards(false);
    })().catch(() => {});
  });
  document.getElementById('run-setup')?.addEventListener('click', () => show('list'));
  window.relaySetupView = {
    show,
    // Install / Sign in in Settings → Providers; null when there is nothing to do.
    async settingsControl(id) {
      if (!status.programs[id] || !Object.keys(status.states).length) { try { status = await api.status(false); } catch { return null; } }
      if (program(id).ready && !status.states[id]) return null;
      const box = make('span', 'setup-control');
      if (status.states[id]) { const note = make('small', '', detail(id, '')); note.dataset.setupDetail = id; box.append(note); }
      box.append(controls(id));
      box.addEventListener('click', (event) => event.stopPropagation());
      box.addEventListener('keydown', (event) => event.stopPropagation());
      return box;
    },
  };

  // Only a really new Relay: no chats, no saved settings, no keys and no mark that the setup was finished.
  async function firstRun() {
    try { if (localStorage.getItem(doneKey) || localStorage.getItem('relay.settings.v1')) return; } catch { return; }
    if (conversations.some((item) => item.messages?.length || item.chatMessages?.length)) return;
    const list = await window.relayProviders.status().catch(() => null);
    if (!list || list.some((item) => item.configured)) return;
    show();
  }
  void firstRun();
})();
