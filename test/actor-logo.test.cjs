const test = require('node:test');
const assert = require('node:assert/strict');
const { actorLogo } = require('../src/main/actor-logo.cjs');

test('the pointer carries the maker\'s logo of the model that acts', () => {
  assert.match(actorLogo('openrouter', 'deepseek/deepseek-chat').svg, /^<svg/);
  assert.ok(actorLogo('claude', 'sonnet').png.length > 100);
  assert.equal(actorLogo('xai', 'grok-4').mono, true);
  // an OpenRouter model shows its maker, not the gateway
  assert.equal(actorLogo('openrouter', 'z-ai/glm-4.6').mono, true);
  assert.equal(actorLogo('local', 'qwen3:8b').png.length > 100, true);
});

test('no logo is better than a wrong one', () => {
  assert.equal(actorLogo('local', 'my-own-finetune'), null);
});

test('the AI\'s pointer is the same blue arrow in the browser, on the desktop and on the whiteboard', () => {
  const fs = require('node:fs');
  const read = (file) => fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
  const browser = read('src/main/browser.cjs');
  const pointer = browser.slice(browser.indexOf('async function showPointer'), browser.indexOf('async function clickAt'));
  assert.match(pointer, /#55afff/);
  assert.doesNotMatch(pointer, /#aaff00|170,255,0/);
  assert.match(read('src/main/computer-overlay.html'), /#55afff/);
  // the desktop pointer is drawn by the overlay; while the AI moves, the user's pointers are hidden and always brought back
  assert.match(read('src/main/computer-native.ps1'), /finally[\s\S]*RestoreCursor/);
  assert.match(read('src/main/computer-use.cjs'), /restoreWindowsCursor\(\)/);
  assert.match(read('src/renderer/whiteboard.js'), /#55afff/);
  assert.match(read('src/renderer/glide.css'), /rgba\(85, 175, 255/);
});
