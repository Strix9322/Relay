const { BrowserWindow, globalShortcut, screen } = require('electron');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const { actorLogo } = require('./actor-logo.cjs');

// A model id as people say it: claude-sonnet-5-5 -> Sonnet 5.5, gpt-5.5 -> GPT-5.5, gemini-3-pro -> Gemini 3 Pro.
function prettyModel(id) {
  const raw = String(id ?? '').split('/').pop().split('[')[0].replace(/^(?:claude|deepseek)-/i, '').replace(/-\d{4}$/, '').trim();
  if (!raw) return 'Relay';
  if (/^gpt-/i.test(raw)) return 'GPT-' + raw.slice(4).split('-').map((word, index) => (index ? word[0].toUpperCase() + word.slice(1) : word)).join(' ');
  return raw.replace(/(\d)-(?=\d)/g, '$1.').split(/[-_\s]+/).filter(Boolean)
    .map((word) => (/^(ai|gpt|glm|qwq)$/i.test(word) ? word.toUpperCase() : /^v\d/i.test(word) ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1))).join(' ');
}

const shortcut = 'CommandOrControl+Alt+Shift+F8';
const pointerActions = new Set(['move', 'click', 'drag', 'scroll']);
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
    // Stop any pending native click/drag during the Windows cursor glide.
    if (process.platform === 'win32') {
      const needsRestore = driver.hidden || driver.everHidden || driver.dragging;
      driver.hidden = false;
      driver.dragging = false;
      if (!pending && needsRestore) {
        // Driver is idle: send release so the already-compiled C# RestoreCursor() runs in <1ms before terminating.
        try { child.stdin.write(JSON.stringify({ op: 'release' }) + '\n'); child.stdin.end(); } catch { /* gone */ }
        setTimeout(() => { try { child.kill(); } catch {} }, 150).unref();
      } else {
        child.kill();
        if (needsRestore) restoreWindowsCursor();
      }
      return;
    }
    // The X11 driver restores the cursor position on release or when its input closes.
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
  async function request(message, timeoutMs = 8000) {
    if (closed || pending) throw new Error('The computer driver is unavailable or busy.');
    const timer = setTimeout(() => close(new Error('The system did not respond to the computer action.')), timeoutMs);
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
  const driver = { request, close, hidden: false, everHidden: false, dragging: false };
  return driver;
}

