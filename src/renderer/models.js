const aiService = window.relayAI;
const providersApi = window.relayProviders;
const agentsApi = window.relayAgents;
const cliAgentIds = ['codex', 'claude', 'antigravity', 'xai'];
const isCliAgent = (provider) => cliAgentIds.includes(provider);
let agentStatuses = [];
const agentModelNames = new Map();
const modelPicker = document.getElementById('model-picker');
const modelMenu = document.getElementById('model-menu');
const activeModel = document.getElementById('active-model');
const modelRail = document.getElementById('model-rail');
// The sources are one row, so the mouse wheel moves along it.
modelRail.addEventListener('wheel', (event) => { if (modelRail.scrollWidth <= modelRail.clientWidth || !event.deltaY) return; event.preventDefault(); modelRail.scrollLeft += event.deltaY; }, { passive: false });
const modelSearch = document.getElementById('model-search');
const modelList = document.getElementById('model-list');
const modelStatus = document.getElementById('model-status');
const refreshButton = document.getElementById('refresh-models');
const downloadName = document.getElementById('download-name');
const downloadButton = document.getElementById('download-model');
const cancelDownload = document.getElementById('cancel-download');
const downloadProgress = document.getElementById('download-progress');
const downloadStatus = document.getElementById('download-status');

const providerInfo = {
  local: { name: 'Ollama (local)', short: 'Local', icon: 'ph-desktop-tower' },
  codex: { name: 'Codex', short: 'Codex', logo: '../../logos/chatgpt.png', agent: true },
  claude: { name: 'Claude Code', short: 'Claude', logo: '../../logos/anthropic.png', agent: true },
  antigravity: { name: 'Antigravity', short: 'Antigravity', logo: '../../logos/antigravity.png', agent: true },
  openai: { name: 'OpenAI', logo: '../../logos/openai.png' },
  anthropic: { name: 'Anthropic', logo: '../../logos/anthropic.png' },
  gemini: { name: 'Google Gemini', short: 'Gemini', logo: '../../logos/gemini.svg' },
  xai: { name: 'Grok CLI', short: 'Grok', logo: '../../logos/xai.png', mono: true, agent: true },
  xai_api: { name: 'xAI (Grok API)', short: 'xAI', logo: '../../logos/xai.png', mono: true },
  deepseek: { name: 'DeepSeek', logo: '../../logos/deepseek.svg' },
  qwen: { name: 'Alibaba Qwen', short: 'Qwen', logo: '../../logos/qwen.png' },
  moonshot: { name: 'Moonshot AI (Kimi)', short: 'Kimi', logo: '../../logos/vendors/moonshot.svg', mono: true },
  zhipu: { name: 'Z.AI / Zhipu (GLM)', short: 'Z.AI', logo: '../../logos/vendors/zai.svg', mono: true },
  tencent: { name: 'Tencent Hunyuan', short: 'Tencent', logo: '../../logos/vendors/tencent.svg' },
  minimax: { name: 'MiniMax', short: 'MiniMax', logo: '../../logos/vendors/minimax.svg' },
  bytedance: { name: 'ByteDance (Seed)', short: 'ByteDance', logo: '../../logos/vendors/bytedance.svg' },
  baidu: { name: 'Baidu (ERNIE)', short: 'Baidu', logo: '../../logos/vendors/baidu.svg' },
  stepfun: { name: 'StepFun', short: 'StepFun', logo: '../../logos/vendors/stepfun.svg' },
  yi: { name: '01.AI (Yi)', short: '01.AI', monogram: 'Yi' },
  mistral: { name: 'Mistral', logo: '../../logos/mistral.svg' },
  meta: { name: 'Meta Llama', short: 'Meta', logo: '../../logos/vendors/meta.svg' },
  amazon: { name: 'Amazon Nova', short: 'Nova', logo: '../../logos/vendors/nova.svg' },
  microsoft: { name: 'GitHub / Azure AI', short: 'Azure', logo: '../../logos/vendors/microsoft.svg' },
  cohere: { name: 'Cohere', logo: '../../logos/vendors/cohere.svg' },
  perplexity: { name: 'Perplexity', logo: '../../logos/vendors/perplexity.svg' },
  nvidia: { name: 'NVIDIA NIM', short: 'NVIDIA', logo: '../../logos/vendors/nvidia.svg' },
  upstage: { name: 'Upstage (Solar)', short: 'Upstage', logo: '../../logos/vendors/upstage.svg', mono: true },
  ai21: { name: 'AI21 Labs (Jamba)', short: 'AI21', logo: '../../logos/vendors/ai21.svg', mono: true },
  inception: { name: 'Inception (Mercury)', short: 'Inception', monogram: 'In' },
  inflection: { name: 'Inflection AI (Pi)', short: 'Inflection', logo: '../../logos/vendors/inflection.svg', mono: true },
  liquid: { name: 'Liquid AI (LFM)', short: 'Liquid', logo: '../../logos/vendors/liquid.svg', mono: true },
  nous: { name: 'Nous Research', short: 'Nous', logo: '../../logos/vendors/nous.svg', mono: true },
  aionlabs: { name: 'Aion Labs', short: 'Aion', logo: '../../logos/vendors/aionlabs.svg', mono: true },
  groq: { name: 'Groq', logo: '../../logos/groq.svg' },
  cerebras: { name: 'Cerebras', monogram: 'Cb' },
  sambanova: { name: 'SambaNova', monogram: 'SN' },
  together: { name: 'Together AI', short: 'Together', monogram: 'To' },
  fireworks: { name: 'Fireworks AI', short: 'Fireworks', monogram: 'Fw' },
  deepinfra: { name: 'DeepInfra', monogram: 'DI' },
  huggingface: { name: 'Hugging Face', short: 'HF', logo: '../../logos/vendors/huggingface.svg' },
  hyperbolic: { name: 'Hyperbolic', monogram: 'Hy' },
  novita: { name: 'Novita AI', short: 'Novita', monogram: 'Nv' },
  siliconflow: { name: 'SiliconFlow', monogram: 'SF' },
  chutes: { name: 'Chutes AI', short: 'Chutes', monogram: 'Ch' },
  baseten: { name: 'Baseten', monogram: 'Bt' },
  venice: { name: 'Venice AI', short: 'Venice', logo: '../../logos/venice.svg', mono: true },
  openrouter: { name: 'OpenRouter', logo: '../../logos/openrouter.svg' },
  custom: { name: 'Custom OpenAI-Compatible', short: 'Custom', icon: 'ph-plugs-connected' },
};

let selectedModel = '';
let selectedProvider = 'local';
let modelRestored = false; // the saved model is chosen a moment after the start, when its provider has answered
let menuTab = 'favorites';
let connectedProviders = [];
// Installed agents that cannot be used right now (not running, not signed in): shown greyed with a lock.
let lockedProviders = [];
const lockReason = (id) => agentStatuses.find((agent) => agent.id === id)?.detail ?? 'Unavailable.';
let downloadId = null;
let activeIndex = -1;
const catalogs = new Map();
const loading = new Map();

function aiError(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

// Ollama models can be hidden from the model list (Settings → Providers → Ollama).
const localModelsHidden = () => readStore('relay.localModelsHidden.v1', false) === true;
const withLocal = (ids) => localModelsHidden() ? ids : ['local', ...ids];

function readStore(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is optional. */ }
}
const legacyFlashLevel = (provider, model) => provider === 'antigravity'
  ? /^gemini-3\.8-flash-(low|medium|high)$/.exec(model)?.[1] : undefined;
const sameModel = (a, b) => a.provider === b.provider && a.model === b.model;
let favorites = [];
for (const entry of readStore('relay.favorites.v1', [])) {
  if (!entry?.provider || !entry?.model || entry.provider === 'groq') continue;
  const model = legacyFlashLevel(entry.provider, entry.model) ? 'gemini-3.8-flash' : entry.model;
  const favorite = { ...entry, model };
  if (!favorites.some(item => sameModel(item, favorite))) favorites.push(favorite);
}
const isFavorite = (entry) => favorites.some((item) => sameModel(item, entry));
function toggleFavorite(entry) {
  favorites = isFavorite(entry) ? favorites.filter((other) => !sameModel(other, entry)) : [...favorites, entry].slice(0, 30);
  writeStore('relay.favorites.v1', favorites);
}
// Models turned off under Settings → Providers: they stay usable where already chosen, but the picker leaves them out.
const hiddenModels = new Set(readStore('relay.hiddenModels.v1', []));
const isModelHidden = (provider, model) => hiddenModels.has(provider + ':' + model);
function setModelsHidden(provider, models, hidden) {
  for (const model of models) hiddenModels[hidden ? 'add' : 'delete'](provider + ':' + model);
  writeStore('relay.hiddenModels.v1', [...hiddenModels]);
}

const acronyms = { gpt: 'GPT', ai: 'AI', oss: 'OSS', vl: 'VL', moe: 'MoE', it: 'IT', r1: 'R1', v3: 'V3', qwq: 'QwQ' };
function titleWord(word) {
  const lower = word.toLowerCase();
  if (acronyms[lower]) return acronyms[lower];
  if (brandWords[lower]) return brandWords[lower];
  if (/^\d/.test(word) || /^o\d/.test(lower)) return lower;
  return word[0].toUpperCase() + word.slice(1);
}

const brandWords = { deepseek: 'DeepSeek', openai: 'OpenAI', xai: 'xAI', glm: 'GLM', llama: 'Llama', qwen: 'Qwen' };

