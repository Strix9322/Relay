// How links look in messages: a web page gets the icon of its site; a file gets the logo of its kind and a short name,
// "styles.css · L428". Files that share a name also show the folder that tells them apart.
(() => {
  // The site icons fetched so far: host -> { src, tone } or null when the site has none.
  const siteIcons = new Map();
  const asked = new Map();

  const { nameOf, labels } = relayLinkNames;

  function iconBox() {
    const box = document.createElement('span');
    box.className = 'link-icon';
    box.setAttribute('aria-hidden', 'true');
    return box;
  }
  function glyph(name) {
    const icon = document.createElement('i');
    icon.className = name;
    return icon;
  }
  function picture(src) {
    const image = document.createElement('img');
    image.alt = '';
    image.draggable = false;
    image.decoding = 'sync'; // a reply being written is drawn again and again: the icon must not blink
    image.src = src;
    return image;
  }

  function fileIcon(path) {
    const box = iconBox();
    const name = nameOf(path);
    const logo = languageOf(name)?.logo;
    if (logo === 'markdown') box.append(glyph('ph-fill ph-markdown-logo')); // its logo is black, too dark for a small mark
    else if (logo) box.append(picture('../../logos/lang/' + logo + '.svg'));
    else box.append(glyph(path.endsWith('/') ? 'ph-fill ph-folder' : 'ph-fill ph-' + describeFile({ name }).icon));
    return box;
  }
  function decorateFiles(links) {
    const texts = labels(links.map((link) => ({ path: link.dataset.workspacePath, line: Number(link.dataset.line) || 0, text: link.textContent })));
    for (const [index, link] of links.entries()) {
      const path = link.dataset.workspacePath;
      if (texts[index] !== link.textContent) link.textContent = texts[index];
      link.classList.add('file-link');
      link.prepend(fileIcon(path));
    }
  }

  // An icon drawn in one dark (or light) colour on nothing would vanish on a page of the same tone, so it gets a plate.
  async function toneOf(src) {
    try {
      const image = picture(src);
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, 16, 16);
      const { data } = context.getImageData(0, 0, 16, 16);
      let shown = 0, dark = 0, light = 0;
      for (let at = 0; at < data.length; at += 4) {
        if (data[at + 3] < 128) continue;
        shown++;
        const level = data[at] * 0.299 + data[at + 1] * 0.587 + data[at + 2] * 0.114;
        if (level < 70) dark++; else if (level > 205) light++;
      }
      if (!shown || shown > 250) return ''; // it has a background of its own
      return dark / shown > 0.85 ? 'dark' : light / shown > 0.85 ? 'light' : '';
    } catch { return ''; }
  }
  function paintSite(box) {
    const icon = siteIcons.get(box.dataset.site);
    if (!icon) return;
    if (icon.tone) box.dataset.tone = icon.tone;
    box.replaceChildren(picture(icon.src));
  }
  function askFor(host) {
    if (siteIcons.has(host)) return Promise.resolve();
    if (!asked.has(host)) {
      const keep = !currentConversation?.incognito;
      asked.set(host, window.relayLinks.icon('https://' + host + '/', keep).catch(() => null)
        .then(async (src) => { siteIcons.set(host, src ? { src, tone: await toneOf(src) } : null); })
        .finally(() => asked.delete(host)));
    }
    return asked.get(host);
  }
  // A site is asked for its icon only once the link is on screen, and an address still being written is left alone.
  const settle = 500;
  const seen = window.IntersectionObserver && new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      setTimeout(async () => {
        if (!target.isConnected) { seen.observe(target); return; } // another chat was opened: asked when this one is back
        await askFor(target.dataset.site);
        // The reply may have been drawn again meanwhile: every mark of this site is filled in.
        for (const box of document.querySelectorAll('.link-icon[data-site="' + CSS.escape(target.dataset.site) + '"]')) if (!box.querySelector('img')) paintSite(box);
      }, settle);
    }
  });
  function decorateSite(link) {
    let host;
    try { host = new URL(link.href).hostname; } catch { return; }
    if (!host || !link.textContent.trim()) return;
    const box = iconBox();
    box.dataset.site = host;
    box.append(glyph('ph ph-globe'));
    if (siteIcons.has(host)) paintSite(box); else if (window.relayLinks) seen?.observe(box);
    link.classList.add('site-link');
    link.prepend(box);
  }

  function decorate(fragment) {
    const links = [...fragment.querySelectorAll('a')];
    decorateFiles(links.filter((link) => link.dataset.workspacePath));
    for (const link of links) if (/^https?:/i.test(link.getAttribute('href') ?? '')) decorateSite(link);
  }
  // For the phone, which cannot draw every kind of picture a site uses: the icon as a small PNG.
  async function siteIcon(host) {
    await askFor(host);
    const icon = siteIcons.get(host);
    if (!icon) return null;
    const image = picture(icon.src);
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 48;
    const scale = Math.min(48 / (image.naturalWidth || 48), 48 / (image.naturalHeight || 48));
    const width = (image.naturalWidth || 48) * scale, height = (image.naturalHeight || 48) * scale;
    canvas.getContext('2d').drawImage(image, (48 - width) / 2, (48 - height) / 2, width, height);
    return { src: canvas.toDataURL('image/png'), tone: icon.tone };
  }
  window.relayMessageLinks = { decorate, siteIcon };
})();
