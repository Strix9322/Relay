// What the grid keeps outside its cells (filters, rules, drop-downs, notes, pictures, charts) <-> the parts of an .xlsx file.
import JSZip from 'jszip';
import { presets, shapeOf } from './shapes.js';
import { chartXml, readChartXml, parseReference } from './chart.js';

export const letters = (index) => { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };
const columnIndex = (text) => [...text].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
const address = (range) => { const a = letters(range.startColumn) + (range.startRow + 1); const b = letters(range.endColumn) + (range.endRow + 1); return a === b ? a : a + ':' + b; };
export function rangesOf(text) {
  return String(text ?? '').split(/[\s,]+/).filter(Boolean).map((part) => {
    const match = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(part);
    if (!match) return null;
    const [, c1, r1, c2 = c1, r2 = r1] = match;
    return { startRow: Number(r1) - 1, endRow: Number(r2) - 1, startColumn: columnIndex(c1), endColumn: columnIndex(c2) };
  }).filter(Boolean);
}
// "#abc", "#aabbcc", "rgb(1,2,3)", "rgba(...)" -> "AABBCC"
export function hexColor(value) {
  const text = String(value ?? '').trim();
  const long = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(text);
  if (long) return long[1].toUpperCase();
  const small = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (small) return small.slice(1).map((part) => part + part).join('').toUpperCase();
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
  return rgb ? rgb.slice(1).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
}
const argb = (value) => { const hex = hexColor(value); return hex ? { argb: 'FF' + hex } : undefined; };
export const resourceOf = (data, name) => { const found = data.resources?.find((entry) => entry.name === name); try { return found?.data ? JSON.parse(found.data) : null; } catch { return null; } };
const unformula = (text) => String(text ?? '').replace(/^=/, '');
const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- grid -> Excel: rules of one sheet, put on the ExcelJS worksheet ----------
const compare = new Set(['greaterThan', 'greaterThanOrEqual', 'lessThan', 'lessThanOrEqual', 'equal', 'notEqual', 'between', 'notBetween']);
function differential(style) {
  const out = {};
  const font = {};
  if (style?.bl) font.bold = true;
  if (style?.it) font.italic = true;
  if (style?.ul?.s) font.underline = true;
  if (style?.st?.s) font.strike = true;
  if (argb(style?.cl?.rgb)) font.color = argb(style.cl.rgb);
  if (Object.keys(font).length) out.font = font;
  if (argb(style?.bg?.rgb)) out.fill = { type: 'pattern', pattern: 'solid', bgColor: argb(style.bg.rgb) };
  return out;
}
const limit = (value) => ({ type: { min: 'min', max: 'max', num: 'num', percent: 'percent', percentile: 'percentile', formula: 'formula' }[value?.type] ?? 'num', ...(value?.value !== undefined && { value: value.type === 'formula' ? unformula(value.value) : value.value }) });
export function writeConditional(sheet, rules) {
  rules.forEach(({ rule, ranges, stopIfTrue }, at) => {
    const ref = ranges.map(address).join(' ');
    const first = ranges[0];
    if (!first) return;
    const cell = letters(first.startColumn) + (first.startRow + 1);
    const absolute = ranges.map((range) => `$${letters(range.startColumn)}$${range.startRow + 1}:$${letters(range.endColumn)}$${range.endRow + 1}`)[0];
    const base = { priority: at + 1, ...(stopIfTrue && { stopIfTrue: true }) };
    const style = differential(rule.style);
    const quoted = `"${String(rule.value ?? '').replace(/"/g, '""')}"`;
    let out = null;
    if (rule.type === 'colorScale') out = { type: 'colorScale', cfvo: rule.config.map((entry) => limit(entry.value)), color: rule.config.map((entry) => argb(entry.color) ?? { argb: 'FFFFFFFF' }) };
    else if (rule.type === 'dataBar') out = { type: 'dataBar', cfvo: [limit(rule.config.min), limit(rule.config.max)], color: argb(rule.config.positiveColor), gradient: rule.config.isGradient !== false, showValue: rule.isShowValue !== false };
    else if (rule.type === 'iconSet') {
      const list = rule.config ?? [];
      const known = { 3: '3TrafficLights', 4: '4TrafficLights', 5: '5Arrows' }[list.length];
      if (known) out = { type: 'iconSet', iconSet: /arrow/i.test(list[0]?.iconType ?? '') ? list.length + 'Arrows' : known, showValue: rule.isShowValue !== false, cfvo: list.map((entry, i) => (i === list.length - 1 ? { type: 'percent', value: 0 } : limit(entry.value))).toReversed() };
    } else if (rule.subType === 'number' && compare.has(rule.operator)) out = { type: 'cellIs', operator: rule.operator, formulae: [].concat(rule.value).map((value) => unformula(value)), style };
    else if (rule.subType === 'formula') out = { type: 'expression', formulae: [unformula(rule.value)], style };
    else if (rule.subType === 'duplicateValues') out = { type: 'expression', formulae: [`AND(${cell}<>"",COUNTIF(${absolute},${cell})>1)`], style };
    else if (rule.subType === 'uniqueValues') out = { type: 'expression', formulae: [`AND(${cell}<>"",COUNTIF(${absolute},${cell})=1)`], style };
    else if (rule.subType === 'rank') out = { type: 'top10', rank: Number(rule.value) || 10, percent: Boolean(rule.isPercent), bottom: Boolean(rule.isBottom), style };
    else if (rule.subType === 'average') {
      if (rule.operator === 'greaterThan' || rule.operator === 'lessThan') out = { type: 'aboveAverage', aboveAverage: rule.operator === 'greaterThan', style };
      else out = { type: 'expression', formulae: [`${cell}${{ greaterThanOrEqual: '>=', lessThanOrEqual: '<=', equal: '=', notEqual: '<>' }[rule.operator] ?? '='}AVERAGE(${absolute})`], style };
    } else if (rule.subType === 'text') {
      const formula = { containsText: `NOT(ISERROR(SEARCH(${quoted},${cell})))`, notContainsText: `ISERROR(SEARCH(${quoted},${cell}))`, beginsWith: `LEFT(${cell},${String(rule.value ?? '').length})=${quoted}`, endsWith: `RIGHT(${cell},${String(rule.value ?? '').length})=${quoted}`,
        equal: `${cell}=${quoted}`, notEqual: `${cell}<>${quoted}`, containsBlanks: `LEN(TRIM(${cell}))=0`, notContainsBlanks: `LEN(TRIM(${cell}))>0`, containsErrors: `ISERROR(${cell})`, notContainsErrors: `NOT(ISERROR(${cell}))` }[rule.operator];
      if (formula) out = { type: 'expression', formulae: [formula], style };
    } else if (rule.subType === 'timePeriod' && rule.operator) out = { type: 'timePeriod', timePeriod: rule.operator, formulae: undefined, style };
    if (out) sheet.addConditionalFormatting({ ref, rules: [{ ...base, ...out }] });
  });
}
const listText = (text) => { try { const list = JSON.parse(text); if (Array.isArray(list)) return list.map(String).join(','); } catch { /* "a,b" or a range */ } return String(text ?? ''); };
export function writeValidation(sheet, rules) {
  for (const rule of rules) {
    const type = { list: 'list', listMultiple: 'list', checkbox: 'list', whole: 'whole', decimal: 'decimal', date: 'date', textLength: 'textLength', custom: 'custom' }[rule.type];
    if (!type) continue;
    const options = { type, allowBlank: rule.allowBlank !== false, showErrorMessage: rule.errorStyle !== 2, formulae: [] };
    if (rule.type === 'checkbox') options.formulae = ['"TRUE,FALSE"'];
    else if (type === 'list') { const text = String(rule.formula1 ?? ''); options.formulae = [text.startsWith('=') ? text.slice(1) : `"${listText(text).replace(/"/g, '""')}"`]; }
    else options.formulae = [rule.formula1, rule.formula2].filter((value) => value !== undefined && value !== '').map((value) => (type === 'date' && !/^=/.test(value) && !Number.isFinite(Number(value)) ? new Date(value + 'T00:00:00Z') : Number.isFinite(Number(value)) ? Number(value) : unformula(value)));
    if (!['list', 'custom'].includes(type)) options.operator = rule.operator ?? 'between';
    if (rule.error) Object.assign(options, { error: rule.error, errorTitle: rule.errorTitle });
    if (rule.prompt) Object.assign(options, { showInputMessage: true, prompt: rule.prompt, promptTitle: rule.promptTitle });
    for (const range of rule.ranges ?? []) sheet.dataValidations.add(address(range), options);
  }
}
export function writePictures(book, sheet, drawings, source) {
  const width = (column) => source.columnData?.[column]?.w ?? source.defaultColumnWidth ?? 64;
  const height = (row) => source.rowData?.[row]?.h ?? source.defaultRowHeight ?? 20;
  for (const id of drawings?.order ?? []) {
    const drawing = drawings.data?.[id];
    const image = /^data:image\/(png|jpe?g|gif);base64,(.+)$/s.exec(drawing?.source ?? '');
    if (!image || drawing.drawingType !== 0) continue;
    const imageId = book.addImage({ base64: image[2], extension: image[1] === 'jpg' ? 'jpeg' : image[1] });
    const from = drawing.sheetTransform?.from ?? drawing.axisAlignSheetTransform?.from ?? { row: drawing.row ?? 0, rowOffset: drawing.rowOffset ?? 0, column: drawing.column ?? 0, columnOffset: drawing.columnOffset ?? 0 };
    const start = drawing.column !== undefined ? { column: drawing.column, columnOffset: drawing.columnOffset ?? 0, row: drawing.row ?? 0, rowOffset: drawing.rowOffset ?? 0 } : from;
    sheet.addImage(imageId, { tl: { col: start.column + Math.min(0.99, start.columnOffset / width(start.column)), row: start.row + Math.min(0.99, start.rowOffset / height(start.row)) }, ext: { width: drawing.transform?.width ?? drawing.width ?? 100, height: drawing.transform?.height ?? drawing.height ?? 100 }, editAs: 'oneCell' });
  }
}

