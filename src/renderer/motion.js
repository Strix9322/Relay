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
