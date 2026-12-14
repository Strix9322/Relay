const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');

test('mobile/visualsPage.js matches the desktop renderer (run: node scripts/mobile-visuals.cjs)', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'mobile-visuals.cjs'), '--check'], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  assert.equal(result.status, 0, 'the generated phone page is out of date');
});

test('the phone page carries the renderer, the HTML cleaner and the hook the app calls', () => {
  const source = fs.readFileSync(path.join(root, 'mobile', 'visualsPage.js'), 'utf8');
  const page = JSON.parse(/export const visualsPage = (".*");\n?$/s.exec(source)[1]);
  for (const needle of ['window.relayVisuals', 'DOMPurify', 'window.__show', 'ReactNativeWebView', 'visual-card']) assert.ok(page.includes(needle), needle);
  const vars = JSON.parse(/export const visualVars = (\[.*?\]);/s.exec(source)[1]);
  // Every theme variable the page reads is one the app sets (mobile/Visual.js).
  const app = fs.readFileSync(path.join(root, 'mobile', 'Visual.js'), 'utf8');
  for (const name of vars) assert.ok(app.includes("'" + name + "'"), 'Visual.js does not set ' + name);
});