function prettyRemote(id, keepRelease = false) {
  let name = id.split('/').at(-1).replace(/:free$/, ' (free)').replace(/-latest$/, '');
  name = name.replace(keepRelease ? /-(?:20\d{6}|\d{4}-\d{2}-\d{2})$/ : /-(?:20\d{6}|\d{4}-\d{2}-\d{2}|\d{4})$/, '');
  if (/^claude-/.test(name)) {
    // claude-opus-4-5 → Claude Opus 4.5; claude-3-7-sonnet → Claude Sonnet 3.7
    const parts = name.split('-').slice(1);
    const family = parts.find((part) => /^[a-z]+$/.test(part)) ?? '';
    const version = parts.filter((part) => /^\d+$/.test(part)).join('.');
    return ['Claude', titleWord(family || ''), version].filter(Boolean).join(' ');
  }
  if (/^gpt-/i.test(name)) {
    const [, version, ...rest] = name.split('-');
    return ['GPT-' + version, ...rest.map(titleWord)].join(' ');
  }
  if (/^o\d/i.test(name)) return name;
  return name.split('-').map(titleWord).join(' ').replace(/(\d) (\d)/g, '$1.$2');
}

// An API id such as "deepseek-flash" always means the vendor's newest release and does not say which. The public OpenRouter list
// does (deepseek/deepseek-v4.1-flash-1214), so the name is built from the newest listed release of that line: "DeepSeek V4.1 Flash 1214".
// Without the list the name is just the id's own words.
function releaseName(provider, id) {
  if (provider !== 'deepseek' || typeof referencePrices === 'undefined' || !referencePrices) return null;
  const isVersion = (part) => /^v?\d+(?:\.\d+)?$/.test(part);
  const words = id.toLowerCase().split('-').filter((word) => word !== 'deepseek');
  const version = words.find(isVersion);
  const variants = /^(?:exp|vision|free|distill|preview|extended|thinking)$/;
  let best = null;
  for (const key of referencePrices.keys()) {
    if (!key.startsWith('deepseek/') || key.includes(':')) continue;
    const slug = key.slice(9);
    const parts = slug.split('-');
    // (A lone digit is the dotted version of the same id, written with a dash.)
    if (parts[0] !== 'deepseek' || parts.some((part) => /^\d$/.test(part)) || !words.every((word) => parts.includes(word))) continue;
    if (parts.some((part) => variants.test(part) && !words.includes(part))) continue;
    const slugVersion = parts.find(isVersion);
    if (version && slugVersion !== version) continue;
    const date = /^\d{4}$/.test(parts.at(-1)) ? Number(parts.at(-1)) : 0;
    const rank = [parseFloat(String(slugVersion ?? '').replace(/^v/, '')) || 0, date, -parts.length];
    const newer = !best || rank.find((value, i) => value !== best.rank[i]) > best.rank[rank.findIndex((value, i) => value !== best.rank[i])];
    if (newer) best = { slug, rank };
  }
  return best ? prettyRemote(best.slug, true) : null;
}

// A GGUF file name as a model name: "Qwen3.5-9B-MTP-Q4_K_M.gguf" is "Qwen3.5 9B". Packing details (quantisation,
// speculative decoding, makers' tags) are left out.
function prettyGguf(file) {
  const packing = /^(?:i?q\d\w*|bf16|f16|f32|k|m|s|xs|xl|nl|ud|imat(?:rix)?|mtp|gguf|it|instruct|chat|qat|eagle3|a\d+b)$/i;
  const words = file.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '').replace(/[-.](?:i?q\d(?:_\w+)*|bf16|f16)$/i, '')
    .split(/[-_]/).filter((word) => word && !packing.test(word));
  return words.map((word) => (/^\d+(?:\.\d+)?[bm]$/i.test(word) ? word.toUpperCase() : brandWords[word.toLowerCase()] ?? word.charAt(0).toUpperCase() + word.slice(1))).join(' ') || file;
}

function prettyLocal(name) {
  if (/\.gguf$/i.test(name)) return prettyGguf(name.split('/').at(-1));
  const [family, tag = ''] = name.split('/').at(-1).split(':');
  const qwen = /^(?:relay-)?qwen([\d.]*(?:-[\w-]+)?)$/i.exec(family);
  const size = tag.match(/(?:^|[-_])(\d+(?:\.\d+)?[bm])(?=$|[-_])/i)?.[1];
  const known = { 'qwen3:4b-instruct': 'Qwen3-4B-Instruct-2507', 'relay-qwen3:4b-direct': 'Qwen3-4B (Relay Direct)' };
  if (known[name.toLowerCase()]) return known[name.toLowerCase()];
  if (qwen) return ['Qwen' + qwen[1], size?.toUpperCase()].filter(Boolean).join('-');
  return [family.split(/[-_]/).map(titleWord).join(' '), size?.toUpperCase()].filter(Boolean).join(' ');
}

// ----- Model logos by name, and OpenRouter prices, kinds and estimates -----
const vendorLogos = {
  openai: ['../../logos/openai.png'], anthropic: ['../../logos/anthropic.png'], google: ['../../logos/gemini.svg'], deepseek: ['../../logos/deepseek.svg'],
  mistralai: ['../../logos/mistral.svg'], qwen: ['../../logos/qwen.png'], 'x-ai': ['../../logos/xai.png', true], openrouter: ['../../logos/openrouter.svg'],
  meta: ['../../logos/vendors/meta.svg'], 'meta-llama': ['../../logos/vendors/meta.svg'], nvidia: ['../../logos/vendors/nvidia.svg'],
  microsoft: ['../../logos/vendors/microsoft.svg'], cohere: ['../../logos/vendors/cohere.svg'], perplexity: ['../../logos/vendors/perplexity.svg'],
  moonshotai: ['../../logos/vendors/moonshot.svg', true], 'z-ai': ['../../logos/vendors/zai.svg', true], minimax: ['../../logos/vendors/minimax.svg'],
  amazon: ['../../logos/vendors/amazon.svg', true], bytedance: ['../../logos/vendors/bytedance.svg'], 'bytedance-seed': ['../../logos/vendors/bytedance.svg'],
  tencent: ['../../logos/vendors/tencent.svg'], baidu: ['../../logos/vendors/baidu.svg'], liquid: ['../../logos/vendors/liquid.svg', true],
  stepfun: ['../../logos/vendors/stepfun.svg'], nousresearch: ['../../logos/vendors/nous.svg', true], ai21: ['../../logos/vendors/ai21.svg', true],
  'aion-labs': ['../../logos/vendors/aionlabs.svg', true], upstage: ['../../logos/vendors/upstage.svg', true], inflection: ['../../logos/vendors/inflection.svg', true],
  alibaba: ['../../logos/vendors/alibaba.svg'], thinkingmachines: null,
  xiaomi: ['../../logos/vendors/xiaomi.svg'], recraft: ['../../logos/vendors/recraft.svg', true], 'black-forest-labs': ['../../logos/vendors/bfl.svg', true],
  inclusionai: ['../../logos/vendors/ling.svg'], sakana: ['../../logos/vendors/sakana.svg'], morph: ['../../logos/vendors/morph.svg'], krea: ['../../logos/vendors/krea.svg', true],
  fireworks: ['../../logos/vendors/fireworks.svg'], 'ibm-granite': ['../../logos/vendors/ibm.svg', true], ibm: ['../../logos/vendors/ibm.svg', true], rekaai: ['../../logos/vendors/reka.svg', true],
  relace: ['../../logos/vendors/relace.svg', true], typesafe: ['../../logos/vendors/typesafe.svg', true], reflection: ['../../logos/vendors/reflection.svg'],
  perceptron: ['../../logos/vendors/perceptron.svg', true], 'inference-net': ['../../logos/vendors/inference.svg', true],
};
// When the vendor prefix is unknown or missing, the model's own name decides.
const familyPatterns = [
  [/\b(?:gpt|chatgpt|o[134](?:-|\b)|davinci|whisper|dall-e)/, 'openai'], [/claude/, 'anthropic'], [/gemini|gemma|palm|imagen|veo/, 'google'],
  [/llama/, 'meta'], [/qwen|qwq/, 'qwen'], [/deepseek/, 'deepseek'], [/mistral|mixtral|codestral|ministral|magistral|pixtral|devstral/, 'mistralai'],
  [/grok/, 'x-ai'], [/kimi/, 'moonshotai'], [/\bglm|zai/, 'z-ai'], [/minimax/, 'minimax'], [/nemotron/, 'nvidia'], [/command|\baya\b/, 'cohere'],
  [/sonar/, 'perplexity'], [/\bphi-?\d/, 'microsoft'], [/\bnova\b/, 'amazon'], [/ernie/, 'baidu'], [/hunyuan/, 'tencent'], [/\bseed/, 'bytedance'],
  [/\bstep-?\d/, 'stepfun'], [/hermes/, 'nousresearch'], [/jamba/, 'ai21'],
  [/\bmimo\b|mimo-/, 'xiaomi'], [/\bflux\b|flux-/, 'black-forest-labs'], [/granite/, 'ibm'], [/\b(?:ling|ring)-\d/, 'inclusionai'], [/recraft/, 'recraft'],
  [/\baion\b/, 'aion-labs'], [/\bamazon\b/, 'amazon'], [/\bmeta\b/, 'meta'], [/\bgoogle\b/, 'google'], [/\bmicrosoft\b/, 'microsoft'], [/\bcohere\b/, 'cohere'], [/\bperplexity\b/, 'perplexity'], [/\bdeepseek\b/, 'deepseek'], [/\bnvidia\b/, 'nvidia'], [/\bmistral\b/, 'mistralai'], [/\bmoonshot\b/, 'moonshotai'], [/\bzai\b|\bz-ai\b/, 'z-ai'], [/\balibaba\b/, 'alibaba'], [/\bnous\b/, 'nousresearch'], [/\bai21\b/, 'ai21'], [/\bupstage\b/, 'upstage'], [/\binflection\b/, 'inflection'], [/\bliquid\b/, 'liquid'], [/\bstepfun\b/, 'stepfun'], [/\bbytedance\b/, 'bytedance'], [/\btencent\b/, 'tencent'], [/\bbaidu\b/, 'baidu'],
];
function logoFor(vendor, name) {
  const clean = String(vendor ?? '').replace(/^~/, '').toLowerCase();
  if (clean in vendorLogos) { const entry = vendorLogos[clean]; return entry ? { logo: entry[0], mono: entry[1] === true } : null; }
  const family = familyPatterns.find(([pattern]) => pattern.test(String(name).toLowerCase()))?.[1];
  const entry = family && vendorLogos[family];
  return entry ? { logo: entry[0], mono: entry[1] === true } : null;
}
function monogramMark(label, size) {
  const letter = document.createElement('span');
  letter.className = 'model-logo-letter';
  letter.textContent = (String(label).replace(/^[^a-z0-9]+/i, '')[0] ?? '?').toUpperCase();
  let hash = 0;
  for (const char of String(label)) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  letter.style.setProperty('--hue', hash);
  letter.style.width = letter.style.height = size + 'px';
  letter.setAttribute('aria-hidden', 'true');
  return letter;
}

