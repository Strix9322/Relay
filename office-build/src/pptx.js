// .pptx <-> the slide editor's deck. Writing uses pptxgenjs (native text, shapes, pictures, tables, charts, notes, title placeholders) and adds
// the transitions; reading follows PowerPoint's inheritance (slide, layout, master, theme) so text keeps its size, colour and place.
//
// deck = { size: { w, h } (inches), theme: { name, head, body, background, text, accents }, slides: [{ id, layout, background, transition, hidden, notes, elements }] }
// element = { id, type: 'text'|'shape'|'image'|'table'|'chart'|'ink', role: 'title'|'subtitle'|'body'|undefined, x, y, w, h (inches), rotation,
//   text: [{ align, bullet: 'bullet'|'number', level, spacing, runs: [{ text, bold, italic, underline, strike, color, size (pt), font, link }] }], valign, fill, line: { color, width, dash },
//   shape, src, rows, header, size, headerFill, chart: { type, title, labels, series: [{ name, values }] }, points: [[x, y]] (0..1), locked }
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { palette } from './chart.js';
import { shapeNames, presets, shapeOf } from './shapes.js';
export { shapeNames };
import { animationsOf, timingXml, readTiming } from './animations.js';

export const defaultTheme = () => ({ name: 'Office', head: 'Calibri Light', body: 'Calibri', background: '#FFFFFF', text: '#000000', accents: palette.slice(0, 6) });
export const defaultDeck = () => ({ size: { w: 13.333, h: 7.5 }, theme: defaultTheme(), slides: [] });
const hex = (color) => String(color ?? '').replace('#', '').toUpperCase();
const colorOk = (color) => /^#?[0-9a-f]{6}$/i.test(String(color ?? ''));
export const transitions = { none: null, fade: '<p:fade/>', push: '<p:push dir="l"/>', wipe: '<p:wipe dir="l"/>', cover: '<p:cover dir="l"/>', split: '<p:split orient="vert" dir="out"/>', cut: '<p:cut/>' };

