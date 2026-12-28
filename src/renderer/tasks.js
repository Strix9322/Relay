// The task list of an agent (Claude Code's TodoWrite, Codex's plan, Relay's update_tasks): a card in the chat, in the
// agent's reply between its message and its activity ("Using Shell"), with a check for what is done, a spinner on the task in progress and a count. It belongs
// to the conversation (it comes back with it) and clears itself when a new message follows a finished list.
(() => {
  const list = document.getElementById('task-list');
  if (!list) return;
  let collapsed = false;
  let shown = [];
  let targetRow = null;

  const normalize = (tasks) => (Array.isArray(tasks) ? tasks : []).slice(0, 30).map((task) => {
    const content = String(task?.content ?? '').trim().slice(0, 200);
    const status = task?.status === 'completed' ? 'completed' : task?.status === 'in_progress' || task?.status === 'inProgress' ? 'in_progress' : 'pending';
    return content ? { content, status, ...(task?.active ? { active: String(task.active).slice(0, 200) } : {}) } : null;
  }).filter(Boolean);

  // The working view only: the other chat columns are copies with the same ids.
  const ownRows = () => [...document.querySelectorAll('.workspace > main #chat-log .chat-message.assistant')];

  // The card stays anchored to the reply that created/updated it, so a later turn without tasks never steals it.
  function place() {
    if (list.hidden) return;
    let row = targetRow?.isConnected ? targetRow : null;
    if (!row) {
      const rows = ownRows();
      const savedIndex = typeof currentConversation !== 'undefined' ? currentConversation?.todoRowIndex : undefined;
      row = Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < rows.length ? rows[savedIndex] : rows[rows.length - 1];
      targetRow = row ?? null;
    }
    const body = row?.querySelector(':scope > .message-body');
    if (!body) { list.hidden = true; return; }
    if (list.parentNode !== row || list.previousElementSibling !== body) body.after(list);
  }

  function buildTaskItems(tasks, isCollapsed, onToggle) {
    const done = tasks.filter((task) => task.status === 'completed').length;
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'task-head';
    head.setAttribute('aria-expanded', String(!isCollapsed));
    const title = document.createElement('span');
    title.textContent = done === tasks.length ? 'All tasks done' : 'Tasks';
    const count = document.createElement('span');
    count.className = 'task-count';
    count.textContent = `${done}/${tasks.length}`;
    const caret = document.createElement('i');
    caret.className = 'ph ph-caret-down';
    caret.setAttribute('aria-hidden', 'true');
    head.append(title, count, caret);
    if (onToggle) head.addEventListener('click', onToggle);
    const items = tasks.map((task) => {
      const row = document.createElement('div');
      row.className = 'task-item';
      row.dataset.status = task.status;
      const icon = document.createElement('i');
      // The same marks as the phone app: done is a light disc with a check, working a ring with a turning quarter, waiting dashed.
      icon.className = task.status === 'completed' ? 'task-check' : task.status === 'in_progress' ? 'task-spinner' : 'task-dash';
      icon.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.textContent = task.status === 'in_progress' && task.active ? task.active : task.content;
      row.append(icon, text);
      return row;
    });
    return [head, ...items];
  }

  function render(tasks) {
    shown = tasks;
    // A chat brought back from a side column still carries that column's copy of the list inside its reply.
    for (const copy of document.querySelectorAll('.workspace > main .task-list[data-mirror]')) copy.remove();
    const activeOwns = typeof activeTurn !== 'undefined' && Boolean(activeTurn && targetRow && activeTurn.response?.row === targetRow);
    list.toggleAttribute('data-idle', !activeOwns);
    list.toggleAttribute('hidden', !tasks.length);
    if (!tasks.length) { list.replaceChildren(); return; }
    list.toggleAttribute('data-collapsed', collapsed);
    list.replaceChildren(...buildTaskItems(tasks, collapsed, () => { collapsed = !collapsed; render(shown); }));
    place();
  }

  // Render a read-only live mirror of a conversation's task list inside a non-focused grid column.
  window.renderTaskMirror = (el, owner, row) => {
    const clean = normalize(owner?.todos);
    if (!el) return;
    el.hidden = !clean.length;
    if (!clean.length) { el.replaceChildren(); return; }
    const ownerTurn = owner?.turn;
    const activeOwns = Boolean(ownerTurn && row && ownerTurn.response?.row === row);
    el.toggleAttribute('data-idle', !activeOwns);
    el.toggleAttribute('data-collapsed', false);
    el.replaceChildren(...buildTaskItems(clean, false));
  };

  // A new list from the agent: it is kept with the conversation and anchored to the turn's own assistant message.
  window.setTasks = (tasks, owner = currentConversation) => {
    const clean = normalize(tasks);
    owner.todos = clean;
    const ownerTurn = owner === currentConversation && typeof activeTurn !== 'undefined' ? activeTurn : owner?.turn;
    const row = ownerTurn?.response?.row ?? null;
    if (owner === currentConversation) {
      targetRow = row?.isConnected ? row : targetRow;
      const rows = ownRows();
      const idx = row ? rows.indexOf(row) : rows.length - 1;
      owner.todoRowIndex = idx >= 0 ? idx : undefined;
      render(clean);
    } else {
      const assistantCount = (owner.messages ?? []).filter((entry) => entry.role === 'assistant').length;
      owner.todoRowIndex = assistantCount;
      window.relayChatGrid?.syncTasks?.(owner);
    }
    if (typeof saveConversations === 'function') saveConversations();
  };
  // A new message while steps are still open: the card moves to the new reply, where the agent goes on with it (and may
  // change it). Returns what puts it back, for a message that is not sent after all.
  window.carryTasks = (owner, row) => {
    if (owner !== currentConversation || !row || !normalize(owner.todos).some((task) => task.status !== 'completed')) return null;
    const before = { index: owner.todoRowIndex, row: targetRow };
    targetRow = row;
    owner.todoRowIndex = ownRows().indexOf(row);
    render(normalize(owner.todos));
    return () => {
      owner.todoRowIndex = before.index;
      if (owner !== currentConversation) return;
      targetRow = before.row;
      render(normalize(owner.todos));
    };
  };
  // The agent stopped: nothing is being worked on, so nothing spins.
  window.settleTasks = (owner) => {
    const activeOwns = typeof activeTurn !== 'undefined' && Boolean(activeTurn && targetRow && activeTurn.response?.row === targetRow);
    list.toggleAttribute('data-idle', !activeOwns);
    if (owner) window.relayChatGrid?.syncTasks?.(owner);
  };
  window.showTasksFor = (conversation) => {
    collapsed = false;
    targetRow = null;
    render(normalize(conversation?.todos));
  };
  // A previous turn's task list should not follow into a new user turn; clear finished lists and park unfinished ones on their original reply.
  window.clearDoneTasks = () => {
    if (shown.length && shown.every((task) => task.status === 'completed')) {
      currentConversation.todos = [];
      delete currentConversation.todoRowIndex;
      targetRow = null;
      render([]);
      return;
    }
    list.toggleAttribute('data-idle', true);
  };
})();
