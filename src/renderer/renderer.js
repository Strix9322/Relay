const attachButton = document.getElementById('attach');
const filePicker = document.getElementById('file-picker');
const attachments = document.getElementById('attachments');
const attachmentsTray = document.querySelector('.attachments-tray');
const attachedFiles = new Set();
const maxTextAttachment = 5 * 1024 * 1024;   // text goes into the prompt, so it is the one kind with a ceiling (the model's own context is the real limit)
const sidebar = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('toggle-sidebar');
const chatTitle = document.getElementById('chat-title');
const defaultTitle = chatTitle.defaultValue;

function clearAttachments() {
  attachedFiles.clear();
  attachments.replaceChildren();
  attachments.hidden = true;
  updateTrayArrows();
}

// Arrows at both ends of the attachment tray (they show when the pointer comes close to an edge).
function updateTrayArrows() {
  const [left, right] = document.querySelectorAll('.tray-arrow');
  if (!left || !right) return;
  left.hidden = attachments.hidden || attachments.scrollLeft < 2;
  right.hidden = attachments.hidden || attachments.scrollLeft + attachments.clientWidth >= attachments.scrollWidth - 2;
}
attachments.addEventListener('scroll', updateTrayArrows, { passive: true });
new ResizeObserver(updateTrayArrows).observe(attachments);
for (const arrow of document.querySelectorAll('.tray-arrow')) {
  arrow.addEventListener('click', () => attachments.scrollBy({ left: Number(arrow.dataset.direction) * Math.max(160, attachments.clientWidth * 0.7), behavior: 'smooth' }));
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
function describeFile(file) {
  const [, kind, icon, label] = fileKinds.find(([pattern]) => pattern.test(file.name)) ?? [null, 'file', 'file', (file.name.split('.').length > 1 ? file.name.split('.').pop().toUpperCase().slice(0, 5) : 'File')];
  const readable = /^image\/(?:png|jpeg|webp)$/.test(file.type) || /\.(?:png|jpe?g|webp)$/i.test(file.name)
    || file.type.startsWith('text/') || /\.(?:txt|md|csv|log|json|xml|ya?ml|toml|ini|js|ts|html|css|py|c|cpp|h|cs|go|rs|sh|ps1|sql)$/i.test(file.name);
  return { kind, icon, label, readable };
}
const fileSize = (bytes) => bytes < 1024 ? bytes + ' B' : bytes < 1024 * 1024 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';

function addAttachment(file) {
  attachedFiles.add(file);
  const item = document.createElement('li');
  item.title = file.name;
  const image = /^image\/(?:png|jpeg|webp|gif)$/.test(file.type);
  let preview = null;
  if (image) {
    item.className = 'attachment-image';
    preview = document.createElement('img');
    preview.alt = file.name;
    preview.src = URL.createObjectURL(file);
    if (typeof makeImageInspectable === 'function') makeImageInspectable(preview, file.name); // a click opens the full preview
    item.append(preview);
  } else {
    const info = describeFile(file);
    item.className = 'attachment-file';
    item.dataset.kind = info.kind;
    if (!info.readable) { item.dataset.unsupported = 'true'; item.title = file.name + ' (the AI cannot read this type of file yet)'; }
    const tile = document.createElement('span');
    tile.className = 'file-tile';
    const symbol = document.createElement('i');
    symbol.className = 'ph-fill ph-' + info.icon;
    symbol.setAttribute('aria-hidden', 'true');
    tile.append(symbol);
    const text = document.createElement('span');
    text.className = 'file-text';
    const name = document.createElement('strong');
    name.textContent = file.name;
    const meta = document.createElement('small');
    meta.textContent = info.label + ' \u00b7 ' + fileSize(file.size) + (info.readable ? '' : ' \u00b7 not readable');
    text.append(name, meta);
    item.append(tile, text);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-button remove-file';
  remove.setAttribute('aria-label', `Remove ${file.name}`);
  const icon = document.createElement('i');
  icon.className = 'ph ph-x';
  icon.setAttribute('aria-hidden', 'true');
  remove.append(icon);
  remove.addEventListener('click', () => {
    attachedFiles.delete(file);
    item.remove();
    if (preview) URL.revokeObjectURL(preview.src);
    attachments.hidden = attachedFiles.size === 0;
    updateTrayArrows();
    if (typeof updateComposer === 'function') updateComposer();
    attachButton.focus();
  });
  item.append(remove);
  attachments.append(item);
  attachments.hidden = false;
  updateTrayArrows();
  attachments.scrollTo({ left: attachments.scrollWidth, behavior: 'smooth' });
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