const nightSlide = (color) => { const n = parseInt(hex(colorOk(color) ? color : '#FFFFFF'), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 128; };

// ---------- deck -> pptx ----------
export async function toPptx(deck) {
  const pptx = new PptxGenJS();
  const theme = { ...defaultTheme(), ...(deck.theme ?? {}) };
  pptx.author = 'Relay';
  pptx.theme = { headFontFace: theme.head, bodyFontFace: theme.body };
  pptx.defineLayout({ name: 'RELAY', width: deck.size.w, height: deck.size.h });
  pptx.layout = 'RELAY';
  const { w, h } = deck.size;
  const holder = (name, type, x, y, width, height, extra = {}) => ({ placeholder: { options: { name, type, x, y, w: width, h: height, margin: 7, ...extra }, text: '' } });
  const masters = {
    title: [holder('title', 'title', w * 0.125, h * 0.164, w * 0.75, h * 0.348, { align: 'center', valign: 'bottom', fontSize: 60 }), holder('body', 'body', w * 0.125, h * 0.525, w * 0.75, h * 0.241, { align: 'center', fontSize: 24 })],
    content: [holder('title', 'title', w * 0.069, h * 0.053, w * 0.8625, h * 0.193, { valign: 'middle', fontSize: 44 }), holder('body', 'body', w * 0.069, h * 0.266, w * 0.8625, h * 0.634, { fontSize: 28 })],
    titleOnly: [holder('title', 'title', w * 0.069, h * 0.053, w * 0.8625, h * 0.193, { valign: 'middle', fontSize: 44 })],
    blank: [],
  };
  const masterOf = (slide) => { const roles = new Set((slide.elements ?? []).filter((item) => item.type === 'text').map((item) => item.role)); return roles.has('subtitle') ? 'title' : roles.has('title') && roles.has('body') ? 'content' : roles.has('title') ? 'titleOnly' : 'blank'; };
  for (const [name, objects] of Object.entries(masters)) pptx.defineSlideMaster({ title: name, background: { color: colorOk(theme.background) ? hex(theme.background) : 'FFFFFF' }, objects });
  const runsOf = (paragraphs = [], fallback = {}) => {
    const out = [];
    paragraphs.forEach((paragraph, index) => {
      const runs = paragraph.runs?.length ? paragraph.runs : [{ text: '' }];
      runs.forEach((run, position) => {
        const size = run.size || fallback.size;
        const options = {
          bold: run.bold || undefined, italic: run.italic || undefined, underline: run.underline ? { style: 'sng' } : undefined, strike: run.strike ? 'sngStrike' : undefined,
          color: colorOk(run.color) ? hex(run.color) : undefined, fontSize: size || undefined, fontFace: run.font || undefined, hyperlink: /^(https?|mailto):/i.test(run.link ?? '') ? { url: run.link } : undefined,
          highlight: colorOk(run.highlight) ? hex(run.highlight) : undefined,
        };
        options.align = paragraph.align || fallback.align || undefined;
        if (paragraph.bullet) options.bullet = { ...(paragraph.bullet === 'number' ? { type: 'number' } : {}), indent: Math.round((size ?? 18) * 0.95) };
        if (paragraph.level) options.indentLevel = paragraph.level;
        if (paragraph.spacing) options.lineSpacingMultiple = paragraph.spacing;
        if (paragraph.after) options.paraSpaceAfter = paragraph.after;
        if (position === runs.length - 1 && index < paragraphs.length - 1) options.breakLine = true;
        out.push({ text: run.text, options });
      });
    });
    return out;
  };
  for (const slideData of deck.slides) {
    const master = masterOf(slideData);
    const slide = pptx.addSlide({ masterName: master });
    slide.background = { color: colorOk(slideData.background) ? hex(slideData.background) : 'FFFFFF' };
    if (slideData.hidden) slide.hidden = true;
    if (slideData.notes) slide.addNotes(slideData.notes);
    const used = new Set();
    for (const item of slideData.elements ?? []) {
      const frame = { objectName: 'relay:' + item.id, x: item.x, y: item.y, w: item.w, h: item.h, rotate: item.rotation ? ((item.rotation % 360) + 360) % 360 : undefined };
      const fill = colorOk(item.fill) ? { color: hex(item.fill), ...(item.opacity < 1 && { transparency: Math.round((1 - item.opacity) * 100) }) } : undefined;
      const line = item.line && colorOk(item.line.color) ? { color: hex(item.line.color), width: item.line.width ?? 1, ...(item.line.dash && { dashType: 'dash' }) } : undefined;
      if (item.type === 'text') {
        const place = item.role === 'title' ? 'title' : item.role === 'subtitle' || item.role === 'body' ? 'body' : null;
        const asPlaceholder = place && !used.has(place) && masters[master].some((entry) => entry.placeholder.options.name === place);
        const filled = (item.text ?? []).some((paragraph) => paragraph.runs?.some((run) => run.text));
        if (asPlaceholder) used.add(place);
        if (!filled && asPlaceholder) continue; // an empty placeholder stays PowerPoint's own prompt
        slide.addText(runsOf(item.text, { align: item.text?.[0]?.align ?? 'left' }), { ...frame, fill, line, valign: item.valign || 'top', margin: 7, fit: 'none', ...(asPlaceholder && { placeholder: place }) });
        const made = slide._slideObjects?.at(-1);
        if (made?.options) made.options.objectName = 'relay:' + item.id; // a placeholder would take the layout's name
      } else if (item.type === 'shape') {
        const hasText = (item.text ?? []).some((paragraph) => paragraph.runs?.some((run) => run.text));
        const shape = presets[item.shape] ?? 'rect';
        if (hasText) slide.addText(runsOf(item.text, { align: 'center' }), { ...frame, shape, fill, line, align: item.text[0]?.align || 'center', valign: item.valign || 'middle', margin: 7 });
        else slide.addShape(shape, { ...frame, fill, line, flipV: item.flip || undefined });
      } else if (item.type === 'image' && /^data:image\//.test(item.src ?? '')) {
        slide.addImage({ data: item.src, ...frame, altText: item.alt || undefined, ...(item.link && { hyperlink: { url: item.link } }) });
      } else if (item.type === 'table') {
        const head = colorOk(item.headerFill) ? hex(item.headerFill) : hex(theme.accents[0]);
        const columns = Math.max(1, ...(item.rows ?? []).map((row) => row.length));
        const rows = (item.rows ?? []).map((row, r) => Array.from({ length: columns }, (_, c) => ({ text: String(row[c] ?? ''), options: { bold: Boolean(item.header && r === 0), color: item.header && r === 0 ? 'FFFFFF' : '000000', fill: { color: item.header && r === 0 ? head : r % 2 ? 'E9EDF4' : 'F7F8FB' }, fontSize: item.size ?? 18, valign: 'middle' } })));
        if (rows.length) slide.addTable(rows, { objectName: 'relay:' + item.id, x: item.x, y: item.y, w: item.w, colW: Array(columns).fill(item.w / columns), rowH: Array(rows.length).fill(item.h / rows.length), border: { type: 'solid', color: 'FFFFFF', pt: 1 }, margin: [0.05, 0.1, 0.05, 0.1] });
      } else if (item.type === 'chart' && item.chart) {
        const chart = item.chart;
        const type = { column: 'bar', stacked: 'bar', bar: 'bar', line: 'line', pie: 'pie', area: 'area', doughnut: 'doughnut' }[chart.type] ?? 'bar';
        const data = (type === 'pie' || type === 'doughnut' ? chart.series.slice(0, 1) : chart.series).map((entry) => ({ name: entry.name || 'Series', labels: chart.labels.map(String), values: entry.values.map((value) => Number(value) || 0) }));
        const round = type === 'pie' || type === 'doughnut';
        slide.addChart(type, data, { objectName: 'relay:' + item.id, x: item.x, y: item.y, w: item.w, h: item.h, showLegend: chart.series.length > 1 || round, legendPos: 'b', showTitle: Boolean(chart.title), title: chart.title || undefined, titleFontSize: 16, barDir: chart.type === 'bar' ? 'bar' : 'col', barGrouping: chart.type === 'stacked' ? 'stacked' : 'clustered', barGapWidthPct: 60, chartColors: (round ? Array.from({ length: Math.max(1, chart.labels.length) }, (_, at) => theme.accents[at % theme.accents.length]) : Array.from({ length: Math.max(1, data.length) }, (_, at) => theme.accents[at % theme.accents.length])).map(hex), ...(nightSlide(slideData.background) && { catAxisLabelColor: 'E6E6E6', valAxisLabelColor: 'E6E6E6', legendColor: 'E6E6E6', titleColor: 'E6E6E6' }), catAxisLabelFontSize: 12, valAxisLabelFontSize: 12, legendFontSize: 12, valGridLine: { color: nightSlide(slideData.background) ? '5A6478' : 'D9D9D9', size: 0.75 }, catGridLine: { style: 'none' }, lineSize: 2.25, lineDataSymbol: 'none', holeSize: 55 });
      } else if (item.type === 'ink' && item.points?.length > 1) {
        slide.addShape('custGeom', { ...frame, line: line ?? { color: '000000', width: 2 }, points: item.points.map(([px, py], at) => ({ x: px * item.w, y: py * item.h, ...(at === 0 && { moveTo: true }) })) });
      }
    }
  }
  const buffer = await pptx.write({ outputType: 'arraybuffer' });
  const zip = await JSZip.loadAsync(buffer);
  // What the library writes and the file format does not allow: a paragraph's properties twice, a third axis, the notes master in the wrong place.
  for (const name of Object.keys(zip.files)) {
    if (/^ppt\/slides\/slide\d+\.xml$/.test(name)) zip.file(name, (await zip.file(name).async('string')).replace(/<a:p>[\s\S]*?<\/a:p>/g, (paragraph) => { let seen = false; return paragraph.replace(/<a:pPr\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/a:pPr>)/g, (tag) => { if (seen) return ''; seen = true; return tag; }); }));
    else if (/^ppt\/charts\/chart\d+\.xml$/.test(name)) { const xml = await zip.file(name).async('string'); if (!/<c:serAx>/.test(xml)) zip.file(name, xml.replace(/<c:lineChart>[\s\S]*?<\/c:lineChart>/g, (part) => { const vary = /<c:varyColors val="\d"\/>/.exec(part)?.[0] ?? ''; return part.replace(/<c:varyColors val="\d"\/>|<c:grouping val="\w+"\/>|<c:invertIfNegative val="\d"\/>/g, '').replace('<c:lineChart>', '<c:lineChart><c:grouping val="standard"/>' + vary).replace(/<c:ser>[\s\S]*?<\/c:ser>/g, (series) => { const marker = /<c:marker>[\s\S]*?<\/c:marker>/.exec(series)?.[0]; return marker ? series.replace(marker, '').replace('</c:spPr>', '</c:spPr>' + marker) : series; }); }).replace(/(<c:axId val="\d+"\/>\s*<c:axId val="\d+"\/>)\s*<c:axId val="\d+"\/>/g, '$1')); }
  }
  const main = await zip.file('ppt/presentation.xml').async('string');
  const notesList = /<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/.exec(main)?.[0];
  if (notesList) zip.file('ppt/presentation.xml', main.replace(notesList, '').replace('</p:sldMasterIdLst>', '</p:sldMasterIdLst>' + notesList));
  for (const [at, slide] of deck.slides.entries()) {
    const name = `ppt/slides/slide${at + 1}.xml`;
    if (!zip.file(name)) continue;
    const tag = transitions[slide.transition];
    const items = new Map((slide.elements ?? []).map((item) => [item.id, item]));
    const ids = new Map(), kinds = {};
    let number = 1;
    // Every shape gets its own id and a readable name; the animations refer to the ids.
    let xml = (await zip.file(name).async('string')).replace(/<p:cNvPr id="(\d+)" name="([^"]*)"/g, (whole, id, label) => {
      if (id === '1' && !label) return whole;
      number += 1;
      const item = label.startsWith('relay:') ? items.get(label.slice(6)) : null;
      if (item) ids.set(item.id, number);
      const word = item ? { title: 'Title', subtitle: 'Subtitle', body: 'Content' }[item.role] ?? { text: 'TextBox', shape: 'Shape', image: 'Picture', table: 'Table', chart: 'Chart', ink: 'Ink' }[item.type] ?? 'Object' : null;
      return `<p:cNvPr id="${number}" name="${word ? word + ' ' + (kinds[word] = (kinds[word] ?? 0) + 1) : label}"`;
    });
    const timing = timingXml(animationsOf({ ...slide, elements: slide.elements ?? [] }), (id) => ids.get(id));
    xml = xml.replace('</p:clrMapOvr>', `</p:clrMapOvr>${tag ? `<p:transition spd="med">${tag}</p:transition>` : ''}${timing}`);
    zip.file(name, xml);
  }
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

