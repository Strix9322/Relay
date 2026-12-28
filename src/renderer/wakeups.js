'use strict';
// Wake-ups, like a background wait in T3 Code: an agent (any model or app) asks Relay to start it again in the same chat
// later, after a time (once or repeating, for monitoring) or when a background command/process produces matching output
// or ends. Relay keeps the timer or command watch and, when it is due, sends the next message itself: the agent's own
// prompt plus, for a command or process, its exit code and output. The chat shows what is waiting above the composer
// (next run or elapsed time, Run now, Stop). Timers survive a restart; command/process waits do not (the processes end
// with the app).
(() => {
  const storeKey = 'relay.wakeups.v1';
  const minMs = 3000;
  const read = () => { try { const list = JSON.parse(localStorage.getItem(storeKey) || '[]'); return Array.isArray(list) ? list.filter((w) => w?.kind === 'timer') : []; } catch { return []; } };
  let list = read();
  const checking = new Set();
  const save = () => { try { localStorage.setItem(storeKey, JSON.stringify(list.filter((w) => w.kind === 'timer'))); } catch { /* optional */ } };
  const conversationOf = (id) => (typeof conversations !== 'undefined' ? conversations : []).find((c) => c.id === id) ?? (currentConversation?.id === id ? currentConversation : null);
  const idOf = (conversation) => conversation ? (conversation.id ??= crypto.randomUUID()) : null;
  const isShell = (w) => w.kind === 'process' || w.kind === 'command';
  const every = (w) => (w.repeat ? Math.max(minMs, w.minutes * 60000) : 0);
  const span = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + ' s';
    const m = Math.floor(s / 60);
    return m < 60 ? m + ':' + String(s % 60).padStart(2, '0') : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  };
  const minutesText = (minutes) => minutes < 1 ? Math.round(minutes * 60) + ' s' : minutes >= 60 && minutes % 60 === 0 ? minutes / 60 + ' h' : (Math.round(minutes * 10) / 10) + ' min';
  function matchesUntil(text, pattern) {
    if (!pattern || !text) return false;
    try { return new RegExp(pattern, 'i').test(text); } catch { return String(text).toLowerCase().includes(String(pattern).toLowerCase()); }
  }

  function add(owner, spec) {
    if (!spec?.id || list.some((w) => w.id === spec.id)) return;
    const convId = idOf(owner ?? currentConversation);
    if (!convId) return;
    // An agent that schedules the same repeating check again (often from inside a check) replaces the old one, so
    // the chat never gets the same report twice.
    if (spec.kind === 'timer' && spec.repeat) {
      const same = (w) => w.convId === convId && w.kind === 'timer' && w.repeat && (w.label === spec.label || Number(w.minutes) === Number(spec.minutes));
      list = list.filter((w) => !same(w));
    }
    if (isShell(spec)) list = list.filter((w) => !(w.convId === convId && isShell(w) && w.processId === spec.processId));
    const entry = { ...spec, convId, created: Date.now(), runs: 0 };
    if (spec.kind === 'timer') entry.dueAt = Date.now() + Math.max(minMs, Number(spec.minutes) * 60000);
    if (isShell(spec) && Number.isFinite(Number(spec.timeoutMinutes)) && Number(spec.timeoutMinutes) > 0) {
      entry.timeoutAt = entry.created + Math.max(minMs, Number(spec.timeoutMinutes) * 60000);
    }
    list.push(entry);
    save();
    render();
  }
  function cancel(id) {
    const before = list.length;
    list = list.filter((w) => w.id !== id);
    checking.delete(id);
    if (list.length !== before) { save(); render(); }
  }

  // The message the agent gets when it is woken.
  async function messageFor(w) {
    if (isShell(w)) {
      let done = null;
      try { done = await window.relayProcesses?.output(w.processId); } catch { /* the process is gone */ }
      const code = done?.exitCode ?? (done?.status === 'running' ? 'running' : '?');
      const text = String(done?.text ?? '').slice(-4000);
      const name = w.label || w.command;
      const reason = w.reason === 'matched' ? `matched output "${w.until}"`
        : w.reason === 'timeout' ? 'timed out waiting for output'
        : w.reason === 'checked' ? 'checked before exit'
        : `ended with exit code ${code}`;
      return {
        shown: `Background command ${w.reason === 'matched' ? 'matched' : w.reason === 'timeout' ? 'timed out' : w.reason === 'checked' ? 'checked' : 'finished'}: ${name} (exit code ${code})`,
        hidden: `[Relay wake-up ${w.id}] The background ${w.kind === 'command' ? 'command' : 'process'} ${w.processId} (${w.command}) ${reason}.\nLast output:\n${text || '(no output)'}\n\n${w.prompt || 'Continue the task with this result.'}`,
      };
    }
    return {
      shown: (w.repeat ? 'Scheduled check' : 'Scheduled wake-up') + ': ' + w.label,
      hidden: `[Relay wake-up ${w.id}${w.repeat ? ', repeats every ' + minutesText(w.minutes) + ' until you call cancel_wakeup with this id; it is already scheduled, so do not call schedule_wakeup again' : ''}] ${w.prompt}`,
    };
  }
  // A wake-up goes out when its chat is not answering, on screen or not; until then it waits (and shows as due).
  let firing = false;
  const busy = (conversation) => Boolean(conversation === currentConversation ? activeTurn : conversation?.turn);
  async function fire(w) {
    if (firing) return false;
    const conversation = conversationOf(w.convId);
    if (!conversation) { cancel(w.id); return false; }
    if (busy(conversation) || typeof window.relaySendTo !== 'function') return false;
    firing = true;
    try {
      const { shown, hidden } = await messageFor(w);
      if (busy(conversation)) return false;
      // No message bubble: the answer carries on the previous reply, like a background task finishing in T3.
      if (!await window.relaySendTo(conversation, shown, hidden, { silent: 'wake' })) return false;
      w.runs++;
      w.lastRun = Date.now();
      if (w.kind === 'timer' && w.repeat) w.dueAt = Date.now() + every(w);
      else list = list.filter((item) => item !== w);
      save();
      render();
      return true;
    } finally { firing = false; }
  }
  async function checkOutput(w) {
    if (checking.has(w.id) || w.ended || !w.until || !window.relayProcesses?.output) return;
    checking.add(w.id);
    try {
      const done = await window.relayProcesses.output(w.processId);
      if (!list.includes(w) || w.ended) return;
      if (matchesUntil(done?.text, w.until)) { w.reason = 'matched'; w.ended = true; void fire(w); render(); }
      else if (done?.status && done.status !== 'running') { w.ended = true; void fire(w); render(); }
    } catch { /* wait for the next tick or process exit */ }
    finally { checking.delete(w.id); }
  }
  function tick() {
    const now = Date.now();
    for (const w of list) {
      // A chat that is still answering does not hold back the tasks of the others.
      const free = !busy(conversationOf(w.convId));
      if (w.kind === 'timer' && w.dueAt <= now && free) { void fire(w); break; }
      if (isShell(w)) {
        if (!w.ended && w.timeoutAt && now >= w.timeoutAt) { w.reason = 'timeout'; w.ended = true; }
        if (w.ended && free) { void fire(w); break; }
        if (w.until) void checkOutput(w);
      }
    }
    render();
  }
  // Processes end on their own: their state comes with every change of the process list.
  window.relayProcesses?.onChanged?.((processes) => {
    let changed = false;
    for (const w of list) {
      if (!isShell(w) || w.ended) continue;
      const item = processes.find((p) => p.id === w.processId);
      if (!item || item.status !== 'running') { w.ended = true; changed = true; }
    }
    if (changed) tick();
  });
  setInterval(tick, 1000);

  // ----- The bar above the composer -----
  let dock = null;
  function statusOf(w) {
    if (isShell(w)) {
      if (w.ended) {
        const done = w.reason === 'matched' ? 'output matched' : w.reason === 'timeout' ? 'timed out' : w.reason === 'checked' ? 'checking output' : 'finished';
        return done + (activeTurn ? ', after this answer' : ', sending the result');
      }
      const elapsed = span(Date.now() - w.created);
      return (w.until ? `waiting for "${w.until}"` : 'waiting for output') + ' · ' + elapsed;
    }
    const due = w.dueAt <= Date.now();
    return due ? (activeTurn ? 'due, after this answer' : 'due now') : (w.repeat ? 'every ' + minutesText(w.minutes) + ' · next in ' : 'in ') + span(w.dueAt - Date.now());
  }
  function render() {
    dock ??= document.getElementById('wakeup-dock');
    if (!dock) return;
    const convId = currentConversation?.id;
    const mine = convId ? list.filter((w) => w.convId === convId) : [];
    dock.hidden = !mine.length;
    if (!mine.length) { delete dock.dataset.key; return; } // the content stays while the bar slides away
    const w = [...mine].sort((a, b) => (isShell(a) ? 0 : a.dueAt) - (isShell(b) ? 0 : b.dueAt))[0];
    const key = mine.map((item) => item.id + (item.ended ? '!' : '') + (item.reason || '')).join(',');
    const status = statusOf(w) + (mine.length > 1 ? ' · +' + (mine.length - 1) + ' more' : '');
    if (dock.dataset.key === key) {
      const small = dock.querySelector('.limit-banner-text small');
      if (small) small.textContent = status;
      return;
    }
    dock.dataset.key = key;
    const icon = document.createElement('span');
    icon.className = 'limit-banner-icon';
    icon.innerHTML = `<i class="ph ${isShell(w) ? 'ph-terminal-window' : w.repeat ? 'ph-arrows-clockwise' : 'ph-alarm'}" aria-hidden="true"></i>`;
    const text = document.createElement('span');
    text.className = 'limit-banner-text';
    const strong = document.createElement('strong');
    strong.textContent = isShell(w) ? (w.label || w.command) : w.label;
    strong.title = [isShell(w) ? w.command : '', w.prompt || ''].filter(Boolean).join('\n');
    const small = document.createElement('small');
    small.textContent = status;
    text.append(strong, small);
    const actions = document.createElement('span');
    actions.className = 'limit-banner-actions';
    const button = (label, iconName, run, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'limit-banner-btn' + (primary ? ' primary' : '');
      b.innerHTML = `<i class="ph ${iconName}" aria-hidden="true"></i>`;
      b.append(label);
      b.addEventListener('click', run);
      return b;
    };
    actions.append(button('Run now', 'ph-play', () => {
      if (isShell(w)) { w.reason = 'checked'; w.ended = true; }
      else w.dueAt = Date.now();
      tick();
    }));
    actions.append(button('Stop', 'ph-stop', () => {
      for (const item of mine) {
        if (item.kind === 'command' && item.processId) void window.relayProcesses?.stop?.(item.processId);
        cancel(item.id);
      }
    }, true));
    dock.replaceChildren(icon, text, actions);
  }
  document.addEventListener('conversation-changed', render);

  window.relayWakeups = { add, cancel, render, list: () => list.map((w) => ({ ...w })) };
})();
