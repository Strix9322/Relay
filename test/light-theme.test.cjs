const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { build, convert, lighten, themes } = require('../scripts/light-theme.cjs');

const file = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', name.endsWith('.cjs') ? 'main' : 'renderer', name), 'utf8').replace(/\r\n/g, '\n');

test('theme-light.css matches the style sheets (npm run theme)', () => {
  assert.equal(file('theme-light.css'), build().replace(/\r\n/g, '\n'));
});

test('black turns into paper and white into ink', () => {
  assert.match(lighten('#000', 'background'), /var\(--tone-ink\) 0%/);
  assert.match(lighten('#fff', 'color'), /var\(--tone-ink\) 100%/);
});

test('rules keep their order and other themes are left out', () => {
  const out = convert(":root { --line: #222; }\n.a, [data-theme='slate'] .a { margin: 0; background: none; }\n@media (max-width: 10px) { .b { color: #fff } }");
  assert.match(out, /^:root\[data-light\] \{ --line: /);
  assert.match(out, /\n:root\[data-light\] \.a \{ background: none; \}\n@media/);
  assert.doesNotMatch(out, /slate|margin/);
});

test('a dark palette keeps bright colours and shadows', () => {
  assert.equal(lighten('#ef4444', 'color', true), 'rgb(239 68 68)');
  assert.equal(lighten('#000a', 'box-shadow', true), '#000a');
  assert.match(convert('.a { color: #fff }', true), /^:root\[data-palette\] \.a /);
});

test('every theme is offered everywhere', () => {
  for (const name of Object.keys(themes)) {
    assert.ok(file('index.html').includes(`<option value="${name}">`), name);
    for (const source of ['settings.js', 'setup.js', 'main.cjs']) assert.ok(file(source).includes(name), `${name} in ${source}`);
  }
});
