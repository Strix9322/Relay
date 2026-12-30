// Builds theme-light.css, used by the themes made from two tones: the light ones and the popular dark palettes. Relay's
// styles are written for black: every colour rule is repeated here in the theme's tones, in the same order, so the cascade
// stays as it was.
// After changing colours in a style sheet run: npm run theme
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'src', 'renderer');
// excel.css is left out: the sheet editor has its own light mode, which the light themes switch on.
const sources = ['node_modules/@highlightjs/cdn-assets/styles/github-dark.min.css', 'styles.css', 'tabs.css', 'setup.css', 'word.css', 'design3d.css', 'pcb.css', 'connectors.css', 'skills.css', 'addons.css', 'browser-settings.css'];
const themes = {
  whiteout: { paper: '#ffffff', ink: '#101114', accent: '#1d5fd6', 'accent-ink': '#ffffff' },
  dune: { paper: '#f4e8d0', ink: '#352513', accent: '#a64b17', 'accent-ink': '#fff6e6' },
  mocha: { paper: '#1e1e2e', ink: '#cdd6f4', accent: '#cba6f7', 'accent-ink': '#1e1e2e' },
  latte: { paper: '#eff1f5', ink: '#4c4f69', accent: '#8839ef', 'accent-ink': '#ffffff' },
  tokyo: { paper: '#1a1b26', ink: '#c0caf5', accent: '#7aa2f7', 'accent-ink': '#1a1b26' },
  rosepine: { paper: '#191724', ink: '#e0def4', accent: '#ebbcba', 'accent-ink': '#191724' },
  nord: { paper: '#2e3440', ink: '#eceff4', accent: '#88c0d0', 'accent-ink': '#2e3440' },
  gruvbox: { paper: '#282828', ink: '#ebdbb2', accent: '#fabd2f', 'accent-ink': '#282828' },
  everforest: { paper: '#2d353b', ink: '#d3c6aa', accent: '#a7c080', 'accent-ink': '#2d353b' },
  dracula: { paper: '#282a36', ink: '#f8f8f2', accent: '#ff79c6', 'accent-ink': '#282a36' },
};
const light = ':root[data-light]';
const dark = ':root[data-palette]';
// Things that are the same in every theme: a printed page, a picture, a screen with its own colours or the plate of a site's icon.
const keep = /\.word-(page|sheet|paper)\b|\.vm-screen|\.lightbox|video|\.link-icon\[data-tone/;
const colorProperty = /^(color|color-scheme|background(-color|-image)?|border(-(top|right|bottom|left))?(-(color|style|width))?|box-shadow|text-shadow|outline(-color)?|fill|stroke|caret-color|accent-color|scrollbar-color|--.+)$/;

// How much ink (0..1) a gray of a given lightness in the dark design gets on light paper.
const curve = [[0, 0], [0.05, 0.02], [0.12, 0.055], [0.2, 0.11], [0.3, 0.2], [0.45, 0.45], [0.6, 0.62], [0.8, 0.82], [1, 1]];
function inkAmount(l) {
  const next = curve.findIndex(([x]) => x >= l);
  if (next <= 0) return curve[0][1];
  const [[x0, y0], [x1, y1]] = [curve[next - 1], curve[next]];
  return y0 + ((l - x0) / (x1 - x0)) * (y1 - y0);
}

function parse(text) {
  if (text === 'white') return [255, 255, 255, 1];
  if (text === 'black') return [0, 0, 0, 1];
  if (text[0] === '#') {
    let hex = text.slice(1);
    if (hex.length < 5) hex = [...hex].map((c) => c + c).join('');
    const n = (i) => parseInt(hex.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1];
  }
  const parts = text.slice(text.indexOf('(') + 1, -1).split(/[\s,/]+/).filter(Boolean);
  const value = (part, full) => (part.endsWith('%') ? (parseFloat(part) / 100) * full : parseFloat(part));
  return [value(parts[0], 255), value(parts[1], 255), value(parts[2], 255), parts[3] === undefined ? 1 : value(parts[3], 1)];
}

const round = (n) => Math.round(n * 1000) / 10;
function lighten(text, property, night = false) {
  const [r, g, b, a] = parse(text);
  if ([r, g, b, a].some(Number.isNaN)) return text;
  if (a === 0) return 'transparent';
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2, chroma = max - min;
  const shadow = /shadow/.test(property);
  // Dark shadows and the dimmed backdrop behind a dialog stay dark, only weaker.
  if (l < 0.04 && (shadow || (a < 0.95 && property.startsWith('background')))) return night ? text : `rgb(40 28 12 / ${round(a * (shadow ? 0.22 : 0.4))}%)`;
  let solid;
  if (chroma < 0.14) solid = `color-mix(in srgb, var(--tone-ink) ${round(inkAmount(l))}%, var(--tone-paper))`;
  else {
    const hue = Math.round(60 * (max === r / 255 ? ((g - b) / 255 / chroma + 6) % 6 : max === g / 255 ? (b - r) / 255 / chroma + 2 : (r - g) / 255 / chroma + 4));
    const saturation = chroma / (1 - Math.abs(2 * l - 1) || 1);
    // The lime of the default theme becomes the light theme's own accent.
    if (hue >= 68 && hue <= 95 && saturation > 0.8 && l > 0.3) solid = 'var(--tone-accent)';
    // On a dark palette the other colours already read well; only dark tints take on its background.
    else if (night) solid = l < 0.3 ? `color-mix(in srgb, ${text.slice(0, 1) === '#' ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b})`} 55%, var(--tone-paper))` : `rgb(${r} ${g} ${b})`;
    // A dark tint turns into a pale one; a bright colour is deepened so it reads on paper.
    else if (l < 0.3) solid = `color-mix(in srgb, hsl(${hue} ${round(Math.min(saturation, 0.7))}% ${round(1 - l * 0.55)}%) 75%, var(--tone-paper))`;
    else solid = `hsl(${hue} ${round(Math.min(saturation, 0.85))}% ${round(Math.min(l, hue > 40 && hue < 200 ? 0.31 : 0.43))}%)`;
  }
  // A see-through dark panel floats over a canvas that stays dark, so on paper it has to be nearly solid.
  if (property.startsWith('background') && chroma < 0.14 && l < 0.2 && a >= 0.7 && a < 0.995) return `color-mix(in srgb, ${solid} 97%, transparent)`;
  return a >= 0.995 ? solid : `color-mix(in srgb, ${solid} ${round(a)}%, transparent)`;
}

const colorText = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|rgba?\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])/gi;
function toneValue(property, value, night) {
  if (property === 'color-scheme') return night ? 'dark' : 'light';
  // Addresses (pictures drawn in the style sheet) are left as they are.
  return value.split(/(url\((?:"[^"]*"|'[^']*'|[^)]*)\))/i).map((part, i) => (i % 2 ? part : part.replace(colorText, (found) => lighten(found.toLowerCase(), property, night)))).join('');
}

// Splits CSS on a character that is not inside brackets or quotes.
function split(text, separator) {
  const parts = [];
  let depth = 0, quote = '', from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === separator && !depth) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  parts.push(text.slice(from));
  return parts;
}

// [{ head, body }] of one level.
function blocks(css) {
  const found = [];
  let depth = 0, quote = '', from = 0, open = 0, head = '';
  for (let i = 0; i < css.length; i += 1) {
    const c = css[i];
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '{') { if (!depth) { head = css.slice(from, i).trim(); open = i + 1; } depth += 1; }
    else if (c === '}') { depth -= 1; if (!depth) { found.push({ head, body: css.slice(open, i) }); from = i + 1; } }
    else if (c === ';' && !depth) from = i + 1;
  }
  return found;
}

function scoped(selector, scope) {
  if (/\[data-theme|\[data-office-theme|\[data-page-dark/.test(selector) || keep.test(selector)) return null;
  const rootStart = /^(:root|html)(?![\w-])/;
  return rootStart.test(selector) ? selector.replace(rootStart, scope) : `${scope} ${selector}`;
}

function convert(css, night = false) {
  const out = [];
  for (const { head, body } of blocks(css.replace(/\/\*[\s\S]*?\*\//g, ''))) {
    if (head.startsWith('@')) {
      if (!/^@(media|supports|container|layer)\b/.test(head)) continue;
      const inner = convert(body, night);
      if (inner) out.push(`${head} {\n${inner}\n}`);
      continue;
    }
    // Nested rules are not used by Relay.
    if (body.includes('{')) continue;
    const selectors = split(head, ',').map((s) => scoped(s.trim(), night ? dark : light)).filter(Boolean);
    const declarations = split(body, ';').map((line) => {
      const colon = line.indexOf(':');
      const property = line.slice(0, colon).trim();
      if (colon < 0 || !colorProperty.test(property)) return null;
      return `${property}: ${toneValue(property.toLowerCase(), line.slice(colon + 1).trim(), night)}`;
    }).filter(Boolean);
    if (selectors.length && declarations.length) out.push(`${selectors.join(', ')} { ${declarations.join('; ')}; }`);
  }
  return out.join('\n');
}

function build() {
  const converted = [false, true].flatMap((night) => sources.map((file) => `/* ${path.basename(file)}${night ? ', dark palettes' : ''} */\n${convert(fs.readFileSync(file.startsWith('node_modules/') ? path.join(root, '..', '..', file) : path.join(root, file), 'utf8'), night)}`));
  const tones = Object.entries(themes).map(([name, tone]) => `:root[data-theme='${name}'] { ${Object.entries(tone).map(([key, value]) => `--tone-${key}: ${value}`).join('; ')}; }`);
  // After the converted rules, so these win over the default theme's variables.
  const shared = (scope) => `${scope} { --accent: var(--tone-accent); --accent-ink: var(--tone-accent-ink); }
${scope} #send-message:enabled { background: var(--tone-accent); color: var(--tone-accent-ink); }
${scope} ::selection { background: color-mix(in srgb, var(--tone-accent) 28%, transparent); }
${scope} .xterm .xterm-viewport { background-color: var(--tone-paper) !important; }`;
  const own = `${shared(light)}
${shared(dark)}
${light} { color-scheme: light; --chart-2: #3f3f46; --chart-3: #8e8e96; }
${light} :is(.model-logo.mono, .model-menu .mono, .activity-state-logo.mono, .connector-logo.mono) { filter: none; }`;
  return `/* Made by scripts/light-theme.cjs - do not edit. */\n${tones.join('\n')}\n${converted.join('\n')}\n${own}\n`;
}

module.exports = { build, convert, lighten, themes };
if (require.main === module) fs.writeFileSync(path.join(root, 'theme-light.css'), build());
