const { shell } = require('electron');
const { pathToFileURL } = require('node:url');
const { load } = require('cheerio');
const searchKeys = require('./search-keys.cjs');

function publicUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Ignore malformed search links. */ }
  return null;
}

async function searchWeb(query, signal, news = false) {
  if (typeof query !== 'string' || !query.trim() || query.length > 300) throw new Error('Enter a search query up to 300 characters.');
  const provider = news ? 'Google News' : 'Bing';
  const url = new URL(news ? 'https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en' : 'https://www.bing.com/search?format=rss');
  url.searchParams.set('q', query);
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error' });
  if (response.status !== 200) throw new Error(`${provider} search is temporarily unavailable. Try again.`);
  const $ = load(await response.text(), { xmlMode: true });
  if (!$('rss channel').length) throw new Error(`${provider} did not return results in the expected format.`);
  const results = $('channel > item').map((_, result) => {
    const item = $(result);
    const target = publicUrl(item.children('link').text().trim());
    const title = item.children('title').text().trim();
    const description = item.children('description').text().trim();
    const snippet = news
      ? [item.children('source').text(), item.children('pubDate').text()].filter(Boolean).join(' · ')
      : description.slice(0, 400);
    return target && title ? { title, url: target, snippet, ...(news && { provider }) } : null;
  }).get();
  return results;
}

const plain = (text) => String(text ?? '').replace(/<[^>]+>/g, '').replace(/&(?:amp|quot|#39|nbsp);/g, (entity) => ({ '&amp;': '&', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' })[entity]).replace(/\s+/g, ' ').trim();

// Free-tier search APIs. Both return real result lists (not scraped pages), so they are tried before the
// keyless fallback below. A failure (bad key, quota used up) just falls through to the next one.
async function braveSearch(query, key, signal) {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query);
  url.searchParams.set('count', '8');
  url.searchParams.set('text_decorations', 'false');
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(url, { headers: { Accept: 'application/json', 'X-Subscription-Token': key }, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`Brave Search answered HTTP ${response.status}.`);
  const data = await response.json();
  return (data.web?.results ?? []).map((item) => {
    const target = publicUrl(item.url);
    const snippet = plain([item.description, ...(item.extra_snippets ?? []).slice(0, 2)].filter(Boolean).join(' ')).slice(0, 700);
    return target && item.title ? { title: plain(item.title), url: target, snippet, provider: 'Brave Search' } : null;
  }).filter(Boolean);
}

async function tavilySearch(query, key, signal) {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ query, max_results: 8, search_depth: 'basic', include_answer: false }),
  });
  if (!response.ok) throw new Error(`Tavily answered HTTP ${response.status}.`);
  const data = await response.json();
  return (data.results ?? []).map((item) => {
    const target = publicUrl(item.url);
    return target && item.title ? { title: plain(item.title), url: target, snippet: plain(item.content).slice(0, 700), provider: 'Tavily' } : null;
  }).filter(Boolean);
}

const keyedProviders = { brave: braveSearch, tavily: tavilySearch };

async function keyedSearch(query, signal) {
  for (const id of searchKeys.order) {
    const key = await searchKeys.readKey(id);
    if (!key) continue;
    try {
      const results = await keyedProviders[id](query, key, signal);
      if (results.length) return results;
    } catch (error) {
      signal?.throwIfAborted();
    }
  }
  return null;
}

