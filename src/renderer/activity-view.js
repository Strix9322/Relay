// The turn's activity list in the chat: one live line, a step list on demand, tidy rows and shortened paths.
// Split out of chat.js; the pure helpers are covered by tests.
// The turn's tool activity collapses into one live line ("current step · N steps");
// the full step list opens on click.
function showActivity(turn) {
  if (turn.activityList) return turn.activityList;
  const activity = document.createElement('div');
  activity.className = 'turn-activity';
  const details = document.createElement('details');
  details.className = 'activity-steps';
  const summary = document.createElement('summary');
  const state = document.createElement('i');
  state.className = 'ph ph-brain activity-state';
  state.setAttribute('aria-hidden', 'true');
  const current = document.createElement('span');
  current.className = 'activity-current';
  current.textContent = 'Working…';
  const count = document.createElement('span');
  count.className = 'activity-count';
  const caret = document.createElement('i');
  caret.className = 'ph ph-caret-down activity-caret';
  caret.setAttribute('aria-hidden', 'true');
  const compact = turn.workStatus?.classList.contains('chat-progress');
  if (compact) {
    activity.classList.add('chat-progress-live');
    current.classList.add('side-ask-shine');
    summary.append(current);
  } else summary.append(state, current, count, caret);
  const list = document.createElement('div');
  list.className = 'activity-list';
  details.append(summary, list);
  activity.append(details);
  // Under the reply's text, and under the task list when the agent has one there.
  const card = document.getElementById('task-list');
  if (compact) turn.response.row.append(activity);
  else (card && !card.hidden && card.parentNode === turn.response.row ? card : turn.response.body).after(activity);
  Object.assign(turn, { activity, activityList: list, activityState: state, activityCurrent: current, activityCount: count, activitySteps: 0 });
  return list;
}

// One tidy row per step: icon, verb, and the target (a path shows its folder muted and the file name bold).
const stepIcons = [
  [/^(?:Created|Wrote?|Write)\b/i, 'ph-file-plus'], [/^(?:Edit(?:ed|ing)?|Updated|Patch(?:ed)?)\b/i, 'ph-pencil-simple-line'],
  [/^(?:Deleted|Removed)\b/i, 'ph-trash'], [/^(?:Read|Reading|Viewed|Opened)\b/i, 'ph-file-text'],
  [/^(?:Displayed|Showed)\b/i, 'ph-image'], [/^(?:Fetch(?:ing|ed)?|Could not read)\b/i, 'ph-globe-simple'],
  [/^(?:Search(?:ed|ing)?|Found|Grep|Glob|List(?:ed)?)\b/i, 'ph-magnifying-glass'], [/^Run(?:ning)?\b/i, 'ph-terminal-window'],
];
// Labels read "Using <Tool> · <what happened>": the tool is shown as a small tag, the rest as the step itself, and the
// icon follows what happened (or the tool, when that says nothing).
const toolIcons = { Relay: 'ph-app-window', Schedule: 'ph-alarm', Antigravity: 'ph-planet', 'Claude Code': 'ph-asterisk', Codex: 'ph-terminal', VM: 'ph-desktop', Browser: 'ph-browser', Web: 'ph-globe-simple', Shell: 'ph-terminal-window', Workspace: 'ph-folder-simple', 'Code Editor': 'ph-code-block', Whiteboard: 'ph-pencil-simple',
  Canvas: 'ph-chart-bar', Memory: 'ph-brain', MCP: 'ph-plugs-connected', Image: 'ph-image', Vision: 'ph-eye', Viewer: 'ph-image', Subagent: 'ph-tree-structure', Planner: 'ph-list-checks', Chats: 'ph-chats', Spreadsheet: 'ph-table', Document: 'ph-file-text', Presentation: 'ph-presentation-chart', '3D Design': 'ph-cube' };
