const terminalPanel = document.getElementById('terminal-panel');
const terminalToggle = document.getElementById('toggle-terminal');
const terminalScreen = document.getElementById('terminal-screen');
const terminalTitle = document.getElementById('terminal-title');
const terminalRestart = document.getElementById('restart-terminal');
const terminalFontSize = document.getElementById('terminal-font-size');
const terminalBridge = window.relayTerminal;
const terminalHome = document.createComment('Terminal position');
terminalPanel.before(terminalHome);
let wasOpen = false;
const terminalSessions = document.getElementById('terminal-sessions');
const terminalClose = document.getElementById('close-terminal-session');
const sessions = new Map();
let selectedTerminal;

function terminalControls() {
  terminalTitle.textContent = selectedTerminal?.label ?? 'Terminal';
  terminalRestart.hidden = selectedTerminal?.state !== 'stopped';
  terminalSessions.hidden = sessions.size < 1;
  terminalClose.hidden = false;
  terminalClose.disabled = false;
  const label = terminalSessions.querySelector('span');
  if (label) label.textContent = selectedTerminal?.name ?? 'Terminal';
}

function fitTerminal() {
  if (terminalScreen.offsetWidth && terminalScreen.offsetHeight && !terminalPanel.classList.contains('sliding')) selectedTerminal?.fit.fit();
}
new ResizeObserver(fitTerminal).observe(terminalScreen);

// The light themes need darker terminal colours than xterm's own, which are made for black.
function terminalTheme() {
  const tones = getComputedStyle(document.documentElement);
  const tone = (name) => tones.getPropertyValue('--tone-' + name).trim();
  if (document.documentElement.hasAttribute('data-palette')) return { background: tone('paper'), foreground: tone('ink'), cursor: tone('ink'), selectionBackground: '#8884' };
  if (!document.documentElement.hasAttribute('data-light')) return { background: '#0d0d0d', foreground: '#eeeeee', cursor: '#ffffff' };
  return { background: tone('paper'), foreground: tone('ink'), cursor: tone('ink'), selectionBackground: '#8884',
    black: '#202020', red: '#b3261e', green: '#1e6b30', yellow: '#855a00', blue: '#1a55b8', magenta: '#8a2d8f', cyan: '#0b6a75', white: '#5c5c5c',
    brightBlack: '#6e6e6e', brightRed: '#c93a2f', brightGreen: '#287d3c', brightYellow: '#946800', brightBlue: '#2a66cc', brightMagenta: '#9d3ea3', brightCyan: '#12798a', brightWhite: '#333333' };
}
window.addEventListener('relay:theme', () => { for (const { terminal } of sessions.values()) terminal.options.theme = terminalTheme(); });

function buildTerminal(id, folder = '', name = 'PowerShell') {
  const element = document.createElement('div');
  terminalScreen.append(element);
  const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: 'Cascadia Mono, Consolas, monospace',
    fontSize: Number(terminalFontSize.value),
    theme: terminalTheme(),
  });
  const fit = new FitAddon.FitAddon();
  terminal.loadAddon(fit);
  terminal.open(element);
  const session = { id, folder, name, terminal, fit, element, state: 'idle' };
  sessions.set(id, session);
  terminal.onData((data) => {
    if (session.state === 'running') terminalBridge.write(data, id);
  });
  terminal.onResize((size) => {
    if (session.state === 'running') terminalBridge.resize(size, id);
  });
  return session;
}

terminalBridge.onData((data, id) => sessions.get(id)?.terminal.write(data));
terminalBridge.onExit((code, id) => {
  const session = sessions.get(id);
  if (!session) return;
  session.state = 'stopped';
  session.terminal.writeln('\r\nShell exited (' + code + ').');
  terminalControls();
});

async function startTerminal(session, focus = true) {
  const { terminal, id, folder } = session;
  session.state = 'starting';
  terminalControls();
  terminal.reset();
  fitTerminal();
  if (focus) terminal.focus();
  try {
    session.label = await terminalBridge.start({ cols: terminal.cols, rows: terminal.rows }, id, folder);
    if (session.state === 'starting') {
      session.state = 'running';
      terminalBridge.resize({ cols: terminal.cols, rows: terminal.rows }, id);
    }
  } catch (error) {
    session.state = 'stopped';
    terminal.writeln('Could not start the shell.');
    console.error(error);
  }
  terminalControls();
}

function selectTerminal(session, focus) {
  selectedTerminal = session;
  for (const candidate of sessions.values()) candidate.element.hidden = candidate !== session;
  terminalControls();
  if (session.state === 'idle') void startTerminal(session, focus);
  else {
    fitTerminal();
    if (focus) session.terminal.focus();
  }
}
function showTerminal(focus) {
  selectTerminal(selectedTerminal ?? buildTerminal('default', '', 'Workspace shell'), focus);
}

