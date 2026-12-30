// The GitHub token the user gave Relay for git and gh. It is kept encrypted with the system keychain and reaches only the
// environment of the commands Relay starts: never a message, a tool result, the chat history or a log.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

let token = '';
let revision = 0;
const electron = () => require('electron');
const file = () => path.join(electron().app.getPath('userData'), 'github-token.bin');

async function load() {
  try {
    token = (await electron().safeStorage.decryptStringAsync(await fs.readFile(file()))).result ?? '';
  } catch { token = ''; }
  revision += 1;
}

async function set(value) {
  const next = String(value ?? '').trim();
  if (!next) {
    await fs.rm(file(), { force: true });
  } else {
    if (!/^[A-Za-z0-9_]{20,255}$/.test(next)) throw new Error('That does not look like a GitHub token. Paste the whole value.');
    const { safeStorage } = electron();
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable.');
    const temporary = file() + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temporary, await safeStorage.encryptStringAsync(next), { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, file());
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
  token = next;
  revision += 1;
}

// Added to a command's environment: gh reads GH_TOKEN, and git asks the helper below for github.com only. The empty
// first helper puts aside other stored logins for that host, so the token the user chose is the one used.
function env(base = process.env) {
  if (!token) return {};
  const at = Number(base.GIT_CONFIG_COUNT) || 0;
  const key = 'credential.https://github.com.helper';
  return {
    GH_TOKEN: token,
    GIT_CONFIG_COUNT: String(at + 2),
    [`GIT_CONFIG_KEY_${at}`]: key,
    [`GIT_CONFIG_VALUE_${at}`]: '',
    [`GIT_CONFIG_KEY_${at + 1}`]: key,
    [`GIT_CONFIG_VALUE_${at + 1}`]: '!f() { test "$1" = get && echo username=x-access-token && echo "password=$GH_TOKEN"; }; f',
  };
}

// Command output is read by the model: a command that prints its environment must not carry the token along.
const redact = (text) => token ? String(text).split(token).join('[GitHub token]') : String(text);

module.exports = { load, set, env, redact, configured: () => Boolean(token), revision: () => revision };
