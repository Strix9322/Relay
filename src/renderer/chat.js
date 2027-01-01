const promptField = document.getElementById('prompt');
const replyContext = document.getElementById('reply-context');
const replyPreview = document.getElementById('reply-preview');
let replyTarget;

function setReplyTarget(target) {
  replyTarget = target;
  replyPreview.textContent = target?.preview ?? '';
  replyContext.hidden = !target;
}

document.getElementById('clear-reply').addEventListener('click', () => {
  setReplyTarget();
  promptField.focus();
});
document.addEventListener('relay:conversation', () => setReplyTarget());
const chatLog = document.getElementById('chat-log');
const chatScrollPosition = document.getElementById('chat-scroll-position');
let scrollFrame;
let followChatBottom = true;
let previousChatScrollTop = 0;
const chatGlide = { position: 0, last: 0 };
const reducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');
let latestScroll = 0; // the frame of the arrow's glide to the newest message, while it runs

function syncChatScrollPosition() {
  if (scrollFrame !== undefined) return;
  scrollFrame = requestAnimationFrame((time) => {
    scrollFrame = undefined;
    let drifting = false;
    if (followChatBottom && !chatLog.hidden && !latestScroll) {
      // Follow the end of the chat with a soft, slightly uneven glide instead of a jump; a long way (a chat that was
      // just opened) or reduced motion still goes there at once. The pace is by time, so screens of any refresh rate
      // glide alike, and the position is kept as a fraction because the browser rounds what it is given.
      const gap = chatLog.scrollHeight - chatLog.clientHeight - chatLog.scrollTop;
      if (gap > 700 || gap < 2 || document.documentElement.hasAttribute('data-panel-sliding') || reducedMotionQuery.matches) { chatLog.scrollTop = chatLog.scrollHeight; chatGlide.last = 0; }
      else {
        if (!chatGlide.last || Math.abs(chatLog.scrollTop - chatGlide.position) > 3) chatGlide.position = chatLog.scrollTop;
        const frames = chatGlide.last ? Math.min(4, (time - chatGlide.last) / (1000 / 60)) : 1;
        chatGlide.last = time;
        chatGlide.position += (chatLog.scrollHeight - chatLog.clientHeight - chatGlide.position) * (1 - Math.pow(1 - (0.16 + Math.random() * 0.12), frames));
        chatLog.scrollTop = chatGlide.position;
        drifting = true;
      }
      previousChatScrollTop = chatLog.scrollTop;
    }
    if (!drifting) chatGlide.last = 0;
    updateScrollBar();
    if (drifting) syncChatScrollPosition();
  });
}

// The ticked bar beside the chat shows where the view is. Every code that moves the view calls this in the same frame, so
// the bar never trails behind; while the bar itself is being used, its value belongs to the user and is not rewritten.
const scrollBar = { dragging: false, frame: 0, target: 0, position: 0, last: 0 };
function updateScrollBar() {
  const distance = chatLog.scrollHeight - chatLog.clientHeight;
  // The bar stands for the whole chat: turns that are not loaded yet count with the height they are likely to take.
  const above = chatLog.hidden ? 0 : window.relayEarlierTurns.height();
  chatScrollPosition.hidden = chatLog.hidden || above + distance < 2;
  if (!chatScrollPosition.hidden && !scrollBar.dragging && !scrollBar.frame) chatScrollPosition.value = Math.round((above + chatLog.scrollTop) / (above + distance) * 1000);
  // Soft edges: the chat fades out where more of it is hidden above or below.
  chatLog.toggleAttribute("data-fade-top", !chatLog.hidden && chatLog.scrollTop > 6);
  chatLog.toggleAttribute("data-fade-bottom", !chatLog.hidden && distance - chatLog.scrollTop > 6);
}
window.relayChatBar = updateScrollBar;

// Changes the height of something in the log without moving what is being read. Something wholly above the view is
// made up for by scrolling. After a change the user asked for, the log does not jump to the bottom over it.
window.relayChatKeepPlace = (node, change, byUser = false) => {
  const view = chatLog.getBoundingClientRect();
  const before = node.getBoundingClientRect();
  const above = before.bottom <= view.top;
  if (byUser) followChatBottom = false;
  change();
  const after = node.getBoundingClientRect();
  if (above) chatLog.scrollTop += after.bottom - before.bottom;
  // Opened by the user below the fold: bring as much into view as fits, keeping its top visible.
  else if (byUser && after.height > before.height) chatLog.scrollTop += Math.max(0, Math.min(after.bottom - view.bottom, after.top - view.top));
  previousChatScrollTop = chatLog.scrollTop;
  if (byUser) followChatBottom = chatLog.scrollHeight - chatLog.clientHeight - chatLog.scrollTop <= 2;
};

chatLog.addEventListener('scroll', () => {
  const top = chatLog.scrollTop;
  // Ignore browser-clamped scroll events caused by a side panel sliding open/closed (PDF, browser, editor)
  // so followChatBottom never flips off mid-reflow.
  if (document.documentElement.hasAttribute('data-panel-sliding')) {
    previousChatScrollTop = top;
    updateScrollBar();
    return;
  }
  const atBottom = chatLog.scrollHeight - chatLog.clientHeight - top <= 2;
  if (atBottom || top < previousChatScrollTop) followChatBottom = atBottom;
  previousChatScrollTop = top;
  syncChatScrollPosition();
});
chatLog.addEventListener('load', syncChatScrollPosition, true);
// Scrolled up: a round arrow beside the changes pill leads back to the newest message; three moving dots show the AI is answering.
const scrollLatest = document.getElementById('scroll-latest');
const composerChanges = document.getElementById('composer-changes');
let latestShown = false;
function syncScrollLatest() {
  let busy = false;
  try { busy = Boolean(activeTurn); } catch { /* not declared yet */ }
  const away = !chatLog.hidden && chatLog.scrollHeight - chatLog.clientHeight - chatLog.scrollTop > 80;
  scrollLatest.toggleAttribute('data-busy', busy);
  if (away && !latestShown) {
    latestShown = true;
    scrollLatest.hidden = false;
    window.relayDrop?.show();
  } else if (!away && latestShown) {
    latestShown = false;
    if (window.relayDrop) window.relayDrop.hide(() => { if (!latestShown) scrollLatest.hidden = true; });
    else scrollLatest.hidden = true;
  }
}
// The arrow glides to the newest message in one eased move that follows the end of the chat while it grows. It only ever
// goes down (a re-render that briefly shortens the log cannot pull it back up), and the user's own wheel, touch or key
// press hands the control back at once.
function stopScrollToLatest() {
  if (!latestScroll) return;
  cancelAnimationFrame(latestScroll);
  latestScroll = 0;
}
function interruptScrollToLatest() {
  if (!latestScroll) return;
  stopScrollToLatest();
  followChatBottom = chatLog.scrollHeight - chatLog.clientHeight - chatLog.scrollTop <= 2;
}
for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
  chatLog.addEventListener(type, interruptScrollToLatest, { passive: true });
}

function scrollChatToLatest() {
  followChatBottom = true;
  stopScrollToLatest();
  window.relayCancelGlide?.(chatLog); // a wheel glide still running would pull the view back up
  window.relayChatBarRelease?.();
  const from = chatLog.scrollTop;
  const distance = chatLog.scrollHeight - chatLog.clientHeight - from;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || distance < 4) {
    chatLog.scrollTop = chatLog.scrollHeight;
    previousChatScrollTop = chatLog.scrollTop;
    updateScrollBar();
    syncScrollLatest();
    return;
  }
  const duration = Math.min(900, 380 + Math.sqrt(distance) * 9);
  const started = performance.now();
  let reached = from;
  const step = (now) => {
    const progress = Math.min(1, (now - started) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const end = chatLog.scrollHeight - chatLog.clientHeight;
    reached = Math.max(reached, from + (end - from) * eased);
    chatLog.scrollTop = progress < 1 ? reached : end;
    previousChatScrollTop = chatLog.scrollTop;
    updateScrollBar();
    if (progress < 1) latestScroll = requestAnimationFrame(step);
    else { latestScroll = 0; followChatBottom = true; syncScrollLatest(); syncChatScrollPosition(); }
  };
  latestScroll = requestAnimationFrame(step);
}
scrollLatest.addEventListener('click', scrollChatToLatest);
chatLog.addEventListener('scroll', syncScrollLatest, { passive: true });
setInterval(syncScrollLatest, 500);
// Using the bar: the chat glides after the thumb (it does not jump to it), and any other glide in progress yields.
// Where the bar points in the log. Pointing at turns that are not loaded yet loads them.
function barTarget() {
  const place = () => {
    const above = window.relayEarlierTurns.height();
    return { above, top: scrollBar.target * (above + chatLog.scrollHeight - chatLog.clientHeight) - above };
  };
  let { above, top } = place();
  if (top < 0 && above) {
    window.relayEarlierTurns.load((above + top) / above);
    scrollBar.position = chatLog.scrollTop;
    ({ top } = place());
  }
  return Math.max(0, top);
}
function glideToBar(time) {
  const target = barTarget();
  if (!scrollBar.last || Math.abs(chatLog.scrollTop - scrollBar.position) > 3) scrollBar.position = chatLog.scrollTop;
  const frames = scrollBar.last ? Math.min(4, (time - scrollBar.last) / (1000 / 60)) : 1;
  scrollBar.last = time;
  const gap = target - scrollBar.position;
  if (Math.abs(gap) < 1 && !scrollBar.dragging) {
    chatLog.scrollTop = target;
    scrollBar.frame = 0; scrollBar.last = 0;
    previousChatScrollTop = chatLog.scrollTop;
    updateScrollBar();
    return;
  }
  scrollBar.position += gap * (1 - Math.pow(1 - 0.3, frames));
  chatLog.scrollTop = scrollBar.position;
  previousChatScrollTop = chatLog.scrollTop;
  scrollBar.frame = requestAnimationFrame(glideToBar);
}
chatScrollPosition.addEventListener('input', () => {
  const value = Number(chatScrollPosition.value);
  followChatBottom = value === 1000;
  stopScrollToLatest();
  window.relayCancelGlide?.(chatLog);
  scrollBar.target = value / 1000;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { chatLog.scrollTop = barTarget(); return; }
  if (!scrollBar.frame) { scrollBar.last = 0; scrollBar.frame = requestAnimationFrame(glideToBar); }
});
window.relayChatBarRelease = () => { if (!scrollBar.frame) return; cancelAnimationFrame(scrollBar.frame); scrollBar.frame = 0; scrollBar.last = 0; }; // the wheel takes over
chatScrollPosition.addEventListener('pointerdown', () => { scrollBar.dragging = true; });
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { if (scrollBar.dragging) { scrollBar.dragging = false; if (!scrollBar.frame) updateScrollBar(); } });
// Resizing the chat (a side panel's splitter, the window): the text reflows and its height changes, which used to push the view
// to the top. The place is remembered (stuck to the end, or a message and its offset in the view) and put back after each step.
const keepView = { anchor: null, atEnd: true, guard: 0, timer: 0 };
function rememberView() {
  const top = chatLog.getBoundingClientRect().top;
  keepView.atEnd = followChatBottom || chatLog.scrollHeight - chatLog.clientHeight - chatLog.scrollTop <= 2;
  keepView.anchor = null;
  // Read further up, the browser keeps the view still while pictures and older replies above it load and change size.
  chatLog.toggleAttribute('data-anchored', !keepView.atEnd);
  if (keepView.atEnd) return;
  for (const element of chatLog.children) {
    const box = element.getBoundingClientRect();
    if (box.bottom > top + 1) { keepView.anchor = { element, offset: box.top - top }; break; }
  }
}
function guardView() { keepView.guard = 1; clearTimeout(keepView.timer); keepView.timer = setTimeout(() => { keepView.guard = 0; rememberView(); }, 350); }
chatLog.addEventListener('scroll', () => { if (!keepView.guard) rememberView(); }, { passive: true });
document.addEventListener('pointerdown', (event) => { if (event.target instanceof Element && event.target.closest('.splitter')) { rememberView(); guardView(); } }, true);
window.addEventListener('resize', guardView); // the view was remembered before the window changed; it is not looked at again until things settle
new ResizeObserver(() => {
  if (!latestScroll && !chatLog.hidden && (keepView.atEnd || keepView.anchor?.element.isConnected)) {
    if (keepView.atEnd) { followChatBottom = true; chatLog.scrollTop = chatLog.scrollHeight; }
    else chatLog.scrollTop += keepView.anchor.element.getBoundingClientRect().top - chatLog.getBoundingClientRect().top - keepView.anchor.offset;
    previousChatScrollTop = chatLog.scrollTop;
    guardView();
  }
  syncChatScrollPosition();
}).observe(chatLog);
let rememberTimer = 0;
new MutationObserver(() => {
  syncChatScrollPosition();
  if (keepView.guard || rememberTimer) return;
  rememberTimer = setTimeout(() => { rememberTimer = 0; if (!keepView.guard) rememberView(); }, 350);
}).observe(chatLog, {
  childList: true, subtree: true, characterData: false, attributes: true, attributeFilter: ['hidden', 'open'],
});
const chatStatus = document.getElementById('chat-status');
const sendMessage = document.getElementById('send-message');
const stopMessage = document.getElementById('stop-message');
const newChat = document.getElementById('new-chat');
const incognitoToggle = document.getElementById('incognito-toggle');
const agentMode = document.getElementById('agent-mode');
const chatModeButton = document.getElementById('chat-mode');
const codeModeButton = document.getElementById('code-mode');
const composer = promptField.closest('.composer');
const microphone = document.getElementById('microphone');
const filesButton = document.getElementById('open-editor');
const terminalButton = document.getElementById('toggle-terminal');
const devButton = document.getElementById('open-dev-tools');
const terminalPane = document.getElementById('terminal-panel');
let modeAnimations = [];
const tokenFormat = new Intl.NumberFormat('en');
const messages = [];
const chatMessages = [];
const drafts = { chat: '', code: '' };
const chatList = document.getElementById('chat-list');
const chatFilter = document.getElementById('chat-filter');
let currentConversation = { title: defaultTitle, updatedAt: Date.now() };
const conversations = [currentConversation];
let activeTurn = null;
// Every running turn by id. Several chats can be answering at once; activeTurn is the one of the chat on screen.
const turns = new Map();
// Declared early: the first conversation is selected while this file loads, before the incognito section below.
let incognitoActive = false;
let sidebarBeforeIncognito = null;
let incognitoPopTimer;
let inputTokens = 0;
let outputTokens = 0;

// Chat and Code keep separate conversation lists. Chat is a flat list; Code groups
// conversations under their project folder.
function conversationKind(conversation) {
  const active = conversation === currentConversation;
  const code = (active ? messages : conversation.messages ?? []).length;
  const chat = (active ? chatMessages : conversation.chatMessages ?? []).length;
  if (code && !chat) return 'code';
  if (chat && !code) return 'chat';
  if (code && chat) return 'both';
  return conversation.mode ?? (active ? composer.dataset.mode : 'chat');
}

function relativeTime(timestamp) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  return minutes < 1 ? 'now' : minutes < 60 ? `${minutes}min`
    : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

// A readable title from the prompt itself (used until a model writes a better one, or when it cannot): the first line,
// cut at a word, without leading markers.
function tidyTitle(text) {
  const line = String(text).split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  const clean = line.replace(/^[#>*\-\s]+/, '').replace(/\s+/g, ' ');
  if (clean.length <= 56) return clean.slice(0, chatTitle.maxLength);
  const cut = clean.slice(0, 56);
  const end = cut.lastIndexOf(' ') > 24 ? cut.lastIndexOf(' ') : 56;
  return (cut.slice(0, end).replace(/[,;:.\s]+$/, '') + '\u2026').slice(0, chatTitle.maxLength);
}

function conversationItem(conversation, code) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chat-link' + (code ? ' code-link' : ' plain-link');
  if (conversation === currentConversation) button.setAttribute('aria-current', 'true');
  const title = document.createElement('span');
  title.className = 'chat-link-title';
  const titleText = document.createElement('span');
  titleText.textContent = conversation.title;
  title.append(titleText);
  // Long titles scroll into view on hover instead of staying cut off.
  button.addEventListener('mouseenter', () => {
    const overflow = titleText.scrollWidth - title.clientWidth;
    if (overflow <= 2) return;
    title.style.setProperty('--shift', `-${overflow + 6}px`);
    title.style.setProperty('--duration', `${Math.max(1.2, overflow / 40)}s`);
    title.classList.add('marquee');
  });
  button.addEventListener('mouseleave', () => title.classList.remove('marquee'));
  const time = document.createElement('time');
  const date = new Date(conversation.updatedAt);
  time.dateTime = date.toISOString();
  time.title = date.toLocaleString('en');
  time.textContent = relativeTime(conversation.updatedAt);
  const state = conversationState(conversation);
  if (state) {
    const dots = document.createElement('span');
    dots.className = 'chat-state';
    dots.dataset.state = state;
    dots.title = state === 'working' ? 'Working…' : 'Finished';
    dots.setAttribute('role', 'img');
    dots.setAttribute('aria-label', dots.title);
    if (state === 'working') dots.append(...Array.from({ length: 3 }, () => document.createElement('i')));
    button.append(title, dots, time);
  } else button.append(title, time);
  button.addEventListener('click', () => selectConversation(conversation));
  const item = document.createElement('div');
  item.className = 'chat-item';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-button chat-delete';
  remove.title = 'Delete';
  remove.setAttribute('aria-label', 'Delete ' + conversation.title);
  remove.innerHTML = '<i class="ph ph-trash" aria-hidden="true"></i>';
  remove.addEventListener('click', () => deleteConversation(conversation));
  item.append(button, remove);
  return item;
}

// A chat appears in the sidebar once it has a message (or is answering its first one), not when it is opened.
function hasMessages(conversation) {
  if (conversation === currentConversation) return Boolean(messages.length || chatMessages.length || activeTurn);
  return Boolean(conversation.messages?.length || conversation.chatMessages?.length || conversation.turn);
}

// 'working' while a reply is being written, 'done' for a reply that finished while the chat was not on screen.
function conversationState(conversation) {
  const turn = conversation === currentConversation ? activeTurn : conversation.turn;
  if (turn && !turn.imageRetry) return 'working';
  return conversation.unread ? 'done' : '';
}

function conversationDevice(entry) {
  if (entry.originDevice) return entry.originDevice;
  const first = (entry.messages?.length ? entry.messages : entry.chatMessages)?.find(message => message.role === 'user');
  if (first?.fromMobile) return { kind: 'phone', name: 'Phone' };
  return { kind: 'desktop', name: window.relayDesktopName };
}

// The open folder is known a moment after start; until then a new chat must not jump from "No folder" to its project.
let lastProject = '';
try { lastProject = localStorage.getItem('relay-last-project') || ''; } catch { /* storage unavailable */ }
new MutationObserver(() => {
  const name = document.getElementById('workspace-root').dataset.project;
  if (name && name !== lastProject) { lastProject = name; try { localStorage.setItem('relay-last-project', name); } catch { /* ignore */ } }
  renderConversations();
}).observe(document.getElementById('workspace-root'), { attributes: true, attributeFilter: ['data-project'] });

// How the list is arranged (the sliders button above it): grouped by folder or flat, newest first or by name.
const chatView = { group: true, sort: 'recent' };
try { Object.assign(chatView, JSON.parse(localStorage.getItem('relay-chat-view') || '{}')); } catch { /* defaults */ }
function setupChatListHeader() {
  const sidebarElement = document.getElementById('sidebar');
  const options = document.getElementById('chat-view-options');
  const search = document.getElementById('chat-search-focus');
  const add = document.getElementById('add-workspace');
  if (!options || !search || !add) return;
  search.addEventListener('click', () => { chatFilter.focus(); chatFilter.select(); });
  let menu = null;
  const closeMenu = () => { menu?.remove(); menu = null; options.setAttribute('aria-expanded', 'false'); };
  const save = () => { try { localStorage.setItem('relay-chat-view', JSON.stringify(chatView)); } catch { /* not remembered */ } renderConversations(); };
  function openMenu() {
    menu = document.createElement('div');
    menu.className = 'chat-view-menu';
    menu.setAttribute('role', 'menu');
    const entry = (label, checked, handler) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitemcheckbox');
      button.setAttribute('aria-checked', String(checked));
      const mark = document.createElement('i');
      mark.className = 'ph ph-check';
      mark.setAttribute('aria-hidden', 'true');
      button.append(mark, label);
      button.addEventListener('click', () => { handler(); closeMenu(); });
      return button;
    };
    const title = (text) => { const node = document.createElement('small'); node.textContent = text; return node; };
    menu.append(title('Arrange'), entry('Group by folder', chatView.group, () => { chatView.group = !chatView.group; save(); }),
      title('Sort by'), entry('Newest first', chatView.sort !== 'name', () => { chatView.sort = 'recent'; save(); }), entry('Name', chatView.sort === 'name', () => { chatView.sort = 'name'; save(); }));
    sidebarElement.append(menu);
    options.setAttribute('aria-expanded', 'true');
  }
  options.addEventListener('click', (event) => { event.stopPropagation(); if (menu) closeMenu(); else openMenu(); });
  document.addEventListener('click', (event) => { if (menu && !menu.contains(event.target)) closeMenu(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && menu) closeMenu(); });
  // A new workspace folder: the usual folder dialog, then a fresh chat that belongs to it.
  add.addEventListener('click', () => {
    const label = document.getElementById('workspace-root');
    const before = label?.dataset.project ?? '';
    const watcher = new MutationObserver(() => {
      if ((label.dataset.project ?? '') === before) return;
      watcher.disconnect();
      clearTimeout(giveUp);
      newChat.click();
    });
    watcher.observe(label, { attributes: true, attributeFilter: ['data-project'] });
    const giveUp = setTimeout(() => watcher.disconnect(), 120000);
    document.getElementById('choose-workspace')?.click();
  });
}

// Each folder (and the plain list) shows its newest chats first; "Show N more sessions" opens the rest.
const chatListLimit = 6;
const expandedChatGroups = new Set();
function visibleChats(key, items, all) {
  if (all || expandedChatGroups.has(key) || items.length <= chatListLimit + 1) return { items, more: 0 };
  let shown = items.slice(0, chatListLimit);
  // The chat on screen is always in view.
  if (items.includes(currentConversation) && !shown.includes(currentConversation)) shown = [...shown.slice(0, chatListLimit - 1), currentConversation];
  return { items: shown, more: items.length - shown.length };
}
function moreButton(key, count) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chat-more';
  button.textContent = `Show ${count} more session${count === 1 ? '' : 's'}`;
  button.addEventListener('click', () => { expandedChatGroups.add(key); renderConversations(); });
  return button;
}

