// What Word has and a plain editor does not: tracked changes, comments, footnotes, a table of contents, pages.
import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Fragment, Slice } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';

const dataAttribute = (name) => ({ default: null, parseHTML: (node) => node.getAttribute('data-' + name), renderHTML: (attributes) => (attributes[name] === null || attributes[name] === undefined ? {} : { ['data-' + name]: attributes[name] }) });
const changeMark = (name, tag) => Mark.create({
  name, inclusive: name === 'insertion', excludes: '',
  addAttributes: () => ({ author: dataAttribute('author'), date: dataAttribute('date') }),
  parseHTML: () => [{ tag: `${tag}[data-change]` }],
  renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes, { 'data-change': '', class: 'word-' + name }), 0],
});
export const Insertion = changeMark('insertion', 'ins');
export const Deletion = changeMark('deletion', 'del');
export const Comment = Mark.create({
  name: 'comment', inclusive: false, excludes: '',
  addAttributes: () => ({ id: dataAttribute('id') }),
  parseHTML: () => [{ tag: 'span[data-comment]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-comment': '', class: 'word-comment' }), 0],
});
// A named place in the text, for links inside the document.
export const Bookmark = Mark.create({
  name: 'bookmark', inclusive: false, excludes: '',
  addAttributes: () => ({ name: dataAttribute('name') }),
  parseHTML: () => [{ tag: 'span[data-bookmark]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-bookmark': '', class: 'word-bookmark', title: HTMLAttributes['data-name'] }), 0],
});
// A footnote or endnote: the text lives in the node, its number comes from its place in the document.
export const Note = Node.create({
  name: 'note', group: 'inline', inline: true, atom: true, selectable: true,
  addAttributes: () => ({ text: { default: '', parseHTML: (node) => node.getAttribute('data-text') ?? '', renderHTML: (attributes) => ({ 'data-text': attributes.text }) }, kind: { default: 'footnote', parseHTML: (node) => node.getAttribute('data-kind') ?? 'footnote', renderHTML: (attributes) => ({ 'data-kind': attributes.kind }) } }),
  parseHTML: () => [{ tag: 'sup[data-note]' }],
  renderHTML: ({ HTMLAttributes }) => ['sup', mergeAttributes(HTMLAttributes, { 'data-note': '', class: 'word-note', title: HTMLAttributes['data-text'] })],
});
// The table of contents: always the headings of this document; in Word a real field.
export const Contents = Node.create({
  name: 'contents', group: 'block', atom: true, selectable: true,
  parseHTML: () => [{ tag: 'div[data-contents]' }],
  renderHTML: () => ['div', { 'data-contents': '', class: 'word-contents' }],
  addNodeView() {
    return ({ editor }) => {
      const dom = document.createElement('div');
      dom.className = 'word-contents';
      dom.contentEditable = 'false';
      let shown = '';
      const draw = () => {
        const items = [];
        editor.state.doc.descendants((node, position) => { if (node.type.name === 'heading' && node.textContent.trim()) items.push({ level: node.attrs.level, text: node.textContent, position }); });
        const signature = JSON.stringify(items);
        if (signature === shown) return;
        shown = signature;
        const title = document.createElement('p');
        title.className = 'word-contents-title';
        title.textContent = 'Contents';
        dom.replaceChildren(title, ...items.map((item) => { const line = document.createElement('button'); line.type = 'button'; line.textContent = item.text; line.style.paddingLeft = (item.level - 1) * 18 + 'px'; line.addEventListener('mousedown', (event) => { event.preventDefault(); editor.chain().focus().setTextSelection(item.position + 1).scrollIntoView().run(); }); return line; }));
      };
      draw();
      editor.on('update', draw);
      return { dom, ignoreMutation: () => true, destroy: () => editor.off('update', draw) };
    };
  },
});
// Borders and shading of a paragraph.
export const ParagraphLook = Extension.create({
  name: 'paragraphLook',
  addGlobalAttributes: () => [{ types: ['paragraph', 'heading'], attributes: {
    borders: { default: null, parseHTML: (node) => node.getAttribute('data-borders'), renderHTML: (attributes) => (attributes.borders ? { 'data-borders': attributes.borders } : {}) },
    shading: { default: null, parseHTML: (node) => node.getAttribute('data-shading'), renderHTML: (attributes) => (attributes.shading ? { 'data-shading': attributes.shading, style: `background-color:${attributes.shading}` } : {}) },
    paraMark: { default: null, parseHTML: (node) => { try { return JSON.parse(node.getAttribute('data-para-mark')); } catch { return null; } }, renderHTML: (attributes) => (attributes.paraMark?.type ? { 'data-para-mark': JSON.stringify(attributes.paraMark), class: 'word-para-' + attributes.paraMark.type } : {}) },
  } }],
});

