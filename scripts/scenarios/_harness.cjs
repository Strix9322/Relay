// Loaded by the app itself (RELAY_SHOTS): waits for the window and hands the scenario a way to drive it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); // a covered window still draws every frame
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (error) => { console.log('SCENARIO failed: ' + (error?.stack ?? error)); app.exit(1); };
process.on('unhandledRejection', fail);

app.whenReady().then(async () => {
  let win;
  for (let i = 0; i < 100 && !win; i++) {
    await wait(100);
    win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('index.html') && !item.webContents.isLoading());
  }
  if (!win) return fail('The window did not open.');
  win.webContents.setBackgroundThrottling(false); // another window over this one must not hold its animations back
  const errors = [];
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const until = async (code, what = code, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(`Boolean(${code})`)) return;
      await wait(100);
    }
    throw new Error('Timed out waiting for: ' + what);
  };
  const shot = async (name) => {
    win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(path.join(process.env.RELAY_SCENARIO_OUT, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  try {
    win.unmaximize();
    win.setSize(1280, 800);
    await until(`document.readyState === 'complete' && typeof selectConversation === 'function'`, 'the app to start');
    await js(`document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close())`);
    console.log(`SCENARIO ready ${process.uptime().toFixed(1)}`);
    await wait(500);
    await require(process.env.RELAY_SCENARIO)({ win, js, until, wait, shot, assert, root: path.join(__dirname, '..', '..') });
    assert.deepEqual(errors, [], 'errors in the console');
    console.log('SCENARIO passed');
    app.exit(0);
  } catch (error) { fail(error); }
});