function renderConversations() {
  window.refreshTrajectory?.();
  if (!renderConversations.ready) { renderConversations.ready = true; setupChatListHeader(); }
  const mode = composer.dataset.mode === 'code' ? 'code' : 'chat';
  const filter = chatFilter.value.trim().toLowerCase();
  const entries = conversations
    .filter((conversation) => !conversation.incognito && hasMessages(conversation))
    .filter(({ title, project }) => `${title} ${project ?? ''}`.toLowerCase().includes(filter))
    .toSorted(chatView.sort === 'name' ? (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) : (a, b) => b.updatedAt - a.updatedAt);
  chatList.dataset.mode = mode;
  const searching = Boolean(filter);
  const heading = document.getElementById('sidebar-heading');
  if (heading) heading.textContent = 'Sessions';
  if (!chatView.group) {
    const shown = visibleChats('', entries, searching);
    chatList.replaceChildren(...shown.items.map((conversation) => conversationItem(conversation, conversationKind(conversation) !== 'chat')), ...(shown.more ? [moreButton('', shown.more)] : []));
    return;
  }
  const groups = new Map();
  for (const conversation of entries) {
    const project = conversation === currentConversation
      ? document.getElementById('workspace-root').dataset.project || conversation.project || lastProject || 'No folder'
      : conversation.project || 'No folder';
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(conversation);
  }
  chatList.replaceChildren(...[...groups].map(([project, items]) => {
    const group = document.createElement('section');
    group.className = 'project-group';
    const heading = document.createElement('h3');
    heading.innerHTML = '<i class="ph ph-folder-open" aria-hidden="true"></i>';
    heading.append(project);
    const shown = visibleChats(project, items, searching);
    group.append(heading, ...shown.items.map((conversation) => conversationItem(conversation, true)), ...(shown.more ? [moreButton(project, shown.more)] : []));
    return group;
  }));
}

// Switching between Chat and Code opens that mode's own conversation.
// The chat last used in each mode: switching to Chat and back to Code returns to the Code conversation that was open.
const lastByMode = { chat: null, code: null };
function rememberMode(conversation) {
  if (!conversation || conversation.incognito || !hasMessages(conversation)) return;
  const kind = conversationKind(conversation);
  if (kind === 'both') lastByMode[conversation.mode ?? composer.dataset.mode] = conversation;
  else if (kind === 'chat' || kind === 'code') lastByMode[kind] = conversation;
}

function switchMode(mode) {
  if (activeTurn || composer.dataset.mode === mode) return;
  const typed = hasMessages(currentConversation) ? '' : promptField.value;
  const previous = currentConversation;
  rememberMode(previous);
  const kind = conversationKind(currentConversation);
  const back = lastByMode[mode];
  // The one left behind for this mode is still there: go back to it (an empty chat that only the switch had opened is dropped).
  const comesBack = back && back !== previous && conversations.includes(back) && hasMessages(back) && !back.incognito
    && (hasMessages(previous) ? kind !== mode && kind !== 'both' : previous.spawned === true);
  if (comesBack) {
    back.mode = mode;
    selectConversation(back);
  } else if (kind !== mode && kind !== 'both' && (messages.length || chatMessages.length)) {
    selectConversation({ title: defaultTitle, updatedAt: Date.now(), mode, spawned: true });
  } else {
    currentConversation.mode = mode;
    setWorkspaceMode(mode);
  }
  if (typed.trim()) {
    // Only reachable from a chat that had not started: its typed text is carried over.
    promptField.value = typed;
    drafts[mode] = typed;
    if (previous !== currentConversation && previous.drafts) previous.drafts = { chat: '', code: '' };
    updateComposer();
  }
  renderConversations();
}

// A new conversation that starts as a copy of this one up to (and including) the reply in this row. Its first message starts
// a session of its own (forkAt), so what is said there never gets into the session of the conversation it came from.
// What was said before a reply, for a question asked about it in the side chat: the last messages, each cut to a sensible length.
function messagesBeforeRow(row, count = 10) {
  const history = composer.dataset.mode === 'chat' ? chatMessages : messages;
  const index = history.indexOf(assistantMessagesByRow.get(row));
  if (index < 0) return [];
  return history.slice(0, index)
    .filter((entry) => !entry.hidden && !entry.silent && ['user', 'assistant'].includes(entry.role))
    .map((entry) => ({ role: entry.role, content: String(entry.promptText ?? entry.content ?? '').slice(0, 6000),
      ...(entry.role === 'assistant' && (entry.model || entry.label) && { by: entry.model || entry.label }) }))
    .filter((entry) => entry.content.trim()).slice(-count);
}

function branchFromRow(row) {
  if (activeTurn) { window.showToast?.('Wait for the answer to finish before branching.', { key: 'branch', kind: 'info', duration: 4000 }); return; }
  const message = assistantMessagesByRow.get(row);
  const scope = composer.dataset.mode === 'chat' ? 'chat' : 'code';
  const history = scope === 'chat' ? chatMessages : messages;
  const index = history.indexOf(message);
  if (index < 0) return;
  const copy = history.slice(0, index + 1).map((entry) => structuredClone(entry));
  const title = currentConversation.title.replace(/ \(branch\)$/, '') + ' (branch)';
  const branch = { title, forkAt: copy.length, updatedAt: Date.now(), mode: scope, project: currentConversation.project, codeMode: agentMode.value,
    assignedModel: currentConversation.assignedModel, effort: { ...currentConversation.effort }, messages: scope === 'code' ? copy : [], chatMessages: scope === 'chat' ? copy : [] };
  selectConversation(branch);
  window.showToast?.('Branched into a new conversation.', { key: 'branch', kind: 'info', duration: 3000 });
}

function deleteConversation(conversation) {
  if (conversation === currentConversation ? activeTurn : conversation.turn) return;
  if (conversation === currentConversation) {
    // The chat that replaces it comes from the same mode (Code stays Code, Chat stays Chat); with none left, a fresh one opens there.
    const mode = composer.dataset.mode;
    const next = conversations.filter((entry) => entry !== conversation && !entry.incognito && hasMessages(entry) && [mode, 'both'].includes(conversationKind(entry)))
      .toSorted((a, b) => b.updatedAt - a.updatedAt)[0];
    if (next) next.mode = mode;
    selectConversation(next ?? { title: defaultTitle, updatedAt: Date.now(), mode });
  }
  conversations.splice(conversations.indexOf(conversation), 1);
  historyImagesNeedPrune = true;
  renderConversations();
  saveConversations();
}

