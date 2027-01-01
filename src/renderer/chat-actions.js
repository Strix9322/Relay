// Message actions, export, keyboard shortcuts and attachment paste/drop.
const currentHistory = () => (composer.dataset.mode === 'chat' ? chatMessages : messages);

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const icon = button.querySelector('i');
    const previous = icon.className;
    icon.className = 'ph ph-check';
    setTimeout(() => { icon.className = previous; }, 1200);
  } catch {
    setChatStatus('Could not copy to the clipboard.');
  }
}

// Removes the latest user message and everything after it, and returns its text.
function rewindLastTurn() {
  if (activeTurn) return null;
  const history = currentHistory();
  const index = history.findLastIndex((message) => message.role === 'user');
  if (index < 0) return null;
  stopChatVideo();
  const text = history[index].promptText ?? history[index].content;
  history.splice(index);
  const mode = composer.dataset.mode;
  const rows = [...chatLog.children].filter((row) => row.dataset.mode === mode);
  const userRow = rows.findLast((row) => row.classList.contains('user'));
  if (userRow) {
    const divider = userRow.previousElementSibling;
    if (divider?.classList.contains('handoff')) divider.remove();
    for (const row of rows.slice(rows.indexOf(userRow))) row.remove();
  }
  chatLog.hidden = !history.length;
  renderTurnStats();
  saveConversations();
  return text;
}

function editLastMessage() {
  const text = rewindLastTurn();
  if (text === null) return;
  promptField.value = text;
  promptField.dispatchEvent(new Event('input'));
  promptField.focus();
  promptField.setSelectionRange(text.length, text.length);
}

function regenerate() {
  const text = rewindLastTurn();
  if (text === null) return;
  promptField.value = text;
  updateComposer();
  void submitPrompt();
}

const usageFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
let referencePrices = null;
let referencePriceRequest;

function refreshDisplayedCosts() {
  for (const row of chatLog.querySelectorAll(':scope > .chat-message.assistant')) {
    const usage = assistantMessagesByRow.get(row)?.usage;
    if (usage) showMessageUsage(row, usage);
  }
  if (usageDialog.open && usageTab !== 'limits') drawUsageDashboard();
  document.dispatchEvent(new CustomEvent('relay:costs-updated'));
}

function loadReferencePrices(force = false) {
  if (referencePriceRequest || (referencePrices && !force)) return;
  referencePriceRequest = providersApi.priceList(force).then((list) => {
    if (!list) return;
    referencePrices = indexReferencePrices(list);
    if (selectedProvider === 'deepseek') updatePickerLabel();
    refreshDisplayedCosts();
  }).catch(() => {}).finally(() => { referencePriceRequest = null; });
}

function messageCost(usage) {
  const { provider, model } = usage;
  if (!provider || !model || provider === 'local' || (usage.partial && !usage.input && !usage.output)) return null;
  const [input, cached, cacheWrite, output] = usageTokenCounts(usage);
  if (provider === 'venice' && typeof veniceInfo !== 'undefined') {
    const info = veniceInfo[model];
    if (info && Number.isFinite(info.prompt) && Number.isFinite(info.completion)) {
      return input * info.prompt + cached * (info.cacheRead ?? info.prompt) + cacheWrite * (info.cacheWrite ?? info.prompt) + output * info.completion;
    }
  }
  return usageCosts({ provider, model, input, cached, cacheWrite, output }, usageRates, referencePrices)?.reduce((total, cost) => total + cost, 0) ?? null;
}

// "Today, 19:43", "Yesterday, 19:43", "21 Nov, 19:43" (with the year when it is not this year).
function friendlyTime(timestamp) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const now = new Date();
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const gap = Math.round((day(now) - day(date)) / 86400000);
  if (gap === 0) return 'Today, ' + time;
  if (gap === 1) return 'Yesterday, ' + time;
  const label = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
  return label + ', ' + time;
}
window.friendlyTime = friendlyTime;

// The price of a reply's pictures stands beside its action buttons.
function showImageCost(row, total) {
  decorate(row);
  const bar = row.querySelector(':scope > .message-actions');
  if (!bar) return;
  const price = bar.querySelector('.image-cost') ?? bar.appendChild(Object.assign(document.createElement('span'), { className: 'message-usage image-cost' }));
  price.textContent = 'Image ' + (total === 0 ? '$0' : total < 0.0001 ? '<$0.0001' : '$' + total.toFixed(total < 0.01 ? 4 : 3));
}

function messageUsageText(usage) {
  const helpers = usage.sub ?? [];
  const total = (usage.input ?? 0) + (usage.output ?? 0) + helpers.reduce((sum, entry) => sum + (entry.input ?? 0) + (entry.output ?? 0), 0);
  // Priced model by model: the main agent at its own rates, each helper at the rates of the model it ran on.
  const mainCost = messageCost(usage);
  const helperCosts = helpers.map((entry) => messageCost(entry));
  const cost = mainCost === null && helperCosts.every((value) => value === null) ? null : (mainCost ?? 0) + helperCosts.reduce((sum, value) => sum + (value ?? 0), 0);
  const costText = cost === null ? '' : cost === 0 ? 'Free' : money(cost);
  const tokenText = usage.partial && !total ? 'Usage unavailable' : `${usageFormat.format(total)} tokens`;
  return { tokenText, costText, helpers, mainCost, helperCosts, cost };
}

