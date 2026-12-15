const test = require('node:test');
const assert = require('node:assert/strict');
const { computerRequested, computerTool } = require('../src/main/computer-tools.cjs');

test('computerTool schema exposes drag, multi-point path, and display targeting', () => {
  const [, , props] = computerTool;
  assert(props.action.enum.includes('drag'));
  assert(props.actions.items.properties.action.enum.includes('drag'));
  assert.equal(props.to_x.type, 'integer');
  assert.equal(props.to_y.type, 'integer');
  assert.equal(props.path.type, 'array');
  assert.equal(props.display.type, 'integer');
  assert.equal(props.actions.items.properties.display.type, 'integer');
  assert.equal(props.actions.items.properties.to_x.type, 'integer');
  assert.equal(props.actions.items.properties.path.type, 'array');
});

test('the desktop is used when the user asks for it', () => {
  assert(computerRequested('USE COMPUTER TO OPEN MICROSOFT EDGE, FIND CUTE CATS'));
  assert(computerRequested('uzyj computer use zeby uruchomic edge'));
  assert(!computerRequested('describe this photo'));
});

test('a retry means the earlier request', () => {
  assert(computerRequested('try again', ['use computer to open Edge']));
  assert(!computerRequested('try again', ['use computer to open Edge', 'describe a photo']));
});

test('a follow-up about the desktop keeps the tool without repeating "use computer"', () => {
  const first = 'USE COMPUTER TO OPEN MICROSOFT EDGE, FIND CUTE CATS';
  const second = 'now make a bigger more complicated task, open file explorer and manually find system32 folder, no directory, just clicking';
  assert(computerRequested(second, [first]));
  assert(computerRequested('now click the Windows folder', [first, second]));
  assert(computerRequested('teraz otworz folder pobrane i kliknij pierwszy plik', [first]));
});

test('talk that leaves the desktop, or an explicit stop, ends it', () => {
  const first = 'use computer to open Edge';
  assert(!computerRequested('write me a poem about cats', [first]));
  assert(!computerRequested('now open the report', [first, 'what is the capital of France']));
  assert(!computerRequested('stop using the computer, just answer', [first]));
});

test('a retry or an "ok" in between does not end a desktop conversation', () => {
  const first = 'USE COMPUTER TO OPEN MICROSOFT EDGE, FIND CUTE CATS';
  const second = 'now make a bigger more complicated task, open file explorer and manually find system32 folder, no directory, just clicking';
  const third = 'do something similar, find a random directory, create a folder, create a text file, write haiku was here, save, then delete permanently';
  assert(computerRequested(third, [first, second, 'try again']));
  assert(computerRequested(third, [first, 'ok', second, 'ponow']));
  assert(computerRequested('continue', [first, second]));
  assert(computerRequested('sprobuj wywolac je ponownie', [first, second]));
  assert(!computerRequested('continue', ['what is the capital of France']));
});