// ---------- charts and filter choices: written into the finished file, ExcelJS knows neither ----------
const pixelToEmu = (value) => Math.max(0, Math.round(value * 9525));
const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const emptyRelations = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
function addRelation(xml, type, target) {
  const used = [...xml.matchAll(/Id="rId(\d+)"/g)].map((match) => Number(match[1]));
  const id = 'rId' + (Math.max(0, ...used) + 1);
  return { id, xml: xml.replace('</Relationships>', `<Relationship Id="${id}" Type="${relations}/${type}" Target="${target}"/></Relationships>`) };
}
// Where each worksheet lives in the file, by sheet name.
export async function sheetPaths(zip) {
  const book = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const targets = Object.fromEntries([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => [/Id="([^"]+)"/.exec(tag)?.[1], /Target="([^"]+)"/.exec(tag)?.[1]]));
  const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return [...book.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)].map(([tag]) => { const target = targets[/r:id="([^"]+)"/.exec(tag)?.[1]] ?? ''; return { name: unescape(/name="([^"]*)"/.exec(tag)?.[1] ?? ''), path: target.startsWith('/') ? target.slice(1) : 'xl/' + target }; });
}
const relsPath = (path) => path.replace(/([^/]+)$/, '_rels/$1.rels');
const resolve = (from, target) => { if (target.startsWith('/')) return target.slice(1); const parts = from.split('/').slice(0, -1); for (const part of target.split('/')) { if (part === '..') parts.pop(); else if (part !== '.') parts.push(part); } return parts.join('/'); };

