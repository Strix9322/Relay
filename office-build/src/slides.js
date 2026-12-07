// PowerPoint for the web: thumbnails, the slide, notes, a one-row ribbon and the slide show. The deck is plain data (see pptx.js); every change
// goes through change(), which keeps the history.
import { element, glyph, openMenu, closeMenu, colorPanel, ask, inform } from './ui.js';
import { chartSvg, chartTypes, palette } from './chart.js';
import { effects, classNames, animationsOf, steps, lengthOf, hideEntrances, playStep } from './animations.js';
import { shapePath } from './shapes.js';
import { toPptx, fromPptx, defaultDeck, defaultTheme, shapeNames } from './pptx.js';

const red = '#f1705a', blue = '#62abf5', green = '#54b27c', orange = '#f7a35c', purple = '#c39bea';
const accent = '#d35230';
const fonts = ['Calibri', 'Calibri Light', 'Aptos', 'Arial', 'Cambria', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const sizes = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
export const themes = [
  { ...defaultTheme(), name: 'Office' },
  { name: 'Dark', head: 'Segoe UI', body: 'Segoe UI', background: '#1F1F1F', text: '#F3F3F3', accents: ['#4FC3F7', '#FFB74D', '#81C784', '#E57373', '#BA68C8', '#FFD54F'] },
  { name: 'Navy', head: 'Georgia', body: 'Calibri', background: '#14213D', text: '#FFFFFF', accents: ['#FCA311', '#E5E5E5', '#5FA8D3', '#90BE6D', '#F94144', '#C8B6FF'] },
  { name: 'Forest', head: 'Trebuchet MS', body: 'Trebuchet MS', background: '#F4F7F2', text: '#1B3A2B', accents: ['#2D6A4F', '#74A57F', '#D68C45', '#8C5E58', '#40916C', '#B7B7A4'] },
  { name: 'Warm', head: 'Century Gothic', body: 'Calibri', background: '#FFF8F0', text: '#3D2B1F', accents: ['#C8553D', '#F28F3B', '#588B8B', '#FFD5C2', '#7F5539', '#A3B18A'] },
  { name: 'Violet', head: 'Segoe UI', body: 'Segoe UI', background: '#2B1B4D', text: '#FFFFFF', accents: ['#C77DFF', '#FFCA3A', '#8AC926', '#FF595E', '#6EC5FF', '#FF9F1C'] },
];
const transitionNames = [['none', 'None'], ['fade', 'Fade'], ['push', 'Push'], ['wipe', 'Wipe'], ['cover', 'Cover'], ['split', 'Split'], ['cut', 'Cut']];
export const layoutNames = [['title', 'Title Slide'], ['content', 'Title and Content'], ['section', 'Section Header'], ['two', 'Two Content'], ['comparison', 'Comparison'], ['titleOnly', 'Title Only'], ['blank', 'Blank']];
const prompts = { title: 'Click to add title', subtitle: 'Click to add subtitle', body: 'Click to add text' };
const uid = () => 'e' + crypto.randomUUID().slice(0, 8);
const clone = (value) => structuredClone(value);
const dpi = 96;
const round = (value) => Math.round(value * 1000) / 1000;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// ---------- building slides ----------
export function newText(deck, { role, x, y, w, h, size, align, valign = 'top', bullet, text = '', bold, color, font }) {
  const theme = { ...defaultTheme(), ...(deck.theme ?? {}) };
  const lines = String(text).split('\n');
  return { id: uid(), type: 'text', ...(role && { role }), x, y, w, h, rotation: 0, valign, text: lines.map((line) => ({ ...(align && { align }), ...(bullet && { bullet }), runs: [{ text: line, size, color: color ?? theme.text, font: font ?? (role === 'title' ? theme.head : theme.body), ...(bold && { bold: true }) }] })) };
}
export function layoutElements(deck, layout) {
  const { w, h } = deck.size;
  const scale = Math.min(1, w / 13.333);
  const at = (x, y, width, height) => ({ x: round(w * x), y: round(h * y), w: round(w * width), h: round(h * height) });
  const title = (extra = {}) => newText(deck, { role: 'title', ...at(0.069, 0.053, 0.8625, 0.193), size: Math.round(44 * scale), valign: 'middle', ...extra });
  const body = (place, extra = {}) => newText(deck, { role: 'body', ...place, size: Math.round(28 * scale), bullet: 'bullet', ...extra });
  switch (layout) {
    case 'title': return [title({ ...at(0.125, 0.164, 0.75, 0.348), size: Math.round(60 * scale), align: 'center', valign: 'bottom' }), newText(deck, { role: 'subtitle', ...at(0.125, 0.525, 0.75, 0.241), size: Math.round(24 * scale), align: 'center' })];
    case 'section': return [title({ ...at(0.068, 0.249, 0.8625, 0.416), size: Math.round(60 * scale), valign: 'bottom' }), newText(deck, { role: 'subtitle', ...at(0.068, 0.669, 0.8625, 0.219), size: Math.round(24 * scale) })];
    case 'two': return [title(), body(at(0.069, 0.266, 0.425, 0.634)), body(at(0.506, 0.266, 0.425, 0.634))];
    case 'comparison': return [title(), body(at(0.069, 0.245, 0.423, 0.12), { size: Math.round(24 * scale), bullet: undefined, bold: true, valign: 'bottom' }), body(at(0.069, 0.365, 0.423, 0.537)), body(at(0.506, 0.245, 0.425, 0.12), { size: Math.round(24 * scale), bullet: undefined, bold: true, valign: 'bottom' }), body(at(0.506, 0.365, 0.425, 0.537))];
    case 'titleOnly': return [title()];
    case 'blank': return [];
    default: return [title(), body(at(0.069, 0.266, 0.8625, 0.634))];
  }
}
export function newSlide(deck, layout = 'content') { return { id: 's' + crypto.randomUUID().slice(0, 8), layout, background: deck.theme?.background ?? '#FFFFFF', notes: '', elements: layoutElements(deck, layout) }; }
export function blankDeck() { const deck = defaultDeck(); deck.slides.push(newSlide(deck, 'title')); return deck; }

// ---------- drawing a slide ----------
const svgNode = (tag, attributes) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };
const dark = (color) => { const n = parseInt(String(color ?? '#FFFFFF').slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 128; };

function paintText(holder, item, { prompt, typing } = {}) {
  holder.replaceChildren();
  const numbers = {};
  const filled = item.text?.some((paragraph) => paragraph.runs.some((run) => run.text));
  (item.text?.length ? item.text : [{ runs: [{ text: '' }] }]).forEach((paragraph) => {
    const line = element('div', { class: 'pp-p' });
    const size = Math.max(...paragraph.runs.map((run) => run.size || 18));
    const level = paragraph.level ?? 0;
    const font = paragraph.runs[0]?.font ?? 'Calibri';
    line.style.cssText = `text-align:${paragraph.align ?? (item.type === 'shape' ? 'center' : 'left')};line-height:${((paragraph.spacing ?? 1) * 1.2).toFixed(3)};font-size:${size}pt;font-family:'${font}', Carlito, sans-serif;` + (paragraph.after ? `margin-bottom:${paragraph.after}pt;` : '');
    if (paragraph.bullet && (filled || prompt || typing)) {
      const indent = size * 0.95;
      line.style.paddingLeft = (indent + level * 27).toFixed(1) + 'pt';
      line.dataset.bullet = paragraph.bullet;
      if (paragraph.bullet === 'number') { numbers[level] = (numbers[level] ?? 0) + 1; line.dataset.mark = numbers[level] + '.'; } else line.dataset.mark = '•';
      line.style.setProperty('--indent', indent.toFixed(1) + 'pt');
      line.style.setProperty('--mark', paragraph.runs[0]?.color ?? '#000');
    } else if (level) line.style.paddingLeft = level * 27 + 'pt';
    if (paragraph.level) line.dataset.level = level;
    const pieces = filled || !prompt ? paragraph.runs : [{ ...paragraph.runs[0], text: prompt, ghost: true }];
    for (const run of pieces) {
      const span = element('span', run.ghost ? { class: 'pp-ghost' } : {});
      span.style.cssText = `font-size:${run.size || 18}pt;font-family:'${run.font ?? 'Calibri'}', Carlito, sans-serif;color:${run.color ?? '#000000'};${run.bold ? 'font-weight:700;' : 'font-weight:400;'}${run.italic ? 'font-style:italic;' : ''}${run.underline || run.strike ? `text-decoration:${[run.underline && 'underline', run.strike && 'line-through'].filter(Boolean).join(' ')};` : ''}${run.highlight ? `background:${run.highlight};` : ''}`;
      if (run.link) span.dataset.link = run.link;
      if (run.text) span.textContent = run.text; else span.append(document.createElement('br'));
      line.append(span);
    }
    holder.append(line);
  });
}
function paintElement(item, { prompts: withPrompts, deck, slide } = {}) {
  const node = element('div', { class: 'pp-el pp-' + item.type, 'data-id': item.id });
  const w = item.w * dpi, h = item.h * dpi;
  node.style.cssText = `left:${item.x * dpi}px;top:${item.y * dpi}px;width:${w}px;height:${h}px;` + (item.rotation ? `transform:rotate(${item.rotation}deg);` : '') + (item.opacity < 1 ? `opacity:${item.opacity};` : '');
  const vector = (children) => { const svg = svgNode('svg', { class: 'pp-vector', viewBox: `0 0 ${Math.max(w, 0.1)} ${Math.max(h, 0.1)}`, width: w, height: h, overflow: 'visible' }); svg.append(...children); node.append(svg); };
  const stroke = item.line?.color ? { stroke: item.line.color, 'stroke-width': ((item.line.width ?? 1) * dpi) / 72, ...(item.line.dash && { 'stroke-dasharray': '8 6' }) } : { stroke: 'none' };
  if (item.type === 'shape') {
    if (item.shape === 'line') vector([svgNode('line', { x1: 0, y1: item.flip ? h : 0, x2: w, y2: item.flip ? 0 : h, ...stroke }), svgNode('line', { x1: 0, y1: item.flip ? h : 0, x2: w, y2: item.flip ? 0 : h, stroke: 'transparent', 'stroke-width': 14 })]);
    else vector([svgNode('path', { d: shapePath(item.shape, w, h), fill: item.fill ?? 'none', 'fill-rule': 'evenodd', ...stroke })]);
  }
  if (item.type === 'text' && (item.fill || item.line)) vector([svgNode('rect', { width: w, height: h, fill: item.fill ?? 'none', ...stroke })]);
  if (item.type === 'text' || (item.type === 'shape' && item.shape !== 'line')) {
    const holder = element('div', { class: 'pp-text-box' });
    holder.style.justifyContent = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[item.valign ?? (item.type === 'shape' ? 'middle' : 'top')];
    const inner = element('div', { class: 'pp-text-inner' });
    paintText(inner, item, { prompt: withPrompts && item.role ? prompts[item.role] : null });
    holder.append(inner);
    node.append(holder);
    if (withPrompts && item.role && !item.text?.some((p) => p.runs.some((run) => run.text))) node.classList.add('pp-empty');
  } else if (item.type === 'image') node.append(element('img', { src: item.src, alt: item.alt ?? '', draggable: 'false' }));
  else if (item.type === 'table') {
    const table = element('table', { class: 'pp-table' });
    const columns = Math.max(1, ...item.rows.map((row) => row.length));
    item.rows.forEach((row, r) => { const line = element('tr', {}); for (let c = 0; c < columns; c += 1) { const cell = element('td', { 'data-r': r, 'data-c': c }, String(row[c] ?? '')); cell.style.cssText = `font-size:${item.size ?? 18}pt;width:${100 / columns}%;height:${h / item.rows.length}px;` + (item.header && r === 0 ? `background:${item.headerFill ?? '#4472C4'};color:#fff;font-weight:700;` : `background:${r % 2 ? '#E9EDF4' : '#F7F8FB'};color:#000;`); line.append(cell); } table.append(line); });
    node.append(table);
  } else if (item.type === 'chart') { const holder = element('div', { class: 'pp-chart' }); const night = dark(slide?.background); holder.innerHTML = chartSvg(item.chart.type, item.chart, Math.round(w / 1.45), Math.round(h / 1.45), { background: 'transparent', text: night ? '#E6E6E6' : '#595959', line: night ? '#FFFFFF33' : '#D9D9D9', colors: deck?.theme?.accents }); node.append(holder); }
  else if (item.type === 'ink') vector([svgNode('polyline', { points: item.points.map(([x, y]) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`).join(' '), fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...stroke })]);
  return node;
}
export function paintSlide(deck, slide, options = {}) {
  const node = element('div', { class: 'pp-slide' });
  node.style.cssText = `width:${deck.size.w * dpi}px;height:${deck.size.h * dpi}px;background:${slide.background ?? '#FFFFFF'}`;
  for (const item of slide.elements) node.append(paintElement(item, { ...options, deck, slide }));
  return node;
}

// What is typed in a text box, back into runs.
function readText(holder, item) {
  const blocks = [...holder.children].filter((child) => child.matches('div, p, li'));
  const base = item.text?.[0] ?? {};
  const hexOf = (value) => { const parts = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(value); return parts && parts[4] !== '0' ? '#' + parts.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, '0')).join('').toUpperCase() : undefined; };
  const paragraphs = (blocks.length ? blocks : [holder]).map((block) => {
    const runs = [];
    const add = (text, parent) => {
      const style = getComputedStyle(parent);
      const run = { text, size: Math.round(((parseFloat(style.fontSize) * 72) / 96) * 10) / 10, color: hexOf(style.color) ?? '#000000', font: style.fontFamily.split(',')[0].replace(/["']/g, '').trim() };
      if (Number(style.fontWeight) >= 600) run.bold = true;
      if (style.fontStyle === 'italic') run.italic = true;
      for (let node = parent; node && node !== holder.parentElement; node = node.parentElement) {
        const line = getComputedStyle(node).textDecorationLine;
        if (line.includes('underline')) run.underline = true;
        if (line.includes('line-through')) run.strike = true;
        if (node.dataset?.link) run.link = node.dataset.link;
        if (node !== holder && !run.highlight) { const mark = hexOf(getComputedStyle(node).backgroundColor); if (mark) run.highlight = mark; }
        if (node === holder) break;
      }
      const last = runs.at(-1);
      const same = last && ['size', 'color', 'font', 'bold', 'italic', 'underline', 'strike', 'link', 'highlight'].every((key) => last[key] === run[key]);
      if (same) last.text += text; else runs.push(run);
    };
    const walk = (node) => { for (const child of node.childNodes) { if (child.nodeType === 3) { if (child.data) add(child.data.replace(/​/g, ''), child.parentElement); } else if (child.tagName === 'BR') { if (child.nextSibling || child.parentElement.nextElementSibling) add('\n', child.parentElement); } else if (!child.classList?.contains('pp-ghost')) walk(child); } };
    walk(block);
    const clean = runs.filter((run) => run.text);
    if (!clean.length) { const probe = block.querySelector('span') ?? block; const style = getComputedStyle(probe); clean.push({ text: '', size: Math.round(((parseFloat(style.fontSize) * 72) / 96) * 10) / 10, color: hexOf(style.color) ?? '#000000', font: style.fontFamily.split(',')[0].replace(/["']/g, '').trim() }); }
    const align = block.style?.textAlign || base.align;
    const spacing = parseFloat(block.style?.lineHeight) / 1.2;
    return { ...(align && { align }), ...(block.dataset?.bullet && { bullet: block.dataset.bullet }), ...(Number(block.dataset?.level) && { level: Number(block.dataset.level) }), ...(spacing && Math.abs(spacing - 1) > 0.01 && { spacing: Math.round(spacing * 100) / 100 }), runs: clean };
  });
  return paragraphs;
}

// ---------- the editor ----------
export function createSlideEditor(container, { docId, title, deck: initial } = {}) {
  container.classList.add('xl', 'pp');
  let deck = initial?.slides?.length ? clone(initial) : blankDeck();
  deck.theme = { ...defaultTheme(), ...(deck.theme ?? {}) };
  let at = 0;
  let chosen = new Set();
  let editing = null; // { id, holder }
  let zoom = 'fit';
  let tool = null; // { kind: 'shape', shape } | { kind: 'text' } | { kind: 'ink', color, width } | { kind: 'erase' }
  let viewing = false;
  let current = 'Home';
  let sorter = false;
  const undoStack = [], redoStack = [];
  const listeners = new Set(), refreshers = [], commands = [], cleanups = [];
  const listen = (target, type, handler, options) => { target.addEventListener(type, handler, options); cleanups.push(() => target.removeEventListener(type, handler, options)); };
  const slide = () => deck.slides[at];
  const items = () => slide().elements;
  const selected = () => items().filter((item) => chosen.has(item.id));
  const only = () => (chosen.size === 1 ? selected()[0] : null);
  const notify = () => { for (const listener of listeners) listener(); };

  // ----- history -----
  let mergeKey = null;
  function remember(key) {
    if (key && key === mergeKey) return;
    mergeKey = key ?? null;
    undoStack.push(JSON.stringify({ deck, at }));
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }
  function change(work, key) { if (viewing) return; if (editing) finishEditing(); remember(key); work(); draw(); notify(); }
  function travel(from, to) { if (editing) finishEditing(); const entry = from.pop(); if (!entry) return; to.push(JSON.stringify({ deck, at })); const state = JSON.parse(entry); deck = state.deck; at = clamp(state.at, 0, deck.slides.length - 1); chosen.clear(); mergeKey = null; draw(); notify(); }
  const undo = () => travel(undoStack, redoStack);
  const redo = () => travel(redoStack, undoStack);

  // ----- shell -----
  const top = element('div', { class: 'xl-top' });
  const ribbon = element('div', { class: 'xl-ribbon' });
  const main = element('div', { class: 'pp-main' });
  const thumbs = element('div', { class: 'pp-thumbs', role: 'listbox', 'aria-label': 'Slides', tabindex: '0' });
  const stage = element('div', { class: 'pp-stage', tabindex: '0' });
  const canvas = element('div', { class: 'pp-canvas' });
  const overlay = element('div', { class: 'pp-overlay' });
  const notes = element('textarea', { class: 'pp-notes', placeholder: 'Click to add notes', 'aria-label': 'Speaker notes', spellcheck: 'true' });
  const sorterView = element('div', { class: 'pp-sorter', hidden: true });
  const status = element('div', { class: 'xl-status' });
  stage.append(element('div', { class: 'pp-center' }, canvas));
  canvas.append(overlay);
  const right = element('div', { class: 'pp-right' }, stage, notes);
  const animationPane = element('aside', { class: 'pp-pane', hidden: true, 'aria-label': 'Animation pane' });
  main.append(thumbs, right, sorterView, animationPane);
  container.append(top, ribbon, main, status);

  // ----- drawing -----
  const scaleNow = () => { if (zoom !== 'fit') return zoom; const w = stage.clientWidth - 56, h = stage.clientHeight - 48; return clamp(Math.min(w / (deck.size.w * dpi), h / (deck.size.h * dpi)), 0.1, 4) || 0.5; };
  let scale = 1;
  let thumbTimer = null;
  function draw({ thumbsToo = true } = {}) {
    scale = scaleNow();
    const node = paintSlide(deck, slide(), { prompts: true });
    node.style.transform = `scale(${scale})`;
    canvas.style.width = deck.size.w * dpi * scale + 'px';
    canvas.style.height = deck.size.h * dpi * scale + 'px';
    canvas.querySelector('.pp-slide')?.remove();
    canvas.prepend(node);
    chosen = new Set([...chosen].filter((id) => items().some((item) => item.id === id)));
    if (slide().animations) { slide().animations = animationsOf(slide()); if (!slide().animations.length) delete slide().animations; }
    drawSelection();
    drawAnimations();
    if (document.activeElement !== notes) notes.value = slide().notes ?? '';
    if (thumbsToo) { clearTimeout(thumbTimer); thumbTimer = setTimeout(drawThumbs, 30); }
    refresh();
  }
  function thumbnail(index, width) {
    const entry = deck.slides[index];
    const ratio = width / (deck.size.w * dpi);
    const small = paintSlide(deck, entry);
    small.style.transform = `scale(${ratio})`;
    const frame = element('div', { class: 'pp-thumb-frame', style: `width:${width}px;height:${deck.size.h * dpi * ratio}px` }, small);
    const node = element('div', { class: 'pp-thumb' + (index === at ? ' on' : '') + (entry.hidden ? ' hidden-slide' : ''), role: 'option', draggable: 'true', 'aria-selected': String(index === at) }, element('span', { class: 'pp-thumb-n' }, String(index + 1), entry.transition && entry.transition !== 'none' ? element('i', { title: 'Transition' }, '★') : null), frame);
    node.addEventListener('click', () => { goTo(index); thumbs.focus(); });
    node.addEventListener('contextmenu', (event) => { event.preventDefault(); goTo(index); openMenu(node, slideMenu(), { point: { x: event.clientX, y: event.clientY } }); });
    node.addEventListener('dragstart', (event) => { event.dataTransfer.setData('text/relay-slide', String(index)); event.dataTransfer.effectAllowed = 'move'; });
    node.addEventListener('dragover', (event) => { event.preventDefault(); node.classList.add('drop'); });
    node.addEventListener('dragleave', () => node.classList.remove('drop'));
    node.addEventListener('drop', (event) => { event.preventDefault(); node.classList.remove('drop'); const from = Number(event.dataTransfer.getData('text/relay-slide')); if (Number.isInteger(from) && event.dataTransfer.types.includes('text/relay-slide')) moveSlide(from, index); });
    return node;
  }
  function drawThumbs() {
    const scroll = thumbs.scrollTop;
    thumbs.replaceChildren(...deck.slides.map((_, index) => thumbnail(index, 168)));
    thumbs.scrollTop = scroll;
    thumbs.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    if (sorter) { sorterView.replaceChildren(...deck.slides.map((_, index) => { const node = thumbnail(index, 240); node.addEventListener('dblclick', () => setSorter(false)); return node; })); }
  }
  const handles = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
  function drawSelection() {
    overlay.replaceChildren();
    for (const item of selected()) {
      const frame = element('div', { class: 'pp-frame' + (editing?.id === item.id ? ' editing' : '') + (item.locked ? ' locked' : '') });
      frame.style.cssText = `left:${item.x * dpi * scale}px;top:${item.y * dpi * scale}px;width:${item.w * dpi * scale}px;height:${item.h * dpi * scale}px;` + (item.rotation ? `transform:rotate(${item.rotation}deg);` : '');
      if (chosen.size === 1 && !viewing) {
        for (const [name, x, y] of handles) frame.append(element('span', { class: 'pp-handle', 'data-handle': name, style: `left:${x * 100}%;top:${y * 100}%;cursor:${name}-resize` }));
        frame.append(element('span', { class: 'pp-handle pp-rotate', 'data-handle': 'rotate' }));
      }
      overlay.append(frame);
    }
    if (current === 'Animations' || !animationPane.hidden) {
      const marks = new Map();
      let click = 0;
      for (const [index, entry] of animationsOf(slide()).entries()) { if (entry.start === 'click' || !index) click += entry.start === 'click' ? 1 : 0; marks.set(entry.el, [...(marks.get(entry.el) ?? []), { index, click }]); }
      for (const [id, list] of marks) { const item = items().find((other) => other.id === id); overlay.append(element('div', { class: 'pp-badges', style: `left:${item.x * dpi * scale}px;top:${item.y * dpi * scale}px` }, ...list.map(({ index, click: n }) => element('button', { type: 'button', class: index === chosenAnimation ? 'on' : '', title: effects[slide().animations[index].effect].label, onpointerdown: (event) => event.stopPropagation(), onclick: () => { chosenAnimation = index; select([id]); drawAnimations(); } }, String(n))))); }
    }
  }
  // ----- animations -----
  let chosenAnimation = null;
  const animationNow = () => { const list = slide().animations ?? []; const known = list[chosenAnimation]; return known && (!chosen.size || chosen.has(known.el)) ? known : list.find((entry) => chosen.has(entry.el)) ?? null; };
  function addAnimation(effect) {
    const targets = selected().filter((item) => !item.locked);
    if (!targets.length) return;
    change(() => { slide().animations ??= []; targets.forEach((item, index) => { slide().animations.push({ el: item.id, effect, start: index ? 'with' : 'click', dur: effect === 'spin' ? 1 : 0.5, delay: 0 }); }); chosenAnimation = slide().animations.length - 1; });
    previewAnimations([slide().animations[chosenAnimation]]);
  }
  // The text point by point, each on its own click.
  function byParagraph(item, entry = animationNow()) {
    const list = slide().animations;
    const first = list.findIndex((other) => other.el === item.id);
    const was = list.some((other) => other.el === item.id && Number.isInteger(other.para));
    const base = { el: item.id, effect: entry?.effect ?? 'appear', start: entry?.start ?? 'click', dur: entry?.dur ?? 0.5, delay: 0 };
    change(() => { const rest = list.filter((other) => other.el !== item.id); const made = was ? [base] : item.text.map((p, para) => ({ p, para })).filter(({ p }) => p.runs.some((run) => run.text)).map(({ para }) => ({ ...base, para })); rest.splice(Math.max(0, first), 0, ...made); slide().animations = rest; chosenAnimation = Math.max(0, first); });
  }
  function removeAnimations() { const here = animationNow(); change(() => { const list = slide().animations ?? []; slide().animations = chosen.size ? list.filter((entry) => !chosen.has(entry.el)) : list.filter((entry) => entry !== here); chosenAnimation = null; }); }
  function setAnimation(patch) { const entry = animationNow(); if (entry) change(() => { Object.assign(entry, patch); }, 'animation' + Object.keys(patch)); }
  function moveAnimation(index, step) { const list = slide().animations; const to = index + step; if (to < 0 || to >= list.length) return; change(() => { list.splice(to, 0, ...list.splice(index, 1)); chosenAnimation = to; }); }
  let previewing = null;
  function previewAnimations(list = animationsOf(slide())) {
    if (!list.length) return;
    previewing?.();
    const page = canvas.querySelector('.pp-slide');
    hideEntrances(page, list);
    const all = steps(list);
    let stop = null, timer = null, ended = false;
    const next = () => { const step = all.shift(); if (!step) { finish(); return; } stop = playStep(page, step, { far: deck.size.h * dpi }); timer = setTimeout(next, step.length * 1000 + 300); };
    const finish = () => { if (ended) return; ended = true; clearTimeout(timer); stop?.(); previewing = null; draw({ thumbsToo: false }); };
    previewing = finish;
    next();
  }
  function drawAnimations() {
    if (animationPane.hidden) return;
    const list = animationsOf(slide());
    const nameOf = (id, para) => { const item = items().find((other) => other.id === id); const text = (Number.isInteger(para) ? item.text?.slice(para, para + 1) : item.text)?.map((p) => p.runs.map((run) => run.text).join('')).join(' ').trim(); return text?.slice(0, 40) || { image: 'Picture', table: 'Table', chart: 'Chart', ink: 'Drawing', shape: 'Shape' }[item.type] || 'Text'; };
    animationPane.replaceChildren(element('div', { class: 'pp-pane-head' }, element('h3', {}, 'Animation Pane'), element('button', { type: 'button', class: 'xl-button', title: 'Close', onclick: () => toggleAnimationPane() }, glyph('dismiss', { size: 16 }))),
      element('button', { type: 'button', class: 'xl-outline', disabled: !list.length, onclick: () => previewAnimations() }, glyph('play', { size: 16, accent: red }), element('span', {}, 'Play all')),
      ...(list.length ? list.map((entry, index) => element('div', { class: 'pp-animation' + (entry === animationNow() ? ' on' : ''), onclick: (event) => { if (event.target.closest('button')) return; chosenAnimation = index; select([entry.el]); drawAnimations(); } }, glyph({ entr: 'star_add', emph: 'star_emphasis', exit: 'star_dismiss' }[effects[entry.effect].class], { size: 16, accent: { entr: green, emph: orange, exit: red }[effects[entry.effect].class] }),
        element('div', {}, element('strong', {}, nameOf(entry.el, entry.para)), element('span', {}, effects[entry.effect].label + ' · ' + { click: 'on click', with: 'with previous', after: 'after previous' }[entry.start])),
        element('button', { type: 'button', class: 'xl-button', title: 'Earlier', disabled: !index, onclick: () => moveAnimation(index, -1) }, glyph('chevron_up', { size: 14 })), element('button', { type: 'button', class: 'xl-button', title: 'Later', disabled: index === list.length - 1, onclick: () => moveAnimation(index, 1) }, glyph('chevron_down', { size: 14 })), element('button', { type: 'button', class: 'xl-button', title: 'Remove', onclick: () => change(() => { slide().animations.splice(index, 1); chosenAnimation = null; }) }, glyph('dismiss', { size: 14 })))) : [element('p', {}, 'Select something on the slide and choose an animation.')]));
  }
  function toggleAnimationPane() { animationPane.hidden = !animationPane.hidden; draw({ thumbsToo: false }); }
  function goTo(index) { if (editing) finishEditing(); at = clamp(index, 0, deck.slides.length - 1); chosen.clear(); mergeKey = null; draw(); }
  function select(ids) { if (editing && !(ids.length === 1 && ids[0] === editing.id)) finishEditing(); chosen = new Set(ids); drawSelection(); refresh(); }

  // ----- slides -----
  function addSlide(layout = slide().layout === 'title' ? 'content' : slide().layout ?? 'content') { change(() => { deck.slides.splice(at + 1, 0, newSlide(deck, layout)); at += 1; chosen.clear(); }); }
  function duplicateSlide() { change(() => { const copy = clone(slide()); copy.id = 's' + crypto.randomUUID().slice(0, 8); for (const item of copy.elements) { const old = item.id; item.id = uid(); for (const entry of copy.animations ?? []) if (entry.el === old) entry.el = item.id; } deck.slides.splice(at + 1, 0, copy); at += 1; chosen.clear(); }); }
  function deleteSlide(index = at) { change(() => { deck.slides.splice(index, 1); if (!deck.slides.length) deck.slides.push(newSlide(deck, 'title')); at = clamp(at, 0, deck.slides.length - 1); chosen.clear(); }); }
  function moveSlide(from, to) { if (from === to) return; change(() => { const [moved] = deck.slides.splice(from, 1); deck.slides.splice(to, 0, moved); at = to; chosen.clear(); }); }
  function applyLayout(layout) {
    change(() => {
      const fresh = layoutElements(deck, layout);
      const filled = (item) => item.text?.some((p) => p.runs.some((run) => run.text));
      const old = items().filter((item) => item.role);
      const rest = items().filter((item) => !item.role);
      const take = (roles) => { const index = old.findIndex((item) => roles.includes(item.role)); return index >= 0 ? old.splice(index, 1)[0] : null; };
      for (const item of fresh) { const previous = take(item.role === 'title' ? ['title'] : ['body', 'subtitle']); if (previous && filled(previous)) { const size = item.text[0].runs[0].size; item.text = previous.text.map((p) => ({ ...p, align: item.text[0].align, bullet: item.text[0].bullet, runs: p.runs.map((run) => ({ ...run, size })) })); } }
      slide().layout = layout;
      slide().elements = [...rest.filter((item) => item.locked), ...fresh, ...old.filter(filled), ...rest.filter((item) => !item.locked)];
    });
  }
  const slideMenu = () => [
    { label: 'New slide', icon: glyph('slide_add', { size: 16 }), hint: 'Ctrl+M', run: () => addSlide() }, { label: 'Duplicate slide', icon: glyph('copy', { size: 16 }), hint: 'Ctrl+D', run: duplicateSlide }, { label: 'Delete slide', icon: glyph('delete', { size: 16 }), hint: 'Del', run: () => deleteSlide() }, '-',
    { label: 'Move up', disabled: at === 0, run: () => moveSlide(at, at - 1) }, { label: 'Move down', disabled: at === deck.slides.length - 1, run: () => moveSlide(at, at + 1) }, '-',
    { label: slide().hidden ? 'Show slide' : 'Hide slide', run: () => change(() => { slide().hidden = !slide().hidden; }) }];

  // ----- elements -----
  function add(item) { change(() => { items().push(item); }); select([item.id]); return item; }
  const middle = (w, h) => ({ x: round((deck.size.w - w) / 2), y: round((deck.size.h - h) / 2), w, h, rotation: 0 });
  const makeShape = (shape, place) => ({ id: uid(), type: 'shape', shape, ...place, rotation: 0, fill: shape === 'line' ? undefined : deck.theme.accents[0], line: shape === 'line' ? { color: deck.theme.accents[0], width: 2 } : undefined, text: [], valign: 'middle' });
  function insertPicture(file, source) {
    const put = (src) => { const image = new Image(); image.onload = () => { const ratio = Math.min(1, (deck.size.w * 0.7 * dpi) / image.naturalWidth, (deck.size.h * 0.7 * dpi) / image.naturalHeight); add({ id: uid(), type: 'image', ...middle(round((image.naturalWidth * ratio) / dpi), round((image.naturalHeight * ratio) / dpi)), src, alt: file?.name ?? '' }); }; image.onerror = () => void inform('Picture', 'This picture could not be read.'); image.src = src; };
    if (source) { put(source); return; }
    const reader = new FileReader();
    reader.onload = () => put(reader.result);
    reader.readAsDataURL(file);
  }
  const choosePicture = () => { const input = element('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/bmp', onchange: () => { if (input.files[0]) insertPicture(input.files[0]); } }); input.click(); };
  async function insertTable(rows, columns) { add({ id: uid(), type: 'table', ...middle(Math.min(deck.size.w * 0.8, columns * 2), Math.min(deck.size.h * 0.7, rows * 0.5)), rows: Array.from({ length: rows }, () => Array(columns).fill('')), header: true, headerFill: deck.theme.accents[0], size: 18 }); }
  const chartText = (chart) => ['\t' + chart.series.map((entry) => entry.name).join('\t'), ...chart.labels.map((label, row) => [label, ...chart.series.map((entry) => entry.values[row] ?? '')].join('\t'))].join('\n');
  async function editChart(item) {
    const answer = await ask({ title: 'Chart', accent, fields: [{ name: 'type', label: 'Type', type: 'select', value: item.chart.type, options: chartTypes.filter(([type]) => type !== 'scatter') }, { name: 'title', label: 'Title', value: item.chart.title }, { name: 'data', label: 'Data: names in the first row, labels in the first column (separate with tabs, commas or semicolons)', type: 'area', value: chartText(item.chart) }] });
    if (!answer) return;
    const rows = answer.data.split(/\r?\n/).filter((row) => row.trim()).map((row) => row.split(row.includes('\t') ? '\t' : row.includes(';') ? ';' : ',').map((part) => part.trim()));
    if (rows.length < 2 || rows[0].length < 2) { await inform('Chart', 'Give at least one row and one column of numbers.'); return; }
    const toNumber = (value) => (value === undefined || value === '' ? null : Number.isFinite(Number(value.replace(',', '.'))) ? Number(value.replace(',', '.')) : null);
    change(() => { item.chart = { type: answer.type, title: answer.title.trim(), labels: rows.slice(1).map((row) => row[0]), series: rows[0].slice(1).map((name, c) => ({ name: name || 'Series ' + (c + 1), values: rows.slice(1).map((row) => toNumber(row[c + 1])) })) }; });
  }
  const insertChart = (type) => { const item = add({ id: uid(), type: 'chart', ...middle(Math.min(8, deck.size.w * 0.7), Math.min(4.8, deck.size.h * 0.65)), chart: { type, title: '', labels: ['Category 1', 'Category 2', 'Category 3', 'Category 4'], series: [{ name: 'Series 1', values: [4.3, 2.5, 3.5, 4.5] }, { name: 'Series 2', values: [2.4, 4.4, 1.8, 2.8] }] } }); void editChart(item); };
  function removeSelected() { const gone = selected().filter((item) => !item.locked); if (!gone.length) return; change(() => { slide().elements = items().filter((item) => !gone.includes(item)); chosen.clear(); }); }
  let clipboard = null;
  function copySelected() { if (!chosen.size) return; clipboard = clone(selected()); void navigator.clipboard.writeText('relay-slides:' + clipboard.length + '\n' + clipboard.map((item) => (item.text ?? []).map((p) => p.runs.map((run) => run.text).join('')).join('\n')).filter(Boolean).join('\n')).catch(() => {}); }
  function pasteItems(list, offset = 0.25) { const copies = clone(list).map((item) => ({ ...item, id: uid(), locked: undefined, x: round(item.x + offset), y: round(item.y + offset) })); change(() => { items().push(...copies); }); select(copies.map((item) => item.id)); }
  async function pasteAnything() {
    try {
      for (const entry of await navigator.clipboard.read()) { const type = entry.types.find((name) => name.startsWith('image/')); if (type) { const blob = await entry.getType(type); insertPicture(new File([blob], 'picture.png', { type })); return; } }
      const text = await navigator.clipboard.readText();
      if (text.startsWith('relay-slides:') && clipboard) { pasteItems(clipboard); return; }
      if (text.trim()) add(newText(deck, { ...middle(6, Math.max(0.6, text.split('\n').length * 0.4)), size: 18, text: text.replace(/\r/g, '').slice(0, 5000) }));
    } catch { if (clipboard) pasteItems(clipboard); }
  }
  const arrange = (way) => change(() => { const list = items(); const moving = selected(); const rest = list.filter((item) => !moving.includes(item)); const first = list.indexOf(moving[0]); slide().elements = way === 'front' ? [...rest, ...moving] : way === 'back' ? [...rest.filter((item) => item.locked), ...moving, ...rest.filter((item) => !item.locked)] : (() => { const target = clamp(way === 'forward' ? first + 1 : first - 1, 0, rest.length); return [...rest.slice(0, target), ...moving, ...rest.slice(target)]; })(); });
  function align(way) {
    const list = selected();
    const one = list.length === 1;
    const left = one ? 0 : Math.min(...list.map((item) => item.x)), rightEdge = one ? deck.size.w : Math.max(...list.map((item) => item.x + item.w)), topEdge = one ? 0 : Math.min(...list.map((item) => item.y)), bottom = one ? deck.size.h : Math.max(...list.map((item) => item.y + item.h));
    change(() => {
      if (way === 'across' || way === 'down') {
        if (list.length < 3) return;
        const [pos, size] = way === 'across' ? ['x', 'w'] : ['y', 'h'];
        const sorted = list.toSorted((a, b) => a[pos] - b[pos]);
        const gap = (sorted.at(-1)[pos] + sorted.at(-1)[size] - sorted[0][pos] - sorted.reduce((sum, item) => sum + item[size], 0)) / (sorted.length - 1);
        let place = sorted[0][pos];
        for (const item of sorted) { item[pos] = round(place); place += item[size] + gap; }
        return;
      }
      for (const item of list) { if (way === 'left') item.x = left; else if (way === 'center') item.x = round((left + rightEdge - item.w) / 2); else if (way === 'right') item.x = round(rightEdge - item.w); else if (way === 'top') item.y = topEdge; else if (way === 'middle') item.y = round((topEdge + bottom - item.h) / 2); else item.y = round(bottom - item.h); }
    });
  }

  // ----- text -----
  const textual = (item) => item && (item.type === 'text' || (item.type === 'shape' && item.shape !== 'line'));
  function startEditing(item, { all = false } = {}) {
    if (viewing || item.locked || !textual(item)) return;
    if (editing) finishEditing();
    chosen = new Set([item.id]);
    if (!item.text?.length) item.text = [{ align: 'center', runs: [{ text: '', size: 18, color: item.fill && !dark(item.fill) ? '#000000' : item.fill ? '#FFFFFF' : deck.theme.text, font: deck.theme.body }] }];
    const holder = canvas.querySelector(`.pp-el[data-id="${item.id}"] .pp-text-inner`);
    paintText(holder, item, { typing: true });
    holder.contentEditable = 'true';
    holder.spellcheck = true;
    holder.closest('.pp-el').classList.add('editing');
    holder.closest('.pp-el').classList.remove('pp-empty');
    editing = { id: item.id, holder, before: JSON.stringify({ deck, at }) };
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand('defaultParagraphSeparator', false, 'div');
    holder.focus();
    const range = document.createRange();
    range.selectNodeContents(holder);
    if (!all) range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    drawSelection();
    refresh();
  }
  function finishEditing() {
    if (!editing) return;
    const { id, holder, before } = editing;
    const item = items().find((entry) => entry.id === id);
    const text = item ? readText(holder, item) : null;
    editing = null;
    holder.contentEditable = 'false';
    if (item && text && JSON.stringify(text) !== JSON.stringify(item.text)) {
      undoStack.push(before); redoStack.length = 0; mergeKey = null;
      item.text = text;
      if (item.type === 'text' && !item.role && !text.some((p) => p.runs.some((run) => run.text))) slide().elements = items().filter((entry) => entry !== item);
      notify();
    }
    draw();
  }
  // A format of the letters: the selected letters while typing, else the whole text of what is selected.
  function formatRuns(patch, native) {
    if (viewing) return;
    if (editing) {
      editing.holder.focus();
      if (native) native();
      else {
        document.execCommand('fontSize', false, '7');
        for (const node of editing.holder.querySelectorAll('[style*="xxx-large"], font[size="7"]')) { node.removeAttribute('size'); node.style.fontSize = patch.size + 'pt'; for (const inner of node.querySelectorAll('span')) inner.style.fontSize = patch.size + 'pt'; }
      }
      refresh();
      return;
    }
    const targets = selected().filter((item) => textual(item) && !item.locked);
    const tables = selected().filter((item) => item.type === 'table');
    if (!targets.length && !tables.length) return;
    change(() => { for (const item of targets) { if (!item.text?.length) item.text = [{ align: 'center', runs: [{ text: '', size: 18, color: '#FFFFFF', font: deck.theme.body }] }]; for (const paragraph of item.text) for (const run of paragraph.runs) Object.assign(run, patch); } if (patch.size) for (const item of tables) item.size = patch.size; });
  }
  const toggleRun = (key, commandName) => formatRuns({ [key]: !runNow()[key] }, () => document.execCommand(commandName));
  function formatParagraphs(patch) {
    if (viewing) return;
    if (editing) {
      const selection = getSelection();
      const blocks = [...editing.holder.children].filter((block) => selection.rangeCount && selection.getRangeAt(0).intersectsNode(block));
      for (const block of blocks.length ? blocks : editing.holder.children) {
        if ('align' in patch) block.style.textAlign = patch.align;
        if ('spacing' in patch) block.style.lineHeight = String(patch.spacing * 1.2);
        if ('bullet' in patch) { if (patch.bullet) { block.dataset.bullet = patch.bullet; block.dataset.mark = patch.bullet === 'number' ? '1.' : '•'; const size = parseFloat(getComputedStyle(block).fontSize) * 0.72; block.style.setProperty('--indent', size + 'pt'); block.style.paddingLeft = size + 'pt'; } else { delete block.dataset.bullet; delete block.dataset.mark; block.style.paddingLeft = ''; } }
        if ('level' in patch) block.dataset.level = String(clamp(Number(block.dataset.level ?? 0) + patch.level, 0, 4));
      }
      const item = only();
      const text = readText(editing.holder, item);
      const { before } = editing;
      editing = null;
      undoStack.push(before); redoStack.length = 0;
      item.text = text;
      draw(); notify();
      startEditing(item);
      return;
    }
    const targets = selected().filter((item) => textual(item) && !item.locked);
    if (!targets.length) return;
    change(() => { for (const item of targets) for (const paragraph of item.text ?? []) { for (const [key, value] of Object.entries(patch)) { if (key === 'level') paragraph.level = clamp((paragraph.level ?? 0) + value, 0, 4); else if (value === undefined || value === null) delete paragraph[key]; else paragraph[key] = value; } } });
  }
  function runNow() {
    if (editing) {
      const node = getSelection().anchorNode;
      const parent = node && editing.holder.contains(node) ? (node.nodeType === 3 ? node.parentElement : node) : editing.holder;
      const style = getComputedStyle(parent);
      return { size: Math.round(((parseFloat(style.fontSize) * 72) / 96) * 10) / 10, font: style.fontFamily.split(',')[0].replace(/["']/g, ''), bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic', underline: document.queryCommandState('underline'), strike: document.queryCommandState('strikeThrough') };
    }
    const item = only();
    return item?.text?.[0]?.runs?.[0] ?? (item?.type === 'table' ? { size: item.size, font: deck.theme.body } : {});
  }
  const paragraphNow = () => only()?.text?.[0] ?? {};

  // ----- pointer: choose, move, size, turn, draw -----
  const pointIn = (event) => { const box = canvas.getBoundingClientRect(); return { x: (event.clientX - box.left) / (dpi * scale), y: (event.clientY - box.top) / (dpi * scale) }; };
  const hit = (event) => { const node = document.elementsFromPoint(event.clientX, event.clientY).map((entry) => entry.closest?.('.pp-canvas .pp-el')).find(Boolean); const item = node && items().find((entry) => entry.id === node.dataset.id); return item && !item.locked ? item : null; };
  const guides = element('div', { class: 'pp-guides' });
  function snap(box, skip) {
    const lines = { x: [0, deck.size.w / 2, deck.size.w], y: [0, deck.size.h / 2, deck.size.h] };
    for (const item of items()) if (!skip.has(item.id) && !item.locked) { lines.x.push(item.x, item.x + item.w / 2, item.x + item.w); lines.y.push(item.y, item.y + item.h / 2, item.y + item.h); }
    const near = 6 / (dpi * scale);
    guides.replaceChildren();
    for (const [axis, size] of [['x', 'w'], ['y', 'h']]) {
      let best = null;
      for (const part of [0, 0.5, 1]) for (const line of lines[axis]) { const off = line - (box[axis] + box[size] * part); if (Math.abs(off) < near && (!best || Math.abs(off) < Math.abs(best.off))) best = { off, line }; }
      if (best) { box[axis] += best.off; guides.append(element('div', { class: 'pp-guide ' + axis, style: (axis === 'x' ? 'left:' : 'top:') + best.line * dpi * scale + 'px' })); }
    }
    return box;
  }
  function liveFrame(item) {
    const node = canvas.querySelector(`.pp-el[data-id="${item.id}"]`);
    const fresh = paintElement(item, { prompts: true, deck, slide: slide() });
    node?.replaceWith(fresh);
    drawSelection();
    overlay.append(guides);
  }
  function drag(event, onMove, onEnd) {
    const id = event.pointerId;
    const move = (next) => { if (next.pointerId === id) onMove(next); };
    const up = (next) => { if (next.pointerId !== id) return; removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); guides.replaceChildren(); guides.remove(); onEnd?.(next); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  listen(canvas, 'pointerdown', (event) => {
    if (event.button !== 0 || viewing) return;
    const handle = event.target.dataset?.handle;
    const start = pointIn(event);
    if (handle) { event.preventDefault(); if (editing) finishEditing(); handle === 'rotate' ? turn(only()) : resize(only(), handle, start, event); return; }
    if (tool?.kind === 'ink') { event.preventDefault(); ink(event, start); return; }
    if (tool?.kind === 'erase') { event.preventDefault(); erase(event); return; }
    if (tool) { event.preventDefault(); place(event, start); return; }
    if (editing && event.target.closest('.pp-el.editing')) return;
    const item = hit(event);
    if (editing) finishEditing();
    stage.focus({ preventScroll: true });
    if (!item) { event.preventDefault(); marquee(event, start); return; }
    event.preventDefault();
    if (event.shiftKey || event.ctrlKey) { const next = new Set(chosen); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); select([...next]); return; }
    const already = chosen.has(item.id);
    if (!already) select([item.id]);
    const moving = selected();
    const before = moving.map((entry) => ({ x: entry.x, y: entry.y }));
    const state = JSON.stringify({ deck, at });
    let moved = false;
    drag(event, (next) => {
      const now = pointIn(next);
      let dx = now.x - start.x, dy = now.y - start.y;
      if (!moved && Math.hypot(dx, dy) * dpi * scale < 4) return;
      moved = true;
      if (next.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const bounds = { x: Math.min(...before.map((b) => b.x)) + dx, y: Math.min(...before.map((b) => b.y)) + dy, w: Math.max(...before.map((b, i) => b.x + moving[i].w)) - Math.min(...before.map((b) => b.x)), h: Math.max(...before.map((b, i) => b.y + moving[i].h)) - Math.min(...before.map((b) => b.y)) };
      const raw = { ...bounds };
      if (!next.altKey) snap(bounds, chosen);
      moving.forEach((entry, i) => { entry.x = round(before[i].x + dx + bounds.x - raw.x); entry.y = round(before[i].y + dy + bounds.y - raw.y); liveFrame(entry); });
    }, (end) => {
      if (moved) { undoStack.push(state); redoStack.length = 0; mergeKey = null; draw(); notify(); }
      else if (already && chosen.size === 1 && textual(item)) startEditing(item);
      else if (item.role && textual(item) && !item.text?.some((p) => p.runs.some((run) => run.text))) startEditing(item);
      else if (end.detail === 2) openItem(item);
    });
  });
  function openItem(item) { if (item.type === 'chart') void editChart(item); else if (textual(item)) startEditing(item); }
  listen(canvas, 'dblclick', (event) => { if (viewing) return; const cell = event.target.closest?.('.pp-table td'); const item = hit(event); if (cell && item?.type === 'table') { editCell(item, Number(cell.dataset.r), Number(cell.dataset.c)); return; } if (item && !editing) openItem(item); });
  function editCell(item, r, c) {
    const cell = canvas.querySelector(`.pp-el[data-id="${item.id}"] td[data-r="${r}"][data-c="${c}"]`);
    if (!cell) return;
    cell.contentEditable = 'plaintext-only';
    cell.classList.add('editing');
    cell.focus();
    getSelection().selectAllChildren(cell);
    cell.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') cell.blur();
      if (event.key === 'Tab') { event.preventDefault(); const columns = Math.max(...item.rows.map((row) => row.length)); const next = (r * columns + c + (event.shiftKey ? -1 : 1)); cell.blur(); if (next === item.rows.length * columns) change(() => { item.rows.push(Array(columns).fill('')); item.h = round((item.h / (item.rows.length - 1)) * item.rows.length); }); if (next >= 0) setTimeout(() => editCell(item, Math.floor(next / columns), next % columns)); }
    });
    cell.addEventListener('blur', () => { const value = cell.innerText.replace(/\n$/, ''); if (value !== String(item.rows[r]?.[c] ?? '')) change(() => { item.rows[r][c] = value; }); else cell.contentEditable = 'false'; }, { once: true });
  }
  function marquee(event, start) {
    const box = element('div', { class: 'pp-marquee' });
    if (!event.shiftKey) select([]);
    overlay.append(box);
    let area = null;
    drag(event, (next) => { const now = pointIn(next); area = { x: Math.min(start.x, now.x), y: Math.min(start.y, now.y), w: Math.abs(now.x - start.x), h: Math.abs(now.y - start.y) }; box.style.cssText = `left:${area.x * dpi * scale}px;top:${area.y * dpi * scale}px;width:${area.w * dpi * scale}px;height:${area.h * dpi * scale}px`; },
      () => { box.remove(); if (area && area.w + area.h > 0.05) select(items().filter((item) => !item.locked && item.x >= area.x && item.y >= area.y && item.x + item.w <= area.x + area.w && item.y + item.h <= area.y + area.h).map((item) => item.id)); });
  }
  function resize(item, handle, start, event) {
    const before = { x: item.x, y: item.y, w: item.w, h: item.h };
    const state = JSON.stringify({ deck, at });
    const angle = ((item.rotation ?? 0) * Math.PI) / 180;
    drag(event, (next) => {
      const now = pointIn(next);
      const gx = now.x - start.x, gy = now.y - start.y;
      const dx = gx * Math.cos(angle) + gy * Math.sin(angle), dy = -gx * Math.sin(angle) + gy * Math.cos(angle);
      let w = before.w + (handle.includes('e') ? dx : handle.includes('w') ? -dx : 0);
      let h = before.h + (handle.includes('s') ? dy : handle.includes('n') ? -dy : 0);
      w = Math.max(item.shape === 'line' ? 0 : 0.1, w); h = Math.max(item.shape === 'line' ? 0 : 0.1, h);
      if (handle.length === 2 && (next.shiftKey || item.type === 'image') && before.w && before.h) { const ratio = Math.max(w / before.w, h / before.h); w = before.w * ratio; h = before.h * ratio; }
      // the opposite side stays where it is, also when turned
      const ox = handle.includes('w') ? -(w - before.w) / 2 : handle.includes('e') ? (w - before.w) / 2 : 0;
      const oy = handle.includes('n') ? -(h - before.h) / 2 : handle.includes('s') ? (h - before.h) / 2 : 0;
      const cx = before.x + before.w / 2 + ox * Math.cos(angle) - oy * Math.sin(angle), cy = before.y + before.h / 2 + ox * Math.sin(angle) + oy * Math.cos(angle);
      Object.assign(item, { w: round(w), h: round(h), x: round(cx - w / 2), y: round(cy - h / 2) });
      liveFrame(item);
    }, () => { if (JSON.stringify({ x: item.x, y: item.y, w: item.w, h: item.h }) !== JSON.stringify(before)) { undoStack.push(state); redoStack.length = 0; mergeKey = null; notify(); } draw(); });
  }
  function turn(item) {
    const state = JSON.stringify({ deck, at });
    const before = item.rotation;
    drag(lastPointer, (next) => { const now = pointIn(next); let angle = (Math.atan2(now.y - item.y - item.h / 2, now.x - item.x - item.w / 2) * 180) / Math.PI + 90; if (next.shiftKey) angle = Math.round(angle / 15) * 15; else if (Math.abs((((angle % 90) + 90) % 90)) < 3) angle = Math.round(angle / 90) * 90; item.rotation = ((Math.round(angle) % 360) + 360) % 360; liveFrame(item); },
      () => { if (item.rotation !== before) { undoStack.push(state); redoStack.length = 0; mergeKey = null; notify(); } draw(); });
  }
  let lastPointer = { pointerId: 1 };
  listen(canvas, 'pointerdown', (event) => { lastPointer = event; }, true);
  function place(event, start) {
    const kind = tool;
    const box = element('div', { class: 'pp-marquee' });
    overlay.append(box);
    let end = start;
    drag(event, (next) => { end = pointIn(next); box.style.cssText = `left:${Math.min(start.x, end.x) * dpi * scale}px;top:${Math.min(start.y, end.y) * dpi * scale}px;width:${Math.abs(end.x - start.x) * dpi * scale}px;height:${Math.abs(end.y - start.y) * dpi * scale}px`; }, () => {
      box.remove(); setTool(null);
      const dragged = Math.hypot(end.x - start.x, end.y - start.y) > 0.15;
      const area = dragged ? { x: round(Math.min(start.x, end.x)), y: round(Math.min(start.y, end.y)), w: round(Math.abs(end.x - start.x)), h: round(Math.abs(end.y - start.y)) } : { x: round(start.x), y: round(start.y), w: kind.kind === 'text' ? 3 : 2, h: kind.kind === 'text' ? 0.5 : kind.shape === 'line' ? 0 : 1.5 };
      if (kind.kind === 'text') { const item = add(newText(deck, { ...area, h: Math.max(0.5, area.h), size: 18 })); startEditing(item); } else { const item = makeShape(kind.shape, area); if (kind.shape === 'line' && dragged) item.flip = (end.x - start.x) * (end.y - start.y) < 0; add(item); }
    });
  }
  function ink(event, start) {
    const points = [start];
    const svg = svgNode('svg', { class: 'pp-ink-live', width: '100%', height: '100%' });
    const line = svgNode('polyline', { fill: 'none', stroke: tool.color, 'stroke-width': (tool.width * dpi * scale) / 72, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: tool.marker ? 0.5 : 1 });
    svg.append(line); overlay.append(svg);
    const pen = tool;
    drag(event, (next) => { const now = pointIn(next); const last = points.at(-1); if (Math.hypot(now.x - last.x, now.y - last.y) < 0.02) return; points.push(now); line.setAttribute('points', points.map((p) => `${p.x * dpi * scale},${p.y * dpi * scale}`).join(' ')); }, () => {
      svg.remove();
      if (points.length < 2) return;
      const x = Math.min(...points.map((p) => p.x)), y = Math.min(...points.map((p) => p.y)), w = Math.max(0.02, Math.max(...points.map((p) => p.x)) - x), h = Math.max(0.02, Math.max(...points.map((p) => p.y)) - y);
      change(() => { items().push({ id: uid(), type: 'ink', x: round(x), y: round(y), w: round(w), h: round(h), rotation: 0, points: points.map((p) => [Math.round(((p.x - x) / w) * 1e4) / 1e4, Math.round(((p.y - y) / h) * 1e4) / 1e4]), line: { color: pen.color, width: pen.width }, ...(pen.marker && { opacity: 0.5 }) }); }, undefined);
    });
  }
  function erase(event) { const wipe = (next) => { const node = document.elementsFromPoint(next.clientX, next.clientY).map((entry) => entry.closest?.('.pp-canvas .pp-ink')).find(Boolean); if (node) change(() => { slide().elements = items().filter((item) => item.id !== node.dataset.id); }, 'erase'); }; wipe(event); drag(event, wipe, () => { mergeKey = null; }); }
  function setTool(next) { if (editing) finishEditing(); tool = next; canvas.dataset.tool = next?.kind ?? ''; refresh(); }
  listen(canvas, 'contextmenu', (event) => {
    event.preventDefault();
    if (viewing) return;
    const item = hit(event);
    if (item && !chosen.has(item.id)) select([item.id]);
    openMenu(canvas, item ? [{ label: 'Cut', icon: glyph('cut', { size: 16 }), hint: 'Ctrl+X', run: () => { copySelected(); removeSelected(); } }, { label: 'Copy', icon: glyph('copy', { size: 16 }), hint: 'Ctrl+C', run: copySelected }, { label: 'Paste', icon: glyph('clipboard_paste', { size: 16 }), hint: 'Ctrl+V', run: pasteAnything }, '-', ...(item.type === 'chart' ? [{ label: 'Edit chart data…', run: () => editChart(item) }] : []), ...(item.type === 'table' ? tableItems(item) : []), ...(textual(item) ? [{ label: 'Edit text', run: () => startEditing(item) }] : []), ...(item.type === 'image' ? [{ label: 'Alt text…', run: () => altText(item) }] : []),
      { label: 'Bring to front', run: () => arrange('front') }, { label: 'Send to back', run: () => arrange('back') }, '-', { label: 'Delete', icon: glyph('delete', { size: 16 }), hint: 'Del', run: removeSelected }]
      : [{ label: 'Paste', icon: glyph('clipboard_paste', { size: 16 }), run: pasteAnything }, { label: 'Select all', hint: 'Ctrl+A', run: () => select(items().filter((entry) => !entry.locked).map((entry) => entry.id)) }, '-', ...slideMenu()], { point: { x: event.clientX, y: event.clientY } });
  });
  const tableItems = (item) => { const columns = Math.max(1, ...item.rows.map((row) => row.length)); return [{ label: 'Add row', run: () => change(() => { item.h = round((item.h / item.rows.length) * (item.rows.length + 1)); item.rows.push(Array(columns).fill('')); }) }, { label: 'Add column', run: () => change(() => { item.rows = item.rows.map((row) => [...row, '']); }) }, { label: 'Delete last row', disabled: item.rows.length < 2, run: () => change(() => { item.rows.pop(); }) }, { label: 'Delete last column', disabled: columns < 2, run: () => change(() => { item.rows = item.rows.map((row) => row.slice(0, columns - 1)); }) }, { label: 'Header row', active: item.header, run: () => change(() => { item.header = !item.header; }) }, '-']; };
  async function altText(item) { const answer = await ask({ title: 'Alt text', accent, fields: [{ name: 'v', label: 'Describe the picture', value: item.alt ?? '' }] }); if (answer) change(() => { item.alt = answer.v; }); }

  // ----- keyboard -----
  const inDialog = () => Boolean(document.querySelector('dialog[open]'));
  function keys(event) {
    if (inDialog() || show) return;
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey && !event.altKey;
    // Word-style shortcuts that work while typing in a box and with a box selected.
    const alignKeys = { l: 'left', e: 'center', r: 'right', j: 'justify' };
    const sizeStep = (up) => { const now = runNow().size ?? 18; return up ? sizes.find((size) => size > now) ?? 96 : sizes.findLast((size) => size < now) ?? 6; };
    const common = () => {
      if (ctrl && !event.shiftKey && alignKeys[key] && (editing || chosen.size)) { event.preventDefault(); formatParagraphs({ align: alignKeys[key] }); return true; }
      if (ctrl && (event.key === '>' || (event.shiftKey && event.key === '.') || (!event.shiftKey && event.key === ']')) && (editing || chosen.size)) { event.preventDefault(); formatRuns({ size: sizeStep(true) }); return true; }
      if (ctrl && (event.key === '<' || (event.shiftKey && event.key === ',') || (!event.shiftKey && event.key === '[')) && (editing || chosen.size)) { event.preventDefault(); formatRuns({ size: sizeStep(false) }); return true; }
      if (ctrl && !event.shiftKey && key === 'k' && (editing || chosen.size)) { event.preventDefault(); void setLink(); return true; }
      if (ctrl && event.shiftKey && key === 'l' && (editing || chosen.size)) { event.preventDefault(); formatParagraphs({ bullet: 'bullet' }); return true; }
      return false;
    };
    if (editing) {
      if (common()) return;
      if (event.key === 'Escape') { event.preventDefault(); const id = editing.id; finishEditing(); select([id]); stage.focus(); }
      else if (event.key === 'Tab') { event.preventDefault(); formatParagraphs({ level: event.shiftKey ? -1 : 1 }); }
      else if (ctrl && key === 'm') { event.preventDefault(); addSlide(); }
      return;
    }
    if (common()) return;
    const step = event.ctrlKey ? 0.01 : 0.1;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    const onThumbs = thumbs.contains(document.activeElement);
    const handled = () => event.preventDefault();
    if (event.key === 'F5') { handled(); startShow(event.shiftKey ? at : 0); }
    else if (ctrl && key === 'z') { handled(); if (event.shiftKey) redo(); else undo(); }
    else if (ctrl && key === 'y') { handled(); redo(); }
    else if (ctrl && key === 'm') { handled(); addSlide(); }
    else if (ctrl && key === 'a') { handled(); select(items().filter((item) => !item.locked).map((item) => item.id)); }
    else if (ctrl && key === 'd') { handled(); if (chosen.size && !onThumbs) pasteItems(selected()); else duplicateSlide(); }
    else if (ctrl && key === 'c' && chosen.size) { handled(); copySelected(); }
    else if (ctrl && key === 'x' && chosen.size) { handled(); copySelected(); removeSelected(); }
    else if (ctrl && key === 'v') { handled(); void pasteAnything(); }
    else if (ctrl && ['b', 'i', 'u'].includes(key) && chosen.size) { handled(); toggleRun({ b: 'bold', i: 'italic', u: 'underline' }[key]); }
    else if (ctrl && key === 'f') { handled(); void findReplace(); }
    else if (ctrl && key === 'h') { handled(); void findReplace(); }
    else if (ctrl && (event.key === ']' || event.key === '}') && chosen.size && !onThumbs) { handled(); arrange(event.shiftKey ? 'front' : 'forward'); }
    else if (ctrl && (event.key === '[' || event.key === '{') && chosen.size && !onThumbs) { handled(); arrange(event.shiftKey ? 'back' : 'backward'); }
    else if (ctrl && event.shiftKey && event.key === 'ArrowUp' && onThumbs) { handled(); moveSlide(at, Math.max(0, at - 1)); }
    else if (ctrl && event.shiftKey && event.key === 'ArrowDown' && onThumbs) { handled(); moveSlide(at, Math.min(deck.slides.length - 1, at + 1)); }
    else if (event.key === 'Home' && (onThumbs || !chosen.size)) { handled(); goTo(0); }
    else if (event.key === 'End' && (onThumbs || !chosen.size)) { handled(); goTo(deck.slides.length - 1); }
    else if ((event.key === 'Delete' || event.key === 'Backspace')) { handled(); if (chosen.size && !onThumbs) removeSelected(); else if (onThumbs) deleteSlide(); }
    else if (arrows && chosen.size && !onThumbs) { handled(); change(() => { for (const item of selected()) if (!item.locked) { item.x = round(item.x + arrows[0]); item.y = round(item.y + arrows[1]); } }, 'nudge'); }
    else if (['ArrowDown', 'PageDown', 'ArrowRight'].includes(event.key)) { handled(); goTo(at + 1); }
    else if (['ArrowUp', 'PageUp', 'ArrowLeft'].includes(event.key)) { handled(); goTo(at - 1); }
    else if (event.key === 'Escape') { if (tool) setTool(null); else select([]); }
    else if (event.key === 'Enter' && only()) { handled(); openItem(only()); }
    else if (event.key === 'Tab' && !onThumbs && items().length) { handled(); const free = items().filter((item) => !item.locked); const index = free.findIndex((item) => chosen.has(item.id)); if (free.length) select([free[(index + (event.shiftKey ? -1 : 1) + free.length) % free.length].id]); }
    else if (event.key.length === 1 && !event.ctrlKey && !event.altKey && only() && textual(only()) && !onThumbs) startEditing(only(), { all: true });
  }
  listen(stage, 'keydown', keys);
  listen(thumbs, 'keydown', keys);
  listen(stage, 'wheel', (event) => { if (!event.ctrlKey) return; event.preventDefault(); zoom = clamp(Math.round((scale + (event.deltaY < 0 ? 0.1 : -0.1)) * 10) / 10, 0.2, 4); draw({ thumbsToo: false }); }, { passive: false });
  listen(stage, 'dragover', (event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
  listen(stage, 'drop', (event) => { const file = [...event.dataTransfer.files].find((entry) => entry.type.startsWith('image/')); if (file) { event.preventDefault(); event.stopPropagation(); insertPicture(file); } });
  listen(notes, 'keydown', (event) => event.stopPropagation());
  listen(notes, 'input', () => { remember('notes' + at); slide().notes = notes.value; notify(); });
  listen(document, 'selectionchange', () => { if (editing) refresh(); });

  // ----- slide show -----
  let show = null;
  function startShow(from) {
    if (editing) finishEditing();
    const order = deck.slides.map((_, index) => index).filter((index) => !deck.slides[index].hidden || index === from);
    let position = Math.max(0, order.indexOf(from));
    const screen = element('div', { class: 'pp-show', tabindex: '0' });
    let pending = [], played = 0, finishStep = null;
    const playNext = () => { const step = pending.shift(); if (!step) return false; finishStep?.(); played += 1; finishStep = playStep(screen.querySelector('.pp-show-page:last-child'), step, { far: deck.size.h * dpi }); return true; };
    const paint = (animate) => {
      pending = []; played = 0; finishStep?.(); finishStep = null;
      const entry = deck.slides[order[position]];
      screen.querySelectorAll('.pp-show-old').forEach((node) => node.remove());
      const previous = screen.querySelector('.pp-show-page');
      const page = element('div', { class: 'pp-show-page' });
      if (!entry) page.append(element('p', { class: 'pp-show-end' }, 'End of slide show, click to exit.'));
      else { const node = paintSlide(deck, entry); pending = steps(animationsOf(entry)); hideEntrances(node, animationsOf(entry)); const fit = Math.min(innerWidth / (deck.size.w * dpi), innerHeight / (deck.size.h * dpi)); node.style.transform = `translate(-50%, -50%) scale(${fit})`; page.append(node); }
      screen.append(page);
      if (pending[0]?.auto) setTimeout(() => { if (page.isConnected && !played) playNext(); }, animate && entry?.transition ? 700 : 100);
      if (previous) {
        previous.classList.add('pp-show-old');
        const effect = animate && entry?.transition && !matchMedia('(prefers-reduced-motion: reduce)').matches ? entry.transition : 'none';
        const frames = { fade: [{ opacity: 0 }, { opacity: 1 }], push: [{ transform: 'translateX(100%)' }, { transform: 'none' }], cover: [{ transform: 'translateX(100%)' }, { transform: 'none' }], wipe: [{ clipPath: 'inset(0 0 0 100%)' }, { clipPath: 'inset(0)' }], split: [{ clipPath: 'inset(0 50%)' }, { clipPath: 'inset(0)' }] }[effect];
        if (!frames) previous.remove();
        else { if (effect === 'push') previous.animate([{ transform: 'none' }, { transform: 'translateX(-100%)' }], { duration: 600, easing: 'ease-in-out' }); page.animate(frames, { duration: effect === 'fade' ? 700 : 600, easing: 'ease-in-out' }).onfinish = () => previous.remove(); }
      }
    };
    const step = (direction) => { if (direction > 0 && playNext()) return; if (direction < 0 && played) { paint(false); return; } const next = position + direction; if (next < 0) return; if (next > order.length) { stop(); return; } position = next; paint(direction > 0); };
    const stop = () => { if (!show) return; const last = order[Math.min(position, order.length - 1)]; show = null; document.removeEventListener('fullscreenchange', left); screen.remove(); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); goTo(last ?? at); stage.focus(); };
    const left = () => { if (!document.fullscreenElement) stop(); };
    let typed = '';
    screen.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); stop(); return; }
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'n'].includes(event.key) || (event.key === 'Enter' && !typed)) { event.preventDefault(); step(1); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(event.key)) { event.preventDefault(); step(-1); }
      else if (event.key === 'Home') { position = 0; paint(false); } else if (event.key === 'End') { position = order.length - 1; paint(false); }
      else if (event.key === 'b' || event.key === '.') screen.classList.toggle('black');
      else if (/^\d$/.test(event.key)) typed += event.key;
      if (event.key === 'Enter' && typed) { const wanted = order.indexOf(Number(typed) - 1); typed = ''; if (wanted >= 0) { position = wanted; paint(false); } }
    });
    screen.addEventListener('click', (event) => { const link = event.target.closest('[data-link]')?.dataset.link; if (link) { window.relayTabs?.openBrowser?.(link); return; } step(1); });
    screen.addEventListener('contextmenu', (event) => { event.preventDefault(); step(-1); });
    show = { screen, stop, step, position: () => position, pending: () => pending.length };
    document.body.append(screen);
    paint(false);
    screen.focus();
    screen.requestFullscreen?.().then(() => { document.addEventListener('fullscreenchange', left); paint(false); screen.focus(); }).catch(() => {});
  }

  // ----- ribbon pieces -----
  const press = (event) => event.preventDefault();
  const guard = (work) => async () => { try { await work(); } catch (error) { console.error(error); await inform('That did not work', String(error?.message ?? error)); } };
  const sep = () => element('span', { class: 'xl-sep' });
  function button(icon, name, run, { label, pressed, needs } = {}) {
    const node = element('button', { type: 'button', class: 'xl-button', title: name, 'aria-label': name, onmousedown: press, onclick: guard(run) }, icon, label ? element('span', {}, label) : null);
    if (pressed || needs) refreshers.push(() => { if (pressed) { const value = Boolean(pressed()); node.classList.toggle('on', value); node.setAttribute('aria-pressed', String(value)); } if (needs) node.disabled = !needs(); });
    commands.push({ name, run: guard(run) });
    return node;
  }
  function menuButton(icon, name, list, { label, needs } = {}) {
    const node = element('button', { type: 'button', class: 'xl-button', title: name, 'aria-label': name, 'aria-haspopup': 'menu', onmousedown: press, onclick: () => openMenu(node, list().map((item) => (item.run ? { ...item, run: guard(item.run) } : item)), { accent }) }, icon, label ? element('span', {}, label) : null, glyph('chevron_down', { size: 12 }));
    if (needs) refreshers.push(() => { node.disabled = !needs(); });
    commands.push({ name, run: () => node.click() });
    return node;
  }
  function combo(name, width, read, list) {
    const text = element('span', {});
    const node = element('button', { type: 'button', class: 'xl-combo', style: `width:${width}px`, title: name, 'aria-label': name, 'aria-haspopup': 'menu', onmousedown: press, onclick: () => openMenu(node, list(), { accent }) }, text, glyph('chevron_down', { size: 12 }));
    refreshers.push(() => { text.textContent = read(); });
    return node;
  }
  const hasSelection = () => chosen.size > 0;
  const shapeIcon = (shape) => { const svg = svgNode('svg', { viewBox: '-1 -1 20 18', width: 18, height: 16 }); svg.append(shape === 'line' ? svgNode('line', { x1: 0, y1: 16, x2: 18, y2: 0, stroke: '#d6d6d6', 'stroke-width': 1.4 }) : svgNode('path', { d: shapePath(shape, 18, 16), fill: 'none', stroke: '#d6d6d6', 'stroke-width': 1.3, 'fill-rule': 'evenodd' })); return svg; };
  const shapeGrid = () => ({ node: element('div', { class: 'pp-shape-grid' }, ...shapeNames.map((shape) => element('button', { type: 'button', class: 'xl-button', title: shape, onmousedown: press, onclick: () => { closeMenu(); setTool({ kind: 'shape', shape }); } }, shapeIcon(shape)))) });
  const layoutMenu = (run) => layoutNames.map(([layout, label]) => ({ label, active: run === applyLayout && slide().layout === layout, icon: (() => { const mini = paintSlide(deck, { background: '#FFFFFF', elements: layoutElements({ ...deck, theme: defaultTheme() }, layout) }, { prompts: false }); mini.querySelectorAll('.pp-el').forEach((node) => { node.style.background = '#c9c9c9'; }); mini.style.transform = `scale(${36 / (deck.size.w * dpi)})`; return element('span', { class: 'pp-mini', style: `width:36px;height:${(36 / deck.size.w) * deck.size.h}px` }, mini); })(), run: () => run(layout) }));
  const textGlyph = glyph('letter_a', { bar: '#FF0000' });
  const fillGlyph = glyph('paint_bucket', { bar: '#4472C4' });
  const setTextColor = (color) => { const value = color ?? deck.theme.text; textGlyph.querySelector('.of-bar').setAttribute('fill', value); formatRuns({ color: value }, () => document.execCommand('foreColor', false, value)); };
  const setFill = (color) => { if (color) fillGlyph.querySelector('.of-bar').setAttribute('fill', color); change(() => { for (const item of selected()) if (['text', 'shape'].includes(item.type) && !item.locked) { if (color) item.fill = color; else delete item.fill; } else if (item.type === 'table' && color) item.headerFill = color; }); };
  const setLine = (patch) => change(() => { for (const item of selected()) if (['text', 'shape', 'ink'].includes(item.type) && !item.locked) { if (patch === null) delete item.line; else item.line = { color: '#000000', width: 1, ...(item.line ?? {}), ...patch }; } });
  async function findReplace() {
    const answer = await ask({ title: 'Find and replace', accent, fields: [{ name: 'find', label: 'Find' }, { name: 'replace', label: 'Replace with (leave empty to only find)' }], ok: 'Go' });
    if (!answer?.find) return;
    const needle = answer.find.toLowerCase();
    const matchIn = (item) => (item.text ?? []).some((p) => p.runs.map((run) => run.text).join('').toLowerCase().includes(needle)) || (item.rows ?? []).some((row) => row.some((cell) => String(cell).toLowerCase().includes(needle)));
    if (!answer.replace) {
      for (let n = 0; n < deck.slides.length; n += 1) { const index = (at + n) % deck.slides.length; const found = deck.slides[index].elements.find((item) => !chosen.has(item.id) && matchIn(item)); if (found) { goTo(index); select([found.id]); return; } }
      await inform('Find', 'Nothing found.');
      return;
    }
    const pattern = new RegExp(answer.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let count = 0;
    const swap = (text) => String(text).replace(pattern, () => { count += 1; return answer.replace; });
    change(() => { for (const entry of deck.slides) for (const item of entry.elements) { for (const p of item.text ?? []) for (const run of p.runs) run.text = swap(run.text); if (item.rows) item.rows = item.rows.map((row) => row.map(swap)); } });
    await inform('Find and replace', count + ' replaced.');
  }
  async function setLink() {
    const item = only();
    const current = item?.text?.[0]?.runs?.find((run) => run.link)?.link ?? item?.link ?? '';
    if (editing) finishEditing();
    if (!item) return;
    const answer = await ask({ title: 'Link', accent, fields: [{ name: 'v', label: 'Address', value: current, placeholder: 'https://' }] });
    if (!answer) return;
    const link = answer.v.trim() ? (/^[a-z][\w+.-]*:/i.test(answer.v.trim()) ? answer.v.trim() : 'https://' + answer.v.trim()) : undefined;
    change(() => { if (item.type === 'image') item.link = link; else for (const p of item.text ?? []) for (const run of p.runs) { if (link) { run.link = link; run.underline = true; } else { delete run.link; delete run.underline; } } });
  }
  const tableGrid = () => { const label = element('div', { class: 'of-menu-heading' }, 'Insert table'); const cells = []; for (let row = 1; row <= 8; row += 1) for (let column = 1; column <= 10; column += 1) { const node = element('button', { type: 'button', class: 'word-grid-cell', onmousedown: press, onmouseenter: () => { label.textContent = column + ' × ' + row; for (const other of cells) other.node.classList.toggle('on', other.row <= row && other.column <= column); }, onclick: () => { closeMenu(); insertTable(row, column); } }); cells.push({ node, row, column }); } return { node: element('div', { class: 'pp-table-picker' }, label, element('div', { class: 'word-grid' }, ...cells.map((cell) => cell.node))) }; };
  function applyTheme(theme) {
    change(() => {
      const old = deck.theme;
      const map = new Map([[old.text.toUpperCase(), theme.text], ...old.accents.map((color, index) => [color.toUpperCase(), theme.accents[index]])]);
      const swap = (color) => (color ? map.get(String(color).toUpperCase()) ?? color : color);
      for (const entry of deck.slides) {
        if (!entry.background || entry.background.toUpperCase() === old.background.toUpperCase()) entry.background = theme.background;
        for (const item of entry.elements) {
          if (item.fill) item.fill = swap(item.fill);
          if (item.line) item.line.color = swap(item.line.color);
          if (item.headerFill) item.headerFill = swap(item.headerFill);
          for (const p of item.text ?? []) for (const run of p.runs) { if (!item.fill) run.color = swap(run.color); run.font = item.role === 'title' ? theme.head : run.font === old.head || run.font === old.body || !run.font ? theme.body : run.font; }
        }
      }
      deck.theme = clone(theme);
    });
  }
  function setSize(w, h) { change(() => { const sx = w / deck.size.w, sy = h / deck.size.h; for (const entry of deck.slides) for (const item of entry.elements) { item.x = round(item.x * sx); item.w = round(item.w * sx); item.y = round(item.y * sy); item.h = round(item.h * sy); } deck.size = { w, h }; }); }
  const setTransition = (name, all) => change(() => { for (const entry of all ? deck.slides : [slide()]) { if (name === 'none') delete entry.transition; else entry.transition = name; } });
  const setSorter = (value) => { if (editing) finishEditing(); sorter = value; sorterView.hidden = !value; right.hidden = value; thumbs.hidden = value; draw(); };
  const setZoom = (value) => { zoom = value === 'fit' ? 'fit' : clamp(value, 0.2, 4); draw({ thumbsToo: false }); };
  const toggleNotes = () => { notes.hidden = !notes.hidden; draw({ thumbsToo: false }); };

  // ----- tabs -----
  const home = () => [
    button(glyph('arrow_undo'), 'Undo', undo, { needs: () => undoStack.length }), button(glyph('arrow_redo'), 'Redo', redo, { needs: () => redoStack.length }),
    menuButton(glyph('clipboard_paste'), 'Clipboard', () => [{ label: 'Paste', icon: glyph('clipboard_paste', { size: 16 }), hint: 'Ctrl+V', run: pasteAnything }, { label: 'Cut', icon: glyph('cut', { size: 16 }), hint: 'Ctrl+X', disabled: !chosen.size, run: () => { copySelected(); removeSelected(); } }, { label: 'Copy', icon: glyph('copy', { size: 16 }), hint: 'Ctrl+C', disabled: !chosen.size, run: copySelected }]), sep(),
    menuButton(glyph('slide_add', { accent: red, clip: [10, 10, 10, 10] }), 'New slide', () => layoutMenu(addSlide), { label: 'New Slide' }), menuButton(glyph('slide_layout'), 'Layout', () => layoutMenu(applyLayout), { label: 'Layout' }), sep(),
    element('span', { class: 'xl-pair' }, combo('Font', 128, () => runNow().font ?? deck.theme.body, () => fonts.map((name) => ({ label: name, style: `font-family:'${name}'`, active: runNow().font === name, run: () => formatRuns({ font: name }, () => document.execCommand('fontName', false, name)) }))), combo('Font size', 58, () => String(runNow().size ?? ''), () => sizes.map((size) => ({ label: String(size), active: runNow().size === size, run: () => formatRuns({ size }) })))),
    button(glyph('font_increase', { accent: blue, clip: [12, 0, 8, 9] }), 'Increase font size', () => formatRuns({ size: sizes.find((size) => size > (runNow().size ?? 18)) ?? 96 })), button(glyph('font_decrease', { accent: blue, clip: [12, 0, 8, 9] }), 'Decrease font size', () => formatRuns({ size: sizes.findLast((size) => size < (runNow().size ?? 18)) ?? 8 })),
    button(glyph('text_bold'), 'Bold', () => toggleRun('bold', 'bold'), { pressed: () => runNow().bold }), button(glyph('text_italic'), 'Italic', () => toggleRun('italic', 'italic'), { pressed: () => runNow().italic }), button(glyph('text_underline'), 'Underline', () => toggleRun('underline', 'underline'), { pressed: () => runNow().underline }), button(glyph('text_strikethrough'), 'Strikethrough', () => toggleRun('strike', 'strikeThrough'), { pressed: () => runNow().strike }),
    menuButton(textGlyph, 'Font colour', () => [{ node: colorPanel({ none: 'Automatic', apply: setTextColor }) }]),
    menuButton(glyph('highlight', { accent: '#ffe44d', clip: [0, 12, 20, 8] }), 'Highlight', () => [{ node: colorPanel({ none: 'No highlight', apply: (color) => formatRuns({ highlight: color ?? undefined }, () => document.execCommand('hiliteColor', false, color ?? 'transparent')) }) }]), sep(),
    menuButton(glyph('text_bullet_list_ltr', { accent: blue, clip: [0, 0, 6, 20] }), 'Bullets and numbering', () => [{ label: 'Bullets', icon: glyph('text_bullet_list_ltr', { size: 16 }), active: paragraphNow().bullet === 'bullet', run: () => formatParagraphs({ bullet: paragraphNow().bullet === 'bullet' ? null : 'bullet' }) }, { label: 'Numbering', icon: glyph('text_number_list_ltr', { size: 16 }), active: paragraphNow().bullet === 'number', run: () => formatParagraphs({ bullet: paragraphNow().bullet === 'number' ? null : 'number' }) }, '-', { label: 'Increase list level', hint: 'Tab', run: () => formatParagraphs({ level: 1 }) }, { label: 'Decrease list level', hint: 'Shift+Tab', run: () => formatParagraphs({ level: -1 }) }]),
    menuButton(glyph('text_align_left'), 'Alignment', () => [...[['left', 'Align left', 'text_align_left'], ['center', 'Centre', 'text_align_center'], ['right', 'Align right', 'text_align_right'], ['justify', 'Justify', 'text_align_justify']].map(([value, label, icon]) => ({ label, icon: glyph(icon, { size: 16 }), active: paragraphNow().align === value, run: () => formatParagraphs({ align: value }) })), '-', ...[['top', 'Top', 'align_top'], ['middle', 'Middle', 'align_center_vertical'], ['bottom', 'Bottom', 'align_bottom']].map(([value, label, icon]) => ({ label, icon: glyph(icon, { size: 16 }), active: only()?.valign === value, run: () => change(() => { for (const item of selected()) if (textual(item)) item.valign = value; }) })), '-', ...[1, 1.15, 1.5, 2].map((value) => ({ label: 'Line spacing ' + value, active: (paragraphNow().spacing ?? 1) === value, run: () => formatParagraphs({ spacing: value }) }))]), sep(),
    menuButton(glyph('shapes', { accent: blue, clip: [8, 8, 12, 12] }), 'Shapes', () => [shapeGrid()], { label: 'Shapes' }),
    menuButton(fillGlyph, 'Shape fill', () => [{ node: colorPanel({ none: 'No fill', apply: setFill }) }], { needs: hasSelection }),
    menuButton(glyph('border_outside', { accent: orange }), 'Shape outline', () => [{ node: colorPanel({ none: 'No outline', apply: (color) => setLine(color ? { color } : null) }) }, '-', ...[0.5, 1, 2.25, 4.5, 6].map((width) => ({ label: width + ' pt', run: () => setLine({ width }) })), { label: 'Dashed', run: () => setLine({ dash: !only()?.line?.dash }) }], { needs: hasSelection }),
    menuButton(glyph('position_forward', { accent: blue, clip: [0, 0, 12, 12] }), 'Arrange', () => [{ label: 'Bring to front', run: () => arrange('front') }, { label: 'Bring forward', run: () => arrange('forward') }, { label: 'Send backward', run: () => arrange('backward') }, { label: 'Send to back', run: () => arrange('back') }, '-', ...[['left', 'Align left'], ['center', 'Align centre'], ['right', 'Align right'], ['top', 'Align top'], ['middle', 'Align middle'], ['bottom', 'Align bottom']].map(([way, label]) => ({ label, run: () => align(way) })), { label: 'Distribute across', disabled: chosen.size < 3, run: () => align('across') }, { label: 'Distribute down', disabled: chosen.size < 3, run: () => align('down') }, '-', { label: 'Rotate right 90°', run: () => change(() => { for (const item of selected()) item.rotation = ((item.rotation ?? 0) + 90) % 360; }) }, { label: 'Rotate left 90°', run: () => change(() => { for (const item of selected()) item.rotation = ((item.rotation ?? 0) + 270) % 360; }) }], { label: 'Arrange', needs: hasSelection }), sep(),
    button(glyph('search'), 'Find and replace', findReplace),
  ];
  const insertTab = () => [
    menuButton(glyph('slide_add', { accent: red, clip: [10, 10, 10, 10] }), 'Insert slide', () => layoutMenu(addSlide), { label: 'New Slide' }), sep(), menuButton(glyph('table', { accent: blue, clip: [0, 0, 20, 7] }), 'Insert table', () => [tableGrid()], { label: 'Table' }), button(glyph('image', { accent: green, clip: [0, 10, 20, 10] }), 'Pictures', choosePicture, { label: 'Pictures' }),
    menuButton(glyph('shapes', { accent: blue, clip: [8, 8, 12, 12] }), 'Insert shape', () => [shapeGrid()], { label: 'Shapes' }), menuButton(glyph('data_bar_vertical', { accent: blue }), 'Chart', () => chartTypes.filter(([type]) => type !== 'scatter').map(([type, label]) => ({ label, run: () => insertChart(type) })), { label: 'Chart' }), sep(),
    button(glyph('text_t'), 'Text box', () => setTool({ kind: 'text' }), { label: 'Text Box', pressed: () => tool?.kind === 'text' }), button(glyph('link', { accent: blue }), 'Link', setLink, { label: 'Link', needs: () => Boolean(only()) }), sep(),
    button(glyph('calendar_clock', { accent: blue, clip: [10, 10, 10, 10] }), 'Date', () => add(newText(deck, { x: 0.5, y: deck.size.h - 0.6, w: 3, h: 0.4, size: 12, text: new Date().toLocaleDateString('en-GB') })), { label: 'Date' }),
    button(glyph('number_symbol'), 'Slide numbers', () => change(() => { deck.slides.forEach((entry, index) => { entry.elements = entry.elements.filter((item) => !item.slideNumber); entry.elements.push({ ...newText(deck, { x: deck.size.w - 1.6, y: deck.size.h - 0.6, w: 1.1, h: 0.4, size: 12, align: 'right', text: String(index + 1) }), slideNumber: true }); }); }), { label: 'Slide Numbers' }),
  ];
  const pens = [['#000000', 2], ['#E3242B', 3], ['#0070C0', 3]];
  const drawTab = () => [
    button(glyph('cursor'), 'Select', () => setTool(null), { pressed: () => !tool }), button(glyph('eraser', { accent: purple, clip: [0, 8, 20, 12] }), 'Eraser', () => setTool({ kind: 'erase' }), { pressed: () => tool?.kind === 'erase' }), sep(),
    ...pens.map(([color, width]) => button(glyph('pen', { bar: color }), 'Pen ' + color, () => setTool({ kind: 'ink', color, width }), { pressed: () => tool?.kind === 'ink' && tool.color === color && !tool.marker })), button(glyph('highlight', { accent: '#ffe44d', clip: [0, 12, 20, 8] }), 'Highlighter', () => setTool({ kind: 'ink', color: '#FFE44D', width: 14, marker: true }), { pressed: () => tool?.marker }),
    menuButton(glyph('color'), 'Pen colour', () => [{ node: colorPanel({ apply: (color) => setTool({ kind: 'ink', color, width: tool?.width ?? 3 }) }) }, '-', ...[1, 2, 3, 6, 10].map((width) => ({ label: width + ' pt', active: tool?.width === width, run: () => setTool({ kind: 'ink', color: tool?.color ?? '#000000', width }) }))], { label: 'Colour and Width' }),
  ];
  const designTab = () => [
    ...themes.map((theme) => element('button', { type: 'button', class: 'pp-theme', title: theme.name + ' theme', onmousedown: press, onclick: guard(() => applyTheme(theme)), style: `background:${theme.background};color:${theme.text};font-family:'${theme.head}'` }, 'Aa', element('span', {}, ...theme.accents.slice(0, 5).map((color) => element('i', { style: 'background:' + color }))))), sep(),
    menuButton(glyph('slide_size'), 'Slide size', () => [{ label: 'Widescreen (16:9)', active: Math.abs(deck.size.w - 13.333) < 0.01, run: () => setSize(13.333, 7.5) }, { label: 'Standard (4:3)', active: Math.abs(deck.size.w - 10) < 0.01 && Math.abs(deck.size.h - 7.5) < 0.01, run: () => setSize(10, 7.5) }, { label: 'A4 landscape', run: () => setSize(11.69, 8.27) }, { label: 'Portrait (9:16)', run: () => setSize(7.5, 13.333) }], { label: 'Slide Size' }),
    menuButton(glyph('color_background', { accent: orange, clip: [0, 8, 20, 12] }), 'Background', () => [{ node: colorPanel({ none: 'Theme background', apply: (color) => change(() => { slide().background = color ?? deck.theme.background; }) }) }, '-', { label: 'Apply to all slides', run: () => change(() => { for (const entry of deck.slides) entry.background = slide().background; }) }], { label: 'Background' }),
  ];
  const transitionsTab = () => [...transitionNames.map(([name, label]) => button(glyph(name === 'none' ? 'dismiss' : 'slide_transition', name === 'none' ? {} : { accent: orange }), label + ' transition', () => setTransition(name), { label, pressed: () => (slide().transition ?? 'none') === name })), sep(), button(glyph('checkmark', { accent: green }), 'Apply to all', () => setTransition(slide().transition ?? 'none', true), { label: 'Apply To All' })];
  const animationField = (label, read, apply, max) => { const input = element('input', { type: 'number', class: 'xl-number', min: 0, max, step: 0.25, 'aria-label': label, onchange: () => apply(clamp(Number(input.value) || 0, 0, max)) }); listen(input, 'keydown', (event) => event.stopPropagation()); refreshers.push(() => { const entry = animationNow(); input.disabled = !entry; if (document.activeElement !== input) input.value = entry ? String(read(entry)) : ''; }); return element('label', { class: 'xl-labelled' }, element('span', {}, label), input); };
  const animationsTab = () => [button(glyph('play', { accent: red }), 'Preview animations', () => previewAnimations(), { label: 'Preview', needs: () => animationsOf(slide()).length }), sep(),
    ...['appear', 'fade', 'flyIn', 'wipe', 'zoom'].map((name) => button(glyph('star_add', { accent: green }), effects[name].label + ' entrance', () => addAnimation(name), { label: effects[name].label, needs: hasSelection, pressed: () => animationNow()?.effect === name })),
    menuButton(glyph('star', { accent: orange }), 'More animations', () => Object.entries(classNames).flatMap(([kind, title]) => [{ heading: title }, ...Object.entries(effects).filter(([, info]) => info.class === kind).map(([name, info]) => ({ label: info.label, active: animationNow()?.effect === name, icon: glyph({ entr: 'star_add', emph: 'star_emphasis', exit: 'star_dismiss' }[kind], { size: 16, accent: { entr: green, emph: orange, exit: red }[kind] }), run: () => addAnimation(name) }))]), { label: 'More', needs: hasSelection }),
    button(glyph('dismiss'), 'Remove animation', removeAnimations, { label: 'None', needs: () => Boolean(animationNow()) }), sep(),
    combo('Start', 130, () => ({ click: 'On Click', with: 'With Previous', after: 'After Previous' }[animationNow()?.start] ?? 'Start'), () => [['click', 'On Click'], ['with', 'With Previous'], ['after', 'After Previous']].map(([value, label]) => ({ label, active: animationNow()?.start === value, disabled: !animationNow(), run: () => setAnimation({ start: value }) }))),
    button(glyph('text_bullet_list_ltr', { accent: orange, clip: [0, 0, 6, 20] }), 'Animate by paragraph', () => byParagraph(only()), { label: 'By Paragraph', needs: () => Boolean(only() && animationNow() && textual(only())), pressed: () => Number.isInteger(animationNow()?.para) }),
    animationField('Duration', (entry) => lengthOf(entry), (dur) => setAnimation({ dur: Math.max(0.1, dur) }), 60), animationField('Delay', (entry) => entry.delay ?? 0, (delay) => setAnimation({ delay }), 60), sep(),
    button(glyph('slide_text', { accent: orange, clip: [10, 0, 10, 20] }), 'Animation pane', toggleAnimationPane, { label: 'Animation Pane', pressed: () => !animationPane.hidden })];
  const showTab2 = () => [button(glyph('play', { accent: red }), 'From beginning (F5)', () => startShow(0), { label: 'From Beginning' }), button(glyph('slide_play', { accent: red, clip: [8, 8, 12, 12] }), 'From current slide (Shift+F5)', () => startShow(at), { label: 'From Current Slide' }), sep(), button(glyph('eye'), 'Hide slide', () => change(() => { slide().hidden = !slide().hidden; }), { label: 'Hide Slide', pressed: () => slide().hidden })];
  const reviewTab = () => [button(glyph('text_proofing_tools', { accent: green }), 'Spelling', () => { notes.spellcheck = !notes.spellcheck; }, { label: 'Spelling', pressed: () => notes.spellcheck }), button(glyph('clipboard_data_bar', { accent: blue, clip: [4, 8, 12, 8] }), 'Word count', () => { const words = deck.slides.flatMap((entry) => entry.elements.flatMap((item) => [...(item.text ?? []).map((p) => p.runs.map((run) => run.text).join('')), ...(item.rows ?? []).flat()])).join(' ').match(/\S+/g) ?? []; return inform('Statistics', `Slides: ${deck.slides.length}\nWords: ${words.length}`); }, { label: 'Word Count' }),
    button(glyph('accessibility_checkmark', { accent: blue }), 'Check accessibility', () => { const problems = []; deck.slides.forEach((entry, index) => { if (!entry.elements.some((item) => item.role === 'title' && item.text?.some((p) => p.runs.some((run) => run.text)))) problems.push(`Slide ${index + 1}: no title`); for (const item of entry.elements) if (item.type === 'image' && !item.alt) problems.push(`Slide ${index + 1}: a picture without alt text`); }); return inform('Accessibility', problems.length ? problems.slice(0, 20).join('\n') : 'No problems found.'); }, { label: 'Check Accessibility' })];
  const viewTab = () => [button(glyph('slide_text'), 'Normal view', () => setSorter(false), { label: 'Normal', pressed: () => !sorter }), button(glyph('grid'), 'Slide sorter', () => setSorter(true), { label: 'Slide Sorter', pressed: () => sorter }), sep(), button(glyph('note_add'), 'Notes', toggleNotes, { label: 'Notes', pressed: () => !notes.hidden }), sep(), menuButton(glyph('zoom_in'), 'Zoom', () => [50, 75, 100, 150, 200].map((value) => ({ label: value + '%', run: () => setZoom(value / 100) })), { label: 'Zoom' }), button(glyph('page_fit'), 'Fit to window', () => setZoom('fit'), { label: 'Fit to Window', pressed: () => zoom === 'fit' })];
  const helpTab = () => [button(glyph('keyboard'), 'Keyboard shortcuts', () => inform('Keyboard shortcuts', 'Ctrl+M  new slide\nCtrl+D  duplicate\nCtrl+Z / Ctrl+Y  undo / redo\nF5  present from the beginning\nShift+F5  present from this slide\nArrows  move what is selected (Ctrl: finely)\nShift while sizing  keep proportions\nAlt while moving  no snapping\nTab  next object, or list level while typing\nCtrl+F  find and replace'), { label: 'Keyboard Shortcuts' })];

  // ----- title row -----
  const titleInput = element('input', { class: 'xl-title', value: title ?? 'Presentation', 'aria-label': 'Presentation name', spellcheck: 'false', onchange: () => window.relayOffice?.rename?.(docId, titleInput.value) });
  listen(titleInput, 'keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') titleInput.blur(); });
  const state = element('span', { class: 'xl-state' });
  const showState = (text, dirty) => { state.replaceChildren(glyph(dirty ? 'cloud_arrow_up' : 'cloud_checkmark', { accent: dirty ? orange : green, clip: [9, 9, 11, 11] })); state.title = text; };
  showState('Not saved to a file yet', false);
  listen(document, 'relay:office-status', (event) => { if (event.detail?.id !== docId) return; if (document.activeElement !== titleInput) titleInput.value = event.detail.title; showState(event.detail.status, event.detail.dirty); });
  const results = element('div', { class: 'of-menu xl-results', hidden: true });
  const search = element('input', { class: 'xl-search', placeholder: 'Search for tools, help, and more (Alt + Q)', 'aria-label': 'Search for tools', oninput: () => { const query = search.value.trim().toLowerCase(); const found = query ? commands.filter((entry) => entry.name.toLowerCase().includes(query)).slice(0, 9) : []; results.replaceChildren(...found.map((entry) => element('button', { type: 'button', class: 'of-menu-item', onmousedown: press, onclick: () => { results.hidden = true; search.value = ''; search.blur(); entry.run(); } }, element('span', { class: 'of-menu-label' }, entry.name)))); results.hidden = !found.length; }, onblur: () => { results.hidden = true; } });
  listen(search, 'keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') results.querySelector('button')?.click(); if (event.key === 'Escape') { search.value = ''; search.blur(); } });
  listen(document, 'keydown', (event) => { if (event.altKey && event.key.toLowerCase() === 'q' && container.offsetParent) { event.preventDefault(); search.focus(); } });
  const titleRow = element('div', { class: 'xl-titlerow' }, element('div', { class: 'xl-title-left' }, element('span', { class: 'xl-app' }, glyph('slide_text', { size: 18 })), titleInput, state), element('div', { class: 'xl-search-box' }, glyph('search', { size: 16 }), search, results), element('div', { class: 'xl-title-right' }, element('button', { type: 'button', class: 'xl-button', title: 'Save (Ctrl+S)', onclick: () => void window.relayOffice?.save() }, glyph('save'))));
  const builders = { Home: home, Insert: insertTab, Draw: drawTab, Design: designTab, Transitions: transitionsTab, Animations: animationsTab, 'Slide Show': showTab2, Review: reviewTab, View: viewTab, Help: helpTab };
  const panels = {}, tabNodes = {};
  function showTab(name) { current = name; ribbon.hidden = !name; for (const [other, node] of Object.entries(panels)) node.hidden = other !== name; for (const [other, node] of Object.entries(tabNodes)) node.setAttribute('aria-selected', String(other === name)); if (name !== 'Draw' && ['ink', 'erase'].includes(tool?.kind)) setTool(null); refresh(); requestAnimationFrame(() => { if (zoom === 'fit') draw({ thumbsToo: false }); else drawSelection(); }); }
  for (const [name, build] of Object.entries(builders)) { panels[name] = element('div', { class: 'xl-panel', hidden: true }, ...build()); ribbon.append(panels[name]); }
  ribbon.append(element('button', { type: 'button', class: 'xl-button xl-hide', title: 'Hide the ribbon', onmousedown: press, onclick: () => showTab(null) }, glyph('chevron_down', { size: 14 })));
  const tabs = element('div', { class: 'xl-tabs', role: 'tablist' });
  const exportPdf = () => { if (editing) finishEditing(); const pages = deck.slides.filter((entry) => !entry.hidden).map((entry) => paintSlide(deck, entry).outerHTML).join(''); return window.relayOfficeFiles.pdf({ title: titleInput.value, kind: 'slide', html: pages, page: { width: deck.size.w, height: deck.size.h } }); };
  const share = () => void window.relayOffice?.save({ saveAs: true });
  const fileButton = element('button', { type: 'button', class: 'xl-tab', 'aria-haspopup': 'menu', onclick: () => openMenu(fileButton, [{ label: 'New presentation', icon: glyph('document_add', { size: 16 }), run: () => window.relayTabs?.openOffice('slide') }, { label: 'Open…', icon: glyph('folder_open', { size: 16 }), run: () => void window.relayTabs?.openOfficeFile('slide') }, '-', { label: 'Save', icon: glyph('save', { size: 16 }), hint: 'Ctrl+S', run: () => void window.relayOffice?.save() }, { label: 'Save as…', icon: glyph('document_copy', { size: 16 }), run: share }, { label: 'Export as PDF…', icon: glyph('document_pdf', { size: 16, accent: red }), run: guard(exportPdf) }], { accent }) }, 'File');
  tabs.append(fileButton);
  for (const name of Object.keys(builders)) { tabNodes[name] = element('button', { type: 'button', role: 'tab', class: 'xl-tab', onmousedown: press, onclick: () => showTab(current === name ? null : name) }, name); tabs.append(tabNodes[name]); }
  const modeText = element('span', {}, 'Editing');
  const mode = element('button', { type: 'button', class: 'xl-outline', 'aria-haspopup': 'menu', onclick: () => openMenu(mode, [['Editing', false, 'edit'], ['Viewing', true, 'eye']].map(([label, value, icon]) => ({ label, icon: glyph(icon, { size: 16 }), active: viewing === value, run: () => { if (editing) finishEditing(); viewing = value; modeText.textContent = label; notes.readOnly = value; select([]); } })), { accent }) }, glyph('edit', { size: 16 }), modeText, glyph('chevron_down', { size: 12 }));
  const presentButton = element('button', { type: 'button', class: 'xl-outline', title: 'Present (F5)', onclick: () => startShow(at) }, glyph('slide_play', { size: 16, accent: red, clip: [8, 8, 12, 12] }), element('span', {}, 'Present'));
  const shareButton = element('button', { type: 'button', class: 'xl-share', onclick: share }, glyph('share', { size: 16 }), element('span', {}, 'Share'));
  const extras = element('span', { class: 'xl-extras' });
  tabs.append(element('span', { class: 'xl-grow' }), element('span', { class: 'xl-right' }, extras, presentButton, mode, shareButton));
  top.append(titleRow, tabs);

  // ----- status bar -----
  const place2 = element('span', {});
  const zoomText = element('button', { type: 'button', class: 'xl-zoom', title: 'Zoom', onclick: () => openMenu(zoomText, [{ label: 'Fit', run: () => setZoom('fit') }, ...[50, 75, 100, 150, 200].map((value) => ({ label: value + '%', run: () => setZoom(value / 100) }))], { accent }) });
  status.append(place2, element('span', { class: 'xl-grow' }), element('button', { type: 'button', class: 'xl-button', title: 'Notes', onclick: toggleNotes }, glyph('note_add', { size: 16 }), element('span', {}, 'Notes')), element('button', { type: 'button', class: 'xl-button', title: 'Normal view', onclick: () => setSorter(false) }, glyph('slide_text', { size: 16 })), element('button', { type: 'button', class: 'xl-button', title: 'Slide sorter', onclick: () => setSorter(true) }, glyph('grid', { size: 16 })), element('button', { type: 'button', class: 'xl-button', title: 'Slide show', onclick: () => startShow(at) }, glyph('play', { size: 16 })),
    element('button', { type: 'button', class: 'xl-button', title: 'Zoom out', onclick: () => setZoom(Math.round((scale - 0.1) * 10) / 10) }, '−'), zoomText, element('button', { type: 'button', class: 'xl-button', title: 'Zoom in', onclick: () => setZoom(Math.round((scale + 0.1) * 10) / 10) }, '+'));
  refreshers.push(() => { place2.textContent = `Slide ${at + 1} of ${deck.slides.length}`; zoomText.textContent = Math.round(scale * 100) + '%'; });

  let queued = false, disposed = false;
  function refresh() { if (queued || disposed) return; queued = true; requestAnimationFrame(() => { queued = false; if (disposed) return; for (const work of refreshers) { try { work(); } catch { /* drawing */ } } }); }
  const observer = new ResizeObserver(() => { if (zoom === 'fit' && !editing && container.offsetParent && Math.abs(scaleNow() - scale) > 0.002) draw({ thumbsToo: false }); });
  observer.observe(stage);
  showTab('Home');
  draw();

  return {
    get deck() { return deck; }, extras, body: main,
    getDeck: () => { if (editing) { const item = items().find((entry) => entry.id === editing.id); if (item) item.text = readText(editing.holder, item); } return clone(deck); },
    // Replaces the deck (the AI's edits); it can be undone like any other change.
    setDeck: (next, index = at) => { if (editing) finishEditing(); remember(); deck = clone(next); deck.theme = { ...defaultTheme(), ...(deck.theme ?? {}) }; if (!deck.slides.length) deck.slides.push(newSlide(deck, 'title')); at = clamp(index, 0, deck.slides.length - 1); chosen.clear(); draw(); notify(); },
    current: () => at, goTo, showTab, startShow, stopShow: () => show?.stop(), showState: () => show && { position: show.position(), pending: show.pending() }, stepShow: (direction) => show?.step(direction), selectedIds: () => [...chosen], select, previewAnimations, animationPane: toggleAnimationPane, undo, redo, commands,
    onChange: (listener) => listeners.add(listener),
    toPptx: () => toPptx(deck),
    dispose: () => { disposed = true; closeMenu(); show?.stop(); observer.disconnect(); clearTimeout(thumbTimer); for (const stop of cleanups) stop(); container.replaceChildren(); },
  };
}
export { toPptx, fromPptx };
