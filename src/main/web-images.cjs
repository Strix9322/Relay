// Pictures from the public web for show_web_images: each query is looked up on Wikimedia Commons (free, no key, with
// author and licence), the best photo is downloaded here and handed to the chat as a small data: image, so the page
// never loads anything from the network itself.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const api = 'https://commons.wikimedia.org/w/api.php';
const userAgent = 'RelayDesktop/1.0 (image search; local app)';
const maxBytes = 900 * 1024;
const okMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
const strip = (value) => String(value ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 120);

async function get(url, signal, asBuffer = false) {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return asBuffer ? Buffer.from(await response.arrayBuffer()) : response.json();
}

async function candidates(query, signal) {
  const url = new URL(api);
  for (const [key, value] of Object.entries({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrlimit: '10', gsrsearch: `${query} filetype:bitmap`,
    prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', iiurlwidth: '640', iiextmetadatafilter: 'Artist|LicenseShortName|ImageDescription',
  })) url.searchParams.set(key, value);
  const data = await get(url, signal);
  return Object.values(data?.query?.pages ?? {}).sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
    .map((page) => ({ page, info: page.imageinfo?.[0] }))
    .filter(({ info }) => info && okMime.has(info.mime) && (info.width ?? 0) >= 400 && (info.height ?? 0) >= 300 && /^https:\/\/(?:upload|thumb)\.wikimedia\.org\//.test(info.thumburl ?? ''));
}

// A picture the model found itself (its own web search or fetch): downloaded here with the same private-network checks
// as fetch_url, and scaled down so the chat stays light.
async function downloadImage(address, signal) {
  const { checkTarget, httpFetch, readerAgent } = require('./web-fetch.cjs');
  let url = await checkTarget(address);
  let response;
  for (let hop = 0; hop < 5; hop++) {
    response = await httpFetch()(url, { redirect: 'manual', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20000)]), headers: { 'User-Agent': readerAgent(), Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.5' } });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) { url = await checkTarget(new URL(response.headers.get('location'), url).href); continue; }
    break;
  }
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!okMime.has(type)) throw new Error('not a JPEG, PNG or WebP picture');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; if (size > 12 * 1024 * 1024) throw new Error('the picture is too large'); chunks.push(Buffer.from(chunk)); }
  let bytes = Buffer.concat(chunks); let mime = type;
  try {
    const { nativeImage } = require('electron');
    let image = nativeImage.createFromBuffer(bytes);
    if (!image.isEmpty()) {
      const { width } = image.getSize();
      if (width > 640 || bytes.length > maxBytes) { if (width > 640) image = image.resize({ width: 640, quality: 'best' }); bytes = image.toJPEG(82); mime = 'image/jpeg'; }
    }
  } catch { /* outside Electron the picture is used as it is, if small enough */ }
  if (bytes.length > maxBytes) throw new Error('the picture is too large');
  return { src: `data:${mime};base64,${bytes.toString('base64')}`, credit: url.hostname.replace(/^www\./, ''), source: url.href };
}

// Pictures that were found once are kept on disk (the same query or address is never fetched twice), so asking again
// shows them at once and works offline. The newest ${maxCached} stay.
const maxCached = 200;
function cacheDirectory() {
  try { return path.join(require('electron').app.getPath('userData'), 'web-images'); } catch { return null; }
}
const cacheKey = ({ query, url }) => crypto.createHash('sha1').update(url ? 'u:' + url.trim() : 'q:' + String(query ?? '').toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
function cacheGet(directory, item) {
  if (!directory) return null;
  const file = path.join(directory, cacheKey(item) + '.json');
  try {
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof entry.src !== 'string' || !entry.src.startsWith('data:image/')) return null;
    const now = new Date(); fs.utimesSync(file, now, now);
    return entry;
  } catch { return null; }
}
function cachePut(directory, item, entry) {
  if (!directory) return;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, cacheKey(item) + '.json'), JSON.stringify({ src: entry.src, credit: entry.credit, source: entry.source, file: entry.file, saved: Date.now() }));
    const files = fs.readdirSync(directory).filter((name) => name.endsWith('.json')).map((name) => ({ name, time: fs.statSync(path.join(directory, name)).mtimeMs })).sort((a, b) => a.time - b.time);
    for (const old of files.slice(0, Math.max(0, files.length - maxCached))) fs.rmSync(path.join(directory, old.name), { force: true });
  } catch { /* the cache is an optimisation only */ }
}

// One picture per query: [{ query, caption }] -> [{ caption, src, credit, source } | { caption, error }]
async function findImages(items, signal, directory = cacheDirectory()) {
  return Promise.all(items.map(async ({ query, url, caption }) => {
    const cached = cacheGet(directory, { query, url });
    if (cached) return { caption, ...cached, cached: true };
    const found = await findOne({ query, url, caption }, signal);
    if (found.src) cachePut(directory, { query, url }, found);
    return found;
  }));
}

async function findOne({ query, url, caption }, signal) {
  {
    try {
      if (url) return { caption, ...(await downloadImage(url, signal)), file: url };
      for (const { page, info } of await candidates(query, signal)) {
        const bytes = await get(info.thumburl, signal, true).catch(() => null);
        if (!bytes || bytes.length > maxBytes) continue;
        const meta = info.extmetadata ?? {};
        const author = strip(meta.Artist?.value);
        const credit = [author, strip(meta.LicenseShortName?.value)].filter(Boolean).join(' · ');
        return { caption, src: `data:${info.mime};base64,${bytes.toString('base64')}`, credit, source: info.descriptionurl, file: String(page.title ?? '').replace(/^File:/, '') };
      }
      return { caption, error: 'No suitable picture found for this query.' };
    } catch (error) {
      return { caption, error: signal?.aborted ? 'Stopped.' : 'The picture search is unavailable (' + (error.message || 'error') + ').' };
    }
  }
}

// Pictures for the whiteboard: [{ query | url, caption, x, y, width }] -> the same entries with src (or error).
async function loadPictures(items, signal, directory) {
  const found = await findImages(items.map(({ query, url, caption }) => ({ query, url, caption })), signal, directory);
  return found.map((entry, index) => ({ ...entry, x: items[index].x, y: items[index].y, width: items[index].width }));
}

module.exports = { findImages, loadPictures, downloadImage, cacheKey, cacheGet, cachePut, cacheDirectory };
