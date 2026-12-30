const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createConnectorIcons, pageIcons, imageType, siteOf } = require('../src/main/connector-icons.cjs');

const png = (mark) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(mark.padEnd(16))]);
const url = (mark) => 'data:image/png;base64,' + png(mark).toString('base64');
const plugin = (name, title, site, logo, more = {}) => ({ name, canonical_app_id: more.id ?? null, release: { display_name: title, app_ids: [], interface: { website_url: site, logo_url: 'https://files.test/' + logo, logo_url_dark: more.dark ? 'https://files.test/' + more.dark : null } } });

function setup(t, { plugins = [], sites = {}, pages = {}, appId } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-icons-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const catalog = path.join(root, 'cache');
  fs.mkdirSync(path.join(catalog, 'remote_plugin_catalog'), { recursive: true });
  fs.writeFileSync(path.join(catalog, 'remote_plugin_catalog', 'a.json'), JSON.stringify({ plugins }));
  const calls = { get: [], sites: 0 };
  const options = { directory: path.join(root, 'icons'), catalog, appId, sites: async () => { calls.sites++; return new Map(Object.entries(sites)); },
    get: async (address) => {
      calls.get.push(address);
      if (address.startsWith('https://files.test/')) return { bytes: png(address.slice(19)), url: address };
      if (!pages[address]) throw new Error('HTTP 404');
      return { bytes: pages[address], url: address };
    } };
  return { calls, options, icons: createConnectorIcons(options) };
}

test('A connector takes its icon from the Codex catalog, and it is downloaded once', async (t) => {
  const { icons, calls, options } = setup(t, { plugins: [plugin('elevenlabs', 'ElevenLabs', 'https://elevenlabs.io', 'light', { dark: 'dark' }), plugin('app-1', 'ElevenLabs', 'https://copy.test', 'copy')] });
  assert.deepStrictEqual(await icons.icon('Eleven Labs'), { light: url('light'), dark: url('dark') });
  assert.strictEqual(calls.sites, 0, 'the slow list of connectors is not needed');
  await createConnectorIcons(options).icon('ElevenLabs');
  assert.strictEqual(calls.get.length, 2, 'the next start reads it from disk');
});

test('The ChatGPT app is matched by its id before its name', async (t) => {
  const { icons } = setup(t, { appId: () => 'asdk_1', plugins: [plugin('app-2', 'Miro', 'https://other.test', 'other'), plugin('app-1', 'Miro board', 'https://miro.com', 'real', { id: 'asdk_1' })] });
  assert.deepStrictEqual(await icons.icon('Miro'), { light: url('real') });
});

test('Of apps that share a name, the one from the connector\'s own site is used; otherwise the site gives the icon', async (t) => {
  const plugins = [plugin('app-1', 'Miro', 'https://copy.test', 'copy'), plugin('app-2', 'Miro', 'https://miro.com', 'real'), plugin('app-4', 'Boards', 'https://copy.test', 'copy'), plugin('app-5', 'Boards', 'https://maker.test', 'boards'), plugin('unity', 'Unity', 'https://unity.com', 'unity'), plugin('app-3', 'Icons8', 'https://copy.test', 'copy')];
  const { icons } = setup(t, { plugins, sites: { boards: 'maker.test', icons8: 'icons8.com' }, pages: {
    'https://icons8.com/': Buffer.from('<link rel="icon" sizes="32x32" href="/small.png"><link rel="apple-touch-icon" href="/big.png">'), 'https://icons8.com/big.png': png('site') } });
  assert.deepStrictEqual(await Promise.all(['Miro', 'Boards', 'Unity-MCP', 'Icons8', 'Unknown'].map(icons.icon)), [{ light: url('real') }, { light: url('boards') }, { light: url('unity') }, { light: url('site') }, null]);
});

test('Only real pictures are accepted, and only public sites are asked', () => {
  assert.strictEqual(imageType(Buffer.from('<html><body>Not found</body></html>')), null);
  assert.strictEqual(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'image/svg+xml');
  assert.deepStrictEqual(['https://mcp.miro.com/x', 'https://mcp.allegro.com.pl', 'http://127.0.0.1:3000', 'http://localhost:1', 'http://nas.local/mcp', 'cmd.exe'].map(siteOf), ['miro.com', 'allegro.com.pl', null, null, null, null]);
  assert.deepStrictEqual(pageIcons('<link rel="icon" href="http://a.test/x.png">', 'https://a.test/'), ['https://a.test/favicon.ico']);
});
