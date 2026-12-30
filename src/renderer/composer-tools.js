const composerTools = document.getElementById('composer-tools');
const skillsDialog = document.getElementById('skills-dialog');
const skillScope = document.getElementById('skill-provider');
const skillInstructionsInput = document.getElementById('skill-instructions');
const skillSaveStatus = document.getElementById('skill-save-status');
const skillFilter = document.getElementById('installed-skill-filter');
const skillList = document.getElementById('installed-skills');
const skillListStatus = document.getElementById('installed-skill-status');
let installedSkills = [];
let skillsLoad = 0;

function renderInstalledSkills() {
  const query = skillFilter.value.trim().toLowerCase();
  const matches = installedSkills.filter(({ name, provider }) =>
    `${name} ${provider} ${providerInfo[provider]?.name ?? ''}`.toLowerCase().includes(query));
  skillList.replaceChildren(...matches.map(({ name, provider, key }) => {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = name;
    const badge = document.createElement('small');
    badge.textContent = providerInfo[provider]?.name ?? provider;
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'action-button';
    use.textContent = 'Use';
    use.setAttribute('aria-label', 'Use ' + name);
    use.addEventListener('click', () => {
      if (activeTurn) {
        skillListStatus.textContent = 'Wait for the current reply to finish.';
        return;
      }
      skillsDialog.close();
      closeComposerTools();
      promptField.value = `$${key} ${promptField.value.replace(/^\$[^\s]+\s*/u, '')}`;
      promptField.focus();
      updateComposer();
    });
    row.append(label, badge, use);
    return row;
  }));
  skillListStatus.textContent = matches.length ? '' : 'No matching skills.';
}

function loadSkillInstructions() {
  skillInstructionsInput.value = readLocal(skillInstructionsKey, {})[skillScope.value] ?? '';
  skillSaveStatus.textContent = '';
}

