const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('browser pages get no permissions except pointer lock (games need it)', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'browser.cjs'), 'utf8');
  assert.match(source, /setPermissionRequestHandler\(\(_page, permission, callback\) => callback\(permission === 'pointerLock'\)\)/);
  assert.match(source, /setPermissionCheckHandler\(\(_page, permission\) => permission === 'pointerLock'\)/);
});