// The same icons for the steps of a subagent (in the agents dock).
if (typeof window !== 'undefined') window.stepIconFor = (label) => stepIcons.find(([pattern]) => pattern.test(String(label)))?.[1] ?? (/^Writing findings|^Report ready/i.test(String(label)) ? 'ph-note-pencil' : 'ph-dot-outline');
const toolLabel = /^Using ([^·]+?) · ([\s\S]+)$/;
function stepRow(label, url) {
  const row = document.createElement('div');
  row.className = 'step-row';
  row.dataset.label = label;
  const tool = toolLabel.exec(label);
  if (tool) {
    const [, name, said] = tool;
    // Chats saved before the skill was named read "Skill · Using".
    const what = name === 'Skill' && said === 'Using' ? 'Loaded' : said;
    // A connector (ElevenLabs, Gmail...) has the icon of its service.
    const connector = !toolIcons[name] && typeof window !== 'undefined' && window.connectorNames?.has(name) && typeof connectorMark === 'function';
    const icon = connector ? connectorMark(name) : document.createElement('i');
    if (connector) icon.classList.add('step-icon');
    else icon.className = 'ph step-icon ' + (toolIcons[name] ?? stepIcons.find(([pattern]) => pattern.test(what))?.[1] ?? 'ph-dot-outline');
    icon.setAttribute('aria-hidden', 'true');
    const tag = document.createElement('span');
    tag.className = 'step-tool';
    tag.textContent = name;
    const target = document.createElement('span');
    target.className = 'step-target';
    target.textContent = what;
    target.title = what;
    row.append(icon, tag, target);
    return row;
  }
  const icon = document.createElement('i');
  icon.className = 'ph step-icon ' + (stepIcons.find(([pattern]) => pattern.test(label))?.[1] ?? 'ph-dot-outline');
  icon.setAttribute('aria-hidden', 'true');
  const [, verb, target] = /^(\S+)\s+([\s\S]+)$/.exec(label) ?? [];
  const verbText = document.createElement('span');
  verbText.className = 'step-verb';
  const targetText = document.createElement('span');
  targetText.className = 'step-target';
  const known = stepIcons.some(([pattern]) => pattern.test(label));
  if (!verb || !known) {
    targetText.textContent = label;
    row.append(icon, targetText);
    return row;
  }
  verbText.textContent = verb;
  const path = /^(.*[\\/])([^\\/]+)$/.exec(target);
  if (path && !/\s/.test(target) && !url) {
    const file = document.createElement('b');
    file.textContent = path[2];
    targetText.append(file);
  } else {
    targetText.textContent = target;
  }
  targetText.title = target;
  row.append(icon, verbText, targetText);
  return row;
}

// Steps of one tool that follow each other fold into one row ("Browser · Clicked “New Game” · 20 steps"); the caret opens
// them. Computer Use folds from the second step, the others from the third.
const foldAt = (tool) => (tool === 'Computer Use' ? 2 : 3);
function stepTool(node) {
  if (!node) return '';
  const is = (name) => node.classList.contains(name);
  if (is('step-row')) return toolLabel.exec(node.dataset.label || '')?.[1] ?? '';
  // Commands and connector calls carry their tool; a shown picture stays where it is.
  return is('command-output') || is('connector-call') ? node.dataset.tool || '' : '';
}
function stepText(node) {
  if (node.classList.contains('step-row')) return String(node.dataset.label).replace(toolLabel, '$2');
  return node.querySelector('code')?.textContent ?? '';
}
// The group row shows the latest step and how many there are (a row "×15" counts as fifteen).
function updateStepGroup(group) {
  const rows = [...group.querySelector('.step-group-list').children];
  const total = rows.reduce((sum, row) => sum + Number(row.dataset.count || 1), 0);
  group.querySelector('.step-group-summary .step-target').textContent = stepText(rows[rows.length - 1]);
  group.querySelector('.step-group-count').textContent = total + ' steps';
}
function tuckStep(row) {
  const tool = stepTool(row);
  if (!tool) return;
  const before = row.previousElementSibling;
  let group = before?.classList.contains('step-group') && before.dataset.tool === tool ? before : null;
  if (group) group.querySelector('.step-group-list').append(row);
  else {
    const run = [row];
    for (let node = before; run.length < foldAt(tool) && stepTool(node) === tool; node = node.previousElementSibling) run.unshift(node);
    if (run.length < foldAt(tool)) return;
    group = document.createElement('details');
    group.className = 'step-group';
    group.dataset.tool = tool;
    const summary = document.createElement('summary');
    summary.className = 'step-row step-group-summary';
    summary.innerHTML = '<i class="ph step-icon" aria-hidden="true"></i><span class="step-tool"></span><span class="step-target"></span><span class="step-group-count"></span><i class="ph ph-caret-down step-group-caret" aria-hidden="true"></i>';
    // A connector shows its own logo here, as on its single rows.
    const isConnector = run[0].classList.contains('connector-call') || globalThis.connectorNames?.has(tool);
    if (isConnector && typeof connectorMark === 'function') {
      const mark = connectorMark(tool);
      mark.classList.add('step-icon');
      summary.querySelector('.step-icon').replaceWith(mark);
    } else summary.querySelector('.step-icon').classList.add(toolIcons[tool] ?? 'ph-plugs-connected');
    summary.querySelector('.step-tool').textContent = tool;
    const inner = document.createElement('div');
    inner.className = 'step-group-list';
    run[0].before(group);
    group.append(summary, inner);
    inner.append(...run);
  }
  updateStepGroup(group);
}