let openrouterInfo = {};
let veniceInfo = {};
let openrouterBalance = null;
const openrouterView = { kind: 'text', price: 'all', sort: 'popular' };
const kindLabels = { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio' };
// A typical chat reply: about 3K tokens in (context included) and 800 tokens out.
// A picture model with no price per text token is paid by the picture: its zeros do not make it free.
const paidByPicture = (info) => info?.kind === 'image' && !info.prompt && !info.completion;
const typicalReply = (info) => !paidByPicture(info) && Number.isFinite(info?.prompt) && Number.isFinite(info?.completion) ? 3000 * info.prompt + 800 * info.completion : null;
function money(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '$0';
  if (value >= 100) return '$' + value.toFixed(0);
  if (value >= 10) return '$' + Number(value.toFixed(1));
  if (value >= 1) return '$' + Number(value.toFixed(2));
  return '$' + value.toFixed(value >= 0.1 ? 2 : value >= 0.01 ? 3 : 4).replace(/0+$/, '').replace(/\.$/, '');
}
const perMillion = (value) => Number.isFinite(value) ? value * 1e6 : null;
function priceText(info) {
  if (info?.variable) return 'Varies';
  if (paidByPicture(info)) return info.imageOutput ? `${money(perMillion(info.imageOutput))} / M image tokens` : info.image ? `${money(info.image)} / image` : 'Paid per image';
  if (!info || !Number.isFinite(info.prompt) || !Number.isFinite(info.completion)) return '';
  if (info.prompt === 0 && info.completion === 0) return 'Free';
  return `${money(perMillion(info.prompt))} / ${money(perMillion(info.completion))}`;
}
function priceBucket(info) {
  const out = paidByPicture(info) ? perMillion(info.imageOutput || NaN) : perMillion(info?.completion);
  if (!Number.isFinite(out)) return 'unknown';
  if (out === 0 && info.prompt === 0) return 'free';
  return out <= 1 ? 'low' : out <= 5 ? 'mid' : out <= 15 ? 'high' : 'premium';
}
function priceTitle(info) {
  const lines = [];
  if (info.name) lines.push(info.name);
  if (info.variable) lines.push('Price depends on the model the router picks.');
  if (paidByPicture(info)) lines.push('Price: ' + priceText(info));
  else if (Number.isFinite(info.prompt)) lines.push(`Input ${money(perMillion(info.prompt))} · Output ${money(perMillion(info.completion))} per 1M tokens`);
  if (Number.isFinite(info.context)) lines.push(`Context ${info.context >= 1e6 ? (info.context / 1e6).toFixed(info.context % 1e6 ? 1 : 0) + 'M' : Math.round(info.context / 1000) + 'K'} tokens`);
  return lines.join('\n');
}

// DeepSeek's models drop the repeated "DeepSeek" prefix (the whale logo already says whose they are) while keeping the release number (e.g. V4.1 Flash 1214).
// OpenRouter's models drop their maker's brand word the same way when the maker's logo stands beside them:
// "Gemini Helium" → "Helium", "Mistral 5 Nano" → "5 Nano", "Claude Opus 5.5" → "Opus 5.5".
const openrouterBrands = {
  google: /^gemini\s+/i, mistralai: /^mistral\s+/i, anthropic: /^claude\s+/i, 'x-ai': /^grok\s+/i, moonshotai: /^kimi\s+/i,
  minimax: /^minimax\s+/i, 'z-ai': /^glm\s+/i, qwen: /^qwen\s+/i, amazon: /^amazon\s+/i, cohere: /^cohere\s+/i, baidu: /^ernie\s+/i,
};
function modelDisplay(name, provider = 'local') {
  const shown = modelDisplayFull(name, provider);
  if (provider === 'openrouter' && shown?.label && shown.logo) {
    const vendor = String(name).split('/')[0].replace(/^~/, '').toLowerCase();
    const brand = openrouterBrands[vendor];
    const label = brand ? shown.label.replace(brand, '').trim() : shown.label;
    if (label && label !== shown.label) return { ...shown, label: label[0].toUpperCase() + label.slice(1) };
  }
  if (!shown?.label || !/deepseek/i.test(String(name) + ' ' + provider)) return shown;
  const label = shown.label.replace(/^deepseek[\s:\-]+(?:deepseek[\s\-]+)?/i, '').trim();
  return label ? { ...shown, label } : shown;
}
function modelDisplayFull(name, provider = 'local') {
  if (!name) return { label: 'Choose model', logo: null };
  if (provider === 'local') {
    const qwen = /qwen/i.test(name);
    const family = qwen ? null : logoFor('', name);
    return { label: prettyLocal(name), logo: qwen ? '../../logos/qwen.png' : family?.logo ?? null, mono: family?.mono, icon: qwen || family ? null : 'ph-desktop-tower' };
  }
  const info = providerInfo[provider] ?? {};
  if (provider === 'antigravity') {
    // Antigravity offers models of several makers: each shows its maker's mark, its own ones keep Antigravity's.
    const label = agentModelNames.get(provider + ':' + name) ?? prettyRemote(name);
    const maker = logoFor('', name) ?? logoFor('', label);
    return { label, logo: maker?.logo ?? info.logo, mono: maker ? maker.mono : info.mono };
  }
  if (isCliAgent(provider)) return { label: agentModelNames.get(provider + ':' + name) ?? prettyRemote(name), logo: info.logo, mono: info.mono };
  if (provider === 'openrouter') {
    const vendor = name.includes('/') ? name.split('/')[0].replace(/^~/, '') : '';
    const known = logoFor(vendor, name);
    const detail = openrouterInfo[name];
    return { label: detail?.name || prettyRemote(name, vendor === 'deepseek'), logo: known?.logo ?? null, mono: known?.mono, vendor, monogram: !known && vendor ? vendor : null };
  }
  if (provider === 'venice') {
    const vendor = name.includes('/') ? name.split('/')[0].replace(/^~/, '') : '';
    const detail = veniceInfo[name];
    const label = detail?.name || releaseName(provider, name) || prettyRemote(name);
    const known = logoFor(vendor, name) ?? logoFor('', label);
    return { label, logo: known?.logo ?? null, mono: known?.mono, vendor, monogram: !known ? (vendor || label) : null };
  }
  return { label: releaseName(provider, name) ?? prettyRemote(name), logo: info.logo, mono: info.mono, vendor: '' };
}

function providerMark(provider, size = 18) {
  const info = providerInfo[provider] ?? {};
  if (info.logo) {
    const image = document.createElement('img');
    image.src = info.logo;
    image.alt = '';
    image.width = image.height = size;
    image.className = 'model-logo' + (info.mono ? ' mono' : '');
    return image;
  }
  if (info.monogram) return monogramMark(info.monogram, size);
  const icon = document.createElement('i');
  icon.className = `ph ${info.icon ?? 'ph-cube'} model-logo-icon`;
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

// A model's own family logo (e.g. Qwen) when known, otherwise its provider's mark.
function modelMark(name, provider, size = 16, { byManufacturer = false } = {}) {
  const display = modelDisplay(name, provider);
  const vendor = name.includes('/') ? name.split('/')[0] : '';
  const mark = byManufacturer ? logoFor(vendor, name) ?? display : display;
  const { logo, mono, monogram } = mark;
  if (!logo && monogram) return monogramMark(monogram, size);
  if (!logo) return providerMark(provider, size);
  const image = document.createElement('img');
  image.src = logo;
  image.alt = '';
  image.width = image.height = size;
  image.className = 'model-logo' + (mono ? ' mono' : '');
  return image;
}

// The model mark lets a few familiar names stay compact in the picker.
function shortModelName(label) {
  const text = String(label ?? '');
  const stripped = text.replace(/^(?:GPT|Gemini|Claude|Muse)[\s-]+(?=\S)/i, '');
  return stripped === text ? text : stripped.replace(/(?<=[\d.])-(?=[A-Za-z])/g, ' ');
}

function renderModelLabel(element, name, qualifier = '', provider = 'local') {
  const { label, logo, mono, monogram } = modelDisplay(name, provider);
  element.classList.add('model-label');
  element.replaceChildren();
  // Every model has a mark: its maker's logo, the first letter of its maker, or its provider's mark.
  if (name) {
    if (logo) {
      const mark = document.createElement('img');
      mark.src = logo;
      mark.alt = '';
      mark.className = 'model-logo' + (mono ? ' mono' : '');
      element.append(mark);
    } else if (monogram) element.append(monogramMark(monogram, 18));
    else element.append(providerMark(provider));
  }
  const text = document.createElement('span');
  // Every thinking level has its own colour, cooler to hotter as the model thinks more.
  const ultracode = qualifier.endsWith(' · Ultracode');
  if (ultracode) qualifier = qualifier.slice(0, -12);
  const fast = qualifier.endsWith(' Fast');
  if (fast) qualifier = qualifier.slice(0, -5);
  const level = /^ (Off|Minimal|Low|Medium|High|Extra High|Max|Persistent|Ultra)$/.exec(qualifier)?.[1].toLowerCase().replace('extra high', 'xhigh');
  if (level) {
    const effort = document.createElement('span');
    effort.className = 'effort-' + level;
    effort.textContent = qualifier.trim();
    text.append(label, effort);
  } else text.textContent = label + qualifier;
  // Fast and Ultracode each sit in their own tag, so turning them on or off can slide just that word.
  const tag = (kind, prefix, word) => {
    const wrap = document.createElement('span');
    wrap.className = 'model-tag';
    wrap.dataset.tag = kind;
    if (prefix) {
      const dot = document.createElement('span');
      dot.className = 'model-tag-dot';
      dot.textContent = prefix;
      wrap.append(dot);
    }
    const shine = document.createElement('span');
    shine.className = 'model-' + kind;
    shine.textContent = word;
    wrap.append(shine);
    text.append(wrap);
  };
  if (fast) tag('fast', '·', 'Fast');
  if (ultracode) tag('ultracode', '·', 'Ultracode');
  element.append(text);
}

// The full model name is shown while the prompt keeps room to type; when it gets squeezed the name folds into the icon.
const promptRoom = 160;
const measureContext = document.createElement('canvas').getContext('2d');
// How wide the typed text is on one line (a line break never fits on one).
function promptTextWidth(prompt) {
  const value = prompt.value;
  if (!value) return 0;
  if (value.includes('\n')) return Infinity;
  const style = getComputedStyle(prompt);
  measureContext.font = style.font;
  return measureContext.measureText(value).width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + (parseFloat(style.textIndent) || 0) + 2;
}
// The label's resting margin, read while the name is fully shown.
let unfoldedMargin = null;
// The prompt's width with the full name shown, also while the name is folded or still moving.
function unfoldedPromptRoom(composer, prompt, text) {
  const width = text.getBoundingClientRect().width;
  const margin = parseFloat(getComputedStyle(text).marginLeft);
  if (!composer.hasAttribute('data-model-short') && Math.abs(width - text.scrollWidth) < 1) unfoldedMargin = margin;
  return prompt.getBoundingClientRect().width + width - text.scrollWidth + margin - (unfoldedMargin ?? margin);
}
// Whether the name has finished folding or unfolding.
function modelLabelSettled() {
  const text = modelPicker.querySelector('#active-model > span:last-child:not(.model-switch-slot)');
  if (!text) return true;
  const width = text.getBoundingClientRect().width;
  return modelPicker.closest('[data-model-short]') ? width < 1 : Math.abs(width - text.scrollWidth) < 1;
}
// Whether the typed text fits on the prompt's one line as it is now.
function promptFitsLine() {
  const prompt = document.getElementById('prompt');
  return promptTextWidth(prompt) <= prompt.clientWidth;
}
function fitModelPicker() {
  const composer = modelPicker.closest('.composer');
  const prompt = document.getElementById('prompt');
  if (!composer || !prompt || !composer.getClientRects().length) return;
  const text = modelPicker.querySelector('#active-model > span:last-child:not(.model-switch-slot)');
  // Only a model with a mark can fold into it.
  if (!text || !modelPicker.querySelector('.model-logo, .model-logo-icon, .model-logo-letter')) { composer.removeAttribute('data-model-short'); return; }
  // Dictated words take the box's place: a long dictation folds the name like long typing does, and it stays folded.
  if (composer.classList.contains('dictating-preview')) { if (composer.hasAttribute('data-grown')) composer.setAttribute('data-model-short', ''); return; }
  // While typing, the name folds as soon as the text no longer fits beside it on one line, and comes back as soon as it does.
  const typed = promptTextWidth(prompt);
  if (typed) { composer.toggleAttribute('data-model-short', typed > unfoldedPromptRoom(composer, prompt, text)); return; }
  const room = prompt.getBoundingClientRect().width;
  const folded = composer.hasAttribute('data-model-short');
  // The name unfolds only when the prompt would still keep its room with it back; folding and unfolding never chase each other.
  composer.toggleAttribute('data-model-short', folded ? room < promptRoom + text.scrollWidth + 16 : room < promptRoom - 10);
}
let fitQueued = false;
const queueFitModelPicker = () => { if (!fitQueued) { fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitModelPicker(); }); } };
{
  const toolbar = modelPicker.closest('.toolbar');
  if (toolbar) new ResizeObserver(queueFitModelPicker).observe(toolbar);
  modelPicker.addEventListener('transitionend', (event) => { if (event.propertyName === 'width') queueFitModelPicker(); });
  // Decided in the same frame as the keystroke, before the prompt could wrap to a second line.
  document.getElementById('prompt')?.addEventListener('input', fitModelPicker);
  // The prompt is also emptied or filled from code (after a send, on a draft, on a chat switch), which fires no input event: the name
  // must unfold again then, not stay folded until the window is resized.
  const promptField = document.getElementById('prompt');
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  if (promptField && valueSetter?.set) {
    Object.defineProperty(promptField, 'value', {
      configurable: true,
      enumerable: valueSetter.enumerable,
      get() { return valueSetter.get.call(this); },
      set(next) { valueSetter.set.call(this, next); queueFitModelPicker(); },
    });
  }
}

