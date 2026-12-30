// Side panel listing what a conversation produced (Results) and what it used (Sources),
// like the results list in the ChatGPT and Codex apps.
const resultsPanel = document.getElementById('results-panel');
const resultsToggle = document.getElementById('toggle-results');
const resultsList = document.getElementById('results-list');
const sourcesList = document.getElementById('sources-list');
const expandedSections = new Set();

function recordArtifact(entry, owner = currentConversation) {
  const list = owner.artifacts ??= [];
  const key = entry.kind + ':' + (entry.url ?? entry.path ?? entry.src ?? entry.name);
  if (list.some((item) => item.key === key)) return;
  list.push({ ...entry, key });
  if (owner === currentConversation) renderResultsPanel();
}

// The icon says what a result is.
function artifactIcon(item) {
  if (item.kind === 'file') return 'ph-' + (typeof describeFile === 'function' ? describeFile({ name: String(item.path ?? item.name ?? ''), type: '' }).icon : 'file-text');
  return { design3d: 'ph-cube', video: 'ph-film-strip', page: 'ph-globe-simple', source: 'ph-link-simple', attachment: 'ph-paperclip', image: 'ph-image' }[item.kind] ?? 'ph-dot';
}
// 3D results saved before they had a kind of their own look like a file called '"Title" · updated'.
const oldDesign = (item) => (item.kind === 'file' ? /^"(.+)" · (?:built|updated|inspected)/i.exec(String(item.name ?? ''))?.[1] : null);

function openDesignResult(designId, title) {
  const sessions = window.relayDesign3d?.listSessions?.() ?? [];
  const id = designId ?? sessions.find((entry) => entry.title === title)?.id
    ?? window.relayTabs?.model.tabs.find((tab) => tab.kind === 'design3d' && tab.name === title)?.designId;
  if (!id) { window.showToast?.('That 3D model is no longer saved.', { key: 'results', kind: 'info', duration: 4000 }); return; }
  window.relayTabs?.openDesign3d?.({ designId: id, name: title, besideChat: true });
}

// A result opens beside the conversation: a model in the 3D viewer, a document in its editor, a file or picture in the viewer,
// a page in the browser. Only things with nowhere to open (an attachment without a picture) are shown in the chat.
function openArtifact(item) {
  const title = oldDesign(item);
  if (item.kind === 'design3d' || title) { openDesignResult(item.designId, title ?? item.name); return true; }
  if (item.kind === 'file' && item.path) { void window.openWorkspaceFile?.(item.path); return true; }
  if (item.kind === 'video' && item.path) { void window.openWorkspaceFile?.(item.path); return true; }
  if (item.src) {
    const img = item.figure?.querySelector?.('img') ?? item.row?.querySelector?.(`img[src="${CSS.escape(item.src)}"]`);
    if (img?._inspect) { img._inspect(0); return true; }
    if (typeof window.openImageLightbox === 'function') { window.openImageLightbox(item.src, item.name); return true; }
    if (window.openPictureViewer) { window.openPictureViewer(item.src, item.name); return true; }
  }
  if (item.url && (item.kind === 'page' || item.kind === 'source')) {
    if (typeof showBrowser === 'function') showBrowser(true);
    void window.relayBrowser.open(item.url).catch(() => {});
    return true;
  }
  return false;
}

// What the chat scrolls to and highlights for a result: the thing itself, for an attachment its own card or picture.
function artifactTarget(item) {
  if (item.kind === 'attachment' && item.row) {
    const name = CSS.escape(String(item.name ?? ''));
    const own = item.row.querySelector(`.message-files .file-card[title="${name}"], .message-images img[alt="${name}"]`);
    if (own) return own;
  }
  return item.target ?? item.figure ?? item.row;
}

