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

function usageModelRates(row, manual, prices) {
  const { provider, model } = row;
  if (provider === 'local') return [0, 0, 0, 0];
  const override = manual[usageRateKey(row)];
  if (override && usageFields.every(key => Number.isFinite(override[key]) && override[key] >= 0)) {
    return usageFields.map(key => override[key]);
  }
  if (provider === 'openrouter' && /:free$/.test(model)) return [0, 0, 0, 0];
  if (!prices) return null;
  const vendor = Object.hasOwn(priceVendors, provider) ? priceVendors[provider] : null;
  const id = provider === 'openrouter' ? model.replace(/^~/, '') : vendor && vendor + '/' + model.replace(/^models\//, '');
  if (!id) return null;
  const normalized = id.toLowerCase().replace(/\./g, '-');
  const base = normalized.replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2}|latest)$/, '');
  const price = prices.get(id) ?? prices.get(normalized) ?? (vendor && prices.get(base))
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
