const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const chatSource = readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'chat.js'), 'utf8');
const cliSource = readFileSync(path.join(__dirname, '..', 'src', 'main', 'cli-agents.cjs'), 'utf8');

const start = chatSource.indexOf('// Move a row next to a target');
const end = chatSource.indexOf('// The answer is over:');
assert.ok(start >= 0 && end > start, 'onSteered slice not found in chat.js');
const slice = chatSource.slice(start, end);

function makeNode(name, parent = null) {
  const classes = new Set();
  const actionsRemoved = { count: 0 };
  const node = {
    name,
    parentNode: parent,
    get isConnected() { return Boolean(this.parentNode); },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      has: (c) => classes.has(c),
    },
    querySelector: (selector) => selector === ':scope > .message-actions'
      ? { remove: () => { actionsRemoved.count += 1; } }
      : null,
    after(other) {
      if (!this.parentNode) return;
      this.parentNode.insertRelative(other, this, 'after');
    },
    before(other) {
      if (!this.parentNode) return;
      this.parentNode.insertRelative(other, this, 'before');
    },
    _classes: classes,
    _actionsRemoved: actionsRemoved,
  };
  return node;
}

function makeContainer(initialNodes) {
  const list = [...initialNodes];
  const container = {
    children: list,
    insertRelative(node, target, pos) {
      const old = list.indexOf(node);
      if (old >= 0) list.splice(old, 1);
      const at = list.indexOf(target);
      if (at < 0) return;
      list.splice(pos === 'before' ? at : at + 1, 0, node);
      node.parentNode = container;
    },
  };
  for (const n of list) n.parentNode = container;
  return container;
}

function loadOnSteered(activeTurn = null) {
  const ctx = vm.createContext({ activeTurn, syncChatScrollPosition: () => {} });
  vm.runInContext(slice, ctx);
  return ctx.onSteered;
}

test('onSteered moves queued bubble above the reply while the chat is on screen', () => {
  const user = makeNode('user');
  const reply = makeNode('reply');
  const q1 = makeNode('q1');
  q1.classList.add('queued');
  const q2 = makeNode('q2');
  q2.classList.add('queued');
  const log = makeContainer([user, reply, q1, q2]);
  const owner = { rows: null };
  const turn = {
    owner,
    user: { row: user },
    response: { row: reply },
    queue: [
      { token: 't1', row: q1, delivered: false },
      { token: 't2', row: q2, delivered: false },
    ],
  };
  const onSteered = loadOnSteered(turn);
  onSteered(turn, 't1');
  onSteered(turn, 't2');
  assert.deepEqual(log.children.map((n) => n.name), ['user', 'q1', 'q2', 'reply']);
  assert.equal(q1.classList.has('queued'), false);
  assert.equal(q2.classList.has('queued'), false);
  assert.equal(q1._actionsRemoved.count, 1);
  assert.equal(q2._actionsRemoved.count, 1);
});

test('onSteered moves queued bubbles above the reply when chat is detached in background', () => {
  const user = makeNode('user');
  const reply = makeNode('reply');
  const q1 = makeNode('q1');
  q1.classList.add('queued');
  const q2 = makeNode('q2');
  q2.classList.add('queued');
  const owner = { rows: [user, reply, q1, q2] };
  const turn = {
    owner,
    user: { row: user },
    response: { row: reply },
    queue: [
      { token: 't1', row: q1, delivered: false },
      { token: 't2', row: q2, delivered: false },
    ],
  };
  const onSteered = loadOnSteered(null);
  onSteered(turn, 't1');
  onSteered(turn, 't2');
  assert.deepEqual(owner.rows.map((n) => n.name), ['user', 'q1', 'q2', 'reply']);
  assert.equal(q1.classList.has('queued'), false);
  assert.equal(q2.classList.has('queued'), false);
});

test('onSteered places steered message right before a resumed reply with no user bubble', () => {
  const reply = makeNode('reply');
  const q1 = makeNode('q1');
  q1.classList.add('queued');
  const owner = { rows: [reply, q1] };
  const turn = {
    owner,
    user: null,
    response: { row: reply },
    queue: [{ token: 't1', row: q1, delivered: false }],
  };
  const onSteered = loadOnSteered(null);
  onSteered(turn, 't1');
  assert.deepEqual(owner.rows.map((n) => n.name), ['q1', 'reply']);
  assert.equal(q1.classList.has('queued'), false);
});

test('cli-agents does not park a live Claude process with unacknowledged steered messages', () => {
  assert.match(cliSource, /if\s*\(signal\.aborted \|\| code !== 0 \|\| failure \|\| waiting\.length\)\s*killLive\(liveEntry\);/);
  assert.match(cliSource, /const raw = event\.message\?\.content;/);
});
