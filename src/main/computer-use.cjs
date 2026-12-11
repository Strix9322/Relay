const { BrowserWindow, globalShortcut, screen } = require('electron');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const { actorLogo } = require('./actor-logo.cjs');

const shortcut = 'CommandOrControl+Alt+Shift+F8';
const pointerActions = new Set(['move', 'click', 'scroll']);
// "enter", "ctrl+c", "ctrl+shift+n", "alt+f4", "win+e", "shift+delete", "f5": up to three modifiers and one key.
const comboKey = /^(?:(?:ctrl|control|shift|alt|win|meta|cmd)\+){0,3}(?:[a-z0-9]|f(?:[1-9]|1[0-2])|enter|tab|escape|esc|backspace|delete|del|space|insert|arrow(?:left|right|up|down)|left|right|up|down|home|end|pageup|pagedown|[-=\[\];',./`\\])$/i;
// Combinations that would hand the model a command line or lock the user out stay closed.
const closedCombos = new Set(['r+win', 'win+x', 'l+win', 'ctrl+esc+shift', 'ctrl+escape+shift', 'alt+ctrl+delete', 'alt+ctrl+del']);
const normalCombo = (key) => key.toLowerCase().split('+').map((part) => part === 'control' ? 'ctrl' : part === 'meta' || part === 'cmd' ? 'win' : part).sort().join('+');
const validKey = (key) => typeof key === 'string' && key.length <= 40 && comboKey.test(key) && !closedCombos.has(normalCombo(key));

function fadeOverlay(window, opacity) {
  return window.webContents.executeJavaScript(`(() => {
    const body = document.body;
    const from = getComputedStyle(body).opacity;
    body.getAnimations().forEach(animation => animation.cancel());
    body.style.opacity = ${opacity};
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    return body.animate([{ opacity: from }, { opacity: ${opacity} }],
      { duration: ${opacity ? 380 : 210}, easing: 'ease-in-out' }).finished.then(() => {});
  })()`);
}

function removeOverlay(window) {
  if (window.isDestroyed()) return;
  const destroy = () => { if (!window.isDestroyed()) window.destroy(); };
  if (!window.isVisible()) { destroy(); return; }
  const timeout = setTimeout(destroy, 350);
  void fadeOverlay(window, 0).catch(() => {}).finally(() => {
    clearTimeout(timeout);
    destroy();
  });
}

function createDriver() {
  const child = process.platform === 'win32'
    ? spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'computer-native.ps1')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn('python3', ['-I', path.join(__dirname, 'computer-native.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = createInterface({ input: child.stdout });
  let pending;
  let closed = false;
  let diagnostic = '';
  child.stderr.on('data', (data) => { diagnostic = (diagnostic + data).slice(-2000); });
  const close = (error = new Error('Computer access ended.')) => {
    if (closed) return;
    closed = true;
    pending?.reject(error);
    lines.close();
    // Ask the driver to give the system pointer back (it also does that when its input closes), then make sure it is gone.
    try { child.stdin.write(JSON.stringify({ op: 'release' }) + String.fromCharCode(10)); child.stdin.end(); } catch { /* the driver is already gone */ }
    setTimeout(() => child.kill(), 1500).unref();
  };
  child.on('error', close);
  child.stdin.on('error', close);
  child.on('exit', () => close(new Error(diagnostic.trim() || 'The computer driver stopped.')));
  lines.on('line', (line) => {
    if (!pending) return;
    try {
      const message = JSON.parse(line);
      if (message.error) pending.reject(new Error(message.error));
      else pending.resolve(message);
    } catch (error) { pending.reject(error); }
  });
  async function request(message) {
    if (closed || pending) throw new Error('The computer driver is unavailable or busy.');
    const timer = setTimeout(() => close(new Error('The system did not respond to the computer action.')), 8000);
    try {
      return await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        child.stdin.write(JSON.stringify({ ...message, relayPid: process.pid }) + '\n');
      });
    } finally {
      clearTimeout(timer);
      pending = null;
    }
  }
  return { request, close };
}

function attachComputer(owner) {
  // Windows (PowerShell driver) and Linux under X11 (Python driver); other systems have no computer access.
  if (process.platform !== 'win32' && process.platform !== 'linux') return undefined;
  let active;
  const ended = new WeakSet();
  const stop = (session) => {
    if (!session || active !== session) return;
    active = undefined;
    ended.add(session.signal);
    session.signal.removeEventListener('abort', session.abort);
    session.controller.abort();
    if (session.shortcut) globalShortcut.unregister(shortcut);
    session.driver?.close();
    for (const view of session.overlays.values()) removeOverlay(view.window);
  };
  const displayEvents = ['display-added', 'display-removed', 'display-metrics-changed'];
  const stopForDisplayChange = () => stop(active);
  for (const event of displayEvents) screen.on(event, stopForDisplayChange);
  owner.on('closed', () => {
    for (const event of displayEvents) screen.removeListener(event, stopForDisplayChange);
    stop(active);
  });
  owner.webContents.on('render-process-gone', () => stop(active));
  owner.on('hide', () => stop(active));

  // The model's logo on the chip that travels with the pointer (drawn without an <img>, which the overlay's policy would not allow).
  function chipScript(logo) {
    return `(() => {
      const chip = document.querySelector('#ai .chip'), mark = chip.querySelector('.mark');
      const logo = ${JSON.stringify(logo)};
      mark.classList.toggle('mono', logo.mono === true);
      mark.replaceChildren();
      if (logo.svg) mark.append(document.importNode(new DOMParser().parseFromString(logo.svg, 'image/svg+xml').documentElement, true));
      else if (logo.png) {
        const bytes = Uint8Array.from(atob(logo.png), (char) => char.charCodeAt(0));
        createImageBitmap(new Blob([bytes], { type: 'image/png' })).then((bitmap) => {
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 56; canvas.style.cssText = 'width:14px;height:14px;display:block';
          const side = Math.max(bitmap.width, bitmap.height), w = bitmap.width * 56 / side, h = bitmap.height * 56 / side;
          canvas.getContext('2d').drawImage(bitmap, (56 - w) / 2, (56 - h) / 2, w, h);
          mark.append(canvas);
        }).catch(() => {});
      }
      chip.classList.add('on');
    })()`;
  }

  // The glow and the logo go with the pointer: they show up where the AI acts, glide the way the pointer does, and fade out when it is idle.
  function movePointer(view, from, to, glide) {
    if (view.window.isDestroyed()) return;
    void view.window.webContents.executeJavaScript(`(() => {
      const ai = document.getElementById('ai');
      const place = (p) => 'translate(' + p.x + 'px,' + p.y + 'px)';
      const from = ${JSON.stringify(from)}, to = ${JSON.stringify(to)}, glide = ${Number(glide)};
      ai.getAnimations().forEach((animation) => animation.cancel());
      if (glide > 0) ai.animate([{ transform: place(from) }, { transform: place(to) }], { duration: glide, easing: 'cubic-bezier(.645,.045,.355,1)' });
      ai.style.transform = place(to);
      ai.style.opacity = '1';
      clearTimeout(window.hideAi);
      window.hideAi = setTimeout(() => { ai.style.opacity = '0'; }, glide + 2600);
    })()`).catch(() => {});
  }

  async function showOverlays(session, label) {
    const displays = screen.getAllDisplays();
    await Promise.all(displays.map(async ({ id, bounds }, index) => {
      const window = new BrowserWindow({
        ...bounds, show: false, frame: false, transparent: true, roundedCorners: false,
        focusable: false, skipTaskbar: true, hasShadow: false, resizable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      const pixels = screen.dipToScreenRect(null, bounds);
      const frame = [pixels.x, pixels.y, pixels.width, pixels.height];
      const handle = window.getNativeWindowHandle();
      const overlayHandle = handle.length === 8 ? Number(handle.readBigUInt64LE()) : handle.length === 4 ? handle.readUInt32LE() : 0;
      session.overlays.set(id, { window, bounds, number: index + 1, frame, overlayHandle });
      window.setIgnoreMouseEvents(true);
      window.setAlwaysOnTop(true, 'screen-saver');
      window.setContentProtection(true);
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await window.loadFile(path.join(__dirname, 'computer-overlay.html'));
      session.controller.signal.throwIfAborted();
      await window.webContents.executeJavaScript(`document.getElementById('label').textContent = ${JSON.stringify(label + ' is using your computer')}`);
      const logo = session.actor ? actorLogo(session.actor.provider, session.actor.model) : null;
      if (logo) await window.webContents.executeJavaScript(chipScript(logo)).catch(() => {});
    }));
    for (const view of session.overlays.values()) {
      session.controller.signal.throwIfAborted();
      view.window.showInactive();
      // Electron lays out windows against the work area on Windows. Use the native monitor rectangle,
      // including the taskbar, to size and raise this click-through overlay.
      await session.driver.request({ op: 'overlay', frame: view.frame, overlayHandle: view.overlayHandle });
      void fadeOverlay(view.window, 1).catch(() => {});
    }
    // The user's own pointer is never touched: the AI works with a virtual pointer (drawn by this overlay), and its clicks and
    // keys are posted to the windows themselves, so the user can keep using the mouse and keyboard (and write the next prompt).
  }

  // How long the virtual pointer takes to get there: from where the AI's pointer was last (it appears on the spot at first).
  function glideTo(session, view, x, y) {
    const position = screen.screenToDipPoint({ x, y });
    const { bounds } = view;
    const clamp = (point) => ({
      x: Math.max(0, Math.min(bounds.width - 1, point.x - bounds.x)),
      y: Math.max(0, Math.min(bounds.height - 1, point.y - bounds.y)),
    });
    const to = clamp(position);
    const from = session.last?.view === view && !view.window.isDestroyed() ? session.last.point : to;
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const reduced = view.window.isDestroyed() ? true : false;
    const glide = distance < 2 || reduced ? 0 : Math.round(Math.max(230, Math.min(1050, distance * 1.18)));
    session.last = { view, point: to };
    return { from, to, glide };
  }

  const inputActions = ['open_app', 'move', 'click', 'scroll', 'type', 'key'];
  // How long the screen needs before it shows what an action did (a screenshot taken too early only costs another round).
  const settle = { open_app: 1600, move: 120, click: 380, scroll: 300, type: 260, key: 320 };

  async function capture(session, view, extra = {}) {
    const { image, width, height } = await session.driver.request({ op: 'screenshot', frame: view.frame });
    session.frame = { width, height, view };
    return { image, image_mime: 'image/jpeg', width, height, display: view.number, ...extra };
  }

  // One input action (no screenshot): the driver does it and Relay keeps its overlay in step.
  async function perform(session, args) {
    const { action } = args;
    if (!session.frame) throw new Error('Take a screenshot before sending input.');
    const request = { op: action };
    if (action === 'open_app') {
      if (typeof args.app !== 'string' || !args.app.trim() || args.app.length > 120 || /[\x00-\x1f\x7f]/.test(args.app))
        throw new Error('Enter the installed app’s name.');
      return session.driver.request({ op: action, app: args.app.trim() });
    }
    const { view, width, height } = session.frame;
    const bounds = view.frame;
    request.frame = bounds;
    let point;
    if (pointerActions.has(action)) {
      if (!Number.isInteger(args.x) || !Number.isInteger(args.y) || args.x < 0 || args.y < 0 || args.x >= width || args.y >= height)
        throw new Error('Use coordinates within the latest screenshot.');
      request.x = Math.min(bounds[2] - 1, Math.round(args.x * bounds[2] / width));
      request.y = Math.min(bounds[3] - 1, Math.round(args.y * bounds[3] / height));
      if (action === 'click') {
        request.button = ['left', 'right', 'middle'].includes(args.button) ? args.button : 'left';
        request.double = args.double === true;
      } else if (action === 'scroll') {
        if (!Number.isInteger(args.amount) || !args.amount || Math.abs(args.amount) > 30)
          throw new Error('Choose between 1 and 30 wheel steps in either direction.');
        request.amount = args.amount;
      }
      const moved = glideTo(session, view, bounds[0] + request.x, bounds[1] + request.y);
      point = moved.to;
      request.glide = moved.glide;
      movePointer(view, moved.from, moved.to, moved.glide);
    } else if (action === 'key') {
      if (!validKey(args.key)) throw new Error('Choose a supported key or shortcut such as enter, ctrl+a, ctrl+shift+n, alt+f4, win+e or shift+delete. Win+R, Win+X, Win+L and Ctrl+Shift+Esc are not allowed.');
      request.key = args.key;
    } else {
      if (typeof args.text !== 'string' || !args.text.length || args.text.length > 1200 || /[\x00-\x1f\x7f]/.test(args.text))
        throw new Error('Type 1–1200 characters of text without control characters.');
      request.text = args.text;
    }
    session.controller.signal.throwIfAborted();
    const result = await session.driver.request(request);
    if (action === 'click' && !session.controller.signal.aborted) {
      await view.window.webContents.executeJavaScript(`(() => {
        const pulse = document.getElementById('pulse');
        pulse.style.transform = 'translate(${point.x}px,${point.y}px)';
        pulse.animate([{ opacity: 1, scale: .4 }, { opacity: 0, scale: 1.5 }], { duration: 300 });
      })()`).catch(() => {});
    }
    return result;
  }

  async function run(args, { signal, label, approve, actor }) {
    signal.throwIfAborted();
    if (ended.has(signal)) throw new Error('Computer access has ended for this reply.');
    const batch = Array.isArray(args.actions) ? args.actions : null;
    const action = batch ? 'batch' : args.action;
    if (batch) {
      if (!batch.length || batch.length > 8 || batch.some((item) => !item || typeof item !== 'object' || !inputActions.includes(item.action)))
        throw new Error('A batch is 1–8 input actions (open_app, move, click, scroll, type, key); use a separate call for screenshots.');
    } else if (!['screenshot', ...inputActions].includes(action)) throw new Error('Unsupported computer action.');
    if (active && active.signal !== signal) throw new Error('Another reply is using the computer.');
    if (!active && action !== 'screenshot') throw new Error('Start with a screenshot.');
    if (!active) {
      const session = { signal, overlays: new Map(), controller: new AbortController(), actor };
      session.abort = () => stop(session);
      active = session;
      signal.addEventListener('abort', session.abort, { once: true });
    }
    const session = active;
    if (session.busy) throw new Error('Wait for the previous computer action before proceeding.');
    session.busy = true;
    try {
      if (!session.driver) {
        const allowed = await approve({
          title: process.platform === 'win32' ? 'Share your Windows desktop' : 'Share your desktop', subject: label,
          description: 'Allow this model to view all monitors and control the desktop for this reply? Press Ctrl+Alt+Shift+F8 to stop at any time.',
        });
        session.controller.signal.throwIfAborted();
        if (!allowed) { stop(session); return { denied: true }; }
        session.shortcut = globalShortcut.register(shortcut, () => stop(session));
        if (!session.shortcut) throw new Error('Ctrl+Alt+Shift+F8 is already assigned to another app.');
        session.driver = createDriver();
        await session.driver.request({ op: 'ready' });
        session.controller.signal.throwIfAborted();
        await showOverlays(session, label);
        session.ready = true;
      }
      if (action === 'screenshot') {
        const views = [...session.overlays.values()];
        const view = args.display === undefined
          ? session.frame?.view ?? session.overlays.get(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id)
          : views.find(({ number }) => number === args.display);
        if (!view) throw new Error('Choose a monitor from 1 to ' + views.length + '.');
        return capture(session, view, {
          displays: views.map(({ number, frame }) => ({ number, width: frame[2], height: frame[3] })),
          note: 'Use pixel coordinates from this image. To view another monitor, specify its number in a screenshot action.' });
      }
      // Every input action comes back with the screen as it looks afterwards: no second call is needed to see the result.
      const steps = batch ?? [args];
      let last;
      for (const [index, step] of steps.entries()) {
        last = await perform(session, step);
        const wait = settle[step.action] ?? 250;
        if (index < steps.length - 1) await delay(Math.min(wait, 200), undefined, { signal: session.controller.signal });
      }
      const lastAction = steps.at(-1).action;
      await delay(settle[lastAction] ?? 250, undefined, { signal: session.controller.signal });
      session.controller.signal.throwIfAborted();
      const view = session.frame.view;
      return capture(session, view, { ...(last && typeof last === 'object' ? last : { ok: true }),
        note: 'This is the screen after the action' + (steps.length > 1 ? 's' : '') + '. Do not take another screenshot unless the screen looks unfinished (still loading) - then wait with a screenshot call.' });
    } catch (error) {
      if (!session.ready) stop(session);
      throw error;
    } finally { session.busy = false; }
  }
  return { run, end: (signal) => { if (active?.signal === signal) stop(active); } };
}

module.exports = { attachComputer, validKey };
