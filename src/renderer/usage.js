// Usage dialog: per-provider limits (5-hour / weekly windows), balances and this session's tokens.
const usageList = document.getElementById('usage-providers');
const usageRefresh = document.getElementById('usage-refresh');
const sessionByProvider = new Map();
const countFormat = new Intl.NumberFormat('en');

function trackProviderTokens(provider, result) {
  const entry = sessionByProvider.get(provider) ?? { input: 0, output: 0 };
  entry.input += result.inputTokens ?? 0;
  entry.output += result.outputTokens ?? 0;
  sessionByProvider.set(provider, entry);
}

function untilText(timestamp) {
  if (!timestamp) return '';
  const minutes = Math.round((timestamp - Date.now()) / 60000);
  if (minutes <= 0) return 'resets now';
  if (minutes < 60) return `resets in ${minutes}m`;
  if (minutes < 24 * 60) return `resets in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return 'resets ' + new Date(timestamp).toLocaleString('en', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function usageCard(id, name, subtitle) {
  const card = document.createElement('article');
  card.className = 'usage-card';
  card.dataset.provider = id;
  const header = document.createElement('header');
  const mark = document.createElement('span');
  mark.className = 'provider-row-mark';
  mark.append(providerMark(id, 18));
  const text = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = name;
  const small = document.createElement('small');
  small.textContent = subtitle ?? '';
  text.append(title, small);
  header.append(mark, text);
  card.append(header);
  return { card, small };
}

// Green from 50% left up, yellow below it, red from 15% down.
const limitLevel = (left) => left >= 50 ? 'low' : left > 15 ? 'mid' : 'high';
// Limits always say what is left, and the bar empties as they are used.
function limitRow(window) {
  const row = document.createElement('div');
  row.className = 'limit-row';
  const top = document.createElement('div');
  top.className = 'limit-top';
  const label = document.createElement('span');
  label.textContent = window.label;
  const value = document.createElement('span');
  value.className = 'limit-value';
  const used = Number.isFinite(window.usedPercent) ? Math.max(0, Math.min(100, window.usedPercent)) : null;
  value.textContent = window.valueText ?? (used === null ? '—' : Math.round(100 - used) + '% left');
  top.append(label, value);
  const bar = document.createElement('div');
  bar.className = 'limit-bar';
  const fill = document.createElement('i');
  fill.style.width = (used === null ? 0 : 100 - used) + '%';
  fill.dataset.level = limitLevel(100 - used);
  bar.append(fill);
  const reset = document.createElement('small');
  reset.textContent = untilText(window.resetsAt);
  row.append(top, bar, reset);
  return row;
}

function sessionLine(card, provider) {
  const entry = sessionByProvider.get(provider);
  if (!entry) return;
  const line = document.createElement('p');
  line.className = 'usage-session';
  line.textContent = `This session: ${countFormat.format(entry.input + entry.output)} tokens (${countFormat.format(entry.input)} in · ${countFormat.format(entry.output)} out)`;
  card.append(line);
}

let usageVersion = 0;
async function renderUsage(force = false, provider = 'all') {
  const version = ++usageVersion;
  usageRefresh.disabled = true;
  usageList.replaceChildren(Object.assign(document.createElement('p'), { className: 'modal-note', textContent: 'Checking limits…' }));
  await refreshProviders(force).catch(() => {});
  const cards = [];
  const agents = agentStatuses.filter((agent) => agent.enabled && agent.available && agent.authenticated);
  const agentCards = await Promise.all(agents.map(async (agent) => {
    const { card, small } = usageCard(agent.id, agent.displayName || agent.name, agent.detail.replace(/^Authenticated · /, ''));
    try {
      const info = await agentsApi.limits(agent.id);
      if (info.windows?.length) for (const window of info.windows) card.append(limitRow(window.group ? { ...window, label: window.group + ' · ' + window.label } : window));
      else card.append(Object.assign(document.createElement('p'), { className: 'usage-note', textContent: info.note ?? 'No limit data reported.' }));
      const notes = [];
      if (info.reached) notes.push(`Limit reached (${info.reached}).`);
      if (info.resets) notes.push(`${info.resets} free limit reset${info.resets === 1 ? '' : 's'} available in the Codex app.`);
      if (info.credits) notes.push(`Credits: ${info.credits}.`);
      if (!info.live && info.updatedAt) notes.push(`From your last reply, ${relativeTime(info.updatedAt)} ago.`.replace('Now ago', 'just now'));
      if (notes.length) card.append(Object.assign(document.createElement('p'), { className: 'usage-note', textContent: notes.join(' ') }));
    } catch (error) {
      card.append(Object.assign(document.createElement('p'), { className: 'usage-note error', textContent: aiError(error) }));
    }
    small.textContent ||= 'Subscription';
    sessionLine(card, agent.id);
    return card;
  }));
  cards.push(...agentCards);

  const apiStatuses = await providersApi.status().catch(() => []);
  const apiCards = await Promise.all(apiStatuses.filter((entry) => entry.configured).map(async (entry) => {
    const { card } = usageCard(entry.id, entry.name, 'API key · pay as you go');
    const info = await providersApi.balance(entry.id).catch((error) => ({ error: error.message }));
    const text = info.balance ? `Balance: ${info.balance}` : info.error ? info.error : 'No 5-hour or weekly limits; billed per token by the provider.';
    card.append(Object.assign(document.createElement('p'), { className: 'usage-note' + (info.error ? ' error' : ''), textContent: text }));
    sessionLine(card, entry.id);
    return card;
  }));
  cards.push(...apiCards);

  const local = usageCard('local', 'Ollama', 'Runs on this computer · no limits');
  sessionLine(local.card, 'local');
  cards.push(local.card);
  if (version !== usageVersion) return;
  const shown = cards.filter(card => provider === 'all' || card.dataset.provider === provider);
  usageList.replaceChildren(...shown);
  if (!shown.length) usageList.textContent = 'No limit data for this provider.';
  refreshUsageFilters();

  usageRefresh.disabled = false;
}


// Composer ring: the current model's 5-hour usage; click for 5-hour and weekly windows with resets.
const limitRing = document.getElementById('limit-ring');
const limitPopover = document.getElementById('limit-popover');
const limitBanner = document.getElementById('limit-banner');
const dismissedLimitKeys = new Set();
let autoResumeJob = null; // { key, provider, activeGroup, resetsAt, timer, poll, conv }
let ringInfo = null;
let ringVersion = 0;

function cancelAutoResume() {
  if (!autoResumeJob) return;
  clearTimeout(autoResumeJob.timer);
  clearInterval(autoResumeJob.poll);
  autoResumeJob = null;
}

function triggerAutoResume(job) {
  if (!job) return;
  cancelAutoResume();
  if (limitBanner) limitBanner.hidden = true;
  window.showToast?.('Limit reset — auto-resuming now…', { key: 'limit-resume', kind: 'info', duration: 5000 });
  if (typeof activeTurn !== 'undefined' && activeTurn) return;
  const draft = typeof promptField !== 'undefined' ? promptField?.value?.trim() : '';
  if (draft && typeof submitPrompt === 'function') {
    void submitPrompt();
    return;
  }
  if (typeof window.relayChatSend === 'function') {
    window.relayChatSend('Continue');
  }
}

function toggleAutoResume(key, provider, activeGroup, resetsAt) {
  if (autoResumeJob?.key === key) {
    cancelAutoResume();
    if (ringInfo?.provider === provider) updateLimitBanner(provider, activeGroup, antigravityGroupFor(ringInfo.info?.windows ?? [], ringModel().model), ringInfo.info);
    return;
  }
  cancelAutoResume();
  const job = { key, provider, activeGroup, resetsAt, timer: null, poll: null };
  const checkReset = async () => {
    if (autoResumeJob !== job) return;
    await refreshLimitRing();
    if (autoResumeJob !== job) return;
    const all = ringInfo?.provider === provider ? (ringInfo.info?.windows ?? []) : [];
    const pool = provider === 'antigravity' ? antigravityGroupFor(all, ringModel().model) : all;
    const stillHit = pool.some((w) => (Number.isFinite(w.usedPercent) && w.usedPercent >= 100) || w.status === 'rejected' || w.status === 'limited');
    if (!stillHit) triggerAutoResume(job);
  };
  if (Number.isFinite(resetsAt)) {
    const delay = Math.max(2000, Math.min(resetsAt - Date.now() + 2000, 2147483000));
    job.timer = setTimeout(() => void checkReset(), delay);
  }
  job.poll = setInterval(() => void checkReset(), 60000);
  autoResumeJob = job;
  window.showToast?.(resetsAt ? `Auto-resume armed (${untilText(resetsAt)}).` : 'Auto-resume armed — will continue when limit resets.', { key: 'limit-resume', kind: 'info', duration: 4000 });
  if (ringInfo?.provider === provider) updateLimitBanner(provider, activeGroup, antigravityGroupFor(ringInfo.info?.windows ?? [], ringModel().model), ringInfo.info);
}

let limitResetTimer = null;
let activeLimitHit = null;
function updateLimitBanner(provider, activeGroup, windows, info) {
  if (!limitBanner) return;
  clearTimeout(limitResetTimer);
  const list = Array.isArray(windows) ? windows : [];
  const hit = list.find((w) => /week/i.test(w.label) && ((Number.isFinite(w.usedPercent) && w.usedPercent >= 100) || w.status === 'rejected' || w.status === 'limited'))
    ?? list.find((w) => (Number.isFinite(w.usedPercent) && w.usedPercent >= 100) || w.status === 'rejected' || w.status === 'limited')
    ?? (info?.reached ? { label: /week/i.test(String(info.reached)) ? 'Weekly limit' : '5-hour limit', resetsAt: list[0]?.resetsAt ?? null } : null);
  if (!hit || (hit.resetsAt && hit.resetsAt <= Date.now())) {
    activeLimitHit = null;
    if (autoResumeJob && autoResumeJob.provider === provider && (!activeGroup || autoResumeJob.activeGroup === activeGroup)) {
      triggerAutoResume(autoResumeJob);
    }
    limitBanner.hidden = true;
    return;
  }
  // Look again right after the reset, so the banner goes away by itself.
  if (hit.resetsAt > Date.now()) limitResetTimer = setTimeout(() => void refreshLimitRing(), Math.min(hit.resetsAt - Date.now() + 3000, 2147483000));
  const key = `${provider}|${activeGroup || ''}|${hit.label}|${hit.resetsAt ?? ''}`;
  const isWeekly = /week/i.test(hit.label);
  activeLimitHit = { provider, activeGroup, label: hit.label, isWeekly, resetsAt: hit.resetsAt ?? null, key };
  if (dismissedLimitKeys.has(key)) {
    limitBanner.hidden = true;
    return;
  }
  const providerName = providerInfo[provider]?.name ?? provider;
  const scope = activeGroup ? `${providerName} · ${activeGroup}` : providerName;
  const kindText = isWeekly ? 'Weekly limit reached' : '5-hour limit reached';
  const resetText = hit.resetsAt
    ? [resetClock(hit.resetsAt), untilText(hit.resetsAt) && '(' + untilText(hit.resetsAt).replace('resets ', '') + ')'].filter(Boolean).join(' ')
    : 'Switch to another model or wait for the quota to reset.';

  limitBanner.dataset.kind = isWeekly ? 'weekly' : 'session';
  const iconWrap = document.createElement('span');
  iconWrap.className = 'limit-banner-icon';
  iconWrap.innerHTML = `<i class="ph-fill ph-${isWeekly ? 'warning-octagon' : 'hourglass-high'}" aria-hidden="true"></i>`;

  const copy = document.createElement('div');
  copy.className = 'limit-banner-text';
  const strong = document.createElement('strong');
  strong.textContent = kindText;
  strong.title = kindText;
  const small = document.createElement('small');
  small.textContent = `${scope} · ${resetText}`;
  small.title = small.textContent;
  copy.append(strong, small);

  const actions = document.createElement('div');
  actions.className = 'limit-banner-actions';
  const armed = autoResumeJob?.key === key;
  const resumeBtn = document.createElement('button');
  resumeBtn.type = 'button';
  resumeBtn.className = 'limit-banner-btn auto-resume';
  resumeBtn.setAttribute('aria-pressed', String(armed));
  resumeBtn.setAttribute('aria-label', 'Auto-resume');
  resumeBtn.title = armed ? 'Cancel auto-resume on limit reset' : 'Automatically resume when the limit resets';
  resumeBtn.innerHTML = `<i class="ph ph-${armed ? 'check-circle' : 'play-circle'}" aria-hidden="true"></i><span>${armed ? 'Auto-resume on' : 'Auto-resume'}</span>`;
  resumeBtn.addEventListener('click', () => toggleAutoResume(key, provider, activeGroup, hit.resetsAt ?? null));

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'limit-banner-btn primary';
  switchBtn.title = 'Switch model';
  switchBtn.setAttribute('aria-label', 'Switch model');
  switchBtn.innerHTML = '<i class="ph ph-arrows-left-right limit-action-icon" aria-hidden="true"></i><span>Switch model</span>';
  switchBtn.addEventListener('click', () => {
    if (typeof openModelMenu === 'function') void openModelMenu(undefined, document.getElementById('model-picker'));
    else document.getElementById('model-picker')?.click();
  });
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-button limit-banner-close';
  closeBtn.title = 'Dismiss';
  closeBtn.setAttribute('aria-label', 'Dismiss limit notification');
  closeBtn.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
  closeBtn.addEventListener('click', () => {
    dismissedLimitKeys.add(key);
    limitBanner.hidden = true;
  });
  const hasActiveChat = !document.getElementById('chat-log')?.hidden;
  actions.append(switchBtn, ...((hasActiveChat || armed) ? [resumeBtn] : []), closeBtn);

  limitBanner.replaceChildren(iconWrap, copy, actions);
  limitBanner.hidden = false;
}

window.relayCurrentLimitHit = (provider = ringModel().provider, model = ringModel().model) => {
  if (!activeLimitHit || activeLimitHit.provider !== provider) return null;
  if (provider === 'antigravity' && ringInfo?.provider === 'antigravity') {
    const own = antigravityGroupFor(ringInfo.info?.windows ?? [], model);
    const liveGroup = own[0]?.group ?? '';
    if (liveGroup && activeLimitHit.activeGroup && liveGroup !== activeLimitHit.activeGroup) {
      const stillHit = own.some((w) => ((Number.isFinite(w.usedPercent) && w.usedPercent >= 100) || w.status === 'rejected' || w.status === 'limited') && !(w.resetsAt && w.resetsAt <= Date.now()));
      if (!stillHit) return null;
    }
  }
  if (activeLimitHit.resetsAt && activeLimitHit.resetsAt <= Date.now()) {
    activeLimitHit = null;
    void refreshLimitRing();
    return null;
  }
  return activeLimitHit;
};
window.relayRevealLimitBanner = () => {
  if (!activeLimitHit || !limitBanner) return;
  dismissedLimitKeys.delete(activeLimitHit.key);
  if (ringInfo?.provider === activeLimitHit.provider) {
    const all = ringInfo.info?.windows ?? [];
    const pool = activeLimitHit.provider === 'antigravity' ? antigravityGroupFor(all, ringModel().model) : all;
    updateLimitBanner(activeLimitHit.provider, activeLimitHit.activeGroup, pool.length ? pool : all, ringInfo.info);
  }
  limitBanner.hidden = false;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    limitBanner.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
  }
};

// API models: the ring shows the credit left on the account. Only DeepSeek and OpenRouter let an API
// key read their balance; for other API providers there is nothing to show, so the ring is hidden.
const balanceCache = new Map();
async function showCreditsRing(provider, version) {
  const name = providerInfo[provider]?.name ?? provider;
  const supported = ['deepseek', 'openrouter', 'venice'].includes(provider);
  let balance = null;
  if (supported) {
    const cached = balanceCache.get(provider);
    if (cached && Date.now() - cached.at < 20000) balance = cached.value;
    else {
      // The last known credit is shown while the fresh one is read.
      const kept = limitCache.get('credit:' + provider);
      if (kept) paintCreditsRing(provider, supported, kept);
      balance = await providersApi.balance(provider).catch(() => null);
      balanceCache.set(provider, { at: Date.now(), value: balance });
      if (balance && !balance.error) keepLimits('credit:' + provider, balance);
      else if (!balance && kept) balance = kept;
    }
  }
  if (version !== ringVersion) return;
  paintCreditsRing(provider, supported, balance);
}

function paintCreditsRing(provider, supported, balance) {
  const name = providerInfo[provider]?.name ?? provider;
  if (!supported || !balance || balance.error || !Number.isFinite(balance.amount)) {
    ringInfo = { provider, info: { windows: [], live: true, note: !supported
      ? `${name} does not let Relay read the remaining credit. Check it on the provider's billing page.`
      : balance?.error ?? 'Add the API key in Settings → Providers to see the remaining credit.' } };
    if (limitPopover.matches(':popover-open')) renderLimitPopover();
    limitRing.hidden = true;
    return;
  }
  // Remaining credit as a share of the largest balance seen (or the key's own limit), so the ring
  // empties as credit is spent and refills after a top-up.
  const key = 'relay-balance-peak:' + provider;
  let peak = 0;
  try { peak = Number(localStorage.getItem(key)) || 0; } catch { /* no stored peak */ }
  const baseline = Math.max(peak, balance.amount, balance.limit ?? 0);
  try { localStorage.setItem(key, String(baseline)); } catch { /* not remembered */ }
  const left = baseline > 0 ? Math.max(0, Math.min(100, Math.round(100 * balance.amount / baseline))) : 0;
  const used = 100 - left;
  let text;
  try { text = new Intl.NumberFormat('en', { style: 'currency', currency: balance.currency || 'USD' }).format(balance.amount); }
  catch { text = `${balance.amount.toFixed(2)} ${balance.currency ?? ''}`.trim(); }
  const detail = `${name}: ${text} credit left`;
  ringInfo = { provider, info: { windows: [{ label: balance.label ?? 'Credit left', usedPercent: used, resetsAt: null, valueText: text + ' left' }], live: true,
    note: [
      balance.limit != null ? `Key limit: ${new Intl.NumberFormat('en', { style: 'currency', currency: balance.currency || 'USD' }).format(balance.limit)}.` : '',
    ].filter(Boolean).join(' ') || undefined } };
  if (limitPopover.matches(':popover-open')) renderLimitPopover();
  limitRing.hidden = false;
  limitRing.style.setProperty('--used', left + '%');
  // Few dollars left is a warning whatever the largest balance seen was (the first reading has no history).
  limitRing.dataset.level = balance.amount < 0.5 ? 'high' : balance.amount < 2 && limitLevel(left) === 'low' ? 'mid' : limitLevel(left);
  limitRing.title = detail;
  limitRing.setAttribute('aria-label', detail);
}

