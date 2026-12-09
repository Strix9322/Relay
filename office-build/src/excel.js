// Excel for the web around the Univer grid: title row, tabs, one-row ribbon, sheet tabs and status bar. The grid, the formula bar and the side
// panels are Univer's; everything here talks to it through its facade and its commands.
import { createElement, useEffect, useRef } from 'react';
import { chartSvg, chartTypes, parseReference } from './chart.js';
import { shapeNames, shapePath } from './shapes.js';
import { element, glyph, openMenu, closeMenu, colorPanel, ask, inform } from './ui.js';

const green = '#54b27c';
const blue = '#62abf5';
const red = '#f1707b';
const orange = '#f7a35c';
const purple = '#c39bea';
const fonts = ['Calibri', 'Calibri Light', 'Aptos', 'Arial', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
const formats = [
  ['General', 'General'], ['0.00', 'Number'], ['"$"#,##0.00', 'Currency'], ['_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)', 'Accounting'], ['yyyy-mm-dd', 'Short date'], ['dddd, d mmmm yyyy', 'Long date'],
  ['hh:mm:ss', 'Time'], ['0.00%', 'Percentage'], ['# ?/?', 'Fraction'], ['0.00E+00', 'Scientific'], ['@', 'Text'],
];
const functions = {
  Financial: ['PMT', 'PV', 'FV', 'NPV', 'IRR', 'RATE', 'NPER', 'SLN', 'DB'],
  Logical: ['IF', 'IFS', 'AND', 'OR', 'NOT', 'XOR', 'IFERROR', 'IFNA', 'SWITCH', 'TRUE', 'FALSE'],
  Text: ['CONCAT', 'TEXTJOIN', 'LEFT', 'RIGHT', 'MID', 'LEN', 'UPPER', 'LOWER', 'PROPER', 'TRIM', 'SUBSTITUTE', 'REPLACE', 'FIND', 'SEARCH', 'TEXT', 'VALUE'],
  'Date & time': ['TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'WEEKDAY', 'WEEKNUM', 'EDATE', 'EOMONTH', 'DATEDIF', 'NETWORKDAYS', 'WORKDAY'],
  'Lookup & reference': ['XLOOKUP', 'VLOOKUP', 'HLOOKUP', 'INDEX', 'MATCH', 'XMATCH', 'OFFSET', 'INDIRECT', 'CHOOSE', 'FILTER', 'SORT', 'UNIQUE', 'TRANSPOSE'],
  'Maths & trig': ['SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'MOD', 'ABS', 'POWER', 'SQRT', 'RAND', 'RANDBETWEEN', 'PRODUCT', 'SUBTOTAL'],
  Statistical: ['AVERAGE', 'AVERAGEIF', 'COUNT', 'COUNTA', 'COUNTBLANK', 'COUNTIF', 'COUNTIFS', 'MAX', 'MIN', 'MEDIAN', 'MODE', 'LARGE', 'SMALL', 'RANK', 'STDEV'],
};
const cellStyles = [
  ['Normal', null, null, false], ['Good', '#C6EFCE', '#006100', false], ['Bad', '#FFC7CE', '#9C0006', false], ['Neutral', '#FFEB9C', '#9C5700', false], ['Input', '#FFCC99', '#3F3F76', false], ['Output', '#F2F2F2', '#3F3F3F', true],
  ['Calculation', '#F2F2F2', '#FA7D00', true], ['Check cell', '#A5A5A5', '#FFFFFF', true], ['Accent 1', '#4472C4', '#FFFFFF', false], ['Accent 2', '#ED7D31', '#FFFFFF', false], ['Accent 4', '#FFC000', '#FFFFFF', false], ['Accent 6', '#70AD47', '#FFFFFF', false], ['20% - Accent 1', '#D9E2F3', '#000000', false], ['20% - Accent 6', '#E2EFD9', '#000000', false],
];
const tableStyles = [['Blue', '#4472C4', '#D9E2F3'], ['Orange', '#ED7D31', '#FBE4D5'], ['Grey', '#7F7F7F', '#EDEDED'], ['Gold', '#BF8F00', '#FFF2CC'], ['Light blue', '#2E75B5', '#DEEAF6'], ['Green', '#538135', '#E2EFD9'], ['Dark', '#262626', '#D9D9D9']];
const letters = (index) => { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };

// Puts the shell into `container`; `mount(node)` starts the grid in the node it gets and answers { univer, univerAPI, workbook }.
export function createExcel(container, { docId, title }, mount) {
  container.classList.add('xl');
  const gridHost = element('div', { class: 'xl-grid' });
  // Ctrl + wheel scales the sheet like the zoom buttons (and not the whole app); caught before the grid's own wheel handling.
  gridHost.addEventListener('wheel', (event) => { if (!event.ctrlKey) return; event.preventDefault(); event.stopPropagation(); setZoom(Math.round(((sheet().getZoom() || 1) + (event.deltaY < 0 ? 0.1 : -0.1)) * 10) / 10); }, { capture: true, passive: false });
  const top = element('div', { class: 'xl-top' });
  const ribbon = element('div', { class: 'xl-ribbon', hidden: true });
  const foot = element('div', { class: 'xl-foot' });
  container.append(top, ribbon, gridHost, foot);
  const { univer, univerAPI: api, workbook, drawingServices } = mount(gridHost);

  const commands = []; // everything the search box finds
  const refreshers = []; // run when the selection or the cells change
  const listeners = [];
  const listen = (target, type, handler, options) => { target.addEventListener(type, handler, options); listeners.push(() => target.removeEventListener(type, handler, options)); };
  const sheet = () => workbook.getActiveSheet();
  const active = () => { try { return workbook.getActiveRange() ?? sheet().getRange('A1'); } catch { return sheet().getRange('A1'); } };
  const command = async (id, params) => { try { return await api.executeCommand(id, params); } catch (error) { console.error(id, error); return false; } };
  const guard = (work) => async () => { try { await work(); } catch (error) { await inform('That did not work', String(error?.message ?? error)); } };
  const style = () => { try { return active().getCellStyleData() ?? {}; } catch { return {}; } };
  const on = (flag) => flag === 1 || flag === true;
  const box = () => { const range = active().getRange(); return { row: range.startRow, column: range.startColumn, rows: range.endRow - range.startRow + 1, columns: range.endColumn - range.startColumn + 1 }; };
  const area = (b) => sheet().getRange(b.row, b.column, b.rows, b.columns);
  // One cell selected means the block of data around it, as in Excel.
  const dataArea = () => {
    const b = box();
    if (b.rows > 1 || b.columns > 1) {
      const used = sheet().getDataRange().getRange();
      return { row: b.row, column: b.column, rows: Math.max(1, Math.min(b.rows, used.endRow - b.row + 1)), columns: Math.max(1, Math.min(b.columns, used.endColumn - b.column + 1)) };
    }
    const region = active().getDataRegion().getRange();
    return { row: region.startRow, column: region.startColumn, rows: region.endRow - region.startRow + 1, columns: region.endColumn - region.startColumn + 1 };
  };
  const isText = (value) => typeof value === 'string' && value.trim() !== '' && !Number.isFinite(Number(value));
  const hasHeader = (values) => values.length > 1 && values[0].every((value) => isText(value)) && (values.slice(1).some((row) => row.some((value) => value !== null && value !== '' && !isText(value))) || new Set(values[0]).size === values[0].length);

  // ----- charts: a live picture over the grid, a native chart in the file -----
  const chartViews = new Set();
  const readReference = (reference) => {
    const place = parseReference(reference);
    const from = place && workbook.getSheetByName(place.sheet);
    return from ? from.getRange(place.row, place.column, Math.min(place.rows, 5000), place.columns) : null;
  };
  const chartData = (spec) => ({
    title: spec.title,
    labels: spec.cats ? readReference(spec.cats)?.getDisplayValues().flat().map((value) => value ?? '') ?? [] : [],
    series: spec.series.map((entry, at) => ({ name: String((entry.name ? readReference(entry.name)?.getDisplayValue() : entry.label) || 'Series ' + (at + 1)), values: (readReference(entry.values)?.getRawValues().flat() ?? []).map((value) => (value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value))) })),
  });
  function ChartView({ data, floatDomId }) {
    const holder = useRef(null);
    useEffect(() => {
      const draw = () => {
        const node = holder.current;
        if (!node) return;
        const { clientWidth: width, clientHeight: height } = node;
        if (width < 20 || height < 20) return;
        try { node.innerHTML = chartSvg(data.type, chartData(data), width, height, { background: '#292929', text: '#D6D6D6', line: '#484644' }); } catch { /* the sheet is being switched */ }
      };
      draw();
      chartViews.add(draw);
      const observer = new ResizeObserver(draw);
      observer.observe(holder.current);
      return () => { chartViews.delete(draw); observer.disconnect(); };
    }, [data]);
    return createElement('div', { ref: holder, className: 'xl-chart', onDoubleClick: (event) => editChart(event, floatDomId, data), onContextMenu: (event) => { event.preventDefault(); event.stopPropagation(); editChart(event, floatDomId, data); } });
  }
  api.registerComponent('RelayChart', ChartView);
  // ----- shapes and ink: drawn over the grid, native shapes in the file -----
  const svgText = (tag, attributes, parent) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attributes)) if (value !== undefined) node.setAttribute(key, value); parent?.append(node); return node; };
  function drawShape(node, data, width, height) {
    const svg = svgText('svg', { width, height, viewBox: '0 0 ' + width + ' ' + height, style: 'overflow:visible;display:block' });
    const stroke = data.line?.color ? { stroke: data.line.color, 'stroke-width': ((data.line.width ?? 1) * 96) / 72, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } : { stroke: 'none' };
    if (data.points) svgText('polyline', { points: data.points.map(([x, y]) => (x * width).toFixed(1) + ',' + (y * height).toFixed(1)).join(' '), fill: 'none', opacity: data.opacity, ...stroke }, svg);
    else if (data.shape === 'line') svgText('line', { x1: 0, y1: data.flip ? height : 0, x2: width, y2: data.flip ? 0 : height, ...stroke }, svg);
    else svgText('path', { d: shapePath(data.shape, width, height), fill: data.fill ?? 'none', 'fill-opacity': data.opacity, 'fill-rule': 'evenodd', ...stroke }, svg);
    const label = element('div', { class: 'xl-shape-text', style: 'color:' + (data.color ?? '#FFFFFF') + ';font-size:' + ((data.size ?? 11) * 96) / 72 + 'px;text-align:' + (data.align ?? 'center') }, data.text ?? '');
    node.replaceChildren(svg, data.points ? '' : label);
  }
  function ShapeView({ data, floatDomId }) {
    const holder = useRef(null);
    useEffect(() => {
      const draw = () => { const node = holder.current; if (node && node.clientWidth > 0) drawShape(node, data, Math.max(1, node.clientWidth), Math.max(1, node.clientHeight)); };
      draw();
      const observer = new ResizeObserver(draw);
      observer.observe(holder.current);
      return () => observer.disconnect();
    }, [data]);
    return createElement('div', { ref: holder, className: 'xl-shape', 'data-shape': floatDomId, onDoubleClick: (event) => (data.points ? shapeMenu(event, floatDomId, data) : void shapeText(floatDomId, data)), onContextMenu: (event) => { event.preventDefault(); event.stopPropagation(); shapeMenu(event, floatDomId, data); } });
  }
  api.registerComponent('RelayShape', ShapeView);
  const changeShape = (id, patch, data) => { sheet().updateFloatDom(id, { data: { ...data, ...patch } }); refresh(); };
  async function shapeText(id, data) { const answer = await ask({ title: 'Text of the shape', fields: [{ name: 'v', label: 'Text', type: 'area', value: data.text ?? '' }, { name: 's', label: 'Size (pt)', type: 'number', value: data.size ?? 11, min: 6, max: 96 }] }); if (answer) changeShape(id, { text: answer.v, size: Number(answer.s) || 11 }, data); }
  function shapeMenu(event, id, data) {
    const color = (title, key) => ({ label: title, run: () => openMenu(gridHost, [{ heading: title }, { node: colorPanel({ none: key === 'color' ? undefined : 'None', apply: (value) => changeShape(id, key === 'line' ? { line: value ? { width: 1.5, ...(data.line ?? {}), color: value } : undefined } : { [key]: value ?? undefined }, data) }) }], { point: { x: event.clientX, y: event.clientY } }) });
    openMenu(event.currentTarget ?? gridHost, [...(data.points || data.shape === 'line' ? [] : [{ label: 'Edit text…', run: () => void shapeText(id, data) }, color('Fill', 'fill'), color('Text colour', 'color')]), color('Outline', 'line'), ...[1, 2.25, 4.5].map((width) => ({ label: 'Outline ' + width + ' pt', run: () => changeShape(id, { line: { color: data.line?.color ?? '#000000', width } }, data) })), '-',
      ...(data.points || data.shape === 'line' ? [] : [{ heading: 'Change shape' }, { node: shapeGrid((shape) => changeShape(id, { shape }, data)) }, '-']),
      { label: 'Bring to front', run: guard(() => arrangeDrawing(id, 'front')) },
      { label: 'Send to back', run: guard(() => arrangeDrawing(id, 'back')) },
      { label: 'Duplicate', run: guard(() => { const current = sheet().getFloatDomById?.(id); const pos = current?.position ?? { left: 80, top: 80, width: 140, height: 80 }; addShape(structuredClone(data), { x: (pos.left ?? 80) + 24, y: (pos.top ?? 80) + 24, w: pos.width ?? 140, h: pos.height ?? 80 }); }) },
      '-', { label: 'Delete', run: guard(() => sheet().removeFloatDom(id)) }], { point: { x: event.clientX, y: event.clientY } });
  }
  const shapeGrid = (run) => element('div', { class: 'pp-shape-grid' }, ...shapeNames.map((shape) => { const svg = svgText('svg', { viewBox: '-1 -1 20 18', width: 18, height: 16 }); if (shape === 'line') svgText('line', { x1: 0, y1: 16, x2: 18, y2: 0, stroke: '#d6d6d6', 'stroke-width': 1.4 }, svg); else svgText('path', { d: shapePath(shape, 18, 16), fill: 'none', stroke: '#d6d6d6', 'stroke-width': 1.3, 'fill-rule': 'evenodd' }, svg); return element('button', { type: 'button', class: 'xl-button', title: shape, onmousedown: (event) => event.preventDefault(), onclick: () => { closeMenu(); run(shape); } }, svg); }));
  // Where a point of the screen is on the sheet, in the engine's measure (with the headers, without the zoom).
  function sheetPoint(event) {
    const canvas = [...gridHost.querySelectorAll('canvas')].map((node) => node.getBoundingClientRect()).toSorted((a, b) => b.width * b.height - a.width * a.height)[0];
    const zoom = sheet().getZoom() || 1;
    const scroll = workbook.getScrollStateBySheetId(sheet().getSheetId()) ?? {};
    const total = (count, size) => { let all = 0; for (let at = 0; at < count; at += 1) all += size(at); return all; };
    const freeze = sheet().getFreeze?.() ?? {};
    const x = (event.clientX - canvas.left) / zoom, y = (event.clientY - canvas.top) / zoom;
    const frozenX = total(freeze.xSplit ?? 0, (at) => sheet().getColumnWidth(at)), frozenY = total(freeze.ySplit ?? 0, (at) => sheet().getRowHeight(at));
    const far = { x: total(scroll.sheetViewStartColumn ?? 0, (at) => sheet().getColumnWidth(at)) + (scroll.offsetX ?? 0), y: total(scroll.sheetViewStartRow ?? 0, (at) => sheet().getRowHeight(at)) + (scroll.offsetY ?? 0) };
    return { x: x + (x - 46 > frozenX ? far.x - (freeze.xSplit ? frozenX * (far.x > 0 ? 1 : 0) : 0) : 0), y: y + (y - 20 > frozenY ? far.y - (freeze.ySplit ? frozenY * (far.y > 0 ? 1 : 0) : 0) : 0) };
  }
  function addShape(data, box) {
    const result = sheet().addFloatDomToPosition({ componentKey: 'RelayShape', allowTransform: true, data, initPosition: { startX: box.x, endX: box.x + Math.max(4, box.w), startY: box.y, endY: box.y + Math.max(4, box.h) } });
    if (!result) throw new Error('The shape could not be placed.');
    return result.id;
  }
  const newShape = (shape) => ({ shape, fill: shape === 'line' ? undefined : '#4472C4', line: { color: shape === 'line' ? '#4472C4' : '#2F528F', width: shape === 'line' ? 2.25 : 1 }, text: '', color: '#FFFFFF', size: 11 });
  let tool = null; // { kind: 'ink', color, width, marker } | { kind: 'erase' } | { kind: 'shape', shape }
  const inkLayer = element('div', { class: 'xl-ink', hidden: true });
  function setTool(next) { tool = next; if (!inkLayer.isConnected) gridHost.append(inkLayer); /* the grid clears its host when it starts */ inkLayer.hidden = !next; inkLayer.dataset.tool = next?.kind ?? ''; refresh(); }
  inkLayer.addEventListener('wheel', (event) => { event.preventDefault(); sheet().scrollToCell?.(Math.max(0, (workbook.getScrollStateBySheetId(sheet().getSheetId())?.sheetViewStartRow ?? 0) + (event.deltaY > 0 ? 3 : -3)), workbook.getScrollStateBySheetId(sheet().getSheetId())?.sheetViewStartColumn ?? 0); }, { passive: false });
  inkLayer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const pen = tool;
    const erase = (next) => { for (const node of gridHost.querySelectorAll('.xl-shape')) { const r = node.getBoundingClientRect(); if (next.clientX >= r.left - 3 && next.clientX <= r.right + 3 && next.clientY >= r.top - 3 && next.clientY <= r.bottom + 3 && sheet().getFloatDomById?.(node.dataset.shape)?.data?.points) { sheet().removeFloatDom(node.dataset.shape); return; } } };
    inkLayer.setPointerCapture(event.pointerId);
    if (pen.kind === 'erase') { erase(event); inkLayer.onpointermove = erase; inkLayer.onpointerup = inkLayer.onpointercancel = () => { inkLayer.onpointermove = inkLayer.onpointerup = inkLayer.onpointercancel = null; }; return; }
    const origin = inkLayer.getBoundingClientRect();
    const zoom = sheet().getZoom() || 1;
    const first = { event, x: event.clientX, y: event.clientY };
    const points = [first];
    const svg = svgText('svg', { width: '100%', height: '100%' });
    const trace = pen.kind === 'ink' ? svgText('polyline', { fill: 'none', stroke: pen.color, 'stroke-width': (pen.width * 96 * zoom) / 72, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: pen.marker ? 0.5 : 1 }, svg) : svgText('rect', { fill: '#ffffff22', stroke: '#fff' }, svg);
    inkLayer.append(svg);
    inkLayer.onpointermove = (next) => { const last = points.at(-1); if (Math.hypot(next.clientX - last.x, next.clientY - last.y) < 2) return; points.push({ x: next.clientX, y: next.clientY }); if (pen.kind === 'ink') trace.setAttribute('points', points.map((p) => (p.x - origin.left) + ',' + (p.y - origin.top)).join(' ')); else for (const [key, value] of Object.entries({ x: Math.min(first.x, next.clientX) - origin.left, y: Math.min(first.y, next.clientY) - origin.top, width: Math.abs(next.clientX - first.x), height: Math.abs(next.clientY - first.y) })) trace.setAttribute(key, value); };
    inkLayer.onpointerup = inkLayer.onpointercancel = guard(async () => {
      inkLayer.onpointermove = inkLayer.onpointerup = inkLayer.onpointercancel = null;
      svg.remove();
      const corner = sheetPoint(event);
      const last = points.at(-1);
      if (pen.kind === 'shape') { const dragged = Math.hypot(last.x - first.x, last.y - first.y) > 6; const box = dragged ? { x: corner.x + Math.min(0, last.x - first.x) / zoom, y: corner.y + Math.min(0, last.y - first.y) / zoom, w: Math.abs(last.x - first.x) / zoom, h: Math.abs(last.y - first.y) / zoom } : { ...corner, w: 140, h: pen.shape === 'line' ? 4 : 80 }; setTool(null); addShape({ ...newShape(pen.shape), ...(pen.shape === 'line' && dragged && (last.x - first.x) * (last.y - first.y) < 0 && { flip: true }) }, box); return; }
      if (points.length < 2) return;
      const left = Math.min(...points.map((p) => p.x)), topEdge = Math.min(...points.map((p) => p.y)), w = Math.max(3, Math.max(...points.map((p) => p.x)) - left), h = Math.max(3, Math.max(...points.map((p) => p.y)) - topEdge);
      addShape({ points: points.map((p) => [Math.round(((p.x - left) / w) * 1e4) / 1e4, Math.round(((p.y - topEdge) / h) * 1e4) / 1e4]), line: { color: pen.color, width: pen.width }, ...(pen.marker && { opacity: 0.5 }) }, { x: corner.x + (left - first.x) / zoom, y: corner.y + (topEdge - first.y) / zoom, w: w / zoom, h: h / zoom });
    });
  });
  listen(document, 'keydown', (event) => { if (event.key === 'Escape' && tool && container.offsetParent) setTool(null); });
  const pens = [['#000000', 1.5], ['#E3242B', 2.25], ['#0070C0', 2.25]];
  const drawTab = () => [
    button(glyph('cursor'), 'Select', () => setTool(null), { pressed: () => !tool }), button(glyph('eraser', { accent: purple, clip: [0, 8, 20, 12] }), 'Eraser', () => setTool({ kind: 'erase' }), { pressed: () => tool?.kind === 'erase' }), sep(),
    ...pens.map(([color, width]) => button(glyph('pen', { bar: color }), 'Pen ' + color, () => setTool({ kind: 'ink', color, width }), { pressed: () => tool?.kind === 'ink' && tool.color === color && !tool.marker })), button(glyph('highlight', { accent: '#ffe44d', clip: [0, 12, 20, 8] }), 'Highlighter', () => setTool({ kind: 'ink', color: '#FFE44D', width: 12, marker: true }), { pressed: () => tool?.marker }),
    menuButton(glyph('color'), 'Pen colour', () => [{ node: colorPanel({ apply: (color) => setTool({ kind: 'ink', color, width: tool?.width ?? 2.25 }) }) }, '-', ...[1, 2.25, 4.5, 9].map((width) => ({ label: width + ' pt', active: tool?.width === width, run: () => setTool({ kind: 'ink', color: tool?.color ?? '#000000', width }) }))], { label: 'Colour and Width' }), sep(),
    button(glyph('shapes', { accent: blue, clip: [8, 8, 12, 12] }), 'Clear all ink', () => { for (const entry of sheet().getAllFloatDoms?.() ?? []) if (entry.componentKey === 'RelayShape' && entry.data?.points) sheet().removeFloatDom(entry.id ?? entry.floatDomId); }, { label: 'Clear Ink' }),
  ];
  // ----- comments: conversations on cells -----
  const newComment = () => command('sheet.operation.show-comment-modal');
  const addComment = (range, text, by) => range.addCommentAsync(api.newRichText().insertText(String(text)).getData().body, by ? { personId: by, authorName: by } : undefined);
  const commentPanel = () => command('sheet.operation.toggle-comment-panel');
  let chartTimer = null;
  const redrawCharts = () => { clearTimeout(chartTimer); chartTimer = setTimeout(() => { for (const draw of chartViews) draw(); }, 150); };
  const changeChart = (id, patch, data) => { sheet().updateFloatDom(id, { data: { ...data, ...patch } }); refresh(); };
  function editChart(event, id, data) {
    openMenu(event.currentTarget, [{ heading: 'Chart type' }, ...chartTypes.map(([type, label]) => ({ label, active: data.type === type, run: guard(() => changeChart(id, { type }, data)) })), '-',
      { label: 'Chart title…', run: guard(async () => { const answer = await ask({ title: 'Chart title', fields: [{ name: 'v', label: 'Title', value: data.title }] }); if (answer) changeChart(id, { title: answer.v.trim() }, data); }) },
      { label: 'Bring to front', run: guard(() => arrangeDrawing(id, 'front')) },
      { label: 'Send to back', run: guard(() => arrangeDrawing(id, 'back')) },
      { label: 'Duplicate chart', run: guard(() => { const current = sheet().getFloatDomById?.(id); const pos = current?.position ?? { left: 100, top: 80, width: 480, height: 288 }; sheet().addFloatDomToPosition({ componentKey: 'RelayChart', allowTransform: true, data: structuredClone(data), initPosition: { startX: (pos.left ?? 100) + 24, endX: (pos.left ?? 100) + 24 + (pos.width ?? 480), startY: (pos.top ?? 80) + 24, endY: (pos.top ?? 80) + 24 + (pos.height ?? 288) } }); }) },
      '-',
      { label: 'Delete chart', run: guard(() => sheet().removeFloatDom(id)) }], { point: { x: event.clientX, y: event.clientY } });
  }
  // What to draw for a block of cells: text in the first column makes the labels, text in the first row the names.
  function chartSpec(type, b, title = '') {
    const values = area(b).getRawValues();
    const header = b.rows > 1 && values[0].some(isText) && values[0].slice(b.columns > 1 ? 1 : 0).every((value) => isText(value) || value === null || value === '' || Number.isInteger(value));
    const body = values.slice(header ? 1 : 0);
    const labelled = b.columns > 1 && (type === 'scatter' || body.some((row) => isText(row[0])) || (header && !isText(values[0][0]) && !values[0][0]));
    const name = /^[A-Za-z_][\w.]*$/.test(sheet().getSheetName()) && !/^[A-Za-z]{1,3}\d+$/.test(sheet().getSheetName()) ? sheet().getSheetName() : "'" + sheet().getSheetName().replace(/'/g, "''") + "'";
    const first = b.row + (header ? 2 : 1);
    const last = b.row + b.rows;
    const reference = (column) => name + '!$' + letters(b.column + column) + '$' + first + ':$' + letters(b.column + column) + '$' + last;
    const columns = Array.from({ length: b.columns }, (_, at) => at).filter((at) => !(labelled && at === 0) && body.some((row) => typeof row[at] === 'number' || (row[at] !== null && row[at] !== '' && Number.isFinite(Number(row[at])))));
    if (!columns.length) throw new Error('Select cells with numbers first.');
    const series = columns.map((column) => ({ name: header ? name + '!$' + letters(b.column + column) + '$' + (b.row + 1) : null, label: 'Series ' + (column + 1), values: reference(column) }));
    return { type, title: title || (series.length === 1 && header ? String(values[0][columns[0]] ?? '') : 'Chart title'), cats: labelled ? reference(0) : null, series };
  }
  function insertChart(type, b = dataArea(), { title, left, top: above, width = 480, height = 288 } = {}) {
    const spec = chartSpec(type, b, title);
    const sum = (count, size) => { let total = 0; for (let at = 0; at < count; at += 1) total += size(at); return total; };
    const x = left ?? sum(b.column + b.columns, (at) => sheet().getColumnWidth(at)) + 46 + 24; // 46 and 20: the row and column headers
    const y = above ?? sum(b.row, (at) => sheet().getRowHeight(at)) + 20 + 8;
    const result = sheet().addFloatDomToPosition({ componentKey: 'RelayChart', allowTransform: true, data: spec, initPosition: { startX: x, endX: x + width, startY: y, endY: y + height } });
    if (!result) throw new Error('The chart could not be placed.');
    return result.id;
  }

  // ----- pieces of the ribbon -----
  const sep = () => element('span', { class: 'xl-sep' });
  const press = (event) => event.preventDefault(); // the grid keeps the focus
  const remember = (name, run) => { commands.push({ name, run }); };
  function button(icon, name, run, { label, pressed } = {}) {
    const node = element('button', { type: 'button', class: 'xl-button', title: name, 'aria-label': name, onmousedown: press, onclick: guard(run) }, icon, label ? element('span', {}, label) : null);
    if (pressed) refreshers.push(() => { const value = Boolean(pressed()); node.classList.toggle('on', value); node.setAttribute('aria-pressed', String(value)); });
    remember(name, guard(run));
    return node;
  }
  function menuButton(icon, name, items, { label } = {}) {
    const node = element('button', { type: 'button', class: 'xl-button', title: name, 'aria-label': name, 'aria-haspopup': 'menu', onmousedown: press, onclick: () => openMenu(node, items().map((item) => (item.run ? { ...item, run: guard(item.run) } : item)), {}) }, icon, label ? element('span', {}, label) : null, glyph('chevron_down', { size: 12 }));
    remember(name, () => node.click());
    return node;
  }
  // A button that repeats the last choice, with an arrow for the rest (fill and font colour, borders).
  function splitButton(icon, name, run, items) {
    const main = element('button', { type: 'button', class: 'xl-button', title: name, 'aria-label': name, onmousedown: press, onclick: guard(run) }, icon);
    const arrow = element('button', { type: 'button', class: 'xl-button xl-arrow', title: name + ' options', 'aria-label': name + ' options', 'aria-haspopup': 'menu', onmousedown: press, onclick: () => openMenu(arrow, items().map((item) => (item.run ? { ...item, run: guard(item.run) } : item)), {}) }, glyph('chevron_down', { size: 12 }));
    remember(name, guard(run));
    return element('span', { class: 'xl-split' }, main, arrow);
  }
  function combo(name, width, read, items) {
    const text = element('span', {});
    const node = element('button', { type: 'button', class: 'xl-combo', style: `width:${width}px`, title: name, 'aria-label': name, 'aria-haspopup': 'menu', onmousedown: press, onclick: () => openMenu(node, items()) }, text, glyph('chevron_down', { size: 12 }));
    refreshers.push(() => { text.textContent = read(); });
    return node;
  }
  function check(name, read, write) {
    const mark = element('span', { class: 'xl-check' });
    const node = element('button', { type: 'button', class: 'xl-button', role: 'checkbox', title: name, onmousedown: press, onclick: guard(() => write(!read())) }, mark, element('span', {}, name));
    refreshers.push(() => { const value = Boolean(read()); mark.replaceChildren(value ? glyph('checkmark', { size: 12 }) : ''); node.setAttribute('aria-checked', String(value)); });
    return node;
  }

  // ----- Home -----
  const format = () => style().n?.pattern ?? 'General';
  const setFormat = (pattern) => active().setNumberFormat(pattern === 'General' ? '' : pattern);
  const border = { type: 'ALL', color: '#000000' };
  const drawBorder = (type, weight = 'THIN') => { if (type !== 'NONE') border.type = type; active().setBorder(api.Enum.BorderType[type], api.Enum.BorderStyleTypes[type === 'NONE' ? 'NONE' : weight] ?? api.Enum.BorderStyleTypes.THIN, border.color); };
  const colors = { fill: '#FFFF00', font: '#FF0000' };
  const fillIcon = glyph('paint_bucket', { bar: colors.fill });
  const fontIcon = glyph('letter_a', { bar: colors.font });
  const setFill = (color) => { if (color) { colors.fill = color; fillIcon.querySelector('.of-bar').setAttribute('fill', color); } active().setBackgroundColor(color ?? ''); };
  const setFont = (color) => { if (color) { colors.font = color; fontIcon.querySelector('.of-bar').setAttribute('fill', color); } active().setFontColor(color ?? null); };
  const autoFunctions = [['SUM', 'Sum'], ['AVERAGE', 'Average'], ['COUNT', 'Count numbers'], ['MAX', 'Max'], ['MIN', 'Min']];
  const insertFunction = (name) => command('formula-ui.operation.insert-function', { value: name });
  function formatTable([, dark, light]) {
    const b = dataArea();
    for (let row = 0; row < b.rows; row += 1) {
      const line = sheet().getRange(b.row + row, b.column, 1, b.columns);
      line.setBackgroundColor(row === 0 ? dark : row % 2 ? light : '#FFFFFF');
      line.setFontColor(row === 0 ? '#FFFFFF' : '#000000');
      line.setFontWeight(row === 0 ? 'bold' : 'normal');
    }
    area(b).setBorder(api.Enum.BorderType.ALL, api.Enum.BorderStyleTypes.THIN, '#BFBFBF');
    if (!sheet().getFilter()) area(b).createFilter();
  }
  function applyCellStyle([, fill, color, bold]) {
    if (!fill) { active().clearFormat(); return; }
    active().setBackgroundColor(fill); active().setFontColor(color); active().setFontWeight(bold ? 'bold' : 'normal');
  }
  function sortBy(ascending, columnIndex) {
    const b = dataArea();
    const header = hasHeader(area(b).getRawValues());
    const rows = header ? b.rows - 1 : b.rows;
    if (rows < 2) return;
    sheet().getRange(b.row + (header ? 1 : 0), b.column, rows, b.columns).sort({ column: columnIndex ?? Math.max(0, Math.min(b.columns - 1, box().column - b.column)), ascending });
  }
  async function customSort() {
    const b = dataArea();
    const values = area(b).getRawValues();
    const header = hasHeader(values);
    const names = Array.from({ length: b.columns }, (_, at) => [String(at), header ? String(values[0][at]) : 'Column ' + letters(b.column + at)]);
    const answer = await ask({ title: 'Custom sort', fields: [{ name: 'first', label: 'Sort by', type: 'select', options: names }, { name: 'firstWay', label: 'Order', type: 'select', options: [['a', 'Ascending'], ['d', 'Descending']] },
      { name: 'second', label: 'Then by', type: 'select', options: [['', '(none)'], ...names] }, { name: 'secondWay', label: 'Order', type: 'select', options: [['a', 'Ascending'], ['d', 'Descending']] }], ok: 'Sort' });
    if (!answer) return;
    const rules = [{ column: Number(answer.first), ascending: answer.firstWay === 'a' }];
    if (answer.second !== '') rules.push({ column: Number(answer.second), ascending: answer.secondWay === 'a' });
    sheet().getRange(b.row + (header ? 1 : 0), b.column, Math.max(1, header ? b.rows - 1 : b.rows), b.columns).sort(rules);
  }
  const toggleFilter = () => { const filter = sheet().getFilter(); if (filter) filter.remove(); else area(dataArea()).createFilter(); };
  const clearFilter = () => command('sheet.command.clear-filter-criteria');
  const findItems = () => [{ label: 'Find…', icon: glyph('search', { size: 16 }), hint: 'Ctrl+F', run: () => command('ui.operation.open-find-dialog') }, { label: 'Replace…', icon: glyph('arrow_sync', { size: 16 }), hint: 'Ctrl+H', run: () => command('ui.operation.open-replace-dialog') }];
  async function rowHeight() { const answer = await ask({ title: 'Row height', fields: [{ name: 'v', label: 'Height (px)', type: 'number', value: sheet().getRowHeight(box().row), min: 2, max: 500 }] }); if (answer && Number(answer.v) > 0) sheet().setRowHeightsForced(box().row, box().rows, Number(answer.v)); }
  async function columnWidth() { const answer = await ask({ title: 'Column width', fields: [{ name: 'v', label: 'Width (px)', type: 'number', value: sheet().getColumnWidth(box().column), min: 2, max: 1000 }] }); if (answer && Number(answer.v) > 0) sheet().setColumnWidths(box().column, box().columns, Number(answer.v)); }
  const conditional = (value) => command('sheet.operation.open.conditional.formatting.panel', { value });
  async function quickRule(kind) {
    const one = async (heading, label) => { const answer = await ask({ title: heading, fields: [{ name: 'v', label }] }); return answer?.v?.trim() ? answer.v.trim() : null; };
    const base = sheet().newConditionalFormattingRule();
    let rule = null;
    if (kind === 'greater' || kind === 'less' || kind === 'equal') {
      const text = await one({ greater: 'Greater than', less: 'Less than', equal: 'Equal to' }[kind], 'Value');
      const value = Number(text);
      if (text === null || !Number.isFinite(value)) return;
      rule = kind === 'greater' ? base.whenNumberGreaterThan(value) : kind === 'less' ? base.whenNumberLessThan(value) : base.whenNumberEqualTo(value);
    } else if (kind === 'text') { const text = await one('Text that contains', 'Text'); if (!text) return; rule = base.whenTextContains(text); }
    else if (kind === 'duplicate') rule = base.setDuplicateValues();
    sheet().addConditionalFormattingRule(rule.setRanges([active().getRange()]).setBackground('#FFC7CE').setFontColor('#9C0006').build());
  }

  const home = () => [
    button(glyph('arrow_undo'), 'Undo', () => api.undo()), button(glyph('arrow_redo'), 'Redo', () => api.redo()),
    menuButton(glyph('clipboard_paste'), 'Clipboard', () => [
      { label: 'Paste', icon: glyph('clipboard_paste', { size: 16 }), hint: 'Ctrl+V', run: () => command('univer.command.paste') }, { label: 'Paste values', icon: glyph('number_symbol', { size: 16 }), run: () => command('sheet.command.paste-value') },
      { label: 'Paste formulas', icon: glyph('math_formula', { size: 16 }), run: () => command('sheet.command.paste-formula') }, { label: 'Paste formatting', icon: glyph('paint_brush', { size: 16 }), run: () => command('sheet.command.paste-format') }, '-',
      { label: 'Cut', icon: glyph('cut', { size: 16 }), hint: 'Ctrl+X', run: () => command('univer.command.cut') }, { label: 'Copy', icon: glyph('copy', { size: 16 }), hint: 'Ctrl+C', run: () => command('univer.command.copy') }]),
    button(glyph('paint_brush', { accent: orange, clip: [0, 9, 20, 11] }), 'Format painter', () => command('sheet.command.set-once-format-painter')), sep(),
    element('span', { class: 'xl-pair' },
      combo('Font', 128, () => style().ff ?? 'Calibri', () => fonts.map((name) => ({ label: name, style: `font-family:'${name}'`, active: (style().ff ?? 'Calibri') === name, run: () => active().setFontFamily(name) }))),
      combo('Font size', 58, () => String(style().fs ?? 11), () => sizes.map((size) => ({ label: String(size), active: (style().fs ?? 11) === size, run: () => active().setFontSize(size) })))),
    button(glyph('font_increase', { accent: blue, clip: [12, 0, 8, 9] }), 'Increase font size', () => active().setFontSize(sizes.find((size) => size > (style().fs ?? 11)) ?? 72)),
    button(glyph('font_decrease', { accent: blue, clip: [12, 0, 8, 9] }), 'Decrease font size', () => active().setFontSize(sizes.findLast((size) => size < (style().fs ?? 11)) ?? 8)),
    button(glyph('text_bold'), 'Bold', () => active().setFontWeight(on(style().bl) ? 'normal' : 'bold'), { pressed: () => on(style().bl) }),
    button(glyph('text_italic'), 'Italic', () => active().setFontStyle(on(style().it) ? 'normal' : 'italic'), { pressed: () => on(style().it) }),
    button(glyph('text_underline'), 'Underline', () => command('sheet.command.set-range-underline'), { pressed: () => on(style().ul?.s) }),
    button(glyph('text_strikethrough'), 'Strikethrough', () => command('sheet.command.set-range-stroke'), { pressed: () => on(style().st?.s) }),
    splitButton(glyph('border_all'), 'Borders', () => drawBorder(border.type), () => [
      ['BOTTOM', 'Bottom border', 'border_bottom'], ['TOP', 'Top border', 'border_top'], ['LEFT', 'Left border', 'border_left'], ['RIGHT', 'Right border', 'border_right'], ['NONE', 'No border', 'border_none'], ['ALL', 'All borders', 'border_all'], ['OUTSIDE', 'Outside borders', 'border_outside']]
      .map(([type, label, icon]) => ({ label, icon: glyph(icon, { size: 16 }), run: () => drawBorder(type) })).concat([{ label: 'Thick outside borders', icon: glyph('border_outside', { size: 16 }), run: () => drawBorder('OUTSIDE', 'THICK') }, '-', { heading: 'Line colour' }, { node: colorPanel({ apply: (color) => { border.color = color; } }) }])),
    splitButton(fillIcon, 'Fill colour', () => setFill(colors.fill), () => [{ node: colorPanel({ none: 'No fill', apply: setFill }) }]),
    splitButton(fontIcon, 'Font colour', () => setFont(colors.font), () => [{ node: colorPanel({ none: 'Automatic', apply: setFont }) }]), sep(),
    menuButton(glyph('text_align_left'), 'Alignment', () => [
      ...[['left', 'Align left', 'text_align_left', 1], ['center', 'Centre', 'text_align_center', 2], ['right', 'Align right', 'text_align_right', 3]].map(([, label, icon, value]) => ({ label, icon: glyph(icon, { size: 16 }), active: style().ht === value, run: () => command('sheet.command.set-horizontal-text-align', { value }) })), '-',
      ...[['Top', 'align_top', 1], ['Middle', 'align_center_vertical', 2], ['Bottom', 'align_bottom', 3]].map(([label, icon, value]) => ({ label: label + ' align', icon: glyph(icon, { size: 16 }), active: style().vt === value, run: () => command('sheet.command.set-vertical-text-align', { value }) })), '-',
      ...[[45, 'Angle up'], [-45, 'Angle down'], [90, 'Rotate up'], [0, 'No rotation']].map(([angle, label]) => ({ label, run: () => active().setTextRotation(angle ? -angle : 0) }))]),
    button(glyph('text_wrap', { accent: blue, clip: [0, 8, 20, 7] }), 'Wrap text', () => active().setWrap(!(style().tb === 3)), { label: 'Wrap', pressed: () => style().tb === 3 }),
    menuButton(glyph('table_cells_merge', { accent: blue, clip: [4, 6, 12, 8] }), 'Merge', () => [
      { label: 'Merge & centre', run: () => { active().merge(); active().setHorizontalAlignment('center'); } }, { label: 'Merge across', run: () => active().mergeAcross() }, { label: 'Merge cells', run: () => active().merge() }, { label: 'Unmerge cells', run: () => active().breakApart() }], { label: 'Merge' }), sep(),
    combo('Number format', 126, () => formats.find(([pattern]) => pattern === format())?.[1] ?? (/%/.test(format()) ? 'Percentage' : /[ymdh]/i.test(format()) && !/general/i.test(format()) ? 'Date' : format() === 'General' ? 'General' : 'Custom'),
      () => [...formats.map(([pattern, label]) => ({ label, active: format() === pattern, run: () => setFormat(pattern) })), '-', { label: 'Custom…', run: guard(async () => { const answer = await ask({ title: 'Custom number format', fields: [{ name: 'p', label: 'Format code', value: format() }] }); if (answer) setFormat(answer.p || 'General'); }) }]),
    menuButton(glyph('currency_dollar_euro'), 'Accounting format', () => [['"$"#,##0.00', '$ English'], ['#,##0.00 "zł"', 'zł Polish'], ['#,##0.00 [$€-x]', '€ Euro'], ['"£"#,##0.00', '£ Pound'], ['"¥"#,##0', '¥ Yen']].map(([pattern, label]) => ({ label, run: () => setFormat(pattern.replace('[$€-x]', '"€"')) })).concat(['-', { label: 'Percent', run: () => setFormat('0%') }, { label: 'Comma style', run: () => setFormat('#,##0.00') }])),
    button(glyph('decimal_arrow_left', { accent: blue, clip: [0, 11, 20, 9] }), 'Increase decimal', () => command('sheet.command.numfmt.add.decimal.command')), button(glyph('decimal_arrow_right', { accent: blue, clip: [0, 11, 20, 9] }), 'Decrease decimal', () => command('sheet.command.numfmt.subtract.decimal.command')), sep(),
    menuButton(glyph('table_lightning', { accent: red, clip: [10, 8, 10, 12] }), 'Conditional formatting', () => [{ heading: 'Highlight cells' }, { label: 'Greater than…', run: () => quickRule('greater') }, { label: 'Less than…', run: () => quickRule('less') }, { label: 'Equal to…', run: () => quickRule('equal') }, { label: 'Text that contains…', run: () => quickRule('text') }, { label: 'Duplicate values', run: () => quickRule('duplicate') }, '-',
      { label: 'New rule, data bars, colour scales…', run: () => conditional(1) }, { label: 'Manage rules…', run: () => conditional(2) }, { label: 'Clear rules from selection', run: () => command('sheet.command.clear-range-conditional-rule') }]),
    menuButton(glyph('table_edit', { accent: blue, clip: [9, 9, 11, 11] }), 'Format as table', () => tableStyles.map((entry) => ({ label: entry[0], icon: element('span', { class: 'xl-table-chip', style: `--dark:${entry[1]};--light:${entry[2]}` }), run: () => formatTable(entry) }))),
    menuButton(glyph('checkmark_starburst', { accent: green }), 'Cell styles', () => cellStyles.map((entry) => ({ label: entry[0], style: entry[1] ? `background:${entry[1]};color:${entry[2]};padding:2px 8px;border-radius:3px;${entry[3] ? 'font-weight:700' : ''}` : '', run: () => applyCellStyle(entry) }))), sep(),
    menuButton(glyph('table_add', { accent: green, clip: [10, 10, 10, 10] }), 'Insert cells', () => [
      { label: 'Insert rows above', icon: glyph('table_insert_row', { size: 16 }), run: () => sheet().insertRowsBefore(box().row, box().rows) }, { label: 'Insert rows below', icon: glyph('table_insert_row', { size: 16 }), run: () => sheet().insertRowsAfter(box().row + box().rows - 1, box().rows) },
      { label: 'Insert columns left', icon: glyph('table_insert_column', { size: 16 }), run: () => sheet().insertColumnsBefore(box().column, box().columns) }, { label: 'Insert columns right', icon: glyph('table_insert_column', { size: 16 }), run: () => sheet().insertColumnsAfter(box().column + box().columns - 1, box().columns) }, '-',
      { label: 'Shift cells right', run: () => active().insertCells(api.Enum.Dimension.COLUMNS) }, { label: 'Shift cells down', run: () => active().insertCells(api.Enum.Dimension.ROWS) }, '-', { label: 'Insert sheet', icon: glyph('add', { size: 16 }), run: addSheet }]),
    menuButton(glyph('table_dismiss', { accent: red, clip: [10, 10, 10, 10] }), 'Delete cells', () => [
      { label: 'Delete rows', icon: glyph('table_delete_row', { size: 16 }), run: () => sheet().deleteRows(box().row, box().rows) }, { label: 'Delete columns', icon: glyph('table_delete_column', { size: 16 }), run: () => sheet().deleteColumns(box().column, box().columns) }, '-',
      { label: 'Shift cells left', run: () => active().deleteCells(api.Enum.Dimension.COLUMNS) }, { label: 'Shift cells up', run: () => active().deleteCells(api.Enum.Dimension.ROWS) }, '-', { label: 'Delete sheet', run: () => deleteSheet(sheet()) }]),
    menuButton(glyph('table_settings', { accent: blue, clip: [9, 9, 11, 11] }), 'Format cells', () => [
      { label: 'Row height…', icon: glyph('table_resize_row', { size: 16 }), run: rowHeight }, { label: 'AutoFit row height', run: () => sheet().autoResizeRows(box().row, box().rows) }, { label: 'Column width…', icon: glyph('table_resize_column', { size: 16 }), run: columnWidth }, { label: 'AutoFit column width', run: () => sheet().autoResizeColumns(box().column, box().columns) }, '-',
      { label: 'Hide rows', run: () => sheet().hideRows(box().row, box().rows) }, { label: 'Hide columns', run: () => sheet().hideColumns(box().column, box().columns) }, { label: 'Unhide rows', run: () => sheet().showRows(box().row, box().rows) }, { label: 'Unhide columns', run: () => sheet().showColumns(box().column, box().columns) }, '-',
      { label: 'Rename sheet…', run: () => renameSheet(sheet()) }]), sep(),
    menuButton(glyph('autosum'), 'AutoSum', () => [...autoFunctions.map(([name, label]) => ({ label, run: () => insertFunction(name) })), '-', { label: 'More functions…', run: () => command('formula-ui.operation.more-functions') }]),
    menuButton(glyph('eraser', { accent: purple, clip: [0, 8, 20, 12] }), 'Clear', () => [{ label: 'Clear all', run: () => active().clear() }, { label: 'Clear formats', run: () => active().clearFormat() }, { label: 'Clear contents', hint: 'Del', run: () => active().clearContent() }]),
    menuButton(glyph('arrow_sort', { accent: blue, clip: [0, 0, 10, 20] }), 'Sort & filter', () => [{ label: 'Sort ascending', icon: glyph('text_sort_ascending', { size: 16 }), run: () => sortBy(true) }, { label: 'Sort descending', icon: glyph('text_sort_descending', { size: 16 }), run: () => sortBy(false) }, { label: 'Custom sort…', run: customSort }, '-', { label: 'Filter', icon: glyph('filter', { size: 16 }), active: Boolean(sheet().getFilter()), run: toggleFilter }, { label: 'Clear filter', icon: glyph('filter_dismiss', { size: 16 }), run: clearFilter }]),
    menuButton(glyph('search'), 'Find & select', findItems),
  ];

  // ----- Insert -----
  async function pivot() {
    const b = dataArea();
    const values = area(b).getRawValues();
    if (b.rows < 2 || b.columns < 2) { await inform('PivotTable', 'Select a table with a header row and at least two columns first.'); return; }
    const names = values[0].map((value, at) => [String(at), String(value ?? '') || 'Column ' + letters(b.column + at)]);
    const numeric = names.findIndex((_, at) => at > 0 && typeof values[1][at] === 'number');
    const answer = await ask({ title: 'PivotTable', text: 'A new sheet with live formulas that summarise the table.', fields: [{ name: 'row', label: 'Rows', type: 'select', options: names }, { name: 'column', label: 'Columns', type: 'select', options: [['', '(none)'], ...names] },
      { name: 'value', label: 'Values', type: 'select', options: names, value: String(Math.max(0, numeric)) }, { name: 'kind', label: 'Summarise by', type: 'select', options: [['SUM', 'Sum'], ['COUNT', 'Count'], ['AVERAGE', 'Average']] }], ok: 'Create' });
    if (!answer) return;
    const source = `'${sheet().getSheetName().replace(/'/g, "''")}'!`;
    const reference = (at) => `${source}$${letters(b.column + Number(at))}$${b.row + 2}:$${letters(b.column + Number(at))}$${b.row + b.rows}`;
    const unique = (at) => [...new Set(values.slice(1).map((row) => row[Number(at)]).filter((value) => value !== null && value !== undefined && value !== ''))].sort((x, y) => (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))));
    const rows = unique(answer.row);
    const columns = answer.column === '' ? [] : unique(answer.column);
    const formula = (...criteria) => {
      const pairs = criteria.map(([at, cell]) => `${reference(at)},${cell}`).join(',');
      if (answer.kind === 'COUNT') return `=COUNTIFS(${pairs})`;
      return answer.kind === 'SUM' ? `=SUMIFS(${reference(answer.value)},${pairs})` : `=IFERROR(AVERAGEIFS(${reference(answer.value)},${pairs}),"")`;
    };
    const taken = new Set(workbook.getSheets().map((entry) => entry.getSheetName()));
    let name = 'Pivot'; for (let n = 2; taken.has(name); n += 1) name = 'Pivot ' + n;
    const target = workbook.insertSheet(name);
    target.getRange('A1').setValue(`${{ SUM: 'Sum', COUNT: 'Count', AVERAGE: 'Average' }[answer.kind]} of ${names[Number(answer.value)][1]}`);
    const heads = columns.length ? columns : ['Total'];
    target.getRange(2, 0, 1, heads.length + 1 + (columns.length ? 1 : 0)).setValues([[names[Number(answer.row)][1], ...heads, ...(columns.length ? ['Grand total'] : [])]]);
    const grid = rows.map((label, at) => {
      const line = at + 4;
      const cells = columns.length ? columns.map((_, c) => ({ f: formula([answer.row, '$A' + line], [answer.column, letters(c + 1) + '$3']) })) : [{ f: formula([answer.row, '$A' + line]) }];
      return [{ v: label }, ...cells, ...(columns.length ? [{ f: formula([answer.row, '$A' + line]) }] : [])];
    });
    const width = grid[0].length;
    target.getRange(3, 0, grid.length, width).setValues(grid);
    const last = grid.length + 3;
    const total = (c) => (answer.kind === 'AVERAGE' ? `=AVERAGE(${reference(answer.value)})` : `=SUM(${letters(c)}4:${letters(c)}${last})`);
    target.getRange(last, 0, 1, width).setValues([[{ v: 'Grand total' }, ...Array.from({ length: width - 1 }, (_, c) => (answer.kind === 'AVERAGE' && c < width - 2 ? { v: '' } : { f: total(c + 1) }))]]);
    for (const line of [2, last]) { const range = target.getRange(line, 0, 1, width); range.setFontWeight('bold'); range.setBackgroundColor('#D9E2F3'); range.setFontColor('#000000'); }
    target.setColumnWidths(0, width, 110);
  }
  const pictures = () => {
    const input = element('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/bmp', onchange: () => {
      if (!input.files[0]) return;
      const reader = new FileReader();
      reader.onload = guard(async () => { const image = await sheet().newOverGridImage().setSource(reader.result, api.Enum.ImageSourceType.BASE64).setColumn(box().column).setRow(box().row).buildAsync(); sheet().insertImages([image]); });
      reader.readAsDataURL(input.files[0]);
    } });
    input.click();
  };
  async function dropList() {
    const answer = await ask({ title: 'Drop-down list', fields: [{ name: 'v', label: 'Options, separated by commas', placeholder: 'Yes, No, Maybe' }] });
    const options = (answer?.v ?? '').split(',').map((part) => part.trim()).filter(Boolean);
    if (options.length) active().setDataValidation(api.newDataValidation().requireValueInList(options, false, true).build());
  }
  const insertTab = () => [
    button(glyph('pivot', { accent: green, clip: [0, 0, 8, 20] }), 'PivotTable', pivot, { label: 'PivotTable' }),
    button(glyph('table', { accent: blue, clip: [0, 0, 20, 7] }), 'Table', () => formatTable(tableStyles[0]), { label: 'Table' }), sep(),
    button(glyph('image', { accent: green, clip: [0, 10, 20, 10] }), 'Pictures', pictures, { label: 'Pictures' }),
    menuButton(glyph('shapes', { accent: blue, clip: [8, 8, 12, 12] }), 'Shapes', () => [{ node: shapeGrid((shape) => setTool({ kind: 'shape', shape })) }], { label: 'Shapes' }), button(glyph('text_t'), 'Text box', () => { const b = box(); const sum = (count, size) => { let total = 0; for (let at = 0; at < count; at += 1) total += size(at); return total; }; const data = { ...newShape('rect'), fill: '#FFFFFF', line: { color: '#7F7F7F', width: 0.75 }, color: '#000000', align: 'left' }; const id = addShape(data, { x: sum(b.column, (at) => sheet().getColumnWidth(at)) + 46, y: sum(b.row, (at) => sheet().getRowHeight(at)) + 20, w: 190, h: 60 }); return shapeText(id, data); }, { label: 'Text Box' }), sep(),
    ...[['column', 'data_bar_vertical', 'Column chart'], ['line', 'data_line', 'Line chart'], ['pie', 'data_pie', 'Pie chart'], ['bar', 'data_bar_horizontal', 'Bar chart'], ['area', 'data_area', 'Area chart'], ['scatter', 'data_scatter', 'Scatter chart']].map(([type, icon, label]) => button(glyph(icon, { accent: blue }), label, () => insertChart(type))),
    menuButton(glyph('more_horizontal'), 'More charts', () => chartTypes.map(([type, label]) => ({ label, run: () => insertChart(type) }))), sep(),
    button(glyph('checkbox_checked', { accent: green, clip: [5, 5, 10, 10] }), 'Checkbox', () => active().setDataValidation(api.newDataValidation().requireCheckbox().build()), { label: 'Checkbox' }),
    button(glyph('task_list_square_ltr', { accent: blue, clip: [0, 0, 9, 20] }), 'Drop-down list', dropList, { label: 'Drop-down' }), sep(),
    button(glyph('link', { accent: blue }), 'Link', () => command('sheet.operation.insert-hyper-link'), { label: 'Link' }),
    button(glyph('note_add', { accent: green, clip: [10, 10, 10, 10] }), 'New note', () => command('sheet.operation.add-note-popup'), { label: 'New Note' }), sep(),
    button(glyph('calendar_clock', { accent: blue, clip: [10, 10, 10, 10] }), 'Today’s date', () => { const now = new Date(); sheet().getRange(box().row, box().column).setValue(Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(1899, 11, 30)) / 86400000)); sheet().getRange(box().row, box().column).setNumberFormat('yyyy-mm-dd'); }, { label: 'Date' }),
  ];

  // ----- Share -----
  const share = () => void window.relayOffice?.save({ saveAs: true });
  const usedText = (separator) => {
    const cell = (value) => { const text = String(value ?? ''); return separator === ',' && /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text; };
    return sheet().getDataRange().getDisplayValues().map((row) => row.map(cell).join(separator)).join('\r\n');
  };
  const exportCsv = async () => { const bytes = new TextEncoder().encode('﻿' + usedText(',')); await window.relayOfficeFiles.save({ path: null, title: container.dataset.title || 'Sheet', extension: 'csv', data: bytes.toBase64(), saveAs: true }); };
  const shareTab = () => [button(glyph('share', { accent: green }), 'Save a copy to share', share, { label: 'Share a Copy' }), button(glyph('copy'), 'Copy the whole sheet', () => navigator.clipboard.writeText(usedText('\t')), { label: 'Copy Sheet' }), button(glyph('document_arrow_down', { accent: blue, clip: [10, 10, 10, 10] }), 'Export as CSV', exportCsv, { label: 'Export as CSV' })];

  // ----- Page Layout: kept with the sheet and written to the .xlsx -----
  const custom = () => sheet().getSheet().getConfig().custom ?? {};
  const page = () => ({ ...(custom().relayPage ?? {}) });
  const setPage = (patch) => sheet().setCustomMetadata({ ...custom(), relayPage: { ...page(), ...patch } });
  const paper = [[9, 'A4'], [8, 'A3'], [11, 'A5'], [1, 'Letter'], [5, 'Legal']];
  const margins = { Normal: { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 }, Wide: { left: 1, right: 1, top: 1, bottom: 1, header: 0.5, footer: 0.5 }, Narrow: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 } };
  const pageTab = () => [
    menuButton(glyph('document_margins', { accent: blue, clip: [5, 4, 10, 12] }), 'Margins', () => Object.keys(margins).map((name) => ({ label: name, active: (page().margins ?? 'Normal') === name, run: () => setPage({ margins: name }) })), { label: 'Margins' }),
    menuButton(glyph('orientation', { accent: blue, clip: [0, 0, 9, 9] }), 'Orientation', () => [['portrait', 'Portrait'], ['landscape', 'Landscape']].map(([value, label]) => ({ label, active: (page().orientation ?? 'portrait') === value, run: () => setPage({ orientation: value }) })), { label: 'Orientation' }),
    menuButton(glyph('document_one_page'), 'Size', () => paper.map(([value, label]) => ({ label, active: (page().paperSize ?? 9) === value, run: () => setPage({ paperSize: value }) })), { label: 'Size' }),
    menuButton(glyph('table_simple', { accent: blue, clip: [0, 0, 10, 10] }), 'Print area', () => [{ label: 'Set print area', run: () => setPage({ printArea: active().getA1Notation() }) }, { label: 'Clear print area', disabled: !page().printArea, run: () => setPage({ printArea: null }) }], { label: 'Print Area' }), sep(),
    check('Fit to one page wide', () => page().fitWidth, (value) => { setPage({ fitWidth: value }); refresh(); }), check('Print gridlines', () => page().gridlines, (value) => { setPage({ gridlines: value }); refresh(); }),
  ];

  // ----- Formulas -----
  const book = (accent) => glyph('math_format_professional', { accent });
  const formulaIcons = { Financial: ['money', green], Logical: ['branch_fork_hint', purple], Text: ['text_t', blue], 'Date & time': ['calendar_clock', orange], 'Lookup & reference': ['search_square', blue], 'Maths & trig': ['calculator', green], Statistical: ['data_bar_vertical', red] };
  const formulasTab = () => [
    button(glyph('math_formula'), 'Insert function', () => command('formula-ui.operation.more-functions'), { label: 'Insert Function' }),
    menuButton(glyph('autosum'), 'AutoSum functions', () => autoFunctions.map(([name, label]) => ({ label, run: () => insertFunction(name) }))),
    ...Object.entries(functions).map(([group, list]) => menuButton(formulaIcons[group] ? glyph(formulaIcons[group][0], { accent: formulaIcons[group][1] }) : book(blue), group + ' functions', () => list.map((name) => ({ label: name, run: () => insertFunction(name) })))), sep(),
    button(glyph('tag', { accent: blue }), 'Name manager', () => command('sidebar.operation.defined-name', { value: 'open' }), { label: 'Name Manager' }), sep(),
    button(glyph('calculator', { accent: blue, clip: [10, 10, 10, 10] }), 'Calculate workbook', () => api.getFormula().executeCalculation(), { label: 'Calculate Workbook' }),
  ];

  // ----- Data -----
  async function splitText() { const answer = await ask({ title: 'Split text to columns', fields: [{ name: 'd', label: 'Separator', type: 'select', options: [[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], [' ', 'Space'], ['|', 'Vertical bar']] }], ok: 'Split' }); if (answer) active().splitTextToColumns(true, undefined, answer.d); }
  async function removeDuplicates() {
    const b = dataArea();
    const values = area(b).getRawValues();
    const header = hasHeader(values);
    const seen = new Set();
    const doomed = [];
    values.forEach((row, at) => { if (header && at === 0) return; const key = JSON.stringify(row); if (seen.has(key)) doomed.push(at); else seen.add(key); });
    for (const at of doomed.toReversed()) sheet().getRange(b.row + at, b.column, 1, b.columns).deleteCells(api.Enum.Dimension.ROWS);
    await inform('Remove duplicates', doomed.length ? `${doomed.length} duplicate row${doomed.length === 1 ? '' : 's'} removed, ${seen.size} left.` : 'There are no duplicate rows.');
  }
  const dataTab = () => [
    button(glyph('arrow_sync', { accent: green }), 'Refresh all', () => api.getFormula().executeCalculation(), { label: 'Refresh All' }), sep(),
    button(glyph('text_sort_ascending', { accent: blue, clip: [0, 0, 10, 20] }), 'Sort ascending', () => sortBy(true), { label: 'Sort Ascending' }), button(glyph('text_sort_descending', { accent: blue, clip: [0, 0, 10, 20] }), 'Sort descending', () => sortBy(false), { label: 'Sort Descending' }), button(glyph('arrow_sort'), 'Custom sort', customSort, { label: 'Custom Sort' }), sep(),
    button(glyph('filter'), 'Filter', toggleFilter, { label: 'Filter', pressed: () => Boolean(sheet().getFilter()) }), button(glyph('filter_dismiss', { accent: red, clip: [10, 10, 10, 10] }), 'Clear filter', clearFilter, { label: 'Clear' }), sep(),
    button(glyph('checkbox_checked', { accent: green, clip: [5, 5, 10, 10] }), 'Data validation', () => command('data-validation.operation.open-validation-panel'), { label: 'Data Validation' }),
    button(glyph('text_column_two', { accent: blue, clip: [10, 0, 10, 20] }), 'Split text to columns', splitText, { label: 'Split Text to Columns' }), button(glyph('delete_lines', { accent: red, clip: [10, 10, 10, 10] }), 'Remove duplicates', removeDuplicates, { label: 'Remove Duplicates' }),
  ];

  // ----- Review -----
  async function statistics() {
    const lines = workbook.getSheets().map((entry) => { let cells = 0; let formulasCount = 0; const range = entry.getDataRange(); range.getRawValues().flat().forEach((value) => { if (value !== null && value !== undefined && value !== '') cells += 1; }); range.getFormulas().flat().forEach((value) => { if (value) formulasCount += 1; }); return `${entry.getSheetName()}: ${cells} cells with data, ${formulasCount} formulas`; });
    await inform('Workbook statistics', `Sheets: ${lines.length}\n` + lines.join('\n'));
  }
  let viewing = false;
  const setViewing = async (value) => { viewing = value; const permission = workbook.getWorkbookPermission(); await permission.setMode(value ? 'viewer' : 'owner'); refresh(); };
  const reviewTab = () => [
    button(glyph('comment_add', { accent: green, clip: [10, 10, 10, 10] }), 'New comment', newComment, { label: 'New Comment' }), button(glyph('comment'), 'Show comments', commentPanel, { label: 'Show Comments' }), sep(),
    button(glyph('note_add', { accent: green, clip: [10, 10, 10, 10] }), 'Note', () => command('sheet.operation.add-note-popup'), { label: 'Note' }), sep(),
    button(glyph('clipboard_data_bar', { accent: blue, clip: [4, 8, 12, 8] }), 'Workbook statistics', statistics, { label: 'Workbook Statistics' }), sep(),
    button(glyph('lock_closed', { accent: orange, clip: [0, 8, 20, 12] }), 'Protect workbook (view only)', () => setViewing(!viewing), { label: 'Protect', pressed: () => viewing }),
  ];

  // ----- View -----
  const setZoom = (value) => { sheet().zoom(Math.max(0.1, Math.min(4, value))); refresh(); };
  let formulaBarShown = true;
  const freezeItems = () => [
    { label: 'Freeze panes', icon: glyph('table_freeze_column_and_row', { size: 16 }), run: () => { const b = box(); sheet().setFreeze({ xSplit: b.column, ySplit: b.row, startRow: b.row, startColumn: b.column }); } },
    { label: 'Freeze top row', icon: glyph('table_freeze_row', { size: 16 }), run: () => sheet().setFrozenRows(1) }, { label: 'Freeze first column', icon: glyph('table_freeze_column', { size: 16 }), run: () => sheet().setFrozenColumns(1) }, '-', { label: 'Unfreeze panes', run: () => sheet().cancelFreeze() }];
  const viewTab = () => [
    menuButton(glyph('table_freeze_column_and_row', { accent: blue, clip: [0, 0, 8, 20] }), 'Freeze panes', freezeItems, { label: 'Freeze Panes' }), sep(),
    check('Gridlines', () => !sheet().hasHiddenGridLines(), (value) => { sheet().setHiddenGridlines(!value); refresh(); }),
    check('Formula Bar', () => formulaBarShown, (value) => { formulaBarShown = value; container.toggleAttribute('data-no-formula', !value); refresh(); }), sep(),
    menuButton(glyph('zoom_in'), 'Zoom', () => [50, 75, 90, 100, 125, 150, 200].map((value) => ({ label: value + '%', active: Math.round(sheet().getZoom() * 100) === value, run: () => setZoom(value / 100) })), { label: 'Zoom' }), button(glyph('search', { accent: blue }), 'Zoom to 100%', () => setZoom(1), { label: '100%' }),
  ];
  const helpTab = () => [button(glyph('keyboard'), 'Keyboard shortcuts', () => command('base-ui.operation.toggle-shortcut-panel'), { label: 'Keyboard Shortcuts' }), button(glyph('math_formula'), 'Browse functions', () => command('formula-ui.operation.more-functions'), { label: 'Functions' })];

  // ----- sheets -----
  function addSheet() { const taken = new Set(workbook.getSheets().map((entry) => entry.getSheetName())); let n = 1; while (taken.has('Sheet' + n)) n += 1; workbook.insertSheet('Sheet' + n); }
  async function renameSheet(target) { const answer = await ask({ title: 'Rename sheet', fields: [{ name: 'v', label: 'Name', value: target.getSheetName() }] }); const name = answer?.v.trim().replace(/[\\/?*[\]:]/g, '').slice(0, 31); if (name) target.setName(name); }
  async function deleteSheet(target) { if (workbook.getSheets().filter((entry) => !entry.isSheetHidden()).length < 2) { await inform('Delete sheet', 'A workbook needs at least one visible sheet.'); return; } if (await ask({ title: 'Delete sheet', text: `Delete "${target.getSheetName()}" and everything on it?`, ok: 'Delete' })) workbook.deleteSheet(target); }

  // ----- title row, tabs -----
  const titleInput = element('input', { class: 'xl-title', value: title ?? 'Book', 'aria-label': 'Workbook name', spellcheck: 'false', onchange: () => window.relayOffice?.rename?.(docId, titleInput.value) });
  listen(titleInput, 'keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') titleInput.blur(); });
  const state = element('span', { class: 'xl-state' });
  const showState = (text, dirty) => { state.replaceChildren(glyph(dirty ? 'cloud_arrow_up' : 'cloud_checkmark', { accent: dirty ? orange : green, clip: [9, 9, 11, 11] })); state.title = text; };
  showState('Not saved to a file yet', false);
  listen(document, 'relay:office-status', (event) => { if (event.detail?.id !== docId) return; container.dataset.title = event.detail.title; if (document.activeElement !== titleInput) titleInput.value = event.detail.title; showState(event.detail.status, event.detail.dirty); });
  const results = element('div', { class: 'of-menu xl-results', hidden: true });
  const search = element('input', { class: 'xl-search', placeholder: 'Search for tools, help, and more (Alt + Q)', 'aria-label': 'Search for tools', oninput: () => {
    const query = search.value.trim().toLowerCase();
    const found = query ? commands.filter((entry) => entry.name.toLowerCase().includes(query)).slice(0, 9) : [];
    results.replaceChildren(...found.map((entry) => element('button', { type: 'button', class: 'of-menu-item', onmousedown: press, onclick: () => { results.hidden = true; search.value = ''; search.blur(); entry.run(); } }, element('span', { class: 'of-menu-label' }, entry.name))));
    results.hidden = !found.length;
  }, onblur: () => { results.hidden = true; } });
  listen(search, 'keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') results.querySelector('button')?.click(); if (event.key === 'Escape') { search.value = ''; search.blur(); } });
  listen(document, 'keydown', (event) => { if (event.altKey && event.key.toLowerCase() === 'q' && container.offsetParent) { event.preventDefault(); search.focus(); } });
  const appIcon = element('span', { class: 'xl-app' }, glyph('table', { size: 18 }));
  const titleRow = element('div', { class: 'xl-titlerow' }, element('div', { class: 'xl-title-left' }, appIcon, titleInput, state),
    element('div', { class: 'xl-search-box' }, glyph('search', { size: 16 }), search, results),
    element('div', { class: 'xl-title-right' }, element('button', { type: 'button', class: 'xl-button', title: 'Save (Ctrl+S)', onclick: () => void window.relayOffice?.save() }, glyph('save'))));

  const builders = { Home: home, Insert: insertTab, Draw: drawTab, Share: shareTab, 'Page Layout': pageTab, Formulas: formulasTab, Data: dataTab, Review: reviewTab, View: viewTab, Help: helpTab };
  const panels = {};
  for (const [name, build] of Object.entries(builders)) { panels[name] = element('div', { class: 'xl-panel', hidden: true }, ...build()); ribbon.append(panels[name]); }
  const hide = element('button', { type: 'button', class: 'xl-button xl-hide', title: 'Hide the ribbon', onmousedown: press, onclick: () => showTab(null) }, glyph('chevron_down', { size: 14 }));
  ribbon.append(hide);
  const tabs = element('div', { class: 'xl-tabs', role: 'tablist' });
  let current = null;
  const tabNodes = {};
  function showTab(name) {
    current = name;
    ribbon.hidden = !name;
    for (const [other, node] of Object.entries(panels)) node.hidden = other !== name;
    for (const [other, node] of Object.entries(tabNodes)) node.setAttribute('aria-selected', String(other === name));
    if (name !== 'Draw' && ['ink', 'erase'].includes(tool?.kind)) setTool(null);
    if (name) refresh();
  }
  const fileButton = element('button', { type: 'button', class: 'xl-tab', 'aria-haspopup': 'menu', onclick: () => openMenu(fileButton, [
    { label: 'New workbook', icon: glyph('document_add', { size: 16 }), run: () => window.relayTabs?.openOffice('sheet') }, { label: 'Open…', icon: glyph('folder_open', { size: 16 }), run: () => void window.relayTabs?.openOfficeFile('sheet') }, '-',
    { label: 'Save', icon: glyph('save', { size: 16 }), hint: 'Ctrl+S', run: () => void window.relayOffice?.save() }, { label: 'Save as…', icon: glyph('document_copy', { size: 16 }), run: share }, { label: 'Export as CSV…', icon: glyph('document_arrow_down', { size: 16 }), run: guard(exportCsv) }]) }, 'File');
  tabs.append(fileButton);
  for (const name of Object.keys(builders)) { tabNodes[name] = element('button', { type: 'button', role: 'tab', class: 'xl-tab', 'aria-selected': 'false', onmousedown: press, onclick: () => showTab(current === name ? null : name) }, name); tabs.append(tabNodes[name]); }
  const modeText = element('span', {}, 'Editing');
  const modeIcon = element('span', { class: 'xl-mode-icon' }, glyph('edit', { size: 16 }));
  const mode = element('button', { type: 'button', class: 'xl-outline', 'aria-haspopup': 'menu', title: 'Mode', onclick: () => openMenu(mode, [{ label: 'Editing', icon: glyph('edit', { size: 16 }), active: !viewing, run: guard(() => setViewing(false)) }, { label: 'Viewing', icon: glyph('eye', { size: 16 }), active: viewing, run: guard(() => setViewing(true)) }]) }, modeIcon, modeText, glyph('chevron_down', { size: 12 }));
  refreshers.push(() => { modeText.textContent = viewing ? 'Viewing' : 'Editing'; modeIcon.replaceChildren(glyph(viewing ? 'eye' : 'edit', { size: 16 })); });
  const shareButton = element('button', { type: 'button', class: 'xl-share', 'aria-haspopup': 'menu', onclick: () => openMenu(shareButton, [{ label: 'Save a copy…', icon: glyph('document_copy', { size: 16 }), run: share }, { label: 'Export as CSV…', icon: glyph('document_arrow_down', { size: 16 }), run: guard(exportCsv) }, { label: 'Copy the whole sheet', icon: glyph('copy', { size: 16 }), run: guard(() => navigator.clipboard.writeText(usedText('\t'))) }]) }, glyph('share', { size: 16 }), element('span', {}, 'Share'), glyph('chevron_down', { size: 12 }));
  const commentsButton = element('button', { type: 'button', class: 'xl-outline', title: 'Comments', onclick: guard(commentPanel) }, glyph('comment', { size: 16 }), element('span', {}, 'Comments'));
  const extras = element('span', { class: 'xl-extras' });
  tabs.append(element('span', { class: 'xl-grow' }), element('span', { class: 'xl-right' }, extras, commentsButton, mode, shareButton));
  top.append(titleRow, tabs);

  // ----- sheet tabs and status bar -----
  const strip = element('div', { class: 'xl-strip', role: 'tablist' });
  const step = (direction) => { const visible = workbook.getSheets().filter((entry) => !entry.isSheetHidden()); const at = visible.findIndex((entry) => entry.getSheetId() === sheet().getSheetId()); const next = visible[at + direction]; if (next) workbook.setActiveSheet(next); };
  const all = element('button', { type: 'button', class: 'xl-button', title: 'All sheets', onclick: () => openMenu(all, workbook.getSheets().map((entry) => ({ label: entry.getSheetName() + (entry.isSheetHidden() ? ' (hidden)' : ''), active: entry.getSheetId() === sheet().getSheetId(), run: () => { if (entry.isSheetHidden()) entry.showSheet(); workbook.setActiveSheet(entry); } }))) }, glyph('line_horizontal_3', { size: 16 }));
  const previous = element('button', { type: 'button', class: 'xl-button', title: 'Previous sheet', onclick: () => step(-1) }, glyph('chevron_left', { size: 14 }));
  const next = element('button', { type: 'button', class: 'xl-button', title: 'Next sheet', onclick: () => step(1) }, glyph('chevron_right', { size: 14 }));
  const sheetBar = element('div', { class: 'xl-sheets' }, previous, next, all, strip, element('button', { type: 'button', class: 'xl-button', title: 'New sheet', onclick: guard(addSheet) }, glyph('add', { size: 16 })));
  let drawn = '';
  function drawSheets() {
    const list = workbook.getSheets();
    const id = sheet().getSheetId();
    const signature = JSON.stringify([id, ...list.map((entry) => [entry.getSheetId(), entry.getSheetName(), entry.isSheetHidden(), entry.getTabColor()])]);
    if (signature === drawn) return;
    drawn = signature;
    strip.replaceChildren(...list.filter((entry) => !entry.isSheetHidden()).map((entry) => {
      const color = entry.getTabColor();
      return element('button', { type: 'button', role: 'tab', class: 'xl-sheet', 'aria-selected': String(entry.getSheetId() === id), style: color ? `--tab:${color}` : undefined, onclick: () => workbook.setActiveSheet(entry), ondblclick: guard(() => renameSheet(entry)),
        oncontextmenu: (event) => { event.preventDefault(); openMenu(strip, [
          { label: 'Insert', run: guard(addSheet) }, { label: 'Delete', run: guard(() => deleteSheet(entry)) }, { label: 'Rename', run: guard(() => renameSheet(entry)) }, { label: 'Duplicate', run: guard(() => workbook.duplicateSheet(entry)) }, '-',
          { label: 'Move left', run: guard(() => workbook.moveSheet(entry, Math.max(0, entry.getIndex() - 1))) }, { label: 'Move right', run: guard(() => workbook.moveSheet(entry, entry.getIndex() + 1)) }, '-',
          { label: 'Hide', run: guard(() => entry.hideSheet()) }, { heading: 'Tab colour' }, { node: colorPanel({ none: 'No colour', apply: (value) => entry.setTabColor(value ?? '') }) }], { point: { x: event.clientX, y: event.clientY } }); } }, entry.getSheetName());
    }));
  }
  const numbers = element('span', { class: 'xl-numbers' });
  const zoomText = element('button', { type: 'button', class: 'xl-zoom', title: 'Zoom', onclick: () => openMenu(zoomText, [50, 75, 100, 125, 150, 200].map((value) => ({ label: value + '%', run: () => setZoom(value / 100) }))) });
  const status = element('div', { class: 'xl-status' }, element('button', { type: 'button', class: 'xl-link', onclick: guard(statistics) }, 'Workbook Statistics'), element('span', { class: 'xl-grow' }), numbers,
    element('button', { type: 'button', class: 'xl-button', title: 'Zoom out', onclick: () => setZoom(Math.round((sheet().getZoom() - 0.1) * 10) / 10) }, '−'), zoomText, element('button', { type: 'button', class: 'xl-button', title: 'Zoom in', onclick: () => setZoom(Math.round((sheet().getZoom() + 0.1) * 10) / 10) }, '+'));
  foot.append(sheetBar, status);
  function drawStatus() {
    zoomText.textContent = Math.round((sheet().getZoom() || 1) * 100) + '%';
    const b = box();
    let text = '';
    if (b.rows * b.columns > 1) {
      const used = sheet().getDataRange().getRange();
      const rows = Math.min(b.rows, used.endRow - b.row + 1);
      const columns = Math.min(b.columns, used.endColumn - b.column + 1);
      if (rows > 0 && columns > 0 && rows * columns <= 200000) {
        const filled = sheet().getRange(b.row, b.column, rows, columns).getRawValues().flat().filter((value) => value !== null && value !== undefined && value !== '');
        const found = filled.filter((value) => typeof value === 'number');
        const round = (value) => Number(value.toFixed(2)).toLocaleString('en');
        const sum = found.reduce((total, value) => total + value, 0);
        text = [found.length ? 'Average: ' + round(sum / found.length) : '', filled.length ? 'Count: ' + filled.length : '', found.length ? 'Sum: ' + round(sum) : ''].filter(Boolean).join('     ');
      }
    }
    numbers.textContent = text;
  }

  let queued = false;
  let disposed = false;
  function refresh() {
    if (queued || disposed) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (disposed) return;
      for (const work of [drawSheets, drawStatus, ...refreshers]) { try { work(); } catch { /* the sheet is being switched */ } }
    });
  }
  const changeListeners = new Set();
  const hooks = [
    api.addEvent(api.Event.CommandExecuted, (event) => {
      refresh();
      if (event.type === 2) redrawCharts();
      // type 2 is a mutation: the document itself changed (a move of the selection or a scroll is an operation)
      if (event.type === 2 && /^(?:sheet|sheets|data-validation|formula|thread-comment|table|note|drawing|float)\b/.test(String(event.id)) && !/formula\.mutation|calculation|set-worksheet-active/.test(String(event.id))) for (const listener of changeListeners) listener();
    }),
    api.addEvent(api.Event.SelectionChanged, refresh), api.addEvent(api.Event.ActiveSheetChanged, refresh),
  ];
  showTab(null);
  refresh();

  // ----- full object helpers (charts, shapes, images) for UI & AI -----
  const cellBox = (targetSheet, areaBox) => {
    const sum = (from, count, measure) => { let total = 0; for (let i = from; i < from + count; i += 1) total += measure(i); return total; };
    const colW = (i) => targetSheet.getColumnWidth(i);
    const rowH = (i) => targetSheet.getRowHeight(i);
    return {
      left: 46 + sum(0, areaBox.column, colW),
      top: 20 + sum(0, areaBox.row, rowH),
      width: sum(areaBox.column, areaBox.columns, colW),
      height: sum(areaBox.row, areaBox.rows, rowH),
    };
  };
  const cellAtPixel = (targetSheet, left = 46, top = 20) => {
    let x = Math.max(0, left - 46), col = 0;
    while (col < targetSheet.getMaxColumns() - 1) { const w = targetSheet.getColumnWidth(col) || 73; if (x < w) break; x -= w; col += 1; }
    let y = Math.max(0, top - 20), row = 0;
    while (row < targetSheet.getMaxRows() - 1) { const h = targetSheet.getRowHeight(row) || 24; if (y < h) break; y -= h; row += 1; }
    return letters(col) + (row + 1);
  };
  function listObjects(targetSheet = sheet()) {
    const unitId = workbook.getId();
    const subUnitId = targetSheet.getSheetId();
    const floats = targetSheet.getAllFloatDoms?.() ?? [];
    const chartsList = [];
    const shapesList = [];
    for (const entry of floats) {
      const pos = entry.position ?? {};
      const boxInfo = {
        cell: cellAtPixel(targetSheet, pos.left, pos.top),
        left: Math.round(pos.left ?? 0),
        top: Math.round(pos.top ?? 0),
        width: Math.round(pos.width ?? 0),
        height: Math.round(pos.height ?? 0),
      };
      if (entry.componentKey === 'RelayChart') {
        chartsList.push({ id: entry.id, type: entry.data?.type, title: entry.data?.title || '', cats: entry.data?.cats || undefined, series: entry.data?.series, ...boxInfo });
      } else if (entry.componentKey === 'RelayShape') {
        shapesList.push({ id: entry.id, shape: entry.data?.points ? 'ink' : entry.data?.shape, text: entry.data?.text || undefined, fill: entry.data?.fill || undefined, line: entry.data?.line || undefined, ...boxInfo });
      }
    }
    const imagesList = [];
    try {
      if (drawingServices) {
        const svc = univer.__getInjector().get(drawingServices.ISheetDrawingService);
        const map = svc.getDrawingData(unitId, subUnitId) ?? {};
        for (const d of Object.values(map)) {
          if (d.drawingType !== drawingServices.DrawingTypeEnum.DRAWING_IMAGE) continue;
          const t = d.transform ?? {};
          const from = d.sheetTransform?.from ?? d.axisAlignSheetTransform?.from;
          const cell = from ? letters(from.column ?? 0) + ((from.row ?? 0) + 1) : cellAtPixel(targetSheet, t.left, t.top);
          imagesList.push({
            id: d.drawingId,
            cell,
            left: Math.round(t.left ?? 0),
            top: Math.round(t.top ?? 0),
            width: Math.round(t.width ?? 0),
            height: Math.round(t.height ?? 0),
            ...(t.angle && { rotation: Math.round(t.angle) }),
            ...(d.title && { title: d.title }),
            ...(d.description && { description: d.description }),
            ...(d.opacity !== undefined && d.opacity !== 1 && { opacity: d.opacity }),
          });
        }
      }
    } catch { /* optional */ }
    return { charts: chartsList, shapes: shapesList, images: imagesList };
  }
  function updateFloatObject(id, { data, left, top, width, height, angle }, targetSheet = sheet()) {
    const current = targetSheet.getFloatDomById?.(id);
    if (!current) throw new Error('There is no chart or shape with id ' + id + '.');
    const pos = current.position ?? {};
    const hasPos = [left, top, width, height, angle].some((v) => Number.isFinite(v));
    const position = hasPos ? {
      left: Number.isFinite(left) ? left : pos.left,
      top: Number.isFinite(top) ? top : pos.top,
      width: Number.isFinite(width) ? Math.max(20, width) : pos.width,
      height: Number.isFinite(height) ? Math.max(20, height) : pos.height,
      ...(Number.isFinite(angle) && { angle }),
    } : undefined;
    targetSheet.updateFloatDom(id, { ...(data && { data }), ...(position && { position }) });
    redrawCharts();
    refresh();
    return targetSheet.getFloatDomById?.(id);
  }
  function arrangeDrawing(id, order, targetSheet = sheet()) {
    if (!drawingServices) throw new Error('Drawing arrangement is unavailable.');
    const injector = univer.__getInjector();
    const cmd = injector.get(drawingServices.ICommandService);
    const kind = {
      front: drawingServices.ArrangeTypeEnum.front,
      bring_to_front: drawingServices.ArrangeTypeEnum.front,
      forward: drawingServices.ArrangeTypeEnum.forward,
      bring_forward: drawingServices.ArrangeTypeEnum.forward,
      back: drawingServices.ArrangeTypeEnum.back,
      send_to_back: drawingServices.ArrangeTypeEnum.back,
      backward: drawingServices.ArrangeTypeEnum.backward,
      send_backward: drawingServices.ArrangeTypeEnum.backward,
    }[order];
    if (!kind) throw new Error('order must be bring_to_front, bring_forward, send_to_back or send_backward.');
    return cmd.syncExecuteCommand(drawingServices.SetDrawingArrangeCommand.id, {
      unitId: workbook.getId(),
      subUnitId: targetSheet.getSheetId(),
      drawingIds: [id],
      arrangeType: kind,
    });
  }
  async function insertImageOnSheet({ src, row = 0, column = 0, width, height, title, description, inCell = false }, targetSheet = sheet()) {
    if (!src) throw new Error('An image source is required.');
    if (inCell) {
      let arg = src;
      const match = /^data:([^;]+);base64,(.+)$/i.exec(String(src));
      if (match) {
        const bin = atob(match[2]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        arg = new File([bytes], (title || 'image') + '.' + (match[1].includes('jpeg') ? 'jpg' : 'png'), { type: match[1] });
      }
      const ok = await targetSheet.getRange(row, column).insertCellImageAsync(arg);
      if (!ok) throw new Error('Could not insert the image into the cell.');
      return { in_cell: letters(column) + (row + 1) };
    }
    const sourceType = String(src).startsWith('data:') ? api.Enum.ImageSourceType.BASE64 : api.Enum.ImageSourceType.URL;
    const builder = targetSheet.newOverGridImage().setSource(src, sourceType).setColumn(column).setRow(row);
    if (Number.isFinite(width) && width > 0) builder.setWidth(width);
    if (Number.isFinite(height) && height > 0) builder.setHeight(height);
    const param = await builder.buildAsync();
    if (title) param.title = String(title);
    if (description) param.description = String(description);
    targetSheet.insertImages([param]);
    return { id: param.drawingId, cell: letters(column) + (row + 1) };
  }
  async function updateImageOnSheet(id, { row, column, left, top, width, height, rotation, title, description, opacity }, targetSheet = sheet()) {
    if (!drawingServices) throw new Error('Image editing is unavailable.');
    const injector = univer.__getInjector();
    const svc = injector.get(drawingServices.ISheetDrawingService);
    const cmd = injector.get(drawingServices.ICommandService);
    const unitId = workbook.getId();
    const subUnitId = targetSheet.getSheetId();
    const existing = svc.getDrawingByParam({ unitId, subUnitId, drawingId: id });
    if (!existing) throw new Error('There is no image with id ' + id + '.');
    const imgObj = targetSheet.getImageById?.(id);
    if (imgObj && (Number.isInteger(row) || Number.isInteger(column) || Number.isFinite(width) || Number.isFinite(height))) {
      const builder = imgObj.toBuilder();
      if (Number.isInteger(row)) builder.setRow(row).setRowOffset(0);
      if (Number.isInteger(column)) builder.setColumn(column).setColumnOffset(0);
      if (Number.isFinite(width) && width > 0) builder.setWidth(width);
      if (Number.isFinite(height) && height > 0) builder.setHeight(height);
      const rebuilt = await builder.buildAsync();
      if (title !== undefined) rebuilt.title = String(title);
      if (description !== undefined) rebuilt.description = String(description);
      if (Number.isFinite(opacity)) rebuilt.opacity = Math.max(0, Math.min(1, opacity));
      if (Number.isFinite(rotation) && rebuilt.transform) rebuilt.transform.angle = rotation;
      cmd.syncExecuteCommand(drawingServices.SetSheetDrawingCommand.id, { unitId, drawings: [rebuilt] });
      return true;
    }
    const next = {
      ...existing,
      ...(title !== undefined && { title: String(title) }),
      ...(description !== undefined && { description: String(description) }),
      ...(Number.isFinite(opacity) && { opacity: Math.max(0, Math.min(1, opacity)) }),
      transform: {
        ...existing.transform,
        ...(Number.isFinite(left) && { left }),
        ...(Number.isFinite(top) && { top }),
        ...(Number.isFinite(width) && width > 0 && { width }),
        ...(Number.isFinite(height) && height > 0 && { height }),
        ...(Number.isFinite(rotation) && { angle: rotation }),
      },
    };
    return cmd.syncExecuteCommand(drawingServices.SetSheetDrawingCommand.id, { unitId, drawings: [next] });
  }
  function deleteImageOnSheet(id, targetSheet = sheet()) {
    if (!drawingServices) throw new Error('Image deletion is unavailable.');
    const injector = univer.__getInjector();
    const svc = injector.get(drawingServices.ISheetDrawingService);
    const cmd = injector.get(drawingServices.ICommandService);
    const unitId = workbook.getId();
    const subUnitId = targetSheet.getSheetId();
    const existing = svc.getDrawingByParam({ unitId, subUnitId, drawingId: id });
    if (!existing) throw new Error('There is no image with id ' + id + '.');
    return cmd.syncExecuteCommand(drawingServices.RemoveSheetDrawingCommand.id, {
      unitId,
      drawings: [{ unitId, subUnitId, drawingId: id, drawingType: existing.drawingType }],
    });
  }
  async function placeImageInCellOnSheet(id, row, column, targetSheet = sheet()) {
    if (!drawingServices) throw new Error('Place in cell is unavailable.');
    const injector = univer.__getInjector();
    const svc = injector.get(drawingServices.ISheetDrawingService);
    const unitId = workbook.getId();
    const subUnitId = targetSheet.getSheetId();
    const existing = svc.getDrawingByParam({ unitId, subUnitId, drawingId: id });
    if (!existing?.source) throw new Error('There is no image with id ' + id + '.');
    const from = existing.sheetTransform?.from ?? existing.axisAlignSheetTransform?.from;
    const r = Number.isInteger(row) ? row : (from?.row ?? 0);
    const c = Number.isInteger(column) ? column : (from?.column ?? 0);
    const placed = await insertImageOnSheet({ src: existing.source, row: r, column: c, title: existing.title, inCell: true }, targetSheet);
    deleteImageOnSheet(id, targetSheet);
    return placed;
  }

  return {
    univer, univerAPI: api, workbook, showTab, commands, addComment, commentText: (comment) => comment.getRichText().toPlainText().trim(), insertChart, chartSpec, addShape, newShape, setTool, sheetPoint, extras, body: gridHost, selectionBox: box, dataArea,
    cellBox, listObjects, updateFloatObject, arrangeDrawing, insertImageOnSheet, updateImageOnSheet, deleteImageOnSheet, placeImageInCellOnSheet,
    charts: () => (sheet().getAllFloatDoms?.() ?? []).filter((entry) => entry.componentKey === 'RelayChart'),
    onChange: (listener) => changeListeners.add(listener),
    dispose: () => { disposed = true; closeMenu(); for (const stop of listeners) stop(); for (const hook of hooks) hook?.dispose?.(); univer.dispose(); },
  };
}
