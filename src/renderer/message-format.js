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

// Anthropic / Claude Code safeguard refusal errors can arrive appended directly to partial reply text
// (e.g. "co ominęłoAPI Error: Opus 5.6's safeguards flagged this message ..."). Split them out into a
// structured card styled like secret-card.js so the reply stays readable and the IDs/links are tidy.
function extractSafeguardNotice(content) {
  if (typeof content !== 'string' || !/safeguards flagged this message/i.test(content)) return null;
  const match = /(?:^|\s*)(API Error:\s*([^\n]*?)(?:'s|’s)?\s+safeguards flagged this message[\s\S]*)$/i.exec(content);
  if (!match) return null;
  const start = match.index + (match[0].length - match[1].length);
  const before = content.slice(0, start).trimEnd();
  const raw = match[1].trim();
  const model = match[2]?.trim() || '';
  const policyUrl = /\((https?:\/\/[^\s)]+)\)/i.exec(raw)?.[1] || '';
  const learnMoreUrl = /Learn more:\s*(https?:\/\/\S+)/i.exec(raw)?.[1] || '';
  const category = /Details:\s*\[([^\]]+)\]/i.exec(raw)?.[1]?.trim() || '';
  const requestId = /Request ID:\s*([^\s]+)/i.exec(raw)?.[1]?.trim() || '';
  const messageId = /Message ID:\s*([^\s]+)/i.exec(raw)?.[1]?.trim() || '';
  const paragraphs = raw.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const body = (paragraphs[0] || '')
    .replace(/^API Error:\s*[^\n]*?safeguards flagged this message\s*(?:\([^)]+\))?\.?\s*/i, '')
    .trim();
  const hint = paragraphs.find((part) => /^Try rephrasing\b/i.test(part)) || '';
  return { before, raw, model, policyUrl, learnMoreUrl, category, requestId, messageId, body, hint };
}

function buildSafeguardCard(notice) {
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const node = make('i', 'ph ph-' + name);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  const extLink = (label, url) => {
    const link = make('a', '', label);
    link.href = url;
    link.rel = 'noopener noreferrer';
    link.title = url;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      void window.relayApp?.openExternal?.(url);
    });
    return link;
  };

  const card = make('div', 'secret-card safeguard-card');
  card.setAttribute('role', 'alert');
  card.setAttribute('aria-label', notice.model ? `${notice.model} safeguard notice` : 'Safeguard notice');

  const head = make('div', 'question-head');
  const titleText = notice.model ? `Blocked by ${notice.model} safeguards` : 'Blocked by safeguards';
  head.append(icon('shield-warning'), make('span', 'question-title', titleText));
  if (notice.category) head.append(make('span', 'safeguard-category', notice.category));
  card.append(head);

  if (notice.body) card.append(make('p', 'secret-reason', notice.body));

  if (notice.hint || notice.policyUrl || notice.learnMoreUrl) {
    const note = make('p', 'secret-note');
    if (notice.hint) note.append(notice.hint);
    const links = [];
    if (notice.policyUrl) links.push(extLink('Usage policy', notice.policyUrl));
    if (notice.learnMoreUrl) links.push(extLink('Learn more', notice.learnMoreUrl));
    if (links.length) {
      if (notice.hint) note.append(' ');
      links.forEach((link, index) => {
        if (index > 0) note.append(' · ');
        note.append(link);
      });
    }
    card.append(note);
  }

  if (notice.requestId || notice.messageId) {
    const meta = make('details', 'safeguard-details');
    meta.append(make('summary', '', 'Details'));
    const list = make('div', 'safeguard-meta');
    if (notice.requestId) list.append(make('span', '', `Request: ${notice.requestId}`));
    if (notice.messageId) list.append(make('span', '', `Message: ${notice.messageId}`));
    meta.append(list);
    card.append(meta);
  }

  const foot = make('div', 'question-foot');
  const copyBtn = make('button', 'question-skip', 'Copy');
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', () => {
    void navigator.clipboard?.writeText(notice.raw).then(() => {
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
    }).catch(() => {});
  });
  const newChatBtn = make('button', 'question-skip', 'New session');
  newChatBtn.type = 'button';
  newChatBtn.addEventListener('click', () => document.getElementById('new-chat')?.click());
  const switchBtn = make('button', 'action-button small question-submit', 'Change model');
  switchBtn.type = 'button';
  switchBtn.addEventListener('click', () => document.getElementById('model-picker')?.click());
  foot.append(copyBtn, newChatBtn, switchBtn);
  card.append(foot);

  return card;
}

// linkIcons: a message of a chat, where links carry the icon of their site or file.
function renderMessage(body, content, { workspaceLinks = false, linkIcons = workspaceLinks } = {}) {
  const safeguard = workspaceLinks ? extractSafeguardNotice(content) : null;
  const markdownContent = safeguard ? safeguard.before : content;
  const fragment = DOMPurify.sanitize(marked.parse(markdownContent, { breaks: true }), {
    ALLOWED_TAGS: ['p', 'br', 'span', 'em', 'strong', 'del', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'pre', 'code', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a'],
    ALLOWED_ATTR: ['start', 'align', 'class', 'href', 'title'],
    ALLOWED_URI_REGEXP: workspaceLinks ? relayLinkNames.allowed : externalLink,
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
    const target = workspaceLinks ? relayLinkNames.fileTarget(href, document.getElementById('workspace-root')?.dataset.root || undefined) : null;
    if (target) {
      const { path, line } = relayLinkNames.splitLine(target);
      link.dataset.workspacePath = path;
      if (line) link.dataset.line = line;
      link.href = '#';
      link.title = target;
      continue;
    }
    if (!externalLink.test(href)) { link.replaceWith(...link.childNodes); continue; }
    link.setAttribute('rel', 'noopener noreferrer');
    link.removeAttribute('target');
    link.title = link.title || href;
  }
  if (linkIcons) window.relayMessageLinks.decorate(fragment);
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
  if (safeguard) fragment.append(buildSafeguardCard(safeguard));
  body.replaceChildren(fragment);
  body.classList.add('formatted-message');
  // Only scan for formulas when the rendered text has a formula delimiter ($$, \( , \[ or \begin{): the scan walks every text node.
  if (/\$\$|\\[([]|\\begin\{/.test(markdownContent)) window.renderMathInElement(body, { trust: false, maxExpand: 400, maxSize: 24, errorCallback: () => {} });
}
