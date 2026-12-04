// The live screen of a VirtualBox machine with mouse and keyboard. VBoxManage can neither stream the screen nor move the
// mouse, so on Windows a small helper talks to VirtualBox's COM interface: it holds a shared session on the machine, hands
// out JPEG frames and injects absolute mouse events and keyboard scancodes (vm-display.cs, built once with the C# compiler
// that comes with Windows; a PowerShell script is the fallback). Elsewhere callers fall back to VBoxManage screenshots.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const script = String.raw`param([string]$Name)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Drawing
function Send($value) { [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }
try {
  $vbox = New-Object -ComObject VirtualBox.VirtualBox
  $machine = $vbox.FindMachine($Name)
  $session = New-Object -ComObject VirtualBox.Session
  $machine.LockMachine($session, 1)
  $console = $session.Console
  $mouse = $console.Mouse
  $keyboard = $console.Keyboard
  $display = $console.Display
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $quality = New-Object System.Drawing.Imaging.EncoderParameters 1
  $quality.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 72L
  Send @{ ready = $true; absolute = [bool]$mouse.AbsoluteSupported }
} catch {
  Send @{ ready = $false; error = $_.Exception.Message }
  exit 1
}
$bitmap = $null
$stream = New-Object System.IO.MemoryStream
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $message = $null
  try {
    $message = $line | ConvertFrom-Json
    if ($message.op -eq 'quit') { break }
    if ($message.op -eq 'frame') {
      $width = [int]$message.w
      $height = [int]$message.h
      $raw = $display.TakeScreenShotToArray(0, $width, $height, 0x41524742)
      if ($null -eq $bitmap -or $bitmap.Width -ne $width -or $bitmap.Height -ne $height) {
        if ($null -ne $bitmap) { $bitmap.Dispose() }
        $bitmap = New-Object System.Drawing.Bitmap $width, $height, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      }
      $area = New-Object System.Drawing.Rectangle 0, 0, $width, $height
      $locked = $bitmap.LockBits($area, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      [System.Runtime.InteropServices.Marshal]::Copy([byte[]]$raw, 0, $locked.Scan0, [Math]::Min($raw.Length, $locked.Stride * $height))
      $bitmap.UnlockBits($locked)
      $stream.SetLength(0)
      $bitmap.Save($stream, $codec, $quality)
      Send @{ id = $message.id; ok = $true; w = $width; h = $height; data = [Convert]::ToBase64String($stream.GetBuffer(), 0, [int]$stream.Length) }
    } elseif ($message.op -eq 'mouse') {
      $mouse.PutMouseEventAbsolute([int]$message.x, [int]$message.y, [int]$message.dz, 0, [int]$message.buttons)
      if ($null -ne $message.id) { Send @{ id = $message.id; ok = $true } }
    } elseif ($message.op -eq 'keys') {
      foreach ($code in $message.codes) { $keyboard.PutScancode([int]$code) }
      if ($null -ne $message.id) { Send @{ id = $message.id; ok = $true } }
    }
  } catch {
    if ($null -ne $message -and $null -ne $message.id) { Send @{ id = $message.id; error = $_.Exception.Message } }
  }
}
try { $session.UnlockMachine() } catch { }
`;

// Browser key names (KeyboardEvent.code) to PC set-1 scancodes. [make] or [0xe0, make] for the grey keys.
const letters = { KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19,
  KeyA: 0x1e, KeyS: 0x1f, KeyD: 0x20, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26, KeyZ: 0x2c, KeyX: 0x2d, KeyC: 0x2e, KeyV: 0x2f, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32 };
const scancodes = {
  ...Object.fromEntries(Object.entries(letters).map(([name, code]) => [name, [code]])),
  Digit1: [0x02], Digit2: [0x03], Digit3: [0x04], Digit4: [0x05], Digit5: [0x06], Digit6: [0x07], Digit7: [0x08], Digit8: [0x09], Digit9: [0x0a], Digit0: [0x0b],
  Minus: [0x0c], Equal: [0x0d], Backspace: [0x0e], Tab: [0x0f], BracketLeft: [0x1a], BracketRight: [0x1b], Enter: [0x1c], ControlLeft: [0x1d],
  Semicolon: [0x27], Quote: [0x28], Backquote: [0x29], ShiftLeft: [0x2a], Backslash: [0x2b], Comma: [0x33], Period: [0x34], Slash: [0x35], ShiftRight: [0x36],
  NumpadMultiply: [0x37], AltLeft: [0x38], Space: [0x39], CapsLock: [0x3a], Escape: [0x01],
  F1: [0x3b], F2: [0x3c], F3: [0x3d], F4: [0x3e], F5: [0x3f], F6: [0x40], F7: [0x41], F8: [0x42], F9: [0x43], F10: [0x44], F11: [0x57], F12: [0x58],
  NumLock: [0x45], ScrollLock: [0x46], Numpad7: [0x47], Numpad8: [0x48], Numpad9: [0x49], NumpadSubtract: [0x4a], Numpad4: [0x4b], Numpad5: [0x4c], Numpad6: [0x4d],
  NumpadAdd: [0x4e], Numpad1: [0x4f], Numpad2: [0x50], Numpad3: [0x51], Numpad0: [0x52], NumpadDecimal: [0x53], IntlBackslash: [0x56],
  NumpadEnter: [0xe0, 0x1c], ControlRight: [0xe0, 0x1d], NumpadDivide: [0xe0, 0x35], AltRight: [0xe0, 0x38], Home: [0xe0, 0x47], ArrowUp: [0xe0, 0x48], PageUp: [0xe0, 0x49],
  ArrowLeft: [0xe0, 0x4b], ArrowRight: [0xe0, 0x4d], End: [0xe0, 0x4f], ArrowDown: [0xe0, 0x50], PageDown: [0xe0, 0x51], Insert: [0xe0, 0x52], Delete: [0xe0, 0x53],
  MetaLeft: [0xe0, 0x5b], MetaRight: [0xe0, 0x5c], ContextMenu: [0xe0, 0x5d],
};
// Make and break codes for one key press (down) or release (up).
function codesFor(code, down) {
  const parts = scancodes[code];
  if (!parts) return [];
  const prefix = parts.length > 1 ? [parts[0]] : [];
  const make = parts.at(-1);
  return [...prefix, down ? make : make | 0x80];
}

// Printable ASCII on a US keyboard: the key and whether Shift is held.
const shifted = { '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', $: 'Digit4', '%': 'Digit5', '^': 'Digit6', '&': 'Digit7', '*': 'Digit8', '(': 'Digit9', ')': 'Digit0',
  _: 'Minus', '+': 'Equal', '{': 'BracketLeft', '}': 'BracketRight', ':': 'Semicolon', '"': 'Quote', '~': 'Backquote', '|': 'Backslash', '<': 'Comma', '>': 'Period', '?': 'Slash' };
const plain = { '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', ';': 'Semicolon', "'": 'Quote', '`': 'Backquote', '\\': 'Backslash', ',': 'Comma', '.': 'Period', '/': 'Slash', ' ': 'Space', '\n': 'Enter', '\t': 'Tab' };
function keyForCharacter(character) {
  if (/[a-z]/.test(character)) return { code: 'Key' + character.toUpperCase(), shift: false };
  if (/[A-Z]/.test(character)) return { code: 'Key' + character, shift: true };
  if (/[0-9]/.test(character)) return { code: 'Digit' + character, shift: false };
  if (shifted[character]) return { code: shifted[character], shift: true };
  if (plain[character]) return { code: plain[character], shift: false };
  return null;
}
// Scancodes that type the text (Shift around capitals and symbols); characters a US keyboard has no key for are counted.
function scancodesForText(text) {
  const out = [];
  // The same codes as small steps (Shift down, the key, Shift up): the guest's keyboard buffer is tiny, so they are sent
  // one step at a time with a short pause, or it drops codes and keys get stuck or go missing.
  const steps = [];
  let skipped = 0;
  for (const character of String(text).replace(/\r\n?/g, '\n')) {
    const key = keyForCharacter(character);
    if (!key) { skipped++; continue; }
    const press = [...codesFor(key.code, true), ...codesFor(key.code, false)];
    if (key.shift) {
      const down = codesFor('ShiftLeft', true);
      const up = codesFor('ShiftLeft', false);
      out.push(...down, ...press, ...up);
      steps.push(down, press, up);
    } else {
      out.push(...press);
      steps.push(press);
    }
  }
  return { codes: out, steps, skipped };
}
// "ctrl+alt+t", "enter", "shift+tab", "f5": the keys go down in order and come up in reverse.
const keyAliases = { ctrl: 'ControlLeft', control: 'ControlLeft', alt: 'AltLeft', shift: 'ShiftLeft', meta: 'MetaLeft', super: 'MetaLeft', win: 'MetaLeft', windows: 'MetaLeft',
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'Space', backspace: 'Backspace', delete: 'Delete', del: 'Delete', insert: 'Insert',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', menu: 'ContextMenu' };
function scancodesForCombo(combo) {
  const names = String(combo).toLowerCase().split('+').map((part) => part.trim()).filter(Boolean);
  if (!names.length || names.length > 5) throw new Error('Give a key or a combination such as ctrl+alt+t.');
  const keys = names.map((name) => {
    if (keyAliases[name]) return keyAliases[name];
    if (/^f([1-9]|1[0-2])$/.test(name)) return name.toUpperCase();
    const key = name.length === 1 ? keyForCharacter(name) : null;
    if (!key) throw new Error(`Unknown key “${name}”.`);
    return key.code;
  });
  return [...keys.flatMap((key) => codesFor(key, true)), ...[...keys].reverse().flatMap((key) => codesFor(key, false))];
}

// ----- The helper programs -----
// Both kinds give the same object: frame(w, h) -> { bytes (JPEG), w, h, unchanged }, mouse(), keys(), close().
// The fast one is a small program built (once) with the C# compiler that ships with Windows; PowerShell is the fallback.
function windowsCompiler() {
  const framework = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const compiler = path.join(framework, 'csc.exe');
  return fs.existsSync(compiler) ? { compiler, framework } : null;
}
function buildNativeHelper(directory) {
  return new Promise((resolve) => {
    const tools = windowsCompiler();
    const sourceFile = path.join(__dirname, 'vm-display.cs');
    if (!tools || !fs.existsSync(sourceFile)) { resolve(null); return; }
    let source;
    try { source = fs.readFileSync(sourceFile); } catch { resolve(null); return; }
    const exe = path.join(directory, 'vm-display-' + crypto.createHash('sha1').update(source).digest('hex').slice(0, 10) + '.exe');
    if (fs.existsSync(exe)) { resolve(exe); return; }
    const temporary = exe + '.' + process.pid + '.tmp';
    const wpf = path.join(tools.framework, 'WPF');
    const child = spawn(tools.compiler, ['/nologo', '/optimize+', '/target:exe', '/out:' + temporary, '/r:Microsoft.CSharp.dll', '/r:System.Core.dll',
      '/r:' + path.join(wpf, 'PresentationCore.dll'), '/r:' + path.join(wpf, 'WindowsBase.dll'), '/r:System.Xaml.dll', sourceFile], { windowsHide: true });
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      if (code !== 0 || !fs.existsSync(temporary)) { resolve(null); return; }
      try { fs.renameSync(temporary, exe); resolve(exe); } catch { resolve(fs.existsSync(exe) ? exe : null); }
    });
  });
}