// Originals live in IndexedDB so full-resolution files do not exhaust localStorage.
let imageDatabase;
function openImageDatabase() {
  return imageDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('relay.attachments', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('images');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { imageDatabase = undefined; reject(request.error); };
  });
}
window.relayHistoryImages = {
  async read(id) {
    if (!id) return null;
    try { const db = await openImageDatabase(); return await readHistoryImage(db, id); } catch { return null; }
  },
};
let imageSaveQueue = Promise.resolve();
let historyImagesNeedPrune = false;
const savedConvMeta = new Map();
const dirtyConversations = new WeakSet();
const assistantMessagesByRow = new WeakMap();
async function putHistoryImages(sources) {
  if (!sources?.size) return;
  const db = await openImageDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('images', 'readwrite');
    const store = tx.objectStore('images');
    for (const [key, data] of sources) store.put(data, key);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
async function syncHistoryImages(records, sources) {
  const db = await openImageDatabase();
  const refs = new Set(records.flatMap(record => [...record.messages, ...record.chatMessages].flatMap(message => [...(message.imageIds || []), ...(message.generatedImages || []).map(image => image.id)])));
  await new Promise((resolve, reject) => {
    const tx = db.transaction('images', 'readwrite');
    const store = tx.objectStore('images');
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      const existing = new Set(keys.result);
      for (const key of existing) if (!refs.has(key)) store.delete(key);
      for (const [key, data] of sources) if (refs.has(key) && !existing.has(key)) store.put(data, key);
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
let historySaveFailed = false;
let historyRetryTimer = 0;
function persistHistoryDelta({ upsert, order, sources, pruneImages, fullRecords }) {
  imageSaveQueue = imageSaveQueue.then(async () => {
    if (pruneImages) {
      await syncHistoryImages(fullRecords ?? buildConversationRecords().records, sources);
    } else if (sources?.size) {
      await putHistoryImages(sources);
    }
    if (!window.relayHistory) {
      if (historyEnabled()) writeLocal(historyKey, fullRecords ?? buildConversationRecords().records);
      return;
    }
    if (historyEnabled() && order.length) {
      if (typeof window.relayHistory.saveDelta === 'function') await window.relayHistory.saveDelta({ upsert, order });
      else await window.relayHistory.save(fullRecords ?? buildConversationRecords().records);
    } else {
      await window.relayHistory.clear();
    }
    try { localStorage.removeItem(historyKey); } catch { /* the legacy copy is optional */ }
  }).then(() => {
    if (!historySaveFailed) return;
    historySaveFailed = false;
    clearTimeout(historyRetryTimer);
    setChatStatus('');
  }).catch((error) => {
    // Nothing was stored, so these conversations still count as unsaved and go out again.
    for (const record of upsert) savedConvMeta.delete(record.id);
    if (pruneImages) historyImagesNeedPrune = true;
    clearTimeout(historyRetryTimer);
    historyRetryTimer = setTimeout(() => flushSaveConversations(), 15000);
    if (historySaveFailed) return;
    historySaveFailed = true;
    const full = /disk is full|quota|ENOSPC|no space/i.test(`${error?.name} ${error?.message}`);
    setChatStatus(full ? 'Not saved yet: the disk is full. Free some space and Relay will save it.' : 'Could not save this conversation yet. Relay will keep trying; check that the disk has free space.');
  });
  return imageSaveQueue;
}
async function hydrateImages(history) {
  await imageSaveQueue;
  const missing = history.filter(message => message.imageIds?.length && !message.images?.length);
  if (!missing.length) return;
  const db = await openImageDatabase();
  await Promise.all(missing.map(async message => {
    const keptIds = [];
    const found = [];
    for (const id of message.imageIds) {
      const data = await readHistoryImage(db, id);
      if (!data) continue;
      keptIds.push(id);
      found.push(data);
    }
    if (keptIds.length !== message.imageIds.length) {
      if (keptIds.length) message.imageIds = keptIds;
      else delete message.imageIds;
    }
    if (found.length) message.images = found;
    else delete message.images;
  }));
}

function readHistoryImage(db, id) {
  return new Promise((resolve, reject) => {
    const read = db.transaction('images').objectStore('images').get(id);
    read.onsuccess = () => resolve(read.result);
    read.onerror = () => reject(read.error);
  });
}

async function restoreGeneratedImages(row, message) {
  try {
    await imageSaveQueue;
    const db = await openImageDatabase();
    const images = await Promise.all(message.generatedImages.map(async image => ({
      ...image, data: image.data || await readHistoryImage(db, image.id),
    })));
    const available = images.filter(image => image.data);
    if (available.length) showGeneratedImages(row, available);
  } catch {
    if (row.isConnected) setChatStatus('Could not load the saved images.');
  }
}

function recordGeneratedImages(message, images) {
  if (!message || !images?.length) return;
  message.generatedImages ??= [];
  for (const { name, mime, data, cost, generated } of images) {
    if (typeof data === 'string' && /^image\/(?:png|jpeg|webp|gif)$/.test(mime)) {
      message.generatedImages.push({ id: crypto.randomUUID(), name, mime, data, ...(Number.isFinite(cost) && { cost }), ...(generated === true && { generated: true }) });
    }
  }
}

function convMetaKey(entry, active) {
  const msgs = active ? messages : entry.messages ?? [];
  const cMsgs = active ? chatMessages : entry.chatMessages ?? [];
  const lastM = msgs.at(-1);
  const lastC = cMsgs.at(-1);
  return [
    entry.updatedAt || 0,
    entry.title || '',
    (active ? composer.dataset.mode : entry.mode) || '',
    (active ? agentMode.value : entry.codeMode) || '',
    entry.project || '',
    entry.boardId || '',
    entry.assignedModel?.model || '',
    entry.effort ? JSON.stringify(entry.effort) : '',
    entry.resultsPanelOpen ?? '',
    entry.contextPanelOpen ?? '',
    msgs.length,
    lastM?.content?.length ?? 0,
    cMsgs.length,
    lastC?.content?.length ?? 0,
    entry.todos?.length ?? 0,
    entry.browser?.tabs?.length ?? 0,
    entry.browser?.active ?? '',
    entry.usedTools?.length ?? 0,
    entry.sideAsk ? `${entry.sideAsk.turns.length}:${Boolean(entry.sideAsk.collapsed)}:${entry.sideAsk.model?.model ?? ''}` : '',
    entry.artifacts?.length ?? 0,
    entry.edited ? 1 : 0,
    entry.changedFiles?.length ?? 0,
    entry.agents ? entry.agents.size : (entry.subagents?.length ?? 0),
  ].join('|');
}

// Files a chat wrote, pages it opened and sources it used are known only from the steps of a live answer, so they are saved with the
// chat (pictures, videos, 3D models, cards of files are rebuilt from the messages). Nothing that points into the page is kept.
const savableArtifactKinds = new Set(['file', 'page', 'source']);
function savedArtifacts(entry) {
  return (entry.artifacts ?? []).filter((item) => savableArtifactKinds.has(item.kind) && item.key)
    .slice(-300).map(({ kind, key, path, name, url, title }) => ({ kind, key, ...(path && { path }), ...(name && { name }), ...(url && { url }), ...(title && { title }) }));
}

function withActiveTurnSnapshot(entry, scope, history) {
  const turn = entry?.turn;
  if (!turn || (turn.mode === 'chat') !== (scope === 'chat')) return history;
  if (!turn.outgoing && !turn.resumeMessage) return history;
  const list = [...history];
  const taken = (turn.queue ?? []).filter((item) => item.delivered && item.message).map((item) => item.message);
  const content = turn.resumeMessage
    ? joinResumed(turn.resumeBase ?? '', String(turn.reply ?? '').slice(String(turn.resumeBase ?? '').length))
    : String(turn.reply ?? '');
  const snapshot = {
    role: 'assistant',
    content,
    label: turn.model,
    provider: turn.provider,
    model: turn.model,
    interrupted: 'restarted',
    usage: {
      input: 0, output: 0, partial: true,
      seconds: Math.max(0, Math.round((Date.now() - (turn.wallStart || Date.now())) / 1000)),
      at: Date.now(), steps: (turn.steps ?? []).length, provider: turn.provider, model: turn.model, whole: true,
    },
    trajectory: { start: turn.wallStart, end: Date.now(), main: [], steps: (turn.steps ?? []).map((step) => ({ ...step })) },
    ...(turn.visuals?.length && { visuals: turn.visuals }),
    ...(turn.widgets?.length && { widgets: turn.widgets }),
    ...(turn.officeDocs?.size && { officeDocs: [...turn.officeDocs.values()] }),
    ...(turn.designs?.size && { designs: [...turn.designs.values()] }),
    ...(turn.sharedFiles?.size && { files: [...turn.sharedFiles.values()] }),
  };
  if (turn.resumeMessage) {
    const base = turn.resumeMessage;
    const merged = {
      ...base,
      ...snapshot,
      usage: mergeResumedUsage(base.usage, snapshot.usage),
      ...(base.trajectory?.main?.length && { trajectory: { ...snapshot.trajectory, main: [...base.trajectory.main] } }),
    };
    const at = list.indexOf(base);
    if (at >= 0) list.splice(at, 1, ...taken, merged);
    else list.push(...taken, merged);
  } else {
    list.push(turn.outgoing, ...taken, snapshot);
  }
  return list;
}

function serializeConversationEntry(entry, active, sources) {
  const transcript = (history) => {
    const recent = history.slice(-600);
    const lastBoardRead = recent.findLast(message => message.boardObservation);
    return recent.map(message => {
      if (message.images?.length) {
        message.imageIds ??= message.images.map(() => crypto.randomUUID());
        message.images.forEach((image, index) => sources.set(message.imageIds[index], image));
      }
      const generatedImages = message.generatedImages?.map(({ id, name, mime, data, cost, generated }) => {
        if (data) sources.set(id, data);
        return { id, name, mime, ...(Number.isFinite(cost) && { cost }), ...(generated === true && { generated: true }) };
      });
      return { imageIds: message.imageIds, generatedImages, videos: message.videos, visuals: message.visuals, silent: message.silent, widgets: message.widgets, files: message.files, officeDocs: message.officeDocs, designs: message.designs, attachedFiles: message.attachedFiles, trajectory: message.trajectory, toolLog: message.toolLog, interrupted: message.interrupted, interruptedWhy: message.interruptedWhy,
        role: message.role,
        content: (message.promptText ?? message.content).slice(0, 16000),
        promptText: message.promptText?.slice(0, 16000),
        hidden: message.hidden,
        spoken: message.spoken,
        label: message.label, thumbnails: message.thumbnails, boardImage: message.boardImage,
        boardObservation: message === lastBoardRead ? message.boardObservation : undefined,
        replyTo: message.replyTo,
        webEvidence: message.webEvidence,
        usage: message.usage,
        provider: message.provider,
        fromMobile: message.fromMobile,
        model: message.model,
        compact: message.compact, compactNote: message.compactNote, note: message.note,
      };
    });
  };
  const savedMessages = transcript(withActiveTurnSnapshot(entry, 'code', active ? messages : entry.messages ?? []));
  const savedChatMessages = transcript(withActiveTurnSnapshot(entry, 'chat', active ? chatMessages : entry.chatMessages ?? []));
  let savedMode = active ? composer.dataset.mode : entry.mode;
  if (savedMode === 'code' && !savedMessages.length && savedChatMessages.length) savedMode = 'chat';
  else if (savedMode === 'chat' && !savedChatMessages.length && savedMessages.length) savedMode = 'code';
  const savedTitle = (entry.title === defaultTitle && entry.turn?.outgoing)
    ? (tidyTitle(entry.turn.outgoing.promptText || entry.turn.outgoing.content) || entry.title)
    : entry.title;
  return {
    id: entry.id ??= crypto.randomUUID(),
    browser: entry.browser,
    assignedModel: entry.assignedModel,
    ...(entry.effort && { effort: entry.effort }),
    edited: entry.edited, changedFiles: entry.changedFiles, changesBase: entry.changesBase,
    title: savedTitle, project: entry.project, updatedAt: entry.updatedAt, boardId: entry.boardId, todos: entry.todos, codeDeclined: entry.codeDeclined,
    originDevice: conversationDevice(entry),
    subagents: entry.agents ? [...entry.agents.values()].slice(-600) : entry.subagents,
    ...(entry.subagentStats && { subagentStats: entry.subagentStats }),
    mode: savedMode,
    codeMode: active ? agentMode.value : entry.codeMode,
    ...(entry.resultsPanelOpen !== undefined && { resultsPanelOpen: entry.resultsPanelOpen }),
    ...(entry.contextPanelOpen && { contextPanelOpen: true }),
    ...(savedArtifacts(entry).length && { artifacts: savedArtifacts(entry) }),
    ...(entry.usedTools?.length && { usedTools: entry.usedTools }),
    ...(entry.sideAsk && { sideAsk: entry.sideAsk }),
    ...(entry.forkAt && { forkAt: entry.forkAt }),
    messages: savedMessages,
    chatMessages: savedChatMessages,
  };
}

function orderedStorableConversations() {
  return [currentConversation, ...conversations.filter((entry) => entry !== currentConversation)
    .toSorted((a, b) => b.updatedAt - a.updatedAt)]
    .filter((entry) => !entry.incognito)
    .filter((entry) => {
      const active = entry === currentConversation;
      const m = active ? messages : entry.messages ?? [];
      const c = active ? chatMessages : entry.chatMessages ?? [];
      return m.length > 0 || c.length > 0 || Boolean(entry.turn?.outgoing || entry.turn?.resumeMessage);
    })
    .slice(0, 300);
}

function buildConversationRecords() {
  const sources = new Map();
  const records = orderedStorableConversations().map((entry) => serializeConversationEntry(entry, entry === currentConversation, sources));
  return { records, sources };
}

function buildConversationDelta() {
  const sources = new Map();
  const list = orderedStorableConversations();
  const order = [];
  const upsert = [];
  for (const entry of list) {
    const active = entry === currentConversation;
    const id = entry.id ??= crypto.randomUUID();
    order.push(id);
    const meta = convMetaKey(entry, active);
    if (active || entry.turn || dirtyConversations.has(entry) || savedConvMeta.get(id) !== meta) {
      upsert.push(serializeConversationEntry(entry, active, sources));
      savedConvMeta.set(id, meta);
      dirtyConversations.delete(entry);
    }
  }
  const keep = new Set(order);
  for (const id of savedConvMeta.keys()) if (!keep.has(id)) savedConvMeta.delete(id);
  return { upsert, order, sources };
}

let saveTimer = 0;
let saveWaiters = [];
function flushSaveConversations() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const waiters = saveWaiters;
  saveWaiters = [];
  if (!historyEnabled()) {
    for (const resolve of waiters) resolve();
    return Promise.resolve();
  }
  const pruneImages = historyImagesNeedPrune;
  historyImagesNeedPrune = false;
  const delta = buildConversationDelta();
  const fullRecords = (pruneImages || !window.relayHistory || typeof window.relayHistory.saveDelta !== 'function')
    ? buildConversationRecords().records : null;
  const job = persistHistoryDelta({ ...delta, pruneImages, fullRecords });
  job.finally(() => { for (const resolve of waiters) resolve(); });
  return job;
}

function saveConversations() {
  if (!historyEnabled()) return Promise.resolve();
  dirtyConversations.add(currentConversation);
  return new Promise((resolve) => {
    saveWaiters.push(resolve);
    if (!saveTimer) saveTimer = setTimeout(flushSaveConversations, 450);
  });
}

let unloadedSaveDone = false;
function saveConversationsSync() {
  if (unloadedSaveDone || !historyEnabled()) return;
  unloadedSaveDone = true;
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    if (typeof window.relayHistory?.saveDeltaSync === 'function') {
      const { upsert, order } = buildConversationDelta();
      if (order.length) window.relayHistory.saveDeltaSync({ upsert, order });
    } else if (typeof window.relayHistory?.saveSync === 'function') {
      const { records } = buildConversationRecords();
      if (records.length) window.relayHistory.saveSync(records);
    }
  } catch { /* best-effort synchronous flush on unload */ }
}
window.addEventListener('pageshow', () => { unloadedSaveDone = false; });
window.addEventListener('pagehide', saveConversationsSync);
window.addEventListener('beforeunload', saveConversationsSync);

// The model a chat comes back with: the one still answering, else the one assigned to it when it was chosen, else the one
// that wrote its last reply. Only a model that can be used right now counts.
window.restoreConversationModel = (conversation = currentConversation) => {
  const remembered = rememberedModel(conversation);
  // The same model still has to take this chat's own effort level.
  if (!remembered || typeof chooseModel !== 'function' || (remembered.model === selectedModel && remembered.provider === selectedProvider)) {
    if (selectedModel && typeof refreshThinking === 'function') void refreshThinking();
    return;
  }
  window.relayRestoringModel = true;
  try { chooseModel(remembered.model, remembered.provider); } finally { window.relayRestoringModel = false; }
};
function rememberedModel(conversation) {
  const scope = (conversation.mode ?? composer.dataset.mode) === 'chat' ? conversation.chatMessages : conversation.messages;
  const lastReply = (scope ?? []).findLast((message) => message.role === 'assistant' && message.provider && message.model);
  const usable = (entry) => entry?.model && entry.provider && (entry.provider === 'local' ? !localModelsHidden() : connectedProviders.includes(entry.provider));
  const candidates = [
    conversation.turn && { model: conversation.turn.model, provider: conversation.turn.provider },
    conversation.assignedModel,
    lastReply && { model: lastReply.model, provider: lastReply.provider },
  ];
  const found = candidates.find(usable);
  return found ? { model: found.model, provider: found.provider } : null;
}

// `quiet`: a short visit nothing on the computer's side should react to (see relaySendTo).
function selectConversation(conversation, { quiet = false } = {}) {
  if (conversation === currentConversation) return;
  if (!quiet) stopChatVideo();
  // A reply running in the chat on screen keeps going in the background, also while it waits for a compaction. Only a
  // message that is still being prepared (not on screen yet) or an image flow has to finish first.
  if (activeTurn && (!activeTurn.response || activeTurn.imageRetry || activeTurn.imageFlow)) return;
  const leaving = currentConversation;
  // A chat that never had a model chosen keeps the one on screen when it is left.
  if (selectedModel) leaving.assignedModel ??= { provider: selectedProvider, model: selectedModel };
  const savedBrowser = conversation.browser ?? null;
  const hadBrowserTabs = Boolean(leaving.browser?.tabs?.length);
  if (!conversations.includes(conversation)) conversations.push(conversation);
  drafts[composer.dataset.mode] = promptField.value;
  Object.assign(currentConversation, {
    rows: [...chatLog.children], messages: [...messages], chatMessages: [...chatMessages],
    drafts: { ...drafts }, attachments: [...attachedFiles], codeMode: agentMode.value,
    mode: composer.dataset.mode,
  });
  dirtyConversations.add(leaving);
  activeTurn = null;
  currentConversation = conversation;
  if ((leaving.incognito || !hasMessages(leaving)) && conversations.includes(leaving)) conversations.splice(conversations.indexOf(leaving), 1);
  messages.splice(0, messages.length, ...(conversation.messages ?? []));
  chatMessages.splice(0, chatMessages.length, ...(conversation.chatMessages ?? []));
  stopScrollToLatest();
  chatLog.replaceChildren(...(conversation.rows ?? []));
  if (!conversation.rows) {
    for (const [scope, history] of [['chat', chatMessages], ['code', messages]]) {
      let lastAssistant = null;
      let assistantsAhead = history.reduce((count, item) => count + Number(item.role === 'assistant' && !item.compact), 0);
      let nextAssistantIndex = 0;
      history.forEach((message, index) => {
        if (message.compact) { appendCompactDivider(message.compactNote ?? '', scope); return; }
        if (message.role === 'user') {
          if (lastAssistant && assistantsAhead) {
            nextAssistantIndex = Math.max(nextAssistantIndex, index + 1);
            while (history[nextAssistantIndex]?.role !== 'assistant' || history[nextAssistantIndex].compact) nextAssistantIndex++;
            appendHandoff(lastAssistant, history[nextAssistantIndex], scope);
          }
        } else {
          assistantsAhead--;
          if (message.provider) lastAssistant = message;
        }
        const view = appendMessage(message.role, message.promptText ?? message.content, [], message.thumbnails, message);
        if (message.note && !message.content) {
          const note = document.createElement('p');
          note.className = 'reply-note';
          note.textContent = message.note;
          view.body.replaceChildren(note);
        }
        if (message.role === 'assistant') {
          assistantMessagesByRow.set(view.row, message);
          restoreWorkSummary(view, message);
          if (message.interrupted && typeof showInterrupted === 'function') showInterrupted(view.row, message);
        }
        if (message.silent) view.row.dataset.silent = message.silent === 'wake' ? 'wake' : '';
        if (message.generatedImages?.length) void restoreGeneratedImages(view.row, message);
        if (message.role === 'assistant') showChatVideos(view.row, replyVideos(view.body, message.videos), conversation);
        for (const widget of message.widgets ?? []) window.relayWidgets?.attach(view.row, widget);
        for (const spec of message.visuals ?? []) { try { window.relayVisuals.attach(view.row, spec); } catch { /* a damaged saved visual is skipped */ } }
        const files = message.role === 'assistant' ? documentFilesFromBody(view.body, message.files) : message.files;
        if (files?.length) window.renderFileCards?.(view.row, files);
        if (message.officeDocs?.length) window.renderOfficeCards?.(view.row, message.officeDocs);
        for (const design of message.designs ?? []) if (typeof recordArtifact === 'function') recordArtifact({ kind: 'design3d', path: design.id, designId: design.id, name: design.title || '3D model', row: view.row }, conversation);
        if (message.usage) {
          if (message.interrupted && !message.usage.input && !message.usage.output) message.usage.partial = true;
          queueMicrotask(() => showMessageUsage(view.row, message.usage));
        }
        view.row.dataset.mode = scope;
      });
    }
    // A reply the phone started while this chat had never been opened: its rows were kept aside.
    if (conversation.unplaced) chatLog.append(...conversation.unplaced);
    if (chatLog.children.length) chatLog.hidden = false;
  }
  delete conversation.unplaced;
  window.relayEarlierTurns.fold();
  previousChatScrollTop = 0; // the list became shorter by itself: the late scroll event of that is not the user reading further up
  clearAttachments();
  for (const file of conversation.attachments ?? []) addAttachment(file);
  let mode = conversation.mode ?? composer.dataset.mode;
  if (mode === 'code' && !messages.length && chatMessages.length) mode = 'chat';
  else if (mode === 'chat' && !chatMessages.length && messages.length) mode = 'code';
  conversation.mode = mode;
  agentMode.value = conversation.codeMode ?? settingsControls['default-code-mode'].value;
  composer.dataset.mode = mode;
  drafts.chat = conversation.drafts?.chat ?? '';
  drafts.code = conversation.drafts?.code ?? '';
  promptField.value = drafts[mode];
  setChatStatus('');
  setWorkspaceMode(mode, false);
  setChatTitle(conversation.title);
  if (!quiet) window.setChatTab?.('chat');
  window.showTasksFor?.(conversation);
  window.showAgentsFor?.(conversation);
  saveConversations();
  // Visuals of this chat are measured again now that they are on screen.
  requestAnimationFrame(() => window.relayVisuals?.fit?.());
  // Each chat comes back with the model it used last.
  const remembered = rememberedModel(conversation);
  if (remembered && typeof chooseModel === 'function') {
    window.relayRestoringModel = true;
    try { chooseModel(remembered.model, remembered.provider); } finally { window.relayRestoringModel = false; }
    conversation.assignedModel = remembered;
  } else if (selectedModel) void refreshThinking();
  // Back in a chat that is still answering: pick up its turn again.
  conversation.unread = false;
  rememberMode(conversation);
  activeTurn = conversation.turn ?? null;
  renderApprovalDock();
  window.settleTasks?.();
  if (activeTurn?.response) renderTurnReply(activeTurn);
  updateComposer();
  renderConversations();
  if (!quiet && typeof restoreBrowserTabs === 'function') void restoreBrowserTabs(savedBrowser, hadBrowserTabs);
  if (typeof renderResultsPanel === 'function') renderResultsPanel();
  if (typeof renderTurnStats === 'function') renderTurnStats();
  updateIncognitoUi();
  document.dispatchEvent(new CustomEvent('relay:conversation'));
  if (!quiet && matchMedia('(max-width: 880px)').matches) showSidebar(false);
  if (!quiet) promptField.focus();
}

chatTitle.addEventListener('input', () => {
  currentConversation.title = chatTitle.value.trim() || defaultTitle;
  renderConversations();
});
chatFilter.addEventListener('input', renderConversations);
chatTitle.addEventListener('blur', saveConversations);
renderConversations();

function setChatStatus(message) {
  // Messages appear as notifications sliding in from the top instead of inside the composer.
  chatStatus.textContent = '';
  chatStatus.hidden = true;
  if (message) window.showToast(message, { key: 'chat-status' });
  else window.dismissToast('chat-status');
}

function updateComposer() {
  const generating = Boolean(activeTurn);
  const hasDraft = Boolean(promptField.value.trim()) || attachedFiles.size > 0;
  const lastMessage = (composer.dataset.mode === 'chat' ? chatMessages : messages).at(-1);
  const resumable = !generating && !hasDraft && Boolean(selectedModel) && lastMessage?.role === 'assistant' && Boolean(lastMessage.interrupted);
  sendMessage.toggleAttribute('data-resume', resumable); // the last run was interrupted and nothing is typed: the button carries on
  sendMessage.hidden = generating && !hasDraft;
  sendMessage.disabled = !selectedModel || (!hasDraft && !resumable) || Boolean(activeTurn?.sendNext);
  const sendLabel = resumable ? (String(lastMessage.content ?? '').trim() || lastMessage.trajectory?.steps?.length ? 'Continue' : 'Run again') : generating ? 'Send after the answer (Send now interrupts)' : 'Send';
  sendMessage.setAttribute('aria-label', sendLabel);
  sendMessage.title = selectedModel ? sendLabel + (resumable ? '' : ' (Enter)') : 'Choose a model first';
  stopMessage.hidden = !generating || hasDraft; // while the AI works, a draft turns the stop button into the send arrow
  promptField.readOnly = Boolean(activeTurn?.sendNext);
  attachButton.disabled = false; // files can be added while an answer is being written; they go with the next message
  // Model, thinking level and mode stay changeable while an answer is being written.
  chatModeButton.disabled = generating;
  codeModeButton.disabled = generating;
  newChat.disabled = false;
  incognitoToggle.disabled = generating;
  const toolsBar = document.getElementById('chat-tools-bar');
  const chatStarted = !chatLog.hidden || chatMessages.length > 0 || generating || Boolean(toolsBar && !toolsBar.hidden);
  incognitoToggle.hidden = chatStarted;
}

function setWorkspaceMode(mode, animate = true) {
  if (activeTurn || (animate && composer.dataset.mode === mode)) return;
  const motion = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const controls = [promptField, modelPicker, composerThinking, microphone, sendMessage]
    .filter((control) => !control.hidden);
  const oldBounds = composer.getBoundingClientRect();
  const previous = motion ? controls.map((element) => element.getBoundingClientRect()) : [];
  for (const animation of modeAnimations) animation.cancel();
  modeAnimations = [];
  const isChat = mode === 'chat';
  if (composer.dataset.mode !== mode) {
    stopChatVideo();
    // Before the chat has started, what was typed is one shared draft and stays when the mode changes.
    // Once the chat is under way, each mode keeps its own draft.
    drafts[composer.dataset.mode] = promptField.value;
    if (hasMessages(currentConversation) || !promptField.value.trim()) promptField.value = drafts[mode];
    setChatStatus('');
  }
  composer.dataset.mode = mode;
  chatModeButton.setAttribute('aria-pressed', String(isChat));
  codeModeButton.setAttribute('aria-pressed', String(!isChat));
  filesButton.hidden = terminalButton.hidden = devButton.hidden = isChat;
  attachButton.hidden = false;
  attachments.hidden = attachedFiles.size === 0;
  layoutAttachments();
  if (isChat) {
    window.setChatTab?.('chat');
    const dev = document.getElementById('dev-dialog');
    if (dev.open) dev.close();
    if (!terminalPane.closest('#editor-terminal-host')) terminalPane.hidden = true;
    terminalButton.setAttribute('aria-expanded', 'false');
  }
  for (const row of chatLog.children) row.hidden = row.dataset.mode !== mode;
  // A reply that is still being written is not in the history yet, but its bubbles are on screen.
  chatLog.hidden = !(isChat ? chatMessages : messages).length && ![...chatLog.children].some((row) => !row.hidden);
  followChatBottom = true;
  syncChatScrollPosition();
  promptField.rows = 1;
  promptField.placeholder = isChat ? 'Ask anything…' : 'Ask anything… @ files, $ skills, / commands';
  // Every session has the same bar: + , the text field, then the model, the microphone and send.
  attachButton.after(promptField);
  promptField.after(attachmentsTray);
  composer.querySelector('.toolbar').before(imagePreviews);
  if (typeof window.syncComposerLayout === 'function') window.syncComposerLayout(false);
  else microphone.before(modelPicker, composerThinking);
  updateComposer();
  composer.dispatchEvent(new Event('workspace-mode'));
  if (!motion) return;

  const bounds = composer.getBoundingClientRect();
  const positions = controls.map((element) => element.getBoundingClientRect());
  const timing = { duration: 240, easing: 'cubic-bezier(.22,.75,.25,1)' };
  modeAnimations.push(composer.animate([
    { height: `${oldBounds.height}px` }, { height: `${bounds.height}px` },
  ], timing));
  modeAnimations.push(...controls.map((element, index) => {
    const current = positions[index];
    const start = previous[index];
    const x = (start.x - oldBounds.x) - (current.x - bounds.x);
    const y = (start.y - oldBounds.y) - (current.y - bounds.y);
    return element.animate([
      { transform: `translate(${x}px, ${y}px)` },
      { transform: 'translate(0, 0)' },
    ], timing);
  }));
  if (!isChat) modeAnimations.push(agentMode.animate([{ opacity: 0 }, { opacity: 1 }], timing));
}

// The bar grows when the text no longer fits on one line, and goes back to one line when it fits again. It waits while the
// model name folds away, which gives the text more room, so the bar does not jump up and back down.
function syncPromptGrowth() {
  // While dictation shows its words in place of the box, they decide how tall the bar is (see dictation.js).
  if (composer.classList?.contains('dictating-preview')) return;
  const grown = composer.hasAttribute('data-grown');
  const fits = typeof promptFitsLine === 'function' ? promptFitsLine() : false;
  const settled = typeof modelLabelSettled === 'function' ? modelLabelSettled() : true;
  if (!grown && promptField.value && !fits && settled && promptField.scrollHeight > promptField.clientHeight + 2) composer.setAttribute('data-grown', '');
  else if (grown && (!promptField.value || (fits && settled))) composer.removeAttribute('data-grown');
  else return;
  queueFitModelPicker();   // the model name folds away while the text is long
}
promptField.addEventListener('input', syncPromptGrowth);
setInterval(syncPromptGrowth, 250);

window.relaySwitchMode = switchMode;
chatModeButton.addEventListener('click', () => switchMode('chat'));
codeModeButton.addEventListener('click', () => switchMode('code'));
setWorkspaceMode('code', false);

function updateTokens(result) {
  inputTokens += result.inputTokens;
  outputTokens += result.outputTokens;
  document.getElementById('input-tokens').textContent = tokenFormat.format(inputTokens);
  document.getElementById('output-tokens').textContent = tokenFormat.format(outputTokens);
  document.getElementById('total-tokens').textContent = tokenFormat.format(inputTokens + outputTokens);
  document.getElementById('usage-note').textContent = 'Totals for completed requests this session, across all providers.';
}

// A picture goes to the model at a size it can use: a phone photo of 4-12 MB becomes about 0.3-0.8 MB (long side 2048 px,
// JPEG), small pictures are sent as they are. Returns base64.
async function prepareImage(file, longSide = 2048) {
  const bitmap = await createImageBitmap(file);
  try {
    if (file.size <= 1.5 * 1024 * 1024 && Math.max(bitmap.width, bitmap.height) <= longSide) return new Uint8Array(await file.arrayBuffer()).toBase64();
    const ratio = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext('2d');
    // JPEG has no transparency: a transparent PNG keeps its alpha as PNG, everything else goes as a JPEG on white.
    const keepAlpha = /png/i.test(file.type) || /\.png$/i.test(file.name);
    if (!keepAlpha) { context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, keepAlpha ? 'image/png' : 'image/jpeg', 0.88));
    if (!blob || (keepAlpha && blob.size > 3 * 1024 * 1024)) {
      const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      return new Uint8Array(await (jpeg ?? file).arrayBuffer()).toBase64();
    }
    return new Uint8Array(await blob.arrayBuffer()).toBase64();
  } finally { bitmap.close(); }
}

// What came out of reading each attached file (the text the AI got, and where the file is saved), by file, for the cards.
const attachmentTexts = new WeakMap();
const attachmentPaths = new WeakMap();
const isPicture = (file) => /^image\/(?:png|jpeg|webp|gif|bmp|avif|x-icon)$/.test(file.type) || /\.(?:png|jpe?g|webp|gif|bmp|avif|ico)$/i.test(file.name);

async function addPictureToMessage(message, file, longSide = 2048) {
  message.thumbnails ??= [];
  const bitmap = await createImageBitmap(file);
  const ratio = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  message.thumbnails.push({ name: file.name, src: canvas.toDataURL('image/webp', 0.68) });
  message.images ??= [];
  message.images.push(await prepareImage(file, longSide));
}

// A file that goes along with the message is saved in the workspace (when there is one), so the AI can open, run or unpack it.
async function saveAttachedFile(file) {
  if (typeof window.relayViewer?.saveAttachment !== 'function') return null;
  try {
    if (!await window.relayWorkspace?.current?.()) return null; // no workspace folder chosen: nothing to save into
    return (await window.relayViewer.saveAttachment(file.name, new Uint8Array(await file.arrayBuffer())))?.path ?? null;
  } catch { return null; }
}

// Audio goes along as a recording, a video as frames (pictures) plus its soundtrack. Codex models that take audio hear it; for the others
// the file is described and saved in the workspace like any other.
async function addMediaToMessage(message, file) {
  const media = window.relayMedia;
  const video = media.isVideo(file);
  const saved = await saveAttachedFile(file);
  let note;
  try {
    if (video) {
      const { duration, frames } = await media.videoFrames(file);
      for (const frame of frames) await addPictureToMessage(message, frame.file);
      const clip = await media.decodeClip(file);
      if (clip) (message.audio ??= []).push({ data: clip.data, ext: clip.ext });
      note = `Video, ${media.clock(duration)} long. ${frames.length} frames spread over it (at ${frames.map((frame) => media.clock(frame.at)).join(', ')}) are attached as pictures` + (clip ? `, and its soundtrack${clip.cut ? ` (the first ${media.clock(media.maxSeconds)})` : ''} as audio for a model that can hear.` : '; it has no soundtrack that could be read.');
    } else {
      const clip = await media.audioClip(file);
      if (!clip) throw new Error('This audio could not be decoded.');
      (message.audio ??= []).push({ data: clip.data, ext: clip.ext });
      note = 'Audio recording' + (clip.seconds ? ', ' + media.clock(clip.seconds) + ' long' : '') + (clip.cut ? ` (the first ${media.clock(media.maxSeconds)} are sent)` : '') + ' attached for a model that can hear.';
    }
  } catch (error) {
    note = (error?.message || 'The file could not be read.') + ' It is not sent to the AI itself.';
  }
  let block = '--- ' + file.name + (video ? ' (video)' : ' (audio)') + ' ---\n[' + note + ']';
  if (saved) block += '\n[The file itself is saved in the workspace as ' + saved + '.]';
  message.content += '\n\n' + block;
  message.attachedFiles ??= [];
  message.attachedFiles.push({ name: file.name, size: file.size, mime: file.type || 'application/octet-stream', preview: note, ...(saved ? { savedPath: saved } : {}) });
  attachmentTexts.set(file, note);
  if (saved) attachmentPaths.set(file, saved);
}

// `save: false`: the files are only read for the question, nothing is written to the workspace (the quick-question window).
async function buildMessage(text, files, { save = true } = {}) {
  checkAttachmentLimits(files);

  const pictureCount = files.filter((file) => isPicture(file)).length;
  // Anthropic / Claude Code allow up to 100 images per request when each image stays within 2000×2000 px.
  const longSide = pictureCount > 20 ? 1920 : 2048;
  const message = { role: 'user', content: text, promptText: text };
  for (const file of files) {
    if (isPicture(file)) { await addPictureToMessage(message, file, longSide); continue; }
    if (window.relayMedia?.isAudio(file) || window.relayMedia?.isVideo(file)) { await addMediaToMessage(message, file); continue; }
    // Everything else is read for its text when it has any (documents, PDFs, sheets, slides, archives, code, plain text),
    // and is saved in the workspace: nothing is refused, the AI is told what the file is and where it is.
    const read = await window.relayReadAttachment(file);
    const saved = save ? await saveAttachedFile(file) : null;
    const label = read.label ? ' (' + read.label + ')' : '';
    let block = '--- ' + file.name + label + ' ---\n';
    if (read.text) block += read.text + (read.truncated ? '\n[… the rest of the file is cut here: ' + window.relayAttachmentLimit.toLocaleString('en') + ' characters are included …]' : '');
    else block += '[' + (read.note || 'No text could be read from this file.') + ']';
    if (read.text && read.note) block += '\n[' + read.note + ']';
    if (saved) block += '\n[The file itself is saved in the workspace as ' + saved + '. Open it, run it or unpack it with your tools when you need more than this.]';
    message.content += '\n\n' + block;
    message.attachedFiles ??= [];
    message.attachedFiles.push({ name: file.name, size: file.size, mime: file.type || 'application/octet-stream', preview: (read.text || read.note || '').slice(0, 6000), ...(saved ? { savedPath: saved } : {}) });
    attachmentTexts.set(file, (read.text || read.note || '').slice(0, 60000));
    if (saved) attachmentPaths.set(file, saved);
    // A scanned PDF has no text: its first pages go along as pictures.
    for (const [index, page] of (read.images ?? []).entries()) {
      const bytes = Uint8Array.from(atob(page), (char) => char.charCodeAt(0));
      await addPictureToMessage(message, new File([bytes], file.name.replace(/\.[^.]*$/, '') + ' page ' + (index + 1) + '.jpg', { type: 'image/jpeg' }));
    }
  }
  return message;
}

// A divider when the conversation continues with a different model ("Context handoff").
function appendHandoff(from, to, scope = composer.dataset.mode) {
  if (!from?.provider || !to?.provider || (from.provider === to.provider && from.model === to.model)) return;
  const row = document.createElement('div');
  row.className = 'handoff';
  row.dataset.mode = scope;
  row.setAttribute('role', 'separator');
  const label = document.createElement('span');
  label.className = 'handoff-label';
  const icon = document.createElement('i');
  icon.className = 'ph ph-arrows-left-right';
  icon.setAttribute('aria-hidden', 'true');
  const title = document.createElement('strong');
  title.textContent = 'Model changed';
  const side = (entry) => {
    const part = document.createElement('span');
    part.className = 'handoff-model';
    Object.assign(part.dataset, { model: entry.model, provider: entry.provider });
    part.append(modelMark(entry.model, entry.provider, 14), modelDisplay(entry.model, entry.provider).label);
    return part;
  };
  const arrow = document.createElement('span');
  arrow.className = 'handoff-arrow';
  arrow.textContent = '→';
  label.append(icon, title, side(from), arrow, side(to));
  row.append(label);
  nameHandoff(row);
  chatLog.append(row);
  return row;
}

// A chat opened right after a start is drawn before the providers have said what their models are called ("Opus" for
// "Opus 5.6"): the dividers take the full names when those arrive, also in chats that are not on screen.
function nameHandoff(row) {
  const names = [...row.querySelectorAll('.handoff-model')].map((part) => {
    const name = modelDisplay(part.dataset.model, part.dataset.provider).label;
    part.lastChild.textContent = name;
    return name;
  });
  if (names.length === 2) row.setAttribute('aria-label', `Model changed from ${names[0]} to ${names[1]}`);
}
document.addEventListener('relay:model-names', () => {
  for (const row of new Set([...chatLog.children, ...conversations.flatMap((conversation) => conversation.rows ?? [])])) {
    if (row.classList.contains('handoff')) nameHandoff(row);
  }
});

// ---------- Context compaction ----------
// The chat on screen stays complete and a divider marks the point; the helpers live in context-compaction.js.
const pendingCompactions = new WeakMap(); // conversation -> map of mode to its pending summary

function appendCompactDivider(note, scope = composer.dataset.mode, before = null) {
  const row = document.createElement('div');
  row.className = 'handoff compact-divider';
  row.dataset.mode = scope;
  row.setAttribute('role', 'separator');
  const label = document.createElement('span');
  label.className = 'handoff-label';
  const icon = document.createElement('i');
  icon.className = 'ph ph-arrows-in-line-vertical';
  icon.setAttribute('aria-hidden', 'true');
  const title = document.createElement('strong');
  title.textContent = 'Context compacted';
  const detail = document.createElement('span');
  detail.className = 'compact-note';
  detail.textContent = note;
  label.append(icon, title, detail);
  row.append(label);
  if (before?.parentNode === chatLog) before.before(row);
  else chatLog.append(row);
  syncChatScrollPosition();
  return row;
}

// The same divider for a chat that is not on screen: it goes into the rows that chat keeps.
function keepCompactDivider(owner, note, scope, before) {
  if (!owner.rows) return; // drawn from the saved history when the chat is opened
  const row = appendCompactDivider(note, scope);
  row.remove();
  const at = owner.rows.indexOf(before);
  owner.rows.splice(at < 0 ? owner.rows.length : at, 0, row);
  if (before?.parentNode) before.before(row); // shown in a side column
}

const compactingByConv = new Map(); // conversation -> { token, startedAt }
let compactBannerToken = 0;
let compactBannerTimer = null;

function syncCompactingBanner() {
  const banner = document.getElementById('compact-banner');
  if (!banner) return;
  const entry = currentConversation ? compactingByConv.get(currentConversation) : null;
  if (!entry) {
    if (compactBannerTimer) { clearInterval(compactBannerTimer); compactBannerTimer = null; }
    banner.hidden = true;
    return;
  }
  let strong = banner.querySelector('.limit-banner-text strong');
  if (!strong) {
    const spinner = document.createElement('span');
    spinner.className = 'compact-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    const copy = document.createElement('div');
    copy.className = 'limit-banner-text';
    strong = document.createElement('strong');
    copy.append(strong);
    banner.replaceChildren(spinner, copy);
  }
  const update = () => {
    const active = currentConversation ? compactingByConv.get(currentConversation) : null;
    if (!active) {
      if (compactBannerTimer) { clearInterval(compactBannerTimer); compactBannerTimer = null; }
      banner.hidden = true;
      return;
    }
    strong.textContent = 'Compacting for ' + formatWorkDuration(performance.now() - active.startedAt);
  };
  update();
  banner.hidden = false;
  if (!compactBannerTimer) compactBannerTimer = setInterval(update, 250);
}

function showCompactingBanner({ owner = currentConversation } = {}) {
  if (!owner) return () => {};
  const token = ++compactBannerToken;
  compactingByConv.set(owner, { token, startedAt: performance.now() });
  syncCompactingBanner();
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    if (compactingByConv.get(owner)?.token === token) compactingByConv.delete(owner);
    syncCompactingBanner();
  };
}
document.addEventListener('relay:conversation', syncCompactingBanner);

