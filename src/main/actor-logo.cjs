// The logo of the AI that is acting (the mark that travels next to the pointer in the browser and on the desktop):
// the maker of the model when it is known, otherwise the provider's own mark. Same picks as the model list in the renderer.
const fs = require('node:fs');
const path = require('node:path');

const logoDir = path.join(__dirname, '..', '..', 'logos');
const logoOf = (file, mono = false) => ({ file, mono });

// Providers (the ids Relay uses) with a mark of their own.
const providerLogos = {
  codex: logoOf('chatgpt.png'), claude: logoOf('anthropic.png'), antigravity: logoOf('antigravity.png'), openai: logoOf('openai.png'),
  anthropic: logoOf('anthropic.png'), gemini: logoOf('gemini.svg'), xai: logoOf('xai.png', true), xai_api: logoOf('xai.png', true),
  deepseek: logoOf('deepseek.svg'), qwen: logoOf('qwen.png'), moonshot: logoOf('vendors/moonshot.svg', true), zhipu: logoOf('vendors/zai.svg', true),
  tencent: logoOf('vendors/tencent.svg'), minimax: logoOf('vendors/minimax.svg'), bytedance: logoOf('vendors/bytedance.svg'), baidu: logoOf('vendors/baidu.svg'),
  stepfun: logoOf('vendors/stepfun.svg'), mistral: logoOf('mistral.svg'), meta: logoOf('vendors/meta.svg'), amazon: logoOf('vendors/nova.svg'),
  microsoft: logoOf('vendors/microsoft.svg'), cohere: logoOf('vendors/cohere.svg'), perplexity: logoOf('vendors/perplexity.svg'), nvidia: logoOf('vendors/nvidia.svg'),
  upstage: logoOf('vendors/upstage.svg', true), ai21: logoOf('vendors/ai21.svg', true), inflection: logoOf('vendors/inflection.svg', true),
  liquid: logoOf('vendors/liquid.svg', true), nous: logoOf('vendors/nous.svg', true), aionlabs: logoOf('vendors/aionlabs.svg', true), groq: logoOf('groq.svg'),
  openrouter: logoOf('openrouter.svg'),
};
// Makers, by the vendor prefix of an OpenRouter model id ("deepseek/deepseek-chat").
const vendorLogos = {
  openai: logoOf('openai.png'), anthropic: logoOf('anthropic.png'), google: logoOf('gemini.svg'), deepseek: logoOf('deepseek.svg'),
  mistralai: logoOf('mistral.svg'), qwen: logoOf('qwen.png'), 'x-ai': logoOf('xai.png', true), openrouter: logoOf('openrouter.svg'),
  meta: logoOf('vendors/meta.svg'), 'meta-llama': logoOf('vendors/meta.svg'), nvidia: logoOf('vendors/nvidia.svg'), microsoft: logoOf('vendors/microsoft.svg'),
  cohere: logoOf('vendors/cohere.svg'), perplexity: logoOf('vendors/perplexity.svg'), moonshotai: logoOf('vendors/moonshot.svg', true),
  'z-ai': logoOf('vendors/zai.svg', true), minimax: logoOf('vendors/minimax.svg'), amazon: logoOf('vendors/amazon.svg', true),
  bytedance: logoOf('vendors/bytedance.svg'), 'bytedance-seed': logoOf('vendors/bytedance.svg'), tencent: logoOf('vendors/tencent.svg'),
  baidu: logoOf('vendors/baidu.svg'), liquid: logoOf('vendors/liquid.svg', true), stepfun: logoOf('vendors/stepfun.svg'),
  nousresearch: logoOf('vendors/nous.svg', true), ai21: logoOf('vendors/ai21.svg', true), 'aion-labs': logoOf('vendors/aionlabs.svg', true),
  upstage: logoOf('vendors/upstage.svg', true), inflection: logoOf('vendors/inflection.svg', true), alibaba: logoOf('vendors/alibaba.svg'),
};
// When the vendor is unknown, the model's own name decides.
const familyPatterns = [
  [/\b(?:gpt|chatgpt|o[134](?:-|\b)|davinci|whisper|dall-e)/, 'openai'], [/claude/, 'anthropic'], [/gemini|gemma|palm|imagen|veo/, 'google'],
  [/llama/, 'meta'], [/qwen|qwq/, 'qwen'], [/deepseek/, 'deepseek'], [/mistral|mixtral|codestral|ministral|magistral|pixtral|devstral/, 'mistralai'],
  [/grok/, 'x-ai'], [/kimi/, 'moonshotai'], [/\bglm|zai/, 'z-ai'], [/minimax/, 'minimax'], [/nemotron/, 'nvidia'], [/command|\baya\b/, 'cohere'],
  [/sonar/, 'perplexity'], [/\bphi-?\d/, 'microsoft'], [/\bnova\b/, 'amazon'], [/ernie/, 'baidu'], [/hunyuan/, 'tencent'], [/\bseed/, 'bytedance'],
  [/\bstep-?\d/, 'stepfun'], [/hermes/, 'nousresearch'], [/jamba/, 'ai21'],
];

function pick(provider, model) {
  const name = String(model ?? '').toLowerCase();
  const vendor = name.includes('/') ? name.split('/')[0].replace(/^~/, '') : '';
  const byName = () => { const family = familyPatterns.find(([pattern]) => pattern.test(name))?.[1]; return family ? vendorLogos[family] : null; };
  // Gateways and local runners serve other makers' models: the maker's mark is the honest one. A provider with only its own models keeps its own.
  if (['openrouter', 'local', 'antigravity', 'groq', 'together', 'cerebras', 'sambanova'].includes(provider)) {
    return (vendor && vendorLogos[vendor]) || byName() || providerLogos[provider] || null;
  }
  return providerLogos[provider] ?? (vendor && vendorLogos[vendor]) ?? byName() ?? null;
}

const cache = new Map();
// { svg } (markup to draw inline) or { png } (base64), with { mono } for the marks that are black and must be turned white on a dark chip.
function actorLogo(provider, model) {
  const chosen = pick(provider, model);
  if (!chosen) return null;
  if (cache.has(chosen.file)) return cache.get(chosen.file);
  let entry = null;
  try {
    const bytes = fs.readFileSync(path.join(logoDir, chosen.file));
    if (chosen.file.endsWith('.svg')) {
      let svg = bytes.toString('utf8').replace(/<\?xml[^>]*\?>/g, '').replace(/<title>.*?<\/title>/gs, '').trim();
      // Every mark is drawn into a square box by the page: no fixed size on the root.
      svg = svg.replace(/<svg\b([^>]*)>/, (_all, attrs) => '<svg' + attrs.replace(/\s(?:width|height|style)="[^"]*"/g, '') + ' width="100%" height="100%" preserveAspectRatio="xMidYMid meet">');
      entry = { svg, mono: chosen.mono };
    } else entry = { png: bytes.toString('base64'), mono: chosen.mono };
  } catch { entry = null; }
  cache.set(chosen.file, entry);
  return entry;
}

module.exports = { actorLogo, pick };
