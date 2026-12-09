const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUpdater, summarizeCommits } = require('../src/main/updater.cjs');

test('summarizeCommits stops at the current commit SHA and trims multi-line messages', () => {
  const remote = [
    { sha: 'aaaaaaa1111111', commit: { message: 'Add auto-updater\n\nDetailed notes', author: { name: 'Strix', date: '2026-12-09T18:00:00Z' } } },
    { sha: 'bbbbbbb2222222', commit: { message: 'Fix browser loop', author: { name: 'Strix', date: '2026-12-09T17:00:00Z' } } },
    { sha: 'ccccccc3333333', commit: { message: 'Older commit', author: { name: 'Strix', date: '2026-12-09T16:00:00Z' } } },
  ];
  const list = summarizeCommits(remote, 'ccccccc3333333');
  assert.equal(list.length, 2);
  assert.equal(list[0].sha, 'aaaaaaa');
  assert.equal(list[0].title, 'Add auto-updater');
  assert.equal(list[1].sha, 'bbbbbbb');
});

test('packaged updater seeds initial commit on first run, then detects new commits with ETag', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-updater-'));
  const appRoot = path.join(dir, 'app');
  const userData = path.join(dir, 'user');
  fs.mkdirSync(appRoot, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  try {
    let calls = 0;
    let commits = [
      { sha: '1111111aaaaaaa', commit: { message: 'Initial release', author: { name: 'Strix', date: '2026-12-09T17:00:00Z' } } },
    ];
    const fetchImpl = async (_url, opts) => {
      calls++;
      if (calls === 2 && opts?.headers?.['If-None-Match'] === '"etag-1"') {
        return { status: 304, ok: false, headers: new Map() };
      }
      return {
        status: 200,
        ok: true,
        headers: new Map([['etag', calls === 1 ? '"etag-1"' : '"etag-2"']]),
        json: async () => commits,
      };
    };

    const states = [];
    const updater = createUpdater({ app: {}, appRoot, userData, fetchImpl, onState: (s) => states.push(s), relaunch() {} });

    const first = await updater.check();
    assert.equal(first.available, false);
    assert.equal(first.currentSha, '1111111aaaaaaa');

    // Second check gets 304 Not Modified -> still up to date
    const second = await updater.check();
    assert.equal(second.available, false);

    // New commit lands on main -> available becomes true with 1 commit
    commits = [
      { sha: '2222222bbbbbbb', commit: { message: 'New feature', author: { name: 'Strix', date: '2026-12-09T19:00:00Z' } } },
      ...commits,
    ];
    const third = await updater.check({ force: true });
    assert.equal(third.available, true);
    assert.equal(third.commits.length, 1);
    assert.equal(third.commits[0].title, 'New feature');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
