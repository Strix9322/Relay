// Pure helpers for the CLI agents (model lists, progress events). Split out of cli-agents.cjs so they can be tested.
const flashModel = 'gemini-3.8-flash';
const flashLevels = ['low', 'medium', 'high'];

function groupAntigravityModels(models) {
  const variants = models.filter(model => /^gemini-3\.8-flash-(low|medium|high)$/.test(model.id));
  if (!variants.length) return models;
  const grouped = {
    id: flashModel,
    displayName: 'Gemini 3.8 Flash',
    locked: variants.every(model => model.locked),
    reason: variants.every(model => model.locked) ? variants[0].reason : '',
    variants,
  };
  return models.flatMap(model => model === variants[0] ? [grouped] : variants.includes(model) ? [] : [model]);
}

function resolveAntigravityModel(entry, effort) {
  if (!entry || entry.locked || !entry.variants) return entry;
  const requested = entry.variants.find(model => model.id === flashModel + '-' + effort);
  if (requested) return requested;
  const available = entry.variants.filter(model => !model.locked);
  return available.find(model => model.id === flashModel + '-medium')
    || available[0];
}
const agents = {
  codex: { name: 'Codex', homeEnv: 'CODEX_HOME', homeDefault: '~/.codex' },
  claude: { name: 'Claude Code', homeEnv: 'CLAUDE_CONFIG_DIR', homeDefault: '~/.claude' },
  antigravity: { name: 'Antigravity', homeEnv: 'GEMINI_HOME', homeDefault: '~/.gemini' },
  xai: { name: 'Grok CLI', homeEnv: 'GROK_HOME', homeDefault: '~/.grok' },
};
const claudeFallbackModels = [
  { id: 'opus', displayName: 'Opus' },
  { id: 'sonnet', displayName: 'Sonnet' },
  { id: 'haiku', displayName: 'Haiku' },
];

// Agents report only the models the account may use. Models seen before (or known to exist) that are missing from the list
// stay visible with a lock, so it is clear they are gone with the plan. What was not seen for 90 days is forgotten.
const knownModels = {
  codex: [['gpt-6.3-astra', 'GPT-6.3-Astra'], ['gpt-6.2-sol', 'GPT-6.2-Sol'], ['gpt-6.2-astra', 'GPT-6.2-Astra'], ['gpt-6.1-terra', 'GPT-6.1 Terra'], ['gpt-6.1-sol', 'GPT-6.1-Sol'], ['gpt-6-astra', 'GPT-6-Astra'], ['gpt-6-sol', 'GPT-6-Sol'], ['gpt-6-luna', 'GPT-6-Luna'], ['gpt-5.6-luna', 'GPT-5.6-Luna']],
};
const lockedReason = 'Not available for your account or current plan.';
function withLocked(id, models, remembered = {}, now = Date.now()) {
  const seen = {};
  for (const [model, entry] of Object.entries(remembered)) if (now - entry.at < 90 * 86400000) seen[model] = entry;
  for (const model of models) if (!model.locked) seen[model.id] = { name: model.displayName, at: now };
  const listed = new Set(models.map((model) => model.id));
  const names = new Map([...(knownModels[id] ?? []), ...Object.entries(seen).map(([model, entry]) => [model, entry.name])]);
  return { seen, models: [...models, ...[...names].filter(([model]) => !listed.has(model)).map(([model, name]) => ({ id: model, displayName: name || model, locked: true, reason: lockedReason }))] };
}

function formatConnectorValue(value, limit = 6000) {
  if (value === undefined || value === null || value === '') return '';
  let text = '';
  if (typeof value === 'string') {
    text = value;
  } else if (Array.isArray(value) && value.every((part) => part && typeof part === 'object' && ('text' in part || part.type))) {
    text = value.map((part) => (typeof part.text === 'string' ? part.text : JSON.stringify(part))).join('\n');
  } else {
    try { text = JSON.stringify(value, null, 2); } catch { text = String(value); }
  }
  const clean = text.trim();
  if (!clean) return '';
  return clean.length > limit ? clean.slice(0, limit) + '…' : clean;
}

function connectorEvent(report, item, started) {
  // "ElevenLabs" and "Generate speech" instead of mcp__claude_ai_ElevenLabs__creative_generate_speech.
  const { describeCall } = require('./connectors.cjs');
  const described = describeCall(item);
  const tool = String(item.tool || 'tool').split('__').pop();
  const input = formatConnectorValue(item.input ?? item.arguments, 1200);
  const rawOutput = item.output ?? item.result?.content ?? item.result?.structuredContent ?? item.result;
  const output = !started ? formatConnectorValue(rawOutput, 6000) : '';
  report({ connector: { id: item.id, name: described.name, tool, toolTitle: described.tool,
    ...(input ? { input } : {}),
    ...(output ? { output } : {}),
    status: started ? 'Running' : item.error || item.result?.isError || item.status === 'failed' ? 'Failed' : 'Completed' } });
}

function reportWebSearch(report, query, started, failed = false) {
  const text = String(query ?? '').slice(0, 180);
  if (started) report({ searching: true, label: 'Using Web · Searching…', searchQuery: text });
  else report({ searchFinished: true, label: failed ? 'Using Web · Search Failed' : text ? `Using Web · Searched for “${text}”` : 'Using Web · Searched' });
}

module.exports = { withLocked, lockedReason, groupAntigravityModels, resolveAntigravityModel, connectorEvent, reportWebSearch, flashModel, flashLevels, agents, claudeFallbackModels };
