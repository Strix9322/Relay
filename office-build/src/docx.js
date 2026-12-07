// .docx <-> the editor's document (TipTap/ProseMirror JSON). Export writes a real Word file with Word's own styles (Normal, Heading 1-6,
// lists with real numbering, tables, pictures, hyperlinks, page setup, header, footer and page numbers), so it looks the same in Word.
// Import reads the same things back from a Word file.
import { Document, Packer, Paragraph, TextRun, ImageRun, ExternalHyperlink, Table, TableRow, TableCell, HeadingLevel, AlignmentType, LevelFormat, WidthType,
  BorderStyle, ShadingType, PageNumber, Header, Footer, PageBreak, VerticalAlign, TabStopType, UnderlineType, CommentRangeStart, CommentRangeEnd, CommentReference, InsertedTextRun, DeletedTextRun, Bookmark, InternalHyperlink, FootnoteReferenceRun, EndnoteReferenceRun, TableOfContents, LineNumberRestartFormat } from 'docx';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';

// ---------- units ----------
const pxToTwips = (px) => Math.round(px * 15);
const pxToEmu = (px) => Math.round(px * 9525);
const cmToTwips = (cm) => Math.round(cm * 566.929);
const twipsToCm = (twips) => Math.round((twips / 566.929) * 100) / 100;
export const pageSizes = { A4: { width: 11906, height: 16838 }, Letter: { width: 12240, height: 15840 }, Legal: { width: 12240, height: 20160 }, A3: { width: 16838, height: 23811 }, A5: { width: 8391, height: 11906 } };
export const defaultMeta = () => ({ pageSize: 'A4', orientation: 'portrait', margins: { top: 2.54, bottom: 2.54, left: 2.54, right: 2.54 }, header: '', footer: '', pageNumbers: false, columns: 1, pageColor: '', pageBorders: false, lineNumbers: false, font: 'Calibri', fontSize: 11, comments: {}, title: '' });

const headingLevels = [null, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const alignments = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED };
const hex = (color) => String(color ?? '').replace('#', '').toUpperCase();
const colorOk = (color) => /^#?[0-9a-f]{6}$/i.test(String(color ?? ''));
const parsePx = (value) => { const number = parseFloat(value); return Number.isFinite(number) ? number : undefined; };
// "12pt" / "16px" -> half-points
function halfPoints(size) {
  const text = String(size ?? '');
  const number = parseFloat(text);
  if (!Number.isFinite(number)) return undefined;
  return Math.round((/px$/.test(text) ? number * 0.75 : number) * 2);
}

function dataFromSrc(src) {
  const match = /^data:image\/(png|jpe?g|gif|bmp);base64,(.+)$/i.exec(String(src ?? ''));
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return { type: match[1].toLowerCase().replace('jpeg', 'jpg'), data: bytes };
}

