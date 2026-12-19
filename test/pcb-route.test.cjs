'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/renderer/pcb-library.js');
const eng = require('../src/renderer/pcb-engine.js');

const board = () => ({
  board: { width: 30, height: 20, layers: 2 },
  components: [
    { ref: 'R1', footprint: 'R_0603_1608Metric', x: 6, y: 6 },
    { ref: 'R2', footprint: 'R_0603_1608Metric', x: 24, y: 14 },
    { ref: 'Q1', footprint: 'SOT-23', x: 15, y: 10 },
  ],
  nets: [{ name: 'A', pins: ['R1.2', 'Q1.1'] }, { name: 'B', pins: ['Q1.3', 'R2.1'] }, { name: 'GND', pins: ['R1.1', 'Q1.2', 'R2.2'] }],
  tracks: [], vias: [], zones: [], rules: {},
});

test('autorouteBest connects a simple board without clearance errors', () => {
  const project = board();
  const result = eng.autorouteBest(project, { maxMs: 8000 });
  const routed = { ...project, tracks: result.tracks, vias: result.vias };
  assert.equal(eng.connectivity(routed).ratsnest.length, 0);
  assert.equal(eng.drc(routed).filter((i) => i.severity === 'error').length, 0);
});

test('autoroute routes nets given as priority first', () => {
  const project = board();
  const order = [];
  eng.autoroute(project, { priority: ['B'], onProgress: () => {} });
  // A Map of weights is accepted as well.
  const result = eng.autoroute(project, { priority: new Map([['GND', 2], ['A', 1]]) });
  order.push(...result.tracks.map((t) => t.net));
  assert.equal(order[0], 'GND');
});
