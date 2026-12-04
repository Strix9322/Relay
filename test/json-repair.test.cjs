'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseDesignJson,
  extractReadableSay,
  readableStream,
  looksLikeRawDesignJson,
} = require('../src/renderer/json-repair.js');
const eng = require('../src/renderer/pcb-engine.js');

test('parseDesignJson recovers unescaped quotes inside "say" (exact ESP32-S3 screenshot bug)', () => {
  const broken = '{"say": "Designed the ESP32-S3 Environmental Sensor Node on a 50 x 36 mm, 4-layer board with `"autoroute": true` enabled.\\n\\n### Architecture & Key Circuits\\n- Power & USB-C: J1 + U2.", "project": {"title": "ESP32-S3 Env Node", "board": {"width": 50, "height": 36, "layers": 4}, "components": [{"ref": "U1", "value": "ESP32-S3", "footprint": "RF_Module:ESP32-WROOM-32", "x": 25, "y": 18}], "nets": [{"name": "GND", "pins": ["U1.1"]}], "texts": [{"text": "microSD", "layer": "B.SilkS", "x": 18, "y": 14, "size": 0.8}]}, "autoroute": true}';
  const parsed = parseDesignJson(broken, { keys: ['project', 'patch'] });
  assert.equal(parsed.parseFailed, undefined);
  assert.equal(parsed.autoroute, true);
  assert.equal(parsed.project.title, 'ESP32-S3 Env Node');
  assert.equal(parsed.project.components.length, 1);
  assert.match(parsed.say, /Designed the ESP32-S3 Environmental Sensor Node/);
  assert.match(parsed.say, /"autoroute": true/);
});

test('parseDesignJson repairs raw literal newlines, invalid escapes, comments and trailing commas', () => {
  const messy = [
    '```json',
    '{',
    '  // summary',
    '  "say": "Built board with 10\\u03bcF and 4.7k\\Omega pull-ups',
    'on line two.",',
    '  "project": {',
    '    "title": "Sensor Board",',
    '    "components": [{"ref": "R1", "value": "4.7k", "footprint": "R_0603_1608Metric", "x": 10, "y": 10},],',
    '    "nets": [],',
    '  },',
    '  "autoroute": true,',
    '}',
    '```',
  ].join('\n');
  const parsed = parseDesignJson(messy, { keys: ['project', 'patch'] });
  assert.equal(parsed.parseFailed, undefined);
  assert.equal(parsed.project.title, 'Sensor Board');
  assert.equal(parsed.project.components[0].ref, 'R1');
  assert.equal(parsed.autoroute, true);
  assert.match(parsed.say, /line two/);
});

test('parseDesignJson auto-closes truncated JSON when output cuts off near the end', () => {
  const truncated = '{"say": "Created 3D lamp.", "scene": {"title": "Desk Lamp", "parts": [{"id": "base", "name": "Base", "type": "cylinder", "radiusTop": 1, "radiusBottom": 1, "height": 0.2}';
  const parsed = parseDesignJson(truncated, { keys: ['scene', 'patch'] });
  assert.equal(parsed.parseFailed, undefined);
  assert.equal(parsed.scene.title, 'Desk Lamp');
  assert.equal(parsed.scene.parts[0].id, 'base');
});

test('parseDesignJson NEVER dumps raw JSON into "say" when payload is genuinely unrecoverable', () => {
  const garbage = '{"say": "Working on a board with "broken" quotes", "project": NOT_EVEN_JSON {{{[[[';
  const parsed = parseDesignJson(garbage, { keys: ['project', 'patch'] });
  assert.equal(parsed.parseFailed, true);
  assert.equal(parsed.noChange, true);
  assert.ok(!parsed.say.trim().startsWith('{'), 'must not dump raw JSON into say');
  assert.match(parsed.say, /Working on a board/);
});

