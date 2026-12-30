// A long chat opens with its latest turns; "Load earlier turns" above them brings back the ones before, a few at a time.
// The older rows stay in the page (other parts count them and jump to them), they are only not laid out.
(() => {
  const step = 10;
  const isTurn = (row) => row.classList.contains('user') && !row.hasAttribute('data-silent');

  function divider(mode) {
    const row = document.createElement('div');
    row.className = 'earlier-turns';
    row.dataset.mode = mode;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Load earlier turns';
    // The row may be in the chat on screen or in a side column: it works on the list it is in.
    button.addEventListener('click', () => showMore(row));
    row.append(button);
    return row;
  }
  const rowsBefore = (row) => [...row.parentNode.children].slice(0, [...row.parentNode.children].indexOf(row)).filter((item) => item.dataset.mode === row.dataset.mode && item !== row);

  // The turns of the chat on screen that are not loaded, and how high they would be: as high as the loaded ones on average.
  let average = 0;
  const waiting = new WeakMap(); // divider -> its turns
  const current = () => chatLog.querySelector(':scope > .earlier-turns:not([hidden])');
  function turnsOf(row) {
    if (!waiting.has(row)) waiting.set(row, rowsBefore(row).filter(isTurn));
    return waiting.get(row);
  }
  function height() {
    const row = current();
    if (!row) return 0;
    if (!average) {
      const loaded = [...chatLog.children].filter((item) => isTurn(item) && !item.hidden && !item.hasAttribute('data-earlier')).length;
      if (!loaded || !chatLog.clientHeight) return 0;
      average = chatLog.scrollHeight / loaded;
    }
    return turnsOf(row).length * average;
  }
  // The turn at a fraction (0..1) of the part that is not loaded.
  function turnAt(fraction) {
    const row = current();
    const turns = row ? turnsOf(row) : [];
    return turns[Math.min(turns.length - 1, Math.max(0, Math.floor(fraction * turns.length)))] ?? null;
  }
  function load(fraction) {
    const row = current(), turn = turnAt(fraction);
    if (!turn) return;
    // What stands before the first question (a divider, a greeting) comes with it.
    showFrom(row, turn === turnsOf(row)[0] ? rowsBefore(row)[0] : turn, 'once');
  }

  // Keeps `node` at `top` while the rows above it get their real heights (they are estimated until drawn once), or until
  // the user scrolls.
  function hold(log, node, top) {
    const until = performance.now() + 400;
    const stop = new AbortController();
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(type, () => stop.abort(), { capture: true, passive: true, signal: stop.signal });
    const keep = () => {
      if (stop.signal.aborted || !node?.isConnected || node.parentNode !== log || performance.now() > until) { stop.abort(); log.style.overflowAnchor = ''; return; }
      const off = node.getBoundingClientRect().top - top;
      if (Math.abs(off) >= 1) log.scrollTop += off;
      if (log === chatLog) { previousChatScrollTop = chatLog.scrollTop; syncChatScrollPosition(); }
      requestAnimationFrame(keep);
    };
    keep();
  }
  // Shows the rows from `first` on; what is being read stays where it is.
  function showFrom(row, first, stay = 'hold') {
    const log = row.parentNode;
    const before = rowsBefore(row);
    let next = row.nextElementSibling;
    while (next && !next.getClientRects().length) next = next.nextElementSibling;
    const top = next?.getBoundingClientRect().top;
    const from = Math.max(0, before.indexOf(first));
    if (log === chatLog) { followChatBottom = false; stopScrollToLatest(); }
    log.style.overflowAnchor = 'none'; // the view is put back below; the browser must not do it a second time
    for (const item of before.slice(from)) item.removeAttribute('data-earlier');
    waiting.delete(row);
    if (from > 0) before[from].before(row); else row.remove();
    if (stay === 'hold') hold(log, next, top);
    else {
      if (stay === 'once' && next) log.scrollTop += next.getBoundingClientRect().top - top;
      log.style.overflowAnchor = '';
    }
    requestAnimationFrame(() => window.relayVisuals?.fit?.());
  }
  function showMore(row) {
    const before = rowsBefore(row);
    showFrom(row, before.filter(isTurn).at(-step) ?? before[0]);
  }

  // Called when a chat is opened.
  function fold(log = chatLog) {
    average = 0;
    for (const row of log.querySelectorAll(':scope > .earlier-turns')) row.remove();
    for (const row of log.querySelectorAll(':scope > [data-earlier]')) row.removeAttribute('data-earlier');
    for (const mode of new Set([...log.children].map((row) => row.dataset.mode))) {
      const rows = [...log.children].filter((row) => row.dataset.mode === mode);
      const turns = rows.filter(isTurn);
      if (turns.length <= step) continue;
      const first = turns.at(-step);
      for (const row of rows.slice(0, rows.indexOf(first))) row.setAttribute('data-earlier', '');
      const row = divider(mode);
      row.hidden = first.hidden;
      first.before(row);
    }
  }
  // Before a jump to something in an older turn: that turn and everything after it is shown.
  function reveal(node) {
    const row = node?.closest?.('[data-earlier]');
    const mark = row && [...row.parentNode.children].find((item) => item.classList.contains('earlier-turns') && item.dataset.mode === row.dataset.mode);
    if (mark) showFrom(mark, row, '');
  }
  window.relayEarlierTurns = { fold, reveal, height, turnAt, load };
})();
