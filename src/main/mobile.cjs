const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { wire, privateIp } = require('../../mobile/wire.js');
const { findCloudflared } = require('./cloudflared.cjs');

const TUNNEL_STATE = path.join(os.tmpdir(), 'relay-cloudflare-tunnel.json');
const TUNNEL_LOG = path.join(os.tmpdir(), 'relay-cloudflare-tunnel.log');

// Why the phone link went away is written here (the temp folder), so a dropped connection can be explained afterwards.
function mobileLog(text) {
  try { fs.appendFileSync(path.join(os.tmpdir(), 'relay-mobile.log'), new Date().toISOString() + ' ' + text + String.fromCharCode(10)); } catch { /* no log */ }
}

// ---- The user's own Cloudflare tunnel (a named tunnel): the same address every time. The token is kept encrypted with the system's key store.
const STABLE_PORT = 47616;
const STABLE_HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
function stableFile() {
  let data;
  try { data = require('electron').app.getPath('userData'); } catch { data = os.tmpdir(); }
  return path.join(data, 'mobile-stable-tunnel.json');
}
function readStable() {
  try {
    const { safeStorage } = require('electron');
    const raw = JSON.parse(fs.readFileSync(stableFile(), 'utf8'));
    if (typeof raw?.host !== 'string' || !STABLE_HOST.test(raw.host) || typeof raw?.token !== 'string') return null;
    if (!safeStorage.isEncryptionAvailable()) return null;
    const token = safeStorage.decryptString(Buffer.from(raw.token, 'base64'));
    return /^[A-Za-z0-9_=-]{40,4000}$/.test(token) ? { host: raw.host.toLowerCase(), token } : null;
  } catch {
    return null;
  }
}
function writeStable({ host, token }) {
  const { safeStorage } = require('electron');
  const cleanHost = String(host ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const cleanToken = String(token ?? '').trim();
  if (!STABLE_HOST.test(cleanHost)) throw new Error('Enter the tunnel address, for example relay.example.com.');
  if (!/^[A-Za-z0-9_=-]{40,4000}$/.test(cleanToken)) throw new Error('That does not look like a Cloudflare tunnel token.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('The system key store is not available to keep the token safely.');
  fs.writeFileSync(stableFile(), JSON.stringify({ host: cleanHost, token: safeStorage.encryptString(cleanToken).toString('base64') }), { mode: 0o600 });
  return cleanHost;
}
function clearStable() {
  try { fs.unlinkSync(stableFile()); } catch { /* none saved */ }
}

// Runs the user's named tunnel with its token (given through the environment, never on the command line).
function spawnStableTunnel(bin, token, onUp, onFail) {
  const child = spawn(bin, ['tunnel', '--no-autoupdate', 'run'], {
    env: { ...process.env, TUNNEL_TOKEN: token },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let up = false;
  let tail = '';
  child.stderr.on('data', (chunk) => {
    tail = (tail + chunk).slice(-4000);
    if (!up && /Registered tunnel connection/i.test(tail)) { up = true; onUp(); }
  });
  child.once('error', () => onFail('cloudflared could not be started.'));
  child.once('exit', () => { if (!up) onFail(/unauthorized|invalid|token/i.test(tail) ? 'Cloudflare rejected the tunnel token.' : 'The Cloudflare tunnel did not start.'); });
  const stop = () => { try { child.kill(); } catch { /* gone */ } };
  process.once('exit', stop);
  return stop;
}

function readSavedTunnel() {
  try {
    const raw = JSON.parse(fs.readFileSync(TUNNEL_STATE, 'utf8'));
    // A session of the user's own tunnel: its address is the saved one and nothing is left running to check.
    if (raw?.stable === true && typeof raw?.host === 'string' && STABLE_HOST.test(raw.host) && Number.isInteger(raw?.port)) return raw;
    // A session on the local network or Tailscale: nothing runs besides this app, the phone reconnects to the same address and port.
    if ((raw?.mode === 'tailscale' || raw?.mode === 'lan') && typeof raw?.key === 'string' && Number.isInteger(raw?.lanPort) && raw.lanPort > 0) return raw;
    if (
      Number.isInteger(raw?.pid) &&
      raw.pid > 0 &&
      Number.isInteger(raw?.port) &&
      raw.port > 0 &&
      raw.port <= 65535 &&
      typeof raw?.host === 'string' &&
      /^[a-z0-9-]+\.trycloudflare\.com$/i.test(raw.host)
    ) {
      process.kill(raw.pid, 0);
      return raw;
    }
  } catch {
    /* not running or no saved tunnel */
  }
  return null;
}

function saveTunnel(info) {
  try {
    fs.writeFileSync(TUNNEL_STATE, JSON.stringify(info), { mode: 0o600 });
  } catch {
    /* ignore */
  }
}

// While a phone is linked the computer is kept from sleeping (the screen may still turn off): a sleeping computer drops the phone and the tunnel.
let wakeId = null;
// Turns a recording from the phone's microphone into text (Groq Whisper with the computer's key); set by ai.cjs.
let dictation = null;
const dictated = [];
function setMobileDictation(fn) { dictation = fn; }
function keepAwake(on) {
  try {
    const { powerSaveBlocker } = require('electron');
    if (on && wakeId === null) wakeId = powerSaveBlocker.start('prevent-app-suspension');
    else if (!on && wakeId !== null) { powerSaveBlocker.stop(wakeId); wakeId = null; }
  } catch { /* not in the app (tests) */ }
}

// Finds (or downloads, the first time) cloudflared, then starts the tunnel with it. Returns a function that cancels the wait.
function spawnDetachedTunnel(port, onHost, onFail) {
  let cancelled = false;
  let cancelLaunch = () => {};
  let data;
  try { data = require('electron').app.getPath('userData'); } catch { data = os.tmpdir(); }
  findCloudflared(path.join(data, 'tools')).then(
    (bin) => { if (!cancelled) cancelLaunch = launchTunnel(bin, port, onHost, onFail); },
    () => { if (!cancelled) onFail(); },
  );
  return () => { cancelled = true; cancelLaunch(); };
}

function launchTunnel(bin, port, onHost, onFail) {
  let logFd;
  try {
    logFd = fs.openSync(TUNNEL_LOG, 'w', 0o600);
  } catch {
    onFail();
    return () => {};
  }
  let child;
  try {
    child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + port], {
      detached: true,
      stdio: ['ignore', 'ignore', logFd],
      windowsHide: true,
    });
  } catch {
    try { fs.closeSync(logFd); } catch {}
    onFail();
    return () => {};
  }
  try { fs.closeSync(logFd); } catch {}
  child.unref();

  let done = false;
  const finish = (host) => {
    if (done) return;
    done = true;
    clearInterval(poll);
    clearTimeout(giveUp);
    if (host) {
      saveTunnel({ pid: child.pid, host, port });
      onHost(host);
    } else {
      onFail();
    }
  };
  child.once('error', () => finish(null));
  child.once('exit', () => finish(null));
  const poll = setInterval(() => {
    try {
      const log = fs.readFileSync(TUNNEL_LOG, 'utf8').slice(-8192);
      const host = log.match(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/i)?.[1];
      if (host) finish(host);
    } catch {
      /* waiting for cloudflared output */
    }
  }, 150);
  const giveUp = setTimeout(() => finish(null), 20000);
  return () => {
    done = true;
    clearInterval(poll);
    clearTimeout(giveUp);
  };
}
// The address the phone is told to use on the local network. Virtual adapters (VirtualBox host-only 192.168.56.x, VMware, Hyper-V,
// Docker, VPNs) also have private addresses that a phone on the Wi-Fi cannot reach, so they are left out and the real network comes first.
// The address of this computer in the user's Tailscale network (it never changes, and works away from home).
function tailscaleAddress() {
  return Object.entries(require('node:os').networkInterfaces())
    .filter(([name]) => /tailscale/i.test(name))
    .flatMap(([, addresses]) => addresses || [])
    .find((a) => !a.internal && a.family === 'IPv4' && privateIp(a.address))?.address;
}
function localAddress() {
  const virtualName = /^(docker|br-|virbr|veth|tun|tap|wg)|vethernet|vmware|virtualbox|vbox|hyper-v|wsl|tailscale|zerotier|npcap|loopback|vpn/i;
  const virtualRange = /^(192\.168\.(56|99)\.|169\.254\.)/;
  const rank = (name, ip) => (/wi-?fi|wlan|wireless/i.test(name) ? 0 : 1) * 10 + (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  return Object.entries(require('node:os').networkInterfaces())
    .filter(([name]) => !virtualName.test(name))
    .flatMap(([name, addresses]) => (addresses || []).map((a) => ({ ...a, name })))
    .filter((a) => !a.internal && a.family === 'IPv4' && privateIp(a.address) && !virtualRange.test(a.address))
    .sort((x, y) => rank(x.name, x.address) - rank(y.name, y.address))[0]?.address;
}
const secret = () => randomBytes(32).toString('hex');

// Only a one-time credential goes in the QR. Reconnect with the in-memory session key.
function mobileServer(onRequest, onPair, onLeave, address, onStatus = () => {}, listenPort = 0, restored = null) {
  const { WebSocketServer } = require('ws');
  const server = new WebSocketServer({ host: '127.0.0.1', port: listenPort, path: '/mobile', maxPayload: 32768 });
  let ticket = restored?.key ? null : secret(),
    key = restored?.key || secret(),
    phone,
    last,
    lastLive;
  // Legacy clients send only text. Pin them to the first delivered session,
  // even across reconnects. Never infer a new destination from the active tab.
  let initialTarget,
    device = restored?.device || 'Phone',
    since = restored?.since || Date.now(),
    sent = 0,
    received = 0,
    messages = 0;
  function report() {
    onStatus({ device, since, sent, received, messages, connected: !!phone, local: phone?.local });
  }
  if (restored?.key) server.once('listening', report);
  const expires = Date.now() + 120000;
  const lan = address && new WebSocketServer({ host: address, port: restored?.lanPort || 0, path: '/mobile', maxPayload: 65536 });
  const shared = restored?.shared || randomBytes(32).toString('base64');
  let lanUp = false;
  lan?.on('listening', () => { lanUp = true; });
  lan?.on('error', () => {}); // The tunnel remains available if the interface disappears.
  server.on('connection', (socket) => connect(socket, false));
  lan?.on('connection', (socket) => connect(socket, true));
  function connect(socket, local) {
    socket.on('error', () => socket.terminate());
    if (server.clients.size + (lan?.clients.size || 0) > 12) return socket.terminate();
    const box = local ? wire(shared, randomBytes(16), true) : null;
    let handshake = Boolean(box);
    if (box) socket.send(box.hello);
    socket.local = local;
    socket.writeFrame = (data) => {
      const frame = box ? box.seal(data) : data;
      sent += Buffer.byteLength(frame);
      socket.send(frame);
    };
    const timeout = setTimeout(() => socket.terminate(), 5000);
    socket.on('close', () => {
      clearTimeout(timeout);
      if (phone === socket) {
        phone = null;
        report();
      }
    });
    const next = new Map();
    const upload = require('./mobile-upload.cjs')();
    socket.on('message', (raw) => {
      let msg;
      try {
        if (handshake) {
          handshake = false;
          return box.accept(raw.toString());
        }
        msg = JSON.parse(box ? box.open(raw.toString()) : raw.toString());
      } catch {
        return socket.terminate();
      }
      if (socket !== phone) {
        const first = ticket && msg?.ticket === ticket && Date.now() < expires;
        if (!first && (ticket || msg?.key !== key)) return socket.close(4003);
        clearTimeout(timeout);
        phone?.terminate();
        phone = socket;
        ticket = null;
        last = lastLive = null;
        socket.writeFrame(JSON.stringify({ key, name: os.hostname() }));
        if (first) {
          device =
            typeof msg.device === 'string'
              ? msg.device
                  .replace(/[\x00-\x1f\x7f]/g, '')
                  .trim()
                  .slice(0, 60) || device
              : device;
          since = Date.now();
          onPair(local, { key, device, since, lanPort: lan?.address()?.port || 0, shared });
        }
        report();
        onRequest({ type: 'read' });
        return;
      }
      received += raw.length;
      const type = msg?.type;
      if (type === 'leave') return onLeave?.();
      const invalid = (error = 'Ta wersja Relay Mobile nie obsługuje tej operacji.') =>
        socket.writeFrame(JSON.stringify({ error }));
      if(type==='chunk'||type==='upload'){
        if(type==='upload' && Date.now()<next.get(type)) return invalid('Poczekaj chwilę.');
        if(type==='upload') next.set(type,Date.now()+250);
        try {
          const ack=upload.receive(msg);
          if(ack) socket.writeFrame(JSON.stringify(ack));
        } catch(e){ invalid(e.message); }
        return;
      }
      if (type === 'dictate') {
        if (Date.now() < (next.get(type) || 0)) return invalid('Poczekaj chwilę.');
        next.set(type, Date.now() + 1000);
        let files;
        try { files = upload.take(msg); } catch (e) { return invalid(e.message); }
        const audio = files[0];
        const id = msg.upload;
        const reply = (body) => { if (phone === socket && socket.readyState === 1) socket.writeFrame(JSON.stringify({ transcript: { id, ...body } })); };
        if (files.length !== 1 || !/^audio\//.test(audio.mime) || audio.bytes.length < 500) return reply({ error: 'The recording is not valid.' });
        if (!dictation) return reply({ error: 'Update Relay on the computer to dictate from the phone.' });
        const language = typeof msg.language === 'string' && /^[a-z]{2}$/.test(msg.language) ? msg.language : 'auto';
        // The harness of the chat the recording was made in (an older phone app names none).
        const named = (value) => typeof value === 'string' && value.length <= 200 ? value : '';
        dictation(audio.bytes, { mime: audio.mime, name: audio.name, language, provider: named(msg.provider), model: named(msg.model) }).then(
          (result) => {
            const text = String(result?.text ?? '');
            if (text.trim()) { dictated.push(text.trim()); if (dictated.length > 20) dictated.shift(); }
            reply({ text });
          },
          (error) => reply({ error: error?.message || 'Speech recognition failed.' }),
        );
        return;
      }
      if (!['download','thumbnail','branch','regenerate','settings','folders','option','favorite','folder','setting','openSettings','autoResume','resume','read', 'sessions', 'models', 'usage', 'new', 'select', 'delete', 'rename', 'model', 'send', 'stop', 'approve', 'answer', 'widget', 'siteIcon', 'earlier', 'agentStop', 'agentMessage'].includes(type))
        return invalid();
      if (Date.now() < next.get(type))
        return socket.writeFrame(JSON.stringify({ error: 'Spróbuj ponownie za chwilę.' }));
      next.set(type, Date.now() + (['download','thumbnail','widget','siteIcon'].includes(type)?0:type === 'models' ? 1000 : 150));
      if (['settings','folders','read', 'sessions', 'models', 'usage'].includes(type)) return onRequest({ type });
      const field = (value) => typeof value === 'string' && value.length > 0 && value.length <= 512;
      if (type === 'siteIcon') return /^[a-z0-9.-]{3,253}$/i.test(typeof msg.key === 'string' ? msg.key : '') ? onRequest({ type, key: msg.key.toLowerCase() }) : invalid();
      const legacy = type === 'send' && msg.session === undefined && msg.context === undefined;
      const target = legacy ? initialTarget : msg;
      if (!field(target?.session)) return invalid('Nie wybrano sesji. Otwórz ją ponownie na telefonie.');
      const action = { type, session: target.session };
      if(['download','thumbnail','branch','regenerate'].includes(type)){
        if(!field(msg.key))return invalid();
        action.key=msg.key;
        if(type==='regenerate')action.context=msg.context;
        if(type==='download'){
          if(!Number.isSafeInteger(msg.offset)||msg.offset<0||msg.offset>60*1024*1024)return invalid();
          action.offset=msg.offset;
        }
      } else if(['option','setting','openSettings','folder'].includes(type)){
        if(!field(msg.key)) return invalid();
        action.key=msg.key;
        if(type==='option'||type==='setting'){
          if(typeof msg.value!=='boolean' && (typeof msg.value!=='string'||msg.value.length>3000))return invalid();
          if(typeof msg.context!=='string'||msg.context.length>4096)return invalid();
          action.context=msg.context; action.value=msg.value;
        }
      } else if (type === 'select' || type === 'delete') {
        if (!field(msg.target)) return invalid();
        action.target = msg.target;
      } else if (type === 'rename') {
        if (!field(msg.target) || !field(msg.title)) return invalid();
        action.target = msg.target;
        action.title = msg.title.trim().slice(0, 120);
      } else if (type === 'model'||type==='favorite') {
        if (!field(msg.provider) || !field(msg.model)) return invalid();
        Object.assign(action, { provider: msg.provider, model: msg.model });
      } else if (type === 'send') {
        if (typeof target.context !== 'string' || !target.context || target.context.length > 4096) {
          return invalid('Brak ustawień modelu. Wybierz model ponownie na telefonie.');
        }
        if(field(msg.reply))action.reply=msg.reply;
        const spoken = typeof msg.text === 'string' ? dictated.filter((part) => msg.text.includes(part)) : [];
        if (spoken.length) action.spoken = spoken;
        if(msg.upload!==undefined){
          try { action.files=upload.take(msg); } catch(e){return invalid(e.message);}
        }
        if (typeof msg.text !== 'string' || (!msg.text.trim()&&!action.files)) return invalid('Wpisz wiadomość.');
        if (msg.text.length > 4000) return invalid('Wiadomość może mieć do 4000 znaków.');
        Object.assign(action, { text: msg.text.trim(), context: target.context });
      } else if (type === 'agentStop' || type === 'agentMessage') {
        if (!field(msg.key)) return invalid();
        action.key = msg.key;
        if (type === 'agentMessage') {
          if (typeof msg.text !== 'string' || !msg.text.trim() || msg.text.length > 4000) return invalid();
          action.text = msg.text.trim();
        }
      } else if (type === 'stop') {
        if (!field(msg.turn)) return invalid();
        action.turn = msg.turn;
      } else if (type === 'approve') {
        // The user's decision on a command or a change the AI asked permission for.
        if (!field(msg.id) || typeof msg.allowed !== 'boolean') return invalid();
        Object.assign(action, { id: msg.id, allowed: msg.allowed });
      } else if (type === 'widget') {
        // A connector window on the phone: open it, run a tool it asks for, or carry the user's yes or no to such a call.
        if (!['open', 'call', 'allow'].includes(msg.op)) return invalid();
        action.op = msg.op;
        if (msg.op === 'allow') {
          if (!field(msg.rid) || typeof msg.allowed !== 'boolean') return invalid();
          Object.assign(action, { rid: msg.rid, allowed: msg.allowed });
        } else {
          if (!field(msg.server) || !field(msg.uri)) return invalid();
          Object.assign(action, { server: msg.server, uri: msg.uri });
          if (msg.op === 'call') {
            if (!field(msg.rid) || !field(msg.name)) return invalid();
            const args = msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args) ? msg.args : {};
            if (JSON.stringify(args).length > 100000) return invalid();
            Object.assign(action, { rid: msg.rid, name: msg.name, args });
          }
        }
      } else if (type === 'answer') {
        // The user's answers to the questions the AI asked (or "skip").
        if (!field(msg.id)) return invalid();
        action.id = msg.id;
        if (msg.skipped === true) action.skipped = true;
        else {
          const entries = Object.entries(msg.answers && typeof msg.answers === 'object' && !Array.isArray(msg.answers) ? msg.answers : {});
          if (!entries.length || entries.length > 5) return invalid();
          const answers = {};
          for (const [question, value] of entries) {
            const list = Array.isArray(value) ? value : [value];
            if (!field(question) || list.length > 8 || list.some((item) => !(typeof item === 'string' && item.length > 0 && item.length <= 512))) return invalid();
            answers[question] = value;
          }
          action.answers = answers;
        }
      }
      onRequest(action);
    });
  }
  const stats = setInterval(() => {
    if (phone) report();
  }, 2000);
  return {
    server,
    ticket,
    // False when the Wi-Fi or Tailscale listener is gone (the adapter went down), so the watchdog can bring it back.
    get lanAlive() {
      return !lanUp || Boolean(lan.address());
    },
    get lan() {
      const port = lan?.address()?.port;
      return port ? { address, port, shared } : undefined;
    },
    publish(state) {
      if (state.sent) messages++;
      if (!phone || phone.readyState !== 1 || phone.bufferedAmount > 512000) return;
      if (state.session && state.context && Array.isArray(state.rows)) {
        initialTarget ??= { session: state.session, context: state.context };
      }
      // A growing response must not resend the previous forty messages.
      if (state.live) {
        const data = JSON.stringify(state);
        if (data !== lastLive) phone.writeFrame(data);
        lastLive = data;
        return;
      }
      if (!state.rows) {
        if (state.locked) last = lastLive = null;
        phone.writeFrame(JSON.stringify(state));
        return;
      }
      const signature = JSON.stringify(state.busy ? { ...state, rows: state.rows.slice(0, -1) } : state);
      if (signature !== last) {
        phone.writeFrame(state.busy ? JSON.stringify(state) : signature);
        last = signature;
        lastLive = null;
      } else phone.writeFrame('{"alive":true}');
    },
    close() {
      clearInterval(stats);
      for (const socket of server.clients) socket.terminate();
      server.close();
      if (lan) {
        for (const socket of lan.clients) socket.terminate();
        lan.close();
      }
    },
  };
}

function attachMobile(parent, pagePath) {
  const contents = parent.webContents;
  const trusted = () => !contents.isDestroyed() && contents.getURL() === pathToFileURL(pagePath).href;
  let panelState = { idle: true, keepAwake: false };
  let sessionAwake = false;
  let sessionWakeId = null;
  function setSessionAwake(on) {
    sessionAwake = Boolean(on);
    try {
      const { powerSaveBlocker } = require('electron');
      if (!powerSaveBlocker?.start || !powerSaveBlocker?.stop) return;
      if (sessionAwake && sessionWakeId === null) {
        sessionWakeId = powerSaveBlocker.start('prevent-display-sleep');
      } else if (!sessionAwake && sessionWakeId !== null) {
        const id = sessionWakeId;
        sessionWakeId = null;
        if (!powerSaveBlocker.isStarted || powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id);
      }
    } catch {
      sessionWakeId = null;
    }
  }
  const send = (state) => {
    if (state.toggle) {
      if (trusted()) contents.send('mobile:status', state);
      return;
    }
    panelState = { ...state, keepAwake: sessionAwake };
    if (trusted()) contents.send('mobile:status', panelState);
  };
  let close, link;
  contents.ipc.on('mobile:state', (event, state) => {
    if (trusted() && event.senderFrame === contents.mainFrame) link?.publish(state);
  });
  contents.on('before-input-event', (event, input) => {
    if (
      input.type !== 'keyDown' ||
      input.isAutoRepeat ||
      !input.control ||
      !input.shift ||
      input.code !== 'KeyM' ||
      !trusted()
    )
      return;
    event.preventDefault();
    send({ toggle: true });
  });
  contents.on('did-start-loading', () => close?.(false));
  contents.once('destroyed', () => close?.(false));

  function clearSavedSession() {
    const cur = readSavedTunnel();
    if (cur?.key) {
      const { key: _k, lanPort: _lp, shared: _sh, device: _d, since: _s, ...keep } = cur;
      saveTunnel(keep);
    }
  }

  function startMobile(action, restored = null) {
    if (link || !['lan', 'tunnel', 'tailscale'].includes(action)) return;
    const address = action === 'tailscale' ? tailscaleAddress() : localAddress();
    // While restoring, a missing adapter is not an error to show: the watchdog tries again every few seconds.
    if (action === 'tailscale' && !address)
      return restored ? undefined : send({ error: 'Tailscale is not running on this computer. Start it and sign in, then try again.' });
    if (action === 'lan' && !address)
      return restored ? undefined : send({ error: 'No local network. Connect to Wi-Fi or use Cloudflare.' });
    let cancelTunnelWatch,
      timer,
      fallback,
      stopped = false,
      paired = Boolean(restored?.key),
      qrVersion = 0;
    function stop(error, revoke = true) {
      if (stopped) return;
      stopped = true;
      mobileLog('stop: ' + (error || 'closed') + (revoke ? ' (session forgotten)' : ' (session kept)'));
      keepAwake(false);
      clearTimeout(fallback);
      clearTimeout(timer);
      cancelTunnelWatch?.();
      cancelTunnelWatch = null;
      if (revoke) {
        clearSavedSession();
        setSessionAwake(false);
      }
      link?.close();
      link = null;
      close = null;
      send(error ? { error } : { idle: true });
    }
    close = (revoke = true) => stop(null, revoke);
    const fail = () => stop('Connection unavailable. Check your network and cloudflared.', false);
    send({ starting: true });

    const stable = action === 'tunnel' ? readStable() : null;
    // A saved session of the own tunnel only counts while that tunnel is still set up.
    const saved = action === 'tunnel' ? (readSavedTunnel()?.stable === true && !stable ? null : readSavedTunnel()) : null;
    function startLink(preferredPort, reusedHost, restoreInfo) {
      if (stopped) return;
      keepAwake(true);
      link = mobileServer(
        (request) => {
          if (!stopped && trusted()) contents.send('mobile:request', { ...request, device: panelState.device || 'Phone' });
        },
        (_local, sessionInfo) => {
          paired = true;
          clearTimeout(fallback);
          clearTimeout(timer);
          const cur = readSavedTunnel();
          if (sessionInfo?.key && (action === 'lan' || action === 'tailscale')) {
            // Replaces an older Cloudflare session, whose process would otherwise keep running unused.
            if (cur?.pid) { try { process.kill(cur.pid); } catch { /* gone */ } }
            saveTunnel({ mode: action, port: 0, ...sessionInfo });
          } else if (cur && sessionInfo?.key) {
            saveTunnel({ ...cur, ...sessionInfo });
          }
        },
        () => stop(null, true),
        address,
        (status) => {
          if (!stopped) send(status);
        },
        preferredPort,
        restoreInfo,
      );
      link.server.once('error', (err) => {
        if (stopped) return;
        if (stable && err?.code === 'EADDRINUSE') return stop('Port ' + STABLE_PORT + ' is used by another program, so the Cloudflare tunnel cannot start.', false);
        if (preferredPort && err?.code === 'EADDRINUSE') {
          try { if (saved?.pid) process.kill(saved.pid); } catch {}
          try { fs.unlinkSync(TUNNEL_STATE); } catch {}
          link?.close();
          link = null;
          return startLink(0, null, null);
        }
        fail();
      });
      link.server.once('listening', () => {
        if (stopped) return;
        if (stable) {
          // The user's own tunnel: always the same address. It is started with its token and the code shows that address at once.
          if (!readSavedTunnel()) saveTunnel({ stable: true, host: stable.host, port: STABLE_PORT, pid: 0 });
          findCloudflared(path.join(require('electron').app.getPath('userData'), 'tools')).then(
            (bin) => {
              if (stopped) return;
              cancelTunnelWatch = spawnStableTunnel(bin, stable.token, () => {}, (why) => { if (!stopped) stop(why, false); });
            },
            () => { if (!stopped) stop('cloudflared could not be found or downloaded.', false); },
          );
          if (!restoreInfo?.key) setImmediate(() => showCode(stable.host));
          return;
        }
        if (restoreInfo?.key) return;
        if (action === 'lan' || action === 'tailscale') return setImmediate(() => showCode());
        if (reusedHost) return setImmediate(() => showCode(reusedHost));
        if (address) fallback = setTimeout(() => showCode(), 6000);
        const port = link.server.address().port;
        cancelTunnelWatch = spawnDetachedTunnel(
          port,
          (host) => {
            if (stopped) return;
            clearTimeout(fallback);
            showCode(host);
          },
          () => {
            clearTimeout(fallback);
            if (!stopped && link?.lan) showCode();
            else fail();
          },
        );
      });
    }
    function showCode(host) {
      if (stopped || paired) return;
      const lan = link.lan;
      if (!lan && !host) return fail();
      const version = ++qrVersion;
      const via = host ? (lan ? 'Wi-Fi or Cloudflare' : 'Cloudflare') : action === 'tailscale' ? 'Tailscale' : 'Wi-Fi only';
      require('qrcode')
        .toDataURL(JSON.stringify({ host, ticket: link.ticket, lan }), { width: 500 })
        .then((qr) => {
          if (!stopped && !paired && version === qrVersion) send({ qr, via });
        })
        .catch(fail);
    }
    if (!restored) {
      timer = setTimeout(() => {
        stop('QR code expired. Start pairing again.', false);
      }, 120000);
    }
    startLink(stable ? STABLE_PORT : saved?.port || 0, stable ? stable.host : saved?.host || null, restored);
  }

  contents.on('did-finish-load', () => {
    if (!trusted() || link) return;
    const saved = readSavedTunnel();
    if (saved?.key) startMobile(saved.mode || 'tunnel', saved);
  });

  // A paired phone must not depend on nothing having gone wrong: if the server it talks to is gone (closed by an error, a reload of the window),
  // or has been silent too long to start, it is brought back with the same session, port and address.
  let deadSince = 0;
  const watch = setInterval(() => {
    if (!trusted()) return;
    // A WebSocketServer has no 'listening' flag: it is up while it has an address.
    if (link && link.server.address() && link.lanAlive) { deadSince = 0; return; }
    if (link) {
      deadSince ||= Date.now();
      if (Date.now() - deadSince < 20000) return;
      mobileLog('watchdog: the server or its Wi-Fi/Tailscale listener is not listening, restarting it');
      deadSince = 0;
      close?.(false);
    }
    const saved = readSavedTunnel();
    if (!link && saved?.key) { mobileLog('watchdog: restoring the saved session'); startMobile(saved.mode || 'tunnel', saved); }
  }, 15000);
  watch.unref?.();
  contents.once('destroyed', () => {
    clearInterval(watch);
    setSessionAwake(false);
  });

  contents.ipc.handle('mobile:stable-get', (event) => {
    if (!trusted() || event.senderFrame !== contents.mainFrame) throw new Error('Invalid request.');
    const config = readStable();
    return { host: config?.host ?? '', hasToken: Boolean(config) };
  });
  contents.ipc.handle('mobile:stable-set', (event, config) => {
    if (!trusted() || event.senderFrame !== contents.mainFrame) throw new Error('Invalid request.');
    const host = writeStable(config ?? {});
    close?.(true);
    return { host, hasToken: true };
  });
  contents.ipc.handle('mobile:stable-clear', (event) => {
    if (!trusted() || event.senderFrame !== contents.mainFrame) throw new Error('Invalid request.');
    clearStable();
    close?.(true);
    return { host: '', hasToken: false };
  });

  contents.ipc.on('mobile:control', (event, action) => {
    if (!trusted() || event.senderFrame !== contents.mainFrame) return;
    if (action === 'keep-awake') {
      setSessionAwake(!sessionAwake);
      return send(panelState);
    }
    if (action === 'stop') return close?.(true);
    if (action === 'status' || link) return send(panelState);
    startMobile(action);
  });
}
module.exports = { attachMobile, mobileServer, setMobileDictation };
