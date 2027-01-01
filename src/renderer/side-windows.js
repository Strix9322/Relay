// The small windows at the side of the chat (the quick question, a subagent's chat): where they stand and how they fold.
// Never over the chat: beside its column, which stays centred, and in a narrow pane between the messages and the message
// box, with the messages ending above them. With two open, one stands on the other.
(() => {
  const host = document.querySelector('.workspace > main');
  const bar = host?.querySelector('.composer');
  const chat = document.getElementById('chat-log');
  if (!bar || !chat) return;
  const cards = document.getElementById('chat-side-cards'); // files, context, subagents: they end above the windows
  const GAP = 12, BETWEEN = 8, NARROWEST = 290, WIDEST = 400, COLUMN = 825;
  const open = new Map(); // window -> { order: the lower one stands below, name, fold: its button, folding, stop }

  function release() {
    chat.style.marginBottom = '';
    host.style.removeProperty('--side-ask-top');
    host.style.removeProperty('--side-ask-lift');
    for (const card of cards?.children ?? []) card.style.minHeight = '';
  }

  function place() {
    const list = [...open].sort((a, b) => a[1].order - b[1].order).map(([panel]) => panel);
    if (!list.length) return release();
    const area = host.getBoundingClientRect();
    const edge = cards ? Math.min(28, parseFloat(getComputedStyle(cards).right) || GAP) : GAP; // clear of the split handle, like the cards
    const free = (area.width - COLUMN) / 2 - GAP - edge;
    const beside = free >= NARROWEST;
    const width = beside ? Math.min(WIDEST, free) : bar.offsetWidth;
    const right = beside ? edge : (area.width - width) / 2;
    let base = GAP;
    if (!beside) {
      const dock = parseFloat(document.documentElement.style.getPropertyValue('--composer-dock')) || 0;
      base = area.bottom - bar.getBoundingClientRect().top + dock + 8;
    }
    for (const panel of list) { panel.style.width = width + 'px'; panel.style.right = right + 'px'; }
    // Only cards in the windows' own strip give way to them. Always clear stale minHeight first so a
    // collapsed subagents dock never stays stretched to its previous open height.
    for (const card of cards?.children ?? []) card.style.minHeight = '';
    const under = Boolean(cards) && cards.getBoundingClientRect().left < area.right - right - 1;
    const shown = under ? [...cards.children].filter((card) => card.offsetHeight) : [];
    // A window stops where the cards above would no longer be usable: a folded dock keeps its line, the others a few rows.
    let needed = shown.length ? cards.getBoundingClientRect().top - area.top + 10 : 60;
    for (const card of shown) {
      const least = card.matches('.agents-dock[data-collapsed]') ? card.offsetHeight : Math.min(card.scrollHeight + 2, card.matches('.agents-dock') ? 160 : 96);
      card.style.minHeight = least + 'px';
      needed += least + 10;
    }
    const most = area.height - base - needed;
    let limit = Math.min(560, most, shown.length || !beside ? (area.height - (beside ? 0 : base)) * .55 : most);
    const unfolded = list.filter((panel) => !panel.hasAttribute('data-collapsed'));
    if (unfolded.length > 1) {
      const folded = list.filter((panel) => !unfolded.includes(panel)).reduce((sum, panel) => sum + panel.offsetHeight, 0);
      limit = Math.min(limit, (area.height - base - 60 - folded - BETWEEN * (list.length - 1)) / unfolded.length);
    }
    let bottom = base;
    for (const panel of list) {
      panel.style.bottom = bottom + 'px';
      panel.style.maxHeight = Math.max(150, limit) + 'px';
      bottom += panel.offsetHeight + BETWEEN;
    }
    const taken = bottom - base - BETWEEN;
    // The windows stay on the message box; the buttons that float there (to the latest message, the changes) go above them.
    if (beside) host.style.removeProperty('--side-ask-lift');
    else host.style.setProperty('--side-ask-lift', taken + 8 + 'px');
    if (under) host.style.setProperty('--side-ask-top', base + taken + 10 + 'px');
    else host.style.removeProperty('--side-ask-top');
    chat.style.marginBottom = beside ? '' : taken + 8 + 'px';
  }

  let queued = 0;
  const later = () => { queued ||= requestAnimationFrame(() => { queued = 0; place(); }); };
  const resized = new ResizeObserver(later);
  resized.observe(host);
  resized.observe(bar);
  if (cards) new MutationObserver(later).observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-collapsed', 'data-expanded'] });

  function mark(panel, folded) {
    const entry = open.get(panel);
    panel.toggleAttribute('data-collapsed', folded);
    entry.fold.title = folded ? 'Show ' + entry.name : 'Fold down';
    entry.fold.setAttribute('aria-label', entry.fold.title);
    entry.fold.setAttribute('aria-expanded', String(!folded));
  }

  // Folds a window down to its title line or opens it again, sliding; what is inside keeps its layout meanwhile.
  function fold(panel, folded) {
    const entry = open.get(panel);
    if (!entry || folded === panel.hasAttribute('data-collapsed')) return;
    const log = panel.querySelector('.side-ask-log');
    const from = panel.offsetHeight; // also in the middle of the opposite movement
    if (entry.folding) { entry.folding.cancel(); entry.stop(); }
    if (folded && panel.contains(document.activeElement)) entry.fold.focus();
    const full = log.offsetHeight;
    mark(panel, folded);
    if (!folded) log.scrollTop = log.scrollHeight;
    place();
    const to = panel.offsetHeight;
    if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    log.style.height = (folded ? full : log.offsetHeight) + 'px';
    panel.setAttribute('data-folding', '');
    const timing = { duration: 300, easing: 'cubic-bezier(.32, .72, 0, 1)' };
    const moving = entry.folding = panel.animate({ height: [from + 'px', to + 'px'] }, timing);
    const fading = [...panel.children].slice(1).map((part) => part.animate({ opacity: folded ? [1, 0] : [0, 1] }, timing));
    entry.stop = () => {
      if (entry.folding === moving) entry.folding = null;
      for (const fade of fading) fade.cancel();
      panel.removeAttribute('data-folding');
      log.style.height = '';
    };
    moving.addEventListener('finish', entry.stop);
    // What stands above moves with it in the same frame, so they never run into each other.
    const follow = () => { if (entry.folding === moving && open.has(panel)) { place(); requestAnimationFrame(follow); } };
    follow();
  }

  let activeMic;
  document.addEventListener('relay:dictation', ({ detail }) => {
    activeMic?.classList.toggle('recording', detail === 'recording');
    activeMic?.classList.toggle('working', detail === 'working');
    if (detail === 'idle') activeMic = null;
  });

  window.relaySideWindows = {
    microphone(input) {
      const mic = document.createElement('button');
      mic.type = 'button';
      mic.className = 'icon-button side-ask-mic';
      mic.title = 'Dictate';
      mic.setAttribute('aria-label', mic.title);
      mic.innerHTML = '<i class="ph ph-microphone" aria-hidden="true"></i>';
      mic.hidden = !window.relayDictation;
      mic.addEventListener('click', () => {
        if (window.relayDictation.state() === 'idle') activeMic = mic;
        window.relayDictation.toggle((heard) => {
          if (!input.isConnected) return;
          input.value = [input.value.trimEnd(), heard].filter(Boolean).join(' ').slice(0, input.maxLength);
          input.dispatchEvent(new Event('input'));
          input.focus();
        });
      });
      return mic;
    },
    add(panel, { order, name, button, folded = false }) {
      open.set(panel, { order, name, fold: button, folding: null, stop: null });
      mark(panel, folded);
      host.append(panel);
      place();
      resized.observe(panel);
    },
    remove(panel) {
      if (!open.has(panel)) return;
      open.get(panel).folding?.cancel();
      open.delete(panel);
      resized.unobserve(panel);
      panel.remove();
      place();
    },
    fold,
    place,
  };
})();
