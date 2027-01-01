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
    node._live = true;
    const fromRight = node.classList.contains('user');
    const side = (fromRight ? 1 : -1) * between(2, 9);
    node.animate([
      { opacity: 0, transform: `translate(${side}px, ${between(9, 18)}px) rotate(${between(-.5, .5)}deg) scale(${between(.97, .99)})` },
      { opacity: 1, transform: 'none' },
    ], { duration: between(380, 560), easing: spring });
  }

  // Text of an answer that is being written fades in word by word, in reading order. The pace follows the length: the words of
  // a short answer come one at a time, a long one goes faster. Every new piece sets the pace anew for all words still waiting, so
  // the text flows evenly and keeps up with a fast model. The block is rebuilt on every update, so the words that are still fading are wrapped again
  // and carry on from where they were.
  const TIME = 380; // one word's fade
  const SLOWEST = 45, FASTEST = 6; // ms between words: a short answer, a very long one
  const LAG = 700, WHOLE = 1600; // the waiting words are spread over this long at most: while streaming, and when all came at once
  const FRAME = 20; // words closer together than this appear as one group
  const paceOf = (words) => Math.max(FASTEST, Math.min(SLOWEST, SLOWEST * Math.sqrt(40 / Math.max(1, words))));
  const wordsIn = (text) => text.match(/\S+/g)?.length ?? 0;
  const textual = new Set(['P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE']);
  const lengthsOf = (kids) => kids.map((kid) => kid.textContent.length);
  function wrapRange(block, { from, to, times }, now, marks) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const pieces = [];
    let position = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.nodeValue.length;
      const first = Math.max(from, position), last = Math.min(to, position + length);
      if (last > first && !node.parentElement?.closest('.katex')) pieces.push([node, first - position, last - position]);
      position += length;
      if (position >= to) break;
    }
    // Cut the new text out of its text nodes and split it into words (each with the space after it).
    const cut = pieces.map(([node, first, last]) => {
      const middle = first > 0 ? node.splitText(first) : node;
      if (last - first < middle.nodeValue.length) middle.splitText(last - first);
      return { middle, opens: first === 0, parts: middle.nodeValue.match(/\S+\s*|\s+/g) ?? [] };
    });
    const fade = (node, at) => { node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TIME, easing: 'ease-out', fill: 'backwards' }).currentTime = now - at; };
    // A bullet, a link's icon and the frame of inline code arrive with their first word, not before it.
    const openers = (node) => {
      const found = [];
      for (let child = node; child.parentElement && child !== block; child = child.parentElement) {
        for (let before = child.previousSibling; before; before = before.previousSibling) if (before.textContent.trim()) return found;
        if (child.parentElement !== block && child.parentElement.matches('li, a, code')) found.push(child.parentElement);
      }
      return found;
    };
    let seen = 0;
    for (const { middle, opens, parts } of cut) {
      const framed = opens && parts.some((part) => part.trim()) ? openers(middle) : [];
      const fragment = document.createDocumentFragment();
      let group = null, shared;
      for (const part of parts) {
        if (!part.trim()) { if (group) group.firstChild.data += part; else fragment.append(part); continue; }
        const at = times[Math.min(seen++, times.length - 1)];
        if (!group || at !== shared) { // words with the same moment appear as one group
          group = document.createElement('span');
          group.append(document.createTextNode(''));
          fragment.append(group);
          fade(group, at);
          marks.push({ at, node: group });
          for (const node of framed.splice(0)) fade(node, at);
          shared = at;
        }
        group.firstChild.data += part;
      }
      middle.replaceWith(fragment);
    }
  }
  // When each waiting word (and block) may appear: in order, after the ones already on their way.
  function setPace(chunks, length, now) {
    let waiting = 0, latest = -Infinity;
    for (const { times = [] } of chunks) for (const at of times) if (at > now) waiting++; else latest = Math.max(latest, at);
    const step = Math.min(paceOf(length), (latest === -Infinity ? WHOLE : LAG) / Math.max(1, waiting));
    const size = Math.ceil(FRAME / step);
    const first = Math.max(now, latest + step);
    let place = 0;
    for (const { run, times } of chunks) {
      if (run) { if (run.start > now) run.start = first + place * step; continue; }
      times.forEach((at, index) => { if (at > now) times[index] = first + Math.floor(place++ / size) * size * step; });
    }
  }
  function textFade(state, kids, now) {
    const was = state.lengths ?? [];
    const waiting = state.chunks.length;
    kids.forEach((kid, index) => {
      const text = kid.textContent;
      const from = index >= state.count ? 0 : was[index] ?? text.length;
      if (index >= state.count && !textual.has(kid.tagName)) { // code, a table: the block comes in as a whole
        const run = { start: Infinity, delay: between(0, 90), duration: between(320, 520), dx: between(-4, 4), dy: between(6, 12), turn: between(-.3, .3) };
        state.running.set(index, run);
        state.chunks.push({ index, run });
      } else if (text.length > from) {
        const words = wordsIn(text.slice(from));
        if (words) state.chunks.push({ index, from, to: text.length, times: Array(words).fill(Infinity) });
      }
    });
    state.lengths = lengthsOf(kids);
    if (state.chunks.length > waiting) setPace(state.chunks, kids.reduce((sum, kid) => sum + wordsIn(kid.textContent), 0), now);
    state.chunks = state.chunks.filter(({ index, run, times }) => index < kids.length && now < (run ? run.start : times.at(-1) + TIME));
    for (const chunk of state.chunks) if (!chunk.run) wrapRange(kids[chunk.index], chunk, now, state.marks);
  }

  // The strip under a finished answer (copy, retry, branch, tokens and cost, time): the strip rises into place and its parts
  // follow one after another; parts that are added to it later (the numbers arrive after the icons) fade in on their own.
  const rise = [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }];
  function stripIn(strip) {
    strip.animate(rise, { duration: 420, easing: settle });
    [...strip.children].forEach((part, index) => part.animate(rise, { duration: 420, delay: 60 + index * 55, easing: settle, fill: 'backwards' }));
  }
  function partIn(part) {
    part.animate([{ opacity: 0, transform: 'translateX(-5px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: settle });
  }

  // Whatever else appears in an answer that is being written (the task list and each task as it is added, the thinking block, the
  // steps it took) rises into place too. Lists are often rebuilt as a whole when one entry changes, so an entry counts as new
  // only when its look and text were not there before; one that is still arriving carries on from where it was.
  const itemSeen = new WeakMap();
  const keyOf = (node) => node.tagName + '|' + node.className + '|' + node.textContent.slice(0, 80);
  function itemIn(node, container) {
    if (node.nodeType !== 1 || node.classList.contains('glide-mark') || getComputedStyle(node).display === 'inline') return;
    let known = itemSeen.get(container);
    if (!known) itemSeen.set(container, known = new Map());
    const key = keyOf(node);
    const before = known.get(key);
    const now = performance.now();
    if (before === undefined) {
      known.set(key, now);
      node.animate(rise, { duration: 420, easing: settle });
      // What came inside it arrives with it and is not announced again when the list is rebuilt.
      for (const inner of node.querySelectorAll('*')) {
        const parent = inner.parentElement;
        let map = itemSeen.get(parent);
        if (!map) itemSeen.set(parent, map = new Map());
        map.set(keyOf(inner), -Infinity);
      }
    } else if (now - before < 420) node.animate(rise, { duration: 420, easing: settle }).currentTime = now - before;
  }

  // The answer starts over (a progress note gives way to the next text): what comes now is new from its first word.
  window.relayFadeAnew = (body) => {
    const state = streams.get(body);
    if (state) Object.assign(state, { count: 0, lengths: [], chunks: [], running: new Map(), target: 0 });
  };

  // An answer grows line by line with its words. Given its full new height at once, it would push what stands under it (the
  // task list, the Thinking line) down in jumps, far ahead of the text that is still fading in.
  const LEAD = 120, GLIDE = 80; // ms: a line opens just before its first word; how softly the height follows
  window.relayHoldHeight = (body) => {
    if (reduced.matches || document.hidden || body.hasAttribute('data-growing') || !log.contains(body)) return;
    body.style.height = body.offsetHeight + 'px';
    body.setAttribute('data-growing', '');
  };
  function releaseHeight(body) {
    body.style.height = '';
    body.removeAttribute('data-growing');
  }
  function growWith(body, state) {
    if (!body.hasAttribute('data-growing')) return;
    const top = body.getBoundingClientRect().top;
    const bottomOf = (node) => node.getBoundingClientRect().bottom - top;
    state.full = body.lastElementChild ? bottomOf(body.lastElementChild) : 0;
    state.marks = state.marks.map(({ at, node }) => ({ at, bottom: Math.min(state.full, bottomOf(node)) })).sort((a, b) => a.at - b.at);
    if (state.growing) return;
    state.growing = true;
    let shown = body.offsetHeight, last = performance.now();
    const step = () => {
      const now = performance.now();
      if (!body.isConnected || reduced.matches) { state.growing = false; releaseHeight(body); return; }
      while (state.marks.length && state.marks[0].at <= now + LEAD) state.target = Math.max(state.target ?? 0, state.marks.shift().bottom);
      if (!state.marks.length) state.target = state.full;
      // One slow frame is not made up for with a jump; when frames hardly come at all, there is no glide to keep.
      const passed = now - last > 250 ? Infinity : Math.min(34, now - last);
      shown += ((state.target || shown) - shown) * (1 - Math.exp(-passed / GLIDE));
      last = now;
      const done = !state.marks.length && Math.abs(state.full - shown) < .5;
      if (done) { state.growing = false; releaseHeight(body); } else body.style.height = shown + 'px';
      if (typeof syncChatScrollPosition === 'function') syncChatScrollPosition();
      if (!done) requestAnimationFrame(step);
    };
    step();
  }

  function blocksIn(body) {
    const kids = [...body.children];
    let state = streams.get(body);
    if (!state) {
      const row = body.closest('.chat-message');
      const live = Boolean(row?._live) && row.classList.contains('assistant'); // an answer that is arriving now: not one loaded from history, and not the user's own message
      state = { count: live ? 0 : kids.length, running: new Map(), lengths: live ? kids.map(() => 0) : lengthsOf(kids), chunks: [] };
      streams.set(body, state);
      if (!live) { releaseHeight(body); return; }
    }
    const now = performance.now();
    state.marks = [];
    textFade(state, kids, now);
    kids.forEach((kid, index) => {
      const run = state.running.get(index);
      if (!run) return;
      const elapsed = now - run.start;
      if (elapsed >= run.delay + run.duration) { state.running.delete(index); return; }
      // The block is built anew on every update; the new copy picks the movement up where the old one was.
      const motion = kid.animate([
        { opacity: 0, transform: `translate(${run.dx}px, ${run.dy}px) rotate(${run.turn}deg)` },
        { opacity: 1, transform: 'none' },
      ], { duration: run.duration, delay: run.delay, easing: settle, fill: 'backwards' });
      motion.currentTime = elapsed;
      state.marks.push({ at: run.start, node: kid });
    });
    state.count = kids.length < state.count ? kids.length : Math.max(state.count, kids.length);
    if (kids.length < state.running.size) for (const index of [...state.running.keys()]) if (index >= kids.length) state.running.delete(index);
    growWith(body, state);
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
    // The PDF pages keep the browser's own wheel scrolling: it runs apart from the page's busy moments (a page being drawn),
    // where a scroll moved by script would stutter with them.
    if (event.target instanceof Element && event.target.closest('textarea, input, select, .monaco-editor, .xterm, canvas, webview, iframe, .pdf-scroll')) return;
    const node = scrollable(event.target, event.deltaY);
    if (!node) return;
    event.preventDefault();
    if (node === log) window.relayChatBarRelease?.();
    const pixels = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaMode === 2 ? event.deltaY * node.clientHeight : event.deltaY;
    let glide = glides.get(node);
    if (!glide) glides.set(node, glide = { target: node.scrollTop, position: node.scrollTop, frame: 0, ease: 0.1 });
    if (!glide.frame) glide.target = glide.position = node.scrollTop;
    // Every notch carries the same distance at the same pace, so a long continuous scroll keeps an even speed.
    glide.target += pixels * 1.15;
    glide.ease = 0.11;
    if (glide.frame) return;
    let last = 0;
    const step = (time) => {
      const room = node.scrollHeight - node.clientHeight;
      glide.target = Math.max(0, Math.min(room, glide.target));
      // Something else moved the view meanwhile (the arrow to the newest message, the bar, the keyboard): that takes over,
      // and this glide must not drag the view back toward where it was heading.
      const moved = node.scrollTop - glide.position;
      // The chat kept the view still while something above it changed size (chat.js data-anchored): the glide moves along
      // with it instead of stopping.
      if (Math.abs(moved) > 3 && node.hasAttribute('data-anchored')) { glide.position += moved; glide.target += moved; }
      else if (Math.abs(moved) > 3) { glide.frame = 0; return; }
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

  let bodyFrame = 0;
  const pendingBodies = new Set();
  new MutationObserver((records) => {
    if (reduced.matches || document.hidden) return;
    const added = [];
    for (const record of records) {
      if (record.target === log) {
        for (const node of record.addedNodes) if (node.nodeType === 1 && node.classList.contains('chat-message')) added.push(node);
      } else if (record.target.classList?.contains('message-body')) pendingBodies.add(record.target);
      else if (record.addedNodes.length) {
        const row = record.target.closest?.('.chat-message');
        if (!row?._live || !row.classList.contains('assistant')) continue; // only under an answer that arrived just now
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.classList.contains('message-actions')) stripIn(node);
          else if (record.target.classList?.contains('message-actions')) partIn(node);
          else if (!record.target.closest('.message-body, .work-status, .message-actions')) itemIn(node, record.target);
        }
      }
    }
    if (added.length && added.length <= 2) added.forEach(messageIn);
    if (pendingBodies.size && !bodyFrame) {
      bodyFrame = requestAnimationFrame(() => {
        bodyFrame = 0;
        const batch = [...pendingBodies];
        pendingBodies.clear();
        batch.forEach(blocksIn);
      });
    }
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

  // Colors are sampled from the selected item. Changing themes need not change its bounds.
  const refreshMarker = new WeakMap();
  window.addEventListener('relay:theme', () => {
    // Change text and surfaces together, before sampling the new selection colors.
    for (const animation of document.getAnimations()) {
      if (animation instanceof CSSTransition && animation.transitionProperty.endsWith('color')) animation.finish();
    }
    document.querySelectorAll('.glide-mark').forEach(mark => refreshMarker.get(mark)?.(false));
  });

  function slidingSelector({ host, item, isActive, kind, hostClass = '', color = null, watch = host, ready = () => true, events = [], attrs = [] }) {
    if (!host) return;
    const mark = document.createElement('i');
    mark.className = 'glide-mark';
    mark.dataset.kind = kind;
    mark.setAttribute('aria-hidden', 'true');
    host.classList.add('glide-on', ...hostClass.split(' ').filter(Boolean));
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    let last = null;
    let running = null;
    let hideTimer = 0;

    // The item's own look, read with the host's override switched off for a moment (no style is painted in between).
    const colorOf = (el) => {
      if (!color) return null;
      host.classList.remove('glide-on');
      const value = getComputedStyle(el)[color];
      host.classList.add('glide-on');
      return value;
    };

    // The selected item's own border, read with the host's override switched off (an item without one gives none).
    const ringOf = (el) => {
      host.classList.remove('glide-on');
      const style = getComputedStyle(el);
      const width = parseFloat(style.borderTopWidth) || 0;
      const ring = width > 0 && style.borderTopStyle !== 'none' ? `inset 0 0 0 ${width}px ${style.borderTopColor}` : 'none';
      host.classList.add('glide-on');
      return ring;
    };

    function update(animate) {
      if (mark.parentNode !== host) host.prepend(mark);
      const el = [...host.querySelectorAll(item)].find(isActive);
      if (!el || !el.offsetWidth || !ready()) {
        mark.style.opacity = '0';
        last = null;
        // Once it has faded, the marker is folded away to nothing: left at its old place it could reach past the end of a shorter
        // list and make that list scroll for no reason.
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => { if (last === null) Object.assign(mark.style, { width: '0px', height: '0px', transform: 'none' }); }, 240);
        return;
      }
      clearTimeout(hideTimer);
      const at = offsetIn(host, el);
      if (!at) return;
      const next = (shapes[kind] ?? shapes.pill)(at, el);
      const paint = colorOf(el);
      if (paint) mark.style.setProperty('--glide-color', paint);
      if (kind === 'pill') mark.style.setProperty('--glide-ring', ringOf(el));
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
    }).observe(watch, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-current', 'aria-selected', 'aria-checked', 'data-active', 'hidden', ...attrs] });
    for (const type of events) host.addEventListener(type, () => update(true), { passive: true });
    refreshMarker.set(mark, update);
    new ResizeObserver(() => update(false)).observe(host);
    host.addEventListener('scroll', () => update(false), { capture: true, passive: true });
    update(false);
    return update;
  }

  window.relayGlide = slidingSelector;
  const hostOf = (selector) => document.querySelector(selector);
  // Some groups are built later than this script runs: wait for them to appear.
  const whenPresent = (selector, make) => {
    const found = document.querySelector(selector);
    if (found) { make(found); return; }
    const watcher = new MutationObserver(() => { const element = document.querySelector(selector); if (element) { watcher.disconnect(); make(element); } });
    watcher.observe(document.body, { childList: true, subtree: true });
  };
  whenPresent('#home-project-tabs', (host) => slidingSelector({ host, item: 'button', isActive: (el) => el.getAttribute('aria-selected') === 'true', kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor' }));
  whenPresent('#home-filters', (host) => slidingSelector({ host, item: '.home-filter', isActive: (el) => el.getAttribute('aria-pressed') === 'true', kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor' }));
  whenPresent('.home-links', (host) => slidingSelector({ host, item: 'button', isActive: (el) => el.hasAttribute('data-on'), kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor', attrs: ['data-on'] }));
  // The highlight in the model list follows the pointer and the keyboard from row to row.
  whenPresent('#model-list', (host) => slidingSelector({ host, item: '.model-option', isActive: (el) => el.matches(':hover') || (!host.matches(':hover') && el.classList.contains('active')), kind: 'hover', hostClass: 'glide-hover', attrs: ['class'], events: ['pointerover', 'pointerleave'] }));
  slidingSelector({ host: hostOf('#model-rail'), item: '.rail-button', isActive: (el) => el.getAttribute('aria-pressed') === 'true', kind: 'pill', hostClass: 'glide-pill', color: 'backgroundColor' });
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

  // The browser panel's tabs open, close and move the same way as Relay's own tabs.
  const pages = document.getElementById('browser-tabs');
  if (pages) {
    let seen = null;
    const tabs = () => [...pages.querySelectorAll(':scope > .browser-tab')];
    const note = () => { seen = new Map(tabs().map((tab) => [tab.dataset.ids, tab.offsetLeft])); };
    new MutationObserver((records) => {
      if (!records.some((r) => r.type === 'childList' && r.target === pages)) return;
      const before = seen;
      if (before && !reduced.matches && !document.hidden) {
        for (const tab of tabs()) {
          const was = before.get(tab.dataset.ids);
          if (was === undefined) tab.animate([{ opacity: 0, scale: '.86' }, { opacity: 1, scale: '1' }], { duration: 360, easing: curve });
          else if (Math.abs(was - tab.offsetLeft) > 1) tab.animate([{ translate: (was - tab.offsetLeft) + 'px' }, { translate: '0px' }], { duration: 380, easing: curve });
        }
      }
      note();
    }).observe(pages, { childList: true });
    note();
    if (!tabs().length) seen = null;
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

// Every other tab list and radio group in Relay (the tools, the editors, the dialogs) gets the same sliding marker, found
// by its role. The kind is chosen from how the selected item looks: a filled item becomes a gliding pill, an underlined one
// a gliding underline. Anything that shows its selection some other way is left as it was.
(() => {
  const handled = new WeakSet();
  const alpha = (color) => {
    const slash = /\/\s*([\d.]+%?)\s*\)/.exec(color);
    if (slash) return slash[1].endsWith('%') ? parseFloat(slash[1]) / 100 : parseFloat(slash[1]);
    const rgba = /rgba\(([^)]+)\)/.exec(color);
    if (rgba) return parseFloat(rgba[1].split(',')[3] ?? '1');
    return color && color !== 'transparent' ? 1 : 0;
  };
  const on = (el) => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true';
  function discover() {
    for (const host of document.querySelectorAll('[role="tablist"], [role="radiogroup"]')) {
      if (handled.has(host) || host.classList.contains('glide-on') || host.id === 'tab-strip' || host.id === 'reasoning-list' || !host.offsetWidth) continue;
      const items = [...host.querySelectorAll('[role="tab"], [role="radio"], :scope > button')];
      const active = items.find(on);
      if (!active) continue;
      const style = getComputedStyle(active);
      let kind = null;
      if (alpha(style.backgroundColor) > 0.03) kind = 'pill';
      else if (parseFloat(style.borderBottomWidth) >= 1.5 && alpha(style.borderBottomColor) > 0.1) kind = 'underline';
      handled.add(host);
      if (!kind) continue;
      window.relayGlide?.({ host, item: '[role="tab"], [role="radio"], button', isActive: on, kind, hostClass: kind === 'pill' ? 'glide-pill' : 'glide-underline', color: kind === 'pill' ? 'backgroundColor' : 'borderBottomColor' });
    }
  }
  let queued = 0;
  const schedule = () => { if (!queued) queued = setTimeout(() => { queued = 0; discover(); }, 250); };
  const chat = document.getElementById('chat-log');
  new MutationObserver((records) => {
    if (queued) return;
    for (let i = 0; i < records.length; i++) {
      const target = records[i].target;
      if (chat && (target === chat || chat.contains(target))) continue;
      schedule();
      break;
    }
  }).observe(document.body, { childList: true, subtree: true });
  schedule();
})();

// Panels that change height (the context card, the subagents dock, the results list) grow and shrink smoothly instead of snapping.
// A change of their content is noticed as it happens: the new height is measured before anything is painted and the panel
// plays from the old height to the new one.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const heights = new WeakMap();
  const watched = new WeakSet();
  const natural = (element) => element.getBoundingClientRect().height;
  function changed(element) {
    let before = heights.get(element);
    const moving = element._heightGlide?.playState === 'running';
    if (moving) { before = natural(element); element._heightGlide.cancel(); } // what is on screen now: the animated height
    const height = natural(element);
    heights.set(element, height);
    if (before === undefined || reduced.matches || element.hidden || before < 8 || height < 8 || Math.abs(height - before) < 4) return;
    const box = getComputedStyle(element).boxSizing === 'border-box';
    const pad = box ? 0 : height - parseFloat(getComputedStyle(element).height);
    const glide = element.animate([{ height: (before - pad) + 'px', overflow: 'clip' }, { height: (height - pad) + 'px', overflow: 'clip' }], { duration: 400, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    element._heightGlide = glide;
    glide.onfinish = glide.oncancel = () => { if (element._heightGlide !== glide) return; element._heightGlide = null; heights.set(element, natural(element)); };
  }
  const scan = () => {
    for (const element of document.querySelectorAll('#context-panel, #agents-dock, #results-panel, #limit-popover, .chat-side-cards > *')) {
      if (watched.has(element)) continue;
      watched.add(element);
      heights.set(element, natural(element));
      new MutationObserver(() => changed(element)).observe(element, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-collapsed', 'hidden', 'open'] });
    }
  };
  scan();
  setInterval(scan, 1500);
  // A card that is built later (the context card is made the first time it is needed) is picked up at once, not up to a second later,
  // so its very first change of size is animated too.
  const cardsHost = document.getElementById("chat-side-cards");
  if (cardsHost) new MutationObserver(scan).observe(cardsHost, { childList: true });
})();

// Hovering the ticked bar beside the chat shows what is there: the question and the start of the answer at that place.
(() => {
  const bar = document.getElementById('chat-scroll-position');
  const chat = document.getElementById('chat-log');
  if (!bar || !chat) return;
  const card = document.createElement('div');
  card.className = 'scroll-peek';
  card.setAttribute('aria-hidden', 'true');
  const title = document.createElement('strong');
  const text = document.createElement('p');
  card.append(title, text);
  document.body.append(card);

  // The ticks swell toward the pointer like a lens, with rounded ends. The swollen ones sit on the bar's own rows (every 7px
  // from the top of the bar, from the same left edge, so each lies over the line it belongs to); a short bell shape sets how
  // far each one reaches, and each row keeps its own element so the lengths ease from row to row as the pointer moves.
  const PITCH = 7, ROWS = 9, SWELL = 16, SPREAD_PX = 11;
  const lens = document.createElement('div');
  lens.className = 'scroll-lens';
  lens.setAttribute('aria-hidden', 'true');
  const lines = Array.from({ length: ROWS }, () => lens.appendChild(document.createElement('i')));
  document.body.append(lens);
  function swell(box, y) {
    const center = Math.round((y - box.top) / PITCH);
    lens.style.left = (box.left + (box.width - 7) / 2) + 'px';
    for (let offset = -(ROWS >> 1); offset <= (ROWS >> 1); offset++) {
      const row = center + offset;
      const line = lines[((row % ROWS) + ROWS) % ROWS];
      const top = row * PITCH;
      if (row < 0 || top > box.height - 2) { line.style.width = '0px'; continue; }
      const reach = Math.exp(-((((top - (y - box.top)) / SPREAD_PX)) ** 2));
      line.style.top = (box.top + top) + 'px';
      line.style.width = (7 + SWELL * reach).toFixed(1) + 'px';
      line.style.opacity = (0.3 + 0.7 * reach).toFixed(2);
    }
    lens.dataset.shown = '1';
  }
  const words = (row) => (row?.querySelector('.message-body')?.textContent ?? row?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rowsOf = () => [...chat.querySelectorAll(':scope > .chat-message')];
  let frame = 0, lastY = 0;
  function show() {
    frame = 0;
    const box = bar.getBoundingClientRect();
    if (!box.height) return;
    const fraction = Math.min(1, Math.max(0, (lastY - box.top) / box.height));
    const above = window.relayEarlierTurns.height(); // turns that are not loaded yet
    const target = fraction * (above + Math.max(0, chat.scrollHeight - chat.clientHeight)) - above + chat.clientHeight * 0.3;
    const view = chat.getBoundingClientRect();
    const rows = rowsOf().filter((row) => !row.hidden);
    if (!rows.length) return;
    let index = target < 0 ? rows.indexOf(window.relayEarlierTurns.turnAt((above + target) / above))
      : rows.findIndex((row) => !row.hasAttribute('data-earlier') && row.getBoundingClientRect().bottom - view.top + chat.scrollTop > target);
    if (index < 0) index = rows.length - 1;
    // The question that started this part of the chat, and the start of what answered it.
    let ask = index;
    while (ask > 0 && !rows[ask].classList.contains('user')) ask--;
    const reply = rows.slice(ask + 1).find((row) => row.classList.contains('assistant'));
    const question = words(rows[ask]);
    title.textContent = (question || (rows[ask].classList.contains('user') ? 'Attachment' : 'Reply')).slice(0, 80);
    const answer = words(reply ?? (rows[ask].classList.contains('assistant') ? rows[ask] : null));
    text.textContent = answer.slice(0, 220);
    text.hidden = !answer;
    card.dataset.shown = '1';
    const height = card.offsetHeight;
    card.style.left = Math.round(box.right + 14) + 'px';
    card.style.top = Math.round(Math.min(window.innerHeight - height - 8, Math.max(8, lastY - height / 2))) + 'px';
    swell(box, lastY);
  }
  bar.addEventListener('pointermove', (event) => { lastY = event.clientY; if (!frame) frame = requestAnimationFrame(show); });
  bar.addEventListener('pointerenter', (event) => { lastY = event.clientY; if (!frame) frame = requestAnimationFrame(show); });
  bar.addEventListener('pointerleave', () => { delete card.dataset.shown; delete lens.dataset.shown; });
  bar.addEventListener('pointerup', () => { if (!bar.matches(':hover')) { delete card.dataset.shown; delete lens.dataset.shown; } });
})();

// When a card of a stack appears, disappears or changes height, the ones next to it glide to their new places instead of
// jumping (the results card closing lets the context card slide up, a new chat in the list pushes the others down, and so on).
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const glide = 'cubic-bezier(.22, 1, .36, 1)';
  function stack(container) {
    const was = new WeakMap(); // child -> where it was (layout position inside the container)
    const shown = () => [...container.children].filter((child) => child.offsetParent !== null && !child.classList.contains('glide-mark'));
    const remember = () => { for (const child of shown()) was.set(child, { x: child.offsetLeft, y: child.offsetTop }); };
    const current = (child) => { const parts = (getComputedStyle(child).translate || 'none').split(' '); return parts[0] === 'none' ? { x: 0, y: 0 } : { x: parseFloat(parts[0]) || 0, y: parseFloat(parts[1] ?? '0') || 0 }; };
    new MutationObserver(() => {
      if (!reduced.matches && !document.hidden) {
        for (const child of shown()) {
          const before = was.get(child);
          if (!before) continue;
          const dx = before.x - child.offsetLeft, dy = before.y - child.offsetTop;
          if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
          const running = current(child); // already on its way somewhere: continue from where it is now
          for (const animation of child.getAnimations()) if (animation.id === 'stack') animation.cancel();
          const move = child.animate([{ translate: (dx + running.x) + 'px ' + (dy + running.y) + 'px' }, { translate: '0px 0px' }], { duration: 460, easing: glide });
          move.id = 'stack';
        }
      }
      remember();
    }).observe(container, { childList: true, subtree: container.id === 'chat-side-cards', attributes: true, attributeFilter: ['hidden'] });
    remember();
  }
  const attached = new WeakSet();
  const scan = () => {
    for (const container of document.querySelectorAll('#chat-side-cards, #chat-list, #attachments, #results-list, #sources-list')) {
      if (attached.has(container)) continue;
      attached.add(container);
      stack(container);
    }
  };
  scan();
  setInterval(scan, 1500);
  // A card that is built later (the context card is made the first time it is needed) is picked up at once, not up to a second later,
  // so its very first change of size is animated too.
  const cardsHost = document.getElementById("chat-side-cards");
  if (cardsHost) new MutationObserver(scan).observe(cardsHost, { childList: true });
})();

// The folds in the chat (thinking, steps, commands) open and close in a smooth, unhurried move. A fold opened or closed by the
// user is animated; ones that are restored with a chat, or opened by the app, are not. The scroll logic still sees the final
// size at once, so only the picture moves.
(() => {
  const log = document.getElementById('chat-log');
  if (!log) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const touched = new WeakMap(); // fold -> when the user last pressed its summary
  const curve = 'cubic-bezier(.22, 1, .36, 1)';
  const lone = (fold) => fold.querySelector(':scope > summary');
  function sizes(fold, openHeight, closedHeight) {
    const style = getComputedStyle(fold);
    const pad = style.boxSizing === 'border-box' ? 0 : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    return [Math.max(0, closedHeight - pad), Math.max(0, openHeight - pad)];
  }
  function play(fold, from, to, done) {
    fold._foldMove?.cancel();
    // A fold inside another that is still moving: the outer one has a fixed height and clip while it moves, which would hide the
    // inner one growing. The outer ones finish at once (they are already where they are going).
    for (let outer = fold.parentElement?.closest("details"); outer; outer = outer.parentElement?.closest("details")) outer._foldMove?.cancel();
    const move = fold.animate([{ height: from + 'px', overflow: 'clip' }, { height: to + 'px', overflow: 'clip' }], { duration: 480, easing: curve });
    fold._foldMove = move;
    move.onfinish = () => { if (fold._foldMove === move) fold._foldMove = null; done?.(); };
    move.oncancel = () => { if (fold._foldMove === move) fold._foldMove = null; };
  }
  const press = (event) => {
    const summary = event.target instanceof Element ? event.target.closest('summary') : null;
    const fold = summary?.parentElement;
    if (!fold || fold.tagName !== 'DETAILS' || !log.contains(fold) || lone(fold) !== summary) return;
    touched.set(fold, performance.now());
    if (reduced.matches || event.type !== 'click') return;
    if (!fold.open) {
      // Opening: the fold is opened here, by hand, and its move starts in the same moment. Left to the browser, the fold would show
      // at its full size for a frame (the "toggle" event that starts the move comes after that frame): it would jump out, fall back to
      // the closed size and then grow again.
      event.preventDefault();
      const closed = fold.getBoundingClientRect().height;
      fold._openedHere = true;
      fold.open = true;
      const full = fold.getBoundingClientRect().height;
      play(fold, sizes(fold, closed, 0)[1], sizes(fold, full, 0)[1]);
      return;
    }
    if (fold._folding) {
      // It is folding up and is pressed again: it opens again from the height it has reached.
      event.preventDefault();
      const reached = fold.getBoundingClientRect().height;
      fold._foldMove?.cancel();
      fold._folding = false;
      const full = fold.getBoundingClientRect().height; // the natural height now that the fold's own move is gone
      play(fold, sizes(fold, reached, 0)[1], sizes(fold, full, 0)[1]);
      return;
    }
    // Closing: the fold stays open while it folds up, then the app's own handling of the close runs.
    event.preventDefault();
    const openHeight = fold.getBoundingClientRect().height;
    const closedHeight = summary.getBoundingClientRect().height;
    const [to, from] = sizes(fold, openHeight, closedHeight);
    fold._folding = true;
    play(fold, from, to, () => { fold._folding = false; fold.open = false; });
  };
  log.addEventListener('click', press, true);
  log.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') press(event); }, true);
  // Opening: the fold has its final size when the event arrives; it plays from the summary's height to that.
  log.addEventListener('toggle', (event) => {
    const fold = event.target;
    if (!(fold instanceof HTMLDetailsElement) || !fold.open || reduced.matches) return;
    if (fold._openedHere) { fold._openedHere = false; return; } // its move was started when it was pressed
    if (performance.now() - (touched.get(fold) ?? -1e9) > 700) return;
    const summary = lone(fold);
    if (!summary) return;
    const [from, to] = sizes(fold, fold.getBoundingClientRect().height, summary.getBoundingClientRect().height);
    play(fold, from, to);
  }, true);
})();

// A picture in the preview or in the file viewer zooms with the wheel (toward the pointer), pans by dragging while it is
// enlarged, and goes back to its size on a double press.
(() => {
  const states = new WeakMap();
  const state = (img) => { let s = states.get(img); if (!s) states.set(img, s = { scale: 1, x: 0, y: 0 }); return s; };
  const paint = (img, s, easy) => {
    img.style.transition = easy ? 'transform 120ms ease-out' : 'none';
    img.style.transform = s.scale === 1 && !s.x && !s.y ? '' : `translate(${s.x}px, ${s.y}px) scale(${s.scale})`;
    img.style.cursor = s.scale > 1 ? 'grab' : '';
  };
  const target = (event) => (event.target instanceof Element ? event.target.closest('.viewer-image, #image-preview') : null);
  document.addEventListener('wheel', (event) => {
    const img = target(event);
    if (!img) return;
    event.preventDefault();
    const s = state(img);
    const box = img.getBoundingClientRect();
    const next = Math.min(8, Math.max(1, s.scale * Math.exp(-event.deltaY * 0.0016)));
    const ratio = next / s.scale;
    // The point under the pointer stays where it is while the picture grows around its center.
    s.x += (event.clientX - (box.left + box.width / 2)) * (1 - ratio);
    s.y += (event.clientY - (box.top + box.height / 2)) * (1 - ratio);
    s.scale = next;
    if (next === 1) { s.x = 0; s.y = 0; }
    paint(img, s, true);
  }, { capture: true, passive: false });
  let drag = null;
  document.addEventListener('pointerdown', (event) => {
    const img = target(event);
    if (!img || event.button !== 0) return;
    const s = state(img);
    if (s.scale <= 1) return;
    drag = { img, s, x: event.clientX - s.x, y: event.clientY - s.y };
    img.setPointerCapture?.(event.pointerId);
    img.style.cursor = 'grabbing';
    event.preventDefault();
  }, true);
  document.addEventListener('pointermove', (event) => {
    if (!drag) return;
    drag.s.x = event.clientX - drag.x;
    drag.s.y = event.clientY - drag.y;
    paint(drag.img, drag.s, false);
  }, true);
  const release = () => { if (drag) { drag.img.style.cursor = drag.s.scale > 1 ? 'grab' : ''; drag = null; } };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('dblclick', (event) => {
    const img = target(event);
    if (!img) return;
    const s = state(img);
    const box = img.getBoundingClientRect();
    if (s.scale > 1) { s.scale = 1; s.x = 0; s.y = 0; }
    else { s.scale = 2.5; s.x += (event.clientX - (box.left + box.width / 2)) * (1 - 2.5); s.y += (event.clientY - (box.top + box.height / 2)) * (1 - 2.5); }
    paint(img, s, true);
  }, true);
  // A different picture in the preview starts at its own size.
  const preview = document.getElementById('image-preview');
  if (preview) new MutationObserver(() => { const s = state(preview); s.scale = 1; s.x = 0; s.y = 0; paint(preview, s, false); }).observe(preview, { attributes: true, attributeFilter: ['src'] });
})();

// Opening or closing a side panel (the PDF viewer, a document, the terminal) narrows or widens the chat, and the text wraps
// differently. The line the reader was on must not move: the message at the top of the view is remembered before the panel
// starts and put back at the same place on every frame of the slide and once more when it is over.
(() => {
  const log = document.getElementById('chat-log');
  if (!log) return;
  const root = document.documentElement;
  let anchor = null, frame = 0, settle = 0;
  const atEnd = () => log.scrollHeight - log.clientHeight - log.scrollTop <= 12;
  function capture() {
    anchor = null;
    if (log.hidden) return;
    if (atEnd()) { anchor = { bottom: true }; return; }
    const view = log.getBoundingClientRect();
    let fallback = null;
    for (const row of log.children) {
      const box = row.getBoundingClientRect();
      if (box.bottom <= view.top + 4) continue;
      if (box.top >= view.top - 4 && box.top < view.bottom) {
        anchor = { row, edge: 'top', offset: box.top - view.top };
        return;
      }
      fallback ??= { row, edge: 'bottom', offset: box.bottom - view.bottom };
    }
    if (fallback) anchor = fallback;
  }
  function hold() {
    if (!anchor || log.hidden) return;
    if (anchor.bottom) {
      log.scrollTop = log.scrollHeight;
      window.relayChatBar?.();
      return;
    }
    if (!anchor.row?.isConnected) return;
    const view = log.getBoundingClientRect();
    const box = anchor.row.getBoundingClientRect();
    const delta = anchor.edge === 'bottom'
      ? (box.bottom - view.bottom) - anchor.offset
      : (box.top - view.top) - anchor.offset;
    if (Math.abs(delta) > 0.5) {
      log.scrollTop += delta;
      window.relayChatBar?.();
    }
  }
  function follow() {
    hold();
    if (root.hasAttribute('data-panel-sliding')) frame = requestAnimationFrame(follow);
    else frame = 0;
  }
  window.relayChatAnchor = { capture, hold };
  new MutationObserver(() => {
    if (root.hasAttribute('data-panel-sliding')) { if (!frame) frame = requestAnimationFrame(follow); }
    else {
      // The slide is over: the whole chat is laid out once more, so the place is put back after that too.
      hold();
      clearTimeout(settle);
      settle = setTimeout(() => { hold(); anchor = null; }, 120);
    }
  }).observe(root, { attributes: true, attributeFilter: ['data-panel-sliding'] });
})();
