// A small chat with one subagent, beside the conversation (the chat button of its row in the dock). It shows what the helper
// was asked and what it answered, and the user can write to it directly; written to from here it only reads and searches.
(() => {
  const host = document.querySelector('.workspace > main') ?? document.querySelector('main');
  if (!host) return;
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

  function bubble(side, label, text) {
    const body = el('div', { class: 'agent-chat-text' });
    if (side === 'helper' && typeof renderMessage === 'function') renderMessage(body, text, { linkIcons: true }); else body.textContent = text;
    return el('div', { class: 'agent-chat-msg', 'data-side': side }, el('small', { text: label }), body);
  }

  function close() {
    panel?.remove();
    panel = parts = null;
    openId = '';
    owner = null;
  }

  function render() {
    const current = agent();
    if (!panel || !current) { close(); return; }
    parts.title.textContent = current.title;
    parts.title.title = current.title;
    parts.status.textContent = running(current) ? current.activity || 'Working' : current.status === 'completed' ? 'Done' : current.activity || current.status;
    parts.stop.hidden = !running(current) || Boolean(current.native);
    const stuck = parts.log.scrollHeight - parts.log.scrollTop - parts.log.clientHeight < 40;
    const turns = [...(current.history ?? []), current];
    parts.log.replaceChildren(...turns.flatMap((turn) => [
      turn.brief ? bubble('asker', turn.fromUser ? 'You' : 'Main agent', turn.brief) : null,
      turn.findings ? bubble('helper', current.title, turn.findings) : null,
      !turn.findings && turn.note && !running(turn) ? bubble('helper', current.title, turn.note) : null,
    ]).filter(Boolean));
    if (running(current)) parts.log.append(el('div', { class: 'agent-chat-busy' }, el('i', { class: 'ph ph-circle-notch', 'aria-hidden': 'true' }), el('span', { text: current.activity || 'Working' })));
    if (stuck) parts.log.scrollTop = parts.log.scrollHeight;
    const blocked = running(current) ? 'Working… you can write when it is done.' : '';
    parts.input.disabled = parts.send.disabled = Boolean(blocked) || sending;
    parts.input.placeholder = blocked || 'Message this subagent';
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
    const title = el('strong');
    const status = el('span', { class: 'agent-chat-status' });
    const stop = el('button', { type: 'button', class: 'agent-chat-stop', title: 'Stop this subagent', 'aria-label': 'Stop this subagent' }, el('i', { class: 'ph-fill ph-stop', 'aria-hidden': 'true' }));
    stop.addEventListener('click', () => { void window.relayAI.stopSubagent(openId).catch(() => {}); });
    const shut = el('button', { type: 'button', class: 'agent-chat-close', title: 'Close', 'aria-label': 'Close subagent chat' }, el('i', { class: 'ph ph-x', 'aria-hidden': 'true' }));
    shut.addEventListener('click', close);
    const log = el('div', { class: 'agent-chat-log' });
    const error = el('div', { class: 'agent-chat-error', role: 'alert' });
    const input = el('textarea', { rows: '1', maxlength: '5000', 'aria-label': 'Message this subagent' });
    const button = el('button', { type: 'submit', class: 'agent-chat-send', title: 'Send', 'aria-label': 'Send' }, el('i', { class: 'ph-fill ph-paper-plane-right', 'aria-hidden': 'true' }));
    const form = el('form', { class: 'agent-chat-form' }, input, button);
    form.addEventListener('submit', (event) => { event.preventDefault(); void send(); });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); } });
    panel = el('section', { class: 'agent-chat', 'aria-label': 'Subagent chat' }, el('header', {}, el('div', {}, title, status), stop, shut), log, error, form);
    panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
    parts = { title, status, stop, log, error, input, send: button };
    host.append(panel);
  }

  window.openAgentChat = (id, conversation) => {
    if (!conversation?.agents?.has(id)) return;
    close();
    openId = id;
    owner = conversation;
    build();
    render();
    parts.log.scrollTop = parts.log.scrollHeight;
    if (!parts.input.disabled) parts.input.focus();
  };
  window.refreshAgentChat = (id) => { if (panel && (!id || id === openId)) render(); };
  document.addEventListener('relay:conversation', close);
})();
