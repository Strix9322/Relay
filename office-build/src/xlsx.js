// .xlsx <-> Univer workbook data, through ExcelJS. The goal is a file that looks the same in Excel as in Relay:
// values, formulas, number formats, fonts, fills, borders, alignment, merges, column widths, row heights, frozen panes,
// hidden rows and columns, gridlines, tab colours, hyperlinks, data validation and the common conditional formats.
import ExcelJS from 'exceljs';
import { hexColor, resourceOf, letters, writeConditional, writeValidation, writePictures, finishFile, threadNote, readThreads, readNotes, readCharts, readFilters, readConditional, readValidation, rangesOf } from './xlsx-extras.js';
import { parseReference } from './chart.js';

// ---------- colours ----------
// The standard Office theme: index 0 lt1, 1 dk1, 2 lt2, 3 dk2, 4-9 accents 1-6, 10 hyperlink, 11 followed hyperlink.
const themeColors = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72'];
const toHex = (argb) => '#' + String(argb).slice(-6).toUpperCase();

function hslFromRgb(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function rgbFromHsl(h, s, l) {
  const hue = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)].map((v) => Math.round(v * 255));
}
// Excel's tint: positive lightens toward white, negative darkens toward black (in HSL luminance).
function applyTint(hex, tint) {
  if (!tint) return hex;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const [h, s, l] = hslFromRgb(r, g, b);
  const next = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  return '#' + rgbFromHsl(h, s, Math.min(1, Math.max(0, next))).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}
function colorOf(color) {
  if (!color) return undefined;
  if (color.argb) return toHex(color.argb);
  if (Number.isInteger(color.theme)) return applyTint('#' + (themeColors[color.theme] ?? '000000'), color.tint);
  if (Number.isInteger(color.indexed)) return indexedColors[color.indexed];
  return undefined;
}
const indexedColors = ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF', '#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF',
  '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#C0C0C0', '#808080', '#9999FF', '#993366', '#FFFFCC', '#CCFFFF', '#660066', '#FF8080', '#0066CC', '#CCCCFF',
  '#000080', '#FF00FF', '#FFFF00', '#00FFFF', '#800080', '#800000', '#008080', '#0000FF', '#00CCFF', '#CCFFFF', '#CCFFCC', '#FFFF99', '#99CCFF', '#FF99CC', '#CC99FF', '#FFCC99',
  '#3366FF', '#33CCCC', '#99CC00', '#FFCC00', '#FF9900', '#FF6600', '#666699', '#969696', '#003366', '#339966', '#003300', '#333300', '#993300', '#993366', '#333399', '#333333'];

// ---------- units ----------
const columnWidthToPixels = (chars) => Math.round(chars * 7 + 5);
const pixelsToColumnWidth = (px) => Math.max(0, Math.round(((px - 5) / 7) * 100) / 100);
const pointsToPixels = (points) => Math.round((points * 4) / 3 * 100) / 100;
const pixelsToPoints = (px) => Math.round((px * 3) / 4 * 100) / 100;
const excelEpoch = Date.UTC(1899, 11, 30);
const dateToSerial = (date) => (date.getTime() - excelEpoch) / 86400000;
const serialToDate = (serial) => new Date(Math.round(excelEpoch + serial * 86400000));

// ---------- enums of Univer ----------
const borderNames = [null, 'thin', 'hair', 'dotted', 'dashed', 'dashDot', 'dashDotDot', 'double', 'medium', 'mediumDashed', 'mediumDashDot', 'mediumDashDotDot', 'slantDashDot', 'thick'];
const borderIds = Object.fromEntries(borderNames.map((name, id) => [name, id]).filter(([name]) => name));
const horizontal = { left: 1, center: 2, right: 3, fill: 1, justify: 1, centerContinuous: 2, distributed: 2 };
const horizontalNames = [undefined, 'left', 'center', 'right'];
const vertical = { top: 1, middle: 2, bottom: 3, justify: 2, distributed: 2 };
const verticalNames = [undefined, 'top', 'middle', 'bottom'];

