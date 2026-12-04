const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  loadCatalog,
  validateCatalog,
  validateConnector,
  validateRemoteUrl,
  isPinnedVersion,
  createRegistryStore,
} = require('../src/main/connectors/schema.cjs');

test('built-in catalog passes full schema validation and includes required services', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'connectors', 'catalog.json'), 'utf8'));
  const check = validateCatalog(raw);
  assert.equal(check.valid, true, check.errors.join('; '));

  const connectors = loadCatalog();
  const byId = new Map(connectors.map((c) => [c.id, c]));

  // Required popular remote connectors
  for (const id of [
    'gmail', 'google-drive', 'google-docs', 'google-sheets', 'google-slides', 'google-calendar',
    'ms365-outlook', 'ms365-onedrive', 'ms365-sharepoint', 'ms365-teams',
    'notion', 'slack', 'github', 'figma', 'canva', 'atlassian-jira', 'atlassian-confluence', 'linear', 'dropbox',
  ]) {
    assert.ok(byId.has(id), `Missing catalog connector ${id}`);
  }

  // Required reference stdio servers with pinned versions
  for (const id of ['mcp-filesystem', 'mcp-git', 'mcp-fetch', 'mcp-memory']) {
    const entry = byId.get(id);
    assert.ok(entry, `Missing reference stdio server ${id}`);
    assert.equal(entry.transport, 'stdio');
    assert.equal(isPinnedVersion(entry.packageVersion, entry.packageRegistry), true);
  }
});

test('only Gmail remote endpoint is verified; all other remote URLs are unverified', () => {
  const connectors = loadCatalog();
  const gmail = connectors.find((c) => c.id === 'gmail');
  assert.equal(gmail.verified, true);
  assert.equal(gmail.url, 'https://gmailmcp.googleapis.com/mcp/v1');
  assert.equal(gmail.fallbackUrl, 'https://gmailmcp.googleapis.com/mcp/v1self');
  assert.ok(gmail.scopes.some((s) => s.includes('gmail.readonly')));
  assert.ok(gmail.scopes.some((s) => s.includes('gmail.compose')));
  assert.ok(gmail.scopes.some((s) => s.includes('gmail.modify')));
  assert.ok(gmail.scopes.some((s) => s.includes('gmail.settings.basic')));

  const otherRemotes = connectors.filter((c) => c.transport === 'remote-http' && c.id !== 'gmail');
  assert.ok(otherRemotes.length >= 15);
  for (const entry of otherRemotes) {
    assert.equal(entry.verified, false, `${entry.id} must be unverified by default`);
  }
});

test('validateRemoteUrl allows https and localhost http, rejects insecure or credentialed URLs', () => {
  assert.equal(validateRemoteUrl('https://mcp.example.com/v1'), null);
  assert.equal(validateRemoteUrl('http://localhost:3333/mcp'), null);
  assert.equal(validateRemoteUrl('http://127.0.0.1:8080/mcp'), null);
  assert.ok(validateRemoteUrl('http://example.com/mcp'));
  assert.ok(validateRemoteUrl('https://user:pass@example.com/mcp'));
  assert.ok(validateRemoteUrl('file:///C:/Windows/cmd.exe'));
  assert.ok(validateRemoteUrl('javascript:alert(1)'));
});

test('stdio validation requires pinned versions and rejects unpinned GitHub clones or latest', () => {
  const base = {
    id: 'my-tool',
    name: 'My Tool',
    publisher: 'Me',
    description: 'Test stdio server.',
    category: 'Custom',
    logo: '',
    transport: 'stdio',
    auth: 'none',
    scopes: [],
    verified: false,
    source: 'custom',
  };

  assert.equal(validateConnector({
    ...base,
    command: 'npx',
    args: ['-y', '@scope/pkg@1.2.3'],
    packageRegistry: 'npm',
    packageName: '@scope/pkg',
    packageVersion: '1.2.3',
  }).valid, true);

  assert.equal(validateConnector({
    ...base,
    command: 'npx',
    args: ['-y', '@scope/pkg@latest'],
    packageRegistry: 'npm',
    packageName: '@scope/pkg',
    packageVersion: 'latest',
  }).valid, false);

  assert.equal(validateConnector({
    ...base,
    command: 'npx',
    args: ['-y', 'https://github.com/org/repo'],
    packageRegistry: 'git',
    packageName: 'repo',
    packageVersion: 'main',
  }).valid, false);

  assert.equal(validateConnector({
    ...base,
    command: 'npx',
    args: ['-y', 'git+https://github.com/org/repo#0123456789abcdef0123456789abcdef01234567'],
    packageRegistry: 'git',
    packageName: 'repo',
    packageVersion: '0123456789abcdef0123456789abcdef01234567',
  }).valid, true);
});

test('registry store persists custom connectors, URL verification, and per-project enablement without secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-conn-reg-'));
  const filePath = path.join(dir, 'registry.json');
  try {
    const store = createRegistryStore({ filePath });
    store.addCustom({
      id: 'local-notes',
      name: 'Local Notes',
      publisher: 'Personal',
      description: 'Notes MCP server on localhost.',
      category: 'Personal',
      transport: 'remote-http',
      url: 'http://localhost:4100/mcp',
      auth: 'api_key',
      apiKey: 'SHOULD_NEVER_BE_STORED',
      verified: false,
    });
    store.confirmEndpoint('notion', 'https://mcp.notion.com/mcp');
    store.setProjectEnabled('ProjectA', 'gmail', true);
    store.setProjectEnabled('ProjectA', 'local-notes', true);
    store.setProjectEnabled('ProjectB', 'notion', true);

    const disk = fs.readFileSync(filePath, 'utf8');
    assert.equal(disk.includes('SHOULD_NEVER_BE_STORED'), false);

    // Reload from disk and verify isolation
    const reloaded = createRegistryStore({ filePath });
    assert.equal(reloaded.get('notion').verified, true);
    assert.deepEqual(reloaded.getProjectEnabled('ProjectA').sort(), ['gmail', 'local-notes']);
    assert.deepEqual(reloaded.getProjectEnabled('ProjectB'), ['notion']);
    assert.equal(reloaded.removeCustom('local-notes'), true);
    assert.deepEqual(reloaded.getProjectEnabled('ProjectA'), ['gmail']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
