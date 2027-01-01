const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

// agent-tools pulls in Electron-only modules; a stub is enough to read its tool lists.
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => require('node:os').tmpdir() }, shell: {}, nativeImage: {} };
  return load.call(this, request, ...rest);
};
const { runTool, toolsFor } = require('../src/main/agent-tools.cjs');
Module._load = load;

const names = (mode) => toolsFor(mode).map((tool) => tool.function.name);

test('Relay panel events use short action labels', async () => {
  const labels = [];
  const context = {
    mode: 'auto',
    signal: new AbortController().signal,
    report: (event) => labels.push(event.label),
    ui: { panel: async () => ({ ok: true }) },
  };
  for (const action of ['open', 'close']) {
    await runTool({ function: { name: 'relay_panel', arguments: { panel: 'vm', action } } }, context);
  }
  assert.deepEqual(labels, ['Using Relay · Opened VM Panel', 'Using Relay · Closed VM Panel']);
});

test('Chat mode can search, read pages and drive the Relay browser', () => {
  const chat = names('chat');
  assert.ok(chat.includes('search_web'));
  assert.ok(chat.includes('fetch_url'));
  assert.ok(chat.includes('browser_open'));
  assert.ok(chat.includes('browser_read'));
  assert.ok(chat.includes('show_visual'), 'Chat can draw visuals');
});

test('Chat mode gets the whiteboard tool when a board is open', () => {
  assert.ok(toolsFor('chat', { whiteboard: true }).some((tool) => tool.function.name.includes('whiteboard')));
  assert.ok(!toolsFor('chat').some((tool) => tool.function.name.includes('whiteboard')));
});

test('Chat mode still has no files, commands or edits', () => {
  const chat = names('chat');
  for (const forbidden of ['run_command', 'write_file', 'edit_file', 'read_file', 'list_dir', 'start_process', 'show_video']) {
    assert.ok(!chat.includes(forbidden), forbidden);
  }
});

test('show_video attaches a workspace video by reference and rejects unsupported files', async () => {
  const root = path.resolve('workspace');
  const filename = 'Scene render.mp4';
  const attached = [];
  const workspace = {
    target: async (name) => ({
      target: path.join(root, name),
      stat: { size: name === 'empty.webm' ? 0 : 1000, isFile: () => true },
    }),
  };
  const context = {
    mode: 'auto', workspace, getWorkspace: () => workspace, signal: new AbortController().signal,
    showVideo: (video) => attached.push(video), report: () => {},
  };
  const call = (file) => runTool({ function: { name: 'show_video', arguments: { path: file } } }, context);
  assert.deepEqual(await call(filename), { attached: true, name: filename });
  assert.deepEqual(attached, [{ path: path.join(root, filename), name: filename, mime: 'video/mp4' }]);
  assert.match((await call('scene.blend')).error, /MP4 or WebM/);
  assert.match((await call('empty.webm')).error, /nonempty/);
  assert.equal(attached.length, 1);
});

test('VM tools: Plan and Ask may only look, Review and Auto may work, Chat has none', () => {
  const vmNames = (mode) => toolsFor(mode, { vm: true }).map((tool) => tool.function.name).filter((name) => name.startsWith('vm_'));
  assert.deepEqual(vmNames('plan'), ['vm_list', 'vm_read', 'vm_screenshot']);
  assert.deepEqual(vmNames('ask'), ['vm_list', 'vm_read', 'vm_screenshot']);
  for (const mode of ['review', 'auto']) {
    for (const name of ['vm_power', 'vm_run', 'vm_write', 'vm_upload', 'vm_download']) assert.ok(vmNames(mode).includes(name), mode + ' ' + name);
  }
  assert.deepEqual(vmNames('chat'), []);
  assert.deepEqual(toolsFor('auto').map((tool) => tool.function.name).filter((name) => name.startsWith('vm_')), [], 'no VM tools without a VM');
});

test('VM screen tools: looking is allowed everywhere, pressing and clicking only in Review and Auto', () => {
  const names = (mode) => toolsFor(mode, { vm: true }).map((tool) => tool.function.name);
  for (const mode of ['plan', 'ask', 'review', 'auto']) assert.ok(names(mode).includes('vm_screenshot'), mode);
  for (const name of ['vm_type', 'vm_key', 'vm_click', 'vm_move', 'vm_drag', 'vm_mouse', 'vm_scroll']) {
    assert.ok(!names('plan').includes(name) && !names('ask').includes(name), name + ' is not offered in Plan and Ask');
    assert.ok(names('review').includes(name) && names('auto').includes(name), name + ' is offered in Review and Auto');
  }
});

