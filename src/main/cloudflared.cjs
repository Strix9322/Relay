// Finds the cloudflared program that carries the phone's connection over the internet. A copy the user installed is used as it is;
// without one, the official build is downloaded once from Cloudflare's own releases into Relay's data folder.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const assets = { 'win32-x64': 'cloudflared-windows-amd64.exe', 'linux-x64': 'cloudflared-linux-amd64', 'linux-arm64': 'cloudflared-linux-arm64' };
const asset = assets[`${process.platform}-${process.arch}`];
const suffix = process.platform === 'win32' ? '.exe' : '';
const magic = process.platform === 'win32' ? Buffer.from('MZ') : Buffer.from([0x7f, 0x45, 0x4c, 0x46]);

function onPath() {
  try {
    const result = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const file = result.status === 0 ? String(result.stdout).split(/\r?\n/)[0].trim() : '';
    return file && fs.existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

let downloading = null;
function download(target) {
  downloading ??= (async () => {
    if (!asset) throw new Error('cloudflared is not available for this system. Install it and try again.');
    const response = await fetch(`https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`, { redirect: 'follow', signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error(`Could not download cloudflared (HTTP ${response.status}).`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 5_000_000 || !bytes.subarray(0, magic.length).equals(magic)) throw new Error('The downloaded cloudflared file is not a program.');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const partial = `${target}.${process.pid}.part`;
    fs.writeFileSync(partial, bytes, { mode: 0o755 });
    fs.renameSync(partial, target);
    return target;
  })().finally(() => { downloading = null; });
  return downloading;
}

// directory: where Relay keeps the downloaded copy (its data folder).
async function findCloudflared(directory) {
  const own = path.join(directory, `cloudflared${suffix}`);
  for (const candidate of [path.join(os.homedir(), '.local', 'bin', `cloudflared${suffix}`), onPath(), own]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return download(own);
}

module.exports = { findCloudflared };
