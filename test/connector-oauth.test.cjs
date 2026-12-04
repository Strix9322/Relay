'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const { createSecretStore } = require('../src/main/connectors/secrets.cjs');
const { createOAuthManager, discoverOAuthMetadata } = require('../src/main/connectors/oauth.cjs');

test('OAuth 2.1 PKCE (S256), RFC 9728/8414 discovery, loopback callback, encrypted token store, and refresh work end-to-end', async () => {
  const issuedCodes = new Map();
  let refreshCount = 0;
  let allowRefresh = true;

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${server.address().port}`);
    const origin = `http://127.0.0.1:${server.address().port}`;

    if (u.pathname === '/.well-known/oauth-protected-resource') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        resource: `${origin}/mcp`,
        authorization_servers: [`${origin}/auth`],
        scopes_supported: ['gmail.readonly', 'gmail.compose'],
      }));
      return;
    }

    if (u.pathname === '/auth/.well-known/oauth-authorization-server') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        issuer: `${origin}/auth`,
        authorization_endpoint: `${origin}/auth/authorize`,
        token_endpoint: `${origin}/auth/token`,
      }));
      return;
    }

    if (u.pathname === '/auth/authorize') {
      const redirectUri = u.searchParams.get('redirect_uri');
      const state = u.searchParams.get('state');
      const codeChallenge = u.searchParams.get('code_challenge');
      const method = u.searchParams.get('code_challenge_method');
      assert.equal(method, 'S256');
      assert.ok(codeChallenge && codeChallenge.length >= 43);

      const code = 'auth_code_123';
      issuedCodes.set(code, { codeChallenge, redirectUri });
      res.writeHead(302, { Location: `${redirectUri}?code=${code}&state=${encodeURIComponent(state)}` });
      res.end();
      return;
    }

    if (u.pathname === '/auth/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const params = new URLSearchParams(body);
        const grantType = params.get('grant_type');
        if (grantType === 'authorization_code') {
          const rec = issuedCodes.get(params.get('code'));
          assert.ok(rec, 'code must be valid');
          const verifier = params.get('code_verifier');
          const expectedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
          assert.equal(expectedChallenge, rec.codeChallenge, 'PKCE S256 verifier must match challenge');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            access_token: 'access_tok_v1',
            refresh_token: 'refresh_tok_v1',
            token_type: 'Bearer',
            expires_in: 30,
            scope: 'gmail.readonly',
          }));
          return;
        }
        if (grantType === 'refresh_token') {
          refreshCount++;
          if (!allowRefresh) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Refresh token revoked' }));
            return;
          }
          assert.equal(params.get('refresh_token'), 'refresh_tok_v1');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            access_token: 'access_tok_v2',
            token_type: 'Bearer',
            expires_in: 3600,
          }));
          return;
        }
        res.writeHead(400);
        res.end('{}');
      });
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-oauth-test-'));
  const secretFile = path.join(tmpDir, 'secrets.bin');

  try {
    // 1. Verify RFC 9728 + RFC 8414 discovery
    const meta = await discoverOAuthMetadata(`${origin}/mcp`);
    assert.equal(meta.discovered, true);
    assert.equal(meta.authorizationEndpoint, `${origin}/auth/authorize`);
    assert.equal(meta.tokenEndpoint, `${origin}/auth/token`);

    // 2. Store client credentials in encrypted store and run full loopback OAuth flow
    const secretStore = createSecretStore({ filePath: secretFile, fallbackKey: 'unit-test-secret-key' });
    secretStore.setConnectorCredentials('gmail', { clientId: 'test-client-id', clientSecret: 'super-secret-value' });
    secretStore.setProviderApiKey('anthropic', 'sk-ant-secret-999');

    // Verify disk file is encrypted and contains NO plaintext secrets
    const rawDisk = fs.readFileSync(secretFile, 'utf8');
    assert.ok(!rawDisk.includes('super-secret-value'));
    assert.ok(!rawDisk.includes('sk-ant-secret-999'));

    const oauth = createOAuthManager({
      secretStore,
      openExternal: async (authUrl) => {
        // Simulate browser following redirect to loopback callback
        await fetch(authUrl, { redirect: 'follow' });
      },
    });

    const connector = {
      id: 'gmail',
      url: `${origin}/mcp`,
      scopes: ['gmail.readonly'],
    };

    const authRes = await oauth.authorize(connector);
    assert.equal(authRes.status, 'connected');
    assert.equal(oauth.getStatus('gmail').status, 'connected');

    // Verify stored token is encrypted on disk
    const rawAfterTok = fs.readFileSync(secretFile, 'utf8');
    assert.ok(!rawAfterTok.includes('access_tok_v1'));
    assert.ok(!rawAfterTok.includes('refresh_tok_v1'));

    // 3. Token expires within 60s skew -> triggers automatic refresh
    const refreshedToken = await oauth.getValidAccessToken(connector, { now: Date.now() + 1000 });
    assert.equal(refreshedToken, 'access_tok_v2');
    assert.equal(refreshCount, 1);

    // 4. Subsequent call uses cached v2 token without another refresh
    const cachedToken = await oauth.getValidAccessToken(connector);
    assert.equal(cachedToken, 'access_tok_v2');
    assert.equal(refreshCount, 1);

    // 5. Revoked refresh transitions status to sign_in_expired
    allowRefresh = false;
    await assert.rejects(
      () => oauth.getValidAccessToken(connector, { now: Date.now() + 4000 * 1000 }),
      /revoked/i
    );
    assert.equal(oauth.getStatus('gmail').status, 'sign_in_expired');

    // 6. Disconnect clears tokens and sets not_connected
    oauth.disconnect('gmail');
    assert.equal(oauth.getStatus('gmail').status, 'not_connected');
    assert.equal(secretStore.getConnectorTokens('gmail'), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('OAuth loopback server rejects mismatched state parameter', async () => {
  const { startLoopbackCallbackServer } = require('../src/main/connectors/oauth.cjs');
  const loopback = await startLoopbackCallbackServer({ expectedState: 'expected-state-123', timeoutMs: 5000 });
  const rejection = assert.rejects(() => loopback.waitForCode(), /state mismatch/i);
  const res = await fetch(`${loopback.redirectUri}?code=abc&state=evil-state`);
  assert.equal(res.status, 400);
  await rejection;
});
