// A long run of one tool's steps folds into one row that opens.
const test = require('node:test');
const assert = require('node:assert/strict');

// The little of the DOM the folding uses.
class Node {
  constructor() { this.children = []; this.parent = null; this.dataset = {}; this.names = new Set(); this.textContent = ''; this.found = {}; }
  set className(value) { this.names = new Set(value.split(' ')); }
  get classList() { return { contains: (name) => this.names.has(name), add: (name) => this.names.add(name) }; }
  set innerHTML(value) { this.found = Object.fromEntries(['.step-icon', '.step-tool', '.step-target', '.step-group-count'].map((key) => [key, new Node()])); }
  get previousElementSibling() { return this.parent?.children[this.parent.children.indexOf(this) - 1] ?? null; }
  detach() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  append(...nodes) { for (const node of nodes) { node.detach(); node.parent = this; this.children.push(node); } }
  before(node) { node.detach(); node.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this), 0, node); }
  querySelector(selector) {
    if (selector === '.step-group-list') return this.children.find((child) => child.names.has('step-group-list'));
    const parts = selector.split(' ');
    if (parts.length === 2) return this.children.find((child) => child.names.has(parts[0].slice(1))).found[parts[1]];
    return this.found[selector] ?? this.children.map((child) => child.found[selector]).find(Boolean);
  }
}
global.document = { createElement: () => new Node() };
const { tuckStep } = require('../src/renderer/activity-view.js');

const add = (list, label, count) => {
  const row = new Node();
  row.className = 'step-row';
  row.dataset.label = label;
  if (count) row.dataset.count = String(count);
  list.append(row);
  tuckStep(row);
  return row;
};

test('three steps of one tool fold; another tool starts its own run', () => {
  const list = new Node();
  add(list, 'Using Browser · Read the page');
  add(list, 'Using Browser · Clicked “New Game”');
  assert.equal(list.children.length, 2);
  add(list, 'Using Browser · Ran Page Script', 15);
  assert.equal(list.children.length, 1);
  add(list, 'Using Browser · Waited for Page');
  const group = list.children[0];
  assert.equal(group.querySelector('.step-group-summary .step-target').textContent, 'Waited for Page');
  assert.equal(group.querySelector('.step-group-summary .step-tool').textContent, 'Browser');
  assert.equal(group.querySelector('.step-group-count').textContent, '18 steps');
  add(list, 'Using Shell · Running Command');
  assert.equal(list.children.length, 2);
});