// The last limits of every provider are kept (also between starts): a chat shows its ring at once when it is opened,
// and the fresh numbers replace them when they arrive.
const limitCacheKey = 'relay-limits.v1';
const limitCache = (() => {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(limitCacheKey)) ?? {})); } catch { return new Map(); }
})();
function keepLimits(provider, info) {
  limitCache.set(provider, info);
  try { localStorage.setItem(limitCacheKey, JSON.stringify(Object.fromEntries(limitCache))); } catch { /* kept until Relay closes */ }
}
// A kept window that has reset since is empty again, and whatever was "reached" then is not known to be now.
function keptLimits(provider) {
  const info = limitCache.get(provider);
  if (!info?.windows) return info ?? null;
  const past = (window) => window.resetsAt && window.resetsAt <= Date.now();
  if (!info.windows.some(past)) return info;
  return { ...info, reached: undefined, windows: info.windows.map((window) => past(window) ? { ...window, usedPercent: 0, status: undefined, resetsAt: null } : window) };
}

// Right after the start the saved model counts, not the stand-in (Ollama) that is selected until it is restored.
function ringModel() {
  if (modelRestored) return { provider: selectedProvider, model: selectedModel };
  const saved = readStore('relay.model.v1', null);
  return { provider: saved?.provider ?? selectedProvider, model: saved?.model ?? selectedModel };
}

