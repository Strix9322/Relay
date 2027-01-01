const settingsDialog = document.getElementById('settings-dialog');
const thinkingLevel = document.getElementById('thinking-level');
const composerThinking = document.getElementById('composer-thinking');
const thinkingTrigger = document.getElementById('thinking-trigger');
const reasoningList = document.getElementById('reasoning-list');
const reasoningNote = document.getElementById('reasoning-note');
const thinkingLabels = { on: 'On', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max', ultra: 'Ultra', persistent: 'Persistent' };
composerThinking.hidden = true;

const settingsControls = Object.fromEntries([
  'context-window', 'generation-limit', 'local-light-mode', 'local-compact-live', 'default-code-mode', 'code-web',
  'code-instructions', 'save-history', 'use-memory', 'auto-memory', 'project-rules', 'lazy-tools', 'codex-fast', 'claude-ultracode', 'terminal-font-size', 'ollama-keep-alive', 'app-theme', 'app-composer-style', 'app-transparent', 'show-chat-stats', 'display-name', 'dictation-engine', 'dictation-language', 'mic-noise', 'mic-echo', 'mic-gain',
].map((id) => [id, document.getElementById(id)]));

function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { document.getElementById('memory-status').textContent = 'Local storage is unavailable or full.'; }
}

const relaySettings = readLocal('relay.settings.v1', {});
if (relaySettings['app-theme'] === 'opencode') { relaySettings['app-theme'] = 'slate'; writeLocal('relay.settings.v1', relaySettings); } // the theme's earlier name
if (relaySettings['app-theme'] === 'mono') { relaySettings['app-theme'] = 'carbon'; writeLocal('relay.settings.v1', relaySettings); } // the old Mono theme became Carbon
const skillInstructionsKey = 'relay.skillInstructions.v1';
const savedNotes = readLocal('relay.memory.v1', []);
const historyKey = 'relay.conversations.v1';
const currentProject = () => document.getElementById('workspace-root').dataset.root;
const historyEnabled = () => settingsControls['save-history'].checked;

// Themes from installed add-ons (addons.js keeps this list), offered before the saved choice is restored.
const addonThemesKey = 'relay.addon-themes.v1';
function syncAddonThemeOptions() {
  const select = document.getElementById('app-theme');
  const themes = readLocal(addonThemesKey, {});
  select.querySelector('optgroup[data-addons]')?.remove();
  const ids = Object.keys(themes);
  if (!ids.length) return;
  const group = document.createElement('optgroup');
  group.label = 'Add-ons';
  group.dataset.addons = '';
  for (const id of ids) group.append(new Option(themes[id].name + (themes[id].description ? ' · ' + themes[id].description : ''), 'addon:' + id));
  select.append(group);
}
syncAddonThemeOptions();

for (const [id, field] of Object.entries(settingsControls)) {
  const checkbox = field.type === 'checkbox';
  if (checkbox && typeof relaySettings[id] === 'boolean') field.checked = relaySettings[id];
  else if (typeof relaySettings[id] === 'string') {
    if (field.tagName !== 'SELECT' || [...field.options].some((option) => option.value === relaySettings[id])) field.value = relaySettings[id];
  }
  field.addEventListener('change', () => {
    relaySettings[id] = checkbox ? field.checked : field.value;
    writeLocal('relay.settings.v1', relaySettings);
    if (id === 'save-history') {
      if (historyEnabled()) saveConversations();
      else { localStorage.removeItem(historyKey); persistHistory([]); }
    }
  });
}

// Theme
function applyTheme(theme) {
  const root = document.documentElement;
  for (const tone of ['paper', 'ink', 'accent', 'accent-ink']) root.style.removeProperty('--tone-' + tone);
  delete root.dataset.addonTheme;
  const addon = String(theme || '').startsWith('addon:') ? readLocal(addonThemesKey, {})[theme.slice(6)] : null;
  if (addon) {
    // An add-on theme is drawn by the palette rules (theme-light.css) from its four tones.
    root.dataset.theme = 'addon';
    root.dataset.addonTheme = theme.slice(6);
    root.style.setProperty('--tone-paper', addon.tones.paper);
    root.style.setProperty('--tone-ink', addon.tones.ink);
    root.style.setProperty('--tone-accent', addon.tones.accent);
    root.style.setProperty('--tone-accent-ink', addon.tones.accentInk);
    root.toggleAttribute('data-light', Boolean(addon.light));
    root.toggleAttribute('data-palette', !addon.light);
    window.relayApp?.setTheme({ color: addon.tones.paper, symbolColor: addon.tones.ink });
    if (settingsControls['app-transparent']) applyTransparent(settingsControls['app-transparent'].checked);
    window.dispatchEvent(new Event('relay:theme'));
    return;
  }
  document.documentElement.dataset.theme = ['graphite', 'violet', 'carbon', 'slate', 'whiteout', 'dune', 'mocha', 'latte', 'tokyo', 'rosepine', 'nord', 'gruvbox', 'everforest', 'dracula', 'terracotta', 'terracotta-white'].includes(theme) ? theme : 'relay';
  document.documentElement.toggleAttribute('data-light', ['whiteout', 'dune', 'latte'].includes(theme));
  document.documentElement.toggleAttribute('data-palette', ['mocha', 'tokyo', 'rosepine', 'nord', 'gruvbox', 'everforest', 'dracula'].includes(theme));
  window.relayApp?.setTheme(document.documentElement.dataset.theme);
  if (settingsControls['app-transparent']) applyTransparent(settingsControls['app-transparent'].checked);
  window.dispatchEvent(new Event('relay:theme'));
}
applyTheme(settingsControls['app-theme'].value);
settingsControls['app-theme'].addEventListener('change', () => applyTheme(settingsControls['app-theme'].value));

// Terracotta copies the flat look of the Claude app, so it never has the glass.
function applyTransparent(enabled) {
  document.documentElement.toggleAttribute('data-flat', !enabled || document.documentElement.dataset.theme?.startsWith('terracotta'));
}
applyTransparent(settingsControls['app-transparent'].checked);
settingsControls['app-transparent'].addEventListener('change', () => applyTransparent(settingsControls['app-transparent'].checked));

function syncComposerLayout(animate = false) {
  const composer = document.querySelector('.composer');
  const chatLog = document.getElementById('chat-log');
  const attachButton = document.getElementById('attach');
  const promptField = document.getElementById('prompt');
  const modelPicker = document.getElementById('model-picker');
  const composerThinking = document.getElementById('composer-thinking');
  const microphone = document.getElementById('microphone');
  if (!composer || !attachButton || !modelPicker || !microphone) return;
  const spaciousActive = document.documentElement.dataset.composer === 'spacious' && Boolean(chatLog?.hidden);
  const wasSpacious = composer.hasAttribute('data-spacious-active');
  const before = animate && wasSpacious !== spaciousActive ? composer.getBoundingClientRect() : null;
  composer.toggleAttribute('data-spacious-active', spaciousActive);
  if (spaciousActive) {
    attachButton.after(modelPicker, composerThinking);
  } else {
    if (promptField) attachButton.after(promptField);
    microphone.before(modelPicker, composerThinking);
  }
  if (before && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const after = composer.getBoundingClientRect();
    const dy = Math.round(before.top - after.top);
    if (Math.abs(dy) > 1 || Math.abs(before.width - after.width) > 1 || Math.abs(before.height - after.height) > 1) {
      composer.getAnimations().forEach((a) => a.cancel());
      composer.animate([
        { transform: `translateY(${dy}px)`, width: `${before.width}px`, minHeight: `${before.height}px`, borderRadius: wasSpacious ? '18px' : '14px' },
        { transform: 'translateY(0)', width: `${after.width}px`, minHeight: `${after.height}px`, borderRadius: spaciousActive ? '18px' : '14px' },
      ], { duration: 340, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    }
  }
}
window.syncComposerLayout = syncComposerLayout;

function applyComposerStyle(style, animate = false) {
  document.documentElement.dataset.composer = style === 'normal' ? 'normal' : 'spacious';
  syncComposerLayout(animate);
}
applyComposerStyle(settingsControls['app-composer-style'].value, false);
settingsControls['app-composer-style'].addEventListener('change', () => applyComposerStyle(settingsControls['app-composer-style'].value, true));
const chatLogForComposer = document.getElementById('chat-log');
if (chatLogForComposer) {
  new MutationObserver(() => syncComposerLayout(true)).observe(chatLogForComposer, { attributes: true, attributeFilter: ['hidden'] });
}

// Default image generator: list only what is connected.
const imageGeneratorSelect = document.getElementById('image-generator');
async function renderImageGenerators() {
  const note = document.getElementById('image-generator-note');
  let generators = [];
  try { generators = await aiService.imageGenerators(true); } catch { generators = []; }
  const saved = relaySettings['image-generator'] || 'auto';
  const choice = (value, name, detail, locked) => {
    const option = element('option');
    option.value = value;
    option.disabled = Boolean(locked);
    option.append(element('span', 'option-name', name));
    if (detail) option.append(element('span', 'option-detail', detail));
    if (locked) option.append(element('i', 'model-lock'));
    option.title = locked ? detail : '';
    return option;
  };
  imageGeneratorSelect.replaceChildren(choice('auto', 'Automatic'), ...generators.map((item) => choice(item.id, item.name, item.detail, item.locked)));
  if (saved !== 'auto' && !generators.some((item) => item.id === saved)) imageGeneratorSelect.append(new Option('(unavailable) ' + saved, saved));
  // A locked choice cannot be used: Automatic takes over until it works again.
  imageGeneratorSelect.value = generators.find((item) => item.id === saved)?.locked ? 'auto' : saved;
  imageGeneratorSelect.disabled = !generators.length;
  note.textContent = generators.some((item) => !item.locked)
    ? 'Used when a model creates an image. Ask for another by name, e.g. “use Nano Banana”.'
    : 'Connect Antigravity, a paid ChatGPT plan (Codex) or a Gemini, OpenAI or xAI API key to generate images.';
}
imageGeneratorSelect.addEventListener('change', () => {
  relaySettings['image-generator'] = imageGeneratorSelect.value;
  writeLocal('relay.settings.v1', relaySettings);
});

// Voice: the microphone (chosen, tested, with its filters), and the speech recognition with its download.
const micSelect = document.getElementById('mic-device');
const micLevel = document.getElementById('mic-level');
const micButton = document.getElementById('mic-test');
const micNote = document.getElementById('mic-test-note');
// What dictation and the test ask the system for.
window.relayMicConstraints = () => ({
  channelCount: 1,
  noiseSuppression: document.getElementById('mic-noise').checked,
  echoCancellation: document.getElementById('mic-echo').checked,
  autoGainControl: document.getElementById('mic-gain').checked,
  ...(relaySettings['mic-device'] && { deviceId: { ideal: relaySettings['mic-device'] } }),
});
async function renderMicrophones() {
  let devices = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput' && device.deviceId !== 'default' && device.deviceId !== 'communications'); } catch { /* no access */ }
  const saved = relaySettings['mic-device'] || '';
  micSelect.replaceChildren(new Option('System default', ''), ...devices.filter((device) => device.deviceId).map((device, index) => new Option(device.label || 'Microphone ' + (index + 1), device.deviceId)));
  if (saved && !devices.some((device) => device.deviceId === saved)) micSelect.append(new Option((relaySettings['mic-device-name'] || 'Saved microphone') + ' (not connected)', saved));
  micSelect.value = saved;
  document.getElementById('mic-note').textContent = devices.length ? 'The microphone dictation records from.' : 'No microphone found. Connect one, or allow it in Windows: Settings → Privacy → Microphone.';
}
let micTest = null;
function stopMicTest() {
  if (!micTest) return;
  cancelAnimationFrame(micTest.frame);
  micTest.stream.getTracks().forEach((track) => track.stop());
  micTest.context.close().catch(() => {});
  micTest = null;
  micLevel.value = 0;
  micButton.textContent = 'Test';
  micButton.setAttribute('aria-pressed', 'false');
  micNote.textContent = 'Speak and watch the level.';
}
async function startMicTest() {
  stopMicTest();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: window.relayMicConstraints() });
    if (!settingsDialog.open || currentSettingsSection !== 'voice') { stream.getTracks().forEach((track) => track.stop()); return; }
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    micTest = { stream, context, frame: 0 };
    const draw = () => {
      if (!micTest) return;
      if (!settingsDialog.open || currentSettingsSection !== 'voice') { stopMicTest(); return; }
      analyser.getFloatTimeDomainData(samples);
      micLevel.value = Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 6);
      micTest.frame = requestAnimationFrame(draw);
    };
    draw();
    micButton.textContent = 'Stop';
    micButton.setAttribute('aria-pressed', 'true');
    micNote.textContent = 'Listening to ' + (stream.getAudioTracks()[0]?.label || 'the microphone') + '. Nothing is recorded.';
    void renderMicrophones(); // names appear once the system gave access
  } catch (error) { micNote.textContent = error.name === 'NotAllowedError' || error.name === 'NotFoundError' ? 'No microphone is available, or Windows does not allow Relay to use it.' : String(error.message ?? error); }
}
micButton.addEventListener('click', () => { if (micTest) stopMicTest(); else void startMicTest(); });
micSelect.addEventListener('change', () => {
  relaySettings['mic-device'] = micSelect.value;
  relaySettings['mic-device-name'] = micSelect.value ? micSelect.selectedOptions[0].textContent : '';
  writeLocal('relay.settings.v1', relaySettings);
  if (micTest) void startMicTest();
});
for (const id of ['mic-noise', 'mic-echo', 'mic-gain']) document.getElementById(id).addEventListener('change', () => { if (micTest) void startMicTest(); });
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (settingsDialog.open) void renderMicrophones(); });
settingsDialog.addEventListener('close', stopMicTest);
const sttStatus = document.getElementById('stt-status');
const sttInstall = document.getElementById('stt-install');
const groqVoiceForm = document.getElementById('groq-voice-form');
const groqVoiceKey = document.getElementById('groq-voice-key');
const groqVoiceStatus = document.getElementById('groq-voice-status');
const groqVoiceSave = document.getElementById('groq-voice-save');
const groqVoiceRemove = document.getElementById('groq-voice-remove');
let groqVoiceRevision = 0;

