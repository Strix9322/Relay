// Connector registry schema, validation, and persistent non-secret store.
const fs = require('node:fs');
const path = require('node:path');

const TRANSPORTS = new Set(['remote-http', 'stdio']);
const AUTH_TYPES = new Set(['none', 'oauth2', 'api_key']);
const SOURCES = new Set(['catalog', 'custom']);
const REGISTRIES = new Set(['npm', 'pypi', 'git']);
const STATUSES = new Set(['available', 'connected', 'not_connected', 'sign_in_expired', 'error', 'needs_verification']);

// Fields that must NEVER be persisted in the plain-text registry JSON.
const FORBIDDEN_SECRET_KEYS = new Set([
  'clientSecret', 'client_secret', 'apiKey', 'api_key', 'accessToken', 'access_token',
  'refreshToken', 'refresh_token', 'token', 'password', 'secret', 'authorization',
]);

const CONNECTOR_ID_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const PINNED_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const GIT_SHA_RE = /^[0-9a-f]{40}$/i;

function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function validateRemoteUrl(raw, label = 'url') {
  if (typeof raw !== 'string' || !raw.trim()) return `${label} is required for remote-http connectors.`;
  let parsed;
  try { parsed = new URL(raw.trim()); } catch { return `${label} must be a valid URL.`; }
  if (parsed.username || parsed.password) return `${label} must not embed credentials.`;
  if (parsed.protocol === 'https:') return null;
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) return null;
  return `${label} must use https:// (http:// is allowed only for localhost).`;
}

function validateOptionalHttpUrl(raw, label) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return `${label} must be a string.`;
  let parsed;
  try { parsed = new URL(raw.trim()); } catch { return `${label} must be a valid URL.`; }
  if (!['https:', 'http:'].includes(parsed.protocol)) return `${label} must use http:// or https://.`;
  return null;
}

function isPinnedVersion(version, registry) {
  if (typeof version !== 'string') return false;
  const v = version.trim();
  if (!v || /^(?:latest|next|canary|main|master|\*|[~^><=])/i.test(v)) return false;
  if (registry === 'git') return GIT_SHA_RE.test(v);
  return PINNED_VERSION_RE.test(v) || GIT_SHA_RE.test(v);
}

function validateStdioSpec(entry) {
  const errors = [];
  if (typeof entry.command !== 'string' || !entry.command.trim() || entry.command.length > 512) {
    errors.push('command is required for stdio connectors.');
  }
  if (entry.args !== undefined && (!Array.isArray(entry.args) || entry.args.length > 32 || entry.args.some((a) => typeof a !== 'string' || a.length > 2048))) {
    errors.push('args must be an array of up to 32 strings.');
  }
  const args = Array.isArray(entry.args) ? entry.args : [];
  const joined = [entry.command || '', ...args].join(' ');
  // Reject unpinned GitHub clones (git URL without a 40-char commit SHA).
  if (/(?:git\+)?https?:\/\/(?:www\.)?github\.com\//i.test(joined) || /\bgithub:/i.test(joined)) {
    const shaMatch = /#([0-9a-f]{40})(?:\b|$)/i.exec(joined);
    if (!shaMatch && !GIT_SHA_RE.test(String(entry.packageVersion || ''))) {
      errors.push('GitHub repositories must reference a pinned 40-character commit SHA.');
    }
  }
  if (entry.packageRegistry !== undefined && !REGISTRIES.has(entry.packageRegistry)) {
    errors.push('packageRegistry must be npm, pypi, or git.');
  }
  if (!isPinnedVersion(entry.packageVersion, entry.packageRegistry)) {
    errors.push('stdio connectors must specify a pinned packageVersion (exact semver or 40-char git commit SHA).');
  }
  // Ensure the command/args actually reference the pinned version when a packageName is given.
  if (entry.packageName && entry.packageVersion && isPinnedVersion(entry.packageVersion, entry.packageRegistry)) {
    const expectedTokens = [
      `${entry.packageName}@${entry.packageVersion}`,
      `${entry.packageName}==${entry.packageVersion}`,
      `#${entry.packageVersion}`,
      entry.packageVersion,
    ];
    if (!expectedTokens.some((token) => joined.includes(token))) {
      errors.push('stdio command/args must reference the pinned packageVersion.');
    }
  }
  return errors;
}