// ---------- editor JSON -> docx ----------
// What one export collects on the way: comments, footnotes and endnotes with their numbers.
let job = { comments: new Map(), meta: {}, footnotes: {}, endnotes: {}, notes: 0, ends: 0, changes: 0, bookmarks: new Set() };
export const bookmarkName = (name) => { const clean = String(name).replace(/[^\p{L}\p{N}_]+/gu, '_').slice(0, 40); return /^\p{L}/u.test(clean) ? clean : ('b_' + clean).slice(0, 40); };
function runsOf(content = [], base = {}) {
  const runs = [];
  const open = new Set();
  const commentsAt = (node) => new Set((node?.marks ?? []).filter((mark) => mark.type === 'comment' && job.meta.comments?.[mark.attrs?.id]).map((mark) => mark.attrs.id));
  const numberOf = (id) => { if (!job.comments.has(id)) job.comments.set(id, job.comments.size); return job.comments.get(id); };
  const settle = (next) => {
    for (const id of [...open]) if (!next.has(id)) { open.delete(id); runs.push(new CommentRangeEnd(numberOf(id)), new TextRun({ children: [new CommentReference(numberOf(id))] })); }
    for (const id of next) if (!open.has(id)) { open.add(id); runs.push(new CommentRangeStart(numberOf(id))); }
  };
  for (const node of content) {
    settle(commentsAt(node));
    if (node.type === 'note') {
      const text = [new Paragraph({ children: [new TextRun({ text: ' ' + (node.attrs?.text ?? ''), size: 20 })] })];
      if (node.attrs?.kind === 'endnote') { job.ends += 1; job.endnotes[job.ends] = { children: text }; runs.push(new EndnoteReferenceRun(job.ends)); }
      else { job.notes += 1; job.footnotes[job.notes] = { children: text }; runs.push(new FootnoteReferenceRun(job.notes)); }
      continue;
    }
    if (node.type === 'hardBreak') { runs.push(new TextRun({ break: 1 })); continue; }
    if (node.type === 'pageBreak') { runs.push(new PageBreak()); continue; }
    if (node.type === 'image') {
      const picture = dataFromSrc(node.attrs?.src);
      if (picture) runs.push(new ImageRun({ type: picture.type, data: picture.data, transformation: { width: Math.round(parsePx(node.attrs.width) ?? 320), height: Math.round(parsePx(node.attrs.height) ?? 200) }, altText: { title: node.attrs.alt ?? '', description: node.attrs.alt ?? '', name: 'Picture' } }));
      continue;
    }
    if (node.type !== 'text') continue;
    const style = { ...base };
    let link = null;
    let tracked = null;
    let bookmark = null;
    const before = runs.length;
    for (const mark of node.marks ?? []) {
      if (mark.type === 'bold') style.bold = true;
      else if (mark.type === 'italic') style.italics = true;
      else if (mark.type === 'underline') style.underline = { type: UnderlineType.SINGLE };
      else if (mark.type === 'strike') style.strike = true;
      else if (mark.type === 'superscript') style.superScript = true;
      else if (mark.type === 'subscript') style.subScript = true;
      else if (mark.type === 'code') { style.font = 'Consolas'; style.shading = { type: ShadingType.CLEAR, fill: 'F2F2F2' }; }
      else if (mark.type === 'highlight') style.shading = { type: ShadingType.CLEAR, fill: colorOk(mark.attrs?.color) ? hex(mark.attrs.color) : 'FFFF00' };
      else if (mark.type === 'link') link = mark.attrs?.href;
      else if (mark.type === 'bookmark') bookmark = mark.attrs?.name;
      else if (mark.type === 'insertion' || mark.type === 'deletion') tracked = mark;
      else if (mark.type === 'textStyle') {
        const attrs = mark.attrs ?? {};
        if (colorOk(attrs.color)) style.color = hex(attrs.color);
        if (attrs.fontFamily) style.font = String(attrs.fontFamily).split(',')[0].replace(/["']/g, '').trim();
        const size = halfPoints(attrs.fontSize);
        if (size) style.size = size;
        if (colorOk(attrs.backgroundColor)) style.shading = { type: ShadingType.CLEAR, fill: hex(attrs.backgroundColor) };
      }
    }
    if (tracked) { job.changes += 1; const Run = tracked.type === 'insertion' ? InsertedTextRun : DeletedTextRun; const wrap = (run) => (link?.startsWith('#') ? new InternalHyperlink({ anchor: bookmarkName(link.slice(1)), children: [run] }) : link ? new ExternalHyperlink({ link, children: [run] }) : run); if (link) { style.color ??= '0563C1'; style.underline ??= { type: UnderlineType.SINGLE }; } runs.push(wrap(new Run({ text: node.text, ...style, id: 9000 + job.changes, author: tracked.attrs?.author || 'Author', date: tracked.attrs?.date || new Date().toISOString() }))); }
    else if (link?.startsWith('#')) runs.push(new InternalHyperlink({ anchor: bookmarkName(link.slice(1)), children: [new TextRun({ text: node.text, ...style, color: style.color ?? '0563C1', underline: style.underline ?? { type: UnderlineType.SINGLE } })] }));
    else if (link) runs.push(new ExternalHyperlink({ link, children: [new TextRun({ text: node.text, ...style, color: style.color ?? '0563C1', underline: style.underline ?? { type: UnderlineType.SINGLE } })] }));
    else runs.push(new TextRun({ text: node.text, ...style }));
    if (bookmark && !job.bookmarks.has(bookmark)) { job.bookmarks.add(bookmark); runs.push(new Bookmark({ id: bookmarkName(bookmark), children: runs.splice(before) })); }
  }
  settle(new Set());
  return runs;
}

function paragraphOptions(node, extra = {}) {
  const attrs = node.attrs ?? {};
  const options = { ...extra };
  if (alignments[attrs.textAlign]) options.alignment = alignments[attrs.textAlign];
  const spacing = {};
  if (Number.isFinite(attrs.spaceBefore)) spacing.before = Math.round(attrs.spaceBefore * 20);
  if (Number.isFinite(attrs.spaceAfter)) spacing.after = Math.round(attrs.spaceAfter * 20);
  const line = parseFloat(attrs.lineHeight);
  if (Number.isFinite(line) && line > 0) { spacing.line = Math.round(line * 240); spacing.lineRule = 'auto'; }
  if (Object.keys(spacing).length) options.spacing = { ...(options.spacing ?? {}), ...spacing };
  const indent = {};
  if (Number.isFinite(attrs.indentLeft) && attrs.indentLeft) indent.left = pxToTwips(attrs.indentLeft);
  if (Number.isFinite(attrs.indentRight) && attrs.indentRight) indent.right = pxToTwips(attrs.indentRight);
  if (Number.isFinite(attrs.indentFirst) && attrs.indentFirst) indent.firstLine = pxToTwips(attrs.indentFirst);
  if (Object.keys(indent).length) options.indent = { ...(options.indent ?? {}), ...indent };
  if (attrs.borders) { const edge = { style: BorderStyle.SINGLE, size: 6, color: '7F7F7F', space: 4 }; options.border = { box: { top: edge, bottom: edge, left: edge, right: edge }, bottom: { bottom: edge }, top: { top: edge }, left: { left: edge } }[attrs.borders]; }
  if (colorOk(attrs.shading)) options.shading = { type: ShadingType.CLEAR, fill: hex(attrs.shading) };
  if (attrs.paraMark?.type) { job.changes += 1; options.run = { ...(options.run ?? {}), [attrs.paraMark.type]: { id: 9000 + job.changes, author: attrs.paraMark.author || 'Author', date: attrs.paraMark.date || new Date().toISOString() } }; }
  return options;
}

function blocksOf(content = [], ctx) {
  const out = [];
  for (const node of content) out.push(...blockOf(node, ctx));
  return out;
}

function listItems(node, ctx, level, ordered, instance) {
  const reference = ordered ? 'relay-numbers' : 'relay-bullets';
  const out = [];
  for (const item of node.content ?? []) {
    let first = true;
    for (const child of item.content ?? []) {
      if (child.type === 'paragraph') {
        out.push(new Paragraph({ ...paragraphOptions(child), numbering: first ? { reference, level: Math.min(level, 8), instance } : undefined, indent: first ? undefined : { left: 720 * (level + 1) }, children: runsOf(child.content) }));
        first = false;
      } else if (child.type === 'bulletList' || child.type === 'orderedList') out.push(...listItems(child, ctx, level + 1, child.type === 'orderedList', instance));
      else out.push(...blockOf(child, ctx));
    }
  }
  return out;
}

function blockOf(node, ctx) {
  switch (node.type) {
    case 'paragraph': return [new Paragraph({ ...paragraphOptions(node), children: runsOf(node.content) })];
    case 'heading': return [new Paragraph({ ...paragraphOptions(node, { heading: headingLevels[Math.min(Math.max(node.attrs?.level ?? 1, 1), 6)] }), children: runsOf(node.content) })];
    case 'bulletList': return listItems(node, ctx, 0, false, 1);
    case 'orderedList': { ctx.instance += 1; return listItems(node, ctx, 0, true, ctx.instance); }
    case 'blockquote': return (node.content ?? []).flatMap((child) => (child.type === 'paragraph'
      ? [new Paragraph({ ...paragraphOptions(child), indent: { left: 720 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'A6A6A6', space: 12 } }, children: runsOf(child.content, { italics: true, color: '595959' }) })]
      : blockOf(child, ctx)));
    case 'codeBlock': return String(node.content?.map((part) => part.text).join('') ?? '').split('\n').map((line) => new Paragraph({
      shading: { type: ShadingType.CLEAR, fill: 'F2F2F2' }, spacing: { after: 0 }, children: [new TextRun({ text: line, font: 'Consolas', size: 20 })] }));
    case 'horizontalRule': return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'A6A6A6', space: 1 } }, children: [] })];
    case 'pageBreak': return [new Paragraph({ children: [new PageBreak()] })];
    case 'contents': return [new Paragraph({ children: [new TextRun({ text: 'Contents', font: 'Calibri Light', size: 32, color: '2F5496' })], spacing: { before: 240, after: 80 } }), new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-3', cachedEntries: ctx.headings.map((item) => ({ title: item.text, level: item.level })) })];
    case 'taskList': return (node.content ?? []).flatMap((item) => (item.content ?? []).flatMap((child, at) => (child.type === 'paragraph' ? [new Paragraph({ ...paragraphOptions(child), indent: { left: 360, hanging: 360 }, children: [...(at === 0 ? [new TextRun({ text: (item.attrs?.checked ? '\u2611' : '\u2610') + '\t', font: 'Segoe UI Symbol' })] : []), ...runsOf(child.content)], tabStops: [{ type: TabStopType.LEFT, position: 360 }] })] : blockOf(child, ctx))));
    case 'image': return [new Paragraph({ children: runsOf([node]) })];
    case 'table': return [tableOf(node, ctx), new Paragraph({ children: [] })];
    default: return node.content ? blocksOf(node.content, ctx) : [];
  }
}

