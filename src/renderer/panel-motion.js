// Panels slide from their docked edge as the chat makes room. Honors "reduce motion".
(() => {
  // The same unhurried glide as the rest of Relay (see motion.css): opening takes a little longer than closing.
  const duration = 520;
  const closeDuration = 380;
  const easing = 'cubic-bezier(.22, 1, .36, 1)';
  // While a panel slides, the chat is reflowing every frame: it holds its place at the bottom instead of gliding (see chat.js).
  const sliding = (on) => document.documentElement.toggleAttribute('data-panel-sliding', on);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // show: true to open, false to close. Resolves when the animation is over and the panel is in its final state.
  window.slidePanel = function slidePanel(panel, show, { before, after, fade = false, axis = 'x' } = {}) {
    panel._slide?.cancel();
    window.relayChatAnchor?.capture(); // what the reader is looking at in the chat, before the chat is narrowed or widened
    const finish = () => {
      sliding(false);
      panel.classList.remove('sliding');
      panel.style.removeProperty('--slide-w');
      panel._slide = null;
      after?.();
    };
    // A tab switch (see tabs.js) changes the view at once; the area slides as a whole instead.
    if (reduced() || window.relayInstantPanels) {
      before?.(show);
      panel.hidden = !show;
      finish();
      return Promise.resolve();
    }
    // A panel that takes over the place of another one of the same width only fades in: sliding it as well
    // would move the chat twice (once for the panel leaving, once for the one arriving).
    if (fade && show) {
      sliding(true);
      before?.(show);
      panel.hidden = false;
      const fadeIn = panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 170, easing: 'ease-out' });
      panel._slide = fadeIn;
      return new Promise((resolve) => {
        const done = () => { if (panel._slide === fadeIn) { panel._slide = null; sliding(false); after?.(); } resolve(); };
        fadeIn.onfinish = done;
        fadeIn.oncancel = () => resolve();
      });
    }
    before?.(show);
    if (show) panel.hidden = false;
    const vertical = axis === 'y';
    const dimension = vertical ? 'height' : 'width';
    const minimum = vertical ? 'minHeight' : 'minWidth';
    const rect = panel.getBoundingClientRect();
    const size = rect[dimension] + 'px';
    if (!rect[dimension] || (!show && panel.hidden)) {
      panel.hidden = !show;
      finish();
      return Promise.resolve();
    }
    if (!vertical) panel.style.setProperty('--slide-w', size);
    panel.classList.add('sliding');
    sliding(true);
    const translate = vertical ? 'translateY' : 'translateX';
    const hidden = { [dimension]: '0px', [minimum]: '0px', opacity: 0, transform: translate + '(36px)' };
    const shown = { [dimension]: size, [minimum]: size, opacity: 1, transform: translate + '(0)' };
    const animation = panel.animate(show ? [hidden, shown] : [shown, hidden], { duration: show ? duration : closeDuration, easing: show ? easing : 'cubic-bezier(.65, 0, .35, 1)', fill: 'both' });
    panel._slide = animation;
    return new Promise((resolve) => {
      const done = () => {
        if (panel._slide !== animation) { resolve(); return; }
        if (!show) panel.hidden = true;
        animation.cancel();
        finish();
        resolve();
      };
      animation.onfinish = done;
      animation.oncancel = () => { if (panel._slide === animation) { panel.classList.remove('sliding'); } resolve(); };
    });
  };
})();
