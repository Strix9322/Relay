// The two questions a normal browser asks and Electron leaves to the app: a certificate it cannot verify (routers and
// other devices at home sign their own) and a page that wants a user name and password.
const { BrowserWindow, dialog } = require('electron');
const { isPrivateUrl } = require('./browser-address.cjs');

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function createPrompts(parent) {
  const trusted = new Set(); // "host fingerprint" the user chose to continue with, until Relay closes
  const asking = new Map();

  // Only addresses of this computer and the local network can be continued to; a public site with a bad certificate stays shut.
  function certificate(event, url, error, certificate, callback) {
    if (!isPrivateUrl(url)) return;
    event.preventDefault();
    const host = new URL(url).host;
    const key = host + ' ' + certificate.fingerprint;
    if (trusted.has(key)) return callback(true);
    // A page loads many files at once: one question answers them all.
    if (!asking.has(key)) {
      asking.set(key, dialog.showMessageBox(parent, {
        type: 'warning', title: 'Connection is not private', message: `${host} uses a certificate that cannot be verified.`,
        detail: `${error}\n\nThis is normal for routers and other devices in your own network. Continue only if you know this device.`,
        buttons: ['Go back', 'Continue'], defaultId: 0, cancelId: 0, noLink: true,
      }).then(({ response }) => {
        if (response === 1) trusted.add(key);
        return response === 1;
      }, () => false).finally(() => asking.delete(key)));
    }
    void asking.get(key).then(callback);
  }

  function login(event, details, authInfo, callback) {
    event.preventDefault();
    const host = authInfo.host + (authInfo.port && ![80, 443].includes(authInfo.port) ? ':' + authInfo.port : '');
    const window = new BrowserWindow({ parent, modal: true, width: 400, height: 280, resizable: false, minimizable: false, maximizable: false,
      show: false, title: 'Sign in', backgroundColor: '#1b1b1b', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    window.removeMenu();
    let answered = false;
    const answer = (...values) => {
      if (answered) return;
      answered = true;
      callback(...values);
      if (!window.isDestroyed()) window.destroy();
    };
    window.on('closed', () => answer());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Sign in</title><style>body{margin:0;padding:20px;background:#1b1b1b;color:#eee;font:13px system-ui}p{margin:0 0 14px;color:#aaa;overflow-wrap:anywhere}
input{box-sizing:border-box;width:100%;margin-bottom:10px;padding:8px 10px;border:1px solid #444;border-radius:8px;background:#000;color:#eee;font:inherit}
div{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}button{padding:7px 16px;border:1px solid #444;border-radius:8px;background:#2a2a2a;color:#eee;font:inherit;cursor:pointer}
button[type=submit]{background:#eee;color:#111}</style>
<p>${escape(host)} asks for a user name and password.${details.url?.startsWith('http:') ? ' The connection is not encrypted.' : ''}</p>
<form><input name="user" placeholder="User name" autofocus autocomplete="off"><input name="password" type="password" placeholder="Password">
<div><button type="button" id="cancel">Cancel</button><button type="submit">Sign in</button></div></form>`;
    window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page)).then(async () => {
      window.show();
      const entered = await window.webContents.executeJavaScript(`new Promise((done) => {
        const form = document.querySelector('form');
        form.addEventListener('submit', (event) => { event.preventDefault(); done([form.user.value, form.password.value]); });
        document.getElementById('cancel').addEventListener('click', () => done(null));
        addEventListener('keydown', (event) => { if (event.key === 'Escape') done(null); });
      })`);
      if (entered) answer(String(entered[0]), String(entered[1]));
      else answer();
    }).catch(() => answer());
  }

  return { watch(page) { page.on('certificate-error', certificate); page.on('login', login); } };
}

module.exports = { createPrompts };
