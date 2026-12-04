// Chat mode is for questions. When a request needs real work, the model asks for Code mode (an approval card, see
// chat.js) and waits for the answer. Denied, it carries on in the chat. Accepted, its reply ends and the same conversation
// goes on in Code mode, without a message from the user appearing.
(() => {
  const cliProviders = new Set(['claude', 'codex', 'antigravity', 'xai']);
  const note = 'Continue. (The user accepted Code mode: this conversation is now in Code mode. Carry out their request from above.)';

  // The agents' own apps need a folder to work in: it is asked for first.
  async function folder() {
    if (!cliProviders.has(selectedProvider) || await window.relayWorkspace.current()) return true;
    window.showToast?.('Choose a workspace folder to continue in Code mode.', { key: 'code-suggest', kind: 'info', duration: 6000 });
    document.getElementById('choose-workspace')?.click();
    for (let waited = 0; waited < 240; waited++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await window.relayWorkspace.current()) return true;
    }
    return false;
  }

  // The conversation moves over as a whole: its history and what is on screen.
  // The layout changes with a short cross-fade instead of a jump.
  function move() {
    moveNow();
    return undefined;
  }
  function moveNow() {
    const history = [...chatMessages, ...messages];
    messages.splice(0, messages.length, ...history);
    chatMessages.splice(0, chatMessages.length);
    Object.assign(currentConversation, { messages: [...history], chatMessages: [] });
    for (const row of chatLog.children) row.dataset.mode = 'code';
    setWorkspaceMode('code');
    currentConversation.mode = 'code';
    saveConversations();
    renderConversations();
  }

  async function proceed(conversation) {
    conversation.continueInCode = true;
    // Another chat is on screen: this one goes on when it is opened again.
    if (conversation !== currentConversation || activeTurn) return;
    delete conversation.continueInCode;
    const here = () => conversation === currentConversation && !activeTurn;
    if (composer.dataset.mode === 'chat') moveNow();
    if (!await folder() || !here()) return;
    window.relayChatSend(note, '', { silent: true });
  }

  document.addEventListener('relay:conversation', () => {
    if (currentConversation.continueInCode) setTimeout(() => { void proceed(currentConversation); }, 0);
  });

  // A request to build something (a game, an app, a page, a script) goes to Code mode at once, before any model is asked:
  // weaker models pick a connector (a docs tool) instead of asking for Code mode.
  const buildVerb = /\b(make|build|create|write|code|program|develop|implement|generate|design|fix|add|napisz|zr[oó]b|stw[oó]rz|zbuduj|wygeneruj|zaprogramuj|napraw|dodaj|przerób|przerob)\b/i;
  const buildThing = /\b(game|app|application|website|web ?page|webpage|page|html|css|javascript|typescript|python|script|program|bot|api|server|component|function|class|extension|plugin|cli|gr[aęeą]|aplikacj\w*|stron\w*|skrypt\w*|program\w*|wtyczk\w*|rozszerzeni\w*)\b/i;
  const wantsCode = (text) => buildVerb.test(text) && buildThing.test(text) && !/^\s*[/$]/.test(text);
  // Asks the user, as the model would, whether to continue in Code mode. Resolves true (accepted), false (declined).
  function ask(text) {
    return new Promise((resolve) => {
      const card = document.createElement('div');
      card.className = 'approval-inline';
      card.setAttribute('role', 'group');
      card.setAttribute('aria-label', 'Continue in Code mode');
      const line = document.createElement('div');
      line.className = 'approval-line';
      const icon = Object.assign(document.createElement('i'), { className: 'ph ph-code' });
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'approval-text';
      label.append(Object.assign(document.createElement('b'), { textContent: 'Continue in Code mode' }),
        Object.assign(document.createElement('small'), { className: 'approval-subject', textContent: ' ' + text.replace(/\s+/g, ' ').slice(0, 90) }));
      const buttons = document.createElement('span');
      buttons.className = 'approval-actions';
      const deny = Object.assign(document.createElement('button'), { type: 'button', className: 'approval-deny', textContent: 'Deny' });
      const allow = Object.assign(document.createElement('button'), { type: 'button', className: 'approval-allow', textContent: 'Accept' });
      const done = (answer) => { card.remove(); resolve(answer); };
      deny.addEventListener('click', () => done(false));
      allow.addEventListener('click', () => done(true));
      buttons.append(deny, allow);
      line.append(icon, label);
      card.append(line, buttons);
      chatLog.hidden = false;
      chatLog.append(card);
      card.scrollIntoView({ block: 'nearest' });
      allow.focus();
    });
  }

  // Moves the conversation to Code mode after the user said yes; false when the agent's workspace folder was not chosen.
  async function enter() {
    if (composer.dataset.mode === 'chat') moveNow();
    return folder();
  }
  // The same, at once and without a wait, so the layout changes in a single step.
  const enterNow = () => { if (composer.dataset.mode === 'chat') moveNow(); };

  window.relayCodeSuggest = { proceed, wantsCode, ask, enter, enterNow };
})();
