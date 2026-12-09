// HTML presentation -> slides of Relay's presentation editor (and so .pptx).
// The AI writes a deck as HTML (one <section class="slide"> per slide); this file lays the slides out in a hidden frame,
// measures what is on them and describes every slide as elements in inches (text, shapes, pictures), plus notes and
// animations. Nothing in the HTML runs: the frame has no scripts, only the styles are applied.
(() => {
  const SLIDE_WIDTH_IN = 13.333;
  const SLIDE_WIDTH_PT = 960;

  const letters = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const hex2 = (number) => Math.round(Math.max(0, Math.min(255, number))).toString(16).padStart(2, '0');

  // rgb(a) from a computed style -> { hex, alpha } (null when there is no colour)
  function parseColor(value) {
    const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.%]+))?\s*\)/i.exec(value ?? '');
    if (!match) return null;
    let alpha = match[4] === undefined ? 1 : String(match[4]).endsWith('%') ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    if (!Number.isFinite(alpha)) alpha = 1;
    return { hex: '#' + hex2(match[1]) + hex2(match[2]) + hex2(match[3]), alpha };
  }
  // the first colour of a gradient (a slide background such as linear-gradient(160deg, #0f2740, #1d5b8a))
  function gradientColor(image) {
    const match = /(rgba?\([^)]*\))/i.exec(image ?? '');
    return match ? parseColor(match[1]) : null;
  }

  function overrides(width, height) {
    return `
      html, body { margin: 0 !important; padding: 0 !important; background: transparent; overflow: visible !important; transform: none !important; }
      .slide, [data-slide] { display: block !important; position: relative !important; inset: auto !important; opacity: 1 !important; visibility: visible !important;
        transform: none !important; width: ${width}px !important; height: ${height}px !important; min-height: 0 !important; margin: 0 !important; overflow: hidden !important;
        animation: none !important; transition: none !important; box-sizing: border-box; }
      .slide *, [data-slide] * { animation: none !important; transition: none !important; }
      [data-step] { opacity: 1 !important; visibility: visible !important; transform: none !important; }
      .stage, #stage, .deck, #deck { position: static !important; transform: none !important; width: auto !important; height: auto !important; }
      aside.notes, .notes { display: none !important; }
    `;
  }

  async function frameFor(html, width, height) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height * 3}px;border:0;visibility:hidden`;
    const withoutScripts = html.replace(/<script\b[\s\S]*?<\/script>/gi, '');
    const prepared = withoutScripts.includes('</head>')
      ? withoutScripts.replace('</head>', '<style>' + overrides(width, height) + '</style></head>')
      : '<style>' + overrides(width, height) + '</style>' + withoutScripts;
    frame.srcdoc = prepared;
    document.body.append(frame);
    await new Promise((resolve) => { frame.onload = resolve; setTimeout(resolve, 4000); });
    try { await frame.contentDocument.fonts?.ready; } catch { /* the fonts are the system's */ }
    return frame;
  }

  const blockish = (display) => !/^(inline|inline-block|contents|none)$/.test(display) && !display.startsWith('inline');
  const skipTags = new Set(['SCRIPT', 'STYLE', 'ASIDE', 'META', 'LINK', 'HEAD', 'TITLE', 'NOSCRIPT', 'TEMPLATE']);

  // text of an inline run with **bold** for heavier parts
  function inlineText(node, view, skipLists = false) {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { out += child.textContent.replace(/\s+/g, ' '); continue; }
      if (child.nodeType !== 1) continue;
      if (child.tagName === 'BR') { out += '\n'; continue; }
      if (skipLists && /^(UL|OL)$/i.test(child.tagName)) continue;
      const style = view.getComputedStyle(child);
      if (style.display === 'none') continue;
      const inner = inlineText(child, view);
      const heavy = Number(style.fontWeight) >= 600 || /^(B|STRONG)$/.test(child.tagName);
      const parentWeight = Number(view.getComputedStyle(node).fontWeight) >= 600;
      out += heavy && !parentWeight && inner.trim() ? '**' + inner.trim() + '**' + (/\s$/.test(inner) ? ' ' : '') : inner;
    }
    return out;
  }
  const isTextBlock = (element, view) => {
    if (![...element.childNodes].some((node) => (node.nodeType === 3 && node.textContent.trim()) || (node.nodeType === 1 && !skipTags.has(node.tagName)))) return false;
    for (const child of element.children) {
      if (skipTags.has(child.tagName)) continue;
      const style = view.getComputedStyle(child);
      if (style.display === 'none') continue;
      if (blockish(style.display) || ['IMG', 'SVG', 'CANVAS', 'VIDEO'].includes(child.tagName.toUpperCase())) return false;
    }
    return Boolean(letters(element.textContent));
  };

  async function pictureOf(element, rect, view) {
    const scale = Math.min(2, 1600 / Math.max(rect.width, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rect.width * scale));
    canvas.height = Math.max(1, Math.round(rect.height * scale));
    const draw = canvas.getContext('2d');
    let source;
    if (element.tagName.toUpperCase() === 'SVG') {
      const clone = element.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(rect.width));
      clone.setAttribute('height', String(rect.height));
      // currentColor and CSS variables would be lost outside the page: use the colours as computed
      const color = view.getComputedStyle(element).color;
      source = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone).replaceAll('currentColor', color));
    } else source = element.currentSrc || element.src;
    if (!source) return null;
    const image = new Image();
    const loaded = await new Promise((resolve) => { image.onload = () => resolve(true); image.onerror = () => resolve(false); image.src = source; setTimeout(() => resolve(false), 5000); });
    if (!loaded) return null;
    try {
      draw.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL(element.tagName.toUpperCase() === 'IMG' && /^data:image\/jpe?g/i.test(source) ? 'image/jpeg' : 'image/png', 0.9);
    } catch { return null; }
  }

  async function extract(html, { width = 1920, height = 1080 } = {}) {
    const frame = await frameFor(html, width, height);
    try {
      const doc = frame.contentDocument;
      const view = frame.contentWindow;
      let slides = [...doc.querySelectorAll('section.slide, .slide, [data-slide]')];
      slides = slides.filter((node, index) => !slides.some((other, at) => at !== index && other.contains(node)));
      const results = [];
      for (const slide of slides) {
        const box = slide.getBoundingClientRect();
        const toIn = (px) => (px / box.width) * SLIDE_WIDTH_IN;
        const toPt = (px) => (px / box.width) * SLIDE_WIDTH_PT;
        const place = (rect) => ({ x: toIn(rect.left - box.left), y: toIn(rect.top - box.top), w: toIn(rect.width), h: toIn(rect.height) });
        const own = view.getComputedStyle(slide);
        let background = parseColor(own.backgroundColor);
        if (!background || background.alpha < 0.5) background = gradientColor(own.backgroundImage) ?? parseColor(view.getComputedStyle(doc.body).backgroundColor) ?? { hex: '#FFFFFF', alpha: 1 };
        const elements = [];
        const animations = [];
        const track = (element, index) => {
          const step = element.closest('[data-step]');
          if (step && slide.contains(step)) animations.push({ index, step: Number(step.getAttribute('data-step')) || 1 });
        };

        async function walk(parent) {
          for (const element of parent.children) {
            if (skipTags.has(element.tagName)) continue;
            const style = view.getComputedStyle(element);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
            const rect = element.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            const tag = element.tagName.toUpperCase();

            if (tag === 'IMG' || tag === 'SVG') {
              const src = await pictureOf(element, rect, view);
              if (src) { elements.push({ type: 'image', src, alt: element.getAttribute('alt') ?? '', ...place(rect) }); track(element, elements.length - 1); }
              continue;
            }
            // a box with a fill or a border is a shape under whatever it holds
            const fill = parseColor(style.backgroundColor) ?? (style.backgroundImage !== 'none' ? gradientColor(style.backgroundImage) : null);
            const border = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' ? parseColor(style.borderTopColor) : null;
            if ((fill && fill.alpha > 0.04) || (border && border.alpha > 0.04)) {
              const radius = parseFloat(style.borderTopLeftRadius) || 0;
              const round = radius >= Math.min(rect.width, rect.height) / 2 - 1 && Math.abs(rect.width - rect.height) < 4 ? 'ellipse' : radius > 4 ? 'roundRect' : 'rect';
              const shape = { type: 'shape', shape: round, ...place(rect) };
              if (fill && fill.alpha > 0.04) shape.fill = fill.hex; else shape.fill = 'none';
              if (border && border.alpha > 0.04) { shape.line_color = border.hex; shape.line_width = Math.max(0.5, toPt(parseFloat(style.borderTopWidth))); } else shape.line_color = 'none';
              if (fill && fill.alpha < 0.96 && fill.alpha > 0.04) shape.opacity = Math.max(0.15, fill.alpha);
              elements.push(shape);
              track(element, elements.length - 1);
            }
            if (tag === 'UL' || tag === 'OL') {
              const lines = [];
              const gather = (list, depth) => {
                for (const item of list.children) {
                  if (item.tagName.toUpperCase() !== 'LI') continue;
                  const line = letters(inlineText(item, view, true).replace(/\n/g, ' '));
                  if (line) lines.push('  '.repeat(depth) + line);
                  for (const nested of item.children) if (/^(UL|OL)$/i.test(nested.tagName)) gather(nested, depth + 1);
                }
              };
              gather(element, 0);
              if (lines.length) {
                const fontPx = parseFloat(style.fontSize) || 16;
                const lhPx = parseFloat(style.lineHeight) || fontPx * 1.3;
                const pos = place(rect);
                const extraH = Math.max(0.18, toIn(lhPx) * 0.4);
                elements.push({
                  type: 'text', text: lines, bullet: tag === 'OL' ? 'number' : true, ...textStyle(style, toPt),
                  x: pos.x, y: pos.y,
                  w: Math.min(SLIDE_WIDTH_IN - pos.x, pos.w + 0.24),
                  h: Math.min(7.5 - pos.y, pos.h + extraH),
                });
                track(element, elements.length - 1);
              }
              continue;
            }
            if (isTextBlock(element, view)) {
              const text = inlineText(element, view).split('\n').map((line) => line.trim()).filter((line, at, all) => line || (at > 0 && at < all.length - 1));
              if (text.length) {
                const paddingLeft = parseFloat(style.paddingLeft) || 0;
                const paddingRight = parseFloat(style.paddingRight) || 0;
                const paddingTop = parseFloat(style.paddingTop) || 0;
                const paddingBottom = parseFloat(style.paddingBottom) || 0;
                const fontPx = parseFloat(style.fontSize) || 16;
                const lhPx = parseFloat(style.lineHeight) || fontPx * 1.3;
                const innerW = Math.max(4, rect.width - paddingLeft - paddingRight);
                const innerH = Math.max(4, rect.height - paddingTop - paddingBottom);
                const pos = place({ left: rect.left + paddingLeft, top: rect.top + paddingTop, width: innerW, height: innerH });
                const extraW = Math.max(0.22, toIn(fontPx) * 0.35);
                const extraH = Math.max(0.18, toIn(lhPx) * 0.45);
                elements.push({
                  type: 'text', text, ...textStyle(style, toPt),
                  x: pos.x, y: pos.y,
                  w: Math.min(SLIDE_WIDTH_IN - pos.x, pos.w + extraW),
                  h: Math.min(7.5 - pos.y, pos.h + extraH),
                });
                track(element, elements.length - 1);
              }
              continue;
            }
            await walk(element);
          }
        }
        await walk(slide);
        const note = slide.querySelector('aside.notes, .notes');
        results.push({ background: background.hex, notes: note ? letters(note.textContent) : '', elements, animations });
      }
      return results;
    } finally { frame.remove(); }
  }

  function textStyle(style, toPt) {
    const size = toPt(parseFloat(style.fontSize) || 16);
    const color = parseColor(style.color)?.hex ?? '#000000';
    const align = { start: 'left', left: 'left', center: 'center', right: 'right', end: 'right', justify: 'left' }[style.textAlign] ?? 'left';
    const family = String(style.fontFamily ?? '').split(',')[0].replace(/["']/g, '').trim();
    const lineHeight = parseFloat(style.lineHeight);
    const values = { size: Math.max(6, Math.round(size * 2) / 2), color, align, bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic', valign: 'top' };
    if (family && !/^(system-ui|-apple-system|sans-serif|serif|monospace|ui-[a-z-]+)$/i.test(family)) values.font = family;
    if (Number.isFinite(lineHeight) && parseFloat(style.fontSize) > 0) { const ratio = lineHeight / parseFloat(style.fontSize); if (ratio > 0.9 && ratio < 3) values.line_spacing = Math.round(ratio * 100) / 100; }
    return values;
  }

  window.relayHtmlSlides = { extract };
})();
