const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DARK_MODE_ID, createBrowserExtensions, matchesUrl } = require('../src/main/browser-extensions.cjs');
const { runTool, toolsFor } = require('../src/main/agent-tools.cjs');

test('URL matching supports wildcards, bare domains, and ignores non-http(s) URLs', () => {
  assert.equal(matchesUrl(['*'], 'https://www.bryk.pl/lektury/mitologia'), true);
  assert.equal(matchesUrl(['*'], 'file:///C:/test.html'), false);
  assert.equal(matchesUrl(['bryk.pl'], 'https://www.bryk.pl/lektury/mitologia'), true);
  assert.equal(matchesUrl(['bryk.pl'], 'https://bryk.pl/'), true);
  assert.equal(matchesUrl(['bryk.pl'], 'https://notbryk.pl/'), false);
  assert.equal(matchesUrl(['*://*.github.com/*'], 'https://gist.github.com/user'), true);
});

test('built-in Dark Mode and AI/user extensions persist across restarts and apply live to pages', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-ext-'));
  const file = path.join(dir, 'browser-extensions.json');
  try {
    const store1 = createBrowserExtensions({ filePath: file });
    assert.equal(store1.isDarkMode(), false);
    assert.equal(store1.list().length, 1);
    assert.equal(store1.list()[0].id, DARK_MODE_ID);

    // Enable Dark Mode and create an AI extension
    assert.equal(store1.toggle(DARK_MODE_ID, true).extension.enabled, true);
    const created = store1.create({
      name: 'Hide Bryk Ads',
      description: 'Removes ad banners on bryk.pl',
      matches: ['bryk.pl'],
      css: '.ad-banner { display: none !important; }',
      js: 'document.body.dataset.clean = "1";',
      author: 'ai',
    });
    assert.equal(created.ok, true);
    assert.equal(created.extension.author, 'ai');

    // Built-in cannot be deleted
    assert.ok(store1.remove(DARK_MODE_ID).error);

    // Apply live to a fake WebContents
    const inserted = [];
    const removed = [];
    const executed = [];
    let cssSeq = 0;
    const fakePage = {
      isDestroyed: () => false,
      getURL: () => 'https://www.bryk.pl/lektury/mitologia',
      insertCSS: async (css) => { const k = 'css-' + (++cssSeq); inserted.push({ k, css }); return k; },
      removeInsertedCSS: async (k) => { removed.push(k); },
      executeJavaScriptInIsolatedWorld: async (world, scripts) => { executed.push({ world, code: scripts[0].code }); },
    };
    await store1.applyToPage(fakePage);
    assert.equal(inserted.length, 2, 'Dark Mode + Hide Bryk Ads CSS both inserted');
    assert.equal(executed.length, 2, 'Dark Mode + Hide Bryk Ads JS both ran in isolated world 1002');
    assert.equal(executed[0].world, 1002);

    // Applying with reset: true (e.g. after page reload on the same URL) re-injects CSS and JS
    const prevInserted = inserted.length;
    const prevExecuted = executed.length;
    await store1.applyToPage(fakePage, { reset: true });
    assert.equal(inserted.length, prevInserted + 2, 're-inserts CSS after reload');
    assert.equal(executed.length, prevExecuted + 2, 're-runs JS after reload');

    // Disabling Dark Mode removes its CSS and runs cleanup JS immediately without reload
    store1.toggle(DARK_MODE_ID, false);
    await store1.applyToPage(fakePage);
    assert.equal(removed.length, 1);
    assert.match(executed.at(-1).code, /removeAttribute\('data-relay-dark'\)/);

    // Reload from disk (simulating restart)
    const store2 = createBrowserExtensions({ filePath: file });
    assert.equal(store2.isDarkMode(), false);
    assert.equal(store2.list().some((e) => e.id === created.extension.id && e.enabled), true);

    // Unpacked Chrome extension registration validates manifest.json
    const unpackedDir = path.join(dir, 'sample-chrome-ext');
    fs.mkdirSync(unpackedDir);
    assert.ok(store2.registerUnpacked(unpackedDir).error, 'rejects folder without manifest.json');
    fs.writeFileSync(path.join(unpackedDir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Sample Ext', version: '1.2.0', description: 'Test unpacked' }));
    const unpacked = store2.registerUnpacked(unpackedDir);
    assert.equal(unpacked.ok, true);
    assert.equal(unpacked.extension.kind, 'unpacked');
    assert.equal(unpacked.extension.version, '1.2.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('browser_extension AI tool is exposed and can create and toggle extensions', async () => {
  const chatTools = toolsFor('chat', { browser: true }).map((t) => t.function.name);
  assert.ok(chatTools.includes('browser_extension'));
  const calls = [];
  const context = {
    mode: 'auto',
    commandMode: 'auto',
    signal: new AbortController().signal,
    report: () => {},
    browser: {
      extensions: async (req) => {
        calls.push(req);
        return { ok: true, extension: { id: req.id || 'my-ext', name: req.name || 'Dark Mode', enabled: req.enabled ?? true } };
      },
    },
  };
  const res = await runTool({ function: { name: 'browser_extension', arguments: { action: 'create', name: 'Reader', matches: ['*'], css: 'body { font-size: 18px; }' } } }, context);
  assert.equal(res.ok, true);
  assert.equal(calls[0].action, 'create');
  const dark = await runTool({ function: { name: 'browser_extension', arguments: { action: 'toggle', id: 'dark-mode', enabled: true } } }, context);
  assert.equal(dark.ok, true);
  assert.equal(calls[1].id, 'dark-mode');
});
