const test = require('node:test');
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'usage.js'), 'utf8');
const slice = source.slice(source.indexOf('// The last limits of every provider'), source.indexOf('function resetClock'));

test('a chat shows its kept limits at once and then the fresh ones', async () => {
  const stored = new Map();
  let answer;
  const ring = { style: { setProperty(name, value) { this[name] = value; } }, dataset: {}, setAttribute() {} };
  const context = vm.createContext({
    localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
    agentsApi: { limits: () => new Promise((resolve) => { answer = resolve; }) },
    modelRestored: true, selectedProvider: 'claude', selectedModel: 'sonnet', ringVersion: 0, ringInfo: null, activeLimitHit: null,
    limitRing: ring, limitBanner: null, limitPopover: { matches: () => false }, updateLimitBanner() {}, untilText: () => '', limitLevel: () => 'low', renderLimitPopover() {},
  });
  vm.runInContext(slice, context);
  const window = (usedPercent, resetsAt = null) => ({ label: '5-hour limit', usedPercent, resetsAt });

  const first = context.refreshLimitRing();
  answer({ windows: [window(30)] });
  await first;
  assert.strictEqual(ring.style['--used'], '70%');

  ring.style['--used'] = '';
  const second = context.refreshLimitRing();
  assert.strictEqual(ring.style['--used'], '70%', 'nothing shown while loading');
  answer({ windows: [window(40)] });
  await second;
  assert.strictEqual(ring.style['--used'], '60%');

  const failed = context.refreshLimitRing();
  answer(null);
  await failed;
  assert.strictEqual(ring.style['--used'], '60%');

  context.keepLimits('claude', { windows: [window(100, Date.now() - 1000)] });
  assert.strictEqual(context.keptLimits('claude').windows[0].usedPercent, 0);
});
