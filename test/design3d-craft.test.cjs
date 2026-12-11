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

// ----- Sculpt: shapes melted into one solid -----
const meshVolume = (mesh) => {
  let sum = 0;
  const P = mesh.positions, I = mesh.indices;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    sum += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return sum / 6;
};

test('a sculpted sphere is a smooth closed solid facing outward with the right volume', () => {
  const mesh = craft.sculptMesh({ shapes: [{ type: 'sphere', radius: 1 }], resolution: 64 });
  assert.ok(mesh);
  const expected = (4 / 3) * Math.PI;
  assert.ok(Math.abs(meshVolume(mesh) - expected) / expected < 0.03, String(meshVolume(mesh)));
  // normals point outward from the centre
  for (let i = 0; i < mesh.positions.length; i += 3 * 37) {
    const dot = mesh.positions[i] * mesh.normals[i] + mesh.positions[i + 1] * mesh.normals[i + 1] + mesh.positions[i + 2] * mesh.normals[i + 2];
    assert.ok(dot > 0.9, 'normal ' + dot);
  }
});

test('shapes blend into one solid: bigger than the largest, smaller than the sum, and a cut removes volume', () => {
  const one = craft.sculptMesh({ shapes: [{ type: 'sphere', radius: 0.5, position: [-0.3, 0, 0] }], blend: 0.2, resolution: 64 });
  const two = craft.sculptMesh({ shapes: [{ type: 'sphere', radius: 0.5, position: [-0.3, 0, 0] }, { type: 'sphere', radius: 0.5, position: [0.3, 0, 0] }], blend: 0.2, resolution: 64 });
  const cut = craft.sculptMesh({ shapes: [{ type: 'sphere', radius: 0.5, position: [-0.3, 0, 0] }, { type: 'sphere', radius: 0.5, position: [0.3, 0, 0] }, { type: 'box', size: [2, 0.2, 2], op: 'subtract' }], blend: 0.05, resolution: 64 });
  assert.ok(meshVolume(two) > meshVolume(one) * 1.4 && meshVolume(two) < meshVolume(one) * 2.2);
  assert.ok(meshVolume(cut) < meshVolume(two) * 0.9);
});

test('limbs, ellipsoids, rotated boxes, mirrors and colours all build', () => {
  const mesh = craft.sculptMesh({
    mirror: 'z',
    shapes: [
      { type: 'ellipsoid', radii: [0.5, 0.3, 0.3], position: [0, 0.6, 0], _rgb: [1, 0, 0] },
      { type: 'limb', from: [0.3, 0.5, 0.15], to: [0.35, 0, 0.18], radiusFrom: 0.1, radiusTo: 0.05, _rgb: [0, 0, 1] },
      { type: 'roundedBox', size: [0.3, 0.2, 0.2], radius: 0.05, rotation: [0, 30, 0], position: [-0.4, 0.6, 0] },
    ],
    resolution: 56,
  });
  assert.ok(mesh.indices.length > 1000);
  assert.equal(mesh.colors.length, mesh.positions.length);
  // mirrored: there is solid on both sides of z = 0, and the whole thing is symmetric in z
  const zs = Array.from({ length: mesh.positions.length / 3 }, (_, i) => mesh.positions[i * 3 + 2]);
  assert.ok(Math.min(...zs) < -0.1 && Math.max(...zs) > 0.1);
  assert.ok(Math.abs(Math.min(...zs) + Math.max(...zs)) < 0.04);
  assert.ok(meshVolume(mesh) > 0);
});

test('every sculptable part type is accepted and bad input does not throw', () => {
  for (const type of ['sphere', 'box', 'roundedBox', 'capsule', 'cylinder', 'cone', 'torus']) {
    assert.ok(craft.isSculptable(type), type);
    assert.ok(craft.sculptMesh({ shapes: [{ type }], resolution: 32 }), type);
  }
  assert.equal(craft.sculptMesh({ shapes: [] }), null);
  assert.equal(craft.sculptMesh({}), null);
  assert.ok(craft.sculptMesh({ shapes: [null, { type: 'sphere', radius: 'nonsense' }, 5], resolution: 32 }));
});