function tableOf(node, ctx) {
  const border = { style: BorderStyle.SINGLE, size: 4, color: '808080' };
  const borders = { top: border, bottom: border, left: border, right: border };
  const rows = (node.content ?? []).map((row) => new TableRow({
    tableHeader: (row.content ?? []).every((cell) => cell.type === 'tableHeader'),
    children: (row.content ?? []).map((cell) => {
      const attrs = cell.attrs ?? {};
      const width = Array.isArray(attrs.colwidth) && attrs.colwidth[0] ? { size: pxToTwips(attrs.colwidth[0]), type: WidthType.DXA } : undefined;
      const blocks = blocksOf(cell.content, ctx);
      return new TableCell({
        children: blocks.length ? blocks : [new Paragraph({ children: [] })], columnSpan: attrs.colspan > 1 ? attrs.colspan : undefined, rowSpan: attrs.rowspan > 1 ? attrs.rowspan : undefined,
        width, borders, margins: { top: 40, bottom: 40, left: 100, right: 100 }, verticalAlign: VerticalAlign.TOP,
        shading: colorOk(attrs.backgroundColor) ? { type: ShadingType.CLEAR, fill: hex(attrs.backgroundColor) } : cell.type === 'tableHeader' ? { type: ShadingType.CLEAR, fill: 'F2F2F2' } : undefined,
      });
    }),
  }));
  return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, borders });
}

const headingStyle = (size, color, font = 'Calibri Light', before = 240, after = 80) => ({ run: { font, size, color, bold: false }, paragraph: { spacing: { before, after }, keepNext: true } });