function showMessageUsage(row, usage) {
  decorate(row);
  const bar = row.querySelector(':scope > .message-actions');
  if (!bar || !usage) return;
  let meta = bar.querySelector('.message-usage:not(.image-cost)');
  if (!meta) {
    meta = document.createElement('span');
    meta.className = 'message-usage';
    bar.append(meta);
  }
  const { tokenText, costText, helpers, mainCost, helperCosts, cost } = messageUsageText(usage);
  meta.textContent = tokenText + (costText ? ' · ' + costText : '');
  // A reply continued by wake-ups shows one footer, at its end, with the tokens and cost of every part.
  const parts = [usage];
  for (let part = row; part.previousElementSibling?.dataset.silent === 'wake';) {
    part = part.previousElementSibling.previousElementSibling;
    if (!part?.classList.contains('assistant')) break;
    const earlier = assistantMessagesByRow.get(part)?.usage;
    if (earlier) parts.push(earlier);
  }
  if (parts.length > 1) {
    const all = parts.map(messageUsageText);
    const tokens = parts.reduce((sum, entry) => sum + (entry.input ?? 0) + (entry.output ?? 0) + (entry.sub ?? []).reduce((s, h) => s + (h.input ?? 0) + (h.output ?? 0), 0), 0);
    const total = all.every((entry) => entry.cost === null) ? null : all.reduce((sum, entry) => sum + (entry.cost ?? 0), 0);
    meta.textContent = `${usageFormat.format(tokens)} tokens` + (total === null ? '' : ' · ' + (total === 0 ? 'Free' : money(total)));
  }
  if (usage.at) {
    let when = bar.querySelector('.message-date');
    if (!when) { when = document.createElement('span'); when.className = 'message-date'; bar.append(when); }
    when.textContent = friendlyTime(usage.at);
    when.title = new Date(usage.at).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'medium' });
  }
  const breakdown = helpers.length ? '\n' + [['Main agent', usage, mainCost], ...helpers.map((entry, index) => ['Subagent', entry, helperCosts[index]])]
    .map(([label, entry, price]) => `${label} (${(typeof modelDisplay === 'function' ? modelDisplay(entry.model, entry.provider).label : entry.model)}): ${usageFormat.format((entry.input ?? 0) + (entry.output ?? 0))} tokens${price === null ? '' : ' \u00b7 ' + money(price)}`).join('\n') : '';
  meta.title = `${new Intl.NumberFormat('en').format(usage.input ?? 0)} input · ${new Intl.NumberFormat('en').format(usage.output ?? 0)} output${usage.seconds ? ` · ${usage.seconds}s` : ''}${costText ? `
Estimated cost ${costText}${cost && cost < 0.0001 ? ' (under $0.0001)' : ''}, from your Usage rates or OpenRouter's published list prices for this model` : ''}` + breakdown + (usage.partial ? '\nUsage reported before interruption. The provider may report additional usage separately.' : '');
}

function actionButton(icon, label, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'message-action';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = `<i class="ph ${icon}" aria-hidden="true"></i>`;
  button.addEventListener('click', () => handler(button));
  return button;
}

function decorate(row) {
  if (row.querySelector(':scope > .message-actions')) return;
  const body = row.querySelector('.message-body');
  if (!body) return;
  const bar = document.createElement('div');
  bar.className = 'message-actions';
  bar.append(actionButton('ph-copy', 'Copy', (button) => copyText(rawMessages.get(body) ?? body.innerText, button)));
  if (row.classList.contains('user')) {
    bar.append(actionButton('ph-pencil-simple', 'Edit and resend', () => {
      const rows = [...chatLog.children].filter((item) => item.dataset.mode === row.dataset.mode && item.classList.contains('user'));
      if (rows.at(-1) === row) editLastMessage();
      else setChatStatus('Only the latest message can be edited.');
    }));
    if (row.dataset.fromMobile === 'true') {
      const badge = document.createElement('span');
      badge.className = 'mobile-origin';
      badge.title = 'Sent from mobile';
      badge.setAttribute('aria-label', 'Sent from mobile');
      badge.style.cssText = 'display:inline-flex;align-items:center;color:var(--text-muted);font-size:14px;padding:0 3px;opacity:.75;';
      badge.innerHTML = '<i class="ph ph-device-mobile" aria-hidden="true"></i>';
      bar.prepend(badge);
    }
  }
  else bar.append(actionButton('ph-arrows-clockwise', 'Regenerate', () => {
    const rows = [...chatLog.children].filter((item) => item.dataset.mode === row.dataset.mode && item.classList.contains('assistant'));
    if (rows.at(-1) === row) regenerate();
    else setChatStatus('Only the latest reply can be regenerated.');
  }));
  if (row.classList.contains('assistant')) bar.append(actionButton('ph-arrow-bend-up-left', 'Reply', () => {
    const text = (rawMessages.get(body) ?? body.innerText).trim();
    if (!text) return;
    const preview = (body.innerText.trim() || text).replace(/\s+/g, ' ').slice(0, 160);
    setReplyTarget({ preview, text: text.slice(0, 1600) });
    closeComposerTools();
    promptField.focus();
  }));
  if (row.classList.contains('assistant')) bar.append(actionButton('ph-git-branch', 'Branch into a new conversation', () => branchFromRow(row)),
    actionButton('ph-chats-circle', 'Ask in side chat', () => {
      const text = (rawMessages.get(body) ?? body.innerText).trim();
      if (text) window.relaySideAsk?.open(text, messagesBeforeRow(row));
    }));
  // The "Run interrupted" line, if the reply has one, stays below the strip of buttons and numbers.
  const interrupted = row.querySelector(':scope > .run-interrupted');
  if (interrupted) interrupted.before(bar); else row.append(bar);
}