function showGroqVoiceKey(configured) {
  groqVoiceKey.placeholder = configured ? 'Paste a replacement key' : 'Paste API key';
  groqVoiceStatus.textContent = configured ? 'Key saved.' : 'No key saved.';
  groqVoiceSave.textContent = configured ? 'Replace' : 'Save';
  groqVoiceRemove.hidden = !configured;
}

async function renderGroqVoice() {
  if (groqVoiceSave.disabled) return;
  const revision = ++groqVoiceRevision;
  try {
    const engine = await window.relayStt.engine('groq');
    if (revision === groqVoiceRevision) showGroqVoiceKey(Boolean(engine));
  } catch (error) {
    if (revision === groqVoiceRevision) groqVoiceStatus.textContent = aiError(error);
  }
}

async function configureGroqVoice(key) {
  if (groqVoiceSave.disabled) return;
  groqVoiceRevision++;
  groqVoiceSave.disabled = groqVoiceRemove.disabled = true;
  groqVoiceStatus.textContent = key ? 'Saving key…' : 'Removing key…';
  try {
    showGroqVoiceKey(await window.relayStt.configureGroq(key));
    groqVoiceKey.value = '';
  } catch (error) {
    groqVoiceStatus.textContent = aiError(error);
  } finally { groqVoiceSave.disabled = groqVoiceRemove.disabled = false; }
}

groqVoiceForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const key = groqVoiceKey.value.trim();
  if (key) void configureGroqVoice(key);
  else groqVoiceStatus.textContent = 'Paste a Groq API key first.';
});
groqVoiceRemove.addEventListener('click', () => void configureGroqVoice(''));
document.getElementById('groq-voice-get-key').addEventListener('click', () => void window.relayApp.openExternal('https://console.groq.com/keys'));
settingsDialog.addEventListener('close', () => { groqVoiceKey.value = ''; });

async function renderVoiceSection() {
  void renderMicrophones();
  void renderGroqVoice();
  try {
    const info = await window.relayStt.status();
    sttInstall.hidden = !info.supported || info.installed || info.installing;
    sttStatus.textContent = !info.supported ? 'Local Whisper works on Windows (64-bit) and Linux.' : info.installed ? 'Installed. Use the microphone button in the message box.' : info.installing ? 'Downloading…' : 'Not downloaded yet.';
  } catch (error) { sttStatus.textContent = aiError(error); }
}
sttInstall.addEventListener('click', async () => {
  sttInstall.disabled = true;
  sttStatus.textContent = 'Downloading…';
  try { await window.relayStt.install(); } catch (error) { sttStatus.textContent = aiError(error); }
  sttInstall.disabled = false;
  void renderVoiceSection();
});

// Browser & web: the same values the browser menu uses, and the keys for the free web search services.
const browserEngine = document.getElementById('settings-browser-engine');
const browserHistory = document.getElementById('settings-browser-history');
const searchKeysCard = document.getElementById('search-keys');
function renderBrowserSection() {
  const engine = localStorage.getItem('relay-browser-search-engine');
  browserEngine.value = ['google', 'bing', 'duckduckgo'].includes(engine) ? engine : 'google';
  browserHistory.checked = localStorage.getItem('relay-browser-history-enabled') !== 'false';
  if (searchKeysCard) void renderSearchKeys();
  void saveGithubToken();
}
// The GitHub token git and gh use: saved or removed here, never shown again.
const githubForm = document.getElementById('settings-github');
const githubInput = document.getElementById('settings-github-token');
async function saveGithubToken(value) {
  const note = document.getElementById('settings-github-note');
  try {
    const { configured } = await aiService.githubToken(value === undefined ? {} : { set: value });
    githubInput.value = '';
    githubInput.placeholder = configured ? 'Replace the token' : 'Paste a token';
    note.textContent = configured ? 'Saved, encrypted · git and gh in Relay use it' : 'No token · git and gh use your own sign-in';
    document.getElementById('settings-github-remove').hidden = !configured;
  } catch (error) { note.textContent = aiError(error); }
}
githubForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (githubInput.value.trim()) void saveGithubToken(githubInput.value.trim());
});
document.getElementById('settings-github-remove').addEventListener('click', () => void saveGithubToken(''));
browserEngine.addEventListener('change', () => localStorage.setItem('relay-browser-search-engine', browserEngine.value));
browserHistory.addEventListener('change', () => localStorage.setItem('relay-browser-history-enabled', String(browserHistory.checked)));
async function renderSearchKeys() {
  if (!searchKeysCard) return;
  let list = [];
  try { list = await aiService.searchKeys(); } catch (error) { searchKeysCard.replaceChildren(element('p', 'modal-note', aiError(error))); return; }
  searchKeysCard.replaceChildren(...list.map((service) => {
    const row = element('form', 'setting-row');
    const label = element('span', '', service.name);
    label.append(element('small', '', (service.configured ? 'Key saved' : 'No key') + ' · free: ' + service.free));
    const input = element('input', 'resource-input setting-input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = service.configured ? 'Replace the key' : 'Paste an API key';
    input.setAttribute('aria-label', service.name + ' API key');
    const save = element('button', 'action-button', 'Save');
    save.type = 'submit';
    const controls = element('span', 'inline-controls');
    controls.append(input, save);
    if (service.configured) {
      const remove = element('button', 'icon-button');
      remove.type = 'button';
      remove.title = 'Remove the key';
      remove.setAttribute('aria-label', 'Remove the ' + service.name + ' key');
      remove.append(element('i', 'ph ph-trash'));
      remove.addEventListener('click', async () => { await aiService.searchKeys({ set: { id: service.id, key: '' } }).catch(() => {}); void renderSearchKeys(); });
      controls.append(remove);
    }
    row.append(label, controls);
    row.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      try { await aiService.searchKeys({ set: { id: service.id, key: input.value.trim() } }); } catch (error) { label.querySelector('small').textContent = aiError(error); return; }
      void renderSearchKeys();
    });
    return row;
  }));
}

// Virtual machine: the same settings as the gear in the machine panel.
const vmForm = document.getElementById('settings-vm');
const vmField = (id) => document.getElementById('settings-vm-' + id);
async function renderVmSection() {
  vmField('status').textContent = '';
  try {
    const status = await window.relayVm.status();
    vmField('user').value = status.config?.user ?? '';
    vmField('password').value = '';
    vmField('start').value = status.config?.startMode ?? 'headless';
    vmField('save').checked = status.config?.saveOnExit !== false;
    vmField('download').checked = Boolean(status.config?.allowDownload);
  } catch (error) { vmField('status').textContent = aiError(error); }
}
vmForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = vmField('password').value;
  try {
    await window.relayVm.config({ user: vmField('user').value.trim(), ...(password && { password }), startMode: vmField('start').value,
      allowDownload: vmField('download').checked, saveOnExit: vmField('save').checked });
    vmField('password').value = '';
    vmField('status').textContent = 'Saved.';
  } catch (error) { vmField('status').textContent = aiError(error); }
});

