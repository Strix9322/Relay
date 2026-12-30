const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const WebSocket = require('ws');
const { mobileServer } = require('../src/main/mobile.cjs');

test('mobile: one-time pairing, scoped requests, session reconnect and revoke', { timeout: 5000 }, async t => {
  const calls = [];
  let paired = 0;
  const host = mobileServer(req => calls.push(req), () => paired++, () => host.close());
  t.after(() => host.close());
  await once(host.server, 'listening');
  const { address, port } = host.server.address();
  assert.equal(address, '127.0.0.1');
  async function connect(data) {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/mobile');
    await once(ws, 'open');
    ws.send(JSON.stringify(data));
    return ws;
  }
  const receive = async ws => JSON.parse((await once(ws, 'message'))[0]);
  const rejected = await connect({ ticket: 'invalid' });
  assert.equal((await once(rejected, 'close'))[0], 4003);
  assert.deepEqual(calls, []);
  const client = await connect({ ticket: host.ticket });
  const { key } = await receive(client);
  assert.match(key, /^[a-f0-9]{64}$/);
  const replay = await connect({ ticket: host.ticket });
  assert.equal((await once(replay, 'close'))[0], 4003);
  host.publish({ rows: [] });
  assert.deepEqual(await receive(client), { rows: [] });
  host.publish({ rows: [] });
  assert.deepEqual(await receive(client), { alive: true });
  client.send(JSON.stringify({ type: 'send', text: '/restart' }));
  assert.ok((await receive(client)).error);
  client.close();
  await once(client, 'close');
  const resumed = await connect({ key });
  assert.equal((await receive(resumed)).key, key);
  assert.equal(paired, 1);
  resumed.send(JSON.stringify({ type: 'send', text: ' Cześć ', session: 'one', context: 'chosen', mode: 'code' }));
  resumed.send(JSON.stringify({ type: 'leave' }));
  await once(resumed, 'close');
  assert.deepEqual(calls, [{ type: 'read' }, { type: 'read' }, { type: 'send', session: 'one', context: 'chosen', text: 'Cześć' }]);
});

test('mobile: encrypted LAN pairing, replay rejection and tunnel fallback', { timeout: 5000 }, async t => {
  const { randomBytes } = require('node:crypto');
  const { wire } = require('../mobile/wire.js');
  const host = mobileServer(() => {}, local => assert.equal(local, true), null, '127.0.0.1');
  t.after(() => host.close());
  await once(host.server, 'listening');
  await new Promise(resolve => setImmediate(resolve));
  const { port, shared } = host.lan;
  const client = new WebSocket('ws://127.0.0.1:' + port + '/mobile');
  const box = wire(shared, randomBytes(16), false);
  box.accept(String((await once(client, 'message'))[0]));
  client.send(box.hello);
  const frame = box.seal(JSON.stringify({ ticket: host.ticket }));
  client.send(frame);
  const { key } = JSON.parse(box.open(String((await once(client, 'message'))[0])));
  host.publish({ title: 'Cześć 🌎' });
  assert.equal(JSON.parse(box.open(String((await once(client, 'message'))[0]))).title, 'Cześć 🌎');
  client.send(frame);
  await once(client, 'close');
  const fallback = new WebSocket('ws://127.0.0.1:' + host.server.address().port + '/mobile');
  await once(fallback, 'open');
  fallback.send(JSON.stringify({ key }));
  assert.equal(JSON.parse((await once(fallback, 'message'))[0]).key, key);
});

