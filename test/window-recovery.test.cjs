const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { watchWindow } = require('../src/main/window-recovery.cjs');

function setup(showMessageBox) {
  const window = new EventEmitter();
  window.isDestroyed = () => false;
  window.webContents = new EventEmitter();
  window.reloads = 0;
  window.webContents.forcefullyCrashRenderer = () => { window.reloads++; };
  watchWindow(window, { showMessageBox }, () => false, 1);
  return window;
}

test('Recovery waits for explicit confirmation and ignores duplicate hang signals', async () => {
  let prompts = 0;
  const window = setup(async (_, options) => {
    prompts++;
    assert.equal(options.defaultId, 0);
    return { response: 1 };
  });
  window.emit('unresponsive');
  window.emit('unresponsive');
  await delay(15);
  assert.equal(prompts, 1);
  assert.equal(window.reloads, 1);
});

test('A recovered or closed window cancels pending reloads', async () => {
  for (const event of ['responsive', 'closed', 'render-process-gone']) {
    let finish;
    const window = setup((_, { signal }) => new Promise(resolve => {
      finish = () => { assert.ok(signal.aborted); resolve({ response: 1 }); };
    }));
    window.emit('unresponsive');
    await delay(15);
    (event === 'render-process-gone' ? window.webContents : window).emit(event);
    finish();
    await Promise.resolve();
    assert.equal(window.reloads, 0);
  }
});
