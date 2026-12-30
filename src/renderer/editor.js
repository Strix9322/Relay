// Workspace files dialog: expandable file tree, tabs, syntax-highlighted editor, project search.
(() => {
  const byId = (id) => document.getElementById(id);
  const workspace = window.relayWorkspace;
  const filesDialog = byId('files-dialog');
  const rootLabel = byId('workspace-root');
  const projectContent = byId('editor-project-content');
  const explorer = byId('editor-explorer');
  const explorerToggle = byId('editor-toggle-explorer');
  const tree = byId('files-list');
  const entryRow = byId('editor-entry-template').content.firstElementChild.cloneNode(true);
  const name = entryRow.querySelector('input');
  const editor = byId('file-editor');
  const tabBar = byId('editor-tabs');
  const tabForRow = new WeakMap();
  const emptyNote = byId('editor-empty');
  const codeEditor = byId('editor-monaco');
  const fileStatus = byId('file-status');
  const results = byId('project-results');
  const createForm = entryRow.querySelector('form');
  const searchForm = byId('project-search');
  let root = '';
  let searchBase = '';
  let nameAction;
  let namePlacement;
  let hiddenNameTarget;
  let copiedFile;
  let untitledCount = 0;
  let tabs = [];
  let active = null;
  let busy = false;
  let operationDone = Promise.resolve();
  let watchedPaths;
  let refreshing = false;
  const pendingRefresh = new Set();
  const expanded = new Set();

  let surface, splitSurface, splitMoved, loading;
  const splitPane = byId('editor-split-pane');
  const codeArea = byId('editor-code-area');
  let askEditor;
  const processes = window.relayProcesses;
  let runState, runTimer, previewUrl;
  const output = byId('editor-output');
  const problems = byId('editor-problems');
  const problemLayers = new WeakMap();
  const liveEditLayers = new WeakMap();
  const liveEditTimers = new WeakMap();
  const liveHighlightPaths = new Set();
  const collapsedProblems = new WeakSet();
  let treeRefreshTimer;
  const preview = byId('editor-preview-area');
  const previewTab = byId('editor-preview-tab');
  const command = byId('editor-command');
  const lower = byId('editor-lower');
  const lowerToggle = byId('editor-toggle-bottom');
  const terminalHost = byId('editor-terminal-host');
  const resultsTabs = [[byId('editor-terminal-tab'), terminalHost], [byId('editor-problems-tab'), problems],
    [byId('editor-output-tab'), output], [previewTab, preview], [byId('editor-timeline-tab'), byId('editor-timeline')]];
  let selectedResult = terminalHost;
  function showResults(panel, focusTerminal = false, startTerminal = true) {
    selectedResult = panel;
    lower.hidden = false;
    lowerToggle.setAttribute('aria-expanded', 'true');
    for (const [button, body] of resultsTabs) {
      body.hidden = body !== panel;
      button.setAttribute('aria-selected', String(body === panel));
    }
    command.hidden = panel !== output;
    if (panel === terminalHost) window.relayTerminalView.mount(terminalHost, focusTerminal, startTerminal);
    else window.relayTerminalView.unmount(terminalHost);
  }

  function hideResults() {
    window.relayTerminalView.unmount(terminalHost);
    lower.hidden = true;
    lowerToggle.setAttribute('aria-expanded', 'false');
  }
  for (const [button, body] of resultsTabs) button.addEventListener('click', () => showResults(body, true));
  lowerToggle.addEventListener('click', () => {
    if (lower.hidden) showResults(selectedResult, true);
    else hideResults();
  });
  byId('editor-hide-bottom').addEventListener('click', () => { hideResults(); lowerToggle.focus(); });

  function setExplorer(show) {
    explorer.hidden = !show;
    explorerToggle.setAttribute('aria-expanded', String(show));
    const label = show ? 'Hide explorer' : 'Show explorer';
    explorerToggle.setAttribute('aria-label', label);
    explorerToggle.title = label;
    explorerToggle.firstElementChild.className = show ? 'ph ph-caret-left' : 'ph ph-caret-right';
  }
  explorerToggle.addEventListener('click', () => setExplorer(explorer.hidden));

  const lowerDivider = byId('editor-lower-divider');
  function resizeLower(height) {
    const maximum = lower.parentElement.clientHeight * .7;
    lower.style.setProperty('--editor-lower-height', Math.max(80, Math.min(height, maximum)) + 'px');
  }
  lowerDivider.addEventListener('pointerdown', (event) => {
    if (event.button === 0) lowerDivider.setPointerCapture(event.pointerId);
  });
  lowerDivider.addEventListener('pointermove', (event) => {
    if (lowerDivider.hasPointerCapture(event.pointerId)) resizeLower(lower.getBoundingClientRect().bottom - event.clientY);
  });
  lowerDivider.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    resizeLower(lower.offsetHeight + (event.key === 'ArrowUp' ? 18 : -18));
  });
  tabBar.addEventListener('wheel', (event) => {
    if (!event.deltaY || event.deltaX || tabBar.scrollWidth <= tabBar.clientWidth) return;
    event.preventDefault();
    tabBar.scrollLeft += event.deltaY;
  }, { passive: false });

  function loadEditor() {
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const base = new URL('../../node_modules/monaco-editor/min/vs/', location.href).href;
      const script = document.createElement('script');
      script.src = new URL('loader.js', base).href;
      script.onerror = () => { script.remove(); reject(new Error('Could not load the code editor.')); };
      script.onload = () => {
      window.MonacoEnvironment = { getWorkerUrl: () => new URL('base/worker/workerMain.js', base).href };
      window.require.config({ paths: { vs: base.slice(0, -1) } });
      window.require(['vs/editor/editor.main'], () => {
        defineEditorTheme();
        window.relayEditorCompletion.register(status, () => {
          drawProblems(surface);
          drawProblems(splitSurface);
        });
        surface = createSurface(codeEditor);
        monaco.editor.onDidChangeMarkers(renderProblems);
        resolve();
      }, reject);
      };
      document.head.append(script);
    }).catch(error => { loading = null; throw error; });
    return loading;
  }

  function defineEditorTheme() {
    const light = document.documentElement.hasAttribute('data-light');
    const toned = light || document.documentElement.hasAttribute('data-palette');
    const paper = toned ? getComputedStyle(document.documentElement).getPropertyValue('--tone-paper').trim() : '#161616';
    monaco.editor.defineTheme('relay-editor', { base: light ? 'vs' : 'vs-dark', inherit: true, rules: [], colors: {
      'editor.background': paper, 'editorGutter.background': paper, 'editor.lineHighlightBackground': light ? '#00000009' : toned ? '#ffffff0a' : '#202020',
      'editor.selectionBackground': light ? '#4a7fd044' : '#32527d', 'editorLineNumber.foreground': light ? '#7a7468' : '#818a9d',
      'editorGhostText.foreground': light ? '#6d7f94' : '#829ab4',
    } });
  }
  window.addEventListener('relay:theme', () => { if (window.monaco?.editor) { defineEditorTheme(); monaco.editor.setTheme('relay-editor'); } });

  function createSurface(container) {
    const editor = monaco.editor.create(container, { theme: 'relay-editor', automaticLayout: true, fontSize: 13,
      scrollBeyondLastLine: false, ariaLabel: 'Code editor', minimap: { enabled: false }, contextmenu: false,
      scrollbar: { vertical: 'hidden', verticalScrollbarSize: 0, useShadows: false },
      overviewRulerLanes: 0, overviewRulerBorder: false,
      padding: { top: 10, bottom: 10 }, renderWhitespace: 'selection',
      inlineSuggest: { enabled: window.relayEditorCompletion.enabled(), showToolbar: 'onHover' } });
    problemLayers.set(editor, editor.createDecorationsCollection());
    liveEditLayers.set(editor, editor.createDecorationsCollection());
    editor.onDidChangeModel(() => { drawProblems(editor); liveEditLayers.get(editor)?.clear(); });
    const bind = (id, label, run, keybindings) => editor.addAction({ id: 'relay.editor.' + id, label, run, keybindings });
    const key = monaco.KeyCode, mod = monaco.KeyMod;
    editor.addCommand(mod.CtrlCmd | key.KeyS, () => void operate(() => saveFile(tabFor(editor))));
    bind('run', 'Run Code', () => void operate(() => startRun(false, tabFor(editor))), [mod.CtrlCmd | mod.Alt | key.KeyN]);
    bind('check', 'Check Active File', () => void operate(() => startRun(true, tabFor(editor))));
    bind('attach', 'Add File to Chat', () => attachCode(editor));
    bind('ask', 'Open Inline Chat', () => openAsk(editor), [mod.CtrlCmd | key.KeyI]);
    bind('explain', 'Explain', () => askCode(editor, 'Explain how this code works.'));
    bind('review', 'Review', () => askCode(editor, 'Review this code and point out bugs or improvements.'));
    bind('dictation', 'Dictation in Editor', () => {
      const model = editor.getModel();
      const selection = editor.getSelection();
      window.relayDictation.toggle((text) => {
        if (editor.getModel() !== model || !selection) return;
        editor.executeEdits('relay-dictation', [{ range: selection, text, forceMoveMarkers: true }]);
        editor.focus();
      });
    }, [mod.CtrlCmd | mod.Alt | key.KeyV]);
    return editor;
  }
  const tabFor = (editor) => tabs.find(tab => tab.model && tab.model === editor?.getModel());
  function watchModel(tab) {
    const model = tab.model;
    if (!model) return;
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      if (model.getLanguageId() !== 'python') {
        monaco.editor.setModelMarkers(model, 'relay-ruff', []);
        return;
      }
      timer = setTimeout(async () => {
        const version = model.getVersionId();
        try {
          const diagnostics = await processes.pythonDiagnostics(model.getValue());
          if (model.isDisposed() || model.getVersionId() !== version || model.getLanguageId() !== 'python') return;
          const markers = diagnostics.map(({ start, end, message, help, code, error }) => ({
            startLineNumber: start.row, startColumn: start.column,
            endLineNumber: end.row, endColumn: end.column,
            message: help ? message + '\nHelp: ' + help : message,
            source: 'Ruff', code: code ?? undefined,
            severity: error ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
          }));
          monaco.editor.setModelMarkers(model, 'relay-ruff', markers);
        } catch (error) { console.warn('Python diagnostics unavailable', error); }
      }, 200);
    };
    model.onDidChangeContent(() => {
      const wasDirty = dirty(tab);
      tab.text = model.getValue();
      if (wasDirty !== dirty(tab)) {
        renderTabs();
        if (!dirty(tab) && tab.changedOnDisk) queueRefresh(root, [tab.path]);
      }
      if (monaco.editor.getModelMarkers({ resource: model.uri, owner: 'relay-toolchain' }).length) {
        monaco.editor.setModelMarkers(model, 'relay-toolchain', []);
      }
      schedule();
    });
    model.onDidChangeLanguage(schedule);
    model.onWillDispose(() => clearTimeout(timer));
    schedule();
  }

  const status = (message) => {
    fileStatus.textContent = message;
    fileStatus.hidden = !message;
  };
  const normalized = (text) => text.replace(/\r\n?/g, '\n');
  const dirty = (tab) => tab.editable && tab.text !== tab.original;

  async function operate(action, wait = false) {
    while (wait && busy) await operationDone;
    if (busy) return;
    busy = true;
    let finish;
    operationDone = new Promise(resolve => { finish = resolve; });
    surface?.updateOptions({ readOnly: true });
    splitSurface?.updateOptions({ readOnly: true });
    filesDialog.setAttribute('aria-busy', 'true');
    status('');
    try { return await action(); } catch (error) { status(aiError(error)); }
    finally {
      busy = false;
      surface?.updateOptions({ readOnly: false });
      splitSurface?.updateOptions({ readOnly: false });
      filesDialog.removeAttribute('aria-busy');
      finish();
      void refreshChangedFiles();
    }
  }

  filesDialog.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const actions = { s: saveFile, n: newTextFile, p: openFileDialog, f4: () => {
      const tab = splitSurface?.hasTextFocus() ? tabFor(splitSurface) : selectedTab();
      if (tab) closeTab(tab);
    } };
    const action = actions[event.key.toLowerCase()];
    if (action === openFileDialog && !root) {
      event.preventDefault();
      byId('choose-workspace').click();
      return;
    }
    if (!action) return;
    event.preventDefault();
    void operate(action);
  });

  // ----- Tabs -----
  const mainTabs = () => tabs.filter(tab => tab !== splitMoved).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const selectedTab = () => active ?? splitMoved;

  function renderTabs() {
    syncWatchedFiles();
    const shown = mainTabs();
    tabBar.hidden = !shown.length;
    tabBar.replaceChildren(...shown.map((tab) => {
      const item = document.createElement('div');
      item.className = 'editor-tab';
      item.setAttribute('role', 'presentation');
      tabForRow.set(item, tab);
      const select = document.createElement('button');
      select.type = 'button';
      select.setAttribute('role', 'tab');
      select.setAttribute('aria-selected', String(tab === active));
      select.title = tab.path;
      if (tab.pinned) {
        const pin = document.createElement('i');
        pin.className = 'ph ph-push-pin editor-tab-pin';
        pin.setAttribute('aria-hidden', 'true');
        select.append(pin);
        select.setAttribute('aria-label', 'Pinned: ' + basename(tab.path));
      }
      select.append(basename(tab.path) + (dirty(tab) ? ' •' : ''));
      select.addEventListener('click', () => activate(tab));
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'tab-close';
      close.setAttribute('aria-label', 'Close ' + tab.path);
      close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
      close.addEventListener('click', () => closeTab(tab));
      item.append(select, close);
      return item;
    }));
  }

  function activate(tab, line, { focus = true } = {}) {
    if (active?.model) active.view = surface.saveViewState();
    active = tab;
    editor.hidden = !tab && !splitMoved;
    editor.dataset.path = selectedTab()?.path ?? '';
    emptyNote.hidden = !editor.hidden;
    codeEditor.hidden = !tab?.editable;
    const editable = Boolean(tab?.editable);
    syncRunButtons();
    for (const button of tree.querySelectorAll('[data-path]')) {
      if (button.dataset.path === selectedTab()?.path) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    if (tab) {
      surface?.setModel(tab.model ?? null);
      if (tab.editable) {
        if (tab.view) surface.restoreViewState(tab.view);
        if (line) goToLine(line, surface, 1, focus);
        else if (focus) surface.focus();
      } else { status('Read-only file. Open Preview to view it.'); void showPreview(tab).catch(() => {}); }

    } else surface?.setModel(null);
    renderTabs();
    renderProblems();
  }

  function goToLine(line, editorView = surface, column = 1, focus = true) {
    const model = editorView?.getModel();
    if (!model) return;
    const lineNumber = Math.min(Math.max(line, 1), model.getLineCount());
    editorView.setPosition({ lineNumber, column: Math.min(Math.max(column, 1), model.getLineMaxColumn(lineNumber)) });
    editorView.revealLineInCenterIfOutsideViewport(lineNumber);
    if (focus) editorView.focus();
  }

  async function closeTabs(candidates) {
    candidates = candidates.filter(tab => tabs.includes(tab));
    if (!candidates.length) return;
    const discarded = candidates.filter(dirty);
    if (discarded.length) {
      const files = discarded.length === 1 ? discarded[0].path : discarded.length + ' files';
      if (!await window.relayConfirm('Unsaved changes to ' + files + ' will be lost.', { title: 'Discard unsaved changes?', ok: 'Discard', danger: true })) return;
      candidates = candidates.filter(tab => tabs.includes(tab));
    }
    const index = mainTabs().indexOf(active);
    const closesActive = candidates.includes(active);
    const closesSplit = candidates.some(tab => tab.model && tab.model === splitSurface?.getModel());
    if (closesSplit) closeSplit(false);
    tabs = tabs.filter(tab => !candidates.includes(tab));
    if (closesActive || (closesSplit && !active)) {
      active = null;
      const remaining = mainTabs();
      activate(remaining[Math.min(Math.max(0, index), remaining.length - 1)] ?? null);
    } else renderTabs();
    for (const tab of candidates) tab.model?.dispose();
  }

  const closeTab = (tab) => closeTabs([tab]);

  const canDiscardAll = () => !tabs.some(dirty) || window.relayConfirm('Your unsaved file edits will be lost.', { title: 'Discard unsaved changes?', ok: 'Discard', danger: true });
  function closeAll() {
    const previous = tabs;
    closeSplit(false);
    tabs = [];
    active = null;
    activate(null);
    for (const tab of previous) tab.model?.dispose();
  }

  async function openPath(file, line, { focus = true, highlightLive = false } = {}) {
    const existing = tabs.find((tab) => tab.path === file);
    if (existing === splitMoved && existing) {
      if (line) goToLine(line, splitSurface, 1, focus);
      else if (focus) splitSurface.focus();
      return existing;
    }
    if (existing) { activate(existing, line, { focus }); return existing; }
    const selected = root;
    const result = await workspace.inspect(file);
    const editable = result.editable !== false && typeof result.content === 'string';
    const text = editable ? normalized(result.content) : '';
    if (editable) await loadEditor();
    if (root !== selected) return null;
    const model = editable ? monaco.editor.createModel(text, undefined, monaco.Uri.file(root + '/' + file)) : null;
    const tab = { path: file, editable, original: text, text, model, crlf: editable && result.content.includes('\r\n'), version: result.version };
    tabs.push(tab);
    watchModel(tab);
    activate(tab, line, { focus });
    if (highlightLive && model && surface?.getModel() === model) {
      flashEditorLines(surface, 1, Math.min(model.getLineCount(), 40), false);
    }
    return tab;
  }

  function computeLineChange(before, after) {
    const oldLines = before.split('\n');
    const newLines = after.split('\n');
    let start = 0;
    while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
    let oldEnd = oldLines.length - 1;
    let newEnd = newLines.length - 1;
    while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) { oldEnd--; newEnd--; }
    const startLine = Math.min(start + 1, newLines.length);
    const endLine = Math.max(startLine, Math.min(newEnd + 1, newLines.length));
    return { startLine, endLine };
  }

  function flashEditorLines(view, startLine, endLine, reveal = true) {
    const layer = liveEditLayers.get(view);
    const model = view?.getModel();
    if (!layer || !model) return;
    const from = Math.max(1, Math.min(startLine, model.getLineCount()));
    const to = Math.max(from, Math.min(endLine, model.getLineCount()));
    layer.set([{
      range: new monaco.Range(from, 1, to, 1),
      options: { isWholeLine: true, className: 'relay-live-edit-line', linesDecorationsClassName: 'relay-live-edit-gutter' },
    }]);
    if (reveal) view.revealLineInCenterIfOutsideViewport(from);
    clearTimeout(liveEditTimers.get(view));
    liveEditTimers.set(view, setTimeout(() => { liveEditLayers.get(view)?.clear(); }, 3200));
  }

  function scheduleTreeRefresh() {
    if (!root || filesDialog.hidden) return;
    clearTimeout(treeRefreshTimer);
    treeRefreshTimer = setTimeout(() => {
      if (!root || filesDialog.hidden || busy) return;
      void listFiles().catch(() => {});
    }, 180);
  }

  function syncWatchedFiles() {
    if (!root) return;
    const selected = root;
    const paths = tabs.filter(tab => tab.editable && !tab.untitled).map(tab => tab.path);
    const request = JSON.stringify([selected, paths]);
    if (request === watchedPaths) return;
    watchedPaths = request;
    void workspace.watchFiles(selected, paths).then(() => queueRefresh(selected, paths))
      .catch(() => { if (watchedPaths === request) watchedPaths = undefined; });
  }
  function queueRefresh(selected, paths) {
    if (selected !== root) return;
    for (const file of paths) pendingRefresh.add(file);
    void refreshChangedFiles();
  }
  async function refreshChangedFiles() {
    if (refreshing || busy || !pendingRefresh.size) return;
    refreshing = true;
    try {
      while (!busy && pendingRefresh.size) {
        const paths = new Set(pendingRefresh);
        pendingRefresh.clear();
        await refreshTabs(paths);
      }
    } finally { refreshing = false; }
  }
  workspace.onFilesChanged(queueRefresh);
  workspace.onTreeChanged?.((selected) => {
    if (selected !== root) return;
    scheduleTreeRefresh();
  });

  async function refreshTabs(paths) {
    const selected = root;
    for (const tab of tabs.filter(tab => tab.editable && !tab.untitled && (!paths || paths.has(tab.path)))) {
      const { path, model, version } = tab;
      const highlight = liveHighlightPaths.delete(path);
      try {
        const result = await workspace.inspect(path);
        if (root !== selected || !tabs.includes(tab) || tab.model !== model || tab.version !== version || result.version === version) continue;
        if (typeof result.content !== 'string') continue;
        if (dirty(tab)) {
          if (result.version !== tab.changedOnDisk) status('Changed on disk: ' + path + '. Your unsaved edits are still in the editor.');
          tab.changedOnDisk = result.version;
          continue;
        }
        const previous = model.getValue();
        const text = normalized(result.content);
        const views = [surface, splitSurface].filter(view => view?.getModel() === model);
        const states = views.map(view => view.saveViewState());
        tab.original = tab.text = text;
        tab.crlf = result.content.includes('\r\n');
        tab.version = result.version;
        tab.changedOnDisk = undefined;
        if (previous !== text) {
          const { startLine, endLine } = computeLineChange(previous, text);
          try {
            model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
          } catch {
            model.setValue(text);
          }
          if (highlight || !filesDialog.hidden) {
            views.forEach((view) => flashEditorLines(view, startLine, endLine, true));
          } else {
            views.forEach((view, index) => { if (states[index]) view.restoreViewState(states[index]); });
          }
          if (!lower.hidden && selectedResult === preview && (active === tab || splitMoved === tab)) {
            void showPreview(tab).catch(() => {});
          }
        }
      } catch { /* the file was deleted or moved */ }
    }
  }
  function fileEdited(edit, turnId) {
    if (!root || typeof edit.root !== 'string' || typeof edit.path !== 'string') return null;
    const windows = root.includes('\\') || /^[a-z]:/i.test(root);
    const clean = (value) => {
      const normalized = value.replaceAll('\\', '/').replace(/^(?:\.\/)+|\/$/g, '');
      return windows ? normalized.toLowerCase() : normalized;
    };
    const project = clean(root);
    const rawPath = edit.path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
    const file = clean(rawPath);
    const insideRoot = file.startsWith(project + '/');
    if (clean(edit.root) !== project && !insideRoot) return null;
    const isAbsolute = /^[a-z]:\//i.test(rawPath) || rawPath.startsWith('/');
    if (isAbsolute && !insideRoot) return null;
    const relative = insideRoot ? rawPath.slice(root.replaceAll('\\', '/').replace(/\/$/, '').length + 1) : rawPath;
    if (!relative || relative.startsWith('..')) return null;
    scheduleTreeRefresh();
    const tab = tabs.find(item => !item.untitled && clean(item.path) === clean(relative));
    const isDelete = edit.verb === 'Deleted';
    if (tab) {
      if (tab.editable) {
        liveHighlightPaths.add(tab.path);
        queueRefresh(root, [tab.path]);
        if (!filesDialog.hidden && tab !== active && tab !== splitMoved) activate(tab, undefined, { focus: false });
      }
      return filesDialog.hidden ? null : tab.path;
    }
    if (!isDelete && !filesDialog.hidden) {
      void operate(async () => {
        await openPath(relative, undefined, { focus: false, highlightLive: true });
        await listFiles();
      }, true);
      return relative;
    }
    return null;
  }

  const parentOf = (file) => file.split('/').slice(0, -1).join('/');
  const basename = (file) => file.split('/').at(-1);
  const join = (folder, file) => folder ? folder + '/' + file : file;
  const within = (file, folder) => !folder || file === folder || file.startsWith(folder + '/');
  const absolute = (relative) => {
    const separator = root.includes('\\') ? '\\' : '/';
    return relative ? root.replace(/[\\/]$/, '') + separator + relative.replaceAll('/', separator) : root;
  };
  const imagePattern = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico)$/i;
  function fileIcon(file) {
    const types = [
      [/\.(?:cpp|cxx|cc|hpp|c|h)$/i, 'file-cpp', '#77acc7'],
      [/\.pyi?$/i, 'file-py', '#d4b56d'],
      [/\.(?:js|mjs|cjs|jsx)$/i, 'file-js', '#ddc472'],
      [/\.tsx?$/i, 'file-ts', '#75aaf0'],
      [/\.html?$/i, 'file-html', '#e09274'], [/\.css$/i, 'file-css', '#9e9de8'],
      [/\.rs$/i, 'file-rs', '#df9b81'], [/\.java$/i, 'coffee', '#de9b83'],
      [/\.(?:md|markdown)$/i, 'info', '#81b4d3'], [/\.(?:exe|bat|cmd|ps1|sh)$/i, 'terminal', '#8baebf'],
      [imagePattern, 'file-image', '#ba97d4'],
      [/\.(?:json|toml|ya?ml|ini|code-workspace)$/i, 'brackets-curly', '#d2b479'],
    ];
    return types.find(([pattern]) => pattern.test(file))?.slice(1) ?? ['file-text', '#a7a7ad'];
  }

  function setExpanded(button, children, value) {
    button.setAttribute('aria-expanded', String(value));
    button.querySelector('.tree-caret').className = 'tree-caret ph ph-caret-' + (value ? 'down' : 'right');
    children.hidden = !value;
  }
  async function fill(list, folder) {
    const selected = root;
    const entries = (await workspace.list(folder)).filter((entry) => entry.name !== '.git');
    if (root !== selected) return;
    const selection = document.activeElement === name ? [name.selectionStart, name.selectionEnd] : null;
    list.replaceChildren(...entries.map((entry) => {
      const item = document.createElement('li');
      item.setAttribute('role', 'none');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'treeitem');
      button.dataset.path = entry.path;
      button.dataset.directory = String(entry.directory);
      button.title = entry.name;
      button.style.setProperty('--tree-depth', entry.path.split('/').length);
      const caret = document.createElement('i');
      caret.className = 'tree-caret';
      caret.setAttribute('aria-hidden', 'true');
      const icon = document.createElement('i');
      const [symbol, color] = entry.directory ? ['folder-simple', '#c0a978'] : fileIcon(entry.path);
      icon.className = 'tree-icon ph ph-' + symbol;
      icon.style.setProperty('--file-accent', color);
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = entry.name;
      button.append(caret, icon, label);
      item.append(button);
      if (entry.directory) {
        const children = document.createElement('ul');
        children.setAttribute('role', 'group');
        children.className = 'tree-children';
        item.append(children);
        const toggle = (show) => {
          if (show) {
            expanded.add(entry.path);
            void fill(children, entry.path).catch(error => status(aiError(error)));
          } else expanded.delete(entry.path);
          setExpanded(button, children, show);
        };
        toggle(expanded.has(entry.path));
        button.addEventListener('click', () => toggle(children.hidden));
      } else {
        if (entry.path === active?.path) button.setAttribute('aria-current', 'true');
        button.addEventListener('click', () => void operate(() => openPath(entry.path)));
      }
      return item;
    }));
    mountNameRow(list, folder);
    if (selection && entryRow.isConnected) {
      name.focus();
      name.setSelectionRange(...selection);
    }
  }
  const listFiles = () => fill(tree, '');
  rootLabel.addEventListener('click', () => setExpanded(rootLabel, tree, tree.hidden));

  function useWorkspace(selected) {
    root = selected;
    pendingRefresh.clear();
    const label = root.split(/[\\/]/).filter(Boolean).at(-1) ?? root;
    byId('editor-root-name').textContent = label;
    rootLabel.title = root;
    rootLabel.dataset.root = root;
    rootLabel.dataset.project = label;
    projectContent.hidden = false;
    byId('editor-no-folder').hidden = true;
    expanded.clear();
    setExpanded(rootLabel, tree, true);
    closeAll();
    dismissName();
    searchForm.hidden = results.hidden = true;
    searchBase = '';
    copiedFile = undefined;
    command.value = '';
    watchedPaths = undefined;
    syncWatchedFiles();
  }

  byId('choose-workspace').addEventListener('click', () => void operate(async () => {
    if (!await canDiscardAll()) return;
    const selected = await workspace.choose();
    if (!selected) return;
    useWorkspace(selected);
    await listFiles();
  }));
  const workspaceReady = workspace.current().then(async (saved) => {
    if (saved && !root) {
      useWorkspace(saved);
      await operate(listFiles);
    }
  }).catch(() => {});
  workspace.onChanged((selected) => {
    if (selected === root) return;
    useWorkspace(selected);
    void operate(listFiles);
  });
  byId('open-editor').addEventListener('click', () => window.relayTabs.open('editor'));
  byId('toggle-editor').addEventListener('click', () => {
    filesDialog.hidden = !filesDialog.hidden;
    if (filesDialog.hidden) {
      window.relayTerminalView.unmount(terminalHost);
      return;
    }
    if (!lower.hidden && selectedResult === terminalHost) window.relayTerminalView.mount(terminalHost);
    if (root) void operate(async () => { await listFiles(); await refreshTabs(); });
  });

  function findTreeButton(path) {
    if (!path) return rootLabel;
    return [...tree.querySelectorAll('[data-path]')].find(button => button.dataset.path === path);
  }
  function mountNameRow(list, folder) {
    if (entryRow.hidden || folder !== namePlacement?.folder) return;
    const rows = [...list.children].map(item => item.querySelector(':scope > button')).filter(Boolean);
    const replacing = rows.find(button => button.dataset.path === namePlacement.replace);
    const insertBefore = replacing ?? rows.find(button => button.dataset.directory === 'false');
    list.insertBefore(entryRow, insertBefore?.parentElement ?? null);
    if (replacing) {
      replacing.hidden = true;
      hiddenNameTarget = replacing;
    }
  }
  function dismissName() {
    entryRow.hidden = true;
    entryRow.remove();
    if (hiddenNameTarget) hiddenNameTarget.hidden = false;
    hiddenNameTarget = undefined;
    nameAction = namePlacement = undefined;
  }
  function promptName(label, action, initial = '', placement = {}) {
    dismissName();
    setExplorer(true);
    const folder = placement.folder ?? '';
    namePlacement = { ...placement, folder };
    nameAction = action;
    name.value = initial;
    name.setAttribute('aria-label', label);
    name.title = absolute(folder);
    entryRow.querySelector('i').className = 'ph ph-' + (placement.directory ? 'folder-simple' : 'file-text');
    entryRow.style.setProperty('--tree-depth', folder ? folder.split('/').length + 1 : 1);
    entryRow.hidden = false;
    setExpanded(rootLabel, tree, true);
    const parent = findTreeButton(folder);
    if (parent?.getAttribute('aria-expanded') === 'false') parent.click();
    mountNameRow(parent?.nextElementSibling ?? tree, folder);
    name.focus();
    name.select();
  }
  createForm.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const previous = findTreeButton(namePlacement?.replace ?? namePlacement?.folder);
    dismissName();
    previous?.focus();
  });
  function dismissSearch() {
    searchForm.hidden = true;
    results.hidden = true;
  }
  searchForm.querySelector('[data-editor-dismiss]').addEventListener('click', dismissSearch);
  searchForm.addEventListener('keydown', (event) => { if (event.key === 'Escape') dismissSearch(); });
  createForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = name.value.trim();
    if (!value || !nameAction) return;
    const action = nameAction;
    void operate(async () => {
      await action(value);
      dismissName();
      await listFiles();
    });
  });
  function createIn(folder, directory) {
    promptName((directory ? 'New folder' : 'New file') + ' in ' + (folder || rootLabel.dataset.project), async (entry) => {
      const path = join(folder, entry);
      if (directory) await workspace.mkdir(path);
      else await workspace.write(path, '', null);
      if (folder) expanded.add(folder);
      setExpanded(rootLabel, tree, true);
      if (!directory) await openPath(path);
    }, '', { folder, directory });
  }
  function findIn(folder) {
    setExplorer(true);
    searchBase = folder;
    searchForm.hidden = false;
    results.hidden = true;
    byId('project-search-label').textContent = 'Find in ' + (folder || rootLabel.dataset.project);
    byId('project-search-query').focus();
  }

  async function saveFile(tab = selectedTab()) {
    if (!tab?.editable) return;
    if (tab.untitled) {
      if (!root) { status('Open a workspace folder before saving.'); return; }
      promptName('Save new file as', async (path) => {
        const text = tab.model.getValue();
        const saved = await workspace.write(path, text, null);
        if (saved && tabs.includes(tab)) {
          tab.untitled = false;
          tab.original = tab.text = normalized(saved.content);
          tab.version = saved.version;
          relocateTab(tab, path);
          renderTabs();
        }
      });
      return;
    }
    tab.text = tab.model.getValue();
    const saved = await workspace.write(tab.path, tab.crlf ? tab.text.replaceAll('\n', '\r\n') : tab.text, tab.version);
    tab.original = tab.text = normalized(saved.content);
    tab.version = saved.version;
    renderTabs();
    status(`Saved ${tab.path}.`);
  }


  function attachToDraft(file) {
    checkAttachmentLimits([...attachedFiles, file]);
    addAttachment(file);
    window.relayTabs.withEditorChat();
    promptField.focus();
  }
  function attachCode(editor = surface, useSelection = true) {
    const tab = tabFor(editor);
    if (!tab) return false;
    const selection = useSelection ? editor.getSelection() : null;
    const selected = selection && !selection.isEmpty();
    const label = selected ? tab.path + ' (lines ' + selection.startLineNumber + '–' + selection.endLineNumber + ')' : tab.path;
    const file = new File([selected ? tab.model.getValueInRange(selection) : tab.text], label, { type: 'text/plain' });
    try {
      if (file.size > maxTextAttachment) throw new Error('Select a fragment up to ' + Math.round(maxTextAttachment / 1048576) + ' MB to add it to chat.');
      attachToDraft(file);
      return true;
    } catch (error) {
      status(error.message);
      return false;
    }
  }
  function askCode(editor, question) {
    if (!attachCode(editor)) return;
    const previous = promptField.value;
    promptField.value = previous.trim() ? previous.trimEnd() + '\n\n' + question : question;
    promptField.dispatchEvent(new Event('input', { bubbles: true }));
    if (!previous.trim() && !byId('send-message').disabled) byId('send-message').click();
  }
  const askDialog = byId('editor-ask-dialog');
  function openAsk(editor) {
    askEditor = editor;
    byId('editor-ask-text').value = '';
    askDialog.showModal();
  }
  byId('editor-ask-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const question = byId('editor-ask-text').value.trim();
    if (!question) return;
    askDialog.close();
    askCode(askEditor, question);
  });

  function closeSplit(restoreTab = true) {
    const moved = splitMoved;
    splitMoved = undefined;
    splitSurface?.dispose();
    splitSurface = undefined;
    splitPane.hidden = true;
    delete codeArea.dataset.direction;
    if (moved && restoreTab) activate(moved);
  }

  function splitEditor(direction, tab = selectedTab(), move = false) {
    if (!tab?.model || !tabs.includes(tab)) return;
    const previousIndex = mainTabs().indexOf(tab);
    const wasOnlyInSplit = tab === splitMoved;
    splitMoved = move ? tab : undefined;
    codeArea.dataset.direction = direction;
    splitPane.hidden = false;
    splitSurface ??= createSurface(byId('editor-split'));
    splitSurface.setModel(tab.model);
    byId('editor-split-title').textContent = basename(tab.path);
    if (move && active === tab) {
      const remaining = mainTabs();
      activate(remaining[Math.min(previousIndex, remaining.length - 1)] ?? null);
    } else if (wasOnlyInSplit && !move) activate(tab);
    else renderTabs();
    splitSurface.focus();
  }
  byId('editor-close-split').addEventListener('click', () => closeSplit());

  async function newTextFile() {
    await loadEditor();
    const path = 'Untitled-' + ++untitledCount;
    const model = monaco.editor.createModel('', 'plaintext');
    const tab = { path, model, untitled: true, editable: true, original: '', text: '', version: null };
    tabs.push(tab);
    watchModel(tab);
    activate(tab);
  }
  async function openFileDialog() {
    if (!root) return;
    const file = await workspace.pickFile();
    if (file) await openPath(file);
  }
  function openTerminal(folder = '', newSession = false) {
    showResults(terminalHost, !newSession, !newSession);
    if (newSession) window.relayTerminalView.newSession(folder, basename(folder) || rootLabel.dataset.project || 'Workspace shell');
  }
  async function showTimeline(path) {
    const panel = byId('editor-timeline');
    const heading = document.createElement('strong');
    heading.textContent = basename(path) || rootLabel.dataset.project;
    panel.replaceChildren(heading);
    const history = await window.relayGit.log(path);
    for (const entry of history) {
      const row = document.createElement('div');
      row.textContent = entry.hash + '  ' + entry.subject + '  ·  ' + entry.author + '  ·  ' + entry.when;
      panel.append(row);
    }
    if (!history.length) panel.append(document.createElement('br'), 'No Git revisions for this path.');
    byId('editor-timeline-tab').hidden = false;
    showResults(panel);
  }
  async function addFolderToChat(path) {
    const entries = await workspace.list(path);
    const label = basename(path) || rootLabel.dataset.project;
    const listing = entries.slice(0, 100).map(entry => entry.path + (entry.directory ? '/' : '')).join('\n');
    const text = 'Workspace folder ' + (path || '.') + '\n\n' + listing
      + (entries.length > 100 ? '\n… ' + (entries.length - 100) + ' more entries' : '');
    attachToDraft(new File([text], label + '-folder.txt', { type: 'text/plain' }));
  }
  async function addFileToChat(path) {
    const tab = tabs.find(item => !item.untitled && item.path === path);
    const file = tab?.editable ? { content: tab.text } : await workspace.inspect(path);
    if (typeof file.content === 'string') {
      attachToDraft(new File([file.content], path, { type: 'text/plain' }));
    } else {
      const file = await window.relayViewer.read(path);
      attachToDraft(new File([file.bytes], path));
    }
  }
  async function viewFolderImages(folder) {
    const chosen = root;
    const entries = (await workspace.list(folder)).filter(entry => !entry.directory && imagePattern.test(entry.path));
    if (chosen !== root) return;
    const gallery = document.createElement('div');
    gallery.className = 'editor-gallery';
    for (const entry of entries) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = entry.name;
      item.addEventListener('click', () => void operate(async () => { await openPath(entry.path); if (active?.editable) await showPreview(); }));
      gallery.append(item);
    }
    if (!entries.length) gallery.textContent = 'No images in this folder.';
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = undefined; }
    preview.replaceChildren(gallery);
    previewTab.hidden = false;
    showResults(preview);
  }
  async function writeEditorConfig(folder) {
    const file = join(folder, '.editorconfig');
    const existing = (await workspace.list(folder)).some(item => item.path === file);
    if (!existing) {
      await workspace.write(file, '[*]\ncharset = utf-8\ninsert_final_newline = true\nindent_style = space\nindent_size = 4\n', null);
      await listFiles();
    }
    await openPath(file);
  }
  async function showFile(path, asPreview = false) {
    await openPath(path);
    if (asPreview && active?.editable) await showPreview();
  }

  const action = (label, icon, run, disabled = false, hint = '') => ({ label, icon, run, disabled, hint });
  const inEditor = (operation) => () => operate(operation);
  function explorerActions(path = '', folder = true) {
    const base = folder ? path : parentOf(path);
    const actions = folder ? [
      action('New file…', 'file-plus', () => createIn(path, false)),
      action('New folder…', 'folder-plus', () => createIn(path, true)),
    ] : [
      action('Open file', 'file-text', inEditor(() => showFile(path))),
      action('Open preview', 'eye', inEditor(() => showFile(path, true))),
    ];
    actions.push(action('Reveal in File Explorer', 'folder-open', () => window.relayViewer.reveal(absolute(path))));
    if (folder) actions.push(action('Open in Images Preview', 'images', inEditor(() => viewFolderImages(path))));
    actions.push(action('Open in Integrated Terminal', 'terminal-window', () => openTerminal(base, true)),
      '-', action('Find in Folder…', 'magnifying-glass', () => findIn(base)),
      action('Open Timeline', 'clock-counter-clockwise', inEditor(() => showTimeline(path))),
      action(folder ? 'Add Folder to Chat' : 'Add File to Chat', 'paperclip', inEditor(() => folder ? addFolderToChat(path) : addFileToChat(path))), '-');
    if (folder) {
      actions.push(action('Paste', 'clipboard-text', () => promptName('Paste into ' + (path || rootLabel.dataset.project),
        (name) => workspace.copy(copiedFile, join(path, name)), basename(copiedFile), { folder: path }), !copiedFile));
    } else {
      actions.push(action('Copy File', 'copy', () => { copiedFile = path; status('File copied. Right-click a folder to paste.'); }));
    }
    actions.push(action('Copy Path', 'link', () => navigator.clipboard.writeText(absolute(path))),
      action('Copy Relative Path', 'link-simple', () => navigator.clipboard.writeText(path || '.')));
    if (path) actions.push('-', action('Rename…', 'pencil-simple', () => renameEntry(path), false, 'F2'),
      action('Move to Recycle Bin', 'trash', inEditor(() => trashEntry(path)), false, 'Delete'));
    if (folder) actions.push('-', action('Open Folder…', 'folder-open', () => byId('choose-workspace').click()),
      action('Generate .editorconfig', 'gear', inEditor(() => writeEditorConfig(path))));
    return actions;
  }
  function editorContextMenu(target, event) {
    const cursor = target.closest('#editor-split') ? splitSurface : target.closest('#editor-monaco') ? surface : null;
    const model = cursor?.getModel();
    if (model) {
      if (cursor.getSelection()?.isEmpty() && event.clientX && event.clientY) {
        const hit = cursor.getTargetAtClientPoint(event.clientX, event.clientY);
        if (hit?.position) cursor.setPosition(hit.position);
      }
      const invoke = (id) => () => { cursor.focus(); return cursor.getAction(id)?.run(); };
      const relay = (id) => invoke('relay.editor.' + id);
      const clipboard = async (mode) => {
        const selections = cursor.getSelections();
        if (mode === 'paste') {
          const text = await navigator.clipboard.readText();
          if (cursor.getModel() === model) cursor.executeEdits('clipboard', selections.map(range => ({ range, text })));
        } else {
          const ranges = selections.map(selection => selection.isEmpty()
            ? model.validateRange(new monaco.Range(selection.startLineNumber, 1, selection.startLineNumber + 1, 1)) : selection);
          await navigator.clipboard.writeText(ranges.map(range => model.getValueInRange(range)).join(model.getEOL()));
          if (mode === 'cut' && cursor.getModel() === model) cursor.executeEdits('clipboard', ranges.map(range => ({ range, text: '' })));
        }
        cursor.focus();
      };
      return [
        action('Run Code', 'play', relay('run'), runState?.status === 'running', 'Ctrl+Alt+N'), '-',
        action('Add File to Chat', 'paperclip', relay('attach')),
        action('Open Inline Chat', 'chat-centered-text', relay('ask'), false, 'Ctrl+I'),
        action('Explain', 'lightbulb', relay('explain')),
        action('Review', 'list-checks', relay('review')), '-',
        action('Change All Occurrences', 'selection-all', invoke('editor.action.changeAll'), false, 'Ctrl+F2'),
        action('Refactor…', 'code', invoke('editor.action.refactor'), !cursor.getAction('editor.action.refactor')?.isSupported(), 'Ctrl+Shift+R'),
        action('Dictation in Editor', 'microphone', relay('dictation'), false, 'Ctrl+Alt+V'), '-',
        action('Cut', 'scissors', () => clipboard('cut'), false, 'Ctrl+X'),
        action('Copy', 'copy', () => clipboard('copy'), false, 'Ctrl+C'),
        action('Paste', 'clipboard-text', () => clipboard('paste'), false, 'Ctrl+V'), '-',
        action('Command Palette…', 'terminal-window', invoke('editor.action.quickCommand'), false, 'Ctrl+Shift+P'),
      ];
    }
    if (!root || !target.closest('#editor-explorer') || target.closest('input, form, #project-results')) return null;
    const row = target.closest('[data-directory]');
    if (!row && !target.closest('#editor-project-content')) return null;
    return explorerActions(row?.dataset.path, row?.dataset.directory !== 'false');
  }
  explorer.addEventListener('keydown', (event) => {
    const file = event.target.closest('[data-path]')?.dataset.path;
    if (!file || !['F2', 'Delete'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'F2') renameEntry(file);
    else void operate(() => trashEntry(file));
  });

  function openMenuAt(button, items) {
    const rect = button.getBoundingClientRect();
    window.openRelayContextMenu(items, rect.left, rect.bottom + 3);
  }
  byId('editor-explorer-menu').addEventListener('click', (event) => {
    openMenuAt(event.currentTarget, root ? [...explorerActions(), '-', action('Refresh Files', 'arrow-clockwise', inEditor(async () => {
      await listFiles();
      await refreshTabs();
    }))] : [action('Open Folder…', 'folder-open', () => byId('choose-workspace').click())]);
  });

  const preferences = { editorTabs: 'shown', editorActions: 'right', editorTabLayout: 'comfortable' };
  for (const key of Object.keys(preferences)) filesDialog.dataset[key] = localStorage.getItem('relay-' + key) || preferences[key];
  function setPreference(key, value) {
    filesDialog.dataset[key] = value;
    localStorage.setItem('relay-' + key, value);
  }
  function preferenceActions(key, values) {
    return values.map(([value, label]) => ({
      ...action(label, 'circle', () => setPreference(key, value)), check: filesDialog.dataset[key] === value,
    }));
  }
  async function detachFile(move, tab = selectedTab()) {
    if (!tab || tab.untitled || !tabs.includes(tab)) return;
    if (dirty(tab)) await saveFile(tab);
    await workspace.openEditorWindow(tab.path);
    if (move) closeTab(tab);
  }

  const directions = [['Up', 'arrow-up'], ['Down', 'arrow-down'], ['Left', 'arrow-left'], ['Right', 'arrow-right']];
  function splitActions(tab, move = false) {
    return directions.map(([direction, icon]) => action(move ? direction : 'Split ' + direction, icon,
      () => splitEditor(direction.toLowerCase(), tab, move), !tab?.model));
  }
  function windowActions(tab) {
    return [
      action('Move into New Window', 'arrow-square-out', inEditor(() => detachFile(true, tab)), !tab || tab.untitled),
      action('Copy into New Window', 'copy', inEditor(() => detachFile(false, tab)), !tab || tab.untitled),
    ];
  }
  function fileActions(includeSave = false) {
    const tab = selectedTab();
    return [
      action('New Text File', 'file-plus', inEditor(newTextFile), false, 'Ctrl+N'),
      action('Open File…', 'folder-open', root ? inEditor(openFileDialog) : () => byId('choose-workspace').click(), false, 'Ctrl+P'),
      ...(includeSave ? [
        action('Save', 'floppy-disk', inEditor(() => saveFile(tab)), !tab?.editable, 'Ctrl+S'),
        action('Preview', 'eye', inEditor(() => showPreview(tab)), !tab),
      ] : []),
      '-', action('New Terminal', 'terminal-window', () => openTerminal('', true)), '-',
      ...splitActions(tab),
      ...(includeSave && splitSurface ? [action('Close Split', 'x', () => closeSplit())] : []),
      '-', ...windowActions(tab), '-',
      { label: 'Tab Bar', icon: 'tabs', submenu: preferenceActions('editorTabs', [['shown', 'Show Tabs'], ['hidden', 'Hide Tabs']]) },
      { label: 'Editor Actions Position', icon: 'layout', submenu: preferenceActions('editorActions', [['left', 'Left'], ['right', 'Right']]) },
      '-', { label: 'Configure Tabs', icon: 'sliders-horizontal', submenu: preferenceActions('editorTabLayout',
        [['comfortable', 'Comfortable Tabs'], ['compact', 'Compact Tabs']]) },
    ];
  }
  function tabActions(tab) {
    const group = tab === splitMoved ? [tab] : mainTabs();
    const others = group.filter(item => item !== tab && !item.pinned);
    const right = group.slice(group.indexOf(tab) + 1).filter(item => !item.pinned);
    const saved = group.filter(item => !item.pinned && !item.untitled && !dirty(item));
    const allUnpinned = group.filter(item => !item.pinned);
    const closeGroup = (label, icon, items) => action(label, icon, () => closeTabs(items), !items.length);
    const reopen = tab.editable
      ? [action('Text Editor', 'code', () => {
        if (tab === splitMoved) splitSurface.focus();
        else activate(tab);
        if (selectedResult === preview) hideResults();
      })]
      : [action('File Viewer', 'file-text', () => { void window.openFileViewer?.(tab.path); })];
    reopen.push(action('Preview', 'eye', inEditor(() => {
      if (tab !== splitMoved) activate(tab);
      return showPreview(tab);
    })));
    return [
      action('Close', 'x', () => closeTab(tab), false, 'Ctrl+F4'),
      closeGroup('Close Others', 'squares-four', others),
      closeGroup('Close to the Right', 'arrow-right', right),
      closeGroup('Close Saved', 'floppy-disk', saved),
      closeGroup('Close All', 'x-square', allUnpinned),
      '-', { label: 'Reopen Editor With…', icon: 'file-text', submenu: reopen },
      '-', action('Keep Open', 'bookmark', undefined, true),
      action(tab.pinned ? 'Unpin' : 'Pin', 'push-pin', () => { tab.pinned = !tab.pinned; renderTabs(); }),
      '-', action('Split Right', 'columns', () => splitEditor('right', tab), !tab.model),
      { label: 'Split & Move', icon: 'arrows-out', disabled: !tab.model || tab === splitMoved, submenu: splitActions(tab, true) },
      '-', ...windowActions(tab),
    ];
  }
  const fileActionsButton = byId('editor-file-actions');
  fileActionsButton.addEventListener('click', () => window.relayMenu.open(fileActions(true), fileActionsButton));

  fileActionsButton.closest('.editor-toolbar').addEventListener('contextmenu', (event) => {
    const tab = tabForRow.get(event.target.closest('.editor-tab'));
    if (!tab && event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    window.relayMenu.open(tab ? tabActions(tab) : fileActions(), null, { x: event.clientX, y: event.clientY });
  });
  const moreActions = byId('editor-more-actions');
  moreActions.addEventListener('click', () => {
    const completion = window.relayEditorCompletion;
    const tab = selectedTab();
    const view = tab === splitMoved ? splitSurface : surface;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'completion-switch';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', 'Inline suggestions');
    toggle.setAttribute('aria-checked', String(completion.enabled()));
    toggle.addEventListener('click', () => {
      completion.toggle();
      toggle.setAttribute('aria-checked', String(completion.enabled()));
      const trigger = byId('editor-trigger-suggestion');
      if (trigger) trigger.disabled = !view?.getModel() || !completion.enabled();
    });
    window.relayMenu.open([
      { ...action('Completion Model…', 'sparkle', () => { void completion.open(); }, false, completion.label()), trailing: toggle },
      { ...action('Trigger Inline Suggestion', 'lightbulb', () => {
        view.focus();
        view.trigger('relay', 'editor.action.inlineSuggest.trigger');
      }, !view?.getModel() || !completion.enabled()), id: 'editor-trigger-suggestion' },
      action('Problems', 'warning', () => showResults(problems)),
      ...(tab ? ['-', ...tabActions(tab)] : []),
    ], moreActions);
  });

  splitPane.querySelector('header').addEventListener('contextmenu', (event) => {
    if (!splitMoved || event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    window.relayMenu.open(tabActions(splitMoved), null, { x: event.clientX, y: event.clientY });
  });

  function relocateTab(tab, path) {
    const previous = tab.model;
    tab.path = path;
    if (previous) {
      tab.model = monaco.editor.createModel(previous.getValue(), undefined, monaco.Uri.file(root + '/' + path));
      watchModel(tab);
      if (tab === active) surface.setModel(tab.model);
      if (previous === splitSurface?.getModel()) {
        splitSurface.setModel(tab.model);
        byId('editor-split-title').textContent = basename(path);
      }
      previous.dispose();
    }
    if (tab === selectedTab()) editor.dataset.path = path;
  }
  function renameEntry(path) {
    const parent = parentOf(path);
    promptName('Rename ' + basename(path), async (label) => {
      if (label === basename(path)) return;
      if (/[\\/]/.test(label)) throw new Error('Enter a file or folder name.');
      const destination = join(parent, label);
      await workspace.move(path, destination);
      for (const tab of tabs) if (!tab.untitled && within(tab.path, path)) relocateTab(tab, destination + tab.path.slice(path.length));
      for (const open of [...expanded]) {
        if (!within(open, path)) continue;
        expanded.delete(open);
        expanded.add(destination + open.slice(path.length));
      }
      renderTabs();
      status('Renamed to ' + destination);
    }, basename(path), { folder: parent, replace: path, directory: findTreeButton(path)?.dataset.directory === 'true' });
  }
  async function trashEntry(path) {
    const affected = tabs.filter((tab) => !tab.untitled && within(tab.path, path));
    const warning = affected.some(dirty) ? ' Unsaved edits will be discarded.' : '';
    if (!await window.relayConfirm(path + warning, { title: 'Move to the Recycle Bin?', ok: 'Move', danger: true })) return;
    await workspace.trash(path);
    for (const tab of affected) {
      tab.original = tab.text;
      closeTab(tab);
    }
    await listFiles();
    status('Moved to the Recycle Bin.');
  }

  function markerKind(marker) {
    if (marker.severity === monaco.MarkerSeverity.Error) return 'error';
    return marker.severity === monaco.MarkerSeverity.Warning ? 'warning' : 'info';
  }
  function drawProblems(view) {
    const layer = problemLayers.get(view);
    if (!layer) return;
    const model = view.getModel();
    const markers = model ? monaco.editor.getModelMarkers({ resource: model.uri }) : [];
    const byLine = new Map();
    for (const marker of markers) {
      if (marker.startLineNumber < 1 || marker.startLineNumber > model.getLineCount()) continue;
      const previous = byLine.get(marker.startLineNumber);
      if (!previous || marker.severity > previous.severity) byLine.set(marker.startLineNumber, marker);
    }
    layer.set([...byLine.values()].map(marker => {
      const line = marker.startLineNumber;
      const column = model.getLineMaxColumn(line);
      const kind = markerKind(marker);
      return { range: new monaco.Range(line, column, line, column), options: {
        isWholeLine: true, showIfCollapsed: true, className: 'relay-diagnostic-line-' + kind,
        after: window.relayEditorCompletion.appearsOnLine(model, line) ? null : {
          content: '\u00a0\u00a0\u00a0\u00a0' + marker.message.replace(/\s+/g, ' ').slice(0, 180),
          inlineClassName: 'relay-diagnostic-inline-' + kind, cursorStops: monaco.editor.InjectedTextCursorStops.None,
        },
      } };
    }));
  }

  function problemIcon(name, kind) {
    const icon = document.createElement('i');
    icon.className = 'ph ph-' + name + (kind ? ' editor-problem-' + kind : '');
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }
  function renderProblems() {
    drawProblems(surface);
    drawProblems(splitSurface);
    const groups = [];
    let count = 0;
    for (const tab of tabs) {
      if (!tab.model) continue;
      const markers = monaco.editor.getModelMarkers({ resource: tab.model.uri })
        .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn || b.severity - a.severity);
      if (!markers.length) continue;
      count += markers.length;
      const group = document.createElement('details');
      group.className = 'editor-problem-file';
      group.open = !collapsedProblems.has(tab);
      group.addEventListener('toggle', () => {
        if (group.open) collapsedProblems.delete(tab);
        else collapsedProblems.add(tab);
      });
      const heading = document.createElement('summary');
      const badge = document.createElement('span');
      badge.className = 'editor-problem-count';
      badge.textContent = String(markers.length);
      heading.append(problemIcon('caret-right'), problemIcon(fileIcon(tab.path)[0]), tab.path, badge);
      group.append(heading);

      for (const marker of markers) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'editor-problem';
        const kind = markerKind(marker);
        const label = document.createElement('span');
        label.textContent = marker.message;
        const meta = document.createElement('small');
        const code = typeof marker.code === 'object' ? marker.code.value : marker.code;
        meta.textContent = [marker.source, code ? '(' + code + ')' : '', '[Ln ' + marker.startLineNumber + ', Col ' + marker.startColumn + ']'].filter(Boolean).join(' ');
        row.append(problemIcon({ error: 'x-circle', warning: 'warning', info: 'info' }[kind], kind), label, meta);
        row.addEventListener('click', () => {
          const view = tab === splitMoved ? splitSurface : surface;
          if (tab !== splitMoved) activate(tab);
          goToLine(marker.startLineNumber, view, marker.startColumn);
        });
        group.append(row);
      }
      groups.push(group);
    }
    byId('editor-problems-tab').textContent = count ? 'Problems (' + count + ')' : 'Problems';
    if (!count) {
      const empty = document.createElement('p');
      empty.className = 'editor-problem-empty';
      empty.textContent = 'No problems in open files.';
      groups.push(empty);
    }
    problems.replaceChildren(...groups);
  }

  function diagnostics(tab, text) {
    if (!tab?.model || !tabs.includes(tab)) return;
    const name = tab.path.split('/').at(-1);
    const marks = [];
    for (const row of text.split('\n')) {
      const found = /^(?:\s*-->\s*)?(.+?):(\d+)(?::(\d+))?:\s*(.*)/.exec(row)
        ?? (/^\s*File "(.+)", line (\d+)/.exec(row)?.concat('', 'Python reported an error on this line'));
      if (!found || found[1].replaceAll('\\', '/').split('/').at(-1) !== name) continue;
      const line = Number(found[2]), column = Number(found[3]) || 1;
      marks.push({ startLineNumber: line, endLineNumber: line, startColumn: column, endColumn: column + 1,
        severity: /warning/i.test(found[4]) ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
        source: 'Compiler', message: found[4] || 'See compiler output for details.' });
    }
    monaco.editor.setModelMarkers(tab.model, 'relay-toolchain', marks.slice(0, 100));
  }

  async function showPreview(tab = selectedTab()) {
    if (!tab) return;
    const ext = tab.path.split('.').at(-1).toLowerCase();
    const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf' };
    let blob;
    const node = document.createElement('div');
    if (tab.editable && ['html', 'htm'].includes(ext)) {
      const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'">';
      blob = new Blob([policy, tab.model.getValue()], { type: 'text/html' });
    } else if (tab.editable && ['md', 'markdown'].includes(ext)) {
      renderMessage(node, tab.model.getValue());
    } else if (Object.hasOwn(types, ext)) {
      const file = await window.relayViewer.read(tab.path);
      blob = new Blob([file.bytes], { type: types[ext] });
    } else if (tab.editable) node.textContent = tab.model.getValue();
    else {
      const button = document.createElement('button');
      button.className = 'action-button';
      button.textContent = 'Open in file viewer';
      button.addEventListener('click', () => void window.openFileViewer?.(tab.path));
      node.append(button);
    }
    if (active !== tab && splitMoved !== tab) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = blob ? URL.createObjectURL(blob) : undefined;
    if (previewUrl) {
      const image = types[ext]?.startsWith('image/');
      const view = document.createElement(image ? 'img' : 'iframe');
      view.setAttribute(image ? 'alt' : 'title', tab.path);
      if (!image) view.setAttribute('sandbox', '');
      view.src = previewUrl;
      node.append(view);
    }
    preview.replaceChildren(node);
    previewTab.hidden = false;
    showResults(preview);
  }

  function syncRunButtons() {
    const running = runState?.status === 'running';
    byId('editor-run').hidden = !selectedTab()?.editable || running;
    byId('editor-stop').hidden = !running;
  }

  function pollRun() {
    if (!runState) return;
    const current = runState;
    void processes.output(current.id).then((result) => {
      if (runState !== current) return;
      current.text = result.text;
      current.status = result.status;
      output.textContent = result.text + (result.status === 'running' ? '' : `\n\n${result.status === 'stopped' ? 'Stopped' : 'Exit code ' + result.exitCode}`);
      output.scrollTop = output.scrollHeight;
      if (result.status !== 'running') {
        diagnostics(current.tab, result.text);
        syncRunButtons();
      } else runTimer = setTimeout(pollRun, 300);
    }).catch((error) => {
      if (runState !== current) return;
      status(aiError(error));
      current.status = 'error';
      syncRunButtons();
    });
  }

  async function startRun(check, tab = selectedTab()) {
    if (!tab?.editable || runState?.status === 'running') return;
    if (!check && !command.value.trim() && /\.html?$/i.test(tab.path)) return showPreview(tab);
    if (check && /\.(?:html?|css|scss|less|json|tsx?)$/i.test(tab.path)) { showResults(problems); return; }
    if (tab.untitled) {
      await saveFile(tab);
      return;
    }
    if (dirty(tab)) await saveFile(tab);
    const result = await processes.runFile({ file: tab.path, check, command: command.value });
    clearTimeout(runTimer);
    runState = { ...result, tab, root };
    syncRunButtons();
    output.textContent = result.name + '…';
    showResults(output);
    pollRun();
  }
  byId('editor-run').addEventListener('click', () => void operate(() => startRun(false)));
  byId('editor-stop').addEventListener('click', () => {
    if (runState) void processes.stop(runState.id).catch(error => status(aiError(error)));
  });

  window.relayChanges?.onUpdated(() => { if (!filesDialog.hidden && root) void operate(refreshTabs); });
  function relativeToRoot(file) {
    if (!root) return String(file).replaceAll('\\', '/').replace(/^\.\//, '');
    const project = root.replaceAll('\\', '/').replace(/\/$/, '');
    const requested = String(file).replaceAll('\\', '/');
    const compare = (value) => (/^[a-z]:/i.test(project) || project.startsWith('//') ? value.toLowerCase() : value);
    return compare(requested).startsWith(compare(project) + '/')
      ? requested.slice(project.length + 1)
      : requested.replace(/^\.\//, '');
  }
  async function openFromChat(file) {
    if (!window.relayTabs.hasEditorChatSplit()) return false;
    await workspaceReady;
    // The editor only holds files of the project; a linked file elsewhere opens in the viewer.
    if (/^(?:[a-z]:|\/)/i.test(relativeToRoot(file))) return false;
    return (await operate(async () => {
      if (!window.relayTabs.hasEditorChatSplit()) return false;
      window.hideViewerNow?.();
      await openPath(relativeToRoot(file));
      return true;
    }, true)) ?? true;
  }

  window.relayEditor = { contextMenu: editorContextMenu, confirmWorkspaceChange: canDiscardAll,
    fileEdited, openFromChat,
    openFromWindow: async (file, line) => { await workspaceReady; await openPath(relativeToRoot(file), line); return true; },
    context: () => root && (active || runState?.root === root) ? {
    root, path: active?.path, line: active?.model ? surface.getPosition()?.lineNumber : undefined,
    ...(runState?.root === root && { run: { id: runState.id, status: runState.status, path: runState.tab.path, output: runState.text?.slice(-1800) } }),
  } : undefined };

  // ----- Project search -----
  byId('project-search').addEventListener('submit', (event) => {
    event.preventDefault();
    void operate(async () => {
      const found = await workspace.search(byId('project-search-query').value.trim(), byId('project-search-glob').value, searchBase);
      results.hidden = false;
      const summary = document.createElement('li');
      summary.className = 'search-summary';
      summary.textContent = found.matches.length
        ? `${found.matches.length}${found.truncated ? '+' : ''} matches in ${found.files_searched} files searched`
        : `No matches in ${found.files_searched} files searched.`;
      results.replaceChildren(summary, ...found.matches.map((match) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const where = document.createElement('b');
        where.textContent = `${match.path}:${match.line}`;
        button.append(where, document.createTextNode(' ' + match.text));
        button.addEventListener('click', () => void operate(() => openPath(match.path, match.line)));
        item.append(button);
        return item;
      }));
    });
  });
})();
