const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'cli-agents.cjs'), 'utf8').replaceAll('\r\n', '\n');

function connectorWait(connected = []) {
  const start = source.indexOf('  function connectorsWanted(');
  const wanted = source.slice(start, source.indexOf('\n  }\n', start) + 5);
  const wait = source.match(/ {2}const connectorWait = [\s\S]*?;\n/)[0];
  const load = () => ({ listConnectors: () => connected.map((title) => ({ title, provider: 'claude', status: 'connected' })) });
  return new Function('require', `${wanted}\n${wait}\nreturn connectorWait;`)(load);
}

test('An ordinary message does not wait for connectors', () => {
  assert.equal(connectorWait(['Miro'])('hi').CLAUDE_CODE_MCP_STARTUP_WAIT_MS, '0');
});

test('A message about a connector waits for them, for a limited time', () => {
  const wait = connectorWait(['Vercel']);
  for (const text of ['sprawdź gmail', 'show my Vercel projects']) {
    assert.equal(wait(text).MCP_CONNECTION_NONBLOCKING, '0');
    assert.equal(wait(text).CLAUDE_CODE_MCP_STARTUP_WAIT_MS, '5000');
  }
});

test("Only the user's words decide, not the notes Relay adds to the prompt", () => {
  assert.match(source, /runClaude\(\{ \.\.\.options, prompt: firstPrompt, request: latest\.promptText \?\? latest\.content \}\)/);
  assert.match(source, /connectorWait\(request \?\? prompt\)/);
});

test('The first message of a branch copies the session and never uses the live process of the main chat', () => {
  assert.match(source, /fork \? \['--fork-session'\]/);
  assert.match(source, /canLive && resumeId && !fork/);
});
