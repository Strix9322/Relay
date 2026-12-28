// Documentation screenshots of Relay, taken from a separate demo instance with made-up conversations.
//   set RELAY_SHOTS=<this file> and start Electron with its own profile (nothing of a real profile is used):
//   electron . --user-data-dir=<empty folder>
// The pictures go to docs/images. npm run shots does all of it (see package.json).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { app, BrowserWindow, desktopCapturer } = require('electron');
const { DatabaseSync } = require('node:sqlite');

const out = path.join(__dirname, '..', 'docs', 'images');
// New documents are saved to the Documents folder: keep the demo's ones inside its own profile.
app.setPath('documents', path.join(app.getPath('userData'), 'documents'));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = Date.now();
const minutes = (count) => now - count * 60000;

const usage = { input: 5200, output: 640, seconds: 14, cached: 3100, cacheWrite: null, at: now, steps: 3, generationMs: 14000, contextTokens: 5840, contextWindow: 200000, whole: true };
const reply = (content, provider, model, label) => ({ role: 'assistant', content, provider, model, label, usage: { ...usage, provider, model } });

const trip = [
  { role: 'user', content: 'Plan a relaxed three-day trip to Kraków for two people. We like food, old towns and not rushing.' },
  reply(`Here is an easy three-day plan with a slow pace and plenty of food stops.

**Day 1: Old Town**
- Morning: Main Market Square and the Cloth Hall, coffee at a café on the square
- Afternoon: St. Mary's Basilica, then a slow walk along the Planty park
- Evening: dinner in Kazimierz, try *pierogi* and *zapiekanka*

**Day 2: Wawel and the river**
- Wawel Castle and Cathedral in the morning, the dragon cave at noon
- Lunch by the Vistula, then a river cruise
- Evening: jazz club in the old Jewish quarter

**Day 3: Something different**
- Salt mine in Wieliczka (book ahead) or a quiet morning in Podgórze
- Farewell dinner with a view of the castle

Want me to turn this into a checklist with opening hours and booking links?`, 'claude', 'claude-sonnet-5-6', 'Claude Sonnet 5.6'),
];

const ownership = [
  { role: 'user', content: 'Explain Rust ownership in simple words, with a short example.' },
  reply(`Every value in Rust has **one owner**. When the owner goes out of scope, the value is dropped. That is how Rust frees memory without a garbage collector.

\`\`\`rust
fn main() {
    let name = String::from("Relay");
    let moved = name;          // ownership moves to \`moved\`
    // println!("{name}");     // error: \`name\` was moved
    println!("{moved}");       // fine
}
\`\`\`

Three rules to remember:
1. One owner at a time.
2. Moving transfers ownership; copying is only for simple types.
3. Borrow with \`&\` when you only need to read, and \`&mut\` when you must change.`, 'codex', 'gpt-6-astra', 'GPT-6 Astra'),
];

const darkMode = [
  { role: 'user', content: 'Add a dark mode toggle to the settings page and remember the choice.' },
  reply(`I added a theme toggle and made it persistent.

- \`settings.html\`: a switch labelled **Dark mode**
- \`theme.js\`: reads and writes \`localStorage\`, falls back to the system setting
- \`styles.css\`: colours moved into CSS variables for both themes

\`\`\`js
const saved = localStorage.getItem('theme');
const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
document.documentElement.dataset.theme = saved ?? system;
\`\`\`

I ran the tests and checked both themes in the browser: no contrast problems.`, 'claude', 'claude-sonnet-5-6', 'Claude Sonnet 5.6'),
];

// A coding turn with the steps an agent takes: editing files, using the browser, running the tests, searching the web.
const started = now - 9 * 60000;
const step = (offset, label, extra = {}) => ({ at: started + offset * 1000, label, ...extra });
const weatherApp = [
  { role: 'user', content: 'Build a small weather dashboard page, check it in the browser and make sure the tests pass.' },
  {
    ...reply(`The dashboard is ready: four forecast cards on a gradient background, responsive down to phone width.

- \`index.html\` holds the layout and the cards
- \`styles.css\` uses CSS grid, so the cards wrap on narrow screens
- \`forecast.test.js\` checks the temperature formatting (12 tests pass)

I opened it in the browser, resized it and checked both layouts.`, 'claude', 'claude-sonnet-5-6', 'Claude Sonnet 5.6'),
    trajectory: {
      start: started, end: started + 186000, main: [],
      steps: [
        step(4, 'Using Web · Searching for “CSS grid responsive weather cards”'),
        step(21, 'Using Code Editor · Created index.html'),
        step(34, 'Using Code Editor · Created styles.css'),
        step(52, 'Using Browser · Opened http://127.0.0.1:5173/', { url: 'http://127.0.0.1:5173/' }),
        step(71, 'Using Browser · Took a screenshot'),
        step(96, 'Using Code Editor · Edited styles.css'),
        step(118, 'Using Command · npm test', { command: 'npm test', output: 'forecast.test.js\n  ✓ formats degrees (2 ms)\n  ✓ rounds half values (1 ms)\n\n12 passed, 0 failed', exit: 0 }),
        step(150, 'Using Browser · Resized the window to 390 px'),
        step(171, 'Using Browser · Took a screenshot'),
      ],
    },
  },
];