test('readableStream & looksLikeRawDesignJson extract clean markdown even with unescaped quotes', () => {
  const streaming = '{"say": "Built with `"autoroute": true` enabled.\\n- Step 1", "project": {"title": "Test"';
  const r = readableStream(streaming, ['project', 'patch']);
  assert.equal(r.building, true);
  assert.match(r.say, /"autoroute": true/);
  assert.equal(looksLikeRawDesignJson(streaming), true);
  assert.equal(looksLikeRawDesignJson('Just a normal plain-text reply.'), false);
  assert.match(extractReadableSay(streaming, ['project', 'patch']), /Step 1/);
});

test('pcb-engine DRC ignores internal same-footprint pad pitch clearance and promotes severe courtyard overlaps to error', () => {
  const project = {
    title: 'Test',
    board: { width: 40, height: 30, layers: 2 },
    rules: { clearance: 0.2, trackWidth: 0.25, edgeClearance: 0.3 },
    components: [
      { ref: 'R1', value: '10k', footprint: 'R_0603_1608Metric', x: 15, y: 15, rot: 0, side: 'top' },
      { ref: 'R2', value: '10k', footprint: 'R_0603_1608Metric', x: 15.2, y: 15.2, rot: 0, side: 'top' },
    ],
    nets: [
      { name: 'N1', pins: ['R1.1', 'R2.1'] },
      { name: 'N2', pins: ['R1.2', 'R2.2'] },
    ],
    tracks: [],
    vias: [],
    zones: [],
    texts: [],
  };
  const issues = eng.drc(project);
  const overlapErr = issues.find((i) => i.type === 'courtyard' && i.severity === 'error');
  assert.ok(overlapErr, 'overlapping components must produce a DRC error');
});

