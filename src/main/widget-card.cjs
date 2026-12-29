// A connector window often draws its own card and puts a title above it and notes under it. In the chat only the card
// is wanted, so this runs inside the window's page: when the page has exactly one card, everything outside it is hidden.
// A page with no card, or with several, stays as it is.
function cardOnly() {
  const HIDDEN = 'data-relay-hidden';
  const style = document.createElement('style');
  style.textContent = '[' + HIDDEN + ']{display:none!important}[data-relay-path]{margin:0!important;padding:0!important}html,body{background:transparent!important}';
  const isCard = (element) => {
    const look = getComputedStyle(element);
    return parseFloat(look.borderTopWidth) > 0 && parseFloat(look.borderTopLeftRadius) >= 12 && look.backgroundColor !== 'rgba(0, 0, 0, 0)' && element.offsetHeight >= 120;
  };
  let queued = false;
  function trim() {
    queued = false;
    if (!style.isConnected) document.head.append(style);
    const cards = [...document.body.querySelectorAll('*')].filter(isCard);
    const outer = cards.filter((card) => !cards.some((other) => other !== card && other.contains(card)));
    const keep = new Set();
    const chain = new Set();
    if (outer.length === 1) for (let node = outer[0]; node !== document.body; node = node.parentElement) { keep.add(node); if (node !== outer[0]) chain.add(node); }
    const hide = new Set();
    for (const node of keep) for (const sibling of node.parentElement.children) if (!keep.has(sibling) && !['SCRIPT', 'STYLE'].includes(sibling.tagName)) hide.add(sibling);
    if (keep.size) chain.add(document.body);
    for (const element of document.body.querySelectorAll('[' + HIDDEN + ']')) if (!hide.has(element)) element.removeAttribute(HIDDEN);
    for (const element of hide) element.setAttribute(HIDDEN, '');
    for (const element of [document.body, ...document.body.querySelectorAll('[data-relay-path]')]) if (!chain.has(element)) element.removeAttribute('data-relay-path');
    for (const element of chain) element.setAttribute('data-relay-path', '');
  }
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(trim); } };
  const start = () => { new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); later(); };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
}

// The page with the script in it. It comes last, after the connector's own.
const withCardOnly = (html) => html + '\n<script>(' + cardOnly.toString() + ')();</script>';

module.exports = { withCardOnly };
