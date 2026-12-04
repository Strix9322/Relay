'use strict';

// OAuth 2.1 Authorization Code + PKCE (S256) + state + random loopback redirect
// with RFC 9728 protected-resource metadata & RFC 8414 authorization-server
// metadata discovery, automatic token refresh, and status tracking.

const crypto = require('crypto');
const http = require('http');

const EXPIRY_SKEW_MS = 60 * 1000;

function base64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function generatePkcePair() {
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}

function generateState() {
  return base64Url(crypto.randomBytes(24));
}

async function fetchJsonSafe(url, fetchImpl) {
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function discoverOAuthMetadata(resourceUrl, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const configured = options.configuredOAuth || {};
  const wwwAuth = options.wwwAuthenticate || null;

  let resourceMeta = null;
  if (wwwAuth?.resource_metadata) {
    resourceMeta = await fetchJsonSafe(wwwAuth.resource_metadata, fetchImpl);
  }
  if (!resourceMeta && resourceUrl) {
    try {
      const u = new URL(resourceUrl);
      const pathname = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
      const candidates = [];
      if (pathname) candidates.push(`${u.origin}/.well-known/oauth-protected-resource${pathname}`);
      candidates.push(`${u.origin}/.well-known/oauth-protected-resource`);
      for (const candidate of candidates) {
        resourceMeta = await fetchJsonSafe(candidate, fetchImpl);
        if (resourceMeta) break;
      }
    } catch {}
  }

  let authServerMeta = null;
  const authServerCandidates = [];
  if (Array.isArray(resourceMeta?.authorization_servers)) {
    authServerCandidates.push(...resourceMeta.authorization_servers);
  }
  if (configured.issuer) {
    authServerCandidates.push(configured.issuer);
  }

  for (const issuer of authServerCandidates) {
    const base = String(issuer).replace(/\/+$/, '');
    authServerMeta = await fetchJsonSafe(`${base}/.well-known/oauth-authorization-server`, fetchImpl)
      || await fetchJsonSafe(`${base}/.well-known/openid-configuration`, fetchImpl);
    if (authServerMeta) break;
  }

  const authorizationEndpoint = authServerMeta?.authorization_endpoint || configured.authorizationEndpoint || '';
  const tokenEndpoint = authServerMeta?.token_endpoint || configured.tokenEndpoint || '';
  const revocationEndpoint = authServerMeta?.revocation_endpoint || configured.revocationEndpoint || '';
  const scopesSupported = Array.isArray(resourceMeta?.scopes_supported)
    ? resourceMeta.scopes_supported
    : (Array.isArray(authServerMeta?.scopes_supported) ? authServerMeta.scopes_supported : []);

  return {
    discovered: Boolean(resourceMeta || authServerMeta),
    resourceMetadata: resourceMeta,
    authorizationServerMetadata: authServerMeta,
    authorizationEndpoint,
    tokenEndpoint,
    revocationEndpoint,
    scopesSupported,
  };
}

function resolveClientCredentials(connector, secretStore, env = process.env) {
  const stored = secretStore?.getConnectorCredentials?.(connector.id) || {};
  const idEnv = connector?.oauth?.clientIdEnv;
  const secretEnv = connector?.oauth?.clientSecretEnv;
  const clientId = stored.clientId || (idEnv ? env[idEnv] : '') || '';
  const clientSecret = stored.clientSecret || (secretEnv ? env[secretEnv] : '') || '';
  return { clientId, clientSecret };
}

function startLoopbackCallbackServer({ expectedState, timeoutMs = 180000 }) {
  return new Promise((resolveStart, rejectStart) => {
    let settled = false;
    let settledValue = null;
    let settledError = null;
    let waiters = [];

    function finishOk(val) {
      if (settled) return;
      settled = true;
      settledValue = val;
      clearTimeout(timer);
      close();
      for (const w of waiters) w.resolve(val);
      waiters = [];
    }

    function finishErr(err) {
      if (settled) return;
      settled = true;
      settledError = err;
      clearTimeout(timer);
      close();
      for (const w of waiters) w.reject(err);
      waiters = [];
    }

    const timer = setTimeout(() => {
      finishErr(new Error('OAuth sign-in timed out waiting for loopback callback'));
    }, timeoutMs);

    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
          return;
        }
        const state = reqUrl.searchParams.get('state') || '';
        const code = reqUrl.searchParams.get('code') || '';
        const err = reqUrl.searchParams.get('error') || '';
        const errDesc = reqUrl.searchParams.get('error_description') || '';

        if (state !== expectedState) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Relay OAuth Error</h2><p>State mismatch. Please close this tab and try again.</p>');
          finishErr(new Error('OAuth callback state mismatch'));
          return;
        }

        if (err) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<h2>Relay OAuth Denied</h2><p>${err}: ${errDesc}</p>`);
          finishErr(new Error(`OAuth authorization failed: ${err}${errDesc ? ` (${errDesc})` : ''}`));
          return;
        }

        if (!code) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end('Missing authorization code');
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Connected to Relay</h2><p>You can close this browser tab and return to Relay.</p>');
        finishOk({ code, state });
      } catch (e) {
        res.writeHead(500);
        res.end('Internal error');
        finishErr(e);
      }
    });

    function close() {
      clearTimeout(timer);
      try { server.close(); } catch {}
    }

    server.on('error', (err) => {
      clearTimeout(timer);
      rejectStart(err);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
      resolveStart({
        redirectUri,
        port: addr.port,
        waitForCode: () => {
          if (settled) {
            return settledError ? Promise.reject(settledError) : Promise.resolve(settledValue);
          }
          return new Promise((resolve, reject) => {
            waiters.push({ resolve, reject });
          });
        },
        close,
      });
    });
  });
}

async function exchangeAuthorizationCode({ tokenEndpoint, code, redirectUri, codeVerifier, clientId, clientSecret, fetch: fetchOpt }) {
  const fetchImpl = fetchOpt || globalThis.fetch;
  const params = new URLSearchParams();
  params.set('grant_type', 'authorization_code');
  params.set('code', code);
  params.set('redirect_uri', redirectUri);
  params.set('code_verifier', codeVerifier);
  if (clientId) params.set('client_id', clientId);
  if (clientSecret) params.set('client_secret', clientSecret);

  const res = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: params.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Token exchange failed (HTTP ${res.status})`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || undefined,
    tokenType: data.token_type || 'Bearer',
    scope: data.scope || '',
    expiresAt: typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : null,
    tokenEndpoint,
  };
}

