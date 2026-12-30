const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('relayTerminal', {
  start: (size, id, folder) => ipcRenderer.invoke('terminal:start', size, id, folder),
  write: (data, id) => ipcRenderer.send('terminal:write', data, id),
  resize: (size, id) => ipcRenderer.send('terminal:resize', size, id),
  close: (id) => ipcRenderer.send('terminal:close', id),
  onData(callback) {
    ipcRenderer.on('terminal:data', (_event, data, id) => callback(data, id));
  },
  onExit(callback) {
    ipcRenderer.on('terminal:exit', (_event, code, id) => callback(code, id));
  },
});

contextBridge.exposeInMainWorld('relayAddons', {
  list: () => ipcRenderer.invoke('addons:list'),
  catalog: () => ipcRenderer.invoke('addons:catalog'),
  install: (target) => ipcRenderer.invoke('addons:install', target),
  installUrl: (url) => ipcRenderer.invoke('addons:install-url', url),
  uninstall: (id) => ipcRenderer.invoke('addons:uninstall', id),
  enable: (id, enabled) => ipcRenderer.invoke('addons:enable', id, enabled),
  addSource: (source) => ipcRenderer.invoke('addons:add-source', source),
  removeSource: (source) => ipcRenderer.invoke('addons:remove-source', source),
  updateAll: () => ipcRenderer.invoke('addons:update-all'),
});

contextBridge.exposeInMainWorld('relayHistory', {
  load: () => ipcRenderer.sendSync('history:load'),
  save: (records) => ipcRenderer.invoke('history:save', records),
  saveDelta: (delta) => ipcRenderer.invoke('history:save-delta', delta),
  saveSync: (records) => ipcRenderer.sendSync('history:save-sync', records),
  saveDeltaSync: (delta) => ipcRenderer.sendSync('history:save-delta-sync', delta),
  clear: () => ipcRenderer.invoke('history:clear'),
});

contextBridge.exposeInMainWorld('relayAI', {
  purgePrivate: () => ipcRenderer.invoke('ai:private:purge'),
  models: () => ipcRenderer.invoke('ai:models'),
  thinking: (model) => ipcRenderer.invoke('ai:thinking', model),
  config: () => ipcRenderer.invoke('ai:admin:config'),
  setHost: (host) => ipcRenderer.invoke('ai:admin:setHost', host),
  details: () => ipcRenderer.invoke('ai:admin:details'),
  remove: (model) => ipcRenderer.invoke('ai:admin:remove', model),
  unload: (model) => ipcRenderer.invoke('ai:admin:unload', model),
  chat: (request) => ipcRenderer.invoke('ai:chat', request),
  editorComplete: (request) => ipcRenderer.invoke('ai:editorComplete', request),
  cancelEditorComplete: (id) => ipcRenderer.send('ai:editorComplete:cancel', id),
  onUsage: (callback) => ipcRenderer.on('ai:usage', (_event, usage) => callback(usage)),
  officeAsk: (request) => ipcRenderer.invoke('ai:officeAsk', request),
  cancelOfficeAsk: (id) => ipcRenderer.send('ai:officeAsk:cancel', id),
  sideAsk: (request) => ipcRenderer.invoke('ai:sideAsk', request),
  cancelSideAsk: (id) => ipcRenderer.send('ai:sideAsk:cancel', id),
  onSideAskProgress: (callback) => ipcRenderer.on('ai:sideAsk:progress', (_event, id, event) => callback(id, event)),
  design3dAsk: (request) => ipcRenderer.invoke('ai:design3dAsk', request),
  cancelDesign3dAsk: (id) => ipcRenderer.send('ai:design3dAsk:cancel', id),
  onDesign3dProgress: (callback) => ipcRenderer.on('ai:design3dAsk:progress', (_event, id, event) => callback(id, event)),
  pcbAsk: (request) => ipcRenderer.invoke('ai:pcbAsk', request),
  kicadFootprint: (ref) => ipcRenderer.invoke('kicad:footprint', ref),
  kicadModel: (modelPath) => ipcRenderer.invoke('kicad:model', modelPath),
  kicadSymbol: (ref) => ipcRenderer.invoke('kicad:symbol', ref),
  kicadSearch: (query) => ipcRenderer.invoke('kicad:search', query),
  cancelPcbAsk: (id) => ipcRenderer.send('ai:pcbAsk:cancel', id),
  onPcbProgress: (callback) => ipcRenderer.on('ai:pcbAsk:progress', (_event, id, event) => callback(id, event)),
  title: (request) => ipcRenderer.invoke('ai:title', request),
  searchKeys: (request) => ipcRenderer.invoke('search:keys', request),
  summarize: (request) => ipcRenderer.invoke('ai:summarize', request),
  memory: (payload) => ipcRenderer.invoke('ai:memory', payload),
  imageGenerators: (force) => ipcRenderer.invoke('images:list', force),
  retryImage: (request) => ipcRenderer.invoke('ai:imageRetry', request),
  cancelImageRetry: (id) => ipcRenderer.send('ai:imageRetry:cancel', id),
  cancelChat: (id) => ipcRenderer.send('ai:chat:cancel', id),
  setMode: (id, mode) => ipcRenderer.invoke('ai:mode', id, mode),
  steer: (id, message) => ipcRenderer.invoke('ai:steer', id, message),
  unsteer: (id, token) => ipcRenderer.invoke('ai:unsteer', id, token),
  stopSubagent: (id) => ipcRenderer.invoke('ai:subagent:stop', id),
  messageSubagent: (payload) => ipcRenderer.invoke('ai:subagent:message', payload),
  onSubagent: (callback) => ipcRenderer.on('ai:subagent:update', (_event, agent) => callback(agent)),
  pull: (request) => ipcRenderer.invoke('ai:pull', request),
  cancelPull: (id) => ipcRenderer.send('ai:pull:cancel', id),
  approve: (id, allowed) => ipcRenderer.send('ai:approval', id, allowed),
  answerQuestion: (id, response) => ipcRenderer.send('ai:question', id, response),
  githubToken: (request) => ipcRenderer.invoke('github:token', request),
  onChatProgress(callback) {
    ipcRenderer.on('ai:chat:progress', (_event, id, content) => callback(id, content));
  },
  onPullProgress(callback) {
    ipcRenderer.on('ai:pull:progress', (_event, id, progress) => callback(id, progress));
  },
  onApproval(callback) {
    ipcRenderer.on('ai:approval', (_event, id, action) => callback(id, action));
  },
  onQuestion(callback) {
    ipcRenderer.on('ai:question', (_event, id, payload) => callback(id, payload));
  },
  onTool(callback) {
    ipcRenderer.on('ai:tool', (_event, id, action) => callback(id, action));
  },
});

