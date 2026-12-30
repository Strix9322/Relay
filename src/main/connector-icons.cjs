// The real icon of a connector, downloaded once and kept on disk. It comes from the app catalog Codex keeps on this
// computer (the icons ChatGPT shows); a connector that is not in there gets the icon of its own website.
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const cheerio = require('cheerio');
const { iconKey, siteOf } = require('./connector-names.cjs');

const day = 24 * 60 * 60 * 1000;
const keepFor = 30 * day;  // then it is looked up again, while the old one is still shown
const retryAfter = day / 24; // for a connector whose icon was not found (or there was no connection)
const maxBytes = 2 * 1024 * 1024;
const maxStored = 200 * 1024;
const size = 64;

// What the bytes really are; the server's word is not taken for it.
function imageType(bytes) {
  if (bytes.length < 16) return null;
  if (bytes.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (bytes.readUInt16BE(0) === 0xffd8) return 'image/jpeg';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (bytes.readUInt32BE(0) === 0x00000100) return 'image/x-icon';
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(bytes.toString('utf8', 0, 2000).replace(/^\uFEFF/, ''))) return 'image/svg+xml';
  return null;
}
function dataUrl(bytes) {
  let type = imageType(bytes);
  if (!type) throw new Error('not a picture');
  if (type === 'image/png' || type === 'image/jpeg') {
    try {
      const image = require('electron').nativeImage.createFromBuffer(bytes);
      if (!image.isEmpty() && Math.max(...Object.values(image.getSize())) > size) { bytes = image.resize({ width: size, quality: 'best' }).toPNG(); type = 'image/png'; }
    } catch { /* outside Electron it stays as it is */ }
  }
  if (bytes.length > maxStored) throw new Error('the icon is too large');
  return `data:${type};base64,${bytes.toString('base64')}`;
}

// A public address only, checked again at every redirect.
async function download(address, accept) {
  const { checkTarget, httpFetch, readerAgent } = require('./web-fetch.cjs');
  let url = await checkTarget(address);
  for (let hop = 0; hop < 5; hop++) {
    const response = await httpFetch()(url.href, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': readerAgent(), Accept: accept } });
    const next = response.status >= 300 && response.status < 400 && response.headers.get('location');
    if (next) { url = await checkTarget(new URL(next, url).href); continue; }
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > maxBytes) throw new Error('too large');
      chunks.push(Buffer.from(chunk));
    }
    return { bytes: Buffer.concat(chunks), url: url.href };
  }
  throw new Error('too many redirects');
}

// The icons a page names, best first: the big one for phones, then the largest favicon, then /favicon.ico.
function pageIcons(html, base) {
  const $ = cheerio.load(html);
  const icons = [];
  $('link[rel][href]').each((_, node) => {
    const rel = String($(node).attr('rel')).toLowerCase().split(/\s+/);
    const touch = rel.some((word) => /^apple-touch-icon/.test(word));
    if (!touch && !rel.includes('icon')) return;
    const href = $(node).attr('href');
    const pixels = /svg/i.test(($(node).attr('type') ?? '') + href) ? 100 : Number.parseInt($(node).attr('sizes'), 10) || 16;
    try { icons.push({ url: new URL(href, base).href, score: touch ? 1000 : pixels }); } catch { /* a broken address */ }
  });
  return [...new Set([...icons.sort((a, b) => b.score - a.score).map((icon) => icon.url), new URL('/favicon.ico', base).href])].filter((url) => /^https:/.test(url)).slice(0, 4);
}
async function siteIcon(site, get = download) {
  let page;
  try { page = await get('https://' + site + '/', 'text/html'); } catch { page = { bytes: Buffer.alloc(0), url: 'https://' + site + '/' }; }
  for (const url of pageIcons(page.bytes.toString('utf8'), page.url)) {
    try { return { light: dataUrl((await get(url, 'image/*')).bytes) }; } catch { /* the next one */ }
  }
  return null;
}

function readCatalog(directory, wanted) {
  return new Promise((resolve) => {
    if (!fs.existsSync(directory)) return resolve({});
    const worker = new Worker(path.join(__dirname, 'connector-catalog-worker.cjs'), { workerData: { directory, wanted } });
    worker.once('message', resolve);
    worker.once('error', () => resolve({}));
    worker.once('exit', () => resolve({}));
  });
}