window.relayTerminalView = {
  mount(host, focus = false, start = true) {
    if (!host.contains(terminalPanel)) {
      wasOpen = terminalToggle.getAttribute('aria-expanded') === 'true';
      terminalToggle.setAttribute('aria-expanded', 'false');
      host.append(terminalPanel);
    }
    terminalPanel.hidden = false;
    if (start) showTerminal(focus);
  },
  unmount(host) {
    if (!host.contains(terminalPanel)) return;
    terminalHome.after(terminalPanel);
    terminalPanel.hidden = !wasOpen;
    terminalToggle.setAttribute('aria-expanded', String(wasOpen));
    if (wasOpen) fitTerminal();
    wasOpen = false;
  },
  newSession(folder, name) {
    selectTerminal(buildTerminal(crypto.randomUUID(), folder, name), true);
  },
  async run({ name = 'Run', folder = '', command } = {}) {
    if (!command) return false;
    const session = buildTerminal(crypto.randomUUID(), folder, name);
    selectedTerminal = session;
    for (const candidate of sessions.values()) candidate.element.hidden = candidate !== session;
    terminalControls();
    if (terminalPanel.parentElement !== terminalHome.parentElement) {
      terminalHome.after(terminalPanel);
      terminalPanel.hidden = true;
      wasOpen = false;
    }
    if (terminalPanel.hidden || terminalToggle.getAttribute('aria-expanded') !== 'true') {
      terminalToggle.setAttribute('aria-expanded', 'true');
      const axis = matchMedia('(max-width: 680px)').matches ? 'y' : 'x';
      void window.slidePanel(terminalPanel, true, { axis, after() {
        fitTerminal();
        session.terminal.focus();
      } });
    }
    await startTerminal(session, true);
    if (session.state !== 'running') return false;
    terminalBridge.write(command + '\r', session.id);
    return true;
  },
};

function closeSession(session) {
  if (!session || session.state === 'starting') return;
  terminalBridge.close(session.id);
  sessions.delete(session.id);
  session.terminal.dispose();
  session.element.remove();
  if (selectedTerminal === session) {
    selectedTerminal = sessions.values().next().value;
    if (selectedTerminal) { selectTerminal(selectedTerminal, true); return; }
  }
  terminalControls();
  if (!sessions.size) hideTerminalPanel();
}
function hideTerminalPanel() {
  if (terminalToggle.getAttribute('aria-expanded') === 'true') terminalToggle.click();
  else terminalPanel.hidden = true;
}
function openSessionsMenu() {
  if (!sessions.size) return;
  const box = terminalSessions.getBoundingClientRect();
  const items = [...sessions.values()].map((session) => ({
    label: session.name + (session === selectedTerminal ? '  ✓' : ''),
    icon: 'terminal-window',
    run: () => selectTerminal(session, true),
    onClose: () => {
      closeSession(session);
      if (sessions.size) openSessionsMenu();
    },
  }));
  window.openRelayContextMenu?.(items, box.left, box.bottom + 4);
}
let sessionsMenuWasOpen = false;
terminalSessions.addEventListener('pointerdown', () => {
  sessionsMenuWasOpen = document.getElementById('context-menu')?.matches(':popover-open') ?? false;
});
terminalSessions.addEventListener('click', () => {
  if (sessionsMenuWasOpen) { sessionsMenuWasOpen = false; return; }
  openSessionsMenu();
});
terminalClose.addEventListener('click', hideTerminalPanel);

const newTerminalButton = document.getElementById('new-terminal-session');
const openNewTerminal = () => window.relayTerminalView.newSession('', 'Terminal');
newTerminalButton.addEventListener('click', openNewTerminal);
// Ctrl+T inside the terminal opens another terminal (elsewhere it opens a new session).
document.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() !== 't' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
  if (terminalPanel.hidden || !terminalPanel.contains(document.activeElement)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  openNewTerminal();
}, true);

terminalToggle.addEventListener('click', () => {
  const show = terminalToggle.getAttribute('aria-expanded') !== 'true';
  terminalToggle.setAttribute('aria-expanded', String(show));
  const axis = matchMedia('(max-width: 680px)').matches ? 'y' : 'x';
  void window.slidePanel(terminalPanel, show, { axis, after() {
    if (show && !terminalPanel.hidden) showTerminal(true);
  } });
});

terminalRestart.addEventListener('click', () => void startTerminal(selectedTerminal));
terminalFontSize.addEventListener('change', () => {
  for (const session of sessions.values()) session.terminal.options.fontSize = Number(terminalFontSize.value);
  fitTerminal();
});
