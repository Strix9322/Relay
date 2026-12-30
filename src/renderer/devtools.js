// Project tools dialog: review/undo agent changes, git, and background processes.
(() => {
  const byId = (id) => document.getElementById(id);
  const dialog = byId('dev-dialog');
  const statusLine = byId('dev-status');
  const changes = window.relayChanges;
  const git = window.relayGit;
  const processes = window.relayProcesses;

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  }
  const message = (text, isError = false) => {
    statusLine.textContent = text;
    statusLine.hidden = !text;
    statusLine.dataset.error = String(Boolean(text) && isError);
  };
  const guard = (work) => async (...args) => {
    message('');
    try { return await work(...args); } catch (error) { message(aiError(error), true); }
  };
  const timeText = (time) => new Date(time).toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  function showDiff(target, hunks, text) {
    target.replaceChildren();
    const add = (line, className) => target.append(el('span', { class: className }, line + '\n'));
    if (typeof text === 'string') {
      for (const line of text.split('\n')) add(line, { '+': 'diff-added', '-': 'diff-removed', '@': 'diff-location' }[line[0]] ?? '');
      return;
    }
    if (!hunks?.length) { target.textContent = 'No text changes to show.'; return; }
    for (const hunk of hunks) {
      add(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`, 'diff-location');
      for (const line of hunk.lines) add(line, { '+': 'diff-added', '-': 'diff-removed', '\\': 'diff-location' }[line[0]] ?? '');
    }
  }

  // ----- Tabs -----
  let tab = 'dev-changes';
  function selectTab(pane) {
    tab = pane;
    for (const button of dialog.querySelectorAll('.dev-tabs [role="tab"]')) {
      const selected = button.dataset.pane === pane;
      button.setAttribute('aria-selected', String(selected));
      byId(button.dataset.pane).hidden = !selected;
    }
    message('');
    refresh();
  }
  for (const button of dialog.querySelectorAll('.dev-tabs [role="tab"]')) button.addEventListener('click', () => selectTab(button.dataset.pane));
  const refresh = () => ({ 'dev-changes': loadChanges, 'dev-git': loadGit, 'dev-processes': loadProcesses })[tab]();
  document.querySelector('[data-dialog="dev-dialog"]').addEventListener('click', refresh);

  // ----- Changes -----
  const select = byId('checkpoint-select');
  const changesList = byId('changes-list');
  const changesDiff = byId('changes-diff');
  const summary = byId('changes-summary');
  let current = null; // result of changes.compare
  let chosen = '';
  const composerChanges = byId('composer-changes');
  let summaryVersion = 0;

  function showComposerChanges(result) {
    // The checkpoint belongs to the workspace, not to a chat: only the files this chat's agent changed are counted.
    const files = window.relayChatChanges.ownChanges(currentConversation, result?.changes);
    composerChanges.hidden = !files.length || !hasMessages(currentConversation) || !currentConversation.edited;
    if (composerChanges.hidden) return;
    const count = files.length;
    byId('composer-changes-files').textContent = `${count}${result.truncated ? '+' : ''} file${count === 1 ? '' : 's'} changed`;
    byId('composer-changes-add').textContent = '+' + files.reduce((sum, item) => sum + item.add, 0);
    byId('composer-changes-del').textContent = '−' + files.reduce((sum, item) => sum + item.del, 0);
  }

  composerChanges.addEventListener('click', () => {
    chosen = currentConversation.changesBase ?? '';
    if (!dialog.open) dialog.showModal();
    selectTab('dev-changes');
  });

  const loadChanges = guard(async () => {
    const checkpoints = await changes.list();
    if (!checkpoints.some((item) => item.id === chosen)) chosen = checkpoints[0]?.id ?? '';
    select.replaceChildren(...checkpoints.map((item) => el('option', { value: item.id }, `${timeText(item.time)} · ${item.label}`)));
    select.value = chosen;
    changesDiff.replaceChildren();
    if (!chosen) {
      current = null;
      summary.textContent = 'No checkpoints yet. One is saved automatically before each agent turn in Review or Auto mode.';
      changesList.replaceChildren();
      byId('changes-keep-all').disabled = byId('changes-undo-all').disabled = true;
      setCount(0);
      return;
    }
    current = await changes.compare(chosen);
    renderChanges();
  });

  function setCount(number) {
    const badge = byId('dev-changes-count');
    badge.hidden = !number;
    badge.textContent = number;
    byId('open-dev-tools').dataset.pending = String(number > 0);
  }

  function renderChanges() {
    const list = current.changes;
    const add = list.reduce((sum, item) => sum + item.add, 0);
    const del = list.reduce((sum, item) => sum + item.del, 0);
    summary.textContent = list.length
      ? `${list.length} file${list.length === 1 ? '' : 's'} changed since “${current.label}” (+${add} −${del})${current.truncated ? ' — only the first files are shown' : ''}. Changes made by commands are included; only files up to 256 KB can be restored.`
      : `No changes since “${current.label}”.`;
    byId('changes-keep-all').disabled = byId('changes-undo-all').disabled = !list.length;
    setCount(list.length);
    changesList.replaceChildren(...list.map((item) => el('li', { class: 'dev-row' },
      el('button', { type: 'button', class: 'dev-row-main', onclick: guard(async (click) => {
        for (const row of changesList.children) row.dataset.selected = 'false';
        click.currentTarget.parentElement.dataset.selected = 'true';
        const diff = await changes.diff(chosen, item.path);
        if (diff.binary) changesDiff.textContent = 'Binary or non-text file.'; else showDiff(changesDiff, diff.hunks);
      }) }, el('span', { class: 'chip', 'data-status': item.status }, item.status[0].toUpperCase()), el('span', { class: 'dev-path' }, item.path),
      item.text ? el('small', {}, `+${item.add} −${item.del}`) : el('small', {}, item.restorable ? 'binary' : 'too large to undo')),
      el('button', { type: 'button', class: 'action-button small', title: 'Keep this version', onclick: guard(async () => { await changes.accept(chosen, [item.path]); await loadChanges(); }) }, 'Keep'),
      el('button', { type: 'button', class: 'action-button small', disabled: !item.restorable, title: item.restorable ? 'Restore the checkpoint version' : 'This file is too large to restore',
        onclick: guard(async () => { await undo([item.path]); }) }, 'Undo'))));
  }

  async function undo(paths) {
    const names = paths.length === 1 ? paths[0] : `${paths.length} files`;
    if (!await window.relayConfirm('Edits made after the checkpoint will be lost (removed files go to the Recycle Bin).', { title: `Restore ${names} to the checkpoint?`, ok: 'Restore', danger: true })) return;
    const result = await changes.revert(chosen, paths);
    message(`Restored ${result.restored}, removed ${result.removed}${result.skipped.length ? `, skipped ${result.skipped.length} (too large)` : ''}.`);
    await loadChanges();
    refreshOpenFiles();
  }
  // Open editor tabs read the disk again when the files dialog is shown, so nothing else is needed here.
  const refreshOpenFiles = () => {};

  select.addEventListener('change', () => { chosen = select.value; void loadChanges(); });
  byId('checkpoint-refresh').addEventListener('click', loadChanges);
  byId('checkpoint-create').addEventListener('click', guard(async () => {
    chosen = await changes.create('Manual checkpoint');
    await loadChanges();
    message('Checkpoint saved.');
  }));
  byId('changes-undo-all').addEventListener('click', guard(() => undo(current.changes.filter((item) => item.restorable).map((item) => item.path))));
  byId('changes-keep-all').addEventListener('click', guard(async () => {
    await changes.accept(chosen, current.changes.map((item) => item.path));
    await loadChanges();
  }));
  changes.onUpdated(() => {
    if (dialog.open && tab === 'dev-changes') void loadChanges();
    void quietCount();
  });
  const quietCount = async () => {
    const version = ++summaryVersion;
    try {
      const checkpoints = await changes.list();
      const [latest] = checkpoints;
      const result = latest ? await changes.compare(latest.id) : null;
      // The chat counts from before its own first edit, even when another chat has saved a newer checkpoint since.
      const base = checkpoints.find((item) => item.id === currentConversation.changesBase);
      const own = base && base.id !== latest.id ? await changes.compare(base.id) : result;
      if (version !== summaryVersion) return;
      setCount(result?.changes.length ?? 0);
      showComposerChanges(own);
    } catch {
      if (version === summaryVersion) showComposerChanges(null);
    }
  };
  // While the agent works, the pill above the composer follows its edits (at most a few refreshes per second).
  let liveTimer = 0;
  window.refreshComposerChanges = () => {
    if (liveTimer) return;
    liveTimer = setTimeout(() => { liveTimer = 0; void quietCount(); }, 600);
  };
  // Called while a chat's agent writes files (and once when it ends).
  const noting = new Map();
  window.noteChatChanges = (turn, now = false) => {
    const chat = turn.owner;
    if (!chat) return;
    const note = async () => {
      noting.delete(turn);
      try {
        const checkpoints = await changes.list();
        // Newest first: the last one that is not older than the turn is the one saved for it.
        const own = checkpoints.filter((item) => item.time >= turn.wallStart - 2000).at(-1);
        if (own && !checkpoints.some((item) => item.id === chat.changesBase)) chat.changesBase = own.id;
        if (own && !turn.shared) for (const change of (await changes.compare(checkpoints[0].id)).changes) window.relayChatChanges.noteFile(chat, change.path);
        saveConversations();
      } catch { /* the pill is a convenience */ }
      void quietCount();
    };
    clearTimeout(noting.get(turn));
    if (now) void note(); else noting.set(turn, setTimeout(note, 600));
  };
  window.relayWorkspace.onChanged(() => { showComposerChanges(null); void quietCount(); });
  document.addEventListener('relay:conversation', () => { showComposerChanges(null); void quietCount(); });
  void quietCount();

  // ----- Git -----
  const gitFiles = byId('git-files');
  const gitDiff = byId('git-diff');
  let gitState = null;
  const gitSelected = { path: '', staged: false, untracked: false };

  const loadGit = guard(async () => {
    gitState = await git.status();
    byId('git-norepo').hidden = gitState.repo;
    byId('git-repo').hidden = !gitState.repo;
    if (!gitState.repo) return;
    const branches = await git.branches();
    byId('git-branch').replaceChildren(...branches.map((item) => el('option', { value: item.name, selected: item.current }, item.name)));
    if (!branches.length) byId('git-branch').replaceChildren(el('option', {}, gitState.branch || '(no commits yet)'));
    byId('git-sync').textContent = [gitState.upstream && `↑${gitState.ahead} ↓${gitState.behind} ${gitState.upstream}`, gitState.outside && `${gitState.outside} changes outside this folder`].filter(Boolean).join(' · ');
    const rows = [];
    for (const file of gitState.files) {
      const staged = Boolean(file.index);
      const unstaged = Boolean(file.worktree);
      const code = file.untracked ? 'U' : (file.index || file.worktree);
      rows.push(el('li', { class: 'dev-row' },
        el('button', { type: 'button', class: 'dev-row-main', onclick: guard(async (click) => {
          for (const row of gitFiles.children) row.dataset.selected = 'false';
          click.currentTarget.parentElement.dataset.selected = 'true';
          Object.assign(gitSelected, { path: file.path, staged: staged && !unstaged, untracked: file.untracked });
          showDiff(gitDiff, null, (await git.diff(file.path, staged && !unstaged, file.untracked)).text || '(no differences)');
        }) }, el('span', { class: 'chip', 'data-status': code }, code), el('span', { class: 'dev-path' }, file.path), el('small', {}, staged && unstaged ? 'staged + changes' : staged ? 'staged' : 'unstaged')),
        staged ? el('button', { type: 'button', class: 'action-button small', onclick: guard(async () => { await git.unstage([file.path]); await loadGit(); }) }, 'Unstage')
          : el('button', { type: 'button', class: 'action-button small', onclick: guard(async () => { await git.stage([file.path]); await loadGit(); }) }, 'Stage'),
        el('button', { type: 'button', class: 'action-button small', title: file.untracked ? 'Move to the Recycle Bin' : 'Discard all changes to this file', onclick: guard(async () => {
          if (!await window.relayConfirm(file.untracked ? file.path : `${file.path}\nThis cannot be undone.`, file.untracked
            ? { title: 'Move to the Recycle Bin?', ok: 'Move', danger: true } : { title: 'Discard all changes?', ok: 'Discard', danger: true })) return;
          await git.discard(file.path, file.untracked);
          await loadGit();
        }) }, 'Discard')));
    }
    gitFiles.replaceChildren(...(rows.length ? rows : [el('li', { class: 'dev-empty-row' }, 'Working tree clean.')]));
    gitDiff.replaceChildren();
    const worktrees = await git.worktrees();
    byId('git-worktrees').replaceChildren(...worktrees.map((item) => el('li', { class: 'dev-row' },
      el('span', { class: 'dev-row-main static' }, el('span', { class: 'dev-path' }, item.branch || '(bare)'), el('small', {}, item.path + (item.current ? ' · current' : ''))),
      item.current ? null : el('button', { type: 'button', class: 'action-button small', onclick: guard(async () => { await git.worktreeOpen(item.path); message('Opened ' + item.path); await loadGit(); }) }, 'Open'),
      worktrees.indexOf(item) === 0 || item.current ? null : el('button', { type: 'button', class: 'action-button small', onclick: guard(async () => {
        if (!await window.relayConfirm(`${item.path}\nIts branch is kept.`, { title: 'Remove this worktree?', ok: 'Remove', danger: true })) return;
        await git.worktreeRemove(item.path);
        await loadGit();
      }) }, 'Remove'))));
    byId('git-log').replaceChildren(...(await git.log()).map((item) => el('li', { class: 'dev-row' },
      el('span', { class: 'dev-row-main static' }, el('code', {}, item.hash), el('span', { class: 'dev-path' }, item.subject), el('small', {}, `${item.author} · ${item.when}`)))));
  });

  byId('git-init').addEventListener('click', guard(async () => { await git.init(); await loadGit(); }));
  byId('git-refresh').addEventListener('click', loadGit);
  byId('git-branch').addEventListener('change', guard(async () => { await git.checkout(byId('git-branch').value); await loadGit(); }));
  byId('git-new-branch').addEventListener('submit', guard(async (event) => {
    event.preventDefault();
    await git.createBranch(byId('git-new-branch-name').value.trim());
    byId('git-new-branch-name').value = '';
    await loadGit();
  }));
  for (const [id, action, label] of [['git-fetch', 'fetch', 'Fetched.'], ['git-pull', 'pull', 'Pulled.'], ['git-push', 'push', 'Pushed.']]) {
    byId(id).addEventListener('click', guard(async () => {
      const button = byId(id);
      button.disabled = true;
      message('Working…');
      try { await git[action](); message(label); } finally { button.disabled = false; }
      await loadGit();
    }));
  }
  byId('git-commit').addEventListener('submit', guard(async (event) => {
    event.preventDefault();
    const all = event.submitter?.value === 'all';
    if (!all && !gitState.files.some((file) => file.index)) throw new Error('Stage some changes first, or use “Stage all and commit”.');
    const text = byId('git-message').value;
    const summaryLine = await git.commit(text, all);
    byId('git-message').value = '';
    message('Committed ' + summaryLine);
    await loadGit();
  }));
  byId('git-new-worktree').addEventListener('submit', guard(async (event) => {
    event.preventDefault();
    const folder = await git.worktreeAdd(byId('git-new-worktree-name').value.trim());
    byId('git-new-worktree-name').value = '';
    message('Created ' + folder);
    await loadGit();
  }));
  git.onChanged(() => { if (dialog.open && tab === 'dev-git') void loadGit(); });

  // ----- Processes -----
  const processList = byId('process-list');
  const processOutput = byId('process-output');
  const processActions = byId('process-actions');
  let known = [];
  let viewing = '';
  let shown = 0;
  let pollTimer = 0;

  function renderProcesses() {
    const running = known.filter((item) => item.status === 'running').length;
    const badge = byId('dev-processes-count');
    badge.hidden = !running;
    badge.textContent = running;
    processList.replaceChildren(...(known.length ? known.map((item) => el('li', { class: 'dev-row', 'data-selected': String(item.id === viewing) },
      el('button', { type: 'button', class: 'dev-row-main', onclick: () => { viewing = item.id; shown = 0; processOutput.textContent = ''; renderProcesses(); void pollOutput(); } },
        el('span', { class: 'chip', 'data-status': item.status }, item.status === 'running' ? '●' : '○'), el('span', { class: 'dev-path' }, item.name),
        el('small', {}, item.status === 'running' ? 'running' : `${item.status}${item.exitCode === null ? '' : ' (' + item.exitCode + ')'}`))))
      : [el('li', { class: 'dev-empty-row' }, 'No background processes. Start a dev server above, or let the agent start one.')]));
    const item = known.find((entry) => entry.id === viewing);
    processActions.hidden = !item;
    if (!item) return;
    processActions.replaceChildren(
      ...item.urls.map((url) => el('button', { type: 'button', class: 'action-button', onclick: guard(() => openUrl(url)) }, 'Open ' + url)),
      item.status === 'running' ? el('button', { type: 'button', class: 'action-button', onclick: guard(async () => { await processes.stop(item.id); }) }, 'Stop')
        : el('button', { type: 'button', class: 'action-button', onclick: guard(async () => { await processes.forget(item.id); viewing = ''; processOutput.textContent = ''; await loadProcesses(); }) }, 'Remove'));
  }

  async function openUrl(url) {
    dialog.close();
    const panel = byId('browser-panel');
    if (panel.hidden) byId('toggle-browser').click();
    await window.relayBrowser.open(url);
  }

  async function pollOutput() {
    if (!viewing || !dialog.open || tab !== 'dev-processes') return;
    try {
      const result = await processes.output(viewing, shown || undefined);
      if (!shown) processOutput.textContent = result.text; else if (result.text) processOutput.textContent += result.text;
      shown = result.total;
      processOutput.scrollTop = processOutput.scrollHeight;
    } catch { /* the process was removed */ }
  }

  const loadProcesses = guard(async () => {
    known = await processes.list();
    if (!known.some((item) => item.id === viewing)) { viewing = known.at(-1)?.id ?? ''; shown = 0; processOutput.textContent = ''; }
    renderProcesses();
    await pollOutput();
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (dialog.open && tab === 'dev-processes') void pollOutput(); else clearInterval(pollTimer); }, 1000);
  });
  dialog.addEventListener('close', () => clearInterval(pollTimer));
  byId('process-start').addEventListener('submit', guard(async (event) => {
    event.preventDefault();
    const input = byId('process-command');
    const started = await processes.start(input.value.trim(), input.value.trim().slice(0, 40));
    input.value = '';
    viewing = started.id;
    shown = 0;
    processOutput.textContent = '';
    await loadProcesses();
  }));
  processes.onChanged((list) => { known = list; renderProcesses(); });
  void processes.list().then((list) => { known = list; renderProcesses(); }).catch(() => {});
})();
