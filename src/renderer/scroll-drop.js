// The round "to the newest message" button above the composer comes out of the changes pill (or, with no pill, out of the top
// edge of the composer) like a drop of water: while it pulls away the two share one outline, drawn here as a single shape with
// a neck that thins and lets go. When the animation ends the real borders of the elements take over.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const floaters = document.getElementById('composer-floaters');
  const button = document.getElementById('scroll-latest');
  const pill = document.getElementById('composer-changes');
  const composer = floaters?.closest('.composer');
  if (!floaters || !button || !pill || !composer) return;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'floaters-goo');
  svg.setAttribute('aria-hidden', 'true');
  floaters.prepend(svg);

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const gap = 6;
  let frameId = 0, safety = 0, t = 0, colours = null;
  const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  const backOut = (x) => { const c = 1.5, y = x - 1; return 1 + (c + 1) * y * y * y + c * y * y; };
  const alone = () => pill.hidden || getComputedStyle(pill).display === 'none';
  const opaque = (colour, fallback) => (!colour || /rgba?\(.*,\s*0\)$/.test(colour) || colour === 'transparent' ? fallback : colour);

  function readColours() {
    const pillStyle = getComputedStyle(pill), buttonStyle = getComputedStyle(button), composerStyle = getComputedStyle(composer);
    const buttonFill = opaque(buttonStyle.backgroundColor, '#202020');
    colours = {
      line: opaque(buttonStyle.borderTopColor, '#444'),
      pill: opaque(pillStyle.backgroundColor, buttonFill),
      button: buttonFill,
      composer: opaque(composerStyle.backgroundColor, buttonFill),
    };
  }

  // One frame of the shared outline. t: 0 together ... 1 apart.
  function draw() {
    const width = floaters.offsetWidth, height = floaters.offsetHeight;
    const B = { x: button.offsetLeft, y: button.offsetTop, w: button.offsetWidth, h: button.offsetHeight };
    const pos = backOut(t);
    const scale = 0.55 + 0.45 * Math.min(1, t * 1.4);
    const side = alone();
    const strokes = [], fills = [];
    const rect = (x, y, w, h, fill) => {
      const d = `x="${x + 1}" y="${y + 1}" width="${Math.max(0, w - 2)}" height="${Math.max(0, h - 2)}" rx="${Math.max(0, h / 2 - 1)}"`;
      strokes.push(`<rect ${d} fill="none" stroke="${colours.line}" stroke-width="2"/>`);
      fills.push(`<rect ${d} fill="${fill}"/>`);
    };
    const path = (d, fill) => { strokes.push(`<path d="${d}" fill="none" stroke="${colours.line}" stroke-width="2"/>`); fills.push(`<path d="${d}" fill="${fill}"/>`); };
    let dx = 0, dy = 0;
    if (!side) {
      const P = { x: pill.offsetLeft, y: pill.offsetTop, w: pill.offsetWidth, h: pill.offsetHeight };
      const r1 = P.h / 2, capLeft = P.x + P.w - r1, rb = B.h / 2;
      dx = -((B.x + rb) - capLeft) * (1 - pos);
      const w = B.w * scale, h = B.h * scale, cx = B.x + B.w / 2 + dx, cy = P.y + P.h / 2;
      rect(P.x, P.y, P.w, P.h, colours.pill);
      rect(cx - w / 2, cy - h / 2, w, h, colours.button);
      const x1 = capLeft, x2 = cx - w / 2 + h / 2, r2 = h / 2 - 1, ra = r1 - 1;
      const pinch = Math.min(ra, r2) * 0.95 * (1 - smooth(0.2, 0.62, t));
      if (pinch > 0.4 && x2 - x1 > 0.5) {
        const q = (x2 - x1) * 0.5;
        path(`M${x1} ${cy - ra} C${x1 + q} ${cy - pinch} ${x2 - q} ${cy - pinch} ${x2} ${cy - r2} L${x2} ${cy + r2} C${x2 - q} ${cy + pinch} ${x1 + q} ${cy + pinch} ${x1} ${cy + ra} Z`, colours.pill);
      }
      floaters.style.setProperty('--glide', ((B.w + gap) / 2) * (1 - Math.min(pos, 1)) + 'px');
      button.style.transform = `translateX(${dx}px) scale(${scale})`;
    } else {
      // No pill: it springs up from behind the composer. Everything below the composer's top edge is cut away meanwhile.
      const edge = height + 7;
      dy = (edge - B.y) * (1 - pos);
      button.style.transform = `translateY(${dy}px) scale(${1 - 0.1 * (1 - t)}, ${1 + 0.18 * Math.sin(Math.min(1, t * 1.6) * Math.PI)})`;
    }
    // The arrow fades in once it has left the pill's text behind.
    button.style.setProperty('--content', side ? '1' : String(smooth(0.3, 0.75, t)));
    svg.innerHTML = strokes.join('') + fills.join('');
  }

  function stop() {
    cancelAnimationFrame(frameId); clearTimeout(safety);
    floaters.removeAttribute('data-merging');
    floaters.removeAttribute('data-behind');
    floaters.style.removeProperty('--glide');
    button.style.transform = '';
    button.style.removeProperty('--content');
    svg.replaceChildren();
  }

  function run(from, to, duration, done) {
    cancelAnimationFrame(frameId); clearTimeout(safety);
    // The colours are read while the elements still have their own borders.
    floaters.removeAttribute('data-merging');
    floaters.removeAttribute('data-behind');
    readColours();
    floaters.setAttribute(alone() ? 'data-behind' : 'data-merging', '');
    const began = performance.now();
    const finish = () => { cancelAnimationFrame(frameId); clearTimeout(safety); t = to; if (to >= 1) stop(); done?.(); };
    const step = (now) => {
      const k = Math.min(1, (now - began) / duration);
      t = from + (to - from) * k;
      draw();
      if (k < 1) frameId = requestAnimationFrame(step); else finish();
    };
    t = from; draw();
    frameId = requestAnimationFrame(step);
    safety = setTimeout(finish, duration + 200);
  }

  window.relayDrop = {
    // The button was just un-hidden.
    show() { if (reduce.matches) { stop(); return; } run(0, 1, 420); },
    // Runs back into where it came from, then done().
    hide(done) {
      if (reduce.matches) { stop(); done(); return; }
      run(floaters.hasAttribute('data-merging') || floaters.hasAttribute('data-behind') ? t : 1, 0, 200, () => { stop(); done(); });
    },
  };
})();
