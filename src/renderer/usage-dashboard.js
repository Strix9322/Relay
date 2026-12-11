const usageDialog = document.getElementById('usage-dialog');
const usageHistory = document.getElementById('usage-history');
const usageMode = document.getElementById('usage-mode');
const usageProvider = document.getElementById('usage-provider');
const usageRange = document.getElementById('usage-range');
const usagePricing = document.getElementById('usage-pricing');
const usageRateForm = document.getElementById('usage-rate-form');
const usageRateModel = document.getElementById('usage-rate-model');
const usageLedgerKey = 'relay.usage.v1';
const usagePriceKey = 'relay.usage-rates.v1';
const usageDay = 86400000;
const usageTypeLabels = ['Uncached input', 'Cache read', 'Cache write', 'Output'];
const usageTypeColors = ['#3b82f6', '#10b981', '#f59e0b', '#f97316'];
const usageProviderColors = {
  claude: '#d97757', anthropic: '#d97757',
  deepseek: '#4d6bfe',
  antigravity: '#38bdf8', gemini: '#38bdf8',
  codex: '#10b981', openai: '#10b981',
  openrouter: '#a3e635',
  xai: '#e5e7eb', xai_api: '#e5e7eb',
  mistral: '#f97316',
  qwen: '#6366f1',
  local: '#94a3b8',
};
const usageColors = ['#3b82f6', '#10b981', '#f97316', '#eab308', '#06b6d4', '#ec4899'];
const usageColorForProvider = (id, index) => usageProviderColors[id] ?? usageColors[index % usageColors.length];
const usageCompact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const usageCurrency = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
const usageDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const usageClock = new Intl.DateTimeFormat('en', { hour: 'numeric' });
const usageRates = readLocal(usagePriceKey, {});
const persistedUsage = historyEnabled() ? readLocal(usageLedgerKey, null) : null;
let usageLedger = Array.isArray(persistedUsage) ? persistedUsage : [];
let usageTab = 'tokens';
let usageGrouping = 'model';
let usageChartObserver;