export async function toDocx(json, meta = defaultMeta()) {
  job = { comments: new Map(), meta, footnotes: {}, endnotes: {}, notes: 0, ends: 0, changes: 0, bookmarks: new Set() };
  const settings = { ...defaultMeta(), ...meta, margins: { ...defaultMeta().margins, ...(meta.margins ?? {}) } };
  const size = pageSizes[settings.pageSize] ?? pageSizes.A4;
  const landscape = settings.orientation === 'landscape';
  const textOf2 = (node) => (node.content ?? []).map((child) => child.text ?? textOf2(child)).join('');
  const ctx = { instance: 100, headings: (json?.content ?? []).filter((node) => node.type === 'heading' && node.attrs?.level <= 3 && textOf2(node).trim()).map((node) => ({ level: node.attrs.level, text: textOf2(node) })) };
  const children = blocksOf(json?.content ?? [], ctx);
  const levels = (format, texts) => Array.from({ length: 9 }, (_, level) => ({
    level, format, text: format === LevelFormat.BULLET ? texts[level % texts.length] : `%${level + 1}.`,
    alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } }, ...(format === LevelFormat.BULLET ? { run: { font: level % 3 === 1 ? 'Courier New' : level % 3 === 2 ? 'Segoe UI Symbol' : 'Calibri' } } : {}) },
  }));
  const footerChildren = [];
  if (settings.footer) footerChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: settings.footer, size: 18, color: '595959' })] }));
  if (settings.pageNumbers) footerChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '595959' })] }));
  const document = new Document({
    creator: 'Relay', title: settings.title || undefined, description: '',
    ...(settings.pageColor && /^#[0-9a-f]{6}$/i.test(settings.pageColor) ? { background: { color: settings.pageColor.slice(1).toUpperCase() } } : {}),
    styles: {
      default: {
        document: { run: { font: settings.font || 'Calibri', size: Math.round((settings.fontSize || 11) * 2) }, paragraph: { spacing: { after: 160, line: 259 } } },
        heading1: headingStyle(32, '2F5496'), heading2: headingStyle(26, '2F5496', 'Calibri Light', 160), heading3: headingStyle(24, '1F3763', 'Calibri Light', 160),
        heading4: { run: { font: 'Calibri Light', size: 22, italics: true, color: '2F5496' }, paragraph: { spacing: { before: 80, after: 40 }, keepNext: true } },
        heading5: { run: { font: 'Calibri Light', size: 22, color: '2F5496' }, paragraph: { spacing: { before: 80, after: 40 }, keepNext: true } },
        heading6: { run: { font: 'Calibri Light', size: 22, color: '1F3763' }, paragraph: { spacing: { before: 80, after: 40 }, keepNext: true } },
        hyperlink: { run: { color: '0563C1', underline: { type: UnderlineType.SINGLE } } },
      },
    },
    ...(job.comments.size ? { comments: { children: [...job.comments].map(([id, number]) => { const entry = meta.comments[id]; return { id: number, author: entry.author || 'Author', initials: String(entry.author || 'A').slice(0, 2).toUpperCase(), date: new Date(entry.date || Date.now()), children: [entry.text, ...(entry.replies ?? []).map((reply) => (reply.author ? reply.author + ': ' : '') + reply.text)].map((text) => new Paragraph({ children: [new TextRun(String(text ?? ''))] })) }; }) } } : {}),
    ...(job.notes ? { footnotes: job.footnotes } : {}),
    ...(job.ends ? { endnotes: job.endnotes } : {}),
    ...((json?.content ?? []).some((node) => node.type === 'contents') ? { features: { updateFields: true } } : {}),
    numbering: { config: [{ reference: 'relay-bullets', levels: levels(LevelFormat.BULLET, ['•', 'o', '▪']) }, { reference: 'relay-numbers', levels: levels(LevelFormat.DECIMAL, []) }] },
    sections: [{
      properties: {
        ...(settings.lineNumbers ? { lineNumbers: { countBy: 1, restart: LineNumberRestartFormat.CONTINUOUS } } : {}),
        ...(settings.columns > 1 ? { column: { count: settings.columns, space: 720 } } : {}),
        page: { ...(settings.pageBorders ? { borders: { pageBorders: { display: 'allPages', offsetFrom: 'page' }, pageBorderTop: { style: BorderStyle.SINGLE, size: 6, color: '808080', space: 24 }, pageBorderBottom: { style: BorderStyle.SINGLE, size: 6, color: '808080', space: 24 }, pageBorderLeft: { style: BorderStyle.SINGLE, size: 6, color: '808080', space: 24 }, pageBorderRight: { style: BorderStyle.SINGLE, size: 6, color: '808080', space: 24 } } } : {}), size: { width: size.width, height: size.height, orientation: landscape ? 'landscape' : 'portrait' },
          margin: { top: cmToTwips(settings.margins.top), bottom: cmToTwips(settings.margins.bottom), left: cmToTwips(settings.margins.left), right: cmToTwips(settings.margins.right) } },
      },
      headers: settings.header ? { default: new Header({ children: [new Paragraph({ children: [new TextRun({ text: settings.header, size: 18, color: '595959' })] })] }) } : undefined,
      footers: footerChildren.length ? { default: new Footer({ children: footerChildren }) } : undefined,
      children: children.length ? children : [new Paragraph({ children: [] })],
    }],
  });
  return Packer.toArrayBuffer(document);
}

// ---------- docx -> editor JSON ----------
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@_', trimValues: false, parseAttributeValue: false, parseTagValue: false, processEntities: true });
const tagOf = (node) => Object.keys(node).find((key) => key !== ':@' && key !== '#text');
const attrsOf = (node) => node[':@'] ?? {};
const childrenOf = (node) => node[tagOf(node)] ?? [];
const find = (nodes, name) => (nodes ?? []).find((node) => tagOf(node) === name);
const findAll = (nodes, name) => (nodes ?? []).filter((node) => tagOf(node) === name);
const attr = (node, name) => (node ? attrsOf(node)['@_' + name] : undefined);
const onValue = (node) => node && attr(node, 'w:val') !== '0' && attr(node, 'w:val') !== 'false' && attr(node, 'w:val') !== 'none';

function textOf(nodes) {
  let out = '';
  for (const node of nodes ?? []) {
    const tag = tagOf(node);
    if (tag === 'w:t') out += (childrenOf(node).map((part) => part['#text'] ?? '').join(''));
    else if (tag === 'w:tab') out += '\t';
  }
  return out;
}

