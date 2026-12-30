// Finds connectors in the app catalogs that Codex keeps on this computer. They are large (tens of megabytes), so they are
// read here, off the main thread, and only the entries that were asked for come back.
const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { iconKey, siteOf } = require('./connector-names.cjs');

const newest = (directory) => {
  try {
    const files = fs.readdirSync(directory).filter((file) => file.endsWith('.json')).map((file) => path.join(directory, file));
    const latest = files.map((file) => [fs.statSync(file).mtimeMs, file]).sort((a, b) => b[0] - a[0])[0]?.[1];
    return latest ? JSON.parse(fs.readFileSync(latest, 'utf8')) : null;
  } catch { return null; } // no Codex, or it is writing the file right now
};
const address = (value) => /^\/(?!\/)/.test(value ?? '') ? 'https://chatgpt.com' + value : /^https:\/\//.test(value ?? '') ? value : null;

function* entries(directory) {
  for (const plugin of newest(path.join(directory, 'remote_plugin_catalog'))?.plugins ?? []) {
    const release = plugin?.release;
    const look = release?.interface;
    const light = address(look?.logo_url) ?? address(look?.composer_icon_url);
    if (!light) continue;
    // A plugin with a name of its own ("gmail") was put in the catalog by OpenAI; the others are called "app-<id>".
    yield { ids: [plugin.canonical_app_id, ...(release.app_ids ?? [])], names: [iconKey(release.display_name), iconKey(plugin.name)],
      curated: !/^app-/.test(plugin.name ?? ''), site: siteOf(look.website_url), light, dark: address(look.logo_url_dark) };
  }
  for (const app of newest(path.join(directory, 'codex_app_directory'))?.connectors ?? []) {
    const light = address(app?.iconAssets?.['256_square']) ?? address(app?.logoUrl);
    if (!light) continue;
    yield { ids: [app.id], names: [iconKey(app.name)], curated: app.distributionChannel === 'DEFAULT_OAI_CATALOG', site: null,
      light, dark: address(app.iconDarkAssets?.['256_square']) ?? address(app.logoUrlDark) };
  }
}

const found = Object.fromEntries(workerData.wanted.map(({ key }) => [key, []]));
for (const entry of entries(workerData.directory)) {
  for (const { key, appId } of workerData.wanted) {
    const sameApp = Boolean(appId) && entry.ids.includes(appId);
    if (sameApp || entry.names.includes(key)) found[key].push({ sameApp, curated: entry.curated, site: entry.site, light: entry.light, dark: entry.dark });
  }
}
parentPort.postMessage(found);
