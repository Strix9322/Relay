'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { _test: t, run } = require('../src/renderer/photo-ops.js');

const ok = (raw) => t.validateStep(raw, {});
const bad = (raw, pattern) => assert.throws(() => ok(raw), (error) => error instanceof t.StepError && pattern.test(error.message), String(pattern));

test('a step is normalized: aliases, camelCase, numeric strings and defaults left to the op', () => {
  assert.deepEqual(ok({ op: 'text', text: 'Hi', x: '100px', y: 20, fontSize: '48', fill: '#fff', textAlign: 'center' }), { op: 'text', text: 'Hi', x: 100, y: 20, size: 48, color: '#fff', align: 'center' });
  assert.deepEqual(ok({ op: 'add_text', content: 'a', x: 1, y: 2 }), { op: 'text', text: 'a', x: 1, y: 2 });
  assert.deepEqual(ok({ type: 'rectangle', kind: 'circle', x: 0, y: 0, w: 10, h: 20 }), { op: 'shape', kind: 'ellipse', x: 0, y: 0, width: 10, height: 20 });
  assert.deepEqual(ok({ op: 'update_layer', layer: '3', opacity: '50%' }), { op: 'update_layer', layer: '3', opacity: 50 });
  assert.deepEqual(ok({ op: 'rotate', angle: 270 }), { op: 'rotate', degrees: 270 });
  assert.equal(ok({ op: 'fit_text', layer: 'T', maxWidth: 400 }).max_width, 400);
  assert.deepEqual(ok({ op: 'align', layers: 'Title', horizontal: 'center' }).layers, ['Title']);
  assert.deepEqual(ok({ op: 'new_document', width: 10.6, height: 10, background: 'none' }), { op: 'new_document', width: 11, height: 10, background: 'transparent' });
});

test('mistakes are reported with what to fix', () => {
  bad({ op: 'txet', text: 'x', x: 1, y: 1 }, /unknown op "txet" \(did you mean "text"\?\)/);
  bad({ x: 1 }, /no "op"/);
  bad('text', /must be an object/);
  bad({ op: 'text', text: 'x', x: 1, y: 1, colr: '#fff' }, /unknown field "colr" \(did you mean "color"\?\)/);
  bad({ op: 'text', text: 'x', y: 1 }, /missing required field "x"/);
  bad({ op: 'text', text: 'x', x: 'abc', y: 1 }, /"x" must be a number \(got "abc"\)/);
  bad({ op: 'text', text: 'x', x: 1, y: 1, size: 0 }, /"size" must be between 1 and 2000 \(got 0\)/);
  bad({ op: 'adjust', layer: 1, brightness: 900 }, /between 0 and 300/);
  bad({ op: 'adjust', layer: 1 }, /nothing to adjust/);
  bad({ op: 'shape', kind: 'star', x: 0, y: 0, width: 1, height: 1 }, /"kind" must be one of "rect", "ellipse", "line", "arrow"/);
  bad({ op: 'shape', kind: 'rect', x: 0, y: 0, width: 5, height: 5, fill: 'notacolor' }, /not a valid CSS color/);
  bad({ op: 'text', text: 'x', x: 0, y: 0, color: 'transparent' }, /cannot be transparent/);
  bad({ op: 'gradient', x1: 0, y1: 0, x2: 1, y2: 1, stops: [['#000', 0]] }, /at least two color stops/);
  bad({ op: 'gradient', x1: 0, y1: 0, x2: 1, y2: 1, stops: [['#000', 0], ['#fff', 5]] }, /offset.*between 0 and 1/);
  bad({ op: 'update_layer', layer: 1 }, /nothing to change/);
  bad({ op: 'update_layer', layer: 1, x: 3, align_x: 'left' }, /either "x" or "align_x"/);
  bad({ op: 'rotate', degrees: 45 }, /multiple of 90/);
  bad({ op: 'add_image' }, /"path".*"last_generated"/);
  bad({ op: 'ai_edit', prompt: 'p', x: 1, y: 2 }, /all of x, y, width and height/);
  bad({ op: 'align', layers: ['a'] }, /"horizontal".*"vertical"/);
  bad({ op: 'distribute', layers: ['a'], axis: 'horizontal' }, /at least 2 layers/);
  bad({ op: 'text', text: 'x', x: 1, y: 1, shadow: { color: '#000', spread: 3 } }, /unknown field "spread"/);
  bad({ op: 'resize_image' }, /"width" and\/or "height"/);
  bad({ op: 'shape', kind: 'line', x: 1, y: 1, width: 0, height: 0 }, /different end point/);
});

