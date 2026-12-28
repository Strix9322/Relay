const test = require('node:test');
const assert = require('node:assert/strict');
const { evalExpr } = require('../src/renderer/design3d-expr.js');

test('design formulas keep their meaning when parsed once and run many times', () => {
  const params = { size: 2, on: true };
  assert.equal(evalExpr('1 + 2 * 3'), 7);
  assert.equal(evalExpr('-(2 - 5) % 2'), 1);
  assert.equal(evalExpr('$size * 2', params), 4);
  assert.equal(evalExpr('$size * 2', { size: 5 }), 10);
  assert.equal(evalExpr('$on ? max(1, $size, 3) : 0', params), 3);
  assert.equal(evalExpr('clamp(7, 0, 5) + mix(0, 10, 0.5)'), 10);
  assert.equal(evalExpr('1 / 0 + sqrt(-1)'), 0);
  assert.equal(evalExpr('t * 2', {}, 3), 6);
  assert.equal(evalExpr('u + v * 10', {}, 0, { u: 1, v: 2 }), 21);
  assert.equal(evalExpr('u + v * 10', {}, 0, { u: 3, v: 4 }), 43);
  assert.equal(evalExpr('0.5 >= 0.5 && !false'), 1);
  assert.equal(evalExpr('constructor(1)'), 1);
  assert.equal(evalExpr(''), 0);
});

test('thousands of points of a surface formula are quick', () => {
  const vars = { u: 0, v: 0 };
  const formula = '-1.61 + 3.21 * u + 0.1 * sin(2 * pi * v) * smoothstep(0.1, 0.9, u)';
  const began = performance.now();
  for (let i = 0; i < 50000; i++) { vars.u = i / 50000; vars.v = 1 - vars.u; evalExpr(formula, {}, 0, vars); }
  assert.ok(performance.now() - began < 1000);
});