document.getElementById('open-skills').addEventListener('click', () => {
  if (typeof openSettings === 'function') openSettings('skills');
  else window.dispatchEvent(new Event('relay:open-skills'));
});
skillScope.addEventListener('change', loadSkillInstructions);
skillFilter.addEventListener('input', renderInstalledSkills);
const skillFile = document.getElementById('skill-file');
document.getElementById('attach-skill-file').addEventListener('click', () => skillFile.click());
skillFile.addEventListener('change', async () => {
  const [file] = skillFile.files;
  skillFile.value = '';
  if (!file) return;
  const scope = skillScope.value;
  const load = skillsLoad;
  try {
    if (!/\.(?:md|markdown|txt)$/i.test(file.name)) throw new Error('Choose a Markdown or text file.');
    if (file.size > skillInstructionsInput.maxLength * 4) throw new Error('File is too long.');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim();
    if (!skillsDialog.open || load !== skillsLoad || scope !== skillScope.value) return;
    if (!content) throw new Error('File is empty.');
    const draft = [skillInstructionsInput.value.trimEnd(), content].filter(Boolean).join('\n\n');
    if (draft.length > skillInstructionsInput.maxLength) throw new Error('Instructions are limited to 16,000 characters per provider.');
    skillInstructionsInput.value = draft;
    skillSaveStatus.textContent = file.name;
  } catch (error) {
    if (skillsDialog.open && load === skillsLoad && scope === skillScope.value) {
      skillSaveStatus.textContent = error instanceof TypeError ? 'Choose a UTF-8 text file.' : error.message;
    }
  }
});
document.getElementById('skill-instructions-form').addEventListener('submit', event => {
  event.preventDefault();
  const instructions = readLocal(skillInstructionsKey, {});
  const text = skillInstructionsInput.value.trim();
  if (text) instructions[skillScope.value] = text;
  else delete instructions[skillScope.value];
  try {
    localStorage.setItem(skillInstructionsKey, JSON.stringify(instructions));
    skillSaveStatus.textContent = 'Saved';
  } catch {
    skillSaveStatus.textContent = 'Could not save instructions.';
  }
});
// The icon of a connector is downloaded by the main process (connector-icons.cjs). Until it is there, or without a
// connection, a logo that comes with Relay (../../logos/connectors) or a glyph (connectorIcon) stands in for it.
const connectorLogos = new Set(['gmail', 'googledrive', 'googlecalendar', 'googlecontacts', 'canva', 'shopify', 'elevenlabs', 'slack', 'notion', 'robloxstudio']);
const connectorIcons = new Map(); // name -> { light, dark? }, null while it is looked up or when there is none
function connectorLogo(name) {
  if (!connectorIcons.has(name)) {
    connectorIcons.set(name, null);
    window.relayConnectors?.icon?.(name).then((icon) => { if (icon) { connectorIcons.set(name, icon); refreshConnectorMarks(name); } })
      .catch(() => connectorIcons.delete(name));
  }
  const icon = connectorIcons.get(name);
  if (icon) return { src: document.documentElement.hasAttribute('data-light') ? icon.light : icon.dark ?? icon.light, mono: false };
  const key = String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
  return connectorLogos.has(key) ? { src: '../../logos/connectors/' + key + '.png', mono: key === 'elevenlabs' } : null;
}
function connectorMark(name, size = 16) {
  const logo = connectorLogo(name);
  const mark = document.createElement(logo ? 'img' : 'i');
  if (logo) Object.assign(mark, { className: 'connector-logo' + (logo.mono ? ' mono' : ''), src: logo.src, alt: '', width: size, height: size });
  else { mark.className = connectorIcon(name); mark.setAttribute('aria-hidden', 'true'); }
  mark.dataset.connector = name;
  mark.dataset.size = size;
  return mark;
}
// Marks already on screen take the icon that has just arrived, or the one for the new theme.
function refreshConnectorMarks(name) {
  for (const mark of document.querySelectorAll('[data-connector]')) {
    const connector = mark.dataset.connector;
    if (name !== undefined && connector !== name) continue;
    if (mark.classList.contains('activity-state')) { applyActivityIcon({ activityState: mark }, 'Using ' + connector + ' · request'); continue; }
    const next = connectorMark(connector, Number(mark.dataset.size) || 16);
    if (mark.classList.contains('step-icon')) next.classList.add('step-icon');
    mark.replaceWith(next);
  }
}
new MutationObserver(() => refreshConnectorMarks()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-light'] });
function connectorIcon(name) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const icons = { gmail:'envelope-simple', googledrive:'google-drive-logo', googlecalendar:'calendar',
    slack:'slack-logo', github:'github-logo', notion:'notion-logo', zoom:'video-camera',
    googlecontacts:'address-book', salesforce:'cloud', microsoft365:'microsoft-outlook-logo',
    atlassian:'kanban', calendly:'calendar-check', elevenlabs:'waveform', pages:'article', sites:'globe',
    canva:'paint-brush', miro:'kanban', icons8:'shapes', shopify:'storefront', higgsfield:'film-strip', claudedocs:'article',
    chatgptspace:'article', robloxstudio:'cube', linear:'kanban', figma:'figma-logo', stripe:'credit-card' };
  return 'ph ph-' + (icons[key] || 'plugs-connected');
}
const workflows = {
  explain: ['Ask', 'Explain the relevant code, data flow, and edge cases. Cite file paths.', 'Explain code or a topic'],
  review: ['Ask', 'Review the requested code for bugs and regressions. Give findings with file paths and lines.', 'Review code for bugs'],
  'security-review': ['Ask', 'Review the requested code or the pending changes for security problems (injection, secrets, unsafe input handling, permissions). Report concrete findings with file paths and lines.', 'Look for security issues'],
  debug: ['Plan', 'Diagnose the symptom from evidence and propose the smallest fix and verification steps.', 'Diagnose a problem'],
  fix: ['Review', 'Find the root cause and prepare the smallest fix with a regression check.', 'Fix a bug'],
  tests: ['Review', 'Follow current test conventions and add coverage for the requested behavior and edge cases.', 'Write tests'],
  refactor: ['Review', 'Improve the structure while preserving behavior and existing interfaces.', 'Restructure code safely'],
  simplify: ['Review', 'Review the recently changed code for duplication, needless complexity and inefficiency, then simplify it without changing behavior.', 'Clean up recent changes'],
  optimize: ['Plan', 'Find the main performance bottlenecks in the requested code and propose measured improvements.', 'Find performance problems'],
  docs: ['Review', 'Update the relevant documentation with accurate, concise examples.', 'Update documentation'],
  commit: ['Review', 'Look at the current git changes, group them sensibly and create a commit with a clear message that explains why. Do not push.', 'Commit the current changes'],
  init: ['Review', 'Inspect the project and propose a concise AGENTS.md with verified project conventions and commands.', 'Create AGENTS.md for this project'],
};
const modeCommands = {
  ask: 'Read-only questions',
  plan: 'Plan before editing',
  'approve-edits': 'Review every change',
  auto: 'Implement in Auto mode',
};
const clickId = (id) => () => document.getElementById(id).click();
const openDevTab = (tab) => () => { document.getElementById('open-dev-tools').click(); setTimeout(() => document.getElementById(tab)?.click(), 80); };
// Each command: [description, action, { code: only offered in Code mode }]. Modeled on what Claude Code, Codex,
// Gemini CLI, Cursor and Aider offer, limited to what Relay can really do.
const localCommands = {
  help: ['Show all commands', () => showComposerTools('/')],
  new: ['Start a new chat', clickId('new-chat')],
  rename: ['Rename this chat', (value) => value ? setChatTitle(value.slice(0, chatTitle.maxLength)) : chatTitle.focus()],
  export: ['Export this chat', clickId('export-chat')],
  copy: ['Copy the last reply', async () => {
    const last = chatMessages.toReversed().find((message) => message.role === 'assistant');
    if (!last?.content) return setChatStatus('There is no reply to copy yet.');
    await navigator.clipboard.writeText(last.content);
    setChatStatus('Last reply copied.');
  }],
  compact: ['Compact the conversation into a summary to free context: /compact [what to keep] · /compact auto on|off', (value) => {
    const choice = /^auto(?:\s+(on|off))?$/i.exec(String(value).trim());
    if (choice) {
      const next = choice[1] ? choice[1].toLowerCase() === 'on' : !autoCompactOn();
      writeLocal(autoCompactKey, next);
      setChatStatus(next ? 'Auto-compact is on: Relay summarizes the chat when the context window is 85% full.' : 'Auto-compact is off. Use /compact when the context fills up.');
      return;
    }
    void compactContext({ focus: String(value).trim() });
  }],
  exit: ['Quit Relay completely (closing the window only hides it to the tray)', async () => {
    const running = typeof turns !== 'undefined' ? turns.size : (activeTurn ? 1 : 0);
    if (running && !await window.relayConfirm('A reply is still being written.', { title: 'Quit Relay anyway?', ok: 'Quit' })) return;
    await saveConversations();
    window.relayApp.quit();
  }],
  restart: ['Restart Relay', async () => {
    const running = typeof turns !== 'undefined' ? turns.size : (activeTurn ? 1 : 0);
    if (running && !await window.relayConfirm('A reply is still being written.', { title: 'Restart Relay anyway?', ok: 'Restart' })) return;
    await saveConversations();
    window.relayApp.restart();
  }],
  searchkey: ['Set a free web search key: /searchkey brave|tavily <key> (empty key removes it)', async (value) => {
    const [service, ...rest] = String(value).trim().split(/\s+/);
    try {
      if (!service) {
        const list = await aiService.searchKeys();
        return setChatStatus(list.map(({ name, configured, free }) => `${name}: ${configured ? 'key saved' : 'no key'} (free: ${free})`).join(' · ') + '. Without a key Relay uses a basic keyless search.');
      }
      const list = await aiService.searchKeys({ set: { id: service.toLowerCase(), key: rest.join('') } });
      const entry = list.find(({ id }) => id === service.toLowerCase());
      setChatStatus(entry?.configured ? `${entry.name} key saved. Web searches use it first.` : 'Search key removed.');
    } catch (error) {
      setChatStatus(aiError(error));
    }
  }],
  retry: ['Regenerate the last reply', () => regenerate()],
  edit: ['Edit and resend your last message', () => editLastMessage()],
  chats: ['Search your chats', () => { window.relayTabs?.home(true); document.getElementById('home-search')?.focus(); }],
  incognito: ['Start or leave an incognito chat (no file access)', clickId('incognito-toggle')],
  model: ['Choose a model', (value) => { if (!value || !chooseModelByName(value)) void openModelMenu(); }],
  thinking: ['Change reasoning effort', clickId('thinking-trigger')],
  image: ['Generate or edit an image', clickId('image-mode')],
  board: ['Open the whiteboard', clickId('whiteboard-mode')],
  browser: ['Open the browser panel', clickId('toggle-browser')],
  files: ['Browse workspace files and the editor', () => filesButton.click(), { code: true }],
  terminal: ['Open the terminal', clickId('toggle-terminal'), { code: true }],
  diff: ['Review what the agent changed (undo, checkpoints)', openDevTab('dev-tab-changes'), { code: true }],
  rewind: ['Roll back to a checkpoint', openDevTab('dev-tab-changes'), { code: true }],
  git: ['Branches, commit, push and worktrees', openDevTab('dev-tab-git'), { code: true }],
  processes: ['Background processes and servers', openDevTab('dev-tab-processes'), { code: true }],
  memory: ['Manage saved memory', () => openSettings('memory')],
  remember: ['Save a project memory', (value) => {
    if (!value) openSettings();
    else setChatStatus(remember(value, currentProject() ? 'project' : 'code') || 'Memory saved on this device.');
  }],
  forget: ['Forget something from memory: /forget the topic', (value) => {
    if (!value) return openSettings('memory');
    const removed = forgetMemory(value, currentProject());
    setChatStatus(removed ? 'Forgot ' + removed + (removed === 1 ? ' memory.' : ' memories.') : 'Nothing in memory matches that.');
  }],
  usage: ['See token usage and cost', () => openUsageDashboard()],
  theme: ['Change the colour theme', (value) => {
    const select = document.getElementById('app-theme');
    const options = [...select.options].map((option) => option.value);
    const wanted = options.find((name) => name === String(value).trim().toLowerCase());
    select.value = wanted ?? options[(options.indexOf(select.value) + 1) % options.length];
    select.dispatchEvent(new Event('change'));
    setChatStatus('Theme: ' + select.selectedOptions[0].textContent.split(' · ')[0]);
  }],
  settings: ['Open settings', () => openSettings()],
  providers: ['Providers and keys', clickId('manage-providers')],
  connectors: ['Connectors of Claude, Codex and Antigravity', () => window.dispatchEvent(new Event('relay:open-connectors'))],
  skills: ['Open Skills', clickId('open-skills')],
};
const commandAliases = { quit: 'exit', close: 'exit', summarize: 'compact', condense: 'compact', 'new-chat': 'new', clear: 'new', test: 'tests', status: 'usage', cost: 'usage', stats: 'usage', config: 'settings', bug: 'debug', models: 'model',
  checkpoint: 'rewind', undo: 'rewind', changes: 'diff', ps: 'processes', mcp: 'connectors', whiteboard: 'board', draw: 'board', images: 'image',
  resume: 'chats', history: 'chats', ghost: 'incognito', colors: 'theme', reasoning: 'thinking', regenerate: 'retry', workspace: 'files' };
