// Small pieces the office editors share: elements, two-colour icons, menus and dialogs (Electron has no window.prompt).
import { fluent } from './icons.js';

export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

// An icon is drawn in the text colour; `accent` repaints the part inside `clip` ([x, y, w, h] on a 20 by 20 grid), as Office's icons do.
let clips = 0;
export function glyph(name, { accent, clip = [0, 0, 20, 20], bar, size = 20 } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const make = (tag, attributes, parent) => { const node = document.createElementNS(ns, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); parent?.append(node); return node; };
  const svg = make('svg', { viewBox: '0 0 20 20', width: size, height: size, fill: 'currentColor', 'aria-hidden': 'true', class: 'of-icon' });
  const path = name === 'letter_a' ? 'M9.2 2.5 4 18h1.7l1.5-4.6h5.6l1.5 4.6H16L10.8 2.5H9.2ZM7.7 11.9 10 4.8l2.3 7.1H7.7Z' : fluent[name];
  if (!path) throw new Error('No icon called ' + name);
  if (bar) {
    const scaled = make('g', { transform: 'translate(2.4 0) scale(.76)' }, svg);
    make('path', { d: path }, scaled);
    make('rect', { x: 2, y: 16, width: 16, height: 3.4, rx: 0.6, class: 'of-bar', fill: bar }, svg);
    return svg;
  }
  make('path', { d: path }, svg);
  if (accent) {
    const id = 'of-clip-' + ++clips;
    make('rect', { x: clip[0], y: clip[1], width: clip[2], height: clip[3] }, make('clipPath', { id }, svg));
    make('path', { d: path, fill: accent, 'clip-path': `url(#${id})` }, svg);
  }
  return svg;
}

// ----- menus: one open at a time, placed under its button, above everything else -----
let openedMenu = null;
export function closeMenu() { openedMenu?.remove(); openedMenu = null; }
document.addEventListener('pointerdown', (event) => { if (openedMenu && !openedMenu.contains(event.target) && !openedMenu.anchor.contains(event.target)) closeMenu(); }, true);
document.addEventListener('keydown', (event) => { if (openedMenu && event.key === 'Escape') { event.stopPropagation(); closeMenu(); } }, true);
window.addEventListener('blur', closeMenu);
// items: '-', { heading }, { node }, or { label, icon (node), hint, active, run }
export function openMenu(anchor, items, { accent = '#21a366', point } = {}) {
  if (openedMenu && openedMenu.anchor === anchor && !point) { closeMenu(); return; }
  closeMenu();
  const menu = element('div', { class: 'of-menu', role: 'menu' });
  menu.style.setProperty('--accent', accent);
  for (const item of items) {
    if (item === '-') menu.append(element('hr'));
    else if (item.heading) menu.append(element('div', { class: 'of-menu-heading' }, item.heading));
    else if (item.node) menu.append(item.node);
    else menu.append(element('button', { type: 'button', role: 'menuitem', class: 'of-menu-item' + (item.active ? ' on' : ''), disabled: item.disabled, onmousedown: (event) => event.preventDefault(), onclick: () => { closeMenu(); item.run(); } },
      element('span', { class: 'of-menu-icon' }, item.icon ?? (item.active ? glyph('checkmark', { size: 16 }) : null)), element('span', { class: 'of-menu-label', style: item.style }, item.label), item.hint ? element('kbd', {}, item.hint) : null));
  }
  menu.anchor = anchor;
  document.body.append(menu);
  openedMenu = menu;
  const box = point ? { left: point.x, bottom: point.y, top: point.y } : anchor.getBoundingClientRect();
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(box.left, innerWidth - width - 8)) + 'px';
  const below = box.bottom + 4;
  menu.style.top = (below + height < innerHeight - 8 ? below : Math.max(8, box.top - height - 4)) + 'px';
}

