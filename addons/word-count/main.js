// Word Count: words, characters and a rough token estimate under the input box while you type.
RelayAddons.define('word-count', (relay) => {
  relay.css(`
    .wc-counter { align-self: center; margin-right: 4px; color: var(--text-muted); font-size: 11.5px; font-variant-numeric: tabular-nums; white-space: nowrap; opacity: .85; }
    .wc-counter[hidden] { display: none; }
  `);
  const counter = document.createElement('span');
  counter.className = 'wc-counter';
  counter.hidden = true;
  const actions = document.querySelector('.composer .toolbar .actions');
  actions?.prepend(counter);
  const prompt = document.getElementById('prompt');
  const update = () => {
    const text = prompt.value;
    if (!text.trim()) { counter.hidden = true; return; }
    const words = (text.match(/\S+/g) || []).length;
    const tokens = Math.max(1, Math.round(text.length / 4));
    counter.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${text.length} chars · ~${tokens} tokens`;
    counter.hidden = false;
  };
  prompt.addEventListener('input', update);
  // The box is also cleared by sending, without an input event.
  const timer = setInterval(update, 800);
  update();
  return () => {
    prompt.removeEventListener('input', update);
    clearInterval(timer);
    counter.remove();
  };
});