let suggestions = [];
let selectedSuggestion = 0;
let suggestionVersion = 0;

// A slash command of the app itself (/restart, /usage ...): it runs at once, also while an answer is being written.
function isLocalCommand(input) {
  const match = /^\/([a-z][a-z-]*)(?:\s|$)/i.exec(input);
  if (!match || /^\/search(?:\s|$)/iu.test(input)) return false;
  const name = commandAliases[match[1].toLowerCase()] ?? match[1].toLowerCase();
  return Object.hasOwn(localCommands, name) && !(composer.dataset.mode !== 'code' && localCommands[name][2]?.code);
}

function resolveComposerInput(input) {
  if (/^\/search(?:\s|$)/iu.test(input)) return { text: input };
  const imported = /^\$((codex|claude|xai):(skill|connector):[\w.-]+)(?:\s+([\s\S]*))?$/i.exec(input);
  if (imported) {
    if (imported[3] === 'connector' && selectedProvider !== imported[2]) {
      setChatStatus('Choose a ' + imported[2] + ' model to use this connector.');
      return null;
    }
    return { key: imported[1], text: imported[4] || '' };
  }
  const match = /^([/$])([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(input);
  if (!match) return { text: input };
  const [, prefix, rawName, argument = ''] = match;
  if (prefix === '$') {
    const customSkill = window.relaySkills?.resolve?.(rawName, selectedProvider);
    if (customSkill) {
      const header = `## Skill: ${customSkill.name}\n${customSkill.content}`;
      return { text: argument ? `${header}\n\n${argument}` : header };
    }
  }
  const name = commandAliases[rawName.toLowerCase()] ?? rawName.toLowerCase();
  const inChat = composer.dataset.mode !== 'code';
  if (prefix === '/' && Object.hasOwn(localCommands, name) && !(inChat && localCommands[name][2]?.code)) {
    promptField.value = '';
    closeComposerTools();
    updateComposer();
    localCommands[name][1](argument);
    return null;
  }
  if (prefix === '/' && !inChat && Object.hasOwn(modeCommands, name)) {
    agentMode.value = name === 'approve-edits' ? 'review' : name;
    if (argument) return { text: argument };
    promptField.value = '';
    closeComposerTools();
    updateComposer();
    setChatStatus(modeCommands[name]);
    return null;
  }
  if (!inChat && Object.hasOwn(workflows, name)) {
    const [mode, instructions] = workflows[name];
    agentMode.value = mode.toLowerCase();
    return { text: argument ? `${instructions}\n\nTask: ${argument}` : instructions };
  }
  if (inChat) return { text: input };
  setChatStatus(`Unknown ${prefix === '$' ? 'skill' : 'command'}: ${prefix}${rawName}. Type ${prefix} to see available options.`);
  return null;
}

function closeComposerTools() {
  suggestionVersion++;
  composerTools.hidden = true;
  suggestions = [];
}

function selectComposerSuggestion(index) {
  selectedSuggestion = index;
  for (const [position, button] of [...composerTools.children].entries()) {
    button.dataset.selected = String(position === index);
  }
  composerTools.children[index]?.scrollIntoView({ block: 'nearest' });
}

function renderComposerSuggestions(items) {
  suggestions = items;
  composerTools.replaceChildren(...items.map(({ label, description, apply, kind }) => {
    const button = document.createElement('button');
    button.type = 'button';
    const detail = document.createElement('small');
    detail.textContent = description;
    if (kind) {
      if (kind === 'connector') button.append(connectorMark(label.slice(1)));
      else { const icon = document.createElement('i'); icon.className = 'ph ph-books'; button.append(icon); }
    }
    button.append(label, detail);
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', apply);
    return button;
  }));
  composerTools.hidden = !items.length;
  if (items.length) selectComposerSuggestion(0);
}

async function showComposerTools(forcedPrefix) {
  closeComposerTools();
  const before = promptField.value.slice(0, promptField.selectionStart);
  const match = forcedPrefix ? [forcedPrefix, forcedPrefix, '']
    : /^([/$])([\w.:-]*)$/i.exec(before) ?? /(?:^|\s)(@)([^\s@]*)$/.exec(before);
  if (!match) return;
  const [, prefix, term] = match;
  const inCode = composer.dataset.mode === 'code';
  if (!inCode && prefix === '@') return;
  if (prefix !== '@') {
    const options = [];
    if (prefix === '/') {
      options.push(['search', 'Search the web: /search your question']);
      options.push(...Object.entries(localCommands).filter(([, [, , flags]]) => inCode || !flags?.code).map(([name, [label]]) => [name, label]));
      if (inCode) options.push(...Object.entries(modeCommands), ...Object.entries(workflows).map(([name, [, , label]]) => [name, label]));
    } else if (inCode) options.push(...Object.entries(workflows).map(([name, [, , label]]) => [name, label]));
    if (prefix === '$') {
      const customList = window.relaySkills?.forProvider?.(selectedProvider) ?? [];
      for (const s of customList) {
        const scopeText = s.providers.includes('all') ? 'All providers' : s.providers.map((p) => window.relaySkills.providerLabel(p)).join(', ');
        options.push([s.slug, `${scopeText} · ${s.description || 'skill'}`, s.name, 'skill']);
      }
      const version = suggestionVersion;
      try {
        const catalog = await window.relayAgents.catalog();
        if (version !== suggestionVersion) return;
        options.push(...catalog.map(item => [item.key, item.provider + ' · ' + item.kind, item.name, item.kind]));
      } catch { /* show local skills even if the agent catalog fails */ }
    }
    const wanted = term.toLowerCase();
    const aliasTarget = commandAliases[wanted];
    const rank = ([name, description = '', title = '']) => {
      const lowName = String(name).toLowerCase();
      const lowTitle = String(title).toLowerCase();
      if (lowName === wanted || lowName === aliasTarget || (lowTitle && lowTitle === wanted)) return 0;
      if (lowName.startsWith(wanted) || (lowTitle && lowTitle.startsWith(wanted))) return 1;
      if (lowName.includes(wanted) || (lowTitle && lowTitle.includes(wanted))) return 2;
      if (Object.entries(commandAliases).some(([alias, target]) => target === lowName && alias.startsWith(wanted))) return 3;
      if (wanted.length > 2 && String(description).toLowerCase().includes(wanted)) return 4;
      return 9;
    };
    renderComposerSuggestions(options.map((option) => [rank(option), option]).filter(([score]) => score < 9)
      .toSorted((a, b) => a[0] - b[0] || String(a[1][2] || a[1][0]).localeCompare(String(b[1][2] || b[1][0])))
      .map(([, option]) => option).map(([name, description, title, kind]) => ({
      kind, label: prefix + (title || name),
      description,
      apply: () => {
        closeComposerTools();
        promptField.value = prefix + name + ' ';
        promptField.focus();
        updateComposer();
      },
    })));
    return;
  }

  const version = suggestionVersion;
  const path = term.replaceAll('\\', '/');
  const slash = path.lastIndexOf('/');
  const directory = path.slice(0, slash + 1).replace(/\/$/, '');
  const start = before.length - term.length - 1;
  try {
    const entries = await window.relayWorkspace.list(directory);
    if (version !== suggestionVersion) return;
    renderComposerSuggestions(entries
      .filter((entry) => entry.name.toLowerCase().startsWith(path.slice(slash + 1).toLowerCase()))
      .slice(0, 30)
      .map((entry) => ({
        label: entry.name,
        description: entry.directory ? 'Folder' : 'Add to context',
        apply: async () => {
          closeComposerTools();
          const end = before.length;
          if (entry.directory) {
            promptField.setRangeText(`@${entry.path}/`, start, end, 'end');
            void showComposerTools();
            return;
          }
          const selectionVersion = suggestionVersion;
          try {
            const result = await window.relayWorkspace.inspect(entry.path);
            if (selectionVersion !== suggestionVersion) return;
            if (!result.version) throw new Error('Choose a UTF-8 text file.');
            const file = new File([result.content], result.path, { type: 'text/plain' });
            if (file.size > maxTextAttachment) throw new Error('Open the file and select a fragment up to ' + Math.round(maxTextAttachment / 1048576) + ' MB.');
            checkAttachmentLimits([...attachedFiles, file]);
            addAttachment(file);
            promptField.setRangeText('', start, end, 'end');
            promptField.focus();
            updateComposer();
          } catch (error) {
            if (selectionVersion === suggestionVersion) setChatStatus(aiError(error));
          }
        },
      })));
  } catch (error) {
    if (version === suggestionVersion) renderComposerSuggestions([{
      label: 'Browse files',
      description: aiError(error),
      apply: () => { closeComposerTools(); filesButton.click(); },
    }]);
  }
}

composer.addEventListener('workspace-mode', closeComposerTools);
promptField.addEventListener('input', () => void showComposerTools());
promptField.addEventListener('keydown', (event) => {
  if (composerTools.hidden || event.isComposing) return;
  if (event.key === 'Escape') closeComposerTools();
  else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const step = event.key === 'ArrowDown' ? 1 : -1;
    selectComposerSuggestion((selectedSuggestion + step + suggestions.length) % suggestions.length);
  } else if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
    void suggestions[selectedSuggestion].apply();
  } else return;
  event.preventDefault();
}, true);
document.addEventListener('pointerdown', (event) => {
  if (!composer.contains(event.target)) closeComposerTools();
});