function usageNode(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function addUsageRecord(at, mode, provider, model, input, output, cached, cacheWrite, approximate = false) {
  if (!provider || !model || !Number.isFinite(at) || at < Date.now() - 91 * usageDay) return;
  const [uncached, read, write, generated] = usageTokenCounts({ input, cached, cacheWrite, output });
  usageLedger.push({ at, mode, provider, model, input: uncached, cached: read, cacheWrite: write, output: generated, approximate });
}

function persistUsageLedger() {
  usageLedger = usageLedger.filter(row => row.at >= Date.now() - 91 * usageDay).slice(-6000);
  if (historyEnabled()) writeLocal(usageLedgerKey, usageLedger);
}

if (persistedUsage === null && historyEnabled()) {
  for (const conversation of readLocal(historyKey, [])) {
    for (const [mode, entries] of [['chat', conversation.chatMessages], ['code', conversation.messages]]) {
      for (const { usage } of entries || []) {
        if (usage) addUsageRecord(usage.at ?? conversation.updatedAt, mode, usage.provider, usage.model,
          usage.input, usage.output, usage.cached, usage.cacheWrite, !usage.at);
      }
    }
  }
  usageLedger.sort((a, b) => a.at - b.at);
  persistUsageLedger();
}

// Replies of Antigravity and Grok saved before the cached part was counted into their input: added once, here and in the ledger.
(() => {
  let changed = false;
  for (const conversation of conversations) for (const { usage } of [...(conversation.chatMessages ?? []), ...(conversation.messages ?? [])]) {
    if (!usage || usage.whole || !['antigravity', 'xai'].includes(usage.provider)) continue;
    const fresh = usage.input ?? 0;
    usage.input = fresh + (usage.cached ?? 0) + (usage.cacheWrite ?? 0);
    usage.whole = true;
    changed = true;
    const row = usageLedger.find((entry) => entry.provider === usage.provider && entry.output === usage.output && Math.abs(entry.at - usage.at) < 15000);
    if (row) Object.assign(row, { input: fresh, cached: usage.cached ?? 0, cacheWrite: usage.cacheWrite ?? 0 });
  }
  if (!changed) return;
  persistUsageLedger();
  saveConversations();
})();

settingsControls['save-history'].addEventListener('change', () => {
  if (!historyEnabled()) localStorage.removeItem(usageLedgerKey);
  else persistUsageLedger();
});

// Titles, summaries, memory and panel questions cost tokens outside the chat turns: the main process reports them here.
window.relayAI?.onUsage?.((usage) => {
  const result = { inputTokens: usage.input, outputTokens: usage.output, cachedTokens: usage.cached, cacheWriteTokens: usage.cacheWrite };
  if (typeof trackProviderTokens === 'function') trackProviderTokens(usage.provider, result);
  recordUsageTurn(usage.provider, usage.model, 'code', result);
});

function recordUsageTurn(provider, model, mode, result) {
  addUsageRecord(Date.now(), mode === 'chat' ? 'chat' : 'code', provider, model,
    result.inputTokens, result.outputTokens, result.cachedTokens, result.cacheWriteTokens);
  persistUsageLedger();
  if (usageDialog.open && usageTab !== 'limits') drawUsageDashboard();
}

const usageModelName = row => modelDisplay(row.model, row.provider).label;
const usageProviderName = id => providerInfo[id]?.name ?? id;
const usageValues = (row, cost) => cost ? usageCosts(row, usageRates, referencePrices) : usageFields.map(key => row[key] ?? 0);
const usageSum = values => values.reduce((a, b) => a + b, 0);
const formatUsageCost = value => value > 0 && value < 0.01 ? '<$0.01' : usageCurrency.format(value);

function summarizeUsage(rows) {
  const tokens = [0, 0, 0, 0], costs = [0, 0, 0, 0];
  let unpriced = 0;
  for (const row of rows) {
    usageValues(row, false).forEach((value, index) => { tokens[index] += value; });
    const priced = usageValues(row, true);
    if (priced) priced.forEach((value, index) => { costs[index] += value; });
    else unpriced++;
  }
  return { tokens, costs, unpriced, count: rows.length };
}

function groupUsage(rows, keyFor) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

function refreshUsageFilters() {
  const was = usageProvider.value;
  const ids = new Set([...usageLedger.map(row => row.provider), ...agentStatuses.map(agent => agent.id),
    ...connectedProviders, 'local']);
  usageProvider.replaceChildren(new Option('All providers', 'all'),
    ...[...ids].sort((a, b) => usageProviderName(a).localeCompare(usageProviderName(b))).map(id => new Option(usageProviderName(id), id)));
  usageProvider.value = ids.has(was) ? was : 'all';
}

function drawUsageChart(canvas, start, end, groups, cost) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const format = cost ? usageCurrency : usageCompact;
  const period = end - start;
  const slots = period <= usageDay ? 6 : Math.round(period / usageDay);
  const values = [...groups.values()].map((rows) => {
    const points = Array(slots).fill(0);
    for (const row of rows) {
      const bucket = Math.min(slots - 1, Math.max(0, Math.floor((row.at - start) * slots / period)));
      points[bucket] += usageSum(usageValues(row, cost) || []);
    }
    return points;
  });
  const peak = Math.max(cost ? 1 : 10, ...values.flat());
  const left = 57, right = width - 11, top = 14, bottom = height - 28;
  const theme = getComputedStyle(canvas);
  ctx.font = '11px system-ui';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let line = 0; line <= 3; line++) {
    const y = bottom - line * (bottom - top) / 3;
    ctx.strokeStyle = theme.getPropertyValue('--line-strong').trim() || '#444';
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
    ctx.fillStyle = theme.getPropertyValue('--text-muted').trim() || '#aaa';
    ctx.fillText(format.format(peak * line / 3), left - 6, y);
  }
  ctx.textBaseline = 'top';
  for (const tick of [0, .5, 1]) {
    ctx.textAlign = tick === 0 ? 'left' : tick === 1 ? 'right' : 'center';
    ctx.fillText((slots === 6 ? usageClock : usageDate).format(start + period * tick), left + tick * (right - left), bottom + 8);
  }
  const keys = [...groups.keys()];
  values.forEach((data, series) => {
    const color = usageColorForProvider(keys[series], series);
    const points = data.map((value, index) => [left + index * (right - left) / (slots - 1), bottom - value * (bottom - top) / peak]);
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineTo(right, bottom); ctx.lineTo(left, bottom); ctx.closePath();
    ctx.fillStyle = color + '18';
    ctx.fill();
  });
}

function fillUsageRateForm(rows) {
  const previous = usageRateModel.value;
  const models = [...groupUsage(rows.filter(row => row.provider !== 'local'), usageRateKey).entries()];
  usageRateModel.replaceChildren(...models.map(([key, [row]]) =>
    new Option(usageProviderName(row.provider) + ' / ' + usageModelName(row), key)));
  if (models.some(([key]) => key === previous)) usageRateModel.value = previous;
  usagePricing.hidden = usageTab !== 'cost' || !models.length;
  loadUsageRates();
}

