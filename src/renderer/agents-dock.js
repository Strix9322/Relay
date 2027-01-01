// The subagents dock (bottom right): while the main agent has helpers at work, a small card lists them. Every row shows
// the helper's role and task, how long it has been working and what it is doing right now; a click opens its brief, its
// recent steps (with the time of each) and, when it is done, its report. The list belongs to the conversation.
// How long at least one helper was working. The list spans the whole chat, so the pauses between turns are left out and
// helpers that worked side by side are counted once.
window.relayBusyTime = (agents) => {
  let total = 0;
  let end = 0;
  for (const { startedAt, finishedAt } of agents.filter((agent) => agent.startedAt && agent.finishedAt).sort((a, b) => a.startedAt - b.startedAt)) {
    total += Math.max(0, finishedAt - Math.max(startedAt, end));
    end = Math.max(end, finishedAt);
  }
  return total;
};

(() => {
  const dock = document.getElementById('agents-dock');
  if (!dock) return;
  const roleLabel = { answer: 'Answer', explore: 'Explore', research: 'Research', review: 'Review', build: 'Build' };
  // Finished helpers stay in the list until the user clears them, so the limit is only there to keep a runaway list bounded.
  const keepAgents = 600;
  const expanded = new Set();
  const fullReport = new Set();
  let collapsed = true;
  let timer = 0;

  // The helpers are saved with the chat (`subagents`) and come back with it; one that was still working when Relay closed
  // cannot be working any more, so it comes back as interrupted.
  const restored = (agent) => agent?.status === 'queued' || agent?.status === 'running'
    ? { ...agent, status: 'failed', activity: 'Interrupted', note: 'Relay was closed while this subagent was working.', finishedAt: agent.log?.at(-1)?.at ?? agent.startedAt ?? Date.now() }
    : agent;
  const agentsOf = (conversation) => conversation.agents ??= new Map((Array.isArray(conversation.subagents) ? conversation.subagents : []).filter((agent) => agent?.id).slice(-keepAgents).map((agent) => [agent.id, restored({ ...agent, log: Array.isArray(agent.log) ? agent.log : [] })]));
  // Counters of the whole chat. The list is bounded and older helpers leave it, but these numbers stay with the chat:
  // how many helpers were started, how many gave a result, and how many ended without one.
  const statsOf = (conversation) => conversation.subagentStats ??= (() => {
    const list = [...agentsOf(conversation).values()];
    return { launched: list.length, completed: list.filter((agent) => agent.status === 'completed').length,
      failed: list.filter((agent) => agent.status === 'failed').length, cancelled: list.filter((agent) => agent.status === 'cancelled').length };
  })();
  // Many helpers start and finish within moments: the history is written once for all of them.
  let saving = 0;
  const save = () => {
    saving ||= setTimeout(() => {
      saving = 0;
      try { if (typeof saveConversations === 'function') saveConversations(); } catch { /* the list is saved with the next change */ }
    }, 800);
  };
  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const running = (agent) => agent.status === 'queued' || agent.status === 'running';
  // "claude-haiku-5-5" reads "Haiku 5.5"; the effort as a word.
  const modelLabel = (agent) => { try { return (modelDisplay(agent.model, agent.provider).label || agent.model).replace(/^Claude /, ''); } catch { return agent.model; } };
  // How the helper reaches its model: through OpenRouter, the maker's API, or the user's subscription.
  const providerNames = { openrouter: 'OpenRouter', claude: 'Claude subscription', codex: 'Codex subscription', antigravity: 'Antigravity subscription', local: 'Local (Ollama)',
    deepseek: 'DeepSeek API', openai: 'OpenAI API', anthropic: 'Anthropic API', gemini: 'Gemini API', xai: 'xAI API', mistral: 'Mistral API', groq: 'Groq API' };
  const providerLabel = (provider) => provider ? providerNames[provider] ?? provider : '';
  const compact = (value) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value ?? 0);
  const effortLabel =(value) => value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
  // The logos of the models that are working now (a helper without its own model runs on the chat's model).
  // The logo of one helper's model: { key, mark } (null when there is none).
  function logoOf(agent, size = 15) {
    try {
      const model = agent.model ?? selectedModel;
      const provider = agent.provider ?? selectedProvider;
      const display = modelDisplay(model, provider);
      const key = display.logo || provider;
      const mark = display.logo
        ? el('img', { class: 'model-logo' + (display.mono ? ' mono' : ''), src: display.logo, alt: '', width: String(size), height: String(size) })
        : typeof providerMark === 'function' ? providerMark(provider, size) : null;
      return mark ? { key, mark } : null;
    } catch { return null; }
  }
  function logosOf(active) {
    const box = el('span', { class: 'agents-logos' });
    const seen = new Set();
    for (const agent of active) {
      const logo = logoOf(agent);
      if (!logo || seen.has(logo.key)) continue;
      seen.add(logo.key);
      box.append(logo.mark);
      if (seen.size >= 4) break;
    }
    return box;
  }
  const elapsed = (agent) => agent.startedAt ? (agent.finishedAt ?? Date.now()) - agent.startedAt : 0;

  // An event from the main process: the whole state of one helper (it replaces the earlier one with the same id).
  const knownOwners = new Map();
  window.updateSubagent = (event, owner = currentConversation) => {
    if (!event?.id) return;
    knownOwners.set(event.id, owner);
    const map = agentsOf(owner);
    const stats = statsOf(owner);
    const before = map.get(event.id);
    if (!before) stats.launched++;
    // Written to again: what it was asked and answered before stays, for its small chat.
    const history = before && !running(before) && running(event)
      ? [...(before.history ?? []), { brief: before.brief, findings: before.findings, note: before.note, status: before.status, fromUser: before.fromUser }].slice(-20)
      : before?.history;
    const fromUser = expected.has(event.id) ? expected.get(event.id).text === event.brief : before?.brief === event.brief && Boolean(before?.fromUser);
    if ((!before || running(before)) && !running(event) && Object.hasOwn(stats, event.status)) stats[event.status]++;
    map.set(event.id, { ...event, ...(history && { history }), ...(fromUser && { fromUser }), log: Array.isArray(event.log) ? event.log : [] });
    // The newest ones are kept (finished helpers go first, the oldest of them).
    while (map.size > keepAgents) { const oldest = [...map.values()].find((agent) => !running(agent)); if (!oldest) break; map.delete(oldest.id); }
    if (owner === currentConversation) queueRender();
    window.refreshAgentChat?.(event.id);
    // Saved with the chat when a helper starts and when it finishes (not on every step).
    if (!running(event) || (event.log?.length ?? 0) <= 1) save();
  };
  // Messages sent from a helper's small chat: their events belong to the chat that helper is listed in.
  const expected = new Map();
  window.expectSubagent = (id, owner, text) => { if (owner) expected.set(id, { owner, text }); else expected.delete(id); };
  window.relayAI?.onSubagent?.((event) => {
    const owner = expected.get(event?.id)?.owner ?? knownOwners.get(event?.id);
    if (owner) window.updateSubagent(event, owner);
  });
  window.showAgentsFor = (conversation) => { expanded.clear(); fullReport.clear(); rows.clear(); list.replaceChildren(); list.scrollTop = 0; render(); };
  // Helpers that are done stay in the list (also after the next message) until the user clears them.
  window.clearFinishedAgents = () => {};
  const clearFinished = () => {
    const map = agentsOf(currentConversation);
    for (const [id, agent] of map) if (!running(agent)) { map.delete(id); expanded.delete(id); fullReport.delete(id); }
    render();
    save();
  };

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

  // The report as formatted text (lists, bold, code) like the messages.
  function reportView(text) {
    const box = el('div', { class: 'agent-report' });
    if (typeof renderMessage === 'function') renderMessage(box, text); else box.textContent = text;
    return box;
  }

  function row(agent) {
    const icon = agent.status === 'completed' ? 'ph-fill ph-check-circle' : agent.status === 'queued' ? 'ph-hourglass-medium'
      : running(agent) ? 'ph-circle-notch' : 'ph-fill ph-x-circle';
    const now = running(agent) ? agent.activity : agent.status === 'completed' ? 'Report ready' + (agent.steps ? ` · ${agent.steps} step${agent.steps === 1 ? '' : 's'}` : '') : (agent.activity || agent.status);
    const main = el('button', { type: 'button', class: 'agent-main', 'aria-expanded': String(expanded.has(agent.id)) },
      el('i', { class: 'ph ' + icon, 'aria-hidden': 'true' }),
      el('span', { class: 'agent-title', title: agent.title }, logoOf(agent, 14)?.mark, el('span', { class: 'agent-name', text: agent.title })),
      el('span', { class: 'agent-time', text: agent.status === 'queued' ? 'queued' : clock(elapsed(agent)) }),
      el('span', { class: 'agent-now', title: now, text: [roleLabel[agent.role] ?? agent.role, agent.model && agent.status !== 'queued' ? modelLabel(agent) : '', now].filter(Boolean).join(' \u00b7 ') }));
    main.addEventListener('click', () => { if (expanded.has(agent.id)) expanded.delete(agent.id); else expanded.add(agent.id); render(); });
    const holder = el('div', { class: 'agent-row', 'data-status': agent.status, 'data-id': agent.id }, main);
    if (running(agent) && !agent.native) {
      const stop = el('button', { type: 'button', class: 'agent-stop', title: 'Stop this subagent', 'aria-label': 'Stop ' + agent.title }, el('i', { class: 'ph-fill ph-stop', 'aria-hidden': 'true' }));
      stop.addEventListener('click', (event) => {
        event.stopPropagation();
        stop.disabled = true;
        void window.relayAI.stopSubagent(agent.id).catch(() => {});
      });
      holder.append(stop);
    }
    const talk = el('button', { type: 'button', class: 'agent-talk', title: 'Chat with this subagent', 'aria-label': 'Chat with ' + agent.title }, el('i', { class: 'ph ph-chat-circle-dots', 'aria-hidden': 'true' }));
    talk.addEventListener('click', (event) => { event.stopPropagation(); window.openAgentChat?.(agent.id, currentConversation); });
    holder.append(talk);
    if (expanded.has(agent.id)) {
      const detail = el('div', { class: 'agent-detail' });
      if (agent.model || agent.effort) detail.append(el('div', {}, el('h5', { text: 'Model' }), el('p', { text: [agent.model ? modelLabel(agent) : '', effortLabel(agent.effort), providerLabel(agent.provider)].filter(Boolean).join(' · ') })));
      if (agent.tokens && (agent.tokens.input || agent.tokens.output)) {
        const money = typeof agent.cost === 'number' ? (agent.cost === 0 ? 'free' : agent.cost < 0.0001 ? '<$0.0001' : '$' + agent.cost.toFixed(agent.cost < 0.01 ? 4 : 3)) : '';
        detail.append(el('div', {}, el('h5', { text: 'Usage' }), el('p', { text: [`${compact(agent.tokens.input)} in`, `${compact(agent.tokens.output)} out`, money].filter(Boolean).join(' · ') })));
      }
      if (agent.brief) detail.append(el('div', {}, el('h5', { text: 'Brief' }), el('p', { text: agent.brief.length > 700 ? agent.brief.slice(0, 700) + '…' : agent.brief })));
      if (agent.log.length) {
        const log = el('div', { class: 'agent-log' });
        for (const entry of agent.log) {
          const [, verb, rest] = /^(\S+)\s+([\s\S]+)$/.exec(entry.activity) ?? [];
          // Like the steps in the chat: an icon for what was done, the verb bold, the target after it.
          const text = el('span', { title: entry.activity }, ...(verb ? [el('b', { text: verb }), ' ' + rest] : [entry.activity]));
          log.append(el('div', {}, el('time', { text: clock(entry.at - (agent.startedAt ?? entry.at)) }), el('i', { class: 'ph step-icon ' + (window.stepIconFor?.(entry.activity) ?? 'ph-dot-outline'), 'aria-hidden': 'true' }), text));
        }
        detail.append(el('div', {}, el('h5', { text: 'Steps' }), log));
      }
      if (agent.files?.length) {
        const list = el('div', { class: 'agent-files' });
        for (const file of agent.files) {
          const name = file.path.split('/').at(-1);
          const link = el('button', { type: 'button', class: 'agent-file', title: file.path }, el('i', { class: 'ph ph-file-text', 'aria-hidden': 'true' }), el('span', { text: name }), el('small', { text: file.status === 'created' ? 'new' : 'edited' }));
          link.addEventListener('click', (event) => { event.stopPropagation(); if (window.isDocumentFile?.(file.path) && window.openFileViewer) void window.openFileViewer(file.path); });
          list.append(link);
        }
        detail.append(el('div', {}, el('h5', { text: 'Files' }), list));
      }
      if (agent.findings) {
        const long = agent.findings.length > 900;
        const shown = long && !fullReport.has(agent.id) ? agent.findings.slice(0, 900) + '…' : agent.findings;
        const more = long ? el('button', { type: 'button', class: 'agent-more', text: fullReport.has(agent.id) ? 'Show less' : 'Show full report' }) : null;
        more?.addEventListener('click', () => { if (fullReport.has(agent.id)) fullReport.delete(agent.id); else fullReport.add(agent.id); render(); });
        detail.append(el('div', {}, el('h5', { text: 'Report' }), reportView(shown), more));
      }
      if (agent.note && !running(agent)) detail.append(el('div', {}, el('h5', { text: 'Note' }), el('p', { text: agent.note })));
      holder.append(detail);
    }
    return holder;
  }

  // With dozens of helpers events arrive many times a second: they are drawn together, a few times a second.
  let queued = 0;
  function queueRender() { queued ||= setTimeout(render, 200); }

  // The list and its rows stay on the page, so scrolling is never thrown back to the top: only what changed is redrawn.
  const list = el('div', { class: 'agents-list' });
  // Double-click a helper (or its chat button): its own small chat beside the conversation.
  list.addEventListener('dblclick', (event) => {
    const target = event.target.closest('.agent-main');
    const id = target?.closest('.agent-row')?.dataset.id;
    if (!id) return;
    expanded.delete(id);
    render();
    window.openAgentChat?.(id, currentConversation);
  });
  const rows = new Map(); // id -> { node, agent, shape, open }
  function updateList(agents) {
    const top = list.scrollTop;
    // The first row in view keeps its place, also when a row above it grows.
    const anchor = top > 0 ? [...list.children].find((node) => node.offsetTop - list.offsetTop + node.offsetHeight > top) : null;
    const anchorId = anchor?.dataset.id, anchorAt = anchor ? anchor.offsetTop - list.offsetTop - top : 0;
    const wanted = new Set(agents.map((agent) => agent.id));
    for (const [id, entry] of rows) if (!wanted.has(id)) { entry.node.remove(); rows.delete(id); }
    agents.forEach((agent, index) => {
      const open = expanded.has(agent.id) ? (fullReport.has(agent.id) ? 2 : 1) : 0;
      const shape = [agent.status, agent.title, agent.model, agent.provider, open > 0].join('|');
      let entry = rows.get(agent.id);
      if (!entry || entry.shape !== shape) {
        const node = row(agent);
        entry?.node.replaceWith(node);
        rows.set(agent.id, entry = { node, agent, shape, open });
      } else if (entry.agent !== agent || entry.open !== open) {
        // The same row with news: its buttons stay (a click is not lost), the texts and the opened part are renewed.
        const fresh = row(agent);
        for (const part of ['.agent-now', '.agent-time']) {
          const from = fresh.querySelector(part), to = entry.node.querySelector(part);
          to.textContent = from.textContent;
          if (from.title) to.title = from.title;
        }
        const detail = entry.node.querySelector('.agent-detail');
        if (detail) {
          const scrolled = [detail, ...detail.querySelectorAll('*')].map((node) => node.scrollTop);
          const renewed = fresh.querySelector('.agent-detail');
          detail.replaceWith(renewed);
          [renewed, ...renewed.querySelectorAll('*')].forEach((node, i) => { if (scrolled[i]) node.scrollTop = scrolled[i]; });
        }
        entry.agent = agent;
        entry.open = open;
      }
      if (list.children[index] !== entry.node) list.insertBefore(entry.node, list.children[index] ?? null);
    });
    const kept = anchorId && rows.get(anchorId)?.node;
    list.scrollTop = kept ? kept.offsetTop - list.offsetTop - anchorAt : top;
  }

  function syncExpandedWidth() {
    if (dock.hidden || !dock.hasAttribute('data-expanded')) {
      dock.style.removeProperty('--dock-expanded-w');
      return;
    }
    const main = dock.closest('main');
    if (!main) return;
    const mainRect = main.getBoundingClientRect();
    const dockRect = dock.getBoundingClientRect();
    const compRect = main.querySelector('.composer')?.getBoundingClientRect();
    const toComposerEdge = compRect ? Math.floor(dockRect.right - compRect.right - 12) : 0;
    const toLeftBound = Math.floor(dockRect.right - Math.max(mainRect.left + 16, compRect ? compRect.left : mainRect.left + 16));
    const available = toComposerEdge >= 340 ? toComposerEdge : toLeftBound;
    const width = Math.max(270, Math.min(620, available));
    dock.style.setProperty('--dock-expanded-w', width + 'px');
  }
  window.addEventListener('resize', syncExpandedWidth);

  function render() {
    clearTimeout(queued);
    queued = 0;
    // Those still working come first, the finished ones below them (each group keeps its order).
    const agents = [...agentsOf(currentConversation).values()].sort((a, b) => Number(!running(a)) - Number(!running(b)));
    dock.hidden = !agents.length;
    window.relaySideCards?.sync?.();
    clearInterval(timer);
    timer = 0;
    if (!agents.length) { dock.removeAttribute('data-expanded'); dock.style.removeProperty('--dock-expanded-w'); dock.replaceChildren(); list.replaceChildren(); rows.clear(); return; }
    const active = agents.filter(running);
    const total = window.relayBusyTime(agents);
    const toggle = () => { collapsed = !collapsed; render(); };
    const title = el('button', { type: 'button', class: 'agents-title', 'aria-expanded': String(!collapsed) },
      logosOf(active.length ? active : agents),
      el('strong', { text: active.length ? `${active.length} subagent${active.length === 1 ? '' : 's'} working` : `${agents.length} subagent${agents.length === 1 ? '' : 's'} done` }));
    title.addEventListener('click', toggle);
    // To the right: the broom (clears the finished ones), the time, and a chevron that folds the card down.
    const clear = el('button', { type: 'button', class: 'agents-clear', title: 'Remove finished subagents', 'aria-label': 'Remove finished subagents' }, el('i', { class: 'ph ph-broom', 'aria-hidden': 'true' }));
    clear.addEventListener('click', clearFinished);
    clear.hidden = !agents.some((agent) => !running(agent));
    const fold = el('button', { type: 'button', class: 'agents-fold', title: collapsed ? 'Show subagents' : 'Fold down', 'aria-label': collapsed ? 'Show subagents' : 'Fold down', 'aria-expanded': String(!collapsed) }, el('i', { class: 'ph ph-caret-down', 'aria-hidden': 'true' }));
    fold.addEventListener('click', toggle);
    dock.toggleAttribute('data-collapsed', collapsed);
    const hasExpanded = !collapsed && agents.some((agent) => expanded.has(agent.id));
    dock.toggleAttribute('data-expanded', hasExpanded);
    syncExpandedWidth();
    window.relaySideWindows?.place?.();
    // Done: a check at the right (a cross when none of them succeeded, a warning when some failed).
    const finished = agents.filter((agent) => agent.status === 'completed').length;
    const result = active.length ? null : el('i', { class: 'agents-result ' + (finished === agents.length ? 'ph-fill ph-check-circle' : finished ? 'ph-fill ph-warning-circle' : 'ph-fill ph-x-circle'), 'data-state': finished === agents.length ? 'ok' : finished ? 'part' : 'fail', title: finished === agents.length ? 'All subagents finished' : `${finished} of ${agents.length} finished`, 'aria-hidden': 'true' });
    const bar = el('div', { class: 'agents-bar' }, title, clear, el('span', { class: 'agents-summary', text: clock(active.length ? Math.max(...active.map(elapsed)) : total) }), result, fold);
    // The header is replaced only when it says something else.
    const old = dock.querySelector(':scope > .agents-bar');
    const says = (node) => node.innerHTML.replace(/<span class="agents-summary">[^<]*<\/span>/, '');
    if (!old) dock.replaceChildren(bar, list);
    else if (says(old) !== says(bar)) old.replaceWith(bar);
    // A folded card draws no rows.
    if (!collapsed) updateList(agents);
    // The clocks tick while somebody works.
    if (active.length) timer = setInterval(tick, 1000);
  }
  function tick() {
    const map = agentsOf(currentConversation);
    if (![...map.values()].some(running)) { render(); return; }
    for (const agent of map.values()) {
      if (!running(agent)) continue;
      const time = dock.querySelector(`.agent-row[data-id="${CSS.escape(agent.id)}"] .agent-time`);
      if (time && agent.status !== 'queued') time.textContent = clock(elapsed(agent));
    }
    const summary = dock.querySelector('.agents-summary');
    const active = [...map.values()].filter(running);
    if (summary && active.length) summary.textContent = clock(Math.max(...active.map(elapsed)));
  }
})();
