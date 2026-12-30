// The card an agent opens for a GitHub token: the value is stored encrypted, git gets it, and nothing shows it again.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

module.exports = async ({ js, until, wait, shot, assert, root }) => {
  const value = 'ghp_scenario0123456789abcdefABCDEF';
  const github = require(path.join(root, 'src', 'main', 'github-token.cjs'));
  await js(`window.fakeTurn = { id: 'scenario', question: { id: 'q', questions: [], secret: { kind: 'github', reason: 'Push the branch to GitHub.' }, index: 0, selections: [], custom: [] } };
    fakeTurn.response = appendMessage('assistant', 'I need access to GitHub to push the branch.');
    activeTurn = fakeTurn; showSecretCard(fakeTurn); renderQuestionDock(); 0`);
  await until(`document.querySelector('.chat-log .secret-card input[type=password]')`, 'the card in the chat');
  assert.equal(await js(`document.getElementById('question-dock').hidden`), true, 'nothing opens above the composer');
  await wait(500);
  await shot('github-card');
  await js(`{ const input = document.querySelector('.secret-card input[type=password]'); input.value = '${value}'; input.dispatchEvent(new Event('input')); document.querySelector('.secret-card .question-submit').click(); } 0`);
  await until(`!document.querySelector('.secret-card')`, 'the card to close');
  await js(`activeTurn = null; 0`);

  const stored = fs.readFileSync(path.join(app.getPath('userData'), 'github-token.bin'));
  assert.equal(stored.includes(value), false, 'the file is encrypted');
  assert.equal(await js(`document.body.innerHTML.includes('${value}') || JSON.stringify(currentConversation).includes('${value}')`), false, 'the value is nowhere in the page or the chat');
  const filled = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', env: { ...process.env, ...github.env(), GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8' });
  assert.match(filled, new RegExp(`password=${value}`), 'git receives the token');
  assert.equal(github.redact(`token: ${value}`), 'token: [GitHub token]');

  await js(`document.getElementById('sidebar-settings').click(); document.querySelector('[data-section="browser"]').click(); 0`);
  await until(`!document.getElementById('settings-github-remove').hidden`, 'settings to show the saved token');
  await wait(400);
  await shot('github-settings');
  await js(`document.getElementById('settings-github-remove').click()`);
  await until(`document.getElementById('settings-github-remove').hidden`, 'the token to be removed');
  assert.equal(github.configured(), false);
};