// Antigravity splits plan quotas across model groups (e.g. "Gemini Models" and "Claude and GPT models").
// Pick the group that matches the currently selected model so the composer ring tracks its exact pool.
function antigravityGroupFor(windows, modelId) {
  const list = windows ?? [];
  if (!list.length) return [];
  const display = (typeof agentModelNames !== 'undefined' ? agentModelNames.get('antigravity:' + modelId) : null) ?? modelId ?? '';
  const clean = String(display).replace(/-(?=[a-z\d])/g, ' ').replace(/ *[(].*$/, '').trim().toLowerCase();
  const hay = (clean + ' ' + String(modelId ?? '')).toLowerCase();
  const byModel = clean ? list.filter((w) => String(w.models ?? '').toLowerCase().includes(clean)) : [];
  if (byModel.length) return byModel;
  if (/\bgemini\b/i.test(hay)) {
    const g = list.filter((w) => /gemini/i.test(`${w.group ?? ''} ${w.models ?? ''}`));
    if (g.length) return g;
  }
  if (/\b(?:claude|opus|sonnet|haiku|gpt|codex|o[134])\b/i.test(hay)) {
    const g = list.filter((w) => /claude|gpt|opus|sonnet/i.test(`${w.group ?? ''} ${w.models ?? ''}`));
    if (g.length) return g;
  }
  const firstGroup = list[0]?.group;
  return firstGroup ? list.filter((w) => w.group === firstGroup) : list;
}

async function refreshLimitRing() {
  const version = ++ringVersion;
  const { provider, model: ringModelName } = ringModel();
  // Immediately hide any limit banner belonging to a different provider (e.g. after switching chats or models).
  if (activeLimitHit && activeLimitHit.provider !== provider) {
    activeLimitHit = null;
    if (limitBanner) limitBanner.hidden = true;
  }
  if (!['codex', 'claude', 'antigravity', 'xai'].includes(provider)) {
    updateLimitBanner(provider, '', [], null);
    if (!isCliAgent(provider) && provider !== 'local') {
      await showCreditsRing(provider, version);
      return;
    }
    // CLI agents without limit data and local models: show how full the context window is instead.
    const history = typeof currentHistory === 'function' ? currentHistory() : [];
    const last = history.findLast((message) => message.role === 'assistant' && message.usage)?.usage;
    const windowSize = (last && (last.contextWindow ?? knownContextWindow(last.provider, last.model))) ?? knownContextWindow(provider, ringModelName);
    const used = last?.contextTokens && windowSize ? Math.max(0, Math.min(100, Math.round(100 * last.contextTokens / windowSize))) : 0;
    const detail = last?.contextTokens && windowSize
      ? `Context window: ${100 - used}% left (${compact.format(Math.max(0, windowSize - last.contextTokens))} of ${compact.format(windowSize)} tokens)`
      : windowSize ? 'Context window: 100% left' : 'Context window: size not reported by the provider';
    ringInfo = { provider, info: { windows: [{ label: 'Context window', usedPercent: used, resetsAt: null }], live: true,
      note: `${detail}. ${providerInfo[provider]?.name ?? provider} does not report plan usage limits to Relay.` } };
    if (limitPopover.matches(':popover-open')) renderLimitPopover();
    limitRing.hidden = false;
    limitRing.style.setProperty('--used', 100 - used + '%');
    limitRing.dataset.level = limitLevel(100 - used);
    limitRing.title = detail;
    limitRing.setAttribute('aria-label', detail);
    return;
  }
  const kept = keptLimits(provider);
  if (kept) paintPlanRing(provider, ringModelName, kept);
  let info;
  try { info = await agentsApi.limits(provider); } catch { info = null; }
  if (info) keepLimits(provider, info);
  if (version !== ringVersion) return;
  // A read that failed leaves what is shown.
  if (info || !kept) paintPlanRing(provider, ringModelName, info);
}

function paintPlanRing(provider, ringModelName, info) {
  const allWindows = info?.windows ?? [];
  const own = provider === 'antigravity' ? antigravityGroupFor(allWindows, ringModelName) : allWindows;
  const activeGroup = provider === 'antigravity' ? (own[0]?.group ?? '') : '';
  const ringWindows = own.length ? own : allWindows;
  const fiveHour = ringWindows.find((window) => /5-hour|hour/i.test(window.label)) ?? ringWindows[0];
  // Keep every Antigravity quota group in the popover, while the ring reflects the currently selected model's pool.
  ringInfo = { provider, info, activeGroup };
  updateLimitBanner(provider, activeGroup, ringWindows, info);
  if (limitPopover.matches(':popover-open')) renderLimitPopover();
  if (!fiveHour || !Number.isFinite(fiveHour.usedPercent)) {
    limitRing.hidden = !info;
    limitRing.style.setProperty('--used', '100%');
    limitRing.dataset.level = 'none';
    limitRing.title = info?.note ?? 'Usage limits';
    limitRing.setAttribute('aria-label', limitRing.title);
    return;
  }
  const used = Math.max(0, Math.min(100, fiveHour.usedPercent));
  limitRing.hidden = false;
  limitRing.style.setProperty('--used', 100 - used + '%');
  limitRing.dataset.level = limitLevel(100 - used);
  limitRing.title = `${activeGroup ? activeGroup + ' · ' : ''}${fiveHour.label}: ${Math.round(100 - used)}% left${fiveHour.resetsAt ? ' · ' + untilText(fiveHour.resetsAt) : ''}`;
  limitRing.setAttribute('aria-label', limitRing.title);
}

function resetClock(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const sameDay = date.toDateString() === new Date().toDateString();
  return (sameDay ? 'Resets today at ' : 'Resets ') + date.toLocaleString('en', sameDay
    ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'long', hour: '2-digit', minute: '2-digit' });
}

