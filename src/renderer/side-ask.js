// A quick question about one reply, asked in a small window at the side. The model gets that reply, the ten messages before
// it and the questions asked here, and can look things up on the web and in Relay's browser; nothing of it goes into the conversation. The window is saved with its
// chat (also over a restart) until it is closed.
(() => {
  const host = document.querySelector('.workspace > main');
  const bar = host?.querySelector('.composer');
  const chat = document.getElementById('chat-log');
  if (!bar || !chat) return;
  let panel = null, parts = null, running = null;
  let owner = null, state = null; // the chat the window belongs to, and what is saved with it: { reply, turns, draft, collapsed }
  let files = []; // { file, url } waiting to go with the next question; url: the preview of a picture
  const urls = new Set();
  let folding = null, stopFolding = null; // the movement under way and what tidies up after it

  // The model of these questions is the chat's current one. Another one chosen here holds for this window only.
  function chosen() {
    const own = state?.model;
    const usable = own?.model && !modelLock(own.provider, own.model) && (own.provider === 'local' ? !localModelsHidden() : connectedProviders.includes(own.provider));
    return usable ? { provider: own.provider, model: own.model, level: own.level } : { provider: selectedProvider, model: selectedModel };
  }
  function choose({ provider, model, level }) {
    if (!state) return;
    if (provider === selectedProvider && model === selectedModel && !level) delete state.model;
    else state.model = { provider, model, ...(level && { level }) };
    save();
    showModel();
  }
  function showModel() {
    if (!parts) return;
    const { provider, model, level } = chosen();
    parts.model.replaceChildren(model ? modelMark(model, provider, 17) : providerMark(provider, 17), icon('ph ph-caret-down'));
    parts.model.title = model ? [`${providerInfo[provider]?.name ?? provider}: ${modelDisplay(model, provider).label}`, level && (thinkingLabels[level] ?? level)].filter(Boolean).join(' · ') : 'Choose model';
    parts.model.setAttribute('aria-label', 'Model for quick questions. ' + parts.model.title);
  }
  function openModels() {
    if (modelMenu.matches(':popover-open')) { modelMenu.hidePopover(); return; }
    void openModelMenu(undefined, parts.model, { ...chosen(), set: choose });
  }

  const icon = (name) => { const node = document.createElement('i'); node.className = name; node.setAttribute('aria-hidden', 'true'); return node; };
  const el = (tag, className, ...children) => { const node = document.createElement(tag); node.className = className; node.append(...children); return node; };
  const button = (className, symbol, label, run) => {
    const node = el('button', className, icon(symbol));
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    node.addEventListener('click', run);
    return node;
  };

  // Never over the chat: beside its column, which moves aside when the free space there is too small, and in a narrow pane
  // between the messages and the message box, with the messages ending above it.
  const GAP = 12, NARROWEST = 290, WIDEST = 400, COLUMN = 825;
  const cards = document.getElementById('chat-side-cards'); // files, context, subagents: they end above the question
  function place() {
    if (!panel) return;
    const area = host.getBoundingClientRect();
    const edge = cards ? Math.min(28, parseFloat(getComputedStyle(cards).right) || GAP) : GAP; // clear of the split handle, like the cards
    const free = (area.width - COLUMN) / 2 - GAP - edge;
    // The chat stays centred in its pane. The window stands beside the column when the margin there holds it,
    // and above the message box when it does not.
    const beside = free >= NARROWEST;
    const width = beside ? Math.min(WIDEST, free) : bar.offsetWidth;
    host.style.paddingRight = '';
    panel.style.width = width + 'px';
    panel.style.right = (beside ? edge : (area.width - width) / 2) + 'px';
    let bottom = GAP;
    if (!beside) {
      const dock = parseFloat(document.documentElement.style.getPropertyValue('--composer-dock')) || 0;
      bottom = area.bottom - bar.getBoundingClientRect().top + dock + 8;
    }
    panel.style.bottom = bottom + 'px';
    // The window stays on the message box; the buttons that float there (to the latest message, the changes) go above it.
    if (beside) host.style.removeProperty('--side-ask-lift');
    else host.style.setProperty('--side-ask-lift', panel.offsetHeight + 8 + 'px');
    // Only cards in the window's own strip give way to it.
    const under = Boolean(cards) && cards.getBoundingClientRect().left < area.right - parseFloat(panel.style.right) - 1;
    const shown = under ? [...cards.children].filter((card) => card.offsetHeight) : [];
    const shared = shown.length || host.querySelector(':scope > .agent-chat');
    // The window stops where the cards above would no longer be usable: a folded dock keeps its line, the others a few rows.
    let needed = shown.length ? cards.getBoundingClientRect().top - area.top + 10 : 60;
    for (const card of shown) {
      const least = card.matches('.agents-dock[data-collapsed]') ? card.offsetHeight : Math.min(card.scrollHeight + 2, card.matches('.agents-dock') ? 160 : 96);
      card.style.minHeight = least + 'px';
      needed += least + 10;
    }
    const most = area.height - bottom - needed;
    panel.style.maxHeight = Math.max(150, Math.min(560, most, shared || !beside ? (area.height - (beside ? 0 : bottom)) * .55 : most)) + 'px';
    if (under) host.style.setProperty('--side-ask-top', bottom + panel.offsetHeight + 10 + 'px');
    else host.style.removeProperty('--side-ask-top');
    chat.style.marginBottom = beside ? '' : panel.offsetHeight + 8 + 'px';
  }
  let queued = 0;
  const replace = () => { queued ||= requestAnimationFrame(() => { queued = 0; place(); }); };
  const resized = new ResizeObserver(replace);
  const neighbours = new MutationObserver(replace); // a card or the subagent chat opened or closed

  function stop() {
    if (!running) return;
    window.relayAI.cancelSideAsk(running);
    running = null;
  }
  const save = () => { if (owner && owner === currentConversation) void saveConversations(); };
  // Takes the window off the screen; what it holds stays with its chat.
  function detach() {
    stop();
    resized.disconnect();
    neighbours.disconnect();
    folding?.cancel();
    folding = null;
    panel?.remove();
    panel = parts = null;
    files = [];
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    host.style.paddingRight = chat.style.marginBottom = '';
    host.style.removeProperty('--side-ask-top');
    host.style.removeProperty('--side-ask-lift');
    for (const card of cards?.children ?? []) card.style.minHeight = '';
    owner = state = null;
  }
  // Closed by the user: gone for good.
  function close() {
    if (owner) delete owner.sideAsk;
    save();
    detach();
  }

  // Files for the question, read by the same code as those of the message box.
  function addFiles(list) {
    const readable = [...list].filter((file) => !window.relayMedia?.isAudio(file) && !window.relayMedia?.isVideo(file));
    if (readable.length < list.length) window.showToast?.('Audio and video can only be attached in the main chat.', { key: 'side-ask', kind: 'info', duration: 5000 });
    try { checkAttachmentLimits([...files, ...readable]); } catch (error) { window.showToast?.(error.message, { key: 'side-ask', kind: 'info', duration: 5000 }); return; }
    for (const file of readable) {
      const url = isPicture(file) ? URL.createObjectURL(file) : null;
      if (url) urls.add(url);
      files.push({ file, url });
    }
    drawFiles();
    fold(false);
  }
  function fileView({ file, url }) {
    const item = el('li', url ? 'side-ask-picture' : 'side-ask-file');
    item.title = file.name;
    if (url) {
      const picture = document.createElement('img');
      picture.src = url;
      picture.alt = file.name;
      makeImageInspectable(picture, file.name);
      item.append(picture);
    } else {
      const tile = el('span', 'file-tile', icon('ph-fill ph-' + describeFile(file).icon));
      paintFileTile(tile, file.name);
      item.append(tile, Object.assign(document.createElement('span'), { textContent: displayFileName(file.name) }));
    }
    return item;
  }
  function drawFiles() {
    parts.files.replaceChildren(...files.map((entry) => {
      const item = fileView(entry);
      item.append(button('icon-button remove-file', 'ph ph-x', 'Remove ' + entry.file.name, () => {
        files = files.filter((other) => other !== entry);
        drawFiles();
        parts.input.focus();
      }));
      return item;
    }));
    sync();
  }

  function setFolded(folded) {
    panel.toggleAttribute('data-collapsed', folded);
    mark();
    parts.fold.title = folded ? 'Show quick question' : 'Fold down';
    parts.fold.setAttribute('aria-label', parts.fold.title);
    parts.fold.setAttribute('aria-expanded', String(!folded));
  }

  // Folded down to its title line, like the cards above it; a question being answered goes on.
  function fold(folded = !panel.hasAttribute('data-collapsed')) {
    if (folded === panel.hasAttribute('data-collapsed')) { if (!folded) parts.input.focus(); return; }
    const box = panel, { log } = parts;
    const from = box.offsetHeight; // also in the middle of the opposite movement
    if (folding) { folding.cancel(); stopFolding(); }
    if (folded && box.contains(document.activeElement)) parts.fold.focus();
    const full = log.offsetHeight;
    setFolded(folded);
    state.collapsed = folded;
    save();
    if (!folded) { log.scrollTop = log.scrollHeight; parts.input.focus({ preventScroll: true }); }
    const to = box.offsetHeight;
    if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // The window slides down to its title line and up from it; what is inside keeps its layout meanwhile and is only cut off.
    log.style.height = (folded ? full : log.offsetHeight) + 'px';
    box.setAttribute('data-folding', '');
    const timing = { duration: 300, easing: 'cubic-bezier(.32, .72, 0, 1)' };
    const moving = folding = box.animate({ height: [from + 'px', to + 'px'] }, timing);
    const fading = [...box.children].slice(1).map((part) => part.animate({ opacity: folded ? [1, 0] : [0, 1] }, timing));
    const done = () => {
      if (folding === moving) folding = null;
      for (const fade of fading) fade.cancel();
      box.removeAttribute('data-folding');
      log.style.height = '';
    };
    moving.addEventListener('finish', done);
    // The cards above move with it in the same frame, so it never runs into them.
    const follow = () => { if (folding === moving && panel === box) { place(); requestAnimationFrame(follow); } };
    follow();
    stopFolding = done;
  }

  // Folded, the title line itself shows that the answer is still being written.
  function mark() {
    panel.querySelector('.side-ask-excerpt').classList.toggle('side-ask-shine', Boolean(running) && panel.hasAttribute('data-collapsed'));
  }

  function sync() {
    const busy = Boolean(running);
    mark();
    parts.send.disabled = !busy && !parts.input.value.trim() && !files.length;
    parts.send.title = busy ? 'Stop' : 'Ask';
    parts.send.setAttribute('aria-label', parts.send.title);
    parts.send.replaceChildren(document.querySelector(busy ? '#stop-message svg' : '#send-message svg').cloneNode(true));
  }

  async function thinkingFor(provider, model, level) {
    const levels = await levelsOf(provider, model).catch(() => []);
    return levels.length ? startLevel(levels, model, level ?? effortFor(provider, model, shownChat())) : undefined;
  }
  // The same web setting as the chat. Clicking and typing on pages only where the chat may do it without asking.
  function webAccess() {
    const code = composer.dataset.mode === 'code';
    return { webPolicy: code ? document.getElementById('code-web')?.value : undefined, control: code && agentMode.value === 'auto' };
  }

  async function ask() {
    const text = parts.input.value.trim();
    if ((!text && !files.length) || running) return;
    const { provider, model, level } = chosen();
    if (!model) { window.showToast?.('Choose a model first.', { key: 'side-ask', kind: 'info', duration: 4000 }); return; }
    const id = running = crypto.randomUUID();
    const mine = panel, kept = state;
    kept.draft = text; // should Relay close before the answer is here, the question is still in the box
    save();
    const { log, input } = parts;
    const sent = files;
    input.value = '';
    files = [];
    drawFiles();
    const answer = el('div', 'side-ask-answer');
    const status = el('div', 'side-ask-status side-ask-shine', 'Thinking');
    status.setAttribute('role', 'status');
    if (sent.length) log.append(el('ul', 'side-ask-files sent', ...sent.map(fileView)));
    if (text) log.append(Object.assign(el('div', 'side-ask-question'), { textContent: text }));
    log.append(answer, status);
    // Once arrived, a part loses the class: folding and unfolding the window must not play it again.
    for (const part of [...log.children].slice(-(2 + Boolean(text) + Boolean(sent.length)))) {
      part.classList.add('side-ask-enter');
      part.addEventListener('animationend', (event) => { if (event.animationName === 'side-ask-enter') part.classList.remove('side-ask-enter'); });
    }
    log.scrollTop = log.scrollHeight;
    sync();
    const show = (value) => {
      const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
      renderMessage(answer, value, { linkIcons: true });
      if (atEnd) log.scrollTop = log.scrollHeight;
    };
    let written = '';
    // What it does right now, until words come: thinking, or a page it opens.
    parts.progress = (from, event) => {
      if (from !== id) return;
      if (event.text) { written += event.text; status.remove(); show(written); }
      if (event.step) {
        if (written && !written.endsWith('\n\n')) written += '\n\n';
        status.textContent = event.step;
        if (!status.isConnected) answer.after(status);
        log.scrollTop = log.scrollHeight;
      }
    };
    let result, question;
    try {
      const { content, images } = await buildMessage(text, sent.map((entry) => entry.file), { save: false });
      question = { role: 'user', content, ...(images?.length && { images }) };
      if (running !== id) result = { cancelled: true }; // stopped while the files were being read
      else       result = await window.relayAI.sideAsk({ id, model, provider, reply: kept.reply, context: kept.context, incognito: currentConversation.incognito === true,
        think: await thinkingFor(provider, model, level), ...webAccess(),
        messages: [...kept.turns.map(({ role, content, images }) => ({ role, content, ...(images && { images }) })), question] });
    } catch (error) { result = { error: aiError(error) }; }
    if (running === id) running = null;
    status.remove();
    if (panel !== mine) return; // closed meanwhile
    if (result?.text) {
      kept.turns.push({ ...question, text, names: sent.map((entry) => entry.file.name) }, { role: 'assistant', content: result.text });
      kept.draft = input.value;
      save();
      show(result.text);
    } else if (!written || result?.error) {
      answer.classList.add('side-ask-note');
      answer.textContent = result?.error ?? 'Stopped.';
      if (!input.value) input.value = text;
      if (!files.length) { files = sent; drawFiles(); }
    }
    sync();
    if (!mine.hasAttribute('data-collapsed')) input.focus();
  }

  function open(text, context = []) {
    detach();
    owner = currentConversation;
    state = owner.sideAsk = { reply: text, context, turns: [] };
    build();
    save();
    parts.input.focus();
  }

  // What was asked before, drawn again.
  function redraw() {
    for (const turn of state.turns) {
      if (turn.role === 'assistant') {
        const answer = el('div', 'side-ask-answer');
        parts.log.append(answer);
        renderMessage(answer, turn.content, { linkIcons: true });
        continue;
      }
      if (turn.names?.length) parts.log.append(el('ul', 'side-ask-files sent', ...turn.names.map((name) => fileView({ file: new File([], name), url: null }))));
      if (turn.text) parts.log.append(Object.assign(el('div', 'side-ask-question'), { textContent: turn.text }));
    }
  }

  function restore() {
    if (panel && owner === currentConversation) return;
    detach();
    if (!currentConversation?.sideAsk?.reply) return;
    owner = currentConversation;
    state = owner.sideAsk;
    build();
  }

  function build() {
    const text = state.reply;
    const quote = el('span', 'side-ask-excerpt');
    quote.textContent = '“' + text.replace(/[#*`_>]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 240) + '”';
    const input = document.createElement('textarea');
    input.rows = 1;
    input.maxLength = 8000;
    input.placeholder = 'Quick question…';
    input.setAttribute('aria-label', 'Quick question about this reply');
    const log = el('div', 'side-ask-log');
    log.setAttribute('aria-live', 'polite');
    const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
    picker.addEventListener('change', () => { addFiles(picker.files); picker.value = ''; });
    const add = button('icon-button side-ask-add', '', 'Attach files', () => picker.click());
    add.replaceChildren(document.querySelector('#attach svg').cloneNode(true));
    const pick = button('icon-button side-ask-model', '', 'Choose model', openModels);
    pick.setAttribute('aria-haspopup', 'dialog');
    pick.setAttribute('aria-controls', 'model-menu');
    const mic = button('icon-button side-ask-mic', 'ph ph-microphone', 'Dictate', () => window.relayDictation?.toggle((heard) => {
      if (!input.isConnected) return;
      input.value = [input.value.trimEnd(), heard].filter(Boolean).join(' ');
      sync();
      input.focus();
    }));
    mic.hidden = !window.relayDictation;
    const send = button('icon-button send side-ask-send', 'ph ph-arrow-up', 'Ask', () => { if (running) stop(); else void ask(); });
    const folder = button('icon-button side-ask-fold', 'ph ph-caret-down', 'Fold down', () => fold());
    folder.setAttribute('aria-expanded', 'true');
    quote.addEventListener('click', () => fold());
    panel = el('section', 'side-ask',
      el('header', '', icon('ph ph-arrow-bend-up-left'), quote, folder, button('icon-button', 'ph ph-x', 'Close', close)),
      log, el('ul', 'side-ask-files'), el('div', 'side-ask-row', picker, add, input, pick, mic, send));
    panel.setAttribute('aria-label', 'Quick question');
    parts = { log, input, model: pick, fold: folder, files: panel.querySelector(':scope > .side-ask-files'), send, mic, progress: null };
    input.addEventListener('input', () => { sync(); state.draft = input.value; save(); });
    input.value = state.draft ?? '';
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void ask(); }
    });
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || (window.relayDictation && window.relayDictation.state() !== 'idle')) return;
      event.stopPropagation();
      close();
      promptField.focus();
    });
    // Pasted and dropped files belong to this question, not to the message box.
    input.addEventListener('paste', (event) => {
      if (!event.clipboardData?.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      addFiles(event.clipboardData.files);
    });
    for (const type of ['dragenter', 'dragover', 'drop']) panel.addEventListener(type, (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      if (type === 'drop') addFiles(event.dataTransfer.files);
    });
    host.append(panel);
    showModel();
    redraw();
    setFolded(Boolean(state.collapsed));
    sync();
    place();
    log.scrollTop = log.scrollHeight;
    resized.observe(host);
    resized.observe(bar);
    resized.observe(panel);
    neighbours.observe(host, { childList: true });
    if (cards) neighbours.observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }

  window.relayAI.onSideAskProgress((id, event) => parts?.progress?.(id, event));
  document.addEventListener('relay:dictation', (event) => {
    parts?.mic.classList.toggle('recording', event.detail === 'recording');
    parts?.mic.classList.toggle('working', event.detail === 'working');
  });
  modelPicker.addEventListener('change', showModel);
  document.addEventListener('relay:conversation', restore);
  setTimeout(restore, 0); // the chat that is already on screen
  window.relaySideAsk = { open, close };
})();
