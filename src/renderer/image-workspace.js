const imageWorkspace = document.getElementById('image-workspace');
const imagePreview = document.getElementById('image-preview');
const imageDownload = document.getElementById('image-download');
let imagePreviewRequest = 0;

function makeImageInspectable(picture, name, resolveSource = () => picture.src) {
  picture.tabIndex = 0;
  picture.setAttribute('role', 'button');
  picture.setAttribute('aria-label', 'Preview ' + (name || 'image'));
  async function open() {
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
      if (!imageWorkspace.open) imageWorkspace.showModal();
    } catch (error) {
      if (request === imagePreviewRequest && conversation === currentConversation) setChatStatus(aiError(error));
    }
  }
  picture.addEventListener('click', open);
  picture.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void open();
  });
}

imageWorkspace.addEventListener('close', () => {
  if (imageWorkspace.open) return;
  imagePreviewRequest++;
  imagePreview.removeAttribute('src');
  imageDownload.removeAttribute('href');
});
