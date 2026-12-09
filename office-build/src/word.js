// The word processor of Relay: a TipTap (ProseMirror) editor on a page, with a ribbon like Word's (Home, Insert, Layout, View).
// The document is saved as .docx by docx.js, so it looks the same in Word.
import { Editor, Extension, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import { TextStyleKit } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Placeholder } from '@tiptap/extensions';
import { ask, inform, glyph, openMenu, colorPanel } from './ui.js';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { Insertion, Deletion, Comment, Bookmark, Note, Contents, ParagraphLook, TrackChanges, Pages, listChanges, settleChanges, markdownBlocks, blockMarkdown } from './word-extras.js';
import { toDocx, fromDocx, defaultMeta, pageSizes } from './docx.js';

const question = async (title, value = '') => { const answer = await ask({ title, fields: [{ name: 'v', label: title, value }], accent: '#2461ca' }); return answer ? answer.v : null; };
const px = (cm) => cm * 37.7953;
const pageDimensions = (meta) => {
  const size = pageSizes[meta.pageSize] ?? pageSizes.A4;
  const width = (size.width / 1440) * 96;
  const height = (size.height / 1440) * 96;
  return meta.orientation === 'landscape' ? { width: height, height: width } : { width, height };
};

// Paragraph formatting Word has and the plain editor does not: spacing, line height, indents.
const readNumber = (value) => { const number = parseFloat(value); return Number.isFinite(number) ? number : null; };
const ParagraphFormat = Extension.create({
  name: 'paragraphFormat',
  addGlobalAttributes() {
    const style = (name, css, unit, parse) => ({ default: null, parseHTML: (element) => parse(element.style[css]), renderHTML: (attributes) => (attributes[name] == null ? {} : { style: `${css.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:${attributes[name]}${unit}` }) });
    return [{ types: ['paragraph', 'heading'], attributes: {
      spaceBefore: style('spaceBefore', 'marginTop', 'pt', (v) => (v ? Math.round(parseFloat(v) * 0.75 * 10) / 10 : null)),
      spaceAfter: style('spaceAfter', 'marginBottom', 'pt', (v) => (v ? Math.round(parseFloat(v) * 0.75 * 10) / 10 : null)),
      lineHeight: { default: null, parseHTML: (element) => element.style.lineHeight || null, renderHTML: (attributes) => (attributes.lineHeight ? { style: `line-height:${attributes.lineHeight}` } : {}) },
      indentLeft: { default: null, parseHTML: (element) => readNumber(element.style.paddingLeft), renderHTML: (attributes) => (attributes.indentLeft ? { style: `padding-left:${attributes.indentLeft}px` } : {}) },
      indentRight: { default: null, parseHTML: (element) => readNumber(element.style.paddingRight), renderHTML: (attributes) => (attributes.indentRight ? { style: `padding-right:${attributes.indentRight}px` } : {}) },
      indentFirst: { default: null, parseHTML: (element) => readNumber(element.style.textIndent), renderHTML: (attributes) => (attributes.indentFirst ? { style: `text-indent:${attributes.indentFirst}px` } : {}) },
    } }];
  },
});

const PageBreak = Node.create({
  name: 'pageBreak', group: 'block', atom: true, selectable: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: () => ['div', { 'data-page-break': '', class: 'word-page-break' }],
});

const fonts = ['Calibri', 'Calibri Light', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Tahoma', 'Courier New', 'Consolas', 'Cambria', 'Segoe UI', 'Comic Sans MS'];
const sizes = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
const swatches = ['#000000', '#404040', '#7F7F7F', '#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0', '#FFFFFF'];
const marginPresets = { Normal: [2.54, 2.54, 2.54, 2.54], Narrow: [1.27, 1.27, 1.27, 1.27], Moderate: [2.54, 2.54, 1.91, 1.91], Wide: [2.54, 2.54, 5.08, 5.08] };

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}
// Fluent icons (the ones Word uses), drawn neutral with one coloured part.
const blue = '#62abf5', orange = '#f7a35c', green = '#54b27c', red = '#f1707b', purple = '#c39bea', yellow = '#ffe44d';
const fluentIcons = {
  'arrow-u-up-left': ['arrow_undo'], 'arrow-u-up-right': ['arrow_redo'], 'clipboard-text': ['clipboard_paste'], scissors: ['cut'], copy: ['copy'], 'text-aa': ['text_change_case', blue, [10, 0, 10, 20]], 'text-b': ['text_bold'], 'text-italic': ['text_italic'], 'text-underline': ['text_underline'], 'text-strikethrough': ['text_strikethrough'],
  highlighter: ['highlight', yellow, [0, 12, 20, 8]], 'text-a-underline': ['letter_a'], eraser: ['text_clear_formatting', purple, [10, 9, 10, 11]], 'dots-three': ['more_horizontal'], 'list-bullets': ['text_bullet_list_ltr', blue, [0, 0, 6, 20]], 'list-numbers': ['text_number_list_ltr', blue, [0, 0, 6, 20]], 'list-checks': ['task_list_square_ltr', blue, [0, 0, 9, 20]],
  'text-outdent': ['text_indent_decrease_ltr', blue, [0, 5, 8, 10]], 'text-indent': ['text_indent_increase_ltr', blue, [0, 5, 8, 10]], 'text-align-left': ['text_align_left'], 'text-align-center': ['text_align_center'], 'text-align-right': ['text_align_right'], 'text-align-justify': ['text_align_justify'], 'arrows-vertical': ['text_line_spacing', blue, [0, 0, 7, 20]],
  'paint-bucket': ['paint_bucket', orange, [0, 12, 20, 8]], 'paint-brush': ['paint_brush', orange, [0, 9, 20, 11]], 'magnifying-glass': ['search'], 'spell-check': ['text_proofing_tools', blue, [0, 9, 20, 11]], 'caret-down': ['chevron_down'], table: ['table', blue, [0, 0, 20, 7]], 'rows-plus-bottom': ['table_settings', blue, [9, 9, 11, 11]], image: ['image', green, [0, 10, 20, 10]], link: ['link', blue], 'link-break': ['link_dismiss'], 'file-dashed': ['document_page_break', blue, [0, 8, 20, 4]],
  'note-pencil': ['document_header_footer', orange, [4, 2, 12, 5]], 'list-dashes': ['document_text', blue, [6, 8, 8, 8]], hash: ['number_symbol', blue], function: ['math_formula'], omega: ['math_symbols'], smiley: ['emoji'], minus: ['line_horizontal_1'], quotes: ['text_quote', blue], 'code-block': ['code', blue], 'calendar-blank': ['calendar_ltr', blue, [0, 0, 20, 8]], clock: ['clock'], 'frame-corners': ['document_margins', blue, [5, 4, 10, 12]], 'device-mobile': ['orientation', blue, [0, 0, 9, 9]], 'file-text': ['document_one_page'],
  columns: ['text_column_two', blue], moon: ['dark_theme'], sun: ['brightness_high', yellow], eye: ['book_open', blue, [10, 0, 10, 20]], 'magnifying-glass-minus': ['zoom_out'], 'magnifying-glass-plus': ['zoom_in'], 'number-circle-one': ['ratio_one_to_one', blue], 'arrows-in-line-horizontal': ['page_fit', blue, [0, 5, 20, 10]], 'sidebar-simple': ['navigation', blue], 'text-t': ['slide_text_title', blue, [0, 10, 20, 10]], 'floppy-disk': ['save'], 'share-network': ['share'], file: ['document'], 'file-plus': ['document_add'], 'folder-open': ['folder_open'],
  'chat-plus': ['comment_add', green, [10, 10, 10, 10]], chat: ['comment'], 'chat-x': ['comment_dismiss', red, [10, 10, 10, 10]], 'pencil-line': ['document_edit', red, [8, 8, 12, 12]], check: ['checkmark', green], x: ['dismiss', red], 'caret-up': ['chevron_up'], ruler: ['ruler', blue], files: ['document_multiple'], 'file-pdf': ['document_pdf', red, [0, 8, 20, 12]], accessibility: ['accessibility_checkmark', blue], square: ['border_outside'], bookmark: ['bookmark', blue], microphone: ['mic', blue], translate: ['translate', blue], 'text-grow': ['font_increase', blue, [12, 0, 8, 9]], 'text-shrink': ['font_decrease', blue, [12, 0, 8, 9]], desktop: ['image_add'], globe: ['globe_search'],
};
const icon = (name, size) => { const known = fluentIcons[name]; return known ? glyph(known[0], { accent: known[1], clip: known[2], size: size ?? (name === 'caret-down' ? 12 : 20) }) : element('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' }); };

