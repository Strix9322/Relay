const fs = require('node:fs');

// Chromium reserves large anonymous mappings. On Linux dumping them can block
// render-process-gone for over a minute. Keep ELF headers, and leave the main
// process, terminals and their children on the system's normal dump policy.
function limitRendererDump(contents) {
  const pid = contents.getOSProcessId();
  if (pid <= 0 || pid === process.pid) return;
  const file = `/proc/${pid}/coredump_filter`;
  try {
    const mask = Number.parseInt(fs.readFileSync(file, 'utf8'), 16);
    if (Number.isInteger(mask) && (mask & ~0x10)) {
      fs.writeFileSync(file, (mask & 0x10) ? '0x10' : '0');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Relay could not limit renderer core dump:', error.message);
  }
}

// The renderer cannot display a recovery prompt while its event loop is blocked.
function watchWindow(window, dialog, quitting, delay = 8000) {
  if (process.platform === 'linux' && !process.env.RELAY_FULL_CORE) {
    window.webContents.on('dom-ready', () => limitRendererDump(window.webContents));
  }
  let timer;
  let prompt;
  function reset() {
    clearTimeout(timer);
    timer = undefined;
    prompt?.abort();
    prompt = undefined;
  }
  function schedule() {
    if (timer || prompt || quitting() || window.isDestroyed()) return;
    timer = setTimeout(async () => {
      timer = undefined;
      if (quitting() || window.isDestroyed()) return;
      prompt = new AbortController();
      const { signal } = prompt;
      try {
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning', message: 'Relay is not responding',
          detail: 'Reloading this window will interrupt running tasks and may discard unsaved changes.',
          buttons: ['Keep waiting', 'Reload window'], defaultId: 0, cancelId: 0, signal,
        });
        if (signal.aborted || quitting() || window.isDestroyed()) return;
        prompt = undefined;
        // The existing render-process-gone handler restores the window.
        if (response === 1) window.webContents.forcefullyCrashRenderer();
        else schedule();
      } catch (error) {
        if (!signal.aborted) {
          prompt = undefined;
          console.error('Relay recovery prompt failed:', error);
        }
      }
    }, delay);
  }
  window.on('unresponsive', () => {
    console.warn(new Date().toISOString(), 'Relay window became unresponsive.', window.id);
    schedule();
  });
  window.on('responsive', reset);
  window.once('closed', reset);
  window.webContents.on('render-process-gone', reset);
}

module.exports = { watchWindow };
