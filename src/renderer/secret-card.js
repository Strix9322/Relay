// The private card an agent's request for a GitHub token puts in its reply. The value goes straight to Relay's
// encrypted store: the model, the chat and its history only ever learn whether a token was saved.
(() => {
  const tokenPage = 'https://github.com/settings/personal-access-tokens/new';
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const node = make('i', 'ph ph-' + name);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };

  // Returns the parts of the card. onSave(value) may throw: its message is shown under the field.
  window.relaySecretCard = ({ reason }, { onSave, onDecline }) => {
    const head = make('div', 'question-head');
    head.append(icon('lock-key'), make('span', 'question-title', 'GitHub token'));

    const why = make('p', 'secret-reason', reason);
    why.hidden = !reason;

    const field = make('div', 'secret-field');
    const input = make('input', 'question-other-input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'Paste the token';
    input.setAttribute('aria-label', 'GitHub token');
    const reveal = make('button', 'icon-button secret-reveal');
    reveal.type = 'button';
    reveal.title = 'Show the value';
    reveal.setAttribute('aria-label', 'Show the value');
    reveal.append(icon('eye'));
    reveal.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      reveal.replaceChildren(icon(show ? 'eye-slash' : 'eye'));
      input.focus();
    });
    field.append(input, reveal);

    const note = make('p', 'secret-note', 'Stored encrypted on this computer and never sent to the model. ');
    const link = make('a', '', 'Create a token');
    link.href = tokenPage;
    link.addEventListener('click', (event) => { event.preventDefault(); void window.relayApp?.openExternal?.(tokenPage); });
    note.append(link);

    const foot = make('div', 'question-foot');
    const decline = make('button', 'question-skip', 'Not now');
    decline.type = 'button';
    decline.addEventListener('click', onDecline);
    const save = make('button', 'action-button primary small question-submit', 'Save');
    save.type = 'button';
    save.disabled = true;
    const submit = async () => {
      if (!input.value.trim() || save.dataset.busy) return;
      save.dataset.busy = '1';
      try { await onSave(input.value.trim()); }
      catch (error) {
        delete save.dataset.busy;
        note.textContent = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        note.classList.add('secret-error');
      }
    };
    input.addEventListener('input', () => { save.disabled = !input.value.trim(); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); void submit(); }
      if (event.key === 'Escape') { event.preventDefault(); onDecline(); }
    });
    save.addEventListener('click', submit);
    foot.append(decline, save);
    return [head, why, field, note, foot];
  };
})();
