const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { attachUi } = require('../src/main/ui-control.cjs');
const { uiToolDefinitions, panels } = require('../src/main/ui-tools.cjs');

const page = pathToFileURL(__filename).href;
function fake() {
  const handlers = new Map();
  const sent = [];
  const contents = { ipc: { on: (name, fn) => handlers.set(name, fn) }, once() {}, on() {}, isDestroyed: () => false, send: (...args) => sent.push(args) };
  return { ui: attachUi(contents, __filename), handlers, sent };
}

test('a panel request goes to the page and its answer comes back', async () => {
  const { ui, handlers, sent } = fake();
  const answer = ui.panel('whiteboard', 'open', { turnId: 'turn-1' });
  const [channel, id, request] = sent[0];
  assert.equal(channel, 'ui:request');
  assert.deepEqual(request, { panel: 'whiteboard', action: 'open', turnId: 'turn-1' });
  handlers.get('ui:response')({ senderFrame: { parent: null, url: page } }, id, { panel: 'whiteboard', open: true });
  assert.deepEqual(await answer, { panel: 'whiteboard', open: true });
});

test('answers from another page are ignored and bad requests are refused', async () => {
  const { ui, handlers, sent } = fake();
  assert.match((await ui.panel('settings', 'open')).error, /Choose a panel/);
  assert.match((await ui.panel('vm', 'toggle')).error, /Choose a panel/);
  const abort = new AbortController();
  const answer = ui.panel('vm', 'close', { signal: abort.signal });
  handlers.get('ui:response')({ senderFrame: { parent: null, url: 'https://evil.example/' } }, sent[0][1], { open: false });
  abort.abort();
  assert.equal((await answer).error, 'Stopped.');
});

test('the panel tool names every panel Relay has', () => {
  const [[name, , properties]] = uiToolDefinitions;
  assert.equal(name, 'relay_panel');
  assert.deepEqual(properties.panel.enum, panels);
  assert.deepEqual(panels, ['browser', 'whiteboard', 'terminal', 'vm', 'editor', 'design3d']);
});

test('the open tabs can be listed and one of them selected', async () => {
  const { ui, handlers, sent } = fake();
  const listed = ui.tabs({ action: 'list' });
  const [, id, request] = sent[0];
  assert.deepEqual(request, { tabs: { action: 'list', tab: undefined } });
  handlers.get('ui:response')({ senderFrame: { parent: null, url: page } }, id, { tabs: [{ name: 'Browser 2' }] });
  assert.deepEqual(await listed, { tabs: [{ name: 'Browser 2' }] });
  assert.match((await ui.tabs({ action: 'select' })).error, /which tab/);
  const picked = ui.tabs({ action: 'select', tab: 'Browser 2' });
  assert.deepEqual(sent[1][2], { tabs: { action: 'select', tab: 'Browser 2' } });
  handlers.get('ui:response')({ senderFrame: { parent: null, url: page } }, sent[1][1], { selected: 'Browser 2' });
  assert.deepEqual(await picked, { selected: 'Browser 2' });
});
