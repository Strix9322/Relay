// How a connector is recognized across apps: by its name without spaces and case, and by the site it belongs to.
const net = require('node:net');

// "Unity-MCP" and "unity mcp server" are Unity.
const iconKey = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/(?<=.)mcp(?:server)?$/, '');

// "https://mcp.miro.com/x" -> "miro.com", "https://mcp.allegro.com.pl" -> "allegro.com.pl"; null for an address without a public name.
function siteOf(address) {
  let host;
  try { const url = new URL(address); if (!/^https?:$/.test(url.protocol)) return null; host = url.hostname.toLowerCase(); } catch { return null; }
  const labels = host.split('.');
  if (labels.length < 2 || net.isIP(host.replace(/^\[|\]$/g, '')) || /\.(?:local|localhost|internal|lan|home)$/.test(host)) return null;
  const country = labels.length > 2 && labels.at(-1).length === 2 && /^(?:com?|net|org|gov|edu|ac)$/.test(labels.at(-2));
  return labels.slice(country ? -3 : -2).join('.');
}

module.exports = { iconKey, siteOf };
