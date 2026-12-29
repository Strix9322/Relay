'use strict';
// The pages of connector windows, served from their own origin (relay-widget://…) with the connector's content policy.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { widgetCsp } = require('./widget-host.cjs');
const { withCardOnly } = require('./widget-card.cjs');

const SCHEME = 'relay-widget';
const pages = new Map();
const ids = new WeakMap();
const FONTS_DIR = path.join(__dirname, '..', 'renderer', 'fonts');
const FONT_FILES = new Set(['dm-sans-latin-wght-normal.woff2', 'dm-sans-latin-ext-wght-normal.woff2']);
let serving = false;

function registerScheme() {
  require('electron').protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    // The files of installed add-ons (addons.cjs); one call registers every scheme, a second call would replace the first.
    { scheme: 'relay-addon', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    // Videos of the chat (media.cjs).
    { scheme: 'relay-media', privileges: { standard: true, secure: true, stream: true, corsEnabled: true } },
  ]);
}

// The address of a page. The same page keeps its address, so its own storage stays with it while Relay runs.
function add(page) {
  if (!serving) {
    require('electron').protocol.handle(SCHEME, (request) => {
      const url = new URL(request.url);
      const fontMatch = url.pathname.match(/^\/__relay\/fonts\/([a-z0-9-]+\.woff2)$/i);
      if (fontMatch && FONT_FILES.has(fontMatch[1])) {
        try {
          return new Response(fs.readFileSync(path.join(FONTS_DIR, fontMatch[1])), { headers: { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=86400' } });
        } catch {
          return new Response('Not found', { status: 404 });
        }
      }
      const found = pages.get(url.hostname);
      if (!found) return new Response('Not found', { status: 404 });
      return new Response(found.cardOnly ? withCardOnly(found.html) : found.html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': widgetCsp(found.csp), 'cache-control': 'no-store' } });
    });
    serving = true;
  }
  let id = ids.get(page);
  if (!id) {
    id = randomUUID();
    ids.set(page, id);
    pages.set(id, page);
  }
  return SCHEME + '://' + id + '/index.html';
}

module.exports = { registerScheme, add };
