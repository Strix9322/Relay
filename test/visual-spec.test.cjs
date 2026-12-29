const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildVisual, buildGallery, visualParameters } = require('../src/main/visual-spec.cjs');

test('an html visual is accepted and keeps its markup and line breaks', () => {
  const html = '<style>.a{color:red}</style>\n<div class="a">Periodic table</div>';
  const { spec, error } = buildVisual({ kind: 'html', title: 'Układ okresowy', html });
  assert.equal(error, undefined);
  assert.equal(spec.kind, 'html');
  assert.equal(spec.html, html);
  assert.equal(spec.title, 'Układ okresowy');
});

test('an empty or missing html fragment is refused with a hint', () => {
  assert.match(buildVisual({ kind: 'html' }).error, /html needs an HTML fragment/);
  assert.match(buildVisual({ kind: 'html', html: '<p>x</p>' }).error, /html needs/);
});

test('a quiz question without an explanation never gets the text null', () => {
  const questions = [null, undefined, '', 'null', ' NULL ', 'undefined', 'Because.'].map((explanation) => ({ question: 'Q', options: ['a', 'b'], answer: 0, explanation }));
  const { spec } = buildVisual({ kind: 'quiz', questions });
  assert.deepEqual(spec.questions.map((item) => item.explanation), ['', '', '', '', '', '', 'Because.']);
});

// Just enough of the DOM to draw a quiz; like the real one, append() and replaceChildren() print a null as "null".
function drawQuiz(explanation) {
  const make = () => ({
    children: [], dataset: {}, style: {}, className: '', textContent: '', listeners: {},
    get firstChild() { return this.children[0]; },
    setAttribute() {}, addEventListener(type, handler) { this.listeners[type] = handler; },
    append(...items) { this.children.push(...items.map((item) => (typeof item === 'object' && item ? item : Object.assign(make(), { textContent: String(item) })))); },
    replaceChildren(...items) { this.children = []; this.append(...items); },
    prepend() {}, querySelector: () => make(),
  });
  const context = { window: {}, document: { createElement: make, getElementById: () => null } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'visuals.js'), 'utf8'), context);
  const card = context.window.relayVisuals.render({ kind: 'quiz', title: 'T', questions: [{ question: 'Q', options: ['a', 'b'], answers: [0], explanation }] });
  const find = (node, name) => node.className === name ? node : node.children.map((child) => find(child, name)).find(Boolean);
  return (name) => find(card, name);
}

test('quiz feedback in an old saved chat shows only the verdict when there is no explanation', () => {
  for (const explanation of [null, undefined, '', 'null', 'Because.']) {
    for (const [pick, verdict] of [['a', 'Correct.'], ['b', 'Not quite.']]) {
      const find = drawQuiz(explanation);
      find('quiz-options').children.find((button) => button.children[1].textContent === pick).listeners.click();
      const shown = find('quiz-feedback').children.map((child) => child.textContent).join('');
      assert.equal(shown, explanation === 'Because.' ? verdict + ' Because.' : verdict);
    }
  }
});

test('very large html is cut to the size limit without leaving lone surrogates', () => {
  const { spec } = buildVisual({ kind: 'html', html: '<div>' + 'x'.repeat(79994) + '🌙' + 'x'.repeat(20) + '</div>' });
  assert.ok(spec.html.length <= 80000);
  assert.equal(spec.html.isWellFormed(), true);
});

test('the tool description tells the model how to use the html kind', () => {
  assert.ok(visualParameters.properties.kind.enum.includes('html'));
  assert.ok(visualParameters.properties.kind.enum.includes('interactive'));
  assert.match(visualParameters.properties.html.description, /--v-fg/);
  assert.match(visualParameters.properties.html.description, /No JavaScript/);
});

