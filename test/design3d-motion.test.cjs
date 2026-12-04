'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, durationOf, createPlayer, check } = require('../src/renderer/design3d-motion.js');
const { applyScenePatch } = require('../src/main/design3d-tools.cjs');

test('motion keys start from the built pose and ease between times', () => {
  const keys = [{ t: 1, position: [2, 0, 0], ease: 'linear' }, { t: 2, position: [0, 0, 0] }, { t: 2, visible: false }];
  assert.deepEqual(sample(keys, 'position', 0), [0, 0, 0]);
  assert.deepEqual(sample(keys, 'position', 0.5), [1, 0, 0]);
  assert.deepEqual(sample(keys, 'position', 9), [0, 0, 0]);
  assert.equal(sample(keys, 'rotation', 1), null);
  assert.equal(durationOf({ tracks: [{ keys }] }), 2);
});

test('a motion that cannot move is reported to the model', () => {
  const found = check({ parts: [{ id: 'car', animate: { __help__: 1 } }], sequences: [{ id: 'empty' }, { id: 'drive', tracks: [{ part: 'wheel', keys: [{ t: 0, position: [0, 0, 0] }] }] }] });
  assert.equal(found.problems.length, 4);
  assert.deepEqual(check({ parts: [{ id: 'car' }], sequences: [{ id: 'go', tracks: [{ part: 'car', keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [1, 0, 0] }] }] }] }).problems, []);
});

test('a sequence patch adds, replaces and removes by id', () => {
  const base = { parts: [], sequences: [{ id: 'a', duration: 1 }, { id: 'b', duration: 1 }] };
  const next = applyScenePatch(base, { sequences: [{ id: 'a', duration: 3 }, { id: 'c' }], removeSequenceIds: ['b'], glow: { strength: 1 } });
  assert.deepEqual(next.sequences.map((q) => [q.id, q.duration]), [['a', 3], ['c', undefined]]);
  assert.equal(next.glow.strength, 1);
});

test('the player is empty without sequences and reports a missing part', () => {
  const player = createPlayer({ THREE: {}, materialOf: () => null });
  player.load('x', [], new Map(), new Set());
  assert.equal(player.advance(0.1), false);
  player.load('x', [{ id: 'a', autoplay: true, tracks: [{ part: 'nothing', keys: [] }] }], new Map(), new Set());
  assert.equal(player.state.missing, 1);
  assert.equal(player.state.playing, true);
});