function supportsFast() {
  return selectedProvider === 'codex' && agentStatuses.find(agent => agent.id === 'codex')
    ?.models?.some(model => model.id === selectedModel && !model.locked && model.fast);
}

function fastEnabled() {
  return supportsFast() && document.getElementById('codex-fast').checked;
}

function supportsUltracode() {
  return selectedProvider === 'claude' && agentStatuses.find(agent => agent.id === 'claude')
    ?.models?.some(model => model.id === selectedModel && !model.locked && model.ultracode);
}

function ultracodeEnabled() {
  return supportsUltracode() && document.getElementById('claude-ultracode').checked;
}

function updatePickerLabel() {
  const fast = document.getElementById('reasoning-fast');
  fast.parentElement.hidden = !supportsFast();
  fast.checked = fastEnabled();
  modelMenu.classList.toggle('fast-enabled', fast.checked);
  const ultracode = document.getElementById('reasoning-ultracode');
  ultracode.parentElement.hidden = !supportsUltracode();
  ultracode.checked = ultracodeEnabled();
  modelMenu.classList.toggle('ultracode-enabled', ultracode.checked);
  // A tag that was just switched off fades while the label narrows over it, then the label is drawn without it.
  labelSlide?.cancel();
  const on = { fast: fast.checked, ultracode: ultracode.checked };
  const sameModel = drawnLabel.model === selectedModel && drawnLabel.provider === selectedProvider;
  const text = activeModel.lastElementChild;
  const leaving = sameModel && !reducedMotion() ? [...activeModel.querySelectorAll('.model-tag')].filter(tag => !on[tag.dataset.tag]) : [];
  if (text && leaving.length) {
    const timing = { duration: 360, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'forwards' };
    leaving.forEach((tag) => {
      const w = Math.ceil(tag.getBoundingClientRect().width);
      const ml = getComputedStyle(tag).marginLeft;
      tag.style.overflow = 'hidden';
      tag.classList.replace('tag-enter', 'tag-leave') || tag.classList.add('tag-leave');
      labelSlide = tag.animate([
        { width: w + 'px', marginLeft: ml, opacity: 1 },
        { width: '0px', marginLeft: '0px', opacity: 0 },
      ], timing);
    });
    labelSlide.onfinish = () => { labelSlide = null; drawPickerLabel(); };
    labelSlide.oncancel = () => { labelSlide = null; };
  } else drawPickerLabel();
}