test('Task list: a full list first, then only the numbers that changed', async () => {
  const shown = [];
  const context = { mode: 'auto', signal: new AbortController().signal, report: (event) => shown.push(event.todos) };
  const call = (args) => runTool({ function: { name: 'update_tasks', arguments: args } }, context);
  assert.match((await call({ completed: [1] })).error, /complete list/);
  await call({ tasks: [{ content: 'A', status: 'in_progress' }, { content: 'B', status: 'pending' }, { content: 'C', status: 'pending' }] });
  assert.equal((await call({ completed: [1], current: 2 })).completed, 1);
  assert.deepEqual(shown.at(-1).map((item) => item.status), ['completed', 'in_progress', 'pending']);
  assert.match((await call({ completed: [4] })).error, /no task number 4/);
  await call({ completed: [2, 3] });
  assert.deepEqual(shown.at(-1).map((item) => item.status), ['completed', 'completed', 'completed']);
  assert.equal(shown[0][0].status, 'in_progress', 'an earlier report does not change');
});

test('Computer Use names every kind of action in a call, never "undefined"', async () => {
  const labels = [];
  const context = { mode: 'auto', signal: new AbortController().signal, report: (event) => labels.push(event.label), computer: { run: async (args) => ({ app: args.app }) } };
  const call = (args) => runTool({ function: { name: 'relay_computer', arguments: args } }, context);
  await call({ actions: [{ action: 'click', x: 1, y: 1 }, { action: 'click', x: 2, y: 2 }, { action: 'type', text: 'a' }, { action: 'key', key: 'enter' }] });
  await call({ actions: [{ action: 'open_app', app: 'Notepad' }, { action: 'key', key: 'ctrl+n' }] });
  await call({ action: 'open_app', app: 'Calculator' });
  await call({});
  assert.deepEqual(labels, ['Computer Use · Clicked, Typed, Pressed a key', 'Computer Use · Opened Notepad, Pressed a key', 'Computer Use · Opened Calculator', 'Computer Use · Viewed desktop']);
});

test('Chat mode offers Code mode only when asked to, and the offer reaches the page', async () => {
  const { toolsFor, runTool } = require('../src/main/agent-tools.cjs');
  const has = (options) => toolsFor('chat', options).some((tool) => tool.function.name === 'suggest_code_mode');
  assert.ok(has({ codeSuggest: true }));
  assert.ok(!has({}));
  assert.ok(!toolsFor('auto', { codeSuggest: true }).some((tool) => tool.function.name === 'suggest_code_mode'));
  const call = { function: { name: 'suggest_code_mode', arguments: { reason: 'Editing a document' } } };
  for (const answer of [true, false]) {
    const asked = [];
    const context = { mode: 'chat', codeSuggest: true, report: () => {}, approve: async (action) => { asked.push(action); return answer; } };
    assert.equal((await runTool(call, context)).accepted, answer);
    assert.deepEqual(asked, [{ kind: 'code-mode', title: 'Continue in Code mode', subject: 'Editing a document' }]);
    assert.ok((await runTool(call, context)).error, 'asked once in a turn');
  }
  assert.ok((await runTool(call, { mode: 'chat', report: () => {} })).error);
});

