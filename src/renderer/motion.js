// A loose, flowing chat: live messages drift in with a slightly different path and timing each time, and the new
// paragraphs of an answer that is still streaming fade in one after another. Only live changes move: when many
// messages are added at once (a loaded or re-rendered history) nothing animates.
(() => {
  const log = document.getElementById('chat-log');
  if (!log || typeof log.animate !== 'function') return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const between = (low, high) => low + Math.random() * (high - low);
  const spring = 'cubic-bezier(.22, 1.18, .42, 1)'; // a gentle overshoot that settles
  const settle = 'cubic-bezier(.16, 1, .3, 1)';

  // Per answer being written: how many blocks were there, and which blocks are still fading in.
  const streams = new WeakMap();

  function messageIn(node) {
    const fromRight = node.classList.contains('user');
    const side = (fromRight ? 1 : -1) * between(2, 9);
    node.animate([
      { opacity: 0, transform: `translate(${side}px, ${between(9, 18)}px) rotate(${between(-.5, .5)}deg) scale(${between(.97, .99)})` },
      { opacity: 1, transform: 'none' },
    ], { duration: between(380, 560), easing: spring });
  }

  function blocksIn(body) {
    const kids = [...body.children];
    const state = streams.get(body);
    if (!state) { streams.set(body, { count: kids.length, running: new Map() }); return; }
    const now = performance.now();
    if (kids.length - state.count > 6) { state.count = kids.length; state.running.clear(); return; } // a whole answer at once: no wave
    kids.forEach((kid, index) => {
      let run = state.running.get(index);
      if (!run && index >= state.count) {
        run = { start: now, delay: between(0, 90), duration: between(320, 520), dx: between(-4, 4), dy: between(6, 12), turn: between(-.3, .3) };
        state.running.set(index, run);
      }
      if (!run) return;
      const elapsed = now - run.start;
      if (elapsed >= run.delay + run.duration) { state.running.delete(index); return; }
      // The block is built anew on every update; the new copy picks the movement up where the old one was.
      const motion = kid.animate([
        { opacity: 0, transform: `translate(${run.dx}px, ${run.dy}px) rotate(${run.turn}deg)` },
        { opacity: 1, transform: 'none' },
      ], { duration: run.duration, delay: run.delay, easing: settle, fill: 'backwards' });
      motion.currentTime = elapsed;
    });
    state.count = kids.length < state.count ? kids.length : Math.max(state.count, kids.length);
    if (kids.length < state.running.size) for (const index of [...state.running.keys()]) if (index >= kids.length) state.running.delete(index);
  }

  // Soft mouse-wheel scrolling: a notch pushes the view along on a spring, so it glides and settles with a little
  // overshoot that differs from one gesture to the next. A touchpad already scrolls smoothly and stays native, as do
  // editors, terminals and canvases that handle the wheel themselves.
  const glides = new WeakMap();
  const scrollable = (start, deltaY) => {
    for (let node = start; node && node !== document.documentElement; node = node.parentElement) {
      if (!(node instanceof HTMLElement)) continue;
      const overflow = getComputedStyle(node).overflowY;
      if (overflow !== 'auto' && overflow !== 'scroll') continue;
      const room = node.scrollHeight - node.clientHeight;
      if (room < 2) continue;
      if (deltaY < 0 ? node.scrollTop > 0 : node.scrollTop < room - 1) return node;
    }
    return null;
  };
  window.relayCancelGlide = (node) => { const glide = glides.get(node); if (glide?.frame) { cancelAnimationFrame(glide.frame); glide.frame = 0; } };
  document.addEventListener('wheel', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.shiftKey || event.altKey || reduced.matches) return;
    if (Math.abs(event.deltaY) < 50 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return; // a touchpad or a sideways move
    if (event.target instanceof Element && event.target.closest('textarea, input, select, .monaco-editor, .xterm, canvas, webview, iframe')) return;
    const node = scrollable(event.target, event.deltaY);
    if (!node) return;
    event.preventDefault();
    if (node === log) window.relayChatBarRelease?.();
    const pixels = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaMode === 2 ? event.deltaY * node.clientHeight : event.deltaY;
    let glide = glides.get(node);
    if (!glide) glides.set(node, glide = { target: node.scrollTop, position: node.scrollTop, frame: 0, ease: 0.1 });
    if (!glide.frame) glide.target = glide.position = node.scrollTop;
    glide.target += pixels * between(1.05, 1.25); // a notch carries a little further, by a different amount each time
    glide.ease = between(0.085, 0.13); // how fast the view closes in on where it should end up: a looser or tighter glide each time
    if (glide.frame) return;
    let last = 0;
    const step = (time) => {
      const room = node.scrollHeight - node.clientHeight;
      glide.target = Math.max(0, Math.min(room, glide.target));
      // Something else moved the view meanwhile (the arrow to the newest message, the bar, the keyboard): that takes over,
      // and this glide must not drag the view back toward where it was heading.
      if (Math.abs(node.scrollTop - glide.position) > 3) { glide.frame = 0; return; }
      const gap = glide.target - glide.position;
      if (Math.abs(gap) < 0.75) { node.scrollTop = glide.target; glide.frame = 0; return; }
      // The pace is set by time, not by frames, so a 60 Hz and a 240 Hz screen glide alike. The position is kept
      // as a fraction here because the browser rounds what it is given.
      const frames = last ? Math.min(4, (time - last) / (1000 / 60)) : 1;
      last = time;
      glide.position += gap * (1 - Math.pow(1 - glide.ease, frames));
      node.scrollTop = glide.position;
      if (node === log) window.relayChatBar?.(); // the ticked bar beside the chat follows in the same frame
      glide.frame = requestAnimationFrame(step);
    };
    glide.frame = requestAnimationFrame(step);
  }, { passive: false });

  new MutationObserver((records) => {
    if (reduced.matches || document.hidden) return;
    const added = [];
    const bodies = new Set();
    for (const record of records) {
      if (record.target === log) {
        for (const node of record.addedNodes) if (node.nodeType === 1 && node.classList.contains('chat-message')) added.push(node);
      } else if (record.target.classList?.contains('message-body')) bodies.add(record.target);
    }
    if (added.length && added.length <= 2) added.forEach(messageIn);
    bodies.forEach(blocksIn);
  }).observe(log, { childList: true, subtree: true });
})();
