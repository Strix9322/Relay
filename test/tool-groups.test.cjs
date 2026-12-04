const test = require('node:test');
const assert = require('node:assert/strict');
const { groupInfo, groupOf, cleanGroups, applyGroups, loadGroups, loadToolsTool } = require('../src/main/tool-groups.cjs');
const { toolsFor } = require('../src/main/agent-tools.cjs');

const all = () => toolsFor('auto', { commandMode: 'auto', autoMemory: true, whiteboard: true, vm: true, ui: true, images: true, generators: [{ id: 'x', name: 'x' }], defaultGenerator: 'x' });
const names = (tools) => tools.map((tool) => tool.function.name);

test('every optional tool belongs to a known group', () => {
  for (const name of names(all())) {
    const group = groupOf(name);
    if (group) assert.ok(Object.hasOwn(groupInfo, group), `${name} -> ${group}`);
  }
  for (const [name, group] of [['search_web', 'web'], ['fetch_url', 'web'], ['show_web_images', 'web'], ['browser_click', 'browser'], ['show_visual', 'canvas'],
    ['show_image', 'canvas'], ['show_video', 'canvas'], ['generate_image', 'images'], ['whiteboard_draw', 'whiteboard'], ['vm_run', 'machine'], ['vm_power', 'machine'], ['relay_panel', 'relay_panel']]) {
    assert.equal(groupOf(name), group, name);
  }
});

test('the basics are never grouped', () => {
  for (const name of ['list_files', 'read_file', 'search_files', 'write_file', 'replace_text', 'run_command', 'start_process', 'remember_fact', 'forget_fact', 'mcp_call_tool', 'load_tools']) {
    assert.equal(groupOf(name), undefined, name);
  }
});

test('a lazy first request offers the basics and load_tools only', () => {
  const offered = all();
  const { tools, unloaded } = applyGroups(offered, new Set(), true);
  const shown = names(tools);
  assert.equal(shown.at(-1), 'load_tools');
  assert.ok(shown.includes('read_file') && shown.includes('run_command') && shown.includes('remember_fact'));
  for (const name of shown.slice(0, -1)) assert.equal(groupOf(name), undefined, name);
  assert.deepEqual(unloaded.toSorted(), ['browser', 'canvas', 'images', 'machine', 'relay_panel', 'web', 'whiteboard']);
  assert.ok(JSON.stringify(tools).length < JSON.stringify(offered).length / 3, 'the first request is much smaller');
});

test('loaded groups come back with their tools and load_tools lists only what is left', () => {
  const loaded = new Set(['web']);
  const { tools, unloaded } = applyGroups(all(), loaded, true);
  assert.ok(names(tools).includes('search_web'));
  assert.ok(!names(tools).includes('browser_open'));
  assert.ok(!unloaded.includes('web'));
  const description = tools.at(-1).function.description;
  assert.ok(!description.includes('web (') && description.includes('browser ('));
});

test('with everything loaded, or lazy loading off, load_tools disappears and nothing is hidden', () => {
  const offered = all();
  assert.deepEqual(names(applyGroups(offered, new Set(Object.keys(groupInfo)), true).tools), names(offered));
  const off = applyGroups(offered, new Set(), false);
  assert.equal(off.tools, offered);
  assert.deepEqual(off.unloaded, []);
});

test('loadGroups accepts known names once and ignores everything else', () => {
  const loaded = new Set();
  assert.deepEqual(loadGroups(loaded, ['web', 'web', 'nope', 7, null, '__proto__']), ['web']);
  assert.deepEqual(loadGroups(loaded, ['web']), []);
  assert.deepEqual([...loaded], ['web']);
  assert.deepEqual(loadGroups(loaded, 'browser'), []); // not an array
  assert.deepEqual(cleanGroups(undefined), []);
});

test('load_tools only offers the groups that are still unloaded', () => {
  const definition = loadToolsTool(['browser', 'machine']);
  assert.deepEqual(definition.function.parameters.properties.groups.items.enum, ['browser', 'machine']);
});
