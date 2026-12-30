// The bars above the input box (wake-ups, limits, compaction, questions, approvals) sit on top of it without
// taking room: the input box keeps its height and place, and the bars stack upwards from its top edge.
// The chat gets the same room at its end, so its last lines can still be scrolled above the bars.
(() => {
  const composer = document.querySelector('.composer');
  if (!composer) return;
  const docks = [...composer.querySelectorAll(':scope > .limit-banner, :scope > .question-dock')];
  const OVERLAP = 8; // each bar tucks under the edge below it
  let queued = false;
  function layout() {
    queued = false;
    let offset = 0;
    let compactDock = null;
    for (const dock of [...docks].reverse()) {
      if (dock.hidden) continue;
      if (dock.id === 'compact-banner') compactDock = offset;
      dock.style.bottom = `calc(100% - ${OVERLAP}px + ${offset}px)`;
      offset += dock.offsetHeight - OVERLAP;
    }
    document.documentElement.style.setProperty('--composer-dock', Math.max(0, offset) + 'px');
    composer.toggleAttribute('data-compacting-dock', compactDock !== null);
    if (compactDock !== null) document.documentElement.style.setProperty('--compact-dock', Math.max(0, compactDock) + 'px');
    else document.documentElement.style.removeProperty('--compact-dock');
  }
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(layout); } };
  const sizes = new ResizeObserver(schedule);
  const shown = new MutationObserver(schedule);
  for (const dock of docks) {
    sizes.observe(dock);
    shown.observe(dock, { attributes: true, attributeFilter: ['hidden'] });
  }
  layout();
})();
