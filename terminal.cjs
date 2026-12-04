const { app } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function validSize(size) {
  return size && Number.isInteger(size.cols) && size.cols >= 2 && size.cols <= 1000
    && Number.isInteger(size.rows) && size.rows >= 1 && size.rows <= 500;
}

function attachTerminal(contents, pagePath, getWorkspace) {
  const pageUrl = pathToFileURL(pagePath).href;
  const trusted = ({ senderFrame }) => senderFrame?.parent === null && senderFrame.url === pageUrl;
  const windows = process.platform === 'win32';
  const shell = windows
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : process.env.SHELL || '/bin/sh';
  const label = windows ? 'PowerShell' : path.basename(shell);
  const sessions = new Map();
  let generation = 0;
  const validId = (id) => typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id);

  contents.ipc.handle('terminal:start', async (event, size, id = 'default', folder = '') => {
    if (!trusted(event) || !validSize(size) || !validId(id)) throw new Error('Invalid terminal request.');
    if (sessions.has(id)) return label;
    const workspace = getWorkspace();
    const epoch = generation;
    let cwd = workspace?.root || (app.isPackaged ? app.getPath('home') : app.getAppPath());
    if (folder) {
      if (!workspace) throw new Error('Choose a workspace folder first.');
      const { target, stat } = await workspace.target(folder);
      if (!stat.isDirectory()) throw new Error('Choose a terminal folder.');
      cwd = target;
    }
    if (epoch !== generation || contents.isDestroyed() || workspace !== getWorkspace()) throw new Error('The workspace changed.');
    if (sessions.has(id)) return label;
    const { spawn } = require('node-pty');
    const pty = spawn(shell, windows ? ['-NoLogo'] : [], {
      name: 'xterm-256color', cwd,
      env: { ...process.env, TERM: 'xterm-256color' },
      cols: size.cols, rows: size.rows,
      ...(windows && { useConptyDll: true }),
    });
    sessions.set(id, pty);
    pty.onData((data) => {
      if (sessions.get(id) === pty && !contents.isDestroyed()) contents.send('terminal:data', data, id);
    });
    pty.onExit(({ exitCode }) => {
      if (sessions.get(id) !== pty) return;
      sessions.delete(id);
      if (!contents.isDestroyed()) contents.send('terminal:exit', exitCode, id);
    });
    return label;
  });

  contents.ipc.on('terminal:write', (event, data, id = 'default') => {
    if (trusted(event) && typeof data === 'string' && data.length <= 1048576) sessions.get(id)?.write(data);
  });

  contents.ipc.on('terminal:resize', (event, size, id = 'default') => {
    if (trusted(event) && validSize(size)) sessions.get(id)?.resize(size.cols, size.rows);
  });

  function close(id) {
    const pty = sessions.get(id);
    sessions.delete(id);
    pty?.kill();
  }
  contents.ipc.on('terminal:close', (event, id) => { if (trusted(event)) close(id); });

  function stop() {
    generation++;
    for (const id of sessions.keys()) close(id);
  }

  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) stop();
  });
  contents.on('render-process-gone', stop);
  contents.once('destroyed', stop);
}

module.exports = { attachTerminal };