// ---------- Excel -> Univer ----------
function styleFromCell(cell) {
  const style = {};
  const font = cell.font;
  if (font) {
    if (font.name) style.ff = font.name;
    if (font.size) style.fs = font.size;
    if (font.bold) style.bl = 1;
    if (font.italic) style.it = 1;
    if (font.underline) style.ul = { s: 1 };
    if (font.strike) style.st = { s: 1 };
    const color = colorOf(font.color);
    if (color) style.cl = { rgb: color };
  }
  const fill = cell.fill;
  if (fill?.type === 'pattern' && fill.pattern === 'solid') {
    const color = colorOf(fill.fgColor) ?? colorOf(fill.bgColor);
    if (color) style.bg = { rgb: color };
  }
  const border = cell.border;
  if (border) {
    const bd = {};
    for (const [side, key] of [['top', 't'], ['bottom', 'b'], ['left', 'l'], ['right', 'r']]) {
      const edge = border[side];
      if (edge?.style) bd[key] = { s: borderIds[edge.style] ?? 1, cl: { rgb: colorOf(edge.color) ?? '#000000' } };
    }
    if (Object.keys(bd).length) style.bd = bd;
  }
  const alignment = cell.alignment;
  if (alignment) {
    if (alignment.horizontal && horizontal[alignment.horizontal]) style.ht = horizontal[alignment.horizontal];
    if (alignment.vertical && vertical[alignment.vertical]) style.vt = vertical[alignment.vertical];
    if (alignment.wrapText) style.tb = 3;
    if (alignment.textRotation) style.tr = alignment.textRotation === 'vertical' ? { a: 0, v: 1 } : { a: -alignment.textRotation };
    if (alignment.indent) style.pd = { l: alignment.indent * 9 };
  }
  if (cell.numFmt && cell.numFmt !== 'General') style.n = { pattern: cell.numFmt };
  return style;
}

const richToText = (value) => value.richText.map((part) => part.text).join('');

function cellContent(cell, style) {
  let value = cell.value;
  const out = {};
  let formula = null;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    if ('formula' in value || 'sharedFormula' in value) {
      formula = value.formula ?? cell.formula ?? null;
      value = value.result;
      if (value && typeof value === 'object' && 'error' in value) value = value.error;
    } else if ('richText' in value) value = richToText(value);
    else if ('hyperlink' in value) value = value.text ?? value.hyperlink;
    else if ('error' in value) value = value.error;
    else if ('text' in value) value = value.text;
  }
  if (formula) out.f = '=' + formula;
  if (value instanceof Date) {
    out.v = dateToSerial(value);
    out.t = 2;
    if (!style.n) style.n = { pattern: 'yyyy-mm-dd' };
  } else if (typeof value === 'number') { out.v = value; out.t = 2; }
  else if (typeof value === 'boolean') { out.v = value ? 1 : 0; out.t = 3; }
  else if (typeof value === 'string') { out.v = value; out.t = 1; }
  else if (value === null || value === undefined) { if (!formula) return null; }
  return out;
}