// Compact right after a finished reply (while it is being read) instead of mid-turn or making the next message wait.
// Local models with "compact live" start at half a window; all other providers follow the auto-compact threshold.
function compactBetweenMessages(owner) {
  if (owner !== currentConversation || activeTurn) return;
  const history = composer.dataset.mode === 'chat' ? chatMessages : messages;
  if (selectedProvider === 'local') {
    if (!settingsControls['local-compact-live']?.checked) return;
    const usage = history.findLast((message) => message.role === 'assistant' && message.usage?.contextTokens)?.usage;
    if (!usage?.contextWindow || usage.contextTokens < usage.contextWindow / 2) return;
    void compactContext({ auto: true });
    return;
  }
  if (!autoCompactOn() || !contextNearlyFull(history)) return;
  void compactContext({ auto: true });
}

function compactContext({ auto = false, focus = '' } = {}) {
  const owner = currentConversation;
  const scope = composer.dataset.mode;
  const modes = pendingCompactions.get(owner) ?? new Map();
  if (modes.has(scope)) return modes.get(scope);
  if (activeTurn && !auto) {
    setChatStatus('Wait for the current reply to finish.');
    return false;
  }
  const pending = summarizeContext(owner, scope, { auto, focus }).finally(() => modes.delete(scope));
  modes.set(scope, pending);
  pendingCompactions.set(owner, modes);
  return pending;
}

async function summarizeContext(owner, scope, { auto, focus }) {
  const history = scope === 'chat' ? chatMessages : messages;
  const live = modelHistory(history);
  if (live.length < 4) {
    if (!auto) setChatStatus('Nothing to compact yet: the conversation is still short.');
    return false;
  }
  const model = selectedModel;
  const provider = selectedProvider;
  if (!model) return false;
  const mode = scope === 'chat' || owner.incognito ? 'chat' : agentMode.value;
  setChatStatus('');
  const hideCompacting = showCompactingBanner({ owner });
  try {
    const summary = await aiService.summarize({
      provider, model, mode, focus,
      messages: live.map(({ role, content, promptText, label, model: usedModel, provider: usedProvider, usage, webEvidence, toolLog, summary: earlier }) =>
        ({ role, content: String(promptText || content || ''), label, model: usedModel, provider: usedProvider, usage, webEvidence, toolLog, summary: earlier })),
    });
    if (!summary || summary.length < 40) throw new Error('The model returned no summary.');
    // The user may have opened another chat meanwhile: the summary belongs to the one it was made from.
    const target = owner === currentConversation ? (scope === 'chat' ? chatMessages : messages) : (owner[scope === 'chat' ? 'chatMessages' : 'messages'] ??= []);
    const last = target.findLast((message) => message.role === 'assistant' && message.usage?.contextTokens);
    const before = last?.usage.contextTokens ?? live.reduce((sum, message) => sum + estimateTokens(message.content), 0);
    const content = summary + latestWords(live);
    // The instructions and tool definitions are sent again after a compaction, so they stay in the count.
    const overhead = last ? Math.max(0, before - estimateContextMessages(target, before)) : 0;
    const after = overhead + estimateTokens(content) + 40;
    const note = `~${compact.format(before)} → ~${compact.format(after)} tokens`;
    target.push({ role: 'assistant', content, compact: true, compactNote: note, label: 'Context summary' });
    // The ring and counters follow the new, smaller context until the next reply measures it for real.
    if (last) last.usage = { ...last.usage, contextTokens: after };
    const waiting = owner.turn?.waitingForCompaction && owner.turn;
    const next = waiting?.handoff ?? waiting?.user?.row;
    if (owner === currentConversation) appendCompactDivider(note, scope, next);
    else keepCompactDivider(owner, note, scope, next);
    owner.updatedAt = Date.now();
    dirtyConversations.add(owner);
    saveConversations();
    if (owner === currentConversation) {
      renderTurnStats();
      setChatStatus(auto ? '' : `Context compacted: ${note}.`);
    }
    return true;
  } catch (error) {
    if (owner === currentConversation) setChatStatus((auto ? 'Could not compact automatically: ' : 'Could not compact: ') + aiError(error));
    return false;
  } finally {
    hideCompacting();
  }
}

function previewAttachedFile(name, info, getText) {
  let dlg = document.getElementById('chat-file-preview');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'chat-file-preview';
    dlg.className = 'home-attach-preview';
    dlg.setAttribute('closedby', 'any');
    document.body.append(dlg);
  }
  const head = document.createElement('header');
  const title = document.createElement('strong');
  title.textContent = name;
  title.style.flex = '1';
  title.style.minWidth = '0';
  title.style.overflow = 'hidden';
  title.style.textOverflow = 'ellipsis';
  title.style.whiteSpace = 'nowrap';
  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'icon-button';
  copyBtn.title = 'Copy text';
  copyBtn.innerHTML = '<i class="ph ph-copy" aria-hidden="true"></i>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-button';
  closeBtn.title = 'Close';
  closeBtn.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
  closeBtn.addEventListener('click', () => dlg.close());
  head.append(title, copyBtn, closeBtn);
  const pre = document.createElement('pre');
  pre.style.margin = '0';
  pre.style.maxHeight = '65vh';
  pre.style.overflow = 'auto';
  pre.style.padding = '12px';
  pre.style.borderRadius = '8px';
  pre.style.background = '#0d0d0f';
  pre.style.fontSize = '12.5px';
  pre.style.lineHeight = '1.5';
  pre.style.whiteSpace = 'pre-wrap';
  pre.style.wordBreak = 'break-word';
  pre.textContent = 'Loading…';
  dlg.replaceChildren(head, pre);
  if (!dlg.open) dlg.showModal();
  void Promise.resolve().then(getText).then((text) => {
    const content = String(text ?? '').trim();
    pre.textContent = content || 'No text preview available.';
    copyBtn.onclick = () => { if (content) void navigator.clipboard?.writeText(content); };
  }).catch(() => { pre.textContent = 'Could not read file preview.'; });
}

function appendMessage(role, content, files = [], savedImages = [], savedMessage, chat) {
  const row = document.createElement('article');
  row.className = `chat-message ${role}`;
  row.dataset.mode = composer.dataset.mode;
  if (savedMessage?.fromMobile) row.dataset.fromMobile = 'true';
  const body = document.createElement('div');
  body.className = 'message-body';
  row.append(body);
  const pictures = files.filter((file) => /^image\/(?:png|jpeg|webp|gif)$/.test(file.type));
  queueMicrotask(() => {
    if (typeof recordArtifact !== 'function') return;
    for (const file of files) {
      const thumb = row.querySelector(`.message-images img[alt="${CSS.escape(file.name)}"]`);
      recordArtifact({ kind: 'attachment', name: file.name, src: thumb?.src, row }, chat);
    }
  });
  const others = files.filter((file) => !pictures.includes(file));
  const savedDocs = !others.length && Array.isArray(savedMessage?.attachedFiles) ? savedMessage.attachedFiles : [];
  // A chat opened from history: the pictures and files it was sent are results of the chat again (they were only recorded while attaching).
  if (savedMessage) {
    queueMicrotask(() => {
      if (typeof recordArtifact !== 'function') return;
      for (const { name, src } of savedImages) if (typeof src === 'string' && src.startsWith('data:image/webp;base64,')) recordArtifact({ kind: 'attachment', name, src, row });
      for (const item of savedDocs) if (item?.name) recordArtifact({ kind: 'attachment', name: item.name, row });
    });
  }
  const docItems = others.length
    ? others.map((file) => ({ name: file.name, size: file.size, type: file.type || '', savedPath: () => attachmentPaths.get(file), getText: () => attachmentTexts.get(file) ?? file.text() }))
    : savedDocs.map((item) => ({ name: item.name, size: item.size, type: item.mime || '', savedPath: () => item.savedPath, getText: () => item.preview || '' }));
  if (docItems.length) {
    const wrap = document.createElement('div');
    wrap.className = 'message-files';
    for (const item of docItems) {
      const info = typeof describeFile === 'function' ? describeFile({ name: item.name, type: item.type }) : { kind: 'file', icon: 'file', label: 'File' };
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'file-card';
      card.dataset.kind = info.kind;
      card.title = item.name;
      const tile = document.createElement('span');
      tile.className = 'file-tile';
      tile.innerHTML = `<i class="ph-fill ph-${info.icon}" aria-hidden="true"></i>`;
      if (typeof paintFileTile === 'function') paintFileTile(tile, item.name);
      const textWrap = document.createElement('span');
      textWrap.className = 'file-text';
      const strong = document.createElement('strong');
      strong.textContent = typeof displayFileName === 'function' ? displayFileName(item.name) : item.name;
      const small = document.createElement('small');
      small.textContent = [info.label, Number.isFinite(item.size) && typeof fileSize === 'function' ? fileSize(item.size) : ''].filter(Boolean).join(' · ');
      textWrap.append(strong, small);
      card.append(tile, textWrap);
      window.addOpenButton?.(card, () => item.savedPath?.() || null);
      card.addEventListener('click', async () => {
        const saved = item.savedPath?.();
        if (saved && typeof window.openWorkspaceFile === 'function') {
          try { await window.openWorkspaceFile(saved); return; } catch { /* the text preview below */ }
        }
        previewAttachedFile(item.name, info, item.getText);
      });
      wrap.append(card);
    }
    row.prepend(wrap);
  }
  if (pictures.length || savedImages.length) {
    const strip = document.createElement('div');
    strip.className = 'message-images';
    for (const file of pictures) {
      const picture = document.createElement('img');
      picture.src = URL.createObjectURL(file);
      picture.alt = file.name;
      makeImageInspectable(picture, file.name);
      strip.append(picture);
    }
    for (const [index, { name, src }] of savedImages.entries()) {
      if (!src.startsWith('data:image/webp;base64,')) continue;
      const image = document.createElement('img');
      image.alt = name;
      image.src = src;
      makeImageInspectable(image, name, async () => {
        if (!savedMessage?.imageIds?.length && !savedMessage?.images?.length) return src;
        await hydrateImages([savedMessage]);
        const data = savedMessage.images?.[index];
        if (!data) return src;
        const type = data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('UklGR') ? 'image/webp' : 'image/png';
        return 'data:' + type + ';base64,' + data;
      });
      strip.append(image);
    }
    row.prepend(strip);
  }
  chatLog.append(row);
  chatLog.hidden = false;
  syncChatScrollPosition();
  if (content) renderMessage(body, content, { workspaceLinks: role === 'assistant', linkIcons: true });
  else if (role === 'user' && (docItems.length || pictures.length || savedImages.length)) body.hidden = true;
  if (role === 'user' && savedMessage?.spoken) window.relaySpoken?.decorate(body, savedMessage.spoken);
  if (role === 'user') appendAttachmentLinks(row, body, content, files.length ? files : savedMessage?.attachedFiles ?? []);
  return { row, body };
}

// What was attached also stands at the start of the message, where it stood in the text box and looking the same:
// blue words with a miniature. Each opens the same preview as the picture or card above.
function appendAttachmentLinks(row, body, content, details) {
  const attached = row.querySelectorAll(':scope > .message-images img, :scope > .message-files .file-card');
  if (!attached.length) return;
  const links = document.createElement('span');
  links.className = 'attachment-links';
  for (const original of attached) {
    const image = original.tagName === 'IMG';
    const fileName = image ? original.alt : original.title;
    const file = details.find((item) => item.name === fileName);
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'attachment-link ' + (image ? 'attachment-image' : 'attachment-file');
    if (original.dataset.kind) link.dataset.kind = original.dataset.kind;
    link.title = fileName;
    let tile = original.querySelector?.('.file-tile')?.cloneNode(true);
    if (!tile) {
      tile = document.createElement('span');
      tile.className = 'file-tile';
      if (image) {
        const picture = document.createElement('img');
        picture.src = original.src;
        picture.alt = '';
        tile.append(picture);
      }
    }
    const name = document.createElement('strong');
    name.textContent = typeof displayFileName === 'function' ? displayFileName(fileName) : fileName;
    link.append(tile, name);
    const meta = file?.pasted ? file.pasted.lines + ' lines' : Number.isFinite(file?.size) && typeof fileSize === 'function' ? fileSize(file.size) : '';
    if (meta) {
      const small = document.createElement('small');
      small.textContent = meta;
      link.append(small);
    }
    link.addEventListener('click', () => original.click());
    links.append(link, ' ');
  }
  const first = body.firstElementChild;
  if (first?.tagName === 'P') first.prepend(links);
  else body.prepend(links);
  body.hidden = false;
  if (!rawMessages.has(body)) rawMessages.set(body, content ?? '');
}

// The "Thinking" row of a reply and the block that holds the reasoning text, created once.
function thinkingBlock(turn, title) {
  const activity = showActivity(turn);
  let block = activity.querySelector('[data-thinking-step]');
  if (!block) {
    // An expandable "Thinking" block (same chevron as the step list) that holds the model's reasoning text.
    // The model's own headline can be confusing (it may echo the user's words), so it is only a tooltip.
    block = document.createElement('details');
    block.className = 'thinking-block';
    block.dataset.thinkingStep = '';
    const summary = document.createElement('summary');
    const label = document.createElement('span');
    label.textContent = 'Thinking';
    if (title) summary.title = title;
    const caret = document.createElement('i');
    caret.className = 'ph ph-caret-down thinking-caret';
    caret.setAttribute('aria-hidden', 'true');
    summary.append(label, caret);
    const text = document.createElement('div');
    text.className = 'thinking-text';
    text.dataset.follow = '1';
    let lastThinkingTop = 0;
    const stopFollow = () => { text.dataset.follow = '0'; };
    text.addEventListener('wheel', (event) => {
      if (event.deltaY < 0) stopFollow();
      else if (event.deltaY > 0 && text.scrollHeight - text.scrollTop - text.clientHeight <= 16) text.dataset.follow = '1';
    }, { passive: true });
    text.addEventListener('pointerdown', stopFollow, { passive: true });
    text.addEventListener('touchstart', stopFollow, { passive: true });
    text.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) stopFollow();
    });
    text.addEventListener('scroll', () => {
      const top = text.scrollTop;
      const nearBottom = text.scrollHeight - top - text.clientHeight <= 8;
      if (top < lastThinkingTop) stopFollow();
      else if (nearBottom && top > lastThinkingTop) text.dataset.follow = '1';
      lastThinkingTop = top;
    }, { passive: true });
    block.addEventListener('toggle', () => {
      if (block.open && text.dataset.follow !== '0') {
        text.scrollTop = text.scrollHeight;
        lastThinkingTop = text.scrollTop;
      }
    });
    block.append(summary, text);
    activity.prepend(block);
    turn.thinkingTitle = 'Thinking';
  }
  return block;
}

function updateWorkStatus(turn, finished = false) {
  turn.workStatus.toggleAttribute('data-working', !finished);
  if (turn.workStatus.classList.contains('chat-progress')) {
    if (finished) {
      turn.workStatus.textContent = 'Worked for ' + formatWorkDuration(performance.now() - turn.startedAt);
    } else {
      showActivity(turn);
      setActivityLine(turn, turn.workLabel || 'Thinking', false);
    }
    return;
  }
  const elapsed = formatWorkDuration(performance.now() - turn.startedAt);
  turn.workDots.hidden = finished;
  const label = (finished ? 'Worked for ' : `${turn.workLabel || 'Working'} for `) + elapsed;
  if (turn.workTime.textContent !== label) turn.workTime.textContent = label;
}

function showGeneratedImages(row, images) {
  const gallery = document.createElement('div');
  gallery.className = 'generated-images';
  const strip = document.createElement('div');
  strip.className = 'image-strip';
  const figures = [];
  for (const image of images) {
    if (!/^image\/(?:png|jpeg|webp|gif)$/.test(image.mime)) continue;
    const bytes = Uint8Array.fromBase64(image.data);
    const url = URL.createObjectURL(new Blob([bytes], { type: image.mime }));
    const figure = document.createElement('figure');
    const picture = document.createElement('img');
    picture.src = url;
    picture.alt = 'Generated image';
    picture.loading = 'lazy';
    makeImageInspectable(picture, image.name);
    const save = document.createElement('a');
    save.href = url;
    save.download = image.name;
    save.className = 'image-save';
    save.title = 'Save image';
    save.setAttribute('aria-label', 'Save image');
    save.innerHTML = '<i class="ph ph-download-simple" aria-hidden="true"></i>';
    figure.append(picture, save);
    gallery.append(figure);
    figures.push(figure);
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'image-thumb';
    thumb.setAttribute('aria-label', 'Show image ' + figures.length);
    const small = document.createElement('img');
    small.src = url;
    small.alt = '';
    thumb.append(small);
    const select = () => {
      for (const other of figures) other.hidden = other !== figure;
      for (const button of strip.children) button.setAttribute('aria-pressed', String(button === thumb));
    };
    thumb.addEventListener('click', select);
    strip.append(thumb);
    if (row.isConnected && typeof recordArtifact === 'function') recordArtifact({ kind: 'image', name: image.name || 'Generated image', src: url, row, figure, select });
  }
  if (figures.length > 1) {
    gallery.classList.add('gallery');
    gallery.append(strip);
    strip.firstChild.click();
  }
  // What the pictures cost, where the service says so (subscriptions do not).
  const priced = images.filter((image) => Number.isFinite(image.cost));
  if (priced.length) {
    const total = priced.reduce((sum, image) => sum + image.cost, 0);
    showImageCost(row, total);
  }
  row.querySelector('.message-body').after(gallery);
  syncChatScrollPosition();
}

// Animate the finished Markdown once, without reparsing it on each frame.
function revealReply(body) {
  if (!body.isConnected || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const runs = [];
  let count = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.data.trim() || node.parentElement.closest('pre, code, button, svg, math, .katex, [contenteditable]')) continue;
    const words = node.data.match(/\s*\S+\s*/g);
    runs.push({ node, words });
    count += words.length;
    if (runs.length > 200 || count > 5000) {
      body.animate([{ opacity: 0 }, { opacity: 1 }], 200);
      return;
    }
  }
  const stride = Math.max(1, Math.ceil(count / 160));
  let index = 0;
  for (const { node, words } of runs) {
    const run = document.createElement('span');
    node.replaceWith(run);
    for (let i = 0; i < words.length; i += stride) {
      const span = document.createElement('span');
      span.textContent = words.slice(i, i + stride).join('');
      run.append(span);
      const animation = span.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 180, delay: index * Math.min(24, 2300 / count), fill: 'backwards', easing: 'ease-out',
      });
      index += Math.min(stride, words.length - i);
      if (i + stride >= words.length) animation.onfinish = () => run.replaceWith(node);
    }
  }
}

function renderTurnReply(turn) {
  const started = performance.now();
  renderMessage(turn.response.body, turn.reply, { workspaceLinks: true });
  turn.renderCost = performance.now() - started; // the next streamed update waits longer when this one was slow
  if (turn === activeTurn) syncChatScrollPosition();
}

// A player that leaves the screen must not keep sounding.
function stopChatVideo() {
  for (const player of chatLog.querySelectorAll('.chat-video video')) player.pause();
}

const videoMimeOf = (path) => /\.(?:mp4|m4v|mov)$/i.test(path) ? 'video/mp4' : /\.webm$/i.test(path) ? 'video/webm' : null;
const samePath = (path) => String(path).replaceAll('\\', '/').toLowerCase();

// The videos of a reply: the ones the AI attached and the ones its text links to, each once.
function replyVideos(body, attached = []) {
  const videos = new Map(attached.map((video) => [samePath(video.path), video]));
  for (const link of body?.querySelectorAll?.('a[data-workspace-path]') ?? []) {
    const path = link.dataset.workspacePath;
    const mime = videoMimeOf(path);
    if (mime && !videos.has(samePath(path))) videos.set(samePath(path), { path, name: path.split('/').at(-1), mime });
  }
  return [...videos.values()];
}

