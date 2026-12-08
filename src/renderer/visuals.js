// Charts, slide decks and quizzes the AI asks for with show_visual. The AI sends plain data (checked in
// visual-spec.cjs); everything here is built with DOM and SVG from that data, never from markup.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const palette = ['var(--accent)', 'var(--chart-2, #e4e4e7)', 'var(--chart-3, #a1a1aa)', '#71717a', '#8b9bb4', '#b4a58b', '#8bb4a2', '#b48b9b'];
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  const full = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
  const money = (value, unit = '') => (Math.abs(value) >= 10000 ? compact.format(value) : full.format(value)) + (unit ? (unit.length > 1 ? ' ' : '') + unit : '');

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    node.append(...children.filter(Boolean));
    return node;
  }
  function svg(tag, props = {}, ...children) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(props)) node.setAttribute(key, String(value));
    if (['visual-mark', 'visual-dot'].includes(props.class)) node.setAttribute('tabindex', '0');
    node.append(...children.filter(Boolean));
    return node;
  }
  const title = (text) => { const node = document.createElementNS(SVG, 'title'); node.textContent = text; return node; };
  const icon = (name) => el('i', { class: 'ph ph-' + name, 'aria-hidden': 'true' });

  // A round axis: nice start, end and step for the data range.
  function niceScale(min, max, ticks = 5) {
    if (min === max) { max = min + (min === 0 ? 1 : Math.abs(min) * 0.1); }
    const span = max - min;
    const raw = span / ticks;
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((multiple) => multiple * magnitude).find((candidate) => candidate >= raw) ?? raw;
    const start = Math.floor(min / step) * step;
    const end = Math.ceil(max / step) * step;
    const values = [];
    for (let value = start; value <= end + step / 2; value += step) values.push(Math.abs(value) < step / 1e6 ? 0 : Number(value.toPrecision(12)));
    return { start, end, values };
  }

  function legend(items) {
    return el('div', { class: 'visual-legend' }, ...items.map(({ label, color }) => el('span', {}, el('i', { style: 'background:' + color }), label)));
  }

  // ------------------------------------------------------------------ charts
  function drawChart(chart) {
    chart = { ...chart, labels: chart.labels ?? [], series: chart.series ?? [] };
    const wrap = el('div', { class: 'visual-chart' });
    const pie = chart.type === 'pie' || chart.type === 'doughnut';
    const W = 640, H = pie ? 260 : 265;
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': chart.type + ' chart', class: 'visual-svg' });
    const tooltip = el('div', { class: 'visual-value', role: 'tooltip' });
    tooltip.hidden = true;
    wrap.append(root, tooltip);
    const showValue = (event) => {
      const mark = event.target.closest('.visual-mark, .visual-dot');
      const value = mark?.querySelector('title')?.textContent;
      tooltip.hidden = !value;
      if (!value) return;
      tooltip.textContent = value;
      const bounds = wrap.getBoundingClientRect();
      const target = mark.getBoundingClientRect();
      const x = event.type === 'focusin' ? target.left + target.width / 2 : event.clientX;
      const y = event.type === 'focusin' ? target.top : event.clientY;
      tooltip.style.left = Math.max(4, Math.min(x - bounds.left + 12, bounds.width - tooltip.offsetWidth - 4)) + 'px';
      tooltip.style.top = Math.max(0, y - bounds.top - tooltip.offsetHeight - 8) + 'px';
    };
    root.addEventListener('pointermove', showValue);
    root.addEventListener('focusin', showValue);
    root.addEventListener('focusout', () => { tooltip.hidden = true; });
    root.addEventListener('pointerleave', () => { tooltip.hidden = true; });

    if (pie) {
      const series = chart.series[0];
      const slices = series.values.map((value, index) => ({ value: Math.max(0, value ?? 0), label: chart.labels[index] ?? '', color: palette[index % palette.length] })).filter((slice) => slice.value > 0);
      const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1;
      const cx = W / 2, cy = H / 2, radius = 118, inner = chart.type === 'doughnut' ? 90 : 0;
      let angle = -Math.PI / 2;
      for (const slice of slices) {
        const sweep = (slice.value / total) * Math.PI * 2;
        const end = angle + sweep;
        const large = sweep > Math.PI ? 1 : 0;
        const point = (r, a) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
        const d = slices.length === 1
          ? `M ${cx - radius} ${cy} a ${radius} ${radius} 0 1 0 ${radius * 2} 0 a ${radius} ${radius} 0 1 0 ${-radius * 2} 0` + (inner ? ` M ${cx - inner} ${cy} a ${inner} ${inner} 0 1 1 ${inner * 2} 0 a ${inner} ${inner} 0 1 1 ${-inner * 2} 0` : '')
          : `M ${point(radius, angle)} A ${radius} ${radius} 0 ${large} 1 ${point(radius, end)} ` + (inner ? `L ${point(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${point(inner, angle)} Z` : `L ${cx} ${cy} Z`);
        root.append(svg('path', { d, fill: slice.color, 'fill-rule': 'evenodd', class: 'visual-mark', stroke: 'var(--surface-1)', 'stroke-width': 1.5 }, title(`${slice.label}: ${money(slice.value, chart.unit)} (${Math.round(slice.value / total * 100)}%)`)));
        if (sweep > 0.3 && !inner) {
          const mid = angle + sweep / 2, r = inner ? (radius + inner) / 2 : radius * 0.64;
          root.append(svg('text', { x: cx + r * Math.cos(mid), y: cy + r * Math.sin(mid), 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'visual-slice-text' }, document.createTextNode(Math.round(slice.value / total * 100) + '%')));
        }
        angle = end;
      }
      if (inner && chart.unit !== '%') {
        root.append(svg('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'visual-total' }, document.createTextNode(money(total, chart.unit))));
        root.append(svg('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'visual-axis-text' }, document.createTextNode('total')));
      }
      wrap.append(legend(slices.map(({ label, color }) => ({ label, color }))));
      return wrap;
    }

    const margin = { left: 56, right: (chart.type === 'line' || chart.type === 'area') && chart.series.length > 1 && chart.series.length <= 4 ? 84 : 18, top: 14, bottom: chart.xLabel ? 52 : 38 };
    if (chart.yLabel) margin.left += 14;
    const plotW = W - margin.left - margin.right, plotH = H - margin.top - margin.bottom;
    let yMin, yMax, xScale = null;
    if (chart.type === 'scatter') {
      const xs = chart.series.flatMap((entry) => entry.points.map((point) => point[0]));
      const ys = chart.series.flatMap((entry) => entry.points.map((point) => point[1]));
      xScale = niceScale(Math.min(...xs), Math.max(...xs));
      const y = niceScale(Math.min(...ys), Math.max(...ys));
      yMin = y.start; yMax = y.end;
    } else {
      const all = chart.series.flatMap((entry) => entry.values.filter((value) => value !== null));
      const baseline = chart.type === 'line' && all.length ? [] : [0];
      const y = niceScale(Math.min(...baseline, ...all), Math.max(...baseline, ...all));
      yMin = y.start; yMax = y.end;
    }
    const yScale = niceScale(yMin, yMax);
    const sy = (value) => margin.top + plotH - ((value - yScale.start) / (yScale.end - yScale.start)) * plotH;
    const count = chart.labels.length;
    const sx = chart.type === 'scatter'
      ? (value) => margin.left + ((value - xScale.start) / (xScale.end - xScale.start)) * plotW
      : (index) => margin.left + (chart.type === 'bar' ? (index + 0.5) / count : count === 1 ? 0.5 : index / (count - 1)) * plotW;

    for (const tick of yScale.values) {
      root.append(svg('line', { x1: margin.left, x2: W - margin.right, y1: sy(tick), y2: sy(tick), class: tick === 0 ? 'visual-zero' : 'visual-grid' }));
      root.append(svg('text', { x: margin.left - 8, y: sy(tick), 'text-anchor': 'end', 'dominant-baseline': 'middle', class: 'visual-axis-text' }, document.createTextNode(money(tick, chart.unit && chart.unit.length <= 1 ? chart.unit : ''))));
    }
    if (chart.type === 'scatter') {
      for (const tick of xScale.values) {
        root.append(svg('text', { x: sx(tick), y: H - margin.bottom + 18, 'text-anchor': 'middle', class: 'visual-axis-text' }, document.createTextNode(money(tick))));
      }
    } else {
      const every = Math.ceil(count / Math.max(2, Math.floor(plotW / 70)));
      chart.labels.forEach((label, index) => {
        if (index % every) return;
        const text = label.length > 12 ? label.slice(0, 11) + '…' : label;
        root.append(svg('text', { x: sx(index), y: H - margin.bottom + 18, 'text-anchor': 'middle', class: 'visual-axis-text' }, document.createTextNode(text)));
      });
    }
    if (chart.xLabel) root.append(svg('text', { x: margin.left + plotW / 2, y: H - 8, 'text-anchor': 'middle', class: 'visual-axis-title' }, document.createTextNode(chart.xLabel)));
    if (chart.yLabel) root.append(svg('text', { transform: `translate(14 ${margin.top + plotH / 2}) rotate(-90)`, 'text-anchor': 'middle', class: 'visual-axis-title' }, document.createTextNode(chart.yLabel)));

    chart.series.forEach((entry, seriesIndex) => {
      const color = palette[seriesIndex % palette.length];
      if (chart.type === 'bar') {
        const group = plotW / count, bar = Math.min(34, (group * 0.62) / chart.series.length);
        entry.values.forEach((value, index) => {
          if (value === null) return;
          const x = margin.left + group * index + (group - bar * chart.series.length) / 2 + bar * seriesIndex;
          const y0 = sy(0), y1 = sy(value);
          root.append(svg('rect', { x, y: Math.min(y0, y1), width: Math.max(1, bar - 2), height: Math.max(1, Math.abs(y1 - y0)), rx: 1, fill: color, class: 'visual-mark' },
            title(`${chart.labels[index]}${chart.series.length > 1 ? ' · ' + entry.name : ''}: ${money(value, chart.unit)}`)));
        });
      } else if (chart.type === 'scatter') {
        for (const [x, y] of entry.points) {
          root.append(svg('circle', { cx: sx(x), cy: sy(y), r: 3.5, fill: color, 'fill-opacity': 0.85, class: 'visual-mark' }, title(`${entry.name}: (${money(x)}, ${money(y, chart.unit)})`)));
        }
      } else {
        const segments = [];
        let current = [];
        entry.values.forEach((value, index) => {
          if (value === null) { if (current.length) segments.push(current); current = []; } else current.push([sx(index), sy(value), index, value]);
        });
        if (current.length) segments.push(current);
        for (const segment of segments) {
          const line = segment.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(' ');
          if (chart.type === 'area') root.append(svg('path', { d: `${line} L ${segment.at(-1)[0].toFixed(1)} ${sy(Math.max(yScale.start, Math.min(0, yScale.end)))} L ${segment[0][0].toFixed(1)} ${sy(Math.max(yScale.start, Math.min(0, yScale.end)))} Z`, fill: color, 'fill-opacity': 0.1 }));
          root.append(svg('path', { d: line, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
          for (const [x, y, index, value] of segment) {
            root.append(svg('circle', { cx: x, cy: y, r: 6, class: 'visual-dot' },
              title(`${chart.labels[index]}${chart.series.length > 1 ? ' · ' + entry.name : ''}: ${money(value, chart.unit)}`)));
          }
        }
      }
    });
    const direct = (chart.type === 'line' || chart.type === 'area') && chart.series.length > 1 && chart.series.length <= 4;
    if (direct) {
      chart.series.forEach((entry, seriesIndex) => {
        const last = entry.values.findLastIndex((value) => value !== null);
        if (last < 0) return;
        root.append(svg('text', { x: sx(last) + 8, y: sy(entry.values[last]), 'dominant-baseline': 'middle', class: 'visual-end-label' }, document.createTextNode(entry.name.length > 14 ? entry.name.slice(0, 13) + '…' : entry.name)));
      });
    } else if (chart.series.length > 1) wrap.append(legend(chart.series.map((entry, index) => ({ label: entry.name, color: palette[index % palette.length] }))));
    return wrap;
  }

  // ------------------------------------------------------------------ slides
  function slideContent(slide) {
    const box = el('div', { class: 'slide-inner', 'data-layout': slide.layout });
    const put = (...nodes) => box.append(...nodes.filter(Boolean));
    const heading = (tag = 'h3') => slide.title ? el(tag, { text: slide.title }) : null;
    const bullets = () => slide.bullets.length ? el('ul', {}, ...slide.bullets.map((text) => el('li', { text }))) : null;
    const paragraph = () => slide.text ? el('p', { class: 'slide-text', text: slide.text }) : null;
    if (slide.layout === 'title') {
      put(el('h2', { text: slide.title }), slide.subtitle ? el('p', { class: 'slide-sub', text: slide.subtitle }) : null, paragraph());
    } else if (slide.layout === 'quote') {
      put(el('blockquote', { text: slide.text || slide.title }), slide.subtitle ? el('p', { class: 'slide-sub', text: '— ' + slide.subtitle }) : null);
    } else if (slide.layout === 'chart' && slide.chart) {
      put(heading(), el('div', { class: 'slide-chart' }, drawChart(slide.chart)));
    } else if (slide.layout === 'two-column') {
      put(heading(), el('div', { class: 'slide-columns' }, el('div', {}, bullets()), el('div', {}, slide.chart ? drawChart(slide.chart) : paragraph())));
    } else {
      put(heading(), slide.subtitle ? el('p', { class: 'slide-sub', text: slide.subtitle }) : null, bullets(), paragraph(), slide.chart ? el('div', { class: 'slide-chart' }, drawChart(slide.chart)) : null);
    }
    return box;
  }

  function renderSlides(spec) {
    let index = 0;
    let showNotes = false;
    const stage = el('div', { class: 'slide-stage' });
    const counter = el('span', { class: 'slide-counter' });
    const notes = el('p', { class: 'slide-notes', hidden: '' });
    const dots = el('div', { class: 'slide-dots' });
    const prev = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Previous slide', title: 'Previous (←)' }, icon('caret-left'));
    const next = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Next slide', title: 'Next (→)' }, icon('caret-right'));
    const notesButton = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Speaker notes', title: 'Speaker notes', 'aria-pressed': 'false' }, icon('note'));
    const fullscreen = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Present full screen', title: 'Present full screen' }, icon('presentation-chart'));
    const deck = el('div', { class: 'slide-deck', tabindex: '0' }, stage);
    const controls = el('div', { class: 'slide-controls' }, prev, counter, next, dots, notesButton, fullscreen);
    const wrap = el('div', { class: 'visual-slides' }, deck, controls, notes);
    spec.slides.forEach((_, position) => dots.append(el('button', { type: 'button', 'aria-label': 'Slide ' + (position + 1), onclick: () => go(position) })));

    function go(target) {
      index = Math.max(0, Math.min(spec.slides.length - 1, target));
      const slide = spec.slides[index];
      stage.replaceChildren(slideContent(slide));
      stage.dataset.layout = slide.layout;
      counter.textContent = `${index + 1} / ${spec.slides.length}`;
      prev.disabled = index === 0;
      next.disabled = index === spec.slides.length - 1;
      [...dots.children].forEach((dot, position) => dot.setAttribute('aria-current', String(position === index)));
      notes.textContent = slide.notes || 'No speaker notes for this slide.';
      notes.hidden = !showNotes;
    }
    prev.addEventListener('click', () => go(index - 1));
    next.addEventListener('click', () => go(index + 1));
    notesButton.addEventListener('click', () => {
      showNotes = !showNotes;
      notesButton.setAttribute('aria-pressed', String(showNotes));
      notes.hidden = !showNotes;
    });
    fullscreen.addEventListener('click', () => {
      if (document.fullscreenElement === deck) void document.exitFullscreen();
      else void deck.requestFullscreen?.().then(() => deck.focus()).catch(() => {});
    });
    deck.addEventListener('click', (event) => {
      if (document.fullscreenElement !== deck) return;
      go(index + (event.clientX < deck.clientWidth / 3 ? -1 : 1));
    });
    deck.addEventListener('keydown', (event) => {
      if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(event.key)) go(index + 1);
      else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(event.key)) go(index - 1);
      else if (event.key === 'Home') go(0);
      else if (event.key === 'End') go(spec.slides.length - 1);
      else if (event.key === 'n') notesButton.click();
      else return;
      event.preventDefault();
    });
    go(0);
    return wrap;
  }

  // Formulas in questions and answers are typeset with KaTeX, like in normal messages.
  function typesetMath(node) {
    try { window.renderMathInElement?.(node, { trust: false, maxExpand: 400, maxSize: 24, errorCallback: () => {} }); } catch { /* shown as plain text */ }
  }

  // ------------------------------------------------------------------ quiz
  const positionalOption = /\b(all|none|both)\s+of\s+the\s+above\b|\bwszystkie\s+powy[żz]sze\b|\b[żz]adn[ae]\s+z\s+powy[żz]szych\b|\bob[aeu]\s+powy[żz]sze\b|\b[A-F]\s+(?:and|or|i|lub)\s+[A-F]\b/i;

  function shuffleArray(list) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function shuffleQuestionOptions(item) {
    if (item.options.length < 2 || item.options.some((text) => positionalOption.test(text))) {
      return { ...item, options: [...item.options], answers: [...item.answers] };
    }
    const order = shuffleArray(item.options.map((_, i) => i));
    const correct = new Set(item.answers);
    const options = order.map((oldIndex) => item.options[oldIndex]);
    const remapped = [];
    order.forEach((oldIndex, newIndex) => {
      if (correct.has(oldIndex)) remapped.push(newIndex);
    });
    return { ...item, options, answers: remapped };
  }

  function shuffleQuestions(list) {
    if (list.length < 2) return list.map(shuffleQuestionOptions);
    const indexed = list.map((item, i) => ({ item, i }));
    const shuffled = shuffleArray(indexed);
    if (shuffled.every((entry, idx) => entry.i === idx)) {
      [shuffled[0], shuffled[1]] = [shuffled[1], shuffled[0]];
    }
    return shuffled.map((entry) => shuffleQuestionOptions(entry.item));
  }

  function renderQuiz(spec) {
    let questions = spec.questions.map((item) => ({ ...item, options: [...item.options], answers: [...item.answers] }));
    const total = questions.length;
    let position = 0;
    let summaryShown = false;
    const answers = [];                      // per question: the Set of chosen option indexes once answered
    const body = el('div', { class: 'quiz-body' });
    const progress = el('div', { class: 'quiz-progress' }, el('i'));
    const back = el('button', { type: 'button', class: 'quiz-nav', 'aria-label': 'Previous question' }, icon('caret-left'), 'Back');
    const next = el('button', { type: 'button', class: 'quiz-nav', 'aria-label': 'Next question' }, 'Next', icon('caret-right'));
    const controls = el('div', { class: 'quiz-controls' }, back, next);
    const wrap = el('div', { class: 'visual-quiz' }, progress, body);
    wrap.controls = controls;

    const isCorrect = (item, chosen) => chosen.size === item.answers.length && item.answers.every((answer) => chosen.has(answer));
    const scoreNow = () => answers.reduce((sum, chosen, index) => sum + (chosen && isCorrect(questions[index], chosen) ? 1 : 0), 0);

    function sync(onSummary) {
      back.disabled = position === 0 && !onSummary;
      next.disabled = onSummary || !answers[position];
      next.firstChild.textContent = position === total - 1 ? 'Results' : 'Next';
    }

    // Everything has a fixed place; answering only recolours rows and fills the reserved feedback line.
    function question() {
      summaryShown = false;
      const item = questions[position];
      const multiple = item.answers.length > 1;
      const chosen = answers[position] ? new Set(answers[position]) : new Set();
      let done = Boolean(answers[position]);
      progress.firstChild.style.width = (position / total * 100) + '%';
      const options = el('div', { class: 'quiz-options', role: multiple ? 'group' : 'radiogroup' });
      const feedback = el('div', { class: 'quiz-feedback', 'aria-live': 'polite' });
      const check = el('button', { type: 'button', class: 'action-button quiz-check', text: 'Check answer', disabled: '' });
      if (!multiple) check.hidden = true;
      const buttons = item.options.map((text, optionIndex) => {
        const button = el('button', { type: 'button', class: 'quiz-option', role: multiple ? 'checkbox' : 'radio', 'aria-checked': String(chosen.has(optionIndex)) },
          el('span', { class: 'quiz-key', text: String.fromCharCode(65 + optionIndex) }), el('span', { text }));
        button.addEventListener('click', () => {
          if (done) return;
          if (multiple) {
            if (chosen.has(optionIndex)) chosen.delete(optionIndex); else chosen.add(optionIndex);
            button.setAttribute('aria-checked', String(chosen.has(optionIndex)));
            check.disabled = chosen.size === 0;
          } else { chosen.add(optionIndex); finish(); }
        });
        return button;
      });
      options.append(...buttons);

      function finish() {
        done = true;
        answers[position] = new Set(chosen);
        reveal();
        sync(false);
      }
      function reveal() {
        const correct = isCorrect(item, chosen);
        buttons.forEach((button, optionIndex) => {
          button.disabled = true;
          button.setAttribute('aria-checked', String(chosen.has(optionIndex)));
          if (item.answers.includes(optionIndex)) button.dataset.state = 'correct';
          else if (chosen.has(optionIndex)) button.dataset.state = 'wrong';
        });
        feedback.dataset.correct = String(correct);
        // Chats saved earlier may hold "null" as the explanation. replaceChildren() would also print a bare null.
        const explanation = String(item.explanation ?? '').trim();
        feedback.replaceChildren(el('strong', { text: correct ? 'Correct.' : 'Not quite.' }));
        if (explanation && !/^(null|undefined)$/i.test(explanation)) feedback.append(el('span', { text: ' ' + explanation }));
        check.hidden = true;
      }
      check.addEventListener('click', () => { if (!done && chosen.size) finish(); });
      if (done) reveal();
      body.replaceChildren(el('p', { class: 'quiz-count', text: `Question ${position + 1} of ${total}` + (multiple ? ' · choose all that apply' : '') }),
        el('h4', { text: item.question }), options, feedback, check);
      typesetMath(body);
      sync(false);
    }

    function summary() {
      summaryShown = true;
      progress.firstChild.style.width = '100%';
      const score = scoreNow();
      const percent = Math.round(score / total * 100);
      const missed = questions.map((item, i) => i).filter((i) => !(answers[i] && isCorrect(questions[i], answers[i])));
      const letters = (chosen) => [...chosen].toSorted((x, y) => x - y).map((i) => String.fromCharCode(65 + i)).join(', ');
      const button = (label, iconName, handler, primary = false) => {
        const node = el('button', { type: 'button', class: 'action-button quiz-action' + (primary ? ' primary' : '') }, icon(iconName), label);
        node.addEventListener('click', () => handler(node));
        return node;
      };
      // The result as text for the chatbot: the score and only the mistakes, short. It does not ask for anything: what
      // happens next (explanations, a harder quiz) is the user's call.
      const clip = (text, length) => { const clean = String(text ?? '').replace(/\s+/g, ' ').trim(); return clean.length > length ? clean.slice(0, length - 1) + '…' : clean; };
      const resultText = () => [
        `I scored ${score} of ${total} points (${percent}%)${spec.title ? ' on the quiz "' + clip(spec.title, 80) + '"' : ''}.`,
        // The title may promise another number; this is what was really on screen.
        `Questions in this round: ${questions.length}, all shown to me.`,
        ...(missed.length ? ['My mistakes (' + missed.length + '), where my answer was wrong:'] : ['No mistakes.']),
        ...missed.map((i) => {
          const item = questions[i];
          const chosen = answers[i] ?? new Set();
          const pick = chosen.size ? `${letters(chosen)} (${clip([...chosen].toSorted((x, y) => x - y).map((o) => item.options[o]).join('; '), 70)})` : 'no answer';
          return `${i + 1}. ${clip(item.question, 140)} My wrong answer: ${pick}. Right answer: ${letters(new Set(item.answers))} (${clip(item.answers.map((o) => item.options[o]).join('; '), 70)})`;
        }),
      ].join(String.fromCharCode(10));
      // The result goes to the model with the user's next message, so "i jak?" needs no button.
      window.relayChatNote?.(wrap.id, 'Quiz result (the user just finished it in the chat): ' + resultText());
      const send = button('Send results to chat', 'paper-plane-tilt', (node) => {
        window.relayChatNote?.(wrap.id, '');
        if (typeof window.relayChatSend === 'function' && window.relayChatSend('Review my answers', resultText())) {
          node.disabled = true;
          node.replaceChildren(icon('check'), 'Sent');
        }
      }, true);
      const review = button('Review answers', 'list-magnifying-glass', () => { position = 0; question(); });
      const retryAll = button('Try again', 'arrow-counter-clockwise', () => {
        questions = shuffleQuestions(questions);
        position = 0;
        answers.length = 0;
        question();
      });
      const retryMissed = missed.length && missed.length < total ? button(`Retry missed (${missed.length})`, 'arrow-u-up-left', () => {
        for (const i of missed) {
          answers[i] = undefined;
          questions[i] = shuffleQuestionOptions(questions[i]);
        }
        position = missed[0];
        question();
      }) : null;
      body.replaceChildren(
        el('div', { class: 'quiz-score' }, el('strong', { text: `${score} / ${total}` }), el('span', { text: `${percent}% correct` })),
        el('p', { class: 'quiz-summary-line', text: percent === 100 ? 'Perfect score.' : percent >= 70 ? 'Well done.' : percent >= 40 ? 'Getting there. Review the ones you missed.' : 'Worth another go.' }),
        el('ol', { class: 'quiz-review' }, ...questions.map((item, i) => {
          const ok = answers[i] && isCorrect(item, answers[i]);
          const row = el('li', { 'data-correct': String(Boolean(ok)), tabindex: '0', role: 'button', title: 'Show this question with the answers' }, icon(ok ? 'check-circle' : 'x-circle'), el('span', { text: item.question }));
          const open = () => { position = i; question(); };
          row.addEventListener('click', open);
          row.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
          return row;
        })),
        el('div', { class: 'quiz-actions' }, send, review, ...(retryMissed ? [retryMissed] : []), retryAll));
      typesetMath(body);
      sync(true);
    }

    back.addEventListener('click', () => {
      if (summaryShown) { position = total - 1; question(); } else if (position > 0) { position--; question(); }
    });
    next.addEventListener('click', () => {
      if (!answers[position]) return;
      position++;
      position < total ? question() : (position = total - 1, summary());
    });
    question();
    wrap.id = 'quiz-' + ++quizCount;
    return wrap;
  }

  // A quiz folds down to its header, by the arrow or by itself once it has been scrolled out of sight. Folding only
  // hides the body, so the answers and the current question stay as they were.
  let quizCount = 0;
  const quizFolds = new WeakMap();           // card -> { seen, set(open) }
  const quizWatcher = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const { target } of entries) {
      const fold = quizFolds.get(target);
      const view = target.closest('#chat-log')?.getBoundingClientRect();
      // Hidden or taken out of the page (another tab, mode or chat) is not scrolling away: it must be seen again first.
      if (!view?.height || !target.getClientRects().length) { fold.seen = false; continue; }
      const box = target.getBoundingClientRect();
      if (box.bottom > view.top && box.top < view.bottom) fold.seen = true;
      else if (fold.seen) { fold.seen = false; fold.set(false); }
    }
  }) : null;

  function foldableQuiz(card, body) {
    const toggle = el('button', { type: 'button', class: 'quiz-toggle', 'aria-expanded': 'true', 'aria-controls': body.id, 'aria-label': 'Quiz questions', title: 'Collapse quiz' });
    const set = (open, byUser = false) => {
      if (Boolean(body.hidden) !== open) return;
      const change = () => {
        // Focus inside a body that disappears would be lost.
        if (!open && body.contains(document.activeElement)) toggle.focus({ preventScroll: true });
        body.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.title = open ? 'Collapse quiz' : 'Expand quiz';
      };
      if (window.relayChatKeepPlace) window.relayChatKeepPlace(card, change, byUser); else change();
    };
    toggle.addEventListener('click', () => set(Boolean(body.hidden), true));
    // Back and Next work on a folded quiz too, so they open it to show where they went.
    body.controls.addEventListener('click', () => set(true, true));
    card.querySelector(':scope > header').prepend(toggle);
    quizFolds.set(card, { seen: false, set });
    quizWatcher?.observe(card);
  }

  // ------------------------------------------------------------------ diagrams
  // Width of a text in the 12.5px UI font, close enough for sizing boxes.
  const textWidth = (text, size = 12.5) => text.length * size * 0.56;
  function wrapText(text, max) {
    const lines = [];
    let line = '';
    for (const word of text.split(' ')) {
      if (line && (line + ' ' + word).length > max) { lines.push(line); line = word; } else line = line ? line + ' ' + word : word;
    }
    if (line) lines.push(line);
    return lines;
  }

  function renderLayers(spec) {
    const list = el('ol', { class: 'visual-layers' });
    spec.layers.forEach((layer, index) => {
      list.append(el('li', {}, el('span', { class: 'layer-index', text: String(spec.layers.length - index) }),
        el('div', { class: 'layer-main' }, el('strong', { text: layer.title }), layer.description ? el('p', { text: layer.description }) : null,
          layer.items?.length ? el('div', { class: 'layer-items' }, ...layer.items.map((item) => el('span', { text: item }))) : null)));
    });
    return list;
  }

  function renderTimeline(spec) {
    return el('ol', { class: 'visual-timeline' }, ...spec.events.map((event) => el('li', {},
      el('span', { class: 'timeline-date', text: event.date }), el('div', {}, el('strong', { text: event.title }), event.description ? el('p', { text: event.description }) : null))));
  }

  function renderTable(spec) {
    return el('div', { class: 'visual-table' }, el('table', {},
      el('thead', {}, el('tr', {}, ...spec.columns.map((column) => el('th', { text: column })))),
      el('tbody', {}, ...spec.rows.map((row) => el('tr', {}, ...spec.columns.map((_, i) => el('td', { text: row[i] ?? '' })))))));
  }

  // Tree / mind map: root on the left, children to the right, elbow connectors.
  function renderTree(spec) {
    const rowH = 38, colW = 196, boxW = 170, boxH = 28;
    let leaf = 0;
    const nodes = [];
    const links = [];
    (function place(node, depth) {
      const kids = (node.children ?? []).map((child) => place(child, depth + 1));
      const y = kids.length ? (kids[0].y + kids.at(-1).y) / 2 : leaf++ * rowH;
      const placed = { label: node.label, depth, y };
      nodes.push(placed);
      for (const kid of kids) links.push([placed, kid]);
      return placed;
    })(spec.root, 0);
    const depth = Math.max(...nodes.map((node) => node.depth));
    const W = depth * colW + boxW + 4, H = Math.max(leaf, 1) * rowH + 4;
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'visual-svg visual-tree', role: 'img', 'aria-label': 'tree diagram' });
    root.style.maxWidth = Math.max(W, 360) + 'px';
    for (const [from, to] of links) {
      const x1 = from.depth * colW + boxW, y1 = from.y + boxH / 2 + 2, x2 = to.depth * colW, y2 = to.y + boxH / 2 + 2, mid = x1 + (x2 - x1) / 2;
      root.append(svg('path', { d: `M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`, fill: 'none', class: 'tree-link' }));
    }
    for (const node of nodes) {
      const label = node.label.length > 24 ? node.label.slice(0, 23) + '…' : node.label;
      root.append(svg('g', { transform: `translate(${node.depth * colW} ${node.y + 2})`, class: node.depth === 0 ? 'tree-node root' : 'tree-node' },
        svg('rect', { width: boxW, height: boxH, rx: 3 }, title(node.label)),
        svg('text', { x: 10, y: boxH / 2, 'dominant-baseline': 'middle' }, document.createTextNode(label))));
    }
    return el('div', { class: 'visual-diagram' }, root);
  }

  // Flowchart: longest-path layers, barycentre ordering, straight and curved connectors.
  function renderFlow(spec) {
    const right = spec.direction === 'right';
    const byId = new Map(spec.nodes.map((node) => {
      const lines = wrapText(node.label, 22);
      const detail = node.detail ? wrapText(node.detail, 26).slice(0, 2) : [];
      const w = Math.max(96, Math.min(190, Math.max(...lines.map((line) => textWidth(line, 13)), ...detail.map((line) => textWidth(line, 11))) + 32));
      const h = 24 + lines.length * 17 + detail.length * 15;
      return [node.id, { ...node, lines, detail, w: node.shape === 'decision' ? w + 24 : w, h: node.shape === 'decision' ? h + 14 : h, layer: 0, order: 0 }];
    }));
    // drop back edges (cycles) for layering
    const out = new Map([...byId.keys()].map((id) => [id, []]));
    const state = new Map();
    const forward = [];
    const back = [];
    const visit = (id) => {
      state.set(id, 1);
      for (const edge of spec.edges.filter((candidate) => candidate.from === id)) {
        if (state.get(edge.to) === 1) back.push(edge);
        else { forward.push(edge); if (!state.get(edge.to)) visit(edge.to); }
      }
      state.set(id, 2);
    };
    for (const id of byId.keys()) if (!state.get(id)) visit(id);
    for (const edge of forward) out.get(edge.from).push(edge.to);
    const indegree = new Map([...byId.keys()].map((id) => [id, 0]));
    for (const edge of forward) indegree.set(edge.to, indegree.get(edge.to) + 1);
    const queue = [...byId.keys()].filter((id) => !indegree.get(id));
    while (queue.length) {
      const id = queue.shift();
      for (const to of out.get(id)) {
        byId.get(to).layer = Math.max(byId.get(to).layer, byId.get(id).layer + 1);
        indegree.set(to, indegree.get(to) - 1);
        if (!indegree.get(to)) queue.push(to);
      }
    }
    const layers = [];
    for (const node of byId.values()) (layers[node.layer] ??= []).push(node);
    const rows = layers.filter(Boolean);
    rows.forEach((row) => row.forEach((node, i) => { node.order = i; }));
    for (let sweep = 0; sweep < 3; sweep++) {
      for (let r = 1; r < rows.length; r++) {
        for (const node of rows[r]) {
          const parents = forward.filter((edge) => edge.to === node.id).map((edge) => byId.get(edge.from).order);
          node.bary = parents.length ? parents.reduce((sum, value) => sum + value, 0) / parents.length : node.order;
        }
        rows[r].sort((a, b) => a.bary - b.bary).forEach((node, i) => { node.order = i; });
      }
    }
    const gapMain = 54, gapCross = 26, pad = 14;
    const main = (node) => right ? node.w : node.h;
    const cross = (node) => right ? node.h : node.w;
    const crossSize = rows.map((row) => row.reduce((sum, node) => sum + cross(node), 0) + gapCross * (row.length - 1));
    const total = Math.max(...crossSize);
    let cursor = pad;
    rows.forEach((row, r) => {
      const thickness = Math.max(...row.map(main));
      let c = pad + (total - crossSize[r]) / 2;
      for (const node of row) {
        const mainPos = cursor + (thickness - main(node)) / 2;
        node.x = right ? mainPos : c;
        node.y = right ? c : mainPos;
        c += cross(node) + gapCross;
      }
      cursor += thickness + gapMain;
    });
    const W = (right ? cursor - gapMain : total) + pad * 2 - (right ? 0 : 0) + (right ? 0 : 0);
    const H = (right ? total : cursor - gapMain) + pad * 2;
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'visual-svg visual-flow', role: 'img', 'aria-label': 'flow diagram' });
    root.style.maxWidth = Math.max(W, 360) + 'px';
    const defs = svg('defs', {}, svg('marker', { id: 'flow-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'flow-arrowhead' })));
    root.append(defs);
    const port = (node, side) => right
      ? (side === 'out' ? [node.x + node.w, node.y + node.h / 2] : [node.x, node.y + node.h / 2])
      : (side === 'out' ? [node.x + node.w / 2, node.y + node.h] : [node.x + node.w / 2, node.y]);
    const drawEdge = (edge, isBack) => {
      const a = byId.get(edge.from), b = byId.get(edge.to);
      let d, labelAt;
      if (isBack || a.layer >= b.layer) {
        const [x1, y1] = right ? [a.x + a.w / 2, a.y] : [a.x + a.w, a.y + a.h / 2];
        const [x2, y2] = right ? [b.x + b.w / 2, b.y] : [b.x + b.w, b.y + b.h / 2];
        const off = 34;
        d = right ? `M ${x1} ${y1} C ${x1} ${y1 - off}, ${x2} ${y2 - off}, ${x2} ${y2}` : `M ${x1} ${y1} C ${x1 + off} ${y1}, ${x2 + off} ${y2}, ${x2} ${y2}`;
        labelAt = right ? [(x1 + x2) / 2, Math.min(y1, y2) - off * 0.7] : [Math.max(x1, x2) + off * 0.7, (y1 + y2) / 2];
      } else {
        const [x1, y1] = port(a, 'out'), [x2, y2] = port(b, 'in');
        const k = right ? Math.max(24, (x2 - x1) / 2) : Math.max(24, (y2 - y1) / 2);
        d = right ? `M ${x1} ${y1} C ${x1 + k} ${y1}, ${x2 - k} ${y2}, ${x2} ${y2}` : `M ${x1} ${y1} C ${x1} ${y1 + k}, ${x2} ${y2 - k}, ${x2} ${y2}`;
        labelAt = [(x1 + x2) / 2, (y1 + y2) / 2];
      }
      root.append(svg('path', { d, fill: 'none', class: isBack ? 'flow-edge back' : 'flow-edge', 'marker-end': 'url(#flow-arrow)' }));
      if (edge.label) {
        const w = textWidth(edge.label, 11) + 10;
        root.append(svg('rect', { x: labelAt[0] - w / 2, y: labelAt[1] - 8, width: w, height: 16, rx: 3, class: 'flow-label-bg' }),
          svg('text', { x: labelAt[0], y: labelAt[1], 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'flow-label' }, document.createTextNode(edge.label)));
      }
    };
    for (const edge of forward) drawEdge(edge, false);
    for (const edge of back) drawEdge(edge, true);
    for (const node of byId.values()) {
      const g = svg('g', { class: 'flow-node ' + node.shape, transform: `translate(${node.x} ${node.y})` });
      if (node.shape === 'decision') g.append(svg('polygon', { points: `${node.w / 2},0 ${node.w},${node.h / 2} ${node.w / 2},${node.h} 0,${node.h / 2}` }));
      else g.append(svg('rect', { width: node.w, height: node.h, rx: node.shape === 'start' ? node.h / 2 : 4 }));
      const textTop = (node.h - (node.lines.length * 17 + node.detail.length * 15)) / 2;
      node.lines.forEach((line, i) => g.append(svg('text', { x: node.w / 2, y: textTop + 12 + i * 17, 'text-anchor': 'middle', class: 'flow-title' }, document.createTextNode(line))));
      node.detail.forEach((line, i) => g.append(svg('text', { x: node.w / 2, y: textTop + node.lines.length * 17 + 11 + i * 15, 'text-anchor': 'middle', class: 'flow-detail' }, document.createTextNode(line))));
      g.append(title(node.label + (node.detail ? ' — ' + node.detail : '')));
      root.append(g);
    }
    return el('div', { class: 'visual-diagram' }, root);
  }

  // ------------------------------------------------------------------ html
  // Free-form visuals written by the AI as HTML, CSS and inline SVG. They are cleaned (no scripts, forms, links or
  // outside files) and drawn inside a shadow root, so their styles cannot touch the app and the app's styles do not
  // touch them. There is no card or border around them: they sit in the chat like the text does.
  const htmlForbidden = ['script', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'option', 'link', 'meta',
    'base', 'audio', 'video', 'source', 'track', 'img', 'picture', 'canvas', 'dialog', 'foreignobject'];
  const htmlBaseStyle = `
    :host { display: block; color: var(--v-fg); font: inherit; line-height: 1.45; }
    *, *::before, *::after { box-sizing: border-box; }
    svg { max-width: 100%; height: auto; }
    table { border-collapse: collapse; }
    a { color: inherit; text-decoration: none; }`;
  function sanitizeVisualHtml(source) {
    const fragment = DOMPurify.sanitize(source, {
      USE_PROFILES: { html: true, svg: true, svgFilters: true },
      FORBID_TAGS: htmlForbidden,
      FORBID_ATTR: ['src', 'srcset', 'action', 'formaction', 'ping', 'target', 'rel'],
      // A <style> at the very start would otherwise be parsed into <head> and lost.
      FORCE_BODY: true,
      ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: true, RETURN_DOM_FRAGMENT: true,
    });
    // Only references to the visual itself (SVG <use href="#id">) may stay; every other link is dropped.
    for (const node of fragment.querySelectorAll('[href], [xlink\\:href]')) {
      for (const name of ['href', 'xlink:href']) {
        const value = node.getAttribute(name);
        if (value !== null && !value.startsWith('#')) node.removeAttribute(name);
      }
    }
    return fragment;
  }
  function renderHtml(spec) {
    const host = el('div', { class: 'visual-html', role: 'group' });
    if (spec.title) host.setAttribute('aria-label', spec.title);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(el('style', { text: htmlBaseStyle }), sanitizeVisualHtml(spec.html));
    return host;
  }

  // A free-form visual that is wider than the text column is not squeezed into a scrolling strip: it takes the width it
  // needs, up to the whole chat area, and sits centered on the column. Only a visual wider than the whole area scrolls.
  const maxVisualWidth = 960;
  function fitVisual(host) {
    const column = host.parentElement?.clientWidth ?? 0;
    const area = document.getElementById('chat-log')?.clientWidth ?? 0;
    if (!column || !area) return;
    host.style.marginLeft = '0';
    host.style.width = 'max-content';
    const natural = Math.ceil(Math.max(host.scrollWidth, host.getBoundingClientRect().width));
    // Wider than the text column, but never wider than 960px: a visual that wants more is squeezed to that (or scrolls).
    const width = Math.min(Math.max(natural, column), Math.max(column, Math.min(area - 16, maxVisualWidth)));
    host.style.width = width + 'px';
    host.style.marginLeft = (column - width) / 2 + 'px';
  }
  function fitAll() {
    for (const host of document.querySelectorAll('#chat-log .visual-html')) fitVisual(host);
  }
  const chatArea = document.getElementById('chat-log');
  if (chatArea) new ResizeObserver(() => requestAnimationFrame(fitAll)).observe(chatArea);

  // Pictures from the web: every tile has the same shape, so the subjects are compared at one scale.
  function renderGallery(spec) {
    return el('div', { class: 'visual-gallery' }, ...spec.images.map((image) => {
      const picture = el('img', { alt: image.caption || 'Picture', loading: 'lazy', decoding: 'async' });
      picture.src = image.src;
      return el('figure', {}, picture, el('figcaption', {}, el('strong', { text: image.caption }), image.credit ? el('small', { text: image.credit, title: image.source || image.credit }) : ''));
    }));
  }

  const labels = { gallery: ['images', 'Pictures'], chart: ['chart-bar', 'Chart'], slides: ['presentation-chart', 'Presentation'], quiz: ['question', 'Quiz'], layers: ['stack', 'Layers'], flow: ['flow-arrow', 'Diagram'], tree: ['tree-structure', 'Diagram'], timeline: ['clock', 'Timeline'], table: ['table', 'Table'] };
  function render(spec) {
    // Free-form HTML is not put in a card: it is drawn straight into the chat.
    if (spec.kind === 'html') return renderHtml(spec);
    const [iconName, kindLabel] = labels[spec.kind] ?? labels.chart;
    const builders = { slides: renderSlides, quiz: renderQuiz, layers: renderLayers, flow: renderFlow, tree: renderTree, timeline: renderTimeline, table: renderTable, gallery: renderGallery };
    const body = builders[spec.kind] ? builders[spec.kind](spec) : drawChart(spec.chart);
    const card = el('section', { class: 'visual-card', 'data-kind': spec.kind },
      el('header', {}, icon(iconName), el('strong', { text: spec.title || kindLabel }), body.controls ?? el('small', { text: kindLabel + (spec.kind === 'slides' ? ` · ${spec.slides.length} slides` : '') })),
      body);
    if (spec.kind === 'quiz') foldableQuiz(card, body);
    return card;
  }

  // Puts a visual under a message, creating the stack on first use.
  function attach(row, spec) {
    let stack = row.querySelector(':scope > .visual-stack');
    if (!stack) {
      stack = el('div', { class: 'visual-stack' });
      (row.querySelector(':scope > .generated-images') ?? row.querySelector('.message-body')).after(stack);
    }
    stack.append(render(spec));
    const added = stack.lastElementChild;
    if (added.classList.contains('visual-html')) requestAnimationFrame(() => fitVisual(added));
    return added;
  }

  window.relayVisuals = { render, attach, fit: fitAll };
})();
