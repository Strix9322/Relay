// Shapes of slides and sheets: their names, PowerPoint's and Excel's presets, and their outlines.
export const shapeNames = ['rect', 'roundRect', 'ellipse', 'triangle', 'rightTriangle', 'diamond', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon', 'star', 'heart', 'cloud', 'rightArrow', 'leftArrow', 'upArrow', 'downArrow', 'leftRightArrow', 'chevron', 'homePlate', 'plus', 'callout', 'donut', 'line'];
export const presets = { rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', triangle: 'triangle', rightTriangle: 'rtTriangle', diamond: 'diamond', parallelogram: 'parallelogram', trapezoid: 'trapezoid', pentagon: 'pentagon', hexagon: 'hexagon', octagon: 'octagon', star: 'star5', heart: 'heart', cloud: 'cloud', rightArrow: 'rightArrow', leftArrow: 'leftArrow', upArrow: 'upArrow', downArrow: 'downArrow', leftRightArrow: 'leftRightArrow', chevron: 'chevron', homePlate: 'homePlate', plus: 'mathPlus', callout: 'wedgeRectCallout', donut: 'donut', line: 'line' };
export const shapeOf = { ...Object.fromEntries(Object.entries(presets).map(([name, preset]) => [preset, name])), plus: 'plus', straightConnector1: 'line', flowChartProcess: 'rect', flowChartDecision: 'diamond', flowChartTerminator: 'roundRect', round2SameRect: 'roundRect', wedgeRoundRectCallout: 'callout', snip1Rect: 'rect' };
export function shapePath(shape, w, h) {
  const poly = (...points) => 'M' + points.map(([x, y]) => `${(x * w).toFixed(2)} ${(y * h).toFixed(2)}`).join('L') + 'Z';
  const regular = (count, turn = -90) => poly(...Array.from({ length: count }, (_, at) => { const a = ((turn + (360 / count) * at) * Math.PI) / 180; return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]; }));
  switch (shape) {
    case 'ellipse': return `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`;
    case 'roundRect': { const r = Math.min(w, h) * 0.1667; return `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`; }
    case 'triangle': return poly([0.5, 0], [1, 1], [0, 1]);
    case 'rightTriangle': return poly([0, 0], [1, 1], [0, 1]);
    case 'diamond': return poly([0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]);
    case 'parallelogram': { const d = Math.min(0.9, (0.25 * Math.min(w, h)) / w); return poly([d, 0], [1, 0], [1 - d, 1], [0, 1]); }
    case 'trapezoid': { const d = Math.min(0.49, (0.25 * Math.min(w, h)) / w); return poly([d, 0], [1 - d, 0], [1, 1], [0, 1]); }
    case 'pentagon': return regular(5);
    case 'hexagon': { const d = Math.min(0.5, (0.25 * Math.min(w, h)) / w); return poly([d, 0], [1 - d, 0], [1, 0.5], [1 - d, 1], [d, 1], [0, 0.5]); }
    case 'octagon': { const d = 0.2929 * Math.min(w, h), x = d / w, y = d / h; return poly([x, 0], [1 - x, 0], [1, y], [1, 1 - y], [1 - x, 1], [x, 1], [0, 1 - y], [0, y]); }
    case 'star': return poly(...Array.from({ length: 10 }, (_, at) => { const a = ((-90 + 36 * at) * Math.PI) / 180, r = at % 2 ? 0.191 : 0.5; return [0.5 + r * 1.05 * Math.cos(a), 0.5 + r * 1.05 * Math.sin(a) + 0.02]; }));
    case 'heart': return `M${w / 2} ${h * 0.25}C${w * 0.6} ${-h * 0.2} ${w * 1.25} ${h * 0.25} ${w / 2} ${h}C${-w * 0.25} ${h * 0.25} ${w * 0.4} ${-h * 0.2} ${w / 2} ${h * 0.25}Z`;
    case 'cloud': return `M${w * 0.2} ${h * 0.9}C${-w * 0.06} ${h * 0.9} ${-w * 0.04} ${h * 0.5} ${w * 0.12} ${h * 0.48}C${w * 0.05} ${h * 0.15} ${w * 0.35} ${h * 0.02} ${w * 0.44} ${h * 0.2}C${w * 0.55} ${-h * 0.05} ${w * 0.85} ${h * 0.05} ${w * 0.83} ${h * 0.32}C${w * 1.05} ${h * 0.36} ${w * 1.05} ${h * 0.82} ${w * 0.8} ${h * 0.82}C${w * 0.72} ${h * 1.03} ${w * 0.5} ${h * 1.02} ${w * 0.45} ${h * 0.9}C${w * 0.38} ${h} ${w * 0.25} ${h} ${w * 0.2} ${h * 0.9}Z`;
    case 'rightArrow': { const head = Math.min(0.5 * Math.min(w, h), w) / w; return poly([0, 0.25], [1 - head, 0.25], [1 - head, 0], [1, 0.5], [1 - head, 1], [1 - head, 0.75], [0, 0.75]); }
    case 'leftArrow': { const head = Math.min(0.5 * Math.min(w, h), w) / w; return poly([1, 0.25], [head, 0.25], [head, 0], [0, 0.5], [head, 1], [head, 0.75], [1, 0.75]); }
    case 'upArrow': { const head = Math.min(0.5 * Math.min(w, h), h) / h; return poly([0.25, 1], [0.25, head], [0, head], [0.5, 0], [1, head], [0.75, head], [0.75, 1]); }
    case 'downArrow': { const head = Math.min(0.5 * Math.min(w, h), h) / h; return poly([0.25, 0], [0.25, 1 - head], [0, 1 - head], [0.5, 1], [1, 1 - head], [0.75, 1 - head], [0.75, 0]); }
    case 'leftRightArrow': { const head = Math.min(0.5, (0.5 * Math.min(w, h)) / w); return poly([0, 0.5], [head, 0], [head, 0.25], [1 - head, 0.25], [1 - head, 0], [1, 0.5], [1 - head, 1], [1 - head, 0.75], [head, 0.75], [head, 1]); }
    case 'chevron': { const d = Math.min(0.9, (0.5 * Math.min(w, h)) / w); return poly([0, 0], [1 - d, 0], [1, 0.5], [1 - d, 1], [0, 1], [d, 0.5]); }
    case 'homePlate': { const d = Math.min(0.9, (0.5 * Math.min(w, h)) / w); return poly([0, 0], [1 - d, 0], [1, 0.5], [1 - d, 1], [0, 1]); }
    case 'plus': { const a = (0.2352 * Math.min(w, h)) / 2, x = a / w, y = a / h, m = 0.1326; return poly([0.5 - x, m], [0.5 + x, m], [0.5 + x, 0.5 - y], [1 - m, 0.5 - y], [1 - m, 0.5 + y], [0.5 + x, 0.5 + y], [0.5 + x, 1 - m], [0.5 - x, 1 - m], [0.5 - x, 0.5 + y], [m, 0.5 + y], [m, 0.5 - y], [0.5 - x, 0.5 - y]); }
    case 'callout': return poly([0, 0], [1, 0], [1, 1], [0.4167, 1], [0.2917, 1.125], [0.1667, 1], [0, 1]);
    case 'donut': { const t = 0.25 * Math.min(w, h), a = w / 2, b = h / 2; return `M0 ${b}A${a} ${b} 0 1 1 ${w} ${b}A${a} ${b} 0 1 1 0 ${b}ZM${t} ${b}A${a - t} ${b - t} 0 1 0 ${w - t} ${b}A${a - t} ${b - t} 0 1 0 ${t} ${b}Z`; }
    default: return `M0 0H${w}V${h}H0Z`;
  }
}
