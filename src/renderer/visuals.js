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

  function themePalette() {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    const pick = (name, fallback) => root.getPropertyValue(name).trim() || fallback;
    const bg = pick('--surface-1', '#26262a');
    const bg2 = pick('--surface-2', '#2b2b30');
    return {
      scheme: document.documentElement.hasAttribute('data-light') ? 'light' : 'dark',
      flat: document.documentElement.hasAttribute('data-flat'),
      fg: body.color || pick('--text', '#e8e8ea'),
      workspace: pick('--workspace-bg', bg),
      bg,
      bg2,
      bg3: pick('--surface-3', '#323238'),
      hover: pick('--surface-hover', bg2),
      muted: pick('--text-muted', '#9a9aa2'),
      line: pick('--line', '#34343a'),
      lineStrong: pick('--line-strong', '#414148'),
      accent: pick('--accent', '#5b8cff'),
      accentInk: pick('--accent-ink', '#ffffff'),
    };
  }
  function themeVarsCss(p = themePalette()) {
    return `:root{color-scheme:${p.scheme};--v-fg:${p.fg};--v-muted:${p.muted};--v-line:${p.line};--v-line-strong:${p.lineStrong};--v-workspace:${p.workspace};--v-surface:${p.bg};--v-surface-2:${p.bg2};--v-surface-3:${p.bg3};--v-hover:${p.hover};--v-accent:${p.accent};--v-accent-ink:${p.accentInk};--bg:${p.bg};--workspace-bg:${p.workspace};--surface-1:${p.bg};--surface-2:${p.bg2};--surface-3:${p.bg3};--surface-hover:${p.hover};--text:${p.fg};--text-muted:${p.muted};--line:${p.line};--line-strong:${p.lineStrong};--accent:${p.accent};--accent-ink:${p.accentInk};}`;
  }
  const parseCssColor = (tok) => {
    const s = tok.trim();
    if (s[0] === '#') {
      const hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16), g = parseInt(hex[1] + hex[1], 16), b = parseInt(hex[2] + hex[2], 16);
        const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
        return [r, g, b, a];
      }
      if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
        const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return [r, g, b, a];
      }
      return null;
    }
    const m = s.match(/^rgba?\(\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)(?:\s*[,\/]\s*([\d.]+%?))?\s*\)$/i);
    if (!m) return null;
    const ch = (v) => v.endsWith('%') ? Math.round(parseFloat(v) * 2.55) : parseFloat(v);
    const alpha = m[4] == null ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    return [ch(m[1]), ch(m[2]), ch(m[3]), Math.max(0, Math.min(1, alpha))];
  };
  const rgbToHsl = (r, g, b) => {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), d = max - min;
    const l = (max + min) / 2;
    if (!d) return [0, 0, l];
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = (max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4) * 60;
    return [h, s, l];
  };
  const mixVar = (v, a) => a >= 0.99 ? v : `color-mix(in srgb, ${v} ${Math.round(a * 100)}%, transparent)`;
  const isSlopNavy = (h, s, l) => h >= 195 && h <= 252 && s >= 0.12 && s <= 0.85 && l <= 0.32;
  const isSlopSlateText = (h, s, l) => h >= 200 && h <= 235 && s >= 0.08 && s <= 0.45 && l >= 0.36;
  const isSlopSky = (h, s, l) => h >= 186 && h <= 218 && s >= 0.65 && l >= 0.40 && l <= 0.78;
  function deSlopColorToken(tok, role) {
    const c = parseCssColor(tok);
    if (!c) return tok;
    const [r, g, b, a] = c;
    if (a <= 0.01) return tok;
    const [h, s, l] = rgbToHsl(r, g, b);
    if (isSlopNavy(h, s, l)) {
      if (role === 'border') return mixVar(l >= 0.22 ? 'var(--v-line-strong)' : 'var(--v-line)', a);
      if (role === 'text') return tok;
      return mixVar(l <= 0.095 ? 'var(--v-workspace)' : l <= 0.155 ? 'var(--v-surface)' : l <= 0.22 ? 'var(--v-surface-2)' : 'var(--v-surface-3)', a);
    }
    if (role === 'text' && isSlopSlateText(h, s, l)) return mixVar(l >= 0.72 ? 'var(--v-fg)' : 'var(--v-muted)', a);
    if (isSlopSky(h, s, l)) {
      if (role === 'border' && a < 0.7) return mixVar('var(--v-accent)', Math.min(0.65, Math.max(0.28, a)));
      return mixVar('var(--v-accent)', a);
    }
    return tok;
  }
  const splitShadowLayers = (val) => {
    const out = [];
    let cur = '', depth = 0;
    for (let i = 0; i < val.length; i++) {
      const ch = val[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  function deSlopCss(cssText) {
    const colorRe = /rgba?\(\s*[^)]+\)|#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/gi;
    return String(cssText ?? '').replace(/([a-zA-Z_-][a-zA-Z0-9_-]*)\s*:\s*([^;{}]+)/g, (full, rawProp, rawVal) => {
      const prop = rawProp.toLowerCase();
      if (prop.startsWith('--v-') || /url\(/i.test(rawVal)) return full;
      if (prop === 'box-shadow' || prop === 'text-shadow') {
        const kept = splitShadowLayers(rawVal).filter((layer) => {
          const colors = layer.match(colorRe) || [];
          const hasNeon = colors.some((tok) => {
            const c = parseCssColor(tok);
            if (!c || c[3] <= 0.01) return false;
            const [h, s] = rgbToHsl(c[0], c[1], c[2]);
            return h >= 185 && h <= 245 && s >= 0.42;
          });
          return !hasNeon;
        });
        return `${rawProp}: ${kept.length ? kept.join(', ') : 'none'}`;
      }
      const role = /^(?:border|outline)/.test(prop) || /line|border/.test(prop)
        ? 'border'
        : /^color$/.test(prop) || /text|fg|ink|muted/.test(prop)
          ? 'text'
          : /^(?:background|--.*(?:bg|surface|card|panel|canvas|track|pill))/.test(prop)
            ? 'bg'
            : 'other';
      if ((prop === 'background' || prop === 'background-image') && /gradient\(/i.test(rawVal)) {
        const colors = rawVal.match(colorRe) || [];
        if (colors.length && colors.every((tok) => {
          const c = parseCssColor(tok);
          if (!c) return false;
          if (c[3] <= 0.02) return true;
          const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
          return isSlopNavy(h, s, l);
        })) {
          const avgL = colors.reduce((acc, tok) => {
            const c = parseCssColor(tok);
            return c && c[3] > 0.02 ? acc + rgbToHsl(c[0], c[1], c[2])[2] : acc;
          }, 0) / Math.max(1, colors.filter((tok) => (parseCssColor(tok)?.[3] ?? 0) > 0.02).length);
          return `${rawProp}: ${avgL <= 0.095 ? 'var(--v-workspace)' : 'var(--v-surface)'}`;
        }
      }
      return `${rawProp}: ${rawVal.replace(colorRe, (tok) => deSlopColorToken(tok, role))}`;
    });
  }
  function harmonizeVisualHtml(html) {
    const parts = String(html ?? '').split(/(<script\b[^>]*>[\s\S]*?<\/script>)/gi);
    for (let i = 0; i < parts.length; i += 2) {
      parts[i] = parts[i]
        .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, body, c) => a + deSlopCss(body) + c)
        .replace(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi, (_, a, q, body) => a + q + deSlopCss(body) + q);
    }
    return parts.join('');
  }
  function interactiveDoc(html, id) {
    const p = themePalette();
    const vars = themeVarsCss(p);
    const cleanHtml = harmonizeVisualHtml(html);
    const fontCss = `@font-face{font-family:'DM Sans Variable';font-style:normal;font-display:swap;font-weight:100 1000;src:url(/__relay/fonts/dm-sans-latin-ext-wght-normal.woff2) format('woff2-variations');unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;}@font-face{font-family:'DM Sans Variable';font-style:normal;font-display:swap;font-weight:100 1000;src:url(/__relay/fonts/dm-sans-latin-wght-normal.woff2) format('woff2-variations');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}`;
    const baseCss = `
*{box-sizing:border-box}
html,body{margin:0!important;padding:0!important;background:transparent!important;background-image:none!important;border:0!important;box-shadow:none!important;min-height:0!important;height:auto!important;color:var(--v-fg);font:500 14px/1.5 'DM Sans Variable','Segoe UI',system-ui,sans-serif;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;overflow-x:hidden!important}
::-webkit-scrollbar{width:6px;height:6px}::-webkit-scrollbar-thumb{background:var(--v-line-strong);border-radius:99px}::-webkit-scrollbar-track{background:transparent}
label,button,strong,b,h1,h2,h3,h4{font-weight:600}
input[type="range"]{-webkit-appearance:none;appearance:none;height:4px;border-radius:99px;background:var(--v-line-strong);accent-color:var(--v-accent);cursor:pointer;outline:none}
input[type="range"]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:13px;height:13px;border-radius:50%;background:var(--v-accent);border:2px solid var(--v-surface);cursor:pointer}
input[type="range"]:focus,input[type="range"]:focus-visible{outline:none}
input[type="checkbox"],input[type="radio"]{accent-color:var(--v-accent);cursor:pointer}
button,select,input[type="number"],input[type="text"]{font:600 13px/1.3 'DM Sans Variable','Segoe UI',system-ui,sans-serif;color:var(--v-fg);background:var(--v-surface-2);border:1px solid var(--v-line);border-radius:8px;padding:5px 10px;transition:background-color 120ms ease,border-color 120ms ease}
input[type="number"],input[type="text"],select{background:var(--v-workspace);font-variant-numeric:tabular-nums}
button{cursor:pointer}button:hover{background:var(--v-hover);border-color:var(--v-line-strong)}
button:focus-visible,select:focus-visible,input:focus-visible{outline:1px solid var(--v-accent);outline-offset:1px}
canvas,svg{max-width:100%;display:block}
.vi-reveal{opacity:0;transition:opacity 220ms cubic-bezier(.22,.8,.3,1)}
.vi-reveal.vi-in{opacity:1}
.vi-err{margin:8px 0;padding:8px 12px;border:1px solid #ef444466;border-radius:8px;background:#ef44441a;color:#fca5a5;font:12.5px/1.4 monospace}
@media (prefers-reduced-motion:reduce){.vi-reveal{opacity:1;transition:none}}`;
    const forceCss = `html,body{margin:0!important;padding:0!important;background:transparent!important;background-image:none!important;border:0!important;box-shadow:none!important;min-height:0!important;height:auto!important;overflow-x:hidden!important;overflow-y:hidden!important}`;
    const themeObj = JSON.stringify(p);
    const headScript = '<script>(function(){var id=' + JSON.stringify(id) + ';window.RELAY_THEME=' + themeObj + ';var last=0,lastRad=-1;["localStorage","sessionStorage"].forEach(function(k){try{var s=window[k];if(!s)throw 0;s.getItem("__t");}catch(_){var mem={};try{Object.defineProperty(window,k,{configurable:true,value:{getItem:function(n){return Object.prototype.hasOwnProperty.call(mem,n)?mem[n]:null;},setItem:function(n,v){mem[n]=String(v);},removeItem:function(n){delete mem[n];},clear:function(){mem={};},key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}}});}catch(__){}}});function polish(){var b=document.body;if(!b)return;var fc=document.getElementById("relay-force-css");if(fc&&fc.parentElement!==b)b.appendChild(fc);var nodes=[].slice.call(b.querySelectorAll("div,section,main,aside,nav,article"));for(var pass=0;pass<2;pass++){nodes.forEach(function(el){if(el.clientHeight<48)return;var cs=getComputedStyle(el);if((cs.overflowY==="hidden"||cs.overflow==="hidden")&&el.scrollHeight>el.clientHeight+6){var er=el.getBoundingClientRect();var hasCanvas=!!el.querySelector("canvas");var uiOverflow=false;if(!hasCanvas){uiOverflow=true;}else{var ui=el.querySelectorAll("input,button,select,textarea,label,h1,h2,h3,h4,p,aside,section,.panel,.card,li,table");for(var j=0;j<ui.length;j++){var uc=getComputedStyle(ui[j]);if(uc.position==="fixed"||uc.position==="absolute")continue;if(ui[j].getBoundingClientRect().bottom>er.bottom+4){uiOverflow=true;break;}}}if(uiOverflow){el.style.setProperty("height","auto","important");el.style.setProperty("max-height","none","important");el.style.setProperty("overflow","visible","important");if(hasCanvas&&er.height>120)el.style.setProperty("min-height",Math.ceil(er.height)+"px","important");}}});}var top=[].slice.call(b.children).filter(function(el){return el.tagName!=="SCRIPT"&&el.tagName!=="STYLE"&&!el.classList.contains("vi-err");});while(top.length===1){var root=top[0];if(/^(CANVAS|SVG|TABLE)$/.test(root.tagName))break;var kids=[].slice.call(root.children).filter(function(el){return el.tagName!=="SCRIPT"&&el.tagName!=="STYLE";});var rcs=getComputedStyle(root);var hasBorder=parseFloat(rcs.borderTopWidth)>=0.5&&parseFloat(rcs.borderLeftWidth)>=0.5;if(kids.length===1&&!/^(CANVAS|SVG)$/.test(kids[0].tagName)){var ccs=getComputedStyle(kids[0]);if(parseFloat(ccs.borderTopWidth)>=0.5||parseFloat(rcs.minHeight)>=window.innerHeight-20){root.style.setProperty("border","0","important");root.style.setProperty("box-shadow","none","important");root.style.setProperty("background","transparent","important");root.style.setProperty("background-image","none","important");root.style.setProperty("padding","0","important");root.style.setProperty("margin","0","important");root.style.setProperty("min-height","0","important");root.style.setProperty("height","auto","important");top=kids;continue;}}var bordered=0;kids.forEach(function(k){var kcs=getComputedStyle(k);if(parseFloat(kcs.borderTopWidth)>=0.5&&parseFloat(kcs.borderLeftWidth)>=0.5&&parseFloat(kcs.borderRadius)>=4)bordered++;});if(hasBorder&&bordered>=2){root.style.setProperty("border","0","important");root.style.setProperty("box-shadow","none","important");root.style.setProperty("background","transparent","important");root.style.setProperty("background-image","none","important");root.style.setProperty("border-radius","0","important");root.style.setProperty("padding","0","important");root.style.setProperty("min-height","0","important");if((rcs.display==="flex"||rcs.display==="grid")&&!(parseFloat(rcs.gap)>0))root.style.setProperty("gap","12px","important");lastRad=0;parent.postMessage({type:"relay-visual-radius",id:id,radius:0},"*");}else{if(parseFloat(rcs.minHeight)>=window.innerHeight-20)root.style.setProperty("min-height","0","important");var rad=parseFloat(rcs.borderTopLeftRadius)||0;if(rad>10){root.style.setProperty("border-radius","10px","important");rad=10;}var targetRad=(hasBorder||rcs.backgroundColor!=="rgba(0, 0, 0, 0)")?Math.round(Math.min(10,Math.max(0,rad))):10;if(targetRad!==lastRad){lastRad=targetRad;parent.postMessage({type:"relay-visual-radius",id:id,radius:targetRad},"*");}}break;}}function send(){var b=document.body;if(!b)return;polish();var h=0;[].slice.call(b.children).forEach(function(el){if(el.tagName==="SCRIPT"||el.tagName==="STYLE")return;var r=el.getBoundingClientRect();var mb=parseFloat(getComputedStyle(el).marginBottom)||0;if(r.height>0)h=Math.max(h,Math.ceil(r.bottom+mb));});if(!h)h=b.scrollHeight||0;if(h>0&&h!==last){last=h;parent.postMessage({type:"relay-visual-height",id:id,height:h},"*");}}function reveal(){var b=document.body;if(!b)return;var list=[].slice.call(b.children).filter(function(el){return el.tagName!=="SCRIPT"&&el.tagName!=="STYLE"&&!el.classList.contains("vi-err");});if(list.length===1&&list[0].children.length>1){list=[].slice.call(list[0].children).filter(function(el){return el.tagName!=="SCRIPT"&&el.tagName!=="STYLE";});}list.forEach(function(el,i){if(el.dataset.viDone)return;el.dataset.viDone="1";el.classList.add("vi-reveal");setTimeout(function(){el.classList.add("vi-in");send();setTimeout(function(){el.classList.remove("vi-reveal","vi-in");},260);},16+i*55);});}function showErr(msg){var b=document.body||document.documentElement;if(!b)return;var el=document.createElement("div");el.className="vi-err";el.textContent="Runtime error: "+(msg||"unknown");b.prepend(el);send();}window.addEventListener("error",function(ev){showErr(ev.message);});window.addEventListener("unhandledrejection",function(ev){showErr(ev.reason&&ev.reason.message||String(ev.reason));});window.addEventListener("DOMContentLoaded",function(){send();reveal();if(typeof ResizeObserver!=="undefined"){var ro=new ResizeObserver(send);if(document.body)ro.observe(document.body);[].slice.call(document.body?document.body.children:[]).forEach(function(c){ro.observe(c);});}});window.addEventListener("load",function(){send();reveal();});setTimeout(send,60);setTimeout(send,240);setTimeout(send,700);window.addEventListener("message",function(e){if(!e.data)return;if(e.data.type==="relay-visual-theme"){var el=document.getElementById("relay-theme-vars");if(el)el.textContent=e.data.css;if(e.data.palette)window.RELAY_THEME=e.data.palette;window.dispatchEvent(new CustomEvent("relay-theme",{detail:window.RELAY_THEME}));}});window.addEventListener("keydown",function(e){if(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"," "].indexOf(e.key)>=0&&!/^(INPUT|TEXTAREA|SELECT)$/.test((e.target&&e.target.tagName)||""))e.preventDefault();},false);})();</' + 'script>';
    return `<!doctype html><html><head><meta charset="utf-8"><style id="relay-theme-vars">${vars}</style><style>${fontCss}${baseCss}</style>${headScript}</head><body>${cleanHtml}<style id="relay-force-css">${forceCss}</style></body></html>`;
  }
  const interactiveFrames = new Map();
  window.addEventListener?.('message', (event) => {
    const data = event.data;
    if (!data || typeof data.id !== 'string') return;
    const frame = interactiveFrames.get(data.id)?.deref();
    if (!frame?.isConnected || event.source !== frame.contentWindow) return;
    if (data.type === 'relay-visual-height') {
      const h = Math.max(80, Math.min(4000, Math.ceil(Number(data.height) || 320)));
      frame.style.height = h + 'px';
    } else if (data.type === 'relay-visual-radius') {
      const r = Math.max(0, Math.min(10, Math.round(Number(data.radius) || 0)));
      frame.style.borderRadius = r + 'px';
      if (frame.parentElement) frame.parentElement.style.borderRadius = r + 'px';
    }
  });
  window.addEventListener?.('relay:theme', () => {
    const palette = themePalette();
    const css = themeVarsCss(palette);
    for (const [id, ref] of interactiveFrames) {
      const frame = ref.deref();
      if (!frame) { interactiveFrames.delete(id); continue; }
      frame.contentWindow?.postMessage({ type: 'relay-visual-theme', css, palette }, '*');
    }
  });
  function renderInteractive(spec) {
    const id = 'vi-' + Math.random().toString(36).slice(2, 10);
    const wrap = el('div', { class: 'visual-interactive-inline', role: 'group' });
    if (spec.title) wrap.setAttribute('aria-label', spec.title);
    const frame = el('iframe', { class: 'visual-interactive-frame', sandbox: 'allow-scripts allow-same-origin allow-pointer-lock', scrolling: 'no', title: spec.title || 'Interactive simulation' });
    frame.style.height = '520px';
    // A weak reference: a chat in a background tab is off the page but comes back, so its frame must stay known.
    interactiveFrames.set(id, new WeakRef(frame));
    const doc = interactiveDoc(spec.html, id);
    if (window.relayWidgetsApi?.visualPage) {
      void window.relayWidgetsApi.visualPage(doc)
        // Set even while the chat is off screen; the frame loads when it is put back. Skipping it left a blank box.
        .then((page) => { if (page?.url) frame.src = page.url; })
        .catch(() => { frame.srcdoc = doc; });
    } else {
      frame.srcdoc = doc;
    }
    wrap.append(frame);
    return wrap;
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
      const address = image.page || image.source || '';
      const content = [picture, el('figcaption', {}, el('strong', { text: image.caption }), image.credit ? el('small', { text: image.credit }) : '')];
      return el('figure', {}, ...(/^https?:\/\//i.test(address) ? [el('a', { class: 'visual-gallery-link', href: address, title: address }, ...content)] : content));
    }));
  }

  const labels = { gallery: ['images', 'Pictures'], chart: ['chart-bar', 'Chart'], slides: ['presentation-chart', 'Presentation'], quiz: ['question', 'Quiz'], interactive: ['sliders', 'Interactive'], layers: ['stack', 'Layers'], flow: ['flow-arrow', 'Diagram'], tree: ['tree-structure', 'Diagram'], timeline: ['clock', 'Timeline'], table: ['table', 'Table'] };
  function render(spec) {
    // Free-form HTML and interactive simulations are drawn straight into the chat without an outer card frame.
    if (spec.kind === 'html') return renderHtml(spec);
    if (spec.kind === 'interactive') return renderInteractive(spec);
    const [iconName, kindLabel] = labels[spec.kind] ?? labels.chart;
    const builders = { slides: renderSlides, quiz: renderQuiz, interactive: renderInteractive, layers: renderLayers, flow: renderFlow, tree: renderTree, timeline: renderTimeline, table: renderTable, gallery: renderGallery };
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
      (row.querySelector(':scope > .generated-images') ?? row.querySelector(':scope > #task-list') ?? row.querySelector('.message-body')).after(stack);
    }
    stack.append(render(spec));
    const added = stack.lastElementChild;
    if (added.classList.contains('visual-html')) requestAnimationFrame(() => fitVisual(added));
    return added;
  }

  window.relayVisuals = { render, attach, fit: fitAll };
})();
