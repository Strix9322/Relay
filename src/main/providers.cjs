const { app, safeStorage, shell } = require('electron');
const { isLimitError } = require('./accounts.cjs');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const groqVoice = { name: 'Groq', base: 'https://api.groq.com/openai/v1/' };

// Hosted model providers. Every one except Anthropic speaks the OpenAI chat-completions dialect.
const defaultExclude = /embedding|embed|rerank|whisper|tts|transcri|speech|audio|realtime|moderation|guard|dall-e|imagen|flux|stable-diffusion|midjourney|babbage|davinci|video|sora|veo/i;
const catalog = {
  openai: {
    name: 'OpenAI', base: 'https://api.openai.com/v1/', console: 'https://platform.openai.com/api-keys',
    include: /^(?:gpt-|o\d|chatgpt-)/i,
    exclude: /audio|realtime|tts|transcribe|image|embedding|search|moderation|instruct|codex|computer|dall-e|whisper|babbage|davinci/i,
    // GPT-6 and GPT-5.6 take low to max (OpenAI's model pages); "ultra" and "persistent" exist only in Codex.
    reasoning: (model) => /^gpt-(?:6|5\.6)/i.test(model) ? ['low', 'medium', 'high', 'xhigh', 'max'] : /^(?:o\d|gpt-5)/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  anthropic: {
    name: 'Anthropic', base: 'https://api.anthropic.com/v1/', console: 'https://console.anthropic.com/settings/keys',
    include: /^claude-/i,
    reasoning: (model) => /claude-(?:3-7|[a-z]+-[4-9]|[4-9])/i.test(model) ? ['off', 'low', 'medium', 'high'] : [],
  },
  gemini: {
    name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai/', console: 'https://aistudio.google.com/apikey',
    include: /^gemini-/i, exclude: /embedding|image|tts|live|audio|aqa|vision/i, noStreamOptions: true,
    reasoning: (model) => /gemini-(?:2\.5|[3-9])/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  xai: {
    name: 'xAI', base: 'https://api.x.ai/v1/', console: 'https://console.x.ai',
    include: /^grok-/i, exclude: /image|imagine|vision/i,
    reasoning: (model) => /grok-(?:3-mini|[4-9])/i.test(model) ? ['low', 'high'] : [],
  },
  xai_api: {
    name: 'xAI (Grok API)', base: 'https://api.x.ai/v1/', console: 'https://console.x.ai',
    include: /^grok-/i, exclude: /image|imagine/i,
    reasoning: (model) => /grok-(?:3-mini|[4-9])/i.test(model) ? ['low', 'high'] : [],
  },
  deepseek: {
    name: 'DeepSeek', base: 'https://api.deepseek.com/', console: 'https://platform.deepseek.com/api_keys',
    include: /./, reasoning: () => ['off', 'low', 'high', 'max'],
  },
  qwen: {
    name: 'Alibaba Qwen (DashScope)', base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/', console: 'https://modelstudio.console.alibabacloud.com/',
    baseHint: 'Global default. China mainland: https://dashscope.aliyuncs.com/compatible-mode/v1/',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['qwen3-max', 'qwen3-235b-a22b', 'qwen3-coder-plus', 'qwen-plus', 'qwen-max', 'qwen-turbo', 'qwq-plus'],
    reasoning: (model) => /qwen3|qwq/i.test(model) ? ['off', 'low', 'medium', 'high'] : [],
  },
  moonshot: {
    name: 'Moonshot AI (Kimi)', base: 'https://api.moonshot.ai/v1/', console: 'https://platform.moonshot.ai/console/api-keys',
    baseHint: 'Global default. China mainland: https://api.moonshot.cn/v1/',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['kimi-k2.5', 'kimi-k2-thinking', 'kimi-k2-0905-preview', 'moonshot-v1-128k', 'moonshot-v1-32k'],
    reasoning: (model) => /thinking|k2\.5|k3/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  zhipu: {
    name: 'Z.AI / Zhipu (GLM)', base: 'https://api.z.ai/api/paas/v4/', console: 'https://z.ai/manage-apikey/apikey-list',
    baseHint: 'Global default. China mainland: https://open.bigmodel.cn/api/paas/v4/',
    include: /./, exclude: /embedding|cogview|cogvideo|charglm|emohaa|realtime/i,
    fallbackModels: ['glm-5', 'glm-4.5', 'glm-4.5-air', 'glm-4.5-flash', 'glm-4-plus'],
    reasoning: (model) => /glm-(?:4\.5|[5-9])|z1/i.test(model) ? ['off', 'low', 'medium', 'high'] : [],
  },
  tencent: {
    name: 'Tencent Hunyuan', base: 'https://api.hunyuan.cloud.tencent.com/v1/', console: 'https://console.cloud.tencent.com/hunyuan/api-key',
    include: /./, exclude: defaultExclude, noStreamOptions: true,
    fallbackModels: ['hunyuan-turbos-latest', 'hunyuan-t1-latest', 'hunyuan-pro', 'hunyuan-standard', 'hunyuan-vision', 'hunyuan-code', 'hunyuan-lite'],
    reasoning: (model) => /hunyuan-t1/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  minimax: {
    name: 'MiniMax', base: 'https://api.minimax.io/v1/', console: 'https://platform.minimax.io/user-center/basic-information/interface-key',
    baseHint: 'Global default. China mainland: https://api.minimaxi.com/v1/',
    include: /./, exclude: /speech|music|video|image|embo|t2a/i, noStreamOptions: true,
    fallbackModels: ['MiniMax-M2.5', 'MiniMax-M2', 'MiniMax-M1', 'MiniMax-Text-01'],
    reasoning: (model) => /MiniMax-M[1-9]/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  bytedance: {
    name: 'ByteDance ModelArk (Seed / Doubao)', base: 'https://ark.ap-southeast.bytepluses.com/api/v3/', console: 'https://console.byteplus.com/ark',
    baseHint: 'BytePlus AP default. EU: https://ark.eu-west.bytepluses.com/api/v3/ · China: https://ark.cn-beijing.volces.com/api/v3/',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['seed-1-6-250615', 'skylark-pro-250415', 'doubao-seed-1-6-thinking-250615'],
    reasoning: (model) => /thinking|seed-1\.6|seed-1-6/i.test(model) ? ['off', 'low', 'medium', 'high'] : [],
  },
  baidu: {
    name: 'Baidu Qianfan (ERNIE)', base: 'https://qianfan.baidubce.com/v2/', console: 'https://console.bce.baidu.com/iam/#/iam/apikey/list',
    include: /./, exclude: defaultExclude, noStreamOptions: true,
    fallbackModels: ['ernie-4.5-turbo-128k', 'ernie-4.5-8k-preview', 'ernie-x1-turbo-32k', 'ernie-4.0-8k'],
    reasoning: (model) => /ernie-x1/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  stepfun: {
    name: 'StepFun', base: 'https://api.stepfun.ai/v1/', console: 'https://platform.stepfun.ai/interface-key',
    baseHint: 'Global default. China mainland: https://api.stepfun.com/v1/',
    include: /./, exclude: /tts|asr|audio|1x|video/i,
    fallbackModels: ['step-2-16k', 'step-2-mini', 'step-1o-turbo-vision', 'step-r1-v-mini'],
    reasoning: (model) => /step-r1|step-3/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  yi: {
    name: '01.AI (Yi)', base: 'https://api.01.ai/v1/', console: 'https://platform.01.ai/apikeys',
    baseHint: 'Global default. China: https://api.lingyiwanwu.com/v1/',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['yi-lightning', 'yi-large', 'yi-large-turbo', 'yi-vision'],
    reasoning: () => [],
  },
  mistral: {
    name: 'Mistral', base: 'https://api.mistral.ai/v1/', console: 'https://console.mistral.ai/api-keys',
    include: /./, exclude: /embed|ocr|moderation|transcri|voxtral/i, noStreamOptions: true, reasoning: () => [],
  },
  meta: {
    name: 'Meta Llama', base: 'https://api.llama.com/compat/v1/', console: 'https://llama.developer.meta.com/api-keys',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['Llama-4-Maverick-17B-128E-Instruct-FP8', 'Llama-4-Scout-17B-16E-Instruct-FP8', 'Llama-3.3-70B-Instruct'],
    reasoning: () => [],
  },
  amazon: {
    name: 'Amazon Nova', base: 'https://api.nova.amazon.com/v1/', console: 'https://nova.amazon.com/dev',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['nova-pro-v1', 'nova-lite-v1', 'nova-micro-v1', 'nova-premier-v1'],
    reasoning: () => [],
  },
  microsoft: {
    name: 'GitHub Models / Azure AI', base: 'https://models.github.ai/inference/', console: 'https://github.com/settings/tokens',
    baseHint: 'GitHub Models default. Or set your Azure AI Foundry / OpenAI endpoint URL.',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['openai/gpt-4.1', 'openai/gpt-4.1-mini', 'openai/o4-mini', 'microsoft/Phi-4', 'deepseek/DeepSeek-R1', 'meta/Llama-4-Scout-17B-16E-Instruct'],
    reasoning: (model) => /(?:^|\/)(?:o\d|gpt-5|deepseek-r1)/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  cohere: {
    name: 'Cohere', base: 'https://api.cohere.ai/compatibility/v1/', console: 'https://dashboard.cohere.com/api-keys',
    include: /./, exclude: /embed|rerank/i, noStreamOptions: true,
    fallbackModels: ['command-a-03-2025', 'command-r-plus-08-2024', 'command-r-08-2024', 'command-a-reasoning-08-2025'],
    reasoning: (model) => /reasoning/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  perplexity: {
    name: 'Perplexity', base: 'https://api.perplexity.ai/', console: 'https://www.perplexity.ai/settings/api',
    include: /./, exclude: defaultExclude, noStreamOptions: true, noTools: true,
    fallbackModels: ['sonar', 'sonar-pro', 'sonar-reasoning', 'sonar-reasoning-pro', 'sonar-deep-research'],
    reasoning: (model) => /reasoning|deep-research/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  nvidia: {
    name: 'NVIDIA NIM', base: 'https://integrate.api.nvidia.com/v1/', console: 'https://build.nvidia.com/settings/api-keys',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /nemotron|deepseek-r1|qwq|qwen3/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  upstage: {
    name: 'Upstage (Solar)', base: 'https://api.upstage.ai/v1/', console: 'https://console.upstage.ai/api-keys',
    include: /./, exclude: /embed|document|ocr/i, noStreamOptions: true,
    fallbackModels: ['solar-pro2', 'solar-pro', 'solar-mini'],
    reasoning: (model) => /solar-pro2/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  ai21: {
    name: 'AI21 Labs (Jamba)', base: 'https://api.ai21.com/studio/v1/', console: 'https://studio.ai21.com/v2/account/api-key',
    include: /./, exclude: defaultExclude, noStreamOptions: true,
    fallbackModels: ['jamba-large-1.7', 'jamba-mini-1.7', 'jamba-1.5-large', 'jamba-1.5-mini'],
    reasoning: () => [],
  },
  inception: {
    name: 'Inception Labs (Mercury)', base: 'https://api.inceptionlabs.ai/v1/', console: 'https://platform.inceptionlabs.ai/dashboard/api-keys',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['mercury', 'mercury-coder', 'mercury-coder-small'],
    reasoning: () => [],
  },
  inflection: {
    name: 'Inflection AI (Pi)', base: 'https://api.inflection.ai/external/api/inference/openai/v1/', console: 'https://developers.inflection.ai/',
    include: /./, exclude: defaultExclude, noStreamOptions: true, noTools: true,
    fallbackModels: ['inflection_3_pi', 'inflection_3_productivity'],
    reasoning: () => [],
  },
  liquid: {
    name: 'Liquid AI (LFM)', base: 'https://api.liquid.ai/openai/v1/', console: 'https://labs.liquid.ai/',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['lfm-7b', 'lfm-40b', 'lfm2-8b-a1b'],
    reasoning: () => [],
  },
  nous: {
    name: 'Nous Research (Hermes)', base: 'https://inference-api.nousresearch.com/v1/', console: 'https://portal.nousresearch.com/api-keys',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['Hermes-4-70B', 'Hermes-4-405B', 'DeepHermes-3-Mistral-24B-Preview'],
    reasoning: (model) => /deephermes|hermes-4/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  aionlabs: {
    name: 'Aion Labs', base: 'https://api.aionlabs.ai/v1/', console: 'https://aionlabs.ai/',
    include: /./, exclude: defaultExclude,
    fallbackModels: ['aion-1.0', 'aion-1.0-mini', 'aion-rp-llama-3.1-8b'],
    reasoning: () => [],
  },
  cerebras: {
    name: 'Cerebras', base: 'https://api.cerebras.ai/v1/', console: 'https://cloud.cerebras.ai/',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /qwen-?3|gpt-oss/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  sambanova: {
    name: 'SambaNova', base: 'https://api.sambanova.ai/v1/', console: 'https://cloud.sambanova.ai/apis',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  together: {
    name: 'Together AI', base: 'https://api.together.xyz/v1/', console: 'https://api.together.xyz/settings/api-keys',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  fireworks: {
    name: 'Fireworks AI', base: 'https://api.fireworks.ai/inference/v1/', console: 'https://fireworks.ai/account/api-keys',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  deepinfra: {
    name: 'DeepInfra', base: 'https://api.deepinfra.com/v1/openai/', console: 'https://deepinfra.com/dash/api_keys',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  huggingface: {
    name: 'Hugging Face', base: 'https://router.huggingface.co/v1/', console: 'https://huggingface.co/settings/tokens',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  hyperbolic: {
    name: 'Hyperbolic', base: 'https://api.hyperbolic.xyz/v1/', console: 'https://app.hyperbolic.xyz/settings',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  novita: {
    name: 'Novita AI', base: 'https://api.novita.ai/v3/openai/', console: 'https://novita.ai/settings/key-management',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  siliconflow: {
    name: 'SiliconFlow', base: 'https://api.siliconflow.com/v1/', console: 'https://cloud.siliconflow.com/account/ak',
    baseHint: 'Global default. China: https://api.siliconflow.cn/v1/',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  chutes: {
    name: 'Chutes AI', base: 'https://llm.chutes.ai/v1/', console: 'https://chutes.ai/',
    include: /./, exclude: defaultExclude,
    reasoning: (model) => /r1|qwq|qwen3|thinking/i.test(model) ? ['low', 'medium', 'high'] : [],
  },
  baseten: {
    name: 'Baseten', base: 'https://inference.baseten.co/v1/', console: 'https://app.baseten.co/settings/api_keys',
    include: /./, exclude: defaultExclude,
    reasoning: () => [],
  },
  venice: {
    name: 'Venice AI', base: 'https://api.venice.ai/api/v1/', console: 'https://venice.ai/settings/api',
    include: /./, exclude: /embedding|tts|whisper|upscal|inpaint/i,
    fallbackModels: ['zai-org-glm-5', 'llama-3.3-70b', 'qwen3-235b-a22b'],
    reasoning: () => ['off', 'low', 'medium', 'high'],
  },
  openrouter: {
    name: 'OpenRouter', base: 'https://openrouter.ai/api/v1/', console: 'https://openrouter.ai/keys',
    include: /./, exclude: /embedding/i, reasoning: () => ['off', 'low', 'medium', 'high'],
  },
  custom: {
    name: 'Custom OpenAI-Compatible', base: '', console: 'https://platform.openai.com/docs/api-reference',
    baseHint: 'Any OpenAI-compatible base URL (e.g. https://api.example.com/v1/ or http://127.0.0.1:1234/v1/).',
    include: /./, exclude: /embedding/i, allowEmptyKeyLocal: true,
    reasoning: () => ['off', 'low', 'medium', 'high'],
  },
};
const validId = (id) => typeof id === 'string' && /^[\w][\w.:/@+-]{0,199}$/.test(id) && !id.includes('..');
// Thinking budgets (tokens), the same values Claude Code uses for "think" and "think hard"; high stays inside the 32K output of every model.
const budgets = { low: 4000, medium: 10000, high: 24000 };
const imageMime = (data) => data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('UklGR') ? 'image/webp' : 'image/png';

function normalizeBaseUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let parsed;
  try { parsed = new URL(trimmed); } catch { throw new Error('Enter a valid https:// (or local http://localhost) API base URL.'); }
  const host = parsed.hostname.toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new Error('Base URL must use https:// (or http:// for localhost).');
  }
  return parsed.href.replace(/\/+$/, '') + '/';
}

function parseCustomModels(raw) {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[\r\n,]+/);
  return [...new Set(items.map((item) => String(item).trim()).filter((id) => validId(id)))].slice(0, 100);
}

// DeepSeek's own web tools run on its servers. Progress comes in server_tool_event beside delta, one call at a time;
// the last chunk repeats all of them in server_tool_calls (steps, each with calls), used only if no progress came.
function serverToolSteps(choice, seen) {
  const step = (call, done) => ({
    queries: [call?.action?.queries ?? call?.action?.query ?? []].flat().filter((query) => typeof query === 'string' && query.trim()),
    reads: [call?.action?.url ?? []].flat().filter((url) => typeof url === 'string'),
    done, failed: call?.status === 'failed',
  });
  const event = choice.server_tool_event;
  if (event?.type === 'call_started' || event?.type === 'call_completed') {
    seen.events = true;
    return [step(event.call, event.type === 'call_completed')];
  }
  const summary = choice.delta?.server_tool_calls ?? choice.message?.server_tool_calls;
  if (seen.events || !Array.isArray(summary)) return [];
  return summary.flatMap((entry) => entry?.calls ?? []).map((call) => step(call, true));
}

function reasoningText(delta) {
  for (const value of [delta.reasoning_content, delta.reasoning]) {
    if (typeof value === 'string' && value) return value;
  }
  if (!Array.isArray(delta.reasoning_details)) return '';
  // OpenRouter can mirror the same text in both formats. Never display opaque data.
  return delta.reasoning_details.map(part => {
    if (part?.type === 'reasoning.text' && typeof part.text === 'string') return part.text;
    if (part?.type === 'reasoning.summary' && typeof part.summary === 'string') return part.summary;
    return '';
  }).join('');
}

// OpenRouter streams reasoning_details in pieces; pieces of one block (same type and index) are joined back.
function keepDetails(details, parts) {
  if (!Array.isArray(parts)) return;
  for (const part of parts) {
    if (!part || typeof part !== 'object' || typeof part.type !== 'string') continue;
    const last = details.at(-1);
    if (last && last.type === part.type && (last.index ?? null) === (part.index ?? null) && part.type !== 'reasoning.encrypted') {
      for (const field of ['text', 'summary']) if (typeof part[field] === 'string') last[field] = (last[field] ?? '') + part[field];
      for (const [field, value] of Object.entries(part)) if (!['text', 'summary', 'type', 'index'].includes(field) && value != null && value !== '') last[field] = value;
    } else details.push({ ...part });
  }
}

function createProviders(accounts) {
  // Extra keys of a provider are its extra accounts (accounts.cjs): one takes over when another is out of quota or money.
  const keyFile = (id, account = 'main') => path.join(app.getPath('userData'), account === 'main' ? `${id}-key.bin` : `${id}-key-${account}.bin`);
  const hasKey = (id) => (account) => fsSync.existsSync(keyFile(id, account));
  const configFile = () => path.join(app.getPath('userData'), 'providers-config.json');
  // The last model list each provider answered with is kept, so a slow or unreachable provider still shows what it had.
  const modelCacheFile = () => path.join(app.getPath('userData'), 'model-cache.json');
  const readModelCache = () => { try { return JSON.parse(fsSync.readFileSync(modelCacheFile(), 'utf8')) ?? {}; } catch { return {}; } };
  const writeModelCache = (id, entry) => { try { fsSync.writeFileSync(modelCacheFile(), JSON.stringify({ ...readModelCache(), [id]: entry })); } catch { /* the cache is optional */ } };
  let providerConfigs = null;
  async function loadConfigs() {
    if (providerConfigs) return providerConfigs;
    try {
      const parsed = JSON.parse(await fs.readFile(configFile(), 'utf8'));
      providerConfigs = parsed && typeof parsed === 'object' ? parsed : {};
    } catch { providerConfigs = {}; }
    return providerConfigs;
  }
  async function saveConfigs(next) {
    providerConfigs = next;
    await fs.writeFile(configFile(), JSON.stringify(next, null, 2), { mode: 0o600 });
  }
  async function baseUrlFor(id) {
    const provider = spec(id);
    const configs = await loadConfigs();
    const override = configs[id]?.baseUrl;
    const base = override || provider.base;
    if (!base) throw new Error(`Set a Base URL for ${provider.name} first.`);
    return base.endsWith('/') ? base : base + '/';
  }
  async function customModelsFor(id) {
    const configs = await loadConfigs();
    return parseCustomModels(configs[id]?.customModels);
  }
  const cache = new Map();
  const modelCapabilities = new Map();
  // OpenRouter publishes pricing and output types for each model; the picker shows them.
  const modelInfoStore = new Map();
  const modelWindows = new Map(); // provider -> Map(model, context window in tokens), as its model list says
  const listedWindow = (entry) => Number(entry.context_length ?? entry.max_input_tokens ?? entry.inputTokenLimit ?? entry.context_window ?? entry.max_context_length) || 0;
  const contextWindow = (id, model) => modelWindows.get(id)?.get(model) ?? null;
  const nonnegative = (raw) => {
    if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return null;
    const number = Number(raw);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };
  let priceListCache = null;
  let priceListRequest = null;

  function rememberPrices(data) {
    const value = Object.create(null);
    for (const entry of data) {
      const { id, canonical_slug: slug, pricing } = entry;
      const prompt = nonnegative(pricing?.prompt);
      const completion = nonnegative(pricing?.completion);
      if (!validId(id) || prompt === null || completion === null) continue;
      const price = { prompt, completion, cacheRead: nonnegative(pricing?.input_cache_read), cacheWrite: nonnegative(pricing?.input_cache_write) };
      value[id] = price;
      if (validId(slug)) value[slug] ??= price;
    }
    priceListCache = { at: Date.now(), value };
    return value;
  }

  function spec(id) {
    if (!Object.hasOwn(catalog, id)) throw new Error('Unknown model provider.');
    return catalog[id];
  }

  async function readKey(id) {
    spec(id);
    const account = accounts?.active(id) ?? 'main';
    return readStoredKey(id, hasKey(id)(account) ? account : 'main');
  }

  async function readStoredKey(id, account) {
    const encrypted = await fs.readFile(keyFile(id, account)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    return encrypted ? (await safeStorage.decryptStringAsync(encrypted)).result : '';
  }

  async function storeKey(id, key, account) {
    if (!key) {
      await fs.rm(keyFile(id, account), { force: true });
      return;
    }
    const temporary = keyFile(id, account) + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temporary, await safeStorage.encryptStringAsync(key), { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, keyFile(id, account));
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  function apiKeyValue(value, name) {
    if (typeof value !== 'string' || value.length > 500) throw new Error(`Enter a ${name} API key.`);
    const key = value.trim();
    if (key && !/^[\x21-\x7e]+$/.test(key)) throw new Error(`Enter a valid ${name} API key.`);
    return key;
  }

  async function request(id, route, key, signal, body, overrideBase) {
    const voice = id === 'groq';
    const provider = voice ? groqVoice : spec(id);
    const base = overrideBase || (voice ? provider.base : await baseUrlFor(id));
    const headers = id === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { ...(key && { Authorization: 'Bearer ' + key }), ...(id === 'openrouter' && { 'X-Title': 'Relay' }) };
    const multipart = body instanceof FormData;
    const payload = multipart ? body : body ? JSON.stringify(body, (_, v) => (typeof v === 'string' && v.toWellFormed ? v.toWellFormed() : v)) : undefined;
    const response = await fetch(base + route, {
      ...(body && { method: 'POST', body: payload }),
      signal, redirect: 'error',
      headers: { ...headers, ...(body && !multipart && { 'Content-Type': 'application/json' }) },
    }).catch((error) => {
      if (signal?.aborted) throw error;
      throw new Error(`Could not reach the ${provider.name} API.`);
    });
    if (response.ok) return response;
    const detail = await response.json().catch(() => null);
    const message = detail?.error?.message ?? detail?.[0]?.error?.message ?? detail?.message;
    if ([401, 403].includes(response.status)) throw new Error(`${provider.name} rejected the API key.`);
    if (response.status === 402) throw new Error(`${provider.name} reported insufficient balance.`);
    if (response.status === 429) throw new Error(`${provider.name} rate limit or quota reached.`);
    throw new Error(`${provider.name} returned HTTP ${response.status}${typeof message === 'string' ? ': ' + message.slice(0, 300) : '.'}`);
  }

  const groqSpeechModel = async () => await readStoredKey('groq') ? { provider: 'groq' } : null;

  async function configureGroqSpeech(value) {
    const key = apiKeyValue(value, groqVoice.name);
    if (key && !await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable.');
    await storeKey('groq', key);
    return Boolean(key);
  }

  // A recording from Relay's dictation (WAV) or from the phone's microphone (M4A); Groq reads the format from the file name.
  async function transcribeGroq(data, language, signal, { mime = 'audio/wav', name = 'dictation.wav' } = {}) {
    const key = await readStoredKey('groq');
    if (!key) throw new Error('Add a Groq API key in Settings → Voice first.');
    if (data.length > 25_000_000) throw new Error('Groq Whisper accepts recordings up to 25 MB.');

    const form = new FormData();
    form.set('file', new Blob([data], { type: mime }), name);
    form.set('model', 'whisper-large-v3-turbo');
    form.set('response_format', 'json');
    if (language !== 'auto') form.set('language', language);
    const response = await request('groq', 'audio/transcriptions', key, signal, form);
    const { text } = (await response.json()) ?? {};
    if (typeof text !== 'string') throw new Error('Groq returned an invalid transcript.');
    return { text: text.trim() };
  }

  // What was kept of a provider's last good answer, put back as if it had just been read: the names, and what OpenRouter and Mistral say
  // about each model (pictures, tools, kind, price).
  function useCachedModels(id, cached, extra = []) {
    const models = new Map();
    for (const [model, capabilities] of cached.models) models.set(model, capabilities ?? undefined);
    if (id === 'openrouter' || id === 'venice') modelInfoStore.set(id, new Map(cached.info ?? []));
    modelWindows.set(id, new Map(cached.windows ?? []));
    for (const model of extra) if (!models.has(model)) models.set(model, undefined);
    modelCapabilities.set(id, models);
    return [...models.keys()].sort().slice(0, 2000);
  }

  // Fetches OpenRouter's live weekly popularity ranking from openrouter.ai/rankings (best-effort, cached with models).
  async function fetchOpenrouterRankings() {
    try {
      const response = await fetch('https://openrouter.ai/rankings', {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return new Map();
      const html = await response.text();
      const ranks = new Map();
      let rank = 1;
      const add = (slug) => {
        const key = String(slug ?? '').toLowerCase();
        if (!key || ranks.has(key)) return;
        ranks.set(key, rank);
        const base = key.replace(/-\d{8}$/, '');
        if (base !== key && !ranks.has(base)) ranks.set(base, rank);
        rank++;
      };
      for (const match of html.matchAll(/\\?"permaslug\\?":\\?"([a-z0-9-]+\/[a-z0-9._:-]+)\\?"/gi)) add(match[1]);
      if (!ranks.size) {
        for (const match of html.matchAll(/\\?"model_permaslug\\?":\\?"([a-z0-9-]+\/[a-z0-9._:-]+)\\?"/gi)) add(match[1]);
      }
      return ranks;
    } catch { return new Map(); }
  }

  async function fetchModels(id, key, { baseUrl: overrideBase, customModels: extraRaw } = {}) {
    const provider = spec(id);
    const extra = extraRaw !== undefined ? parseCustomModels(extraRaw) : await customModelsFor(id);
    const models = new Map();
    const info = new Map();
    let fetched = false;
    try {
      // OpenRouter's plain list holds only models that answer with text: the picture-only ones and weekly popularity rankings
      // are fetched in parallel so the wait is the longer request, not their sum.
      const picturesRequest = id === 'openrouter'
        ? request(id, 'models?output_modalities=image', key, AbortSignal.timeout(30000), undefined, overrideBase).then((answer) => answer.json()).then((body) => body.data).catch(() => null)
        : null;
      const rankingsRequest = id === 'openrouter' ? fetchOpenrouterRankings() : null;
      const response = await request(id, id === 'anthropic' ? 'models?limit=1000' : 'models', key, AbortSignal.timeout(40000), undefined, overrideBase);
      const payload = await response.json();
      let data = Array.isArray(payload) ? payload : (payload.data ?? payload.models);
      const rankings = rankingsRequest ? await rankingsRequest : null;
      if (picturesRequest && Array.isArray(data)) {
        const pictures = await picturesRequest; // the text models stay usable without them
        const known = new Set(data.map((entry) => entry.id));
        if (Array.isArray(pictures)) data = [...data, ...pictures.filter((entry) => !known.has(entry.id))];
      }
      if (Array.isArray(data)) {
        fetched = true;
        for (const entry of data) {
          if (id === 'together' && entry.type && !['chat', 'language'].includes(entry.type)) continue;
          const model = String(entry.id ?? entry.name ?? '').replace(/^models\//, '');
          if (!validId(model) || !provider.include.test(model) || provider.exclude?.test(model)) continue;
          if (listedWindow(entry)) {
            if (!modelWindows.has(id)) modelWindows.set(id, new Map());
            modelWindows.get(id).set(model, listedWindow(entry));
          } else if (id === 'venice' && Number.isFinite(Number(entry.model_spec?.availableContextTokens)) && Number(entry.model_spec.availableContextTokens) > 0) {
            if (!modelWindows.has(id)) modelWindows.set(id, new Map());
            modelWindows.get(id).set(model, Number(entry.model_spec.availableContextTokens));
          }
          models.set(model, id === 'mistral' ? {
            images: entry.capabilities?.vision === true, tools: entry.capabilities?.function_calling === true,
          } : id === 'openrouter' ? {
            images: entry.architecture?.input_modalities?.includes('image') === true,
            tools: entry.supported_parameters?.includes('tools') === true,
          } : id === 'venice' ? {
            images: entry.model_spec?.capabilities?.supportsVision === true,
            tools: entry.model_spec?.capabilities?.supportsFunctionCalling === true,
          } : undefined);
          if (id === 'openrouter') {
            const output = Array.isArray(entry.architecture?.output_modalities) ? entry.architecture.output_modalities : ['text'];
            // OpenRouter reports -1 for routers whose price depends on the model they pick.
            const variable = [entry.pricing?.prompt, entry.pricing?.completion].some((value) => Number(value) < 0);
            const canonical = String(entry.canonical_slug ?? '').toLowerCase();
            const baseId = model.toLowerCase().replace(/:free$/, '').replace(/-\d{8}$/, '');
            const rank = rankings?.get(canonical) ?? rankings?.get(model.toLowerCase()) ?? rankings?.get(baseId) ?? null;
            info.set(model, {
              name: String(entry.name ?? '').replace(/^[^:]{1,40}:\s*/, '') || null,
              prompt: nonnegative(entry.pricing?.prompt), completion: nonnegative(entry.pricing?.completion), image: nonnegative(entry.pricing?.image),
              imageOutput: nonnegative(entry.pricing?.image_output ?? entry.pricing?.image_token),
              cacheRead: nonnegative(entry.pricing?.input_cache_read),
              context: nonnegative(entry.context_length), output, input: entry.architecture?.input_modalities ?? ['text'], variable,
              ...(rank !== null && { rank }),
              ...(Number.isFinite(Number(entry.created)) && { created: Number(entry.created) }),
              // OpenRouter's own routers can answer with a picture but are chat models.
              kind: output.includes('video') ? 'video' : output.includes('image') && !model.startsWith('openrouter/') ? 'image' : output.includes('audio') && !output.includes('text') ? 'audio' : 'text',
            });
          } else if (id === 'venice') {
            const spec = entry.model_spec ?? {};
            const caps = spec.capabilities ?? {};
            const pricePerTok = (node) => {
              const usd = typeof node === 'number' ? node : node?.usd;
              return Number.isFinite(Number(usd)) && Number(usd) >= 0 ? Number(usd) / 1e6 : null;
            };
            const kind = entry.type === 'image' ? 'image' : entry.type === 'video' ? 'video' : entry.type === 'audio' ? 'audio' : 'text';
            info.set(model, {
              name: spec.name ? String(spec.name) : null,
              prompt: pricePerTok(spec.pricing?.input),
              completion: pricePerTok(spec.pricing?.output),
              image: null,
              imageOutput: null,
              cacheRead: pricePerTok(spec.pricing?.cache_input ?? spec.pricing?.cache_read ?? spec.pricing?.cacheRead),
              cacheWrite: pricePerTok(spec.pricing?.cache_write ?? spec.pricing?.cacheWrite),
              context: nonnegative(spec.availableContextTokens),
              output: [kind],
              input: [
                'text',
                ...(caps.supportsVision ? ['image'] : []),
                ...(caps.supportsAudioInput ? ['audio'] : []),
                ...(caps.supportsVideoInput ? ['video'] : []),
              ],
              variable: false,
              ...(Number.isFinite(Number(entry.created)) && { created: Number(entry.created) }),
              kind,
            });
          }
        }
        if (id === 'openrouter') {
          modelInfoStore.set(id, info);
          rememberPrices(data);
        } else if (id === 'venice') {
          modelInfoStore.set(id, info);
        }
        if (!overrideBase && models.size) writeModelCache(id, { at: Date.now(), models: [...models.entries()], info: [...info.entries()], windows: [...(modelWindows.get(id) ?? [])] });
      }
    } catch (error) {
      // The provider did not answer in time or could not be reached (not a refused key or an empty account): its last good list is used.
      const cached = !overrideBase && !/rejected the API key|insufficient balance/i.test(String(error?.message)) ? readModelCache()[id] : null;
      if (cached?.models?.length) return useCachedModels(id, cached, extra);
      // Never swallow auth / reachability errors unless fallback/custom models exist for a 404/405 /models endpoint.
      const missingEndpoint = /HTTP (?:400|404|405|501)\b/.test(String(error?.message));
      if (!missingEndpoint || (!provider.fallbackModels?.length && !extra.length)) throw error;
    }
    if (!models.size && provider.fallbackModels?.length) {
      for (const model of provider.fallbackModels) models.set(model, undefined);
    }
    for (const model of extra) if (!models.has(model)) models.set(model, undefined);
    if (!fetched && !models.size) throw new Error(`${provider.name} returned an invalid model list.`);
    modelCapabilities.set(id, models);
    return [...models.keys()].sort().slice(0, 2000);
  }

  // OpenRouter and Mistral tell per model whether it sees pictures and calls tools. Right after a start the list has not been
  // read yet, so it is read before the first message (an answer that takes too long does not hold the message back).
  async function ensureCapabilities(id) {
    if (!['openrouter', 'mistral'].includes(id) || modelCapabilities.has(id)) return;
    let timer;
    await Promise.race([list(id).catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, 8000); })]);
    clearTimeout(timer);
  }

  function visualCapabilities(id, model) {
    const advertised = modelCapabilities.get(id)?.get(model);
    if (advertised) return advertised;
    const provider = catalog[id];
    const m = String(model ?? '').toLowerCase();
    const images = ['openai', 'anthropic', 'gemini', 'xai', 'xai_api'].includes(id)
      || (id === 'deepseek' && /^deepseek-(?:v4-)?flash(?:-vision-exp)?$/i.test(model))
      || /vision|[-_]vl\b|4v|4\.5v|omni|pixtral|llama-4|kimi-k2\.5|nova-(?:pro|lite|premier)|seed-1[.-]6|step-1o|step-1v|qwen3\.5/i.test(m);
    const tools = !provider?.noTools;
    return { images, tools };
  }

  async function configure({ provider: id, key: value, baseUrl, customModels }) {
    const provider = spec(id);
    const configs = { ...(await loadConfigs()) };
    const existingConfig = configs[id] ?? {};
    const nextBase = baseUrl !== undefined ? normalizeBaseUrl(baseUrl) : (existingConfig.baseUrl ?? '');
    const nextCustomModels = customModels !== undefined ? parseCustomModels(customModels) : (existingConfig.customModels ?? []);
    const key = apiKeyValue(value, provider.name);
    const effectiveBase = nextBase || provider.base;
    const isLocalCustom = Boolean(provider.allowEmptyKeyLocal && /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|::1)(?::\d+)?\//i.test(effectiveBase));
    if (!key && !isLocalCustom) {
      await storeKey(id, '');
      delete configs[id];
      await saveConfigs(configs);
      cache.delete(id);
      modelCapabilities.delete(id);
      if (id === 'openrouter') {
        modelInfoStore.delete(id);
        priceListCache = null;
      }
      return [];
    }
    if (!effectiveBase) throw new Error(`Enter a Base URL for ${provider.name}.`);
    if (key && !await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable.');
    const models = await fetchModels(id, key, { baseUrl: effectiveBase, customModels: nextCustomModels });
    await storeKey(id, key);
    if (nextBase || nextCustomModels.length || isLocalCustom) {
      configs[id] = { ...(nextBase && { baseUrl: nextBase }), ...(nextCustomModels.length && { customModels: nextCustomModels }), ...(isLocalCustom && !key && { keyless: true }) };
    } else {
      delete configs[id];
    }
    await saveConfigs(configs);
    cache.set(id, models);
    return models;
  }

  const refreshing = new Set();
  async function list(id, fresh = false) {
    const key = await readKey(id);
    const configs = await loadConfigs();
    const keyless = Boolean(configs[id]?.keyless && configs[id]?.baseUrl);
    // The first look at a list this session (when the provider is slow, or the network is busy) does not wait for the provider: the
    // copy kept from the last time is shown at once and replaced by a fresh one as soon as it has arrived. "Refresh" asks for a fresh one.
    const kept = !fresh && key && !cache.has(id) && !configs[id]?.baseUrl ? readModelCache()[id] : null;
    if (kept?.models?.length) {
      const names = useCachedModels(id, kept, await customModelsFor(id));
      cache.set(id, names);
      if (!refreshing.has(id)) {
        refreshing.add(id);
        void fetchModels(id, key).then((models) => cache.set(id, models)).catch(() => {}).finally(() => refreshing.delete(id));
      }
      return names;
    }
    const models = (key || keyless) ? await fetchModels(id, key) : [];
    cache.set(id, models);
    return models;
  }

  async function status() {
    const configs = await loadConfigs();
    const entries = await Promise.all(Object.entries(catalog).map(async ([id, { name, console, base, baseHint }]) => {
      const hasKey = Boolean(await readKey(id).catch(() => ''));
      const cfg = configs[id] ?? {};
      return {
        id, name, console, base, baseHint: baseHint ?? '',
        baseUrl: cfg.baseUrl ?? '',
        customModels: Array.isArray(cfg.customModels) ? cfg.customModels : [],
        configured: hasKey || Boolean(cfg.keyless && cfg.baseUrl),
      };
    }));
    return entries;
  }

  async function editorInfill(id, model, before, after, signal) {
    if (id !== 'deepseek' || !['deepseek-flash', 'deepseek-v4-pro'].includes(model)) return null;
    const key = await readKey(id);
    if (!key) throw new Error('Add a DeepSeek API key in Settings → Providers first.');
    const response = await request(id, 'beta/completions', key, signal, {
      model, prompt: before, suffix: after, max_tokens: 128, temperature: 0.2, echo: false, stream: false,
    });
    return (await response.json()).choices?.[0]?.text ?? '';
  }

  async function connect(id, model) {
    const provider = spec(id);
    const key = await readKey(id);
    const configs = await loadConfigs();
    const keyless = Boolean(configs[id]?.keyless && configs[id]?.baseUrl);
    if (!key && !keyless) throw new Error(`Add a ${provider.name} API key in Settings → Providers first.`);
    if (!(cache.get(id) ?? []).includes(model) && !(await list(id)).includes(model)) {
      throw new Error(`That ${provider.name} model is unavailable. Refresh the model list.`);
    }
    const send = (body, signal, using) => (id === 'anthropic' ? anthropicStream(body, using, signal) : openaiStream(id, body, using, signal));
    if (!accounts || accounts.list(id).length < 2) return (body, signal) => send(body, signal, key);
    return async function* (body, signal) {
      for (;;) {
        const account = accounts.pick(id, hasKey(id));
        let started = false;
        try {
          for await (const entry of send(body, signal, await readKey(id))) { started = true; yield entry; }
          return;
        } catch (error) {
          if (started || signal?.aborted || !accounts.auto(id) || !isLimitError(error.message)) throw error;
          // An empty balance does not refill by itself; a rate limit usually does within the hour.
          accounts.markLimited(id, account, Date.now() + (/balance|credits/i.test(error.message) ? 6 : 0.5) * 3600000);
          if (accounts.pick(id, hasKey(id)) === account) throw error;
        }
      }
    };
  }

  async function accountList(id) {
    spec(id);
    return { auto: accounts.auto(id), accounts: accounts.list(id).map((entry) => ({ ...entry, signedIn: hasKey(id)(entry.id), detail: hasKey(id)(entry.id) ? 'API key saved' : 'No key' })) };
  }

  async function accountAction(id, action, value) {
    const provider = spec(id);
    if (action === 'add') {
      const key = apiKeyValue(value?.key, provider.name);
      if (!key) throw new Error('Paste an API key.');
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable.');
      await fetchModels(id, key); // a key the provider refuses is not kept
      const added = accounts.add(id, value?.label);
      await storeKey(id, key, added);
      return { added };
    }
    if (action === 'use') accounts.use(id, value);
    else if (action === 'remove') { accounts.remove(id, value); await storeKey(id, '', value); }
    else if (action === 'auto') accounts.setAuto(id, value);
    else throw new Error('Unknown account action.');
    return {};
  }

  async function* sse(response) {
    let pending = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      pending += chunk;
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).trimEnd();
        pending = pending.slice(newline + 1);
        if (line.startsWith('data:')) yield line.slice(5).trim();
      }
    }
    if (pending.trim().startsWith('data:')) yield pending.trim().slice(5).trim();
  }

  const parseArgs = (text) => {
    try { return JSON.parse(text || '{}'); } catch { return null; }
  };

  // Models such as DeepSeek V4.1 Flash 1214 send many independent tool calls in one reply; all of them are kept.
  const MAX_CALLS = 32;
  async function* openaiStream(id, body, key, signal) {
    const messages = body.messages.map(({ role, content, images, thinking, tool_calls, tool_call_id }) => ({
      role,
      content: images?.length
        ? [{ type: 'text', text: content }, ...images.map((data) => ({ type: 'image_url', image_url: { url: `data:${imageMime(data)};base64,` + data } }))]
        : content,
      ...(id === 'deepseek' && thinking && { reasoning_content: thinking }),
      // OpenRouter: the reasoning behind a round of tool calls goes back with it, as the model wrote it
      // (reasoning_details, which also carries signed or encrypted parts) or else as plain text. Models
      // such as DeepSeek in thinking mode and Gemini continue a tool loop from it.
      ...(id === 'openrouter' && tool_calls?.length && (Array.isArray(tool_calls[0]?.reasoning_details)
        ? { reasoning_details: tool_calls[0].reasoning_details }
        : thinking && { reasoning: thinking })),
      ...(tool_call_id && { tool_call_id }),
      ...(tool_calls && { tool_calls: tool_calls.map((call, index) => ({
        id: call.id || `call_${index}`, type: 'function',
        function: { name: call.function.name, arguments: JSON.stringify(call.function.arguments ?? {}) },
        ...(call.extra_content && { extra_content: call.extra_content }),
      })) }),
    }));
    const think = body.think;
    const effort = typeof think === 'string' && budgets[think] ? think : think === true ? 'medium' : null;
    const reasoningModel = id === 'openai' && /^(?:o\d|gpt-5)/i.test(body.model);
    const provider = spec(id);
    const payload = {
      model: body.model, messages, stream: true, ...(body.tools && !provider.noTools && { tools: body.tools }),
      ...(!provider.noStreamOptions && { stream_options: { include_usage: true } }),
      // No output limit unless one is given: the model's own maximum applies.
      ...(body.options.num_predict && (reasoningModel ? { max_completion_tokens: body.options.num_predict } : { max_tokens: body.options.num_predict })),
      ...(body.options.temperature !== undefined && !reasoningModel && { temperature: body.options.temperature }),
    };
    if (id === 'deepseek') {
      // Server-side web search and page reading (deepseek-flash only); the answer cites its sources itself.
      if (body.nativeWeb && payload.tools) payload.tools = [...payload.tools, { type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }];
      const level = !think || think === 'off' ? 'none' : ['low', 'high', 'max'].includes(think) ? think : 'high';
      payload.reasoning_effort = level;
      payload.thinking = { type: level === 'none' ? 'disabled' : 'enabled' };
      // In thinking mode DeepSeek rejects (HTTP 400) any assistant message that comes back without its
      // reasoning_content once a tool was used in that conversation turn. Relay's saved history keeps only
      // the final text of earlier turns, so every assistant message carries the field, empty when the
      // reasoning was not kept. (DeepSeek ignores it for turns that used no tools.)
      for (const message of messages) {
        if (message.role !== 'assistant') continue;
        if (level === 'none') delete message.reasoning_content;
        else if (typeof message.reasoning_content !== 'string') message.reasoning_content = '';
      }
    }
    // OpenRouter: an explicit level is sent; "off" turns reasoning off; no choice leaves it to the model (some models
    // cannot run without reasoning and answer HTTP 400 when it is switched off).
    else if (id === 'openrouter') {
      if (effort) payload.reasoning = { effort, exclude: false };
      else if (think === 'off' || think === false || think === 'none') payload.reasoning = { enabled: false };
    }
    else if (effort && ['openai', 'gemini', 'xai', 'xai_api'].includes(id)) payload.reasoning_effort = effort;

    let response;
    try { response = await request(id, 'chat/completions', key, signal, payload); }
    catch (error) {
      // A model that insists on reasoning, or an OpenAI-compatible gateway that rejects stream_options: retry cleanly once.
      if (id === 'openrouter' && payload.reasoning?.enabled === false && /reasoning is mandatory/i.test(String(error?.message))) {
        delete payload.reasoning;
        response = await request(id, 'chat/completions', key, signal, payload);
      } else if (payload.stream_options && /HTTP 400|stream_options|unrecognized|extra_forbidden|invalid/i.test(String(error?.message))) {
        delete payload.stream_options;
        response = await request(id, 'chat/completions', key, signal, payload);
      } else throw error;
    }
    const calls = [];
    const details = [];
    let usage;
    let reason;
    const tokenUsage = () => ({
      prompt_eval_count: usage?.prompt_tokens, eval_count: usage?.completion_tokens,
      prompt_cache_count: usage?.prompt_tokens_details?.cached_tokens ?? usage?.prompt_cache_hit_tokens ?? 0,
    });
    const finish = () => ({
      done: true, done_reason: reason === 'length' ? 'length' : reason,
      message: { tool_calls: calls.filter(Boolean).map(({ id: callId, name, args, extra }, index) => ({
        id: callId, function: { name, arguments: parseArgs(args) }, ...(extra && { extra_content: extra }),
        ...(index === 0 && details.length && { reasoning_details: details }),
      })) },
      ...tokenUsage(),
    });
    const serverTools = {};
    let hasReasoning = false;
    for await (const data of sse(response)) {
      if (data === '[DONE]') break;
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      if (event.error) throw new Error(`${catalog[id].name}: ${event.error.message ?? 'the response was interrupted.'}`);
      if (event.usage) {
        usage = event.usage;
        yield { partialUsage: tokenUsage() };
      }
      const choice = event.choices?.[0];
      if (!choice) continue;
      reason = choice.finish_reason ?? reason;
      for (const part of choice.delta?.tool_calls ?? []) {
        const index = Number.isInteger(part.index) ? part.index : calls.length;
        if (index < 0 || index >= MAX_CALLS) continue;
        const call = calls[index] ??= { id: '', name: '', args: '' };
        call.id = part.id ?? call.id;
        call.extra = part.extra_content ?? call.extra;
        call.name += part.function?.name ?? '';
        call.args += part.function?.arguments ?? '';
      }
      const delta = choice.delta ?? {};
      for (const webSearch of serverToolSteps(choice, serverTools)) yield { message: { webSearch } };
      const citations = (delta.annotations ?? choice.message?.annotations ?? [])
        .map((item) => item?.url_citation ?? item).filter((item) => typeof item?.url === 'string')
        .map((item) => ({ title: String(item.title ?? item.url), url: item.url }));
      if (citations.length) yield { message: { webSearch: { sources: citations } } };
      if (id === 'openrouter') keepDetails(details, delta.reasoning_details ?? (!hasReasoning && choice.message?.reasoning_details));
      let thinking = reasoningText(delta);
      if (!thinking && !hasReasoning && choice.message) thinking = reasoningText(choice.message);
      if (thinking) hasReasoning = true;
      yield { message: { content: delta.content ?? undefined, thinking: thinking || undefined } };
    }
    const result = finish();
    const tokens = usage?.completion_tokens_details?.reasoning_tokens;
    if (id === 'openrouter' && Number.isSafeInteger(tokens) && tokens > 0) result.reasoningTokens = tokens;
    yield result;
  }

  async function* anthropicStream(body, key, signal) {
    const system = body.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
    const messages = [];
    const push = (role, block) => {
      const last = messages.at(-1);
      if (last?.role === role) last.content.push(...block);
      else messages.push({ role, content: block });
    };
    for (const message of body.messages) {
      if (message.role === 'system') continue;
      if (message.role === 'tool') {
        push('user', [{ type: 'tool_result', tool_use_id: message.tool_call_id, content: message.content }]);
        continue;
      }
      const blocks = message.role === 'assistant' && Array.isArray(message.provider_blocks) ? [...message.provider_blocks] : [];
      for (const data of message.images ?? []) blocks.push({ type: 'image', source: { type: 'base64', media_type: imageMime(data), data } });
      if (message.content) blocks.push({ type: 'text', text: message.content });
      for (const call of message.tool_calls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.function.name, input: call.function.arguments ?? {} });
      }
      if (blocks.length) push(message.role, blocks);
    }
    const budget = budgets[body.think] ?? (body.think === true ? budgets.medium : 0);
    // The Anthropic API requires a value; with no limit given it gets a high one instead of a small default.
    const maxTokens = Math.max(body.options.num_predict || 32000, budget ? budget + 4096 : 0);
    const response = await request('anthropic', 'messages', key, signal, {
      model: body.model, system, messages, stream: true, max_tokens: maxTokens,
      ...(budget && { thinking: { type: 'enabled', budget_tokens: budget } }),
      ...(!budget && body.options.temperature !== undefined && { temperature: body.options.temperature }),
      ...(body.tools && { tools: body.tools.map(({ function: tool }) => ({
        name: tool.name, description: tool.description, input_schema: tool.parameters,
      })) }),
    });
    const calls = [];
    const blocks = [];
    let input = 0;
    let cached = 0;
    let cacheWrite = 0;
    let output = 0;
    let reason;
    const tokenUsage = () => ({ prompt_eval_count: input, eval_count: output, prompt_cache_count: cached, prompt_cache_write_count: cacheWrite });
    for await (const data of sse(response)) {
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      if (event.type === 'error') throw new Error('Anthropic: ' + (event.error?.message ?? 'the response was interrupted.'));
      if (event.type === 'message_start') {
        const start = event.message?.usage ?? {};
        cached = start.cache_read_input_tokens ?? 0;
        cacheWrite = start.cache_creation_input_tokens ?? 0;
        input = (start.input_tokens ?? 0) + cached + cacheWrite;
        if (event.message?.usage) yield { partialUsage: tokenUsage() };
      }
      if (event.type === 'content_block_start') {
        blocks[event.index] = { ...event.content_block };
        if (event.content_block.type === 'tool_use' && calls.length < MAX_CALLS) {
          calls.push({ index: event.index, id: event.content_block.id, name: event.content_block.name, args: '' });
        }
      }
      if (event.type === 'content_block_delta') {
        const delta = event.delta;
        const block = blocks[event.index];
        if (delta.type === 'text_delta') yield { message: { content: delta.text } };
        else if (delta.type === 'thinking_delta') {
          if (block) block.thinking = (block.thinking ?? '') + delta.thinking;
          yield { message: { thinking: delta.thinking } };
        } else if (delta.type === 'signature_delta' && block) block.signature = (block.signature ?? '') + delta.signature;
        else if (delta.type === 'input_json_delta') {
          const call = calls.find((entry) => entry.index === event.index);
          if (call) call.args += delta.partial_json;
        }
      }
      if (event.type === 'message_delta') {
        reason = event.delta?.stop_reason ?? reason;
        output = event.usage?.output_tokens ?? output;
        if (event.usage) yield { partialUsage: tokenUsage() };
      }
      if (event.type === 'message_stop') break;
    }
    yield {
      done: true, done_reason: reason === 'max_tokens' ? 'length' : reason,
      message: {
        tool_calls: calls.map(({ id, name, args }) => ({ id, function: { name, arguments: parseArgs(args) } })),
        provider_blocks: blocks.filter((block) => ['thinking', 'redacted_thinking'].includes(block?.type)),
      },
      ...tokenUsage(),
    };
  }

  const reasoning = ({ provider, model }) => validId(model) ? spec(provider).reasoning(model) : [];
  const openConsole = (id) => shell.openExternal(spec(id).console);

  // ---------- Image generation with API keys (Nano Banana, GPT Image, Grok Image) ----------
  const imageCache = new Map();
  const imagePatterns = {
    gemini: /^gemini-[\w.-]*image/i,
    openai: /^(?:gpt-image|dall-e-3)/i,
    xai: /^grok-[\w.-]*image/i,
  };
  async function priceList(force = false) {
    if (priceListRequest) return priceListRequest;
    priceListRequest = (async () => {
      if (force !== true && priceListCache && Date.now() - priceListCache.at < 6 * 3600000) return priceListCache.value;
      const key = (await readKey('openrouter').catch(() => '')) || '';
      await fetchModels('openrouter', key);
      return priceListCache?.value ?? null;
    })();
    try { return await priceListRequest; }
    catch { return priceListCache?.value ?? null; }
    finally { priceListRequest = null; }
  }

  async function modelInfo(id) {
    if (id !== 'openrouter' && id !== 'venice') return {};
    if (!modelInfoStore.has(id) || !modelInfoStore.get(id)?.size) await list(id).catch(() => []);
    return Object.fromEntries(modelInfoStore.get(id) ?? []);
  }

  async function imageModels(id) {
    if (id === 'openrouter') {
      if (!await readKey(id)) return [];
      if (!modelInfoStore.has(id)) await list(id).catch(() => []);
      return [...(modelInfoStore.get(id) ?? [])].filter(([, entry]) => entry.kind === 'image').map(([model]) => model).sort();
    }
    if (!imagePatterns[id]) return [];
    const cached = imageCache.get(id);
    if (cached && Date.now() - cached.at < 10 * 60000) return cached.models;
    const key = await readKey(id);
    if (!key) return [];
    const response = await request(id, id === 'anthropic' ? 'models?limit=1000' : 'models', key, AbortSignal.timeout(15000));
    const payload = await response.json();
    const models = [...new Set((payload.data ?? payload.models ?? []).map((entry) => String(entry.id ?? entry.name ?? '').replace(/^models\//, ''))
      .filter((model) => imagePatterns[id].test(model) && !/tts|audio|live|embedding/i.test(model)))].sort();
    imageCache.set(id, { at: Date.now(), models });
    return models;
  }

  async function generateImage(id, model, { prompt, aspect, transparent, signal, references = [] }) {
    const key = await readKey(id);
    if (!key) throw new Error(`Add a ${spec(id).name} API key first.`);
    if (id === 'gemini') {
      const ratio = { square: '1:1', landscape: '3:2', portrait: '2:3' }[aspect];
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', signal, redirect: 'error',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt + (transparent ? '\nPlain, uniform background that is easy to cut out.' : '') },
            ...references.map((picture) => ({ inlineData: { mimeType: picture.mime, data: picture.data } }))] }],
          generationConfig: { responseModalities: ['IMAGE', 'TEXT'], ...(ratio && { imageConfig: { aspectRatio: ratio } }) },
        }, (_, v) => (typeof v === 'string' && v.toWellFormed ? v.toWellFormed() : v)),
      }).catch((error) => { if (signal?.aborted) throw error; throw new Error('Could not reach the Gemini API.'); });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Gemini: ${data.error?.message ?? 'HTTP ' + response.status}`);
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const inline = parts.find((part) => part.inlineData?.data)?.inlineData;
      if (!inline) throw new Error('Gemini returned no image' + (data.candidates?.[0]?.finishReason ? ` (${data.candidates[0].finishReason})` : '') + '.');
      const caption = parts.map((part) => part.text).filter(Boolean).join(' ').trim();
      return { data: inline.data, mime: inline.mimeType || 'image/png', revisedPrompt: caption || prompt, transparent: false };
    }
    if (references.length && id === 'openai') {
      if (!/^gpt-image/i.test(model)) throw new Error('Only the gpt-image models can edit a picture.');
      const form = new FormData();
      form.append('model', model);
      form.append('prompt', prompt + (transparent ? '\nPlain, uniform background that is easy to cut out.' : ''));
      form.append('output_format', 'png');
      references.slice(0, 4).forEach((picture, index) => {
        const extension = picture.mime === 'image/jpeg' ? 'jpg' : picture.mime === 'image/webp' ? 'webp' : 'png';
        form.append('image[]', new Blob([Buffer.from(picture.data, 'base64')], { type: picture.mime }), `reference-${index}.${extension}`);
      });
      const response = await fetch(spec(id).base + 'images/edits', {
        method: 'POST', body: form, signal, redirect: 'error', headers: { Authorization: 'Bearer ' + key },
      }).catch((error) => { if (signal?.aborted) throw error; throw new Error('Could not reach the OpenAI API.'); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`OpenAI: ${payload.error?.message ?? 'HTTP ' + response.status}`);
      const item = payload.data?.[0];
      if (!item?.b64_json) throw new Error('OpenAI returned no image.');
      return { data: item.b64_json, mime: 'image/png', revisedPrompt: prompt, transparent: false };
    }
    if (references.length && id === 'xai') throw new Error('xAI cannot edit a picture here. Choose a Gemini, OpenAI gpt-image or OpenRouter image model.');
    if (id === 'openai' || id === 'xai') {
      const gptImage = /^gpt-image/i.test(model);
      const sizes = gptImage ? { square: '1024x1024', landscape: '1536x1024', portrait: '1024x1536' }
        : { square: '1024x1024', landscape: '1792x1024', portrait: '1024x1792' };
      const body = id === 'xai'
        ? { model, prompt, n: 1, response_format: 'b64_json' }
        : { model, prompt, n: 1, size: sizes[aspect] ?? (gptImage ? 'auto' : '1024x1024'),
          ...(gptImage ? { output_format: 'png', ...(transparent && { background: 'transparent' }) } : { response_format: 'b64_json' }) };
      const response = await request(id, 'images/generations', key, signal, body);
      const item = (await response.json()).data?.[0];
      if (!item?.b64_json) throw new Error(`${spec(id).name} returned no image.`);
      return { data: item.b64_json, mime: 'image/png', revisedPrompt: item.revised_prompt || prompt, transparent: Boolean(gptImage && transparent) };
    }
    if (id === 'openrouter') {
      const ratio = { square: '1:1', landscape: '3:2', portrait: '2:3' }[aspect];
      const charged = (payload) => (Number.isFinite(payload.usage?.cost) ? { cost: payload.usage.cost } : {});
      // Models that only draw have an endpoint of their own; the ones that also write answer in chat.
      const drawsOnly = async () => {
        const answer = await request(id, 'images', key, signal, { model, prompt: prompt + (transparent ? '\nPlain, uniform background that is easy to cut out.' : ''),
          ...(ratio && { aspect_ratio: ratio }),
          ...(references.length && { input_references: references.map((picture) => ({ type: 'image_url', image_url: { url: `data:${picture.mime};base64,${picture.data}` } })) }) });
        const payload = await answer.json();
        const item = payload.data?.[0];
        if (!item?.b64_json) throw new Error('OpenRouter returned no image for this model.');
        return { ...charged(payload), data: item.b64_json, mime: item.media_type || imageMime(item.b64_json), revisedPrompt: prompt, transparent: false };
      };
      if (modelInfoStore.get('openrouter')?.get(model)?.output?.includes('text') === false) return drawsOnly();
      let response;
      try {
        response = await request(id, 'chat/completions', key, signal, {
          model, messages: [{ role: 'user', content: references.length
            ? [{ type: 'text', text: prompt + (transparent ? '\nPlain, uniform background that is easy to cut out.' : '') },
              ...references.map((picture) => ({ type: 'image_url', image_url: { url: `data:${picture.mime};base64,${picture.data}` } }))]
            : prompt + (transparent ? '\nPlain, uniform background that is easy to cut out.' : '') }],
          modalities: ['image', 'text'], stream: false, ...(ratio && { image_config: { aspect_ratio: ratio } }),
        });
      } catch (error) {
        if (!/\/images endpoint/.test(String(error?.message))) throw error;
        return drawsOnly();
      }
      const payload = await response.json();
      const message = payload.choices?.[0]?.message;
      const url = message?.images?.[0]?.image_url?.url ?? message?.images?.[0]?.url;
      const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(String(url ?? ''));
      if (!match) throw new Error('OpenRouter returned no image for this model.');
      return { ...charged(payload), data: match[2], mime: match[1], revisedPrompt: typeof message?.content === 'string' && message.content.trim() ? message.content.trim() : prompt, transparent: false };
    }
    throw new Error('This provider cannot generate images.');
  }

  // Prepaid balance where the provider exposes it; pay-as-you-go APIs have no 5-hour or weekly windows.
  async function balance(id) {
    const key = await readKey(id);
    if (!key) return { id, configured: false };
    try {
      if (id === 'deepseek') {
        const response = await request(id, 'user/balance', key, AbortSignal.timeout(10000));
        const data = await response.json();
        const info = data.balance_infos?.[0];
        const amount = info ? Number(info.total_balance) : NaN;
        return { id, configured: true, balance: info ? `${info.total_balance} ${info.currency}` : null, amount: Number.isFinite(amount) ? amount : null, currency: info?.currency ?? null, available: data.is_available !== false };
      }
      if (id === 'venice') {
        const response = await request(id, 'api_keys/rate_limits', key, AbortSignal.timeout(10000));
        const data = (await response.json())?.data ?? {};
        const balances = data.balances ?? {};
        const usd = Number(balances.USD);
        const diem = Number(balances.DIEM);
        const hasUsd = Number.isFinite(usd);
        const hasDiem = Number.isFinite(diem) && diem > 0;
        const label = hasUsd ? `${usd.toFixed(2)} USD left` : hasDiem ? `${diem.toFixed(2)} DIEM` : null;
        return {
          id, configured: true, balance: label,
          amount: hasUsd ? usd : null, currency: hasUsd ? 'USD' : null,
          available: data.accessPermitted !== false,
        };
      }
      if (id === 'openrouter') {
        // The money on the account: what was bought less what was used. A key may be refused this; then only the
        // spending limit of the key itself is known, and it is named as that.
        try {
          const account = (await (await request(id, 'credits', key, AbortSignal.timeout(10000))).json()).data;
          const left = Number(account?.total_credits) - Number(account?.total_usage);
          if (Number.isFinite(left)) return { id, configured: true, balance: `${left.toFixed(2)} left`, amount: left, currency: 'USD', limit: null };
        } catch { /* the key's own figures follow */ }
        const response = await request(id, 'key', key, AbortSignal.timeout(10000));
        const data = (await response.json()).data ?? {};
        const remaining = data.limit_remaining ?? (data.limit != null ? data.limit - (data.usage ?? 0) : null);
        return { id, configured: true, balance: remaining != null ? `${Number(remaining).toFixed(2)} left` : `${Number(data.usage ?? 0).toFixed(2)} used`,
          amount: remaining != null ? Number(remaining) : null, currency: 'USD', limit: data.limit != null ? Number(data.limit) : null, label: 'API key limit left' };
      }
    } catch (error) {
      return { id, configured: true, error: error.message };
    }
    return { id, configured: true };
  }
  return { accountList, accountAction, configure, list, status, connect, editorInfill, reasoning, openConsole, balance, modelInfo, priceList, imageModels, generateImage, visualCapabilities, ensureCapabilities, contextWindow, groqSpeechModel, configureGroqSpeech, transcribeGroq, ids: Object.keys(catalog) };
}

module.exports = { createProviders, providerCatalog: catalog, serverToolSteps, keepDetails };