function showChatVideos(row, videos, owner) {
  const attachments = document.createElement('div');
  attachments.className = 'chat-videos';
  const shown = new Set([...row.querySelectorAll('.chat-video')].map((card) => card.dataset.path));
  for (const { name, path, mime } of videos) {
    if (typeof path !== 'string' || !['video/mp4', 'video/webm'].includes(mime) || shown.has(samePath(path))) continue;
    const card = document.createElement('figure');
    card.className = 'chat-video';
    card.dataset.path = samePath(path);
    const player = document.createElement('video');
    player.controls = true;
    player.preload = 'metadata';
    player.setAttribute('aria-label', name);
    const notice = document.createElement('small');
    notice.className = 'chat-video-notice';
    notice.setAttribute('role', 'status');
    // The name is shown only when there is no picture, to say which video failed.
    const failed = (message) => { player.hidden = true; notice.textContent = name + ': ' + message; };
    player.addEventListener('error', () => failed('Could not play this video.'));
    player.addEventListener('loadedmetadata', () => { if (owner === currentConversation) syncChatScrollPosition(); });
    window.relayViewer.media(path).then((url) => { player.src = url; }, (error) => failed(aiError(error)));
    card.append(player, notice);
    attachments.append(card);
    if (typeof recordArtifact === 'function') recordArtifact({ kind: 'video', name, path, row, target: card }, owner);
  }
  if (attachments.childElementCount) row.querySelector('.message-body').after(attachments);
  if (owner === currentConversation) syncChatScrollPosition();
}

aiService.onChatProgress((id, delta) => {
  const turn = turns.get(id);
  if (!turn?.response) return;
  if (turn.workLabel) {
    turn.workLabel = null;
    updateWorkStatus(turn);
  }
  // A progress message can arrive while a command is still running.
  if (turn.workDots.dataset.phase !== 'writing' && turn.activityCurrent && !hasRunningActivity(turn)) {
    setActivityLine(turn, 'Thinking', false);
  }
  turn.hideCompactingBanner?.();
  turn.hideCompactingBanner = null;
  turn.workDots.dataset.phase = 'writing';
  // A resumed message goes on after the text it already has.
  turn.reply = turn.resumeBase !== undefined && turn.reply === turn.resumeBase ? joinResumed(turn.resumeBase, delta) : turn.reply + delta;
  if (!turn.stopRequested && turn === activeTurn) setChatStatus('');
  if (turn.renderTimer !== undefined) return;
  turn.renderTimer = setTimeout(() => {
    turn.renderTimer = undefined;
    if (turns.get(id) === turn) renderTurnReply(turn);
  }, Math.min(400, Math.max(70, (turn.renderCost ?? 0) * 3))); // a long answer is parsed again each time: keep that to about a quarter of the time
});

// Approvals are a small inline card in the chat, under the activity of the turn that asks, instead of
// a modal window. Details (a command, a diff) are folded away until asked for.
function resolveApproval(allowed, turn = activeTurn) {
  const pending = turn?.approval;
  if (!pending) return;
  const { id, card } = pending;
  turn.approval = null;
  // The request slides back down into the composer once it is answered.
  if (card?.isConnected && turn === activeTurn) renderApprovalDock();
  aiService.approve(id, allowed);
}