// The label's width eases with the same curve as the model name itself, so a tag comes and goes together with it.
const slideLabel = (text, from, to) => text.animate([{ width: from + 'px' }, { width: to + 'px' }], { duration: 360, easing: 'cubic-bezier(.22, 1, .36, 1)' });
let labelSlide = null;
let activeModelAnim = null;
let activeModelCleanup = null;
let pendingLabelRedraw = false;
let drawnLabel = { model: null, provider: null, tags: [], effortText: '', effortClass: '', effortIndex: -1, effortWidth: 0, html: '' };
function clearActiveModelAnim() {
  const cleanup = activeModelCleanup;
  activeModelCleanup = null;
  if (activeModelAnim) {
    for (const anim of Array.isArray(activeModelAnim) ? activeModelAnim : [activeModelAnim]) {
      try { anim?.cancel(); } catch { /* already finished */ }
    }
    activeModelAnim = null;
  }
  cleanup?.();
}
function modelListDirection(prevProvider, prevModel, nextProvider, nextModel) {
  const rows = [...document.querySelectorAll('#model-list .model-option')];
  const findInRows = (p, m) => rows.findIndex((row) => row.dataset.provider === p && row.dataset.model === m);
  let a = findInRows(prevProvider, prevModel), b = findInRows(nextProvider, nextModel);
  if (a >= 0 && b >= 0 && a !== b) return b > a ? 1 : -1;
  a = favorites.findIndex((f) => f.provider === prevProvider && f.model === prevModel);
  b = favorites.findIndex((f) => f.provider === nextProvider && f.model === nextModel);
  if (a >= 0 && b >= 0 && a !== b) return b > a ? 1 : -1;
  if (prevProvider === nextProvider) {
    const list = catalogs.get(nextProvider) ?? [];
    a = list.indexOf(prevModel);
    b = list.indexOf(nextModel);
    if (a >= 0 && b >= 0 && a !== b) return b > a ? 1 : -1;
  }
  return 1;
}
function drawPickerLabel() {
  // Don't interrupt an in-flight model switch slide when async refreshThinking() finishes shortly after for the same model.
  if (activeModelAnim && drawnLabel.model === selectedModel && drawnLabel.provider === selectedProvider) {
    pendingLabelRedraw = true;
    return;
  }
  const oldTotalWidth = activeModel.getBoundingClientRect().width;
  clearActiveModelAnim();
  pendingLabelRedraw = false;
  const level = typeof currentReasoningLabel === 'function' ? currentReasoningLabel() : '';
  if (selectedModel && typeof currentReasoningLabel === 'function') {
    writeStore('relay.model.v1', { provider: selectedProvider, model: selectedModel, qualifier: level });
  }
  const prevLabel = drawnLabel;
  renderModelLabel(activeModel, selectedModel, level ? ' ' + level : '', selectedProvider);
  const text = activeModel.lastElementChild;
  if (text && activeModel.querySelector('.model-logo, .model-logo-icon, .model-logo-letter')) text.firstChild.textContent = shortModelName(text.firstChild.textContent);
  // A tag just switched on is uncovered as the label widens; a new model's label simply appears.
  const tags = [...activeModel.querySelectorAll('.model-tag')];
  const sameModel = prevLabel.model === selectedModel && prevLabel.provider === selectedProvider;
  const entering = sameModel ? tags.filter(tag => !prevLabel.tags.includes(tag.dataset.tag)) : [];
  const effortNode = text?.querySelector('[class^="effort-"]') ?? null;
  const effortText = effortNode?.textContent ?? '';
  const effortClass = effortNode?.className ?? '';
  const effortValue = typeof thinkingLevel !== 'undefined' && thinkingLevel && !thinkingLevel.disabled ? thinkingLevel.value : '';
  const effortIndex = typeof reasoningLevels !== 'undefined' && Array.isArray(reasoningLevels) ? reasoningLevels.indexOf(effortValue) : -1;
  const newWidth = effortNode ? effortNode.getBoundingClientRect().width : 0;
  const newHtml = activeModel.innerHTML;
  const newTotalWidth = activeModel.getBoundingClientRect().width;
  drawnLabel = { model: selectedModel, provider: selectedProvider, tags: tags.map(tag => tag.dataset.tag), effortText, effortClass, effortIndex, effortWidth: newWidth, html: newHtml };
  const gridSwitching = Boolean(document.querySelector('.workspace[data-grid-switching]'));
  if (!prevLabel.model && selectedModel && !reducedMotion() && !gridSwitching) {
    // First model load on startup: reveal icon, model name, effort, and tags smoothly from the left.
    activeModel.animate([
      { opacity: 0, transform: 'translateX(-12px)', clipPath: 'inset(0 100% 0 0)' },
      { opacity: 1, transform: 'translateX(0)', clipPath: 'inset(0 0% 0 0)' },
    ], { duration: 420, easing: 'cubic-bezier(.22, 1, .36, 1)' });
  } else if (!sameModel && prevLabel.model && prevLabel.html && prevLabel.html !== newHtml && !reducedMotion() && !gridSwitching) {
    // Whole model label (icon + name + effort + tags) slides smoothly up/down together according to list order.
    const dir = modelListDirection(prevLabel.provider, prevLabel.model, selectedProvider, selectedModel);
    const oldWidth = oldTotalWidth || newTotalWidth;
    const slot = document.createElement('span');
    slot.className = 'model-switch-slot';
    const oldWrap = document.createElement('span');
    oldWrap.className = 'model-switch-item effort-leaving';
    oldWrap.setAttribute('aria-hidden', 'true');
    oldWrap.innerHTML = prevLabel.html;
    const newWrap = document.createElement('span');
    newWrap.className = 'model-switch-item effort-entering';
    while (activeModel.firstChild) newWrap.append(activeModel.firstChild);
    slot.append(oldWrap, newWrap);
    activeModel.append(slot);
    const duration = 320;
    const timing = { duration, easing: 'cubic-bezier(.22, .9, .32, 1)', fill: 'forwards' };
    const anims = [];
    if (oldWidth && newTotalWidth && Math.abs(oldWidth - newTotalWidth) > 0.5) {
      anims.push(slot.animate([{ width: oldWidth + 'px' }, { width: newTotalWidth + 'px' }], timing));
    }
    anims.push(oldWrap.animate([
      { transform: 'translateY(0%)', opacity: 1 },
      { transform: `translateY(${-dir * 65}%)`, opacity: 0, offset: 0.45 },
      { transform: `translateY(${-dir * 105}%)`, opacity: 0 },
    ], timing));
    const enterAnim = newWrap.animate([
      { transform: `translateY(${dir * 105}%)`, opacity: 0 },
      { transform: `translateY(${dir * 70}%)`, opacity: 0, offset: 0.2 },
      { transform: 'translateY(0%)', opacity: 1 },
    ], timing);
    anims.push(enterAnim);
    activeModelAnim = anims;
    let cleaned = false;
    const finish = () => {
      if (cleaned) return;
      cleaned = true;
      clearTimeout(fallbackTimer);
      if (activeModelAnim === anims) activeModelAnim = null;
      if (activeModelCleanup === finish) activeModelCleanup = null;
      if (slot.isConnected) {
        while (newWrap.firstChild) activeModel.insertBefore(newWrap.firstChild, slot);
        slot.remove();
      }
      if (pendingLabelRedraw) {
        pendingLabelRedraw = false;
        const latestLevel = typeof currentReasoningLabel === 'function' ? currentReasoningLabel() : '';
        if (latestLevel !== level) drawPickerLabel();
      }
      queueFitModelPicker();
    };
    const fallbackTimer = setTimeout(finish, duration + 80);
    activeModelCleanup = () => {
      clearTimeout(fallbackTimer);
      if (!cleaned && slot.isConnected) {
        cleaned = true;
        while (newWrap.firstChild) activeModel.insertBefore(newWrap.firstChild, slot);
        slot.remove();
      }
    };
    enterAnim.onfinish = finish;
    enterAnim.oncancel = activeModelCleanup;
  } else if (sameModel && effortNode && prevLabel.effortText && prevLabel.effortText !== effortText && !reducedMotion() && !gridSwitching) {
    // Medium -> High (down the list): old Medium slides up (-105%), High slides in from below (+105% -> 0).
    // Medium -> Low (up the list): old Medium slides down (+105%), Low slides in from above (-105% -> 0).
    const dir = (effortIndex >= 0 && prevLabel.effortIndex >= 0 && effortIndex !== prevLabel.effortIndex)
      ? (effortIndex > prevLabel.effortIndex ? 1 : -1) : 1;
    const oldWidth = prevLabel.effortWidth || newWidth;
    const slot = document.createElement('span');
    slot.className = 'effort-slot';
    const oldSpan = document.createElement('span');
    oldSpan.className = prevLabel.effortClass + ' effort-leaving';
    oldSpan.setAttribute('aria-hidden', 'true');
    oldSpan.textContent = prevLabel.effortText;
    effortNode.classList.add('effort-entering');
    effortNode.replaceWith(slot);
    slot.append(oldSpan, effortNode);
    const duration = 280;
    const timing = { duration, easing: 'cubic-bezier(.22, .9, .32, 1)', fill: 'forwards' };
    if (oldWidth && newWidth && Math.abs(oldWidth - newWidth) > 0.5) {
      slot.animate([{ width: oldWidth + 'px' }, { width: newWidth + 'px' }], timing);
    }
    oldSpan.animate([
      { transform: 'translateY(0%)', opacity: 1 },
      { transform: `translateY(${-dir * 65}%)`, opacity: 0, offset: 0.45 },
      { transform: `translateY(${-dir * 105}%)`, opacity: 0 },
    ], timing);
    const enterAnim = effortNode.animate([
      { transform: `translateY(${dir * 105}%)`, opacity: 0 },
      { transform: `translateY(${dir * 70}%)`, opacity: 0, offset: 0.2 },
      { transform: 'translateY(0%)', opacity: 1 },
    ], timing);
    let cleaned = false;
    const finish = () => {
      if (cleaned) return;
      cleaned = true;
      clearTimeout(fallbackTimer);
      effortNode.classList.remove('effort-entering');
      if (slot.isConnected) slot.replaceWith(effortNode);
    };
    const fallbackTimer = setTimeout(finish, duration + 80);
    enterAnim.onfinish = finish;
    enterAnim.oncancel = finish;
  } else if (text && entering.length && !reducedMotion() && !gridSwitching) {
    const timing = { duration: 360, easing: 'cubic-bezier(.22, 1, .36, 1)' };
    entering.forEach((tag) => {
      const w = Math.ceil(tag.getBoundingClientRect().width);
      const ml = getComputedStyle(tag).marginLeft;
      tag.style.overflow = 'hidden';
      tag.classList.add('tag-enter');
      labelSlide = tag.animate([
        { width: '0px', marginLeft: '0px', opacity: 0 },
        { width: w + 'px', marginLeft: ml, opacity: 1 },
      ], timing);
      const clean = () => { tag.style.overflow = ''; if (labelSlide) labelSlide = null; };
      labelSlide.onfinish = clean;
      labelSlide.oncancel = clean;
    });
  }
  const display = modelDisplay(selectedModel, selectedProvider).label;
  modelPicker.title = selectedModel ? `${providerInfo[selectedProvider]?.name ?? selectedProvider}: ${display} (Ctrl+M)` : 'Choose model (Ctrl+M)';
  document.dispatchEvent(new CustomEvent('relay:model-label-updated'));
  queueFitModelPicker();
}

function modelLock(provider, id) {
  if (lockedProviders.includes(provider)) return lockReason(provider);
  const model = agentStatuses.find(agent => agent.id === provider)?.models?.find(entry => entry.id === id);
  return model?.locked ? model.reason || 'Unavailable' : '';
}
// A small window with a model of its own (the quick question): while the menu is open for it, the menu shows and changes
// that choice and not the chat's. { provider, model, level, set({ provider, model, level }) }
let menuChoice = null;
const menuModel = () => menuChoice ?? { provider: selectedProvider, model: selectedModel };
function pickModel(name, provider) {
  if (!menuChoice) { chooseModel(name, provider); return; }
  const refused = modelLock(provider, name) || (provider === 'openrouter' && openrouterInfo[name]?.kind === 'image' ? 'This model only makes images.' : '');
  if (refused) { modelStatus.textContent = refused; return; }
  Object.assign(menuChoice, { provider, model: name, level: undefined });
  menuChoice.set(menuChoice);
  void renderModelList();
  renderReasoningPanel();
}