export function createWordEditor(container, initial = {}) {
  const root = typeof container === 'string' ? document.getElementById(container) : container;
  const meta = { ...defaultMeta(), ...(initial.meta ?? {}), margins: { ...defaultMeta().margins, ...(initial.meta?.margins ?? {}) } };
  const listeners = new Set();
  let zoom = 1;

  const stage = element('div', { class: 'word-stage' });
  // Ctrl + wheel scales the page, like the zoom buttons below (and not the whole app).
  stage.addEventListener('wheel', (event) => { if (!event.ctrlKey) return; event.preventDefault(); zoom = Math.min(2, Math.max(0.5, Math.round((zoom + (event.deltaY < 0 ? 0.1 : -0.1)) * 10) / 10)); layoutPage(); }, { passive: false });
  const page = element('div', { class: 'word-page' });
  const sheets = element('div', { class: 'word-sheets', 'aria-hidden': 'true' });
  const ruler = element('div', { class: 'word-ruler', hidden: true });
  let separate = true;
  const surface = element('div', { class: 'word-surface' });
  page.append(sheets, surface);
  stage.append(page);

  const editor = new Editor({
    element: surface,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer nofollow' } } }),
      TableKit.configure({ table: { resizable: true } }),
      Image.configure({ inline: true, allowBase64: true }),
      TextStyleKit.configure({ lineHeight: false }),
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Subscript, Superscript, ParagraphFormat, ParagraphLook, PageBreak, Insertion, Deletion, Comment, Bookmark, Note, Contents, TrackChanges, Pages, TaskList, TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: 'Start typing…' }),
    ],
    content: initial.doc ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: { attributes: { class: 'word-editor', spellcheck: 'true', lang: 'en' } },
    onUpdate: () => notify(),
    onSelectionUpdate: () => refresh(),
    onTransaction: () => refresh(),
  });
  const notify = () => { for (const listener of listeners) listener(); };

  // ----- page -----
  function layoutPage() {
    const { width, height } = pageDimensions(meta);
    page.style.width = width + 'px';
    page.style.minHeight = height + 'px';
    page.style.setProperty('--page-height', height + 'px');
    page.style.padding = `${px(meta.margins.top)}px ${px(meta.margins.right)}px ${px(meta.margins.bottom)}px ${px(meta.margins.left)}px`;
    surface.style.setProperty('--doc-font', "'" + (meta.font || 'Calibri') + "', Carlito, 'Segoe UI', sans-serif");
    surface.style.setProperty('--doc-size', (meta.fontSize || 11) + 'pt');
    const pages = editor.storage.pages;
    pages.settings = { on: separate && !(meta.columns > 1), content: Math.max(60, height - px(meta.margins.top + meta.margins.bottom)), gap: px(meta.margins.top + meta.margins.bottom) + 24, zoom };
    pages.onLayout = () => { drawSheets(); refresh(); };
    pages.run?.(0);
    drawSheets();
    drawRuler();
    surface.toggleAttribute('data-line-numbers', Boolean(meta.lineNumbers));
    surface.style.columnCount = meta.columns > 1 ? String(meta.columns) : '';
    surface.style.columnGap = meta.columns > 1 ? '36px' : '';
    page.style.transform = `scale(${zoom})`;
    page.style.transformOrigin = 'top center';
    const room = stage.clientWidth;
    page.style.marginInline = room && width * zoom < width ? Math.round(Math.max(12, (room - width * zoom) / 2) - (width - width * zoom) / 2) + 'px' : '';
    stage.style.setProperty('--zoom', zoom);
  }

  // The sheets of paper behind the text, each with its header, footer and number.
  function drawSheets() {
    const { width, height } = pageDimensions(meta);
    const on = separate && !(meta.columns > 1);
    const count = on ? editor.storage.pages.count : 1;
    page.classList.toggle('word-separate', on);
    page.style.minHeight = (on ? count * height + (count - 1) * 24 : height) + 'px';
    sheets.replaceChildren(...Array.from({ length: count }, (_, at) => {
      const node = element('div', { class: 'word-sheet' });
      node.style.cssText = on ? `top:${at * (height + 24)}px;width:${width}px;height:${height}px;` : 'inset:0;';
      if (meta.pageColor) node.style.background = meta.pageColor;
      if (meta.pageBorders) node.append(element('div', { class: 'word-sheet-border' }));
      const cleanHeader = String(meta.header || '').replace(/^\s*(?:PAGE|NUMPAGES)(?:\s+\d+)?\s*$/i, '').trim();
      const cleanFooter = String(meta.footer || '').replace(/^\s*(?:PAGE|NUMPAGES)(?:\s+\d+)?\s*$/i, '').trim();
      if (cleanHeader) node.append(element('div', { class: 'word-header-text' }, cleanHeader));
      if (cleanFooter) node.append(element('div', { class: 'word-footer-text' }, cleanFooter));
      return node;
    }));
  }
  function drawRuler() {
    if (ruler.hidden) return;
    const { width } = pageDimensions(meta);
    const total = Math.floor(width / 37.7953);
    ruler.style.width = width * zoom + 'px';
    ruler.replaceChildren(element('span', { class: 'word-ruler-text', style: `left:${px(meta.margins.left) * zoom}px;right:${px(meta.margins.right) * zoom}px` }), ...Array.from({ length: total }, (_, at) => element('span', { class: 'word-ruler-mark', style: `left:${(px(meta.margins.left) + (at - Math.floor(meta.margins.left)) * 37.7953) * zoom}px` }, String(Math.abs(at - Math.floor(meta.margins.left)) || ''))));
  }

  // ----- ribbon -----
  const ribbon = element('div', { class: 'word-ribbon' });
  const tabs = element('div', { class: 'word-tabs', role: 'tablist' });
  const panels = {};
  const controls = [];
  const commands = [];
  let currentTab = 'Home';
  const group = (label, ...items) => element('div', { class: 'word-group' }, element('div', { class: 'word-group-items' }, ...items), element('span', { class: 'word-group-label' }, label));
  const button = (name, title, run, active, label) => {
    const node = element('button', { type: 'button', class: 'word-button', 'data-icon': name, title, 'aria-label': title, onmousedown: (event) => event.preventDefault(), onclick: () => { run(); editor.commands.focus(); } }, icon(name), label ? element('span', {}, label) : null);
    controls.push(() => node.classList.toggle('on', Boolean(active?.())));
    commands.push({ title, run: () => { run(); editor.commands.focus(); } });
    return node;
  };
  const select = (title, options, read, apply, width = 110) => {
    const node = element('select', { class: 'word-select', title, 'aria-label': title, style: `width:${width}px`, onchange: () => { apply(node.value); editor.commands.focus(); } },
      ...options.map(([value, label, css]) => element('option', css ? { value, style: css } : { value }, label)));
    controls.push(() => { const value = String(read() ?? ''); if (![...node.options].some((option) => option.value === value)) node.append(element('option', { value }, value)); node.value = value; });
    return node;
  };
  // Like Word: the button applies the colour it shows (the bar under the icon); the arrow beside it opens the palette,
  // with a colour picker, and what is chosen there becomes the colour of the button. apply(null) takes the colour away.
  const colorButton = (name, title, apply, none, first) => {
    let current = first;
    const bar = (wrapper) => wrapper.style.setProperty('--bar', current);
    const main = element('button', { type: 'button', class: 'word-button word-color-button', 'data-icon': name, title, 'aria-label': title, onmousedown: (event) => event.preventDefault(), onclick: () => apply(current) }, icon(name));
    const arrow = element('button', { type: 'button', class: 'word-button word-color-arrow', title: title + ' – more colours', 'aria-label': title + ' – more colours', 'aria-haspopup': 'menu', onmousedown: (event) => event.preventDefault(),
      onclick: () => openMenu(wrapper, [{ node: colorPanel({ none, apply: (color) => { if (color) { current = color; bar(main); } apply(color); } }) }]) }, icon('caret-down'));
    const wrapper = element('div', { class: 'word-split-button' }, main, arrow);
    bar(main);
    commands.push({ title, run: () => main.click() });
    return wrapper;
  };
  const chain = () => editor.chain().focus();
  const attributeOf = (name) => editor.getAttributes('paragraph')[name] ?? editor.getAttributes('heading')[name];
  const setParagraph = (attributes) => {
    for (const type of ['paragraph', 'heading']) if (editor.isActive(type)) chain().updateAttributes(type, attributes).run();
  };

  const styleValue = () => (editor.isActive('heading') ? 'h' + editor.getAttributes('heading').level : editor.isActive('blockquote') ? 'quote' : editor.isActive('codeBlock') ? 'code' : 'p');
  const applyStyle = (value) => {
    if (value === 'p') chain().setParagraph().run();
    else if (value === 'quote') chain().toggleBlockquote().run();
    else if (value === 'code') chain().toggleCodeBlock().run();
    else chain().setHeading({ level: Number(value.slice(1)) }).run();
  };
  const sizeNow = () => { const size = editor.getAttributes('textStyle').fontSize; return size ? parseFloat(size) : 11; };
  const clearFormat = () => chain().unsetAllMarks().clearNodes().run();

  const picture = (file) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new window.Image();
      image.onload = () => {
        const maxWidth = Math.round(pageDimensions(meta).width - px(meta.margins.left + meta.margins.right));
        const ratio = Math.min(1, maxWidth / image.naturalWidth);
        chain().setImage({ src: reader.result, width: Math.round(image.naturalWidth * ratio), height: Math.round(image.naturalHeight * ratio), alt: file.name }).run();
        resolve();
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  const chooseImage = () => {
    const input = element('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/bmp', onchange: () => { if (input.files[0]) void picture(input.files[0]); } });
    input.click();
  };
  const tablePicker = async () => {
    const rows = Number(await question('Rows', '3'));
    const columns = Number(await question('Columns', '3'));
    if (rows > 0 && columns > 0 && rows <= 50 && columns <= 20) chain().insertTable({ rows, cols: columns, withHeaderRow: true }).run();
  };
  const setLink = async () => {
    const previous = editor.getAttributes('link').href ?? '';
    const href = await question('Link address', previous);
    if (href === null) return;
    if (href.trim().startsWith('#')) chain().extendMarkRange('link').setLink({ href: href.trim() }).run();
    else if (!href.trim()) chain().extendMarkRange('link').unsetLink().run();
    else chain().extendMarkRange('link').setLink({ href: /^[a-z][\w+.-]*:/i.test(href.trim()) ? href.trim() : 'https://' + href.trim() }).run();
  };

  // ----- Find and replace -----
  const findInput = element('input', { class: 'word-input', placeholder: 'Find', 'aria-label': 'Find' });
  const replaceInput = element('input', { class: 'word-input', placeholder: 'Replace with', 'aria-label': 'Replace with' });
  const findCount = element('span', { class: 'word-find-count' });
  const matches = () => {
    const needle = findInput.value;
    const found = [];
    if (!needle) return found;
    editor.state.doc.descendants((node, position) => {
      if (!node.isText) return;
      const haystack = node.text.toLowerCase();
      for (let at = haystack.indexOf(needle.toLowerCase()); at >= 0; at = haystack.indexOf(needle.toLowerCase(), at + needle.length)) found.push({ from: position + at, to: position + at + needle.length });
    });
    return found;
  };
  const findNext = (backwards = false) => {
    const found = matches();
    findCount.textContent = findInput.value ? found.length + ' found' : '';
    if (!found.length) return;
    const caret = editor.state.selection.to;
    const next = backwards ? (found.findLast((m) => m.to < editor.state.selection.from) ?? found.at(-1)) : (found.find((m) => m.from >= caret) ?? found[0]);
    editor.chain().focus().setTextSelection(next).scrollIntoView().run();
  };
  const replaceAll = () => {
    const found = matches();
    if (!found.length) return;
    const replacing = editor.chain();
    for (const match of found.toReversed()) replacing.insertContentAt(match, replaceInput.value);
    replacing.run();
    findCount.textContent = found.length + ' replaced';
  };
  const replaceOne = () => {
    const { from, to } = editor.state.selection;
    if (findInput.value && editor.state.doc.textBetween(from, to).toLowerCase() === findInput.value.toLowerCase()) editor.chain().focus().insertContentAt({ from, to }, replaceInput.value).run();
    findNext();
  };
  const findBar = element('div', { class: 'word-findbar', hidden: true }, findInput, replaceInput,
    element('button', { type: 'button', class: 'word-button', title: 'Previous', onclick: () => findNext(true) }, icon('caret-up')),
    element('button', { type: 'button', class: 'word-button', title: 'Next', onclick: () => findNext() }, icon('caret-down')),
    element('button', { type: 'button', class: 'word-button', onclick: replaceOne }, element('span', {}, 'Replace')),
    element('button', { type: 'button', class: 'word-button', onclick: replaceAll }, element('span', {}, 'Replace all')), findCount,
    element('button', { type: 'button', class: 'word-button', title: 'Close', onclick: () => { findBar.hidden = true; editor.commands.focus(); } }, icon('x')));
  findInput.addEventListener('input', () => findNext());
  findInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); findNext(event.shiftKey); } });
  const openFind = () => { findBar.hidden = false; findInput.focus(); findInput.select(); };


  // ----- The layout of Word on the web: title bar, tabs, one rounded ribbon row, navigation pane -----
  const sep = () => element('span', { class: 'word-sep' });
  const closers = [];
  // The ribbon row clips what overflows it, so every menu (dropdowns, table grid, symbols) is placed on the window
  // under its button the moment it opens.
  const placeMenu = (menu) => {
    const node = menu.parentElement?.querySelector('.word-button');
    if (!node || menu.hidden) return;
    const box = node.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(box.left, innerWidth - width - 8)) + 'px';
    menu.style.top = (box.bottom + 4 + height < innerHeight - 8 ? box.bottom + 4 : Math.max(8, box.top - height - 4)) + 'px';
  };
  const menuWatcher = new MutationObserver((records) => { for (const { target } of records) if (target.classList?.contains('word-menu')) placeMenu(target); });
  menuWatcher.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('pointerdown', (event) => { for (const close of closers) close(event); }, true);
  // A button that opens a small menu under it.
  const dropdown = (name, title, items, label) => {
    const menu = element('div', { class: 'word-menu', hidden: true });
    const node = element('button', { type: 'button', class: 'word-button', 'data-icon': name, title, 'aria-label': title, 'aria-haspopup': 'menu', onmousedown: (event) => event.preventDefault(), onclick: () => {
      menu.replaceChildren(...items().map((entry) => (entry === '-' ? element('hr') : element('button', { type: 'button', class: 'word-menu-item' + (entry.active ? ' on' : ''), onmousedown: (event) => event.preventDefault(), onclick: () => { menu.hidden = true; entry.run(); } },
        entry.icon ? icon(entry.icon) : element('i'), element('span', {}, entry.label), entry.hint ? element('kbd', {}, entry.hint) : null))));
      menu.hidden = !menu.hidden;
    } }, icon(name), label ? element('span', {}, label) : null, icon('caret-down'));
    closers.push((event) => { if (!wrapper.contains(event.target)) menu.hidden = true; });
    const wrapper = element('div', { class: 'word-dropdown' }, node, menu);
    commands.push({ title, run: () => node.click() });
    return wrapper;
  };
  const noSpacing = () => { chain().setParagraph().run(); setParagraph({ spaceAfter: 0, spaceBefore: 0, lineHeight: '1' }); };
  const normalStyle = () => { chain().setParagraph().run(); setParagraph({ spaceAfter: null, spaceBefore: null, lineHeight: null }); };
  const styleBox = (label, css, run, active) => {
    const node = element('button', { type: 'button', class: 'word-style-box', style: css, onmousedown: (event) => event.preventDefault(), onclick: () => { run(); editor.commands.focus(); } }, label);
    controls.push(() => node.classList.toggle('on', Boolean(active())));
    commands.push({ title: label + ' style', run });
    return node;
  };
  const isNormal = () => editor.isActive('paragraph') && !attributeOf('lineHeight') && attributeOf('spaceAfter') == null;
  const isNoSpacing = () => editor.isActive('paragraph') && attributeOf('lineHeight') === '1' && attributeOf('spaceAfter') === 0;
  // Format painter: the next text selected gets the look of the text selected now.
  let painter = null;
  const painterButton = () => button('paint-brush', 'Format painter', () => { painter = painter ? null : { marks: (editor.state.selection.empty ? editor.state.selection.$from.marks() : editor.state.selection.$from.nodeAfter?.marks ?? []).filter((mark) => !['comment', 'insertion', 'deletion', 'link'].includes(mark.type.name)), attrs: { textAlign: attributeOf('textAlign'), lineHeight: attributeOf('lineHeight'), spaceBefore: attributeOf('spaceBefore'), spaceAfter: attributeOf('spaceAfter') } }; root.toggleAttribute('data-painting', Boolean(painter)); }, () => Boolean(painter));
  surface.addEventListener('pointerup', () => setTimeout(() => {
    if (!painter || editor.state.selection.empty) return;
    const { from, to } = editor.state.selection;
    const tr = editor.state.tr;
    for (const name of ['bold', 'italic', 'underline', 'strike', 'textStyle', 'highlight', 'subscript', 'superscript', 'code']) if (editor.schema.marks[name]) tr.removeMark(from, to, editor.schema.marks[name]);
    for (const mark of painter.marks) tr.addMark(from, to, mark);
    editor.view.dispatch(tr);
    setParagraph(painter.attrs);
    painter = null;
    root.removeAttribute('data-painting');
    refresh();
  }, 0));
  function changeCase(work) {
    const { from, to } = editor.state.selection;
    const tr = editor.state.tr;
    editor.state.doc.nodesBetween(from, to, (node, position) => { if (!node.isText) return; const start = Math.max(from, position), end = Math.min(to, position + node.nodeSize); const text = node.text.slice(start - position, end - position); tr.insertText(work(text), tr.mapping.map(start), tr.mapping.map(end)); });
    if (tr.steps.length) { tr.setSelection(editor.state.selection.constructor.create(tr.doc, from, Math.min(tr.doc.content.size, to))); editor.view.dispatch(tr); }
  }

  // ----- bookmarks -----
  const bookmarks = () => { const found = new Map(); editor.state.doc.descendants((node, position) => { const mark = node.marks?.find((entry) => entry.type.name === 'bookmark'); if (mark && !found.has(mark.attrs.name)) found.set(mark.attrs.name, position); }); return [...found].map(([name, position]) => ({ name, position })); };
  const goBookmark = (name) => { const target = bookmarks().find((entry) => entry.name === name); if (target) editor.chain().focus().setTextSelection(target.position).scrollIntoView().run(); return Boolean(target); };
  function setBookmark(name, from = editor.state.selection.from, to = editor.state.selection.to) {
    const tr = editor.state.tr;
    const type = editor.schema.marks.bookmark;
    editor.state.doc.descendants((node, position) => { const mark = node.marks?.find((entry) => entry.type === type && entry.attrs.name === name); if (mark) tr.removeMark(position, position + node.nodeSize, mark); });
    tr.addMark(from, to, type.create({ name }));
    editor.view.dispatch(tr);
  }
  async function addBookmark() {
    if (editor.state.selection.empty) { const $from = editor.state.selection.$from; editor.commands.setTextSelection({ from: $from.start(), to: $from.end() }); }
    if (editor.state.selection.empty) { await inform('Bookmark', 'Put the cursor in some text first.'); return; }
    const { from, to } = editor.state.selection;
    const name = (await question('Bookmark name'))?.trim().replace(/\s+/g, '_');
    if (name) setBookmark(name, from, to);
  }
  const removeBookmark = (name) => { const tr = editor.state.tr; editor.state.doc.descendants((node, position) => { const mark = node.marks?.find((entry) => entry.type.name === 'bookmark' && entry.attrs.name === name); if (mark) tr.removeMark(position, position + node.nodeSize, mark); }); editor.view.dispatch(tr); };
  surface.addEventListener('click', (event) => { const link = event.ctrlKey && event.target.closest?.('a[href]'); if (!link) return; event.preventDefault(); const href = link.getAttribute('href'); if (href.startsWith('#')) goBookmark(decodeURIComponent(href.slice(1))); else if (/^https?:/i.test(href)) window.relayTabs?.openBrowser?.(href); });
  // ----- dictation: Relay's own speech recognition, on this computer -----
  let speech = window.relayDictation?.state?.() ?? 'idle';
  const dictate = () => { if (!window.relayDictation) { void inform('Dictate', 'Dictation is not available.'); return; } window.relayDictation.toggle((text) => { const { from } = editor.state.selection; const before = editor.state.doc.textBetween(Math.max(0, from - 1), from, ' ', ' '); editor.chain().focus().insertContent((before && !/\s/.test(before) ? ' ' : '') + text.trim()).run(); }); };
  document.addEventListener('relay:dictation', (event) => { speech = event.detail; refresh(); });
  // ----- drawing: a canvas whose picture goes into the text -----
  function drawing(start = { color: '#000000', width: 3 }) {
    const width = Math.round(Math.min(620, pageDimensions(meta).width - px(meta.margins.left + meta.margins.right))), height = 320;
    const board = element('canvas', { width: width * 2, height: height * 2, style: 'width:' + width + 'px;height:' + height + 'px', class: 'word-drawing' });
    const strokes = [];
    let pen = { ...start };
    const paint = (context, dx = 0, dy = 0) => { context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, board.width, board.height); context.setTransform(2, 0, 0, 2, -dx * 2, -dy * 2); context.lineCap = context.lineJoin = 'round'; for (const stroke of strokes) { context.globalAlpha = stroke.marker ? 0.45 : 1; context.strokeStyle = stroke.color; context.lineWidth = stroke.width; context.beginPath(); stroke.points.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y))); if (stroke.points.length === 1) context.lineTo(stroke.points[0][0] + 0.1, stroke.points[0][1]); context.stroke(); } };
    const redraw = () => paint(board.getContext('2d'));
    const at = (event) => { const box = board.getBoundingClientRect(); return [((event.clientX - box.left) / box.width) * width, ((event.clientY - box.top) / box.height) * height]; };
    const near = (event) => { const [x, y] = at(event); const index = strokes.findLastIndex((stroke) => stroke.points.some(([a, b]) => Math.hypot(a - x, b - y) < 9)); if (index >= 0) { strokes.splice(index, 1); redraw(); } };
    let now = null;
    board.addEventListener('pointerdown', (event) => { try { board.setPointerCapture(event.pointerId); } catch { /* not a real pointer */ } if (pen.erase) { now = 'erase'; near(event); return; } now = { ...pen, points: [at(event)] }; strokes.push(now); redraw(); });
    board.addEventListener('pointermove', (event) => { if (now === 'erase') near(event); else if (now) { now.points.push(at(event)); redraw(); } });
    for (const type of ['pointerup', 'pointercancel']) board.addEventListener(type, () => { now = null; });
    const tools = [];
    const tool = (label, patch, icons) => { const node = element('button', { type: 'button', class: 'word-button', title: label, 'aria-label': label, onclick: () => { pen = patch; for (const other of tools) other.classList.toggle('on', other === node); } }, icons); tools.push(node); return node; };
    const dialog = element('dialog', { class: 'of-dialog word-drawing-dialog', onclose: () => { dialog.remove(); editor.commands.focus(); } });
    const insert = () => {
      if (!strokes.length) { dialog.close(); return; }
      const all = strokes.flatMap((stroke) => stroke.points.map(([x, y]) => [x, y, stroke.width]));
      const left = Math.max(0, Math.min(...all.map(([x, , w]) => x - w)) - 2), topEdge = Math.max(0, Math.min(...all.map(([, y, w]) => y - w)) - 2), right = Math.min(width, Math.max(...all.map(([x, , w]) => x + w)) + 2), bottom = Math.min(height, Math.max(...all.map(([, y, w]) => y + w)) + 2);
      const out = document.createElement('canvas');
      out.width = Math.max(2, Math.round((right - left) * 2)); out.height = Math.max(2, Math.round((bottom - topEdge) * 2));
      paint(out.getContext('2d'), left, topEdge);
      chain().setImage({ src: out.toDataURL('image/png'), width: Math.round(right - left), height: Math.round(bottom - topEdge), alt: 'Drawing' }).run();
      dialog.close();
    };
    dialog.append(element('h2', {}, 'Drawing'), element('div', { class: 'word-drawing-tools' }, tool('Black pen', { color: '#000000', width: 3 }, glyph('pen', { bar: '#000000' })), tool('Red pen', { color: '#E3242B', width: 3 }, glyph('pen', { bar: '#E3242B' })), tool('Blue pen', { color: '#0070C0', width: 3 }, glyph('pen', { bar: '#0070C0' })), tool('Highlighter', { color: '#FFE44D', width: 16, marker: true }, glyph('highlight', { accent: yellow, clip: [0, 12, 20, 8] })), tool('Eraser', { erase: true }, glyph('eraser', { accent: purple, clip: [0, 8, 20, 12] })),
      element('input', { type: 'color', class: 'word-drawing-color', title: 'Colour', value: start.color, oninput: (event) => { pen = { ...(pen.erase ? { width: 3 } : pen), color: event.target.value }; } }), element('input', { type: 'range', min: 1, max: 24, value: 3, title: 'Width', oninput: (event) => { pen = { ...(pen.erase ? { color: '#000000' } : pen), width: Number(event.target.value) }; } }), element('button', { type: 'button', class: 'word-button', title: 'Undo', onclick: () => { strokes.pop(); redraw(); } }, glyph('arrow_undo'))),
      board, element('div', { class: 'of-dialog-buttons' }, element('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), element('button', { type: 'button', class: 'primary', onclick: insert }, 'Insert')));
    dialog.style.setProperty('--accent', '#2461ca');
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    tools[0].classList.add('on');
    document.body.append(dialog);
    dialog.showModal();
  }
  // ----- comments -----
  meta.comments = structuredClone(meta.comments ?? {});
  const author = 'You';
  const commentPane = element('aside', { class: 'word-comments', hidden: true });
  const commentRange = (id) => { let range = null; editor.state.doc.descendants((node, position) => { if (node.marks?.some((mark) => mark.type.name === 'comment' && mark.attrs.id === id)) range = { from: range?.from ?? position, to: position + node.nodeSize }; }); return range; };
  const shownComments = () => Object.entries(meta.comments).map(([id, entry]) => ({ id, entry, range: commentRange(id) })).filter((item) => item.range).toSorted((a, b) => a.range.from - b.range.from);
  async function addComment() {
    if (editor.state.selection.empty) { const $from = editor.state.selection.$from; editor.commands.setTextSelection({ from: $from.start(), to: $from.end() }); }
    const { from, to } = editor.state.selection;
    if (from === to) { await inform('Comment', 'Select the text to comment on.'); return; }
    const text = await question('New comment');
    if (!text?.trim()) return;
    const id = 'c' + Date.now().toString(36);
    meta.comments[id] = { text: text.trim(), author, date: new Date().toISOString(), replies: [] };
    editor.chain().focus().setTextSelection({ from, to }).setMark('comment', { id }).run();
    commentPane.hidden = false;
    drawComments(); notify();
  }
  function removeComment(id) { const range = commentRange(id); delete meta.comments[id]; if (range) { const tr = editor.state.tr; const type = editor.schema.marks.comment; editor.state.doc.nodesBetween(range.from, range.to, (node, position) => { const mark = node.marks?.find((item) => item.type === type && item.attrs.id === id); if (mark) tr.removeMark(Math.max(range.from, position), Math.min(range.to, position + node.nodeSize), mark); }); editor.view.dispatch(tr); } drawComments(); notify(); }
  const goComment = (step) => { const list = shownComments(); if (!list.length) return; const caret = editor.state.selection.from; const next = step > 0 ? list.find((item) => item.range.from > caret) ?? list[0] : list.findLast((item) => item.range.from < caret) ?? list.at(-1); editor.chain().focus().setTextSelection(next.range.from).scrollIntoView().run(); commentPane.hidden = false; drawComments(); };
  function drawComments() {
    if (commentPane.hidden) return;
    const list = shownComments();
    commentPane.replaceChildren(element('h3', {}, 'Comments'), ...(list.length ? list.map(({ id, entry, range }) => element('div', { class: 'word-comment-card' + (entry.resolved ? ' resolved' : ''), onclick: (event) => { if (!event.target.closest('button')) editor.chain().focus().setTextSelection(range.from).scrollIntoView().run(); } },
      element('strong', {}, entry.author || 'Author'), element('time', {}, entry.date ? new Date(entry.date).toLocaleString('en-GB') : ''), element('blockquote', {}, editor.state.doc.textBetween(range.from, range.to, ' ').slice(0, 90)), element('p', {}, entry.text), ...(entry.replies ?? []).map((reply) => element('p', { class: 'word-reply' }, (reply.author ? reply.author + ': ' : '') + reply.text)),
      element('div', { class: 'word-comment-actions' }, element('button', { type: 'button', onclick: async () => { const text = await question('Reply'); if (text?.trim()) { (entry.replies ??= []).push({ text: text.trim(), author, date: new Date().toISOString() }); drawComments(); notify(); } } }, 'Reply'), element('button', { type: 'button', onclick: () => { entry.resolved = !entry.resolved; drawComments(); notify(); } }, entry.resolved ? 'Reopen' : 'Resolve'), element('button', { type: 'button', onclick: () => removeComment(id) }, 'Delete')))) : [element('p', {}, 'No comments. Select text and choose New Comment.')]));
  }
  listeners.add(() => drawComments());
  // ----- tracked changes -----
  // Replaces a piece of the text as a tracked change of someone.
  function trackedReplace(from, to, content, by = 'AI') {
    const tracking = editor.storage.trackChanges;
    const before = { on: tracking.on, author: tracking.author };
    tracking.on = true; tracking.author = by;
    try {
      const $from = editor.state.doc.resolve(from), $to = editor.state.doc.resolve(to);
      const single = content.length === 1 && content[0].type === 'paragraph';
      if (single && $from.sameParent($to) && $from.parent.isTextblock) editor.chain().insertContentAt({ from, to }, content[0].content ?? [], { updateSelection: false }).run();
      else {
        // the new paragraphs after the old ones, then the old ones struck out
        const end = $to.depth ? $to.after(1) : to, start = $from.depth ? $from.before(1) : from;
        editor.chain().insertContentAt(end, content, { updateSelection: false }).run();
        const last = editor.state.doc.resolve(end - 1);
        const tr = editor.state.tr.setMeta('trackChanges$', true);
        const date = new Date().toISOString();
        tr.setMeta('preventUpdate', true);
        tr.addMark(start, end, editor.schema.marks.deletion.create({ author: by, date }));
        editor.state.doc.nodesBetween(start, end, (node, position) => { if (node.isTextblock && 'paraMark' in node.attrs) tr.setNodeAttribute(position, 'paraMark', { type: 'deletion', author: by, date }); });
        void last;
        editor.view.dispatch(tr);
      }
    } finally { tracking.on = before.on; tracking.author = before.author; }
    notify();
  }
  const selectionInfo = () => { const { from, to, empty } = editor.state.selection; const first = editor.state.selection.$from.index(0) + 1, last = editor.state.selection.$to.index(0) + 1; return { from, to, from_block: first, to_block: last, text: empty ? '' : editor.state.doc.textBetween(from, to, '\n', ' ') }; };
  const setTracking = (value) => { editor.storage.trackChanges.on = value; refresh(); };
  const changeHere = () => { const { from, to } = editor.state.selection; return listChanges(editor).filter((change) => change.from <= to && change.to >= from); };
  const settle = (accept, all) => { const list = all ? undefined : changeHere(); if (list && !list.length) { nextChange(1); return; } settleChanges(editor, accept, list); if (!all) nextChange(1); };
  const nextChange = (step) => { const list = listChanges(editor); if (!list.length) return; const caret = editor.state.selection.from; const next = step > 0 ? list.find((change) => change.from > caret) ?? list[0] : list.findLast((change) => change.from < caret) ?? list.at(-1); editor.chain().focus().setTextSelection({ from: next.from, to: next.to }).scrollIntoView().run(); };
  async function editNote(position, node) { const text = await question(node.attrs.kind === 'endnote' ? 'Endnote' : 'Footnote', node.attrs.text); if (text !== null) editor.view.dispatch(text.trim() ? editor.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, text: text.trim() }) : editor.state.tr.delete(position, position + node.nodeSize)); }
  surface.addEventListener('dblclick', (event) => { const node = event.target.closest?.('.word-note'); if (!node) return; const position = editor.view.posAtDOM(node, 0); const found = editor.state.doc.nodeAt(position) ?? editor.state.doc.nodeAt(position - 1); if (found?.type.name === 'note') void editNote(editor.state.doc.nodeAt(position) === found ? position : position - 1, found); });
  const exportPdf = async () => { const { width, height } = pageDimensions(meta); const clean = surface.cloneNode(true); clean.querySelectorAll('.word-page-gap').forEach((node) => node.remove()); clean.querySelectorAll('.word-contents > *').forEach((node) => { node.style.marginTop = ''; }); clean.querySelectorAll('[contenteditable]').forEach((node) => node.removeAttribute('contenteditable')); await window.relayOfficeFiles.pdf({ title: container.dataset?.title || initial.title || 'Document', html: clean.innerHTML, kind: 'doc', style: surface.getAttribute('style') ?? '', page: { width: width / 96, height: height / 96, margins: Object.fromEntries(Object.entries(meta.margins).map(([side, cm]) => [side, cm / 2.54])), header: meta.header, footer: meta.footer, numbers: meta.pageNumbers, background: meta.pageColor } }); };

  const homeRow = element('div', { class: 'word-flat' },
    button('arrow-u-up-left', 'Undo (Ctrl+Z)', () => chain().undo().run()), button('arrow-u-up-right', 'Redo (Ctrl+Y)', () => chain().redo().run()), sep(),
    button('clipboard-text', 'Paste', async () => { try { const pasted = await navigator.clipboard.readText(); if (pasted) chain().insertContent(pasted).run(); } catch { /* the clipboard is not readable */ } }),
    painterButton(),
    button('scissors', 'Cut', () => document.execCommand('cut')), button('copy', 'Copy', () => document.execCommand('copy')), sep(),
    select('Font', fonts.map((name) => [name, name, `font-family:'${name}'`]), () => (editor.getAttributes('textStyle').fontFamily ?? 'Calibri').split(',')[0].replace(/["']/g, ''), (value) => chain().setFontFamily(value).run(), 150),
    select('Size', sizes.map((size) => [String(size), String(size)]), () => String(sizeNow()), (value) => chain().setFontSize(value + 'pt').run(), 64),
    button('text-grow', 'Increase font size', () => chain().setFontSize(Math.min(96, sizeNow() + 1) + 'pt').run()), button('text-shrink', 'Decrease font size', () => chain().setFontSize(Math.max(6, sizeNow() - 1) + 'pt').run()),
    button('text-b', 'Bold (Ctrl+B)', () => chain().toggleBold().run(), () => editor.isActive('bold')),
    button('text-italic', 'Italic (Ctrl+I)', () => chain().toggleItalic().run(), () => editor.isActive('italic')),
    button('text-underline', 'Underline (Ctrl+U)', () => chain().toggleUnderline().run(), () => editor.isActive('underline')),
    colorButton('highlighter', 'Highlight', (color) => (color ? chain().setHighlight({ color }).run() : chain().unsetHighlight().run()), 'No colour', '#FFFF00'),
    colorButton('text-a-underline', 'Font colour', (color) => (color ? chain().setColor(color).run() : chain().unsetColor().run()), 'Automatic', '#FF0000'),
    button('eraser', 'Clear formatting', clearFormat),
    dropdown('text-aa', 'Change case', () => [['Sentence case', (t) => t.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())], ['lowercase', (t) => t.toLowerCase()], ['UPPERCASE', (t) => t.toUpperCase()], ['Capitalise Each Word', (t) => t.toLowerCase().replace(/(^|[\s\-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())], ['tOGGLE cASE', (t) => [...t].map((char) => (char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase())).join('')]].map(([label, work]) => ({ label, run: () => changeCase(work) }))),
    dropdown('dots-three', 'More font options', () => [
      { label: 'Strikethrough', icon: 'text-strikethrough', active: editor.isActive('strike'), run: () => chain().toggleStrike().run() },
      { label: 'Subscript', icon: 'text-subscript', active: editor.isActive('subscript'), run: () => chain().toggleSubscript().run() },
      { label: 'Superscript', icon: 'text-superscript', active: editor.isActive('superscript'), run: () => chain().toggleSuperscript().run() }]),
    sep(),
    dropdown('list-bullets', 'Bullets', () => [{ label: 'Bullet list', icon: 'list-bullets', active: editor.isActive('bulletList'), run: () => chain().toggleBulletList().run() }, { label: 'Quote', icon: 'quotes', active: editor.isActive('blockquote'), run: () => chain().toggleBlockquote().run() }]),
    dropdown('list-numbers', 'Numbering', () => [{ label: 'Numbered list', icon: 'list-numbers', active: editor.isActive('orderedList'), run: () => chain().toggleOrderedList().run() }]),
    button('list-checks', 'Checklist', () => chain().toggleTaskList().run(), () => editor.isActive('taskList')),
    button('text-outdent', 'Decrease indent', () => { const item = editor.isActive('taskItem') ? 'taskItem' : 'listItem'; if (editor.isActive(item)) chain().liftListItem(item).run(); else setParagraph({ indentLeft: Math.max(0, (attributeOf('indentLeft') ?? 0) - 48) || null }); }),
    button('text-indent', 'Increase indent', () => { const item = editor.isActive('taskItem') ? 'taskItem' : 'listItem'; if (editor.isActive(item)) chain().sinkListItem(item).run(); else setParagraph({ indentLeft: (attributeOf('indentLeft') ?? 0) + 48 }); }),
    dropdown('text-align-left', 'Alignment', () => [
      { label: 'Align left', icon: 'text-align-left', active: editor.isActive({ textAlign: 'left' }), run: () => chain().setTextAlign('left').run() },
      { label: 'Centre', icon: 'text-align-center', active: editor.isActive({ textAlign: 'center' }), run: () => chain().setTextAlign('center').run() },
      { label: 'Align right', icon: 'text-align-right', active: editor.isActive({ textAlign: 'right' }), run: () => chain().setTextAlign('right').run() },
      { label: 'Justify', icon: 'text-align-justify', active: editor.isActive({ textAlign: 'justify' }), run: () => chain().setTextAlign('justify').run() }]),
    dropdown('arrows-vertical', 'Line and paragraph spacing', () => ['1', '1.15', '1.5', '2', '3'].map((value) => ({ label: 'Line spacing ' + value, active: attributeOf('lineHeight') === value, run: () => setParagraph({ lineHeight: value }) }))
      .concat(['-', { label: 'Space before paragraph (12 pt)', run: () => setParagraph({ spaceBefore: 12 }) }, { label: 'Space after paragraph (12 pt)', run: () => setParagraph({ spaceAfter: 12 }) }, { label: 'Remove paragraph spacing', run: () => setParagraph({ spaceBefore: 0, spaceAfter: 0 }) }])),
    dropdown('square', 'Borders', () => [[null, 'No border'], ['bottom', 'Bottom border'], ['top', 'Top border'], ['left', 'Left border'], ['box', 'Box']].map(([value, label]) => ({ label, active: (attributeOf('borders') ?? null) === value, run: () => setParagraph({ borders: value }) }))),
    colorButton('paint-bucket', 'Shading', (color) => { if (editor.isActive('table')) chain().setCellAttribute('backgroundColor', color).run(); else setParagraph({ shading: color }); }, 'No colour', '#FFC000'),
    sep(),
    element('div', { class: 'word-gallery' },
      styleBox('Normal', 'font:11pt Calibri', normalStyle, isNormal), styleBox('No Spacing', 'font:11pt Calibri', noSpacing, isNoSpacing),
      styleBox('Heading 1', "font:16pt 'Calibri Light'; color:#8ab4ff", () => chain().setHeading({ level: 1 }).run(), () => editor.isActive('heading', { level: 1 })),
      select('More styles', [['p', 'Normal'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'], ['h5', 'Heading 5'], ['h6', 'Heading 6'], ['quote', 'Quote'], ['code', 'Code']], styleValue, applyStyle, 30)),
    sep(),
    button('magnifying-glass', 'Find (Ctrl+F)', openFind, null, 'Find'),
    button('microphone', 'Dictate (click, speak, click again)', dictate, () => speech === 'recording', 'Dictate'),
    button('spell-check', 'Editor: spelling', () => { const area = surface.firstElementChild; area.setAttribute('spellcheck', String(area.getAttribute('spellcheck') !== 'true')); }, () => surface.firstElementChild?.getAttribute('spellcheck') === 'true', 'Editor'));
  // ----- the other tabs: one flat row each, like Word on the web -----
  const number = (title, read, apply, { min = 0, max = 999, step = 1, width = 64 } = {}) => {
    const input = element('input', { type: 'number', class: 'word-input word-number', title, 'aria-label': title, min, max, step, style: `width:${width}px`, onchange: () => { const value = Number(input.value); if (Number.isFinite(value)) apply(Math.min(max, Math.max(min, value))); editor.commands.focus(); } });
    controls.push(() => { if (document.activeElement !== input) input.value = String(Math.round((read() ?? 0) * 100) / 100); });
    return input;
  };
  const labelled = (text, node) => element('label', { class: 'word-labelled' }, element('span', {}, text), node);
  const relayout = () => { layoutPage(); notify(); };
  const marginNow = () => Object.entries(marginPresets).find(([, v]) => v[0] === meta.margins.top && v[1] === meta.margins.bottom && v[2] === meta.margins.left && v[3] === meta.margins.right)?.[0];
  const setMargins = (top, bottom, left, right) => { meta.margins = { top, bottom, left, right }; relayout(); };
  const customMargins = async () => {
    const answer = await question('Margins in cm: top, bottom, left, right', [meta.margins.top, meta.margins.bottom, meta.margins.left, meta.margins.right].map((v) => Math.round(v * 100) / 100).join(', '));
    if (answer === null) return;
    const parts = answer.split(/[,;\s]+/).filter(Boolean).map(Number);
    if (parts.length === 4 && parts.every((v) => Number.isFinite(v) && v >= 0 && v <= 10)) setMargins(...parts);
    else void inform('Word', 'Enter four numbers, for example 2.54, 2.54, 2, 2.');
  };
  const tableGrid = () => {
    const menu = element('div', { class: 'word-menu word-grid-menu', hidden: true });
    const label = element('div', { class: 'word-grid-label' }, 'Insert table');
    const cells = [];
    for (let row = 1; row <= 8; row += 1) for (let column = 1; column <= 10; column += 1) {
      const cell = element('button', { type: 'button', class: 'word-grid-cell', 'aria-label': `${row} by ${column}`, onmousedown: (event) => event.preventDefault(),
        onmouseenter: () => { label.textContent = `${column} × ${row}`; for (const other of cells) other.node.classList.toggle('on', other.row <= row && other.column <= column); },
        onclick: () => { menu.hidden = true; chain().insertTable({ rows: row, cols: column, withHeaderRow: true }).run(); } });
      cells.push({ node: cell, row, column });
    }
    menu.append(label, element('div', { class: 'word-grid' }, ...cells.map((cell) => cell.node)),
      element('button', { type: 'button', class: 'word-menu-item', onclick: () => { menu.hidden = true; tablePicker(); } }, icon('table'), element('span', {}, 'Insert table…')));
    const node = element('button', { type: 'button', class: 'word-button', 'data-icon': 'table', title: 'Insert a table', onmousedown: (event) => event.preventDefault(), onclick: () => { menu.hidden = !menu.hidden; } }, icon('table'), element('span', {}, 'Table'), icon('caret-down'));
    const wrapper = element('div', { class: 'word-dropdown' }, node, menu);
    closers.push((event) => { if (!wrapper.contains(event.target)) menu.hidden = true; });
    commands.push({ title: 'Insert a table', run: () => node.click() });
    return wrapper;
  };
  const tableMenu = () => dropdown('rows-plus-bottom', 'Table layout', () => [
    { label: 'Insert row above', icon: 'rows-plus-top', run: () => chain().addRowBefore().run() }, { label: 'Insert row below', icon: 'rows-plus-bottom', run: () => chain().addRowAfter().run() },
    { label: 'Insert column left', icon: 'columns-plus-left', run: () => chain().addColumnBefore().run() }, { label: 'Insert column right', icon: 'columns-plus-right', run: () => chain().addColumnAfter().run() }, '-',
    { label: 'Delete row', icon: 'selection-slash', run: () => chain().deleteRow().run() }, { label: 'Delete column', icon: 'column', run: () => chain().deleteColumn().run() }, { label: 'Delete table', icon: 'trash', run: () => chain().deleteTable().run() }, '-',
    { label: 'Merge or split cells', icon: 'squares-four', run: () => chain().mergeOrSplit().run() }, { label: 'Header row on/off', icon: 'rows', run: () => chain().toggleHeaderRow().run() }, { label: 'Header column on/off', icon: 'columns', run: () => chain().toggleHeaderColumn().run() }], 'Table layout');
  const fromWeb = async () => { const src = await question('Picture address (https://… or a data address)'); if (src && /^(https?:|data:image\/)/i.test(src.trim())) chain().setImage({ src: src.trim() }).run(); };
  const symbols = ['©', '®', '™', '€', '£', '¥', '§', '¶', '°', '±', '×', '÷', '–', '—', '…', '•', '←', '→', '↑', '↓', '≠', '≤', '≥', '≈', '∞', 'µ', 'π', '√', '½', '¼', '¾', '✓'];
  const symbolMenu = () => {
    const menu = element('div', { class: 'word-menu word-symbol-menu', hidden: true }, element('div', { class: 'word-grid word-symbol-grid' }, ...symbols.map((text) => element('button', { type: 'button', class: 'word-grid-cell word-symbol', onmousedown: (event) => event.preventDefault(), onclick: () => { menu.hidden = true; chain().insertContent(text).run(); } }, text))));
    const node = element('button', { type: 'button', class: 'word-button', 'data-icon': 'omega', title: 'Symbol', onmousedown: (event) => event.preventDefault(), onclick: () => { menu.hidden = !menu.hidden; } }, icon('omega'), element('span', {}, 'Symbol'), icon('caret-down'));
    const wrapper = element('div', { class: 'word-dropdown' }, node, menu);
    closers.push((event) => { if (!wrapper.contains(event.target)) menu.hidden = true; });
    return wrapper;
  };
  const dateText = () => new Date().toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' });
  const headings = () => { const items = []; editor.state.doc.descendants((node) => { if (node.type.name === 'heading' && node.textContent.trim()) items.push({ level: node.attrs.level, text: node.textContent }); }); return items; };
  const insertContents = () => { const { $from } = editor.state.selection; editor.chain().focus().insertContentAt($from.depth ? $from.before(1) : $from.pos, { type: 'contents' }).run(); };
  const statistics = () => {
    const all = editor.getText();
    const words = (all.trim().match(/\S+/g) ?? []).length;
    const paragraphs = editor.state.doc.childCount;
    void inform('Word', `Pages (approx.): ${Math.max(1, Math.ceil(surface.offsetHeight / (pageDimensions(meta).height - px(meta.margins.top + meta.margins.bottom))))}\nWords: ${words}\nCharacters (with spaces): ${all.length}\nCharacters (no spaces): ${all.replace(/\s/g, '').length}\nParagraphs: ${paragraphs}`);
  };
  async function insertNote(kind) { const { from } = editor.state.selection; const text = await question(kind === 'endnote' ? 'Endnote text' : 'Footnote text'); if (text?.trim()) editor.chain().focus().setTextSelection(from).insertContent({ type: 'note', attrs: { text: text.trim(), kind } }).run(); }
  const accessibility = () => { const problems = []; let last = 0; editor.state.doc.descendants((node) => { if (node.type.name === 'image' && !node.attrs.alt) problems.push('A picture without alt text'); if (node.type.name === 'heading') { if (last && node.attrs.level > last + 1) problems.push('Heading level skipped before: ' + node.textContent.slice(0, 40)); last = node.attrs.level; } if (node.type.name === 'table' && !node.firstChild?.firstChild?.type.name.includes('Header')) problems.push('A table without a header row'); }); void inform('Accessibility', problems.length ? problems.slice(0, 15).join('\n') : 'No problems found.'); };
  let reading = false;
  const setReading = (on) => { reading = on; editor.setEditable(!on); root.toggleAttribute('data-reading', on); };

  const emojis = ['😀', '😂', '😊', '😍', '😎', '🤔', '😢', '😡', '👍', '👎', '👏', '🙏', '💪', '🎉', '🔥', '⭐', '❤️', '💡', '✅', '❌', '⚠️', '📌', '📎', '📅', '📈', '📉', '🚀', '🏆', '🌍', '☀️', '☕', '🍕'];
  const emojiMenu = () => {
    const menu = element('div', { class: 'word-menu word-symbol-menu', hidden: true }, element('div', { class: 'word-grid word-symbol-grid' }, ...emojis.map((text) => element('button', { type: 'button', class: 'word-grid-cell word-symbol', onmousedown: (event) => event.preventDefault(), onclick: () => { menu.hidden = true; chain().insertContent(text).run(); editor.commands.focus(); } }, text))));
    const node = element('button', { type: 'button', class: 'word-button', 'data-icon': 'smiley', title: 'Emoji', onmousedown: (event) => event.preventDefault(), onclick: () => { menu.hidden = !menu.hidden; } }, icon('smiley'), element('span', {}, 'Emoji'), icon('caret-down'));
    const wrapper = element('div', { class: 'word-dropdown' }, node, menu);
    closers.push((event) => { if (!wrapper.contains(event.target)) menu.hidden = true; });
    return wrapper;
  };
  const colourPicker = (name, title, label, apply, start) => {
    const input = element('input', { type: 'color', class: 'word-color', title, 'aria-label': title, value: start, oninput: () => apply(input.value) });
    return element('label', { class: 'word-button', 'data-icon': name, title }, icon(name), element('span', {}, label), input);
  };
  const equations = [['Fraction', 'a/b'], ['Square root', '√x'], ['Power', 'x²'], ['Sum', 'Σ x'], ['Integral', '∫ f(x) dx'], ['Pythagoras', 'a² + b² = c²'], ['Quadratic formula', 'x = (−b ± √(b² − 4ac)) / 2a'], ['Euler', 'e^(iπ) + 1 = 0']];
  const headerFooter = async () => {
    const head = await question('Header text (empty removes it)', meta.header);
    if (head === null) return;
    const foot = await question('Footer text (empty removes it)', meta.footer);
    if (foot === null) return;
    meta.header = head; meta.footer = foot; relayout();
  };
  const lineNumbers = () => { meta.lineNumbers = !meta.lineNumbers; surface.toggleAttribute('data-line-numbers', Boolean(meta.lineNumbers)); notify(); };
  const pageNumberMenu = () => dropdown('hash', 'Page numbers', () => [{ label: 'Bottom of page (centre)', icon: 'hash', active: Boolean(meta.pageNumbers), run: () => { meta.pageNumbers = true; relayout(); } }, { label: 'Remove page numbers', icon: 'x', active: !meta.pageNumbers, run: () => { meta.pageNumbers = false; relayout(); } }], 'Page Numbers');

  const layout = [element('div', { class: 'word-flat' },
    dropdown('frame-corners', 'Margins', () => Object.keys(marginPresets).map((name) => ({ label: `${name}   (${marginPresets[name].map((v) => Math.round(v * 100) / 100).join(' / ')} cm)`, active: marginNow() === name, run: () => setMargins(...marginPresets[name]) })).concat(['-', { label: 'Custom margins…', icon: 'ruler', run: customMargins }]), 'Margins'),
    dropdown('device-mobile', 'Orientation', () => [{ label: 'Portrait', icon: 'file', active: meta.orientation === 'portrait', run: () => { meta.orientation = 'portrait'; relayout(); } }, { label: 'Landscape', icon: 'rectangle', active: meta.orientation === 'landscape', run: () => { meta.orientation = 'landscape'; relayout(); } }], 'Orientation'),
    dropdown('file-text', 'Page size', () => Object.keys(pageSizes).map((name) => ({ label: `${name}   (${Math.round(pageSizes[name].width / 56.7) / 10} × ${Math.round(pageSizes[name].height / 56.7) / 10} cm)`, active: meta.pageSize === name, run: () => { meta.pageSize = name; relayout(); } })), 'Size'),
    dropdown('columns', 'Columns', () => [['One', 1], ['Two', 2], ['Three', 3]].map(([label, count]) => ({ label, icon: 'columns', active: (meta.columns ?? 1) === count, run: () => { meta.columns = count; relayout(); } })), 'Columns'),
    dropdown('file-dashed', 'Breaks', () => [{ label: 'Page break', icon: 'file-dashed', run: () => chain().insertContent({ type: 'pageBreak' }).run() }], 'Breaks'),
    button('list-numbers', 'Line numbers (screen)', lineNumbers, () => Boolean(meta.lineNumbers), 'Line Numbers'),
    sep(),
    labelled('Indent Left', number('Indent left (cm)', () => (attributeOf('indentLeft') ?? 0) / 37.7953, (value) => setParagraph({ indentLeft: Math.round(value * 37.7953) || null }), { max: 20, step: 0.25 })),
    labelled('Indent Right', number('Indent right (cm)', () => (attributeOf('indentRight') ?? 0) / 37.7953, (value) => setParagraph({ indentRight: Math.round(value * 37.7953) || null }), { max: 20, step: 0.25 })),
    sep(),
    labelled('Spacing Before', number('Spacing before (pt)', () => attributeOf('spaceBefore') ?? 0, (value) => setParagraph({ spaceBefore: value }), { max: 200, step: 2 })),
    labelled('Spacing After', number('Spacing after (pt)', () => attributeOf('spaceAfter') ?? 8, (value) => setParagraph({ spaceAfter: value }), { max: 200, step: 2 })),
    sep(),
    dropdown('frame-corners', 'Page borders', () => [{ label: 'None', active: !meta.pageBorders, run: () => { meta.pageBorders = false; relayout(); } }, { label: 'Box', icon: 'square', active: Boolean(meta.pageBorders), run: () => { meta.pageBorders = true; relayout(); } }], 'Page Borders'),
    colourPicker('paint-bucket', 'Page colour', 'Page Colour', (value) => { meta.pageColor = value; relayout(); }, meta.pageColor || '#ffffff'))];

  const insert = [element('div', { class: 'word-flat' },
    button('file-dashed', 'Page break', () => chain().insertContent({ type: 'pageBreak' }).run(), null, 'Page Break'),
    tableGrid(), tableMenu(),
    dropdown('image', 'Picture', () => [{ label: 'From this device…', icon: 'desktop', run: chooseImage }, { label: 'From a web address…', icon: 'globe', run: fromWeb }], 'Picture'),
    dropdown('link', 'Link', () => [{ label: 'Insert link…', icon: 'link', hint: 'Ctrl+K', run: setLink }, { label: 'Remove link', icon: 'link-break', run: () => chain().extendMarkRange('link').unsetLink().run() }], 'Link'),
    dropdown('bookmark', 'Bookmark', () => [{ label: 'Add bookmark…', icon: 'bookmark', run: addBookmark }, ...(bookmarks().length ? ['-'] : []), ...bookmarks().map(({ name }) => ({ label: 'Go to ' + name, run: () => goBookmark(name) })), ...(bookmarks().length ? ['-'] : []), ...bookmarks().map(({ name }) => ({ label: 'Link the selection to ' + name, run: () => chain().setLink({ href: '#' + name }).run() })), ...(bookmarks().length ? ['-'] : []), ...bookmarks().map(({ name }) => ({ label: 'Remove ' + name, run: () => removeBookmark(name) }))], 'Bookmark'),
    button('list-dashes', 'Table of contents', insertContents, null, 'Table of Contents'),
    button('chat-plus', 'New comment', addComment, null, 'New Comment'),
    button('note-pencil', 'Header and footer text', headerFooter, null, 'Header & Footer'),
    pageNumberMenu(),
    dropdown('function', 'Equation', () => equations.map(([label, text]) => ({ label: `${label}   ${text}`, run: () => chain().insertContent(text).run() })), 'Equation'),
    symbolMenu(), emojiMenu(), sep(),
    button('minus', 'Horizontal line', () => chain().setHorizontalRule().run(), null, 'Line'),
    button('quotes', 'Quote', () => chain().toggleBlockquote().run(), () => editor.isActive('blockquote'), 'Quote'),
    button('code-block', 'Code block', () => chain().toggleCodeBlock().run(), () => editor.isActive('codeBlock'), 'Code'),
    button('calendar-blank', 'Date', () => chain().insertContent(dateText()).run(), null, 'Date'),
    button('clock', 'Date and time', () => chain().insertContent(new Date().toLocaleString('en-GB')).run(), null, 'Time'))];

  const references = [element('div', { class: 'word-flat' },
    button('list-dashes', 'Insert a table of contents made of the headings', insertContents, null, 'Table of Contents'),
    button('text-t', 'Insert a footnote', () => insertNote('footnote'), null, 'Insert Footnote'),
    button('file-text', 'Insert an endnote', () => insertNote('endnote'), null, 'Insert Endnote'),
    button('text-t', 'Insert a caption line', () => chain().insertContent({ type: 'paragraph', attrs: { textAlign: 'center' }, content: [{ type: 'text', text: 'Figure 1. Caption', marks: [{ type: 'italic' }, { type: 'textStyle', attrs: { fontSize: '9pt', color: '#44546A' } }] }] }).run(), null, 'Caption'),
    button('quotes', 'Insert a citation', async () => { const source = await question('Citation (author, year)'); if (source) chain().insertContent(`(${source})`).run(); }, null, 'Citations'),
    button('sidebar-simple', 'Navigation pane', () => navButton.click(), null, 'Navigation'))];

  const review = [element('div', { class: 'word-flat' },
    button('spell-check', 'Spelling and grammar', () => { const area = surface.firstElementChild; area.setAttribute('spellcheck', String(area.getAttribute('spellcheck') !== 'true')); }, () => surface.firstElementChild?.getAttribute('spellcheck') === 'true', 'Spelling & Grammar'),
    select('Language', [['en', 'English'], ['pl', 'Polski'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['it', 'Italiano'], ['cs', 'Čeština'], ['uk', 'Українська']], () => surface.firstElementChild?.getAttribute('lang') ?? 'en', (value) => surface.firstElementChild?.setAttribute('lang', value), 120),
    button('text-aa', 'Word count', statistics, null, 'Word Count'),
    button('accessibility', 'Check accessibility', accessibility, null, 'Check Accessibility'), sep(),
    button('chat-plus', 'New comment', addComment, null, 'New Comment'), button('caret-up', 'Previous comment', () => goComment(-1)), button('caret-down', 'Next comment', () => goComment(1)), button('chat', 'Show comments', () => { commentPane.hidden = !commentPane.hidden; drawComments(); }, () => !commentPane.hidden, 'Show Comments'), sep(),
    button('pencil-line', 'Track changes', () => setTracking(!editor.storage.trackChanges.on), () => editor.storage.trackChanges.on, 'Track Changes'),
    dropdown('check', 'Accept', () => [{ label: 'Accept this change', run: () => settle(true) }, { label: 'Accept all changes', run: () => settle(true, true) }], 'Accept'), dropdown('x', 'Reject', () => [{ label: 'Reject this change', run: () => settle(false) }, { label: 'Reject all changes', run: () => settle(false, true) }], 'Reject'))];

  const view = [element('div', { class: 'word-flat' },
    button('files', 'Separate pages', () => { separate = !separate; layoutPage(); }, () => separate, 'Separate Pages'),     button('eye', 'Read-only mode', () => setReading(!reading), () => reading, 'Reading View'), sep(),
    button('magnifying-glass-minus', 'Zoom out', () => { zoom = Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10); layoutPage(); }),
    element('span', { class: 'word-zoom' }, '100%'),
    button('magnifying-glass-plus', 'Zoom in', () => { zoom = Math.min(2, Math.round((zoom + 0.1) * 10) / 10); layoutPage(); }),
    button('number-circle-one', '100%', () => { zoom = 1; layoutPage(); }, null, '100%'),
    button('arrows-in-line-horizontal', 'Page width', () => { zoom = Math.min(2, Math.max(0.5, Math.round(((stage.clientWidth - 48) / page.offsetWidth) * 10) / 10)); layoutPage(); }, null, 'Page Width'), sep(),
    button('ruler', 'Ruler', () => { ruler.hidden = !ruler.hidden; drawRuler(); }, () => !ruler.hidden, 'Ruler'),
    button('sidebar-simple', 'Navigation pane', () => navButton.click(), null, 'Navigation'),
    button('note-pencil', 'Header and footer text', headerFooter, null, 'Header & Footer'), sep(),
    button('moon', 'Dark page', () => { root.toggleAttribute('data-page-dark'); }, () => root.hasAttribute('data-page-dark'), 'Dark Mode'),
    button('sun', 'Switch page background', () => { root.toggleAttribute('data-page-dark'); }, null, 'Switch Background'))];

  const draw = [element('div', { class: 'word-flat' }, ...[['#000000', 'Black pen'], ['#E3242B', 'Red pen'], ['#0070C0', 'Blue pen']].map(([color, label]) => { const node = button('pencil-line', label, () => drawing({ color, width: 3 }), null, label); node.firstElementChild.replaceWith(glyph('pen', { bar: color })); return node; }), sep(), button('image', 'New drawing', () => drawing(), null, 'New Drawing'))];
  const bar = { Home: [homeRow], Insert: insert, Draw: draw, Layout: layout, References: references, Review: review, View: view };
  const barBox = element('div', { class: 'word-bar' });
  for (const [name, groups] of Object.entries(bar)) {
    const panel = element('div', { class: 'word-panel', hidden: name !== currentTab }, ...groups);
    panels[name] = panel;
    barBox.append(panel);
    tabs.append(element('button', { type: 'button', role: 'tab', class: 'word-tab', 'aria-selected': String(name === currentTab), onclick: () => {
      currentTab = name;
      for (const [other, node] of Object.entries(panels)) node.hidden = other !== name;
      for (const tab of tabs.querySelectorAll('.word-tab')) tab.setAttribute('aria-selected', String(tab.textContent === name));
    } }, name));
  }
  tabs.prepend(dropdown('file', 'File', () => [
    { label: 'New document', icon: 'file-plus', run: () => window.relayTabs?.openOffice('doc') },
    { label: 'Open…', icon: 'folder-open', run: () => void window.relayTabs?.openOfficeFile('doc') }, '-',
    { label: 'Save', icon: 'floppy-disk', hint: 'Ctrl+S', run: () => void window.relayOffice?.save() },
    { label: 'Save as…', icon: 'copy', run: () => void window.relayOffice?.save({ saveAs: true }) }, { label: 'Export as PDF…', icon: 'file-pdf', run: () => void exportPdf().catch((error) => inform('Export', String(error?.message ?? error))) }], 'File'));
  const extras = element('span', { class: 'xl-extras' });
  const mode = element('select', { class: 'word-select', title: 'Mode', 'aria-label': 'Mode', style: 'width:96px', onchange: () => editor.setEditable(mode.value === 'edit') }, element('option', { value: 'edit' }, 'Editing'), element('option', { value: 'view' }, 'Viewing'));
  tabs.append(element('span', { class: 'word-grow' }), extras, mode, element('button', { type: 'button', class: 'word-share', title: 'Save a copy', onclick: () => void window.relayOffice?.save({ saveAs: true }) }, icon('share-network'), 'Share'));

  // title bar: name, state, search for commands
  const titleInput = element('input', { class: 'word-title', value: initial.title ?? meta.title ?? 'Document', 'aria-label': 'Document name', spellcheck: 'false', onchange: () => window.relayOffice?.rename?.(initial.docId, titleInput.value) });
  const stateIcon = element('span', { class: 'word-state', title: '' }, icon('cloud'));
  const searchResults = element('div', { class: 'word-menu word-search-results', hidden: true });
  const search = element('input', { class: 'word-search', placeholder: 'Search for tools, help, and more (Alt + Q)', 'aria-label': 'Search for commands', oninput: () => {
    const query = search.value.trim().toLowerCase();
    const found = query ? commands.filter((entry) => entry.title.toLowerCase().includes(query)).slice(0, 8) : [];
    searchResults.replaceChildren(...found.map((entry) => element('button', { type: 'button', class: 'word-menu-item', onclick: () => { searchResults.hidden = true; search.value = ''; entry.run(); } }, element('i'), element('span', {}, entry.title))));
    searchResults.hidden = !found.length;
  }, onkeydown: (event) => { if (event.key === 'Enter') searchResults.querySelector('button')?.click(); else if (event.key === 'Escape') { search.value = ''; searchResults.hidden = true; } } });
  closers.push((event) => { if (!searchResults.contains(event.target) && event.target !== search) searchResults.hidden = true; });
  document.addEventListener('keydown', (event) => { if (event.altKey && event.key.toLowerCase() === 'q' && root.isConnected && root.offsetParent) { event.preventDefault(); search.focus(); } });
  const titleBar = element('div', { class: 'word-titlebar' }, element('span', { class: 'word-app-icon' }, icon('file-text')), titleInput, stateIcon, element('span', { class: 'word-grow' }),
    element('div', { class: 'word-search-box' }, icon('magnifying-glass'), search, searchResults), element('span', { class: 'word-grow' }),
    element('button', { type: 'button', class: 'word-button', title: 'Save (Ctrl+S)', onclick: () => void window.relayOffice?.save() }, icon('floppy-disk')));
  document.addEventListener('relay:office-status', (event) => {
    if (event.detail?.id !== initial.docId) return;
    if (document.activeElement !== titleInput) titleInput.value = event.detail.title;
    stateIcon.title = event.detail.status;
    stateIcon.dataset.state = event.detail.dirty ? 'dirty' : 'clean';
    stateIcon.replaceChildren(glyph(event.detail.dirty ? 'cloud_arrow_up' : 'cloud_checkmark', { accent: event.detail.dirty ? orange : green, clip: [9, 9, 11, 11] })); container.dataset && (container.dataset.title = event.detail.title);
  });

  // navigation pane: the headings
  const navigation = element('aside', { class: 'word-nav', hidden: true });
  const renderNavigation = () => {
    const items = [];
    editor.state.doc.descendants((node, position) => { if (node.type.name === 'heading' && node.textContent.trim()) items.push({ level: node.attrs.level, text: node.textContent, position }); });
    navigation.replaceChildren(element('h3', {}, 'Navigation'), ...(items.length ? items.map((item) => element('button', { type: 'button', class: 'word-nav-item', style: 'padding-left:' + (10 + (item.level - 1) * 14) + 'px', onclick: () => editor.chain().focus().setTextSelection(item.position + 1).scrollIntoView().run() }, item.text))
      : [element('p', {}, 'Add headings and they appear here.')]));
  };
  const navButton = element('button', { type: 'button', class: 'word-nav-toggle', title: 'Navigation pane', onclick: () => { navigation.hidden = !navigation.hidden; if (!navigation.hidden) renderNavigation(); } }, icon('sidebar-simple'));
  listeners.add(() => { if (!navigation.hidden) renderNavigation(); });
  const status = element('div', { class: 'word-status' });
  root.classList.add('word-app');
  root.setAttribute('data-page-dark', '');
  const top = element('div', { class: 'word-top' }, titleBar, tabs, barBox);
  const body = element('div', { class: 'word-body' }, navigation, stage, commentPane, navButton);
  stage.prepend(ruler);
  root.append(top, findBar, body, status);

  function refresh() {
    for (const update of controls) update();
    const words = (editor.getText().trim().match(/\S+/g) ?? []).length;
    const pages = editor.storage.pages.count;
    status.textContent = `Page${pages === 1 ? '' : 's'}: ${pages}     ${words} word${words === 1 ? '' : 's'}` + (editor.storage.trackChanges.on ? '     Track changes: on' : '');
    const zoomLabel = barBox.querySelector('.word-zoom');
    if (zoomLabel) zoomLabel.textContent = Math.round(zoom * 100) + '%';
  }
  // Pasting a picture puts it in the document.
  surface.addEventListener('paste', (event) => {
    const file = [...(event.clipboardData?.files ?? [])].find((entry) => entry.type.startsWith('image/'));
    if (file) { event.preventDefault(); void picture(file); }
  });
  surface.addEventListener('keydown', (event) => { if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'f') { event.preventDefault(); openFind(); } });
  surface.addEventListener('keydown', (event) => { if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') { event.preventDefault(); setLink(); } });
  // Shortcuts of Word that the editor does not have by itself.
  surface.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || !editor.isEditable) return;
    const key = event.key.toLowerCase(), shift = event.shiftKey, alt = event.altKey;
    const sizeNow = () => parseFloat(editor.getAttributes('textStyle').fontSize) || 11;
    const run = (fn) => { event.preventDefault(); event.stopPropagation(); fn(); };
    if (!shift && !alt && key === 'h') return run(() => { openFind(); replaceInput.focus(); });
    if (!shift && !alt && { l: 'left', e: 'center', r: 'right', j: 'justify' }[key]) return run(() => chain().setTextAlign({ l: 'left', e: 'center', r: 'right', j: 'justify' }[key]).run());
    if (shift && !alt && key === 'l') return run(() => chain().toggleBulletList().run());
    if (shift && !alt && key === 'n') return run(() => chain().clearNodes().run());
    if (shift && !alt && key === 'e') return run(() => setTracking(!editor.storage.trackChanges.on));
    if (alt && !shift && key === 'm') return run(() => addComment());
    if (!shift && !alt && key === 'enter') return run(() => chain().insertContent({ type: 'pageBreak' }).run());
    if (!shift && !alt && event.key === ' ') return run(clearFormat);
    if ((shift && (event.key === '>' || event.key === '.')) || (!shift && event.key === ']')) return run(() => chain().setFontSize((event.key === ']' ? sizeNow() + 1 : sizes.find((size) => size > sizeNow()) ?? 96) + 'pt').run());
    if ((shift && (event.key === '<' || event.key === ',')) || (!shift && event.key === '[')) return run(() => chain().setFontSize((event.key === '[' ? Math.max(1, sizeNow() - 1) : sizes.findLast((size) => size < sizeNow()) ?? 6) + 'pt').run());
    if (!shift && !alt && event.key === '=') return run(() => chain().toggleSubscript().run());
    if (shift && !alt && event.key === '+') return run(() => chain().toggleSuperscript().run());
  }, true);
  // Right click: clipboard, character formatting, link and comment, as in Word.
  surface.addEventListener('contextmenu', (event) => {
    if (event.target.closest?.('input, textarea')) return;
    event.preventDefault();
    editor.commands.focus();
    const { empty } = editor.state.selection;
    const onLink = editor.isActive('link');
    const choose = (name, run, active) => ({ label: name, icon: icon({ Bold: 'text-b', Italic: 'text-italic', Underline: 'text-underline' }[name], 16), active: false, run: () => { run(); editor.commands.focus(); }, hint: { Bold: 'Ctrl+B', Italic: 'Ctrl+I', Underline: 'Ctrl+U' }[name], style: active ? 'font-weight:700' : undefined });
    openMenu(surface, [
      { label: 'Cut', icon: icon('scissors', 16), hint: 'Ctrl+X', disabled: empty, run: () => document.execCommand('cut') },
      { label: 'Copy', icon: icon('copy', 16), hint: 'Ctrl+C', disabled: empty, run: () => document.execCommand('copy') },
      { label: 'Paste', icon: icon('clipboard-text', 16), hint: 'Ctrl+V', run: async () => { try { const pasted = await navigator.clipboard.readText(); if (pasted) chain().insertContent(pasted).run(); } catch { /* the clipboard is not readable */ } } },
      '-',
      choose('Bold', () => chain().toggleBold().run(), editor.isActive('bold')),
      choose('Italic', () => chain().toggleItalic().run(), editor.isActive('italic')),
      choose('Underline', () => chain().toggleUnderline().run(), editor.isActive('underline')),
      { label: 'Clear formatting', icon: icon('eraser', 16), run: clearFormat },
      '-',
      { label: onLink ? 'Edit link…' : 'Link…', icon: icon('link', 16), hint: 'Ctrl+K', run: setLink },
      ...(onLink ? [{ label: 'Remove link', icon: icon('link-break', 16), run: () => chain().extendMarkRange('link').unsetLink().run() }] : []),
      { label: 'New comment', icon: icon('chat-plus', 16), disabled: empty, run: addComment },
      '-',
      { label: 'Select all', hint: 'Ctrl+A', run: () => editor.commands.selectAll() },
    ], { point: { x: event.clientX, y: event.clientY } });
  });
  // A narrow panel: the page shrinks to fit until the user picks a zoom.
  let fitted = 1;
  const fit = new ResizeObserver(() => { const { width } = pageDimensions(meta); if (!stage.clientWidth) return; if (zoom === fitted) zoom = fitted = Math.max(0.4, Math.min(1, Math.round(((stage.clientWidth - 32) / width) * 100) / 100)); layoutPage(); refresh(); });
  fit.observe(stage);
  layoutPage();
  refresh();

  return {
    editor, meta, extras, body, bookmarks, goBookmark, setBookmark, removeBookmark, drawing, showTab: (name) => [...tabs.querySelectorAll('.word-tab')].find((tab) => tab.textContent === name)?.click(),
    onChange: (listener) => listeners.add(listener),
    getDocument: () => ({ doc: editor.getJSON(), meta: structuredClone(meta) }),
    setMeta(patch) { Object.assign(meta, patch); layoutPage(); notify(); },
    layout: layoutPage,
    toDocx: () => toDocx(editor.getJSON(), meta),
    // What the AI's tools use: the document as numbered blocks of Markdown.
    blocks: () => (editor.getJSON().content ?? []).map((node, index) => ({ n: index + 1, node, markdown: blockMarkdown(node) })),
    markdownBlocks,
    replaceBlocks: (from, count, content) => { let start = 0; const doc = editor.state.doc; for (let at = 0; at < from && at < doc.childCount; at += 1) start += doc.child(at).nodeSize; let end = start; for (let at = from; at < from + count && at < doc.childCount; at += 1) end += doc.child(at).nodeSize; const onlyEmpty = doc.childCount === 1 && !doc.firstChild.content.size && !count; if (onlyEmpty) end = doc.content.size; const ok = content.length ? editor.chain().insertContentAt({ from: onlyEmpty ? 0 : start, to: end }, content).run() : editor.chain().deleteRange({ from: start, to: end }).run(); notify(); return ok; },
    surfaceWidth: () => pageDimensions(meta).width - px(meta.margins.left + meta.margins.right), setTracking, trackedReplace, selectionInfo, page, stage, listChanges: () => listChanges(editor), settleChanges: (accept, list) => settleChanges(editor, accept, list),
    comments: () => shownComments().map(({ id, entry, range }) => ({ id, ...entry, on: editor.state.doc.textBetween(range.from, range.to, ' ') })),
    addCommentAt: (from, to, text, by) => { const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); meta.comments[id] = { text, author: by, date: new Date().toISOString(), replies: [] }; editor.view.dispatch(editor.state.tr.addMark(from, to, editor.schema.marks.comment.create({ id })).setMeta('trackChanges$', true)); commentPane.hidden = false; drawComments(); notify(); return id; },
    replyComment: (id, text, by = 'AI') => { const entry = meta.comments[id]; if (!entry) throw new Error('There is no comment with id ' + id + '.'); (entry.replies ??= []).push({ text, author: by, date: new Date().toISOString() }); drawComments(); notify(); },
    resolveComment: (id, resolved = true) => { const entry = meta.comments[id]; if (!entry) throw new Error('There is no comment with id ' + id + '.'); entry.resolved = Boolean(resolved); drawComments(); notify(); },
    deleteComment: (id) => { if (!meta.comments[id]) throw new Error('There is no comment with id ' + id + '.'); delete meta.comments[id]; const tr = editor.state.tr.setMeta('trackChanges$', true); editor.state.doc.descendants((node, pos) => { const mark = node.marks?.find((m) => m.type.name === 'comment' && m.attrs.id === id); if (mark) tr.removeMark(pos, pos + node.nodeSize, mark); }); editor.view.dispatch(tr); drawComments(); notify(); },
    exportPdf, commands,
    dispose: () => { fit.disconnect(); editor.destroy(); root.replaceChildren(); },
  };
}

export { toDocx, fromDocx, defaultMeta };
