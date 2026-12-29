// show_visual: the AI describes a chart, a slide deck or a quiz as plain data and Relay draws it. The data is
// checked and trimmed here so the page only ever receives well-formed, size-limited specs.
const kinds = ['chart', 'slides', 'quiz', 'layers', 'flow', 'tree', 'timeline', 'table', 'html', 'interactive'];
const chartTypes = ['bar', 'line', 'area', 'pie', 'doughnut', 'scatter'];
const layouts = ['title', 'content', 'two-column', 'quote', 'chart'];

const wellFormed = (s) => (typeof s.toWellFormed === 'function' ? s.toWellFormed() : s);
const text = (value, max = 400) => typeof value === 'string' ? wellFormed(value.replace(/\s+/g, ' ').trim().slice(0, max)) : '';
const longText = (value, max = 1200) => typeof value === 'string' ? wellFormed(value.replace(/\r/g, '').trim().slice(0, max)) : '';
const number = (value) => Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null;

const chartSchema = {
  type: 'object',
  description: 'Chart data. bar/line/area: labels (categories) and series with one value per label. pie/doughnut: labels and one series. scatter: series with points [[x,y],...].',
  properties: {
    type: { type: 'string', enum: chartTypes },
    labels: { type: 'array', items: { type: 'string' } },
    series: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } }, points: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, required: ['name'] } },
    x_label: { type: 'string' }, y_label: { type: 'string' }, unit: { type: 'string', description: 'Shown after values, for example %, $ or ms.' },
  },
  required: ['type', 'series'],
};

