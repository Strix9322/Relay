// API keys for the free web search tiers (Brave Search, Tavily), encrypted with the system keychain.
// A key can also come from the BRAVE_API_KEY / TAVILY_API_KEY environment variable.
const { app, safeStorage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const services = {
  brave: { name: 'Brave Search', env: 'BRAVE_API_KEY', signup: 'https://brave.com/search/api/', free: '2,000 queries a month' },
  tavily: { name: 'Tavily', env: 'TAVILY_API_KEY', signup: 'https://app.tavily.com/', free: '1,000 queries a month, no card' },
};
const order = ['brave', 'tavily'];
const file = (id) => path.join(app.getPath('userData'), `search-${id}-key.bin`);
const known = (id) => Object.hasOwn(services, id);

async function readKey(id) {
  if (!known(id)) return '';
  try {
    const bytes = await fs.readFile(file(id));
    const { result } = await safeStorage.decryptStringAsync(bytes);
    if (result) return result;
  } catch (error) {
    if (error.code !== 'ENOENT') return '';
  }
  return (process.env[services[id].env] ?? '').trim();
}

async function setKey(id, value) {
  if (!known(id)) throw new Error('Unknown search service.');
  const key = String(value ?? '').trim();
  if (!key) {
    await fs.rm(file(id), { force: true });
    return false;
  }
  if (key.length > 300 || !/^[\x21-\x7e]+$/.test(key)) throw new Error(`Enter a valid ${services[id].name} API key.`);
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable.');
  const temporary = file(id) + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temporary, await safeStorage.encryptStringAsync(key), { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file(id));
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return true;
}

async function status() {
  return Promise.all(order.map(async (id) => ({ id, ...services[id], configured: Boolean(await readKey(id)) })));
}

module.exports = { readKey, setKey, status, services, order };
