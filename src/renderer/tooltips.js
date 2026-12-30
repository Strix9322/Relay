// Relay's own tooltips in place of the system's. Any element with a title gets one: while the pointer is over it (or it
// has keyboard focus) its title is held here, so the system tooltip never shows, and it is given back afterwards.
(() => {
  const tip = document.createElement('div');
  tip.id = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.popover = 'manual'; // the top layer: above dialogs and menus
  document.body.append(tip);

  const DELAY = 450;
  const GAP = 6;
  let owner = null;
  let text = '';
  let timer = 0;
  let hiddenAt = 0;

  // Code may change the title while it is held ("Copy" becomes "Copied"): the new one is taken in and shown.
  const watcher = new MutationObserver(() => {
    const next = owner?.getAttribute('title');
    if (!next) return;
    text = next;
    owner.setAttribute('title', '');
    watcher.takeRecords();
    if (tip.matches(':popover-open')) show();
  });

  function place() {
    const box = owner.getBoundingClientRect();
    const size = tip.getBoundingClientRect();
    const above = box.top - size.height - GAP;
    // Things in the title bar and tall areas have no room above.
    const top = above >= 4 ? above : Math.min(box.bottom + GAP, innerHeight - size.height - 4);
    const left = Math.min(Math.max(6, box.left + box.width / 2 - size.width / 2), innerWidth - size.width - 6);
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }
  function show() {
    if (!owner?.isConnected || !owner.getClientRects().length) { release(); return; }
    tip.textContent = text;
    if (!tip.matches(':popover-open')) tip.showPopover();
    place();
  }
  function release() {
    clearTimeout(timer);
    if (tip.matches(':popover-open')) { tip.hidePopover(); hiddenAt = Date.now(); }
    if (!owner) return;
    watcher.disconnect();
    if (!owner.getAttribute('title')) owner.setAttribute('title', text);
    owner = null;
  }
  function hold(element) {
    const next = element?.closest?.('[title]') ?? null;
    if (next && next === owner) return;
    release();
    const title = next?.getAttribute('title')?.trim();
    if (!title) return;
    owner = next;
    text = title;
    owner.setAttribute('title', '');
    watcher.observe(owner, { attributes: true, attributeFilter: ['title'] });
    // Going from one button to the next shows the next one's text at once.
    timer = setTimeout(show, Date.now() - hiddenAt < 300 ? 0 : DELAY);
  }

  document.addEventListener('pointerover', (event) => { if (event.pointerType !== 'touch') hold(event.target); }, true);
  document.documentElement.addEventListener('pointerleave', release);
  // Before a press is handled the title is back in place (a chat column may be copied, a menu opened).
  for (const type of ['pointerdown', 'wheel', 'keydown', 'dragstart']) document.addEventListener(type, release, { capture: true, passive: true });
  document.addEventListener('focusin', (event) => { if (event.target.matches?.(':focus-visible') && event.target.matches('button, a, [role="button"]')) hold(event.target); });
  document.addEventListener('focusout', release);
  window.addEventListener('blur', release);
  document.addEventListener('scroll', () => { if (tip.matches(':popover-open')) release(); }, true);
})();
