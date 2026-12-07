const usageFields = ['input', 'cached', 'cacheWrite', 'output'];
const usageRateKey = row => JSON.stringify([row.provider, row.model]);
const priceVendors = {
  openai: 'openai', codex: 'openai', anthropic: 'anthropic', claude: 'anthropic',
  gemini: 'google', antigravity: 'google', deepseek: 'deepseek', mistral: 'mistralai',
  xai: 'x-ai', xai_api: 'x-ai', qwen: 'qwen', moonshot: 'moonshotai', zhipu: 'z-ai',
  tencent: 'tencent', minimax: 'minimax', bytedance: 'bytedance', baidu: 'baidu',
  stepfun: 'stepfun', yi: '01-ai', meta: 'meta-llama', amazon: 'amazon',
  cohere: 'cohere', perplexity: 'perplexity', nvidia: 'nvidia', upstage: 'upstage',
  ai21: 'ai21', inception: 'inception', inflection: 'inflection', liquid: 'liquid',
  nous: 'nousresearch', aionlabs: 'aion-labs',
};

function indexReferencePrices(list) {
  const entries = Object.entries(list);
  const prices = new Map(entries);
  for (const [id, price] of entries) {
    const normalized = id.toLowerCase().replace(/\./g, '-');
    if (!prices.has(normalized)) prices.set(normalized, price);
  }
  return prices;
}

function usageTokenCounts({ input, output, cached, cacheWrite }) {
  const total = Math.max(0, input || 0);
  const read = Math.min(total, Math.max(0, cached || 0));
  const write = Math.min(total - read, Math.max(0, cacheWrite || 0));
  return [total - read - write, read, write, Math.max(0, output || 0)];
}

function latestClaudePrice(prices, family) {
  const pattern = new RegExp(`^anthropic/claude-${family}-(\\d+(?:[.-]\\d+)*)$`);
  let best = null, bestVer = null;
  for (const [key, price] of prices.entries()) {
    const match = pattern.exec(key.toLowerCase());
    if (!match) continue;
    const parts = match[1].split(/[.-]/).map(Number);
    if (!bestVer || parts.some((n, i) => n !== (bestVer[i] ?? 0)) && (() => {
      for (let i = 0; i < Math.max(parts.length, bestVer.length); i++) {
        const diff = (parts[i] ?? 0) - (bestVer[i] ?? 0);
        if (diff !== 0) return diff > 0;
      }
      return false;
    })()) {
      bestVer = parts;
      best = price;
    }
  }
  return best;
}

function vendorForPrice(provider, model) {
  if (provider === 'antigravity') {
    const name = String(model ?? '').toLowerCase();
    if (/(?:claude|opus|sonnet|haiku)/.test(name)) return 'anthropic';
    if (/^(?:gpt|o[134]\b|codex)/.test(name)) return 'openai';
    return 'google';
  }
  return Object.hasOwn(priceVendors, provider) ? priceVendors[provider] : null;
}

function usageModelRates(row, manual, prices) {
  const { provider, model } = row;
  if (provider === 'local') return [0, 0, 0, 0];
  const override = manual[usageRateKey(row)];
  if (override && usageFields.every(key => Number.isFinite(override[key]) && override[key] >= 0)) {
    return usageFields.map(key => override[key]);
  }
  if (provider === 'openrouter' && /:free$/.test(model)) return [0, 0, 0, 0];
  if (!prices) return null;
  const vendor = vendorForPrice(provider, model);
  let cleanModel = String(model ?? '').replace(/^models\//, '').replace(/\[[^\]]+\]$/, '').trim();
  if (vendor === 'anthropic' && /^(?:haiku|sonnet|opus)(?:[.-]\d|$)/i.test(cleanModel)) cleanModel = 'claude-' + cleanModel;
  const id = provider === 'openrouter' ? cleanModel.replace(/^~/, '') : vendor && vendor + '/' + cleanModel;
  if (!id) return null;
  const normalized = id.toLowerCase().replace(/\./g, '-');
  const base = normalized.replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2}|latest)$/, '');
  const trimmed = base.replace(/-(?:thinking|low|medium|high|max|fast)$/, '');
  const bareClaude = vendor === 'anthropic' ? /^anthropic\/claude-(haiku|sonnet|opus)$/.exec(trimmed)?.[1] : null;
  const price = prices.get(id) ?? prices.get(normalized) ?? (vendor && (prices.get(base) ?? prices.get(trimmed)))
    ?? (bareClaude ? latestClaudePrice(prices, bareClaude) : null)
    ?? (id === 'deepseek/deepseek-flash' ? prices.get('deepseek/deepseek-v4.1-flash-1017') : null);
  if (!price) return null;
  const { prompt, completion, cacheRead, cacheWrite } = price;
  return [prompt, cacheRead ?? prompt, cacheWrite ?? prompt, completion].map(rate => rate * 1e6);
}

function usageCosts(row, manual, prices) {
  const rates = usageModelRates(row, manual, prices);
  return rates?.map((rate, i) => (row[usageFields[i]] ?? 0) * rate / 1e6) ?? null;
}

if (typeof module !== 'undefined') module.exports = { usageFields, usageRateKey, indexReferencePrices, usageTokenCounts, usageModelRates, usageCosts };