// Brings the system pointers back (and releases any held mouse button) from a fresh process when the driver was stopped mid-action.
// Uses -EncodedCommand (UTF-16LE base64) so Windows/PowerShell never strips quotes from DllImport("user32.dll").
function restoreWindowsCursorScript() {
  return [
    "Add-Type -TypeDefinition @'",
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class RelayCursorRestore {',
    '  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);',
    '  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);',
    '  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);',
    '  public static void Run() {',
    '    if ((GetAsyncKeyState(0x01) & 0x8000) != 0) mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);',
    '    if ((GetAsyncKeyState(0x02) & 0x8000) != 0) mouse_event(0x0010, 0, 0, 0, UIntPtr.Zero);',
    '    if ((GetAsyncKeyState(0x04) & 0x8000) != 0) mouse_event(0x0040, 0, 0, 0, UIntPtr.Zero);',
    '    SystemParametersInfo(0x0057, 0, IntPtr.Zero, 0);',
    '  }',
    '}',
    "'@",
    '[RelayCursorRestore]::Run()',
  ].join('\n');
}

function restoreWindowsCursor() {
  try {
    const encoded = Buffer.from(restoreWindowsCursorScript(), 'utf16le').toString('base64');
    spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, stdio: 'ignore', detached: true }).unref();
  } catch { /* nothing more can be done */ }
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
    if (session.escape) globalShortcut.unregister('Escape');
    clearTimeout(session.cursorTimer);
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

  // The model's logo, on the chip that travels with the AI's pointer and in the sharing status (drawn without an <img>, which the overlay's policy would not allow).
  function chipScript(logo) {
    return `(() => { for (const chip of document.querySelectorAll('#ai .chip, #status .chip')) {
      const mark = chip.querySelector('.mark');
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
    } })()`;
  }

  // The AI's pointer (arrow, glow and logo) glides from where it was to where the AI acts, over the system pointer that the driver
  // moves the same way, and fades out when the AI is idle.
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
      window.hideAi = setTimeout(() => { ai.style.opacity = '0'; }, glide + 450);
    })()`).catch(() => {});
  }

  // For drag strokes: glide to the start point, then glide smoothly through every waypoint.
  function movePointerPath(view, from, points, glide, dragMs) {
    if (view.window.isDestroyed() || !points.length) return;
    void view.window.webContents.executeJavaScript(`(() => {
      const ai = document.getElementById('ai');
      const place = (p) => 'translate(' + p.x + 'px,' + p.y + 'px)';
      const from = ${JSON.stringify(from)}, pts = ${JSON.stringify(points)}, glide = ${Number(glide)}, dragMs = ${Number(dragMs)};
      ai.getAnimations().forEach((animation) => animation.cancel());
      ai.style.opacity = '1';
      const end = pts[pts.length - 1];
      const frames = [];
      const total = Math.max(1, glide + dragMs);
      if (glide > 0) {
        frames.push({ transform: place(from), offset: 0, easing: 'cubic-bezier(.645,.045,.355,1)' });
        frames.push({ transform: place(pts[0]), offset: glide / total });
      } else {
        frames.push({ transform: place(pts[0]), offset: 0 });
      }
      if (pts.length > 1) {
        let len = 0;
        const dists = [0];
        for (let i = 1; i < pts.length; i++) {
          len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
          dists.push(len);
        }
        const startOffset = glide / total;
        const span = dragMs / total;
        for (let i = 1; i < pts.length; i++) {
          const frac = len > 0 ? dists[i] / len : i / (pts.length - 1);
          frames.push({ transform: place(pts[i]), offset: Math.min(1, startOffset + span * frac) });
        }
      }
      if (frames.length >= 2) ai.animate(frames, { duration: total, easing: 'linear' });
      ai.style.transform = place(end);
      clearTimeout(window.hideAi);
      window.hideAi = setTimeout(() => { ai.style.opacity = '0'; }, total + 450);
    })()`).catch(() => {});
  }

  async function showOverlays(session, label) {
    const displays = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay().id;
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
      session.overlays.set(id, { window, bounds, number: index + 1, primary: id === primaryId, frame, overlayHandle });
      window.setIgnoreMouseEvents(true);
      window.setAlwaysOnTop(true, 'screen-saver');
      window.setContentProtection(true);
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await window.loadFile(path.join(__dirname, 'computer-overlay.html'));
      session.controller.signal.throwIfAborted();
      await window.webContents.executeJavaScript(`document.getElementById('label').textContent = ${JSON.stringify(prettyModel(label) + ' is using the computer')}`);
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
  }

  const inputActions = ['open_app', 'move', 'click', 'drag', 'scroll', 'type', 'key'];
  // Short settle times keep Computer Use snappy while still letting the UI repaint before the screenshot.
  const settle = { open_app: 800, move: 20, click: 80, drag: 60, scroll: 80, type: 60, key: 80 };

  async function capture(session, view, extra = {}) {
    const { image, width, height, cursor } = await session.driver.request({ op: 'screenshot', frame: view.frame });
    const entry = { width, height, view };
    session.frames.set(view.number, entry);
    session.frame = entry;
    return { image, image_mime: 'image/jpeg', width, height, display: view.number, ...(cursor && { cursor }), ...extra };
  }

  // One input action. The driver moves the system cursor and Relay highlights completed clicks.
  async function perform(session, args) {
    const { action } = args;
    if (!session.frame) throw new Error('Take a screenshot before sending input.');
    const request = { op: action };
    if (action === 'open_app') {
      if (typeof args.app !== 'string' || !args.app.trim() || args.app.length > 120 || /[\x00-\x1f\x7f]/.test(args.app))
        throw new Error('Enter the installed app’s name.');
      return session.driver.request({ op: action, app: args.app.trim() });
    }
    let frameEntry = session.frame;
    if (pointerActions.has(action) && args.display !== undefined) {
      const requested = session.frames.get(args.display);
      if (!requested) throw new Error('Take a screenshot of monitor ' + args.display + ' before acting on it.');
      frameEntry = requested;
      session.frame = frameEntry;
    }
    const { view, width, height } = frameEntry;
    const bounds = view.frame;
    request.frame = bounds;
    const toPhysical = (sx, sy) => {
      if (!Number.isInteger(sx) || !Number.isInteger(sy) || sx < 0 || sy < 0 || sx >= width || sy >= height)
        throw new Error('Use coordinates within the latest screenshot.');
      return {
        x: Math.min(bounds[2] - 1, Math.round(sx * bounds[2] / width)),
        y: Math.min(bounds[3] - 1, Math.round(sy * bounds[3] / height)),
      };
    };
    let point;
    if (action === 'drag') {
      if (args.button !== undefined && !['left', 'right', 'middle'].includes(args.button))
        throw new Error('Choose left, right, or middle for the mouse button.');
      request.button = args.button ?? 'left';
      const sx = args.x ?? args.from_x ?? args.start_x ?? args.x1;
      const sy = args.y ?? args.from_y ?? args.start_y ?? args.y1;
      const ex = args.to_x ?? args.end_x ?? args.x2;
      const ey = args.to_y ?? args.end_y ?? args.y2;
      const rawPoints = [];
      if (Array.isArray(args.path) && args.path.length) {
        if (args.path.length > 64) throw new Error('A drag path can have at most 64 waypoints.');
        if (sx !== undefined || sy !== undefined) rawPoints.push({ x: sx, y: sy });
        for (const pt of args.path) {
          if (Array.isArray(pt) && pt.length >= 2) rawPoints.push({ x: pt[0], y: pt[1] });
          else if (pt && typeof pt === 'object') rawPoints.push({ x: pt.x, y: pt.y });
          else throw new Error('Each drag waypoint needs integer x and y.');
        }
        if (rawPoints.length < 2) throw new Error('Drag requires at least a start point and a destination point.');
      } else {
        rawPoints.push({ x: sx, y: sy }, { x: ex, y: ey });
      }
      const physPoints = rawPoints.map((pt) => toPhysical(pt.x, pt.y));
      request.x = physPoints[0].x;
      request.y = physPoints[0].y;
      request.path = physPoints.slice(1).flatMap((pt) => [pt.x, pt.y]);
      const dipPoints = physPoints.map((pt) => {
        const dip = screen.screenToDipPoint({ x: bounds[0] + pt.x, y: bounds[1] + pt.y });
        return { x: dip.x - view.bounds.x, y: dip.y - view.bounds.y, absX: dip.x, absY: dip.y };
      });
      point = { x: dipPoints[0].x, y: dipPoints[0].y };
      const cursor = screen.getCursorScreenPoint();
      const distance = Math.hypot(dipPoints[0].absX - cursor.x, dipPoints[0].absY - cursor.y);
      request.glide = distance < 2 ? 0 : Math.round(Math.max(40, Math.min(140, distance * 0.18)));
      let dragDist = 0;
      for (let i = 1; i < dipPoints.length; i++) {
        dragDist += Math.hypot(dipPoints[i].x - dipPoints[i - 1].x, dipPoints[i].y - dipPoints[i - 1].y);
      }
      // Slow enough for drawing apps to record the whole stroke (a fast flick is smoothed away or dropped).
      request.dragMs = Math.round(Math.max(250, Math.min(2500, dragDist * 1.2)));
      const inside = cursor.x >= view.bounds.x && cursor.y >= view.bounds.y && cursor.x < view.bounds.x + view.bounds.width && cursor.y < view.bounds.y + view.bounds.height;
      movePointerPath(view, inside ? { x: cursor.x - view.bounds.x, y: cursor.y - view.bounds.y } : point, dipPoints.map(({ x, y }) => ({ x, y })), inside ? request.glide : 0, request.dragMs);
    } else if (pointerActions.has(action)) {
      const phys = toPhysical(args.x, args.y);
      request.x = phys.x;
      request.y = phys.y;
      if (action === 'click') {
        if (args.button !== undefined && !['left', 'right', 'middle'].includes(args.button))
          throw new Error('Choose left, right, or middle for the mouse button.');
        request.button = args.button ?? 'left';
        request.double = args.double === true;
      } else if (action === 'scroll') {
        if (!Number.isInteger(args.amount) || !args.amount || Math.abs(args.amount) > 30)
          throw new Error('Choose between 1 and 30 wheel steps in either direction.');
        request.amount = args.amount;
      }
      const target = screen.screenToDipPoint({ x: bounds[0] + request.x, y: bounds[1] + request.y });
      point = { x: target.x - view.bounds.x, y: target.y - view.bounds.y };
      const cursor = screen.getCursorScreenPoint();
      const distance = Math.hypot(target.x - cursor.x, target.y - cursor.y);
      request.glide = distance < 2 ? 0 : Math.round(Math.max(40, Math.min(140, distance * 0.18)));
      // It starts from where the system pointer is now (on this monitor), so the two travel together.
      const inside = cursor.x >= view.bounds.x && cursor.y >= view.bounds.y && cursor.x < view.bounds.x + view.bounds.width && cursor.y < view.bounds.y + view.bounds.height;
      movePointer(view, inside ? { x: cursor.x - view.bounds.x, y: cursor.y - view.bounds.y } : point, point, inside ? request.glide : 0);
    } else if (action === 'key') {
      if (!validKey(args.key)) throw new Error('Choose a supported key or shortcut such as enter, ctrl+a, ctrl+shift+n, alt+f4, win+e or shift+delete. Win+R, Win+X, Win+L and Ctrl+Shift+Esc are not allowed.');
      request.key = args.key;
    } else {
      if (typeof args.text !== 'string' || !args.text.length || args.text.length > 1200 || /[\x00-\x1f\x7f]/.test(args.text))
        throw new Error('Type 1–1200 characters of text without control characters.');
      request.text = args.text;
    }
    session.controller.signal.throwIfAborted();
    if (process.platform === 'win32' && pointerActions.has(action) && !session.driver.hidden) {
      session.driver.hidden = true;
      session.driver.everHidden = true;
      await session.driver.request({ op: 'hide_cursor' });
    }
    const timeoutMs = Math.max(8000, (request.glide ?? 0) + (request.dragMs ?? 0) + 6000);
    if (action === 'drag') session.driver.dragging = true;
    let result;
    try {
      result = await session.driver.request(request, timeoutMs);
    } finally {
      if (action === 'drag') session.driver.dragging = false;
    }
    if (process.platform === 'win32' && session.driver.hidden) showCursorLater(session, (request.glide ?? 0) + (request.dragMs ?? 0) + 450);
    if (action === 'click' && !session.controller.signal.aborted) {
      await view.window.webContents.executeJavaScript(`(() => {
        const pulse = document.getElementById('pulse');
        pulse.style.transform = 'translate(${point.x}px,${point.y}px)';
        pulse.animate([{ opacity: 1, scale: .4 }, { opacity: 0, scale: 1.5 }], { duration: 300 });
      })()`).catch(() => {});
    }
    return result;
  }

  // The user's pointer comes back once the AI has been still for a moment (the AI pointer fades out at the same time).
  function showCursorLater(session, wait) {
    clearTimeout(session.cursorTimer);
    session.cursorTimer = setTimeout(() => {
      if (active !== session || !session.driver?.hidden) return;
      if (session.busy) return showCursorLater(session, 500);
      void session.driver.request({ op: 'release' }).then(() => { session.driver.hidden = false; }, () => {});
    }, wait);
  }

  async function run(args, { signal, label, approve, actor }) {
    signal.throwIfAborted();
    if (ended.has(signal)) throw new Error('Computer access has ended for this reply.');
    const batch = Array.isArray(args.actions) ? args.actions : null;
    const action = batch ? 'batch' : args.action;
    if (batch) {
      if (!batch.length || batch.length > 16 || batch.some((item) => !item || typeof item !== 'object' || !inputActions.includes(item.action)))
        throw new Error('A batch is 1–16 input actions (open_app, move, click, drag, scroll, type, key); use a separate call for screenshots.');
    } else if (!['screenshot', ...inputActions].includes(action)) throw new Error('Unsupported computer action.');
    // Access belongs to one reply. One left over from an earlier reply is withdrawn, so this reply has to ask again.
    if (active && active.signal !== signal) stop(active);
    if (!active && action !== 'screenshot') throw new Error('Start with a screenshot.');
    if (!active) {
      const session = { signal, overlays: new Map(), frames: new Map(), controller: new AbortController(), actor };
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
          title: process.platform === 'win32' ? 'Share your Windows desktop' : 'Share your desktop', subject: prettyModel(label), actor,
          description: 'Allow this model to view all monitors and control the desktop for this reply? Press Esc to stop at any time.',
        });
        session.controller.signal.throwIfAborted();
        if (!allowed) { stop(session); return { denied: true }; }
        session.shortcut = globalShortcut.register(shortcut, () => stop(session));
        if (!session.shortcut) throw new Error('Ctrl+Alt+Shift+F8 is already assigned to another app.');
        // Esc, pressed by the user on the keyboard, takes the computer back at once (the AI's own keys are posted to windows, not typed).
        session.escape = globalShortcut.register('Escape', () => stop(session));
        session.driver = createDriver();
        await session.driver.request({ op: 'ready' });
        session.controller.signal.throwIfAborted();
        await showOverlays(session, label);
        session.ready = true;
      }
      if (action === 'screenshot') {
        const views = [...session.overlays.values()];
        if (args.all_displays === true && views.length > 1) {
          const preferred = session.frame?.view ?? session.overlays.get(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id) ?? views[0];
          const shots = [];
          for (const view of views) {
            session.controller.signal.throwIfAborted();
            const { image, width, height, cursor } = await session.driver.request({ op: 'screenshot', frame: view.frame });
            session.frames.set(view.number, { width, height, view });
            shots.push({ display: view.number, width, height, primary: view.primary, ...(cursor && { cursor }), image, image_mime: 'image/jpeg' });
          }
          const primaryShot = shots.find((shot) => shot.display === preferred.number) ?? shots[0];
          session.frame = session.frames.get(primaryShot.display);
          return {
            image: primaryShot.image,
            image_mime: 'image/jpeg',
            width: primaryShot.width,
            height: primaryShot.height,
            display: primaryShot.display,
            ...(primaryShot.cursor && { cursor: primaryShot.cursor }),
            screenshots: shots,
            displays: shots.map(({ display, width, height, primary }) => ({ number: display, width, height, primary })),
            note: `All ${shots.length} monitors captured. Use pixel coords from each image with display=1..${shots.length}.`,
          };
        }
        const view = args.display === undefined
          ? session.frame?.view ?? session.overlays.get(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id)
          : views.find(({ number }) => number === args.display);
        if (!view) throw new Error('Choose a monitor from 1 to ' + views.length + '.');
        return capture(session, view, {
          displays: views.map(({ number, primary }) => ({ number, primary })),
          note: views.length > 1
            ? `Monitor ${view.number}/${views.length}. Use pixel coords (0..width-1, 0..height-1) of this image; red crosshair = cursor. Pass display or all_displays:true for other monitors.`
            : 'Use pixel coords (0..width-1, 0..height-1) of this image; red crosshair = cursor.' });
      }
      // Every input action comes back with the screen as it looks afterwards: no second call is needed to see the result.
      const steps = batch ?? [args];
      let last;
      for (const [index, step] of steps.entries()) {
        last = await perform(session, step);
        const wait = settle[step.action] ?? 120;
        if (index < steps.length - 1) await delay(Math.min(wait, 90), undefined, { signal: session.controller.signal });
      }
      const lastAction = steps.at(-1).action;
      await delay(settle[lastAction] ?? 80, undefined, { signal: session.controller.signal });
      session.controller.signal.throwIfAborted();
      const view = session.frame.view;
      return capture(session, view, { ...(last && typeof last === 'object' ? last : { ok: true }), note: 'Screen updated. Continue with the next action or reply if done.' });
    } catch (error) {
      if (!session.ready) stop(session);
      throw error;
    } finally { session.busy = false; }
  }
  return { run, end: (signal) => { if (active?.signal === signal) stop(active); } };
}

module.exports = { attachComputer, validKey, prettyModel, restoreWindowsCursorScript };
