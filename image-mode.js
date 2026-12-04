// Image mode: pick an image model in the model menu and the composer writes pictures. The text model
// chosen in the normal model picker first turns the idea into a detailed prompt (optional), then the
// image model generates it. Everything lands in the chat like a normal message.
(() => {
  const byId = (id) => document.getElementById(id);
  const bar = byId('image-mode');
  const field = byId('prompt');
  const state = { on: false, generator: '', name: '', aspect: 'square', improve: true, useBoard: true };
  const aspects = [['square', 'ph-square', 'Square'], ['landscape', 'ph-rectangle', 'Landscape'], ['portrait', 'ph-device-mobile', 'Portrait']];
  const normalPlaceholder = field.placeholder;

  function modelLabel() {
    return typeof modelDisplay === 'function' && selectedModel ? modelDisplay(selectedModel, selectedProvider).label : 'the selected model';
  }

  function render() {
    bar.hidden = !state.on;
    composer.dataset.image = state.on ? 'on' : 'off';
    field.placeholder = state.on ? 'Describe the image you want…' : normalPlaceholder;
    if (!state.on) return;
    const chip = document.createElement('span');
    chip.className = 'image-chip';
    const icon = document.createElement('i');
    icon.className = 'ph ph-image';
    icon.setAttribute('aria-hidden', 'true');
    const name = document.createElement('b');
    name.textContent = state.name;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'image-chip-close';
    close.setAttribute('aria-label', 'Leave image mode');
    close.title = 'Leave image mode';
    close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
    close.addEventListener('click', exit);
    chip.append(icon, name, close);

    const aspectGroup = document.createElement('span');
    aspectGroup.className = 'image-aspects';
    aspectGroup.setAttribute('role', 'radiogroup');
    aspectGroup.setAttribute('aria-label', 'Shape');
    for (const [value, glyph, label] of aspects) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(state.aspect === value));
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML = `<i class="ph ${glyph}" aria-hidden="true"></i>`;
      button.addEventListener('click', () => { state.aspect = value; render(); });
      aspectGroup.append(button);
    }

    const improve = document.createElement('label');
    improve.className = 'image-improve';
    improve.title = 'A text model turns your idea into a detailed prompt before the image is made';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = state.improve;
    box.addEventListener('change', () => { state.improve = box.checked; render(); });
    const text = document.createElement('span');
    text.textContent = state.improve ? 'Prompt:' : 'Use my text as it is';
    improve.append(box, text);
    if (state.improve) {
      const picker = document.createElement('button');
      picker.type = 'button';
      picker.className = 'image-prompt-model';
      picker.textContent = modelLabel();
      picker.title = 'Choose which model writes the prompt';
      picker.addEventListener('click', (event) => { event.preventDefault(); byId('model-picker').click(); });
      improve.append(picker);
    }
    // Pictures that serve as input: the open whiteboard and any images attached to the message.
    const extras = [];
    const board = window.relayBoard?.active() ? window.relayBoard.info() : null;
    if (board?.open && board.items) {
      const label = document.createElement('label');
      label.className = 'image-improve';
      label.title = 'The generator receives your whiteboard drawing as the starting point (sketch to finished picture, or edit it)';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = state.useBoard;
      check.addEventListener('change', () => { state.useBoard = check.checked; });
      label.append(check, Object.assign(document.createElement('span'), { textContent: 'Whiteboard as reference' }));
      extras.push(label);
    }
    const pictures = [...attachedFiles].filter((file) => /^image\//.test(file.type));
    if (pictures.length) extras.push(Object.assign(document.createElement('span'), { className: 'image-improve', textContent: `${pictures.length} attached image${pictures.length === 1 ? '' : 's'} as reference` }));
    bar.replaceChildren(chip, aspectGroup, improve, ...extras);
  }

  function enter({ generator, name }) {
    Object.assign(state, { on: true, generator, name, mode: composer.dataset.mode });
    render();
    field.focus();
    if (typeof modelMenu !== 'undefined' && modelMenu.matches(':popover-open')) modelMenu.hidePopover();
    window.showToast?.(`Image mode: ${name}. Describe the picture; ${state.improve ? 'Prompt: ' + modelLabel() + '.' : 'your text is used as it is.'}`, { key: 'image-mode', kind: 'info', duration: 4500 });
  }
  function exit() {
    state.on = false;
    render();
    field.focus();
  }
  document.getElementById('model-picker').addEventListener('change', () => { if (state.on) render(); });
  composer.addEventListener('workspace-mode', () => { if (state.on && composer.dataset.mode !== state.mode) exit(); });

  async function submit(text) {
    if (!state.on || activeTurn) return false;
    const history = composer.dataset.mode === 'chat' ? chatMessages : messages;
    const writer = { model: selectedModel, provider: selectedProvider };
    // Reference pictures: the whiteboard drawing and attached images.
    const references = [];
    if (state.useBoard && window.relayBoard?.active()) {
      const drawing = await window.relayBoard.reference('screen').catch(() => null);
      if (drawing) references.push(drawing);
    }
    for (const file of [...attachedFiles].filter((item) => /^image\/(?:png|jpeg|webp)$/.test(item.type)).slice(0, 3)) {
      if (file.size <= 6 * 1024 * 1024) references.push({ data: new Uint8Array(await file.arrayBuffer()).toBase64(), mime: file.type });
    }
    if (references.length) clearAttachments();
    const turn = activeTurn = { id: crypto.randomUUID(), startedAt: performance.now(), stopRequested: false, imageFlow: true, user: null, response: null, effects: 0, reply: '', ...writer };
    const draft = field.value;
    field.value = '';
    updateComposer();
    setChatStatus('');
    turn.user = appendMessage('user', text);
    const view = appendMessage('assistant', '');
    turn.response = { row: view.row, body: view.body };
    const row = view.row;
    // The same "Working for …" line and activity (with the writer's thinking) as under any reply.
    turn.workStatus = document.createElement('div');
    turn.workStatus.className = 'work-status';
    turn.workDots = document.createElement('span');
    turn.workDots.className = 'work-dots';
    turn.workDots.dataset.phase = 'thinking';
    turn.workDots.setAttribute('aria-hidden', 'true');
    turn.workDots.append(...Array.from({ length: 3 }, () => document.createElement('i')));
    turn.workTime = document.createElement('span');
    turn.workStatus.append(turn.workDots, turn.workTime);
    view.body.before(turn.workStatus);
    updateWorkStatus(turn);
    turn.workTimer = setInterval(() => updateWorkStatus(turn), 250);
    showActivity(turn);
    const card = document.createElement('div');
    card.className = 'image-progress';
    row.append(card);
    // One progress card from the start: the image begins as soon as the prompt is ready.
    const status = (label) => {
      const text = document.createElement('span');
      text.setAttribute('role', 'status');
      text.textContent = label;
      const bar = document.createElement('div');
      bar.className = 'image-progress-bar';
      bar.append(document.createElement('i'));
      card.replaceChildren(text, bar);
      bar.firstChild.style.width = '8%';
    };
    const prompt = text;
    try {
      turn.imageRetry = true;
      setActivityLine(turn, 'Using Image · Generating Image · ' + state.name);
      beginImageProgress(card, references.length ? 'Editing image' : 'Creating image');
      const generated = await aiService.retryImage({ id: turn.id, generator: state.generator, prompt, aspect: state.aspect, transparent: false, references });
      if (generated.cancelled || turn.stopRequested) throw Object.assign(new Error('Stopped.'), { stopped: true });
      clearInterval(card.timer);
      card.remove();
      clearInterval(turn.workTimer);
      updateWorkStatus(turn, true);
      turn.activityList?.append(promptRow(prompt));
      finishActivity(turn);
      foldActivity(turn);
      showGeneratedImages(row, [generated.image]);
      // The prompt that was used, folded away above the picture.
      const assistant = { role: 'assistant', content: `Generated an image with ${state.name}.\n\nPrompt: ${prompt}`, label: state.name, provider: 'image', model: state.generator, imagePrompt: prompt };
      recordGeneratedImages(assistant, [generated.image]);
      assistantMessagesByRow.set(row, assistant);
      history.push({ role: 'user', content: text, promptText: text }, assistant);
      if (!currentConversation.title || currentConversation.title === defaultTitle) {
        const provisional = text.split('\n')[0].slice(0, chatTitle.maxLength).trim() || defaultTitle;
        setChatTitle(provisional);
      }
      renderConversations();
      saveConversations();
    } catch (error) {
      clearInterval(card.timer);
      card.remove();
      turn.user.row.remove();
      row.remove();
      chatLog.hidden = !history.length;
      if (!field.value.trim()) field.value = draft || text;
      if (!error.stopped) window.showToast?.(aiError(error), { key: 'image-error', kind: 'error' });
    } finally {
      clearInterval(card.timer);
      clearInterval(turn.workTimer);
      turns.delete(turn.id);
      activeTurn = null;
      stopMessage.disabled = false;
      updateComposer();
      field.focus();
    }
    return true;
  }

  setInterval(() => { if (state.on && !activeTurn) render(); }, 2000);
  // What goes to the chat model along with the user's words.
  const order = ({ name, aspect }) => `(The user picked ${name} as the image model. Reply as you normally would. If the message asks for a picture, or describes one, also create it with the generate_image tool (through the relay MCP server if your tools come from it, not your own image tool), aspect ${aspect}, using an attached or drawn picture as the reference if there is one.)`;
  window.relayImageMode = { active: () => state.on, enter, exit, submit, order, state };
})();
