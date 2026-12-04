// An independent model for Monaco's inline completions.
(() => {
  const byId = (id) => document.getElementById(id);
  const dialog = byId('editor-completion-dialog');
  const search = byId('editor-completion-search');
  const models = byId('editor-completion-models');
  const notice = byId('editor-completion-status');
  const key = 'relay.editorCompletion.v1';
  let target = readStore(key, null);
  const enabledKey = 'relay.editorCompletionEnabled.v1';
  let enabled = Boolean(target) && readStore(enabledKey, true) === true;
  let groups = null;
  let generation = 0;
  let lastError;
  const pending = new Set();
  const locations = new WeakMap();
  let showing = new WeakMap();
  let redraw = () => {};

  function setEnabled(next) {
    enabled = Boolean(target) && next;
    writeStore(enabledKey, enabled);
    lastError = undefined;
    for (const id of pending) window.relayAI.cancelEditorComplete(id);
    pending.clear();
    showing = new WeakMap();
    queueMicrotask(redraw);
    if (window.monaco) {
      for (const view of monaco.editor.getEditors()) {
        view.trigger('relay', 'editor.action.inlineSuggest.hide');
        view.updateOptions({ inlineSuggest: { enabled } });
      }
    }
  }

  function choose(provider, model) {
    target = { provider, model };
    writeStore(key, target);
    setEnabled(true);
    dialog.close();
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const sections = [];
    for (const group of groups ?? []) {
      if (!group.models?.length) continue;
      const matches = group.name.toLowerCase().includes(query)
        ? group.models
        : group.models.filter(({ model, label }) => (label + ' ' + model).toLowerCase().includes(query));
      if (!matches.length) continue;
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = group.name;
      section.append(heading);
      for (const { model, label } of matches) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'model-option';
        button.dataset.provider = group.id;
        button.dataset.model = model;
        button.title = label;
        const name = document.createElement('span');
        name.className = 'model-name';
        name.textContent = label;
        button.append(modelMark(model, group.id, 16, { byManufacturer: true }), name);
        if (group.id === target?.provider && model === target.model) {
          const check = document.createElement('i');
          check.className = 'ph ph-check model-check';
          check.setAttribute('aria-hidden', 'true');
          button.setAttribute('aria-label', label + ' (selected)');
          button.append(check);
        }
        button.addEventListener('click', () => choose(group.id, model));
        section.append(button);
      }
      sections.push(section);
    }
    const focused = models.contains(document.activeElement) ? document.activeElement.dataset : null;
    models.replaceChildren(...sections);
    if (focused) {
      const button = [...models.querySelectorAll('button')].find(entry => entry.dataset.provider === focused.provider && entry.dataset.model === focused.model);
      (button ?? search).focus({ preventScroll: true });
    }
    if (sections.length) notice.textContent = '';
    else if (!groups || groups.some(group => group.models === null)) notice.textContent = 'Loading models…';
    else if (groups.some(group => group.models.length)) notice.textContent = 'No matching models.';
    else notice.textContent = 'No completion models available.';
  }

  async function open() {
    if (dialog.open) return;
    const request = ++generation;
    search.value = '';
    groups = null;
    render();
    dialog.showModal();
    search.focus();
    const configured = await providersApi.status().catch(() => []);
    if (request !== generation || !dialog.open) return;
    const disabled = new Set(readStore('relay.disabledProviders.v1', []));
    groups = configured.filter(entry => entry.configured && !disabled.has(entry.id))
      .map(({ id, name }) => ({ id, name: name || providerInfo[id]?.name || id, models: null }));
    if (!localModelsHidden()) groups.unshift({ id: 'local', name: 'Ollama', models: null });
    render();
    await Promise.all(groups.map(async group => {
      const { id } = group;
      const loaded = await (id === 'local' || id === 'openrouter' ? loadCatalog(id) : providersApi.models(id)).catch(() => []);
      if (request !== generation || !dialog.open) return;
      group.models = loaded.filter(model => id !== 'openrouter' || !['image', 'audio', 'video'].includes(openrouterInfo[model]?.kind))
        .map(model => ({ model, label: modelDisplay(model, id).label || model }));
      render();
    }));
  }

  search.addEventListener('input', render);
  dialog.addEventListener('keydown', event => {
    const buttons = [...models.querySelectorAll('button')];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement);
    if (event.key === 'Enter' && event.target === search) {
      event.preventDefault();
      buttons[0].click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1) : index - 1;
      (buttons[next] ?? search).focus();
    }
  });
  dialog.addEventListener('close', () => { if (!dialog.open) generation++; });

  function toggle() {
    if (!target) { void open(); return; }
    setEnabled(!enabled);
  }

  function register(reportError, redrawDiagnostics) {
    redraw = redrawDiagnostics;
    monaco.languages.registerInlineCompletionsProvider('*', {
      async provideInlineCompletions(model, position, context, token) {
        const choice = target;
        if (!enabled || !choice || token.isCancellationRequested || context.selectedSuggestionInfo || byId('files-dialog').hidden) return;
        const source = model.getValue();
        const offset = model.getOffsetAt(position);
        const before = source.slice(Math.max(0, offset - 6000), offset);
        const after = source.slice(offset, offset + 2000);
        if (context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Automatic && !before.trim()) return;
        const version = model.getVersionId();
        const id = crypto.randomUUID();
        const cancellation = token.onCancellationRequested(() => window.relayAI.cancelEditorComplete(id));
        pending.add(id);
        try {
          await new Promise(resolve => setTimeout(resolve, 180));
          if (!pending.has(id) || choice !== target || token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version) return;
          const { text } = await window.relayAI.editorComplete({ id, ...choice, before, after });
          if (!text?.trim() || !pending.has(id) || choice !== target || token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version) return;
          lastError = undefined;
          const completions = { items: [{ insertText: text, range: monaco.Range.fromPositions(position) }], enableForwardStability: true };
          if (text.split('\n', 1)[0].trim()) locations.set(completions, { model, line: position.lineNumber });
          return completions;
        } catch (error) {
          if (pending.has(id) && choice === target && !token.isCancellationRequested) {
            const reason = aiError(error);
            if (lastError !== reason) reportError('Inline completion: ' + reason);
            lastError = reason;
          }
        } finally {
          pending.delete(id);
          cancellation.dispose();
        }
      },
      handleItemDidShow(completions) {
        const location = locations.get(completions);
        if (!location) return;
        showing.set(location.model, { completions, line: location.line });
        queueMicrotask(redraw);
      },
      freeInlineCompletions(completions) {
        const model = locations.get(completions)?.model;
        if (!model || showing.get(model)?.completions !== completions) return;
        showing.delete(model);
        queueMicrotask(redraw);
      },
    });
  }

  window.relayEditorCompletion = {
    open, register, toggle, enabled: () => enabled,
    appearsOnLine: (model, line) => showing.get(model)?.line === line,
    label: () => target ? modelDisplay(target.model, target.provider).label : '',
  };
})();

