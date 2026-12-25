// Image generators Relay can call on behalf of any chat model: the ChatGPT subscription (through
// Codex) and API-key models such as Gemini's Nano Banana, OpenAI GPT Image and xAI Grok Image.
function imageModelName(provider, model) {
  const id = model.toLowerCase();
  if (provider === 'gemini') {
    const version = id.match(/gemini-([\d.]+)/)?.[1];
    if (id.includes('pro')) return `Nano Banana Pro${version ? ` (Gemini ${version})` : ''}`;
    return `Nano Banana${version ? ` (Gemini ${version} Flash)` : ''}`;
  }
  if (provider === 'openai') {
    if (id.startsWith('dall-e')) return 'DALL·E 3';
    const version = id.match(/gpt-image-([\w.]+)/)?.[1];
    return `GPT Image${version ? ' ' + version.replace(/-/g, ' ') : ''}`;
  }
  if (provider === 'xai') return 'Grok Image';
  return model;
}

function imageActivityLabel(generator, editing = false) {
  const name = generator?.id === 'codex' ? 'GPT Image' : generator?.name;
  return `Using Image · ${editing ? 'Editing' : 'Generating'} Image${name ? ' · ' + name : ''}`;
}

function createImageGenerators({ cliAgents, providers }) {
  let cache = null;
  let made = 0; // keeps the names of pictures made at the same moment apart

  async function codexOnly() {
    const accounts = await cliAgents.imageAccounts();
    if (!accounts.codex || accounts.codex === 'locked') return null;
    return { generators: [{ id: 'codex', name: 'ChatGPT Images' }], defaultGenerator: 'codex', forced: true };
  }

  async function list(force = false) {
    return (await listAll(force)).filter((item) => !item.locked);
  }
  // Also those the account cannot use now (shown with a lock in Settings).
  async function listAll(force = false) {
    if (!force && cache && Date.now() - cache.at < 60000) return cache.items;
    const items = [];
    const accounts = await cliAgents.imageAccounts().catch(() => ({}));
    if (accounts.codex) items.push({ id: 'codex', name: 'ChatGPT Images', detail: accounts.codex === 'locked' ? 'Needs a paid ChatGPT plan' : 'ChatGPT subscription via Codex', transparent: true, locked: accounts.codex === 'locked' });
    if (accounts.antigravity) items.push({ id: 'antigravity', name: 'Nano Banana', detail: 'Google account via Antigravity', transparent: false });
    const status = await providers.status().catch(() => []);
    for (const provider of ['gemini', 'openai', 'xai', 'openrouter']) {
      if (!status.find((entry) => entry.id === provider)?.configured) continue;
      const models = await providers.imageModels(provider).catch(() => []);
      // Newest first within a provider (ids sort ascending by version).
      for (const model of [...models].reverse()) {
        items.push({ id: `${provider}:${model}`, name: imageModelName(provider, model), detail: `${model} · ${provider === 'gemini' ? 'Gemini' : provider === 'openai' ? 'OpenAI' : provider === 'openrouter' ? 'OpenRouter' : 'xAI'} API key`,
          transparent: provider === 'openai' && /^gpt-image/i.test(model) });
      }
    }
    cache = { at: Date.now(), items };
    return items;
  }

  // Preferred order for "Automatic": subscription first, then Nano Banana, GPT Image, Grok.
  function pickDefault(items, preferred) {
    if (preferred && preferred !== 'auto' && items.some((item) => item.id === preferred)) return preferred;
    const rank = (item) => item.id === 'codex' ? 0 : item.id === 'antigravity' ? 1 : /pro/i.test(item.id) && item.id.startsWith('gemini') ? 3
      : item.id.startsWith('gemini') ? 2 : item.id.startsWith('openai:gpt-image') ? 4 : item.id.startsWith('openai') ? 5 : 6;
    return items.toSorted((a, b) => rank(a) - rank(b))[0]?.id ?? null;
  }

  // Which generators can take a picture as input (edit, restyle, polish a sketch).
  const supportsReferences = (id) => id === 'codex' || id === 'antigravity' || id.startsWith('gemini:') || id.startsWith('openrouter:') || /^openai:gpt-image/i.test(id);

  // Accept an exact id, a human name ("ChatGPT Images", "Nano Banana"), or "Name (id)" copied from the prompt.
  function resolveGenerator(items, generatorId) {
    if (!generatorId) return null;
    const raw = String(generatorId).trim();
    const exact = items.find((entry) => entry.id === raw);
    if (exact) return exact;
    const lower = raw.toLowerCase();
    const inParens = raw.match(/\(([^()]+)\)\s*$/)?.[1]?.trim().toLowerCase();
    return items.find((entry) => {
      const id = entry.id.toLowerCase();
      const name = (entry.name || '').toLowerCase();
      return id === lower || name === lower || (inParens && (id === inParens || name === inParens));
    }) ?? null;
  }

  async function generate(generatorId, options) {
    const raw = String(generatorId || '').trim();
    const wantsCodex = raw === 'codex' || /\(codex\)\s*$/i.test(raw) || /^chatgpt\s+images$/i.test(raw);
    const items = wantsCodex ? (await codexOnly())?.generators ?? [] : await list();
    const item = resolveGenerator(items, raw);
    if (!item) {
      const preview = items.slice(0, 6).map((entry) => entry.id).join(', ');
      const extra = items.length > 6 ? `, … (+${items.length - 6} more)` : '';
      throw new Error(`The image generator "${generatorId}" is not available. Available: ${preview || 'none'}${extra}.`);
    }
    if (options.references?.length && !supportsReferences(item.id)) throw new Error(`${item.name} cannot edit a picture. Choose a Gemini, OpenAI gpt-image, OpenRouter or ChatGPT Images generator.`);
    if (item.id === 'codex') return { ...(await cliAgents.generateImage(options)), generator: item };
    if (item.id === 'antigravity') return { ...(await cliAgents.generateAntigravityImage(options)), generator: item };
    const [provider, ...rest] = item.id.split(':');
    options.onStart?.();
    const image = await providers.generateImage(provider, rest.join(':'), options);
    const extension = image.mime === 'image/jpeg' ? 'jpg' : image.mime === 'image/webp' ? 'webp' : 'png';
    return { ...image, name: `${provider}-${Date.now()}-${++made}.${extension}`, generator: item };
  }

  return { list, listAll, codexOnly, pickDefault, resolveGenerator, generate, supportsReferences, invalidate: () => { cache = null; } };
}

module.exports = { imageActivityLabel, createImageGenerators };