// Green +N and red −N at the right of an edit step; repeated edits of one file add up.
function addStepDelta(row, delta) {
  if (!delta || !Number.isFinite(delta.add) || !Number.isFinite(delta.del)) return;
  const add = Number(row.dataset.add || 0) + delta.add;
  const del = Number(row.dataset.del || 0) + delta.del;
  row.dataset.add = String(add);
  row.dataset.del = String(del);
  let box = row.querySelector('.step-delta');
  if (!box) {
    box = document.createElement('span');
    box.className = 'step-delta';
    const plus = document.createElement('span');
    plus.className = 'diff-added';
    const minus = document.createElement('span');
    minus.className = 'diff-removed';
    box.append(plus, minus);
    row.querySelector('.step-count')?.before(box) ?? row.append(box);
  }
  box.firstChild.textContent = add ? '+' + add : '';
  box.lastChild.textContent = del ? '−' + del : '';
}

// The collapsed line names the file, not the whole path ("Read hammer_render.png"); URLs stay intact.
const pathToken = /(?:[A-Za-z]:)?(?:[^\s\\/"'`]*[\\/])+([^\s\\/"'`]+\.[A-Za-z0-9]+)(?![A-Za-z0-9])/g;
function shortenPaths(text) {
  return String(text).replace(pathToken, (whole, name) => whole.includes('://') ? whole : name);
}

// The icon at the start of the live line follows what the agent does: a brain while it thinks, the terminal for a command,
// the logo of the service for a connector, a file or a globe for the rest.
function activityIconFor(text) {
  const line = String(text ?? '');
  if (/^Compacting/i.test(line)) return { glyph: 'ph-arrows-in-line-vertical' };
  if (!line || /^Thinking/i.test(line) || line === 'Working…' || line === 'Done') return { glyph: 'ph-brain' };
  const tool = toolLabel.exec(line);
  if (tool) {
    const [, name, what] = tool;
    const isConnector = typeof window !== 'undefined' && window.connectorNames?.has(name);
    const logo = isConnector && typeof connectorLogo === 'function' ? connectorLogo(name) : null;
    if (logo) return { logo, connector: name };
    if (isConnector && typeof connectorIcon === 'function') return { glyph: connectorIcon(name).replace(/^ph /, ''), connector: name };
    return { glyph: toolIcons[name] ?? stepIcons.find(([pattern]) => pattern.test(what))?.[1] ?? 'ph-brain' };
  }
  return { glyph: stepIcons.find(([pattern]) => pattern.test(line))?.[1] ?? 'ph-brain' };
}
function applyActivityIcon(turn, text) {
  const state = turn.activityState;
  if (!state?.parentNode) return;
  const { glyph, logo, connector } = activityIconFor(text);
  if (connector) state.dataset.connector = connector; else delete state.dataset.connector;
  let image = state.parentNode.querySelector(':scope > .activity-state-logo');
  if (logo) {
    if (!image) { image = document.createElement('img'); image.className = 'activity-state-logo'; image.alt = ''; state.before(image); }
    image.src = logo.src;
    image.classList.toggle('mono', Boolean(logo.mono));
    state.hidden = true;
  } else {
    image?.remove();
    state.hidden = false;
    state.className = 'ph ' + glyph + ' activity-state';
  }
}

function hasRunningActivity(turn) {
  return turn.runningCommandCard || turn.searchStatus || turn.question
    || [...turn.connectorCards?.values() ?? []].some((card) => card.dataset.status === 'Running')
    || turn.response.row.querySelector('.image-progress:not([data-done])');
}

// Quick tools may have no completion event. Restore Thinking after a short pause.
function thinkAgainLater(turn, text) {
  clearTimeout(turn.thinkTimer);
  if (!text || /^(?:Thinking|Writing|Compacting|Waiting|Working|Done)/.test(text)) return;
  turn.thinkTimer = setTimeout(() => {
    const busy = !turn.activity || 'done' in turn.activity.dataset || turn.workDots?.dataset.phase === 'writing'
      || hasRunningActivity(turn);
    if (busy) return;
    if (turn.workDots) turn.workDots.dataset.phase = 'thinking';
    setActivityLine(turn, 'Thinking…', false);
  }, 2000);
}

function setActivityLine(turn, text, step = true) {
  if (!turn.activityCurrent) return;
  thinkAgainLater(turn, text);
  if (turn.activity.classList.contains('chat-progress-live')) text = text?.replace(/(?:\u2026|\.\.\.)$/, '');
  else applyActivityIcon(turn, text);
  if (text) turn.activityCurrent.textContent = shortenPaths(text);
  if (step) turn.activitySteps++;
  turn.activityCount.textContent = turn.activitySteps ? `${turn.activitySteps} ${turn.activitySteps === 1 ? 'step' : 'steps'}` : '';
}

function formatWorkDuration(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? minutes + 'm ' + (seconds % 60) + 's' : seconds + 's';
}

// JSON is laid out on lines; anything else stays as it came.
function readableOutput(text) {
  if (!/^\s*[[{]/.test(text)) return text;
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

function updateConnectorCall(card, { status, input, output } = {}) {
  const statusEl = card.querySelector('summary > small');
  if (statusEl && status) statusEl.textContent = status;
  if (status) card.dataset.status = status;
  if (input !== undefined && input !== '') card._connectorInput = String(input);
  if (output !== undefined && output !== '') card._connectorOutput = String(output);
  const hasInput = Boolean(card._connectorInput);
  const hasOutput = Boolean(card._connectorOutput);
  const canExpand = hasInput || hasOutput || (status && status !== 'Running');
  card.dataset.hasDetails = canExpand ? '1' : '0';
  let body = card.querySelector(':scope > .connector-body');
  if (!canExpand) {
    body?.remove();
    return;
  }
  if (!body) {
    body = document.createElement('pre');
    body.className = 'connector-body';
    card.append(body);
  }
  // As in a terminal: what was asked on the first line, then what came back.
  const nodes = [];
  if (hasInput && card._connectorInput.trim() !== '{}') {
    const asked = document.createElement('span');
    asked.className = 'connector-input';
    asked.textContent = '> ' + card._connectorInput + '\n';
    nodes.push(asked);
  }
  nodes.push(hasOutput ? readableOutput(card._connectorOutput) : (status === 'Running' ? 'Waiting for result…' : '(no output)'));
  body.replaceChildren(...nodes);
}

function connectorCallRow({ name, tool, toolTitle, status, input, output }) {
  const card = document.createElement('details');
  card.className = 'connector-call';
  card.dataset.tool = name;
  const summary = document.createElement('summary');
  const mark = typeof connectorMark === 'function' ? connectorMark(name) : Object.assign(document.createElement('i'), { className: 'ph ph-plug' });
  const label = document.createElement('strong');
  label.textContent = name;
  const operation = document.createElement('code');
  operation.textContent = toolTitle ?? tool;
  const state = document.createElement('small');
  summary.append(mark, label, operation, state);
  summary.addEventListener('click', (event) => {
    if (card.dataset.hasDetails !== '1') event.preventDefault();
  });
  card.append(summary);
  updateConnectorCall(card, { status, input, output });
  return card;
}

function commandOutputRow({ text, output, exit }) {
  const details = document.createElement('details');
  details.className = 'command-output';
  details.dataset.tool = String(text).startsWith('[VM] ') ? 'VM' : 'Shell';
  const summary = document.createElement('summary');
  const icon = document.createElement('i');
  icon.className = 'ph ph-terminal-window command-icon';
  icon.setAttribute('aria-hidden', 'true');
  const code = document.createElement('code');
  code.textContent = text;
  summary.append(icon, code);
  if (exit != null) {
    const badge = document.createElement('span');
    badge.className = 'exit-code';
    badge.dataset.ok = String(exit === 0);
    badge.textContent = 'exit ' + exit;
    summary.append(badge);
  }
  const result = document.createElement('pre');
  result.textContent = output || '(no output)';
  details.append(summary, result);
  return details;
}

function imageStepRow(label, image) {
  const details = document.createElement('details');
  details.className = 'step-image-details';
  details.dataset.label = label;
  const summary = document.createElement('summary');
  summary.className = 'step-row step-image-summary';
  const base = stepRow(label);
  summary.append(...base.childNodes);
  const caret = document.createElement('i');
  caret.className = 'ph ph-caret-down step-image-caret';
  caret.setAttribute('aria-hidden', 'true');
  summary.append(caret);
  const strip = document.createElement('div');
  strip.className = 'activity-screenshot';
  const picture = document.createElement('img');
  picture.alt = image?.name || 'Generated image';
  if (image?.mime && image?.data) picture.src = `data:${image.mime};base64,${image.data}`;
  else if (image?.src) picture.src = image.src;
  else if (image?.id && typeof getStoredImage === 'function') {
    void getStoredImage(image.id).then((stored) => {
      if (stored) picture.src = stored.startsWith('data:') ? stored : `data:${image.mime || 'image/png'};base64,${stored}`;
    }).catch(() => {});
  }
  if (typeof makeImageInspectable === 'function') makeImageInspectable(picture, image?.name || 'generated-image');
  strip.append(picture);
  details.append(summary, strip);
  return details;
}

// The prompt an image was made from: folded, among the steps of the turn.
function promptRow(text) {
  const row = document.createElement('details');
  row.className = 'image-prompt';
  const summary = document.createElement('summary');
  summary.textContent = 'Image prompt';
  const body = document.createElement('p');
  body.textContent = text;
  row.append(summary, body);
  return row;
}

function restoreWorkSummary(response, message) {
  const { trajectory, usage } = message;
  const ms = Number.isFinite(trajectory?.start) && Number.isFinite(trajectory?.end)
    ? trajectory.end - trajectory.start
    : Number.isFinite(usage?.seconds) ? usage.seconds * 1000 : null;
  const savedSteps = Array.isArray(trajectory?.steps) ? trajectory.steps.filter(step => step?.label || step?.command) : [];
  const main = Array.isArray(trajectory?.main) ? trajectory.main : [];
  const steps = savedSteps.length ? savedSteps : main.filter(entry => entry?.kind === 'tool' && entry.title).map(entry => ({ label: entry.title }));
  if (ms === null && !steps.length && !trajectory?.thinking) return;
  const workStatus = document.createElement('div');
  workStatus.className = 'work-status chat-progress';
  const time = document.createElement('span');
  time.textContent = ms === null ? 'Activity' : 'Worked for ' + formatWorkDuration(ms);
  workStatus.append(time);
  response.body.before(workStatus);
  if (!steps.length && !trajectory?.thinking) return;
  const turn = { response, workStatus };
  const list = showActivity(turn);
  if (trajectory?.thinking && typeof thinkingBlock === 'function') {
    const block = thinkingBlock(turn);
    block.querySelector('.thinking-text').textContent = trajectory.thinking;
    block.dataset.hasText = 'true';
  }
  const savedImages = Array.isArray(message.generatedImages) && message.generatedImages.length
    ? message.generatedImages
    : (Array.isArray(message.images) ? message.images : []);
  for (const step of steps) {
    if (step.prompt) list.append(promptRow(step.prompt));
    if (step.connector) {
      const row = connectorCallRow(step.connector);
      list.append(row);
      tuckStep(row);
    } else if (step.command) {
      const row = commandOutputRow({ text: step.command, output: step.output, exit: step.exit });
      list.append(row);
      tuckStep(row);
    } else if (Number.isInteger(step.imageIndex) && (savedImages[step.imageIndex]?.data || savedImages[step.imageIndex]?.id || savedImages[step.imageIndex]?.src)) {
      list.append(imageStepRow(step.label, savedImages[step.imageIndex]));
    } else {
      const row = stepRow(step.label, step.url);
      list.append(row);
      tuckStep(row);
    }
  }
  turn.activitySteps = steps.length;
  foldActivity(turn);
}

function finishActivity(turn) {
  clearTimeout(turn.thinkTimer);
  if (!turn.activity) return;
  turn.runningCommandCard?.remove();
  turn.runningCommandCard = null;
  for (const card of turn.connectorCards?.values() || []) {
    if (card.dataset.status === 'Running') {
      card.dataset.status = 'Interrupted';
      const statusEl = card.querySelector('summary > small') ?? card.lastChild;
      if (statusEl) statusEl.textContent = 'Interrupted';
    }
  }
  turn.activity.dataset.done = '';
  if (!turn.searchSummary) applyActivityIcon(turn, 'Done');
  const steps = turn.activitySteps;
  if (steps) turn.activityCurrent.textContent = turn.searchSummary ?? turn.thinkingTitle ?? 'Done';
  if (turn.searchSummary) turn.activityState.className = 'ph ph-globe-simple activity-state';
}

const NO_REASONING_TEXT = 'This model did not share its reasoning.';

// Keep the step list accessible from the finished status.
function foldActivity(turn) {
  if (!turn.activity) return;
  const status = turn.workStatus;
  const list = turn.activityList;
  // A reply with steps always keeps its "Thinking" row (unless thinking was off): the reasoning when the model shared it,
  // otherwise a line saying it did not.
  if (list && turn.activitySteps && !turn.thinkingOff && typeof thinkingBlock === 'function') {
    const block = thinkingBlock(turn);
    const text = block.querySelector('.thinking-text');
    if (text && !text.textContent.trim()) {
      text.textContent = NO_REASONING_TEXT;
      text.dataset.placeholder = 'true';
    }
    block.dataset.hasText = 'true';
  }
  // Reasoning alone can be expanded even when no tools ran.
  const reasoning = list?.querySelector('.thinking-block[data-has-text="true"]');
  if (!status || !list || (!turn.activitySteps && !reasoning)) { turn.activity.remove(); return; }
  const details = document.createElement('details');
  details.className = 'work-summary';
  const summary = document.createElement('summary');
  const count = document.createElement('span');
  count.className = 'work-summary-count';
  count.textContent = turn.activitySteps ? `${turn.activitySteps} ${turn.activitySteps === 1 ? 'step' : 'steps'}` : '';
  const caret = document.createElement('i');
  caret.className = 'ph ph-caret-down work-caret';
  caret.setAttribute('aria-hidden', 'true');
  summary.append(...status.childNodes);
  if (!status.classList.contains('chat-progress')) summary.append(count, caret);
  details.append(summary, list);
  status.replaceChildren(details);
  turn.activity.remove();
  turn.activity = null;
}

if (typeof module !== 'undefined') module.exports = { shortenPaths, stepRow, tuckStep };
