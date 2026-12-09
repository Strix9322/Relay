// New chat messages ease in (a short rise and fade). Only live arrivals animate: when many messages are added at
// once (a loaded or re-rendered history) nothing moves, so opening a long chat never turns into a wave of animations.
(() => {
  const log = document.getElementById('chat-log');
  if (!log || typeof log.animate !== 'function') return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  new MutationObserver((records) => {
    if (reduced.matches || document.hidden) return;
    const added = [];
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && node.classList.contains('chat-message')) added.push(node);
    if (!added.length || added.length > 2) return;
    for (const node of added) {
      node.animate(
        [{ opacity: 0, transform: 'translateY(10px) scale(.985)' }, { opacity: 1, transform: 'none' }],
        { duration: 380, easing: 'cubic-bezier(.16, 1, .3, 1)' },
      );
    }
  }).observe(log, { childList: true });
})();