function startNative(exe, machine) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [machine], { windowsHide: true });
    const pending = new Map();
    let counter = 0;
    let received = Buffer.alloc(0);
    let settled = false;
    let alive = true;
    const fail = (message) => { for (const entry of pending.values()) entry.reject(new Error(message)); pending.clear(); };
    const display = {
      absolute: false,
      kind: 'native',
      get alive() { return alive; },
      frame(w, h, force = false) {
        if (!alive) return Promise.reject(new Error('The screen connection is closed.'));
        const id = ++counter;
        return new Promise((done, failed) => {
          pending.set(id, { resolve: done, reject: failed });
          child.stdin.write('F ' + id + ' ' + w + ' ' + h + (force ? ' 1' : '') + '\n');
        });
      },
      mouse(x, y, dz, buttons) { if (alive) child.stdin.write('M ' + x + ' ' + y + ' ' + dz + ' ' + buttons + '\n'); },
      keys(codes) { if (alive && codes.length) child.stdin.write('K ' + codes.join(' ') + '\n'); },
      close() { if (!alive) return; try { child.stdin.write('Q\n'); child.stdin.end(); } catch { /* gone already */ } setTimeout(() => child.kill(), 1500).unref(); },
    };
    child.stdout.on('data', (chunk) => {
      received = received.length ? Buffer.concat([received, chunk]) : chunk;
      while (received.length >= 17) {
        const length = received.readInt32LE(13);
        if (received.length < 17 + length) break;
        const type = String.fromCharCode(received[0]);
        const id = received.readInt32LE(1);
        const w = received.readInt32LE(5);
        const h = received.readInt32LE(9);
        const body = Buffer.from(received.subarray(17, 17 + length));
        received = received.subarray(17 + length);
        if (type === 'R') { settled = true; display.absolute = body.toString() === '1'; resolve(display); continue; }
        if (type === 'X') { settled = true; reject(new Error(body.toString() || 'Could not connect to the machine.')); continue; }
        const entry = pending.get(id);
        if (!entry) continue;
        pending.delete(id);
        if (type === 'F') entry.resolve({ bytes: body, w, h, mime: 'image/jpeg' });
        else if (type === 'U') entry.resolve({ unchanged: true, w, h });
        else entry.reject(new Error(body.toString() || 'The frame could not be taken.'));
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', (error) => { alive = false; if (!settled) reject(error); fail(error.message); });
    child.on('close', () => { alive = false; if (!settled) reject(new Error('The screen helper stopped.')); fail('The screen connection closed.'); });
  });
}

