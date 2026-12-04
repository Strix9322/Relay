// Read-only inspection of the page in Relay's browser panel (the "developer tools" for the AI): page properties,
// one element, HTML, the console, network requests and storage. Nothing here changes the page, and secrets stay out:
// cookie values are never returned, and storage values whose key looks like a credential are hidden.
const sensitiveName = /token|secret|auth|passw|pwd|session|jwt|cred|cookie|api[-_]?key|bearer|csrf|xsrf|signature/i;
const world = 1001;
const maxText = 12000;

// Console messages and finished requests of every tab, kept per page (newest last).
function createDiagnostics() {
  const logs = new Map();
  const entry = (id) => {
    let item = logs.get(id);
    if (!item) logs.set(id, item = { console: [], network: [] });
    return item;
  };
  const push = (list, item, cap = 300) => { list.push(item); if (list.length > cap) list.shift(); };
  const levelName = (level) => typeof level === 'number' ? ['verbose', 'info', 'warning', 'error'][level] ?? 'info' : String(level ?? 'info');
  const shortUrl = (url) => String(url ?? '').slice(0, 300);
  return {
    watchPage(page) {
      const id = page.id;
      entry(id);
      page.on('console-message', (details) => {
        push(entry(id).console, { level: levelName(details.level), text: String(details.message ?? '').slice(0, 600), source: shortUrl(details.sourceId), line: details.lineNumber });
      });
      page.on('did-navigate', () => { const item = entry(id); item.console.length = 0; item.network.length = 0; });
      page.once('destroyed', () => logs.delete(id));
    },
    watchSession(ses) {
      ses.webRequest.onCompleted((details) => {
        if (details.webContentsId === undefined) return;
        push(entry(details.webContentsId).network, { method: details.method, url: shortUrl(details.url), status: details.statusCode, type: details.resourceType, cached: details.fromCache || undefined });
      });
      ses.webRequest.onErrorOccurred((details) => {
        if (details.webContentsId === undefined) return;
        push(entry(details.webContentsId).network, { method: details.method, url: shortUrl(details.url), error: details.error, type: details.resourceType });
      });
    },
    read: (id) => entry(id),
  };
}

// ----- Scripts that run inside the page (isolated world, so the page cannot tamper with them) -----
function pageProperties() {
  const text = (value, limit = 160) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const nav = performance.getEntriesByType('navigation')[0];
  const attr = (selector, name) => document.querySelector(selector)?.getAttribute(name) ?? undefined;
  const structured = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 5).map((node) => {
    try { const data = JSON.parse(node.textContent); return (Array.isArray(data) ? data : [data]).map((item) => item?.['@type']).filter(Boolean).join(', '); } catch { return 'unreadable'; }
  });
  return {
    url: location.href, title: document.title, lang: document.documentElement.lang || undefined, charset: document.characterSet,
    doctype: document.doctype ? '<!DOCTYPE ' + document.doctype.name + '>' : 'none (quirks mode)', compatMode: document.compatMode, readyState: document.readyState,
    referrer: document.referrer || undefined, canonical: attr('link[rel="canonical"]', 'href'), description: attr('meta[name="description"]', 'content'),
    viewport: { width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio, scrollX: Math.round(scrollX), scrollY: Math.round(scrollY), pageHeight: document.documentElement.scrollHeight },
    meta: [...document.querySelectorAll('meta')].slice(0, 50).map((node) => ({
      name: node.getAttribute('name') || node.getAttribute('property') || node.getAttribute('http-equiv') || (node.hasAttribute('charset') ? 'charset' : ''),
      content: text(node.getAttribute('content') ?? node.getAttribute('charset'), 200),
    })).filter((item) => item.name),
    headings: [...document.querySelectorAll('h1,h2,h3')].slice(0, 30).map((node) => node.tagName.toLowerCase() + ': ' + text(node.textContent, 100)),
    counts: {
      links: document.links.length, images: document.images.length, forms: document.forms.length, inputs: document.querySelectorAll('input,textarea,select').length,
      buttons: document.querySelectorAll('button,[role="button"]').length, tables: document.querySelectorAll('table').length, iframes: document.querySelectorAll('iframe').length,
      scripts: document.scripts.length, stylesheets: document.styleSheets.length, elements: document.getElementsByTagName('*').length,
    },
    forms: [...document.forms].slice(0, 8).map((form) => ({
      action: form.getAttribute('action') ?? '', method: (form.method || 'get').toLowerCase(), id: form.id || undefined,
      fields: [...form.elements].slice(0, 25).map((field) => ({ name: field.name || field.id || undefined, type: field.type || field.tagName.toLowerCase() })).filter((field) => field.name),
    })),
    scripts: [...document.scripts].map((node) => node.src).filter(Boolean).slice(0, 25).map((src) => src.slice(0, 200)),
    stylesheets: [...document.querySelectorAll('link[rel~="stylesheet"]')].map((node) => node.href).slice(0, 15).map((src) => src.slice(0, 200)),
    iconsAndFeeds: [...document.querySelectorAll('link[rel~="icon"],link[rel="alternate"],link[rel="manifest"]')].slice(0, 8).map((node) => ({ rel: node.rel, href: String(node.href).slice(0, 200), type: node.type || undefined })),
    structuredData: structured.length ? structured : undefined,
    timing: nav ? { ttfbMs: Math.round(nav.responseStart), domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd), loadMs: Math.round(nav.loadEventEnd), transferKB: Math.round(nav.transferSize / 1024), type: nav.type } : undefined,
    resources: performance.getEntriesByType('resource').length,
    cookieNamesVisibleToScripts: document.cookie ? document.cookie.split(';').map((part) => part.split('=')[0].trim()).slice(0, 40) : [],
  };
}