const conversations = [
  {
    id: crypto.randomUUID(), title: 'Build a weather dashboard', updatedAt: minutes(1), mode: 'code', codeMode: 'review', messages: weatherApp, chatMessages: [],
    todos: [
      { content: 'Write the page and styles', status: 'completed', activeForm: 'Writing the page' },
      { content: 'Check it in the browser', status: 'completed', activeForm: 'Checking it in the browser' },
      { content: 'Run the tests', status: 'completed', activeForm: 'Running the tests' },
    ],
  },
  { id: crypto.randomUUID(), title: 'Add a dark mode toggle', updatedAt: minutes(4), mode: 'code', codeMode: 'review', messages: darkMode, chatMessages: [] },
  { id: crypto.randomUUID(), title: 'Plan a trip to Kraków', updatedAt: minutes(55), mode: 'code', codeMode: 'review', messages: trip, chatMessages: [] },
  { id: crypto.randomUUID(), title: 'Rust ownership explained', updatedAt: minutes(190), mode: 'code', codeMode: 'review', messages: ownership, chatMessages: [] },
];

for (const chat of conversations) {
  const answer = chat.messages.find((message) => message.role === 'assistant');
  chat.assignedModel = answer.provider === 'claude' ? { provider: 'claude', model: 'sonnet' } : { provider: answer.provider, model: 'gpt-6-astra' };
}

function seed() {
  const folder = app.getPath('userData');
  fs.mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(path.join(folder, 'relay-history.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, position INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, hash TEXT NOT NULL, data TEXT NOT NULL)`);
  db.exec('DELETE FROM chats');
  const insert = db.prepare('INSERT INTO chats (id, position, updated_at, hash, data) VALUES (?, ?, ?, ?, ?)');
  conversations.forEach((chat, position) => {
    const data = JSON.stringify(chat);
    insert.run(chat.id, position, chat.updatedAt, crypto.createHash('sha1').update(data).digest('hex'), data);
  });
  db.close();
}

async function evaluate(win, code) {
  return win.webContents.executeJavaScript(code, true).catch(() => null);
}
// The whole window as the screen shows it (the built-in browser is a separate surface that capturePage of the page leaves out).
async function windowPicture(win) {
  const size = win.getContentBounds();
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: size.width * 2, height: size.height * 2 } });
  const mine = sources.find((item) => item.id.startsWith('window:' + Number(win.getMediaSourceId().split(':')[1])));
  // Only by window id: a title match could pick a real Relay window of the same name.
  return mine && !mine.thumbnail.isEmpty() ? mine.thumbnail : null;
}
// The computer's name is shown beside each session: not something to publish.
const hideHostname = `(() => {
  const name = ${JSON.stringify(require('node:os').hostname())};
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) if (node.nodeValue.includes(name)) node.nodeValue = node.nodeValue.replaceAll(name, 'My computer');
})()`;
async function shot(win, name) {
  await delay(900);
  await evaluate(win, hideHostname);
  await delay(200);
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, name + '.png');
  // Linux, in a virtual display of its own (Xephyr, Xvfb): the whole display is the picture, browser page included.
  if (process.env.RELAY_SHOTS_DISPLAY) {
    execFileSync('python3', ['-c', 'import sys; from PIL import ImageGrab; ImageGrab.grab(xdisplay=sys.argv[1]).save(sys.argv[2])', process.env.RELAY_SHOTS_DISPLAY, file]);
  } else {
    const image = (await windowPicture(win).catch(() => null)) ?? await win.webContents.capturePage();
    fs.writeFileSync(file, image.toPNG());
  }
  console.log('saved', name);
}
const openSession = (title) => `(() => { const row = [...document.querySelectorAll('.home-session')].find((item) => item.textContent.includes(${JSON.stringify(title)})); row?.click(); return Boolean(row); })()`;

