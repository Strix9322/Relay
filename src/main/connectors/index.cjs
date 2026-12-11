'use strict';

// Main-process controller for Relay's MCP Connector System.
// Wires registry store, encrypted secret store, OAuth 2.1 PKCE manager,
// MCP stdio & remote-http clients, permissions, activity logging, and Electron IPC.

const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');

const { createRegistryStore, validateRemoteUrl } = require('./schema.cjs');
const { createSecretStore } = require('./secrets.cjs');
const { createOAuthManager } = require('./oauth.cjs');
const { createMcpClient } = require('./mcp-transport.cjs');
const { buildToolRegistry, sanitizeSchemaForGemini, supportsToolCalling } = require('./adapters.cjs');
const { classifyToolAction, wrapUntrustedToolOutput, sanitizeErrorMessage } = require('./permissions.cjs');
const { createActivityLog } = require('./activity-log.cjs');

const DEFAULT_TOOL_TIMEOUT_MS = 30000;
const DEFAULT_CATEGORIES = ['Communication', 'Productivity', 'Development', 'Design', 'Storage', 'Local'];

function loadDotEnvIfPresent(rootDir) {
  const out = {};
  const candidates = [path.join(rootDir, '.env'), path.join(rootDir, '.env.local')];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        let val = trimmed.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (/^[A-Z0-9_]+$/i.test(key)) out[key] = val;
      }
    } catch {}
  }
  return out;
}