test('mobile renderer keeps its own open chat, never moves the desktop and rejects stale sends and private sessions', async () => {
  const first = { title: 'First', updatedAt: 1 };
  const second = { title: 'Second', updatedAt: 2, mode: 'code', codeMode: 'review', messages: [{ role: 'assistant', content: 'Second' }] };
  const hidden = { title: 'Private', incognito: true };
  const sent = [], replies = [], conversations = [first, second, hidden];
  let receive;
  const state = {
    window: { relayMobile: { listen: callback => { receive = callback; }, publish: msg => replies.push(msg) } },
    crypto: require('node:crypto'), conversations, currentConversation: first, defaultTitle: 'New chat',
    selectedProvider: 'codex', selectedModel: 'test', incognitoActive: false, activeTurn: null,
    composer: { dataset: { mode: 'code' } }, agentMode: { value: 'review' }, settingsControls: { 'default-code-mode': { value: 'review' } },
    hasMessages: () => true, conversationState: () => '', conversationDevice: () => ({ kind: 'desktop', name: 'PC' }), currentHistory: () => [{ role: 'assistant', content: state.currentConversation.title }],
    rememberedModel: () => null,
    selectConversation: () => { throw Error('the phone must not switch the computer'); },
    promptField: { value: 'typed on the computer' }, attachedFiles: new Set(), pendingNotes: new Set(), silentNext: false,
    hiddenForNext: '', replyTarget: null,
    submitPrompt: async options => {
      sent.push(options);
      if (options.remote) { options.remote.conversation.turn = { id: 't' }; if (!conversations.includes(options.remote.conversation)) conversations.push(options.remote.conversation); }
    },
  };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../src/renderer/mobile.js'), 'utf8'), state);
  receive({ type: 'sessions' });
  const [b, a] = replies.pop().sessions;
  assert.equal(b.title, 'Second');
  assert.equal(a.title, 'First');
  receive({ type: 'read' });
  const { session } = replies.pop();
  assert.equal(session, a.id);

  receive({ type: 'select', session, target: b.id });
  const picked = replies.pop();
  assert.equal(picked.session, b.id);
  assert.equal(picked.rows[0].text, 'Second');
  assert.equal(state.currentConversation, first);
  receive({ type: 'send', session, context: picked.context, text: 'wrong session' });
  assert.ok(replies.pop().error);
  second.codeMode = 'auto';
  receive({ type: 'send', session: b.id, context: picked.context, text: 'wrong permissions' });
  assert.ok(replies.pop().error);
  receive({ type: 'read' });
  replies.length = 0;
  receive({ type: 'read' });
  const fresh = replies.pop().context;
  receive({ type: 'send', session: b.id, context: fresh, text: 'correct' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].remote.conversation, second);
  assert.equal(sent[0].remote.text, 'correct');
  assert.equal(state.promptField.value, 'typed on the computer');

  // A new chat on the phone is nothing on the computer until something is written in it.
  replies.length = 0;
  receive({ type: 'new', session: b.id });
  const blank = replies.pop();
  assert.notEqual(blank.session, b.id);
  assert.equal(blank.rows.length, 0);
  assert.equal(conversations.length, 3);
  assert.equal(state.currentConversation, first);

  state.currentConversation = hidden;
  receive({ type: 'sessions' });
  assert.equal(replies.pop().locked, true);
});

test('mobile: text-only clients stay pinned to their first session, partial metadata is rejected', { timeout: 5000 }, async t => {
  const calls = [];
  const host = mobileServer(req => calls.push(req), () => {});
  t.after(() => host.close());
  await once(host.server, 'listening');
  const ws = new WebSocket('ws://127.0.0.1:' + host.server.address().port + '/mobile');
  await once(ws, 'open');
  async function exchange(data) {
    ws.send(JSON.stringify(data));
    return JSON.parse((await once(ws, 'message'))[0]);
  }
  await exchange({ ticket: host.ticket });
  for (const session of ['one', 'two']) {
    host.publish({ session, context: session + '-model', rows: [] });
    await once(ws, 'message');
  }
  ws.send(JSON.stringify({ type: 'send', text: 'Witaj' }));
  ws.send(JSON.stringify({ type: 'read' }));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(calls[1], { type: 'send', text: 'Witaj', session: 'one', context: 'one-model' });
  assert.match((await exchange({ type: 'send', text: 'test', session: 'two' })).error, /modelu/);
  assert.equal(calls.filter(item => item.type === 'send').length, 1);
});

