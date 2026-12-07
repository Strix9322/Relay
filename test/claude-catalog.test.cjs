const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { claudeCatalog } = require('../src/main/claude-catalog.cjs');

// Stands in for Claude Code with an expired access token: it answers initialize at once, while the
// renewed sign-in is still on its way to disk. Cutting it off then loses the only valid refresh token.
const fakeClaude = `
const fs = require('node:fs');
process.stdin.once('data', () => {
  process.stdout.write(JSON.stringify({ type: 'control_response', response: { response: { models: [{ value: 'sonnet' }] } } }) + '\\n');
  setTimeout(() => fs.writeFileSync(process.argv[1], 'saved'), 700);
});
`;

test('asking for the model list lets Claude Code finish saving its sign-in', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-catalog-'));
  const saved = path.join(folder, 'credentials');
  let child;
  const catalog = await claudeCatalog(() => {
    child = spawn(process.execPath, ['-e', fakeClaude, saved], { stdio: ['pipe', 'pipe', 'ignore'] });
    return child;
  });
  assert.deepEqual(catalog.models, [{ value: 'sonnet' }]);
  if (child.exitCode === null && child.signalCode === null) await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(fs.existsSync(saved), true, 'Claude Code was killed before it saved the renewed sign-in');
  fs.rmSync(folder, { recursive: true, force: true });
});