contextBridge.exposeInMainWorld('relayApp', {
  onZoom: callback => ipcRenderer.on('app:zoom', (_event, percent) => callback(percent)),
  onTabStep: (callback) => ipcRenderer.on('app:tab-step', (_event, delta) => callback(delta)),
  setTheme: (theme) => ipcRenderer.send('app:theme', theme),
  quit: () => ipcRenderer.send('app:quit'),
  restart: () => ipcRenderer.send('app:restart'),
  userName: () => ipcRenderer.invoke('app:user-name'),
  deviceName: () => ipcRenderer.invoke('app:device-name'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  checkUpdate: (force) => ipcRenderer.invoke('app:update-check', force === true),
  installUpdate: () => ipcRenderer.invoke('app:update-install'),
  onUpdate: (callback) => ipcRenderer.on('app:update', (_event, state) => callback(state)),
});

contextBridge.exposeInMainWorld('relayWidgetsApi', {
  open: (widget) => ipcRenderer.invoke('widget:open', widget),
  call: (widget, tool, args, approved) => ipcRenderer.invoke('widget:call', widget, tool, args, approved === true),
  page: (widget) => ipcRenderer.invoke('widget:page', widget),
  needsApproval: (widget, tool) => ipcRenderer.invoke('widget:needs-approval', widget, tool),
  visualPage: (html) => ipcRenderer.invoke('visual:page', html),
});

contextBridge.exposeInMainWorld('relayAgents', {
  catalog: () => ipcRenderer.invoke('agents:catalog'),
  resolve: key => ipcRenderer.invoke('agents:resolve', key),
  statuses: (force) => ipcRenderer.invoke('agents:statuses', force),
  limits: (id) => ipcRenderer.invoke('agents:limits', id),
  configure: (id, patch) => ipcRenderer.invoke('agents:configure', { id, patch }),
  updateAll: () => ipcRenderer.invoke('agents:update'),
  models: (id) => ipcRenderer.invoke('agents:models', id),
  reasoning: (provider, model) => ipcRenderer.invoke('agents:reasoning', { provider, model }),
});

contextBridge.exposeInMainWorld('relayAccounts', {
  list: (provider) => ipcRenderer.invoke('accounts:list', provider),
  action: (provider, action, value) => ipcRenderer.invoke('accounts:action', provider, action, value),
});

contextBridge.exposeInMainWorld('relaySetup', {
  status: (force) => ipcRenderer.invoke('setup:status', force === true),
  action: (action, id, value) => ipcRenderer.invoke('setup:action', action, id, value),
  onChanged: (callback) => ipcRenderer.on('setup:changed', (_event, states) => callback(states)),
});

contextBridge.exposeInMainWorld('relayProviders', {
  status: () => ipcRenderer.invoke('providers:status'),
  balance: (provider) => ipcRenderer.invoke('providers:balance', provider),
  models: (provider) => ipcRenderer.invoke('providers:models', provider),
  modelsFresh: (provider) => ipcRenderer.invoke('providers:modelsFresh', provider),
  modelInfo: (provider) => ipcRenderer.invoke('providers:modelInfo', provider),
  priceList: (force) => ipcRenderer.invoke('providers:priceList', force === true),
  configure: (provider, key, options = {}) => ipcRenderer.invoke('providers:configure', { provider, key, ...options }),
  reasoning: (provider, model) => ipcRenderer.invoke('providers:reasoning', { provider, model }),
  openConsole: (provider) => ipcRenderer.invoke('providers:console', provider),
  manifest: () => ipcRenderer.invoke('providers:manifest'),
});

contextBridge.exposeInMainWorld('relayWorkspace', {
  choose: () => ipcRenderer.invoke('workspace:choose'),
  current: () => ipcRenderer.invoke('workspace:current'),
  pickFile: () => ipcRenderer.invoke('workspace:pick-file'),
  openEditorWindow: (path) => ipcRenderer.invoke('editor:open-window', path),
  known: () => ipcRenderer.invoke('workspace:known'),
  use: (path) => ipcRenderer.invoke('workspace:use', path),
  list: (path) => ipcRenderer.invoke('workspace:list', path),
  inspect: (path) => ipcRenderer.invoke('workspace:inspect', path),
  write: (path, content, version) => ipcRenderer.invoke('workspace:write', path, content, version),
  mkdir: (path) => ipcRenderer.invoke('workspace:mkdir', path),
  move: (from, to) => ipcRenderer.invoke('workspace:move', from, to),
  copy: (from, to) => ipcRenderer.invoke('workspace:copy', from, to),
  trash: (path) => ipcRenderer.invoke('workspace:trash', path),
  search: (pattern, glob, base) => ipcRenderer.invoke('workspace:search', pattern, glob, base),
  onChanged: (callback) => ipcRenderer.on('workspace:changed', (_event, root) => callback(root)),
  watchFiles: (root, paths) => ipcRenderer.invoke('workspace:watch-files', root, paths),
  onFilesChanged: (callback) => ipcRenderer.on('workspace:files-changed', (_event, root, paths) => callback(root, paths)),
  onTreeChanged: (callback) => ipcRenderer.on('workspace:tree-changed', (_event, root, dirs, paths) => callback(root, dirs, paths)),
});

contextBridge.exposeInMainWorld('relayOfficeFiles', {
  open: (kind) => ipcRenderer.invoke('office:open', { kind }),
  read: (file) => ipcRenderer.invoke('office:read', { path: file }),
  save: (request) => ipcRenderer.invoke('office:save', request),
  pdf: (request) => ipcRenderer.invoke('office:pdf', request),
  watch: (paths) => ipcRenderer.invoke('office:watch', { paths }),
  onFileChanged: (callback) => ipcRenderer.on('office:file-changed', (_event, file) => callback(file)),
});

contextBridge.exposeInMainWorld('relayViewer', {
  stat: (paths) => ipcRenderer.invoke('viewer:stat', paths),
  read: (path) => ipcRenderer.invoke('viewer:read', path),
  open: (path) => ipcRenderer.invoke('viewer:open', path),
  reveal: (path) => ipcRenderer.invoke('viewer:reveal', path),
  followLink: (path) => ipcRenderer.invoke('viewer:follow-link', path),
  media: (path) => ipcRenderer.invoke('viewer:media', path),
  saveAttachment: (name, bytes) => ipcRenderer.invoke('viewer:save-attachment', name, bytes),
  saveDownload: (name, bytes) => ipcRenderer.invoke('viewer:save-download', name, bytes),
});

contextBridge.exposeInMainWorld('relayChanges', {
  list: () => ipcRenderer.invoke('changes:list'),
  compare: (id) => ipcRenderer.invoke('changes:compare', id),
  diff: (id, path) => ipcRenderer.invoke('changes:diff', id, path),
  create: (label) => ipcRenderer.invoke('changes:create', label),
  revert: (id, paths) => ipcRenderer.invoke('changes:revert', id, paths),
  accept: (id, paths) => ipcRenderer.invoke('changes:accept', id, paths),
  drop: (id) => ipcRenderer.invoke('changes:drop', id),
  onUpdated: (callback) => ipcRenderer.on('changes:updated', () => callback()),
});

contextBridge.exposeInMainWorld('relayGit', Object.fromEntries([
  'status', 'init', 'diff', 'stage', 'unstage', 'discard', 'commit', 'log', 'branches', 'checkout', 'create-branch',
  'fetch', 'pull', 'push', 'worktrees', 'worktree-add', 'worktree-remove', 'worktree-open',
].map((name) => [name.replace(/-(\w)/g, (_m, letter) => letter.toUpperCase()), (...args) => ipcRenderer.invoke('git:' + name, ...args)]).concat([
  ['onChanged', (callback) => ipcRenderer.on('git:changed', () => callback())],
])));

contextBridge.exposeInMainWorld('relayProcesses', {
  runFile: (request) => ipcRenderer.invoke('editor:run', request),
  pythonDiagnostics: (code) => ipcRenderer.invoke('editor:python-diagnostics', code),
  list: () => ipcRenderer.invoke('processes:list'),
  output: (id, since) => ipcRenderer.invoke('processes:output', id, since),
  start: (command, name) => ipcRenderer.invoke('processes:start', command, name),
  stop: (id) => ipcRenderer.invoke('processes:stop', id),
  forget: (id) => ipcRenderer.invoke('processes:forget', id),
  onChanged: (callback) => ipcRenderer.on('processes:changed', (_event, list) => callback(list)),
});

contextBridge.exposeInMainWorld('relayWeb', {
  search: (query) => ipcRenderer.invoke('web:search', query),
  open: (url) => ipcRenderer.invoke('web:open', url),
});

contextBridge.exposeInMainWorld('relayBrowser', {
  bounds: (rect) => ipcRenderer.invoke('browser:bounds', rect),
  open: (url) => ipcRenderer.invoke('browser:open', url),
  preconnect: (url) => ipcRenderer.invoke('browser:preconnect', url),
  openFile: (file) => ipcRenderer.invoke('browser:openFile', file),
  openFileDialog: () => ipcRenderer.invoke('browser:openFileDialog'),
  search: (query) => ipcRenderer.invoke('browser:search', query),
  tabs: (request) => ipcRenderer.invoke('browser:tabs', request),
  session: (request) => ipcRenderer.invoke('browser:session', request),
  navigate: (action) => ipcRenderer.invoke('browser:navigation', action),
  devtools: (request) => ipcRenderer.invoke('browser:devtools', request),
  snapshot: () => ipcRenderer.invoke('browser:snapshot'),
  cookieSources: () => ipcRenderer.invoke('browser:cookieSources'),
  importCookies: (request) => ipcRenderer.invoke('browser:importCookies', request),
  clearCookies: () => ipcRenderer.invoke('browser:clearCookies'),
  downloads: (request) => ipcRenderer.invoke('browser:downloads', request),
  onDownloads: (callback) => ipcRenderer.on('browser:downloads', (_event, value) => callback(value)),
  extensions: (request) => ipcRenderer.invoke('browser:extensions', request),
  onExtensions: (callback) => ipcRenderer.on('browser:extensions', (_event, value) => callback(value)),
  zoom: (action) => ipcRenderer.invoke('browser:zoom', action),
  page: (request) => ipcRenderer.invoke('browser:page', request),
  onFound: (callback) => ipcRenderer.on('browser:found', (_event, value) => callback(value)),
  onState: (callback) => ipcRenderer.on('browser:state', (_event, value) => callback(value)),
  onSessionAudio: (callback) => ipcRenderer.on('browser:session-audio', (_event, value) => callback(value)),
  toggleSound: (sessionId) => ipcRenderer.invoke('browser:toggleSound', sessionId),
  onReveal: (callback) => ipcRenderer.on('browser:reveal', () => callback()),
  onContextAction: (callback) => ipcRenderer.on('browser:contextAction', (_event, value) => callback(value)),
});

contextBridge.exposeInMainWorld('relayVm', {
  status: () => ipcRenderer.invoke('vm:status'),
  config: (settings) => ipcRenderer.invoke('vm:config', settings),
  start: (mode) => ipcRenderer.invoke('vm:start', mode),
  stop: (force) => ipcRenderer.invoke('vm:stop', force),
  run: (command, cwd) => ipcRenderer.invoke('vm:run', command, cwd),
  ready: () => ipcRenderer.invoke('vm:ready'),
  list: (dir) => ipcRenderer.invoke('vm:list', dir),
  read: (file) => ipcRenderer.invoke('vm:read', file),
  screenshot: () => ipcRenderer.invoke('vm:screenshot'),
  type: (text) => ipcRenderer.invoke('vm:type', text),
  key: (key) => ipcRenderer.invoke('vm:key', key),
  upload: (dir) => ipcRenderer.invoke('vm:upload', dir),
  download: (file) => ipcRenderer.invoke('vm:download', file),
  onEvent: (callback) => ipcRenderer.on('vm:event', (_event, value) => callback(value)),
  screenStart: () => ipcRenderer.invoke('vm:screen-start'),
  screenStop: () => ipcRenderer.invoke('vm:screen-stop'),
  onFrame: (callback) => ipcRenderer.on('vm:frame', (_event, value) => callback(value)),
  pointer: (message) => ipcRenderer.send('vm:pointer', message),
  inputKey: (message) => ipcRenderer.send('vm:input-key', message),
  combo: (keys) => ipcRenderer.invoke('vm:combo', keys),
  paste: (text) => ipcRenderer.invoke('vm:paste', text),
  resize: (width, height) => ipcRenderer.invoke('vm:resize', width, height),
});

contextBridge.exposeInMainWorld('relayBoardBridge', {
  onRequest: (callback) => ipcRenderer.on('board:request', (_event, id, args) => callback(id, args)),
  respond: (id, result) => ipcRenderer.send('board:response', id, result),
});

contextBridge.exposeInMainWorld('relayStt', {
  status: () => ipcRenderer.invoke('stt:status'),
  install: () => ipcRenderer.invoke('stt:install'),
  engine: (provider, model) => ipcRenderer.invoke('stt:engine', provider, model),
  configureGroq: (key) => ipcRenderer.invoke('stt:groq-key', key),
  startClaude: (language) => ipcRenderer.invoke('stt:claude-start', language),
  stopClaude: () => ipcRenderer.invoke('stt:claude-stop'),
  transcribe: (bytes, language, engine) => ipcRenderer.invoke('stt:transcribe', bytes, language, engine),
  cancel: () => ipcRenderer.invoke('stt:cancel'),
  onProgress: (callback) => ipcRenderer.on('stt:progress', (_event, value) => callback(value)),
  onPartial: (callback) => ipcRenderer.on('stt:partial', (_event, value) => callback(value)),
});

// The AI opening and closing Relay's own panels: the main process asks, the page presses the buttons and answers.
contextBridge.exposeInMainWorld('relayUi', {
  onRequest: (callback) => ipcRenderer.on('ui:request', (_event, id, request) => callback(id, request)),
  respond: (id, result) => ipcRenderer.send('ui:response', id, result),
});

contextBridge.exposeInMainWorld('relayLinks', {
  icon: (address, keep) => ipcRenderer.invoke('links:icon', address, keep),
});

contextBridge.exposeInMainWorld('relayConnectors', {
  list: (force) => ipcRenderer.invoke('apps:connectors', force),
  open: (id, page) => ipcRenderer.invoke('apps:connectors:open', id, page),
  icon: (name) => ipcRenderer.invoke('apps:connectors:icon', name),
  memory: () => ipcRenderer.invoke('memory:apps'),
});

contextBridge.exposeInMainWorld('relayMobile', {
  listen: callback => { ipcRenderer.on('mobile:request', (_event, request) => callback(request)); },
  publish: state => ipcRenderer.send('mobile:state', state),
  control: action => ipcRenderer.send('mobile:control', action),
  stableGet: () => ipcRenderer.invoke('mobile:stable-get'),
  stableSet: config => ipcRenderer.invoke('mobile:stable-set', config),
  stableClear: () => ipcRenderer.invoke('mobile:stable-clear'),
  onStatus: callback => { ipcRenderer.on('mobile:status', (_event, state) => callback(state)); },
});
