// The phone opens another chat, starts one and writes in both: the computer's chat, message box and tabs stay as they were.
// The model is replaced by a stand-in here, so nothing is sent to any provider.
module.exports = async ({ win, js, until, wait, assert, shot }) => {
  const ipc = win.webContents.ipc;
  const states = [];
  ipc.on('mobile:state', (_event, state) => states.push(state));
  let release;
  ipc.removeHandler('ai:chat');
  ipc.handle('ai:chat', (_event, request) => new Promise((resolve) => {
    release = () => resolve({ content: 'Answer to: ' + request.messages.at(-1).promptText, label: request.model });
  }));
  ipc.removeHandler('ai:title');
  ipc.handle('ai:title', () => null);

  const phone = async (request, what, match) => {
    const from = states.length;
    win.webContents.send('mobile:request', request);
    for (let i = 0; i < 100; i++) {
      await wait(100);
      const found = states.slice(from).find(match);
      if (found) return found;
    }
    throw new Error('The phone got no ' + what + ': ' + JSON.stringify(states.slice(from)).slice(0, 600));
  };
  const chatOf = (session) => (state) => state.session === session && state.rows;

  await wait(9000);   // the providers are looked up first; a model chosen late would look like a change
  await js(`window.other = { title: 'Other chat', updatedAt: 1, mode: 'code', codeMode: 'review', assignedModel: { provider: 'codex', model: 'scenario-model' },
    messages: [{ role: 'user', content: 'Old question' }, { role: 'assistant', content: 'Old answer' }], chatMessages: [] };
    conversations.push(window.other); renderConversations(); window.mine = currentConversation; promptField.value = 'typed on the computer'; updateComposer();`);
  const desktop = () => js(`JSON.stringify([currentConversation === window.mine, promptField.value, chatLog.children.length, chatLog.hidden, window.relayTabs.model.tabs.length, Boolean(activeTurn), selectedModel])`);
  const before = await desktop();

  const { sessions } = await phone({ type: 'sessions' }, 'list', (state) => state.sessions);
  const target = sessions.find((entry) => entry.title === 'Other chat').id;
  const current = await phone({ type: 'read' }, 'chat', (state) => state.rows);
  const picked = await phone({ type: 'select', session: current.session, target }, 'other chat', chatOf(target));
  assert.deepEqual(picked.rows.map((row) => row.text), ['Old question', 'Old answer']);
  assert.equal(await desktop(), before, 'opening a chat on the phone moves nothing on the computer');

  await wait(1500);   // the effort levels of the model arrive a moment later, and the phone gets them
  const latest = await phone({ type: 'read' }, 'chat again', chatOf(target));
  const answering = await phone({ type: 'send', session: target, context: latest.context, text: 'Hello from the phone' }, 'running reply', (state) => state.session === target && state.busy);
  assert.equal(answering.rows.at(-2).text, 'Hello from the phone');
  assert.equal(await desktop(), before, 'writing to it moves nothing either');
  for (let i = 0; i < 50 && !release; i++) await wait(100);
  release(); release = null;
  await until('!window.other.turn && window.other.messages.length === 4', 'the reply in that chat');
  const done = await phone({ type: 'read' }, 'finished chat', chatOf(target));
  assert.equal(done.rows.at(-1).text, 'Answer to: Hello from the phone');
  assert.equal(await desktop(), before, 'the finished reply moves nothing');

  const blank = await phone({ type: 'new', session: target }, 'new chat', (state) => state.rows && state.session !== target);
  assert.equal(blank.rows.length, 0);
  assert.equal(await js('conversations.length'), 2, 'an empty chat of the phone is not on the computer');
  await phone({ type: 'send', session: blank.session, context: blank.context, text: 'First in a new chat' }, 'running reply', (state) => state.session === blank.session && state.busy);
  assert.equal(await desktop(), before, 'a new chat moves nothing');

  // Opened on the computer while the reply is still being written, the chat shows the message and its reply.
  for (let i = 0; i < 50 && !release; i++) await wait(100);
  await js(`window.fresh = conversations.find((entry) => entry.id === '${blank.session}'); selectConversation(window.fresh)`);
  assert.match(await js('chatLog.textContent'), /First in a new chat/);
  release(); release = null;
  await until('!window.fresh.turn && chatLog.textContent.includes("Answer to: First in a new chat")', 'the reply on the screen');
  assert.equal(await js('chatLog.querySelectorAll(".chat-message").length'), 2);
  await js('selectConversation(window.other)');
  assert.equal(await js('chatLog.querySelectorAll(".chat-message").length'), 4);
  await shot('phone-chat');
};