export async function fromXlsx(buffer, name = 'Workbook') {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const styles = {};
  const styleIds = new Map();
  const styleId = (style) => {
    const key = JSON.stringify(style);
    if (!styleIds.has(key)) { const id = 's' + styleIds.size; styleIds.set(key, id); styles[id] = style; }
    return styleIds.get(key);
  };
  const sheets = {};
  const sheetOrder = [];
  const resources = [];
  const unitId = 'workbook-' + Math.random().toString(36).slice(2, 10);
  const notesBySheet = await readNotes(buffer).catch(() => ({}));
  const threadsBySheet = await readThreads(buffer).catch(() => ({}));
  const kept = { threads: {}, conditional: {}, validation: {}, notes: {}, drawings: {}, filters: {} };
  let chartsBySheet = {};
  let filtersBySheet = {};
  try { filtersBySheet = await readFilters(buffer); } catch { /* the filter opens without its choices */ }
  try { chartsBySheet = await readCharts(buffer); } catch { /* the cells open without their charts */ }

  book.eachSheet((sheet, index) => {
    const id = 'sheet-' + index;
    const cellData = {};
    const columnData = {};
    const rowData = {};
    let maxRow = 0, maxColumn = 0;
    const defaultRowHeight = pointsToPixels(sheet.properties?.defaultRowHeight ?? 15);
    const defaultColumnWidth = columnWidthToPixels(sheet.properties?.defaultColWidth ?? 8.43);

    sheet.columns?.forEach((column, position) => {
      if (!column) return;
      const entry = {};
      if (column.width && Math.abs(columnWidthToPixels(column.width) - defaultColumnWidth) > 0.5) entry.w = columnWidthToPixels(column.width);
      if (column.hidden) entry.hd = 1;
      if (Object.keys(entry).length) columnData[position] = entry;
    });
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const r = rowNumber - 1;
      maxRow = Math.max(maxRow, rowNumber);
      const entry = {};
      if (row.height && Math.abs(pointsToPixels(row.height) - defaultRowHeight) > 0.5) entry.h = pointsToPixels(row.height);
      if (row.hidden) entry.hd = 1;
      if (Object.keys(entry).length) rowData[r] = entry;
      row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
        const c = columnNumber - 1;
        const style = styleFromCell(cell);
        const content = cellContent(cell, style);
        if (!content && !Object.keys(style).length) return;
        maxColumn = Math.max(maxColumn, columnNumber);
        const data = content ?? {};
        if (Object.keys(style).length) data.s = styleId(style);
        if (cell.value && typeof cell.value === 'object' && 'hyperlink' in cell.value) data.custom = { hyperlink: cell.value.hyperlink };
        if (cell.note) {
          const text = typeof cell.note === 'string' ? cell.note : (cell.note.texts ?? []).map((part) => part.text).join('');
          if (text && !/^\[Threaded comment\]/.test(text)) ((kept.notes[id] ??= {})[r] ??= {})[c] = { id: 'n' + r + '-' + c, row: r, col: c, width: 180, height: 80, note: text };
        }
        (cellData[r] ??= {})[c] = data;
      });
    });

    const mergeData = [];
    for (const range of Object.keys(sheet._merges ?? {})) {
      const { top, left, bottom, right } = sheet._merges[range].model ?? sheet._merges[range];
      if (top !== undefined) mergeData.push({ startRow: top - 1, endRow: bottom - 1, startColumn: left - 1, endColumn: right - 1 });
    }
    const view = sheet.views?.[0] ?? {};
    const freeze = view.state === 'frozen' ? { xSplit: view.xSplit ?? 0, ySplit: view.ySplit ?? 0, startRow: view.ySplit ?? 0, startColumn: view.xSplit ?? 0 } : undefined;

    sheets[id] = {
      id, name: sheet.name, tabColor: colorOf(sheet.properties?.tabColor) ?? '',
      hidden: sheet.state === 'hidden' || sheet.state === 'veryHidden' ? 1 : 0,
      rowCount: Math.max(maxRow + 20, 100), columnCount: Math.max(maxColumn + 6, 26),
      defaultRowHeight, defaultColumnWidth,
      showGridlines: view.showGridLines === false ? 0 : 1,
      zoomRatio: view.zoomScale ? view.zoomScale / 100 : 1,
      cellData, columnData, rowData, mergeData,
      ...(freeze && { freeze }),
    };
    sheetOrder.push(id);

    // Data validation (lists, whole numbers, decimals, dates, text length, custom)
    const ids = { unitId, sheetId: id };
    const validation = readValidation(sheet.dataValidations?.model, ids);
    if (validation.rules.length) kept.validation[id] = validation.rules;
    if (validation.rest.length) resources.push({ name: 'xlsx-validation:' + id, data: JSON.stringify(validation.rest) });
    for (const rule of validation.rules.filter((entry) => entry.type === 'checkbox')) for (const range of rule.ranges) for (let r = range.startRow; r <= Math.min(range.endRow, range.startRow + 5000); r += 1) for (let c = range.startColumn; c <= range.endColumn; c += 1) { const cell = cellData[r]?.[c]; if (cell?.t === 3) { cell.t = 2; cell.v = Number(cell.v) ? 1 : 0; } }
    // Conditional formats the grid can show become its own rules; the others are kept as they were for the way back.
    const conditional = readConditional(sheet.conditionalFormattings, colorOf, ids);
    if (conditional.rules.length) kept.conditional[id] = conditional.rules;
    if (conditional.rest.length) resources.push({ name: 'xlsx-conditional:' + id, data: JSON.stringify(conditional.rest) });
    const filter = typeof sheet.autoFilter === 'string' ? rangesOf(sheet.autoFilter)[0] : null;
    if (filter) {
      const hiddenRows = Object.keys(rowData).map(Number).filter((r) => rowData[r].hd && r > filter.startRow && r <= filter.endRow);
      const columns = filtersBySheet[sheet.name] ?? [];
      kept.filters[id] = { ref: { ...filter, rangeType: 0 }, filterColumns: columns, cachedFilteredOut: columns.length ? hiddenRows : [] };
      if (columns.length) for (const r of hiddenRows) { delete rowData[r].hd; if (!Object.keys(rowData[r]).length) delete rowData[r]; }
    }
    const setup = sheet.pageSetup ?? {};
    const page = {};
    if (setup.orientation === 'landscape') page.orientation = 'landscape';
    if (setup.paperSize) page.paperSize = setup.paperSize;
    if (setup.printArea) page.printArea = setup.printArea;
    if (setup.showGridLines) page.gridlines = true;
    if (setup.fitToPage && setup.fitToWidth === 1) page.fitWidth = true;
    if (setup.margins?.left !== undefined) page.margins = setup.margins.left <= 0.3 ? 'Narrow' : setup.margins.left >= 0.95 ? 'Wide' : 'Normal';
    if (Object.keys(page).length) sheets[id].custom = { relayPage: page };
    // Pictures and charts
    const left = (column, offset = 0) => { let x = offset; for (let c = 0; c < column; c += 1) x += columnData[c]?.hd ? 0 : columnData[c]?.w ?? defaultColumnWidth; return x; };
    const above = (row, offset = 0) => { let y = offset; for (let r = 0; r < row; r += 1) y += rowData[r]?.hd ? 0 : rowData[r]?.h ?? defaultRowHeight; return y; };
    const place = (from, to, size) => { const x = left(from.column, from.columnOffset); const y = above(from.row, from.rowOffset); const width = size?.width ?? (to ? left(to.column, to.columnOffset) - x : 480); const height = size?.height ?? (to ? above(to.row, to.rowOffset) - y : 288); return { left: x, top: y, width: Math.max(10, width), height: Math.max(10, height), flipX: false, flipY: false, angle: 0, skewX: 0, skewY: 0 }; };
    const cellAt = (x, y) => { let column = 0, row = 0; while (column < 16000 && x >= (columnData[column]?.w ?? defaultColumnWidth)) { x -= columnData[column]?.w ?? defaultColumnWidth; column += 1; } while (row < 1000000 && y >= (rowData[row]?.h ?? defaultRowHeight)) { y -= rowData[row]?.h ?? defaultRowHeight; row += 1; } return { column, columnOffset: x, row, rowOffset: y }; };
    const addDrawing = (drawingId, extra, transform) => {
      const area = { from: cellAt(transform.left, transform.top), to: cellAt(transform.left + transform.width, transform.top + transform.height) };
      const target = (kept.drawings[id] ??= { data: {}, order: [] });
      // the engine measures from the corner of the headers (46 by 20)
      target.data[drawingId] = { unitId, subUnitId: id, drawingId, ...extra, transform: { ...transform, left: transform.left + 46, top: transform.top + 20 }, sheetTransform: area, axisAlignSheetTransform: area };
      target.order.push(drawingId);
    };
    (sheet.getImages?.() ?? []).forEach((image, at) => {
      const media = book.getImage(Number(image.imageId));
      if (!media?.buffer || !/^(png|jpe?g|gif)$/i.test(media.extension)) return;
      const anchor = (point) => (point ? { column: point.nativeCol ?? 0, columnOffset: (point.nativeColOff ?? 0) / 9525, row: point.nativeRow ?? 0, rowOffset: (point.nativeRowOff ?? 0) / 9525 } : null);
      const bytes = new Uint8Array(media.buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
      addDrawing('img' + at, { drawingType: 0, imageSourceType: 'BASE64', source: 'data:image/' + media.extension.replace('jpg', 'jpeg') + ';base64,' + btoa(binary) }, place(anchor(image.range?.tl) ?? { column: 0, columnOffset: 0, row: 0, rowOffset: 0 }, anchor(image.range?.br), image.range?.ext));
    });
    (chartsBySheet[sheet.name] ?? []).forEach((chart, at) => addDrawing('chart' + at, { drawingType: 8, componentKey: chart.shape ? 'RelayShape' : 'RelayChart', allowTransform: true, data: chart.shape ?? chart.spec }, place(chart.from, chart.to, chart.size)));
    for (const note of notesBySheet[sheet.name] ?? []) ((kept.notes[id] ??= {})[note.startRow] ??= {})[note.startColumn] ??= { id: 'n' + note.startRow + '-' + note.startColumn, row: note.startRow, col: note.startColumn, width: 180, height: 80, note: note.text };
    const body = (text) => ({ dataStream: text.replace(/\n/g, '\r') + '\r\n', textRuns: [], paragraphs: [...text.matchAll(/\n/g)].map((match) => ({ startIndex: match.index, paragraphId: 'p' + match.index })).concat([{ startIndex: text.length, paragraphId: 'pend' }]), sectionBreaks: [{ startIndex: text.length + 1, sectionId: 's' }] });
    const threads = (threadsBySheet[sheet.name] ?? []).map((thread) => { const one = (entry, more) => ({ id: entry.id, threadId: thread.id, ref: thread.cell, dT: entry.date, personId: entry.author, authorName: entry.author, text: body(entry.text), attachments: [], unitId, subUnitId: id, ...more }); return one(thread, { resolved: thread.resolved, children: thread.replies.map((reply) => one(reply, { parentId: thread.id })) }); });
    if (threads.length) kept.threads[id] = threads;
  });

  for (const [name2, value] of [['SHEET_CONDITIONAL_FORMATTING_PLUGIN', kept.conditional], ['SHEET_DATA_VALIDATION_PLUGIN', kept.validation], ['SHEET_NOTE_PLUGIN', kept.notes], ['SHEET_UNIVER_THREAD_COMMENT_PLUGIN', kept.threads], ['SHEET_DRAWING_PLUGIN', kept.drawings], ['SHEET_FILTER_PLUGIN', kept.filters]]) if (Object.keys(value).length) resources.push({ name: name2, data: JSON.stringify(value) });
  return { id: unitId, name, appVersion: '1.0.0', locale: 'enUS', styles, defaultStyle: { ff: 'Calibri', fs: 11 }, sheetOrder, sheets, resources };
}