// Icons by key, each looked for once and kept on disk (`keep: false`: only until Relay closes). find(key) -> icon or null.
function createIconStore({ directory, find }) {
  const known = new Map();   // key -> { at, icon }
  const running = new Map(); // key -> the search under way
  const fileOf = (key) => path.join(directory, encodeURIComponent(key).slice(0, 150) + '.json');
  function search(key, keep) {
    if (!running.has(key)) running.set(key, find(key).catch(() => null).then((icon) => {
      // An icon that cannot be fetched now (offline) does not replace the one from before.
      const entry = { at: Date.now(), icon: icon ?? known.get(key)?.icon ?? null };
      known.set(key, entry);
      if (keep) try { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(fileOf(key), JSON.stringify(entry)); } catch { /* it is looked up again next time */ }
      return entry.icon;
    }).finally(() => running.delete(key)));
    return running.get(key);
  }
  return async (key, { keep = true } = {}) => {
    if (!key || key.length > 80) return null;
    if (!known.has(key)) {
      try { const entry = JSON.parse(fs.readFileSync(fileOf(key), 'utf8')); if (Number.isFinite(entry.at)) known.set(key, entry); } catch { /* not kept yet */ }
    }
    const entry = known.get(key);
    if (!entry) return search(key, keep);
    if (Date.now() - entry.at > (entry.icon ? keepFor : retryAfter)) { const next = search(key, keep); return entry.icon ?? next; }
    return entry.icon;
  };
}

// The icon of the site an address belongs to, as a data address. Only the site itself is asked ("docs.example.com" ->
// example.com), so an address cannot carry anything out just by being shown.
function createSiteIcons({ directory, get = download, atOnce = 4 }) {
  let free = atOnce;
  const waiting = [];
  const icon = createIconStore({ directory, find: async (site) => {
    if (free) free--; else await new Promise((resolve) => waiting.push(resolve));
    try { return await siteIcon(site, get); } finally { const next = waiting.shift(); if (next) next(); else free++; }
  } });
  return { icon: async (address, options) => (await icon(siteOf(address), options))?.light ?? null };
}

// directory: where the icons are kept. catalog: Codex's cache folder. appId(key): the ChatGPT app of a connector.
// sites(): the site of each connector by key, asked for only when the catalog alone does not settle it (it is slow).
function createConnectorIcons({ directory, catalog, appId = () => null, sites = async () => new Map(), get = download }) {
  let batch = null;

  // Connectors asked for together (a whole list) read the catalog once.
  function lookUp(key) {
    if (!batch) {
      const wanted = [];
      batch = { wanted, result: new Promise((resolve) => setTimeout(resolve, 30)).then(() => { batch = null; return readCatalog(catalog, wanted); }) };
    }
    batch.wanted.push({ key, appId: appId(key) });
    return batch.result.then((found) => found[key] ?? []);
  }
  async function fromCatalog(entry) {
    if (!entry) return null;
    try {
      const [light, dark] = await Promise.all([get(entry.light, 'image/*').then(({ bytes }) => dataUrl(bytes)), entry.dark ? get(entry.dark, 'image/*').then(({ bytes }) => dataUrl(bytes)).catch(() => null) : null]);
      return { light, ...(dark && { dark }) };
    } catch { return null; }
  }
  async function find(key) {
    const entries = await lookUp(key);
    const sure = await fromCatalog(entries.find((entry) => entry.sameApp) ?? entries.find((entry) => entry.curated)
      ?? entries.find((entry) => entry.site?.split('.')[0] === key)); // "Miro" from miro.com
    if (sure) return sure;
    // Anyone can call an app "Miro": the one from the connector's own site is taken, and one that only shares the name last.
    const site = (await sites().catch(() => new Map())).get(key);
    return (site && await fromCatalog(entries.find((entry) => entry.site === site)))
      || (site && await siteIcon(site, get))
      || (entries.length === 1 ? await fromCatalog(entries[0]) : null);
  }
  const stored = createIconStore({ directory, find });
  // { light, dark? } as data addresses, or null when the connector has no icon anywhere.
  const icon = (name) => stored(iconKey(name));
  return { icon };
}

module.exports = { createConnectorIcons, createSiteIcons, pageIcons, siteIcon, imageType, siteOf, iconKey };