function terms(text) {
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

const queryStopWords = new Set('about and are can does for from how information please tell the was what when where which will with you informacje jak jest kiedy gdzie ktory prosze specs specifications leak leaks rumor rumors latest news'.split(' '));

function relevant(query, source) {
  const focus = [...new Set(terms(query))].filter((word) => !queryStopWords.has(word) && (word.length >= 3 || /^\d+$/.test(word)));
  if (!focus.length) return true;
  const available = new Set(terms(source.provider ? source.title : `${source.title} ${source.snippet}`));
  if (focus.some((word) => /^\d+$/.test(word) && !available.has(word))) return false;
  return focus.filter((word) => available.has(word)).length >= Math.ceil(focus.length * 0.65);
}

function rankResults(query, results) {
  const focus = [...new Set(terms(query))].filter(word => !queryStopWords.has(word) && (word.length >= 3 || /^q[1-4]$/.test(word)));
  const minimum = Math.min(focus.length, Math.max(2, Math.ceil(focus.length * 0.35)));
  return results.map(source => {
    const headline = new Set(terms(source.title));
    const body = new Set(terms(source.snippet));
    const matches = focus.filter(word => headline.has(word) || body.has(word));
    const topicMatches = matches.filter(word => !/^\d+$/.test(word)).length;
    const score = matches.reduce((sum, word) => sum + (headline.has(word) ? 3 : 1), 0);
    return { source, matches: matches.length, topicMatches, score };
  }).filter(entry => entry.matches >= minimum && (focus.length === 0 || entry.topicMatches > 0 || focus.every(word => /^\d+$/.test(word))))
    .sort((a, b) => b.score - a.score).map(entry => entry.source);
}

async function referenceFor(query, signal) {
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .,'’()&+–-]{0,89}$/u.test(query)) return null;
  const timeout = AbortSignal.timeout(6500);
  const options = { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error' };
  const title = encodeURIComponent(query.replace(/\s+/g, '_'));
  const summary = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${title}`, options);
  if (!summary.ok) return null;
  const page = await summary.json();
  if (page.type !== 'standard' || page.namespace?.id !== 0 || typeof page.extract !== 'string') return null;
  const url = new URL(page.content_urls.desktop.page);
  if (url.origin !== 'https://en.wikipedia.org' || !url.pathname.startsWith('/wiki/')) return null;

  const source = { title: `${page.titles?.display ?? page.title} · Wikipedia`, url: url.href, snippet: page.extract.slice(0, 900) };
  if (!relevant(query, source)) return null;
  try {
    const article = await fetch(url, options);
    if (!article.ok) return source;
    const $ = load(await article.text());
    const info = $('table.infobox').first();
    info.find('style, script, sup, .reference').remove();
    info.find('br').replaceWith(' ');
    info.find('li').append('; ');
    const rows = info.find('tr').map((_, row) => {
      const cell = $(row);
      const label = cell.children('th').first().text().replace(/\s+/g, ' ').trim();
      const value = cell.children('td').first().text().replace(/\s+/g, ' ').trim().replace(/;$/, '');
      return label && value ? { label, value: value.slice(0, 420) } : null;
    }).get();
    const keyDetail = /^(?:first released|discontinued|system.on.chip|cpu|processor|display|screen|battery|(?:rear |front )?camera|memory|storage|operating system)$/i;
    rows.sort((a, b) => Number(keyDetail.test(b.label)) - Number(keyDetail.test(a.label)));
    if (rows.length) source.snippet += `\n${rows.slice(0, 24).map(({ label, value }) => `${label}: ${value}`).join('\n').slice(0, 2300)}`;
  } catch {
    // The reference summary is still available when the full page cannot be read.
  }
  return source;
}

function attachSearch(contents, pagePath) {
  const pageUrl = pathToFileURL(pagePath).href;
  const allow = ({ senderFrame }) => {
    if (senderFrame?.parent !== null || senderFrame.url !== pageUrl) throw new Error('Invalid web search request.');
  };
  const knownResults = new Set();
  async function search(query, signal, { reference = false } = {}) {
    const keyed = await keyedSearch(query, signal);
    const [web, encyclopedia] = await Promise.allSettled([
      keyed ? Promise.resolve([]) : searchWeb(query, signal),
      reference ? referenceFor(query, signal) : null,
    ]);
    signal?.throwIfAborted();
    const entry = encyclopedia.status === 'fulfilled' ? encyclopedia.value : null;
    const webResults = web.status === 'fulfilled' ? web.value : [];
    let supplemental = keyed ?? (reference ? rankResults(query, webResults) : webResults);
    if (!keyed && !entry && supplemental.length < 3) {
      try {
        const news = await searchWeb(query, signal, true);
        supplemental = rankResults(query, [...webResults, ...news]);
      } catch (error) {
        signal?.throwIfAborted();
        if (web.status === 'rejected') throw error;
      }
    }
    const results = [...(entry ? [entry] : []), ...supplemental]
      .filter((item, index, all) => all.findIndex((candidate) => candidate.url === item.url) === index)
      .slice(0, 6);
    for (const { url } of results) knownResults.add(url);
    for (const url of knownResults) {
      if (knownResults.size <= 300) break;
      knownResults.delete(url);
    }
    return results;
  }
  contents.ipc.handle('web:search', async (event, query) => {
    allow(event);
    return search(query);
  });
  contents.ipc.handle('search:keys', async (event, request) => {
    allow(event);
    if (request?.set) await searchKeys.setKey(String(request.set.id), request.set.key);
    return searchKeys.status();
  });
  contents.ipc.handle('web:open', (event, url) => {
    allow(event);
    if (!knownResults.has(url)) throw new Error('Search for that page before opening it.');
    return shell.openExternal(url);
  });
  return search;
}

module.exports = { attachSearch, searchWeb, braveSearch, tavilySearch, rankResults, plain };
