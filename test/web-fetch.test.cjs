const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchPage, excerpts, privateAddress, pageCache } = require('../src/main/web-fetch.cjs');

test('private and local addresses are refused', () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '192.168.1.5', '172.16.0.9', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
    assert.equal(privateAddress(address), true, address);
  }
  for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) assert.equal(privateAddress(address), false, address);
});

test('excerpts pick the passages that match, in page order, with their neighbours', () => {
  const lines = Array.from({ length: 200 }, (_, index) => `filler line ${index} about nothing`);
  lines[150] = 'GPT-6.2 Sol costs $2.00 per million input tokens';
  const found = excerpts(lines.join('\n'), 'price per million tokens');
  assert.ok(found.text.includes('$2.00 per million input tokens'));
  assert.ok(found.text.length < 9600);
  assert.ok(found.matched >= 1);
});

test('excerpts report no match instead of inventing one', () => {
  assert.deepEqual(excerpts('alpha\nbeta', 'zzzz'), { text: '', matched: 0 });
});

test('a page is downloaded once; later finds and offsets come from the cache', async () => {
  pageCache.clear();
  let calls = 0;
  const original = global.fetch;
  global.fetch = async () => {
    calls++;
    return new Response('<html><head><title>Docs</title></head><body><main>' + '<p>intro text here </p>'.repeat(40)
      + '<p>The cached input price is $0.10 per million tokens.</p></main></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  try {
    const first = await fetchPage('http://93.184.216.34/docs', { find: 'cached input price' });
    assert.match(first.text, /\$0\.10 per million/);
    const second = await fetchPage('http://93.184.216.34/docs', { find: 'intro text' });
    const third = await fetchPage('http://93.184.216.34/docs', { offset: 0 });
    assert.equal(calls, 1);
    assert.equal(second.cached, true);
    assert.equal(third.title, 'Docs');
  } finally {
    global.fetch = original;
  }
});