// ----- tracked changes -----
const trackKey = new PluginKey('trackChanges');
export const TrackChanges = Extension.create({
  name: 'trackChanges',
  addOptions: () => ({ author: 'You' }),
  addStorage: () => ({ on: false, key: '', author: null }),
  addProseMirrorPlugins() {
    const { storage, options } = this;
    return [new Plugin({
      key: trackKey,
      props: { handleKeyDown: (_, event) => { storage.key = event.key; return false; } },
      appendTransaction(transactions, before, after) {
        const changed = transactions.filter((transaction) => transaction.docChanged);
        if (!storage.on || !changed.length || changed.some((transaction) => transaction.getMeta(trackKey) || transaction.getMeta('history$') || transaction.getMeta('y-sync$') || transaction.getMeta('preventUpdate') || transaction.getMeta('addToHistory') === false)) return null;
        const steps = changed.flatMap((transaction) => transaction.steps.map((step, index) => ({ step, doc: transaction.docs[index] })));
        if (!steps.every(({ step }) => step instanceof ReplaceStep)) return null; // formats, lists and tables change without a mark
        const schema = after.schema;
        const attrs = { author: storage.author ?? options.author, date: new Date().toISOString() };
        const tr = after.tr.setMeta(trackKey, true);
        // What is new between two places: its letters, and the paragraph marks that came with it.
        const markNew = (from, to) => {
          if (to <= from) return;
          tr.addMark(from, to, schema.marks.insertion.create(attrs));
          tr.removeMark(from, to, schema.marks.deletion);
          tr.doc.nodesBetween(from, to, (node, position) => { const end = position + node.nodeSize - 1; if (node.isTextblock && 'paraMark' in node.attrs && end >= from && end < to) tr.setNodeAttribute(position, 'paraMark', { type: 'insertion', ...attrs }); });
        };
        const spans = (doc, from, to) => { const start = doc.resolve(from), end = doc.resolve(to); return !(start.sameParent(end) && start.parent.isTextblock); };
        if (steps.length === 1 && steps[0].step.to > steps[0].step.from && spans(steps[0].doc, steps[0].step.from, steps[0].step.to)) {
          // A deletion over several paragraphs: the text comes back, struck out; what replaced it follows.
          const { step, doc } = steps[0];
          const { slice } = step;
          const from = Selection.findFrom(doc.resolve(step.from), 1, true)?.from ?? step.from, to = Selection.findFrom(doc.resolve(step.to), -1, true)?.to ?? step.to; // a whole selection starts outside the text
          if (to <= from) return null;
          tr.step(step.invert(doc));
          tr.addMark(from, to, schema.marks.deletion.create(attrs));
          tr.doc.nodesBetween(from, to, (node, position) => { const end = position + node.nodeSize - 1; if (node.isTextblock && 'paraMark' in node.attrs && end >= from && end < to) tr.setNodeAttribute(position, 'paraMark', { type: 'deletion', ...attrs }); });
          const inline = [];
          slice.content.descendants((node) => { if (node.isInline) inline.push(node.isText ? node.mark(node.marks.filter((mark) => mark.type !== schema.marks.deletion)) : node); });
          // what survives of the two joined paragraphs is inside the slice only when text was typed or pasted
          const fresh = slice.openStart || slice.openEnd ? (slice.content.childCount > 1 || inline.length ? inline : []) : inline;
          if (fresh.length) { tr.insert(to, fresh); const size = fresh.reduce((sum, node) => sum + node.nodeSize, 0); tr.addMark(to, to + size, schema.marks.insertion.create(attrs)); tr.removeMark(to, to + size, schema.marks.deletion); tr.setSelection(TextSelection.create(tr.doc, to + size)); }
          else tr.setSelection(TextSelection.create(tr.doc, storage.key === 'Delete' ? to : from));
          return tr;
        }
        const list = steps.map(({ step, doc }, index) => {
          let from = step.from, to = step.from + step.slice.size;
          for (const { step: later } of steps.slice(index + 1)) { from = later.getMap().map(from, 1); to = later.getMap().map(to, -1); }
          return { step, doc, from, to: Math.max(from, to) };
        }).toSorted((a, b) => b.from - a.from);
        for (const { step, doc, from, to } of list) {
          markNew(from, to);
          if (step.to <= step.from || spans(doc, step.from, step.to)) continue;
          const back = [];
          doc.slice(step.from, step.to).content.forEach((node) => { if (schema.marks.insertion.isInSet(node.marks)) return; back.push(node.isText ? node.mark(schema.marks.deletion.create(attrs).addToSet(node.marks.filter((mark) => mark.type !== schema.marks.deletion))) : node); });
          const fragment = Fragment.fromArray(back);
          if (!fragment.size) continue;
          tr.replace(from, from, new Slice(fragment, 0, 0));
          if (list.length === 1) {
            const caret = step.slice.size ? to + fragment.size : storage.key === 'Delete' ? from + fragment.size : from;
            tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size))));
            tr.removeStoredMark(schema.marks.deletion);
          }
        }
        return tr.steps.length ? tr : null;
      },
    })];
  },
});
export function listChanges(editor) {
  const found = [];
  editor.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.attrs.paraMark?.type) { const end = position + node.nodeSize - 1; found.push({ type: node.attrs.paraMark.type, paragraph: position, from: end, to: end + 1, text: '¶', author: node.attrs.paraMark.author, date: node.attrs.paraMark.date }); }
    if (!node.isText) return;
    for (const type of ['insertion', 'deletion']) {
      const mark = node.marks.find((entry) => entry.type.name === type);
      if (!mark) continue;
      const last = found.findLast((entry) => entry.type === type && entry.paragraph === undefined);
      if (last && last.to === position) { last.to = position + node.nodeSize; last.text += node.text; } else found.push({ type, from: position, to: position + node.nodeSize, text: node.text, author: mark.attrs.author, date: mark.attrs.date });
    }
  });
  return found.toSorted((a, b) => a.from - b.from);
}
// Accepts or rejects the changes given (all when none are given).
export function settleChanges(editor, accept, changes = listChanges(editor)) {
  const { state } = editor;
  const tr = state.tr.setMeta(trackKey, true);
  const gone = [];
  for (const change of changes.toSorted((a, b) => b.from - a.from)) {
    if (gone.some((area) => change.from >= area.from && change.to <= area.to)) continue;
    const keep = (change.type === 'insertion') === accept;
    if (change.paragraph === undefined) {
      if (keep) tr.removeMark(change.from, change.to, state.schema.marks[change.type]);
      else tr.delete(change.from, change.to);
      continue;
    }
    // A paragraph mark that goes: the two paragraphs become one and keep the mark of the second.
    const block = tr.doc.nodeAt(change.paragraph);
    const border = change.paragraph + block.nodeSize;
    const next = tr.doc.nodeAt(border);
    // all of its text goes too: the whole paragraph
    let emptied = true;
    block.descendants((node) => { if (node.isInline && !node.marks.some((mark) => mark.type.name === (accept ? 'deletion' : 'insertion'))) emptied = false; });
    if (!keep && emptied && tr.doc.resolve(change.paragraph).parent.childCount > 1 && changes.some((other) => other !== change && other.from >= change.paragraph && other.to <= border || !block.content.size)) { tr.delete(change.paragraph, border); gone.push({ from: change.paragraph, to: border }); continue; }
    tr.setNodeAttribute(change.paragraph, 'paraMark', !keep && next?.isTextblock ? next.attrs.paraMark ?? null : null);
    if (!keep && next?.isTextblock && next.type === block.type) tr.join(border);
    else if (!keep && next?.isTextblock) { const content = next.content; tr.delete(border, border + next.nodeSize); tr.insert(border - 1, content); }
    else if (!keep && !block.content.size && tr.doc.resolve(change.paragraph).parent.childCount > 1) tr.delete(change.paragraph, border);
  }
  if (tr.steps.length) editor.view.dispatch(tr);
  return changes.length;
}