function appendDiff(target, diff) {
  function append(text, style) {
    const part = document.createElement('span');
    part.className = style;
    part.textContent = text.replaceAll('\r', '␍');
    target.append(part);
  }
  if (!diff.hunks) {
    append('Before\n', 'diff-location');
    append(`${diff.before}\n`, 'diff-removed');
    append('After\n', 'diff-location');
    append(diff.after, 'diff-added');
    return;
  }
  for (const hunk of diff.hunks) {
    append(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n`, 'diff-location');
    let style = '';
    let lines = [];
    for (const line of hunk.lines) {
      const next = { '+': 'diff-added', '-': 'diff-removed', '\\': 'diff-location' }[line[0]] ?? '';
      if (lines.length && next !== style) {
        append(`${lines.join('\n')}\n`, style);
        lines = [];
      }
      style = next;
      lines.push(line);
    }
    if (lines.length) append(`${lines.join('\n')}\n`, style);
  }
}

function showApprovalCard(turn, action) {
  const card = document.createElement('div');
  card.className = 'approval-inline';
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', 'Approval needed');
  const kind = String(action.title ?? '').replace(/^Approve\s+/i, '').replace(/^./, (letter) => letter.toUpperCase()) || 'Action';
  const detail = typeof action.preview === 'string' ? action.preview.split('\n')[0].trim().slice(0, 140) : '';
  let subject = String(action.subject ?? '');
  try { subject = new URL(subject).host || subject; } catch { /* not a URL: a path or a folder */ }
  const codeMode = action.kind === 'code-mode';
  const summary = [kind, detail].filter(Boolean).join(': ');
  card.dataset.summary = summary;

  const line = document.createElement('div');
  line.className = 'approval-line';
  let icon = document.createElement('i');
  icon.className = codeMode ? 'ph ph-code' : 'ph ph-hand-pointing';
  icon.setAttribute('aria-hidden', 'true');
  // An approval for a model (sharing the desktop) shows that model: its logo and its name as the model picker writes it.
  if (action.actor?.model && typeof modelDisplay === 'function') {
    const shown = modelDisplay(action.actor.model, action.actor.provider);
    if (shown?.label) subject = shown.label;
    if (shown?.logo) {
      icon = document.createElement('img');
      icon.className = 'approval-logo' + (shown.mono ? ' mono model-logo' : '');
      icon.src = shown.logo;
      icon.alt = '';
    }
  }
  const text = document.createElement('span');
  text.className = 'approval-text';
  const strong = document.createElement('b');
  strong.textContent = kind;
  text.append(strong);
  if (detail) text.append(' · ' + detail);
  if (subject) text.append(Object.assign(document.createElement('small'), { textContent: ' ' + subject, className: 'approval-subject' }));
  const buttons = document.createElement('span');
  buttons.className = 'approval-actions';
  const deny = Object.assign(document.createElement('button'), { type: 'button', className: 'approval-deny', textContent: 'Deny' });
  const allow = Object.assign(document.createElement('button'), { type: 'button', className: 'approval-allow', textContent: codeMode ? 'Accept' : 'Allow' });
  // Only the user's own click counts for Code mode (a stopped turn also ends an approval).
  deny.addEventListener('click', () => { if (codeMode && turn.owner) turn.owner.codeDeclined = true; resolveApproval(false, turn); });
  allow.addEventListener('click', () => { if (codeMode) turn.continueInCode = true; resolveApproval(true, turn); });
  buttons.append(deny, allow);
  line.append(icon, text);

  // A command or a diff is shown on request.
  const more = action.diff || (typeof action.preview === 'string' && (action.preview.includes('\n') || action.preview.length > 140));
  if (more) {
    const toggle = Object.assign(document.createElement('button'), { type: 'button', className: 'approval-more', textContent: 'Details' });
    toggle.setAttribute('aria-expanded', 'false');
    const body = document.createElement('pre');
    body.className = 'approval-details';
    body.hidden = true;
    if (action.diff) appendDiff(body, action.diff); else body.textContent = action.preview;
    toggle.addEventListener('click', () => {
      body.hidden = !body.hidden;
      toggle.setAttribute('aria-expanded', String(!body.hidden));
    });
    line.append(toggle);
    line.append(buttons);
    card.append(line, body);
  } else {
    line.append(buttons);
    card.append(line);
  }
  return card;
}

// An approval slides up above the composer, like the questions, for the chat that is open; it waits there for a click.
const approvalDock = document.getElementById('approval-dock');
function renderApprovalDock() {
  if (!approvalDock) return;
  const card = activeTurn?.approval?.card;
  if (!card) {
    approvalDock.hidden = true;
    return;
  }
  if (approvalDock.firstChild !== card) approvalDock.replaceChildren(card);
  approvalDock.hidden = false;
}

aiService.onApproval((turnId, action) => {
  const turn = turns.get(turnId);
  if (!turn || turn.stopRequested) {
    aiService.approve(action.id, false);
    return;
  }
  if (turn.approval) resolveApproval(false, turn);
  turn.approval = { ...action, card: showApprovalCard(turn, action) };
  if (turn === activeTurn) renderApprovalDock();
  if (turn !== activeTurn && turn.owner) window.showToast(`${turn.owner.title}: waiting for your approval`, { key: 'approval-' + turn.id, kind: 'info', duration: 6000 });
});

// Interactive clarifying questions asked by the AI above the composer (1-5 questions, 2-4 choices each, skippable).
const questionDock = document.getElementById('question-dock');

function collectQuestionAnswers(qState) {
  const answers = {};
  qState.questions.forEach((q, idx) => {
    const picked = [...qState.selections[idx]];
    const other = qState.custom[idx].trim();
    if (other) picked.push(other);
    if (picked.length) answers[q.question] = q.multi_select ? picked : picked[0];
  });
  return answers;
}

function resolveQuestion(turn = activeTurn, skipped = false) {
  const pending = turn?.question;
  if (!pending) return;
  turn.question = null;
  pending.card?.remove();
  const answers = skipped ? {} : collectQuestionAnswers(pending);
  const allSkipped = skipped || Object.keys(answers).length === 0;
  renderQuestionDock();
  setActivityLine(turn, 'Thinking…', false);   // the model has the answer now
  aiService.answerQuestion?.(pending.id, allSkipped ? { skipped: true, answers: {} } : { skipped: false, answers });
}

// A secret is asked for in the reply itself, not above the composer. The card sits in the reply's row, so it stays with its
// chat; it is never part of the history.
function showSecretCard(turn) {
  const state = turn.question;
  state.card = document.createElement('div');
  state.card.className = 'secret-card';
  state.card.setAttribute('role', 'group');
  state.card.setAttribute('aria-label', 'GitHub token');
  state.card.append(...window.relaySecretCard(state.secret, {
    onSave: async (value) => {
      await aiService.githubToken({ set: value });
      if (turn.question !== state) return;
      turn.question = null;
      state.card.remove();
      setActivityLine(turn, 'Thinking…', false);
      aiService.answerQuestion?.(state.id, { saved: true });
    },
    onDecline: () => resolveQuestion(turn, true),
  }));
  turn.response.row.append(state.card);
  if (turn === activeTurn) syncChatScrollPosition();
}

function renderQuestionDock() {
  if (!questionDock) return;
  const turn = activeTurn;
  const state = turn?.question;
  if (!state?.questions?.length) {
    questionDock.hidden = true;
    questionDock.replaceChildren();
    return;
  }
  const total = state.questions.length;
  const idx = Math.max(0, Math.min(total - 1, state.index));
  state.index = idx;
  const q = state.questions[idx];
  const sel = state.selections[idx];

  const head = document.createElement('div');
  head.className = 'question-head';
  const title = document.createElement('strong');
  title.className = 'question-title';
  title.textContent = q.question;
  head.append(title);

  if (total > 1) {
    const pager = document.createElement('div');
    pager.className = 'question-pager';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'icon-button';
    prev.disabled = idx === 0;
    prev.title = prev.ariaLabel = 'Previous question';
    prev.innerHTML = '<i class="ph ph-caret-left" aria-hidden="true"></i>';
    prev.addEventListener('click', () => { state.index = Math.max(0, idx - 1); renderQuestionDock(); });
    const count = document.createElement('span');
    count.className = 'question-count';
    count.textContent = `${idx + 1} / ${total}`;
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'icon-button';
    next.disabled = idx >= total - 1;
    next.title = next.ariaLabel = 'Next question';
    next.innerHTML = '<i class="ph ph-caret-right" aria-hidden="true"></i>';
    next.addEventListener('click', () => { state.index = Math.min(total - 1, idx + 1); renderQuestionDock(); });
    pager.append(prev, count, next);
    head.append(pager);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-button question-close';
  closeBtn.title = closeBtn.ariaLabel = 'Dismiss (Esc)';
  closeBtn.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
  closeBtn.addEventListener('click', () => resolveQuestion(turn, true));
  head.append(closeBtn);

  const list = document.createElement('div');
  list.className = 'question-options';
  list.setAttribute('role', q.multi_select ? 'group' : 'radiogroup');
  q.options.forEach((opt, optIdx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'question-option';
    const isSelected = sel.has(opt.label);
    btn.setAttribute('role', q.multi_select ? 'checkbox' : 'radio');
    btn.setAttribute('aria-checked', String(isSelected));
    const num = document.createElement('span');
    num.className = 'question-num';
    num.textContent = String(optIdx + 1);
    const body = document.createElement('span');
    body.className = 'question-opt-text';
    const lbl = document.createElement('span');
    lbl.className = 'question-opt-label';
    lbl.textContent = opt.label;
    body.append(lbl);
    if (opt.description) {
      const desc = document.createElement('small');
      desc.className = 'question-opt-desc';
      desc.textContent = opt.description;
      body.append(desc);
    }
    const check = document.createElement('i');
    check.className = 'ph ph-check question-check';
    check.setAttribute('aria-hidden', 'true');
    btn.append(num, body, check);
    btn.addEventListener('click', () => {
      if (q.multi_select) {
        if (sel.has(opt.label)) sel.delete(opt.label); else sel.add(opt.label);
        renderQuestionDock();
        return;
      }
      sel.clear();
      sel.add(opt.label);
      state.custom[idx] = '';
      if (total === 1) {
        resolveQuestion(turn, false);
      } else if (idx < total - 1) {
        state.index = idx + 1;
        renderQuestionDock();
      } else {
        renderQuestionDock();
      }
    });
    list.append(btn);
  });

  const otherWrap = document.createElement('div');
  otherWrap.className = 'question-other';
  const otherInput = document.createElement('input');
  otherInput.type = 'text';
  otherInput.className = 'question-other-input';
  otherInput.placeholder = 'Or type your own answer…';
  otherInput.value = state.custom[idx];
  otherInput.addEventListener('input', () => {
    state.custom[idx] = otherInput.value;
    if (!q.multi_select && otherInput.value.trim()) {
      sel.clear();
      list.querySelectorAll('.question-option').forEach((el) => el.setAttribute('aria-checked', 'false'));
    }
    updateFooterButtons();
  });
  otherInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); resolveQuestion(turn, true); }
    else if (event.key === 'Enter' && otherInput.value.trim()) {
      event.preventDefault();
      if (idx < total - 1) { state.index = idx + 1; renderQuestionDock(); }
      else resolveQuestion(turn, false);
    }
  });
  otherWrap.append(otherInput);

  const foot = document.createElement('div');
  foot.className = 'question-foot';
  const skipBtn = document.createElement('button');
  skipBtn.type = 'button';
  skipBtn.className = 'question-skip';
  skipBtn.textContent = total > 1 ? 'Skip' : 'Skip';
  skipBtn.addEventListener('click', () => {
    sel.clear();
    state.custom[idx] = '';
    if (total > 1 && idx < total - 1) {
      state.index = idx + 1;
      renderQuestionDock();
    } else if (total > 1 && Object.keys(collectQuestionAnswers(state)).length > 0) {
      resolveQuestion(turn, false);
    } else {
      resolveQuestion(turn, true);
    }
  });
  foot.append(skipBtn);

  if (total > 1) {
    const skipAllBtn = document.createElement('button');
    skipAllBtn.type = 'button';
    skipAllBtn.className = 'question-skip';
    skipAllBtn.textContent = 'Skip all';
    skipAllBtn.addEventListener('click', () => resolveQuestion(turn, true));
    foot.append(skipAllBtn);
  }

  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'action-button primary small question-submit';
  const updateFooterButtons = () => {
    const hasAny = Object.keys(collectQuestionAnswers(state)).length > 0;
    const isLast = idx === total - 1;
    submitBtn.textContent = !isLast && q.multi_select ? 'Next' : 'Submit';
    submitBtn.hidden = total === 1 && !q.multi_select && !state.custom[idx].trim();
    submitBtn.disabled = !hasAny && isLast;
  };
  submitBtn.addEventListener('click', () => {
    if (idx < total - 1 && q.multi_select) { state.index = idx + 1; renderQuestionDock(); }
    else resolveQuestion(turn, false);
  });
  updateFooterButtons();
  foot.append(submitBtn);

  questionDock.replaceChildren(head, list, otherWrap, foot);
  questionDock.hidden = false;
}

document.addEventListener('keydown', (event) => {
  const state = activeTurn?.question;
  if (!state || !questionDock || questionDock.hidden) return;
  const tag = document.activeElement?.tagName;
  if (event.key === 'Escape' && tag !== 'TEXTAREA') {
    event.preventDefault();
    resolveQuestion(activeTurn, true);
    return;
  }
  if (tag === 'INPUT' || tag === 'TEXTAREA' || event.ctrlKey || event.metaKey || event.altKey) return;
  const num = Number(event.key);
  if (num >= 1 && num <= 4) {
    const opts = questionDock.querySelectorAll('.question-option');
    if (opts[num - 1]) { event.preventDefault(); opts[num - 1].click(); }
  }
});

document.addEventListener('relay:conversation', () => renderQuestionDock());

aiService.onQuestion?.((turnId, payload) => {
  const turn = turns.get(turnId);
  if (!turn || turn.stopRequested || !Array.isArray(payload?.questions) || !(payload.questions.length || payload.secret)) {
    aiService.answerQuestion?.(payload?.id, { skipped: true, answers: {} });
    return;
  }
  if (turn.question) resolveQuestion(turn, true);
  turn.question = {
    id: payload.id,
    questions: payload.questions,
    secret: payload.secret,
    index: 0,
    selections: payload.questions.map(() => new Set()),
    custom: payload.questions.map(() => ''),
  };
  if (payload.secret) showSecretCard(turn);
  if (turn === activeTurn) renderQuestionDock();
  else if (turn.owner) window.showToast(`${turn.owner.title}: waiting for your answer`, { key: 'question-' + turn.id, kind: 'info', duration: 6000 });
});

function beginImageProgress(card, verb = 'Creating image') {
  clearInterval(card.timer);
  delete card.dataset.done;
  const label = document.createElement('span');
  label.setAttribute('role', 'status');
  const bar = document.createElement('div');
  bar.className = 'image-progress-bar';
  const fill = document.createElement('i');
  bar.append(fill);
  card.replaceChildren(label, bar);
  const started = performance.now();
  const tick = () => {
    const seconds = (performance.now() - started) / 1000;
    const percent = Math.min(97, Math.round(100 * (1 - Math.exp(-seconds / 11))));
    label.textContent = verb + ' · ' + percent + '%';
    fill.style.width = percent + '%';
  };
  tick();
  card.timer = setInterval(tick, 250);
}

function showImageFailure(card, row, error, retry) {
  card.dataset.done = 'failed';
  const message = document.createElement('span');
  message.textContent = error || 'Image generation failed.';
  card.replaceChildren(message);
  if (!retry) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'action-button';
  button.textContent = 'Retry image';
  button.addEventListener('click', async () => {
    if (activeTurn) return;
    const id = crypto.randomUUID();
    const retryTurn = activeTurn = { id, imageRetry: true };
    updateComposer();
    setChatStatus('');
    beginImageProgress(card);
    try {
      const result = await aiService.retryImage({ ...retry, id, incognito: currentConversation.incognito === true });
      if (result.cancelled) showImageFailure(card, row, error, retry);
      else {
        showGeneratedImages(row, [result.image]);
        recordGeneratedImages(assistantMessagesByRow.get(row), [result.image]);
        saveConversations();
        card.remove();
      }
    } catch (error) {
      showImageFailure(card, row, aiError(error), retry);
    } finally {
      clearInterval(card.timer);
      activeTurn = null;
      stopMessage.disabled = false;
      updateComposer();
      setChatStatus('');
      if (retryTurn.sendNext) void submitPrompt();
    }
  });
  card.append(button);
}

aiService.onTool((id, action) => {
  const turn = turns.get(id);
  if (!turn?.response) return;
  if (action.resetReply) {
    turn.reply = turn.resumeBase ?? '';
    turn.renderCost = 0;
    return;
  }
  if (action.workspaceEdit) {
    const edited = window.relayEditor?.fileEdited(action.workspaceEdit, id);
    if (edited) action = { ...action, label: 'Using Code Editor · ' + action.workspaceEdit.verb + ' ' + edited };
    else if (!action.label) return;
  }
  if (action.steered) { onSteered(turn, action.steered); return; }
  if (action.sharedFile?.path) (turn.sharedFiles ??= new Map()).set(action.sharedFile.path, action.sharedFile);
  if (action.subagent) { window.updateSubagent?.(action.subagent, turn.owner ?? currentConversation); return; }
  if (action.waitingSubagents !== undefined) {
    // In the place of "Thinking…" while the model waits for its helpers.
    showActivity(turn);
    setActivityLine(turn, action.waitingSubagents ? `Waiting for subagents · ${action.waitingSubagents} working` : 'Thinking…', false);
    return;
  }
  if (action.todos) { window.setTasks?.(action.todos, turn.owner ?? currentConversation); return; }
  // A wake-up the agent set (a timer or a wait for a background process): kept for its chat, shown above the composer.
  if (action.wakeup) window.relayWakeups?.add(turn.owner ?? currentConversation, action.wakeup);
  if (action.wakeupCancel) window.relayWakeups?.cancel(action.wakeupCancel);
  if (action.workspaceEdit?.path && turn.owner) {
    window.relayChatChanges.noteFile(turn.owner, action.workspaceEdit.path);
    turn.owner.edited = true;
    turn.wroteFiles = true;
    window.relayChatTools?.setActive(turn.owner, 'editor', { key: 'editor', kind: 'editor', name: 'Code Editor' });
  }
  if (turn.owner && window.relayChatTools) {
    const lbl = String(action.label ?? '');
    if (action.officeDoc) {
      const d = action.officeDoc;
      const docKind = d.kind || 'doc';
      const docKey = 'office:' + docKind;
      window.relayChatTools.setActive(turn.owner, docKey, { key: docKey, kind: 'office', docKind, docId: d.id, path: d.path, name: d.title || d.name || 'Document' });
    } else if (action.design3d) {
      const g = action.design3d;
      window.relayChatTools.setActive(turn.owner, 'design3d', { key: 'design3d', kind: 'design3d', designId: g.id, name: g.title || '3D Design' });
    } else if (/^Using Browser\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'browser', { key: 'browser', kind: 'browser', name: 'Browser' });
    } else if (/^Using Whiteboard\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'whiteboard', { key: 'whiteboard', kind: 'whiteboard', name: 'Whiteboard' });
    } else if (/^Using Spreadsheet\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'office:sheet');
    } else if (/^Using Document\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'office:doc');
    } else if (/^Using Presentation\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'office:slide');
    } else if (/^Using 3D Design\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'design3d');
    } else if (/^Using VM\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'vm', { key: 'vm', kind: 'vm', name: 'Virtual Machine' });
    } else if (/^Using Code Editor\b/i.test(lbl)) {
      window.relayChatTools.setActive(turn.owner, 'editor', { key: 'editor', kind: 'editor', name: 'Code Editor' });
    }
  }
  if (action.widget && window.relayWidgets) {
    (turn.widgets ??= []).push(window.relayWidgets.stored(action.widget));
    window.relayWidgets.attach(turn.response.row, action.widget);
    if (turn.response.row.isConnected) syncChatScrollPosition();
    return;
  }
  // Every step is also kept for the Trajectory view.
  let recordedStep = null;
  if (action.label || action.command || action.connector?.status === 'Running') {
    const label = action.label ?? (action.connector ? 'Using ' + action.connector.name + ' · ' + (action.connector.toolTitle ?? action.connector.tool) : '');
    recordedStep = { at: Date.now(), label, ...(action.url && { url: action.url }),
      ...(action.generatedImageId && { generatedImageId: action.generatedImageId }),
      ...(action.imagePrompt && { prompt: String(action.imagePrompt).slice(0, 4000) }),
      ...(action.command && { command: String(action.command.text ?? '').slice(0, 400), output: String(action.command.output ?? '').slice(0, 1500), exit: action.command.exit }),
      ...(action.connector && { connector: {
        name: action.connector.name,
        tool: action.connector.tool,
        toolTitle: action.connector.toolTitle,
        status: action.connector.status,
        ...(action.connector.input && { input: String(action.connector.input).slice(0, 1000) }),
        ...(action.connector.output && { output: String(action.connector.output).slice(0, 2500) }),
      } }),
      ...(action.sources?.length && { sources: action.sources.slice(0, 6).map((source) => source?.url).filter(Boolean) }) };
    (turn.steps ??= []).push(recordedStep);
    if (action.connector?.id) (turn.connectorSteps ??= new Map()).set(action.connector.id, recordedStep);
  }
  const visible = turn === activeTurn;
  if (action.visual) {
    try { window.relayVisuals.attach(turn.response.row, action.visual); (turn.visuals ??= []).push(action.visual); turn.effects++; if (visible) syncChatScrollPosition(); }
    catch { action.label = 'Could not draw that'; }
  }
  if (action.screenshot?.data && ['image/jpeg', 'image/png'].includes(action.screenshot.mime)) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = action.label;
    const strip = document.createElement('div');
    strip.className = 'activity-screenshot';
    const picture = document.createElement('img');
    picture.alt = 'Browser screenshot';
    picture.src = `data:${action.screenshot.mime};base64,${action.screenshot.data}`;
    makeImageInspectable(picture, 'browser-screenshot');
    strip.append(picture);
    details.append(summary, strip);
    showActivity(turn).append(details);
    setActivityLine(turn, action.label);
    turn.effects++;
    if (visible) syncChatScrollPosition();
    return;
  }
  if (action.memoryNote) {
    // Only offered when automatic memory is on or the user asked in words, so an explicit request is saved either way.
    if (!settingsControls['use-memory'].checked || (action.project && action.project !== currentProject())) return;
    const before = savedNotes.length;
    const error = remember(action.memoryNote, action.project ? 'project' : 'global');
    if (error) action.label = error;
    else if (savedNotes.length > before) showToast('Saved to memory: ' + action.memoryNote.slice(0, 120), { kind: 'info', key: 'memory-saved' });
  }
  if (action.memoryForget) {
    if (!settingsControls['use-memory'].checked || (action.project && action.project !== currentProject())) return;
    const removed = forgetMemory(action.memoryForget, action.project ? currentProject() : undefined);
    action.label = removed ? 'Forgot ' + (removed === 1 ? 'a memory' : removed + ' memories') : 'Nothing matching in memory';
    if (removed) showToast(action.label, { kind: 'info', key: 'memory-saved' });
  }
  const activity = showActivity(turn);
  if (action.compacting) {
    turn.workLabel = 'Compacting';
    turn.workDots.dataset.phase = 'thinking';
    updateWorkStatus(turn);
    setActivityLine(turn, 'Compacting…', false);
    if (!turn.hideCompactingBanner) turn.hideCompactingBanner = showCompactingBanner({ owner: turn.owner });
    return;
  }
  turn.workLabel = null;
  turn.hideCompactingBanner?.();
  turn.hideCompactingBanner = null;
  const reasoning = action.thinking || action.thinkingText;
  const alreadyWriting = reasoning && turn.workDots.dataset.phase === 'writing';
  if (!alreadyWriting) turn.workDots.dataset.phase = reasoning ? 'thinking' : 'tools';
  if (reasoning) {
    const block = thinkingBlock(turn, action.title);
    // Also when it thinks again after a tool or a question: the line must not keep the older action.
    if (!alreadyWriting && turn.activityCurrent.textContent !== 'Thinking' && !hasRunningActivity(turn)) setActivityLine(turn, 'Thinking', false);
    if (action.thinkingText) {
      const text = block.querySelector('.thinking-text');
      const prevTop = text.scrollTop;
      const shouldFollow = text.dataset.follow !== '0' && (text.scrollHeight - prevTop - text.clientHeight <= 24);
      const isPlaceholder = text.dataset.placeholder === 'true' || (text._raw === undefined && text.textContent.trim() === 'This model did not share its reasoning.');
      if (isPlaceholder) {
        text.textContent = '';
        text._raw = '';
        delete text.dataset.placeholder;
      }
      const current = text._raw ?? (text._raw = text.textContent);
      const THINKING_CAP = 40000;
      let delta = action.thinkingText;
      let replaced = false;
      if (!current) {
        const cleaned = delta.replace(/^\s*\[Activity\][ \t]*/i, '');
        text._raw = cleaned.length > THINKING_CAP ? cleaned.slice(-THINKING_CAP) : cleaned;
        text.textContent = text._raw;
        replaced = true;
      } else if (current.length + delta.length <= THINKING_CAP) {
        text._raw = current + delta;
        if (delta) text.append(document.createTextNode(delta));
      } else {
        const combined = current + delta;
        text._raw = combined.slice(-THINKING_CAP);
        text.textContent = text._raw;
        replaced = true;
      }
      block.dataset.hasText = text._raw.trim() ? 'true' : 'false';
      if (visible && block.open && shouldFollow) {
        text.scrollTop = text.scrollHeight;
      } else if (visible && block.open && replaced) {
        text.scrollTop = prevTop;
      }
    }
    return;
  }
  if (action.searching || action.searchFinished || action.query) {
    // The search line is a step row like the others: globe icon, "Web" tag, then what is happening.
    const status = turn.searchStatus ?? document.createElement('div');
    status.setAttribute('role', 'status');
    const searchLabel = action.searching && action.searchQuery ? `${action.label} ${action.searchQuery}` : action.label;
    const searchRow = stepRow(/^Using /.test(searchLabel) ? searchLabel : 'Using Web · ' + searchLabel);
    status.className = searchRow.className;
    status.replaceChildren(...searchRow.childNodes);
    setActivityLine(turn, action.label, !turn.searchStatus);
    turn.activityState.className = 'ph ph-globe-simple activity-state';
    turn.searchSummary = action.searching ? 'Web search interrupted' : action.label;
    if (!turn.searchStatus) activity.append(status);
    turn.searchStatus = action.searching ? status : null;
    if (action.searching) turn.effects++;
    if (!action.sources?.length) {
      if (visible) syncChatScrollPosition();
      return;
    }
  } else if (action.imageProgress) {
    const { id, generator, editing, liveLabel } = action.imageProgress;
    // Native Codex reports the completed step separately. Only update the live line here.
    if (liveLabel) setActivityLine(turn, liveLabel, false);
    const existing = [...turn.response.row.querySelectorAll('.image-progress[data-done="failed"]')]
      .find(card => generator && card.dataset.generator === generator);
    const card = existing || document.createElement('div');
    card.className = 'image-progress';
    card.dataset.imageId = id;
    card.dataset.generator = generator || '';
    if (!existing) turn.activity.after(card);
    beginImageProgress(card, editing ? 'Editing image' : 'Creating image');
    turn.effects++;
    return;
  } else if (action.imageDone) {
    const { id, failed, error, retry, image } = action.imageDone;
    const row = turn.response.row;
    const card = row.querySelector('.image-progress[data-image-id="' + CSS.escape(id) + '"]');
    if (card) {
      clearInterval(card.timer);
      if (failed) showImageFailure(card, row, error, retry);
      else card.remove();
    }
    if (!failed && image?.data && ['image/png', 'image/jpeg', 'image/webp'].includes(image.mime)) {
      turn.generatedImageCount = (turn.generatedImageCount ?? 0) + 1;
      const imageIndex = turn.generatedImageCount - 1;
      turn.lastGeneratedImageIndex = imageIndex;
      const stepRecord = (turn.steps ?? []).find((step) => step.generatedImageId === id);
      const finalPrompt = String(action.imageDone.revisedPrompt ?? '').trim();
      if (stepRecord) {
        stepRecord.imageIndex = imageIndex;
        if (finalPrompt) stepRecord.prompt = finalPrompt.slice(0, 4000);
      }
      const pendingRow = [...activity.querySelectorAll('.step-row[data-generated-image-id]')].find((node) => node.dataset.generatedImageId === id);
      let imageRow = null;
      if (pendingRow) {
        imageRow = imageStepRow(pendingRow.dataset.label || 'Using Image · Generated Image', image);
        imageRow.dataset.generatedImageId = id;
        pendingRow.replaceWith(imageRow);
      }
      // Keep the image prompt right above its image step, updating it if the provider revised it.
      if (finalPrompt) {
        const existingPrompt = [...activity.querySelectorAll('.image-prompt[data-generated-image-id]')].find((node) => node.dataset.generatedImageId === id);
        if (existingPrompt) {
          const body = existingPrompt.querySelector('p');
          if (body) body.textContent = finalPrompt;
        } else {
          const promptEl = promptRow(finalPrompt);
          promptEl.dataset.generatedImageId = id;
          if (imageRow) imageRow.before(promptEl);
          else activity.append(promptEl);
        }
      }
    }
    return;
  } else if (action.connector) {
    const { id, name, tool, toolTitle, status, input, output } = action.connector;
    (window.connectorNames ??= new Set()).add(name);
    const cards = turn.connectorCards ??= new Map();
    let card = cards.get(id);
    const firstEvent = !card;
    if (!card) {
      card = connectorCallRow({ name, tool, toolTitle, status, input, output });
      activity.append(card);
      cards.set(id, card);
      tuckStep(card);
    } else {
      updateConnectorCall(card, { status, input, output });
    }
    const savedStep = turn.connectorSteps?.get(id);
    if (savedStep) {
      savedStep.connector = {
        ...(savedStep.connector ?? { name, tool, toolTitle }),
        status,
        ...(input ? { input: String(input).slice(0, 1000) } : {}),
        ...(output ? { output: String(output).slice(0, 2500) } : {}),
      };
    }
    setActivityLine(turn, 'Using ' + name + ' · ' + (toolTitle ?? tool) + (status === 'Failed' ? ' (failed)' : ''), firstEvent);
  } else if (action.runningCommand) {
    let card = turn.runningCommandCard;
    if (!card) {
      card = document.createElement('div');
      card.className = 'command-running';
      const termIcon = document.createElement('i');
      termIcon.className = 'ph ph-terminal-window command-icon';
      termIcon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'command-running-label';
      label.textContent = 'Running command';
      const code = document.createElement('code');
      card.append(termIcon, label, code);
      activity.append(card);
      turn.runningCommandCard = card;
    }
    const command = action.runningCommand.text;
    card.querySelector('code').textContent = command;
    setActivityLine(turn, action.label ?? (command.startsWith('[VM] ') ? 'Using VM · Running Command' : 'Using Shell · Running Command'));
    turn.effects++;
    if (visible) syncChatScrollPosition();
    return;
  } else if (action.command) {
    if (turn.runningCommandCard) {
      turn.runningCommandCard.remove();
      turn.runningCommandCard = null;
    }
    const output = commandOutputRow(action.command);
    activity.append(output);
    tuckStep(output);
    const tool = action.command.text.startsWith('[VM] ') ? 'VM' : 'Shell';
    const status = action.command.exit == null || action.command.exit === 0 ? 'Ran Command' : 'Command Failed';
    setActivityLine(turn, action.label ?? `Using ${tool} · ${status}`);
  } else if (action.displayed && ['image/png', 'image/jpeg', 'image/webp'].includes(action.displayed.mime)) {
    // "Displayed <file>" unfolds (same › as the command rows) to show which picture it was.
    const details = document.createElement('details');
    details.className = 'command-output displayed-image';
    const summary = document.createElement('summary');
    const icon = document.createElement('i');
    icon.className = 'ph ph-image command-icon';
    icon.setAttribute('aria-hidden', 'true');
    const verb = document.createElement('strong');
    verb.textContent = 'Displayed';
    const name = document.createElement('code');
    name.textContent = action.displayed.name || 'image';
    summary.append(icon, verb, name);
    const strip = document.createElement('div');
    strip.className = 'activity-screenshot';
    const picture = document.createElement('img');
    picture.alt = action.displayed.name || 'Displayed image';
    picture.src = `data:${action.displayed.mime};base64,${action.displayed.data}`;
    makeImageInspectable(picture, 'displayed-image');
    strip.append(picture);
    details.append(summary, strip);
    activity.append(details);
    setActivityLine(turn, action.label);
  } else if (action.generatedImage?.data && ['image/png', 'image/jpeg', 'image/webp'].includes(action.generatedImage.mime)) {
    const text = String(action.label ?? '');
    if (recordedStep && Number.isInteger(turn.lastGeneratedImageIndex)) recordedStep.imageIndex = turn.lastGeneratedImageIndex;
    activity.append(imageStepRow(text, action.generatedImage));
    setActivityLine(turn, action.label);
  } else {
    const text = String(action.label ?? '');
    // A progress event without a label is not a step: it would only add an empty row with a lone dot.
    if (!text.trim() && !action.command && !action.url) return;
    const end = activity.lastElementChild;
    const group = end?.classList.contains('step-group') ? end : null;
    const last = group ? group.querySelector('.step-group-list').lastElementChild : end;
    // Identical steps in a row (eight edits of the same file) become one row with a counter.
    if (!action.generatedImageId && last?.classList.contains('step-row') && last.dataset.label === text) {
      const count = Number(last.dataset.count || 1) + 1;
      last.dataset.count = String(count);
      let badge = last.querySelector('.step-count');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'step-count';
        last.append(badge);
      }
      badge.textContent = '×' + count;
      addStepDelta(last, action.delta);
      if (group) updateStepGroup(group);
    } else {
      if (action.generatedImageId && action.imagePrompt) {
        const promptEl = promptRow(String(action.imagePrompt));
        promptEl.dataset.generatedImageId = action.generatedImageId;
        activity.append(promptEl);
      }
      const row = stepRow(text, action.url);
      if (action.generatedImageId) row.dataset.generatedImageId = action.generatedImageId;
      activity.append(row);
      addStepDelta(row, action.delta);
      const MAX_LIVE_STEPS = 120;
      if (activity.children.length > MAX_LIVE_STEPS + 10) {
        let note = activity.querySelector(':scope > .steps-pruned-note');
        let pruned = Number(note?.dataset.count || 0);
        for (const child of [...activity.children]) {
          if (activity.children.length <= MAX_LIVE_STEPS) break;
          if (child === note || child.classList.contains('thinking-block') || child.dataset?.generatedImageId) continue;
          child.remove();
          pruned++;
        }
        if (pruned > 0) {
          if (!note) {
            note = document.createElement('div');
            note.className = 'steps-pruned-note';
            const thinking = activity.querySelector(':scope > .thinking-block');
            if (thinking) thinking.after(note);
            else activity.prepend(note);
          }
          note.dataset.count = String(pruned);
          note.textContent = `… ${pruned} earlier steps hidden`;
        }
      }
      tuckStep(row);
    }
    setActivityLine(turn, action.label);
  }
  turn.effects++;
  // A file was written, or a command ran (it may have written files): update "N files changed +x −y" right away.
  // Step labels read "Using <Tool> · <what happened>"; what happened is what the checks below look at.
  const stepText = String(action.label ?? '').replace(/^Using [^·]+ · /, '');
  if ((action.command && !String(action.command.text ?? '').startsWith('[VM]')) || (/^Using (?:Workspace|Code Editor) · /.test(action.label ?? '') || !/^Using /.test(action.label ?? '')) && /^(Created|Updated|Edited|Wrote|Deleted|Removed|Moved|Renamed|Patched)\b/i.test(stepText)) {
    // Only a chat whose agent wrote files or ran commands shows the changes pill.
    const written = /^(?:Created|Updated|Edited|Wrote|Deleted|Removed|Patched) (?!folder )(.+)$/i.exec(stepText);
    if (turn.owner) {
      turn.owner.edited = true;
      if (written) window.relayChatChanges.noteFile(turn.owner, written[1]);
    }
    turn.wroteFiles = true;
    // A command does not say what it wrote: with no other chat at work, whatever changed is this chat's.
    window.noteChatChanges?.(turn);
  }
  if (typeof recordArtifact === 'function') {
    const row = turn.response.row;
    const change = /^(Created|Updated|Edited|Wrote|Deleted) (.+)$/.exec(stepText);
    // A 3D model is its own kind of result (its step reads like a file change otherwise).
    if (action.design3d?.id) {
      (turn.designs ??= new Map()).set(action.design3d.id, action.design3d);
      recordArtifact({ kind: 'design3d', path: action.design3d.id, designId: action.design3d.id, name: action.design3d.title || '3D model', row });
    } else if (change && !/^(?:folder) /.test(change[2]) && !/^Using 3D Design /.test(action.label ?? '')) recordArtifact({ kind: 'file', path: change[2], name: `${change[2].split(/[\\/]/).at(-1)} · ${change[1].toLowerCase()}`, row });
    if (action.url) recordArtifact({ kind: 'page', url: action.url, title: action.title || action.url, row });
    for (const source of action.sources ?? []) if (source?.url) recordArtifact({ kind: 'source', url: source.url, title: source.title || source.url, row });
  }
  if (action.officeDoc?.id) {
    turn.officeDocs ??= new Map();
    const prev = turn.officeDocs.get(action.officeDoc.id) ?? {};
    turn.officeDocs.set(action.officeDoc.id, { ...prev, ...action.officeDoc });
    if (turn.response?.row) window.renderOfficeCards?.(turn.response.row, [...turn.officeDocs.values()]);
  }
  if (action.sources?.length) {
    const sources = document.createElement('ol');
    sources.className = 'search-results tool-sources';
    sources.setAttribute('aria-label', 'Sources');
    renderSearchResults(sources, action.sources, false);
    activity.append(sources);
  }
  if (visible) syncChatScrollPosition();
});

// The files the agent chose to hand over (share_file) show up as cards under its reply; a click opens them in the file
// viewer. Files it only edited are not listed here.
const cardDocPattern = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv|tsv)$/i;
function documentFilesFromBody(body, existing = []) {
  const seen = new Map();
  for (const file of existing ?? []) if (file?.path) seen.set(file.path.toLowerCase(), file);
  for (const link of body?.querySelectorAll?.('a[href]') ?? []) {
    const raw = (link.getAttribute('href') || '').trim();
    if (!raw || /^(?:https?:|mailto:|tel:|data:|javascript:|#)/i.test(raw)) continue;
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch { /* keep raw */ }
    if (!cardDocPattern.test(decoded)) continue;
    const clean = decoded.replace(/^file:\/\/\/?/i, '');
    if (!seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), { path: clean });
  }
  return [...seen.values()].slice(0, 12);
}
function attachTurnFiles(turn, response) {
  if (typeof window.renderFileCards !== 'function') return;
  const files = documentFilesFromBody(turn.response?.body, turn.sharedFiles ? [...turn.sharedFiles.values()] : []);
  if (!files.length) return;
  response.files = files;
  if (turn.response?.row?.isConnected) window.renderFileCards(turn.response.row, response.files);
  saveConversations();
}

// A message written while the AI works. It is handed to the running agent at once; the agent takes it in at its next
// step (after the tool that is running, like a message typed into Claude Code or Codex) and the bubble then becomes a
// normal message. Until then it shows "Send now", which stops the current step and sends it right away. If the backend
// cannot take it in, or the answer ends first, it is sent as the next message.
// Used by the quiz results: sends a message as if the user had typed it.
// `hidden` is for the model only: the bubble shows `text`, the model gets `text` plus `hidden` (kept with the message).
let hiddenForNext = '';
let silentNext = false;
window.relayChatSend = (text, hidden = '', { silent = false } = {}) => {
  if (!selectedModel) { setChatStatus('Choose a model first.'); return false; }
  if (activeTurn) { setChatStatus('Wait for the answer to finish first.'); return false; }
  hiddenForNext = String(hidden ?? '');
  silentNext = silent;
  const draft = promptField.value;
  promptField.value = text;
  promptField.dispatchEvent(new Event('input', { bubbles: true }));
  void submitPrompt();
  // What the user had typed meanwhile (a draft) is put back.
  if (draft.trim() && !promptField.value.trim()) promptField.value = draft;
  return true;
};

// The same for a chat that is not on screen (a scheduled task of a background chat). The chat is opened just long enough
// for its message and reply to appear, all within one frame, and what the user was looking at and typing comes back.
window.relaySendTo = async (conversation, text, hidden = '', options = {}) => {
  if (conversation === currentConversation) return window.relayChatSend(text, hidden, options);
  if (conversation.turn || (activeTurn && (!activeTurn.response || activeTurn.imageRetry || activeTurn.imageFlow))) return false;
  const previous = currentConversation;
  const view = { top: chatLog.scrollTop, follow: followChatBottom, focused: document.activeElement, start: promptField.selectionStart, end: promptField.selectionEnd };
  selectConversation(conversation, { quiet: true });
  if (currentConversation !== conversation) return false;
  let sent = false;
  try {
    sent = window.relayChatSend(text, hidden, options);
    const turn = conversation.turn;
    // The reply is on the page after a few steps that need no drawing; only then can the chat be left again.
    for (let step = 0; sent && turn && conversation.turn === turn && !turn.response && step < 1000; step++) await null;
    while (sent && turn && conversation.turn === turn && !turn.response) await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    selectConversation(previous, { quiet: true });
    chatLog.scrollTop = view.top;
    followChatBottom = view.follow;
    view.focused?.focus?.();
    if (view.focused === promptField) promptField.setSelectionRange(view.start, view.end);
  }
  return sent;
};

async function queueMessage() {
  const turn = activeTurn;
  if (!turn) return;
  const files = [...attachedFiles];
  const typed = promptField.value.trim();
  const text = typed || files.map((file) => file.name).join(', ');
  if (!text) return;
  const item = { token: crypto.randomUUID(), text, typed, files, replyTo: replyTarget, handed: false, delivered: false, row: null, message: null };
  item.spoken = window.relaySpoken?.take(typed) ?? [];
  (turn.queue ??= []).push(item);
  if (turn.owner) { turn.owner.updatedAt = Date.now(); renderConversations(); }
  promptField.value = '';
  setReplyTarget();
  clearAttachments();
  renderQueued(turn, item);
  if (item.spoken.length) window.relaySpoken.decorate(item.row?.querySelector('.message-body'), item.spoken);
  updateComposer();
  promptField.focus();
  try {
    const message = await buildMessage(text, files);
    message.promptText = typed;
    if (item.spoken.length) message.spoken = item.spoken;
    item.message = message;
    if (activeTurn === turn && !item.delivered && !turn.imageRetry && !turn.imageFlow) {
      const taken = await aiService.steer(turn.id, { token: item.token, content: window.relaySpoken?.mark(message.content, message.spoken) ?? message.content, images: message.images ?? [] });
      item.handed = Boolean(taken);
      item.final = taken === 'final';
      if (item.handed && !item.delivered) renderQueuedActions(turn, item);
    }
  } catch (error) {
    // Not something the AI can take (for example an unsupported file): it goes back into the text field.
    withdrawQueued(turn, item, true);
    setChatStatus(error?.message ?? 'That message could not be queued.');
  }
}
async function withdrawQueued(turn, item, restore) {
  if (item.delivered) return;
  const handed = Boolean(item.handed);
  let cancelled = !handed;
  if (handed && typeof aiService.unsteer === 'function') {
    try { cancelled = Boolean(await aiService.unsteer(turn.id, item.token)); } catch { cancelled = false; }
  }
  if (item.delivered) return;
  item.row?.remove();
  window.relaySpoken?.restore(item.spoken);
  const at = turn.owner?.rows?.indexOf(item.row) ?? -1;
  if (at >= 0) turn.owner.rows.splice(at, 1);
  turn.queue = (turn.queue ?? []).filter((entry) => entry !== item);
  if (restore) {
    promptField.value = promptField.value.trim() ? (promptField.value.trim() + '\n' + item.typed).trim() : item.typed;
    for (const file of item.files) addAttachment(file);
    promptField.focus();
  }
  if (handed && !cancelled) {
    window.showToast?.('The running agent already received this message, so it may still take it into account.', { key: 'unsteer-' + item.token, kind: 'info', duration: 4000 });
  }
  updateComposer();
}
function renderQueued(turn, item) {
  // A message sent while the agent is still working: the chat goes down to it, also when the view was scrolled up before.
  const view = appendMessage('user', item.typed, item.files);
  const row = view.row ?? view;
  row.classList.add('queued');
  item.row = row;
  renderQueuedActions(turn, item);
  scrollChatToLatest();
}
// The small actions under the bubble, made here (before the page decorates the message): Send now, Copy, Edit and Cancel.
function renderQueuedActions(turn, item) {
  item.row.querySelector(':scope > .message-actions')?.remove();
  const bar = document.createElement('div');
  bar.className = 'message-actions queued-actions';
  const now = document.createElement('button');
  now.type = 'button';
  now.className = 'queued-send';
  now.textContent = 'Send now';
  now.addEventListener('click', () => {
    if (!activeTurn || activeTurn !== turn) return;
    const imagesRunning = Boolean(turn.imageFlow || turn.imageRetry || turn.response?.row?.querySelector('.image-progress:not([data-done])'));
    if (imagesRunning) {
      window.showToast?.('Images are still generating — your message will be sent as soon as they finish.', { key: 'images-running', kind: 'info', duration: 4000 });
      return;
    }
    turn.sendNext = true;
    turn.sendNowItem = item;
    stopActiveTurn();
    updateComposer();
  });
  bar.append(now, actionButton('ph-copy', 'Copy', (button) => copyText(item.text, button)));
  // A message the agent already has cannot be changed or cancelled, so those are not offered.
  if (!item.final) {
    bar.append(
      actionButton('ph-pencil-simple', 'Edit', () => { void withdrawQueued(turn, item, true); }),
      actionButton('ph-x', 'Cancel queued message', () => { void withdrawQueued(turn, item, false); }),
    );
  }
  item.row.append(bar);
}
// Move a row next to a target, both in its live DOM container (the active chat or a side grid column) and in a detached `owner.rows` array.
function placeRow(owner, row, target, position) {
  if (!row || !target || row === target) return;
  if (target.parentNode) {
    if (position === 'before') target.before(row);
    else target.after(row);
  }
  const rows = owner?.rows;
  if (Array.isArray(rows)) {
    const targetAt = rows.indexOf(target);
    if (targetAt >= 0) {
      const oldAt = rows.indexOf(row);
      if (oldAt >= 0) rows.splice(oldAt, 1);
      const insertAt = rows.indexOf(target) + (position === 'before' ? 0 : 1);
      rows.splice(insertAt, 0, row);
    }
  }
}
// The agent took the message in: it is a normal message now, and part of the conversation history.
function onSteered(turn, token) {
  const item = (turn.queue ?? []).find((entry) => entry.token === token);
  if (!item || item.delivered) return;
  // Taken in: the bubble moves up under the previous message (after the ones taken in before it), not staying below the answer.
  const owner = turn.owner;
  const inContainer = (node) => Boolean(node && (node.parentNode || owner?.rows?.includes(node)));
  const earlier = (turn.queue ?? []).filter((entry) => entry.delivered && entry.row !== item.row && inContainer(entry.row)).at(-1);
  // (A resumed message has no user bubble of its own: it goes right before its reply.)
  const userRow = turn.user?.row ?? turn.user ?? null;
  const anchor = earlier?.row ?? (inContainer(userRow) ? userRow : null);
  item.delivered = true;
  if (item.row) {
    if (anchor) placeRow(owner, item.row, anchor, 'after');
    else if (turn.response?.row) placeRow(owner, item.row, turn.response.row, 'before');
  }
  item.row?.classList.remove('queued');
  item.row?.querySelector(':scope > .message-actions')?.remove();
  if (typeof syncChatScrollPosition === 'function' && turn === activeTurn) syncChatScrollPosition();
}
// The answer is over: whatever the agent did not take in is sent now (unless the user pressed Stop, then it goes back
// into the text field).
function deliverQueued(turn) {
  const waiting = (turn.queue ?? []).filter((item) => !item.delivered || item === turn.sendNowItem);
  for (const item of waiting) item.row?.remove();
  turn.queue = [];
  turn.sendNowItem = null;
  if (!waiting.length) {
    if (turn.sendNext && (promptField.value.trim() || attachedFiles.size)) void submitPrompt({ noResume: true });
    return;
  }
  const text = waiting.map((item) => item.typed).filter(Boolean).join('\n');
  const hold = (turn.stopRequested && !turn.sendNext) || promptField.value.trim();
  promptField.value = hold && promptField.value.trim() ? promptField.value.trim() + '\n' + text : text;
  for (const item of waiting) for (const file of item.files) addAttachment(file);
  for (const item of waiting) window.relaySpoken?.restore(item.spoken);
  const replyTo = waiting.find((item) => item.replyTo)?.replyTo;
  if (replyTo && !replyTarget) setReplyTarget(replyTo);
  updateComposer();
  if (!hold) void submitPrompt({ noResume: true });
}

// Something for a chat that may not be on screen: its rows stay with that chat and nothing moves on the computer.
function offScreen(owner, scope, make) {
  const wasHidden = chatLog.hidden;
  const made = make();
  const row = made?.row ?? made;
  if (!row || owner === currentConversation) return made;
  row.remove();
  chatLog.hidden = wasHidden;
  row.dataset.mode = scope;
  (owner.rows ?? (owner.unplaced ??= [])).push(row);
  return made;
}
function dropRows(owner, rows) {
  for (const row of rows) row?.remove();
  if (owner.rows) owner.rows = owner.rows.filter((row) => !rows.includes(row));
  if (owner.unplaced) owner.unplaced = owner.unplaced.filter((row) => !rows.includes(row));
}
// A message from the phone to a chat that is still answering and is not on screen: it waits like a queued message.
async function queueRemote(turn, { text, files }) {
  const owner = turn.owner;
  const item = { token: crypto.randomUUID(), text: text || files.map((file) => file.name).join(', '), typed: text, files, replyTo: null, handed: false, delivered: false, remote: true, row: null, message: null };
  item.spoken = window.relaySpoken?.take(text) ?? [];
  (turn.queue ??= []).push(item);
  item.row = offScreen(owner, turn.mode === 'chat' ? 'chat' : 'code', () => appendMessage('user', text, files, [], { fromMobile: true, spoken: item.spoken }, owner)).row;
  item.row.classList.add('queued');
  renderQueuedActions(turn, item);
  owner.updatedAt = Date.now();
  renderConversations();
  try {
    const message = await buildMessage(item.text, files);
    message.promptText = text;
    message.fromMobile = true;
    if (item.spoken.length) message.spoken = item.spoken;
    item.message = message;
    if (turns.get(turn.id) === turn && !item.delivered && !turn.imageRetry && !turn.imageFlow) {
      const taken = await aiService.steer(turn.id, { token: item.token, content: window.relaySpoken?.mark(message.content, message.spoken) ?? message.content, images: message.images ?? [] });
      item.handed = Boolean(taken);
      item.final = taken === 'final';
    }
  } catch (error) {
    turn.queue = turn.queue.filter((entry) => entry !== item);
    dropRows(owner, [item.row]);
    window.relayMobileNotice?.(error?.message ?? 'Nie udało się dodać wiadomości.');
  }
}

// Notes for the model that ride along (hidden) with the user's next message, e.g. a finished quiz. One per key,
// so solving the same quiz again replaces its earlier result.
const pendingNotes = new Map();
window.relayChatNote = (key, text) => { if (text) pendingNotes.set(key, String(text)); else pendingNotes.delete(key); };

// `options.resume` (from resumeInterrupted): an interrupted assistant message that carries on in place, instead of a new message being sent.
// `options.remote` (from the phone): { conversation, text, files, model, provider, mode, codeMode, reply } for a chat that is not on screen.
// Nothing of the computer's view (message box, open chat, model picker) is read or changed for it.
async function submitPrompt(options) {
  const resume = options?.resume ?? null;
  const remote = options?.remote ?? null;
  // Nothing typed after an interrupted run: Send / Enter carries on instead.
  if (!resume && !remote && !options?.noResume && !promptField.value.trim() && attachedFiles.size === 0 && !activeTurn && typeof resumeInterrupted === 'function' && resumeInterrupted()) return;
  const typedOn = !resume && !remote;   // a message from the computer's own message box
  const notes = typedOn ? [...pendingNotes.values()] : [];
  const hiddenContext = [typedOn ? hiddenForNext : remote?.hidden, ...notes].filter(Boolean).join('\n\n');   // taken at once, so it can never end up on a later message
  if (typedOn) hiddenForNext = '';
  if (!activeTurn && typedOn) pendingNotes.clear();
  const silent = typedOn ? silentNext : false;
  if (typedOn) silentNext = false;
  if (!remote) window.setChatTab?.('chat');
  if (typedOn) {
    window.clearDoneTasks?.();
    window.clearFinishedAgents?.();
  }
  const model = remote ? remote.model : selectedModel;
  const provider = remote ? remote.provider : selectedProvider;
  // A message may be only files: the names then stand as its text.
  const typedText = resume ? '' : String(remote ? remote.text : promptField.value).trim();
  // A message may be only files: their names then stand as the text for the model, but are not shown in the bubble.
  // A resumed run has no text of its own: the request it answers stands in for it (for the settings of the run).
  const resumedRequest = resume ? currentHistory().findLast((message) => message.role === 'user') : null;
  const text = resume ? String(resumedRequest?.promptText ?? resumedRequest?.content ?? '') : typedText || [...(remote?.files ?? attachedFiles)].map((file) => file.name).join(', ');
  if ((!text && !resume) || !model) return;
  if (remote?.conversation.turn) return;
  if (activeTurn && !remote) {
    // The AI is still working: the message waits under the answer and goes out when it is done (or at once with "Send now").
    if (typeof isLocalCommand === 'function' && isLocalCommand(text)) { resolveComposerInput(text); return; }
    if (!activeTurn.sendNext) queueMessage();
    return;
  }
  // With an image model picked, the chat model gets an ordinary message with the order to draw with that model. Only with
  // "Prompt" unticked does the text go to the image model as it is.
  // Commands (/restart ...) and skills are never a picture.
  const picture = typedOn && window.relayImageMode?.active() && !/^[/$]/.test(text) ? { ...window.relayImageMode.state } : null;
  if (picture && !picture.improve) { closeComposerTools(); void window.relayImageMode.submit(text); return; }
  const parsed = !resume && !options?.literalText && /^[/$]/.test(text) ? resolveComposerInput(text) : { text };
  if (!parsed || !model) return;
  if (window.relayCurrentLimitHit?.(provider, model)) {
    if (!remote) window.relayRevealLimitBanner?.();
    return;
  }
  if (!remote) closeComposerTools();

  const mode = remote ? remote.mode : composer.dataset.mode === 'chat' ? 'chat' : agentMode.value;
  const history = remote ? (remote.conversation[mode === 'chat' ? 'chatMessages' : 'messages'] ??= []) : mode === 'chat' ? chatMessages : messages;
  // The chat this message belongs to. The user may open another chat while it is answering, so everything after
  // the first await goes through these instead of the chat that happens to be on screen.
  const owner = remote?.conversation ?? currentConversation;
  const shown = () => owner === currentConversation;
  const scope = mode === 'chat' ? 'chat' : 'code';
  const liveHistory = () => shown() ? (mode === 'chat' ? chatMessages : messages) : (owner[mode === 'chat' ? 'chatMessages' : 'messages'] ??= []);
  const draft = promptField.value;
  const replyingTo = remote ? remote.reply ?? null : replyTarget;
  const files = [...(remote?.files ?? attachedFiles)];
  const turn = { id: crypto.randomUUID(), wallStart: Date.now(), startedAt: performance.now(), stopRequested: false, user: null, response: null, effects: 0, reply: '', model, provider, mode, resumeMessage: resume?.message ?? null, outgoing: null };
  turn.runStartedAt = turn.startedAt;
  if (resume) {
    // The clock of the message goes on from the work it already took; its text, steps and results are the starting point.
    const earlier = resumedWorkMs(resume.message);
    turn.wallStart -= earlier;
    turn.startedAt -= earlier;
    seedResumedTurn(turn, resume.message);
  }
  turn.owner = owner;
  owner.turn = turn;
  // Chats that work at the same time cannot tell whose command wrote a file.
  turn.shared = turns.size > 0;
  for (const other of turns.values()) other.shared = true;
  turns.set(turn.id, turn);
  if (remote) {
    if (!conversations.includes(owner)) conversations.push(owner);
    if (scope === 'code') owner.project ??= document.getElementById('workspace-root').dataset.project;
    renderConversations();
  } else {
    activeTurn = turn;
    promptField.value = '';
    if (!resume) {
      setReplyTarget();
      clearAttachments();
    }
    updateComposer();
    promptField.focus();
    setChatStatus('');
  }

  function restoreDraft(message) {
    turn.releaseTasks?.();
    if (turn.previousUpdatedAt) owner.updatedAt = turn.previousUpdatedAt;   // nothing was added after all
    if (resume) {
      // The interrupted message stays as it was (and can be resumed again): only the text of the failed attempt is taken back.
      if (turn.response) {
        renderMessage(turn.response.body, resume.message.content ?? '', { workspaceLinks: true });
        if (resume.message.interrupted && typeof showInterrupted === 'function') showInterrupted(turn.response.row, resume.message);
      }
      if (message) {
        if (shown()) setChatStatus(message);
        else window.showToast(`${owner.title}: ${message}`, { key: 'chat-status-' + turn.id });
      }
      return;
    }
    window.relaySpoken?.restore(turn.outgoing?.spoken);
    dropRows(owner, [turn.handoff, turn.user?.row, turn.response?.row].filter(Boolean));
    if (remote) window.relayMobileNotice?.('Wiadomość nie została wysłana: ' + (message || 'odpowiedź nie mogła się rozpocząć') + ' Wyślij ją ponownie.');
    if (remote && !shown()) return;
    if (!shown()) {
      // The chat is not on screen: the unsent text stays with it and the user is told what happened.
      if (owner.drafts) owner.drafts[mode === 'chat' ? 'chat' : 'code'] = draft;
      if (message) window.showToast(`${owner.title}: ${message}`, { key: 'chat-status-' + turn.id });
      return;
    }
    chatLog.hidden = !liveHistory().length;
    // A message from the phone that was taken back (a limit, an error) does not come back into the computer's field: the phone is told instead.
    if (remote) { /* the phone has been told */ }
    else if (options?.fromMobile) {
      window.relayMobileNotice?.('Wiadomość nie została wysłana: ' + (message || 'odpowiedź nie mogła się rozpocząć') + ' Wyślij ją ponownie.');
    } else if (!turn.sendNext && !promptField.value.trim()) {
      promptField.value = draft;
      if (!replyTarget) setReplyTarget(replyingTo);
      for (const file of files) addAttachment(file);
    }
    setChatStatus(message);
  }

  try {
    const messageText = parsed.key ? await window.relayAgents.resolve(parsed.key) + '\n\n' + parsed.text : parsed.text;
    // A resumed run sends a hidden request after the partial answer (never shown or stored); null: the original request just runs again.
    const outgoing = resume ? resumeRequest(resume.message) : await buildMessage(messageText, files);
    if (!resume) {
      outgoing.promptText = typedText;
      if (options?.fromMobile) outgoing.fromMobile = true;
      const dictated = window.relaySpoken?.take(typedText) ?? [];
      if (dictated.length) outgoing.spoken = dictated;
      if (silent) outgoing.silent = silent === 'wake' ? 'wake' : true;
      if (hiddenContext) outgoing.hidden = hiddenContext.slice(0, 16000);
      if (picture) outgoing.hidden = [outgoing.hidden, window.relayImageMode.order(picture)].filter(Boolean).join('\n\n');
      if (replyingTo) outgoing.replyTo = replyingTo.text;
      turn.outgoing = outgoing;
    }
    if (turn.stopRequested) {
      restoreDraft('');
      return;
    }
    const previous = history.findLast((message) => message.role === 'assistant' && message.provider);
    if (previous && !resume) turn.handoff = offScreen(owner, scope, () => appendHandoff(previous, { provider, model }, remote ? scope : undefined));
    if (shown()) followChatBottom = true;
    if (!resume) {
      turn.user = offScreen(owner, scope, () => appendMessage('user', typedText, files, [], options?.fromMobile || outgoing.spoken ? { fromMobile: options?.fromMobile, spoken: outgoing.spoken } : undefined, owner));
      if (silent) turn.user.row.dataset.silent = silent === 'wake' ? 'wake' : '';
    }
    // The lists sort by the last edit: a chat moves to the top when it is written to, not only when the answer ends.
    turn.previousUpdatedAt = owner.updatedAt;
    owner.updatedAt = Date.now();
    renderConversations();
    turn.response = resume ? resume.view : offScreen(owner, scope, () => appendMessage('assistant', ''));
    turn.releaseTasks = window.carryTasks?.(owner, turn.response.row);
    if (resume) reopenWork(turn);
    else {
      turn.workStatus = document.createElement('div');
      turn.workStatus.className = 'work-status chat-progress';
      turn.workDots = document.createElement('span');
      turn.workDots.className = 'work-dots';
      turn.workDots.dataset.phase = 'thinking';
      turn.response.body.before(turn.workStatus);
    }
    const settings = { ...settingsForTurn(model, mode, parsed.text, provider, owner), commandMode: remote ? remote.codeMode : agentMode.value };
    // Every model shows its "Thinking…" row at once; some send their first thought late, some never do.
    const showThinking = () => {
      if (settings.thinking === 'off') turn.thinkingOff = true;
      if (settings.thinking === 'off' || resume) return;
      thinkingBlock(turn);
      setActivityLine(turn, 'Thinking…', false);
    };
    // Compacting works on the chat on screen, so a chat driven from the phone alone waits for that until it is opened.
    const pending = pendingCompactions.get(owner)?.get(scope)
      ?? (!remote && autoCompactOn() && contextNearlyFull(history) ? compactContext({ auto: true }) : null);
    turn.workLabel = pending ? 'Compacting' : null;
    updateWorkStatus(turn);
    if (!pending) showThinking();
    if (!resume && !silent && shown()) scrollChatToLatest();
    if (pending) {
      const cancelWait = new AbortController();
      turn.waitingForCompaction = cancelWait;
      // Stopping this message releases the wait. An already-running summary can still serve the next message.
      const cancelled = new Promise((resolve) => cancelWait.signal.addEventListener('abort', resolve, { once: true }));
      try {
        await Promise.race([pending, cancelled]);
      } finally {
        turn.waitingForCompaction = null;
      }
      if (turn.stopRequested) {
        restoreDraft('');
        return;
      }
      turn.workLabel = null;
      updateWorkStatus(turn);
      showThinking();
    }
    // Another chat may be on screen by now (the wait for a compaction, pictures read from disk), and `history` then
    // holds that chat: the message is sent with what its own chat said.
    const own = liveHistory();
    await hydrateImages(modelHistory(own));
    // Also hydrate the latest assistant turn's generated images so the model can inspect/compare them on follow-up turns.
    const latestGeneratedMsg = modelHistory(own).findLast((message) => message.role === 'assistant' && message.generatedImages?.length);
    let latestGeneratedData = null;
    if (latestGeneratedMsg) {
      const resolved = await Promise.all(latestGeneratedMsg.generatedImages.slice(0, 4).map(async (image) => {
        if (typeof image?.data === 'string' && image.data) return image.data;
        if (!image?.id) return null;
        try {
          const stored = await getStoredImage(image.id);
          if (!stored) return null;
          return stored.startsWith('data:') ? stored.slice(stored.indexOf(',') + 1) : stored;
        } catch { return null; }
      }));
      const list = resolved.filter((data) => typeof data === 'string' && data.length > 0 && data.length <= 6 * 1024 * 1024);
      if (list.length) latestGeneratedData = list;
    }
    if (turn.stopRequested) {
      restoreDraft('');
      return;
    }
    if (mode !== 'chat' && !owner.incognito && shown()) settings.editor = window.relayEditor?.context?.();
    settings.whiteboard = owner.incognito || !shown() ? undefined : window.relayBoard?.beginTurn(turn.id, own.findLast(message => message.boardObservation)?.boardObservation);
    if (owner.incognito) Object.assign(settings, { incognito: true, memory: [], autoMemory: false });
    // Old Relay versions appended a hidden board image after the user's attachments.
    const forModel = ({ boardObservation, boardImage, replyTo, hidden, spoken, generatedImages: _gen, ...message }, original) => {
      // Both forms of the text alike: the harnesses send the typed one too when they differ.
      if (spoken && window.relaySpoken) {
        message.content = window.relaySpoken.mark(message.content, spoken);
        if (message.promptText) message.promptText = window.relaySpoken.mark(message.promptText, spoken);
      }
      if (hidden) message.content = String(message.content ?? '') + String.fromCharCode(10, 10) + hidden;
      if (boardImage) message.images = message.images?.slice(0, -1);
      if (replyTo) message.content = `Reply to this excerpt from an earlier assistant message:\n${JSON.stringify(replyTo)}\n\nUser's reply:\n${message.content}`;
      if (original && original === latestGeneratedMsg && latestGeneratedData) message.generatedImages = latestGeneratedData;
      return message;
    };
    settings.toolGroups = owner.toolGroups ?? [];
    if (!resume && owner.forkAt === own.length) settings.forkSession = true;
    if (picture) settings.imageForce = picture.generator;
    if (owner.todos?.some((task) => task.status !== 'completed')) settings.openTasks = owner.todos;
    settings.codeSuggest = !remote && mode === 'chat' && !owner.incognito && !owner.codeDeclined;
    // Tool results of an attempt that ended without a reply go with this message.
    if (!resume && owner.pendingToolLog?.length) outgoing.toolLog = owner.pendingToolLog;
    const result = await aiService.chat({ id: turn.id, model, mode: owner.incognito ? 'chat' : mode, provider, fromMobile: Boolean(options?.fromMobile), messages: [...modelHistory(own), ...(outgoing ? [outgoing] : [])].map((message, index, all) => forModel(index === all.length - 1 ? message : { ...message, audio: undefined }, message)), settings });
    // Code mode was accepted before the model answered: this turn is withdrawn and the same message is sent again in Code.
    if (result.codeRestart && !resume && !turn.stopRequested && shown()) {
      turn.codeRestart = true;
      restoreDraft('');
      return;
    }
    if (Array.isArray(result.toolGroups)) owner.toolGroups = result.toolGroups;
    const boardObservation = window.relayBoard?.finishTurn(turn.id, result.boardReadId);
    clearTimeout(turn.renderTimer);
    // A stopped answer returns only the rounds that were finished; what already streamed in the round that was cut stays.
    // A resumed run only returns what it wrote itself: that goes after the text the message already had.
    const reply = turn.reply = resume
      ? joinResumed(turn.resumeBase, result.cancelled ? (result.content || turn.reply.slice(turn.resumeBase.length)) : result.content ?? turn.reply.slice(turn.resumeBase.length))
      : result.cancelled ? (result.content || turn.reply || '') : result.content ?? turn.reply;
    renderTurnReply(turn);
    if (shown() && !resume && !result.cancelled && !result.error && reply.trim()) {
      if (turn.activity) turn.activity.hidden = true;
      revealReply(turn.response.body);
    }
    for (const card of turn.response.row.querySelectorAll('.image-progress')) {
      clearInterval(card.timer);
      if (card.dataset.done !== 'failed') card.remove();
    }
    if (result.images?.length) {
      showGeneratedImages(turn.response.row, result.images);
      turn.effects++;
    }
    const videos = replyVideos(turn.response.body, result.videos);
    if (videos.length) {
      showChatVideos(turn.response.row, videos, owner);
      if (result.videos?.length) turn.effects++;
    }
    if (result.inputTokens || result.outputTokens) {
      if (shown()) updateTokens(result);
      if (typeof trackProviderTokens === 'function') trackProviderTokens(provider, result);
      if (typeof recordUsageTurn === 'function') recordUsageTurn(provider, model, mode, result);
      for (const helper of result.subagentUsage ?? []) {
        if (typeof trackProviderTokens === 'function') trackProviderTokens(helper.provider, helper);
        if (typeof recordUsageTurn === 'function') recordUsageTurn(helper.provider, helper.model, mode, helper);
      }
    }
    const runUsage = (result.inputTokens || result.outputTokens || result.cancelled || result.error || reply.trim() || turn.effects) ? {
      input: result.inputTokens ?? 0, output: result.outputTokens ?? 0, seconds: Math.round((performance.now() - turn.startedAt) / 1000),
      cached: result.cachedTokens ?? null, cacheWrite: result.cacheWriteTokens ?? null, at: Date.now(), steps: result.steps ?? 0, generationMs: result.generationMs || performance.now() - turn.runStartedAt,
      contextTokens: result.contextTokens || (result.inputTokens ?? 0) + (result.outputTokens ?? 0),
      contextWindow: result.contextWindow ?? null, provider, model, whole: true,
      ...((result.cancelled || result.error) && { partial: true }),
      ...(result.compacted && { compacted: true }),
      ...(result.subagentUsage?.length && { sub: result.subagentUsage.map((entry) => ({ provider: entry.provider, model: entry.model, input: entry.inputTokens ?? 0, output: entry.outputTokens ?? 0, cached: entry.cachedTokens ?? null, cacheWrite: entry.cacheWriteTokens ?? null })) }),
    } : null;
    // The statistics of a resumed message cover the whole message: what it used before plus this run.
    const usage = resume ? mergeResumedUsage(resume.message.usage, runUsage) : runUsage;
    if (usage) showMessageUsage(turn.response.row, usage);
    // Stopped by the user before anything was written: the message stays in the chat and the run is marked as interrupted (with a play
    // button), rather than the message being taken back into the input box.
    const keepStopped = Boolean(result.cancelled && turn.stopRequested && !turn.sendNext && !result.error);
    if (!resume && !turn.effects && !keepStopped && (result.error || (result.cancelled && !reply && !turn.sendNext))) {
      if (result.toolLog?.length) owner.pendingToolLog = [...(owner.pendingToolLog ?? []), ...result.toolLog].slice(-60);
      restoreDraft(result.error || '');
      if (typeof refreshLimitRing === 'function') void refreshLimitRing();
      return;
    }

    const target = liveHistory();
    if (!resume) {
      target.push(outgoing);
      delete owner.pendingToolLog;
      if (!(reply || turn.effects || !result.cancelled) && result.toolLog?.length) outgoing.toolLog = [...(outgoing.toolLog ?? []), ...result.toolLog];
    }
    if (resume || reply || turn.effects || !result.cancelled || keepStopped) {
      let response = { role: 'assistant', content: reply, label: result.label ?? model, provider, model, webEvidence: result.webEvidence, ...(usage && { usage }) };
      if (boardObservation && reply.trim() && !result.error && !result.cancelled && !result.notice && !turn.stopRequested) {
        response.boardObservation = boardObservation;
        for (const message of target) delete message.boardObservation;
      }
      // Stopped by the user, or failed part-way: the part that exists is kept and marked, with a way to carry on.
      if (result.cancelled && !turn.sendNext && (reply.trim() || turn.effects || keepStopped || resume)) response.interrupted = 'stopped';
      else if (result.error && (reply.trim() || turn.effects || resume)) { response.interrupted = 'failed'; response.interruptedWhy = String(result.error).slice(0, 300); }
      recordGeneratedImages(response, result.images);
      if (result.videos?.length) response.videos = result.videos;
      if (turn.visuals?.length) response.visuals = turn.visuals;
      if (turn.widgets?.length) response.widgets = turn.widgets;
      if (turn.officeDocs?.size) {
        response.officeDocs = [...turn.officeDocs.values()];
        window.renderOfficeCards?.(turn.response.row, response.officeDocs);
      }
      if (turn.designs?.size) response.designs = [...turn.designs.values()];
      const thinkingNode = turn.activityList?.querySelector('.thinking-text');
      const rawThinking = thinkingNode && thinkingNode.dataset.placeholder !== 'true' ? thinkingNode.textContent.trim() : '';
      const thinkingText = rawThinking && rawThinking !== 'This model did not share its reasoning.' ? rawThinking.slice(-20000) : '';
      response.trajectory = { start: turn.wallStart, end: Date.now(), main: result.trajectory ?? [], steps: turn.steps ?? [], ...(thinkingText ? { thinking: thinkingText } : {}) };
      if (result.toolLog?.length) response.toolLog = result.toolLog;
      // A resumed run is folded into the message it carried on (in place, so the row and the history keep pointing at it).
      if (resume) response = mergeResumed(resume.message, response);
      assistantMessagesByRow.set(turn.response.row, response);
      // Messages the agent took in while it worked come before its reply, which answers them too.
      const taken = (turn.queue ?? []).filter((item) => item.delivered && item.message).map((item) => item.message);
      const at = resume ? target.indexOf(response) : -1;
      if (at >= 0) target.splice(at, 0, ...taken);
      else target.push(...taken, response);
      attachTurnFiles(turn, response);
      if (response.interrupted && typeof showInterrupted === 'function') showInterrupted(turn.response.row, response);
      else turn.response.row.querySelector(':scope > .run-interrupted')?.remove();
    } else {
      turn.response.row.remove();
      for (const item of turn.queue ?? []) if (item.delivered && item.message) target.push(item.message);
    }
    owner.updatedAt = Date.now();
    if (mode !== 'chat' && shown()) owner.project = document.getElementById('workspace-root').dataset.project;
    // A chat still named after the first words of its first message (a failed or stopped first try) is named now.
    const opening = target.find((message) => message.role === 'user');
    const openingText = opening?.promptText || opening?.content || text;
    if (owner.title === defaultTitle || owner.title === tidyTitle(openingText)) {
      // Provisional title from the first line, then a model-written one (unless the user renames it).
      const provisional = tidyTitle(openingText) || defaultTitle;
      owner.title = provisional;
      if (shown()) setChatTitle(provisional);
      const conversation = owner;
      if (reply && !result.error && !turn.stopRequested) {
        // A model-written title; if the first try fails (busy provider, timeout) it is tried once more a little later.
        const apply = (title) => {
          if (!title || conversation.title !== provisional) return true;
          conversation.title = title;
          if (conversation === currentConversation) setChatTitle(title);
          else renderConversations();
          saveConversations();
          return true;
        };
        const attempt = () => aiService.title({ provider, model, mode, prompt: openingText, think: settings.thinking }).then((title) => (title ? apply(title) : false)).catch(() => false);
        void attempt().then((done) => { if (!done) setTimeout(() => { void attempt(); }, 6000); });
      }
    }
    else renderConversations();
    dirtyConversations.add(owner);
    saveConversations();
    if (shown()) renderTurnStats();
    const notice = result.error || result.notice;
    const silentEmptyWake = silent === 'wake' && !reply.trim() && !turn.effects && !result.cancelled && !notice;
    // A reply that came back empty says why, right where the answer should be, instead of a bare "Worked for …".
    // A silent background wake-up with nothing to say and no error simply stays quiet.
    if (silentEmptyWake) {
      turn.response.row.remove();
      const at = owner.rows?.indexOf(turn.response.row) ?? -1;
      if (at >= 0) owner.rows.splice(at, 1);
      if (target.at(-1)?.role === 'assistant' && !target.at(-1).content) target.pop();
      saveConversations();
      if (shown()) renderTurnStats();
    } else if (!reply.trim() && !turn.effects && !result.cancelled) {
      const why = notice || 'The model returned an empty reply.';
      const note = document.createElement('p');
      note.className = 'reply-note';
      note.textContent = why;
      turn.response.body.replaceChildren(note);
      const saved = target.at(-1);
      if (saved?.role === 'assistant' && !saved.content) saved.note = why;
    }
    const shownOnImageCard = notice && [...turn.response.row.querySelectorAll('.image-progress[data-done="failed"] > span')]
      .some(message => message.textContent === notice);
    const finalStatus = silentEmptyWake ? '' : (shownOnImageCard ? '' : notice) || (result.cancelled || reply || turn.effects ? '' : 'The model returned an empty reply.');
    if (shown()) setChatStatus(finalStatus);
    else if (finalStatus) window.showToast(`${owner.title}: ${finalStatus}`, { key: 'chat-status-' + turn.id });
  } catch (error) {
    restoreDraft(aiError(error));
  } finally {
    window.relayBoard?.finishTurn(turn.id);
    clearTimeout(turn.renderTimer);
    for (const card of turn.response?.row.querySelectorAll('.image-progress') || []) clearInterval(card.timer);
    turn.question?.card?.remove();
    turn.hideCompactingBanner?.();
    turn.hideCompactingBanner = null;
    if (turn.workStatus) updateWorkStatus(turn, true);
    finishActivity(turn);
    foldActivity(turn);
    if (typeof refreshLimitRing === 'function') void refreshLimitRing();
    const refocus = document.activeElement === stopMessage;
    resolveApproval(false, turn);
    resolveQuestion(turn, true);
    turns.delete(turn.id);
    delete owner.unplaced;   // from here the chat's history holds what these rows showed
    if (![...turns.values()].some((other) => other.owner === owner)) window.relayChatTools?.clearActive(owner);
    if (turn.codeRestart) {
      // Layout change and resend happen in one task, so the page moves once instead of jumping several times.
      setTimeout(() => {
        if (owner !== currentConversation || activeTurn) return;
        window.relayCodeSuggest.enterNow();
        if (!promptField.value.trim()) promptField.value = draft;
        void submitPrompt();
      }, 0);
    } else if (turn.continueInCode && !turn.stopRequested) setTimeout(() => { void window.relayCodeSuggest.proceed(owner); }, 0);
    if (turn.wroteFiles) window.noteChatChanges?.(turn, true);
    if (owner.turn === turn) owner.turn = null;
    if (!shown()) window.settleTasks?.(owner);
    if (!turn.stopRequested && turn.reply) setTimeout(() => compactBetweenMessages(owner), 0);
    if (shown()) {
      activeTurn = null;
      window.settleTasks?.();
      stopMessage.disabled = false;
      updateComposer();
      if (refocus) promptField.focus();
      deliverQueued(turn);
    } else if (turn.queue?.some((item) => !item.delivered)) {
      // Another chat is on screen: the messages the agent did not take in become the draft of this one; the phone's
      // ones are sent now, as they would be with the chat open.
      const waiting = turn.queue.filter((item) => !item.delivered);
      dropRows(owner, waiting.map((item) => item.row).filter(Boolean));
      const typed = waiting.filter((item) => !item.remote);
      const phone = waiting.filter((item) => item.remote);
      if (typed.length) (owner.drafts ??= {})[scope] = typed.map((item) => item.typed).filter(Boolean).join('\n');
      if (phone.length && !turn.stopRequested) {
        const next = { conversation: owner, text: phone.map((item) => item.typed).filter(Boolean).join('\n'), files: phone.flatMap((item) => item.files), model, provider, mode, codeMode: owner.codeMode ?? remote?.codeMode ?? agentMode.value };
        setTimeout(() => { void submitPrompt({ noResume: true, literalText: true, fromMobile: true, remote: next }); }, 0);
      }
    } else if (!turn.stopRequested) {
      // Finished while another chat was on screen: it gets a blue dot in the list.
      owner.unread = true;
      if (!remote) window.showToast(`${owner.title}: reply finished`, { key: 'chat-done-' + turn.id, kind: 'info', duration: 4000 });
    }
    renderConversations();
  }
}

