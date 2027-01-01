// A small chat with one subagent, beside the conversation (the chat button of its row in the dock). It shows what the helper
// was asked and what it answered, and the user can write to it directly; written to from here it only reads and searches.
(() => {
  if (!window.relaySideWindows) return;
  let openId = '', owner = null, panel = null, parts = null, sending = false;
  const running = (agent) => agent.status === 'queued' || agent.status === 'running';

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
  const agent = () => owner?.agents?.get(openId);
  // What was said with a helper so far. Relay goes on from this when it does not have the helper's own conversation: one that
  // the provider's agent started by itself, or one from before a restart.
  window.subagentRecord = (current) => {
    const thread = [...(current.history ?? []), current].flatMap((turn) => [
      turn.brief && { role: 'user', content: turn.brief },
      (turn.findings || turn.note) && { role: 'assistant', content: turn.findings || turn.note },
    ].filter(Boolean));
    const known = current.model && current.provider;
    return { title: current.title, provider: known ? current.provider : selectedProvider, model: known ? current.model : selectedModel, effort: current.effort || undefined, thread };
  };

  // What the helper was asked stands on the right like a question, what it found reads as the answer.
  function bubble(side, text) {
    if (side === 'asker') {
      const node = el('div', { class: 'side-ask-question', text });
      // A long brief from the main agent is cut to a few lines; a click shows all of it.
      node.addEventListener('click', () => node.toggleAttribute('data-open'));
      return node;
    }
    const node = el('div', { class: 'side-ask-answer' });
    if (typeof renderMessage === 'function') renderMessage(node, text, { linkIcons: true }); else node.textContent = text;
    return node;
  }

  function close() {
    if (panel) window.relaySideWindows.remove(panel);
    panel = parts = null;
    openId = '';
    owner = null;
  }

  function render() {
    const current = agent();
    if (!panel || !current) { close(); return; }
    parts.title.textContent = current.title;
    parts.title.title = current.title;
    const { model, provider } = current;
    parts.mark.hidden = !model || !provider;
    if (!parts.mark.hidden && parts.mark.dataset.model !== provider + ':' + model) {
      parts.mark.dataset.model = provider + ':' + model;
      parts.mark.replaceChildren(modelMark(model, provider, 17));
      parts.mark.title = modelDisplay(model, provider).label;
      parts.mark.setAttribute('aria-label', parts.mark.title);
    }
    const stuck = parts.log.scrollHeight - parts.log.scrollTop - parts.log.clientHeight < 40;
    const opened = [...parts.log.querySelectorAll('.side-ask-question')].map((node) => node.hasAttribute('data-open'));
    const turns = [...(current.history ?? []), current];
    parts.log.replaceChildren(...turns.flatMap((turn) => [
      turn.brief ? bubble('asker', turn.brief) : null,
      turn.findings ? bubble('helper', turn.findings) : null,
      !turn.findings && turn.note && !running(turn) ? bubble('helper', turn.note) : null,
    ]).filter(Boolean));
    parts.log.querySelectorAll('.side-ask-question').forEach((node, index) => node.toggleAttribute('data-open', Boolean(opened[index])));
    if (running(current)) parts.log.append(el('div', { class: 'side-ask-status side-ask-shine', text: current.activity || 'Working' }));
    if (stuck) parts.log.scrollTop = parts.log.scrollHeight;
    parts.title.classList.toggle('side-ask-shine', running(current) && panel.hasAttribute('data-collapsed'));
    sync();
  }

  // One button, as in the message box: it stops a helper that works and sends to one that is done.
  function sync() {
    const current = agent();
    if (!panel || !current) return;
    const busy = running(current), stoppable = busy && !current.native;
    parts.input.placeholder = busy ? 'Draft a reply…' : 'Message subagent…';
    parts.send.disabled = busy ? !stoppable : sending || !parts.input.value.trim();
    parts.send.title = stoppable ? 'Stop this subagent' : 'Send';
    parts.send.setAttribute('aria-label', parts.send.title);
    parts.send.replaceChildren(document.querySelector(stoppable ? '#stop-message svg' : '#send-message svg').cloneNode(true));
  }

  async function send() {
    const text = parts.input.value.trim();
    const current = agent();
    if (!text || !current || sending || running(current)) return;
    const id = openId, conversation = owner;
    sending = true;
    parts.input.value = '';
    parts.error.textContent = '';
    window.expectSubagent?.(id, conversation, text);
    render();
    let result;
    const mode = conversation.mode ?? 'chat';
    try { result = await window.relayAI.messageSubagent({ id, message: text, record: window.subagentRecord(current), mode, webPolicy: mode === 'code' ? document.getElementById('code-web')?.value : undefined }); }
    catch (error) { result = { error: String(error?.message ?? error) }; }
    sending = false;
    window.expectSubagent?.(id, null);
    if (!panel || openId !== id) return;
    if (result?.error) { parts.error.textContent = result.error; parts.input.value ||= text; }
    render();
    parts.input.focus();
  }

  function build() {
    const title = el('span', { class: 'side-ask-excerpt' });
    const icon = (name) => el('i', { class: 'ph ' + name, 'aria-hidden': 'true' });
    const folder = el('button', { type: 'button', class: 'icon-button side-ask-fold' }, icon('ph-caret-down'));
    const shut = el('button', { type: 'button', class: 'icon-button agent-chat-close', title: 'Close', 'aria-label': 'Close subagent chat' }, icon('ph-x'));
    const fold = () => { window.relaySideWindows.fold(panel, !panel.hasAttribute('data-collapsed')); render(); };
    folder.addEventListener('click', fold);
    title.addEventListener('click', fold);
    shut.addEventListener('click', close);
    const log = el('div', { class: 'side-ask-log', 'aria-live': 'polite' });
    const error = el('div', { class: 'agent-chat-error', role: 'alert' });
    const input = el('textarea', { rows: '1', maxlength: '5000', 'aria-label': 'Message this subagent' });
    const mark = el('span', { class: 'side-ask-model agent-model', role: 'img' });
    const mic = window.relaySideWindows.microphone(input);
    const button = el('button', { type: 'button', class: 'icon-button send side-ask-send' });
    button.addEventListener('click', () => { if (running(agent())) void window.relayAI.stopSubagent(openId).catch(() => {}); else void send(); });
    input.addEventListener('input', sync);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); } });
    panel = el('section', { class: 'side-ask agent-chat', 'aria-label': 'Subagent chat' }, el('header', {}, icon('ph-arrow-bend-up-left'), title, folder, shut), log, error, el('div', { class: 'side-ask-row' }, input, mark, mic, button));
    panel.addEventListener('keydown', (event) => { if (event.key === 'Escape' && (!window.relayDictation || window.relayDictation.state() === 'idle')) { event.stopPropagation(); close(); } });
    parts = { title, log, error, input, mark, send: button };
    window.relaySideWindows.add(panel, { order: 1, name: 'subagent chat', button: folder });
  }

  window.openAgentChat = (id, conversation) => {
    if (!conversation?.agents?.has(id)) return;
    close();
    openId = id;
    owner = conversation;
    build();
    render();
    parts.log.scrollTop = parts.log.scrollHeight;
    if (!running(agent())) parts.input.focus();
  };
  window.refreshAgentChat = (id) => { if (panel && (!id || id === openId)) render(); };
  document.addEventListener('relay:conversation', close);
})();
