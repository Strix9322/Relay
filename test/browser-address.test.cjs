const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { browserUrl, isPrivateUrl, isNetworkUrl, isLocalUrl } = require('../src/main/browser-address.cjs');

test('the browser opens local addresses like any other', () => {
  for (const url of ['http://192.168.1.1/', 'https://10.0.0.1:8443/', 'http://router/', 'http://nas.local:5000/', 'http://localhost:3000/', 'https://127.0.0.1/', 'http://[fd00::1]/', 'https://example.com/', 'http://8.8.8.8/']) assert.ok(browserUrl(url), url);
  for (const url of ['file:///c:/x', 'javascript:alert(1)', 'http://user:pw@192.168.1.1/', 'not an address', '']) assert.strictEqual(browserUrl(url), null, url);
});

test('local network pages are told apart from this computer and the internet', () => {
  for (const url of ['http://192.168.1.1/', 'http://172.20.0.2/', 'http://169.254.1.1/', 'http://router/', 'http://nas.local/', 'http://[fd00::1]/', 'http://[::ffff:192.168.1.1]/', 'http://2130706433.example.lan/']) {
    assert.ok(isPrivateUrl(url), url);
    assert.ok(isNetworkUrl(url), url);
  }
  for (const url of ['http://localhost:5173/', 'http://127.0.0.1/', 'http://[::1]/']) assert.ok(isPrivateUrl(url) && isLocalUrl(url) && !isNetworkUrl(url), url);
  for (const url of ['https://example.com/', 'http://8.8.8.8/', 'https://fdroid.org/', '']) assert.ok(!isPrivateUrl(url), url);
});

test('the address bar tells addresses from searches', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'browser-panel.js'), 'utf8');
  const local = new RegExp(source.match(/const local = \/(.+)\/i\.test\(address\);/)[1], 'i');
  for (const text of ['192.168.1.1', '192.168.0.1/admin', '10.0.0.1:8080', 'localhost', 'localhost:3000/x', 'router.lan', 'nas.local', 'nas:8080', 'router/', '[::1]:80']) assert.ok(local.test(text), text);
  for (const text of ['router', '192.168', '999.1.1.1', 'co to jest 192.168.1.1', 'example.com', 'https://192.168.1.1', 'error: 5', 'c++']) assert.ok(!local.test(text), text);
});