async function refreshAccessToken({ tokenEndpoint, refreshToken, clientId, clientSecret, fetch: fetchOpt }) {
  const fetchImpl = fetchOpt || globalThis.fetch;
  const params = new URLSearchParams();
  params.set('grant_type', 'refresh_token');
  params.set('refresh_token', refreshToken);
  if (clientId) params.set('client_id', clientId);
  if (clientSecret) params.set('client_secret', clientSecret);

  const res = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: params.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const err = new Error(data.error_description || data.error || `Token refresh failed (HTTP ${res.status})`);
    err.code = 'SIGN_IN_EXPIRED';
    throw err;
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    tokenType: data.token_type || 'Bearer',
    scope: data.scope || '',
    expiresAt: typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : null,
    tokenEndpoint,
  };
}

function createOAuthManager({ secretStore, fetch: fetchOpt, openExternal, env = process.env }) {
  const fetchImpl = fetchOpt || globalThis.fetch;
  const runtimeStatus = new Map(); // connectorId -> { status, lastError }

  function setState(connectorId, status, lastError = null) {
    runtimeStatus.set(connectorId, { status, lastError });
  }

  function getStatus(connectorId) {
    const rt = runtimeStatus.get(connectorId);
    const tokens = secretStore.getConnectorTokens(connectorId);
    if (rt && (rt.status === 'sign_in_expired' || rt.status === 'error')) {
      return { status: rt.status, lastError: rt.lastError || null, expiresAt: tokens?.expiresAt || null };
    }
    if (tokens && tokens.accessToken) {
      if (tokens.expiresAt && tokens.expiresAt <= Date.now() && !tokens.refreshToken) {
        return { status: 'sign_in_expired', lastError: 'Access token expired', expiresAt: tokens.expiresAt };
      }
      return { status: 'connected', lastError: null, expiresAt: tokens.expiresAt || null };
    }
    return { status: 'not_connected', lastError: rt?.lastError || null, expiresAt: null };
  }

  async function authorize(connector, options = {}) {
    if (!connector || !connector.id) throw new Error('Connector is required');
    const meta = await discoverOAuthMetadata(connector.url, {
      fetch: fetchImpl,
      wwwAuthenticate: options.wwwAuthenticate,
      configuredOAuth: connector.oauth || {},
    });
    if (!meta.authorizationEndpoint || !meta.tokenEndpoint) {
      const msg = 'OAuth endpoints could not be discovered. Configure or verify the connector first.';
      setState(connector.id, 'error', msg);
      throw new Error(msg);
    }

    const { clientId, clientSecret } = resolveClientCredentials(connector, secretStore, env);
    if (!clientId) {
      const envHint = connector.oauth?.clientIdEnv ? ` or set ${connector.oauth.clientIdEnv} in .env` : '';
      const msg = `OAuth client ID is required (enter it in the connector settings${envHint}).`;
      setState(connector.id, 'error', msg);
      throw new Error(msg);
    }

    const pkce = generatePkcePair();
    const state = generateState();
    const loopback = await startLoopbackCallbackServer({
      expectedState: state,
      timeoutMs: options.timeoutMs || 180000,
    });

    try {
      const authUrl = new URL(meta.authorizationEndpoint);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', loopback.redirectUri);
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('code_challenge', pkce.challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      const scopes = Array.isArray(options.scopes) && options.scopes.length
        ? options.scopes
        : (Array.isArray(connector.scopes) ? connector.scopes : []);
      if (scopes.length > 0) {
        authUrl.searchParams.set('scope', scopes.join(' '));
      }
      if (connector.oauth?.accessType) {
        authUrl.searchParams.set('access_type', connector.oauth.accessType);
      }
      if (connector.oauth?.prompt) {
        authUrl.searchParams.set('prompt', connector.oauth.prompt);
      }

      if (typeof openExternal !== 'function') {
        throw new Error('No browser opener configured for OAuth flow');
      }
      await openExternal(authUrl.toString());

      const { code } = await loopback.waitForCode();
      const tokens = await exchangeAuthorizationCode({
        tokenEndpoint: meta.tokenEndpoint,
        code,
        redirectUri: loopback.redirectUri,
        codeVerifier: pkce.verifier,
        clientId,
        clientSecret,
        fetch: fetchImpl,
      });

      secretStore.setConnectorTokens(connector.id, tokens);
      setState(connector.id, 'connected', null);
      return {
        status: 'connected',
        expiresAt: tokens.expiresAt,
        scope: tokens.scope,
      };
    } catch (err) {
      loopback.close();
      setState(connector.id, 'error', err.message || 'OAuth sign-in failed');
      throw err;
    }
  }

  async function getValidAccessToken(connector, options = {}) {
    const tokens = secretStore.getConnectorTokens(connector.id);
    if (!tokens || !tokens.accessToken) {
      setState(connector.id, 'not_connected', null);
      return null;
    }
    const now = options.now ?? Date.now();
    const needsRefresh = Boolean(tokens.expiresAt && tokens.expiresAt <= now + EXPIRY_SKEW_MS);
    if (!needsRefresh) {
      setState(connector.id, 'connected', null);
      return tokens.accessToken;
    }

    if (!tokens.refreshToken) {
      setState(connector.id, 'sign_in_expired', 'Access token expired and no refresh token is available.');
      const err = new Error('Sign-in expired. Please reconnect.');
      err.code = 'SIGN_IN_EXPIRED';
      throw err;
    }

    let tokenEndpoint = tokens.tokenEndpoint || connector.oauth?.tokenEndpoint || '';
    if (!tokenEndpoint) {
      const meta = await discoverOAuthMetadata(connector.url, {
        fetch: fetchImpl,
        configuredOAuth: connector.oauth || {},
      });
      tokenEndpoint = meta.tokenEndpoint;
    }
    if (!tokenEndpoint) {
      setState(connector.id, 'sign_in_expired', 'Cannot refresh token: missing token endpoint.');
      const err = new Error('Sign-in expired: missing token endpoint.');
      err.code = 'SIGN_IN_EXPIRED';
      throw err;
    }

    const { clientId, clientSecret } = resolveClientCredentials(connector, secretStore, env);
    try {
      const refreshed = await refreshAccessToken({
        tokenEndpoint,
        refreshToken: tokens.refreshToken,
        clientId,
        clientSecret,
        fetch: fetchImpl,
      });
      secretStore.setConnectorTokens(connector.id, refreshed);
      setState(connector.id, 'connected', null);
      return refreshed.accessToken;
    } catch (err) {
      setState(connector.id, 'sign_in_expired', err.message || 'Token refresh failed');
      throw err;
    }
  }

  function disconnect(connectorId) {
    secretStore.deleteConnectorTokens(connectorId);
    setState(connectorId, 'not_connected', null);
  }

  function markExpired(connectorId, reason = 'Authentication expired') {
    setState(connectorId, 'sign_in_expired', reason);
  }

  function markError(connectorId, reason = 'Connection error') {
    setState(connectorId, 'error', reason);
  }

  return {
    authorize,
    getValidAccessToken,
    disconnect,
    getStatus,
    markExpired,
    markError,
  };
}

module.exports = {
  generatePkcePair,
  generateState,
  discoverOAuthMetadata,
  resolveClientCredentials,
  startLoopbackCallbackServer,
  exchangeAuthorizationCode,
  refreshAccessToken,
  createOAuthManager,
};
