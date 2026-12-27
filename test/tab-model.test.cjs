const test = require('node:test');
const assert = require('node:assert/strict');
const { createTabModel } = require('../src/renderer/tab-model.js');

const names = (model) => model.tabs.map((tab) => tab.kind + (tab.group ? '*' : ''));

test('a new tab opens at the end of the strip', () => {
  const model = createTabModel();
  const chat = model.add('chat');
  model.setActive(chat.id);
  const board = model.add('whiteboard');
  const code = model.add('code');
  assert.deepEqual(names(model), ['chat', 'whiteboard', 'code']);
  assert.equal(model.tabs[2], code);
  assert.ok(board);
});

test('a side view joins a conversation: conversation on the left, view on the right', () => {
  const model = createTabModel();
  const board = model.add('whiteboard');
  const chat = model.add('chat');
  assert.deepEqual(names(model), ['whiteboard', 'chat']);
  assert.equal(model.merge(board.id, chat.id).ok, true);
  assert.deepEqual(names(model), ['chat*', 'whiteboard*']);
  const layout = model.layout(board);
  assert.equal(layout.main, chat);
  assert.equal(layout.panel, board);
  assert.equal(model.active(), chat);
});

test('Code Editor opens on the left of a conversation and retains that order on restore', () => {
  for (const kind of ['chat', 'code']) {
    const model = createTabModel();
    const main = model.add(kind);
    const editor = model.add('editor');
    assert.equal(model.merge(main.id, editor.id).ok, true);
    assert.deepEqual(model.layout().members, [editor, main]);
    assert.equal(model.layout().main, main);

    model.load([{ kind, group: 'saved' }, { kind: 'editor', group: 'saved' }], 0);
    assert.deepEqual(model.layout().members.map(tab => tab.kind), ['editor', kind]);
    assert.equal(model.active().kind, kind);
  }
});

test('what cannot be joined', () => {
  const model = createTabModel();
  const chat = model.add('chat');
  const code = model.add('code');
  const board = model.add('whiteboard');
  const browser = model.add('browser');
  const vm = model.add('vm');
  assert.equal(model.merge(board.id, browser.id).ok, true);
  assert.deepEqual(model.layout().members, [browser, board]);
  model.ungroup(browser.id);
  assert.equal(model.merge(board.id, chat.id).ok, true);
  assert.match(model.merge(browser.id, chat.id).reason, /two tabs/);
  assert.match(model.merge(vm.id, board.id).reason, /two tabs/);
  model.ungroup(chat.id);
  assert.equal(model.merge(vm.id, chat.id).ok, true);
  assert.equal(model.merge(vm.id, code.id).ok, true);
});

test('ungroup leaves every tab where it is', () => {
  const model = createTabModel();
  const chat = model.add('chat');
  const board = model.add('whiteboard');
  model.merge(board.id, chat.id);
  assert.equal(model.ungroup(board.id), true);
  assert.deepEqual(names(model), ['chat', 'whiteboard']);
  assert.equal(model.ungroup(board.id), false);
});

test('closing one tab of a group leaves the other on its own and on screen', () => {
  const model = createTabModel();
  const chat = model.add('chat');
  const board = model.add('whiteboard');
  model.merge(board.id, chat.id);
  const result = model.remove(chat.id);
  assert.equal(result.next, board.id);
  assert.equal(board.group, null);
  assert.deepEqual(names(model), ['whiteboard']);
});

test('closing the tab on screen picks a neighbour; closing another keeps the screen', () => {
  const model = createTabModel();
  const a = model.add('chat');
  model.setActive(a.id);
  const b = model.add('code');
  const c = model.add('browser');
  model.setActive(b.id);
  assert.equal(model.remove(c.id).next, b.id);
  assert.equal(model.remove(b.id).next, a.id);
  assert.equal(model.remove(a.id).next, null);
});

test('moving a tab puts it before or after another group and takes it out of its own', () => {
  const model = createTabModel();
  const chat = model.add('chat');
  const board = model.add('whiteboard');
  const code = model.add('code');
  model.merge(board.id, chat.id);
  assert.equal(model.move(code.id, chat.id, 'before'), true);
  assert.deepEqual(names(model), ['code', 'chat*', 'whiteboard*']);
  assert.equal(model.move(board.id, code.id, 'before'), true);
  assert.deepEqual(names(model), ['whiteboard', 'code', 'chat']);
});

