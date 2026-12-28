// What was dictated stays known until it is sent: the bubble shows it in italics behind a microphone, and the model is told
// it is speech to text (so it reads through recognition mistakes).
(() => {
  const heard = [];
  const clean = (text) => String(text ?? '').trim();

  function remember(text) {
    const part = clean(text);
    if (!part) return;
    heard.push(part);
    if (heard.length > 40) heard.shift();
  }
  // The dictated parts that are still, unchanged, in the message being sent. They leave the list with it.
  function take(message) {
    const found = [];
    for (let index = heard.length - 1; index >= 0; index--) {
      if (String(message ?? '').includes(heard[index])) found.unshift(...heard.splice(index, 1));
    }
    return found;
  }
  const restore = (parts) => { for (const part of parts ?? []) remember(part); };
  const forget = () => { heard.length = 0; };

  // The text as the model reads it.
  function mark(text, parts) {
    const source = String(text ?? '');
    const ranges = [];
    for (const part of [...(parts ?? [])].map(clean).filter(Boolean).sort((a, b) => b.length - a.length)) {
      for (let at = source.indexOf(part); at >= 0; at = source.indexOf(part, at + part.length)) {
        if (ranges.some(([from, to]) => at < to && at + part.length > from)) continue;
        ranges.push([at, at + part.length]);
        break;
      }
    }
    return ranges.sort((a, b) => b[0] - a[0]).reduce((out, [from, to]) =>
      out.slice(0, from) + '🎤 (speech to text) *' + out.slice(from, to) + '*' + out.slice(to), source);
  }

  // The bubble as the user sees it.
  function decorate(body, parts) {
    const lines = (parts ?? []).flatMap((part) => String(part).split('\n')).map(clean).filter(Boolean);
    if (!body || !lines.length) return;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let node; (node = walker.nextNode());) if (!node.parentElement.closest('pre, code')) nodes.push(node);
    let first = null;
    for (let node of nodes) {
      for (const line of lines) {
        const at = node.data.indexOf(line);
        if (at < 0) continue;
        const middle = at ? node.splitText(at) : node;
        const rest = middle.data.length > line.length ? middle.splitText(line.length) : null;
        const spoken = document.createElement('em');
        spoken.className = 'spoken';
        middle.replaceWith(spoken);
        spoken.append(middle);
        first ??= spoken;
        if (!rest) break;
        node = rest;
      }
    }
    const icon = document.createElement('i');
    icon.className = 'ph ph-microphone spoken-mark';
    icon.title = 'Dictated (speech to text)';
    // Formatting split the words apart: the whole message is shown as spoken.
    if (first) first.before(icon);
    else { body.classList.add('spoken'); (body.querySelector('p') ?? body).prepend(icon); }
  }

  const api = { remember, take, restore, forget, mark, decorate };
  if (typeof window !== 'undefined') window.relaySpoken = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
