// Which addresses the browser panel opens, and which of them are the user's own: this computer and the local network.
// The user browses all of them like in any browser. The AI's browser tools stay out of the local network.
const { isIP } = require('node:net');
const { privateAddress } = require('./web-fetch.cjs');

const hostOf = (url) => url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

// Loopback addresses show apps running on this computer.
function isLoopbackHost(host) {
  const name = host.replace(/^\[|\]$/g, '');
  return name === 'localhost' || name.endsWith('.localhost') || name === '::1' || (isIP(name) === 4 && name.split('.')[0] === '127');
}

// Any plain web address. Credentials in the address are refused; a site that needs them asks for them.
function browserUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !hostOf(url)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function hostname(value) {
  try { return hostOf(new URL(value)); } catch { return ''; }
}

// This computer or something in the local network: private IP ranges, local names and names without a domain.
function isPrivateUrl(value) {
  const host = hostname(value);
  if (!host) return false;
  if (isLoopbackHost(host)) return true;
  // An IPv4 address written as IPv6 comes out of the URL parser in hexadecimal: ::ffff:c0a8:101.
  const mapped = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(host);
  if (mapped) return privateAddress([mapped[1], mapped[2]].flatMap((part) => { const n = parseInt(part, 16); return [n >> 8, n & 255]; }).join('.'));
  if (isIP(host)) return privateAddress(host);
  return !host.includes('.') || /\.(?:local|lan|home|internal|home\.arpa)$/.test(host);
}

// What the AI may not open or read: the local network. Apps on this computer stay open to it, as before.
const isNetworkUrl = (value) => isPrivateUrl(value) && !isLoopbackHost(hostname(value));

function isLocalUrl(value) {
  const host = hostname(value);
  return Boolean(host) && Boolean(browserUrl(value)) && isLoopbackHost(host);
}

module.exports = { browserUrl, isLoopbackHost, isPrivateUrl, isNetworkUrl, isLocalUrl };