function loadUsageRates() {
  const rates = usageRates[usageRateModel.value];
  for (const key of usageFields) usageRateForm.elements[key].value = rates?.[key] ?? '';
}

function drawUsageDashboard() {
  usageChartObserver?.disconnect();
  const end = Date.now();
  const start = end - Number(usageRange.value) * usageDay;
  const rows = usageLedger.filter(row => row.at >= start && row.at <= end &&
    (usageMode.value === 'all' || usageMode.value === row.mode) &&
    (usageProvider.value === 'all' || usageProvider.value === row.provider));
  const cost = usageTab === 'cost';
  const format = cost ? formatUsageCost : value => usageCompact.format(value);
  const metric = item => usageSum(cost ? item.costs : item.tokens);
  const summary = summarizeUsage(rows);
  const total = metric(summary);
  const providers = [...groupUsage(rows, row => row.provider)]
    .sort((a, b) => metric(summarizeUsage(b[1])) - metric(summarizeUsage(a[1])));
  const series = new Map(providers);
  fillUsageRateForm(rows);

  const hero = usageNode('div', 'usage-overview');
  const overview = usageNode('section', 'usage-panel');
  const headline = cost && summary.unpriced === summary.count ? 'Unpriced' : format(total);
  overview.append(usageNode('p', 'usage-eyebrow', cost ? 'Estimated USD' : 'Processed tokens'),
    usageNode('strong', 'usage-headline', rows.length ? headline : '—'),
    usageNode('p', 'usage-description', rows.length ? countFormat.format(rows.length) + ' recorded turns' : 'No usage for this selection.'));
  providers.forEach(([id, providerRows], index) => {
    const item = usageNode('div', 'usage-provider-summary');
    const name = usageNode('span', 'usage-provider-name');
    const swatch = usageNode('i', 'usage-swatch');
    swatch.style.background = usageColorForProvider(id, index);
    const group = summarizeUsage(providerRows);
    name.append(swatch, providerMark(id, 16), document.createTextNode(usageProviderName(id)));
    item.append(name, usageNode('strong', '', cost && group.unpriced === group.count ? 'Unpriced' : format(metric(group))));
    overview.append(item);
  });
  const trend = usageNode('section', 'usage-panel usage-trend');
  trend.append(usageNode('h3', '', cost ? 'Cost over time' : 'Tokens over time'));
  const canvas = usageNode('canvas', 'usage-chart');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', cost ? 'Estimated costs by provider over the selected period' : 'Processed tokens by provider over the selected period');
  trend.append(canvas);
  hero.append(overview, trend);

  const types = usageNode('section', 'usage-panel usage-types');
  types.append(usageNode('h3', '', cost ? 'Cost by token type' : 'Tokens by type'));
  const stack = usageNode('div', 'usage-type-bar');
  const facts = usageNode('div', 'usage-type-facts');
  (cost ? summary.costs : summary.tokens).forEach((value, index) => {
    const color = usageTypeColors[index % usageTypeColors.length];
    const segment = usageNode('i', '');
    segment.style.background = color;
    segment.style.width = (total ? value / total * 100 : 0) + '%';
    stack.append(segment);
    const stat = usageNode('div', '');
    const caption = usageNode('small', '');
    const dot = usageNode('i', 'usage-swatch');
    dot.style.background = color;
    dot.style.marginRight = '6px';
    caption.append(dot, document.createTextNode(usageTypeLabels[index]));
    stat.append(caption, usageNode('strong', '', format(value)));
    facts.append(stat);
  });
  types.append(stack, facts);
  const totals = usageNode('section', 'usage-panel');
  totals.append(usageNode('h3', '', 'Token totals'));
  const totalsFacts = usageNode('div', 'usage-type-facts');
  const [uncached, cached, cacheWrite, output] = summary.tokens;
  const stats = [
    ['Processed', usageCompact.format(usageSum(summary.tokens))],
    ['Cached input', usageCompact.format(cached)],
    ['Uncached input', usageCompact.format(uncached)],
    ['Cache write', usageCompact.format(cacheWrite)],
    ['Output', usageCompact.format(output)],
  ];
  if (cost && summary.unpriced < summary.count) {
    const savings = rows.reduce((sum, row) => {
      const rates = usageModelRates(row, usageRates, referencePrices);
      if (!rates) return sum;
      const [input, read, write] = rates;
      return sum + ((row.cached ?? 0) * (input - read) + (row.cacheWrite ?? 0) * (input - write)) / 1e6;
    }, 0);
    stats.push(['Est. cache savings', formatUsageCost(savings)]);
  }
  for (const [label, value] of stats) {
    const stat = usageNode('div', '');
    stat.append(usageNode('small', '', label), usageNode('strong', '', value));
    totalsFacts.append(stat);
  }
  totals.append(totalsFacts);


  const breakdown = usageNode('section', 'usage-panel usage-breakdown');
  const heading = usageNode('header', '');
  const grouping = usageNode('select', '');
  grouping.setAttribute('aria-label', 'Group usage by');
  grouping.append(new Option('By model', 'model'), new Option('By day', 'day'));
  grouping.value = usageGrouping;
  grouping.addEventListener('change', () => { usageGrouping = grouping.value; drawUsageDashboard(); });
  heading.append(usageNode('h3', '', 'Breakdown'), grouping);
  const table = usageNode('table', '');
  const titles = table.createTHead().insertRow();
  for (const label of [usageGrouping === 'model' ? 'Model' : 'Day', 'Turns', 'Tokens', 'Est. cost', 'Share']) {
    const header = usageNode('th', '', label);
    header.scope = 'col';
    titles.append(header);
  }
  const list = [...groupUsage(rows, row => usageGrouping === 'model' ? usageRateKey(row) : new Date(row.at).toLocaleDateString('en-CA'))]
    .map(([key, entries]) => ({ key, entries, total: summarizeUsage(entries) }))
    .sort((a, b) => usageGrouping === 'day' ? b.key.localeCompare(a.key) : metric(b.total) - metric(a.total));
  const body = table.createTBody();
  for (const { entries, total: group } of list) {
    const row = body.insertRow();
    const first = entries[0];
    const label = row.insertCell();
    if (usageGrouping === 'model') label.append(modelMark(first.model, first.provider, 15, { byManufacturer: true }), document.createTextNode(' ' + usageModelName(first)));
    else label.textContent = usageDate.format(first.at);
    for (const value of [countFormat.format(group.count), usageCompact.format(usageSum(group.tokens)),
      group.unpriced === group.count ? 'Unpriced' : formatUsageCost(usageSum(group.costs)),
      total ? (metric(group) / total * 100).toFixed(1) + '%' : '—']) row.insertCell().textContent = value;
  }
  breakdown.append(heading, table);
  const notes = [];
  if (cost) notes.push('Estimates use your saved rates or OpenRouter’s base token prices, including for subscription usage.');
  if (summary.unpriced && cost) notes.push(countFormat.format(summary.unpriced) + ' turns excluded from the cost estimate because rates are missing.');
  if (rows.some(row => row.approximate)) notes.push('Older turns use their conversation’s last saved date.');
  if (!historyEnabled()) notes.push('Usage is kept for this session while chat history is off.');
  usageHistory.replaceChildren(hero, totals, types, breakdown, usageNode('p', 'usage-description', notes.join(' ')));
  usageChartObserver = new ResizeObserver(() => drawUsageChart(canvas, start, end, series, cost));
  usageChartObserver.observe(canvas);
}

