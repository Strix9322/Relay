const test = require('node:test');
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createSubagentScheduler, createSubagentTurn } = require('../src/main/subagents.cjs');
const source = (file) => readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');

test('a helper written to by a reply cannot be written to from its chat at the same time', async () => {
  const memory = new Map(), busy = new Set();
  let finish;
  const make = (run) => createSubagentTurn({ schedule: createSubagentScheduler(), signal: new AbortController().signal, emit() {}, memory, busy, run });
  const first = make(async () => ({ content: 'Found it.' }));
  const { reports } = await first.delegate({ tasks: [{ role: 'explore', title: 'Look', brief: 'Read it.' }] });
  const id = reports[0].id;
  const reply = make(() => new Promise((resolve) => { finish = resolve; }));
  const waiting = reply.followUp({ id, message: 'And the rest?' });
  const direct = await make(async () => ({ content: 'x' })).followUp({ id, message: 'Hello' });
  assert.match(direct.error, /still working/);
  await new Promise((resolve) => setTimeout(resolve, 10));
  finish({ content: 'The rest.' });
  await waiting;
});

test('the subagent chat opens on double-click, closes with X and is wired to the app', () => {
  assert.match(source('renderer/agents-dock.js'), /addEventListener\('dblclick'/);
  assert.match(source('renderer/agent-chat.js'), /agent-chat-close/);
  assert.match(source('renderer/index.html'), /agent-chat\.js/);
  assert.match(source('main/preload.cjs'), /ai:subagent:message/);
  assert.match(source('main/ai.cjs'), /handle\('ai:subagent:message'/);
});
