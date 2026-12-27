// What Relay knows about models that their providers do not always say, kept as data (src/model-manifest.json) the way
// T3 Code does it: the copy shipped with Relay, replaced by a newer one from the repository, which is kept on disk. A new
// model so needs a change to that file only, not a new release.
const fs = require('node:fs/promises');
const path = require('node:path');

const manifestUrl = 'https://raw.githubusercontent.com/Strix9322/Relay/main/src/model-manifest.json';
const freshFor = 60 * 60 * 1000;

const updated = (manifest) => Date.parse(manifest?.updatedAt) || 0;
const valid = (manifest) => manifest?.version === 1 && updated(manifest) > 0 && Object.values(manifest.providers ?? {}).length > 0
  && Object.values(manifest.providers).every((models) => Array.isArray(models)
    && models.every((model) => typeof model?.id === 'string' && Number.isSafeInteger(model.contextWindow) && model.contextWindow > 0));

function createModelManifest({ cacheFile, bundled = require('../model-manifest.json'), request = fetch, now = Date.now }) {
  let manifest = bundled;
  let checkedAt = -Infinity;
  let loaded = null;
  let refreshing = null;
  const take = (next) => valid(next) && updated(next) >= updated(manifest) && Boolean(manifest = next);
  const load = () => loaded ??= fs.readFile(cacheFile(), 'utf8').then((text) => { take(JSON.parse(text)); }).catch(() => {});
  async function refresh() {
    checkedAt = now();
    try {
      const response = await request(manifestUrl, { signal: AbortSignal.timeout(10000) });
      if (!response.ok || !take(await response.json())) return;
      await fs.mkdir(path.dirname(cacheFile()), { recursive: true });
      await fs.writeFile(cacheFile(), JSON.stringify(manifest));
    } catch { /* offline: the copy at hand stays */ }
  }
  // Answers at once with the copy at hand; an old one is checked in the background.
  async function current() {
    await load();
    if (!refreshing && now() - checkedAt >= freshFor) refreshing = refresh().finally(() => { refreshing = null; });
    return manifest;
  }
  return { current, settled: () => refreshing };
}

module.exports = { createModelManifest, manifestUrl };