test('mobile: reports device, usage requests, live updates and final transcript without replaying history', { timeout: 5000 }, async t => {
  const calls = [], events = [];
  const host = mobileServer(req => calls.push(req), () => {}, null, undefined, state => events.push(state));
  t.after(() => host.close());
  await once(host.server, 'listening');
  const ws = new WebSocket('ws://127.0.0.1:' + host.server.address().port + '/mobile');
  await once(ws, 'open');
  const receive = async () => JSON.parse((await once(ws, 'message'))[0]);
  ws.send(JSON.stringify({ ticket: host.ticket, device: 'POCO X6 Pro' }));
  await receive();
  assert.equal(events[0].device, 'POCO X6 Pro');
  assert.equal(events[0].connected, true);
  ws.send(JSON.stringify({ type: 'usage' }));
  const initial = { session: 'one', turn: 'work', busy: true, rows: [
    { role: 'user', text: 'Question' }, { role: 'assistant', text: '', work: { phase: 'Thinking…' } },
  ] };
  host.publish(initial);
  assert.deepEqual(await receive(), initial);
  const live = { role: 'assistant', text: 'partial', work: { phase: 'Writing…' } };
  host.publish({ session: 'one', turn: 'work', live });
  assert.deepEqual((await receive()).live, live);
  host.publish({ ...initial, rows: [initial.rows[0], live] });
  assert.deepEqual(await receive(), { alive: true });
  host.publish({ session: 'one', busy: false, rows: [initial.rows[0], { role:'assistant', text:'done' }] });
  assert.equal((await receive()).rows[1].text, 'done');
  // Pairing also asks the desktop to mark the chat as read, so the usage request is one of the calls, not necessarily the last.
  for (let wait = 0; wait < 40 && !calls.some(call => call.type === 'usage'); wait++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(calls.filter(call => call.type === 'usage'), [{ type: 'usage' }]);
  assert.ok(events[0].sent > 0);
});

test('mobile: all desktop themes have a corresponding mobile palette', () => {
  const html = require('node:fs').readFileSync(require.resolve('../src/renderer/index.html'), 'utf8');
  const options = html.match(/<select id="app-theme">([\s\S]+?)<\/select>/)[1];
  const palettes = require('../mobile/themes.json');
  assert.deepEqual(Object.keys(palettes).sort(), [...options.matchAll(/value="([^"]+)"/g)].map(m => m[1]).sort());
  for (const palette of Object.values(palettes)) {
    for (const token of ['bg','text','muted','accent','card','ink','line','bubble']) assert.match(palette[token], /^#[a-f0-9]{6}$/i);
    assert.notEqual(palette.bg, palette.text);
  }
});

test('mobile: approvals and answers to the AI\'s questions are accepted only in their exact shape', { timeout: 5000 }, async t => {
  const calls = [];
  const host = mobileServer(req => calls.push(req), () => {}, null, undefined, () => {});
  t.after(() => host.close());
  await once(host.server, 'listening');
  const ws = new WebSocket('ws://127.0.0.1:' + host.server.address().port + '/mobile');
  await once(ws, 'open');
  const receive = async () => JSON.parse((await once(ws, 'message'))[0]);
  ws.send(JSON.stringify({ ticket: host.ticket, device: 'Phone' }));
  await receive();
  host.publish({ session: 's1', context: 'c', rows: [] });
  await receive();
  const send = async message => { ws.send(JSON.stringify({ session: 's1', ...message })); await new Promise(resolve => setTimeout(resolve, 200)); };
  await send({ type: 'approve', id: 'a1', allowed: true });
  await send({ type: 'approve', id: 'a1', allowed: 'yes' });
  await send({ type: 'answer', id: 'q1', answers: { 'Which?': 'One', 'Many?': ['A', 'B'] } });
  await send({ type: 'answer', id: 'q1', answers: { 'Which?': 5 } });
  await send({ type: 'answer', id: 'q1', answers: {} });
  await send({ type: 'answer', id: 'q1', skipped: true });
  const kinds = calls.filter(call => call.type === 'approve' || call.type === 'answer');
  assert.deepEqual(kinds, [
    { type: 'approve', session: 's1', id: 'a1', allowed: true },
    { type: 'answer', session: 's1', id: 'q1', answers: { 'Which?': 'One', 'Many?': ['A', 'B'] } },
    { type: 'answer', session: 's1', id: 'q1', skipped: true },
  ]);
});

test('mobile: Android camera permission is not blocked and image QR uses top-level scanFromURLAsync', () => {
  const fs = require('node:fs');
  const appConfig = JSON.parse(fs.readFileSync(require.resolve('../mobile/app.json'), 'utf8'));
  const pickerPlugin = (appConfig.expo?.plugins ?? []).find((entry) => Array.isArray(entry) && entry[0] === 'expo-image-picker');
  assert.ok(pickerPlugin, 'expo-image-picker plugin must exist');
  assert.notEqual(pickerPlugin[1]?.cameraPermission, false);
  const blocked = appConfig.expo?.android?.blockedPermissions ?? [];
  assert.equal(blocked.includes('android.permission.CAMERA'), false);
  const appSource = fs.readFileSync(require.resolve('../mobile/App.js'), 'utf8');
  assert.match(appSource, /\bscanFromURLAsync\b/);
  assert.doesNotMatch(appSource, /\bCameraView\.scanFromURLAsync\b/);
});
