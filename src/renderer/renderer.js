// Leave finite transitions alone so their completion handlers still run.
function syncBackgroundMotion() {
  document.documentElement.toggleAttribute('data-background', document.hidden);
}
document.addEventListener('visibilitychange', syncBackgroundMotion);
syncBackgroundMotion();

const attachButton = document.getElementById('attach');
const filePicker = document.getElementById('file-picker');
const attachments = document.getElementById('attachments');
const attachmentsTray = document.querySelector('.prompt-files');
const imagePreviews = document.getElementById('image-previews'); // attached pictures, small, above the text
const attachedFiles = new Set();
const maxTextAttachment = 5 * 1024 * 1024;   // text goes into the prompt, so it is the one kind with a ceiling (the model's own context is the real limit)
const sidebar = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('toggle-sidebar');
const chatTitle = document.getElementById('chat-title');
const defaultTitle = chatTitle.defaultValue;

function clearAttachments() {
  attachedFiles.clear();
  attachments.replaceChildren();
  imagePreviews.replaceChildren();
  attachments.hidden = true;
  layoutAttachments();
}

// The attached files stand at the start of the prompt, like words of its first line: a layer over the text box holds them,
// and the text begins where the last one ends (on the same line, or on a new one when there is no room left).
function layoutAttachments() {
  const prompt = document.getElementById('prompt');
  const box = attachmentsTray;
  const shown = !attachments.hidden && attachments.childElementCount > 0;
  prompt.toggleAttribute('data-files', shown);
  box.hidden = !shown || !prompt.getClientRects().length;
  if (!shown) {
    prompt.style.removeProperty('--files-top');
    prompt.style.textIndent = '';
  } else if (!box.hidden) {
    const style = getComputedStyle(prompt);
    const area = prompt.getBoundingClientRect();
    const origin = box.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const line = parseFloat(style.lineHeight);
    const pad = parseFloat(style.paddingTop) - (parseFloat(prompt.style.getPropertyValue('--files-top')) || 0);
    Object.assign(box.style, { left: area.left - origin.left - (box.offsetParent?.clientLeft ?? 0) + 'px', top: area.top - origin.top - (box.offsetParent?.clientTop ?? 0) + 'px',
      width: area.width + 'px', height: area.height + 'px', fontSize: style.fontSize, lineHeight: style.lineHeight });
    attachments.style.padding = `${pad}px ${style.paddingRight} 0 ${style.paddingLeft}`;
    const last = attachments.lastElementChild;
    const left = parseFloat(style.paddingLeft);
    let rows = Math.round((last.offsetTop - attachments.firstElementChild.offsetTop) / line);
    let indent = last.offsetLeft + last.offsetWidth - left + 5;
    if (indent > area.width - left - parseFloat(style.paddingRight) - 48) { rows++; indent = 0; }
    prompt.style.setProperty('--files-top', rows * line + 'px');
    prompt.style.textIndent = indent + 'px';
    attachments.style.transform = `translateY(${-prompt.scrollTop}px)`;
  }
  if (typeof syncPromptGrowth === 'function') syncPromptGrowth();
}
{
  const prompt = document.getElementById('prompt');
  new ResizeObserver(layoutAttachments).observe(prompt);
  prompt.addEventListener('scroll', () => { attachments.style.transform = `translateY(${-prompt.scrollTop}px)`; }, { passive: true });
  attachments.addEventListener('wheel', (event) => { prompt.scrollTop += event.deltaY; }, { passive: true });
  // Backspace at the very start of the text takes the last file away, as if it were a word before it.
  prompt.addEventListener('keydown', (event) => {
    if (event.key !== 'Backspace' || event.isComposing || prompt.selectionStart || prompt.selectionEnd || attachments.hidden) return;
    event.preventDefault();
    attachments.lastElementChild?.querySelector('.remove-file')?.click();
  });
}

