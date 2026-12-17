// The Plan / Ask / Review / Auto selector as a menu with a short explanation, a number and a tick for each mode.
// The <select id="agent-mode"> stays the one place that holds the value (the rest of the app reads and sets it);
// this file only replaces its native drop-down.
(() => {
  const select = document.getElementById('agent-mode');
  if (!select) return;
  const info = {
    plan: ['Plan', 'Read the project and propose a plan before making changes'],
    ask: ['Ask', 'Answer questions about the project, read-only'],
    review: ['Review', 'Always ask before changing a file or running a command'],
    auto: ['Auto', 'Edit files and run commands without asking'],
  };
  const order = [...select.options].map((option) => option.value).filter((value) => info[value]);

  const menu = document.createElement('div');
  menu.className = 'mode-menu';
  menu.id = 'mode-menu';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'Mode');
  menu.popover = 'auto';
  const heading = Object.assign(document.createElement('div'), { className: 'mode-menu-heading', textContent: 'Mode' });
  menu.append(heading);
  const rows = new Map();
  order.forEach((value, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'mode-menu-row';
    row.setAttribute('role', 'option');
    row.dataset.value = value;
    const text = document.createElement('span');
    text.className = 'mode-menu-text';
    text.append(Object.assign(document.createElement('b'), { textContent: info[value][0] }),
      Object.assign(document.createElement('small'), { textContent: info[value][1] }));
    const tick = document.createElement('i');
    tick.className = 'ph ph-check mode-menu-tick';
    tick.setAttribute('aria-hidden', 'true');
    const number = Object.assign(document.createElement('kbd'), { textContent: String(index + 1) });
    row.append(text, tick, number);
    row.addEventListener('click', () => choose(value));
    rows.set(value, row);
    menu.append(row);
  });
  document.body.append(menu);

  function sync() {
    for (const [value, row] of rows) row.setAttribute('aria-selected', String(select.value === value));
  }
  function choose(value) {
    menu.hidePopover();
    if (select.value !== value) {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    select.focus();
  }
  function place() {
    const box = select.getBoundingClientRect();
    menu.style.minWidth = '300px';
    const height = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, box.right - menu.offsetWidth)) + 'px';
    const spaceBelow = innerHeight - box.bottom - 16;
    menu.style.top = (spaceBelow >= height ? box.bottom + 8 : Math.max(8, box.top - height - 8)) + 'px';
  }
  function open() {
    if (select.disabled) return;
    sync();
    menu.showPopover();
    place();
    rows.get(select.value)?.focus();
  }

  // The native list does not open; the menu does (mouse, Enter, Space, arrows).
  // Opened on click, not on mousedown: a menu opened while the button is still pressed is closed again by the
  // popover's own "click outside" handling when the button is released. A press that closes an open menu must not reopen it.
  let wasOpen = false;
  select.addEventListener('mousedown', (event) => { event.preventDefault(); wasOpen = menu.matches(':popover-open'); });
  select.addEventListener('click', () => { if (!wasOpen) open(); wasOpen = false; });
  select.addEventListener('keydown', (event) => {
    if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); open(); }
  });
  menu.addEventListener('keydown', (event) => {
    const index = order.indexOf(document.activeElement?.dataset?.value);
    if (/^[1-9]$/.test(event.key) && order[Number(event.key) - 1]) { event.preventDefault(); choose(order[Number(event.key) - 1]); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); rows.get(order[(index + 1) % order.length])?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); rows.get(order[(index - 1 + order.length) % order.length])?.focus(); }
    else if (event.key === 'Escape') { menu.hidePopover(); select.focus(); }
  });
  select.addEventListener('change', sync);
  // The arrow of the button turns over while the menu is open, like the one of the folder picker.
  select.setAttribute('aria-expanded', 'false');
  menu.addEventListener('toggle', (event) => select.setAttribute('aria-expanded', String(event.newState === 'open')));
  sync();
})();
