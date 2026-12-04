'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { toolsFor, runTool } = require('../src/main/agent-tools.cjs');
const { design3dToolNames, design3dChatGuidance } = require('../src/main/design3d-tools.cjs');
const { groupOf, groupInfo } = require('../src/main/tool-groups.cjs');
const { panels } = require('../src/main/ui-tools.cjs');

test('design3d tools are registered in both chat and code modes and grouped under design3d', () => {
  assert.ok(design3dToolNames.includes('design3d_build'));
  assert.ok(design3dToolNames.includes('design3d_patch'));
  assert.ok(design3dToolNames.includes('design3d_read'));
  assert.ok(design3dToolNames.includes('design3d_look'));
  assert.ok(design3dChatGuidance.includes('design3d_build'));
  assert.ok(groupInfo.design3d);
  assert.ok(panels.includes('design3d'));

  for (const name of design3dToolNames) {
    assert.equal(groupOf(name), 'design3d');
  }

  for (const mode of ['chat', 'auto', 'review', 'ask', 'plan']) {
    const names = toolsFor(mode, { design3d: true }).map((t) => t.function.name);
    for (const toolName of design3dToolNames) {
      assert.ok(names.includes(toolName), `expected ${toolName} in ${mode} mode`);
    }
  }
});

test('runTool dispatches design3d_build to tabsUi.design3d with turnId and reports progress', async () => {
  const calls = [];
  const reports = [];
  const result = await runTool(
    { function: { name: 'design3d_build', arguments: { title: 'Test Cube', scene: { title: 'Test Cube', parts: [{ id: 'p1', type: 'box', size: [1, 1, 1] }] } } } },
    {
      mode: 'chat',
      turnId: 'turn-42',
      signal: new AbortController().signal,
      tabsUi: {
        design3d: async (payload) => {
          calls.push(payload);
          return { ok: true, written: true, id: 'd1', title: 'Test Cube', parts: 1 };
        },
      },
      report: (entry) => reports.push(entry),
    }
  );
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'build');
  assert.equal(calls[0].turnId, 'turn-42');
  assert.match(reports[0].label, /Using 3D Design · Built "Test Cube"/);
});

test('runTool blocks design3d_build in read-only ask/plan modes while allowing design3d_read', async () => {
  const ctx = {
    mode: 'ask',
    turnId: 'turn-1',
    signal: new AbortController().signal,
    tabsUi: { design3d: async () => ({ ok: true, title: 'Lamp', parts: 3 }) },
    report: () => {},
  };
  const blocked = await runTool({ function: { name: 'design3d_build', arguments: { scene: { parts: [] } } } }, ctx);
  assert.match(blocked.error, /Chat, Review or Auto/);
  const allowed = await runTool({ function: { name: 'design3d_read', arguments: {} } }, ctx);
  assert.equal(allowed.ok, true);
});

test('the scene and patch stay free objects in the tool schema, and the motion format is described', () => {
  const { design3dToolDefinitions } = require('../src/main/design3d-tools.cjs');
  for (const [name, description, properties] of design3dToolDefinitions) {
    for (const key of ['scene', 'patch']) if (properties[key]) assert.equal(properties[key].properties, undefined, name + ' ' + key);
    if (name === 'design3d_build' || name === 'design3d_patch') assert.ok(description.includes('sequences:[') && description.length < 2048, name + ' ' + description.length);
  }
});
