const test = require('node:test');
const assert = require('node:assert/strict');
const { braveSearch, tavilySearch, plain } = require('../src/main/web-search.cjs');

function mockFetch(handler) {
  const original = global.fetch;
  global.fetch = handler;
  return () => { global.fetch = original; };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('Brave results are mapped, cleaned and limited to plain http(s) links', async () => {
  let seen;
  const restore = mockFetch(async (url, options) => {
    seen = { url: String(url), token: options.headers['X-Subscription-Token'] };
    return json({ web: { results: [
      { title: 'Pricing <b>page</b>', url: 'https://example.com/p', description: 'Costs &amp; limits', extra_snippets: ['more'] },
      { title: 'Bad', url: 'javascript:alert(1)', description: 'x' },
      { title: 'Cred', url: 'https://user:pw@example.com/', description: 'x' },
    ] } });
  });
  try {
    const results = await braveSearch('gpt pricing', 'KEY', undefined);
    assert.equal(results.length, 1);
    assert.deepEqual(results[0], { title: 'Pricing page', url: 'https://example.com/p', snippet: 'Costs & limits more', provider: 'Brave Search' });
    assert.match(seen.url, /q=gpt\+pricing|q=gpt%20pricing/);
    assert.equal(seen.token, 'KEY');
  } finally { restore(); }
});

test('Tavily results are mapped and the key goes in the Authorization header', async () => {
  let auth;
  const restore = mockFetch(async (url, options) => {
    auth = options.headers.Authorization;
    return json({ results: [{ title: 'Docs', url: 'https://example.com/d', content: 'Input $2 per 1M tokens' }] });
  });
  try {
    const results = await tavilySearch('gpt pricing', 'TKEY', undefined);
    assert.equal(auth, 'Bearer TKEY');
    assert.equal(results[0].snippet, 'Input $2 per 1M tokens');
    assert.equal(results[0].provider, 'Tavily');
  } finally { restore(); }
});

test('an error status is thrown so the next provider is tried', async () => {
  const restore = mockFetch(async () => json({}, 429));
  try { await assert.rejects(() => braveSearch('q', 'K'), /HTTP 429/); } finally { restore(); }
});

test('plain strips markup and entities', () => {
  assert.equal(plain('<p>a &amp; <i>b</i></p>\n c'), 'a & b c');
});
