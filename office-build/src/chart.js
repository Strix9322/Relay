// Charts of the office editors: drawn as SVG on screen, written as native charts into the file.
// spec = { type, title, cats: "Sheet1!$A$2:$A$5" | null, series: [{ name: "Sheet1!$B$1" | null, label, values: "Sheet1!$B$2:$B$5" }] }
// data = { title, labels: [text], series: [{ name, values: [number|null] }] }
export const chartTypes = [['column', 'Column'], ['stacked', 'Stacked column'], ['bar', 'Bar'], ['line', 'Line'], ['area', 'Area'], ['pie', 'Pie'], ['doughnut', 'Doughnut'], ['scatter', 'Scatter']];
export const palette = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47', '#264478', '#9E480E', '#636363', '#997300'];
const escape = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// ---------- references ----------
const columnIndex = (text) => [...text].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
export function parseReference(reference) {
  const match = /^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(String(reference ?? '').trim());
  if (!match) return null;
  const [, quoted, plain, c1, r1, c2 = c1, r2 = r1] = match;
  return { sheet: quoted ? quoted.replace(/''/g, "'") : plain, row: Number(r1) - 1, column: columnIndex(c1), rows: Number(r2) - Number(r1) + 1, columns: columnIndex(c2) - columnIndex(c1) + 1 };
}

// ---------- on screen ----------
function ticksFor(low, high, count = 5) {
  if (low === high) { high = high || 1; low = Math.min(0, low); if (low === high) high = low + 1; }
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough);
  const ticks = [];
  for (let value = Math.floor(low / step) * step; value <= high + step * 0.999; value += step) ticks.push(Math.round(value * 1e9) / 1e9);
  return ticks;
}
const short = (value) => (Math.abs(value) >= 1e6 ? +(value / 1e6).toFixed(1) + 'M' : Math.abs(value) >= 1e4 ? +(value / 1e3).toFixed(1) + 'K' : String(+value.toFixed(2)));
const clip = (text, length) => (String(text ?? '').length > length ? String(text).slice(0, Math.max(1, length - 1)) + '…' : String(text ?? ''));

