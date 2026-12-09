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

// Sliding selectors. Where one item of a group is marked as the current one (the open tab, the model source, the settings
// section, the Chat / Trajectory switch), a single marker glides from the old item to the new one and stretches a little on
// the way, instead of the highlight vanishing in one place and appearing in another. The items stop painting their own mark
// (see the .glide-on rules in motion.css), so what is on screen is the same in every theme: the colors are read from the item.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const curve = 'cubic-bezier(.22, 1, .36, 1)';

  // Where an element sits inside the host, from layout offsets (they are not distorted by a scale or slide the host may be
  // playing while it opens), minus what scrollable containers in between have scrolled away.
  const offsetIn = (host, element) => {
    let x = 0, y = 0, node = element;
    while (node && node !== host) {
      x += node.offsetLeft; y += node.offsetTop;
      const parent = node.offsetParent;
      if (parent && parent !== host) { x -= parent.scrollLeft; y -= parent.scrollTop; }
      node = parent;
    }
    return node === host ? { x, y } : null;
  };
  const shapes = {
    pill: (at, el) => ({ x: at.x, y: at.y, w: el.offsetWidth, h: el.offsetHeight }),
    tab: (at, el) => ({ x: at.x, y: at.y, w: el.offsetWidth, h: el.offsetHeight }),
    bar: (at, el) => ({ x: 0, y: at.y + 7, w: 3, h: Math.max(0, el.offsetHeight - 14) }),
    underline: (at, el) => ({ x: at.x, y: at.y + el.offsetHeight - 2, w: el.offsetWidth, h: 2 }),
  };
  const same = (a, b) => a && b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;
  const frame = (r) => ({ transform: `translate(${r.x}px, ${r.y}px)`, width: r.w + 'px', height: r.h + 'px' });

  function slidingSelector({ host, item, isActive, kind, hostClass = '', color = null, watch = host, ready = () => true }) {
    if (!host) return;
    const mark = document.createElement('i');
    mark.className = 'glide-mark';
    mark.dataset.kind = kind;
    mark.setAttribute('aria-hidden', 'true');
    host.classList.add('glide-on', ...hostClass.split(' ').filter(Boolean));
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    let last = null;
    let running = null;

    // The item's own look, read with the host's override switched off for a moment (no style is painted in between).
    const colorOf = (el) => {
      if (!color) return null;
      host.classList.remove('glide-on');
      const value = getComputedStyle(el)[color];
      host.classList.add('glide-on');
      return value;
    };

    function update(animate) {
      if (mark.parentNode !== host) host.prepend(mark);
      const el = [...host.querySelectorAll(item)].find(isActive);
      if (!el || !el.offsetWidth || !ready()) { mark.style.opacity = '0'; last = null; return; }
      const at = offsetIn(host, el);
      if (!at) return;
      const next = shapes[kind](at, el);
      const paint = colorOf(el);
      if (paint) mark.style.setProperty('--glide-color', paint);
      if (same(next, last)) return;
      const from = last;
      Object.assign(mark.style, frame(next), { opacity: '1' });
      last = next;
      running?.cancel();
      running = null;
      if (!animate || !from || reduced.matches) return;
      // The marker reaches out to the new place first and then lets go of the old one: a short stretch in the middle.
      const left = Math.min(from.x, next.x), top = Math.min(from.y, next.y);
      const reach = { x: left, y: top, w: Math.max(from.x + from.w, next.x + next.w) - left, h: Math.max(from.y + from.h, next.y + next.h) - top };
      const vertical = Math.abs(next.y - from.y) > Math.abs(next.x - from.x);
      const middle = vertical ? { ...next, y: reach.y, h: reach.h } : { ...next, x: reach.x, w: reach.w };
      running = mark.animate([frame(from), frame(middle), frame(next)], { duration: 420, easing: curve });
    }

    new MutationObserver((records) => {
      // Our own marker being added or removed is not a change of the group.
      if (records.every((r) => r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every((n) => n === mark))) return;
      update(true);
    }).observe(watch, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-current', 'aria-selected', 'data-active', 'hidden'] });
    new ResizeObserver(() => update(false)).observe(host);
    host.addEventListener('scroll', () => update(false), { capture: true, passive: true });
    update(false);
    return update;
  }

  const hostOf = (selector) => document.querySelector(selector);
  slidingSelector({ host: hostOf('#model-rail'), item: '.rail-button', isActive: (el) => el.getAttribute('aria-pressed') === 'true', kind: 'bar' });
  slidingSelector({ host: hostOf('.settings-nav'), item: 'button', isActive: (el) => el.getAttribute('aria-current') === 'page', kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor' });
  slidingSelector({ host: hostOf('.workspace-modes'), item: 'button', isActive: (el) => el.getAttribute('aria-pressed') === 'true', kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor' });
  slidingSelector({ host: hostOf('#chat-tabs'), item: 'button[role="tab"]', isActive: (el) => el.getAttribute('aria-selected') === 'true', kind: 'underline', hostClass: 'glide-underline', color: 'borderBottomColor', ready: () => true });

  // The tab strip: the same marker behind the open tab, and the tabs themselves flow to their new places when one is opened,
  // closed or moved (the strip is rebuilt on every change, so the old places are remembered from the previous layout).
  const strip = document.getElementById('tab-strip');
  if (strip) {
    const host = strip.parentElement;
    const update = slidingSelector({ host, watch: strip, item: '.tab-cell', isActive: (el) => el.hasAttribute('data-active'), kind: 'tab', hostClass: 'glide-tabs', color: 'backgroundColor' });
    strip.addEventListener('scroll', () => update?.(false), { passive: true });

    let known = null; // data-ids of each tab -> where it was (left edge inside the strip)
    const cells = () => [...strip.querySelectorAll(':scope > .tab-cell')];
    const remember = () => { known = new Map(cells().map((cell) => [cell.dataset.ids, cell.offsetLeft])); };
    new MutationObserver((records) => {
      if (!records.some((r) => r.type === 'childList' && r.target === strip)) return;
      const before = known;
      const dragging = strip.querySelector('[data-dragging]'); // the drag code glides the neighbours itself
      if (before && !dragging && !reduced.matches && !document.hidden) {
        for (const cell of cells()) {
          const was = before.get(cell.dataset.ids);
          if (was === undefined) {
            cell.animate([{ opacity: 0, scale: '.86' }, { opacity: 1, scale: '1' }], { duration: 360, easing: curve });
          } else if (Math.abs(was - cell.offsetLeft) > 1) {
            cell.animate([{ translate: (was - cell.offsetLeft) + 'px' }, { translate: '0px' }], { duration: 380, easing: curve });
          }
        }
      }
      remember();
    }).observe(strip, { childList: true });
    remember();
    if (!cells().length) known = null; // the first fill is not animated
  }
})();

// A press on the button that opened a popup closes it. The popup's own "click outside" handling already closes it on that
// press, and the button's click would then open it again, so the second press seemed to do nothing. This holds for every
// popup that is opened by a button (model picker, menus, thinking level, usage, browser panels...): the button that opened
// each one is remembered, and a press on it while the popup is open does not reach the button's own click handler.
(() => {
  const openers = new WeakMap(); // popup -> the button that opened it
  const triggerOf = (target) => target instanceof Element ? target.closest('button, [role="button"], summary, select, [aria-haspopup]') : null;
  let pressed = null; // the button most recently clicked
  let closing = null; // set on a press that is about to close the popup it opened
  document.addEventListener('pointerdown', (event) => {
    closing = null;
    const button = triggerOf(event.target);
    if (!button) return;
    for (const popup of document.querySelectorAll(':popover-open')) {
      const opener = openers.get(popup);
      if (opener && opener.isConnected && !popup.contains(button) && (opener === button || opener.contains(button) || button.contains(opener))) { closing = { button, popup }; return; }
    }
  }, true);
  document.addEventListener('click', (event) => {
    const button = triggerOf(event.target);
    if (closing) {
      const { popup } = closing;
      closing = null;
      if (button && !popup.matches(':popover-open')) { event.stopImmediatePropagation(); event.preventDefault(); return; }
    }
    if (button) pressed = { button, time: performance.now() };
  }, true);
  document.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open' && pressed && performance.now() - pressed.time < 600) openers.set(event.target, pressed.button);
  }, true);
})();
