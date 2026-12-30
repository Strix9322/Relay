const { app, BrowserWindow, dialog, Menu, Tray, nativeImage, shell } = require('electron');
const path = require('node:path');

// Electron 45 / Chromium on Windows 11 + NVIDIA can stall DWM or blank DirectComposition
// surfaces under Skia Graphite (Dawn) or hardware video overlays. Stick to stable Ganesh D3D11.
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features', 'SkiaGraphite,DirectCompositionVideoOverlays,UseDirectCompositionVideoOverlays');
  app.commandLine.appendSwitch('use-angle', 'd3d11');
}
// The phone talks to the renderer (it answers the phone's requests), so a covered, minimised or locked window must not be slowed down or put to sleep.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const { attachTerminal } = require('./terminal.cjs');
const { attachAI } = require('./ai.cjs');
const { attachWorkspace } = require('./workspace.cjs');
const { attachSearch } = require('./web-search.cjs');
const { attachBrowser } = require('./browser.cjs');
const { attachViewer } = require('./file-viewer.cjs');
const { attachOffice } = require('./office-files.cjs');
const { attachChanges } = require('./checkpoints.cjs');
const { attachGit } = require('./git.cjs');
const { attachProcesses } = require('./processes.cjs');
const { attachEditorRunner } = require('./editor-runner.cjs');
const { attachWhiteboard } = require('./whiteboard-bridge.cjs');
const { attachVm } = require('./vm.cjs');
const { attachHistory } = require('./history-store.cjs');
const { attachUi } = require('./ui-control.cjs');
const { attachComputer } = require('./computer-use.cjs');
const { attachUpdater } = require('./updater.cjs');
require('./widget-pages.cjs').registerScheme();

const pagePath = path.join(__dirname, '..', 'renderer', 'index.html');

let cachedName;
let tray;
let primaryWindow;
let quitting = false;
let vmShutdown = null;
let vmSaved = false;

function showWindow() {
  const window = primaryWindow;
  if (!window || window.isDestroyed()) {
    createWindow();
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function createTray() {
  try {
    // On Linux the file icon of the Electron binary is not available, so the tray uses Relay's own logo.
    const icon = process.platform === 'win32' ? await app.getFileIcon(process.execPath)
      : nativeImage.createFromPath(path.join(__dirname, '..', '..', 'logos', 'relay.png')).resize({ width: 22, height: 22 });
    tray = new Tray(icon);
    tray.setToolTip('Relay');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Relay', click: showWindow },
      { label: 'Quit Relay', click: () => app.quit() },
    ]));
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
  } catch (error) {
    tray?.destroy();
    tray = undefined;
    console.error('Could not create the Relay tray icon:', error.message);
  }
}
async function userDisplayName() {
  if (process.env.RELAY_SHOTS) return 'Alex'; // documentation screenshots never show the real name
  if (cachedName !== undefined) return cachedName;
  const os = require('node:os');
  let name = '';
  if (process.platform === 'win32') {
    name = await new Promise((resolve) => require('node:child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "try { Add-Type -AssemblyName System.DirectoryServices.AccountManagement; [System.DirectoryServices.AccountManagement.UserPrincipal]::Current.DisplayName } catch { '' }"],
    { windowsHide: true, timeout: 6000 }, (error, stdout) => resolve(String(stdout ?? '').trim())));
  }
  name ||= os.userInfo().username;
  cachedName = name.split(/\s+/)[0] ?? '';
  return cachedName;
}