// ---------- Univer -> Excel ----------
function styleToExcel(style) {
  const out = {};
  const font = {};
  if (style.ff) font.name = style.ff;
  if (style.fs) font.size = style.fs;
  if (style.bl) font.bold = true;
  if (style.it) font.italic = true;
  if (style.ul?.s) font.underline = true;
  if (style.st?.s) font.strike = true;
  if (hexColor(style.cl?.rgb)) font.color = { argb: 'FF' + hexColor(style.cl.rgb) };
  if (Object.keys(font).length) out.font = font;
  if (hexColor(style.bg?.rgb)) out.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + hexColor(style.bg.rgb) } };
  if (style.bd) {
    const border = {};
    for (const [key, side] of [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']]) {
      const edge = style.bd[key];
      if (edge && borderNames[edge.s]) border[side] = { style: borderNames[edge.s], color: { argb: 'FF' + (hexColor(edge.cl?.rgb) ?? '000000') } };
    }
    if (Object.keys(border).length) out.border = border;
  }
  const alignment = {};
  if (horizontalNames[style.ht]) alignment.horizontal = horizontalNames[style.ht];
  if (verticalNames[style.vt]) alignment.vertical = verticalNames[style.vt];
  if (style.tb === 3) alignment.wrapText = true;
  if (style.tr?.v) alignment.textRotation = 'vertical';
  else if (style.tr?.a) alignment.textRotation = -style.tr.a;
  if (style.pd?.l) alignment.indent = Math.round(style.pd.l / 9);
  if (Object.keys(alignment).length) out.alignment = alignment;
  if (style.n?.pattern) out.numFmt = style.n.pattern;
  return out;
}