// ---------- pptx -> deck ----------
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', trimValues: false, parseAttributeValue: false, parseTagValue: false });
const tagOf = (node) => Object.keys(node).find((key) => key !== ':@' && key !== '#text');
const kids = (node) => { const tag = node && tagOf(node); const list = tag ? node[tag] : null; return Array.isArray(list) ? list : []; };
const find = (node, ...names) => { let current = node; for (const name of names) current = kids(current).find((child) => tagOf(child) === name); return current; };
const findAll = (node, name) => kids(node).filter((child) => tagOf(child) === name);
const attr = (node, name) => node?.[':@']?.[name];
const rootOf = (xml) => parser.parse(xml).find((node) => { const tag = tagOf(node); return tag && !tag.startsWith('?'); });
const inches = (value) => Math.round((Number(value) / 914400) * 1000) / 1000;
const allText = (node) => kids(node).map((child) => child['#text'] ?? allText(child)).join('');

function adjust(rgb, node) {
  let parts = [0, 2, 4].map((at) => parseInt(rgb.slice(at, at + 2), 16) / 255);
  for (const change of kids(node)) {
    const value = Number(attr(change, 'val')) / 100000;
    const tag = tagOf(change);
    if (tag === 'a:lumMod' || tag === 'a:lumOff') {
      const max = Math.max(...parts), min = Math.min(...parts);
      let light = (max + min) / 2, saturation = 0, hue = 0;
      if (max !== min) { const d = max - min; saturation = light > 0.5 ? d / (2 - max - min) : d / (max + min); hue = (max === parts[0] ? (parts[1] - parts[2]) / d + (parts[1] < parts[2] ? 6 : 0) : max === parts[1] ? (parts[2] - parts[0]) / d + 2 : (parts[0] - parts[1]) / d + 4) / 6; }
      light = Math.max(0, Math.min(1, tag === 'a:lumMod' ? light * value : light + value));
      const q = light < 0.5 ? light * (1 + saturation) : light + saturation - light * saturation, p = 2 * light - q;
      const channel = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
      parts = saturation ? [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)] : [light, light, light];
    } else if (tag === 'a:tint') parts = parts.map((part) => part * value + (1 - value));
    else if (tag === 'a:shade') parts = parts.map((part) => part * value);
  }
  return '#' + parts.map((part) => Math.round(Math.max(0, Math.min(1, part)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function fromPptx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const parsed = new Map();
  const read = async (name) => { if (!parsed.has(name)) parsed.set(name, zip.file(name) ? rootOf(await zip.file(name).async('string')) : null); return parsed.get(name); };
  const presentation = await read('ppt/presentation.xml');
  if (!presentation) throw new Error('This is not a PowerPoint file.');
  const size = find(presentation, 'p:sldSz');
  const deck = { ...defaultDeck(), size: { w: size ? inches(attr(size, 'cx')) : 13.333, h: size ? inches(attr(size, 'cy')) : 7.5 } };

  const relationsOf = async (path) => {
    const folder = path.slice(0, path.lastIndexOf('/'));
    const root = await read(folder + '/_rels/' + path.slice(path.lastIndexOf('/') + 1) + '.rels');
    const map = {};
    for (const rel of root ? findAll(root, 'Relationship') : []) {
      let target = attr(rel, 'Target') ?? '';
      if (attr(rel, 'TargetMode') !== 'External') { const parts = []; for (const part of (target.startsWith('/') ? target.slice(1) : folder + '/' + target).split('/')) { if (part === '..') parts.pop(); else if (part !== '.') parts.push(part); } target = parts.join('/'); }
      map[attr(rel, 'Id')] = { target, type: String(attr(rel, 'Type') ?? '').split('/').pop() };
    }
    return map;
  };
  const relationTo = (relations, type) => Object.values(relations).find((rel) => rel.type === type)?.target;

  const presentationRelations = await relationsOf('ppt/presentation.xml');
  const schemes = new Map();
  async function schemeOf(masterPath) {
    if (schemes.has(masterPath)) return schemes.get(masterPath);
    const scheme = { dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72', head: 'Calibri Light', body: 'Calibri' };
    const master = masterPath && (await read(masterPath));
    const theme = await read((masterPath && relationTo(await relationsOf(masterPath), 'theme')) ?? 'ppt/theme/theme1.xml');
    const elements = theme && find(theme, 'a:themeElements');
    for (const entry of kids(find(elements, 'a:clrScheme'))) { const value = kids(entry)[0]; const rgb = value && (attr(value, 'lastClr') ?? (tagOf(value) === 'a:srgbClr' ? attr(value, 'val') : null)); if (rgb) scheme[tagOf(entry).slice(2)] = rgb; }
    scheme.head = attr(find(elements, 'a:fontScheme', 'a:majorFont', 'a:latin'), 'typeface') || scheme.head;
    scheme.body = attr(find(elements, 'a:fontScheme', 'a:minorFont', 'a:latin'), 'typeface') || scheme.body;
    const map = master && find(master, 'p:clrMap');
    for (const [name, fallback] of [['tx1', 'dk1'], ['bg1', 'lt1'], ['tx2', 'dk2'], ['bg2', 'lt2']]) scheme[name] = scheme[attr(map, name) ?? fallback];
    schemes.set(masterPath, scheme);
    return scheme;
  }
  const pure = (value, scheme, phColor) => {
    if (!value) return undefined;
    const tag = tagOf(value);
    const name = attr(value, 'val');
    const rgb = tag === 'a:srgbClr' ? name : tag === 'a:sysClr' ? attr(value, 'lastClr') : tag === 'a:schemeClr' ? (name === 'phClr' ? hex(phColor ?? '000000') : scheme[name]) : tag === 'a:prstClr' ? { black: '000000', white: 'FFFFFF', red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00', gray: '808080' }[name] : null;
    return rgb ? adjust(rgb, value) : undefined;
  };
  const colorOf = (node, scheme) => {
    const fill = find(node, 'a:solidFill');
    if (fill) return pure(kids(fill)[0], scheme);
    const gradient = find(node, 'a:gradFill', 'a:gsLst');
    return gradient ? pure(kids(kids(gradient)[0])[0], scheme) : undefined;
  };
  const styleColor = (node, name, scheme) => { const ref = find(node, 'p:style', name); return ref && attr(ref, 'idx') !== '0' ? pure(kids(ref)[0], scheme) : undefined; };
  const placeholderOf = (shape) => { const holder = kids(shape).find((child) => /^p:nv/.test(tagOf(child) ?? '')); return find(holder, 'p:nvPr', 'p:ph'); };
  const kindOf = (ph) => attr(ph, 'type') ?? 'body';
  const isTitle = (kind) => kind === 'title' || kind === 'ctrTitle';
  const sameHolder = (a, b) => (attr(a, 'idx') !== undefined && attr(b, 'idx') !== undefined ? attr(a, 'idx') === attr(b, 'idx') : kindOf(a) === kindOf(b) || (isTitle(kindOf(a)) && isTitle(kindOf(b))));
  const treeOf = (root) => find(root, 'p:cSld', 'p:spTree');
  const findHolder = (root, ph, loose) => (root ? findAll(treeOf(root), 'p:sp').find((shape) => { const other = placeholderOf(shape); return other && (sameHolder(ph, other) || (loose && (isTitle(kindOf(ph)) ? isTitle(kindOf(other)) : !isTitle(kindOf(other)) && kindOf(other) === 'body' && ['subTitle', 'body', 'obj'].includes(kindOf(ph))))); }) : null);

  let counter = 0;
  let shapes = new Map();
  const idOf = (node) => { const id = 'e' + ++counter; const holder = node && kids(node).find((child) => /^p:nv/.test(tagOf(child) ?? '')); const number = attr(find(holder, 'p:cNvPr'), 'id'); if (number && !shapes.has(number)) shapes.set(number, id); return id; };
  const frameOf = (xfrm, group) => {
    const off = find(xfrm, 'a:off'), ext = find(xfrm, 'a:ext');
    if (!off || !ext) return null;
    let frame = { x: inches(attr(off, 'x')), y: inches(attr(off, 'y')), w: inches(attr(ext, 'cx')), h: inches(attr(ext, 'cy')), rotation: attr(xfrm, 'rot') ? Math.round(Number(attr(xfrm, 'rot')) / 60000) : 0 };
    if (group) frame = { ...frame, x: group.x + (frame.x - group.cx) * group.sx, y: group.y + (frame.y - group.cy) * group.sy, w: frame.w * group.sx, h: frame.h * group.sy };
    return frame;
  };

  const levelProperties = (list, level) => list.map((style) => find(style, `a:lvl${level + 1}pPr`)).filter(Boolean);
  function paragraphsOf(body, context) {
    const { scheme, lists, defaults, relations, scale = 1 } = context;
    return findAll(body, 'a:p').map((paragraph) => {
      const pPr = find(paragraph, 'a:pPr');
      const level = Number(attr(pPr, 'lvl') ?? 0);
      const chain = levelProperties(lists, level);
      const first = (read2) => { for (const node of chain) { const value = read2(node); if (value !== undefined && value !== null) return value; } return undefined; };
      const inherited = (name) => first((node) => attr(find(node, 'a:defRPr'), name));
      const inheritedColor = first((node) => { const run = find(node, 'a:defRPr'); return run ? colorOf(run, scheme) : undefined; }) ?? defaults.color;
      const inheritedFont = first((node) => attr(find(node, 'a:defRPr', 'a:latin'), 'typeface'));
      const fontOf = (name) => (name === '+mj-lt' ? scheme.head : name === '+mn-lt' ? scheme.body : name || undefined);
      const runs = [];
      for (const node of kids(paragraph)) {
        const tag = tagOf(node);
        if (tag === 'a:br') { runs.push({ text: '\n' }); continue; }
        if (tag !== 'a:r' && tag !== 'a:fld') continue;
        const rPr = find(node, 'a:rPr');
        const text = allText(find(node, 'a:t'));
        if (!text) continue;
        const run = { text, size: Math.round((Number(attr(rPr, 'sz') ?? inherited('sz') ?? defaults.size * 100) / 100) * scale * 10) / 10 };
        if ((attr(rPr, 'b') ?? inherited('b')) === '1') run.bold = true;
        if ((attr(rPr, 'i') ?? inherited('i')) === '1') run.italic = true;
        if (attr(rPr, 'u') && attr(rPr, 'u') !== 'none') run.underline = true;
        if (attr(rPr, 'strike') && attr(rPr, 'strike') !== 'noStrike') run.strike = true;
        const mark = find(rPr, 'a:highlight');
        if (mark) run.highlight = pure(kids(mark)[0], scheme);
        const link = relations?.[attr(find(rPr, 'a:hlinkClick'), 'r:id')]?.target;
        run.color = (rPr && colorOf(rPr, scheme)) ?? (link ? '#' + scheme.hlink : inheritedColor) ?? '#' + (scheme.tx1 ?? '000000');
        run.font = fontOf(attr(find(rPr, 'a:latin'), 'typeface')) ?? fontOf(inheritedFont) ?? defaults.font;
        if (/^(https?|mailto):/i.test(link ?? '')) { run.link = link; run.underline = true; }
        runs.push(run);
      }
      const bulletIn = (node) => (find(node, 'a:buNone') ? 'none' : find(node, 'a:buAutoNum') ? 'number' : find(node, 'a:buChar') || find(node, 'a:buBlip') ? 'bullet' : undefined);
      const bullet = (pPr && bulletIn(pPr)) ?? first(bulletIn);
      const align = { ctr: 'center', r: 'right', l: 'left', just: 'justify' }[attr(pPr, 'algn') ?? first((node) => attr(node, 'algn'))];
      const spacing = Number(attr(find(pPr, 'a:lnSpc', 'a:spcPct'), 'val') ?? first((node) => attr(find(node, 'a:lnSpc', 'a:spcPct'), 'val')) ?? 0) / 100000;
      return { ...(align && { align }), ...(bullet && bullet !== 'none' && { bullet }), ...(level && { level }), ...(spacing && Math.abs(spacing - 1) > 0.01 && { spacing: Math.round(spacing * 100) / 100 }), runs: runs.length ? runs : [{ text: '', size: Math.round(Number(attr(find(paragraph, 'a:endParaRPr'), 'sz') ?? inherited('sz') ?? defaults.size * 100) / 100), color: inheritedColor, font: defaults.font }] };
    });
  }

  async function elementsOf(tree, context, group) {
    const { scheme, relations, layout, master, decoration } = context;
    const out = [];
    for (const node of kids(tree)) {
      const tag = tagOf(node);
      if (tag === 'mc:AlternateContent') { out.push(...(await elementsOf(find(node, 'mc:Choice') ?? find(node, 'mc:Fallback'), context, group))); continue; }
      if (tag === 'p:grpSp') {
        const xfrm = find(node, 'p:grpSpPr', 'a:xfrm');
        const frame = xfrm && frameOf(xfrm, group);
        const childOff = find(xfrm, 'a:chOff'), childExt = find(xfrm, 'a:chExt');
        const inner = frame && childOff && childExt ? { x: frame.x, y: frame.y, cx: inches(attr(childOff, 'x')), cy: inches(attr(childOff, 'y')), sx: Number(attr(childExt, 'cx')) ? frame.w / inches(attr(childExt, 'cx')) : 1, sy: Number(attr(childExt, 'cy')) ? frame.h / inches(attr(childExt, 'cy')) : 1 } : group;
        out.push(...(await elementsOf(node, context, inner)));
      } else if (tag === 'p:sp' || tag === 'p:cxnSp') {
        const ph = placeholderOf(node);
        if (ph && (decoration || ['dt', 'ftr', 'sldNum', 'hdr'].includes(kindOf(ph)) && !allText(find(node, 'p:txBody')).trim())) continue;
        const kind = ph ? kindOf(ph) : null;
        const inLayout = ph ? findHolder(layout, ph) : null;
        const layoutHolder = inLayout && placeholderOf(inLayout);
        const inMaster = ph ? findHolder(master, layoutHolder ?? ph, true) : null;
        const spPr = find(node, 'p:spPr');
        let frame = frameOf(find(spPr, 'a:xfrm'), group);
        for (const source of [inLayout, inMaster]) if (!frame && source) frame = frameOf(find(source, 'p:spPr', 'a:xfrm'));
        if (!frame) continue;
        const body = find(node, 'p:txBody');
        const bodyPr = find(body, 'a:bodyPr');
        const styles = master && find(master, 'p:txStyles');
        const lists = [find(body, 'a:lstStyle'), find(inLayout, 'p:txBody', 'a:lstStyle'), find(inMaster, 'p:txBody', 'a:lstStyle'), ph ? find(styles, isTitle(kind) ? 'p:titleStyle' : ['body', 'subTitle', 'obj'].includes(kind) ? 'p:bodyStyle' : 'p:otherStyle') : find(styles, 'p:otherStyle'), find(presentation, 'p:defaultTextStyle')].filter(Boolean);
        const defaults = { size: isTitle(kind) ? 44 : kind === 'body' && ph ? 28 : 18, color: styleColor(node, 'p:fontRef', scheme) ?? '#' + scheme.tx1, font: isTitle(kind) ? scheme.head : scheme.body };
        const fit = find(bodyPr, 'a:normAutofit');
        const paragraphs = body ? paragraphsOf(body, { scheme, lists: ph ? lists : lists.filter((list) => list !== undefined), defaults, relations, scale: fit && attr(fit, 'fontScale') ? Number(attr(fit, 'fontScale')) / 100000 : 1 }) : [];
        const hasText = paragraphs.some((paragraph) => paragraph.runs.some((run) => run.text.trim()));
        const none = find(spPr, 'a:noFill');
        const fill = none ? undefined : colorOf(spPr, scheme) ?? styleColor(node, 'p:fillRef', scheme);
        const ln = find(spPr, 'a:ln');
        const lineColor = find(ln, 'a:noFill') ? undefined : (ln && colorOf(ln, scheme)) ?? styleColor(node, 'p:lnRef', scheme);
        const line = lineColor ? { color: lineColor, width: attr(ln, 'w') ? Math.round((Number(attr(ln, 'w')) / 12700) * 10) / 10 : 1, ...(find(ln, 'a:prstDash') && attr(find(ln, 'a:prstDash'), 'val') !== 'solid' && { dash: true }) } : undefined;
        const anchor = attr(bodyPr, 'anchor') ?? attr(find(inLayout, 'p:txBody', 'a:bodyPr'), 'anchor') ?? attr(find(inMaster, 'p:txBody', 'a:bodyPr'), 'anchor');
        const valign = { ctr: 'middle', b: 'bottom', t: 'top' }[anchor] ?? (ph ? (isTitle(kind) ? 'middle' : 'top') : 'top');
        const custom = find(spPr, 'a:custGeom', 'a:pathLst', 'a:path');
        if (custom && !hasText && !fill) {
          const pw = Number(attr(custom, 'w')) || 1, pt = Number(attr(custom, 'h')) || 1;
          const points = kids(custom).flatMap((step) => findAll(step, 'a:pt').slice(-1)).map((point) => [Number(attr(point, 'x')) / pw, Number(attr(point, 'y')) / pt]);
          if (points.length > 1) { out.push({ id: idOf(node), type: 'ink', ...frame, points, line: line ?? { color: '#000000', width: 2 } }); continue; }
        }
        const preset = attr(find(spPr, 'a:prstGeom'), 'prst');
        const role = isTitle(kind) ? 'title' : kind === 'subTitle' ? 'subtitle' : ph && ['body', 'obj'].includes(kind) ? 'body' : undefined;
        const flip = (attr(find(spPr, 'a:xfrm'), 'flipV') === '1') !== (attr(find(spPr, 'a:xfrm'), 'flipH') === '1');
        if (ph || ((!preset || preset === 'rect') && !fill && !line)) {
          if (hasText || (ph && role) || fill || line) out.push({ id: idOf(node), type: 'text', ...(role && { role }), ...frame, text: paragraphs.length ? paragraphs : [{ runs: [{ text: '', size: defaults.size, color: defaults.color, font: defaults.font }] }], valign, fill, line });
        } else out.push({ id: idOf(node), type: 'shape', ...frame, shape: tag === 'p:cxnSp' ? 'line' : shapeOf[preset] ?? (preset ? 'rect' : 'rect'), ...(flip && { flip: true }), text: hasText ? paragraphs : [], valign: anchor ? valign : 'middle', fill, line });
      } else if (tag === 'p:pic') {
        const frame = frameOf(find(node, 'p:spPr', 'a:xfrm'), group);
        const target = relations[attr(find(node, 'p:blipFill', 'a:blip'), 'r:embed')]?.target;
        const file = target && zip.file(target);
        const extension = /\.(png|jpe?g|gif|bmp|svg|webp)$/i.exec(target ?? '')?.[1]?.toLowerCase();
        if (frame && file && extension) out.push({ id: idOf(node), type: 'image', ...frame, alt: attr(find(node, 'p:nvPicPr', 'p:cNvPr'), 'descr') || undefined, src: `data:image/${{ jpg: 'jpeg', svg: 'svg+xml' }[extension] ?? extension};base64,` + (await file.async('base64')) });
      } else if (tag === 'p:graphicFrame') {
        const frame = frameOf(find(node, 'p:xfrm'), group);
        const data = find(node, 'a:graphic', 'a:graphicData');
        const table = find(data, 'a:tbl');
        const chartFile = relations[attr(find(data, 'c:chart'), 'r:id')]?.target;
        if (!frame) continue;
        if (table) {
          const rows = findAll(table, 'a:tr').map((row) => findAll(row, 'a:tc').map((cell) => findAll(find(cell, 'a:txBody'), 'a:p').map((p) => findAll(p, 'a:r').map((run) => allText(find(run, 'a:t'))).join('')).join('\n')));
          const firstRun = findAll(find(findAll(findAll(table, 'a:tr')[0], 'a:tc')[0], 'a:txBody'), 'a:p').flatMap((p) => findAll(p, 'a:r'))[0];
          const firstFill = colorOf(find(findAll(findAll(table, 'a:tr')[0], 'a:tc')[0], 'a:tcPr'), scheme);
          out.push({ id: idOf(node), type: 'table', ...frame, rows, header: attr(find(table, 'a:tblPr'), 'firstRow') === '1' || Boolean(firstFill), headerFill: firstFill ?? '#' + scheme.accent1, size: Number(attr(find(firstRun, 'a:rPr'), 'sz') ?? 1800) / 100 });
        } else if (chartFile && zip.file(chartFile)) {
          const chart = readDeckChart(await zip.file(chartFile).async('string'));
          if (chart) out.push({ id: idOf(node), type: 'chart', ...frame, chart });
        }
      }
    }
    return out;
  }
  const backgroundOf = (root, scheme) => { const bg = find(root, 'p:cSld', 'p:bg'); if (!bg) return undefined; const own = colorOf(find(bg, 'p:bgPr'), scheme); if (own) return own; const ref = find(bg, 'p:bgRef'); return ref ? pure(kids(ref)[0], scheme) : undefined; };

  for (const entry of findAll(find(presentation, 'p:sldIdLst'), 'p:sldId')) {
    const path = presentationRelations[attr(entry, 'r:id')]?.target;
    const root = path && (await read(path));
    if (!root) continue;
    const relations = await relationsOf(path);
    const layoutPath = relationTo(relations, 'slideLayout');
    const layout = layoutPath ? await read(layoutPath) : null;
    const layoutRelations = layoutPath ? await relationsOf(layoutPath) : {};
    const masterPath = relationTo(layoutRelations, 'slideMaster');
    const master = masterPath ? await read(masterPath) : null;
    const scheme = await schemeOf(masterPath);
    if (!deck.slides.length) deck.theme = { name: 'File', head: scheme.head, body: scheme.body, background: backgroundOf(master, scheme) ?? '#' + scheme.bg1, text: '#' + scheme.tx1, accents: [1, 2, 3, 4, 5, 6].map((n) => '#' + scheme['accent' + n]) };
    const slide = { id: 's' + (deck.slides.length + 1), background: backgroundOf(root, scheme) ?? backgroundOf(layout, scheme) ?? backgroundOf(master, scheme) ?? '#FFFFFF', notes: '', elements: [] };
    if (attr(root, 'show') === '0') slide.hidden = true;
    const transition = find(root, 'p:transition') ?? find(root, 'mc:AlternateContent', 'mc:Fallback', 'p:transition') ?? find(root, 'mc:AlternateContent', 'mc:Choice', 'p:transition');
    const effect = transition && kids(transition).map(tagOf).find((name) => name?.startsWith('p:'))?.slice(2);
    if (transition) slide.transition = transitions[effect] !== undefined ? effect : 'fade';
    // What the master and the layout draw behind every slide
    if (attr(root, 'showMasterSp') !== '0') {
      if (master && attr(layout, 'showMasterSp') !== '0') slide.elements.push(...(await elementsOf(treeOf(master), { scheme, relations: await relationsOf(masterPath), master, decoration: true })).map((item) => ({ ...item, locked: true })));
      if (layout) slide.elements.push(...(await elementsOf(treeOf(layout), { scheme, relations: layoutRelations, master, decoration: true })).map((item) => ({ ...item, locked: true })));
    }
    shapes = new Map();
    slide.elements.push(...(await elementsOf(treeOf(root), { scheme, relations, layout, master })));
    const animations = readTiming(await zip.file(path).async('string'), (id) => shapes.get(id));
    if (animations.length) slide.animations = animations;
    const notes = relationTo(relations, 'notesSlide') && (await read(relationTo(relations, 'notesSlide')));
    if (notes) slide.notes = findAll(treeOf(notes), 'p:sp').filter((shape) => kindOf(placeholderOf(shape)) === 'body' && placeholderOf(shape)).map((shape) => findAll(find(shape, 'p:txBody'), 'a:p').map((p) => findAll(p, 'a:r').map((run) => allText(find(run, 'a:t'))).join('')).join('\n')).join('\n').trim();
    deck.slides.push(slide);
  }
  return deck;
}

// The cached numbers of a chart in the file.
function readDeckChart(xml) {
  const plain = xml.replace(/<(\/?)(?:c|a):/g, '<$1');
  const decode = (text) => String(text ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const kind = /<(bar|line|area|pie|doughnut|scatter)(?:3D)?Chart>/.exec(plain)?.[1];
  if (!kind) return null;
  const type = kind === 'bar' ? (/<barDir val="bar"/.test(plain) ? 'bar' : /<grouping val="(?:stacked|percentStacked)"/.test(plain) ? 'stacked' : 'column') : kind === 'scatter' ? 'line' : kind;
  const points = (body) => { const out = []; for (const [, at, value] of (body ?? '').matchAll(/<pt idx="(\d+)"[^>]*>\s*<v>([^<]*)<\/v>/g)) out[Number(at)] = decode(value); return Array.from(out, (value) => value ?? ''); };
  let labels = [];
  const series = [...plain.matchAll(/<ser>([\s\S]*?)<\/ser>/g)].map(([, body], at) => {
    const part = (tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(body)?.[1];
    const names = points(part('cat') ?? part('xVal'));
    if (names.length > labels.length) labels = names;
    return { name: points(part('tx'))[0] || decode(/<v>([^<]*)<\/v>/.exec(part('tx') ?? '')?.[1]) || 'Series ' + (at + 1), values: points(part('val') ?? part('yVal')).map((value) => (value === '' ? null : Number(value))) };
  }).filter((entry) => entry.values.length);
  if (!series.length) return null;
  const most = Math.max(...series.map((entry) => entry.values.length));
  if (labels.length < most) labels = Array.from({ length: most }, (_, at) => labels[at] ?? String(at + 1));
  const head = /<chart>\s*<title>([\s\S]*?)<\/title>/.exec(plain)?.[1] ?? '';
  return { type, title: [...head.matchAll(/<t>([^<]*)<\/t>/g)].map((match) => decode(match[1])).join(''), labels, series };
}
