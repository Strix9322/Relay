const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildVisual, visualParameters } = require('../src/main/visual-spec.cjs');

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

test('very large html is cut to the size limit', () => {
  const { spec } = buildVisual({ kind: 'html', html: '<div>' + 'x'.repeat(200000) + '</div>' });
  assert.ok(spec.html.length <= 80000);
});

test('the tool description tells the model how to use the html kind', () => {
  assert.ok(visualParameters.properties.kind.enum.includes('html'));
  assert.match(visualParameters.properties.html.description, /--v-fg/);
  assert.match(visualParameters.properties.html.description, /No JavaScript/);
});
