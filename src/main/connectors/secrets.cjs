'use strict';

// Encrypted secret store for connector OAuth tokens, client secrets, API keys,
// and provider API keys. Uses Electron safeStorage (Windows DPAPI / Credential
// Manager encryption) in the desktop app, and AES-256-GCM with a caller/derived
// key in headless Node test runs. Never writes plaintext secrets to disk.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FALLBACK_MAGIC = Buffer.from('RLYSEC1\0', 'utf8');

function createSecretStore(options = {}) {
  const filePath = options.filePath;
  if (!filePath) throw new Error('createSecretStore requires filePath');

  let safeStorage = options.safeStorage;
  if (safeStorage === undefined) {
    try {
      const electron = require('electron');
      if (electron && electron.safeStorage) safeStorage = electron.safeStorage;
    } catch {}
  }

  const useDpapi = Boolean(
    safeStorage &&
    typeof safeStorage.isEncryptionAvailable === 'function' &&
    safeStorage.isEncryptionAvailable()
  );

  // Fallback AES-256-GCM key used strictly for Node test harnesses where Electron
  // safeStorage is unavailable.
  const fallbackKey = options.fallbackKey
    ? crypto.createHash('sha256').update(options.fallbackKey).digest()
    : crypto.randomBytes(32);

  let cache = null;

  function encryptString(plain) {
    if (useDpapi) {
      return safeStorage.encryptString(plain);
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', fallbackKey, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([FALLBACK_MAGIC, iv, tag, enc]);
  }

  function decryptBuffer(buf) {
    if (useDpapi && !buf.subarray(0, FALLBACK_MAGIC.length).equals(FALLBACK_MAGIC)) {
      return safeStorage.decryptString(buf);
    }
    if (!buf.subarray(0, FALLBACK_MAGIC.length).equals(FALLBACK_MAGIC)) {
      throw new Error('Encrypted secret store cannot be decrypted in this environment');
    }
    const offset = FALLBACK_MAGIC.length;
    const iv = buf.subarray(offset, offset + 12);
    const tag = buf.subarray(offset + 12, offset + 28);
    const enc = buf.subarray(offset + 28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', fallbackKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  }

  function emptyState() {
    return {
      version: 1,
      connectorTokens: {},
      connectorCredentials: {},
      providerApiKeys: {},
    };
  }

  function load() {
    if (cache) return cache;
    if (!fs.existsSync(filePath)) {
      cache = emptyState();
      return cache;
    }
    try {
      const raw = fs.readFileSync(filePath);
      if (!raw || raw.length === 0) {
        cache = emptyState();
        return cache;
      }
      const parsed = JSON.parse(decryptBuffer(raw));
      cache = {
        version: 1,
        connectorTokens: parsed.connectorTokens || {},
        connectorCredentials: parsed.connectorCredentials || {},
        providerApiKeys: parsed.providerApiKeys || {},
      };
      return cache;
    } catch {
      cache = emptyState();
      return cache;
    }
  }

  function save() {
    const state = load();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const encrypted = encryptString(JSON.stringify(state));
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  function getConnectorTokens(connectorId) {
    const t = load().connectorTokens[connectorId];
    return t ? { ...t } : null;
  }

  function setConnectorTokens(connectorId, tokens) {
    const state = load();
    state.connectorTokens[connectorId] = {
      accessToken: String(tokens.accessToken || ''),
      refreshToken: tokens.refreshToken ? String(tokens.refreshToken) : undefined,
      tokenType: tokens.tokenType || 'Bearer',
      scope: tokens.scope || '',
      expiresAt: typeof tokens.expiresAt === 'number' ? tokens.expiresAt : null,
      tokenEndpoint: tokens.tokenEndpoint || undefined,
      updatedAt: new Date().toISOString(),
    };
    save();
  }

  function deleteConnectorTokens(connectorId) {
    const state = load();
    if (state.connectorTokens[connectorId]) {
      delete state.connectorTokens[connectorId];
      save();
    }
  }

  function getConnectorCredentials(connectorId) {
    const c = load().connectorCredentials[connectorId];
    return c ? { ...c } : null;
  }

  function setConnectorCredentials(connectorId, creds) {
    const state = load();
    const existing = state.connectorCredentials[connectorId] || {};
    const next = { ...existing };
    if (creds.clientId !== undefined) {
      if (creds.clientId) next.clientId = String(creds.clientId);
      else delete next.clientId;
    }
    if (creds.clientSecret !== undefined) {
      if (creds.clientSecret) next.clientSecret = String(creds.clientSecret);
      else delete next.clientSecret;
    }
    if (creds.apiKey !== undefined) {
      if (creds.apiKey) next.apiKey = String(creds.apiKey);
      else delete next.apiKey;
    }
    if (creds.apiKeyHeader !== undefined) {
      if (creds.apiKeyHeader) next.apiKeyHeader = String(creds.apiKeyHeader);
      else delete next.apiKeyHeader;
    }
    state.connectorCredentials[connectorId] = next;
    save();
  }

  function deleteConnectorCredentials(connectorId) {
    const state = load();
    if (state.connectorCredentials[connectorId]) {
      delete state.connectorCredentials[connectorId];
      save();
    }
  }

  function getProviderApiKey(providerId) {
    return load().providerApiKeys[providerId] || '';
  }

  function setProviderApiKey(providerId, apiKey) {
    const state = load();
    if (apiKey) state.providerApiKeys[providerId] = String(apiKey);
    else delete state.providerApiKeys[providerId];
    save();
  }

  function deleteProviderApiKey(providerId) {
    const state = load();
    if (state.providerApiKeys[providerId]) {
      delete state.providerApiKeys[providerId];
      save();
    }
  }

  function exportSafeSummary(connectorId) {
    const state = load();
    const tok = state.connectorTokens[connectorId];
    const cred = state.connectorCredentials[connectorId];
    return {
      hasTokens: Boolean(tok && tok.accessToken),
      hasRefreshToken: Boolean(tok && tok.refreshToken),
      expiresAt: tok?.expiresAt || null,
      hasClientId: Boolean(cred && cred.clientId),
      hasClientSecret: Boolean(cred && cred.clientSecret),
      hasApiKey: Boolean(cred && cred.apiKey),
      apiKeyHeader: cred?.apiKeyHeader || 'Authorization',
    };
  }

  return {
    filePath,
    backend: useDpapi ? 'electron-safeStorage' : 'aes-256-gcm',
    getConnectorTokens,
    setConnectorTokens,
    deleteConnectorTokens,
    getConnectorCredentials,
    setConnectorCredentials,
    deleteConnectorCredentials,
    getProviderApiKey,
    setProviderApiKey,
    deleteProviderApiKey,
    exportSafeSummary,
  };
}

module.exports = {
  createSecretStore,
};