test('a batch is checked as a whole before anything runs', () => {
  const good = t.validateSteps([{ op: 'new_document', width: 10, height: 10 }, { op: 'flatten' }], {});
  assert.equal(good.steps.length, 2);
  const failed = t.validateSteps([{ op: 'new_document', width: 10, height: 10 }, { op: 'text', text: 'x', x: 1 }], {});
  assert.equal(failed.failed_step, 2);
  assert.match(failed.error, /^Step 2 \(text\): missing required field "y".*Nothing was changed/);
  assert.equal(t.validateSteps('[{"op":"flatten"}]', {}).steps.length, 1);
  assert.equal(t.validateSteps({ op: 'flatten' }, {}).steps.length, 1);
  assert.ok(t.validateSteps('not json', {}).error);
  assert.ok(t.validateSteps([], {}).error);
  assert.match(t.validateSteps(Array.from({ length: 61 }, () => ({ op: 'flatten' })), {}).error, /Too many steps/);
  const mixed = t.validateSteps([{ op: 'flatten' }, { op: 'undo' }], {});
  assert.equal(mixed.failed_step, 2);
  assert.match(mixed.error, /only step/);
  assert.equal(t.validateSteps([{ op: 'undo', steps: 3 }], {}).steps[0].steps, 3);
});

test('layers are found by id, exact name or loosely, with a helpful list when unknown or ambiguous', () => {
  const layers = [{ id: 2, name: 'Background' }, { id: 5, name: 'Title' }, { id: 7, name: 'Logo' }, { id: 9, name: 'logo' }, { id: 11, name: '42' }];
  assert.equal(t.findLayer(layers, 5).name, 'Title');
  assert.equal(t.findLayer(layers, '5').name, 'Title');
  assert.equal(t.findLayer(layers, '#5').name, 'Title');
  assert.equal(t.findLayer(layers, 'title').id, 5);
  assert.equal(t.findLayer(layers, ' Title ').id, 5);
  assert.equal(t.findLayer(layers, 'Logo').id, 7);
  assert.equal(t.findLayer(layers, '42').id, 11);
  assert.equal(t.findLayer(layers, 'selected', 2).id, 2);
  assert.equal(t.findLayer(layers, 'top').id, 11);
  assert.equal(t.findLayer(layers, 'bottom').id, 2);
  assert.throws(() => t.findLayer(layers, 'LOGO'), /Several layers are named like "LOGO" \(ids 7, 9\)/);
  assert.throws(() => t.findLayer(layers, 'Nope'), /Unknown layer "Nope"\. Layers \(bottom to top\): 2 "Background", 5 "Title"/);
  assert.throws(() => t.findLayer([], 3), /no layers yet/);
});