function artifactRow(item) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'artifact';
  if (item.src) {
    const thumb = document.createElement('img');
    if (item.kind === 'attachment') thumb.className = 'artifact-attachment-preview';
    thumb.src = item.src;
    thumb.alt = '';
    button.append(thumb);
  } else {
    const icon = document.createElement('i');
    icon.className = 'ph ' + (oldDesign(item) ? 'ph-cube' : artifactIcon(item));
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
  }
  const label = document.createElement('span');
  label.textContent = oldDesign(item) ?? item.title ?? item.name ?? item.path ?? item.url;
  button.title = [label.textContent, item.url || (item.kind === 'file' && !oldDesign(item) ? item.path : '')].filter(Boolean).join('\n');
  button.append(label);
  button.addEventListener('click', () => {
    if (openArtifact(item)) return;
    const target = artifactTarget(item);
    if (!target?.isConnected) return;
    window.setChatTab?.('chat');
    followChatBottom = false;
    window.relayEarlierTurns.reveal(target);
    requestAnimationFrame(() => {
      if (!target.isConnected || !target.getClientRects().length) return;
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
      target.scrollIntoView({ behavior, block: 'center' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 900);
    });
  });
  return button;
}

function renderSection(list, items, name) {
  const limit = 6;
  const open = expandedSections.has(name);
  const visible = open ? items : items.slice(0, limit);
  list.replaceChildren(...visible.map(artifactRow));
  if (items.length > limit) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'artifact-more';
    more.textContent = open ? 'Show less' : `Show ${items.length - limit} more`;
    more.addEventListener('click', () => {
      if (open) expandedSections.delete(name);
      else expandedSections.add(name);
      renderResultsPanel();
    });
    list.append(more);
  }
  list.closest('section').hidden = !items.length;
}

const chatPane = resultsPanel.closest('main');
let sideCardsCramped = false;
let sideCardsForced = false;

function visibleSideCardCount() {
  const ctx = document.getElementById('context-panel');
  const dock = document.getElementById('agents-dock');
  return (resultsPanel.hidden ? 0 : 1) + (ctx && !ctx.hidden ? 1 : 0) + (dock && !dock.hidden ? 1 : 0);
}

function syncSideCardsVisibility() {
  if (!chatPane) return;
  const allHidden = Boolean(currentConversation.sideCardsHidden) || (sideCardsCramped && !sideCardsForced);
  chatPane.toggleAttribute('data-side-cards-hidden', allHidden);
  const shown = !allHidden && visibleSideCardCount() > 0;
  resultsToggle.setAttribute('aria-expanded', String(shown));
  // The button is there whenever there is something beside the chat to hide or bring back: any card, or files of this chat.
  resultsToggle.hidden = !visibleSideCardCount() && !currentConversation.sideCardsHidden && !currentConversation.changedFiles?.length
    && !(currentConversation.artifacts ?? []).some((item) => ['image', 'file', 'video', 'design3d'].includes(item.kind) && (!item.row || (item.row.isConnected && !item.row.hidden)));
}

function checkSideCardsSpace() {
  if (!chatPane) return;
  const mainRect = chatPane.getBoundingClientRect();
  const compRect = chatPane.querySelector('.composer')?.getBoundingClientRect();
  const splitBtn = document.getElementById('split-panel-toggle');
  const rightPad = splitBtn && !splitBtn.hidden ? 28 : 12;
  const rightGutter = compRect && mainRect.width > 0 ? mainRect.right - compRect.right : 0;
  const available = Math.floor(rightGutter - rightPad - 8);
  const nextCramped = mainRect.width > 0 && available < 200;
  // Continuous pixel-accurate width between 200px and 270px so cards shrink smoothly while dragging the splitter instead of snapping.
  const cardWidth = nextCramped ? Math.min(240, Math.max(200, Math.floor(mainRect.width - rightPad - 16))) : Math.min(270, Math.max(200, available));
  if (mainRect.width > 0) chatPane.style.setProperty('--side-cards-w', cardWidth + 'px');
  chatPane.classList.toggle('compact-sources', chatPane.clientWidth < 1180);
  if (nextCramped !== sideCardsCramped) {
    sideCardsCramped = nextCramped;
    if (nextCramped) sideCardsForced = false;
    renderResultsPanel();
  } else {
    syncSideCardsVisibility();
  }
}