function chooseModel(name, provider = selectedProvider) {
  if (provider === 'claude' && name === 'default') return;
  // An image model does not replace the chat model: it switches the composer to image mode, and the
  // chat model selected here writes the prompt.
  if (provider === 'openrouter' && openrouterInfo[name]?.kind === 'image' && window.relayImageMode) {
    window.relayImageMode.enter({ generator: 'openrouter:' + name, name: modelDisplay(name, provider).label });
    return;
  }
  if (modelLock(provider, name)) { modelStatus.textContent = modelLock(provider, name); return; }
  selectedModel = name;
  selectedProvider = provider;
  if (name) writeStore('relay.model.v1', { provider, model: name });
  // The chat on screen is assigned the model chosen for it, so it comes back with that model.
  // The tab on screen gets the model: a 3D or PCB Design session keeps its own, otherwise the chat on screen does.
  const owner = (window.relayModelOwners ?? []).map((get) => { try { return get(); } catch { return null; } }).find(Boolean);
  if (name && !window.relayRestoringModel) {
    if (owner) owner.assign({ provider, model: name });
    else try { currentConversation.assignedModel = { provider, model: name }; } catch { /* chat state not ready yet */ }
  }
  // Dispatch change first so refreshThinking() clears the previous model's thinkingLevel before drawPickerLabel() renders the new model.
  modelPicker.dispatchEvent(new Event('change'));
  updatePickerLabel();
  if (modelMenu.matches(':popover-open')) renderModelList();
}

let balanceReadAt = 0;
async function refreshOpenrouterBalance() {
  if (Date.now() - balanceReadAt < 60000) return;
  balanceReadAt = Date.now();
  const balance = await providersApi.balance('openrouter').catch(() => null);
  openrouterBalance = Number.isFinite(balance?.amount) ? balance.amount : null;
  if (typeof modelMenu !== 'undefined' && modelMenu.matches(':popover-open')) void renderModelList();
}

async function loadCatalog(provider, force = false) {
  if (!force && catalogs.has(provider)) return catalogs.get(provider);
  if (!force && loading.has(provider)) return loading.get(provider);
  const request = (provider === 'local' ? aiService.models() : isCliAgent(provider) ? agentsApi.models(provider) : (force ? providersApi.modelsFresh(provider) : providersApi.models(provider)))
    .then(async (models) => {
      catalogs.set(provider, models);
      if (provider === 'openrouter') {
        // The extra details (kind and price of each model) follow in the background: the list itself must not wait for them,
        // or a slow answer would leave "Loading models…" on screen.
        void providersApi.modelInfo('openrouter').catch(() => ({})).then((info) => {
          openrouterInfo = info;
          if (selectedProvider === 'openrouter') updatePickerLabel();
          if (modelMenu.matches(':popover-open')) void renderModelList();
        });
        void refreshOpenrouterBalance();
      } else if (provider === 'venice') {
        void providersApi.modelInfo('venice').catch(() => ({})).then((info) => {
          veniceInfo = info;
          if (selectedProvider === 'venice') updatePickerLabel();
          if (typeof refreshDisplayedCosts === 'function') refreshDisplayedCosts();
          if (modelMenu.matches(':popover-open')) void renderModelList();
        });
      }
      return models;
    })
    .finally(() => loading.delete(provider));
  loading.set(provider, request);
  return request;
}

function railButton(id, label, content, extra = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rail-button ' + extra;
  button.dataset.tab = id;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(menuTab === id));
  button.append(content);
  button.addEventListener('click', () => {
    menuTab = id;
    for (const item of modelRail.querySelectorAll('[data-tab]')) item.setAttribute('aria-pressed', String(item.dataset.tab === id));
    modelSearch.value = '';
    void renderModelList();
    modelSearch.focus();
  });
  return button;
}

function renderRail() {
  const star = document.createElement('i');
  star.className = 'ph-fill ph-star';
  star.setAttribute('aria-hidden', 'true');
  modelRail.replaceChildren(
    railButton('favorites', 'Favorites', star),
    ...(localModelsHidden() ? [] : [railButton('local', providerInfo.local.name, providerMark('local', 18))]),
    ...connectedProviders.map((id) => railButton(id, providerInfo[id]?.name ?? id, providerMark(id, 18))),
    ...lockedProviders.map((id) => {
      const button = railButton(id, `${providerInfo[id]?.name ?? id} — ${lockReason(id)}`, providerMark(id, 18), 'locked');
      const lock = document.createElement('i');
      lock.className = 'ph-fill ph-lock-simple rail-lock';
      lock.setAttribute('aria-hidden', 'true');
      button.append(lock);
      return button;
    }),
  );
}

let draggingFavorite = null;
function moveFavorite(source, target, place = 'before') {
  const from = favorites.findIndex((item) => sameModel(item, source));
  const to = favorites.findIndex((item) => sameModel(item, target));
  if (from < 0 || to < 0 || from === to) return false;
  const [moved] = favorites.splice(from, 1);
  let insertAt = favorites.findIndex((item) => sameModel(item, target));
  if (place === 'after') insertAt++;
  favorites.splice(Math.max(0, Math.min(insertAt, favorites.length)), 0, moved);
  writeStore('relay.favorites.v1', favorites);
  return true;
}

function modelRow(entry, index, shortcut, showSource, reorderable = false) {
  const item = document.createElement('li');
  item.role = 'option';
  item.id = `model-option-${index}`;
  item.className = 'model-option';
  item.dataset.provider = entry.provider;
  item.dataset.model = entry.model;
  const selected = sameModel(entry, menuModel());
  item.setAttribute('aria-selected', String(selected));
  const { label, vendor } = modelDisplay(entry.model, entry.provider);
  const name = document.createElement('span');
  name.className = 'model-name';
  name.textContent = shortModelName(label);
  name.title = label === shortModelName(label) ? entry.model : label;
  const meta = document.createElement('span');
  meta.className = 'model-meta';
  const detail = entry.provider === 'openrouter' ? openrouterInfo[entry.model] : entry.provider === 'venice' ? veniceInfo[entry.model] : null;
  if (detail && priceText(detail)) {
    item.title = priceTitle(detail) + (detail.kind === 'image' ? '\nClick to write images with this model; the chat model you select writes the prompt.' : '');
  }
  if (showSource) {
    meta.textContent = providerInfo[entry.provider]?.short || providerInfo[entry.provider]?.name || entry.provider || '';
  } else if (detail && priceText(detail)) {
    meta.textContent = priceText(detail);
    meta.classList.add('model-price');
  } else if (vendor) meta.textContent = vendor;
  const check = document.createElement('i');
  check.className = 'ph ph-check model-check';
  check.setAttribute('aria-hidden', 'true');
  const favorite = document.createElement('button');
  favorite.type = 'button';
  favorite.className = 'favorite-toggle';
  favorite.setAttribute('aria-label', isFavorite(entry) ? `Remove ${label} from favorites` : `Add ${label} to favorites`);
  favorite.setAttribute('aria-pressed', String(isFavorite(entry)));
  favorite.innerHTML = `<i class="${isFavorite(entry) ? 'ph-fill' : 'ph'} ph-star" aria-hidden="true"></i>`;
  favorite.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleFavorite(entry);
    void renderModelList();
  });
  let grip = null;
  if (reorderable) {
    item.classList.add('reorderable');
    item.draggable = true;
    grip = document.createElement('i');
    grip.className = 'ph ph-dots-six-vertical model-drag-handle';
    grip.title = 'Drag to reorder (or Alt+↑/↓)';
    grip.setAttribute('aria-hidden', 'true');
    item.addEventListener('dragstart', (event) => {
      draggingFavorite = { provider: entry.provider, model: entry.model };
      item.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', `${entry.provider}:${entry.model}`);
    });
    item.addEventListener('dragend', () => {
      draggingFavorite = null;
      item.classList.remove('dragging');
      for (const node of modelList.querySelectorAll('[data-drop]')) delete node.dataset.drop;
    });
    item.addEventListener('dragover', (event) => {
      if (!draggingFavorite || sameModel(draggingFavorite, entry)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const rect = item.getBoundingClientRect();
      const place = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      for (const node of modelList.querySelectorAll('[data-drop]')) if (node !== item) delete node.dataset.drop;
      item.dataset.drop = place;
    });
    item.addEventListener('dragleave', (event) => {
      if (!item.contains(event.relatedTarget)) delete item.dataset.drop;
    });
    item.addEventListener('drop', (event) => {
      event.preventDefault();
      const place = item.dataset.drop || 'before';
      delete item.dataset.drop;
      if (draggingFavorite && moveFavorite(draggingFavorite, entry, place)) {
        draggingFavorite = null;
        void renderModelList();
      }
    });
  }
  const nonText = {
    video: 'Video models cannot chat in Relay (they produce video). Listed for reference.',
    audio: 'Audio models cannot chat in Relay (they produce audio). Listed for reference.' }[detail?.kind];
  const reason = modelLock(entry.provider, entry.model) || nonText;
  if (entry.locked || reason) {
    item.classList.add('locked');
    item.setAttribute('aria-disabled', 'true');
    item.title = reason || lockReason(entry.provider);
    const lock = document.createElement('i');
    lock.className = 'model-lock';
    lock.setAttribute('aria-hidden', 'true');
    item.append(...(grip ? [grip] : []), modelMark(entry.model, entry.provider), name, meta, lock);
    if (isFavorite(entry)) item.append(favorite); // a locked favorite can still be removed
    item.addEventListener('click', () => {
      modelStatus.textContent = reason || lockReason(entry.provider);
    });
    return item;
  }
  // The tick sits by the name, so prices line up in one column next to the star.
  item.append(...(grip ? [grip] : []), modelMark(entry.model, entry.provider), name, check, meta);
  if (shortcut) {
    const key = document.createElement('kbd');
    key.textContent = 'Ctrl+' + shortcut;
    item.append(key);
  }
  item.append(favorite);
  item.addEventListener('click', () => {
    pickModel(entry.model, entry.provider);
  });
  item.addEventListener('dblclick', () => modelMenu.hidePopover());
  return item;
}