test('interactive visuals accept scripts and build an isolated document without outer chrome', () => {
  const html = '<div class="app"><canvas id="c"></canvas></div><script>localStorage.setItem("k","1")</script>';
  const { spec, error } = buildVisual({ kind: 'interactive', title: 'Orbita', html });
  assert.equal(error, undefined);
  assert.equal(spec.kind, 'interactive');
  assert.equal(spec.html, html);

  const make = (tag) => ({
    tagName: String(tag || 'div').toUpperCase(),
    children: [], dataset: {}, style: {}, className: '', textContent: '', listeners: {}, attributes: {}, isConnected: true,
    classList: { toggle: () => false, contains: () => false, add() {}, remove() {} },
    hasAttribute: () => false,
    setAttribute(k, v) { this.attributes[k] = String(v); },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    append(...items) { this.children.push(...items.map((item) => (typeof item === 'object' && item ? item : Object.assign(make('span'), { textContent: String(item) })))); },
    replaceChildren(...items) { this.children = []; this.append(...items); },
    querySelector: () => null, querySelectorAll: () => [],
  });
  let pageDoc = '';
  const stubStyle = () => ({ getPropertyValue: () => '' });
  const context = {
    getComputedStyle: stubStyle,
    window: {
      relayWidgetsApi: { visualPage: (doc) => { pageDoc = doc; return Promise.resolve({ url: 'relay-widget://test/index.html' }); } },
      getComputedStyle: stubStyle,
    },
    document: { createElement: make, documentElement: make('html'), getElementById: () => null },
    requestAnimationFrame: (fn) => fn(),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'visuals.js'), 'utf8'), context);
  const wrap = context.window.relayVisuals.render(spec);
  assert.equal(wrap.className, 'visual-interactive-inline');
  const frame = wrap.children.find((c) => c.tagName === 'IFRAME');
  assert.ok(frame);
  assert.equal(frame.attributes.sandbox, 'allow-scripts allow-same-origin allow-pointer-lock');
  assert.equal(frame.attributes.scrolling, 'no');
  assert.equal(wrap.children.length, 1);
  assert.ok(pageDoc.indexOf(html) !== -1);
  assert.ok(pageDoc.indexOf('<style id="relay-force-css">') > pageDoc.indexOf(html));
  assert.match(pageDoc, /localStorage/);
  assert.doesNotMatch(pageDoc, /relay-visual-esc/);
  assert.match(pageDoc, /relay-visual-radius/);
  const headScriptMatch = pageDoc.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script><\/head>/);
  assert.ok(headScriptMatch);
  new vm.Script(headScriptMatch[1]);
  assert.match(pageDoc, /--v-workspace/);
  assert.match(pageDoc, /--v-surface-3/);
  assert.match(pageDoc, /RELAY_THEME/);

  const slopHtml = '<style>.panel{background:#0b1426;border:1px solid #1e3a5f;box-shadow:0 0 18px rgba(56,189,248,0.35),0 4px 12px rgba(0,0,0,0.4);color:#cbd5e1}.accent{color:#38bdf8}.amber{color:#f59e0b}.green{color:#10b981}</style><div class="panel" style="background:linear-gradient(135deg,#070d19,#0f172a)"><span style="color:#94a3b8">x</span></div><script>const space="#0b1426";</script>';
  context.window.relayVisuals.render({ kind: 'interactive', title: 'Parabola', html: slopHtml });
  const bodyHtml = pageDoc.slice(pageDoc.indexOf('<body>') + 6, pageDoc.indexOf('<script>const space'));
  assert.doesNotMatch(bodyHtml, /#0b1426|#1e3a5f|#38bdf8|#070d19|#0f172a|#cbd5e1|#94a3b8/);
  assert.match(pageDoc, /background:\s*var\(--v-surface\)/);
  assert.match(pageDoc, /var\(--v-line-strong\)/);
  assert.match(pageDoc, /box-shadow:\s*0 4px 12px rgba\(0,0,0,0\.4\)/);
  assert.match(pageDoc, /var\(--v-fg\)/);
  assert.match(pageDoc, /var\(--v-accent\)/);
  assert.match(pageDoc, /\.amber\{color:\s*#f59e0b\}/);
  assert.match(pageDoc, /\.green\{color:\s*#10b981\}/);
  assert.match(pageDoc, /style="background: var\(--v-workspace\)"/);
  assert.match(pageDoc, /const space="#0b1426"/);
});

test('a picture from the web leads to the page it is on, and only to a web address', () => {
  const src = 'data:image/png;base64,AAAA';
  const { spec } = buildGallery('Knives', [
    { src, caption: 'Karambit', credit: 'cdn.example.com', source: 'https://cdn.example.com/a.png', page: 'https://www.shop.example/karambit' },
    { src, caption: 'No page', credit: 'cdn.example.com', source: 'https://cdn.example.com/b.png' },
    { src, caption: 'Bad page', credit: 'x', source: 'file:///C:/secret.png', page: 'javascript:alert(1)' },
    { src, caption: 'Login', page: 'https://user:pass@evil.example/' },
  ]);
  assert.deepEqual(spec.images.map(({ page, source, credit }) => ({ page, source, credit })), [
    { page: 'https://www.shop.example/karambit', source: 'https://cdn.example.com/a.png', credit: 'shop.example' },
    { page: '', source: 'https://cdn.example.com/b.png', credit: 'cdn.example.com' },
    { page: '', source: '', credit: 'x' },
    { page: '', source: '', credit: '' },
  ]);
});