function createWindow({ workspaceRoot, editorFile } = {}) {
  const window = new BrowserWindow({
    icon: path.join(__dirname, '..', '..', 'logos', process.platform === 'win32' ? 'relay.ico' : 'relay.png'),
    width: 1060,
    height: 680,
    minWidth: 360,
    minHeight: 300,
    backgroundColor: '#191919', // the default theme, Terracotta White, until the page says otherwise
    autoHideMenuBar: true,
    show: false,
    ...(process.platform !== 'darwin' && {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#191919', symbolColor: '#ffffff', height: 42 },
    }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: Boolean(editorFile),
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  if (!editorFile) primaryWindow = window;
  window.on('close', (event) => {
    if (quitting || isDemoInstance || editorFile) return;
    event.preventDefault();
    window.hide();
  });

  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(process.platform === 'darwin' ? input.meta : input.control) || input.alt) return;
    const delta = ['+', '=', 'Add'].includes(input.key) ? 1 : ['-', 'Subtract'].includes(input.key) ? -1 : 0;
    if (!delta && input.key !== '0') return;
    event.preventDefault();
    const current = window.webContents.getZoomLevel();
    const level = delta ? Math.min(5, Math.max(-3, current + delta * 0.5)) : 0;
    window.webContents.setZoomLevel(level);
    window.webContents.send('app:zoom', Math.round(100 * Math.pow(1.2, level)));
  });
  if (process.platform !== 'darwin') window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  // Each window has independent, fixed teardown hooks for history, workspace,
  // terminals, office, AI, updater, etc. Keep a finite warning threshold.
  window.webContents.setMaxListeners(16);
  attachHistory(window.webContents, pagePath, { app });
  require('./mobile.cjs').attachMobile(window, pagePath);
  require('./addons.cjs').attachAddons(window, pagePath);
  const getWorkspace = attachWorkspace(window.webContents, pagePath, workspaceRoot);
  window.webContents.ipc.handle('editor:open-window', async (event, file) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== require('node:url').pathToFileURL(pagePath).href) throw new Error('Invalid editor request.');
    const workspace = getWorkspace();
    if (!workspace) throw new Error('Choose a workspace folder first.');
    const { stat } = await workspace.target(file);
    if (!stat.isFile()) throw new Error('Choose a file.');
    await createWindow({ workspaceRoot: workspace.root, editorFile: file });
  });
  attachTerminal(window.webContents, pagePath, getWorkspace);
  const search = attachSearch(window.webContents, pagePath);
  const browser = attachBrowser(window, pagePath);
  const changes = attachChanges(window.webContents, pagePath, getWorkspace);
  attachGit(window.webContents, pagePath, getWorkspace);
  attachViewer(window.webContents, pagePath, getWorkspace);
  const office = attachOffice(window.webContents, pagePath, { app, getWorkspace });
  attachProcesses(window.webContents, pagePath, getWorkspace);
  attachEditorRunner(window.webContents, pagePath, getWorkspace);
  const whiteboard = attachWhiteboard(window.webContents, pagePath);
  const ui = attachUi(window.webContents, pagePath);
  const vm = attachVm(window.webContents, pagePath);
  if (!editorFile) vmShutdown = vm.shutdown;
  attachAI(window.webContents, pagePath, { getWorkspace, search, browser, changes, whiteboard, vm, ui, computer: attachComputer(window) });
  const overlay = { relay: { color: '#000000', symbolColor: '#ffffff' }, graphite: { color: '#1c1c1f', symbolColor: '#e8e8ea' }, violet: { color: '#000000', symbolColor: '#e3c7ff' }, carbon: { color: '#000000', symbolColor: '#ffffff' }, slate: { color: '#0b0b0b', symbolColor: '#e6e6e6' }, whiteout: { color: '#ffffff', symbolColor: '#101114' }, dune: { color: '#f4e8d0', symbolColor: '#352513' }, mocha: { color: '#1e1e2e', symbolColor: '#cdd6f4' }, latte: { color: '#eff1f5', symbolColor: '#4c4f69' }, tokyo: { color: '#1a1b26', symbolColor: '#c0caf5' }, rosepine: { color: '#191724', symbolColor: '#e0def4' }, nord: { color: '#2e3440', symbolColor: '#eceff4' }, gruvbox: { color: '#282828', symbolColor: '#ebdbb2' }, everforest: { color: '#2d353b', symbolColor: '#d3c6aa' }, dracula: { color: '#282a36', symbolColor: '#f8f8f2' }, terracotta: { color: '#191919', symbolColor: '#ffffff' }, 'terracotta-white': { color: '#191919', symbolColor: '#ffffff' } };
  window.webContents.ipc.on('app:theme', (event, theme) => {
    if (event.senderFrame?.url !== require('node:url').pathToFileURL(pagePath).href) return;
    // An add-on theme sends its own two colors.
    const colors = typeof theme === 'object' && theme && /^#[0-9a-f]{6}$/i.test(theme.color) && /^#[0-9a-f]{6}$/i.test(theme.symbolColor) ? { color: theme.color, symbolColor: theme.symbolColor } : overlay[theme];
    if (!colors) return;
    window.setBackgroundColor(colors.color);
    if (process.platform !== 'darwin') window.setTitleBarOverlay?.({ ...colors, height: 42 });
  });
  // /exit: quit completely instead of hiding to the tray.
  window.webContents.ipc.on('app:quit', (event) => {
    if (event.senderFrame?.url !== require('node:url').pathToFileURL(pagePath).href) return;
    quitting = true;
    app.quit();
  });
  // /restart: start Relay again (same arguments) and quit this copy.
  const relaunchAndQuit = () => {
    quitting = true;
    app.relaunch();
    app.quit();
  };
  window.webContents.ipc.on('app:restart', (event) => {
    if (event.senderFrame?.url !== require('node:url').pathToFileURL(pagePath).href) return;
    relaunchAndQuit();
  });
  if (!editorFile && !isDemoInstance) attachUpdater(window.webContents, pagePath, { app, relaunchAndQuit });
  window.webContents.ipc.handle('app:open-external', async (event, link) => {
    if (event.senderFrame?.url !== require('node:url').pathToFileURL(pagePath).href || typeof link !== 'string' || link.length > 4000) return false;
    try {
      const url = new URL(link);
      if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) return false;
      await shell.openExternal(url.href);
      return true;
    } catch { return false; }
  });
  window.webContents.ipc.handle('app:user-name', async (event) => {
    if (event.senderFrame?.url !== require('node:url').pathToFileURL(pagePath).href) return '';
    return userDisplayName();
  });
  window.webContents.ipc.handle('app:device-name', (event) => {
    if (event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== require('node:url').pathToFileURL(pagePath).href) return '';
    return require('node:os').hostname();
  });
  // Relay opens maximized (the size above is what the window returns to when it is restored).
  if (!editorFile) window.once('ready-to-show', () => { window.maximize(); window.show(); });
  const loadWindow = async () => {
    await window.loadFile(pagePath);
    if (editorFile && !window.isDestroyed()) {
      await window.webContents.executeJavaScript(`relayTabs.open('editor'); relayEditor.openFromWindow(${JSON.stringify(editorFile)})`);
    }
  };
  require('./window-recovery.cjs').watchWindow(window, dialog, () => quitting);
  // Recover automatically if the renderer process crashes/OOMs instead of leaving a dead blank window.
  let rendererRecoveries = [];
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(new Date().toISOString(), 'Relay renderer process gone:', window.id, details);
    if (quitting || window.isDestroyed() || details?.reason === 'clean-exit') return;
    const now = Date.now();
    rendererRecoveries = rendererRecoveries.filter((t) => now - t < 30000);
    if (rendererRecoveries.length >= 3) return;
    rendererRecoveries.push(now);
    setTimeout(() => {
      if (quitting || window.isDestroyed()) return;
      void loadWindow().catch((error) => console.error('Relay reload failed:', error));
    }, 350);
  });
  const loaded = loadWindow();
  if (!editorFile) {
    void loaded.catch(error => console.error('Relay could not load:', error));
    return;
  }
  return loaded.then(() => {
    if (window.isDestroyed()) return;
    window.show();
  }).catch((error) => {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  });
}