export function chartSvg(type, data, width, height, { background = '#FFFFFF', text = '#595959', line = '#D9D9D9', colors = palette } = {}) {
  const out = [`<rect width="${width}" height="${height}" fill="${background}"/>`];
  const label = (x, y, content, anchor = 'middle', size = 11, extra = '') => out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${size}" fill="${text}" ${extra}>${escape(content)}</text>`);
  const series = data.series.filter((entry) => entry.values.some((value) => number(value) !== null));
  const round = type === 'pie' || type === 'doughnut';
  if (data.title) label(width / 2, 22, clip(data.title, Math.floor(width / 8)), 'middle', 15);
  if (!series.length) { label(width / 2, height / 2, 'No numbers in the chart data'); return wrap(); }
  const names = round ? data.labels : series.length > 1 ? series.map((entry) => entry.name) : [];
  const box = { left: 14, top: data.title ? 36 : 14, right: width - 14, bottom: height - (names.length ? 30 : 12) };
  if (names.length) {
    const shown = names.slice(0, Math.max(1, Math.floor(width / 70)));
    const widths = shown.map((name) => Math.min(120, clip(name, 16).length * 6.2 + 24));
    let x = (width - widths.reduce((sum, value) => sum + value, 0)) / 2;
    shown.forEach((name, at) => { out.push(`<rect x="${x.toFixed(1)}" y="${height - 19}" width="8" height="8" fill="${colors[at % colors.length]}"/>`); label(x + 12, height - 11, clip(name, 16), 'start'); x += widths[at]; });
  }
  if (round) {
    const values = series[0].values.map((value) => Math.max(0, number(value) ?? 0));
    const total = values.reduce((sum, value) => sum + value, 0) || 1;
    const cx = width / 2, cy = (box.top + box.bottom) / 2, r = Math.max(5, Math.min(box.right - box.left, box.bottom - box.top) / 2 - 4), hole = type === 'doughnut' ? r * 0.55 : 0;
    let angle = -Math.PI / 2;
    values.forEach((value, at) => {
      if (!value) return;
      const sweep = Math.min((value / total) * Math.PI * 2, Math.PI * 2 - 0.0001);
      const end = angle + sweep;
      const at2 = (radius, a) => `${(cx + radius * Math.cos(a)).toFixed(2)} ${(cy + radius * Math.sin(a)).toFixed(2)}`;
      const big = sweep > Math.PI ? 1 : 0;
      out.push(`<path d="M${at2(r, angle)}A${r} ${r} 0 ${big} 1 ${at2(r, end)}L${at2(hole, end)}${hole ? `A${hole} ${hole} 0 ${big} 0 ${at2(hole, angle)}` : ''}Z" fill="${colors[at % colors.length]}" stroke="${background}" stroke-width="1.5"/>`);
      angle = end;
    });
    return wrap();
  }
  const horizontal = type === 'bar';
  const stacked = type === 'stacked';
  const count = Math.max(...series.map((entry) => entry.values.length));
  const all = stacked ? Array.from({ length: count }, (_, at) => series.reduce((sum, entry) => sum + Math.max(0, number(entry.values[at]) ?? 0), 0)).concat(series.flatMap((entry) => entry.values.map((value) => Math.min(0, number(value) ?? 0)))) : series.flatMap((entry) => entry.values.map(number).filter((value) => value !== null));
  const marks = type === 'line' || type === 'scatter';
  const least = Math.min(...all), most = Math.max(...all);
  const ticks = ticksFor(marks && least > 0 && least > most * 0.7 ? least : Math.min(0, least), Math.max(marks ? -Infinity : 0, most));
  const low = ticks[0], high = ticks.at(-1);
  const xs = type === 'scatter' ? data.labels.map((value, at) => (Number.isFinite(Number(value)) && String(value).trim() !== '' ? Number(value) : at + 1)) : null;
  const longest = horizontal ? Math.min(14, Math.max(...data.labels.map((value) => String(value).length), 1)) * 6.2 + 8 : Math.max(...ticks.map((value) => short(value).length)) * 6.4 + 8;
  const plot = { left: box.left + longest, right: box.right, top: box.top + 4, bottom: box.bottom - 18 };
  const span = (a, b) => (value) => a + ((value - low) / (high - low)) * (b - a);
  const scale = horizontal ? span(plot.left, plot.right) : span(plot.bottom, plot.top);
  for (const tick of ticks) {
    const at = scale(tick);
    if (horizontal) { out.push(`<line x1="${at}" x2="${at}" y1="${plot.top}" y2="${plot.bottom}" stroke="${line}"/>`); label(at, plot.bottom + 14, short(tick)); }
    else { out.push(`<line x1="${plot.left}" x2="${plot.right}" y1="${at}" y2="${at}" stroke="${line}"/>`); label(plot.left - 6, at + 4, short(tick), 'end'); }
  }
  const band = (horizontal ? plot.bottom - plot.top : plot.right - plot.left) / count;
  const center = (at) => (horizontal ? plot.bottom - band * (at + 0.5) : plot.left + band * (at + 0.5));
  if (type === 'scatter') {
    const xTicks = ticksFor(Math.min(0, ...xs), Math.max(...xs));
    const xScale = (value) => plot.left + ((value - xTicks[0]) / (xTicks.at(-1) - xTicks[0])) * (plot.right - plot.left);
    for (const tick of xTicks) label(xScale(tick), plot.bottom + 14, short(tick));
    series.forEach((entry, s) => entry.values.forEach((value, at) => { if (number(value) !== null) out.push(`<circle cx="${xScale(xs[at] ?? at + 1).toFixed(1)}" cy="${scale(value).toFixed(1)}" r="4" fill="${colors[s % colors.length]}"/>`); }));
    return wrap();
  }
  const every = Math.max(1, Math.ceil((horizontal ? 14 : 34) / band));
  for (let at = 0; at < count; at += every) { if (horizontal) label(plot.left - 6, center(at) + 4, clip(data.labels[at] ?? at + 1, 14), 'end'); else label(center(at), plot.bottom + 14, clip(data.labels[at] ?? at + 1, Math.max(3, Math.floor((band * every) / 6.4)))); }
  if (type === 'line' || type === 'area') {
    series.forEach((entry, s) => {
      const points = entry.values.map((value, at) => (number(value) === null ? null : [center(at), scale(value)])).filter(Boolean);
      if (!points.length) return;
      const path = points.map(([x, y], at) => `${at ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
      const base = scale(Math.max(low, Math.min(high, 0)));
      out.push(type === 'area' ? `<path d="${path}L${points.at(-1)[0].toFixed(1)} ${base}L${points[0][0].toFixed(1)} ${base}Z" fill="${colors[s % colors.length]}" fill-opacity=".85"/>` : `<path d="${path}" fill="none" stroke="${colors[s % colors.length]}" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`);
    });
    return wrap();
  }
  const groups = stacked ? 1 : series.length;
  const thick = (band * 0.6) / groups;
  const zero = scale(Math.max(low, Math.min(high, 0)));
  for (let at = 0; at < count; at += 1) {
    let up = 0, down = 0;
    series.forEach((entry, s) => {
      const value = number(entry.values[at]);
      if (value === null) return;
      const from = stacked ? scale(value >= 0 ? up : down) : zero;
      const to = stacked ? scale((value >= 0 ? up : down) + value) : scale(value);
      if (value >= 0) up += value; else down += value;
      const across = center(at) - (thick * groups) / 2 + (stacked ? 0 : (horizontal ? groups - 1 - s : s) * thick);
      const start = Math.min(from, to), size = Math.abs(to - from);
      out.push(horizontal ? `<rect x="${start.toFixed(1)}" y="${across.toFixed(1)}" width="${size.toFixed(1)}" height="${(thick * 0.96).toFixed(1)}" fill="${colors[s % colors.length]}"/>` : `<rect x="${across.toFixed(1)}" y="${start.toFixed(1)}" width="${(thick * 0.96).toFixed(1)}" height="${size.toFixed(1)}" fill="${colors[s % colors.length]}"/>`);
    });
  }
  return wrap();
  function wrap() { return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Calibri, 'Segoe UI', sans-serif" role="img" aria-label="${escape(data.title || 'Chart')}">${out.join('')}</svg>`; }
}

// ---------- in the file (DrawingML) ----------
const fillXml = (color) => `<a:solidFill><a:srgbClr val="${color.slice(1)}"/></a:solidFill>`;
const cacheXml = (tag, reference, values, numeric) => `<c:${tag}><c:${numeric ? 'numRef' : 'strRef'}><c:f>${escape(reference)}</c:f><c:${numeric ? 'numCache' : 'strCache'}>${numeric ? '<c:formatCode>General</c:formatCode>' : ''}<c:ptCount val="${values.length}"/>${values.map((value, at) => (value === null || value === undefined || value === '' ? '' : `<c:pt idx="${at}"><c:v>${escape(value)}</c:v></c:pt>`)).join('')}</c:${numeric ? 'numCache' : 'strCache'}></c:${numeric ? 'numRef' : 'strRef'}></c:${tag}>`;
export function chartXml(spec, data) {
  const type = spec.type;
  const round = type === 'pie' || type === 'doughnut';
  const marker = type === 'scatter';
  const one = (entry, at) => {
    const color = palette[at % palette.length];
    const look = round ? '' : type === 'line' ? `<c:spPr><a:ln w="28575" cap="rnd">${fillXml(color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`
      : marker ? `<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fillXml(color)}</c:spPr></c:marker>` : `<c:spPr>${fillXml(color)}</c:spPr>${type === 'area' ? '' : '<c:invertIfNegative val="0"/>'}`;
    const points = round ? data.series[at].values.map((_, p) => `<c:dPt><c:idx val="${p}"/><c:bubble3D val="0"/><c:spPr>${fillXml(palette[p % palette.length])}<a:ln w="19050">${fillXml('#FFFFFF')}</a:ln></c:spPr></c:dPt>`).join('') : '';
    const title = entry.name ? `<c:tx><c:strRef><c:f>${escape(entry.name)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escape(data.series[at].name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>` : `<c:tx><c:v>${escape(data.series[at].name)}</c:v></c:tx>`;
    const numericLabels = marker && data.labels.every((value) => String(value).trim() !== '' && Number.isFinite(Number(value)));
    const cats = spec.cats && (!marker || numericLabels) ? cacheXml(marker ? 'xVal' : 'cat', spec.cats, data.labels, marker) : '';
    return `<c:ser><c:idx val="${at}"/><c:order val="${at}"/>${title}${look}${points}${cats}${cacheXml(marker ? 'yVal' : 'val', entry.values, data.series[at].values, true)}${type === 'line' || marker ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  };
  const entries = (round ? spec.series.slice(0, 1) : spec.series).map(one).join('');
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  const body = round ? (type === 'pie' ? `<c:pieChart><c:varyColors val="1"/>${entries}<c:firstSliceAng val="0"/></c:pieChart>` : `<c:doughnutChart><c:varyColors val="1"/>${entries}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`)
    : type === 'line' ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${entries}<c:marker val="1"/>${axes}</c:lineChart>`
    : type === 'area' ? `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${entries}${axes}</c:areaChart>`
    : marker ? `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${entries}${axes}</c:scatterChart>`
    : `<c:barChart><c:barDir val="${type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${type === 'stacked' ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${entries}<c:gapWidth val="${type === 'stacked' ? 67 : 67}"/>${type === 'stacked' ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`;
  const grid = `<c:majorGridlines><c:spPr><a:ln w="9525">${fillXml('#D9D9D9')}</a:ln></c:spPr></c:majorGridlines>`;
  const axisText = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>';
  const first = marker ? '<c:valAx>' : '<c:catAx>';
  const axesXml = round ? '' : `${first}<c:axId val="111111111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${type === 'bar' ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${axisText}<c:crossAx val="222222222"/><c:crosses val="autoZero"/>${marker ? '<c:crossBetween val="midCat"/>' : '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>'}</c:${marker ? 'valAx' : 'catAx'}><c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${type === 'bar' ? 'b' : 'l'}"/>${grid}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${axisText}<c:crossAx val="111111111"/><c:crosses val="autoZero"/><c:crossBetween val="${marker ? 'midCat' : 'between'}"/></c:valAx>`;
  const titleXml = spec.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="0"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:rPr><a:t>${escape(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  const legend = round || spec.series.length > 1 ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${titleXml}<c:plotArea><c:layout/>${body}${axesXml}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr>${fillXml('#FFFFFF')}<a:ln w="9525">${fillXml('#D9D9D9')}</a:ln></c:spPr></c:chartSpace>`;
}

// The charts Relay can draw are read back from the file; anything else gives null.
export function readChartXml(xml) {
  const unescape = (text) => String(text ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const plain = xml.replace(/<(\/?)(?:c|a):/g, '<$1');
  const kind = /<(barChart|lineChart|areaChart|pieChart|doughnutChart|scatterChart|bar3DChart|pie3DChart|line3DChart|area3DChart)>/.exec(plain)?.[1]?.replace('3D', '');
  if (!kind) return null;
  const type = { lineChart: 'line', areaChart: 'area', pieChart: 'pie', doughnutChart: 'doughnut', scatterChart: 'scatter' }[kind] ?? (/<barDir val="bar"/.test(plain) ? 'bar' : /<grouping val="(?:stacked|percentStacked)"/.test(plain) ? 'stacked' : 'column');
  const series = [];
  let cats = null;
  for (const [, body] of plain.matchAll(/<ser>([\s\S]*?)<\/ser>/g)) {
    const formula = (tag) => unescape(new RegExp(`<${tag}>[\\s\\S]*?<f>([^<]*)</f>[\\s\\S]*?</${tag}>`).exec(body)?.[1] ?? '') || null;
    const values = formula('val') ?? formula('yVal');
    if (!values || !parseReference(values)) continue;
    cats ??= formula('cat') ?? formula('xVal');
    series.push({ name: formula('tx'), label: unescape(/<tx>[\s\S]*?<v>([^<]*)<\/v>/.exec(body)?.[1] ?? ''), values });
  }
  if (!series.length) return null;
  const head = /<chart>\s*<title>([\s\S]*?)<\/title>/.exec(plain)?.[1] ?? '';
  return { type, title: [...head.matchAll(/<t>([^<]*)<\/t>/g)].map((match) => unescape(match[1])).join(''), cats: cats && parseReference(cats) ? cats : null, series };
}
