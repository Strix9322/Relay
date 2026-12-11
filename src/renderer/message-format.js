// Let KaTeX see the original delimiters, before Markdown interprets the backslashes.
// A single dollar only starts a formula when the text up to the closing one looks like math (it contains ^ _ = + < > { } |
// or a backslash), does not begin or end with a space, and is not followed by a digit: "costs $5 and $10" stays text.
const mathStart = /\\[([]|\$/;
const mathSpan = /^(?:\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\$\$[\s\S]+?\$\$|\$(?!\s)(?:[+-]?\d+(?:[.,]\d+)?|(?=[^$\n]*[\\^_=+<>{}|*/-])[^$\n]+?)(?<!\s)\$(?!\d))/;
// A display formula that starts a line is one block, so Markdown cannot cut it up: a line that is only "=" or "---"
// inside it would otherwise turn the lines above into a heading and the formula would fall apart.
const displayMath = /^ {0,3}(?:\\\[[\s\S]+?\\\]|\$\$[\s\S]+?\$\$)[ \t]*(?:\n|$)/;
const inlineNumberList = /^\\\(\s*[+-]?\d+(?:\.\d+)?(?:\s*,\s*[+-]?\d+(?:\.\d+)?)+\s*\\\)$/;
const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
marked.use({
  extensions: [{
    name: 'relayMathBlock',
    level: 'block',
    start: (source) => { const found = /(?:^|\n) {0,3}(?:\\\[|\$\$)/.exec(source); return found ? found.index + (found[0][0] === '\n' ? 1 : 0) : undefined; },
    tokenizer(source) {
      const raw = source.match(displayMath)?.[0];
      if (raw) return { type: 'relayMathBlock', raw, text: raw.trim() };
    },
    renderer: ({ text }) => '<p><span>' + escapeHtml(text) + '</span></p>',
  }, {
    name: 'relayMath',
    level: 'inline',
    start: (source) => source.match(mathStart)?.index,
    tokenizer(source) {
      const raw = source.match(mathSpan)?.[0];
      if (raw) return { type: 'relayMath', raw };
    },
    renderer({ raw }) {
      // A $…$ formula is handed to KaTeX in the \( … \) form it already understands.
      const math = raw.startsWith('$') && !raw.startsWith('$$') ? '\\(' + raw.slice(1, -1) + '\\)' : raw;
      // KaTeX keeps comma-separated numbers together unless given explicit break points.
      const breakableMath = inlineNumberList.test(math) ? math.replaceAll(',', ',\\allowbreak ') : math;
      return '<span>' + escapeHtml(breakableMath) + '</span>';
    },
  }],
});

const rawMessages = new WeakMap();
const externalLink = /^(?:https?:|mailto:)/i;
const workspaceLink = /^relay-file:/i;

function workspaceLinkPath(href) {
  if (!workspaceLink.test(href)) return null;
  try {
    const target = decodeURIComponent(href.slice('relay-file:'.length)).replaceAll('\\', '/');
    return /^(?:[a-z]:\/|\/)/i.test(target) && !/[\x00-\x1f]/.test(target) ? target : null;
  } catch {
    return null;
  }
}

function renderMessage(body, content, { workspaceLinks = false } = {}) {
  const fragment = DOMPurify.sanitize(marked.parse(content, { breaks: true }), {
    ALLOWED_TAGS: ['p', 'br', 'span', 'em', 'strong', 'del', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'pre', 'code', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a'],
    ALLOWED_ATTR: ['start', 'align', 'class', 'href', 'title'],
    ALLOWED_URI_REGEXP: workspaceLinks ? /^(?:https?:|mailto:|relay-file:)/i : externalLink,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  for (const element of fragment.querySelectorAll('[class]')) {
    if (!(element.tagName === 'CODE' && /^language-[\w+#-]+$/.test(element.className))) element.removeAttribute('class');
  }
  // Workspace links only act inside the chat and have no navigable file URL.
  for (const link of fragment.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    const target = workspaceLinks ? workspaceLinkPath(href) : null;
    if (target) {
      link.dataset.workspacePath = target;
      link.href = '#';
      link.title = target;
      continue;
    }
    if (!externalLink.test(href)) { link.replaceWith(...link.childNodes); continue; }
    link.setAttribute('rel', 'noopener noreferrer');
    link.removeAttribute('target');
    link.title = link.title || href;
  }
  for (const block of fragment.querySelectorAll('pre')) {
    const code = block.querySelector('code');
    if (!code) continue;
    const language = code.className.match(/^language-([\w+#-]+)$/)?.[1]?.toLowerCase();
    const grammar = ({ luau: 'lua', ps1: 'powershell', 'c++': 'cpp', 'c#': 'csharp' })[language] ?? language;
    if (grammar && window.hljs?.getLanguage(grammar) && code.textContent.length <= 40000) {
      code.className = 'language-' + grammar;
      window.hljs.highlightElement(code);
    }
    const card = document.createElement('div');
    card.className = 'chat-code';
    const header = document.createElement('div');
    header.className = 'chat-code-header';
    const label = document.createElement('span');
    label.textContent = language || 'Code';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'code-copy';
    copy.title = 'Copy code';
    copy.setAttribute('aria-label', 'Copy code');
    copy.innerHTML = '<i class="ph ph-copy" aria-hidden="true"></i> Copy';
    header.append(label, copy);
    block.replaceWith(card);
    card.append(header, block);
  }
  rawMessages.set(body, content);
  body.replaceChildren(fragment);
  body.classList.add('formatted-message');
  // Only scan for formulas when the rendered text has a formula delimiter ($$, \( , \[ or \begin{): the scan walks every text node.
  if (/\$\$|\\[([]|\\begin\{/.test(body.textContent)) window.renderMathInElement(body, { trust: false, maxExpand: 400, maxSize: 24, errorCallback: () => {} });
}