// Settings navigation: groups on the left, the path on top, and a search over every setting.
const sectionButtons = [...settingsDialog.querySelectorAll('.settings-nav [data-section]')];
const settingsSearch = document.getElementById('settings-search');
const settingsCrumb = document.getElementById('settings-crumb');
let currentSettingsSection = 'general';
const sectionRenderers = {
  providers: () => renderProviderCards(!lastProviderCheck || Date.now() - lastProviderCheck > 60000),
  ollama: () => renderOllamaSection(),
  skills: () => window.relaySkillsUI?.render({ bodyEl: document.getElementById('settings-skills-mount'), context: 'settings' }),
  images: () => renderImageGenerators(),
  voice: () => renderVoiceSection(),
  browser: () => renderBrowserSection(),
  vm: () => renderVmSection(),
  memory: () => { memoryOpen = null; renderMemory(); void renderAppMemory(); return organizeMemory(); },
};
function showSettingsSection(name) {
  if (name === 'models') name = 'chat';
  if (!sectionButtons.some((button) => button.dataset.section === name)) name = 'general';
  currentSettingsSection = name;
  if (settingsSearch.value) { settingsSearch.value = ''; filterSettings(); }
  for (const button of sectionButtons) {
    if (button.dataset.section === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  settingsCrumb.textContent = sectionButtons.find((button) => button.dataset.section === name)?.textContent.trim() ?? '';
  for (const section of settingsDialog.querySelectorAll('.settings-section')) section.hidden = section.dataset.section !== name;
  settingsDialog.querySelector('.settings-content').scrollTop = 0;
  void sectionRenderers[name]?.();
}
// Searching shows every section with a match, with only the matching rows (a heading that matches keeps its whole section).
function filterSettings() {
  const query = settingsSearch.value.trim().toLowerCase();
  const sections = [...settingsDialog.querySelectorAll('.settings-section')];
  let any = false;
  for (const section of sections) {
    const rows = [...section.querySelectorAll('.setting-row, .shortcut-list > div')];
    if (!query) {
      for (const row of rows) row.hidden = false;
      section.hidden = section.dataset.section !== currentSettingsSection;
      continue;
    }
    const whole = section.querySelector('h3')?.textContent.toLowerCase().includes(query);
    let hits = 0;
    for (const row of rows) {
      const match = whole || row.textContent.toLowerCase().includes(query);
      row.hidden = !match;
      if (match) hits++;
    }
    section.hidden = !whole && hits === 0;
    if (!section.hidden) { any = true; void sectionRenderers[section.dataset.section]?.(); }
  }
  for (const card of settingsDialog.querySelectorAll('.settings-card')) card.hidden = Boolean(query) && ![...card.children].some((row) => !row.hidden);
  // A group's title goes with its card.
  for (const title of settingsDialog.querySelectorAll('.settings-section > .subsection-title')) title.hidden = Boolean(query) && Boolean(title.nextElementSibling?.hidden);
  document.getElementById('settings-search-empty').hidden = !query || any;
  settingsDialog.dataset.searching = query ? '1' : '';
  settingsCrumb.textContent = query ? 'Search' : sectionButtons.find((button) => button.dataset.section === currentSettingsSection)?.textContent.trim() ?? '';
}
settingsSearch.addEventListener('input', filterSettings);
settingsSearch.addEventListener('keydown', (event) => { if (event.key === 'Escape' && settingsSearch.value) { event.preventDefault(); event.stopPropagation(); settingsSearch.value = ''; filterSettings(); } });
settingsDialog.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey || event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  settingsSearch.focus();
});
for (const button of sectionButtons) button.addEventListener('click', () => showSettingsSection(button.dataset.section));
function openSettings(section = 'general') {
  if (!settingsDialog.open) settingsDialog.showModal();
  showSettingsSection(section);
}
settingsDialog.querySelector('[data-close-dialog]').addEventListener('click', () => settingsDialog.close());
document.getElementById('sidebar-settings').addEventListener('click', () => openSettings());
addEventListener('keydown', (event) => {
  if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key === ',') {
    event.preventDefault();
    openSettings();
  }
});

// Reasoning levels: Ollama reports them per model, hosted providers per model family.
let reasoningLevels = [];
let thinkingRequest = 0;

// Each chat keeps its own effort for a model. The level picked last anywhere is only where a new chat starts.
// A 3D or PCB Design session has its model on screen instead of a chat, so it does not touch the chat behind it.
function shownChat() {
  try {
    const session = (window.relayModelOwners ?? []).some((get) => get());
    return session ? undefined : currentConversation;
  } catch { return undefined; }
}
function effortFor(provider, model, chat) {
  const key = `${provider}:${model}`;
  return chat?.effort?.[key] ?? relaySettings.thinking?.[key] ?? relaySettings.thinking?.[model];
}
function keepEffort(chat, provider, model, level) {
  if (chat && level) (chat.effort ??= {})[`${provider}:${model}`] ??= level;
}
const fastSwitch = document.getElementById('reasoning-fast');
const fastSetting = settingsControls['codex-fast'];
fastSwitch.addEventListener('change', () => {
  fastSetting.checked = fastSwitch.checked;
  fastSetting.dispatchEvent(new Event('change'));
});
fastSetting.addEventListener('change', updatePickerLabel);
const ultracodeSwitch = document.getElementById('reasoning-ultracode');
const ultracodeSetting = settingsControls['claude-ultracode'];
ultracodeSwitch.addEventListener('change', () => {
  ultracodeSetting.checked = ultracodeSwitch.checked;
  ultracodeSetting.dispatchEvent(new Event('change'));
});
ultracodeSetting.addEventListener('change', updatePickerLabel);

function currentReasoningLabel() {
  let value = thinkingLevel.disabled ? '' : thinkingLevel.value;
  if (!value && selectedModel) {
    const saved = effortFor(selectedProvider, selectedModel, shownChat());
    if (saved && saved !== 'off' && thinkingLabels[saved]) value = saved;
  }
  // Wait for the effort level if thinking capabilities are still loading without a saved value, so Ultracode/Fast never flash before effort.
  if (thinkingLevel.disabled && !value) return '';
  const effort = !value || value === 'off' ? '' : thinkingLabels[value];
  return [effort, fastEnabled() ? 'Fast' : '', ultracodeEnabled() ? '· Ultracode' : ''].filter(Boolean).join(' ');
}

function drawReasoning({ provider, model }, levels, current, pick) {
  document.getElementById('reasoning-model').textContent = model ? modelDisplay(model, provider).label : '';
  // One button that shows the chosen level; pressing it moves to the next. The others wait, hidden, to be shown in their turn.
  reasoningList.replaceChildren(...levels.map((level, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.level = level;
    button.title = 'Reasoning effort. Press to change.';
    button.setAttribute('aria-checked', String(current === level));
    const icon = document.createElement('i');
    icon.className = 'ph ph-brain';
    icon.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 'effort-' + level;   // the same colour as on the picker button
    name.textContent = thinkingLabels[level] ?? level;
    button.append(icon, name);
    button.addEventListener('click', async (event) => {
      const chosen = button.getAttribute('aria-checked') === 'true';
      const next = chosen ? (index + 1) % levels.length : index;
      await pick(levels[next]);
      // The pressed button is hidden now: keep the keyboard on the one that took its place.
      if (event.detail === 0) reasoningList.querySelector('[aria-checked="true"]')?.focus();
    });
    return button;
  }));
  reasoningNote.textContent = !model ? 'Choose a model first.'
    : levels.length ? (provider === 'local' ? 'Levels reported by Ollama.' : 'Higher levels think longer and cost more tokens.')
      : 'This model has no reasoning controls.';
}

function renderReasoningPanel() {
  if (typeof menuChoice !== 'undefined' && menuChoice) { void renderChoiceReasoning(menuChoice); return; }
  drawReasoning({ provider: selectedProvider, model: selectedModel }, reasoningLevels, thinkingLevel.value, saveThinkingChoice);
  document.getElementById('thinking-note').textContent = reasoningNote.textContent;
}

// The menu is open for a window with a model of its own: its levels, and a choice that stays with that window.
async function renderChoiceReasoning(choice) {
  const { provider, model } = choice;
  const levels = model ? await levelsOf(provider, model).catch(() => []) : [];
  if (menuChoice !== choice || choice.model !== model || choice.provider !== provider) return;
  drawReasoning(choice, levels, levels.length ? startLevel(levels, model, choice.level ?? effortFor(provider, model, shownChat())) : '', (level) => {
    choice.level = level;
    choice.set(choice);
    void renderChoiceReasoning(choice);
  });
}

function renderThinkingChoice(value) {
  thinkingLevel.value = value;
  for (const button of reasoningList.querySelectorAll('button')) button.setAttribute('aria-checked', String(button.dataset.level === value));
  updatePickerLabel();
}

// The reasoning levels a model offers, and the one it starts with.
async function levelsOf(provider, model) {
  if (provider !== 'local') return isCliAgent(provider) ? agentsApi.reasoning(provider, model) : providersApi.reasoning(provider, model);
  const supported = (await aiService.thinking(model)).map((value) => value === true ? 'on' : value === false ? 'off' : value);
  const levels = Object.keys(thinkingLabels).filter((level) => supported.includes(level));
  return levels.some((level) => level !== 'off') ? levels : [];
}
function startLevel(levels, model, prior) {
  if (levels.includes(prior)) return prior;
  if (/^qwen3\.5(?::|$)/i.test(model) && levels.includes('off')) return 'off';
  return ['medium', 'high', 'off'].find((level) => levels.includes(level)) ?? levels[0];
}

async function refreshThinking() {
  const version = ++thinkingRequest;
  const model = selectedModel;
  const provider = selectedProvider;
  reasoningLevels = [];
  thinkingLevel.replaceChildren();
  thinkingLevel.disabled = true;
  // The row in the model menu keeps what it shows until the new model's levels are known: emptying it first made it flicker.
  reasoningList.inert = Boolean(model);
  if (!model) { renderReasoningPanel(); return; }
  try {
    const levels = await levelsOf(provider, model);
    if (version !== thinkingRequest) return;
    reasoningLevels = levels;
    if (levels.length) {
      thinkingLevel.replaceChildren(...levels.map((level) => new Option(thinkingLabels[level] ?? level, level)));
      const key = `${provider}:${model}`;
      const chat = shownChat();
      let prior = effortFor(provider, model, chat);
      // Ultracode used to be one of the levels: a saved choice of it turns the switch on, at the effort it stood for.
      if (prior === 'ultracode' && provider === 'claude') {
        prior = 'xhigh';
        relaySettings.thinking[key] = prior;
        writeLocal('relay.settings.v1', relaySettings);
        ultracodeSetting.checked = true;
        ultracodeSetting.dispatchEvent(new Event('change'));
      }
      thinkingLevel.value = startLevel(levels, model, prior);
      thinkingLevel.disabled = false;
      keepEffort(chat, provider, model, thinkingLevel.value);
    }
  } catch {
    if (version === thinkingRequest) reasoningNote.textContent = 'Could not read this model’s capabilities.';
  }
  if (version !== thinkingRequest) return;
  reasoningList.inert = false;
  renderReasoningPanel();
  updatePickerLabel();
}

function saveThinkingChoice(value) {
  renderThinkingChoice(value);
  relaySettings.thinking ??= {};
  relaySettings.thinking[`${selectedProvider}:${selectedModel}`] = value;
  writeLocal('relay.settings.v1', relaySettings);
  const chat = shownChat();
  if (!chat) return;
  (chat.effort ??= {})[`${selectedProvider}:${selectedModel}`] = value;
  if (typeof saveConversations === 'function') saveConversations();
}
thinkingLevel.addEventListener('change', () => saveThinkingChoice(thinkingLevel.value));
modelPicker.addEventListener('change', () => void refreshThinking());
if (selectedModel) void refreshThinking();