function refreshUsageDashboard(force = false) {
  refreshUsageFilters();
  const limits = usageTab === 'limits';
  usageHistory.hidden = limits;
  usageList.hidden = !limits;
  usageRange.hidden = usageMode.hidden = limits;
  if (limits) {
    usagePricing.hidden = true;
    usageChartObserver?.disconnect();
    void renderUsage(force, usageProvider.value);
  } else {
    drawUsageDashboard();
    loadReferencePrices(force);
  }
}

for (const button of usageDialog.querySelectorAll('[data-usage-tab]')) button.addEventListener('click', () => {
  usageTab = button.dataset.usageTab;
  for (const tab of usageDialog.querySelectorAll('[data-usage-tab]')) tab.setAttribute('aria-pressed', String(button === tab));
  refreshUsageDashboard();
});
for (const filter of [usageProvider, usageMode, usageRange]) filter.addEventListener('change', () => refreshUsageDashboard());
usageRateModel.addEventListener('change', loadUsageRates);
usageRateForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!usageRateModel.value) return;
  usageRates[usageRateModel.value] = Object.fromEntries(usageFields.map(key => [key, Number(usageRateForm.elements[key].value)]));
  writeLocal(usagePriceKey, usageRates);
  refreshDisplayedCosts();
});
function openUsageDashboard() {
  usageDialog.showModal();
  void refreshUsageDashboard();
}
usageDialog.querySelector('[data-close-dialog]').addEventListener('click', () => usageDialog.close());
document.getElementById('sidebar-usage').addEventListener('click', openUsageDashboard);
usageRefresh.addEventListener('click', () => refreshUsageDashboard(true));
usageDialog.addEventListener('close', () => usageChartObserver?.disconnect());
loadReferencePrices();
