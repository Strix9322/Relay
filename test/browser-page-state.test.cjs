const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPageStateStore, normalizeStateUrl, sanitizeState, buildCaptureScript, buildRestoreScript } = require('../src/main/browser-page-state.cjs');

test('normalizes only http(s) URLs and preserves path, query and hash', () => {
  assert.equal(normalizeStateUrl('https://www.bryk.pl/lektury/mitologia?x=1#demeter'), 'https://www.bryk.pl/lektury/mitologia?x=1#demeter');
  assert.equal(normalizeStateUrl('file:///C:/test.html'), '');
  assert.equal(normalizeStateUrl('about:blank'), '');
});

test('persists exact scroll, anchor, inner containers and zoom across restarts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-page-state-'));
  const file = path.join(dir, 'browser-page-state.json');
  try {
    const store1 = createPageStateStore(file);
    const url = 'https://www.bryk.pl/lektury/jan-parandowski/mitologia.pokaz-cale-opracowanie';
    store1.set(url, {
      scrollX: 0,
      scrollY: 4380,
      scrollRatio: 0.42,
      zoomLevel: 0.5,
      anchor: { tag: 'h2', text: 'Mitologia - mit o Demeter i Persefonie (Korze)', top: 96 },
      containers: [{ id: 'article', tag: 'div', cls: 'content', idx: 0, scrollTop: 320, scrollLeft: 0 }],
    }, 'tab-1');
    store1.flushSync();

    // Reload from disk (simulates app restart)
    const store2 = createPageStateStore(file);
    const exact = store2.get(url, 'tab-1');
    assert.ok(exact);
    assert.equal(exact.scrollY, 4380);
    assert.equal(exact.zoomLevel, 0.5);
    assert.equal(exact.anchor.text, 'Mitologia - mit o Demeter i Persefonie (Korze)');
    assert.equal(exact.anchor.top, 96);
    assert.equal(exact.containers[0].scrollTop, 320);

    // Also resolves by URL even if reopened in a new session id after restart
    const byUrl = store2.get(url, 'tab-new');
    assert.ok(byUrl);
    assert.equal(byUrl.scrollY, 4380);

    // Scrolling back to top at default zoom clears the saved position
    store2.set(url, { scrollX: 0, scrollY: 0, scrollRatio: 0, zoomLevel: 0 }, 'tab-1');
    store2.flushSync();
    const store3 = createPageStateStore(file);
    assert.equal(store3.get(url, 'tab-1'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('capture and restore scripts are valid JS expressions', () => {
  const capture = buildCaptureScript();
  const restore = buildRestoreScript({ scrollX: 12, scrollY: 1850, anchor: { tag: 'h2', text: 'Test heading', top: 64 }, containers: [] }, { stabilize: true });
  assert.doesNotThrow(() => new Function(capture));
  assert.doesNotThrow(() => new Function(restore));
  assert.equal(sanitizeState({ scrollX: 0, scrollY: 0, zoomLevel: 0 }), null);
});