sendMessage.addEventListener('click', submitPrompt);
stopMessage.addEventListener('click', stopActiveTurn);
function stopActiveTurn() {
  stopTurn(activeTurn);
}
// Also for a reply in a chat that is not on screen (stopped from the phone).
function stopTurn(turn) {
  if (!turn || turn.stopRequested) return;
  turn.stopRequested = true;
  resolveApproval(false, turn);
  resolveQuestion(turn, true);
  if (turn === activeTurn) {
    stopMessage.disabled = true;
    setChatStatus('');
  }
  if (turn.waitingForCompaction) turn.waitingForCompaction.abort();
  else if (turn.imageRetry) aiService.cancelImageRetry(turn.id);
  else aiService.cancelChat(turn.id);
}
promptField.addEventListener('input', updateComposer);
promptField.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void submitPrompt();
});
modelPicker.addEventListener('change', () => {
  updateComposer();
  if (activeTurn && activeTurn.model !== undefined && (selectedModel !== activeTurn.model || selectedProvider !== activeTurn.provider)) {
    const labelOf = (model, provider) => typeof modelDisplay === 'function' ? modelDisplay(model, provider).label : model;
    const chipOf = (model, provider) => {
      const chip = document.createElement('span');
      chip.className = 'toast-model-chip';
      if (typeof modelMark === 'function') chip.append(modelMark(model, provider, 14));
      chip.append(document.createTextNode(labelOf(model, provider)));
      return chip;
    };
    const activeLabel = labelOf(activeTurn.model, activeTurn.provider), nextLabel = labelOf(selectedModel, selectedProvider);
    window.showToast(nextLabel + ' will be used from your next message. The current answer finishes with ' + activeLabel + '.', {
      key: 'model-change', kind: 'info', duration: 5000,
      parts: [chipOf(selectedModel, selectedProvider), ' will be used from your next message. The current answer finishes with ', chipOf(activeTurn.model, activeTurn.provider), '.'],
    });
  }
});
// The Plan / Ask / Review / Auto selector takes effect immediately when the model works through
// Relay's own tools; Codex, Claude Code, Grok and Antigravity apply it from the next message.
agentMode.addEventListener('change', async () => {
  const turn = activeTurn;
  if (!turn?.response || turn.imageRetry) return;
  let applied = false;
  try { applied = await aiService.setMode(turn.id, agentMode.value); } catch { applied = false; }
  const external = typeof cliAgentIds !== 'undefined' && cliAgentIds.includes(turn.provider);
  if (applied && !external) window.showToast('Mode changed to ' + agentMode.options[agentMode.selectedIndex].text + ' for the running task.', { key: 'mode-change', kind: 'info', duration: 3500 });
  else window.showToast('The new mode is used from your next message with ' + (external ? 'this agent' : 'this model') + '.', { key: 'mode-change', kind: 'info', duration: 5000 });
});