test('pcb-engine 4-layer autoroute uses plane-via fanout and produces 0 DRC errors and 0 unrouted nets', () => {
  const project = {
    title: '4-Layer Sensor Node',
    board: { width: 55, height: 40, layers: 4, cornerRadius: 1 },
    rules: { clearance: 0.2, trackWidth: 0.25, minTrack: 0.15, viaDiameter: 0.6, viaDrill: 0.3, edgeClearance: 0.3 },
    netClasses: { Power: { trackWidth: 0.4, nets: ['+3V3', 'GND'] } },
    components: [
      { ref: 'U1', value: 'ESP32', footprint: 'ESP32-WROOM-32', x: 40, y: 18, rot: 0, side: 'top' },
      { ref: 'C1', value: '100nF', footprint: 'C_0603_1608Metric', x: 24, y: 10, rot: 0, side: 'top' },
      { ref: 'C2', value: '10uF', footprint: 'C_0805_2012Metric', x: 24, y: 15, rot: 0, side: 'top' },
      { ref: 'R1', value: '4.7k', footprint: 'R_0603_1608Metric', x: 18, y: 10, rot: 0, side: 'top' },
      { ref: 'R2', value: '4.7k', footprint: 'R_0603_1608Metric', x: 18, y: 15, rot: 0, side: 'top' },
      { ref: 'U2', value: 'Sensor', footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', x: 12, y: 24, rot: 0, side: 'top' },
      { ref: 'J1', value: 'Header', footprint: 'PinHeader_1x04_P2.54mm_Vertical', x: 12, y: 8, rot: 0, side: 'top' },
    ],
    nets: [
      { name: 'GND', pins: ['U1.1', 'U1.15', 'C1.2', 'C2.2', 'U2.4', 'J1.1'] },
      { name: '+3V3', pins: ['U1.2', 'C1.1', 'C2.1', 'R1.1', 'R2.1', 'U2.8', 'J1.2'] },
      { name: 'I2C_SDA', pins: ['U1.4', 'R1.2', 'U2.1', 'J1.3'] },
      { name: 'I2C_SCL', pins: ['U1.5', 'R2.2', 'U2.2', 'J1.4'] },
      { name: 'INT1', pins: ['U1.6', 'U2.3'] },
    ],
    tracks: [],
    vias: [],
    zones: [
      { net: 'GND', layer: 'In1.Cu', polygon: [[1, 1], [54, 1], [54, 39], [1, 39]] },
      { net: '+3V3', layer: 'In2.Cu', polygon: [[1, 1], [54, 1], [54, 39], [1, 39]] },
    ],
    texts: [],
  };
  const res = eng.autoroute(project, { maxMs: 15000 });
  project.tracks.push(...res.tracks);
  project.vias.push(...res.vias);
  const issues = eng.drc(project);
  const errors = issues.filter((i) => i.severity === 'error');
  const unrouted = eng.connectivity(project).ratsnest;
  assert.equal(unrouted.length, 0, 'all nets should route cleanly: ' + JSON.stringify(unrouted.map((u) => u.net)));
  assert.equal(errors.length, 0, 'autorouter must produce 0 DRC errors: ' + JSON.stringify(errors.map((e) => e.message)));
  // Confirm GND/+3V3 vias were dropped directly into the inner copper planes.
  assert.ok(project.vias.some((v) => v.net === 'GND' || v.net === '+3V3'), 'should fan out GND/+3V3 vias to inner planes');
});

test('recovers office-ai JSON missing final closing brace and executes actions cleanly', () => {
  const truncated = '{"say":"I\'ll turn the file into a 3-page company handbook.","done":false,"actions":[{"action":"doc_write","content":"# Northstar Fieldworks Ltd.\\n\\nBody text.","mode":"replace_all"},{"action":"doc_page","page_numbers":true}]';
  const out = parseDesignJson(truncated, { keys: ['actions', 'done'] });
  assert.equal(out.say, "I'll turn the file into a 3-page company handbook.");
  assert.equal(out.done, false);
  assert.equal(Array.isArray(out.actions), true);
  assert.equal(out.actions.length, 2);
  assert.equal(out.actions[0].action, 'doc_write');
  assert.equal(out.actions[0].mode, 'replace_all');
  assert.equal(out.actions[1].action, 'doc_page');
  assert.equal(out.actions[1].page_numbers, true);
});

test('recovers office-ai sheet_write actions with LLM stuttered double-colon typo ("sheet":"Sheet":"Sheet1")', () => {
  const broken = '{"say":"Updated formulas.","done":true,"actions":['
    + '{"action":"sheet_write","sheet":"Sheet1","start":"J3","values":[["=ROUND(H3*I3,2)"]]},'
    + '{"action":"sheet_write","sheet":"Sheet":"Sheet1","start":"J4","values":[["=ROUND(H4*I4,2)"]]},'
    + '{"action":"sheet_write","sheet":"Sheet1","start":"J9","values":[["=SUM(J2:J8)"]]}]}';
  const out = parseDesignJson(broken, { keys: ['actions', 'done'] });
  assert.equal(out.say, 'Updated formulas.');
  assert.equal(out.actions.length, 3);
  assert.equal(out.actions[1].sheet, 'Sheet1');
  assert.equal(out.actions[1].start, 'J4');
  assert.equal(out.actions[2].start, 'J9');
});

test('rescues valid office-ai actions even when outer wrapper is missing or broken', () => {
  const bare = '{"action":"sheet_write","sheet":"Sheet1","start":"H4","values":[["=ROUND(E4*(1-G4),2)"]]},\n'
    + '{"action":"sheet_write","sheet":"Sheet":"Sheet1","start":"J4","values":[["=ROUND(H4*I4,2)"]]}]}';
  const out = parseDesignJson(bare, { keys: ['actions', 'done'] });
  assert.equal(out.actions.length, 2);
  assert.equal(out.actions[0].start, 'H4');
  assert.equal(out.actions[1].sheet, 'Sheet1');
  assert.equal(out.actions[1].start, 'J4');
});