function setChatTitle(title) {
  chatTitle.value = title;
  chatTitle.dispatchEvent(new Event('input'));
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let sidebarAnimation = null;

// The sidebar slides like a drawer: its width and opacity animate while the content keeps its
// own width (clipped, not squashed), and the chat area re-centres smoothly beside it.
function showSidebar(show, animate = false) {
  sidebarAnimation?.cancel();
  sidebarAnimation = null;
  sidebar.classList.remove('animating');
  sidebarToggle.setAttribute('aria-expanded', String(show));
  if (!animate || reducedMotion() || show === !sidebar.hidden) {
    sidebar.hidden = !show;
    return;
  }
  if (show) sidebar.hidden = false;
  const fullWidth = sidebar.getBoundingClientRect().width;
  const open = { width: fullWidth + 'px', paddingLeft: '10px', paddingRight: '10px', borderRightWidth: '1px', opacity: 1 };
  const closed = { width: '0px', paddingLeft: '0px', paddingRight: '0px', borderRightWidth: '0px', opacity: 0 };
  sidebar.classList.add('animating');
  const animation = sidebar.animate(show ? [closed, open] : [open, closed], {
    duration: show ? 360 : 300,
    easing: show ? 'cubic-bezier(.16, 1, .3, 1)' : 'cubic-bezier(.65, 0, .35, 1)',
  });
  sidebarAnimation = animation;
  animation.onfinish = () => {
    if (sidebarAnimation !== animation) return;
    sidebarAnimation = null;
    sidebar.classList.remove('animating');
    if (!show) sidebar.hidden = true;
  };
  animation.oncancel = () => sidebar.classList.remove('animating');
}

sidebarToggle.addEventListener('click', () => showSidebar(sidebar.hidden, true));
chatTitle.addEventListener('blur', () => {
  chatTitle.value = chatTitle.value.trim() || defaultTitle;
});
chatTitle.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) chatTitle.blur();
});

for (const trigger of document.querySelectorAll('[data-dialog]')) {
  const dialog = document.getElementById(trigger.dataset.dialog);
  trigger.addEventListener('click', () => dialog.showModal());
  dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
}

attachButton.addEventListener('click', () => filePicker.click());

// Pictures are shrunk when the message is sent (see prepareImage), so they have no size limit; only the number of files is capped.
const isPhoto = (file) => /^image\/(?:png|jpeg|webp)$/.test(file.type) || /\.(?:png|jpe?g|webp)$/i.test(file.name);
function checkAttachmentLimits(files) {
  if (files.length > 100) throw new Error('Attach up to 100 files per message.');
}