// Providers: a T3-style list (status + toggle) with a detail panel for the selected entry.
const providerList = document.getElementById('provider-list');
const providerDetail = document.getElementById('provider-detail');
const providersChecked = document.getElementById('providers-checked');
const providerBlurbs = {
  openai: 'GPT and o-series models.', anthropic: 'Claude models with extended thinking.',
  gemini: 'Gemini models through Google AI Studio.', xai: 'Grok models.', xai_api: 'Direct xAI Grok API key.',
  deepseek: 'DeepSeek chat and reasoning models.',
  qwen: 'Alibaba Cloud DashScope — Qwen3, Qwen-Max, Qwen-Coder, QwQ.',
  moonshot: 'Kimi K2, K2.5, K2 Thinking & Moonshot models.',
  zhipu: 'Z.AI / BigModel — GLM-5, GLM-4.5 & Z1 reasoning.',
  tencent: 'Tencent Cloud — Hunyuan TurboS, T1 reasoning & Vision.',
  minimax: 'MiniMax M1, M2 & M2.5 long-context models.',
  bytedance: 'BytePlus / Volcano ModelArk — Seed & Doubao models.',
  baidu: 'Baidu Qianfan — ERNIE 4.5 & ERNIE X1 reasoning.',
  stepfun: 'StepFun — Step-2, Step-1o Vision & Step-R1.',
  yi: '01.AI — Yi Lightning, Yi Large & Yi Vision.',
  mistral: 'Mistral, Magistral and Codestral models.',
  meta: 'Official Meta Llama API (Llama 4 Maverick & Scout).',
  amazon: 'Amazon Nova Pro, Lite, Micro & Premier.',
  microsoft: 'GitHub Models & Azure AI Foundry endpoints.',
  cohere: 'Cohere Command A & Command R+ models.',
  perplexity: 'Perplexity Sonar & Deep Research with live web search.',
  nvidia: 'NVIDIA NIM — Nemotron & hosted open models.',
  upstage: 'Upstage Solar Pro 2 & Solar Mini.',
  ai21: 'AI21 Labs — Jamba 1.7 hybrid SSM-Transformer models.',
  inception: 'Inception Labs — Mercury diffusion LLMs.',
  inflection: 'Inflection AI — Pi & Inflection-3 models.',
  liquid: 'Liquid AI — LFM foundation models.',
  nous: 'Nous Research Portal — Hermes & DeepHermes.',
  aionlabs: 'Aion Labs models.',
  cerebras: 'Wafer-scale ultra-fast inference.',
  sambanova: 'Fast open models on SambaNova RDU.',
  together: 'Together AI hosted open-weight models.',
  fireworks: 'Fireworks AI fast serverless & dedicated models.',
  deepinfra: 'DeepInfra low-cost open-weight inference.',
  huggingface: 'Hugging Face Inference Providers router.',
  hyperbolic: 'Hyperbolic open-weight inference.',
  novita: 'Novita AI multi-model API.',
  siliconflow: 'SiliconFlow (Global & China) open models.',
  chutes: 'Chutes AI serverless open models.',
  baseten: 'Baseten model APIs.',
  venice: 'Private zero-data-retention models via Venice AI.',
  openrouter: 'Hundreds of models from every vendor with one key.',
  custom: 'Any OpenAI-compatible API, proxy, Azure, LM Studio, or vLLM.',
};
let providerSelection = 'codex';
let showAddList = false;
let providerAddFilter = '';
let apiStatuses = [];
let lastProviderCheck = 0;
let providerBusy = false;
const disabledApiProviders = () => readLocal('relay.disabledProviders.v1', []);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toggleSwitch(checked, label, onChange) {
  const input = element('input', 'switch');
  input.type = 'checkbox';
  input.checked = checked;
  input.setAttribute('aria-label', label);
  input.addEventListener('click', (event) => event.stopPropagation());
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

// Providers the user took off the list (CLI agents and Ollama have no key to delete, so they are only hidden).
const hiddenProviders = () => readLocal('relay.hiddenProviders.v1', []);
const setProviderHidden = (id, hidden) => {
  const next = hiddenProviders().filter((item) => item !== id);
  if (hidden) next.push(id);
  writeLocal('relay.hiddenProviders.v1', next);
};
function removeButton(name, onRemove) {
  const button = element('button', 'provider-remove');
  button.type = 'button';
  button.title = 'Remove ' + name + ' from the list';
  button.setAttribute('aria-label', button.title);
  button.innerHTML = '<i class="ph ph-trash" aria-hidden="true"></i>';
  button.addEventListener('click', (event) => { event.stopPropagation(); void onRemove(); });
  return button;
}

function providerRow({ id, name, version, detail, state, toggle, onRemove }) {
  const row = element('div', 'provider-row');
  row.role = 'listitem';
  row.tabIndex = 0;
  row.dataset.provider = id;
  if (providerSelection === id) row.setAttribute('aria-current', 'true');
  const mark = element('span', 'provider-row-mark');
  mark.append(providerMark(id, 18));
  const text = element('div', 'provider-row-text');
  const title = element('div', 'provider-row-title');
  title.append(element('strong', '', name));
  if (version) title.append(element('code', 'provider-version', 'v' + version));
  const line = element('small', 'provider-row-status');
  if (state === 'error' || state === 'ok') {
    const dot = element('span', 'status-dot');
    dot.dataset.state = state;
    line.append(dot);
  }
  line.append(detail);
  text.append(title, line);
  row.append(mark, text);
  if (onRemove) row.append(removeButton(name, onRemove));
  if (toggle) row.append(toggle);
  // Missing or not signed in: the button that fixes it is right here.
  if (state === 'error') void window.relaySetupView?.settingsControl(id).then((control) => { if (control && row.isConnected) row.insertBefore(control, toggle ?? null); });
  const select = () => {
    providerSelection = id;
    showAddList = false;
    void renderProviderCards(false);
  };
  row.addEventListener('click', select);
  row.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); } });
  return row;
}

async function renderProviderCards(refresh = true) {
  if (refresh || !lastProviderCheck) {
    providersChecked.textContent = 'Checking…';
    await refreshProviders(refresh && lastProviderCheck > 0);
    apiStatuses = await providersApi.status().catch(() => []);
    lastProviderCheck = Date.now();
  }
  const minutes = Math.floor((Date.now() - lastProviderCheck) / 60000);
  providersChecked.textContent = 'Checked ' + (minutes < 1 ? 'just now' : minutes + 'm ago');
  const disabled = disabledApiProviders();
  const rows = [];
  const hidden = hiddenProviders();
  const hide = (id) => async () => { setProviderHidden(id, true); if (providerSelection === id) providerSelection = 'codex'; await renderProviderCards(false); };
  for (const agent of agentStatuses.filter((item) => !hidden.includes(item.id))) {
    rows.push(providerRow({
      onRemove: hide(agent.id),
      id: agent.id, name: agent.displayName || agent.name, version: agent.version,
      detail: agent.available ? agent.detail : 'Unavailable · ' + agent.detail,
      state: agent.available && agent.authenticated ? 'ok' : 'error',
      toggle: toggleSwitch(agent.enabled, `Enable ${agent.name}`, async (enabled) => {
        await agentsApi.configure(agent.id, { enabled });
        await renderProviderCards(true);
      }),
    }));
  }
  const local = catalogs.get('local');
  if (!hidden.includes('local')) rows.push(providerRow({
    onRemove: hide('local'),
    id: 'local', name: 'Ollama', state: 'ok',
    detail: localModelsHidden() ? 'Local models are hidden from the model list' : local ? `Local · ${local.length} model${local.length === 1 ? '' : 's'} installed` : 'Local models on this computer',
    toggle: toggleSwitch(!localModelsHidden(), 'Show local models', async (shown) => {
      writeLocal('relay.localModelsHidden.v1', !shown);
      // A local model that was selected cannot stay selected once local models are hidden.
      if (!shown && selectedProvider === 'local') chooseModel('', 'local');
      if (modelMenu.matches(':popover-open')) renderRail();
      await renderProviderCards(false);
    }),
  }));
  for (const entry of apiStatuses.filter((item) => item.configured)) {
    rows.push(providerRow({
      // Removing an API provider deletes its saved key.
      onRemove: async () => {
        if (!await window.relayConfirm('Its saved API key will be deleted.', { title: 'Remove ' + entry.name + '?', ok: 'Remove', danger: true })) return;
        await providersApi.configure(entry.id, '', {}).catch(() => {});
        catalogs.delete(entry.id);
        if (selectedProvider === entry.id) chooseModel('', 'local');
        if (providerSelection === entry.id) providerSelection = 'codex';
        await renderProviderCards(true);
      },
      id: entry.id, name: entry.name, detail: 'API key · ' + (providerBlurbs[entry.id] ?? ''), state: 'ok',
      toggle: toggleSwitch(!disabled.includes(entry.id), `Enable ${entry.name}`, async (enabled) => {
        const next = disabledApiProviders().filter((item) => item !== entry.id);
        if (!enabled) next.push(entry.id);
        writeLocal('relay.disabledProviders.v1', next);
        await renderProviderCards(true);
      }),
    }));
  }
  const add = element('button', 'provider-add');
  add.type = 'button';
  add.setAttribute('aria-expanded', String(showAddList));
  add.innerHTML = '<i class="ph ph-plus" aria-hidden="true"></i><span>Add provider</span>';
  add.addEventListener('click', () => { showAddList = !showAddList; void renderProviderCards(false); });
  rows.push(add);
  if (showAddList) {
    const wrap = element('div', 'provider-add-wrap');
    const searchInput = element('input', 'resource-input provider-add-search');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search providers (Qwen, Kimi, Tencent, GLM, Meta, Custom…)';
    searchInput.value = providerAddFilter;
    searchInput.setAttribute('aria-label', 'Filter API providers');
    const choices = element('div', 'provider-add-list');
    const available = apiStatuses.filter((item) => !item.configured);
    const renderChoices = () => {
      const q = providerAddFilter.trim().toLowerCase();
      const filtered = q
        ? available.filter((entry) => `${entry.id} ${entry.name} ${providerBlurbs[entry.id] ?? ''}`.toLowerCase().includes(q))
        : available;
      const restorable = [...agentStatuses.map((item) => ({ id: item.id, name: item.displayName || item.name })), { id: 'local', name: 'Ollama' }]
        .filter((item) => hidden.includes(item.id) && (!q || item.name.toLowerCase().includes(q)));
      choices.replaceChildren(...restorable.map((entry) => {
        const choice = element('button', 'provider-choice');
        choice.type = 'button';
        choice.append(providerMark(entry.id, 16), element('span', '', entry.name), element('small', '', 'Removed from the list · click to bring it back'));
        choice.addEventListener('click', () => { setProviderHidden(entry.id, false); showAddList = false; void renderProviderCards(false); });
        return choice;
      }), ...filtered.map((entry) => {
        const choice = element('button', 'provider-choice');
        choice.type = 'button';
        choice.append(providerMark(entry.id, 16), element('span', '', entry.name), element('small', '', providerBlurbs[entry.id] ?? ''));
        choice.addEventListener('click', () => {
          providerSelection = entry.id;
          showAddList = false;
          providerAddFilter = '';
          void renderProviderCards(false).then(() => providerDetail.querySelector('input[type=password], input[type=url]')?.focus());
        });
        return choice;
      }));
      if (!filtered.length && !restorable.length) choices.append(element('p', 'modal-note', available.length ? 'No matching providers.' : 'Every API provider is already connected.'));
    };
    searchInput.addEventListener('input', () => { providerAddFilter = searchInput.value; renderChoices(); });
    renderChoices();
    wrap.append(searchInput, choices);
    rows.push(wrap);
  }
  providerList.replaceChildren(...rows);
  renderProviderDetail();
}