// Filters above the list: output type, price band and sort order (OpenRouter has hundreds of models).
const modelFilters = document.createElement('div');
modelFilters.id = 'model-filters';
modelFilters.className = 'model-filters';
modelFilters.hidden = true;
modelList.parentElement.prepend(modelFilters); // right under the row of sources
function renderModelFilters(tab, entries) {
  modelFilters.hidden = tab !== 'openrouter';
  if (tab !== 'openrouter') return;
  const counts = { text: 0, image: 0, video: 0, audio: 0 };
  for (const entry of entries) counts[openrouterInfo[entry.model]?.kind ?? 'text']++;
  const chips = Object.entries(kindLabels).filter(([kind]) => kind === 'text' || counts[kind]).map(([kind, label]) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'model-chip';
    chip.setAttribute('aria-pressed', String(openrouterView.kind === kind));
    chip.textContent = `${label} ${counts[kind]}`;
    chip.addEventListener('click', () => { openrouterView.kind = kind; void renderModelList(); });
    return chip;
  });
  const select = (label, key, options) => {
    const element = document.createElement('select');
    element.className = 'model-filter-select';
    element.setAttribute('aria-label', label);
    for (const [value, text] of options) element.append(Object.assign(document.createElement('option'), { value, textContent: text, selected: openrouterView[key] === value }));
    element.addEventListener('change', () => { openrouterView[key] = element.value; void renderModelList(); });
    return element;
  };
  modelFilters.replaceChildren(...chips,
    select('Price', 'price', [['all', 'Price'], ['free', 'Free'], ['low', 'Under $1'], ['mid', '$1–5'], ['high', '$5–15'], ['premium', 'Over $15']]),
    select('Sort', 'sort', [['popular', 'Popular'], ['name', 'A–Z'], ['cheap', 'Cheapest'], ['expensive', 'Priciest']]));
}

let renderVersion = 0;
async function renderModelList() {
  const version = ++renderVersion;
  const query = modelSearch.value.trim().toLowerCase();
  const tab = menuTab; // the search looks only through the source chosen above
  let entries = [];
  modelStatus.textContent = '';
  if (lockedProviders.includes(tab)) {
    const agent = agentStatuses.find((item) => item.id === tab);
    entries = (agent?.models ?? []).map((model) => ({ provider: tab, model: model.id, locked: true }));
    modelStatus.textContent = lockReason(tab);
  } else if (tab === 'favorites') {
    entries = favorites.filter(entry => !(entry.provider === 'claude' && entry.model === 'default') && !(localModelsHidden() && entry.provider === 'local')).map((entry) => lockedProviders.includes(entry.provider) ? { ...entry, locked: true } : entry);
    if (!entries.length) modelStatus.textContent = 'Star models to pin them here. Ctrl+1…9 selects them.';
  } else {
    const sources = [tab];
    if (sources.some((source) => !catalogs.has(source))) {
      modelStatus.textContent = 'Loading models…';
      modelList.replaceChildren();
    }
    const errors = [];
    await Promise.all(sources.map((source) => loadCatalog(source).catch((error) => { errors.push([source, error]); return []; })));
    if (version !== renderVersion) return;
    entries = sources.flatMap((source) => (catalogs.get(source) ?? []).map((model) => ({ provider: source, model })));
    // Models the account cannot use now come last, with a lock.
    for (const source of sources) for (const model of agentStatuses.find((agent) => agent.id === source)?.models ?? []) {
      if (model.locked && !(catalogs.get(source) ?? []).includes(model.id)) entries.push({ provider: source, model: model.id });
    }
    modelStatus.textContent = errors.length ? aiError(errors[0][1])
      : !entries.length ? (tab === 'local' ? 'No local models yet. Use Download to get one.' : 'This provider returned no chat models.') : '';
  }
  entries = entries.filter((entry) => !isModelHidden(entry.provider, entry.model));
  renderModelFilters(tab, entries);
  const loadedCount = entries.length;
  if (tab === 'openrouter') {
    const view = openrouterView;
    entries = entries.filter((entry) => (openrouterInfo[entry.model]?.kind ?? 'text') === view.kind);
    if (view.price !== 'all') entries = entries.filter((entry) => priceBucket(openrouterInfo[entry.model]) === view.price);
    if (view.sort === 'popular') {
      const rankOf = (entry) => Number.isFinite(openrouterInfo[entry.model]?.rank) ? openrouterInfo[entry.model].rank : Infinity;
      const createdOf = (entry) => Number(openrouterInfo[entry.model]?.created) || 0;
      entries = entries.toSorted((a, b) => {
        const ra = rankOf(a), rb = rankOf(b);
        if (ra !== rb) return ra - rb;
        const ca = createdOf(a), cb = createdOf(b);
        if (ca !== cb) return cb - ca;
        return a.model.localeCompare(b.model);
      });
    } else if (view.sort !== 'name') {
      const cost = (entry) => typicalReply(openrouterInfo[entry.model]) ?? (openrouterInfo[entry.model]?.imageOutput || Infinity) * 1000;
      entries = entries.toSorted((a, b) => view.sort === 'cheap' ? cost(a) - cost(b) : (cost(b) === Infinity ? -1 : cost(b)) - (cost(a) === Infinity ? -1 : cost(a)));
    }
    // Nothing at all came from the provider: its own message (an error, or that it returned nothing) stays instead of a claim about filters.
    if (!entries.length && loadedCount) modelStatus.textContent = 'No models match these filters.';
  }
  if (query) {
    entries = entries.filter(({ provider, model }) => `${model} ${modelDisplay(model, provider).label} ${providerInfo[provider]?.name}`.toLowerCase().includes(query));
    if (!entries.length) modelStatus.textContent = tab === 'favorites' ? 'No favorite matches. Choose a source above to search all of its models.' : 'No models match your search.';
  }
  const shown = entries.slice(0, 1500);
  const reorderable = tab === 'favorites' && !query && shown.length > 1;
  modelList.replaceChildren(...shown.map((entry, index) => {
    const favoriteIndex = favorites.findIndex((item) => sameModel(item, entry));
    return modelRow(entry, index, favoriteIndex >= 0 && favoriteIndex < 9 ? favoriteIndex + 1 : 0, tab === 'favorites', reorderable);
  }));
  activeIndex = shown.findIndex((entry) => sameModel(entry, menuModel()));
  highlight(activeIndex, false);
}

const modelOptionNodes = () => [...modelList.children].filter((node) => !node.classList.contains('glide-mark'));
function highlight(index, scroll = true) {
  const options = modelOptionNodes();
  options.forEach((option, position) => option.classList.toggle('active', position === index));
  activeIndex = index;
  if (options[index]) {
    modelSearch.setAttribute('aria-activedescendant', options[index].id);
    if (scroll) options[index].scrollIntoView({ block: 'nearest' });
  } else modelSearch.removeAttribute('aria-activedescendant');
}

modelSearch.addEventListener('input', () => void renderModelList());
modelSearch.addEventListener('keydown', (event) => {
  const count = modelOptionNodes().length;
  if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')
      && menuTab === 'favorites' && !modelSearch.value.trim() && count > 1) {
    const current = modelOptionNodes()[activeIndex];
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = activeIndex + delta;
    const neighbor = modelOptionNodes()[nextIndex];
    if (current && neighbor) {
      event.preventDefault();
      const source = { provider: current.dataset.provider, model: current.dataset.model };
      const target = { provider: neighbor.dataset.provider, model: neighbor.dataset.model };
      if (moveFavorite(source, target, delta > 0 ? 'after' : 'before')) {
        void renderModelList().then(() => highlight(nextIndex));
      }
    }
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!count) return;
    highlight((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const option = modelOptionNodes()[activeIndex] ?? modelOptionNodes()[0];
    if (option?.classList.contains('locked')) {
      modelStatus.textContent = modelLock(option.dataset.provider, option.dataset.model) || lockReason(option.dataset.provider);
    } else if (option) {
      pickModel(option.dataset.model, option.dataset.provider);
      modelMenu.hidePopover();
      if (menuAnchor === modelPicker) document.getElementById('prompt').focus();
      else menuAnchor?.focus?.();
    }
  }
});

async function refreshProviders(force = false) {
  const [apiStatus, agents] = await Promise.all([
    providersApi.status().catch(() => []),
    agentsApi.statuses(force).catch(() => []),
  ]);
  agentStatuses = agents;
  for (const agent of agents) {
    if (agent.displayName) providerInfo[agent.id].name = agent.displayName;
    if (agent.id !== 'codex' || agent.models?.length) catalogs.set(agent.id, (agent.models || []).filter(model => !model.locked).map(model => model.id));
    for (const model of agent.models ?? []) agentModelNames.set(agent.id + ':' + model.id, !model.displayName || /^[a-z0-9][a-z0-9._:/-]*$/.test(model.displayName) ? prettyRemote(model.id) : model.displayName);
  }
  document.dispatchEvent(new CustomEvent('relay:model-names'));
  lockedProviders = agents.filter((agent) => agent.enabled && agent.available && !agent.authenticated && !agent.launchable).map((agent) => agent.id);
  connectedProviders = [
    ...agents.filter((agent) => agent.enabled && agent.available && (agent.authenticated || agent.launchable)).map((agent) => agent.id),
    ...apiStatus.filter((entry) => entry.configured && !readStore('relay.disabledProviders.v1', []).includes(entry.id)).map((entry) => entry.id),
  ];
  for (const id of [...catalogs.keys()]) if (id !== 'local' && !connectedProviders.includes(id)) catalogs.delete(id);
  // The chosen model is gone with the plan: the first one that works takes its place.
  if (isCliAgent(selectedProvider) && !lockedProviders.includes(selectedProvider) && modelLock(selectedProvider, selectedModel)) {
    const next = catalogs.get(selectedProvider)?.[0];
    if (next) {
      window.showToast?.(modelDisplay(selectedModel, selectedProvider).label + ' is not available for your account now. Using ' + modelDisplay(next, selectedProvider).label + '.', { key: 'model-locked' });
      chooseModel(next, selectedProvider);
    }
  }
  if (selectedModel) updatePickerLabel();
  if (modelMenu.matches(':popover-open')) renderRail();
  if (connectedProviders.includes('openrouter') && !catalogs.has('openrouter')) {
    void loadCatalog('openrouter').then(() => {
      if (selectedProvider === 'openrouter') updatePickerLabel();
      if (modelMenu.matches(':popover-open')) void renderModelList();
    }).catch(() => {});
  }
  if (typeof loadReferencePrices === 'function') loadReferencePrices();
  return connectedProviders;
}