function elementDetails(selector, index) {
  const text = (value, limit = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
  let matches;
  try { matches = document.querySelectorAll(selector); } catch (error) { return { error: 'Invalid selector: ' + error.message }; }
  if (!matches.length) return { count: 0, note: 'No element matches this selector.' };
  const node = matches[Math.min(index, matches.length - 1)];
  const rect = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const pick = ['display', 'position', 'visibility', 'opacity', 'color', 'backgroundColor', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'margin', 'padding', 'border', 'borderRadius', 'width', 'height', 'zIndex', 'overflow', 'cursor', 'transform', 'flexDirection', 'gridTemplateColumns'];
  const attributes = {};
  for (const item of node.attributes) {
    const hidden = (item.name === 'value' && node.type === 'password') || /^(?:on\w+)$/i.test(item.name);
    attributes[item.name] = hidden ? '[hidden]' : text(item.value, 200);
  }
  const path = [];
  for (let current = node; current && current.nodeType === 1 && path.length < 8; current = current.parentElement) {
    path.unshift(current.tagName.toLowerCase() + (current.id ? '#' + current.id : '') + (current.classList.length ? '.' + [...current.classList].slice(0, 2).join('.') : ''));
  }
  const clone = node.cloneNode(true);
  for (const script of clone.querySelectorAll('script')) script.textContent = '';
  for (const field of clone.querySelectorAll('input[type="password"]')) field.removeAttribute('value');
  const children = {};
  for (const child of node.children) children[child.tagName.toLowerCase()] = (children[child.tagName.toLowerCase()] ?? 0) + 1;
  return {
    count: matches.length, index: Math.min(index, matches.length - 1), tag: node.tagName.toLowerCase(), path: path.join(' > '), attributes, text: text(node.textContent, 400),
    box: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    inViewport: rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth,
    styles: Object.fromEntries(pick.map((name) => [name, style[name]])),
    childElements: children, outerHTML: clone.outerHTML.slice(0, 1800),
  };
}

function htmlOf(selector, limit) {
  let node;
  try { node = document.querySelector(selector); } catch (error) { return { error: 'Invalid selector: ' + error.message }; }
  if (!node) return { error: 'No element matches this selector.' };
  const clone = node.cloneNode(true);
  for (const script of clone.querySelectorAll('script')) { script.textContent = script.src ? '' : '/* inline script omitted */'; }
  for (const field of clone.querySelectorAll('input[type="password"]')) field.removeAttribute('value');
  for (const item of clone.querySelectorAll('*')) {
    for (const name of [...item.getAttributeNames()]) {
      const value = item.getAttribute(name);
      if (/^on\w+$/i.test(name)) item.removeAttribute(name);
      else if (value.length > 300) item.setAttribute(name, value.slice(0, 120) + '…[' + value.length + ' chars]');
    }
  }
  const html = clone.outerHTML;
  return { html: html.slice(0, limit), length: html.length, truncated: html.length > limit || undefined };
}

function storageEntries(sensitiveSource) {
  const sensitive = new RegExp(sensitiveSource, 'i');
  const read = (store) => {
    try {
      return Array.from({ length: Math.min(store.length, 80) }, (_, index) => {
        const key = store.key(index);
        const value = store.getItem(key) ?? '';
        return { key: key.slice(0, 120), size: value.length, value: sensitive.test(key) ? '[hidden]' : value.slice(0, 160) + (value.length > 160 ? '…' : '') };
      });
    } catch (error) { return 'blocked: ' + error.message; }
  };
  return { localStorage: read(localStorage), sessionStorage: read(sessionStorage), origin: location.origin };
}

const tooBig = (value) => { const text = JSON.stringify(value); return text.length > maxText ? { truncated: true, note: 'The result was cut to fit.', partial: text.slice(0, maxText) } : value; };

async function inspectPage(page, diagnostics, args = {}) {
  const what = String(args.what ?? 'page');
  const selector = typeof args.selector === 'string' ? args.selector.trim().slice(0, 300) : '';
  const limit = Math.min(Math.max(Number.isFinite(Number(args.limit)) ? Math.floor(Number(args.limit)) : 40, 1), 150);
  const run = (fn, ...params) => page.executeJavaScriptInIsolatedWorld(world, [{ code: '(' + fn + ')(' + params.map((value) => JSON.stringify(value)).join(',') + ')' }]);
  if (what === 'page') {
    const info = await run(pageProperties);
    try {
      const cookies = await page.session.cookies.get({ url: page.getURL() });
      info.cookies = cookies.slice(0, 40).map((cookie) => ({ name: cookie.name, domain: cookie.domain, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, session: cookie.session, expires: cookie.expirationDate ? new Date(cookie.expirationDate * 1000).toISOString().slice(0, 10) : undefined }));
      info.cookieNote = 'Cookie values are never shared.';
    } catch { /* cookies unavailable for this page */ }
    return tooBig(info);
  }
  if (what === 'element') {
    if (!selector) return { error: 'Give a CSS selector, for example "nav a" or "#login".' };
    return tooBig(await run(elementDetails, selector, Math.max(0, Math.floor(Number(args.index) || 0))));
  }
  if (what === 'html') return run(htmlOf, selector || 'html', Math.min(Math.max(Number(args.limit) > 200 ? Number(args.limit) : 8000, 500), maxText));
  if (what === 'storage') return tooBig(await run(storageEntries, sensitiveName.source));
  const logs = diagnostics.read(page.id);
  if (what === 'console') {
    const wanted = selector.toLowerCase();
    const list = logs.console.filter((item) => !wanted || item.level === wanted || item.text.toLowerCase().includes(wanted));
    return tooBig({ total: list.length, messages: list.slice(-limit), note: 'Messages since the page loaded. Filter with level (error, warning, info) or text.' });
  }
  if (what === 'network') {
    const wanted = selector.toLowerCase();
    const list = logs.network.filter((item) => !wanted || item.url.toLowerCase().includes(wanted) || item.type === wanted || String(item.status) === wanted || (wanted === 'failed' && (item.error || item.status >= 400)));
    return tooBig({ total: list.length, requests: list.slice(-limit), note: 'Requests since the page loaded. Filter with text from the URL, a type (script, xhr, image…), a status code or "failed".' });
  }
  return { error: 'Choose what: page, element, html, console, network or storage.' };
}

module.exports = { createDiagnostics, inspectPage };