function detailRow(label, help, control) {
  const row = element('div', 'setting-row');
  const text = element('span');
  text.append(label);
  if (help) text.append(element('small', '', help));
  row.append(text);
  if (control) row.append(control);
  return row;
}

// Which of a provider's models the picker shows. CLI agents also take model IDs the program does not list yet.
let modelListFilter = '';
function providerModels(provider, models, agent) {
  const heading = element('h5', 'detail-subheading', 'Models');
  const card = element('div', 'settings-card provider-models');
  const bar = element('div', 'provider-models-bar');
  const search = element('input', 'resource-input');
  search.type = 'search';
  search.placeholder = 'Filter models';
  search.value = modelListFilter;
  search.setAttribute('aria-label', 'Filter models');
  const all = element('button', 'action-button');
  all.type = 'button';
  bar.append(search, all);
  const list = element('div', 'provider-model-list');
  const named = models.map((model) => ({ ...model, label: modelDisplay(model.id, provider).label }));
  const matches = () => named.filter((model) => `${model.label} ${model.id}`.toLowerCase().includes(modelListFilter.trim().toLowerCase()));
  const draw = () => {
    const shown = matches();
    all.textContent = shown.every((model) => isModelHidden(provider, model.id)) ? 'Show all' : 'Hide all';
    all.disabled = !shown.length;
    list.replaceChildren(...shown.map((model) => {
      const row = element('div', 'provider-model');
      const text = element('span');
      text.append(element('strong', '', model.label), element('code', '', model.id));
      const entry = { provider, model: model.id };
      const star = element('button', 'favorite-toggle');
      star.type = 'button';
      star.setAttribute('aria-pressed', String(isFavorite(entry)));
      star.setAttribute('aria-label', (isFavorite(entry) ? 'Remove from favorites: ' : 'Add to favorites: ') + model.label);
      star.innerHTML = `<i class="${isFavorite(entry) ? 'ph-fill' : 'ph'} ph-star" aria-hidden="true"></i>`;
      star.addEventListener('click', () => { toggleFavorite(entry); draw(); });
      row.append(text);
      if (model.custom) {
        const remove = element('button', 'icon-button danger-icon');
        remove.type = 'button';
        remove.title = 'Remove this model ID';
        remove.setAttribute('aria-label', 'Remove ' + model.id);
        remove.innerHTML = '<i class="ph ph-trash" aria-hidden="true"></i>';
        remove.addEventListener('click', async () => {
          await agentsApi.configure(provider, { customModels: agent.customModels.filter((item) => item !== model.id) });
          await renderProviderCards(true);
        });
        row.append(remove);
      }
      row.append(star, toggleSwitch(!isModelHidden(provider, model.id), 'Show ' + model.label + ' in the model picker', (on) => { setModelsHidden(provider, [model.id], !on); draw(); }));
      return row;
    }));
    if (!shown.length) list.append(element('p', 'modal-note', named.length ? 'No models match.' : 'No models yet. They appear once this provider is set up.'));
  };
  search.addEventListener('input', () => { modelListFilter = search.value; draw(); });
  all.addEventListener('click', () => { const shown = matches(); setModelsHidden(provider, shown.map((model) => model.id), all.textContent === 'Hide all'); draw(); });
  draw();
  card.append(bar, list);
  if (agent) {
    const form = element('form', 'provider-inline-form');
    const input = element('input', 'resource-input');
    input.placeholder = 'Add a model ID';
    input.spellcheck = false;
    input.maxLength = 100;
    input.setAttribute('aria-label', 'Model ID to add');
    const add = element('button', 'action-button', 'Add');
    add.type = 'submit';
    form.append(input, add);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      await agentsApi.configure(provider, { customModels: [...(agent.customModels ?? []), input.value.trim()] });
      await renderProviderCards(true);
    });
    card.append(form);
  }
  return [heading, card];
}

// Several subscriptions (CLI agents) or keys (API providers) of one provider: when the one in use hits its limit, the next
// takes over.
function providerAccounts(id, name, isAgent) {
  const heading = element('h5', 'detail-subheading', 'Accounts');
  const card = element('div', 'settings-card provider-accounts');
  const note = element('p', 'modal-note');
  note.role = 'status';
  if (id === 'antigravity') {
    note.textContent = 'Antigravity keeps one sign-in for the whole computer, so Relay cannot hold a second one.';
    return [heading, note];
  }
  card.append(element('p', 'section-intro', 'Loading…'));
  const redraw = async () => {
    const data = await window.relayAccounts.list(id);
    const run = async (action, value) => {
      try {
        await window.relayAccounts.action(id, action, value);
        await renderProviderCards(true);
      } catch (error) { note.textContent = aiError(error); }
    };
    const button = (text, onClick) => {
      const node = element('button', 'action-button', text);
      node.type = 'button';
      node.addEventListener('click', onClick);
      return node;
    };
    const rows = data.accounts.map((account) => {
      const limited = account.limitedUntil ? ' · limit reached until ' + new Date(account.limitedUntil).toLocaleString('en', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      const controls = element('span', 'provider-account-actions');
      if (account.active) controls.append(element('span', 'detail-status', 'In use'));
      if (isAgent && !account.signedIn) controls.append(button('Sign in', () => void window.relaySetup.action('login', id, account.id)));
      if (!account.active && account.signedIn) controls.append(button('Use', () => void run('use', account.id)));
      if (account.id !== 'main') controls.append(button('Remove', async () => {
        const what = account.folder ? `Relay stops using ${account.folder}. The folder itself is not touched.` : `${account.email || account.label} is signed out and removed from Relay. Chats stay.`;
        if (await window.relayConfirm(what, { title: 'Remove this account?', ok: 'Remove', danger: true })) await run('remove', account.id);
      }));
      const where = account.folder ? ' · found in ' + account.folder : '';
      return detailRow(account.email || account.label, account.detail + where + limited, controls);
    });
    const auto = toggleSwitch(data.auto, 'Switch accounts automatically', (on) => run('auto', on));
    rows.push(detailRow('Switch automatically', 'When the account in use hits its 5-hour or weekly limit, or runs out of credit, continue with the next one.', auto));
    const form = element('form', 'provider-inline-form');
    const key = element('input', 'resource-input');
    if (!isAgent) {
      key.type = 'password';
      key.placeholder = 'Paste another API key';
      key.autocomplete = 'off';
      key.setAttribute('aria-label', 'API key of the account');
      form.append(key);
    }
    const add = element('button', 'action-button', isAgent ? 'Add account' : 'Add key');
    add.type = 'submit';
    form.append(add);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!isAgent && !key.value.trim()) return;
      add.disabled = true;
      try {
        const { added } = await window.relayAccounts.action(id, 'add', isAgent ? '' : { key: key.value });
        if (isAgent) await window.relaySetup.action('login', id, added);
        await renderProviderCards(true);
      } catch (error) { note.textContent = aiError(error); add.disabled = false; }
    });
    card.replaceChildren(...rows, form);
    form.addEventListener('submit', () => { if (isAgent) note.textContent = `Sign in with the other ${name} account in the browser (a private window keeps the first one signed in).`; });
  };
  void redraw().catch((error) => { note.textContent = aiError(error); card.replaceChildren(); });
  return [heading, card, note];
}

// Variables the agent's program starts with. A saved value is never shown again.
function providerVariables(id, agent) {
  const heading = element('h5', 'detail-subheading', 'Environment variables');
  const card = element('div', 'settings-card');
  for (const name of agent.envNames ?? []) {
    const remove = element('button', 'action-button', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', async () => { await agentsApi.configure(id, { unsetEnv: name }); await renderProviderCards(true); });
    card.append(detailRow(name, 'Saved, encrypted on this computer.', remove));
  }
  const form = element('form', 'provider-inline-form');
  const name = element('input', 'resource-input');
  name.placeholder = 'NAME';
  name.spellcheck = false;
  name.maxLength = 100;
  name.setAttribute('aria-label', 'Variable name');
  const value = element('input', 'resource-input');
  value.type = 'password';
  value.placeholder = 'Value';
  value.autocomplete = 'off';
  value.setAttribute('aria-label', 'Variable value');
  const add = element('button', 'action-button', 'Add variable');
  add.type = 'submit';
  form.append(name, value, add);
  const note = element('p', 'modal-note');
  note.role = 'status';
  note.textContent = `Set each time ${agent.name} starts, for example an API key or a base URL.`;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await agentsApi.configure(id, { setEnv: { name: name.value, value: value.value } });
      await renderProviderCards(true);
    } catch (error) { note.textContent = aiError(error); }
  });
  card.append(form);
  return [heading, card, note];
}

