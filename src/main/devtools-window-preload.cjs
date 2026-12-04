const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  const grip = document.getElementById('grip');
  const send = (action, event) => ipcRenderer.send('devtools:drag', { action, x: event.screenX, y: event.screenY });
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    grip.setPointerCapture(event.pointerId);
    send('start', event);
  });
  grip.addEventListener('pointermove', (event) => {
    if (grip.hasPointerCapture(event.pointerId)) send('move', event);
  });
  grip.addEventListener('pointerup', (event) => {
    if (grip.hasPointerCapture(event.pointerId)) send('drop', event);
  });
  grip.addEventListener('lostpointercapture', (event) => send('cancel', event));
});