export async function fromDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const read = async (name) => (zip.file(name) ? zip.file(name).async('string') : null);
  const documentXml = await read('word/document.xml');
  if (!documentXml) throw new Error('This is not a Word document.');
  const stylesXml = await read('word/styles.xml');
  const numberingXml = await read('word/numbering.xml');
  const relsXml = await read('word/_rels/document.xml.rels');

  const relationships = {};
  if (relsXml) for (const rel of findAll(childrenOf(parser.parse(relsXml).find((n) => tagOf(n) === 'Relationships')), 'Relationship')) relationships[attr(rel, 'Id')] = { target: attr(rel, 'Target'), mode: attr(rel, 'TargetMode') };

  // Styles: which style is a heading, and the run formatting a style carries.
  const styles = {};
  if (stylesXml) {
    const root = parser.parse(stylesXml).find((n) => tagOf(n) === 'w:styles');
    for (const style of findAll(childrenOf(root), 'w:style')) {
      const id = attr(style, 'w:styleId');
      const name = String(attr(find(childrenOf(style), 'w:name'), 'w:val') ?? '').toLowerCase();
      const heading = /^heading (\d)$/.exec(name);
      const pPr = find(childrenOf(style), 'w:pPr');
      const outline = pPr ? attr(find(childrenOf(pPr), 'w:outlineLvl'), 'w:val') : undefined;
      styles[id] = { name, level: heading ? Number(heading[1]) : name === 'title' ? 1 : outline !== undefined ? Number(outline) + 1 : 0, basedOn: attr(find(childrenOf(style), 'w:basedOn'), 'w:val'), rPr: find(childrenOf(style), 'w:rPr') };
    }
  }
  const headingLevelOf = (styleId, depth = 0) => { const style = styles[styleId]; if (!style || depth > 6) return 0; return style.level || headingLevelOf(style.basedOn, depth + 1); };

  // Numbering: numId -> bullet or decimal at each level
  const numbering = {};
  if (numberingXml) {
    const root = parser.parse(numberingXml).find((n) => tagOf(n) === 'w:numbering');
    const abstracts = {};
    for (const abstract of findAll(childrenOf(root), 'w:abstractNum')) {
      const levels = {};
      for (const level of findAll(childrenOf(abstract), 'w:lvl')) levels[attr(level, 'w:ilvl')] = attr(find(childrenOf(level), 'w:numFmt'), 'w:val');
      abstracts[attr(abstract, 'w:abstractNumId')] = levels;
    }
    for (const num of findAll(childrenOf(root), 'w:num')) numbering[attr(num, 'w:numId')] = abstracts[attr(find(childrenOf(num), 'w:abstractNumId'), 'w:val')] ?? {};
  }

  // The font the document starts from
  const defaults = {};
  if (stylesXml) {
    const rootStyles = parser.parse(stylesXml).find((n) => tagOf(n) === 'w:styles');
    const base = find(childrenOf(find(childrenOf(find(childrenOf(rootStyles), 'w:docDefaults') ?? { x: [] }), 'w:rPrDefault') ?? { x: [] }), 'w:rPr');
    const normal = findAll(childrenOf(rootStyles), 'w:style').find((style) => attr(style, 'w:default') === '1' && attr(style, 'w:type') === 'paragraph');
    for (const rPr of [base, normal && find(childrenOf(normal), 'w:rPr')]) {
      if (!rPr) continue;
      const fonts = find(childrenOf(rPr), 'w:rFonts');
      if (attr(fonts, 'w:ascii')) defaults.font = attr(fonts, 'w:ascii');
      else if (/minor/i.test(attr(fonts, 'w:asciiTheme') ?? '')) defaults.font = (await read('word/theme/theme1.xml'))?.match(/<a:minorFont>\s*<a:latin typeface="([^"]+)"/)?.[1] ?? defaults.font;
      const size = attr(find(childrenOf(rPr), 'w:sz'), 'w:val');
      if (size) defaults.size = Number(size) / 2;
    }
  }
  // Comments, footnotes and endnotes
  const plainText = (node) => childrenOf(node).filter((child) => tagOf(child)).map((child) => (tagOf(child) === 'w:t' ? childrenOf(child).map((part) => part['#text'] ?? '').join('') : ['w:pPr', 'w:rPr'].includes(tagOf(child)) ? '' : plainText(child) + (tagOf(child) === 'w:p' ? '\n' : ''))).join('');
  const comments = {};
  const commentsXml = await read('word/comments.xml');
  if (commentsXml) for (const entry of findAll(childrenOf(parser.parse(commentsXml).find((n) => tagOf(n) === 'w:comments')), 'w:comment')) comments['c' + attr(entry, 'w:id')] = { text: plainText(entry).trim(), author: attr(entry, 'w:author') ?? '', date: attr(entry, 'w:date') ?? '', replies: [] };
  const notes = { footnote: {}, endnote: {} };
  for (const kind of ['footnote', 'endnote']) { const xml = await read('word/' + kind + 's.xml'); if (xml) for (const entry of findAll(childrenOf(parser.parse(xml).find((n) => tagOf(n) === 'w:' + kind + 's')), 'w:' + kind)) notes[kind][attr(entry, 'w:id')] = plainText(entry).trim(); }

  const images = {};
  const imageFor = async (relId) => {
    if (images[relId] !== undefined) return images[relId];
    const target = relationships[relId]?.target;
    const file = target ? zip.file('word/' + String(target).replace(/^\//, '').replace(/^word\//, '')) : null;
    if (!file) return (images[relId] = null);
    const ext = /\.(png|jpe?g|gif|bmp)$/i.exec(target)?.[1]?.toLowerCase();
    if (!ext) return (images[relId] = null);
    images[relId] = 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + await file.async('base64');
    return images[relId];
  };

  function marksOf(rPr, inherited = []) {
    const marks = [...inherited];
    const add = (mark) => { const at = marks.findIndex((entry) => entry.type === mark.type); if (at >= 0) marks.splice(at, 1); marks.push(mark); };
    if (!rPr) return marks;
    const props = childrenOf(rPr);
    const b = find(props, 'w:b'); if (b) { if (onValue(b)) add({ type: 'bold' }); else { const at = marks.findIndex((entry) => entry.type === 'bold'); if (at >= 0) marks.splice(at, 1); } }
    const i = find(props, 'w:i'); if (i && onValue(i)) add({ type: 'italic' });
    const u = find(props, 'w:u'); if (u && onValue(u)) add({ type: 'underline' });
    const s = find(props, 'w:strike'); if (s && onValue(s)) add({ type: 'strike' });
    const va = attr(find(props, 'w:vertAlign'), 'w:val'); if (va === 'superscript') add({ type: 'superscript' }); else if (va === 'subscript') add({ type: 'subscript' });
    const textStyle = {};
    const color = attr(find(props, 'w:color'), 'w:val'); if (color && color !== 'auto') textStyle.color = '#' + color;
    const size = attr(find(props, 'w:sz'), 'w:val'); if (size) textStyle.fontSize = size / 2 + 'pt';
    const fonts = find(props, 'w:rFonts'); const family = attr(fonts, 'w:ascii') ?? attr(fonts, 'w:hAnsi'); if (family) textStyle.fontFamily = family;
    if (Object.keys(textStyle).length) add({ type: 'textStyle', attrs: { color: null, fontFamily: null, fontSize: null, ...textStyle } });
    const shading = attr(find(props, 'w:shd'), 'w:fill'); if (shading && shading !== 'auto' && shading !== 'FFFFFF') add({ type: 'highlight', attrs: { color: '#' + shading } });
    const highlight = attr(find(props, 'w:highlight'), 'w:val');
    if (highlight && highlight !== 'none') add({ type: 'highlight', attrs: { color: { yellow: '#FFFF00', green: '#00FF00', cyan: '#00FFFF', magenta: '#FF00FF', red: '#FF0000', blue: '#0000FF', lightGray: '#D3D3D3' }[highlight] ?? '#FFFF00' } });
    return marks;
  }

  const openComments = new Set();
  const openBookmarks = new Map();
  async function inlineOf(nodes, inherited = [], styleRun = null) {
    const out = [];
    for (const node of nodes ?? []) {
      const tag = tagOf(node);
      if (tag === 'w:commentRangeStart') { if (comments['c' + attr(node, 'w:id')]) openComments.add('c' + attr(node, 'w:id')); continue; }
      if (tag === 'w:commentRangeEnd') { openComments.delete('c' + attr(node, 'w:id')); continue; }
      if (tag === 'w:bookmarkStart') { const name = attr(node, 'w:name'); if (name && !/^_(?:Toc|GoBack|Hlk|Ref)/.test(name)) openBookmarks.set(attr(node, 'w:id'), name); continue; }
      if (tag === 'w:bookmarkEnd') { openBookmarks.delete(attr(node, 'w:id')); continue; }
      if (tag === 'w:del' || tag === 'w:ins') { const mark = { type: tag === 'w:ins' ? 'insertion' : 'deletion', attrs: { author: attr(node, 'w:author') ?? null, date: attr(node, 'w:date') ?? null } }; out.push(...await inlineOf(childrenOf(node), [...inherited, mark])); continue; }
      if (tag === 'w:r') {
        const props = childrenOf(node);
        const rPr = find(props, 'w:rPr');
        const rStyle = rPr ? attr(find(childrenOf(rPr), 'w:rStyle'), 'w:val') : null;
        const marks = [...marksOf(rPr, marksOf(rStyle && styles[rStyle]?.rPr, marksOf(styleRun, inherited))), ...[...openComments].map((id) => ({ type: 'comment', attrs: { id } })), ...[...openBookmarks.values()].map((name) => ({ type: 'bookmark', attrs: { name } }))];
        for (const part of props) {
          const partTag = tagOf(part);
          if (partTag === 'w:footnoteReference' || partTag === 'w:endnoteReference') {
            const kind = partTag.slice(2, -9);
            const text = notes[kind][attr(part, 'w:id')];
            if (text !== undefined) out.push({ type: 'note', attrs: { text, kind } });
          } else if (partTag === 'w:t' || partTag === 'w:delText' || partTag === 'w:tab') {
            const text = partTag !== 'w:tab' ? childrenOf(part).map((item) => item['#text'] ?? '').join('') : '\t';
            if (text) out.push({ type: 'text', text, ...(marks.length && { marks }) });
          } else if (partTag === 'w:br') {
            if (attr(part, 'w:type') === 'page') out.push({ type: 'pageBreak' }); else out.push({ type: 'hardBreak' });
          } else if (partTag === 'w:drawing') {
            const blip = JSON.stringify(part).match(/"@_r:embed":"([^"]+)"/);
            const extent = JSON.stringify(part).match(/"wp:extent"[^}]*?"@_cx":"(\d+)","@_cy":"(\d+)"/);
            const src = blip ? await imageFor(blip[1]) : null;
            if (src) out.push({ type: 'image', attrs: { src, width: extent ? Math.round(extent[1] / 9525) : null, height: extent ? Math.round(extent[2] / 9525) : null, alt: null, title: null } });
          }
        }
      } else if (tag === 'w:hyperlink') {
        const relId = attr(node, 'r:id');
        const href = relId ? relationships[relId]?.target : attr(node, 'w:anchor') ? '#' + attr(node, 'w:anchor') : null;
        const inner = await inlineOf(childrenOf(node), inherited);
        for (const item of inner) if (item.type === 'text' && href) item.marks = [...(item.marks ?? []).filter((mark) => mark.type !== 'underline'), { type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow', class: null } }];
        out.push(...inner);
      } else if (tag === 'w:smartTag' || tag === 'w:sdt' || tag === 'w:fldSimple') out.push(...await inlineOf(childrenOf(node).flatMap((child) => (tagOf(child) === 'w:sdtContent' ? childrenOf(child) : [child])), inherited));
    }
    // merge neighbours with the same marks
    const merged = [];
    for (const item of out) {
      const last = merged.at(-1);
      if (last && item.type === 'text' && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(item.marks ?? [])) last.text += item.text;
      else merged.push(item);
    }
    return merged;
  }

  // The letters a paragraph style brings along (Title, Quote, a style of one's own), nearest last.
  function styleRunOf(styleId, depth = 0) {
    const style = styles[styleId];
    if (!style || depth > 6 || style.name === 'normal' || /^(?:list|toc|header|footer|footnote)/.test(style.name)) return null;
    const parent = styleRunOf(style.basedOn, depth + 1);
    const own = style.rPr ? childrenOf(style.rPr) : [];
    const rest = parent ? childrenOf(parent).filter((entry) => !own.some((mine) => tagOf(mine) === tagOf(entry))) : [];
    return own.length || rest.length ? { 'w:rPr': [...rest, ...own] } : null;
  }
  async function paragraphOf(node) {
    const props = childrenOf(node);
    const pPr = find(props, 'w:pPr');
    const pProps = pPr ? childrenOf(pPr) : [];
    const styleId = attr(find(pProps, 'w:pStyle'), 'w:val');
    const level = styleId ? headingLevelOf(styleId) : 0;
    const content = await inlineOf(props.filter((child) => tagOf(child) !== 'w:pPr'), [], level ? null : styleRunOf(styleId));
    const attrs = {};
    const markNode = find(pProps, 'w:rPr');
    const markProps = markNode ? childrenOf(markNode) : [];
    const paraMark = find(markProps, 'w:ins') ?? find(markProps, 'w:del');
    if (paraMark) attrs.paraMark = { type: tagOf(paraMark) === 'w:ins' ? 'insertion' : 'deletion', author: attr(paraMark, 'w:author') ?? null, date: attr(paraMark, 'w:date') ?? null };
    const jc = attr(find(pProps, 'w:jc'), 'w:val');
    if (jc) attrs.textAlign = { both: 'justify', center: 'center', right: 'right', end: 'right', left: 'left', start: 'left' }[jc] ?? null;
    const spacing = find(pProps, 'w:spacing');
    if (spacing) {
      if (attr(spacing, 'w:before') !== undefined) attrs.spaceBefore = Number(attr(spacing, 'w:before')) / 20;
      if (attr(spacing, 'w:after') !== undefined) attrs.spaceAfter = Number(attr(spacing, 'w:after')) / 20;
      if (attr(spacing, 'w:line') !== undefined && (attr(spacing, 'w:lineRule') ?? 'auto') === 'auto') attrs.lineHeight = String(Math.round((Number(attr(spacing, 'w:line')) / 240) * 100) / 100);
    }
    const ind = find(pProps, 'w:ind');
    if (ind) {
      if (attr(ind, 'w:left') ?? attr(ind, 'w:start')) attrs.indentLeft = Math.round(Number(attr(ind, 'w:left') ?? attr(ind, 'w:start')) / 15);
      if (attr(ind, 'w:right') ?? attr(ind, 'w:end')) attrs.indentRight = Math.round(Number(attr(ind, 'w:right') ?? attr(ind, 'w:end')) / 15);
      if (attr(ind, 'w:firstLine')) attrs.indentFirst = Math.round(Number(attr(ind, 'w:firstLine')) / 15);
    }
    const edges = childrenOf(find(pProps, 'w:pBdr') ?? { x: [] }).map((edge) => (['nil', 'none'].includes(attr(edge, 'w:val')) ? null : tagOf(edge).slice(2)));
    if (content.length && edges.some(Boolean)) attrs.borders = edges.filter(Boolean).length >= 3 ? 'box' : edges.includes('bottom') ? 'bottom' : edges.includes('top') ? 'top' : edges.includes('left') ? 'left' : null;
    const fill = attr(find(pProps, 'w:shd'), 'w:fill');
    if (fill && /^[0-9a-f]{6}$/i.test(fill) && fill.toUpperCase() !== 'FFFFFF') attrs.shading = '#' + fill.toUpperCase();
    const numPr = find(pProps, 'w:numPr');
    const list = numPr ? { numId: attr(find(childrenOf(numPr), 'w:numId'), 'w:val'), level: Number(attr(find(childrenOf(numPr), 'w:ilvl'), 'w:val') ?? 0) } : null;
    if (content.length === 1 && content[0].type === 'pageBreak') return { block: { type: 'pageBreak' } };
    const box = /^([\u2610\u2611\u2612])\s*/.exec(content[0]?.type === 'text' ? content[0].text : '');
    if (box) { content[0].text = content[0].text.slice(box[0].length); if (!content[0].text) content.shift(); delete attrs.indentLeft; delete attrs.indentFirst; return { task: { type: 'taskItem', attrs: { checked: box[1] !== '\u2610' }, content: [{ type: 'paragraph', attrs, ...(content.length && { content }) }] } }; }
    const hasBottomBorder = pPr && find(childrenOf(find(pProps, 'w:pBdr') ?? { 'w:pBdr': [] }), 'w:bottom') && !content.length;
    if (hasBottomBorder) return { block: { type: 'horizontalRule' } };
    const block = level ? { type: 'heading', attrs: { level: Math.min(level, 6), ...attrs }, content } : { type: 'paragraph', attrs, content };
    if (!block.content.length) delete block.content;
    return { block, list };
  }

  // Lists: neighbouring list paragraphs with the same numId become one list, nested by level.
  function buildLists(items) {
    const out = [];
    let stack = null;
    const flush = () => { stack = null; };
    for (const entry of items) {
      if (entry.task) { flush(); if (out.at(-1)?.type === 'taskList') out.at(-1).content.push(entry.task); else out.push({ type: 'taskList', content: [entry.task] }); continue; }
      if (!entry.list || entry.block.type === 'heading') { flush(); out.push(entry.block); continue; }
      const ordered = (numbering[entry.list.numId]?.[entry.list.level] ?? 'decimal') !== 'bullet';
      if (!stack || stack.numId !== entry.list.numId) {
        stack = { numId: entry.list.numId, lists: [] };
        const root = { type: ordered ? 'orderedList' : 'bulletList', content: [] };
        stack.lists.push(root);
        out.push(root);
      }
      const level = entry.list.level;
      while (stack.lists.length - 1 < level) {
        const parent = stack.lists.at(-1);
        const hostItem = parent.content.at(-1) ?? (parent.content.push({ type: 'listItem', content: [{ type: 'paragraph' }] }), parent.content.at(-1));
        const nested = { type: ordered ? 'orderedList' : 'bulletList', content: [] };
        hostItem.content.push(nested);
        stack.lists.push(nested);
      }
      stack.lists.length = level + 1;
      stack.lists[level].content.push({ type: 'listItem', content: [{ ...entry.block, type: 'paragraph' }] });
    }
    return out;
  }

  async function tableOf(node) {
    const rows = [];
    const above = {}; // column -> the cell a vertical merge continues
    for (const row of findAll(childrenOf(node), 'w:tr')) {
      const cells = [];
      let column = Number(attr(find(childrenOf(find(childrenOf(row), 'w:trPr') ?? { x: [] }), 'w:gridBefore'), 'w:val') ?? 0);
      const isHeader = Boolean(find(childrenOf(find(childrenOf(row), 'w:trPr') ?? { 'w:trPr': [] }), 'w:tblHeader'));
      for (const cell of findAll(childrenOf(row), 'w:tc')) {
        const tcPr = find(childrenOf(cell), 'w:tcPr');
        const props = tcPr ? childrenOf(tcPr) : [];
        const span = Number(attr(find(props, 'w:gridSpan'), 'w:val') ?? 1);
        const merge = attr(find(props, 'w:vMerge'), 'w:val');
        const start = column;
        column += span;
        if (find(props, 'w:vMerge') && merge !== 'restart') { if (above[start]) above[start].attrs.rowspan += 1; continue; }
        delete above[start];
        const width = attr(find(props, 'w:tcW'), 'w:w');
        const fill = attr(find(props, 'w:shd'), 'w:fill');
        const blocks = await blocksFrom(childrenOf(cell));
        cells.push({ type: isHeader ? 'tableHeader' : 'tableCell', attrs: { colspan: span, rowspan: 1, colwidth: width ? [Math.round(Number(width) / 15)] : null, backgroundColor: fill && fill !== 'auto' ? '#' + fill : null }, content: blocks.length ? blocks : [{ type: 'paragraph' }] });
        if (merge === 'restart') above[start] = cells.at(-1);
      }
      if (cells.length) rows.push({ type: 'tableRow', content: cells });
    }
    return { type: 'table', content: rows };
  }

  async function blocksFrom(nodes) {
    const items = [];
    for (const node of nodes) {
      const tag = tagOf(node);
      if (tag === 'w:p') items.push(await paragraphOf(node));
      else if (tag === 'w:tbl') items.push({ block: await tableOf(node) });
      else if (tag === 'w:sdt' && /TOC \\/.test(JSON.stringify(node))) items.push({ block: { type: 'contents' } });
      else if (tag === 'w:sdt') items.push(...(await Promise.all(childrenOf(find(childrenOf(node), 'w:sdtContent') ?? { x: [] }).filter((child) => tagOf(child) === 'w:p').map(paragraphOf))));
    }
    return buildLists(items);
  }

  const root = parser.parse(documentXml).find((n) => tagOf(n) === 'w:document');
  const body = find(childrenOf(root), 'w:body');
  const content = await blocksFrom(childrenOf(body));
  const meta = defaultMeta();
  const section = find(childrenOf(body), 'w:sectPr');
  if (section) {
    const props = childrenOf(section);
    const size = find(props, 'w:pgSz');
    if (size) {
      const width = Number(attr(size, 'w:w')); const height = Number(attr(size, 'w:h'));
      const landscape = attr(size, 'w:orient') === 'landscape' || width > height;
      const [short, long] = [Math.min(width, height), Math.max(width, height)];
      meta.orientation = landscape ? 'landscape' : 'portrait';
      meta.pageSize = Object.entries(pageSizes).find(([, dims]) => Math.abs(dims.width - short) < 60 && Math.abs(dims.height - long) < 60)?.[0] ?? 'A4';
    }
    if (find(props, 'w:lnNumType')) meta.lineNumbers = true;
    if (find(props, 'w:pgBorders')) meta.pageBorders = true;
    const cols = find(props, 'w:cols');
    if (cols && Number(attr(cols, 'w:num')) > 1) meta.columns = Math.min(3, Number(attr(cols, 'w:num')));
    const margin = find(props, 'w:pgMar');
    if (margin) meta.margins = { top: twipsToCm(Number(attr(margin, 'w:top'))), bottom: twipsToCm(Number(attr(margin, 'w:bottom'))), left: twipsToCm(Number(attr(margin, 'w:left'))), right: twipsToCm(Number(attr(margin, 'w:right'))) };
  }
  const background = find(childrenOf(root), 'w:background');
  if (/^[0-9a-f]{6}$/i.test(attr(background, 'w:color') ?? '')) meta.pageColor = '#' + attr(background, 'w:color').toUpperCase();
  if (defaults.font) meta.font = defaults.font;
  if (defaults.size) meta.fontSize = defaults.size;
  meta.comments = comments;
  // Header and footer text (the first of each), ignoring Word field instructions such as PAGE / NUMPAGES.
  const extractFieldCleanText = (nodes) => {
    const parts = [];
    const walk = (list) => {
      for (const node of list ?? []) {
        const tag = tagOf(node);
        if (!tag || tag === 'w:instrText' || tag === 'w:fldSimple') continue;
        if (tag === 'w:t') {
          const t = childrenOf(node).map((part) => part['#text'] ?? '').join('');
          if (t && !/^\s*$/.test(t)) parts.push(t);
        } else {
          walk(childrenOf(node));
        }
      }
    };
    walk(nodes);
    return parts.join(' ').replace(/\s+/g, ' ').replace(/^\s*(?:PAGE|NUMPAGES)(?:\s+\d+)?\s*$/i, '').trim();
  };
  for (const [name, key] of [['header', 'header'], ['footer', 'footer']]) {
    const file = Object.keys(zip.files).find((entry) => new RegExp('^word/' + name + '\\d*\\.xml$').test(entry));
    if (!file) continue;
    const rawXml = await zip.file(file).async('string');
    const xml = parser.parse(rawXml);
    meta[key] = extractFieldCleanText(xml);
    if (name === 'footer' && /<w:instrText[^>]*>\s*PAGE\b|\bPAGE\b/.test(rawXml)) meta.pageNumbers = true;
  }
  const core = await read('docProps/core.xml');
  const title = core && /<dc:title>([^<]*)<\/dc:title>/.exec(core);
  if (title) meta.title = title[1];
  return { doc: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }, meta };
}
