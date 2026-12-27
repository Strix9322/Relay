// The effort (thinking) level belongs to the chat: the real code from settings.js, run over two chats.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
const code = cut('let thinkingRequest = 0;', 'const fastSwitch')
  + cut('function renderThinkingChoice', "thinkingLevel.addEventListener('change'");

function app() {
  const select = { value: '', disabled: true, replaceChildren(...options) { this.options = options; } };
  const context = {
    window: {}, relaySettings: {}, thinkingLevel: select, reasoningList: { querySelectorAll: () => [] }, reasoningNote: {}, reasoningLevels: [],
    thinkingLabels: { low: 'Low', medium: 'Medium', high: 'High' }, selectedModel: 'sonnet', selectedProvider: 'claude', currentConversation: {},
    providersApi: {}, aiService: {}, agentsApi: { reasoning: async () => ['low', 'medium', 'high'] }, isCliAgent: () => true,
    renderReasoningPanel() {}, updatePickerLabel() {}, writeLocal() {}, saveConversations() {}, Option: class { constructor(label, value) { this.value = value; } },
    ultracodeSetting: {},
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  const open = async (chat) => { context.currentConversation = chat; await context.refreshThinking(); return select.value; };
  return { context, select, open };
}

test('two chats on one model keep their own effort', async () => {
  const { context, open } = app();
  const first = {};
  const second = {};
  await open(first);
  context.saveThinkingChoice('high');
  await open(second);
  context.saveThinkingChoice('low');
  assert.equal(await open(first), 'high');
  assert.equal(await open(second), 'low');
});

test('a chat already looked at does not follow a change made in another; a new one starts with the last pick', async () => {
  const { context, open } = app();
  const first = {};
  assert.equal(await open(first), 'medium');
  await open({});
  context.saveThinkingChoice('low');
  assert.equal(await open(first), 'medium');
  assert.equal(await open({}), 'low');
});

test('a Design session does not write into the chat behind it', async () => {
  const { context, open } = app();
  const chat = {};
  await open(chat);
  context.window.relayModelOwners = [() => ({})];
  context.saveThinkingChoice('high');
  assert.equal(chat.effort['claude:sonnet'], 'medium');
});

test('effort survives saving', () => {
  const chatSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'chat.js'), 'utf8');
  assert.match(chatSource, /entry\.effort && \{ effort: entry\.effort \}/);
  assert.match(chatSource, /settingsForTurn\(model, mode, parsed\.text, provider, owner\)/);
});
