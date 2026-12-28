const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const wakeupSource = readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'wakeups.js'), 'utf8');
const agentToolsSource = readFileSync(path.join(__dirname, '..', 'src', 'main', 'agent-tools.cjs'), 'utf8');
const mcpSource = readFileSync(path.join(__dirname, '..', 'src', 'main', 'relay-mcp.cjs'), 'utf8');
const aiSource = readFileSync(path.join(__dirname, '..', 'src', 'main', 'ai.cjs'), 'utf8');

function createHarness(outputFn) {
  const sent = [];
  const stopped = [];
  const listeners = new Map();
  let tickFn = null;
  let onChanged = null;
  const dock = {
    hidden: true,
    dataset: {},
    children: [],
    replaceChildren(...nodes) { this.children = nodes; },
    querySelector(sel) {
      if (sel === '.limit-banner-text small') {
        const text = this.children.find((c) => c.className === 'limit-banner-text');
        return text?.children?.find((c) => c.tag === 'small') ?? null;
      }
      return null;
    },
  };
  const makeEl = (tag) => ({
    tag,
    type: '',
    className: '',
    innerHTML: '',
    textContent: '',
    title: '',
    children: [],
    _events: {},
    append(...nodes) { this.children.push(...nodes); },
    addEventListener(name, fn) { this._events[name] = fn; },
    click() { this._events.click?.(); },
  });
  const conv = { id: 'c1' };
  const ctx = vm.createContext({
    crypto: { randomUUID: () => 'uuid-1' },
    localStorage: { getItem: () => '[]', setItem() {} },
    conversations: [conv],
    currentConversation: conv,
    activeTurn: null,
    setInterval: (fn) => { tickFn = fn; return 1; },
    document: {
      getElementById: (id) => (id === 'wakeup-dock' ? dock : null),
      createElement: makeEl,
      addEventListener: (name, fn) => listeners.set(name, fn),
    },
    window: {
      relayChatSend: (shown, hidden, opts) => { sent.push({ shown, hidden, opts }); return true; },
      relaySendTo: async (conversation, shown, hidden, opts) => { sent.push({ to: conversation.id, shown, hidden, opts }); return true; },
      relayProcesses: {
        output: outputFn,
        stop: (id) => { stopped.push(id); },
        onChanged: (fn) => { onChanged = fn; },
      },
    },
  });
  ctx.window.document = ctx.document;
  vm.runInContext(wakeupSource, ctx);
  vm.runInContext('globalThis.DateRef = Date', ctx);
  return { context: { Date: ctx.DateRef }, conversations: ctx.conversations, wakeups: ctx.window.relayWakeups, dock, sent, stopped, tick: () => tickFn?.(), emitProcesses: (list) => onChanged?.(list), conv };
}

test('wait_for_command is exposed in agent-tools, relay-mcp, and ai.cjs allowlist', () => {
  const { toolsFor } = require('../src/main/agent-tools.cjs');
  const names = toolsFor('auto').map((t) => t.function.name);
  assert.ok(names.includes('wait_for_command'));
  assert.match(agentToolsSource, /name === 'wait_for_command'/);
  assert.match(mcpSource, /'wait_for_command'/);
  assert.match(aiSource, /'schedule_wakeup',\s*'wait_for_command',\s*'wait_for_process',\s*'cancel_wakeup'/);
});

test('command wake-up shows terminal icon, waits for matching output, and wakes silently', async () => {
  let out = { status: 'running', exitCode: null, text: 'starting server...' };
  const h = createHarness(async () => out);
  h.wakeups.add(h.conv, { id: 'w1', kind: 'command', processId: 'p1', command: 'npm run dev', label: 'Dev server', until: 'ready on', prompt: 'Open the browser.' });
  assert.equal(h.dock.hidden, false);
  const icon = h.dock.children.find((c) => c.className === 'limit-banner-icon');
  assert.match(icon.innerHTML, /ph-terminal-window/);
  const small = h.dock.querySelector('.limit-banner-text small');
  assert.match(small.textContent, /waiting for "ready on"/);

  out = { status: 'running', exitCode: null, text: 'starting server...\nready on http://localhost:5173' };
  h.tick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].opts.silent, 'wake');
  assert.match(h.sent[0].hidden, /matched output "ready on"/);
  assert.match(h.sent[0].hidden, /localhost:5173/);
  assert.match(h.sent[0].hidden, /Open the browser\./);
  assert.equal(h.dock.hidden, true);
});

test('command wake-up wakes on process exit and Stop terminates owned command', async () => {
  const h = createHarness(async () => ({ status: 'exited', exitCode: 0, text: 'build ok' }));
  h.wakeups.add(h.conv, { id: 'w2', kind: 'command', processId: 'p2', command: 'npm run build', label: 'Build' });
  const actions = h.dock.children.find((c) => c.className === 'limit-banner-actions');
  assert.equal(actions.children.length, 2);
  actions.children[1].click(); // Stop
  assert.deepEqual(h.stopped, ['p2']);
  assert.equal(h.dock.hidden, true);

  h.wakeups.add(h.conv, { id: 'w3', kind: 'command', processId: 'p3', command: 'npm test', label: 'Tests' });
  h.emitProcesses([{ id: 'p3', status: 'exited' }]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].shown, /finished: Tests \(exit code 0\)/);
  assert.match(h.sent[0].hidden, /build ok/);
});

test('a due task runs in its own chat while another one is on screen, and a busy chat does not hold it back', async () => {
  const h = createHarness(async () => null);
  const busy = { id: 'busy', turn: {} };
  const behind = { id: 'behind' };
  const { conversations } = h;
  conversations.push(busy, behind);
  h.wakeups.add(busy, { id: 'a', kind: 'timer', minutes: 0.05, label: 'A', prompt: 'a' });
  h.wakeups.add(behind, { id: 'b', kind: 'timer', minutes: 0.05, label: 'B', prompt: 'b' });
  const now = Date.now;
  Date.now = () => now() + 10000;
  try {
    h.context.Date.now = Date.now;
    h.tick();
    await new Promise((r) => setTimeout(r, 20));
  } finally { Date.now = now; }
  assert.deepEqual(h.sent.map((entry) => entry.to), ['behind']);
});
