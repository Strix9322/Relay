const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');

const json = async file => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return {}; }
};
async function catalog(homes, project) {
  const items = new Map();
  function add(provider, kind, name, extra = {}) {
    const slug = name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-');
    const base = provider + ':' + kind + ':' + slug;
    const previous = items.get(base);
    if (previous && (previous.file === extra.file || previous.appId === extra.appId && !extra.file)) return;
    const key = previous ? base + '-' + createHash('sha256').update(extra.file || name).digest('hex').slice(0, 8) : base;
    items.set(key, { key, provider, kind, name, ...extra });
  }
  async function scan(dir, provider, plugin = '', depth = 0) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some(e => e.name === 'SKILL.md' && e.isFile())) {
      add(provider, 'skill', [plugin, path.basename(dir)].filter(Boolean).join('/'), { file: path.join(dir, 'SKILL.md') });
      return;
    }
    if (entries.some(e => ['.claude-plugin', '.codex-plugin'].includes(e.name))) {
      const manifest = await json(path.join(dir, provider === 'codex' ? '.codex-plugin/plugin.json' : '.claude-plugin/plugin.json'));
      plugin = manifest.name || path.basename(path.dirname(dir));
      for (const [name, app] of Object.entries((await json(path.join(dir, '.app.json'))).apps || {}))
        add(provider, 'connector', name, { appId: app.id });
      for (const name of Object.keys((await json(path.join(dir, '.mcp.json'))).mcpServers || manifest.mcpServers || {}))
        if (!/^\d+$/.test(name)) add(provider, 'connector', name);
      return scan(path.join(dir, 'skills'), provider, plugin, depth + 1);
    }
    if (depth > 12) return;
    const folders = entries.filter(e => e.isDirectory() && (!e.name.startsWith('.') || e.name === '.system') && !['node_modules', 'assets'].includes(e.name));
    folders.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
    for (const folder of folders) await scan(path.join(dir, folder.name), provider, plugin, depth + 1);
  }
  for (const [provider, home] of Object.entries(homes)) {
    await scan(path.join(home, 'skills'), provider);
    await scan(path.join(home, 'plugins/cache'), provider);
    if (provider === 'claude') await scan(path.join(home, 'plugins/synced'), provider);
    if (project) await scan(path.join(project, provider === 'xai' ? '.grok' : '.' + provider, 'skills'), provider);
  }
  for (const dir of [os.homedir(), project].filter(Boolean)) await scan(path.join(dir, '.agents/skills'), 'codex');
  const claude = await json(path.join(os.homedir(), '.claude.json'));
  for (const config of [claude, claude.projects?.[project], project && await json(path.join(project, '.mcp.json'))])
    for (const name of Object.keys(config?.mcpServers || {})) add('claude', 'connector', name);
  for (const dir of [homes.codex, project && path.join(project, '.codex')].filter(Boolean)) {
    const config = await fs.readFile(path.join(dir,'config.toml'), 'utf8').catch(() => '');
    for (const match of config.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([\w-]+))\]\s*(?:#.*)?$/gm))
      add('codex', 'connector', match[1] || match[2] || match[3]);
  }
  // The connectors already connected in Claude Code (claude.ai account) and ChatGPT (apps of Codex).
  try {
    for (const connector of require('./connectors.cjs').listConnectors())
      if (connector.status === 'connected' && connector.source !== 'mcp') add(connector.provider, 'connector', connector.title, connector.appId ? { appId: connector.appId } : {});
  } catch { /* the plain list is enough */ }
  return [...items.values()].sort((a,b) => a.key.localeCompare(b.key));
}
module.exports = { catalog };
