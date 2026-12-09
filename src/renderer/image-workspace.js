const imageWorkspace = document.getElementById('image-workspace');
const imagePreview = document.getElementById('image-preview');
const imageDownload = document.getElementById('image-download');
let imagePreviewRequest = 0;
const imagePrev = document.getElementById('image-prev');
const imageNext = document.getElementById('image-next');
let currentPicture = null;

// The pictures to move through from the one that is open: those next to it in the same group (a row of generated pictures, a
// message's pictures, a gallery), or else every picture of the chat that can be opened this way.
function pictureGroup(picture) {
  for (const scope of ['.generated-images', '.message-images', '.gallery', '.visual-card']) {
    const holder = picture.closest(scope);
    const list = holder ? [...holder.querySelectorAll('img')].filter((item) => item._inspect) : [];
    if (list.length > 1) return list;
  }
  const all = [...document.querySelectorAll('#chat-log img')].filter((item) => item._inspect);
  return all.length > 1 && all.includes(picture) ? all : [picture];
}
function syncPictureArrows() {
  const many = Boolean(currentPicture) && pictureGroup(currentPicture).length > 1;
  imagePrev.hidden = imageNext.hidden = !many;
}
function stepPicture(delta) {
  if (!currentPicture) return;
  const list = pictureGroup(currentPicture);
  const next = list[(list.indexOf(currentPicture) + delta + list.length) % list.length];
  if (next && next !== currentPicture) next._inspect(delta);
}
imagePrev.addEventListener('click', () => stepPicture(-1));
imageNext.addEventListener('click', () => stepPicture(1));
imageWorkspace.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowLeft') { event.preventDefault(); stepPicture(-1); }
  else if (event.key === 'ArrowRight') { event.preventDefault(); stepPicture(1); }
});

function makeImageInspectable(picture, name, resolveSource = () => picture.src) {
  picture.tabIndex = 0;
  picture.setAttribute('role', 'button');
  picture.setAttribute('aria-label', 'Preview ' + (name || 'image'));
  async function open(direction = 0) {
    const request = ++imagePreviewRequest;
    const conversation = currentConversation;
    try {
      const src = await resolveSource();
      if (request !== imagePreviewRequest || conversation !== currentConversation || !picture.isConnected) return;
      const filename = name || 'image.png';
      imagePreview.src = src;
      document.getElementById('image-workspace-title').textContent = filename;
      imageDownload.href = src;
      imageDownload.download = filename;
      const wasOpen = imageWorkspace.open;
      if (!wasOpen) imageWorkspace.showModal();
      currentPicture = picture;
      syncPictureArrows();
      // Moving to another picture: it slides in from the side it was reached from.
      if (wasOpen && direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        imagePreview.animate([{ opacity: 0, transform: `translateX(${direction * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.22, 1, .36, 1)' });
      }
    } catch (error) {
      if (request === imagePreviewRequest && conversation === currentConversation) setChatStatus(aiError(error));
    }
  }
  picture._inspect = open; // lets the arrows of the open picture bring this one up
  picture.addEventListener('click', () => open(0));
  picture.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void open(0);
  });
}

window.openImageLightbox = (src, name) => {
  if (!src) return;
  const filename = name || 'image.png';
  imagePreviewRequest++;
  imagePreview.src = src;
  document.getElementById('image-workspace-title').textContent = filename;
  imageDownload.href = src;
  imageDownload.download = filename;
  currentPicture = null;
  imagePrev.hidden = imageNext.hidden = true;
  if (!imageWorkspace.open) imageWorkspace.showModal();
};

imageWorkspace.addEventListener('close', () => {
  if (imageWorkspace.open) return;
  imagePreviewRequest++;
  currentPicture = null;
  imagePrev.hidden = imageNext.hidden = true;
  imagePreview.removeAttribute('src');
  imageDownload.removeAttribute('href');
});