const isDateFormat = (pattern) => /[ymdhs]/i.test(String(pattern ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/^(0|#|General)/.test(String(pattern));

export async function toXlsx(data) {
  const book = new ExcelJS.Workbook();
  book.creator = 'Relay';
  book.created = new Date();
  const conditionalRules = resourceOf(data, 'SHEET_CONDITIONAL_FORMATTING_PLUGIN') ?? {};
  const validationRules = resourceOf(data, 'SHEET_DATA_VALIDATION_PLUGIN') ?? {};
  const notes = resourceOf(data, 'SHEET_NOTE_PLUGIN') ?? {};
  const drawings = resourceOf(data, 'SHEET_DRAWING_PLUGIN') ?? {};
  const filterModels = resourceOf(data, 'SHEET_FILTER_PLUGIN') ?? {};
  const comments = resourceOf(data, 'SHEET_UNIVER_THREAD_COMMENT_PLUGIN') ?? {};
  const threads = [];
  const charts = [];
  const filters = [];
  const styleOf = (cell) => (typeof cell.s === 'string' ? data.styles?.[cell.s] : cell.s) ?? null;

  for (const id of data.sheetOrder ?? Object.keys(data.sheets ?? {})) {
    const source = data.sheets[id];
    if (!source) continue;
    const sheet = book.addWorksheet(source.name, {
      properties: { tabColor: hexColor(source.tabColor) ? { argb: 'FF' + hexColor(source.tabColor) } : undefined, defaultRowHeight: pixelsToPoints(source.defaultRowHeight ?? 20), defaultColWidth: pixelsToColumnWidth(source.defaultColumnWidth ?? 64) },
      state: source.hidden ? 'hidden' : 'visible',
      views: [{ showGridLines: source.showGridlines !== 0, zoomScale: Math.round((source.zoomRatio ?? 1) * 100),
        ...(source.freeze && (source.freeze.xSplit || source.freeze.ySplit) ? { state: 'frozen', xSplit: source.freeze.xSplit, ySplit: source.freeze.ySplit } : {}) }],
    });
    const page = source.custom?.relayPage;
    if (page) {
      if (page.orientation) sheet.pageSetup.orientation = page.orientation;
      if (page.paperSize) sheet.pageSetup.paperSize = page.paperSize;
      if (page.printArea) sheet.pageSetup.printArea = page.printArea;
      if (page.gridlines) sheet.pageSetup.showGridLines = true;
      if (page.fitWidth) Object.assign(sheet.pageSetup, { fitToPage: true, fitToWidth: 1, fitToHeight: 0 });
      const wide = { Normal: [0.7, 0.75, 0.3], Wide: [1, 1, 0.5], Narrow: [0.25, 0.75, 0.3] }[page.margins];
      if (wide) sheet.pageSetup.margins = { left: wide[0], right: wide[0], top: wide[1], bottom: wide[1], header: wide[2], footer: wide[2] };
    }
    for (const [position, entry] of Object.entries(source.columnData ?? {})) {
      const column = sheet.getColumn(Number(position) + 1);
      if (entry.w) column.width = pixelsToColumnWidth(entry.w);
      if (entry.hd) column.hidden = true;
    }
    for (const [position, entry] of Object.entries(source.rowData ?? {})) {
      const row = sheet.getRow(Number(position) + 1);
      if (entry.h) row.height = pixelsToPoints(entry.h);
      if (entry.hd) row.hidden = true;
    }
    for (const [rowKey, columns] of Object.entries(source.cellData ?? {})) {
      for (const [columnKey, cell] of Object.entries(columns)) {
        const target = sheet.getCell(Number(rowKey) + 1, Number(columnKey) + 1);
        const style = styleOf(cell);
        const excelStyle = style ? styleToExcel(style) : {};
        const formula = typeof cell.f === 'string' && cell.f ? cell.f.replace(/^=/, '') : null;
        let value = cell.v;
        if (cell.t === 3) value = Boolean(Number(value));
        else if (cell.t === 2 || typeof value === 'number') {
          value = Number(value);
          if (isDateFormat(excelStyle.numFmt)) value = serialToDate(value);
        } else if (value !== undefined && value !== null) value = String(value);
        if (formula) target.value = { formula, result: value };
        else if (value !== undefined && value !== null && value !== '') target.value = value;
        else if (cell.p?.body?.dataStream) target.value = String(cell.p.body.dataStream).replace(/\r?\n$/, '');
        const link = cell.p?.body?.customRanges?.find((range) => range.properties?.url)?.properties.url;
        if (link && !formula) target.value = { text: String(cell.p.body.dataStream).replace(/\r?\n$/, ''), hyperlink: link };
        if (cell.custom?.hyperlink && !formula) target.value = { text: String(value ?? cell.custom.hyperlink), hyperlink: cell.custom.hyperlink };
        Object.assign(target, excelStyle);
      }
    }
    for (const range of source.mergeData ?? []) {
      sheet.mergeCells(range.startRow + 1, range.startColumn + 1, range.endRow + 1, range.endColumn + 1);
    }
    // Validation and conditional formats that came from an Excel file go back as they were.
    const validation = data.resources?.find((entry) => entry.name === 'xlsx-validation:' + id);
    if (validation) {
      try { for (const { address, rule } of JSON.parse(validation.data)) sheet.dataValidations.add(address, rule); } catch { /* skipped */ }
    }
    const conditional = data.resources?.find((entry) => entry.name === 'xlsx-conditional:' + id);
    if (conditional) {
      try { for (const entry of JSON.parse(conditional.data)) sheet.addConditionalFormatting(entry); } catch { /* skipped */ }
    }
    // Rules, lists, notes, pictures, filters and charts of the grid
    const ownRules = conditionalRules[id] ?? [];
    if (ownRules.length) writeConditional(sheet, ownRules);
    const ownValidation = validationRules[id] ?? [];
    if (ownValidation.length) writeValidation(sheet, ownValidation);
    for (const rule of ownValidation.filter((entry) => entry.type === 'checkbox')) for (const range of rule.ranges) for (let r = range.startRow; r <= Math.min(range.endRow, range.startRow + 5000); r += 1) for (let c = range.startColumn; c <= range.endColumn; c += 1) { const cell = source.cellData?.[r]?.[c]; if (cell && cell.v !== undefined && cell.v !== null && cell.v !== '' && !cell.f) sheet.getCell(r + 1, c + 1).value = Boolean(Number(cell.v)) || String(cell.v).toLowerCase() === 'true'; }
    for (const row of Object.values(notes[id] ?? {})) for (const note of Object.values(row)) if (note?.note) sheet.getCell(note.row + 1, note.col + 1).note = note.note;
    const plain = (text) => String(text?.dataStream ?? '').replace(/\r\n$/, '').replace(/\r/g, '\n').replace(/[\u001F\u001E]/g, '').trim();
    for (const root of comments[id] ?? []) {
      const cell = rangesOf(root.ref)[0];
      if (!cell || !plain(root.text)) continue;
      const one = (entry) => ({ id: entry.id, author: entry.authorName || (/^Owner/.test(entry.personId ?? 'Owner') ? 'You' : entry.personId), date: entry.dT, text: plain(entry.text) });
      const thread = { sheet: source.name, cell: letters(cell.startColumn) + (cell.startRow + 1), ...one(root), resolved: Boolean(root.resolved), replies: (root.children ?? []).map(one).filter((reply) => reply.text) };
      if (threads.some((other) => other.sheet === thread.sheet && other.cell === thread.cell)) { const first = threads.find((other) => other.sheet === thread.sheet && other.cell === thread.cell); first.replies.push({ id: thread.id, author: thread.author, date: thread.date, text: thread.text }, ...thread.replies); continue; } // the file holds one conversation per cell
      threads.push(thread);
    }
    for (const thread of threads.filter((entry) => entry.sheet === source.name)) sheet.getCell(thread.cell).note = threadNote(thread);
    if (drawings[id]) writePictures(book, sheet, drawings[id], source);
    const filter = filterModels[id];
    if (filter?.ref) {
      sheet.autoFilter = letters(filter.ref.startColumn) + (filter.ref.startRow + 1) + ':' + letters(filter.ref.endColumn) + (filter.ref.endRow + 1);
      for (const row of filter.cachedFilteredOut ?? []) sheet.getRow(row + 1).hidden = true;
      if (filter.filterColumns?.length) filters.push({ sheet: source.name, columns: filter.filterColumns });
    }
    for (const drawingId of drawings[id]?.order ?? []) {
      const drawing = drawings[id].data?.[drawingId];
      const shape = drawing?.componentKey === 'RelayShape';
      if (!shape && (drawing?.componentKey !== 'RelayChart' || !drawing.data?.series?.length)) continue;
      const from = drawing.sheetTransform?.from ?? drawing.axisAlignSheetTransform?.from ?? { column: 0, columnOffset: 0, row: 0, rowOffset: 0 };
      if (shape) { charts.push({ sheet: source.name, shape: drawing.data, anchor: { ...from, width: drawing.transform?.width ?? 100, height: drawing.transform?.height ?? 60 } }); continue; }
      charts.push({ sheet: source.name, spec: drawing.data, data: chartValues(drawing.data, data), anchor: { ...from, width: drawing.transform?.width ?? 480, height: drawing.transform?.height ?? 288 } });
    }
  }
  return finishFile(await book.xlsx.writeBuffer(), { charts, filters, threads, bars: Object.values(conditionalRules).flat().some((entry) => entry?.rule?.type === 'dataBar') });
}

// The numbers a chart shows, taken from the saved cells.
function chartValues(spec, data) {
  const byName = Object.fromEntries(Object.values(data.sheets).map((entry) => [entry.name, entry]));
  const read = (reference) => {
    const area = parseReference(reference);
    const sheet = area && byName[area.sheet];
    const out = [];
    if (sheet) for (let r = 0; r < Math.min(area.rows, 5000); r += 1) for (let c = 0; c < area.columns; c += 1) out.push(sheet.cellData?.[area.row + r]?.[area.column + c]?.v ?? '');
    return out;
  };
  const labels = spec.cats ? read(spec.cats) : [];
  return { title: spec.title, labels, series: spec.series.map((entry, at) => ({ name: String(entry.name ? read(entry.name)[0] ?? '' : entry.label || 'Series ' + (at + 1)), values: read(entry.values).map((value) => (value === '' || !Number.isFinite(Number(value)) ? null : Number(value))) })) };
}

export const units = { columnWidthToPixels, pixelsToColumnWidth, pointsToPixels, pixelsToPoints };