function createConnectorRuntime({ userDataDir, appRootDir, shell, safeStorage, fetch: fetchOpt, env: envOpt }) {
  const baseDir = path.join(userDataDir, 'connectors');
  fs.mkdirSync(baseDir, { recursive: true });

  const registryPath = path.join(baseDir, 'registry.json');
  const secretsPath = path.join(baseDir, 'secrets.bin');
  const activityLogPath = path.join(baseDir, 'activity.jsonl');
  const packagesDir = path.join(baseDir, 'packages');

  const dotEnv = loadDotEnvIfPresent(appRootDir || process.cwd());
  const effectiveEnv = { ...dotEnv, ...(envOpt || process.env) };

  const registry = createRegistryStore({ filePath: registryPath });
  const secretStore = createSecretStore({ filePath: secretsPath, safeStorage });
  const activityLog = createActivityLog(activityLogPath);
  const oauth = createOAuthManager({
    secretStore,
    fetch: fetchOpt,
    env: effectiveEnv,
    openExternal: async (url) => {
      if (shell && typeof shell.openExternal === 'function') {
        await shell.openExternal(url);
      } else {
        throw new Error('Cannot open external browser for OAuth');
      }
    },
  });

  // Live MCP client sessions + non-OAuth connection status tracking
  const clients = new Map();       // connectorId -> { client, connectedAt }
  const manualState = new Map();   // connectorId -> { status, lastError }

  function installDirFor(connectorId) {
    return path.join(packagesDir, String(connectorId).replace(/[^a-zA-Z0-9_-]/g, '_'));
  }

  function isStdioInstalled(connector) {
    if (connector.transport !== 'stdio') return false;
    const dir = installDirFor(connector.id);
    return fs.existsSync(path.join(dir, '.relay-installed.json'));
  }

  function computeStatus(connector) {
    if (connector.transport === 'remote-http' && !connector.verified) {
      return { status: 'needs_verification', statusLabel: 'Needs verification', lastError: null, expiresAt: null };
    }
    if (connector.auth === 'oauth2') {
      const st = oauth.getStatus(connector.id);
      if (st.status === 'connected') return { status: 'connected', statusLabel: 'Connected', lastError: null, expiresAt: st.expiresAt };
      if (st.status === 'sign_in_expired') return { status: 'sign_in_expired', statusLabel: 'Sign-in expired', lastError: st.lastError, expiresAt: st.expiresAt };
      if (st.status === 'error') return { status: 'error', statusLabel: 'Error', lastError: st.lastError, expiresAt: st.expiresAt };
      return { status: 'available', statusLabel: 'Available', lastError: st.lastError, expiresAt: null };
    }
    const ms = manualState.get(connector.id);
    if (ms?.status === 'error') return { status: 'error', statusLabel: 'Error', lastError: ms.lastError, expiresAt: null };
    if (ms?.status === 'connected' || clients.has(connector.id)) {
      return { status: 'connected', statusLabel: 'Connected', lastError: null, expiresAt: null };
    }
    const cachedTools = registry.getCachedTools(connector.id);
    if (connector.auth === 'api_key') {
      const sum = secretStore.exportSafeSummary(connector.id);
      if (sum.hasApiKey && cachedTools.length > 0) {
        return { status: 'connected', statusLabel: 'Connected', lastError: null, expiresAt: null };
      }
    }
    if (connector.transport === 'stdio' && cachedTools.length > 0 && isStdioInstalled(connector)) {
      return { status: 'connected', statusLabel: 'Connected', lastError: null, expiresAt: null };
    }
    return { status: 'available', statusLabel: 'Available', lastError: null, expiresAt: null };
  }

  function enrichConnector(c) {
    const st = computeStatus(c);
    const credSummary = secretStore.exportSafeSummary(c.id);
    const envClientId = Boolean(c.oauth?.clientIdEnv && effectiveEnv[c.oauth.clientIdEnv]);
    const cachedTools = registry.getCachedTools(c.id);
    return {
      ...c,
      ...st,
      needsVerification: c.transport === 'remote-http' && !c.verified,
      installed: isStdioInstalled(c),
      credentials: {
        ...credSummary,
        hasEnvClientId: envClientId,
      },
      tools: cachedTools.map((t) => ({
        ...t,
        risk: classifyToolAction({ ...t, connectorId: c.id, originalName: t.name }).risk,
      })),
    };
  }

  function listConnectors() {
    return registry.list().map(enrichConnector);
  }

  function getConnector(id) {
    const c = registry.get(id);
    if (!c) return null;
    return enrichConnector(c);
  }

  async function buildAuthHeaders(connector) {
    if (connector.auth === 'oauth2') {
      const token = await oauth.getValidAccessToken(connector);
      if (!token) throw new Error(`${connector.name} is not connected. Sign in first.`);
      return { Authorization: `Bearer ${token}` };
    }
    if (connector.auth === 'api_key') {
      const creds = secretStore.getConnectorCredentials(connector.id);
      if (!creds?.apiKey) throw new Error(`${connector.name} requires an API key.`);
      const header = creds.apiKeyHeader || 'Authorization';
      return {
        [header]: header.toLowerCase() === 'authorization' && !/^Bearer\s/i.test(creds.apiKey)
          ? `Bearer ${creds.apiKey}`
          : creds.apiKey,
      };
    }
    return {};
  }

  async function ensureClient(connector, { cwd } = {}) {
    if (connector.transport === 'remote-http' && !connector.verified) {
      throw new Error(`Connector "${connector.name}" has an unverified endpoint URL. Confirm or edit its URL before connecting.`);
    }
    const existing = clients.get(connector.id);
    if (existing) return existing.client;

    const client = createMcpClient(connector, {
      cwd: cwd || process.cwd(),
      timeoutMs: DEFAULT_TOOL_TIMEOUT_MS,
      fetch: fetchOpt,
      getHeaders: connector.transport === 'remote-http' ? () => buildAuthHeaders(connector) : undefined,
    });
    await client.initialize();
    clients.set(connector.id, { client, connectedAt: Date.now() });
    return client;
  }

  async function closeClient(connectorId) {
    const existing = clients.get(connectorId);
    if (!existing) return;
    clients.delete(connectorId);
    try { await existing.client.close(); } catch {}
  }

  async function connectConnector(id, { cwd } = {}) {
    const connector = registry.get(id);
    if (!connector) throw new Error(`Connector not found: ${id}`);
    if (connector.transport === 'remote-http' && !connector.verified) {
      throw new Error('Verify or confirm this connector’s endpoint URL before connecting.');
    }

    await closeClient(id);
    manualState.delete(id);

    try {
      if (connector.auth === 'oauth2') {
        await oauth.authorize(connector);
      } else if (connector.auth === 'api_key') {
        const creds = secretStore.getConnectorCredentials(id);
        if (!creds?.apiKey) {
          throw new Error('Enter and save an API key in the connector settings first.');
        }
      }

      const client = await ensureClient(connector, { cwd });
      const tools = await client.listTools();
      registry.setCachedTools(id, tools);
      manualState.set(id, { status: 'connected', lastError: null });
      return getConnector(id);
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      if (err.status === 401 && connector.auth === 'oauth2') {
        oauth.markExpired(id, msg);
      } else if (connector.auth === 'oauth2') {
        oauth.markError(id, msg);
      } else {
        manualState.set(id, { status: 'error', lastError: msg });
      }
      await closeClient(id);
      throw new Error(msg || 'Failed to connect');
    }
  }

  async function disconnectConnector(id) {
    await closeClient(id);
    oauth.disconnect(id);
    manualState.delete(id);
    return getConnector(id);
  }

  async function refreshTools(id, { cwd } = {}) {
    const connector = registry.get(id);
    if (!connector) throw new Error(`Connector not found: ${id}`);
    try {
      const client = await ensureClient(connector, { cwd });
      const tools = await client.listTools();
      registry.setCachedTools(id, tools);
      manualState.set(id, { status: 'connected', lastError: null });
      return getConnector(id);
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      if (err.status === 401 && connector.auth === 'oauth2') {
        oauth.markExpired(id, msg);
      } else {
        manualState.set(id, { status: 'error', lastError: msg });
      }
      await closeClient(id);
      throw new Error(msg || 'Failed to refresh tools');
    }
  }

  async function installStdioPackage(id, { approved } = {}) {
    if (approved !== true) {
      throw new Error('Explicit user approval of publisher, package, pinned version, and command is required before installing.');
    }
    const connector = registry.get(id);
    if (!connector || connector.transport !== 'stdio') {
      throw new Error('Only local stdio connectors can be installed.');
    }
    if (!connector.packageName || !connector.packageVersion) {
      throw new Error('Connector must specify a pinned package name and version.');
    }
    const targetDir = installDirFor(connector.id);
    fs.mkdirSync(targetDir, { recursive: true });

    const eco = connector.packageRegistry || (connector.command === 'uvx' || connector.command === 'python' ? 'pypi' : 'npm');
    const isWin = process.platform === 'win32';
    let cmd;
    let args;
    if (eco === 'pypi') {
      cmd = isWin ? 'pip.exe' : 'pip';
      args = ['install', '--upgrade', '--target', targetDir, `${connector.packageName}==${connector.packageVersion}`];
    } else {
      cmd = isWin ? 'npm.cmd' : 'npm';
      args = ['install', '--prefix', targetDir, '--no-audit', '--no-fund', '--save-exact', `${connector.packageName}@${connector.packageVersion}`];
    }

    await new Promise((resolve, reject) => {
      const child = spawn(cmd, args, {
        cwd: targetDir,
        windowsHide: true,
        shell: isWin && /\.cmd$/i.test(cmd),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (c) => { stderr = (stderr + c.toString('utf8')).slice(-1200); });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Package installation failed (exit ${code}): ${sanitizeErrorMessage(stderr, 200)}`));
      });
    });

    fs.writeFileSync(path.join(targetDir, '.relay-installed.json'), JSON.stringify({
      connectorId: connector.id,
      publisher: connector.publisher,
      packageName: connector.packageName,
      packageVersion: connector.packageVersion,
      ecosystem: eco,
      installedAt: new Date().toISOString(),
    }, null, 2), 'utf8');

    return getConnector(id);
  }

  function addCustomConnector(payload) {
    const { connector, secrets } = payload || {};
    const added = registry.addCustom(connector);
    if (secrets && typeof secrets === 'object') {
      secretStore.setConnectorCredentials(added.id, {
        clientId: secrets.clientId,
        clientSecret: secrets.clientSecret,
        apiKey: secrets.apiKey,
        apiKeyHeader: secrets.apiKeyHeader,
      });
    }
    return getConnector(added.id);
  }

  async function removeCustomConnector(id) {
    await closeClient(id);
    secretStore.deleteConnectorTokens(id);
    secretStore.deleteConnectorCredentials(id);
    registry.removeCustom(id);
    return { ok: true };
  }

  function confirmEndpoint(id, url) {
    const err = validateRemoteUrl(url, 'url');
    if (err) throw new Error(err);
    registry.confirmEndpoint(id, String(url).trim());
    return getConnector(id);
  }

  function saveCredentials(id, creds) {
    const connector = registry.get(id);
    if (!connector) throw new Error(`Connector not found: ${id}`);
    secretStore.setConnectorCredentials(id, creds || {});
    return getConnector(id);
  }

  function getProjectEnabledIds(projectKey) {
    if (!projectKey) return [];
    const direct = registry.getProjectEnabled(projectKey);
    if (direct.length > 0) return direct;
    // Also check basename if a full workspace path was passed
    const base = path.basename(String(projectKey).replace(/\\/g, '/'));
    if (base && base !== projectKey) {
      return registry.getProjectEnabled(base);
    }
    return [];
  }

  function toggleProjectConnector(projectKey, connectorId, enabled) {
    const key = String(projectKey || '').trim();
    if (!key) throw new Error('Project key is required');
    const connector = registry.get(connectorId);
    if (!connector) throw new Error(`Connector not found: ${connectorId}`);
    if (enabled && connector.transport === 'remote-http' && !connector.verified) {
      return {
        ok: false,
        needsVerification: true,
        error: 'This connector has an unverified endpoint URL. Confirm or edit its URL before enabling it.',
      };
    }
    const enabledIds = registry.setProjectEnabled(key, connectorId, Boolean(enabled));
    return { ok: true, projectKey: key, enabledIds };
  }

  /**
   * Collect sanitized ToolSpecs for all enabled, connected connectors of a project.
   * Used by `ollama.cjs` so any model in a project chat gets the enabled connectors' tools.
   */
  async function getToolsForProject(projectKey, { cwd } = {}) {
    const enabledIds = getProjectEnabledIds(projectKey);
    if (enabledIds.length === 0) {
      return { enabledConnectors: [], specs: [], bySanitizedName: new Map() };
    }
    const groups = [];
    const enabledConnectors = [];
    for (const id of enabledIds) {
      const connector = registry.get(id);
      if (!connector) continue;
      if (connector.transport === 'remote-http' && !connector.verified) continue;
      const st = computeStatus(connector);
      if (st.status !== 'connected') continue;
      enabledConnectors.push(connector);
      let tools = registry.getCachedTools(id);
      if (tools.length === 0) {
        try {
          const client = await ensureClient(connector, { cwd });
          tools = await client.listTools();
          registry.setCachedTools(id, tools);
        } catch {
          tools = [];
        }
      }
      if (tools.length > 0) {
        groups.push({ connectorId: connector.id, connectorName: connector.name, tools });
      }
    }
    const { specs, bySanitizedName } = buildToolRegistry(groups);
    return { enabledConnectors, specs, bySanitizedName };
  }

  /**
   * Execute one sanitized connector tool call with permissions, timeout,
   * untrusted output wrapping, and metadata-only activity logging.
   */
  async function executeToolCall(spec, args = {}, options = {}) {
    const { provider = 'unknown', model = 'unknown', cwd, approve, report, signal, timeoutMs = DEFAULT_TOOL_TIMEOUT_MS } = options;
    const started = Date.now();
    const connector = registry.get(spec.connectorId);
    if (!connector) {
      const err = `Connector "${spec.connectorId}" is no longer available.`;
      activityLog.append({ provider, model, connectorId: spec.connectorId, connectorName: spec.connectorName, tool: spec.originalName, durationMs: 0, status: 'error', error: err });
      return { error: err };
    }

    const classification = classifyToolAction(spec);
    if (classification.risk === 'confirm') {
      if (typeof approve !== 'function') {
        activityLog.append({
          provider, model,
          connectorId: connector.id, connectorName: connector.name,
          tool: spec.originalName, durationMs: 0,
          status: 'needs_confirmation', error: classification.reason,
        });
        return { denied: true, error: `Action "${spec.originalName}" requires user confirmation.` };
      }
      const allowed = await approve({
        title: `Connector action (${classification.category})`,
        subject: `${connector.name}: ${spec.originalName}`,
        detail: `${classification.reason}\nArguments: ${JSON.stringify(args || {}).slice(0, 400)}`,
      });
      if (!allowed) {
        const durationMs = Date.now() - started;
        activityLog.append({
          provider, model,
          connectorId: connector.id, connectorName: connector.name,
          tool: spec.originalName, durationMs, status: 'denied',
        });
        return { denied: true, error: `User declined ${connector.name} action "${spec.originalName}".` };
      }
    }

    if (typeof report === 'function') {
      report({ label: `Using ${connector.name} · ${spec.originalName}` });
    }

    try {
      const client = await ensureClient(connector, { cwd });
      const callRes = await client.callTool(spec.originalName, args || {}, { timeoutMs, signal });
      const durationMs = Date.now() - started;
      const wrapped = wrapUntrustedToolOutput(callRes.content, {
        connectorId: connector.id,
        toolName: spec.originalName,
      });
      activityLog.append({
        provider, model,
        connectorId: connector.id, connectorName: connector.name,
        tool: spec.originalName, durationMs,
        status: callRes.isError ? 'error' : 'ok',
        ...(callRes.isError ? { error: sanitizeErrorMessage(callRes.content, 180) } : {}),
      });
      return callRes.isError ? { error: wrapped } : { output: wrapped };
    } catch (err) {
      const durationMs = Date.now() - started;
      const safeErr = sanitizeErrorMessage(err);
      if (err.status === 401 && connector.auth === 'oauth2') {
        oauth.markExpired(connector.id, safeErr);
      }
      activityLog.append({
        provider, model,
        connectorId: connector.id, connectorName: connector.name,
        tool: spec.originalName, durationMs,
        status: 'error', error: safeErr,
      });
      return { error: safeErr || 'Connector tool failed.' };
    }
  }

  async function closeAll() {
    for (const id of [...clients.keys()]) {
      await closeClient(id);
    }
  }

  return {
    registry,
    secretStore,
    oauth,
    activityLog,
    listConnectors,
    getConnector,
    addCustomConnector,
    removeCustomConnector,
    confirmEndpoint,
    saveCredentials,
    connectConnector,
    disconnectConnector,
    refreshTools,
    installStdioPackage,
    getProjectEnabledIds,
    toggleProjectConnector,
    getToolsForProject,
    executeToolCall,
    supportsToolCalling,
    sanitizeSchemaForGemini,
    closeAll,
  };
}

let sharedRuntime = null;

function attachConnectors(contents, pagePath, { app, shell, getWorkspace } = {}) {
  const pageUrl = pathToFileURL(pagePath).href;
  const trusted = (event) => event.senderFrame?.parent === null && event.senderFrame.url === pageUrl;

  if (!sharedRuntime) {
    sharedRuntime = createConnectorRuntime({
      userDataDir: app.getPath('userData'),
      appRootDir: path.dirname(pagePath),
      shell,
    });
    app.once('will-quit', () => { void sharedRuntime?.closeAll?.(); });
  }
  const rt = sharedRuntime;
  const currentCwd = () => getWorkspace?.()?.root || process.cwd();

  contents.ipc.handle('connectors:list', (event, opts = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    const projectKey = opts?.projectKey ? String(opts.projectKey) : '';
    const all = rt.listConnectors();
    const categories = [...new Set([...DEFAULT_CATEGORIES, ...all.map((c) => c.category).filter(Boolean)])];
    return {
      categories,
      connectors: all,
      enabledIds: projectKey ? rt.getProjectEnabledIds(projectKey) : [],
    };
  });

  contents.ipc.handle('connectors:get', (event, id) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    const connector = rt.getConnector(String(id || ''));
    if (!connector) return null;
    return {
      connector,
      logs: rt.activityLog.query({ connectorId: connector.id, limit: 50 }),
    };
  });

  contents.ipc.handle('connectors:add-custom', (event, payload) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.addCustomConnector(payload);
  });

  contents.ipc.handle('connectors:remove-custom', async (event, id) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.removeCustomConnector(String(id || ''));
  });

  contents.ipc.handle('connectors:confirm-endpoint', (event, { id, url } = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.confirmEndpoint(String(id || ''), String(url || ''));
  });

  contents.ipc.handle('connectors:save-credentials', (event, { id, credentials } = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.saveCredentials(String(id || ''), credentials || {});
  });

  contents.ipc.handle('connectors:connect', async (event, id) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.connectConnector(String(id || ''), { cwd: currentCwd() });
  });

  contents.ipc.handle('connectors:disconnect', async (event, id) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.disconnectConnector(String(id || ''));
  });

  contents.ipc.handle('connectors:refresh-tools', async (event, id) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.refreshTools(String(id || ''), { cwd: currentCwd() });
  });

  contents.ipc.handle('connectors:install-stdio', async (event, { id, approved } = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.installStdioPackage(String(id || ''), { approved: approved === true });
  });

  contents.ipc.handle('connectors:project-list', (event, projectKey) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    const key = String(projectKey || '');
    return {
      projectKey: key,
      enabledIds: rt.getProjectEnabledIds(key),
      connectors: rt.listConnectors(),
    };
  });

  contents.ipc.handle('connectors:project-toggle', (event, { projectKey, connectorId, enabled } = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return rt.toggleProjectConnector(projectKey, connectorId, enabled);
  });

  contents.ipc.handle('connectors:logs-list', (event, filters = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    return {
      entries: rt.activityLog.query(filters || {}),
      sizeBytes: rt.activityLog.getSizeBytes(),
      maxBytes: rt.activityLog.maxBytes,
    };
  });

  contents.ipc.handle('connectors:logs-clear', (event) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    rt.activityLog.clear();
    return { ok: true, sizeBytes: 0, maxBytes: rt.activityLog.maxBytes };
  });

  return rt;
}

module.exports = {
  createConnectorRuntime,
  attachConnectors,
};