// What a file looks like in the tray, and whether the AI can read it (images and text; the same rule as buildMessage).
const fileKinds = [
  [/\.pdf$/i, 'pdf', 'file-pdf', 'PDF'],
  [/\.(?:docx?|rtf|odt)$/i, 'doc', 'file-doc', 'Document'],
  [/\.(?:xlsx?|ods|tsv)$/i, 'sheet', 'file-xls', 'Spreadsheet'],
  [/\.csv$/i, 'sheet', 'file-csv', 'CSV'],
  [/\.(?:pptx?|odp|key)$/i, 'slides', 'file-ppt', 'Presentation'],
  [/\.(?:zip|7z|rar|tar|gz|tgz)$/i, 'archive', 'file-zip', 'Archive'],
  [/\.(?:mp3|wav|m4a|ogg|flac)$/i, 'audio', 'file-audio', 'Audio'],
  [/\.(?:mp4|mov|webm|mkv|avi)$/i, 'video', 'file-video', 'Video'],
  [/\.(?:js|ts|jsx|tsx|py|c|cpp|h|cs|go|rs|sh|ps1|sql|html|css|json|xml|ya?ml|toml|ini)$/i, 'code', 'file-code', 'Code'],
  [/\.(?:txt|md|log)$/i, 'text', 'file-text', 'Text'],
];
// Source files show their language: its logo on the tile and its name (Python, C++ ...) instead of a plain "Code".
// [name, logo in logos/lang]; no logo: the short text badge below.
const languages = {
  py: ['Python', 'python'], pyw: ['Python', 'python'],
  js: ['JavaScript', 'javascript'], mjs: ['JavaScript', 'javascript'], cjs: ['JavaScript', 'javascript'],
  jsx: ['React JSX', 'react'], tsx: ['React TSX', 'react'], ts: ['TypeScript', 'typescript'],
  html: ['HTML', 'html5'], htm: ['HTML', 'html5'], css: ['CSS', 'css3'], scss: ['Sass', 'sass'], sass: ['Sass', 'sass'],
  json: ['JSON', 'json'], xml: ['XML', 'xml'], yml: ['YAML', 'yaml'], yaml: ['YAML', 'yaml'], toml: ['TOML'], ini: ['INI'],
  md: ['Markdown', 'markdown'], markdown: ['Markdown', 'markdown'],
  sh: ['Shell', 'bash'], bash: ['Shell', 'bash'], ps1: ['PowerShell', 'powershell'], bat: ['Batch'], cmd: ['Batch'], sql: ['SQL'],
  go: ['Go', 'go'], rs: ['Rust', 'rust'], c: ['C', 'c'], h: ['C', 'c'],
  cpp: ['C++', 'cplusplus'], cc: ['C++', 'cplusplus'], cxx: ['C++', 'cplusplus'], hpp: ['C++', 'cplusplus'], hh: ['C++', 'cplusplus'],
  cs: ['C#', 'csharp'], java: ['Java', 'java'], kt: ['Kotlin', 'kotlin'], php: ['PHP', 'php'], rb: ['Ruby', 'ruby'],
  swift: ['Swift', 'swift'], lua: ['Lua', 'lua'], r: ['R', 'r'], vue: ['Vue', 'vuejs'],
};
const fileExtension = (name) => /\.([^.\\/]+)$/.exec(String(name))?.[1].toLowerCase() ?? '';
function languageOf(name) {
  const entry = languages[fileExtension(name)];
  return entry ? { name: entry[0], logo: entry[1] ?? null } : null;
}
// "Pasted code 1.py" is shown as "Pasted code 1": the language is the subtitle and the logo.
const displayFileName = (name) => /^Pasted (?:code|text) \d+\.[a-z0-9+#]+$/i.test(String(name)) ? String(name).replace(/\.[^.]+$/, '') : String(name);
function describeFile(file) {
  let [, kind, icon, label] = fileKinds.find(([pattern]) => pattern.test(file.name)) ?? [null, 'file', 'file', (file.name.split('.').length > 1 ? file.name.split('.').pop().toUpperCase().slice(0, 5) : 'File')];
  const language = languageOf(file.name);
  if (language && ['code', 'text', 'file'].includes(kind)) {
    kind = ['md', 'markdown'].includes(fileExtension(file.name)) ? 'text' : 'code';
    icon = kind === 'text' ? 'file-text' : 'file-code';
    label = language.name;
  }
  // Every file can be attached: what has text is read, the rest is handed over (and saved in the workspace) for the AI's tools.
  return { kind, icon, label, readable: true, language };
}
// Source files get their language's badge (brand colour and short name) instead of a plain file icon.
const languageBadges = {
  py: ['PY', '#3776ab'], js: ['JS', '#f7df1e', '#1a1a1a'], mjs: ['JS', '#f7df1e', '#1a1a1a'], cjs: ['JS', '#f7df1e', '#1a1a1a'], jsx: ['JSX', '#149eca'],
  ts: ['TS', '#3178c6'], tsx: ['TSX', '#3178c6'], html: ['HTML', '#e34f26'], htm: ['HTML', '#e34f26'], css: ['CSS', '#1572b6'], scss: ['SCSS', '#c6538c'],
  json: ['{ }', '#5b6472'], xml: ['XML', '#e37933'], yml: ['YML', '#cb171e'], yaml: ['YML', '#cb171e'], toml: ['TOML', '#9c4221'], md: ['MD', '#4b5563'],
  sh: ['SH', '#3f9b32'], bash: ['SH', '#3f9b32'], ps1: ['PS', '#2671be'], sql: ['SQL', '#d98a00'], go: ['GO', '#00a7d0'], rs: ['RS', '#dea584', '#1a1a1a'],
  c: ['C', '#5a6bb3'], h: ['H', '#5a6bb3'], cpp: ['C++', '#00599c'], cs: ['C#', '#68217a'], java: ['JAVA', '#d1623a'], kt: ['KT', '#7f52ff'],
  php: ['PHP', '#777bb4'], rb: ['RB', '#cc342d'], swift: ['SWIFT', '#f05138'], lua: ['LUA', '#000080'], r: ['R', '#276dc3'], vue: ['VUE', '#41b883', '#1a1a1a'],
};
function paintFileTile(tile, name) {
  if (!/\.[^.]+$/.test(String(name))) return;
  const logoFile = languageOf(name)?.logo;
  if (logoFile) {
    const logo = document.createElement('img');
    logo.src = '../../logos/lang/' + logoFile + '.svg';
    logo.alt = '';
    logo.draggable = false;
    tile.replaceChildren(logo);
    tile.classList.add('logo');
    return;
  }
  const badge = languageBadges[String(name).split('.').pop().toLowerCase()];
  if (!badge) return;
  tile.replaceChildren(badge[0]);
  tile.classList.add('lang');
  tile.style.setProperty('--kind', badge[1]);
  tile.style.color = badge[2] ?? '#fff';
}
const fileSize = (bytes) => bytes < 1024 ? bytes + ' B' : bytes < 1024 * 1024 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';

function addAttachment(file) {
  attachedFiles.add(file);
  const item = document.createElement('li');
  item.title = file.name;
  const image = /^image\/(?:png|jpeg|webp|gif)$/.test(file.type);
  const tile = document.createElement('span');
  tile.className = 'file-tile';
  const name = document.createElement('strong');
  name.textContent = displayFileName(file.name);
  const meta = document.createElement('small');
  meta.textContent = fileSize(file.size);
  let preview = null;
  let large = null;
  if (image) {
    item.className = 'attachment-image';
    preview = document.createElement('img');
    preview.alt = file.name;
    preview.src = URL.createObjectURL(file);
    if (typeof makeImageInspectable === 'function') makeImageInspectable(preview, file.name); // a click opens the full preview
    tile.append(preview);
    large = document.createElement('li');
    const picture = document.createElement('img');
    picture.alt = file.name;
    picture.src = preview.src;
    if (typeof makeImageInspectable === 'function') makeImageInspectable(picture, file.name);
    large.append(picture);
    item.addEventListener('click', (event) => { if (event.target !== preview) preview.click(); });
  } else {
    const info = describeFile(file);
    item.className = 'attachment-file';
    item.dataset.kind = info.kind;
    if (!info.readable) { item.dataset.unsupported = 'true'; item.title = file.name + ' (the AI cannot read this type of file yet)'; meta.textContent += ' \u00b7 not readable'; }
    if (file.pasted) meta.textContent = file.pasted.lines + ' lines';
    const symbol = document.createElement('i');
    symbol.className = 'ph-fill ph-' + info.icon;
    symbol.setAttribute('aria-hidden', 'true');
    tile.append(symbol);
    paintFileTile(tile, file.name);
    item.addEventListener('click', async () => {
      try {
        const read = typeof window.relayReadAttachment === 'function' ? await window.relayReadAttachment(file) : null;
        const content = read?.text || (info.readable ? await file.text() : read?.note || 'No preview available for this file.');
        window.openTextViewer?.(file.name, content);
      } catch {
        window.openTextViewer?.(file.name, 'Could not read this attachment.');
      }
    });
  }
  item.append(tile, name, meta);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-button remove-file';
  remove.setAttribute('aria-label', `Remove ${file.name}`);
  const icon = document.createElement('i');
  icon.className = 'ph ph-x';
  icon.setAttribute('aria-hidden', 'true');
  remove.append(icon);
  const takeAway = (event) => {
    event.stopPropagation();
    attachedFiles.delete(file);
    item.remove();
    large?.remove();
    if (preview) URL.revokeObjectURL(preview.src);
    attachments.hidden = attachedFiles.size === 0;
    layoutAttachments();
    if (typeof updateComposer === 'function') updateComposer();
    document.getElementById('prompt').focus();
  };
  remove.addEventListener('click', takeAway);
  item.append(remove);
  if (large) {
    const removeLarge = remove.cloneNode(true);
    removeLarge.addEventListener('click', takeAway);
    large.append(removeLarge);
    imagePreviews.append(large);
  }
  attachments.append(item);
  attachments.hidden = false;
  layoutAttachments();
  if (typeof updateComposer === 'function') updateComposer();
}

filePicker.addEventListener('change', () => {
  if (!attachButton.hidden) {
    for (const file of filePicker.files) addAttachment(file);
  }
  filePicker.value = '';
});


let zoomIndicatorTimer;
window.relayApp.onZoom(percent => {
  const indicator = document.getElementById('zoom-indicator');
  indicator.textContent = percent + '%';
  indicator.hidden = false;
  clearTimeout(zoomIndicatorTimer);
  zoomIndicatorTimer = setTimeout(() => { indicator.hidden = true; }, 10000);
});