function renderLimitPopover() {
  const wanted = ringModel().provider;
  const { provider, info, activeGroup } = ringInfo?.provider === wanted ? ringInfo : { provider: wanted };
  const heading = document.createElement('header');
  heading.append(providerMark(provider, 16), Object.assign(document.createElement('strong'), { textContent: providerInfo[provider]?.name ?? provider }));
  const windows = info?.windows ?? [];
  const makeRow = (window) => {
    const row = limitRow(window);
    const reset = row.querySelector('small');
    reset.textContent = [resetClock(window.resetsAt), untilText(window.resetsAt) && '(' + untilText(window.resetsAt).replace('resets ', '') + ')'].filter(Boolean).join(' ');
    return row;
  };
  const groupNames = [...new Set(windows.map((w) => w.group).filter(Boolean))];
  const content = [];
  if (groupNames.length > 1) {
    for (const groupName of groupNames) {
      const section = document.createElement('section');
      section.className = 'limit-group';
      const isActive = Boolean(activeGroup && groupName === activeGroup);
      if (isActive) section.dataset.active = 'true';
      const titleRow = document.createElement('div');
      titleRow.className = 'limit-group-head';
      const title = document.createElement('strong');
      title.textContent = groupName;
      titleRow.append(title);
      section.append(titleRow);
      const groupWindows = windows.filter((w) => w.group === groupName)
        .sort((a, b) => a.label.startsWith('5') === b.label.startsWith('5') ? 0 : a.label.startsWith('5') ? -1 : 1);
      for (const window of groupWindows) section.append(makeRow(window));
      content.push(section);
    }
  } else {
    for (const window of windows) content.push(makeRow(window));
  }
  const notes = [];
  if (!windows.length) notes.push(info ? info.note ?? info.detail ?? 'No limit data yet.' : 'Checking limits…');
  else if (provider === 'antigravity' && info.note) notes.push(info.note);
  if (info?.resets) notes.push(`${info.resets} free reset${info.resets === 1 ? '' : 's'} available.`);
  const footer = notes.length ? [Object.assign(document.createElement('p'), { className: 'usage-note', textContent: notes.join(' ') })] : [];
  limitPopover.replaceChildren(heading, ...content, ...footer);
}