// The PowerShell version: the same, but slower (JSON lines, base64 frames, GDI+ encoding).
function startPowerShell(machine, directory) {
  return new Promise((resolve, reject) => {
    const file = path.join(directory, 'vm-display.ps1');
    try { if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== script) fs.writeFileSync(file, script); } catch (error) { reject(error); return; }
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, '-Name', machine], { windowsHide: true });
    const pending = new Map();
    let counter = 0;
    let buffer = '';
    let settled = false;
    let alive = true;
    let previous = '';
    const fail = (message) => { for (const entry of pending.values()) entry.reject(new Error(message)); pending.clear(); };
    const send = (message) => { if (alive) child.stdin.write(JSON.stringify(message) + '\n'); };
    const display = {
      absolute: false,
      kind: 'powershell',
      get alive() { return alive; },
      frame(w, h, force = false) {
        if (!alive) return Promise.reject(new Error('The screen connection is closed.'));
        const id = ++counter;
        return new Promise((done, failed) => {
          pending.set(id, { resolve: (message) => {
            const unchanged = !force && message.data === previous;
            previous = message.data;
            done(unchanged ? { unchanged: true, w: message.w, h: message.h } : { bytes: Buffer.from(message.data, 'base64'), w: message.w, h: message.h, mime: 'image/jpeg' });
          }, reject: failed });
          send({ op: 'frame', w, h, id });
        });
      },
      mouse(x, y, dz, buttons) { send({ op: 'mouse', x, y, dz, buttons }); },
      keys(codes) { if (codes.length) send({ op: 'keys', codes }); },
      close() { if (!alive) return; try { child.stdin.write(JSON.stringify({ op: 'quit' }) + '\n'); child.stdin.end(); } catch { /* gone already */ } setTimeout(() => child.kill(), 1500).unref(); },
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if ('ready' in message) {
          settled = true;
          if (message.ready) { display.absolute = Boolean(message.absolute); resolve(display); } else reject(new Error(message.error ?? 'Could not connect to the machine.'));
        } else if (pending.has(message.id)) {
          const entry = pending.get(message.id);
          pending.delete(message.id);
          if (message.error) entry.reject(new Error(message.error)); else entry.resolve(message);
        }
      }
    });
    let errors = '';
    child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
    child.on('error', (error) => { alive = false; if (!settled) reject(error); fail(error.message); });
    child.on('close', () => { alive = false; if (!settled) reject(new Error(errors.trim() || 'The screen helper stopped.')); fail('The screen connection closed.'); });
  });
}

let nativeBuild = null;
// Starts the helper for one machine. Rejects when COM is not available (not Windows, or VirtualBox is not installed).
async function startDisplay(machine, directory) {
  if (process.platform !== 'win32') throw new Error('The live screen needs Windows.');
  nativeBuild ??= buildNativeHelper(directory);
  const exe = await nativeBuild;
  if (exe) {
    try { return await startNative(exe, machine); } catch (error) {
      // A machine that cannot be reached is no reason to fall back; a helper that cannot run is.
      if (!/helper stopped|ENOENT|EACCES|spawn/i.test(error.message)) throw error;
    }
  }
  return startPowerShell(machine, directory);
}

module.exports = { startDisplay, codesFor, scancodesForText, scancodesForCombo, keyForCharacter };
