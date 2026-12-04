'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createTabModel } = require('../src/renderer/tab-model.js');
const {
  design3dInstructions,
  defaultStarterScene,
  evalParamExpr,
  applyScenePatch,
} = require('../src/main/design3d-tools.cjs');

test('design3d viewer joins a chat or code tab; PCB Design too', () => {
  const model = createTabModel();
  const chat = model.add('chat', { conv: { id: 'c1' } });
  const studio = model.add('design3d', { designId: 'd1' });
  const board = model.add('pcb', { designId: 'p1' });

  assert.equal(model.merge(studio.id, chat.id).ok, true);
  assert.deepEqual(model.layout(chat).panel.kind, 'design3d');
  assert.equal(model.merge(board.id, chat.id).ok, false); // a view holds two tabs
  const code = model.add('code', { conv: { id: 'c3' } });
  assert.equal(model.merge(board.id, code.id).ok, true);
  model.ungroup(board.id);

  // The pairs come back as they were saved.
  model.load([
    { kind: 'chat', group: 'g1', conv: { id: 'c1' } },
    { kind: 'design3d', group: 'g1', designId: 'd1' },
    { kind: 'chat', group: 'g2', conv: { id: 'c2' } },
    { kind: 'pcb', group: 'g2', designId: 'p1' },
  ], 1);
  assert.ok(model.tabs[0].group && model.tabs[0].group === model.tabs[1].group);
  assert.ok(model.tabs[2].group && model.tabs[2].group === model.tabs[3].group);
});

test('evalParamExpr safely evaluates arithmetic, ternary, parameters, and math functions without eval', () => {
  assert.equal(evalParamExpr('$height * 0.5 + 0.25', { height: 2 }), 1.25);
  assert.equal(evalParamExpr('$lampOn ? $intensity * 2 : 0.05', { lampOn: true, intensity: 3 }), 6);
  assert.equal(evalParamExpr('$lampOn ? $intensity * 2 : 0.05', { lampOn: false, intensity: 3 }), 0.05);
  assert.equal(evalParamExpr('clamp(15, 0, 10)', {}), 10);
  assert.ok(Math.abs(evalParamExpr('sin(pi / 2)', {}) - 1) < 1e-9);
  assert.equal(evalParamExpr('10 / 0', {}), 0);
});

test('defaultStarterScene and applyScenePatch produce valid multi-part scenes', () => {
  const base = defaultStarterScene();
  assert.ok(base.parts.length >= 3);
  assert.ok(base.controls.length >= 3);
  assert.ok(design3dInstructions().includes('roundedBox'));

  const patched = applyScenePatch(base, {
    title: 'Updated Lamp',
    environment: 'dramatic',
    materials: { chrome: { color: '#ffffff', metalness: 1, roughness: 0.1 } },
    upsertParts: [{ id: 'extra-pin', name: 'Pin', type: 'sphere', radius: 0.05, material: 'chrome' }],
    removePartIds: ['cord'],
  });
  assert.equal(patched.title, 'Updated Lamp');
  assert.equal(patched.environment, 'dramatic');
  assert.ok(patched.materials.chrome);
  assert.ok(patched.parts.some((p) => p.id === 'extra-pin'));
  assert.ok(!patched.parts.some((p) => p.id === 'cord'));
});
