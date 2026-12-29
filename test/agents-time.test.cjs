const test = require('node:test');
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {};
vm.runInNewContext(readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'agents-dock.js'), 'utf8'),
  { window, document: { getElementById: () => null } });
const busyTime = window.relayBusyTime;

test('the total of the subagents leaves out the hours when none of them worked', () => {
  const hour = 3600_000;
  assert.equal(busyTime([{ startedAt: 1000, finishedAt: 5000 }, { startedAt: 9 * hour, finishedAt: 9 * hour + 48_000 }]), 52_000);
});

test('helpers working at the same time are counted once', () => {
  assert.equal(busyTime([{ startedAt: 1000, finishedAt: 11_000 }, { startedAt: 3000, finishedAt: 5000 }, { startedAt: 8000, finishedAt: 15_000 }]), 14_000);
});

test('a helper that never started or has no end adds nothing', () => {
  assert.equal(busyTime([{}, { startedAt: 1000 }]), 0);
});