// ----- pages: gaps are put between the lines where Word would start a new page -----
const pagesKey = new PluginKey('pages');
export const Pages = Extension.create({
  name: 'pages',
  addStorage: () => ({ settings: null, count: 1, onLayout: null, run: null }),
  addProseMirrorPlugins() {
    const { storage } = this;
    return [new Plugin({
      key: pagesKey,
      state: { init: () => DecorationSet.empty, apply: (tr, set) => tr.getMeta(pagesKey) ?? (tr.docChanged ? set.map(tr.mapping, tr.doc) : set) },
      props: { decorations: (state) => pagesKey.getState(state) },
      view(view) {
        let timer = null;
        const schedule = (wait = 60) => { clearTimeout(timer); timer = setTimeout(layout, wait); };
        const spacer = (height, inline, cols) => () => {
          if (cols) {
            const line = document.createElement('tr');
            line.className = 'word-page-gap word-page-gap-row';
            line.contentEditable = 'false';
            const cell = document.createElement('td');
            cell.colSpan = cols;
            cell.style.cssText = `height:${height}px;padding:0;border:0;background:transparent;line-height:0;font-size:0;`;
            line.append(cell);
            return line;
          }
          const node = document.createElement(inline ? 'span' : 'div');
          node.className = 'word-page-gap';
          node.style.height = height + 'px';
          node.contentEditable = 'false';
          return node;
        };
        const tableColumns = (tableNode) => {
          let max = 1;
          tableNode.forEach((row) => {
            let total = 0;
            row.forEach((cell) => { total += Number(cell.attrs?.colspan) || 1; });
            if (total > max) max = total;
          });
          return max;
        };
        function collapsedMargin(dom) {
          if (!(dom instanceof HTMLElement)) return 0;
          let prev = dom.previousElementSibling;
          while (prev && prev.classList.contains('word-page-gap')) prev = prev.previousElementSibling;
          if (!(prev instanceof HTMLElement)) return 0;
          const marginOf = (el, edge, childKey) => {
            const style = getComputedStyle(el);
            let value = parseFloat(style['margin' + edge]) || 0;
            const pad = parseFloat(style['padding' + edge]) || 0;
            const border = parseFloat(style['border' + edge + 'Width']) || 0;
            if (pad === 0 && border === 0 && style.overflow === 'visible' && style.display === 'list-item') {
              const child = el[childKey];
              if (child instanceof HTMLElement) value = Math.max(value, parseFloat(getComputedStyle(child)['margin' + edge]) || 0);
            }
            return value;
          };
          return Math.max(0, Math.min(marginOf(prev, 'Bottom', 'lastElementChild'), marginOf(dom, 'Top', 'firstElementChild')));
        }
        function layout() {
          if (view.isDestroyed) return;
          const settings = storage.settings;
          if (!settings || !view.dom.offsetParent) return;
          const old = pagesKey.getState(view.state);
          const apply = (set, count) => { const changed = old !== set && !(old.find().length === 0 && set.find().length === 0); if (changed) view.dispatch(view.state.tr.setMeta(pagesKey, set).setMeta('addToHistory', false).setMeta('preventUpdate', true)); if (storage.count !== count || changed) { storage.count = count; storage.onLayout?.(count); } };
          if (!settings.on) { apply(DecorationSet.empty, 1); return; }
          const { content, gap, zoom } = settings; // the height of the text area and of what is between two of them, in px
          const stride = content + gap;
          const gaps = [...view.dom.querySelectorAll('.word-page-gap')];
          for (const node of gaps) node.style.display = 'none';
          for (const line of view.dom.querySelectorAll('.word-contents > *')) line.style.marginTop = '';
          const pushed = []; // entries of a table of contents moved down to the next page
          const origin = view.dom.getBoundingClientRect().top;
          const at = (value) => (value - origin) / zoom;
          const widgets = [];
          let pageIndex = 0, shift = 0;
          const pageTop = () => pageIndex * stride;
          const pageBottom = () => pageIndex * stride + content;
          const turn = (position, unshiftedTop, inline, cols, targetDom) => {
            const renderedTop = unshiftedTop + shift;
            const nextPageTop = (pageIndex + 1) * stride;
            const needed = Math.max(0, nextPageTop - renderedTop);
            const extra = !inline && !cols ? collapsedMargin(targetDom) : 0;
            const height = Math.max(0, needed - extra);
            widgets.push({ position, height, inline, cols: cols || 0 });
            shift += height + extra;
            pageIndex += 1;
          };
          const advancePast = (unshiftedBottom) => {
            while (unshiftedBottom + shift > pageBottom() + 0.5) pageIndex += 1;
          };
          view.state.doc.forEach((node, position) => {
            const dom = view.nodeDOM(position);
            if (!(dom instanceof HTMLElement)) return;
            const box = dom.getBoundingClientRect();
            const top = at(box.top), bottom = at(box.bottom);
            if (node.type.name === 'pageBreak') {
              if (position + node.nodeSize < view.state.doc.content.size) {
                turn(position + node.nodeSize, bottom, false, 0, view.nodeDOM(position + node.nodeSize));
              }
              return;
            }
            // A table of contents is one block to the editor, so it breaks between its entries by their own margin.
            if (node.type.name === 'contents') {
              [...dom.children].forEach((line, index) => {
                const rect = line.getBoundingClientRect();
                if (at(rect.bottom) + shift <= pageBottom() + 0.5) return;
                // The title is not left behind: with no room for the first entry the whole block moves.
                if (index <= 1 && top + shift > pageTop() + 2) { turn(position, top, false, 0, dom); return; }
                const height = Math.max(0, (pageIndex + 1) * stride - (at(rect.top) + shift));
                pushed.push([line, height]);
                shift += height;
                pageIndex += 1;
              });
              advancePast(bottom);
              return;
            }
            // A heading is not left alone at the foot of a page: when the first line of what follows would not fit, it moves along.
            if (node.type.name === 'heading' && bottom + shift <= pageBottom() + 0.5 && top + shift > pageTop() + 2) {
              const after = view.state.doc.nodeAt(position + node.nodeSize);
              const afterDom = after?.isTextblock ? view.nodeDOM(position + node.nodeSize) : null;
              if (afterDom instanceof HTMLElement) {
                const first = lineBoxes(afterDom)[0];
                if (first && at(first.bottom) + shift > pageBottom() + 0.5) turn(position, top, false, 0, dom);
              }
            }
            if (bottom + shift <= pageBottom() + 0.5) return;
            const lines = node.isTextblock ? lineBoxes(dom) : [];
            if (lines.length > 1 && node.type.name !== 'heading') {
              let guard = 0;
              for (let index = 0; index < lines.length && guard < 400; index += 1, guard += 1) {
                const line = lines[index];
                const lineTop = at(line.top), lineBottom = at(line.bottom);
                if (lineBottom + shift <= pageBottom() + 0.5) continue;
                if (index === 0) {
                  if (top + shift > pageTop() + 2) turn(position, top, false, 0, dom);
                } else {
                  const found = view.posAtCoords({ left: line.left + 1, top: (line.top + line.bottom) / 2 });
                  if (found && found.pos > position && found.pos < position + node.nodeSize) {
                    turn(found.pos, lineTop, true, 0, null);
                  } else if (top + shift > pageTop() + 2) {
                    turn(position, top, false, 0, dom);
                    break;
                  }
                }
              }
            } else if (!node.isTextblock && node.childCount > 1 && (['table', 'bulletList', 'orderedList', 'taskList', 'blockquote'].includes(node.type.name) || bottom - top > content * 0.25)) {
              // lists, tables and blockquotes break cleanly between their items/rows
              const cols = node.type.name === 'table' ? tableColumns(node) : 0;
              let brokeWhole = false;
              node.forEach((child, childOffset, childIndex) => {
                const childDom = view.nodeDOM(position + 1 + childOffset);
                if (!(childDom instanceof HTMLElement)) return;
                const inner = childDom.getBoundingClientRect();
                const innerTop = at(inner.top), innerBottom = at(inner.bottom);
                if (innerBottom + shift <= pageBottom() + 0.5) return;
                if ((childIndex === 0 || (cols && childIndex === 1 && !brokeWhole)) && top + shift > pageTop() + 2) {
                  turn(position, top, false, 0, dom);
                  brokeWhole = true;
                } else if (childIndex > 0) {
                  turn(position + 1 + childOffset, innerTop, false, childDom.tagName === 'TR' ? cols : 0, childDom);
                }
                advancePast(innerBottom);
              });
            } else if (top + shift > pageTop() + 2) {
              turn(position, top, false, 0, dom);
            }
            advancePast(bottom);
          });
          const count = pageIndex + 1;
          for (const node of gaps) node.style.display = '';
          for (const [line, height] of pushed) line.style.marginTop = height + 'px';
          const set = DecorationSet.create(view.state.doc, widgets.map((entry) => Decoration.widget(entry.position, spacer(entry.height, entry.inline, entry.cols), { side: -1, key: 'gap' + entry.position + ':' + Math.round(entry.height) + ':' + entry.cols, ignoreSelection: true })));
          const same = old.find().map((entry) => entry.from + ':' + entry.spec.key).join() === set.find().map((entry) => entry.from + ':' + entry.spec.key).join();
          if (same) { if (storage.count !== count) { storage.count = count; storage.onLayout?.(count); } } else apply(set, count);
        }
        storage.run = schedule;
        schedule(0);
        document.fonts?.ready?.then(() => schedule(60));
        // Typing at the foot of a page: the new line must not be seen in the space between the sheets. The pages are laid out again
        // before the next frame is painted (a document of ordinary size), and once more a moment later for the rest.
        let frame = 0;
        return { update: (_, previous) => { if (previous.doc.eq(view.state.doc)) return; if (view.state.doc.childCount <= 400) { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); } schedule(120); }, destroy: () => { clearTimeout(timer); cancelAnimationFrame(frame); storage.run = null; } };
      },
    })];
  },
});
function lineBoxes(dom) {
  const range = document.createRange();
  range.selectNodeContents(dom);
  const lines = [];
  for (const rect of range.getClientRects()) {
    if (rect.height < 2) continue;
    const last = lines.at(-1);
    if (last && rect.top < last.bottom - 3) { last.bottom = Math.max(last.bottom, rect.bottom); last.top = Math.min(last.top, rect.top); last.left = Math.min(last.left, rect.left); } else lines.push({ top: rect.top, bottom: rect.bottom, left: rect.left });
  }
  return lines;
}