let menuAnchor = modelPicker;
function visibleMenuAnchor(preferred) {
  if (preferred?.isConnected && preferred.getBoundingClientRect().width > 0) return preferred;
  if (modelPicker.getBoundingClientRect().width > 0) return modelPicker;
  return [...document.querySelectorAll('.oa-model-picker')].find((node) => node.getBoundingClientRect().width > 0) ?? null;
}

function positionMenu(anchor = menuAnchor) {
  const target = visibleMenuAnchor(anchor);
  const width = Math.min(380, innerWidth - 16);
  modelMenu.style.width = width + 'px';
  const safeTop = document.querySelector('.titlebar').getBoundingClientRect().bottom + 8;
  if (!target) {
    modelMenu.style.left = Math.max(8, Math.round((innerWidth - width) / 2)) + 'px';
    modelMenu.style.top = safeTop + 'px';
    modelMenu.style.bottom = 'auto';
    modelMenu.style.maxHeight = Math.max(200, innerHeight - safeTop - 16) + 'px';
    return;
  }
  const bounds = target.getBoundingClientRect();
  modelMenu.style.left = Math.max(8, Math.min(bounds.left, innerWidth - width - 8)) + 'px';
  const spaceAbove = Math.max(0, bounds.top - safeTop - 8);
  const spaceBelow = Math.max(0, innerHeight - bounds.bottom - 16);
  // Prefer opening below only when there is enough room for the full menu (including Fast mode); otherwise flip above.
  const above = spaceBelow < 440 && spaceAbove > spaceBelow;
  modelMenu.style.top = above ? 'auto' : bounds.bottom + 8 + 'px';
  modelMenu.style.bottom = above ? innerHeight - bounds.top + 8 + 'px' : 'auto';
  modelMenu.style.maxHeight = (above ? spaceAbove : spaceBelow) + 'px';
}

async function openModelMenu(tab, anchor = modelPicker, choice = null) {
  const target = visibleMenuAnchor(anchor);
  if (target === modelPicker && modelPicker.disabled) return;
  if (target?.disabled) return;
  const nextAnchor = target ?? modelPicker;
  if (menuAnchor && menuAnchor !== nextAnchor && menuAnchor.isConnected) menuAnchor.setAttribute('aria-expanded', 'false');
  menuAnchor = nextAnchor;
  menuChoice = choice;
  modelMenu.toggleAttribute('data-own-choice', Boolean(choice));
  menuTab = tab ?? (favorites.length ? 'favorites' : menuModel().provider);
  if (menuTab === 'local' && localModelsHidden()) menuTab = 'favorites';
  positionMenu(menuAnchor);
  renderRail();
  modelSearch.value = '';
  if (modelMenu.matches(':popover-open')) modelMenu.hidePopover();
  modelMenu.showPopover(menuAnchor.isConnected ? { source: menuAnchor } : undefined);
  modelSearch.focus();
  void renderModelList();
  if (typeof renderReasoningPanel === 'function') renderReasoningPanel();
  const before = connectedProviders.join();
  await refreshProviders();
  if (modelMenu.matches(':popover-open')) {
    if (before !== connectedProviders.join()) renderRail();
    void renderModelList();
  }
}

modelPicker.addEventListener('click', () => {
  if (modelMenu.matches(':popover-open') && menuAnchor === modelPicker) modelMenu.hidePopover();
  else void openModelMenu(undefined, modelPicker);
});
modelMenu.addEventListener('toggle', () => {
  const open = modelMenu.matches(':popover-open');
  if (menuAnchor?.isConnected) menuAnchor.setAttribute('aria-expanded', String(open));
  if (menuAnchor !== modelPicker) modelPicker.setAttribute('aria-expanded', 'false');
  if (!open) {
    menuAnchor = modelPicker;
    if (menuChoice) { menuChoice = null; renderReasoningPanel(); }
  }
});
addEventListener('resize', () => { if (modelMenu.matches(':popover-open')) positionMenu(); });

refreshButton.addEventListener('click', async () => {
  refreshButton.disabled = true;
  try {
    await refreshProviders(true);
    const targets = menuTab === 'favorites' ? withLocal(connectedProviders) : [menuTab];
    await Promise.all(targets.filter((id) => id !== 'add').map((id) => loadCatalog(id, true).catch(() => {})));
    renderRail();
    await renderModelList();
  } finally { refreshButton.disabled = false; }
});
document.getElementById('open-download')?.addEventListener('click', () => {
  modelMenu.hidePopover();
  openSettings('ollama');
  downloadName.focus();
});
document.getElementById('manage-providers').addEventListener('click', () => {
  modelMenu.hidePopover();
  openSettings('providers');
});

// Favorite shortcuts work anywhere in the window, as in most AI clients.
addEventListener('keydown', (event) => {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
  if (event.key === 'm' || event.key === 'M') {
    event.preventDefault();
    if (modelMenu.matches(':popover-open')) modelMenu.hidePopover();
    else void openModelMenu();
    return;
  }
  const digit = Number(event.key);
  if (!Number.isInteger(digit) || digit < 1 || digit > 9 || modelPicker.disabled) return;
  const favorite = favorites[digit - 1];
  if (!favorite) return;
  event.preventDefault();
  chooseModel(favorite.model, favorite.provider);
});

function chooseModelByName(value) {
  const query = value.trim().toLowerCase();
  if (!query) return false;
  for (const [provider, models] of catalogs) {
    if (provider === 'local' && localModelsHidden()) continue;
    const match = models.find((model) => model.toLowerCase() === query)
      ?? models.find((model) => modelDisplay(model, provider).label.toLowerCase() === query);
    if (match) {
      chooseModel(match, provider);
      return true;
    }
  }
  return false;
}

function showDownloadStatus(message) {
  downloadStatus.textContent = message;
  downloadStatus.hidden = !message;
}

aiService.onPullProgress((id, { status, completed, total }) => {
  if (id !== downloadId) return;
  if (Number.isFinite(completed) && Number.isFinite(total) && total > 0) {
    const ratio = completed / total;
    downloadProgress.value = ratio;
    showDownloadStatus(`${status} · ${Math.floor(ratio * 100)}%`);
  } else {
    downloadProgress.removeAttribute('value');
    showDownloadStatus(status);
  }
});

document.getElementById('model-download').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (downloadId) return;
  const name = downloadName.value.trim();
  if (!name) return showDownloadStatus('Enter a model name.');
  downloadId = crypto.randomUUID();
  downloadName.disabled = true;
  downloadButton.hidden = true;
  cancelDownload.hidden = false;
  downloadProgress.hidden = false;
  downloadProgress.removeAttribute('value');
  showDownloadStatus(`Downloading ${name}…`);
  try {
    const result = await aiService.pull({ id: downloadId, model: name });
    if (result.cancelled) showDownloadStatus('Download cancelled.');
    else {
      const models = await loadCatalog('local', true);
      const installed = [name, `${name}:latest`].find((candidate) => models.includes(candidate));
      if (installed) chooseModel(installed, 'local');
      if (typeof renderOllamaSection === 'function') void renderOllamaSection();
      showDownloadStatus(`${name} is ready to use.`);
      downloadName.value = '';
    }
  } catch (error) {
    showDownloadStatus(aiError(error));
  } finally {
    downloadId = null;
    downloadName.disabled = false;
    downloadButton.hidden = false;
    cancelDownload.hidden = true;
    cancelDownload.disabled = false;
    downloadProgress.hidden = true;
  }
});

cancelDownload.addEventListener('click', () => {
  if (!downloadId) return;
  cancelDownload.disabled = true;
  showDownloadStatus('Cancelling download…');
  aiService.cancelPull(downloadId);
});

// Wait for providers to load, then restore the last model and reveal it smoothly from the left together with its effort and tags.
activeModel.textContent = '';
const restoringModel = (async () => {
  const saved = readStore('relay.model.v1', null);
  await refreshProviders();
  const oldEffort = saved && legacyFlashLevel(saved.provider, saved.model);
  if (oldEffort) {
    saved.model = 'gemini-3.8-flash';
    relaySettings.thinking ??= {};
    relaySettings.thinking['antigravity:gemini-3.8-flash'] ??= oldEffort;
    writeLocal('relay.settings.v1', relaySettings);
  }
  if (saved?.provider && saved.provider !== 'local' && connectedProviders.includes(saved.provider)) {
    const agent = agentStatuses.find(entry => entry.id === saved.provider);
    const choice = agent && !agent.models?.some(entry => entry.id === saved.model && !entry.locked)
      ? agent.models?.find(entry => !entry.locked)?.id : saved.model;
    if (choice) { chooseModel(choice, saved.provider); return; }
  }
  if (localModelsHidden()) { updatePickerLabel(); return; }
  try {
    const models = await loadCatalog('local');
    const preferred = [saved?.provider === 'local' ? saved.model : '', 'qwen3.5:9b-q4_K_M', 'qwen3:4b-instruct', 'qwen3:4b', 'qwen3:1.7b']
      .find((name) => name && models.includes(name)) || models[0] || '';
    chooseModel(preferred, 'local');
  } catch (error) {
    updatePickerLabel();
    modelStatus.textContent = aiError(error);
  }
})();
void restoringModel.catch(() => {}).finally(() => { modelRestored = true; if (typeof refreshLimitRing === 'function') void refreshLimitRing(); });
