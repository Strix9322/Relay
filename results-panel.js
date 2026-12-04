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
  if (item.src && window.openPictureViewer) { window.openPictureViewer(item.src, item.name); return true; }
  if (item.url && (item.kind === 'page' || item.kind === 'source')) {
    if (typeof showBrowser === 'function') showBrowser(true);
    void window.relayBrowser.open(item.url).catch(() => {});
    return true;
  }
  return false;
}

function artifactRow(item) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'artifact';
  if (item.src) {
    const thumb = document.createElement('img');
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
    const target = item.target ?? item.figure ?? item.row;
    if (!target?.isConnected) return;
    window.setChatTab?.('chat');
    followChatBottom = false;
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

function renderResultsPanel() {
  const items = (currentConversation.artifacts ?? []).filter((item) => !item.row || (item.row.isConnected && !item.row.hidden));
  const results = items.filter((item) => ['image', 'file', 'video', 'design3d'].includes(item.kind));
  const sources = items.filter((item) => ['attachment', 'page', 'source'].includes(item.kind));
  renderSection(resultsList, results, 'results');
  renderSection(sourcesList, sources, 'sources');
  const any = items.length > 0;
  // The icon is always there. With nothing to show the panel stays closed until the icon is clicked.
  resultsToggle.hidden = false;
  let empty = resultsPanel.querySelector('.results-empty');
  if (!empty) { empty = document.createElement('p'); empty.className = 'results-empty'; empty.textContent = 'Nothing here yet. Files, pictures and sources of this chat will show up here.'; resultsPanel.append(empty); }
  empty.hidden = any;
  // The whiteboard needs the room, so the panel steps aside while it is open.
  const wanted = (any ? readLocal('relay.resultsPanel.v1', true) : readLocal('relay.resultsPanel.empty.v1', false)) && document.body.dataset.board !== 'on';
  resultsPanel.hidden = !wanted;
  resultsToggle.setAttribute('aria-expanded', String(wanted));
}

const hasResults = () => (currentConversation.artifacts ?? []).some((item) => !item.row || (item.row.isConnected && !item.row.hidden));
resultsToggle.addEventListener('click', () => {
  writeLocal(hasResults() ? 'relay.resultsPanel.v1' : 'relay.resultsPanel.empty.v1', resultsPanel.hidden);
  renderResultsPanel();
});
document.getElementById('close-results').addEventListener('click', () => {
  writeLocal('relay.resultsPanel.v1', false);
  writeLocal('relay.resultsPanel.empty.v1', false);
  renderResultsPanel();
});
renderResultsPanel();

const chatPane = resultsPanel.closest('main');
new ResizeObserver(() => {
  chatPane.classList.toggle('compact-sources', chatPane.clientWidth < 1180);
}).observe(chatPane, { box: 'border-box' });

new MutationObserver(renderResultsPanel).observe(document.body, { attributes: true, attributeFilter: ['data-board'] });