// ----- Markdown, which the AI writes, as editor content -----
const inlineRules = [[/^`([^`]+)`/, 'code'], [/^\*\*\*([^*]+)\*\*\*/, 'both'], [/^\*\*([\s\S]+?)\*\*(?!\*)/, 'bold'], [/^__([\s\S]+?)__/, 'bold'], [/^~~([\s\S]+?)~~/, 'strike'], [/^\*([^*\n]+)\*/, 'italic'], [/^_([^_\n]+)_(?![A-Za-z0-9])/, 'italic'], [/^<u>([\s\S]+?)<\/u>/i, 'underline'], [/^<sup>([\s\S]+?)<\/sup>/i, 'superscript'], [/^<sub>([\s\S]+?)<\/sub>/i, 'subscript'], [/^==([^=]+)==/, 'highlight']];
export function markdownInline(text, marks = []) {
  const out = [];
  let plain = '';
  const flush = () => { if (plain) out.push({ type: 'text', text: plain, ...(marks.length && { marks }) }); plain = ''; };
  for (let at = 0; at < text.length;) {
    const rest = text.slice(at);
    if (rest[0] === '\\' && /[\\`*_~[\]#|=<]/.test(rest[1] ?? '')) { plain += rest[1]; at += 2; continue; }
    const note = /^\[\^([^\]]+)\]/.exec(rest);
    if (note) { flush(); out.push({ type: 'note', attrs: { text: note[1], kind: 'footnote' } }); at += note[0].length; continue; }
    const link = /^\[([^\]]+)\]\(((?:https?:|mailto:|#)[^)\s]+)\)/.exec(rest);
    if (link) { flush(); out.push(...markdownInline(link[1], [...marks, { type: 'link', attrs: { href: link[2] } }])); at += link[0].length; continue; }
    const before = text[at - 1] ?? ' ';
    let hit = null;
    for (const [pattern, kind] of inlineRules) { const match = pattern.exec(rest); if (match && match[1].trim() && !(kind === 'italic' && rest[0] === '_' && /\w/.test(before))) { hit = { match, kind }; break; } }
    if (!hit) { plain += text[at]; at += 1; continue; }
    flush();
    const added = hit.kind === 'both' ? [{ type: 'bold' }, { type: 'italic' }] : [hit.kind === 'highlight' ? { type: 'highlight', attrs: { color: '#FFFF00' } } : { type: hit.kind }];
    if (hit.kind === 'code') out.push({ type: 'text', text: hit.match[1], marks: [...marks, { type: 'code' }] });
    else out.push(...markdownInline(hit.match[1], [...marks.filter((mark) => !added.some((entry) => entry.type === mark.type)), ...added]));
    at += hit.match[0].length;
  }
  flush();
  return out;
}
export function markdownBlocks(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const paragraph = (text, attrs) => { const content = markdownInline(text); return { type: 'paragraph', ...(attrs && { attrs }), ...(content.length && { content }) }; };
  const listLine = /^(\s*)(?:([-*+•])|(\d+)[.)])\s+(.*)$/;
  function list(at, indent) {
    const first = listLine.exec(lines[at]);
    const task = /^\[[ xX]\]\s+/.test(first[4]);
    const node = { type: task ? 'taskList' : first[3] ? 'orderedList' : 'bulletList', ...(first[3] && !task && { attrs: { start: Number(first[3]) } }), content: [] };
    while (at < lines.length) {
      const match = listLine.exec(lines[at]);
      if (!match) { if (!lines[at].trim() && listLine.test(lines[at + 1] ?? '') && listLine.exec(lines[at + 1])[1].length >= indent) { at += 1; continue; } if (lines[at].trim() && /^\s{2,}/.test(lines[at]) && node.content.length) { node.content.at(-1).content.push(paragraph(lines[at].trim())); at += 1; continue; } break; }
      const depth = match[1].replace(/\t/g, '    ').length;
      if (depth < indent) break;
      if (depth > indent + 1 && node.content.length) { const [nested, next] = list(at, depth); node.content.at(-1).content.push(nested); at = next; continue; }
      if (/^\[[ xX]\]\s+/.test(match[4]) !== task) break;
      if (!task && Boolean(match[3]) !== (node.type === 'orderedList')) break;
      const box = /^\[([ xX])\]\s+(.*)$/.exec(match[4]);
      node.content.push(task ? { type: 'taskItem', attrs: { checked: Boolean(box && box[1] !== ' ') }, content: [paragraph(box ? box[2] : match[4])] } : { type: 'listItem', content: [paragraph(match[4])] });
      at += 1;
    }
    return [node, at];
  }
  for (let at = 0; at < lines.length;) {
    const line = lines[at];
    if (!line.trim()) { at += 1; continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading) { const content = markdownInline(heading[2]); out.push({ type: 'heading', attrs: { level: heading[1].length }, ...(content.length && { content }) }); at += 1; continue; }
    const fence = /^\s*```/.exec(line);
    if (fence) { const body = []; at += 1; while (at < lines.length && !/^\s*```/.test(lines[at])) body.push(lines[at++]); at += 1; out.push({ type: 'codeBlock', ...(body.join('\n') && { content: [{ type: 'text', text: body.join('\n') }] }) }); continue; }
    if (/^\s*(?:\\pagebreak|<!--\s*pagebreak\s*-->|---page---)\s*$/i.test(line)) { out.push({ type: 'pageBreak' }); at += 1; continue; }
    if (/^\s*\[toc\]\s*$/i.test(line)) { out.push({ type: 'contents' }); at += 1; continue; }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push({ type: 'horizontalRule' }); at += 1; continue; }
    if (/^\s*>/.test(line)) { const body = []; while (at < lines.length && /^\s*>/.test(lines[at])) body.push(lines[at++].replace(/^\s*>\s?/, '')); out.push({ type: 'blockquote', content: body.join('\n').split(/\n\s*\n/).map((part) => paragraph(part.replace(/\n/g, ' '))) }); continue; }
    if (/\|/.test(line) && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[at + 1] ?? '')) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
      const aligns = cells(lines[at + 1]).map((cell) => (/^:-+:$/.test(cell) ? 'center' : /-:$/.test(cell) ? 'right' : null));
      const head = cells(line);
      const row = (values, type) => ({ type: 'tableRow', content: head.map((_, c) => ({ type, content: [paragraph(values[c] ?? '', aligns[c] ? { textAlign: aligns[c] } : undefined)] })) });
      const rows = [row(head, 'tableHeader')];
      at += 2;
      while (at < lines.length && /\|/.test(lines[at]) && lines[at].trim()) rows.push(row(cells(lines[at++]), 'tableCell'));
      out.push({ type: 'table', content: rows });
      continue;
    }
    if (listLine.test(line)) { const [node, next] = list(at, listLine.exec(line)[1].replace(/\t/g, '    ').length); out.push(node); at = Math.max(next, at + 1); continue; }
    const body = [line.trim()];
    at += 1;
    while (at < lines.length && lines[at].trim() && !/^(#{1,6}\s|\s*```|\s*>|\s*\\pagebreak|\s*\[toc\]\s*$)/i.test(lines[at]) && !listLine.test(lines[at]) && !/^\s*(?:-{3,}|\*{3,})\s*$/.test(lines[at]) && !(/\|/.test(lines[at]) && /^\s*\|?\s*:?-{2,}/.test(lines[at + 1] ?? ''))) body.push(lines[at++].trim());
    out.push(paragraph(body.join(' ')));
  }
  return out;
}
// Editor content as Markdown, for reading.
export function blockMarkdown(node, depth = 0) {
  const inline = (list = []) => list.map((part) => {
    if (part.type === 'hardBreak') return '  \n';
    if (part.type === 'image') return `[picture${part.attrs?.alt ? ': ' + part.attrs.alt : ''}]`;
    if (part.type === 'note') return `[^${part.attrs?.text ?? ''}]`;
    if (part.type !== 'text') return '';
    let text = part.text;
    const marks = new Set((part.marks ?? []).map((mark) => mark.type));
    if (marks.has('deletion')) return `{--${text}--}`;
    if (marks.has('code')) text = '`' + text + '`';
    if (marks.has('bold')) text = `**${text}**`;
    if (marks.has('italic')) text = `*${text}*`;
    if (marks.has('strike')) text = `~~${text}~~`;
    const link = part.marks?.find((mark) => mark.type === 'link');
    if (link) text = `[${text}](${link.attrs.href})`;
    if (marks.has('insertion')) text = `{++${text}++}`;
    return text;
  }).join('');
  const pad = '  '.repeat(depth);
  switch (node.type) {
    case 'heading': return '#'.repeat(node.attrs?.level ?? 1) + ' ' + inline(node.content);
    case 'paragraph': return pad + inline(node.content);
    case 'bulletList': case 'orderedList': case 'taskList': return (node.content ?? []).map((item, index) => (item.content ?? []).map((child, part) => (part === 0 ? pad + (node.type === 'bulletList' ? '- ' : node.type === 'taskList' ? `- [${item.attrs?.checked ? 'x' : ' '}] ` : index + 1 + '. ') + inline(child.content) : blockMarkdown(child, depth + 1))).join('\n')).join('\n');
    case 'blockquote': return (node.content ?? []).map((child) => '> ' + blockMarkdown(child)).join('\n');
    case 'codeBlock': return '```\n' + (node.content ?? []).map((part) => part.text).join('') + '\n```';
    case 'horizontalRule': return '---';
    case 'pageBreak': return '\\pagebreak';
    case 'contents': return '[toc]';
    case 'table': { const rows = (node.content ?? []).map((row) => '| ' + (row.content ?? []).map((cell) => (cell.content ?? []).map((child) => blockMarkdown(child)).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ') + ' |'); return [rows[0], '|' + ' --- |'.repeat(node.content?.[0]?.content?.length ?? 1), ...rows.slice(1)].join('\n'); }
    default: return inline(node.content);
  }
}
