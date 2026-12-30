const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAccounts, isLimitError, withFailover } = require('../src/main/accounts.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'relay-accounts-'));
const make = (now) => { const dir = temp(); return { dir, accounts: createAccounts({ file: path.join(dir, 'accounts.json'), root: path.join(dir, 'accounts'), ...(now && { now }) }) }; };

test('an account at its limit gives way to the next free one, and comes back after its reset', () => {
  let time = 1_000_000;
  const { dir, accounts } = make(() => time);
  const second = accounts.add('claude', 'Work');
  assert.equal(accounts.pick('claude'), 'main');
  accounts.markLimited('claude', 'main', time + 3600000);
  assert.equal(accounts.pick('claude'), second);
  accounts.markLimited('claude', second, time + 7200000);
  assert.equal(accounts.pick('claude'), second); // nothing free: stay
  time += 3700000;
  assert.equal(accounts.pick('claude'), 'main');
  // What was chosen is remembered.
  assert.equal(createAccounts({ file: path.join(dir, 'accounts.json'), root: dir }).list('claude').length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('switching stays off when it is turned off, and skips accounts that cannot be used', () => {
  const { dir, accounts } = make();
  const second = accounts.add('codex');
  const third = accounts.add('codex');
  accounts.markLimited('codex', 'main', Date.now() + 3600000);
  accounts.setAuto('codex', false);
  assert.equal(accounts.pick('codex'), 'main');
  accounts.setAuto('codex', true);
  assert.equal(accounts.pick('codex', (id) => id !== second), third);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an account folder shares sessions and settings, keeps its own sign-in, and removing it leaves the shared ones', () => {
  const { dir, accounts } = make();
  const home = path.join(dir, 'first');
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', 'chat.jsonl'), 'session');
  fs.writeFileSync(path.join(home, 'settings.json'), '{}');
  fs.writeFileSync(path.join(home, '.credentials.json'), 'first sign-in');
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { a: {} }, oauthAccount: { email: 'x' } }));
  const id = accounts.add('claude');
  const own = accounts.prepare('claude', id, home, path.join(dir, '.claude.json'));
  assert.equal(fs.readFileSync(path.join(own, 'projects', 'chat.jsonl'), 'utf8'), 'session');
  assert.ok(fs.existsSync(path.join(own, 'settings.json')));
  assert.ok(!fs.existsSync(path.join(own, '.credentials.json')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(own, '.claude.json'), 'utf8')), { mcpServers: { a: {} } });
  accounts.remove('claude', id);
  assert.ok(!fs.existsSync(own));
  assert.equal(fs.readFileSync(path.join(home, 'projects', 'chat.jsonl'), 'utf8'), 'session');
  assert.throws(() => accounts.remove('claude', 'main'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('limit messages of the providers are recognised, other failures are not', () => {
  for (const text of ["You've hit your 5-hour limit · resets 9:40pm", "You've hit your weekly limit", 'You have hit your usage limit.', 'OpenAI rate limit or quota reached.', 'DeepSeek reported insufficient balance.']) assert.ok(isLimitError(text), text);
  for (const text of ['Claude Code exited with code 1.', 'OpenAI rejected the API key.', 'The connection was lost.']) assert.ok(!isLimitError(text), text);
});

const turnOptions = () => {
  const seen = { text: '', labels: [] };
  return { seen, options: { messages: [{ role: 'user', content: 'build it' }], progress: (text) => { seen.text += text; }, report: ({ label }) => seen.labels.push(label) } };
};
const accountsInTurn = (ids) => { let at = 0; return { current: () => ids[at], next: async () => ids[at = Math.min(at + 1, ids.length - 1)], label: (id) => id }; };

test('a turn that hit the limit before doing anything is sent again as it was', async () => {
  const { seen, options } = turnOptions();
  const requests = [];
  const result = await withFailover(options, { ...accountsInTurn(['a', 'b']), run: async (request) => {
    requests.push(request.messages.length);
    if (requests.length === 1) throw new Error("Claude Code: You've hit your 5-hour limit");
    return { content: 'done', toolLog: [] };
  } });
  assert.equal(result.content, 'done');
  assert.deepEqual(requests, [1, 1]);
  assert.deepEqual(seen.labels, ['Usage limit reached, continuing with b']);
});

test('a turn cut off in the middle is carried on, and the reply keeps both parts', async () => {
  const { seen, options } = turnOptions();
  let second, noted;
  const result = await withFailover(options, { ...accountsInTurn(['a', 'b']), continued: (whole) => { noted = whole.content; }, run: async (request) => {
    if (request.messages.length === 1) { request.progress('First half.'); return { content: 'First half.', notice: "You've hit your usage limit", toolLog: [{ tool: 'edit' }] }; }
    second = request.messages;
    request.progress('Second half.');
    return { content: 'Second half.', toolLog: [{ tool: 'test' }] };
  } });
  assert.equal(second.length, 3);
  assert.match(second[2].content, /Continue exactly where you stopped/);
  assert.equal(result.content, 'First half.\n\nSecond half.');
  assert.equal(seen.text, result.content);
  assert.equal(noted, result.content);
  assert.deepEqual(result.toolLog.map((entry) => entry.tool), ['edit', 'test']);
});

test('with every account at its limit the failure comes through, and other failures are not retried', async () => {
  let runs = 0;
  const limit = async () => { runs++; throw new Error('usage limit reached'); };
  await assert.rejects(withFailover(turnOptions().options, { ...accountsInTurn(['a', 'b']), run: limit }), /usage limit/);
  assert.equal(runs, 2);
  runs = 0;
  await assert.rejects(withFailover(turnOptions().options, { ...accountsInTurn(['a', 'b']), run: async () => { runs++; throw new Error('boom'); } }), /boom/);
  assert.equal(runs, 1);
});

test('accounts already signed in beside the first one are found, and removing one leaves its folder', () => {
  const { dir, accounts } = make();
  const user = path.join(dir, 'user');
  for (const name of ['.claude', '.claude-work', '.claude-empty', '.codex']) fs.mkdirSync(path.join(user, name), { recursive: true });
  for (const name of ['.claude', '.claude-work']) fs.writeFileSync(path.join(user, name, '.credentials.json'), '{}');
  const work = path.join(user, '.claude-work');
  accounts.detect('claude', user, path.join(user, '.claude'));
  accounts.detect('claude', user, path.join(user, '.claude'));
  const list = accounts.list('claude');
  assert.deepEqual(list.map((entry) => entry.folder), [undefined, work]);
  accounts.use('claude', list[1].id);
  assert.equal(accounts.sessionScope('claude'), list[1].id);
  assert.equal(accounts.prepare('claude', list[1].id, path.join(user, '.claude')), work);
  accounts.remove('claude', list[1].id);
  accounts.detect('claude', user, path.join(user, '.claude'));
  assert.equal(accounts.list('claude').length, 1);
  assert.ok(fs.existsSync(path.join(work, '.credentials.json')));
  fs.rmSync(dir, { recursive: true, force: true });
});