function renderProviderDetail() {
  const id = providerSelection;
  const agent = agentStatuses.find((item) => item.id === id);
  const api = apiStatuses.find((item) => item.id === id);
  const head = element('header', 'provider-detail-head');
  const mark = element('span', 'provider-row-mark');
  mark.append(providerMark(id, 20));
  head.append(mark, element('h4', '', agent ? agent.displayName || agent.name : api?.name ?? 'Ollama'));
  const card = element('div', 'settings-card');
  providerDetail.replaceChildren(head, card);

  if (agent) {
    if (agent.version) head.append(element('code', 'provider-version', 'v' + agent.version));
    const refresh = element('button', 'icon-button');
    refresh.type = 'button';
    refresh.title = 'Check again';
    refresh.setAttribute('aria-label', 'Check again');
    refresh.innerHTML = '<i class="ph ph-arrow-clockwise" aria-hidden="true"></i>';
    refresh.addEventListener('click', () => void renderProviderCards(true));
    head.append(refresh);
    const status = element('span', 'detail-status', agent.detail);
    status.dataset.state = agent.available && agent.authenticated ? 'ok' : 'error';
    const statusRow = detailRow('Status', '', status);
    card.append(statusRow);
    void window.relaySetupView?.settingsControl(id).then((control) => { if (control) statusRow.append(control); });
    const nameInput = element('input', 'resource-input');
    nameInput.value = agent.displayName ?? '';
    nameInput.placeholder = agent.name;
    nameInput.maxLength = 60;
    nameInput.setAttribute('aria-label', 'Display name');
    nameInput.addEventListener('change', async () => {
      await agentsApi.configure(id, { displayName: nameInput.value });
      await renderProviderCards(true);
    });
    card.append(detailRow('Display name', 'Shown in the model picker.', nameInput));
    providerDetail.append(element('h5', 'detail-subheading', 'Runtime'));
    const runtime = element('form', 'settings-card');
    const binary = element('input', 'resource-input');
    binary.value = agent.binary ?? '';
    binary.placeholder = agent.binaryPath || 'Not found';
    binary.spellcheck = false;
    binary.setAttribute('aria-label', 'Binary path');
    const home = element('input', 'resource-input');
    home.value = agent.home ?? '';
    home.placeholder = agent.homeDefault;
    home.spellcheck = false;
    home.setAttribute('aria-label', 'Home path');
    const save = element('button', 'action-button primary', 'Save runtime');
    save.type = 'submit';
    const note = element('p', 'modal-note');
    runtime.append(
      detailRow('Binary path', `Path to the ${agent.name} executable. Leave empty to detect it automatically.`, binary),
      detailRow(({ codex: 'CODEX_HOME path', antigravity: 'Data folder (.gemini)', xai: 'GROK_HOME path' })[id] ?? 'CLAUDE_CONFIG_DIR path', 'Custom home and config directory.', home),
      detailRow('', '', save),
    );
    runtime.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        await agentsApi.configure(id, { binary: binary.value, home: home.value });
        await renderProviderCards(true);
      } catch (error) {
        note.textContent = aiError(error);
        save.disabled = false;
      }
    });
    providerDetail.append(runtime, note);
    providerDetail.append(...providerAccounts(id, agent.name, true));
    providerDetail.append(...providerModels(id, agent.models?.filter((model) => !model.locked) ?? [], agent));
    providerDetail.append(...providerVariables(id, agent));
    const help = element('p', 'section-intro', id === 'antigravity'
      ? 'Relay runs the Antigravity CLI with your Google sign-in, without opening the app. Relay asks for approval by the rules of the current mode. Google’s terms restrict use with other software, so check that your account allows it.'
      : id === 'codex'
      ? 'Relay runs the Codex CLI with your ChatGPT sign-in. In Chat, Plan, Ask and Review it uses a read-only sandbox; Auto lets it edit the workspace.'
      : id === 'xai'
      ? 'Relay uses your Grok CLI sign-in. Chat supports text. In Code mode Grok can inspect workspace files and propose changes.'
      : 'Relay runs Claude Code with your Claude sign-in. In Chat, Ask and Review it cannot edit or run commands; Plan uses plan mode; Auto accepts file edits.');
    providerDetail.append(help);
    return;
  }

  if (id === 'local') {
    const open = element('button', 'action-button', 'Open Ollama settings');
    open.type = 'button';
    open.addEventListener('click', () => showSettingsSection('ollama'));
    const localRow = detailRow('Local models', 'Server address, installed models and downloads.', open);
    card.append(localRow);
    void window.relaySetupView?.settingsControl('local').then((control) => { if (control) localRow.append(control); });
    return;
  }

  if (!api) return;
  const status = element('span', 'detail-status', api.configured ? 'Connected with an API key' : 'Not connected');
  status.dataset.state = api.configured ? 'ok' : 'error';
  card.append(detailRow('Status', providerBlurbs[api.id] ?? '', status));
  const form = element('form', 'provider-key');
  const input = element('input', 'resource-input');
  input.type = 'password';
  input.placeholder = api.configured ? '•••••••• saved — paste a new key to replace' : (api.id === 'custom' ? 'API key (optional for localhost)' : 'Paste API key');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 500;
  input.setAttribute('aria-label', `${api.name} API key`);
  const save = element('button', 'action-button primary', api.configured ? 'Replace' : 'Connect');
  save.type = 'submit';
  const remove = element('button', 'action-button', 'Remove');
  remove.type = 'button';
  remove.hidden = !api.configured;
  form.append(input, save, remove);
  card.append(detailRow('API key', 'Encrypted with the system keychain. Requests send your conversation to the provider and may cost money.', form));
  const baseInput = element('input', 'resource-input');
  baseInput.type = 'url';
  baseInput.value = api.baseUrl ?? '';
  baseInput.placeholder = api.base || 'https://api.example.com/v1/';
  baseInput.spellcheck = false;
  baseInput.maxLength = 300;
  baseInput.setAttribute('aria-label', `${api.name} base URL`);
  card.append(detailRow(api.id === 'custom' ? 'Base URL' : 'Base URL (optional)', api.baseHint || 'Leave empty for the default endpoint, or set a regional/custom OpenAI-compatible URL.', baseInput));
  const modelsInput = element('input', 'resource-input');
  modelsInput.type = 'text';
  modelsInput.value = (api.customModels ?? []).join(', ');
  modelsInput.placeholder = 'Optional extra model IDs, comma-separated';
  modelsInput.spellcheck = false;
  modelsInput.maxLength = 1000;
  modelsInput.setAttribute('aria-label', `${api.name} extra model IDs`);
  card.append(detailRow('Extra model IDs', 'Optional model IDs to include if the provider does not list them via /models.', modelsInput));
  const getKey = element('button', 'link-button');
  getKey.type = 'button';
  getKey.innerHTML = 'Get a key <i class="ph ph-arrow-square-out" aria-hidden="true"></i>';
  getKey.addEventListener('click', () => void providersApi.openConsole(api.id));
  const note = element('p', 'modal-note');
  note.role = 'status';
  providerDetail.append(getKey, note);
  if (api.configured) {
    providerDetail.append(...providerAccounts(api.id, api.name, false));
    const slot = element('div', 'provider-models-slot');
    providerDetail.append(slot);
    void loadCatalog(api.id).then((list) => { if (slot.isConnected) slot.replaceChildren(...providerModels(api.id, list.map((model) => ({ id: model })))); }).catch(() => {});
  }

  async function configure(key, { removeAll = false } = {}) {
    if (providerBusy) return;
    providerBusy = true;
    save.disabled = remove.disabled = true;
    note.textContent = removeAll ? 'Removing key…' : 'Checking endpoint and loading models…';
    try {
      const options = removeAll ? {} : { baseUrl: baseInput.value.trim(), customModels: modelsInput.value.trim() };
      const models = await providersApi.configure(api.id, removeAll ? '' : key, options);
      catalogs.delete(api.id);
      if (!removeAll) catalogs.set(api.id, models);
      if (removeAll && selectedProvider === api.id) chooseModel('', 'local');
      await renderProviderCards(true);
      providerDetail.querySelector('.modal-note:last-child').textContent = removeAll ? 'Key removed.' : `Connected. ${models.length} model${models.length === 1 ? '' : 's'} in the model picker.`;
    } catch (error) {
      note.textContent = aiError(error);
    } finally {
      providerBusy = false;
      save.disabled = remove.disabled = false;
    }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const key = input.value.trim();
    if (key || api.id === 'custom') void configure(key);
    else note.textContent = 'Paste an API key to connect or replace.';
  });
  remove.addEventListener('click', () => void configure('', { removeAll: true }));
}
document.getElementById('providers-refresh').addEventListener('click', () => void renderProviderCards(true));
document.getElementById('providers-update').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (!await window.relayConfirm('Each installed CLI runs its own update command. A reply being written by one of them may be interrupted.', { title: 'Update all providers?', ok: 'Update' })) return;
  button.disabled = true;
  providersChecked.textContent = 'Updating…';
  try {
    const results = await agentsApi.updateAll();
    for (const result of results) {
      const text = !result.ok ? `${result.name}: update failed. ${result.detail}`
        : result.after && result.after !== result.before ? `${result.name} updated: ${result.before} → ${result.after}` : `${result.name} is up to date${result.after ? ` (${result.after})` : ''}.`;
      window.showToast?.(text, { key: 'update-' + result.id });
    }
    if (!results.length) window.showToast?.('No installed CLI to update.');
  } catch (error) { window.showToast?.(aiError(error)); }
  button.disabled = false;
  await renderProviderCards(true);
});
document.getElementById('add-provider-toggle').addEventListener('click', () => { showAddList = true; void renderProviderCards(false); });
settingsDialog.addEventListener('close', () => {
  for (const input of providerDetail.querySelectorAll('input[type=password]')) input.value = '';
});

// Ollama section
const ollamaModelsList = document.getElementById('ollama-models');
const ollamaStatus = document.getElementById('ollama-status');
const ollamaHost = document.getElementById('ollama-host');
const sizeFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const formatSize = (bytes) => !bytes ? '' : bytes >= 1e9 ? sizeFormat.format(bytes / 1e9) + ' GB' : sizeFormat.format(bytes / 1e6) + ' MB';

async function renderOllamaSection() {
  try {
    const { host } = await aiService.config();
    if (document.activeElement !== ollamaHost) ollamaHost.value = host.replace(/^http:\/\//, '');
  } catch { /* Keep the field as typed. */ }
  ollamaStatus.textContent = 'Checking…';
  ollamaStatus.dataset.state = '';
  let details;
  try {
    details = await aiService.details();
  } catch (error) {
    ollamaStatus.textContent = aiError(error);
    ollamaStatus.dataset.state = 'error';
    ollamaModelsList.replaceChildren(element('li', 'ollama-empty', 'Ollama is not reachable. Install it from ollama.com or start the Ollama app.'));
    return;
  }
  ollamaStatus.textContent = `Connected · Ollama ${details.version}`;
  ollamaStatus.dataset.state = 'ok';
  catalogs.set('local', details.models.map((model) => model.name).sort());
  const running = new Map(details.running.map((model) => [model.name, model]));
  if (!details.models.length) {
    ollamaModelsList.replaceChildren(element('li', 'ollama-empty', 'No models installed yet. Download one below.'));
    return;
  }
  ollamaModelsList.replaceChildren(...details.models.toSorted((a, b) => a.name.localeCompare(b.name)).map((model) => {
    const item = element('li', 'ollama-model');
    item.append(modelMark(model.name, 'local', 18));
    const text = element('div', 'ollama-model-text');
    const title = element('div', 'ollama-model-title');
    title.append(element('strong', '', prettyLocal(model.name)), element('code', 'provider-version', model.name));
    const loaded = running.get(model.name);
    if (loaded) title.append(element('span', 'status-pill on-pill', 'Loaded' + (loaded.vram ? ' · ' + formatSize(loaded.vram) + ' VRAM' : '')));
    text.append(title, element('small', '', [model.parameters, model.quantization, formatSize(model.size), model.family].filter(Boolean).join(' · ')));
    item.append(text);
    const actions = element('div', 'ollama-model-actions');
    const use = element('button', 'action-button', selectedProvider === 'local' && selectedModel === model.name ? 'In use' : 'Use');
    use.type = 'button';
    use.disabled = selectedProvider === 'local' && selectedModel === model.name;
    use.addEventListener('click', () => { chooseModel(model.name, 'local'); void renderOllamaSection(); });
    actions.append(use);
    if (loaded) {
      const unload = element('button', 'action-button', 'Unload');
      unload.type = 'button';
      unload.title = 'Free its memory now';
      unload.addEventListener('click', async () => { unload.disabled = true; await aiService.unload(model.name).catch(() => {}); void renderOllamaSection(); });
      actions.append(unload);
    }
    const remove = element('button', 'icon-button danger-icon');
    remove.type = 'button';
    remove.title = 'Delete model';
    remove.setAttribute('aria-label', 'Delete ' + model.name);
    remove.innerHTML = '<i class="ph ph-trash" aria-hidden="true"></i>';
    remove.addEventListener('click', async () => {
      if (remove.dataset.confirm !== '1') {
        remove.dataset.confirm = '1';
        remove.title = 'Click again to delete ' + model.name;
        remove.classList.add('confirming');
        setTimeout(() => { delete remove.dataset.confirm; remove.classList.remove('confirming'); }, 3000);
        return;
      }
      remove.disabled = true;
      try {
        await aiService.remove(model.name);
        if (selectedProvider === 'local' && selectedModel === model.name) chooseModel('', 'local');
      } catch (error) { ollamaStatus.textContent = aiError(error); }
      void renderOllamaSection();
    });
    actions.append(remove);
    item.append(actions);
    return item;
  }));
}

document.getElementById('ollama-host-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await aiService.setHost(ollamaHost.value);
    catalogs.delete('local');
    await renderOllamaSection();
  } catch (error) {
    ollamaStatus.textContent = aiError(error);
    ollamaStatus.dataset.state = 'error';
  }
});
document.getElementById('ollama-host-reset').addEventListener('click', async () => {
  await aiService.setHost('');
  catalogs.delete('local');
  await renderOllamaSection();
});
document.getElementById('ollama-refresh').addEventListener('click', () => void renderOllamaSection());
for (const button of settingsDialog.querySelectorAll('[data-open-section]')) {
  button.addEventListener('click', () => showSettingsSection(button.dataset.openSection));
}

