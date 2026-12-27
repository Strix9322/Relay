// The model list is data: the shipped copy, replaced by a newer, valid one from the repository.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createModelManifest } = require('../src/main/model-manifest.cjs');
const bundled = require('../src/model-manifest.json');

const make = async (remote) => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'relay-manifest-')), 'manifest.json');
  const request = async () => { if (!remote) throw new Error('offline'); return { ok: true, json: async () => remote }; };
  return { file, manifest: createModelManifest({ cacheFile: () => file, request }) };
};
const newer = { version: 1, updatedAt: '2099-01-01T00:00:00Z', providers: { claude: [{ id: 'claude-next', contextWindow: 2000000 }] } };

test('a newer list from the repository replaces the shipped one and is kept', async () => {
  const { file, manifest } = await make(newer);
  await manifest.current();
  await manifest.settled();
  assert.equal((await manifest.current()).providers.claude[0].id, 'claude-next');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).updatedAt, newer.updatedAt);
});

test('offline, older or broken lists leave the shipped one', async () => {
  for (const remote of [null, { ...newer, updatedAt: '2000-01-01T00:00:00Z' }, { ...newer, providers: { claude: [{ id: 'x' }] } }]) {
    const { manifest } = await make(remote);
    await manifest.current();
    await manifest.settled();
    assert.deepEqual(await manifest.current(), bundled);
  }
});
