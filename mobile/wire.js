// Each peer supplies fresh randomness. Separate nonce sequences per direction
// reject reordered/replayed frames and keep concurrent connections independent.
const nacl = require('tweetnacl');
const base64 = require('base64-js');

function wire(secret, localRandom, server) {
  const key = base64.toByteArray(secret);
  if (key.length !== 32 || localRandom.length !== 16) throw Error('Invalid key or nonce');
  let prefix, sent = 0, received = 0;
  function nonce(outgoing, count) {
    if (!prefix || count > 0xffffffff) throw Error('Invalid sequence');
    const n = new Uint8Array(24);
    n.set(prefix);
    n[16] = Number(outgoing === server);
    new DataView(n.buffer).setUint32(20, count);
    return n;
  }
  return {
    hello: base64.fromByteArray(localRandom),
    accept(hello) {
      const remote = base64.toByteArray(hello);
      if (prefix || remote.length !== 16) throw Error('Invalid handshake');
      const both = server ? [...localRandom, ...remote] : [...remote, ...localRandom];
      prefix = nacl.hash(new Uint8Array(both)).slice(0, 16);
    },
    seal(text) {
      return base64.fromByteArray(nacl.secretbox(new TextEncoder().encode(text), nonce(true, sent++), key));
    },
    open(frame) {
      const data = nacl.secretbox.open(base64.toByteArray(frame), nonce(false, received++), key);
      if (!data) throw Error('Invalid frame');
      return new TextDecoder().decode(data);
    },
  };
}

function privateIp(ip) {
  // 100.64.0.0/10 is the range Tailscale gives its devices.
  return typeof ip === 'string' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
    && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip.split('.').every(n => Number(n) <= 255 && String(Number(n)) === n);
}
module.exports = { wire, privateIp };