function renderResultsPanel() {
  const items = (currentConversation.artifacts ?? []).filter((item) => !item.row || (item.row.isConnected && !item.row.hidden));
  const results = items.filter((item) => ['image', 'file', 'video', 'design3d'].includes(item.kind));
  const sources = items.filter((item) => ['attachment', 'page', 'source'].includes(item.kind));
  renderSection(resultsList, results, 'results');
  renderSection(sourcesList, sources, 'sources');
  const any = items.length > 0;
  let empty = resultsPanel.querySelector('.results-empty');
  if (!empty) { empty = document.createElement('p'); empty.className = 'results-empty'; empty.textContent = 'Nothing here yet. Files, pictures and sources of this chat will show up here.'; resultsPanel.append(empty); }
  empty.hidden = any;
  // Per-chat visibility: closed while empty unless toggled here, auto-opens on first file/source unless closed for this chat.
  const pref = currentConversation.resultsPanelOpen;
  const baseWanted = (pref === undefined ? any : Boolean(pref)) && document.body.dataset.board !== 'on';
  resultsPanel.hidden = !baseWanted;
  syncSideCardsVisibility();
}

const hasResults = () => (currentConversation.artifacts ?? []).some((item) => !item.row || (item.row.isConnected && !item.row.hidden));
resultsToggle.addEventListener('click', () => {
  const allHidden = Boolean(currentConversation.sideCardsHidden) || (sideCardsCramped && !sideCardsForced);
  const anyShown = !allHidden && visibleSideCardCount() > 0;
  if (anyShown) {
    currentConversation.sideCardsHidden = true;
    sideCardsForced = false;
  } else {
    currentConversation.sideCardsHidden = false;
    if (sideCardsCramped) sideCardsForced = true;
    const ctxOpen = Boolean(document.getElementById('context-panel') && !document.getElementById('context-panel').hidden);
    const agentsOpen = Boolean(document.getElementById('agents-dock') && !document.getElementById('agents-dock').hidden);
    if (hasResults() && currentConversation.resultsPanelOpen === false) {
      currentConversation.resultsPanelOpen = true;
    } else if (!hasResults() && !ctxOpen && !agentsOpen) {
      currentConversation.resultsPanelOpen = true;
    }
  }
  renderResultsPanel();
  if (typeof saveConversations === 'function') void saveConversations();
});
document.getElementById('close-results').addEventListener('click', () => {
  currentConversation.resultsPanelOpen = hasResults() ? false : undefined;
  const ctxOpen = Boolean(document.getElementById('context-panel') && !document.getElementById('context-panel').hidden);
  const agentsOpen = Boolean(document.getElementById('agents-dock') && !document.getElementById('agents-dock').hidden);
  if (!ctxOpen && !agentsOpen) sideCardsForced = false;
  renderResultsPanel();
  if (typeof saveConversations === 'function') void saveConversations();
});
window.relaySideCards = {
  sync: syncSideCardsVisibility,
  // Brings the side cards back for one card the user asked for (Context, say). The others that were hidden with them stay
  // closed: opening Context must not also open Sources or the files.
  reveal() {
    if (currentConversation) {
      if (currentConversation.sideCardsHidden) currentConversation.resultsPanelOpen = hasResults() ? false : undefined;
      currentConversation.sideCardsHidden = false;
    }
    if (sideCardsCramped) sideCardsForced = true;
    renderResultsPanel();
  },
};
renderResultsPanel();

const sideCardsResize = new ResizeObserver(checkSideCardsSpace);
sideCardsResize.observe(chatPane, { box: 'border-box' });
const composerForSpace = chatPane.querySelector('.composer');
if (composerForSpace) sideCardsResize.observe(composerForSpace, { box: 'border-box' });
const splitToggleForSpace = document.getElementById('split-panel-toggle');
if (splitToggleForSpace) new MutationObserver(checkSideCardsSpace).observe(splitToggleForSpace, { attributes: true, attributeFilter: ['hidden'] });
checkSideCardsSpace();

new MutationObserver(renderResultsPanel).observe(document.body, { attributes: true, attributeFilter: ['data-board'] });
document.addEventListener('relay:conversation', () => { sideCardsForced = false; checkSideCardsSpace(); renderResultsPanel(); });