// A stray error in one feature must not pop up Electron's "JavaScript error in the main process" box or kill every chat.
process.on('uncaughtException', (error) => { console.error('Uncaught exception:', error); });
process.on('unhandledRejection', (reason) => { console.error('Unhandled rejection:', reason); });

// If Chromium's GPU process crashes or resets (e.g. Windows TDR / DWM reset), force visible
// windows to invalidate and repaint so DirectComposition surfaces do not remain blank.
app.on('child-process-gone', (_event, details) => {
  if (details?.type !== 'GPU' || quitting) return;
  console.error('Relay GPU process gone:', details);
  setTimeout(() => {
    if (quitting) return;
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      try {
        win.webContents.invalidate();
        if (win.isVisible() && !win.isMinimized()) {
          if (win.isMaximized()) win.webContents.setZoomFactor(win.webContents.getZoomFactor());
          else win.setBounds(win.getBounds());
        }
      } catch { /* window closing */ }
    }
  }, 450);
});

const isDemoInstance = Boolean(process.env.RELAY_LIMIT_DEMO || process.env.RELAY_SETUP_DEMO === '1' || process.env.RELAY_SHOTS);
// Documentation screenshots: scripts/demo-shots.cjs drives a separate demo instance (its own profile) and saves pictures of it.
if (process.env.RELAY_SHOTS) require(process.env.RELAY_SHOTS);
if (!isDemoInstance && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (!isDemoInstance) {
    app.on('second-instance', () => {
      if (app.isReady()) showWindow();
    });
  }

  app.whenReady().then(() => {
    require('./media.cjs').serve();
    void require('./github-token.cjs').load();
    showWindow();
    if (!isDemoInstance) void createTray();
    app.on('activate', showWindow);
  });
}

// Leaving Relay saves the state of the virtual machine (a few seconds); only then does the app really quit.
app.on('before-quit', (event) => {
  quitting = true;
  if (vmSaved || !vmShutdown) return;
  event.preventDefault();
  vmSaved = true;
  Promise.race([vmShutdown(), new Promise((resolve) => setTimeout(resolve, 130000))]).finally(() => app.quit());
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