test('text wraps by measured width and long words break only when asked', () => {
  const measure = (s) => s.length * 10;
  assert.deepEqual(t.wrapLines('aaa bbb ccc ddd', 70, measure), ['aaa bbb', 'ccc ddd']);
  assert.deepEqual(t.wrapLines('one\ntwo words here', 1000, measure), ['one', 'two words here']);
  assert.deepEqual(t.wrapLines('abcdefghij', 40, measure), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(t.wrapLines('abcdefghij', 40, measure, false), ['abcdefghij']);
  assert.deepEqual(t.wrapLines('a\n\nb', 100, measure), ['a', '', 'b']);
});

test('fit_text picks the largest size that fits and says when none does', () => {
  const measure = (size) => ({ width: size * 10, height: size * 2 });
  assert.equal(t.fitFontSize(measure, 100, 500), 50);
  assert.equal(t.fitFontSize(measure, 100, 500, 80), 40);
  assert.equal(t.fitFontSize(measure, 30, 500), 30);
  assert.equal(t.fitFontSize(measure, 100, 30), null);
  assert.equal(t.fitFontSize(measure, 100, 1000, 1000), 100);
});

test('canvas coordinates map to layer pixels and back, also scaled and rotated', () => {
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const plain = { x: 10, y: 20, width: 100, height: 50, width_original: 200, height_original: 100, rotate: 0 };
  const m = t.canvasToLocal(plain);
  assert.deepEqual(apply(m, 10, 20).map(Math.round), [0, 0]);
  assert.deepEqual(apply(m, 110, 70).map(Math.round), [200, 100]);
  const turned = { ...plain, rotate: 90 };
  const back = t.localToCanvas(turned, 0, 0);
  const local = apply(t.canvasToLocal(turned), back.x, back.y);
  assert.ok(Math.abs(local[0]) < 1e-6 && Math.abs(local[1]) < 1e-6);
  const centre = t.localToCanvas(turned, 100, 50);
  assert.ok(Math.abs(centre.x - 60) < 1e-6 && Math.abs(centre.y - 45) < 1e-6);
  // 90 degrees clockwise: the top-left corner of the layer goes to the top-right
  const corner = t.localToCanvas({ x: 0, y: 0, width: 100, height: 50, rotate: 90 }, 0, 0);
  assert.ok(Math.abs(corner.x - 75) < 1e-6 && Math.abs(corner.y - -25) < 1e-6);
});

test('align moves visible boxes against the canvas, a layer or each other', () => {
  const canvas = { x: 0, y: 0, width: 1000, height: 600 };
  const box = { id: 1, x: 100, y: 50, width: 200, height: 100 };
  assert.deepEqual(t.alignMoves([box], canvas, { horizontal: 'center', vertical: 'middle' }), [{ id: 1, dx: 300, dy: 200 }]);
  assert.deepEqual(t.alignMoves([box], canvas, { horizontal: 'left', vertical: 'top', margin: 40 }), [{ id: 1, dx: -60, dy: -10 }]);
  assert.deepEqual(t.alignMoves([box], canvas, { horizontal: 'right', vertical: 'bottom', margin: 40 }), [{ id: 1, dx: 660, dy: 410 }]);
  assert.deepEqual(t.alignMoves([box], canvas, { vertical: 'bottom' }), [{ id: 1, dx: 0, dy: 450 }]);
});

test('distribute spreads boxes with equal gaps, or at a fixed gap from the first', () => {
  const boxes = [{ id: 1, x: 0, y: 0, width: 100, height: 10 }, { id: 2, x: 120, y: 0, width: 100, height: 10 }, { id: 3, x: 400, y: 0, width: 100, height: 10 }];
  assert.deepEqual(t.distributeMoves(boxes, 'horizontal'), [{ id: 1, dx: 0, dy: 0 }, { id: 2, dx: 80, dy: 0 }, { id: 3, dx: 0, dy: 0 }]);
  assert.deepEqual(t.distributeMoves(boxes, 'horizontal', 20), [{ id: 1, dx: 0, dy: 0 }, { id: 2, dx: 0, dy: 0 }, { id: 3, dx: -160, dy: 0 }]);
  assert.deepEqual(t.distributeMoves([boxes[0], boxes[1]], 'horizontal'), [{ id: 1, dx: 0, dy: 0 }, { id: 2, dx: 0, dy: 0 }]);
  const column = [{ id: 1, x: 0, y: 0, width: 10, height: 50 }, { id: 2, x: 0, y: 500, width: 10, height: 50 }, { id: 3, x: 0, y: 100, width: 10, height: 50 }];
  assert.deepEqual(t.distributeMoves(column, 'vertical'), [{ id: 1, dx: 0, dy: 0 }, { id: 3, dx: 0, dy: 150 }, { id: 2, dx: 0, dy: 0 }]);
});

test('the look grid stays readable at any scale and overhangs are measured', () => {
  assert.equal(t.gridStep(1), 100);
  assert.equal(t.gridStep(0.4), 100);
  assert.equal(t.gridStep(0.2), 200);
  assert.equal(t.gridStep(0.1), 500);
  assert.equal(t.gridStep(0.01), 5000);
  assert.deepEqual(t.overhang({ x: -10, y: 0, width: 120, height: 50 }, 100, 100), { left: 10, top: 0, right: 10, bottom: 0 });
  assert.deepEqual(t.overhang({ x: 5, y: 5, width: 10, height: 10 }, 100, 100), { left: 0, top: 0, right: 0, bottom: 0 });
});

test('contrast follows WCAG', () => {
  const white = t.luminance({ r: 255, g: 255, b: 255 });
  const black = t.luminance({ r: 0, g: 0, b: 0 });
  assert.equal(Math.round(t.contrastRatio(white, black)), 21);
  assert.equal(t.contrastRatio(white, white), 1);
  const grey = t.luminance(t.parseHexColor('#777777'));
  assert.ok(Math.abs(t.contrastRatio(white, grey) - 4.48) < 0.05);
  assert.deepEqual(t.parseHexColor('#f80'), { r: 255, g: 136, b: 0, a: 1 });
  assert.equal(t.parseHexColor('#ff880080').a.toFixed(2), '0.50');
  assert.deepEqual(t.parseRgbColor('rgba(10, 20, 30, 0.5)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.equal(t.parseHexColor('red'), null);
});

test('the font string quotes family names and keeps weight and style', () => {
  assert.equal(t.fontString({ size: 20, font: 'Open Sans', weight: 'bold', italic: true }), 'italic 700 20px "Open Sans", "Arial", sans-serif');
  assert.equal(t.fontString({ size: 12, font: 'serif', weight: 'normal' }), '400 12px serif');
});

test('run answers with an error, not an exception, when the editor is missing or the action unknown', async () => {
  assert.match((await run({}, { action: 'read' })).error, /not ready/);
  assert.match((await run({}, { action: 'dance' })).error, /Unknown photo action/);
  assert.match((await run({}, { action: 'edit', steps: [] })).error, /not ready/);
});
