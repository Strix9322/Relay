// Quick Prompts: saved prompts behind a button in the input box, and /qp to manage them.
RelayAddons.define('quick-prompts', (relay) => {
  const defaults = [
    'Explain this step by step, simply.',
    'Summarize the above in 5 bullet points.',
    'Review this code for bugs and suggest fixes.',
    'Translate the above into English.',
  ];
  const load = () => relay.storage.get('prompts', defaults);
  const save = (list) => relay.storage.set('prompts', list);

  relay.css(`
    .qp-menu { position: fixed; z-index: 1000; display: grid; gap: 2px; width: min(360px, calc(100vw - 24px)); max-height: 320px; padding: 6px; overflow: auto; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--surface-2); box-shadow: 0 12px 32px rgb(0 0 0 / 35%); }
    .qp-item { display: flex; align-items: center; gap: 6px; border-radius: 8px; }
    .qp-item:hover { background: var(--surface-hover); }
    .qp-item button { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
    .qp-use { flex: 1; min-width: 0; padding: 7px 9px; overflow: hidden; text-align: left; text-overflow: ellipsis; white-space: nowrap; font-size: 13px !important; }
    .qp-del { padding: 4px 8px; color: var(--text-muted) !important; opacity: 0; }
    .qp-item:hover .qp-del { opacity: 1; }
    .qp-add { padding: 7px 9px; border-top: 1px solid var(--line) !important; border-radius: 0; color: var(--accent) !important; text-align: left; font-size: 12.5px !important; }
    .qp-empty { padding: 8px 9px; color: var(--text-muted); font-size: 12.5px; }
  `);

  let menu = null;
  const close = () => { menu?.remove(); menu = null; document.removeEventListener('pointerdown', outside, true); };
  const outside = (event) => { if (menu && !menu.contains(event.target) && !event.target.closest('[data-addon="quick-prompts"]')) close(); };

  function open(anchor) {
    if (menu) return close();
    menu = document.createElement('div');
    menu.className = 'qp-menu';
    const list = load();
    if (!list.length) menu.append(Object.assign(document.createElement('div'), { className: 'qp-empty', textContent: 'No saved prompts yet.' }));
    list.forEach((text, index) => {
      const row = document.createElement('div');
      row.className = 'qp-item';
      const use = Object.assign(document.createElement('button'), { type: 'button', className: 'qp-use', textContent: text, title: text });
      use.onclick = () => { relay.chat.insert(text); close(); };
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'qp-del', textContent: '✕', title: 'Remove' });
      del.onclick = () => { const next = load(); next.splice(index, 1); save(next); close(); open(anchor); };
      row.append(use, del);
      menu.append(row);
    });
    const add = Object.assign(document.createElement('button'), { type: 'button', className: 'qp-add', textContent: '+ Save the text in the input box' });
    add.onclick = () => {
      const text = relay.chat.prompt.trim();
      if (!text) { relay.toast('Type the prompt in the input box first.'); return; }
      save([...load().filter((t) => t !== text), text]);
      relay.toast('Prompt saved.');
      close();
    };
    menu.append(add);
    document.body.append(menu);
    const box = anchor.getBoundingClientRect();
    const height = menu.offsetHeight;
    menu.style.left = Math.max(12, Math.min(box.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 12)) + 'px';
    menu.style.top = Math.max(12, box.top - height - 8) + 'px';
    document.addEventListener('pointerdown', outside, true);
  }

  relay.button({ icon: 'lightning', title: 'Quick prompts', onClick: (_event, button) => open(button) });
  relay.command('qp', 'Quick prompts: /qp to list, /qp add <text>, /qp <number> to insert', (value) => {
    const [first, ...rest] = value.trim().split(/\s+/);
    const list = load();
    if (first === 'add' && rest.length) { save([...list, rest.join(' ')]); relay.toast('Prompt saved.'); return; }
    const number = parseInt(first, 10);
    if (number >= 1 && number <= list.length) { relay.chat.prompt = list[number - 1]; return; }
    relay.toast(list.length ? list.map((t, i) => `${i + 1}. ${t}`).join('\n') : 'No saved prompts yet.');
  });
  relay.onDispose(close);
});
