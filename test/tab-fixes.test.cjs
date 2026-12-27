// The browser tab's speaker mutes, and a chat shows its task list once after coming back from a side column.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', name), 'utf8').replace(/\r\n/g, '\n');

test('the speaker silences the pages that are heard, then brings them back', () => {
  const source = read('browser-panel.js');
  const helper = source.slice(source.indexOf('const browserAudioBySession ='), source.indexOf('browserBridge.onSessionAudio?.'));
  const code = source.slice(source.indexOf('  const playing = tabs.filter'), source.indexOf('  const signature = JSON.stringify([activeTab, tabs]);'));
  const sent = [];
  const context = {
    window: {}, document: { dispatchEvent() {} }, CustomEvent: class {}, showBrowserError() {},
    sessionId: 'default', lastBrowserState: { tabs: [] },
    browserBridge: { tabs: async (request) => { sent.push(request.id); } },
  };
  vm.createContext(context);
  vm.runInContext(helper, context);
  const state = (tabs) => { context.tabs = tabs; context.lastBrowserState = { tabs }; vm.runInContext('{' + code + '}', context); };
  state([{ id: 1, audible: true }, { id: 2 }, { id: 3, muted: true }]);
  context.window.relayToggleBrowserSound();
  assert.deepEqual(sent.splice(0), [1]);
  state([{ id: 1, muted: true }, { id: 2 }]);
  assert.equal(context.window.relayBrowserMuted, true);
  assert.equal(context.window.relayBrowserAudio.get('default')?.muted, true);
  context.window.relayToggleBrowserSound();
  assert.deepEqual(sent, [1]);
});

test('drawing the task list removes a side column copy from the working view first', () => {
  const card = { hidden: true, toggleAttribute() {}, replaceChildren() {} };
  let removed = 0;
  const context = {
    window: {},
    document: {
      getElementById: () => card,
      querySelectorAll: (selector) => (selector === '.workspace > main .task-list[data-mirror]' ? [{ remove() { removed += 1; } }] : []),
    },
  };
  vm.createContext(context);
  vm.runInContext(read('tasks.js'), context);
  context.window.showTasksFor({ todos: [] });
  assert.equal(removed, 1);
});
