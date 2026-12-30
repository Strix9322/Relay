// fetch_url: download a public page or text file and return its readable text. No JavaScript is run and
// no cookies are sent. Requests to private networks are refused, redirects are checked at every hop.
const dns = require('node:dns').promises;
const net = require('node:net');
const cheerio = require('cheerio');

// Pages are downloaded with Chromium's network stack in a session of their own (no cookies, nothing shared with the
// browser panel or the user's sign-ins). Node's built-in fetch gives up on sites with very large response headers
// (finance.yahoo.com) and is refused more often. Outside Electron (tests) the global fetch is used.
function httpFetch() {
  try {
    const { app, session } = require('electron');
    if (app?.isReady?.() && session?.fromPartition) {
      const own = session.fromPartition('relay-fetch');
      return (url, options) => own.fetch(url, options).catch((error) => {
        // With redirect: 'manual' Electron fails at a redirect instead of returning it, as fetch does elsewhere.
        if (options?.redirect !== 'manual' || !/redirect was cancelled/i.test(error.message)) throw error;
        return redirectOf(own, url, options);
      });
    }
  } catch { /* not running inside Electron */ }
  return fetch;
}
// Asks again only to learn where the address leads; the redirect itself is not followed.
function redirectOf(session, url, { headers, signal } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const request = require('electron').net.request({ url: String(url), session, redirect: 'manual', credentials: 'omit' });
    const stop = () => { request.abort(); reject(signal.reason); };
    const finish = (settle, value) => { signal?.removeEventListener('abort', stop); settle(value); };
    for (const [name, value] of Object.entries(headers ?? {})) request.setHeader(name, value);
    signal?.addEventListener('abort', stop, { once: true });
    request.on('redirect', (status, _method, location) => { finish(resolve, new Response(null, { status, headers: { location } })); request.abort(); });
    request.on('response', () => { finish(reject, new Error('The site changed its answer.')); request.abort(); });
    request.on('error', (error) => finish(reject, error));
    request.end();
  });
}
const readerAgent = () => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome ?? '130.0.0.0'} Safari/537.36`;
// Why a page could not be read, in words the model can act on instead of retrying.
function blockedReason(status) {
  if ([401, 403, 429].includes(status)) return `The site refused an automated reader (HTTP ${status}). Do not retry it: use another source, or open it with the Relay browser tools.`;
  if (status === 404 || status === 410) return `The page does not exist (HTTP ${status}).`;
  if (status >= 500) return `The site had a server error (HTTP ${status}). One retry at most.`;
  return `The server answered HTTP ${status}.`;
}

const maxBytes = 10 * 1024 * 1024;
const pageSize = 16000;
const excerptSize = 6000;
// Pages already read stay for a while, so paging with offset, a second look with another `find`, or a model
// asking for the same address again costs no new download.
const pageCache = new Map();
const cacheTtl = 15 * 60 * 1000;
function cached(key) {
  const entry = pageCache.get(key);
  if (entry && Date.now() - entry.at < cacheTtl) return entry;
  pageCache.delete(key);
  return null;
}
function remember(key, value) {
  pageCache.set(key, { ...value, at: Date.now() });
  while (pageCache.size > 40) pageCache.delete(pageCache.keys().next().value);
}
const terms = (text) => (String(text).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}][\p{L}\p{N}.$%-]*/gu) ?? []);

// The passages of a long page that best match `find`, in page order, instead of its first screenful.
function excerpts(text, find) {
  const wanted = [...new Set(terms(find).filter((word) => word.length >= 2))];
  if (!wanted.length) return null;
  const lines = text.split('\n');
  const scored = lines.map((line, index) => {
    const words = new Set(terms(line));
    const hits = wanted.filter((word) => words.has(word) || [...words].some((item) => item.length > 3 && word.length > 3 && item.startsWith(word))).length;
    return { index, hits, numbers: /[$€£]\s?\d|\d[\d.,]*\s?(?:%|usd|pln|eur|mln|k|m)/i.test(line) ? 1 : 0 };
  }).filter((entry) => entry.hits > 0);
  if (!scored.length) return { text: '', matched: 0 };
  scored.sort((a, b) => (b.hits + b.numbers * 0.5) - (a.hits + a.numbers * 0.5) || a.index - b.index);
  const keep = new Set();
  let size = 0;
  for (const { index } of scored) {
    if (size >= excerptSize) break;
    for (let at = Math.max(0, index - 2); at <= Math.min(lines.length - 1, index + 2); at++) {
      if (!keep.has(at)) { keep.add(at); size += lines[at].length + 1; }
    }
  }
  const ordered = [...keep].sort((a, b) => a - b);
  const parts = [];
  let previous = -2;
  for (const index of ordered) {
    if (index !== previous + 1 && parts.length) parts.push('…');
    parts.push(lines[index].slice(0, 900));
    previous = index;
  }
  return { text: parts.join('\n').slice(0, excerptSize + 1500), matched: scored.length };
}

function privateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const value = address.toLowerCase();
  if (value.startsWith('::ffff:')) return privateAddress(value.slice(7));
  return value === '::1' || value === '::' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb');
}

async function checkTarget(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Enter a full http(s) address.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only plain http and https addresses can be fetched.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new Error('Local addresses cannot be fetched. Use the browser panel for pages on this computer.');
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new Error('Could not find that website.'); });
  if (addresses.some(({ address }) => privateAddress(address))) throw new Error('That address points into a private network and cannot be fetched.');
  return url;
}

async function readLimited(response, signal) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    signal?.throwIfAborted();
    size += chunk.length;
    if (size > maxBytes) { chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes))); break; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function readableText(html, baseUrl) {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, iframe, template, nav, footer, header, aside, form, [hidden], [aria-hidden="true"]').remove();
  const title = $('title').first().text().replace(/\s+/g, ' ').trim() || $('h1').first().text().replace(/\s+/g, ' ').trim();
  const main = $('main, article, [role="main"]').first();
  const root = main.length && main.text().trim().length > 400 ? main : $('body');
  const blocks = [];
  let prevLine = '';
  root.find('h1, h2, h3, h4, p, li, pre, blockquote, td, th, dt, dd, figcaption').each((_, element) => {
    const text = $(element).text().replace(/\s+/g, ' ').trim();
    if (!text || text === prevLine) return;
    prevLine = text;
    const tag = element.tagName.toLowerCase();
    blocks.push(/^h[1-4]$/.test(tag) ? `\n${'#'.repeat(Number(tag[1]))} ${text}` : tag === 'li' ? `- ${text}` : text);
  });
  const text = (blocks.length ? blocks.join('\n') : root.text().replace(/\s+/g, ' ')).replace(/\n{3,}/g, '\n\n').trim();
  const links = [];
  const seen = new Set();
  $('a[href]').each((_, element) => {
    if (links.length >= 20) return;
    const label = $(element).text().replace(/\s+/g, ' ').trim();
    try {
      const href = new URL($(element).attr('href'), baseUrl).href;
      if (label && /^https?:/.test(href) && href.length <= 240 && !seen.has(href)) { seen.add(href); links.push({ text: label.slice(0, 80), url: href }); }
    } catch { /* ignore malformed links */ }
  });
  return { title, text, links };
}

async function fetchPage(address, { offset = 0, find, signal } = {}) {
  let url = await checkTarget(address);
  const hit = cached(url.href);
  if (hit) return present(hit, offset, find, true);
  let response;
  for (let hop = 0; hop < 6; hop++) {
    response = await httpFetch()(url, {
      redirect: 'manual', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20000)]),
      headers: { 'User-Agent': readerAgent(), Accept: 'text/html,application/xhtml+xml,text/plain,application/json,application/xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en,pl;q=0.8' },
    }).catch((error) => { if (signal?.aborted) throw error; throw new Error('Could not reach that website (' + (error.cause?.code || error.message) + ').'); });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      url = await checkTarget(new URL(response.headers.get('location'), url).href);
      continue;
    }
    break;
  }
  if (response.status >= 300 && response.status < 400) throw new Error('Too many redirects.');
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!response.ok) return { url: url.href, status: response.status, error: blockedReason(response.status) };
  if (type && !/^(?:text\/|application\/(?:json|xml|xhtml\+xml|javascript|ld\+json|rss\+xml|atom\+xml))/.test(type)) {
    return { url: url.href, status: response.status, content_type: type, error: `This is a ${type} file, not text. fetch_url reads web pages and text files (use the browser panel for other files).` };
  }
  const body = (await readLimited(response, signal)).toString('utf8');
  let title = '';
  let text = body;
  let links = [];
  if (/html/.test(type) || /^\s*<(?:!doctype|html)/i.test(body)) ({ title, text, links } = readableText(body, url.href));
  const page = { url: url.href, status: response.status, title, content_type: type || 'text/plain', text, links };
  if (text.trim()) remember(url.href, page);
  return present(page, offset, find, false);
}

function present(page, offset, find, fromCache) {
  const { url, status, title, content_type, text, links } = page;
  const base = { url, status, title, content_type, length: text.length, ...(fromCache && { cached: true }) };
  if (typeof find === 'string' && find.trim()) {
    const found = excerpts(text, find.slice(0, 200));
    if (found?.text) return { ...base, matched_passages: found.matched, text: found.text,
      note: 'Only the passages matching "find" are shown. Call fetch_url without find (or with offset) to read the page in order.' };
    if (found) return { ...base, text: text.slice(0, 1500), note: `Nothing on this page matches "${find.slice(0, 60)}". The start of the page is shown; try other words or another source.` };
  }
  const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
  const slice = text.slice(start, start + pageSize);
  const end = start + slice.length;
  return {
    ...base, text: slice,
    ...(end < text.length && { next_offset: end, note: 'The page is longer. Call fetch_url again with offset set to next_offset to continue, or pass find to get just the passages you need.' }),
    ...(start === 0 && links.length && { links }),
    ...(!text.trim() && { note: 'The page has no readable text without JavaScript. It may need the browser panel.' }),
  };
}

module.exports = { checkTarget, httpFetch, readerAgent, fetchPage, excerpts, privateAddress, readableText, pageCache, blockedReason };
