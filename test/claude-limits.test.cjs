const test = require('node:test');
const assert = require('node:assert');
const { readClaudeLimits, parseClaudeLimitError } = require('../src/main/claude-limits.cjs');

const now = Date.parse('2026-11-28T20:00:00Z');
const seconds = (hours) => (now + hours * 3600000) / 1000;
const saved = (info) => ({ at: now - 1000, info });

test('a warning near the Claude limit is not a reached limit', () => {
  const result = readClaudeLimits(saved({ status: 'allowed_warning', rateLimitType: 'seven_day', unifiedWindows: {
    five_hour: { utilization: 0.9, resetsAt: seconds(1), status: 'allowed' },
    seven_day: { utilization: 0.88, resetsAt: seconds(60), status: 'allowed_warning' },
  } }), now);
  assert.strictEqual(result.reached, null);
  assert.deepStrictEqual(result.windows.map((w) => w.usedPercent), [90, 88]);
});

test('a rejected request names the Claude window that was hit', () => {
  const result = readClaudeLimits(saved({ status: 'rejected', rateLimitType: 'seven_day', resetsAt: seconds(60) }), now);
  assert.strictEqual(result.reached, 'Weekly limit');
});

test('a Claude window past its reset time is empty again', () => {
  const result = readClaudeLimits(saved({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: seconds(-1), unifiedWindows: {
    five_hour: { utilization: 1, resetsAt: seconds(-1), status: 'rejected' },
    seven_day: { utilization: 0.4, resetsAt: seconds(60), status: 'allowed' },
  } }), now);
  assert.strictEqual(result.reached, null);
  assert.deepStrictEqual(result.windows[0], { label: '5-hour limit', usedPercent: 0, resetsAt: null, status: 'allowed' });
  assert.strictEqual(result.windows[1].usedPercent, 40);
});

test('parseClaudeLimitError converts a 5-hour text limit error into a rejected limit record', () => {
  const localNow = new Date(2026, 11, 5, 21, 10, 0).getTime();
  const parsed = parseClaudeLimitError("You've hit your 5-hour limit · resets 9:40pm (Europe/Warsaw)", null, localNow);
  assert.ok(parsed);
  assert.strictEqual(parsed.status, 'rejected');
  assert.strictEqual(parsed.rateLimitType, 'five_hour');
  assert.strictEqual(parsed.resetsAt, Math.floor(new Date(2026, 11, 5, 21, 40, 0).getTime() / 1000));
  const read = readClaudeLimits({ at: localNow, info: parsed }, localNow);
  assert.strictEqual(read.reached, '5-hour limit');
  assert.strictEqual(read.windows[0].usedPercent, 100);
});

test('parseClaudeLimitError detects weekly limits and ignores unrelated errors', () => {
  const localNow = new Date(2026, 11, 5, 21, 10, 0).getTime();
  const weekly = parseClaudeLimitError('Weekly usage limit reached · resets 8am', null, localNow);
  assert.ok(weekly);
  assert.strictEqual(weekly.rateLimitType, 'seven_day');
  assert.strictEqual(weekly.resetsAt, Math.floor(new Date(2026, 11, 6, 8, 0, 0).getTime() / 1000));
  assert.strictEqual(parseClaudeLimitError('spawn ENAMETOOLONG', null, localNow), null);
});