test('stepping goes group by group', () => {
  const model = createTabModel();
  const chat = model.add('chat');
  model.setActive(chat.id);
  const board = model.add('whiteboard');
  const code = model.add('code');
  model.merge(board.id, chat.id);
  model.setActive(chat.id);
  assert.equal(model.step(1), code);
  assert.equal(model.step(1), chat);
  assert.equal(model.step(-1), code);
});

test('a saved list comes back with its groups, and a broken group is dropped', () => {
  const model = createTabModel();
  model.load([
    { kind: 'chat', group: 'a' }, { kind: 'whiteboard', group: 'a', boardId: 'b1' },
    { kind: 'code', group: 'z' }, { kind: 'browser', group: 'q' }, { kind: 'vm', group: 'q' },
  ], 1);
  assert.deepEqual(names(model), ['chat*', 'whiteboard*', 'code', 'browser*', 'vm*']);
  assert.equal(model.active().kind, 'whiteboard');
  assert.equal(model.tabs[1].boardId, 'b1');
  const fresh = model.add('browser');
  assert.ok(!model.tabs.some((tab) => tab !== fresh && tab.id === fresh.id));
});

test('a tab moves by whole views, together with the one it is joined to', () => {
  const model = createTabModel();
  const a = model.add('chat');
  const b = model.add('whiteboard');
  const c = model.add('code');
  const d = model.add('browser');
  model.merge(b.id, a.id);
  assert.deepEqual(names(model), ['chat*', 'whiteboard*', 'code', 'browser']);
  assert.equal(model.shift(a.id, 1), true);
  assert.deepEqual(names(model), ['code', 'chat*', 'whiteboard*', 'browser']);
  assert.equal(model.shift(d.id, -Infinity), true);
  assert.deepEqual(names(model), ['browser', 'code', 'chat*', 'whiteboard*']);
  assert.equal(model.shift(d.id, -1), false);
  assert.equal(model.shift(c.id, Infinity), true);
  assert.deepEqual(names(model), ['browser', 'chat*', 'whiteboard*', 'code']);
});

test('3D Design and PCB Design attach to Chat and Code tabs (conversation left, studio right)', () => {
  for (const kind of ['chat', 'code']) {
    for (const studio of ['design3d', 'pcb']) {
      const model = createTabModel();
      const main = model.add(kind);
      const panel = model.add(studio);
      assert.equal(model.merge(panel.id, main.id).ok, true);
      assert.deepEqual(model.layout().members, [main, panel]);
      assert.equal(model.layout().panel, panel);
      assert.equal(model.ungroup(panel.id), true);
    }
  }
});

test('up to four chats share a view, with one tool floating above them', () => {
  const model = createTabModel();
  const chats = [model.add('chat'), model.add('code'), model.add('chat'), model.add('chat'), model.add('chat')];
  const browser = model.add('browser');
  const board = model.add('whiteboard');
  for (const chat of chats.slice(1, 4)) assert.equal(model.merge(chat.id, chats[0].id).ok, true);
  assert.match(model.merge(chats[4].id, chats[0].id).reason, /four chats/);
  assert.equal(model.merge(browser.id, chats[0].id).ok, true);
  assert.match(model.merge(board.id, chats[0].id).reason, /One tool/);
  assert.equal(model.layout().members.length, 5);
  model.setActive(chats[2].id);
  assert.equal(model.layout().main, chats[2]);
  assert.equal(model.layout().panel, browser);
  const saved = model.tabs.map((tab) => ({ kind: tab.kind, group: tab.group }));
  const again = createTabModel();
  again.load(saved, 0);
  assert.equal(again.layout().members.length, 5);
  model.remove(browser.id);
  assert.equal(model.layout().members.length, 4);
});

test('merge with activate: false pairs a side panel without stealing the active tab', () => {
  const model = createTabModel();
  const current = model.add('chat');
  const other = model.add('code');
  const panel = model.add('browser');
  model.setActive(current.id);
  assert.equal(model.merge(panel.id, other.id, { activate: false }).ok, true);
  assert.equal(model.active(), current);
  assert.deepEqual(model.membersOf(other), [other, panel]);
});
