const test = require('node:test');
const assert = require('node:assert');
const craft = require('../src/renderer/design3d-craft.js');
const { design3dToolNames, design3dChatGuidance, design3dInstructions } = require('../src/main/design3d-tools.cjs');

// A fan is enough for the convex outlines used here.
const fan = (ring) => ring.slice(2).map((_, i) => [0, i + 1, i + 2]);
const square = (s) => [[-s, -s], [s, -s], [s, s], [-s, s]];
const volume = (list) => {
  let sum = 0;
  for (let i = 0; i < list.length; i += 9) {
    const [a, b, c, d, e, f, g, h, k] = list.slice(i, i + 9);
    sum += a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  }
  return sum / 6;
};

test('a loft is a closed solid facing outward, along every axis and in either winding', () => {
  for (const axis of ['x', 'y', 'z']) {
    for (const shape of [square(1), [...square(1)].reverse()]) {
      const triangles = craft.loftTriangles([{ at: 0, shape }, { at: 3, shape }], axis, fan);
      assert.ok(Math.abs(volume(triangles) - 12) < 1e-6, `${axis}: ${volume(triangles)}`);
    }
  }
});

test('a loft may close to a point, and sections may differ in point count', () => {
  const tip = [{ at: 0, shape: square(1) }, { at: 3, shape: square(0) }];
  assert.ok(Math.abs(volume(craft.loftTriangles(tip, 'x', fan)) - 4) < 1e-6);
  const mixed = craft.loftTriangles([{ at: 0, shape: square(1) }, { at: 1, shape: [[0, 1], [-1, -1], [1, -1]] }], 'x', fan);
  assert.ok(mixed.length && mixed.every(Number.isFinite));
  assert.deepEqual(craft.loftTriangles([{ at: 0, shape: square(1) }], 'x', fan), []);
});

test('finishes make height fields within range', () => {
  for (const [name, spec] of Object.entries(craft.finishes)) {
    const field = craft.heightField(spec, 64);
    assert.ok(field.every((v) => Number.isFinite(v) && v <= 1.001 && v >= 0), name);
  }
});

test('agents are told about the new tools', () => {
  assert.ok(design3dToolNames.includes('design3d_render'));
  for (const text of [design3dChatGuidance, design3dInstructions()]) for (const word of ['"loft"', '"boolean"', '"finish"']) assert.ok(text.includes(word), word);
});

test('the framing keeps every corner in view, and the backdrop colour survives tone mapping', () => {
  const corners = [[2, 0, 0], [-2, 0, 0], [0, 1, 0]];
  const distance = craft.fitDistance(corners, [0, 0, 1], [1, 0, 0], [0, 1, 0], 0.25, 2, 1);
  assert.equal(distance, 4);
  const before = craft.beforeToneMapping(0.05);
  assert.ok(before > 0 && before < 1);
});

test('the sun keeps inside the sky and points where its angles say', () => {
  assert.equal(craft.sunFor('studio'), null);
  assert.equal(craft.sunFor('sun').elevation, 50);
  const sun = craft.sunFor('sun', { azimuth: 450, elevation: -20 });
  assert.equal(sun.azimuth, 90);
  assert.equal(sun.elevation, 2);
  assert.ok(sun.direction[0] > 0.99 && Math.abs(sun.direction[2]) < 1e-6);
  const { applyScenePatch } = require('../src/main/design3d-tools.cjs');
  if (applyScenePatch) assert.deepEqual(applyScenePatch({ parts: [] }, { environment: 'sunset', sun: { elevation: 12 } }).sun, { elevation: 12 });
});

test('a wide thin part is the ground of its model; upright things are not flat', () => {
  assert.ok(craft.isGround([14, 0.2, 12], [14, 4.4, 12]));
  assert.ok(craft.isFlat([1.5, 0.01, 1]) && !craft.isGround([1.5, 0.01, 1], [14, 4, 12]));
  assert.ok(!craft.isFlat([0.6, 2.2, 0.6]));
  assert.ok(!craft.isGround([2, 0.5, 2], [2, 2, 2]));
});

test('rolling land is a ground too', () => {
  assert.ok(craft.isGround([64, 2, 64], [70, 8, 70]));
  assert.ok(!craft.isGround([10, 4, 10], [10, 8, 10]));
});

test('scattered copies stay in their area, differ, and repeat for the same seed', () => {
  const points = craft.scatterPoints({ count: 200, radius: 5, inner: 2, seed: 7, scale: [0.5, 1.5] });
  assert.equal(points.length, 200);
  assert.ok(points.every((p) => { const away = Math.hypot(p.x, p.z); return away <= 5 && away >= 2 && p.scale >= 0.5 && p.scale <= 1.5; }));
  assert.deepEqual(points, craft.scatterPoints({ count: 200, radius: 5, inner: 2, seed: 7, scale: [0.5, 1.5] }));
  assert.notDeepEqual(points, craft.scatterPoints({ count: 200, radius: 5, inner: 2, seed: 8, scale: [0.5, 1.5] }));
  assert.ok(craft.scatterPoints({ count: 50, size: [10, 2] }).every((p) => Math.abs(p.x) <= 5 && Math.abs(p.z) <= 1));
});