const parameters = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: kinds },
    title: { type: 'string' },
    chart: chartSchema,
    slides: { type: 'array', description: 'Slide deck, 3-20 slides: a title slide, content slides with short bullets, optionally a chart slide, and a closing slide.',
      items: { type: 'object', properties: {
        layout: { type: 'string', enum: layouts, description: 'title: big title + subtitle. content: title + bullets and/or text. two-column: bullets on the left, text or chart on the right. quote: a statement + subtitle as attribution. chart: title + chart.' },
        title: { type: 'string' }, subtitle: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } }, text: { type: 'string' }, notes: { type: 'string', description: 'Speaker notes.' }, chart: chartSchema } } },
    layers: { type: 'array', description: 'For kind layers (a stack such as the layers of an operating system or the OSI model). Listed from the TOP layer to the BOTTOM one.',
      items: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' }, items: { type: 'array', items: { type: 'string' }, description: 'Short examples or components in this layer.' } }, required: ['title'] } },
    nodes: { type: 'array', description: 'For kind flow (flowchart, architecture, process, dependency diagram): the boxes.',
      items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' }, detail: { type: 'string' }, shape: { type: 'string', enum: ['box', 'decision', 'start'] } }, required: ['id', 'label'] } },
    edges: { type: 'array', description: 'For kind flow: arrows between node ids.', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] } },
    direction: { type: 'string', enum: ['down', 'right'], description: 'Flow direction. Default down.' },
    root: { type: 'object', description: 'For kind tree (hierarchy, mind map, taxonomy, file structure): the root node. Nest children up to 4 levels.',
      properties: { label: { type: 'string' }, children: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] } } }, required: ['label'] },
    events: { type: 'array', description: 'For kind timeline, in order.', items: { type: 'object', properties: { date: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' } }, required: ['title'] } },
    html: { type: 'string', description: 'For kind html (No JavaScript, forms or external URLs; static HTML+CSS+inline SVG) OR kind interactive (live interactive HTML+CSS+JS+SVG/Canvas simulations, games, parabola/function plotters, physics/math explorers, calculators — rendered seamlessly inline in chat with rounded corners and NO outer Relay frame). IMPORTANT: NEVER set a background or fixed 100vh height on body, NEVER wrap everything in an outer bordered box around other bordered boxes, and NEVER clip sidebars/controls with overflow:hidden. Follow Relay’s native neutral look strictly (avoid AI-slop dark-navy/slate #0b1426/#0f172a/#1e293b palettes, flashy gradients, or neon glows): use Relay CSS variables (--v-workspace, --v-surface, --v-surface-2, --v-surface-3, --v-line, --v-line-strong, --v-fg, --v-muted, --v-accent, --v-accent-ink) for all cards, tabs, buttons, inputs and plot/canvas backdrops, and read window.RELAY_THEME inside <canvas>/JS; use alternate colors only where genuinely needed (multi-series curves, markers, game entities, semantic badges). Ensure zero overlapping elements: wrap toolbars/legends cleanly and offset point/curve annotations on canvas away from axis tick labels, curves and other labels. Always render an active live scene on load and make sure buttons/sliders work immediately.' },
    columns: { type: 'array', items: { type: 'string' }, description: 'For kind table: column headers.' },
    rows: { type: 'array', description: 'For kind table: rows of cell texts (comparison tables, specs, schedules).', items: { type: 'array', items: { type: 'string' } } },
    questions: { type: 'array', description: 'Quiz questions with 2-6 options. answer is the index (0-based) of the correct option, or an array of indexes when several are correct.',
      items: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer' }, answers: { type: 'array', items: { type: 'integer' } }, explanation: { type: 'string' } }, required: ['question', 'options'] } },
  },
  required: ['kind'],
};

function cleanChart(input) {
  if (!input || typeof input !== 'object') return { error: 'chart is missing.' };
  const type = chartTypes.includes(input.type) ? input.type : 'bar';
  const series = [];
  for (const entry of (Array.isArray(input.series) ? input.series : []).slice(0, 8)) {
    if (!entry || typeof entry !== 'object') continue;
    if (type === 'scatter') {
      const points = (Array.isArray(entry.points) ? entry.points : []).slice(0, 500).map((point) => [number(point?.[0]), number(point?.[1])]).filter(([x, y]) => x !== null && y !== null);
      if (points.length) series.push({ name: text(entry.name, 60) || `Series ${series.length + 1}`, points });
    } else {
      const values = (Array.isArray(entry.values) ? entry.values : []).slice(0, 80).map(number);
      if (values.some((value) => value !== null)) series.push({ name: text(entry.name, 60) || `Series ${series.length + 1}`, values });
    }
  }
  if (!series.length) return { error: type === 'scatter' ? 'scatter needs series with points [[x,y],...].' : 'chart needs series with numeric values.' };
  const labels = (Array.isArray(input.labels) ? input.labels : []).slice(0, 80).map((label) => text(String(label ?? ''), 40));
  if (type !== 'scatter') {
    const length = Math.max(...series.map((entry) => entry.values.length));
    while (labels.length < length) labels.push(String(labels.length + 1));
    for (const entry of series) while (entry.values.length < length) entry.values.push(null);
  }
  return { type, labels: type === 'scatter' ? [] : labels, series: type === 'pie' || type === 'doughnut' ? series.slice(0, 1) : series,
    xLabel: text(input.x_label ?? input.xLabel, 60), yLabel: text(input.y_label ?? input.yLabel, 60), unit: text(input.unit, 12) };
}

function cleanSlides(input) {
  const slides = [];
  for (const raw of (Array.isArray(input) ? input : []).slice(0, 30)) {
    if (!raw || typeof raw !== 'object') continue;
    const slide = { layout: layouts.includes(raw.layout) ? raw.layout : raw.chart ? 'chart' : slides.length === 0 ? 'title' : 'content',
      title: text(raw.title, 140), subtitle: text(raw.subtitle, 200), text: longText(raw.text, 900), notes: longText(raw.notes, 1200),
      bullets: (Array.isArray(raw.bullets) ? raw.bullets : []).slice(0, 8).map((bullet) => text(String(bullet ?? ''), 220)).filter(Boolean) };
    if (raw.chart) {
      const chart = cleanChart(raw.chart);
      if (!chart.error) slide.chart = chart;
    }
    if (slide.title || slide.subtitle || slide.text || slide.bullets.length || slide.chart) slides.push(slide);
  }
  return slides;
}

// Models sometimes write "null" where there is nothing to say.
const optionalText = (value, max) => { const clean = longText(value, max); return /^(null|undefined)$/i.test(clean) ? '' : clean; };

function cleanQuiz(input, dropped = []) {
  const questions = [];
  for (const [position, raw] of (Array.isArray(input) ? input : []).entries()) {
    if (!raw || typeof raw !== 'object') { dropped.push(position + 1); continue; }
    const options = (Array.isArray(raw.options) ? raw.options : []).slice(0, 6).map((option) => text(String(option ?? ''), 220)).filter(Boolean);
    const answers = (Array.isArray(raw.answers) ? raw.answers : Number.isInteger(raw.answer) ? [raw.answer] : [])
      .filter((index) => Number.isInteger(index) && index >= 0 && index < options.length);
    const question = text(raw.question, 400);
    if (!question || options.length < 2 || !answers.length) { dropped.push(position + 1); continue; }
    questions.push({ question, options, answers: [...new Set(answers)], explanation: optionalText(raw.explanation, 600) });
  }
  return questions;
}

// Returns { spec } or { error } for the model.
function cleanLayers(input) {
  return (Array.isArray(input) ? input : []).slice(0, 14).map((raw) => ({ title: text(raw?.title, 80), description: text(raw?.description, 260),
    items: (Array.isArray(raw?.items) ? raw.items : []).slice(0, 10).map((item) => text(String(item ?? ''), 50)).filter(Boolean) })).filter((layer) => layer.title);
}

function cleanFlow(args) {
  const nodes = [];
  const ids = new Set();
  for (const raw of (Array.isArray(args.nodes) ? args.nodes : []).slice(0, 40)) {
    const id = text(String(raw?.id ?? ''), 40);
    const label = text(raw?.label, 80);
    if (!id || !label || ids.has(id)) continue;
    ids.add(id);
    nodes.push({ id, label, detail: text(raw?.detail, 120), shape: ['box', 'decision', 'start'].includes(raw?.shape) ? raw.shape : 'box' });
  }
  const edges = (Array.isArray(args.edges) ? args.edges : []).slice(0, 80)
    .map((raw) => ({ from: text(String(raw?.from ?? ''), 40), to: text(String(raw?.to ?? ''), 40), label: text(raw?.label, 30) }))
    .filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to);
  return { nodes, edges, direction: args.direction === 'right' ? 'right' : 'down' };
}

function cleanTree(raw, depth = 0, budget = { left: 60 }) {
  if (!raw || typeof raw !== 'object' || budget.left <= 0) return null;
  const label = text(raw.label ?? raw.title ?? raw.name, 70);
  if (!label) return null;
  budget.left--;
  const children = depth >= 4 ? [] : (Array.isArray(raw.children) ? raw.children : []).slice(0, 12).map((child) => cleanTree(child, depth + 1, budget)).filter(Boolean);
  return { label, children };
}

function buildVisual(args) {
  const kind = args?.kind;
  if (!kinds.includes(kind)) return { error: 'kind must be one of: ' + kinds.join(', ') + '.' };
  const title = text(args.title, 140);
  if (kind === 'html' || kind === 'interactive') {
    const html = longText(args.html, 80000);
    if (html.length < 20) return { error: kind === 'interactive'
      ? 'interactive needs a self-contained HTML+CSS+JS fragment in html.'
      : 'html needs an HTML fragment (CSS in a style element, HTML and inline SVG, no scripts).' };
    return { spec: { kind, title, html } };
  }
  if (kind === 'layers') {
    const layers = cleanLayers(args.layers);
    if (layers.length < 2) return { error: 'layers needs at least two layers, each with a title (list them from top to bottom).' };
    return { spec: { kind, title, layers } };
  }
  if (kind === 'flow') {
    const flow = cleanFlow(args);
    if (flow.nodes.length < 2) return { error: 'flow needs nodes (id, label) and edges (from, to) that use those ids.' };
    return { spec: { kind, title, ...flow } };
  }
  if (kind === 'tree') {
    const root = cleanTree(args.root);
    if (!root) return { error: 'tree needs a root with a label and nested children.' };
    return { spec: { kind, title, root } };
  }
  if (kind === 'timeline') {
    const events = (Array.isArray(args.events) ? args.events : []).slice(0, 30).map((raw) => ({ date: text(raw?.date, 40), title: text(raw?.title, 120), description: text(raw?.description, 300) })).filter((event) => event.title);
    if (!events.length) return { error: 'timeline needs events with a title and usually a date.' };
    return { spec: { kind, title, events } };
  }
  if (kind === 'table') {
    const columns = (Array.isArray(args.columns) ? args.columns : []).slice(0, 8).map((column) => text(String(column ?? ''), 60));
    const rows = (Array.isArray(args.rows) ? args.rows : []).slice(0, 40).map((row) => (Array.isArray(row) ? row : []).slice(0, columns.length || 8).map((cell) => text(String(cell ?? ''), 200))).filter((row) => row.length);
    if (!columns.length || !rows.length) return { error: 'table needs columns (headers) and rows (arrays of cell texts).' };
    return { spec: { kind, title, columns, rows } };
  }
  if (kind === 'chart') {
    const chart = cleanChart(args.chart);
    if (chart.error) return { error: chart.error };
    return { spec: { kind, title, chart } };
  }
  if (kind === 'slides') {
    const slides = cleanSlides(args.slides);
    if (slides.length < 1) return { error: 'slides needs at least one slide with a title, bullets, text or chart.' };
    return { spec: { kind, title: title || slides[0].title, slides } };
  }
  const dropped = [];
  const questions = cleanQuiz(args.questions, dropped);
  if (dropped.length) return { error: `Nothing was shown: quiz question${dropped.length > 1 ? 's' : ''} ${dropped.join(', ')} ${dropped.length > 1 ? 'are' : 'is'} invalid (each needs a question, 2-6 options and answer = the 0-based index of the correct option). Call show_visual again with ALL the questions fixed. Do not write the quiz as plain text.` };
  if (!questions.length) return { error: 'quiz needs questions, each with a question, 2-6 options and the correct answer index (answer).' };
  return { spec: { kind, title, questions } };
}

module.exports = { buildVisual, visualParameters: parameters };

// A row of captioned pictures (show_web_images). The pictures are data: images made by Relay itself, never model text.
function buildGallery(title, images) {
  // Where a click on the picture leads: the page the model named, otherwise the address the picture came from.
  const webAddress = (value) => {
    try { const url = new URL(String(value ?? '')); return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 2000 ? url.href : ''; } catch { return ''; }
  };
  const clean = (Array.isArray(images) ? images : []).slice(0, 8)
    .filter((image) => image && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image.src ?? '') && image.src.length < 1.3 * 1024 * 1024)
    .map((image) => ({ src: image.src, caption: text(image.caption, 80), credit: text(image.credit, 160), source: webAddress(image.source), page: webAddress(image.page) }))
    .map((image) => ({ ...image, credit: image.page ? new URL(image.page).hostname.replace(/^www\./, '') : image.credit }));
  return clean.length ? { spec: { kind: 'gallery', title: text(title, 140), images: clean } } : { error: 'No pictures to show.' };
}
module.exports.buildGallery = buildGallery;