limitRing.addEventListener('click', () => {
  if (limitPopover.matches(':popover-open')) { limitPopover.hidePopover(); return; }
  renderLimitPopover();
  const bounds = limitRing.getBoundingClientRect();
  // Keep the pop-up over the chat: the browser panel is a native layer that cannot show through it.
  const panel = document.getElementById('browser-panel');
  const rightEdge = !panel.hidden ? panel.getBoundingClientRect().left - 8 : innerWidth;
  limitPopover.style.right = Math.max(8, innerWidth - Math.min(bounds.right + 40, rightEdge)) + 'px';
  const spaceBelow = innerHeight - bounds.bottom - 16;
  if (spaceBelow >= 200) {
    limitPopover.style.top = (bounds.bottom + 8) + 'px';
    limitPopover.style.bottom = 'auto';
  } else {
    limitPopover.style.top = 'auto';
    limitPopover.style.bottom = (innerHeight - bounds.top + 8) + 'px';
  }
  limitPopover.showPopover({ source: limitRing });
  void refreshLimitRing();
});
limitPopover.addEventListener('toggle', () => limitRing.setAttribute('aria-expanded', String(limitPopover.matches(':popover-open'))));
modelPicker.addEventListener('change', () => void refreshLimitRing());
setInterval(() => { if (!document.hidden) void refreshLimitRing(); }, 5 * 60000);
void refreshLimitRing();