newChat.addEventListener('click', () => {
  selectConversation({ title: defaultTitle, updatedAt: Date.now(), mode: composer.dataset.mode });
});

// Saved chats come from SQLite; chats kept by older versions in localStorage are carried over on first start.
function loadStoredConversations() {
  if (!historyEnabled()) return [];
  let stored = [];
  try { stored = window.relayHistory?.load() ?? []; } catch { stored = []; }
  if (stored.length) {
    for (const entry of stored) if (entry?.id) savedConvMeta.set(entry.id, convMetaKey(entry, false));
    return stored;
  }
  const legacy = readLocal(historyKey, []);
  if (legacy.length) for (const entry of legacy) entry.id ??= crypto.randomUUID();
  return legacy;
}
const storedConversations = loadStoredConversations();
if (storedConversations.length) {
  // A fresh start opens a new, empty chat (in the mode last used); saved chats wait in the list. Hiding Relay
  // to the tray and opening it again keeps the window as it was, so that returns to the chat in progress.
  const latest = storedConversations[0];
  conversations.splice(0, conversations.length, ...storedConversations);
  selectConversation({ title: defaultTitle, updatedAt: Date.now(), mode: latest.mode, codeMode: latest.codeMode });
} else agentMode.value = settingsControls['default-code-mode'].value;
if (!matchMedia('(max-width: 880px)').matches) showSidebar(true);

updateComposer();
composer.addEventListener('workspace-mode', () => renderConversations());
composer.addEventListener('workspace-mode', () => setReplyTarget());

composer.addEventListener('workspace-mode', () => { if (typeof renderResultsPanel === 'function') renderResultsPanel(); });

// ---------- Incognito chat ----------
// An incognito chat is never written to history, uses no saved memory, gets no model-written
// title, and (for Claude Code and Codex) leaves no session file. It disappears when you leave it.
// Turning incognito off deletes everything the chat had, for good. Switching to another tab does not turn it off:
// the chat stays for as long as a tab still shows it.
const privateChats = new Set();
function forgetClosedIncognito() {
  for (const chat of privateChats) {
    const current = chat === currentConversation;
    if (chat.incognito && (current || window.relayTabs?.model.tabs.some((tab) => tab.conv === chat))) continue;
    privateChats.delete(chat);
    void aiService.purgePrivate?.();
    if (current) continue; // switched off before anything was written: the chat on screen is now an ordinary one
    for (const turn of turns.values()) {
      if (turn.owner !== chat) continue;
      turn.stopRequested = true;
      aiService.cancelChat(turn.id);
    }
    for (const row of chat.rows ?? []) row.remove();
    for (const list of [chat.messages, chat.chatMessages, chat.rows, chat.attachments]) list?.splice(0);
    chat.drafts = {};
    const at = conversations.indexOf(chat);
    if (at >= 0) conversations.splice(at, 1);
    dirtyConversations.delete(chat);
    pendingCompactions.delete(chat);
    compactingByConv.delete(chat);
  }
}
document.addEventListener('relay:conversation', () => setTimeout(forgetClosedIncognito, 0));
window.addEventListener('pagehide', () => { if (privateChats.size) void aiService.purgePrivate?.(); });

function updateIncognitoUi() {
  if (currentConversation.incognito) privateChats.add(currentConversation);
  const toolsBar = document.getElementById('chat-tools-bar');
  const hasUsedTools = Boolean(toolsBar && !toolsBar.hidden);
  const started = !chatLog.hidden || chatMessages.length > 0 || messages.length > 0 || Boolean(activeTurn) || hasUsedTools;
  const on = currentConversation.incognito === true;
  incognitoToggle.hidden = started;
  if (on !== incognitoActive) {
    incognitoActive = on;
    incognitoToggle.classList.remove('pop');
    void incognitoToggle.offsetWidth;
    incognitoToggle.classList.add('pop');
    clearTimeout(incognitoPopTimer);
    incognitoPopTimer = setTimeout(() => incognitoToggle.classList.remove('pop'), 720);
    if (on) {
      // Make room for the focused, private view; remember whether to bring the list back.
      sidebarBeforeIncognito = !sidebar.hidden;
      if (!sidebar.hidden) showSidebar(false, true);
    } else {
      if (sidebarBeforeIncognito && sidebar.hidden) showSidebar(true, true);
      sidebarBeforeIncognito = null;
    }
  }
  incognitoToggle.setAttribute('aria-pressed', String(on));
  incognitoToggle.firstElementChild.className = on ? 'ph-fill ph-ghost' : 'ph ph-ghost';
  incognitoToggle.title = on ? 'Incognito chat is on. Click to leave it (Ctrl+Shift+N)' : 'Start an incognito chat (Ctrl+Shift+N)';
  document.body.dataset.incognito = String(on);
  chatTitle.readOnly = on;
  if (typeof renderGreeting === 'function') renderGreeting();
}

incognitoToggle.addEventListener('click', async () => {
  if (activeTurn) return;
  const mode = composer.dataset.mode === 'chat' ? 'chat' : 'code';
  const written = chatMessages.length > 0 || messages.length > 0;
  if (!currentConversation.incognito) {
    // Messages already in this chat stay in history, so incognito starts a fresh chat.
    if (written) selectConversation({ title: 'Incognito chat', updatedAt: Date.now(), mode, incognito: true });
    else {
      currentConversation.incognito = true;
      setChatTitle('Incognito chat');
    }
  } else if (written) {
    if (!await window.relayConfirm('Its messages will be discarded.', { title: 'Leave this incognito chat?', ok: 'Leave', danger: true })) return;
    selectConversation({ title: defaultTitle, updatedAt: Date.now(), mode });
  } else {
    currentConversation.incognito = false;
    setChatTitle(defaultTitle);
    promptField.value = '';
    drafts[composer.dataset.mode] = '';
    clearAttachments();
    forgetClosedIncognito();
  }
  updateIncognitoUi();
  renderConversations();
  promptField.focus();
});
composer.addEventListener('workspace-mode', updateIncognitoUi);
new MutationObserver(updateIncognitoUi).observe(chatLog, { attributes: true, attributeFilter: ['hidden'] });
const chatToolsBarEl = document.getElementById('chat-tools-bar');
if (chatToolsBarEl) new MutationObserver(updateIncognitoUi).observe(chatToolsBarEl, { attributes: true, attributeFilter: ['hidden'] });
updateIncognitoUi();