// Memory, as in Claude: "You" (Preferences, Profile) and Topics, each a row with what it is about and when it changed;
// a row opens its facts. The model chosen in the chat sorts new facts into topics and carries out "Tell Relay what to change".
const memoryTopicsKey = 'relay.memoryTopics.v1';
const memoryAbout = readLocal(memoryTopicsKey, { topics: {}, you: {} });
let memoryTab = 'chat';
let memoryOpen = null; // { kind: 'group' | 'topic' | 'project' | 'new', name }
let memoryBusy = false;
const memoryStatus = () => document.getElementById('memory-status');
// The memory of each model app, read from its folder: shown here, written by that app.
async function renderAppMemory() {
  const box = document.getElementById('app-memory');
  const apps = await window.relayConnectors?.memory().catch(() => []) ?? [];
  if (!apps.length) { box.replaceChildren(); return; }
  const group = element('div', 'memory-group');
  box.replaceChildren(element('h4', 'memory-table-title', 'In other apps'), group);
  group.append(...apps.map((app) => {
    const section = document.createElement('details');
    section.className = 'claude-memory';
    const head = document.createElement('summary');
    head.append(element('strong', '', app.name), element('small', '', String(app.notes.length)), element('span', '', app.note || 'Used only by its own models'));
    const list = element('div', 'claude-notes');
    list.append(...app.notes.map((note) => {
      const item = document.createElement('details');
      item.className = 'claude-note';
      const title = document.createElement('summary');
      title.append(element('strong', '', note.name), element('span', '', note.description));
      item.append(title, element('pre', '', note.text), element('small', '', note.file));
      return item;
    }));
    if (!app.notes.length) list.append(element('p', 'conn-empty', 'No saved memory yet.'));
    section.append(head, list);
    return section;
  }));
}
function memoryStamp() {
  let changed = false;
  for (const note of savedNotes) {
    if (!note.id) { note.id = crypto.randomUUID(); changed = true; }
    if (!note.at) { note.at = Date.now(); changed = true; }
  }
  if (changed) writeLocal('relay.memory.v1', savedNotes);
}
const inMemoryTab = (note) => (memoryTab === 'code' ? ['global', 'code', 'project'] : ['global', 'chat']).includes(note.scope ?? 'global');
const updatedText = (stamp) => 'Updated ' + new Date(stamp).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', ...(new Date(stamp).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
function memoryGroups() {
  const notes = savedNotes.filter(inMemoryTab);
  const rows = { you: [], topics: [], projects: [], loose: [] };
  const add = (list, kind, name, about, members) => { if (members.length) list.push({ kind, name, about, members, at: Math.max(...members.map((note) => note.at ?? 0)) }); };
  add(rows.you, 'group', 'Preferences', memoryAbout.you?.preferences || 'How you want Relay to respond', notes.filter((note) => note.group === 'preferences'));
  add(rows.you, 'group', 'Profile', memoryAbout.you?.profile || 'Who you are', notes.filter((note) => note.group === 'profile'));
  const topicNames = [...new Set(notes.filter((note) => note.group === 'topic' && note.topic).map((note) => note.topic))];
  for (const name of topicNames) add(rows.topics, 'topic', name, memoryAbout.topics?.[name] || '', notes.filter((note) => note.group === 'topic' && note.topic === name));
  rows.topics.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  if (memoryTab === 'code') {
    const projects = [...new Set(notes.filter((note) => note.scope === 'project').map((note) => note.label || note.project))];
    for (const name of projects) add(rows.projects, 'project', name, 'Facts for this project only', notes.filter((note) => note.scope === 'project' && (note.label || note.project) === name));
  }
  add(rows.loose, 'new', 'Not sorted yet', 'New facts; Organize sorts them into topics', notes.filter((note) => !note.group || (note.group === 'topic' && !note.topic)));
  return rows;
}
function renderMemoryTable() {
  const table = document.getElementById('memory-table');
  const rows = memoryGroups();
  const block = (title, list) => {
    if (!list.length) return [];
    const icon = (name) => { const i = document.createElement('i'); i.className = 'ph ' + name; i.setAttribute('aria-hidden', 'true'); return i; };
    const kindIcon = (row) => row.kind === 'group' ? (row.name === 'Profile' ? 'ph-user' : 'ph-sliders-horizontal') : row.kind === 'topic' ? 'ph-hash' : row.kind === 'project' ? 'ph-folder-simple' : 'ph-sparkle';
    const group = element('div', 'memory-group');
    group.append(...list.map((row) => {
      const button = element('button', 'memory-row');
      button.type = 'button';
      const badge = element('span', 'memory-row-icon');
      badge.append(icon(kindIcon(row)));
      button.append(badge, element('strong', '', row.name), element('span', 'memory-about', row.about || row.members.map((note) => note.text).join(' · ')), element('time', '', updatedText(row.at)), icon('ph-caret-right'));
      button.title = row.members.length + ' fact' + (row.members.length === 1 ? '' : 's');
      button.addEventListener('click', () => openMemory(row));
      return button;
    }));
    return [element('h4', 'memory-table-title', title), group];
  };
  const parts = [...block('You', rows.you), ...block('Topics', rows.topics), ...block('Projects', rows.projects), ...block('New', rows.loose)];
  if (!parts.length) {
    const empty = element('div', 'memory-empty');
    const iconBox = element('div', 'memory-empty-icon');
    const brain = document.createElement('i');
    brain.className = 'ph ph-brain';
    brain.setAttribute('aria-hidden', 'true');
    iconBox.append(brain);
    empty.append(iconBox, element('strong', '', 'Nothing saved yet'), element('small', '', 'Relay remembers lasting facts as you chat, or you can add one below for all providers or specific ones.'));
    table.replaceChildren(empty);
  } else table.replaceChildren(...parts);
  for (const tab of document.querySelectorAll('[data-memory-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.memoryTab === memoryTab));
}
function openMemory(row) {
  memoryOpen = { kind: row.kind, name: row.name };
  renderMemory();
  document.querySelector('.settings-content').scrollTop = 0;
}
function memoryRowNotes() {
  if (!memoryOpen) return [];
  return savedNotes.filter(inMemoryTab).filter((note) => memoryOpen.kind === 'group' ? note.group === memoryOpen.name.toLowerCase()
    : memoryOpen.kind === 'topic' ? note.group === 'topic' && note.topic === memoryOpen.name
    : memoryOpen.kind === 'project' ? note.scope === 'project' && (note.label || note.project) === memoryOpen.name
    : !note.group || (note.group === 'topic' && !note.topic));
}
async function organizeMemory(all = false) {
  if (memoryBusy) return;
  if (typeof selectedModel !== 'string' || !selectedModel) {
    if (all) memoryStatus().textContent = 'Choose a model in the chat first.';
    return;
  }
  memoryStamp();
  const loose = savedNotes.filter((note) => all || !note.group || (note.group === 'topic' && !note.topic));
  if (!loose.length) {
    if (all) memoryStatus().textContent = savedNotes.length ? 'Everything is already organized.' : 'There is nothing saved yet.';
    return;
  }
  const organizeBtn = document.getElementById('memory-organize');
  memoryBusy = true;
  if (organizeBtn) organizeBtn.disabled = true;
  memoryStatus().textContent = 'Sorting ' + loose.length + ' fact' + (loose.length === 1 ? '' : 's') + ' into topics…';
  try {
    const topics = [...new Set(savedNotes.map((note) => note.topic).filter(Boolean))];
    const answer = await aiService.memory({ task: 'organize', provider: selectedProvider, model: selectedModel, notes: loose.map(({ id, text }) => ({ id, text })), topics });
    for (const item of answer?.notes ?? []) {
      const note = savedNotes.find((entry) => entry.id === item?.id);
      if (!note || !['preferences', 'profile', 'topic'].includes(item.group)) continue;
      note.group = item.group;
      note.topic = item.group === 'topic' && typeof item.topic === 'string' ? item.topic.trim().slice(0, 60) : undefined;
    }
    if (answer?.topics && typeof answer.topics === 'object') for (const [name, about] of Object.entries(answer.topics)) if (typeof about === 'string') memoryAbout.topics[name.slice(0, 60)] = about.slice(0, 160);
    if (answer?.you && typeof answer.you === 'object') for (const key of ['preferences', 'profile']) if (typeof answer.you[key] === 'string') memoryAbout.you[key] = answer.you[key].slice(0, 160);
    writeLocal(memoryTopicsKey, memoryAbout);
    writeLocal('relay.memory.v1', savedNotes);
    memoryStatus().textContent = '';
  } catch (error) { memoryStatus().textContent = 'Could not sort the memory: ' + aiError(error); }
  memoryBusy = false;
  if (organizeBtn) organizeBtn.disabled = false;
  renderMemory();
}
document.getElementById('memory-organize').addEventListener('click', () => void organizeMemory(true));
for (const tab of document.querySelectorAll('[data-memory-tab]')) tab.addEventListener('click', () => { memoryTab = tab.dataset.memoryTab; memoryOpen = null; renderMemory(); });
document.getElementById('memory-back').addEventListener('click', () => { memoryOpen = null; renderMemory(); });
document.getElementById('memory-ask').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.getElementById('memory-ask-input');
  const send = document.getElementById('memory-ask-send');
  const instruction = input.value.trim();
  if (!instruction || memoryBusy) return;
  if (typeof selectedModel !== 'string' || !selectedModel) { memoryStatus().textContent = 'Choose a model in the chat first.'; return; }
  memoryStamp();
  memoryBusy = true;
  input.disabled = true;
  if (send) send.disabled = true;
  memoryStatus().textContent = 'Working on it…';
  try {
    const topics = [...new Set(savedNotes.map((note) => note.topic).filter(Boolean))];
    const answer = await aiService.memory({ task: 'edit', provider: selectedProvider, model: selectedModel, instruction, topics,
      ...(memoryOpen ? { context: { kind: memoryOpen.kind, name: memoryOpen.name } } : {}),
      notes: savedNotes.map(({ id, text, group, topic }) => ({ id, text, group, topic })) });
    let count = 0;
    for (const change of answer?.changes ?? []) {
      const note = savedNotes.find((entry) => entry.id === change?.id);
      if (change?.op === 'delete' && note) { savedNotes.splice(savedNotes.indexOf(note), 1); count++; }
      else if (change?.op === 'update' && note && typeof change.text === 'string' && change.text.trim()) {
        note.text = change.text.trim().slice(0, 600);
        if (['preferences', 'profile', 'topic'].includes(change.group)) {
          note.group = change.group;
          note.topic = change.group === 'topic' && typeof change.topic === 'string' ? change.topic.trim().slice(0, 60) : undefined;
        }
        note.at = Date.now();
        count++;
      } else if (change?.op === 'add' && typeof change.text === 'string' && change.text.trim() && savedNotes.length < 500) {
        savedNotes.unshift({ id: crypto.randomUUID(), at: Date.now(), scope: memoryTab === 'code' ? 'code' : 'global', text: change.text.trim().slice(0, 600),
          ...(['preferences', 'profile', 'topic'].includes(change.group) && { group: change.group }), ...(change.group === 'topic' && typeof change.topic === 'string' && { topic: change.topic.trim().slice(0, 60) }) });
        count++;
      }
    }
    if (answer?.topics && typeof answer.topics === 'object') for (const [name, about] of Object.entries(answer.topics)) if (typeof about === 'string' && about.trim()) memoryAbout.topics[name.slice(0, 60)] = about.trim().slice(0, 160);
    if (answer?.you && typeof answer.you === 'object') for (const key of ['preferences', 'profile']) if (typeof answer.you[key] === 'string' && answer.you[key].trim()) memoryAbout.you[key] = answer.you[key].trim().slice(0, 160);
    writeLocal(memoryTopicsKey, memoryAbout);
    writeLocal('relay.memory.v1', savedNotes);
    input.value = '';
    memoryStatus().textContent = typeof answer?.say === 'string' && answer.say ? answer.say.slice(0, 300) : count ? `Changed ${count} fact${count === 1 ? '' : 's'}.` : 'Nothing to change.';
  } catch (error) { memoryStatus().textContent = aiError(error); }
  memoryBusy = false;
  input.disabled = false;
  if (send) send.disabled = false;
  renderMemory();
  input.focus();
});
let memoryHomeProviders = ['all'];
let memoryDetailProviders = ['all'];
function renderMemoryProviderPills(container, selected, onChange) {
  if (!container) return;
  const list = window.relaySkills?.allProviders?.() ?? Object.entries(providerInfo).map(([id, info]) => [id, info?.name || id]);
  const isAll = !selected.length || selected.includes('all');
  const items = [['all', 'All providers'], ...list];
  container.replaceChildren(...items.map(([id, label]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'skills-provider-pill';
    btn.setAttribute('aria-pressed', String(id === 'all' ? isAll : (!isAll && selected.includes(id))));
    if (id === 'all') {
      const globe = document.createElement('i');
      globe.className = 'ph ph-globe-simple';
      globe.setAttribute('aria-hidden', 'true');
      btn.append(globe);
    }
    btn.append(label);
    btn.addEventListener('click', () => {
      let next;
      if (id === 'all') next = ['all'];
      else {
        const set = new Set(selected.filter((p) => p !== 'all'));
        if (set.has(id)) set.delete(id); else set.add(id);
        next = set.size ? [...set] : ['all'];
      }
      onChange(next);
      renderMemoryProviderPills(container, next, onChange);
    });
    return btn;
  }));
}

