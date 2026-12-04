const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? {} : load.call(this, request, ...rest); };
const { runTool } = require('../src/main/agent-tools.cjs');
Module._load = load;

test('the AI uses a device of the local network only after the user allows it', async () => {
  const allowed = new Set();
  const opened = [];
  const browser = {
    localTarget: (url) => { const host = new URL(url ?? 'http://192.168.1.1/').hostname; return host.startsWith('192.') && !allowed.has(host) ? host : null; },
    allowLocal: (host) => allowed.add(host),
    open: async (url) => { opened.push(url); return { url, title: 'Router' }; },
  };
  const questions = [];
  let answer = false;
  const context = { mode: 'auto', commandMode: 'auto', webPolicy: 'on', browser, browserShown: true, signal: new AbortController().signal, report() {},
    approve: async (action) => { questions.push(action.subject); return answer; } };
  const open = () => runTool({ function: { name: 'browser_open', arguments: { url: 'http://192.168.1.1/' } } }, context);
  assert.strictEqual((await open()).denied, true);
  assert.deepStrictEqual(opened, []);
  answer = true;
  assert.strictEqual((await open()).title, 'Router');
  await open();
  assert.deepStrictEqual(questions, ['192.168.1.1', '192.168.1.1']); // refused once, allowed once, then no more questions
  assert.strictEqual(opened.length, 2);
});