// The colours of Office: the theme row with its shades, then the standard colours.
const themeRow = ['#FFFFFF', '#000000', '#E7E6E6', '#44546A', '#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];
const standardRow = ['#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0'];
function shade(hex, amount) {
  const parts = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return '#' + parts.map((value) => Math.round(amount > 0 ? value + (255 - value) * amount : value * (1 + amount)).toString(16).padStart(2, '0')).join('').toUpperCase();
}
export function colorPanel({ none, apply }) {
  const swatch = (color) => element('button', { type: 'button', class: 'of-swatch', title: color, 'aria-label': color, style: 'background:' + color, onmousedown: (event) => event.preventDefault(), onclick: () => { closeMenu(); apply(color); } });
  const rows = [themeRow.map(swatch)];
  for (const level of [0.8, 0.6, 0.4, -0.25, -0.5]) rows.push(themeRow.map((color) => swatch(color === '#FFFFFF' ? shade(color, -Math.abs(level) * 0.6) : color === '#000000' ? shade(color, Math.abs(level)) : shade(color, level))));
  const custom = element('input', { type: 'color', class: 'of-color-input', 'aria-label': 'More colours', onchange: () => { closeMenu(); apply(custom.value.toUpperCase()); } });
  return element('div', { class: 'of-colors' },
    none ? element('button', { type: 'button', class: 'of-menu-item', onmousedown: (event) => event.preventDefault(), onclick: () => { closeMenu(); apply(null); } }, element('span', { class: 'of-menu-icon' }), element('span', { class: 'of-menu-label' }, none)) : null,
    element('div', { class: 'of-menu-heading' }, 'Theme colours'), ...rows.map((row) => element('div', { class: 'of-swatches' }, ...row)),
    element('div', { class: 'of-menu-heading' }, 'Standard colours'), element('div', { class: 'of-swatches' }, ...standardRow.map(swatch)),
    element('label', { class: 'of-menu-item of-more-colors' }, element('span', { class: 'of-menu-icon' }, glyph('color_fill', { size: 16 })), element('span', { class: 'of-menu-label' }, 'More colours…'), custom));
}

// ----- dialogs -----
// fields: [{ name, label, value, type: 'text'|'number'|'select'|'area', options: [[value, label]], placeholder }] -> the values, or null when cancelled
export function ask({ title, text, fields = [], ok = 'OK', cancel = 'Cancel', accent = '#21a366' }) {
  return new Promise((resolve) => {
    let answer = null;
    const inputs = fields.map((field) => {
      const shared = { class: 'of-field', name: field.name, placeholder: field.placeholder, 'aria-label': field.label };
      const node = field.type === 'select' ? element('select', shared, ...field.options.map(([value, label]) => element('option', { value }, label)))
        : field.type === 'area' ? element('textarea', { ...shared, rows: 4 }) : element('input', { ...shared, type: field.type ?? 'text', step: field.step ?? (field.type === 'number' ? 'any' : undefined), min: field.min, max: field.max });
      if (field.value !== undefined && field.value !== null) node.value = String(field.value);
      return node;
    });
    const form = element('form', { method: 'dialog', class: 'of-dialog-form', onsubmit: (event) => { event.preventDefault(); answer = Object.fromEntries(inputs.map((input) => [input.name, input.value])); dialog.close(); } },
      element('h2', {}, title), text ? element('p', {}, text) : null,
      ...inputs.map((input, index) => element('label', {}, element('span', {}, fields[index].label), input)),
      element('div', { class: 'of-dialog-buttons' }, cancel ? element('button', { type: 'button', onclick: () => dialog.close() }, cancel) : null, element('button', { type: 'submit', class: 'primary' }, ok)));
    const dialog = element('dialog', { class: 'of-dialog', onclose: () => { dialog.remove(); resolve(answer); } }, form);
    dialog.style.setProperty('--accent', accent);
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
    inputs[0]?.focus();
    inputs[0]?.select?.();
  });
}
export const inform = (title, text) => ask({ title, text, cancel: null });

// A toolbar wider than the window scrolls sideways with the mouse wheel.
document.addEventListener('wheel', (event) => {
  const panel = event.target.closest?.('.word-panel, .xl-panel');
  if (!panel || event.ctrlKey || panel.scrollWidth <= panel.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  event.preventDefault();
  panel.scrollLeft += event.deltaY;
}, { passive: false, capture: true });