function renderMemory() {
  memoryStamp();
  const list = document.getElementById('memory-list');
  document.dispatchEvent(new Event('memory-changed'));
  const home = document.getElementById('memory-home');
  const detail = document.getElementById('memory-detail');
  if (memoryOpen && !memoryRowNotes().length) memoryOpen = null;
  home.hidden = Boolean(memoryOpen);
  detail.hidden = !memoryOpen;
  renderMemoryProviderPills(document.getElementById('memory-home-providers'), memoryHomeProviders, (next) => { memoryHomeProviders = next; });
  renderMemoryProviderPills(document.getElementById('memory-detail-providers'), memoryDetailProviders, (next) => { memoryDetailProviders = next; });
  if (!memoryOpen) { renderMemoryTable(); return; }
  document.getElementById('memory-detail-title').textContent = memoryOpen.name;
  document.getElementById('memory-detail-about').textContent = memoryOpen.kind === 'topic' ? memoryAbout.topics?.[memoryOpen.name] ?? '' : memoryOpen.kind === 'group' ? memoryAbout.you?.[memoryOpen.name.toLowerCase()] ?? '' : '';
  list.replaceChildren(...memoryRowNotes().map((entry) => {
    const item = document.createElement('li');
    const body = document.createElement('div');
    body.style.flex = '1';
    const text = document.createElement('span');
    text.textContent = entry.text;
    text.title = (entry.label ?? ({ chat: 'Chat', code: 'Code', global: 'Everywhere', project: 'Project' }[entry.scope] ?? 'Everywhere')) + (entry.at ? ' · ' + updatedText(entry.at) : '');
    body.append(text);
    const providers = Array.isArray(entry.providers) && entry.providers.length ? entry.providers : ['all'];
    const meta = element('div', 'memory-item-meta');
    for (const p of providers) {
      const label = p === 'all' ? 'All providers' : (providerInfo[p]?.name ?? p);
      meta.append(element('span', 'skill-provider-badge' + (p === 'all' ? ' all' : ''), label));
    }
    body.append(meta);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'action-button';
    remove.textContent = 'Forget';
    remove.addEventListener('click', () => {
      savedNotes.splice(savedNotes.indexOf(entry), 1);
      writeLocal('relay.memory.v1', savedNotes);
      renderMemory();
    });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'action-button';
    edit.textContent = 'Edit';
    edit.onclick = () => {
      const field = document.createElement('textarea');
      field.value = entry.text;
      field.maxLength = 600;
      field.setAttribute('aria-label', 'Edit memory');
      text.replaceWith(field);
      edit.textContent = 'Save';
      edit.onclick = () => {
        if (!field.value.trim()) return;
        entry.text = field.value.trim();
        entry.at = Date.now();
        writeLocal('relay.memory.v1', savedNotes);
        renderMemory();
      };
      field.focus();
    };
    item.append(body, edit, remove);
    return item;
  }));
}

function remember(text, scope, providers = ['all']) {
  const project = scope === 'project' ? currentProject() : undefined;
  if (scope === 'project' && !project) return 'Choose a workspace in Code first.';
  text = text.trim();
  if (!text || text.length > 600) return 'Enter a note between 1 and 600 characters.';
  const normalizedProviders = Array.isArray(providers) && providers.length && !providers.includes('all') ? [...new Set(providers)] : ['all'];
  if (savedNotes.some(note => note.scope === scope && note.project === project && note.text === text)) return '';
  if (savedNotes.length >= 500) return 'Forget an existing note before adding more.';
  const label = project ? document.getElementById('workspace-root').dataset.project : undefined;
  // A fact added inside an open group or topic belongs to it; one saved by the AI is sorted the next time Memory opens.
  const place = memoryOpen?.kind === 'group' ? { group: memoryOpen.name.toLowerCase() } : memoryOpen?.kind === 'topic' ? { group: 'topic', topic: memoryOpen.name } : {};
  savedNotes.unshift({ id: crypto.randomUUID(), at: Date.now(), scope, project, label, text, providers: normalizedProviders, ...(settingsDialog.open && place) });
  writeLocal('relay.memory.v1', savedNotes);
  renderMemory();
  return '';
}

// The AI asked to forget something: drop the saved note that matches best.
function forgetMemory(text, project) {
  const words = (value) => new Set((String(value).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map((word) => word.slice(0, 4)));
  const target = words(text);
  if (!target.size) return 0;
  const lowered = String(text).toLowerCase().trim();
  const scored = savedNotes.filter((note) => !note.project || !project || note.project === project).map((note) => {
    const have = words(note.text);
    const shared = [...target].filter((word) => have.has(word)).length;
    const score = note.text.toLowerCase().includes(lowered) || lowered.includes(note.text.toLowerCase()) ? 99 : shared / Math.min(target.size, have.size || 1);
    return { note, score, shared };
  }).filter(({ score, shared }) => score >= 0.6 && shared >= 1).toSorted((a, b) => b.score - a.score);
  if (!scored.length) return 0;
  const best = scored[0].score;
  const doomed = scored.filter(({ score }) => score >= best - 0.001).slice(0, 3).map(({ note }) => note);
  for (const note of doomed) savedNotes.splice(savedNotes.indexOf(note), 1);
  writeLocal('relay.memory.v1', savedNotes);
  renderMemory();
  return doomed.length;
}

document.getElementById('save-memory-home')?.addEventListener('click', () => {
  const field = document.getElementById('memory-home-text');
  const scope = document.getElementById('memory-home-scope').value;
  const error = remember(field.value, scope, memoryHomeProviders);
  document.getElementById('memory-status').textContent = error || 'Memory saved on this device.';
  if (!error) field.value = '';
});

document.getElementById('save-memory')?.addEventListener('click', () => {
  const field = document.getElementById('memory-text');
  const error = remember(field.value, document.getElementById('memory-scope').value, memoryDetailProviders);
  document.getElementById('memory-status').textContent = error || 'Memory saved on this device.';
  if (!error) field.value = '';
});
renderMemory();

function settingsForTurn(model, mode, prompt, provider = selectedProvider, chat = shownChat()) {
  const onScreen = chat === shownChat() && model === selectedModel && provider === selectedProvider && !thinkingLevel.disabled;
  const thinking = onScreen ? thinkingLevel.value : effortFor(provider, model, chat) || undefined;
  keepEffort(chat, provider, model, thinking);
  const code = mode !== 'chat';
  const skillInstructions = window.relaySkills?.instructionsFor
    ? window.relaySkills.instructionsFor(provider)
    : (() => { const legacy = readLocal(skillInstructionsKey, {}); return [legacy.all, legacy[provider]]; })();
  const project = code ? currentProject() : undefined;
  const words = new Set(prompt.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const eligible = savedNotes.filter((note) => {
    const scopeOk = note.scope === 'global' || note.scope === (code ? 'code' : 'chat')
      || (project && note.scope === 'project' && note.project === project);
    const providerOk = !Array.isArray(note.providers) || !note.providers.length || note.providers.includes('all') || note.providers.includes(provider);
    return scopeOk && providerOk;
  });
  const score = (note) => Number(note.scope === 'project') +
    (note.text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((word) => words.has(word)).length;
  return {
    thinking,
    context: Number(settingsControls['context-window'].value),
    generation: Number(settingsControls['generation-limit'].value),
    localLight: settingsControls['local-light-mode'].checked,
    keepAlive: settingsControls['ollama-keep-alive'].value || undefined,
    imageGenerator: relaySettings['image-generator'] || 'auto',
    webPolicy: code ? settingsControls['code-web'].value : undefined,
    instructions: code ? settingsControls['code-instructions'].value : undefined,
    skillInstructions,
    usageRates: typeof usageRates === 'object' ? usageRates : undefined,
    autoMemory: settingsControls['auto-memory'].checked && settingsControls['use-memory'].checked,
    claudeMemory: settingsControls['use-memory'].checked,
    projectRules: settingsControls['project-rules'].checked,
    lazyTools: settingsControls['lazy-tools'].checked,
    codexFast: settingsControls['codex-fast'].checked,
    claudeUltracode: settingsControls['claude-ultracode'].checked,
    memory: settingsControls['use-memory'].checked
      ? eligible.toSorted((a, b) => score(b) - score(a)).slice(0, 16).map((note) => note.text)
      : [],
  };
}