const http = require('node:http');

// A small local web page for the browser shot (nothing from the internet, nothing personal).
const demoPage = `<!doctype html><meta charset="utf-8"><title>Harbour Weather</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: linear-gradient(160deg, #0f2740, #1d5b8a); color: #fff; min-height: 100vh; }
  main { max-width: 760px; margin: 0 auto; padding: 64px 24px; }
  h1 { font-size: 40px; margin: 0 0 4px; } p.lead { opacity: .75; margin: 0 0 32px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
  .card { background: #ffffff1c; border: 1px solid #ffffff30; border-radius: 16px; padding: 18px; text-align: center; }
  .card b { display: block; font-size: 34px; margin: 6px 0; } .card span { opacity: .75; font-size: 13px; }
</style>
<main><h1>Harbour Weather</h1><p class="lead">A demo page served from this computer for the Relay screenshots.</p>
<div class="grid">
<div class="card"><span>Mon</span><b>18°</b><span>Sunny</span></div><div class="card"><span>Tue</span><b>16°</b><span>Clouds</span></div>
<div class="card"><span>Wed</span><b>13°</b><span>Rain</span></div><div class="card"><span>Thu</span><b>17°</b><span>Sunny</span></div>
</div></main>`;

const js = (win, code) => win.webContents.executeJavaScript(code, true).catch((error) => { console.log('script error:', String(error).slice(0, 140)); return null; });
const clickText = (text, selector = 'button, [role=menuitem], a') => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.offsetParent !== null && item.textContent.trim() === ${JSON.stringify(text)});
  el?.click(); return Boolean(el);
})()`;
const homeToggle = `document.getElementById('tab-overview').click()`;

async function openNew(win, label, wait = 3500) {
  await js(win, `document.getElementById('tab-add').click()`);
  await delay(700);
  const found = await js(win, clickText(label));
  if (!found) console.log('menu item not found:', label);
  await delay(wait);
}
async function closeActive(win) {
  await js(win, `document.querySelector('.tab[aria-selected="true"] .tab-close')?.click()`);
  await delay(900);
}

seed();
const server = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(demoPage); }).listen(0, '127.0.0.1');

app.whenReady().then(async () => {
  try {
    let win;
    for (let tries = 0; tries < 60 && !win; tries++) { await delay(500); win = BrowserWindow.getAllWindows().find((item) => !item.isDestroyed()); }
    if (!win) throw new Error('no window');
    win.webContents.on('console-message', (event, ...rest) => { const level = event?.level ?? rest[0]; const message = String(event?.message ?? rest[1] ?? ''); if (level === 'error' || level === 3) console.log('console error:', message.slice(0, 200)); });
    win.webContents.on('did-fail-load', (_event, code, description, url) => console.log('load failed:', code, description, String(url).slice(0, 160)));
    win.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
    win.show();
    win.setAlwaysOnTop(true);
    win.focus();
    await delay(7000);
    // the default theme (Terracotta) for every picture
    await js(win, `(() => { const select = document.getElementById('app-theme'); select.value = 'terracotta'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await delay(800);

    // Home and the conversations
    await js(win, homeToggle);
    await delay(800);
    await shot(win, 'home');
    await js(win, openSession('Plan a trip'));
    await delay(1500);
    await shot(win, 'chat');
    await js(win, homeToggle);
    await delay(800);
    await js(win, openSession('dark mode'));
    await delay(1800);
    await shot(win, 'code');
    await js(win, `(() => { const select = document.getElementById('agent-mode'); select.focus(); select.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return document.getElementById('mode-menu')?.matches(':popover-open'); })()`);
    await shot(win, 'mode-menu');
    await js(win, `document.getElementById('mode-menu')?.hidePopover()`);

    // An agent working with its tools, and the chat split beside the panels it uses
    await js(win, homeToggle);
    await delay(800);
    await js(win, openSession('weather dashboard'));
    await delay(1800);
    await js(win, `const details = document.querySelector('details.work-summary'); if (details) details.open = true`);
    await delay(900);
    await shot(win, 'agent-tools');
    await js(win, `document.querySelector('.stat-button')?.click()`);
    await delay(500);
    await shot(win, 'context');
    await js(win, `document.getElementById('context-panel').hidden = true`);
    await js(win, `document.getElementById('toggle-browser')?.click()`);
    await delay(2500);
    const splitUrl = `http://127.0.0.1:${server.address().port}/`;
    await js(win, `(() => { const form = document.getElementById('browser-address'); const input = form.querySelector('input'); input.value = ${JSON.stringify(splitUrl)}; form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); })()`);
    await delay(3000);
    await shot(win, 'split-browser');
    await js(win, `document.getElementById('whiteboard-mode')?.click()`);
    await delay(3500);
    await shot(win, 'split-whiteboard');

    // The built-in browser, on a local demo page
    await openNew(win, 'Browser', 3000);
    const url = `http://127.0.0.1:${server.address().port}/`;
    await js(win, `(() => { const form = document.getElementById('browser-address'); const input = form.querySelector('input'); input.value = ${JSON.stringify(url)}; form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); })()`);
    await delay(3000);
    await shot(win, 'browser');

    // Documents, spreadsheets, presentations
    await openNew(win, 'Document', 4500);
    await js(win, `(() => { const editor = document.querySelector('.ProseMirror'); editor?.focus(); document.execCommand('insertText', false, 'Project brief'); document.execCommand('insertParagraph'); document.execCommand('insertText', false, 'Goal: ship the first public beta by the end of the month. Owners, milestones and risks are listed below.'); return Boolean(editor); })()`);
    await shot(win, 'document');
    await openNew(win, 'Spreadsheet', 5000);
    await shot(win, 'spreadsheet');
    await openNew(win, 'Presentation', 4500);
    await shot(win, 'presentation');

    // Designs
    await openNew(win, 'Whiteboard', 3500);
    await shot(win, 'whiteboard');
    // The whiteboard with its shapes (drawn with real mouse input)
    const box = await js(win, `(() => { const c = document.querySelector('#whiteboard-panel canvas'); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    if (box) {
      // DevTools input takes page coordinates at any display scale (sendInputEvent missed the board on a scaled Linux screen).
      const wc = win.webContents;
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
      const mouse = (type, x, y) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      const sendDrag = async (x1, y1, x2, y2) => {
        await mouse('mousePressed', x1, y1);
        for (let step = 1; step <= 6; step++) { await mouse('mouseMoved', x1 + (x2 - x1) * step / 6, y1 + (y2 - y1) * step / 6); await delay(20); }
        await mouse('mouseReleased', x2, y2);
        await delay(120);
      };
      await js(win, `document.getElementById('board-fill')?.click()`);
      const shapes = ['rect', 'ellipse', 'diamond', 'triangle', 'rounded', 'pill', 'hexagon', 'parallelogram', 'cylinder', 'cloud', 'star', 'bubble'];
      const colours = ['#7aa2f7', '#9ece6a', '#e0af68', '#f7768e', '#bb9af7', '#73daca'];
      for (const [index, shape] of shapes.entries()) {
        if (['rect', 'ellipse', 'diamond', 'triangle'].includes(shape)) await js(win, `document.querySelector('.board-tool[data-tool="${shape}"]')?.click()`);
        else { await js(win, `document.getElementById('board-shape-more')?.click()`); await delay(250); await js(win, `document.querySelector('.board-shape-choice[data-shape="${shape}"]')?.click()`); }
        await js(win, `(() => { const swatches = [...document.querySelectorAll('#board-colors .board-swatch:not(.board-swatch-custom)')]; swatches[${index % 6}]?.click(); })()`);
        const col = index % 4; const row = Math.floor(index / 4);
        const x1 = box.x + box.w * 0.12 + col * box.w * 0.22; const y1 = box.y + box.h * 0.16 + row * box.h * 0.27;
        await sendDrag(x1, y1, x1 + box.w * 0.16, y1 + box.h * 0.18);
      }
      await js(win, `document.querySelector('.board-tool[data-tool="select"]')?.click()`);
      await delay(400);
      await shot(win, 'whiteboard-shapes');
    }

    await openNew(win, '3D Design', 20000); // the 3D engine is slow to start without a graphics card
    await shot(win, '3d-design');
    await openNew(win, 'PCB Design', 6000);
    await shot(win, 'pcb-design');

    // Tools
    await openNew(win, 'Code Editor', 4500);
    await shot(win, 'code-editor');
    await openNew(win, 'Virtual machine', 3500);
    // Whether this computer has VirtualBox is not part of the picture.
    await js(win, `document.getElementById('vm-notice').hidden = true; document.getElementById('vm-stage-message').hidden = true`);
    await shot(win, 'virtual-machine');

    // Settings, providers and connectors from home
  } catch (error) {
    console.error('screenshots failed:', error);
  } finally {
    server.close();
    app.exit(0);
  }
});