new MutationObserver((records) => {
  for (const record of records) for (const node of record.addedNodes) {
    if (node instanceof HTMLElement && node.classList.contains('chat-message')) decorate(node);
  }
}).observe(chatLog, { childList: true });
for (const row of chatLog.querySelectorAll('.chat-message')) decorate(row);

async function openWorkspaceLink(path, line = 0) {
  try {
    const file = await window.relayViewer.followLink(path);
    if (!file) return; // The folder was opened in Explorer.
    await window.openWorkspaceFile(file, undefined, line);
  } catch (error) {
    window.showToast?.(aiError(error), { key: 'workspace-link', kind: 'info', duration: 5000 });
  }
}

// A link in a message opens in the viewer, browser panel, or system according to its type.
function openMessageLink(event) {
  const link = event.target.closest?.('a[href]');
  if (!link || !chatLog.contains(link)) return false;
  event.preventDefault();
  if (link.dataset.workspacePath) {
    if (event.button === 0) void openWorkspaceLink(link.dataset.workspacePath, Number(link.dataset.line) || 0);
    return true;
  }
  const href = link.getAttribute('href');
  if (/^https?:/i.test(href) && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0 && typeof showBrowser === 'function') {
    showBrowser(true);
    void window.relayBrowser.open(href).catch(() => window.relayApp.openExternal(href));
  } else void window.relayApp.openExternal(href);
  return true;
}
chatLog.addEventListener('click', (event) => { if (event.button === 0) openMessageLink(event); });
chatLog.addEventListener('pointerdown', (event) => {
  const link = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey ? event.target.closest?.('a[href]') : null;
  const href = link && !link.dataset.workspacePath ? link.getAttribute('href') : '';
  if (/^https?:/i.test(href)) void window.relayBrowser?.preconnect?.(href)?.catch(() => {});
});
chatLog.addEventListener('auxclick', (event) => { if (event.button === 1) openMessageLink(event); });

chatLog.addEventListener('click', (event) => {
  const button = event.target.closest('.code-copy');
  if (!button) return;
  const code = button.closest('.chat-code')?.querySelector('code');
  if (code) void copyText(code.textContent, button);
});