// charts: [{ sheet, spec, data, anchor: { column, columnOffset, row, rowOffset, width, height } }]; filters: [{ sheet, columns }]
// threads: [{ sheet, guid, cell, id, author, date, text, resolved, replies: [{ id, author, date, text }] }]
const guidOf = (id) => { const digits = [...String(id)].reduce((hash, char) => [0, 1, 2, 3].map((n) => (Math.imul(hash[n] ^ (char.charCodeAt(0) + n * 131), 16777619 + n * 2) >>> 0)), [2166136261, 3735928559, 305419896, 2596069104]).map((n) => n.toString(16).padStart(8, '0')).join('').toUpperCase(); return '{' + [digits.slice(0, 8), digits.slice(8, 12), digits.slice(12, 16), digits.slice(16, 20), digits.slice(20)].join('-') + '}'; };
const stamp = (date) => { const value = new Date(date); return (Number.isNaN(value.getTime()) ? new Date() : value).toISOString().slice(0, 22); };
export const threadNote = (thread) => '[Threaded comment]\n\nYour version of Excel allows you to read this threaded comment; however, any edits to it will get removed if the file is opened in a newer version of Excel.\n\nComment:\n    ' + thread.text + thread.replies.map((reply) => '\nReply:\n    ' + reply.text).join('') + '\u200B' + guidOf(thread.id);
const threadNamespace = 'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments';
async function writeThreads(zip, threads, paths, escape, types) {
  const people = [...new Set(threads.flatMap((thread) => [thread.author, ...thread.replies.map((reply) => reply.author)]))];
  const person = (name) => guidOf('person ' + name);
  zip.file('xl/persons/person.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<personList xmlns="' + threadNamespace + '">' + people.map((name) => '<person displayName="' + escape(name) + '" id="' + person(name) + '" userId="' + escape(name) + '" providerId="None"/>').join('') + '</personList>');
  types = types.replace('</Types>', '<Override PartName="/xl/persons/person.xml" ContentType="application/vnd.ms-excel.person+xml"/></Types>');
  const bookRels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const bookId = 'rId' + (Math.max(0, ...[...bookRels.matchAll(/Id="rId(\d+)"/g)].map((match) => Number(match[1]))) + 1);
  zip.file('xl/_rels/workbook.xml.rels', bookRels.replace('</Relationships>', '<Relationship Id="' + bookId + '" Type="http://schemas.microsoft.com/office/2017/10/relationships/person" Target="persons/person.xml"/></Relationships>'));
  let number = 0;
  for (const name of new Set(threads.map((thread) => thread.sheet))) {
    const path = paths[name];
    const rels = path && zip.file(relsPath(path)) ? await zip.file(relsPath(path)).async('string') : null;
    const commentsTarget = rels && /<Relationship\b(?=[^>]*\/comments")[^>]*Target="([^"]+)"/.exec(rels)?.[1];
    if (!commentsTarget) continue;
    number += 1;
    const list = threads.filter((thread) => thread.sheet === name);
    const line = (entry, thread, parent) => '<threadedComment ref="' + thread.cell + '" dT="' + stamp(entry.date) + '" personId="' + person(entry.author) + '" id="' + guidOf(entry.id) + '"' + (parent ? ' parentId="' + guidOf(thread.id) + '"' : thread.resolved ? ' done="1"' : '') + '><text>' + escape(entry.text) + '</text></threadedComment>';
    zip.file('xl/threadedComments/threadedComment' + number + '.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<ThreadedComments xmlns="' + threadNamespace + '">' + list.map((thread) => line(thread, thread) + thread.replies.map((reply) => line(reply, thread, true)).join('')).join('') + '</ThreadedComments>');
    types = types.replace('</Types>', '<Override PartName="/xl/threadedComments/threadedComment' + number + '.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"/></Types>');
    const id = 'rId' + (Math.max(0, ...[...rels.matchAll(/Id="rId(\d+)"/g)].map((match) => Number(match[1]))) + 1);
    zip.file(relsPath(path), rels.replace('</Relationships>', '<Relationship Id="' + id + '" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment' + number + '.xml"/></Relationships>'));
    // Excel finds the thread of an old-style comment by its author, tc={id}.
    const commentsPath = resolve(path, commentsTarget);
    let xml = await zip.file(commentsPath).async('string');
    const authors = [];
    const known = (/<authors>([\s\S]*?)<\/authors>/.exec(xml)?.[1].match(/<author\b/g) ?? []).length;
    xml = xml.replace(/<comment\b([^>]*)>([\s\S]*?)<\/comment>/g, (whole, attributes, body) => {
      const guid = /\u200B(\{[0-9A-F-]{36}\})/.exec(body)?.[1];
      if (!guid) return whole;
      authors.push('tc=' + guid);
      return '<comment' + attributes.replace(/authorId="\d+"/, 'authorId="' + (known + authors.length - 1) + '"') + '>' + body.replace('\u200B' + guid, '') + '</comment>';
    });
    zip.file(commentsPath, xml.replace('</authors>', authors.map((author) => '<author>' + author + '</author>').join('') + '</authors>'));
  }
  return types;
}
export async function readThreads(buffer) {
  const out = {};
  const zip = await JSZip.loadAsync(buffer);
  const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
  const people = {};
  for (const name of Object.keys(zip.files).filter((entry) => /^xl\/persons\/.+\.xml$/.test(entry))) for (const [tag] of (await zip.file(name).async('string')).matchAll(/<person\b[^>]*>/g)) people[/\bid="([^"]+)"/.exec(tag)?.[1]] = unescape(/displayName="([^"]*)"/.exec(tag)?.[1] ?? '');
  for (const { name, path } of await sheetPaths(zip)) {
    const rels = zip.file(relsPath(path)) ? await zip.file(relsPath(path)).async('string') : '';
    const target = /<Relationship\b(?=[^>]*\/threadedComment")[^>]*Target="([^"]+)"/.exec(rels)?.[1];
    const file = target && zip.file(resolve(path, target));
    if (!file) continue;
    const threads = new Map();
    for (const [, tag, body] of (await file.async('string')).matchAll(/<threadedComment\b([^>]*)>([\s\S]*?)<\/threadedComment>/g)) {
      const read = (key) => new RegExp('\\b' + key + '="([^"]*)"').exec(tag)?.[1];
      const entry = { id: read('id'), cell: read('ref'), author: people[read('personId')] || 'Author', date: read('dT'), text: unescape(/<text\b[^>]*>([\s\S]*?)<\/text>/.exec(body)?.[1] ?? ''), resolved: read('done') === '1', replies: [] };
      const parent = threads.get(read('parentId'));
      if (parent) parent.replies.push(entry); else threads.set(entry.id, entry);
    }
    out[name] = [...threads.values()];
  }
  return out;
}
// Notes, also of empty cells (ExcelJS forgets those).
export async function readNotes(buffer) {
  const out = {};
  const zip = await JSZip.loadAsync(buffer);
  const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
  for (const { name, path } of await sheetPaths(zip)) {
    const rels = zip.file(relsPath(path)) ? await zip.file(relsPath(path)).async('string') : '';
    const target = /<Relationship\b(?=[^>]*\/comments")[^>]*Target="([^"]+)"/.exec(rels)?.[1];
    const file = target && zip.file(resolve(path, target));
    if (!file) continue;
    const xml = (await file.async('string')).replace(/<(\/?)\w+:(?=comment|text|t\b|r\b)/g, '<$1');
    out[name] = [...xml.matchAll(/<comment\b[^>]*\bref="([A-Z]+\d+)"[^>]*>([\s\S]*?)<\/comment>/g)].map(([, ref, body]) => ({ ...rangesOf(ref)[0], text: [...body.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map((match) => unescape(match[1])).join('') })).filter((note) => note.text && !note.text.startsWith('[Threaded comment]'));
  }
  return out;
}
function shapeXml(shape, anchor, id) {
  const fill = hexColor(shape.fill) ? '<a:solidFill><a:srgbClr val="' + hexColor(shape.fill) + '">' + (shape.opacity < 1 ? '<a:alpha val="' + Math.round(shape.opacity * 100000) + '"/>' : '') + '</a:srgbClr></a:solidFill>' : '<a:noFill/>';
  const line = hexColor(shape.line?.color) ? '<a:ln w="' + Math.round((shape.line.width ?? 1) * 12700) + '"' + (shape.points ? ' cap="rnd"' : '') + '><a:solidFill><a:srgbClr val="' + hexColor(shape.line.color) + '">' + (shape.points && shape.opacity < 1 ? '<a:alpha val="' + Math.round(shape.opacity * 100000) + '"/>' : '') + '</a:srgbClr></a:solidFill></a:ln>' : '<a:ln><a:noFill/></a:ln>';
  const cx = Math.max(1, pixelToEmu(anchor.width)), cy = Math.max(1, pixelToEmu(anchor.height));
  const point = ([x, y]) => '<a:pt x="' + Math.round(x * cx) + '" y="' + Math.round(y * cy) + '"/>';
  const geometry = shape.points ? '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="' + cx + '" h="' + cy + '" fill="none"><a:moveTo>' + point(shape.points[0]) + '</a:moveTo>' + shape.points.slice(1).map((entry) => '<a:lnTo>' + point(entry) + '</a:lnTo>').join('') + '</a:path></a:pathLst></a:custGeom>' : '<a:prstGeom prst="' + (presets[shape.shape] ?? 'rect') + '"><a:avLst/></a:prstGeom>';
  const escape = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const text = shape.points ? '' : '<xdr:txBody><a:bodyPr vertOverflow="clip" wrap="square" anchor="ctr"/><a:lstStyle/>' + String(shape.text ?? '').split('\n').map((part) => '<a:p><a:pPr algn="' + (shape.align === 'left' ? 'l' : 'ctr') + '"/>' + (part ? '<a:r><a:rPr lang="en-US" sz="' + Math.round((shape.size ?? 11) * 100) + '"><a:solidFill><a:srgbClr val="' + (hexColor(shape.color) ?? 'FFFFFF') + '"/></a:solidFill></a:rPr><a:t>' + escape(part) + '</a:t></a:r>' : '') + '</a:p>').join('') + '</xdr:txBody>';
  return '<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="' + id + '" name="' + (shape.points ? 'Ink ' : 'Shape ') + id + '"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm' + (shape.flip ? ' flipV="1"' : '') + '><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' + geometry + fill + line + '</xdr:spPr>' + text + '</xdr:sp>';
}
function readShape(body) {
  const sp = /<sp\b[\s\S]*?<\/sp>|<cxnSp\b[\s\S]*?<\/cxnSp>/.exec(body)?.[0];
  if (!sp) return null;
  const properties = /<spPr\b[\s\S]*?<\/spPr>/.exec(sp)?.[0] ?? '';
  const ln = /<a:ln\b[\s\S]*?<\/a:ln>/.exec(properties)?.[0];
  const rest = properties.replace(ln ?? '\u0000', '');
  const theme = { accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', tx1: '000000', dk1: '000000', bg1: 'FFFFFF', lt1: 'FFFFFF', tx2: '44546A', bg2: 'E7E6E6' };
  const color = (xml) => { const fill = /<a:solidFill>([\s\S]*?)<\/a:solidFill>/.exec(xml ?? '')?.[1]; const rgb = fill && (/<a:srgbClr val="([0-9A-Fa-f]{6})"/.exec(fill)?.[1] ?? theme[/<a:schemeClr val="(\w+)"/.exec(fill)?.[1]]); return rgb ? '#' + rgb.toUpperCase() : undefined; };
  const styleColor = (tag) => { const ref = new RegExp('<a:' + tag + ' idx="[1-9]\\d*">([\\s\\S]*?)</a:' + tag + '>').exec(sp)?.[1]; const rgb = ref && theme[/<a:schemeClr val="(\w+)"/.exec(ref)?.[1]]; return rgb ? '#' + rgb : undefined; };
  const path = /<a:custGeom>[\s\S]*?<a:path w="(\d+)" h="(\d+)"[^>]*>([\s\S]*?)<\/a:path>/.exec(rest);
  const lineColor = /<a:noFill/.test(ln ?? '') ? undefined : color(ln) ?? styleColor('lnRef');
  const line = lineColor ? { color: lineColor, width: Math.round((Number(/\bw="(\d+)"/.exec(/<a:ln\b[^>]*>/.exec(ln ?? '')?.[0] ?? '')?.[1] ?? 9525) / 12700) * 100) / 100 } : undefined;
  const alpha = /<a:alpha val="(\d+)"/.exec(properties)?.[1];
  const opacity = alpha ? Number(alpha) / 100000 : undefined;
  const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  if (path) { const points = [...path[3].matchAll(/<a:pt x="(-?\d+)" y="(-?\d+)"\/>\s*<\/a:(?:moveTo|lnTo|cubicBezTo)>/g)].map((match) => [Number(match[1]) / Number(path[1]), Number(match[2]) / Number(path[2])]); return points.length > 1 ? { points, line: line ?? { color: '#000000', width: 1.5 }, ...(opacity && { opacity }) } : null; }
  const preset = /<a:prstGeom prst="(\w+)"/.exec(rest)?.[1];
  const text = [...(/<txBody>([\s\S]*?)<\/txBody>/.exec(sp)?.[1] ?? '').matchAll(/<a:p>([\s\S]*?)<\/a:p>|<a:p\/>/g)].map((match) => [...(match[1] ?? '').matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((part) => unescape(part[1])).join('')).join('\n');
  const run = /<a:rPr\b[\s\S]*?(?:<\/a:rPr>|\/>)/.exec(sp)?.[0];
  return { shape: shapeOf[preset] ?? 'rect', fill: /<a:noFill/.test(rest) ? undefined : color(rest) ?? styleColor('fillRef'), line, text, size: Number(/\bsz="(\d+)"/.exec(run ?? '')?.[1] ?? 1100) / 100, color: color(run) ?? '#FFFFFF', ...(/<a:pPr[^>]*algn="ctr"/.test(sp) ? {} : { align: 'left' }), ...(/flipV="1"/.test(rest) !== /flipH="1"/.test(rest) && { flip: true }), ...(opacity && { opacity }) };
}
export async function finishFile(buffer, { charts, filters, bars, threads = [] }) {
  const zip = await JSZip.loadAsync(buffer);
  // The parts of a font in the order of the file format.
  const order = ['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme'];
  const styles = await zip.file('xl/styles.xml')?.async('string');
  if (styles) zip.file('xl/styles.xml', styles.replace(/<font>([\s\S]*?)<\/font>/g, (_, inner) => { const parts = inner.match(/<(\w+)\b[^>]*?\/>/g) ?? []; return '<font>' + parts.toSorted((a, b) => order.indexOf(/<(\w+)/.exec(a)[1]) - order.indexOf(/<(\w+)/.exec(b)[1])).join('') + '</font>'; }));
  // ExcelJS leaves an empty extension on data bars, which Excel would want to repair.
  if (bars) for (const name of Object.keys(zip.files).filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/.test(entry))) zip.file(name, (await zip.file(name).async('string')).replace(/<extLst><ext [^>]*><x14:id\s*\/><\/ext><\/extLst>/g, ''));
  const paths = Object.fromEntries((await sheetPaths(zip)).map((entry) => [entry.name, entry.path]));
  const escape = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  for (const filter of filters) {
    const path = paths[filter.sheet];
    if (!path) continue;
    const xml = await zip.file(path).async('string');
    const inner = filter.columns.filter((entry) => entry.filters).map((entry) => `<filterColumn colId="${entry.colId}"><filters${entry.filters.blank ? ' blank="1"' : ''}>${(entry.filters.filters ?? []).map((value) => `<filter val="${escape(value)}"/>`).join('')}</filters></filterColumn>`).join('');
    if (inner) zip.file(path, xml.replace(/<autoFilter ref="([^"]+)"\s*\/>/, (_, ref) => `<autoFilter ref="${ref}">${inner}</autoFilter>`));
  }
  let types = await zip.file('[Content_Types].xml').async('string');
  let chartNumber = Object.keys(zip.files).filter((name) => /^xl\/charts\/chart\d+\.xml$/.test(name)).length;
  let shapeNumber = 0;
  let drawingNumber = Math.max(0, ...Object.keys(zip.files).map((name) => Number(/^xl\/drawings\/drawing(\d+)\.xml$/.exec(name)?.[1] ?? 0)));
  for (const name of new Set(charts.map((entry) => entry.sheet))) {
    const path = paths[name];
    if (!path) continue;
    let xml = await zip.file(path).async('string');
    let rels = zip.file(relsPath(path)) ? await zip.file(relsPath(path)).async('string') : emptyRelations;
    const known = /<drawing r:id="([^"]+)"\s*\/>/.exec(xml)?.[1];
    let drawingPath;
    if (known) drawingPath = resolve(path, new RegExp(`<Relationship\\b(?=[^>]*Id="${known}")[^>]*Target="([^"]+)"`).exec(rels)[1]);
    else {
      drawingPath = `xl/drawings/drawing${++drawingNumber}.xml`;
      const added = addRelation(rels, 'drawing', `../drawings/drawing${drawingNumber}.xml`);
      rels = added.xml;
      const tag = `<drawing r:id="${added.id}"/>`;
      const before = /<(?:legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b/.exec(xml);
      xml = before ? xml.slice(0, before.index) + tag + xml.slice(before.index) : xml.replace('</worksheet>', tag + '</worksheet>');
      if (!/xmlns:r=/.test(xml)) xml = xml.replace('<worksheet ', `<worksheet xmlns:r="${relations}" `);
      zip.file(path, xml);
      zip.file(relsPath(path), rels);
      zip.file(drawingPath, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"></xdr:wsDr>');
      types = types.replace('</Types>', `<Override PartName="/${drawingPath}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`);
    }
    let drawing = await zip.file(drawingPath).async('string');
    let drawingRels = zip.file(relsPath(drawingPath)) ? await zip.file(relsPath(drawingPath)).async('string') : emptyRelations;
    for (const { spec, data, anchor, shape } of charts.filter((entry) => entry.sheet === name)) {
      if (shape) {
        shapeNumber += 1;
        drawing = drawing.replace('</xdr:wsDr>', () => '<xdr:oneCellAnchor><xdr:from><xdr:col>' + anchor.column + '</xdr:col><xdr:colOff>' + pixelToEmu(anchor.columnOffset) + '</xdr:colOff><xdr:row>' + anchor.row + '</xdr:row><xdr:rowOff>' + pixelToEmu(anchor.rowOffset) + '</xdr:rowOff></xdr:from><xdr:ext cx="' + Math.max(1, pixelToEmu(anchor.width)) + '" cy="' + Math.max(1, pixelToEmu(anchor.height)) + '"/>' + shapeXml(shape, anchor, 5000 + shapeNumber) + '<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>');
        continue;
      }
      chartNumber += 1;
      zip.file(`xl/charts/chart${chartNumber}.xml`, chartXml(spec, data));
      types = types.replace('</Types>', `<Override PartName="/xl/charts/chart${chartNumber}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`);
      const added = addRelation(drawingRels, 'chart', `../charts/chart${chartNumber}.xml`);
      drawingRels = added.xml;
      const shapeId = 1000 + chartNumber;
      drawing = drawing.replace('</xdr:wsDr>', `<xdr:oneCellAnchor><xdr:from><xdr:col>${anchor.column}</xdr:col><xdr:colOff>${pixelToEmu(anchor.columnOffset)}</xdr:colOff><xdr:row>${anchor.row}</xdr:row><xdr:rowOff>${pixelToEmu(anchor.rowOffset)}</xdr:rowOff></xdr:from><xdr:ext cx="${pixelToEmu(anchor.width)}" cy="${pixelToEmu(anchor.height)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${shapeId}" name="Chart ${chartNumber}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${relations}" r:id="${added.id}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`);
    }
    zip.file(drawingPath, drawing);
    zip.file(relsPath(drawingPath), drawingRels);
  }
  if (threads.length) types = await writeThreads(zip, threads, paths, escape, types);
  zip.file('[Content_Types].xml', types);
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

// ---------- Excel -> grid ----------
// The values ticked in each sheet's filter, and by that which of its hidden rows the filter hides.
export async function readFilters(buffer) {
  const out = {};
  const zip = await JSZip.loadAsync(buffer);
  const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  for (const { name, path } of await sheetPaths(zip)) {
    const xml = zip.file(path) ? await zip.file(path).async('string') : '';
    const body = /<autoFilter\b[^>]*>([\s\S]*?)<\/autoFilter>/.exec(xml)?.[1];
    if (!body) continue;
    const columns = [...body.matchAll(/<filterColumn\b[^>]*colId="(\d+)"[^>]*>([\s\S]*?)<\/filterColumn>/g)].map(([, id, inner]) => ({ colId: Number(id), filters: { ...(/<filters\b[^>]*blank="1"/.test(inner) && { blank: true }), filters: [...inner.matchAll(/<filter val="([^"]*)"/g)].map((match) => unescape(match[1])) } })).filter((entry) => entry.filters.blank || entry.filters.filters.length);
    if (columns.length) out[name] = columns;
  }
  return out;
}
export async function readCharts(buffer) {
  const out = {};
  const zip = await JSZip.loadAsync(buffer);
  for (const { name, path } of await sheetPaths(zip)) {
    if (!zip.file(path) || !zip.file(relsPath(path))) continue;
    const rels = await zip.file(relsPath(path)).async('string');
    for (const [tag] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (!/Type="[^"]*\/drawing"/.test(tag)) continue;
      const drawingPath = resolve(path, /Target="([^"]+)"/.exec(tag)[1]);
      if (!zip.file(drawingPath)) continue;
      const drawing = (await zip.file(drawingPath).async('string')).replace(/<(\/?)xdr:/g, '<$1');
      const drawingRels = zip.file(relsPath(drawingPath)) ? await zip.file(relsPath(drawingPath)).async('string') : '';
      for (const [, , body] of drawing.matchAll(/<(oneCellAnchor|twoCellAnchor|absoluteAnchor)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
        const id = /<c:chart\b[^>]*r:id="([^"]+)"/.exec(body)?.[1];
        const target = id && new RegExp(`<Relationship\\b(?=[^>]*Id="${id}")[^>]*Target="([^"]+)"`).exec(drawingRels)?.[1];
        const file = target && zip.file(resolve(drawingPath, target));
        const spec = file ? readChartXml(await file.async('string')) : null;
        const shape = spec ? null : readShape(body);
        if (!spec && !shape) continue;
        const point = (side) => { const part = new RegExp(`<${side}>([\\s\\S]*?)</${side}>`).exec(body)?.[1]; const value = (tag2) => Number(new RegExp(`<${tag2}>(-?\\d+)</${tag2}>`).exec(part ?? '')?.[1] ?? 0); return part ? { column: value('col'), columnOffset: value('colOff') / 9525, row: value('row'), rowOffset: value('rowOff') / 9525 } : null; };
        const ext = /<ext cx="(\d+)" cy="(\d+)"/.exec(body.split(/<(?:graphicFrame|sp|cxnSp)\b/)[0] ?? '');
        (out[name] ??= []).push({ spec, shape, from: point('from') ?? { column: 0, columnOffset: 0, row: 0, rowOffset: 0 }, to: point('to'), size: ext ? { width: Number(ext[1]) / 9525, height: Number(ext[2]) / 9525 } : null });
      }
    }
  }
  return out;
}
const plainColor = (color, colorOf) => { const value = colorOf(color); return value ? { rgb: value } : undefined; };
export function readConditional(blocks, colorOf, ids) {
  const rules = [];
  const rest = [];
  for (const block of blocks ?? []) {
    const ranges = rangesOf(block.ref).map((range) => ({ ...range, unitId: ids.unitId, sheetId: ids.sheetId }));
    const left = [];
    for (const rule of block.rules ?? []) {
      const style = {};
      if (rule.style?.font?.bold) style.bl = 1;
      if (rule.style?.font?.italic) style.it = 1;
      if (rule.style?.font?.underline) style.ul = { s: 1 };
      if (rule.style?.font?.strike) style.st = { s: 1 };
      const color = plainColor(rule.style?.font?.color, colorOf);
      if (color) style.cl = color;
      const fill = plainColor(rule.style?.fill?.bgColor, colorOf) ?? plainColor(rule.style?.fill?.fgColor, colorOf);
      if (fill) style.bg = fill;
      const first = rule.formulae?.[0];
      const values = (rule.formulae ?? []).map((value) => (Number.isFinite(Number(value)) ? Number(value) : NaN));
      const point = (cfvo) => ({ type: cfvo.type === 'autoMin' ? 'min' : cfvo.type === 'autoMax' ? 'max' : cfvo.type, ...(cfvo.value !== undefined && { value: cfvo.value }) });
      const highlight = (extra) => ({ type: 'highlightCell', style, ...extra });
      let made = null;
      if (rule.type === 'cellIs' && compare.has(rule.operator) && values.length && values.every(Number.isFinite)) made = highlight({ subType: 'number', operator: rule.operator, value: /between/i.test(rule.operator) ? values.slice(0, 2) : values[0] });
      else if (rule.type === 'cellIs' && compare.has(rule.operator) && !/between/i.test(rule.operator) && first !== undefined && ranges[0]) made = highlight({ subType: 'formula', value: `=${letters(ranges[0].startColumn)}${ranges[0].startRow + 1}${{ greaterThan: '>', greaterThanOrEqual: '>=', lessThan: '<', lessThanOrEqual: '<=', equal: '=', notEqual: '<>' }[rule.operator]}${first}` });
      else if ((rule.type === 'expression' || rule.type === 'containsText') && first) made = highlight({ subType: 'formula', value: '=' + first });
      else if (rule.type === 'top10') made = highlight({ subType: 'rank', value: rule.rank ?? 10, isPercent: Boolean(rule.percent), isBottom: Boolean(rule.bottom) });
      else if (rule.type === 'aboveAverage') made = highlight({ subType: 'average', operator: rule.aboveAverage === false ? 'lessThan' : 'greaterThan' });
      else if (rule.type === 'colorScale' && rule.cfvo?.length === rule.color?.length) made = { type: 'colorScale', config: rule.cfvo.map((cfvo, index) => ({ index, color: colorOf(rule.color[index]) ?? '#FFFFFF', value: point(cfvo) })) };
      else if (rule.type === 'dataBar' && rule.cfvo?.length === 2) made = { type: 'dataBar', isShowValue: rule.showValue !== false, config: { min: point(rule.cfvo[0]), max: point(rule.cfvo[1]), positiveColor: colorOf(rule.color) ?? '#638EC6', nativeColor: '#FF0000', isGradient: rule.gradient !== false } };
      if (made && ranges.length) rules.push({ rule: made, ranges, cfId: uid(), stopIfTrue: Boolean(rule.stopIfTrue), order: rule.priority ?? 0 });
      else left.push(rule);
    }
    if (left.length) rest.push({ ...block, rules: left });
  }
  rules.sort((a, b) => a.order - b.order);
  return { rules: rules.map(({ order, ...rule }) => rule), rest };
}
export function readValidation(model, ids) {
  const merged = new Map();
  const rest = [];
  for (const [where, rule] of Object.entries(model ?? {})) {
    if (!rule) continue;
    const ranges = rangesOf(where.replace(/^range:/, '')).map((range) => ({ ...range, unitId: ids.unitId, sheetId: ids.sheetId }));
    const formulae = (rule.formulae ?? []).map((value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value));
    let made = null;
    if (rule.type === 'list' && formulae.length) {
      const text = String(formulae[0]);
      const quoted = /^"([\s\S]*)"$/.exec(text);
      made = quoted && /^TRUE,FALSE$/i.test(quoted[1]) ? { type: 'checkbox' } : { type: 'list', formula1: quoted ? JSON.stringify(quoted[1].replace(/""/g, '"').split(',').map((part) => part.trim())) : '=' + text, showDropDown: true };
    } else if (['whole', 'decimal', 'date', 'textLength', 'custom'].includes(rule.type)) made = { type: rule.type, ...(rule.operator && { operator: rule.operator }), formula1: rule.type === 'custom' ? '=' + formulae[0] : String(formulae[0] ?? ''), ...(formulae[1] !== undefined && { formula2: String(formulae[1]) }) };
    if (!made || !ranges.length) { rest.push({ address: where, rule }); continue; }
    if (rule.error) Object.assign(made, { error: rule.error, errorTitle: rule.errorTitle });
    if (rule.prompt) Object.assign(made, { prompt: rule.prompt, promptTitle: rule.promptTitle });
    const key = JSON.stringify(made);
    if (merged.has(key)) merged.get(key).ranges.push(...ranges);
    else merged.set(key, { uid: uid(), ranges, ...made });
  }
  return { rules: [...merged.values()], rest };
}
export { parseReference };