test('whiteboard_draw places local workspace images (path or local url) and last_generated onto the board', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-wb-img-'));
  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const filePath = path.join(dir, 'smiley.png');
  fs.writeFileSync(filePath, tinyPng);
  const received = [];
  const workspace = {
    root: dir,
    async target(rel) {
      const target = path.resolve(dir, rel);
      return { target, stat: fs.statSync(target) };
    },
  };
  const context = {
    mode: 'auto',
    workspace,
    signal: new AbortController().signal,
    report: () => {},
    whiteboard: async (args) => { received.push(args); return { ok: true, added: args.images?.length ?? 0, ids: ['img1'], items: 1 }; },
    referenceFor: async (kind) => (kind === 'last_generated' ? { data: tinyPng.toString('base64'), mime: 'image/png' } : null),
  };
  try {
    const res1 = await runTool({ function: { name: 'whiteboard_draw', arguments: { mode: 'add', pictures: [{ path: 'smiley.png', x: 10, y: 20, width: 200 }] } } }, context);
    assert.equal(res1.ok, true);
    assert.equal(received.at(-1).images.length, 1);
    assert.match(received.at(-1).images[0].src, /^data:image\/png;base64,/);

    const res2 = await runTool({ function: { name: 'whiteboard_draw', arguments: { mode: 'add', pictures: [{ url: filePath, caption: 'Smiley' }] } } }, context);
    assert.equal(res2.ok, true);
    assert.equal(received.at(-1).images.length, 1);
    assert.equal(received.at(-1).images[0].caption, 'Smiley');

    const res3 = await runTool({ function: { name: 'whiteboard_draw', arguments: { mode: 'add', pictures: [{ source: 'last_generated', width: 300 }] } } }, context);
    assert.equal(res3.ok, true);
    assert.equal(received.at(-1).images.length, 1);
    assert.match(received.at(-1).images[0].src, /^data:image\/png;base64,/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ask_user is available in chat and code modes, normalizes questions, and supports skipping', async () => {
  for (const mode of ['chat', 'plan', 'ask', 'review', 'auto']) {
    const names = toolsFor(mode).map((t) => t.function.name);
    assert.ok(names.includes('ask_user'), `ask_user missing in ${mode}`);
  }
  const seen = [];
  const baseCtx = { mode: 'auto', commandMode: 'auto', signal: new AbortController().signal, report: () => {} };

  // Multiple questions with mixed string/object options
  const answered = await runTool({
    function: {
      name: 'ask_user',
      arguments: {
        questions: [
          { question: 'Framework?', options: ['React', 'Vue', 'Svelte'] },
          { question: 'Styling?', options: [{ label: 'CSS' }, { label: 'Tailwind', description: 'Utility classes' }] },
        ],
      },
    },
  }, {
    ...baseCtx,
    askUser: async (payload) => {
      seen.push(payload);
      return { skipped: false, answers: { 'Framework?': 'React' } };
    },
  });
  assert.equal(seen[0].questions.length, 2);
  assert.equal(seen[0].questions[0].options[0].label, 'React');
  assert.equal(answered.answered, 1);
  assert.equal(answered.skipped_count, 1);
  assert.equal(answered.answers['Framework?'], 'React');

  // Skipped completely by the user
  const skipped = await runTool({
    function: { name: 'ask_user', arguments: { questions: [{ question: 'Format?', options: ['PDF', 'DOCX'] }] } },
  }, {
    ...baseCtx,
    askUser: async () => ({ skipped: true, answers: {} }),
  });
  assert.equal(skipped.skipped, true);
  assert.deepEqual(skipped.answers, {});
});

test('local light mode exposes only minimal coding tools with compact descriptions', () => {
  const autoNames = toolsFor('auto', { light: true, office: true, design3d: true, whiteboard: true, images: true, autoMemory: true }).map((t) => t.function.name);
  assert.deepEqual(autoNames.sort(), ['find_files', 'list_files', 'make_directory', 'read_file', 'replace_text', 'run_command', 'search_files', 'write_file']);
  const askNames = toolsFor('ask', { light: true, office: true, design3d: true }).map((t) => t.function.name);
  assert.deepEqual(askNames.sort(), ['find_files', 'list_files', 'read_file', 'search_files']);
  const chatNoWeb = toolsFor('chat', { light: true, web: false });
  assert.deepEqual(chatNoWeb, []);
  const chatWeb = toolsFor('chat', { light: true, web: true }).map((t) => t.function.name);
  assert.deepEqual(chatWeb.sort(), ['fetch_url', 'search_web']);
  for (const t of toolsFor('auto', { light: true })) {
    assert.ok(t.function.description.length <= 90, `light tool description too long: ${t.function.name}`);
  }
});
test('interactive visuals need a current request and do not replace browser work', async () => {
  const call = { function: { name: 'show_visual', arguments: { kind: 'interactive', html: '<button>Start simulation</button>' } } };
  const reports = [];
  const draw = userPrompt => runTool(call, { mode: 'chat', userPrompt, report: event => reports.push(event) });
  for (const prompt of ['Explain a parabola', 'Explain interactive simulations', 'Co to jest symulacja?', 'Narysuj wykres funkcji', 'Zrob gre w HTML i testuj w browser', 'Bez interaktywnej symulacji']) {
    assert.match((await draw(prompt)).error, /No interactive visual/);
  }
  assert.equal(reports.length, 0);
  assert.equal((await draw('Zrob interaktywna symulacje')).shown, true);
  assert.equal((await draw('Plot with sliders')).shown, true);
});
