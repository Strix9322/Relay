const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { runTool, toolsFor } = require('../src/main/agent-tools.cjs');
const { officeToolNames, officeToolDefinitions } = require('../src/main/office-tools.cjs');

const call = (name, args) => ({ function: { name, arguments: args } });
function context(overrides = {}) {
  const sent = [];
  const reports = [];
  const workspace = { root: path.resolve('C:/work'), target: async (relative) => ({ target: path.resolve('C:/work', relative) }) };
  return {
    sent, reports,
    context: {
      mode: 'auto', commandMode: 'auto', report: (entry) => reports.push(entry), approve: async () => true, signal: new AbortController().signal,
      workspace, getWorkspace: () => workspace, tabsUi: { office: async (request) => { sent.push(request); return { ok: true, id: 'doc-1' }; } }, ...overrides,
    },
  };
}

test('the spreadsheet tools are offered when the window can answer, in every mode', () => {
  for (const mode of ['chat', 'plan', 'ask', 'review', 'auto']) {
    const names = toolsFor(mode, { office: true }).map(({ function: { name } }) => name);
    for (const name of officeToolNames) assert.ok(names.includes(name), mode + ' ' + name);
    assert.ok(!toolsFor(mode, {}).some(({ function: { name } }) => officeToolNames.includes(name)), mode + ' without the window');
  }
  assert.equal(officeToolDefinitions.length, officeToolNames.length);
});

test('a read goes to the window as it is', async () => {
  const { context: ctx, sent, reports } = context();
  const result = await runTool(call('sheet_read', { range: 'A1:B2' }), ctx);
  assert.deepEqual(sent, [{ range: 'A1:B2', action: 'sheet_read' }]);
  assert.equal(result.ok, true);
  assert.match(reports[0].label, /Spreadsheet/);
});

test('changing a spreadsheet is not allowed in Plan and Ask, reading is', async () => {
  for (const mode of ['plan', 'ask']) {
    const { context: ctx, sent } = context({ mode, commandMode: mode });
    assert.match((await runTool(call('sheet_write', { values: [[1]] }), ctx)).error, /Chat, Review or Auto/);
    await runTool(call('office_list', {}), ctx);
    assert.deepEqual(sent.map((request) => request.action), ['office_list']);
  }
});

test('saving needs an .xlsx path inside the workspace and asks first outside Auto', async () => {
  const asked = [];
  const { context: ctx, sent } = context({ commandMode: 'review', approve: async (request) => { asked.push(request.title); return false; } });
  assert.match((await runTool(call('office_save', { path: 'notes.txt' }), ctx)).error, /\.xlsx/);
  assert.deepEqual(await runTool(call('office_save', { path: 'out/report.xlsx' }), ctx), { denied: true });
  assert.deepEqual(asked, ['Save file']);
  assert.equal(sent.length, 0);
  const auto = context();
  await runTool(call('office_save', { doc: 'Budget', path: 'out/report.xlsx' }), auto.context);
  assert.deepEqual(auto.sent, [{ action: 'save_to', doc: 'Budget', path: path.resolve('C:/work', 'out/report.xlsx') }]);
});

test('documents and presentations go through the same checks', async () => {
  for (const mode of ['plan', 'ask']) {
    const { context: ctx, sent } = context({ mode, commandMode: mode });
    for (const name of ['doc_write', 'doc_edit', 'doc_page', 'doc_create', 'slide_add', 'slide_edit', 'slide_create', 'sheet_chart']) assert.match((await runTool(call(name, {}), ctx)).error, /Chat, Review or Auto/);
    await runTool(call('doc_read', {}), ctx);
    await runTool(call('slide_read', {}), ctx);
    assert.deepEqual(sent.map((request) => request.action), ['doc_read', 'slide_read']);
  }
  const { context: ctx, sent, reports } = context();
  const made = await runTool(call('doc_create', { title: 'Offer', content: '# Offer', path: 'out/offer.docx' }), ctx);
  assert.equal(made.saved, 'out/offer.docx');
  assert.deepEqual(sent, [{ title: 'Offer', content: '# Offer', action: 'doc_create' }, { action: 'save_to', doc: 'doc-1', path: path.resolve('C:/work', 'out/offer.docx') }]);
  assert.match(reports[0].label, /Document · Created Document/);
  assert.match((await runTool(call('slide_create', { title: 'x', slides: [], path: 'x.docx' }), ctx)).error, /\.pptx/);
});

test('every office tool belongs to the office group', () => {
  const { groupOf } = require('../src/main/tool-groups.cjs');
  for (const name of officeToolNames) assert.equal(groupOf(name), 'office', name);
});