// Export the visible conversation as Markdown.
document.getElementById('export-chat').addEventListener('click', () => {
  const sections = [['Chat', chatMessages], ['Code', messages]].filter(([, history]) => history.length).map(([name, history]) =>
    `## ${name}\n\n` + history.map((message) => `### ${message.role === 'user' ? 'You' : message.label || 'Assistant'}\n\n${message.promptText ?? message.content}`).join('\n\n'));
  if (!sections.length) {
    setChatStatus('There is nothing to export yet.');
    return;
  }
  const blob = new Blob([`# ${currentConversation.title}\n\n${sections.join('\n\n')}\n`], { type: 'text/markdown' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = (currentConversation.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'chat') + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
});

// Paste or drop files into the composer in Code mode.
function acceptFiles(files) {
  if (attachButton.hidden || !files.length) return false;
  for (const file of files) addAttachment(file);
  return true;
}
// Text pasted over these limits is attached as a file. What looks like code is named for its language.
const pasteLimit = { chars: 1000, lines: 15 };
const pastedCount = { text: 0, code: 0 };
function guessPastedKind(text) {
  const head = text.slice(0, 4000);
  const lines = head.split('\n');
  const by = [
    [/^\s*<!doctype html|^\s*<html[\s>]/i, 'html'],
    [/^#!.*\b(?:ba|z)?sh\b/, 'sh'],
    [/^\s*#include\s*[<"]/m, 'cpp'],
    [/^\s*(?:import\s+\w[\w.]*\s*$|from\s+[\w.]+\s+import\s|def\s+\w+\(.*\)\s*(?:->.*)?:|class\s+\w+(?:\(.*\))?:)/m, 'py'],
    [/^\s*package\s+\w+\s*$[\s\S]*\bfunc\s/m, 'go'],
    [/^\s*(?:fn\s+\w+\(|use\s+\w+::|let\s+mut\s)/m, 'rs'],
    [/^\s*(?:public|private|protected)?\s*(?:static\s+)?(?:class|interface)\s+\w+[\s\S]*\{|^\s*using\s+System/m, 'cs'],
    [/^\s*(?:SELECT|INSERT\s+INTO|UPDATE|CREATE\s+TABLE|ALTER\s+TABLE)\b[\s\S]*;\s*$/im, 'sql'],
    [/^\s*(?:import\s.+\sfrom\s|export\s+(?:default|const|function|class)|(?:const|let|var)\s+\w+\s*=|function\s+\w*\(|interface\s+\w+\s*\{)/m, 'js'],
    [/^\s*[.#]?[\w-][\w\s.#>:,-]*\{\s*$[\s\S]*:\s*[^;]+;/m, 'css'],
  ];
  if (/^\s*[{[]/.test(head) && (() => { try { JSON.parse(text); return true; } catch { return false; } })()) return { kind: 'code', ext: 'json' };
  if (/^\s*<!doctype html|^\s*<html[\s>]/i.test(head) || /^#!/.test(head)) return { kind: 'code', ext: by.find(([pattern]) => pattern.test(head))?.[1] ?? 'txt' };
  // Text with a snippet of code in it (a task list, a question, an article) is text: it is code only when most of its lines
  // look like code (indented, ending like a statement, a comment, or starting with a keyword).
  const used = lines.filter((line) => line.trim());
  const codeLine = /[;{}()[\]:,]\s*$|^\s{2,}\S|^\t|^\s*(?:\/\/|#|\/\*|\*|<\/?\w|@\w)|^\s*(?:def|class|import|from|return|if|elif|else|for|while|try|except|catch|finally|function|const|let|var|public|private|protected|static|fn|use|package|func|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|FROM|WHERE|ORDER|GROUP|HAVING|LIMIT|JOIN|LEFT|INNER|VALUES|SET|AND|OR)\b/;
  const codeLike = used.filter((line) => codeLine.test(line)).length;
  if (!used.length || codeLike / used.length < 0.6) return { kind: 'text', ext: 'txt' };
  for (const [pattern, ext] of by) if (pattern.test(head)) return { kind: 'code', ext };
  return used.length >= 5 ? { kind: 'code', ext: 'txt' } : { kind: 'text', ext: 'txt' };
}
promptField.addEventListener('paste', (event) => {
  const fromFiles = [...(event.clipboardData?.files ?? [])];
  const fromItems = fromFiles.length ? [] : [...(event.clipboardData?.items ?? [])]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(Boolean);
  const files = fromFiles.length ? fromFiles : fromItems;
  if (files.length && acceptFiles(files)) { event.preventDefault(); return; }
  // A long text (an article, a log, a block of code) becomes an attachment instead of filling the box, like in Claude Code.
  const pasted = files.length ? '' : event.clipboardData?.getData('text/plain') ?? '';
  if (pasted && !attachButton.hidden && (pasted.length >= pasteLimit.chars || pasted.split('\n').length >= pasteLimit.lines)) {
    const { kind, ext } = guessPastedKind(pasted);
    const file = new File([pasted], `Pasted ${kind} ${++pastedCount[kind]}.${ext}`, { type: 'text/plain' });
    file.pasted = { lines: pasted.replace(/\n$/, '').split('\n').length };
    event.preventDefault();
    addAttachment(file);
  }
});
composer.addEventListener('dragover', (event) => {
  if (attachButton.hidden || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  composer.classList.add('dropping');
});
composer.addEventListener('dragleave', (event) => {
  if (!composer.contains(event.relatedTarget)) composer.classList.remove('dropping');
});
composer.addEventListener('drop', (event) => {
  composer.classList.remove('dropping');
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  acceptFiles([...event.dataTransfer.files]);
});

// Status line under the composer: turns, steps, speed, tokens, cache and context use.
const turnStats = document.getElementById('turn-stats');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
// The model list kept as data (src/model-manifest.json, refreshed from the repository).
let modelManifest = null;
const readModelManifest = () => window.relayProviders?.manifest?.().then((manifest) => { modelManifest = manifest; }).catch(() => {});
void readModelManifest();
setInterval(readModelManifest, 60 * 60 * 1000);
// The size of a model's context window when a reply did not come with it, in T3 Code's order: what the provider or the
// model list says, else what an earlier reply of this model reported (any chat). Nothing is guessed from a name.
function knownContextWindow(provider, model) {
  const listed = provider === 'openrouter' && typeof openrouterInfo !== 'undefined' ? openrouterInfo[model]?.context
    : provider === 'venice' && typeof veniceInfo !== 'undefined' ? veniceInfo[model]?.context : null;
  if (listed) return listed;
  const id = String(model ?? '').replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  const entry = modelManifest?.providers?.[provider]?.find((item) => item.id === id || item.aliases?.includes(id));
  if (entry) return entry.contextWindow;
  const histories = [messages, chatMessages, ...conversations.flatMap((chat) => [chat.messages ?? [], chat.chatMessages ?? []])];
  return reportedContextWindow(histories, provider, model);
}
function statItem(icon, text, title) {
  const item = document.createElement('span');
  item.className = 'stat';
  if (title) item.title = title;
  if (icon) {
    const glyph = document.createElement('i');
    glyph.className = 'ph ' + icon;
    glyph.setAttribute('aria-hidden', 'true');
    item.append(glyph);
  }
  item.append(text);
  return item;
}
// The row under the composer keeps what matters most as it narrows: the context window and the tokens used go last,
// the turn count, speed and cache go first. With almost no room only the context window stays.
function fitTurnStats() {
  if (turnStats.hidden) return;
  const drops = [...turnStats.querySelectorAll('[data-drop]')].sort((a, b) => Number(a.dataset.drop) - Number(b.dataset.drop));
  for (const item of drops) item.removeAttribute('data-fit-hidden');
  turnStats.style.removeProperty('--stats-pad');
  const room = () => {
    const style = getComputedStyle(turnStats);
    return turnStats.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  };
  const need = () => {
    const shown = [...turnStats.children].filter((child) => child.getClientRects().length);
    return shown.length ? shown.at(-1).getBoundingClientRect().right - shown[0].getBoundingClientRect().left : 0;
  };
  for (const item of drops) {
    if (need() <= room() + 1) break;
    item.setAttribute('data-fit-hidden', '');
  }
  if (need() > room() + 1) turnStats.style.setProperty('--stats-pad', '100px');
}
new ResizeObserver(() => fitTurnStats()).observe(turnStats);
function renderTurnStats() {
  if (typeof refreshLimitRing === 'function') void refreshLimitRing();
  const history = currentHistory();
  const turns = history.filter((message) => message.role === 'user').length;
  const measured = history.filter((message) => message.role === 'assistant' && message.usage);
  if (!turns || !measured.length) {
    turnStats.hidden = true;
    syncContextPanel();
    return;
  }
  const last = measured.at(-1).usage;
  const steps = measured.reduce((sum, message) => sum + (message.usage.steps ?? 0), 0);
  const total = measured.reduce((sum, message) => sum + message.usage.input + message.usage.output, 0);
  const speed = last.generationMs >= 500 && last.output > 0 ? Math.round(last.output / (last.generationMs / 1000)) : 0;
  const groupA = document.createElement('span');
  groupA.className = 'stat-group';
  groupA.dataset.drop = '3';
  // Kept short so the line stays on one row: steps are mentioned only when there were some.
  groupA.append(statItem('ph-gauge', `${turns} ${turns === 1 ? 'turn' : 'turns'}${steps ? ` ${steps} ${steps === 1 ? 'step' : 'steps'}` : ''}`, `User turns and tool steps in this conversation: ${turns} ${turns === 1 ? 'turn' : 'turns'}, ${steps} ${steps === 1 ? 'step' : 'steps'}`));
  if (speed) { const item = statItem('', `${compact.format(speed)} tok/s`, 'Output speed of the last reply'); item.dataset.optional = '2'; item.dataset.drop = '2'; groupA.append(item); }
  const groupB = document.createElement('span');
  groupB.className = 'stat-group';
  const tokens = statItem('ph-database', `${compact.format(total)} tok`, `Tokens used in this conversation (last reply: ${new Intl.NumberFormat('en').format(last.input)} in, ${new Intl.NumberFormat('en').format(last.output)} out)`);
  tokens.dataset.drop = '4';
  groupB.append(tokens);
  if (Number.isFinite(last.cached) && last.cached !== null && last.cached >= 0 && last.input + last.cached > 0) {
    // Some providers count cached tokens inside the input total, others report them separately.
    const share = Math.min(100, Math.round(100 * last.cached / (last.cached > last.input ? last.input + last.cached : last.input)));
    const item = statItem('', `Cache ${share}%`, 'Cache hit: share of the last prompt served from the provider cache');
    item.dataset.optional = '1';
    item.dataset.drop = '1';
    groupB.append(item);
  }
  // With the statistics switched off (Settings > Appearance) nothing is shown here, the context left included.
  if (settingsControls['show-chat-stats']?.checked === false) {
    turnStats.replaceChildren();
    turnStats.hidden = true;
    syncContextPanel();
    return;
  }
  turnStats.replaceChildren(groupA, groupB);
  const windowSize = last.contextWindow ?? knownContextWindow(last.provider, last.model);
  const promptTokens = last.contextTokens || (last.cached > last.input ? last.input + last.cached : last.input) || 0;
  if (windowSize && promptTokens) {
    const percent = Math.min(100, Math.max(0, Math.round(100 * promptTokens / windowSize)));
    const ring = document.createElement('span');
    ring.className = 'context-ring';
    ring.style.setProperty('--used', 100 - percent + '%');
    ring.dataset.level = limitLevel(100 - percent);
    const item = statItem('', `${100 - percent}% left`, `Context window: ${100 - percent}% left. ${compact.format(promptTokens)} of ${last.contextWindow ? '' : '~'}${compact.format(windowSize)} tokens in the last prompt. ${autoCompactOn() ? 'Relay compacts it automatically at ${compact.format(autoCompactLimit(windowSize))} tokens. ' : ''}Type /compact to free space.`);
    item.prepend(ring);
    item.classList.add('stat-button');
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.setAttribute('aria-haspopup', 'dialog');
    item.title += ' Click for details.';
    item.addEventListener('click', () => toggleContextPanel());
    item.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleContextPanel(); } });
    turnStats.append(item);
  }
  turnStats.hidden = false;
  fitTurnStats();
  syncContextPanel();
}
settingsControls['show-chat-stats']?.addEventListener('change', () => renderTurnStats());
// The context details window: per-chat open state (off by default until clicked in that chat).
let contextPanel = null;
const contextCollapsedKey = 'relay-context-collapsed';
const contextChoices = [['auto', 'Auto (400K)'], [100000, '100K'], [200000, '200K'], [300000, '300K'], [600000, '600K'], ['off', 'Off']];
function ensureContextPanel() {
  if (contextPanel) return contextPanel;
  contextPanel = document.createElement('aside');
  contextPanel.id = 'context-panel';
  contextPanel.className = 'results-panel context-panel';
  contextPanel.setAttribute('aria-label', 'Context');
  contextPanel.hidden = true;
  const host = document.getElementById('chat-side-cards') ?? document.getElementById('results-panel').closest('main');
  const dock = document.getElementById('agents-dock');
  if (dock && dock.parentElement === host) host.insertBefore(contextPanel, dock);
  else host.append(contextPanel);
  return contextPanel;
}
function syncContextPanel() {
  const wanted = Boolean(currentConversation?.contextPanelOpen) && document.body.dataset.board !== 'on';
  if (!wanted) {
    if (contextPanel) contextPanel.hidden = true;
    return;
  }
  ensureContextPanel().hidden = false;
  renderContextPanel();
}
function contextBreakdown() {
  const history = currentHistory();
  const last = history.findLast((message) => message.role === 'assistant' && message.usage?.contextTokens);
  if (!last) return null;
  const used = last.usage.contextTokens;
  const windowSize = last.usage.contextWindow ?? knownContextWindow(last.usage.provider ?? last.provider, last.usage.model ?? last.model);
  if (!windowSize) return null;
  const messages = estimateContextMessages(history, used);
  const on = autoCompactOn();
  const limit = on ? autoCompactLimit(windowSize) : windowSize;
  return { used, windowSize, messages, other: Math.max(0, used - messages), buffer: Math.max(0, windowSize - limit), free: Math.max(0, limit - used), on, estimated: !last.usage.contextWindow };
}
function renderContextPanel() {
  if (!contextPanel || contextPanel.hidden) return;
  const data = contextBreakdown();
  const collapsed = Boolean(readLocal(contextCollapsedKey, false));
  contextPanel.toggleAttribute('data-collapsed', collapsed);
  const header = document.createElement('div');
  header.className = 'context-head';
  const head = document.createElement('h3');
  head.textContent = 'Context';
  const actions = document.createElement('div');
  actions.className = 'context-actions';
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'icon-button context-fold';
  fold.title = collapsed ? 'Show details' : 'Hide details';
  fold.setAttribute('aria-label', fold.title);
  fold.setAttribute('aria-expanded', String(!collapsed));
  fold.innerHTML = '<i class="ph ph-caret-down" aria-hidden="true"></i>';
  fold.addEventListener('click', () => {
    writeLocal(contextCollapsedKey, !collapsed);
    renderContextPanel();
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-button context-close';
  close.title = 'Hide';
  close.setAttribute('aria-label', 'Hide context');
  close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
  close.addEventListener('click', () => {
    if (currentConversation) currentConversation.contextPanelOpen = false;
    contextPanel.hidden = true;
    window.relaySideCards?.sync?.();
    if (typeof saveConversations === 'function') void saveConversations();
  });
  if (data) actions.append(fold);
  actions.append(close);
  header.append(head, actions);
  if (!data) {
    // The window's size is unknown: the tokens used are still worth showing.
    const used = currentHistory().findLast((message) => message.role === 'assistant' && message.usage?.contextTokens)?.usage.contextTokens;
    contextPanel.replaceChildren(header, Object.assign(document.createElement('p'), { className: 'results-empty',
      textContent: used ? compact.format(used) + ' tokens used' : 'Send a message to see what fills the context window.' }));
    return;
  }
  const percent = Math.min(100, Math.round(100 * data.used / data.windowSize));
  const summary = document.createElement('div');
  summary.className = 'ctx-summary';
  summary.innerHTML = '<b></b><span></span>';
  summary.firstChild.textContent = percent + '% used';
  summary.lastChild.textContent = compact.format(data.used) + ' / ' + (data.estimated ? '~' : '') + compact.format(data.windowSize);
  const segments = [['messages', data.messages], ['other', data.other], ['buffer', data.buffer], ['free', data.free]];
  const bar = document.createElement('div');
  bar.className = 'ctx-bar';
  for (const [name, value] of segments) { const part = document.createElement('i'); part.dataset.part = name; part.style.flexGrow = String(Math.max(value, 0)); bar.append(part); }
  if (collapsed) {
    contextPanel.replaceChildren(header, summary, bar);
    return;
  }
  const setting = document.createElement('label');
  setting.className = 'ctx-setting';
  setting.append(Object.assign(document.createElement('span'), { textContent: 'Auto-compact at' }));
  const select = document.createElement('select');
  const saved = data.on ? readLocal(autoCompactAtKey, 'auto') : 'off';
  for (const [value, label] of contextChoices) select.append(Object.assign(document.createElement('option'), { value: String(value), textContent: label, selected: String(value) === String(saved) }));
  select.addEventListener('change', () => {
    const value = select.value;
    writeLocal(autoCompactKey, value !== 'off');
    if (value !== 'off') writeLocal(autoCompactAtKey, value === 'auto' ? 'auto' : Number(value));
    renderContextPanel();
    renderTurnStats();
  });
  setting.append(select);
  const list = document.createElement('ul');
  list.className = 'ctx-list';
  const row = (part, label, value, hint) => {
    const item = document.createElement('li');
    if (part) { const dot = document.createElement('i'); dot.dataset.part = part; item.append(dot); }
    item.append(Object.assign(document.createElement('span'), { textContent: label, title: hint ?? '' }), Object.assign(document.createElement('b'), { textContent: compact.format(value) }), Object.assign(document.createElement('em'), { textContent: (100 * value / data.windowSize).toFixed(1) + '%' }));
    return item;
  };
  list.append(
    row('messages', 'Messages', data.messages, 'Your messages, assistant output tokens, tool calls and tool results'),
    row('other', 'System & tools', data.other, 'System prompt, tool definitions, MCP tools, attachments and memory'),
  );
  const rest = document.createElement('ul');
  rest.className = 'ctx-list ctx-rest';
  if (data.on) rest.append(row('buffer', 'Autocompact buffer', data.buffer, 'Space after the compaction point that is kept in reserve'));
  rest.append(row('free', 'Free space', data.free));
  contextPanel.replaceChildren(header, summary, bar, setting, list, rest);
}
function toggleContextPanel(force) {
  const open = typeof force === 'boolean' ? !force : !currentConversation?.contextPanelOpen;
  if (currentConversation) currentConversation.contextPanelOpen = open;
  syncContextPanel();
  if (open) window.relaySideCards?.reveal?.();
  else window.relaySideCards?.sync?.();
  if (typeof saveConversations === 'function') void saveConversations();
}
document.addEventListener('relay:conversation', syncContextPanel);
new MutationObserver(syncContextPanel).observe(document.body, { attributes: true, attributeFilter: ['data-board'] });
composer.addEventListener('workspace-mode', renderTurnStats);
renderTurnStats();

// Global shortcuts.
addEventListener('keydown', (event) => {
  const dialogOpen = document.querySelector('dialog[open]');
  if (event.key === 'Escape' && activeTurn && !dialogOpen && !document.querySelector(':popover-open')) {
    event.preventDefault();
    stopMessage.click();
    return;
  }
  if (!event.ctrlKey || event.altKey || event.metaKey || dialogOpen) return;
  const key = event.key.toLowerCase();
  if (key === 'n' && !event.shiftKey) {
    event.preventDefault();
    if (!newChat.disabled) newChat.click();
  } else if (key === 'n' && event.shiftKey) {
    event.preventDefault();
    if (!incognitoToggle.hidden && !incognitoToggle.disabled) incognitoToggle.click();
  } else if (key === 'b' && !event.shiftKey) {
    event.preventDefault();
    document.getElementById('toggle-sidebar').click();
  } else if (key === 'c' && event.shiftKey) {
    event.preventDefault();
    switchMode(composer.dataset.mode === 'chat' ? 'code' : 'chat');
  }
});
promptField.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowUp' && !promptField.value && !activeTurn && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    editLastMessage();
  }
});

// Greeting above the composer on an empty chat, depending on the time of day.
const greeting = document.getElementById('greeting');
let accountName = readLocal('relay.accountName.v1', '') || '';
// Twenty greetings: the time of day, or one of nineteen others. Each chat keeps the one it got, so the text does not jump while it is open.
const greetingVariants = [
  null, // the time of day
  ['Back at it'], ['Hey there'], ['What’s on your mind', '?'], ['Ready when you are'], ['Let’s build something'],
  ['How can I help', '?'], ['What are we making today', '?'], ['Welcome back'], ['Nice to see you'], ['Where should we start', '?'],
  ['Coffee and code', '?'], ['Let’s get to work'], ['What’s next', '?'], ['Got an idea', '?'], ['Let’s ship it'],
  ['Happy ' + new Date().toLocaleDateString('en', { weekday: 'long' })], ['Time to create'], ['Pick up where we left off', '?'], ['What shall we tackle', '?'],
];
const greetingPick = new WeakMap();
function greetingText() {
  const hour = new Date().getHours();
  const part = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'afternoon' : hour >= 18 && hour < 23 ? 'evening' : 'night';
  const words = { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Up late' };
  const remembered = settingsControls['use-memory'].checked && savedNotes
    .filter(note => note.scope === 'global' || note.scope === (composer.dataset.mode === 'code' ? 'code' : 'chat') || (composer.dataset.mode === 'code' && note.scope === 'project' && note.project === currentProject()))
    .map(note => /^(?:call me|my preferred name is|my name is|mów do mnie|mam na imię)\s+([\p{L}][\p{L}'’-]{0,39})[.!]?$/iu.exec(note.text)?.[1]).find(Boolean);
  const name = (document.getElementById('display-name').value || remembered || accountName).trim();
  const key = currentConversation ?? greeting;
  if (!greetingPick.has(key)) greetingPick.set(key, Math.floor(Math.random() * greetingVariants.length));
  const [text, end = ''] = greetingVariants[greetingPick.get(key)] ?? [words[part]];
  return (name ? `${text}, ${name}` : text) + end;
}
function swapGreeting(variant, wasHidden) {
  const firstShow = !greeting.dataset.variant || wasHidden;
  const changed = greeting.dataset.variant && greeting.dataset.variant !== variant;
  greeting.dataset.variant = variant;
  if ((!changed && !firstShow) || (typeof reducedMotion === 'function' && reducedMotion())) return;
  greeting.animate([
    { opacity: 0, transform: 'translateX(-14px)', clipPath: 'inset(0 100% 0 0)' },
    { opacity: 1, transform: 'translateX(0)', clipPath: 'inset(0 0% 0 0)' },
  ], { duration: 540, easing: 'cubic-bezier(.22, 1, .36, 1)' });
}
function renderGreeting() {
  const wasHidden = greeting.hidden;
  const empty = chatLog.hidden;
  greeting.hidden = !empty;
  if (!empty) return;
  if (currentConversation.incognito) {
    swapGreeting('incognito', wasHidden);
    const icon = document.createElement('i');
    icon.className = 'ph-fill ph-ghost';
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = 'Incognito chat';
    const note = document.createElement('small');
    note.textContent = 'Not saved to history, no memory and no access to your files. It disappears when you leave it.';
    greeting.replaceChildren(icon, label, note);
    return;
  }
  swapGreeting('normal', wasHidden);
  const text = document.createElement('span');
  text.textContent = greetingText();
  const mark = selectedModel ? modelMark(selectedModel, selectedProvider, 30) : null;
  greeting.replaceChildren(...(mark ? [mark] : []), text);
}
window.relayApp?.userName().then((name) => {
  const next = name || '';
  if (next !== accountName) {
    accountName = next;
    writeLocal('relay.accountName.v1', accountName);
    renderGreeting();
  }
}).catch(() => {});
document.getElementById('display-name').addEventListener('input', renderGreeting);
modelPicker.addEventListener('change', renderGreeting);
composer.addEventListener('workspace-mode', renderGreeting);
new MutationObserver(renderGreeting).observe(chatLog, { attributes: true, attributeFilter: ['hidden'], childList: true });
document.addEventListener('memory-changed', renderGreeting);
settingsControls['use-memory'].addEventListener('change', renderGreeting);
setInterval(renderGreeting, 60000);
renderGreeting();

// Under a reply that was cut short: a line that says so (stopped by the user, Relay restarted mid-run, or the run failed).
// Carrying on is done with the send button of the input box, which turns into a play button (see updateComposer and resumeInterrupted).
function showInterrupted(row, message) {
  row.querySelector(':scope > .run-interrupted')?.remove();
  const marker = document.createElement('div');
  marker.className = 'run-interrupted';
  marker.dataset.kind = message.interrupted;
  const label = document.createElement('span');
  label.className = 'run-interrupted-label';
  const icon = document.createElement('i');
  icon.className = 'ph ' + (message.interrupted === 'failed' ? 'ph-warning-circle' : message.interrupted === 'restarted' ? 'ph-arrow-clockwise' : 'ph-stop-circle');
  icon.setAttribute('aria-hidden', 'true');
  const title = document.createElement('b');
  title.textContent = message.interrupted === 'failed' ? 'Run failed' : 'Run interrupted';
  const why = document.createElement('span');
  const reason = message.interrupted === 'failed'
    ? (message.interruptedWhy || 'Something went wrong').split('\n')[0].slice(0, 120)
    : message.interrupted === 'restarted' ? 'Relay restarted' : 'Stopped by user';
  why.textContent = ' · ' + reason;
  label.append(icon, title, why);
  const rule = () => Object.assign(document.createElement('span'), { className: 'run-interrupted-rule' });
  marker.append(rule(), label, rule());
  row.append(marker);
}

// Carries on after an interrupted run, with the send button of the input box (it turns into a play button, see updateComposer).
// The interrupted message itself goes on, in place: its Thinking / steps come alive again and what the model writes next is
// added to it. Nothing is added to the chat (no "Continue" message, no new reply) and the "Run interrupted" line clears as soon as it resumes.
function resumeInterrupted() {
  if (activeTurn) return false;
  const last = currentHistory().at(-1);
  if (!(last?.role === 'assistant' && last.interrupted)) return false;
  const row = [...chatLog.children].findLast((item) => assistantMessagesByRow.get(item) === last);
  const body = row?.querySelector(':scope > .message-body');
  if (!body) return false;
  void submitPrompt({ resume: { message: last, view: { row, body } } });
  return true;
}

// What a resumed run starts from: the text, steps and results the message already has.
function seedResumedTurn(turn, message) {
  turn.reply = turn.resumeBase = String(message.content ?? '');
  turn.steps = (message.trajectory?.steps ?? []).map((step) => ({ ...step }));
  const keyed = (list, key) => new Map(list.filter((item) => item?.[key]).map((item) => [item[key], item]));
  if (message.files?.length) turn.sharedFiles = keyed(message.files, 'path');
  if (message.officeDocs?.length) turn.officeDocs = keyed(message.officeDocs, 'id');
  if (message.designs?.length) turn.designs = keyed(message.designs, 'id');
  if (message.visuals?.length) turn.visuals = [...message.visuals];
  if (message.widgets?.length) turn.widgets = [...message.widgets];
  turn.generatedImageCount = message.generatedImages?.length ?? 0;
}

// The folded "Worked for ..." line of the interrupted message becomes the live one again (dots, running clock) and its
// steps and Thinking block go back into the live activity under the text.
function reopenWork(turn) {
  const { row, body } = turn.response;
  row.querySelector(':scope > .run-interrupted')?.remove();
  let status = row.querySelector(':scope > .work-status');
  const earlier = status?.querySelector('.activity-list') ?? null;
  if (!status) {
    status = document.createElement('div');
    status.className = 'work-status';
    body.before(status);
  }
  turn.workStatus = status;
  turn.workDots = document.createElement('span');
  turn.workDots.className = 'work-dots';
  turn.workDots.dataset.phase = 'thinking';
  turn.workDots.setAttribute('aria-hidden', 'true');
  turn.workDots.append(...Array.from({ length: 3 }, () => document.createElement('i')));
  turn.workTime = document.createElement('span');
  status.replaceChildren(turn.workDots, turn.workTime);
  const list = showActivity(turn);
  if (earlier) list.replaceChildren(...earlier.childNodes);
  for (const block of list.querySelectorAll('.thinking-block')) {
    const text = block.querySelector('.thinking-text');
    if (text && (text.dataset.placeholder === 'true' || text.textContent.trim() === 'This model did not share its reasoning.')) {
      text.textContent = '';
      delete text.dataset.placeholder;
      block.dataset.hasText = 'false';
    }
  }
  turn.activitySteps = turn.steps?.length ?? 0;
  if (list.querySelector('[data-thinking-step]')) turn.thinkingTitle = 'Thinking';
  setActivityLine(turn, 'Thinking…', false);
}
