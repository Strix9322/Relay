// Tabs above the conversation (Chat, Trajectory) and the Trajectory view: an inspector for the whole conversation.
// A bar of views (Duration, Turns, Calls) with a search box, a timeline with three lanes (what the user sent, the
// model working, the tools it called), the list of everything that happened (instructions, messages, tool calls, files)
// and, for the selected row, a panel with its summary, a preview and the raw data.
(() => {
  const main = document.querySelector('main');
  const tabs = document.getElementById('chat-tabs');
  const view = document.getElementById('trajectory-view');
  if (!main || !tabs || !view) return;
  let tab = 'chat';
  let mode = 'duration';       // duration | turns | calls
  let query = '';
  let selected = null;         // id of the selected event
  let detailTab = 'summary';
  let events = [];

  function setTab(name) {
    tab = name === 'trajectory' && composer.dataset.mode === 'code' ? 'trajectory' : 'chat';
    main.dataset.tab = tab;
    for (const button of tabs.querySelectorAll('[role="tab"]')) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
    view.hidden = tab !== 'trajectory';
    if (tab === 'trajectory') render();
  }
  window.setChatTab = setTab;
  window.refreshTrajectory = () => { if (tab === 'trajectory') render(); };
  tabs.addEventListener('click', (event) => {
    const button = event.target.closest('[role="tab"]');
    if (button) setTab(button.dataset.tab);
  });

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.filter(Boolean));
    return node;
  };
  const excerpt = (text, limit = 240) => {
    const line = String(text ?? '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
    return line.length > limit ? line.slice(0, limit - 1) + '…' : line;
  };
  const number = (value) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const clock = (ms) => ms < 1000 ? `${Math.round(ms)} ms` : ms < 60000 ? `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
  const modelName = (message) => message.label || message.model || message.provider || '';
  const stamp = (at) => at ? new Date(at).toLocaleString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';

  // ---------- the events of the conversation, in order
  function collect() {
    const history = messages;
    const rows = [...chatLog.querySelectorAll(':scope > .chat-message')];
    const assistantRowOf = new Map(rows.filter((row) => row.classList.contains('assistant')).map((row) => [assistantMessagesByRow.get(row), row]));
    const userRows = rows.filter((row) => row.classList.contains('user') && !row.classList.contains('queued'));
    const list = [];
    let id = 0, turn = 0, userIndex = 0, lastAnswer = null;
    const seenContext = new Map();
    const push = (event) => list.push({ id: id++, turn, ...event });
    const systemFrom = (message) => (message.trajectory?.main ?? []).filter((entry) => entry.kind === 'system');
    const firstSystem = history.map(systemFrom).find((entries) => entries.length)?.[0];
    if (firstSystem) push({ kind: 'system', label: 'SYSTEM', text: firstSystem.title, preview: firstSystem.text, raw: firstSystem, at: firstSystem.at, turn: 0 });

    for (const [index, message] of history.entries()) {
      if (message.compact) { push({ kind: 'context', label: 'CONTEXT', text: 'Earlier messages were summarised' + (message.compactNote ? ': ' + message.compactNote : ''), preview: message.compactNote ?? '' }); continue; }
      if (message.role === 'user') {
        turn++;
        const answer = history.slice(index + 1).find((entry) => entry.role === 'assistant');
        push({ kind: 'user', label: 'USER', text: excerpt(message.promptText ?? message.content) || '(attachment)', preview: message.promptText ?? message.content, jump: userRows[userIndex++] ?? null,
          raw: { role: 'user', content: message.content }, at: answer?.trajectory?.start, turnStart: true });
        continue;
      }
      if (message.role !== 'assistant') continue;
      const row = assistantRowOf.get(message) ?? null;
      const traj = message.trajectory;
      for (const entry of (traj?.main ?? []).filter((item) => item.kind === 'context')) {
        if (seenContext.get(entry.title) === entry.text) continue;
        seenContext.set(entry.title, entry.text);
        push({ kind: 'context', label: 'CONTEXT', text: entry.title + ': ' + excerpt(entry.text, 160), preview: entry.text, raw: entry, at: entry.at });
      }
      if (lastAnswer && message.provider && (lastAnswer.model !== message.model || lastAnswer.provider !== message.provider)) {
        push({ kind: 'context', label: 'CONTEXT', text: `Model changed: ${modelName(lastAnswer)} → ${modelName(message)}`, preview: '' });
      }
      const tools = (traj?.main ?? []).filter((entry) => entry.kind === 'tool');
      if (tools.length) {
        for (const tool of tools) push({ kind: 'tool', label: 'TOOL', text: tool.title + (tool.args ? ' ' + excerpt(tool.args, 160) : ''), preview: tool.result || tool.args, raw: tool, at: tool.at, ms: tool.ms, error: tool.error, row });
      } else {
        for (const step of traj?.steps ?? []) push({ kind: 'tool', label: 'TOOL', text: step.label || step.command || '(step)', preview: step.output ?? step.label, raw: step, at: step.at, row });
      }
      const usage = message.usage;
      push({ kind: 'assistant', label: 'ASSISTANT', text: excerpt(message.content) || message.note || '(no text)', preview: message.content, jump: row, raw: { ...message, trajectory: undefined, images: undefined },
        at: traj?.start, ms: usage?.seconds ? usage.seconds * 1000 : (traj ? traj.end - traj.start : undefined), usage, model: modelName(message), done: traj?.end });
      for (const spec of message.visuals ?? []) push({ kind: 'context', label: 'VISUAL', text: `${spec.kind}${spec.title ? ': ' + spec.title : ''}`, preview: spec.title ?? '', jump: row });
      for (const file of message.files ?? []) push({ kind: 'context', label: 'FILE', text: file.path, preview: file.path, jump: row });
      if (message.provider) lastAnswer = message;
    }
    return list;
  }

  // ---------- the timeline: one cell per turn, as wide as the turn took (a minimum, so short ones stay visible)
  function timeline(list) {
    const turns = [];
    for (const event of list) {
      if (event.turn === 0 && event.kind === 'system') continue;
      let entry = turns.find((item) => item.turn === event.turn);
      if (!entry) { entry = { turn: event.turn, events: [] }; turns.push(entry); }
      entry.events.push(event);
    }
    const lane = (name) => el('div', { class: 'traj-lane' }, el('span', { text: name }));
    const input = lane('Input'), model = lane('Model'), tools = lane('Tools');
    const cells = { input: el('div', { class: 'traj-track' }), model: el('div', { class: 'traj-track' }), tools: el('div', { class: 'traj-track' }) };
    for (const item of turns) {
      const answer = item.events.find((event) => event.kind === 'assistant');
      const duration = Math.max(answer?.ms ?? 0, 800);
      const start = answer?.at ?? item.events.find((event) => event.at)?.at ?? 0;
      const flex = { style: `flex: ${Math.max(duration, 1500)} 1 0` };
      const inCell = el('div', { class: 'traj-cell', ...flex }, el('i', { class: 'traj-tick', title: `Turn ${item.turn}` }));
      const modelCell = el('div', { class: 'traj-cell', ...flex });
      if (answer) {
        const bar = el('i', { class: 'traj-bar model', title: `${answer.model} · ${clock(answer.ms ?? 0)}` });
        bar.addEventListener('click', () => select(answer.id));
        modelCell.append(bar);
      }
      const toolCell = el('div', { class: 'traj-cell', ...flex });
      for (const event of item.events.filter((entry) => entry.kind === 'tool')) {
        const bar = el('i', { class: 'traj-bar tool' + (event.error ? ' bad' : ''), title: `${event.text.slice(0, 80)} · ${clock(event.ms ?? 0)}` });
        const offset = start && event.at ? Math.min(Math.max((event.at - start) / duration, 0), 0.97) : 0;
        bar.style.left = (offset * 100) + '%';
        bar.style.width = Math.max(((event.ms ?? 0) / duration) * 100, 1.2) + '%';
        bar.addEventListener('click', () => select(event.id));
        toolCell.append(bar);
      }
      cells.input.append(inCell); cells.model.append(modelCell); cells.tools.append(toolCell);
    }
    return el('div', { class: 'traj-graph' },
      el('div', { class: 'traj-row-lane' }, input, cells.input), el('div', { class: 'traj-row-lane' }, model, cells.model), el('div', { class: 'traj-row-lane' }, tools, cells.tools));
  }

  // ---------- the panel for the selected row
  function detail(event) {
    const kv = (key, value) => value || value === 0 ? el('div', { class: 'traj-kv' }, el('span', { text: key }), el('strong', { text: String(value) })) : null;
    const usage = event.usage;
    const tokens = usage ? `${number((usage.input ?? 0) + (usage.output ?? 0))} tok (${number(usage.input ?? 0)} in, ${number(usage.output ?? 0)} out)` : '';
    const summary = el('div', { class: 'traj-pane' },
      kv('Kind', { system: 'System prompt', user: 'User message', context: 'Context', tool: 'Tool call', assistant: 'Assistant reply' }[event.kind]),
      kv('Turn', event.turn || ''), kv('Model', event.model), kv('Status', event.kind === 'tool' || event.kind === 'assistant' ? (event.error ? 'Failed' : 'Completed') : ''),
      kv('Tokens', tokens), kv('Steps', usage?.steps), kv('Duration', event.ms ? clock(event.ms) : ''), kv('Started', stamp(event.at)), kv('Error', event.error),
      event.preview ? el('h5', { text: 'Preview' }) : null, event.preview ? el('pre', { class: 'traj-preview', text: String(event.preview).slice(0, 6000) }) : null);
    const preview = el('div', { class: 'traj-pane' }, el('pre', { class: 'traj-preview', text: String(event.preview ?? event.text).slice(0, 20000) }));
    const raw = el('div', { class: 'traj-pane' }, el('pre', { class: 'traj-preview', text: JSON.stringify(event.raw ?? { text: event.text }, (key, value) => (key === 'row' || key === 'jump' ? undefined : value), 2).slice(0, 20000) }));
    const panes = { summary, preview, raw };
    const head = el('div', { class: 'traj-detail-head' }, el('span', { class: 'traj-badge', 'data-kind': event.kind, text: event.label }),
      el('span', { class: 'traj-detail-title', text: event.turn ? `Turn ${event.turn}` : 'Start' }));
    const close = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close details', title: 'Close' }, el('i', { class: 'ph ph-x', 'aria-hidden': 'true' }));
    close.addEventListener('click', () => { selected = null; render(); });
    head.append(close);
    const bar = el('div', { class: 'traj-detail-tabs', role: 'tablist' });
    const body = el('div', { class: 'traj-detail-body' });
    const show = (name) => { detailTab = name; [...bar.children].forEach((button) => button.setAttribute('aria-selected', String(button.dataset.tab === name))); body.replaceChildren(panes[name]); };
    for (const name of ['summary', 'preview', 'raw']) {
      const button = el('button', { type: 'button', role: 'tab', 'data-tab': name, text: name[0].toUpperCase() + name.slice(1) });
      button.addEventListener('click', () => show(name));
      bar.append(button);
    }
    if (event.jump?.isConnected) {
      const go = el('button', { type: 'button', class: 'traj-go', text: 'Show in chat' });
      go.addEventListener('click', () => { setTab('chat'); window.relayEarlierTurns.reveal(event.jump); requestAnimationFrame(() => event.jump.scrollIntoView({ block: 'center', behavior: 'smooth' })); });
      bar.append(el('span', { class: 'vm-spacer' }), go);
    }
    show(detailTab);
    return el('aside', { class: 'traj-detail' }, head, bar, body);
  }

  function select(id) { selected = id; render(); }

  function render() {
    events = collect();
    const answers = events.filter((event) => event.kind === 'assistant');
    const filtered = events.filter((event) => {
      if (mode === 'calls' && event.kind !== 'tool') return false;
      if (query && !`${event.label} ${event.text}`.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
    const modes = el('div', { class: 'traj-modes', role: 'tablist' });
    for (const [name, label, icon] of [['duration', 'Duration', 'clock'], ['turns', 'Turns', 'rows'], ['calls', 'Calls', 'wrench']]) {
      const button = el('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === name) }, el('i', { class: 'ph ph-' + icon, 'aria-hidden': 'true' }), label);
      button.addEventListener('click', () => { mode = name; render(); });
      modes.append(button);
    }
    const search = el('label', { class: 'traj-search' }, el('i', { class: 'ph ph-magnifying-glass', 'aria-hidden': 'true' }),
      el('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search the trajectory', value: query }));
    const input = search.querySelector('input');
    input.addEventListener('input', () => { query = input.value; render(); const again = view.querySelector('.traj-search input'); again?.focus(); again?.setSelectionRange(query.length, query.length); });
    const totalMs = answers.reduce((sum, event) => sum + (event.ms ?? 0), 0);
    const totalTokens = answers.reduce((sum, event) => sum + (event.usage?.input ?? 0) + (event.usage?.output ?? 0), 0);
    const bar = el('div', { class: 'traj-bar-top' }, modes, el('span', { class: 'traj-totals', text: `${answers.length} turn${answers.length === 1 ? '' : 's'} · ${clock(totalMs)} · ${number(totalTokens)} tokens` }), search);

    const list = el('div', { class: 'traj-list' });
    let shownTurn = -1;
    for (const event of filtered) {
      if (mode === 'turns' && event.turn && event.turn !== shownTurn && event.turnStart) {
        const turnAnswer = events.find((item) => item.turn === event.turn && item.kind === 'assistant');
        const calls = events.filter((item) => item.turn === event.turn && item.kind === 'tool').length;
        list.append(el('div', { class: 'traj-turn', text: `Turn ${event.turn}${turnAnswer?.model ? ' · ' + turnAnswer.model : ''}${calls ? ' · ' + calls + ' call' + (calls === 1 ? '' : 's') : ''}${turnAnswer?.ms ? ' · ' + clock(turnAnswer.ms) : ''}` }));
        shownTurn = event.turn;
      }
      const meta = event.kind === 'assistant' ? [event.model, event.usage?.steps ? `${event.usage.steps} step${event.usage.steps === 1 ? '' : 's'}` : '', event.ms ? clock(event.ms) : '',
        event.usage ? `${number((event.usage.input ?? 0) + (event.usage.output ?? 0))} tok` : '', event.at ? window.friendlyTime?.(event.at) : ''].filter(Boolean).join(' · ')
        : event.ms ? clock(event.ms) : '';
      const row = el('button', { type: 'button', class: 'traj-row' + (event.id === selected ? ' selected' : ''), 'data-kind': event.kind },
        el('span', { class: 'traj-turnmark', text: event.turnStart && mode !== 'turns' ? `Turn ${event.turn}` : '' }),
        el('span', { class: 'traj-badge', 'data-kind': event.kind, text: event.label }),
        el('span', { class: 'traj-text' + (event.error ? ' bad' : ''), text: event.text }), meta ? el('span', { class: 'traj-meta', text: meta }) : null);
      row.addEventListener('click', () => select(event.id));
      list.append(row);
    }
    const left = el('div', { class: 'traj-main' }, bar, mode === 'duration' && answers.length ? timeline(events) : null,
      events.length ? list : el('p', { class: 'traj-empty', text: 'Nothing here yet.' }));
    const current = events.find((event) => event.id === selected);
    view.replaceChildren(left, ...(current ? [detail(current)] : []));
    view.dataset.detail = current ? 'open' : 'closed';
  }
})();