function stripSecrets(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(stripSecrets);
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(k)) continue;
    clean[k] = typeof v === 'object' && v !== null ? stripSecrets(v) : v;
  }
  return clean;
}

function validateConnector(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Connector entry must be an object.'] };
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_SECRET_KEYS.has(key)) errors.push(`Secret field "${key}" must not be stored in the connector registry.`);
  }
  if (typeof raw.id !== 'string' || !CONNECTOR_ID_RE.test(raw.id)) {
    errors.push('id must match /^[a-z0-9][a-z0-9_-]{0,40}$/.');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) {
    errors.push('name must be a non-empty string up to 80 characters.');
  }
  if (typeof raw.publisher !== 'string' || !raw.publisher.trim() || raw.publisher.length > 80) {
    errors.push('publisher must be a non-empty string up to 80 characters.');
  }
  if (typeof raw.description !== 'string' || !raw.description.trim() || raw.description.length > 400) {
    errors.push('description must be a non-empty string up to 400 characters.');
  }
  if (typeof raw.category !== 'string' || !raw.category.trim() || raw.category.length > 60) {
    errors.push('category must be a non-empty string.');
  }
  if (raw.logo !== undefined && typeof raw.logo !== 'string') {
    errors.push('logo must be a string path or URL (empty string for neutral initial badge).');
  }
  if (!TRANSPORTS.has(raw.transport)) {
    errors.push('transport must be "remote-http" or "stdio".');
  }
  if (raw.transport === 'remote-http') {
    const urlErr = validateRemoteUrl(raw.url, 'url');
    if (urlErr) errors.push(urlErr);
    if (raw.fallbackUrl) {
      const fbErr = validateRemoteUrl(raw.fallbackUrl, 'fallbackUrl');
      if (fbErr) errors.push(fbErr);
    }
  } else if (raw.transport === 'stdio') {
    errors.push(...validateStdioSpec(raw));
  }
  if (!AUTH_TYPES.has(raw.auth)) {
    errors.push('auth must be "none", "oauth2", or "api_key".');
  }
  if (raw.scopes !== undefined && (!Array.isArray(raw.scopes) || raw.scopes.some((s) => typeof s !== 'string'))) {
    errors.push('scopes must be an array of strings.');
  }
  const docsErr = validateOptionalHttpUrl(raw.docsUrl, 'docsUrl');
  if (docsErr) errors.push(docsErr);
  const privErr = validateOptionalHttpUrl(raw.privacyUrl, 'privacyUrl');
  if (privErr) errors.push(privErr);
  if (typeof raw.verified !== 'boolean') {
    errors.push('verified must be a boolean.');
  }
  if (!SOURCES.has(raw.source)) {
    errors.push('source must be "catalog" or "custom".');
  }
  if (raw.oauth !== undefined && raw.oauth !== null) {
    if (typeof raw.oauth !== 'object' || Array.isArray(raw.oauth)) {
      errors.push('oauth must be an object.');
    } else {
      for (const field of ['authorizationEndpoint', 'tokenEndpoint', 'registrationEndpoint']) {
        if (raw.oauth[field]) {
          const err = validateRemoteUrl(raw.oauth[field], `oauth.${field}`);
          if (err) errors.push(err);
        }
      }
      if (raw.oauth.clientId !== undefined && typeof raw.oauth.clientId !== 'string') {
        errors.push('oauth.clientId must be a string.');
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

function validateCatalog(catalog) {
  const errors = [];
  if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.connectors)) {
    return { valid: false, errors: ['Catalog must contain a connectors array.'] };
  }
  const seen = new Set();
  for (const entry of catalog.connectors) {
    const res = validateConnector(entry);
    if (!res.valid) errors.push(`[${entry?.id ?? '?'}] ${res.errors.join(' ')}`);
    if (entry?.id) {
      if (seen.has(entry.id)) errors.push(`Duplicate connector id: ${entry.id}`);
      seen.add(entry.id);
    }
  }
  return { valid: errors.length === 0, errors };
}

function normalizeConnector(raw) {
  const clean = stripSecrets(raw);
  const normalized = {
    id: String(clean.id ?? '').trim().toLowerCase(),
    name: String(clean.name ?? '').trim(),
    publisher: String(clean.publisher ?? (clean.source === 'custom' ? 'Custom' : '')).trim(),
    description: String(clean.description ?? '').trim(),
    category: String(clean.category ?? 'Custom').trim(),
    logo: typeof clean.logo === 'string' ? clean.logo.trim() : '',
    brandColor: typeof clean.brandColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(clean.brandColor) ? clean.brandColor : '#3b82f6',
    transport: clean.transport,
    ...(clean.transport === 'remote-http'
      ? { url: String(clean.url ?? '').trim(), ...(clean.fallbackUrl ? { fallbackUrl: String(clean.fallbackUrl).trim() } : {}) }
      : {
          command: String(clean.command ?? '').trim(),
          args: Array.isArray(clean.args) ? clean.args.map(String) : [],
          packageRegistry: clean.packageRegistry || 'npm',
          packageName: String(clean.packageName ?? '').trim(),
          packageVersion: String(clean.packageVersion ?? '').trim(),
        }),
    auth: clean.auth || 'none',
    ...(clean.oauth ? { oauth: stripSecrets(clean.oauth) } : {}),
    scopes: Array.isArray(clean.scopes) ? clean.scopes.map((s) => String(s).trim()).filter(Boolean) : [],
    ...(clean.scopeNotes ? { scopeNotes: String(clean.scopeNotes) } : {}),
    docsUrl: typeof clean.docsUrl === 'string' ? clean.docsUrl.trim() : '',
    privacyUrl: typeof clean.privacyUrl === 'string' ? clean.privacyUrl.trim() : '',
    verified: Boolean(clean.verified),
    source: clean.source || 'custom',
  };
  const check = validateConnector(normalized);
  if (!check.valid) throw new Error(check.errors.join(' '));
  return normalized;
}

function loadCatalog(catalogPath = path.join(__dirname, 'catalog.json')) {
  const data = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const check = validateCatalog(data);
  if (!check.valid) throw new Error('Invalid built-in connector catalog: ' + check.errors.join('; '));
  return data.connectors;
}

function createRegistryStore({ filePath, catalogPath = path.join(__dirname, 'catalog.json') }) {
  const catalog = loadCatalog(catalogPath);
  const catalogById = new Map(catalog.map((c) => [c.id, c]));

  let state = {
    version: 1,
    custom: [],
    overrides: {}, // id -> { url?, verified?, logo?, scopes?, oauth?, installedVersion?, installedPath?, approvedInstall? }
    projects: {},  // projectKey -> string[] (enabled connector ids)
    cachedTools: {}, // id -> [{ name, description, jsonSchema }]
  };

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        state = {
          version: 1,
          custom: Array.isArray(parsed.custom) ? parsed.custom.map((c) => stripSecrets(c)) : [],
          overrides: parsed.overrides && typeof parsed.overrides === 'object' ? stripSecrets(parsed.overrides) : {},
          projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
          cachedTools: parsed.cachedTools && typeof parsed.cachedTools === 'object' ? parsed.cachedTools : {},
        };
      }
    } catch { /* fresh registry */ }
  }

  function save() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const safe = stripSecrets(state);
    fs.writeFileSync(filePath, JSON.stringify(safe, null, 2), 'utf8');
  }

  load();

  function mergedEntry(base) {
    const ov = state.overrides[base.id];
    if (!ov) return { ...base };
    return {
      ...base,
      ...(ov.url && base.transport === 'remote-http' ? { url: ov.url } : {}),
      ...(typeof ov.verified === 'boolean' ? { verified: ov.verified } : {}),
      ...(typeof ov.logo === 'string' ? { logo: ov.logo } : {}),
      ...(Array.isArray(ov.scopes) ? { scopes: ov.scopes } : {}),
      ...(ov.oauth ? { oauth: { ...(base.oauth ?? {}), ...ov.oauth } } : {}),
      ...(ov.installedVersion ? { installedVersion: ov.installedVersion } : {}),
      ...(ov.installedPath ? { installedPath: ov.installedPath } : {}),
      ...(typeof ov.approvedInstall === 'boolean' ? { approvedInstall: ov.approvedInstall } : {}),
    };
  }

  function list() {
    const out = catalog.map(mergedEntry);
    for (const custom of state.custom) out.push(mergedEntry(custom));
    return out;
  }

  function get(id) {
    const base = catalogById.get(id) ?? state.custom.find((c) => c.id === id);
    return base ? mergedEntry(base) : null;
  }

  function addCustom(raw) {
    const entry = normalizeConnector({ ...raw, source: 'custom' });
    if (catalogById.has(entry.id) || state.custom.some((c) => c.id === entry.id)) {
      throw new Error(`A connector with id "${entry.id}" already exists.`);
    }
    state.custom.push(entry);
    save();
    return mergedEntry(entry);
  }

  function removeCustom(id) {
    const before = state.custom.length;
    state.custom = state.custom.filter((c) => c.id !== id);
    if (state.custom.length === before) return false;
    delete state.overrides[id];
    delete state.cachedTools[id];
    for (const key of Object.keys(state.projects)) {
      state.projects[key] = (state.projects[key] ?? []).filter((cid) => cid !== id);
    }
    save();
    return true;
  }

  function updateOverride(id, patch) {
    const current = get(id);
    if (!current) throw new Error(`Unknown connector: ${id}`);
    const cleanPatch = stripSecrets(patch);
    const candidate = { ...current, ...cleanPatch };
    if (cleanPatch.oauth) candidate.oauth = { ...(current.oauth ?? {}), ...cleanPatch.oauth };
    const check = validateConnector(candidate);
    if (!check.valid) throw new Error(check.errors.join(' '));
    state.overrides[id] = { ...(state.overrides[id] ?? {}), ...cleanPatch };
    save();
    return get(id);
  }

  function confirmEndpoint(id, newUrl) {
    const current = get(id);
    if (!current) throw new Error(`Unknown connector: ${id}`);
    if (current.transport !== 'remote-http') return current;
    const url = newUrl ? String(newUrl).trim() : current.url;
    const err = validateRemoteUrl(url, 'url');
    if (err) throw new Error(err);
    return updateOverride(id, { url, verified: true });
  }

  function getProjectEnabled(projectKey) {
    const key = String(projectKey || 'default');
    return [...new Set(state.projects[key] ?? [])].filter((id) => Boolean(get(id)));
  }

  function setProjectEnabled(projectKey, id, enabled) {
    if (!get(id)) throw new Error(`Unknown connector: ${id}`);
    const key = String(projectKey || 'default');
    const set = new Set(state.projects[key] ?? []);
    if (enabled) set.add(id); else set.delete(id);
    state.projects[key] = [...set];
    save();
    return getProjectEnabled(key);
  }

  function setCachedTools(id, tools) {
    state.cachedTools[id] = Array.isArray(tools) ? tools.slice(0, 200) : [];
    save();
  }

  function getCachedTools(id) {
    return state.cachedTools[id] ?? [];
  }

  return {
    list, get, addCustom, removeCustom, updateOverride, confirmEndpoint,
    getProjectEnabled, setProjectEnabled, setCachedTools, getCachedTools,
    save,
  };
}

module.exports = {
  TRANSPORTS, AUTH_TYPES, SOURCES, REGISTRIES, STATUSES, FORBIDDEN_SECRET_KEYS,
  isLoopbackHost, validateRemoteUrl, isPinnedVersion, validateConnector, validateCatalog,
  normalizeConnector, stripSecrets, loadCatalog, createRegistryStore,
};
