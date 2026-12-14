// Builds mobile/visualsPage.js: the page the phone shows charts, slides, quizzes, diagrams and simulations in (a WebView).
// It is the desktop's own renderer (src/renderer/visuals.js) with the style rules it needs taken from styles.css, so a visual looks
// and behaves the same on both. Run: node scripts/mobile-visuals.cjs   (the test checks the committed file is up to date)
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const visuals = read('src/renderer/visuals.js');
const styles = read('src/renderer/styles.css');
// Free-form HTML visuals are cleaned with DOMPurify, as on the desktop.
const purify = fs.readFileSync(path.join(root, 'node_modules', 'dompurify', 'dist', 'purify.min.js'), 'utf8').split(String.fromCharCode(13, 10)).join(String.fromCharCode(10)).split(String.fromCharCode(10)).filter((line) => !line.startsWith('//# sourceMappingURL')).join(String.fromCharCode(10));

// The class names the renderer builds.
const classes = new Set();
for (const match of visuals.matchAll(/class:\s*'([^']+)'/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
for (const match of visuals.matchAll(/classList\.(?:add|toggle|contains|remove)\('([^']+)'/g)) classes.add(match[1]);
for (const match of visuals.matchAll(/['"`]((?:visual|slide|quiz|chart|vi|tree|flow|layer|timeline)-[a-z0-9-]+)['"`]/g)) classes.add(match[1]);

// Splits CSS into top-level blocks (rules and at-rules), keeping each block's text.
function blocks(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  let comment = false;
  for (let i = 0; i < css.length; i++) {
    if (comment) { if (css[i] === '*' && css[i + 1] === '/') { comment = false; i++; start = i + 1; } continue; }
    if (css[i] === '/' && css[i + 1] === '*' && depth === 0) { comment = true; continue; }
    if (css[i] === '{') depth++;
    else if (css[i] === '}') { depth--; if (depth === 0) { out.push(css.slice(start, i + 1).trim()); start = i + 1; } }
    else if (css[i] === ';' && depth === 0) { start = i + 1; }
  }
  return out.filter(Boolean);
}
const selectorOf = (block) => block.slice(0, block.indexOf('{')).trim();
const bodyOf = (block) => block.slice(block.indexOf('{') + 1, block.lastIndexOf('}'));
const mentions = (selector) => [...selector.matchAll(/\.([a-zA-Z0-9_-]+)/g)].some((match) => classes.has(match[1]));

const keyframesUsed = new Set();
function keep(list) {
  const kept = [];
  for (const block of list) {
    const selector = selectorOf(block);
    if (/^@(?:media|supports|container)/.test(selector)) {
      if (/prefers-color-scheme|data-light|prefers-reduced-motion:\s*no-preference/.test(selector) && !/reduce/.test(selector)) { /* decoration, kept below if relevant */ }
      const inner = keep(blocks(bodyOf(block)));
      if (inner.length) kept.push(`${selector} {\n${inner.join('\n')}\n}`);
    } else if (/^@keyframes/.test(selector)) {
      kept.push(block); // filtered by use afterwards
    } else if (!selector.startsWith('@') && mentions(selector)) {
      kept.push(block);
      for (const match of block.matchAll(/animation(?:-name)?:\s*([a-zA-Z0-9_-]+)/g)) keyframesUsed.add(match[1]);
    }
  }
  return kept;
}
let rules = keep(blocks(styles)).filter((block) => {
  const selector = selectorOf(block);
  if (!/^@keyframes/.test(selector)) return true;
  return keyframesUsed.has(selector.replace(/^@keyframes\s+/, '').trim());
});
// Rules written for a light theme or for the desktop's own layout have no place on the phone.
rules = rules.filter((block) => !/\[data-light\]|\[data-palette\]|\[data-theme/.test(selectorOf(block)));
const css = rules.join('\n');

const vars = [...new Set([...css.matchAll(/var\((--[a-zA-Z0-9-]+)/g)].map((match) => match[1]))].sort();

const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>
html,body{margin:0;padding:0;background:transparent;color:var(--text);font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;-webkit-text-size-adjust:100%;overflow-x:hidden}
*{box-sizing:border-box}
#chat-log{display:block;width:100%;padding:0}
.visual-stack{margin:0}
button,input,select,textarea{font:inherit;color:inherit}
${css}
</style></head><body><div id="chat-log"><div class="visual-stack" id="stack"></div></div>
<script>${purify}</script>
<script>${visuals}</script>
<script>
(function () {
  var post = function (message) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message)); };
  var stack = document.getElementById('stack');
  var height = 0;
  function measure() {
    var h = Math.ceil(document.getElementById('chat-log').getBoundingClientRect().height);
    if (h && Math.abs(h - height) > 1) { height = h; post({ type: 'height', height: h }); }
  }
  window.__setTheme = function (theme) {
    var root = document.documentElement;
    for (var name in theme) root.style.setProperty(name, theme[name]);
  };
  window.__show = function (spec, theme) {
    if (theme) window.__setTheme(theme);
    stack.replaceChildren();
    try { stack.append(window.relayVisuals.render(spec)); } catch (error) { stack.textContent = 'This visual could not be drawn.'; }
    requestAnimationFrame(function () { window.relayVisuals.fit && window.relayVisuals.fit(); measure(); });
  };
  new ResizeObserver(measure).observe(document.getElementById('chat-log'));
  window.addEventListener('message', function (event) { var d = event.data; if (d && d.type === 'relay-visual-height') setTimeout(measure, 0); });
  post({ type: 'ready' });
})();
</script></body></html>`;

const out = `// Made by scripts/mobile-visuals.cjs from src/renderer/visuals.js and styles.css. Do not edit.
// The theme variables the page reads: ${vars.join(' ')}
export const visualVars = ${JSON.stringify(vars)};
export const visualsPage = ${JSON.stringify(page)};
`;
const target = path.join(root, 'mobile', 'visualsPage.js');
if (process.argv.includes('--check')) {
  const have = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : '';
  process.exit(have === out ? 0 : 1);
}
fs.writeFileSync(target, out);
console.log('mobile/visualsPage.js written:', Math.round(out.length / 1024) + ' KB,', rules.length, 'style blocks,', vars.length, 'theme variables');
module.exports = { build: () => out };
