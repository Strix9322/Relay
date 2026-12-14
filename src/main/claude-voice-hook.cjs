// Claude Code runs this UserPromptSubmit hook before sending a prompt to its model.
const fs = require('node:fs');

try {
  const { prompt } = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (typeof prompt === 'string' && process.env.RELAY_VOICE_RESULT) {
    fs.writeFileSync(process.env.RELAY_VOICE_RESULT, JSON.stringify(prompt.slice(0, 32000)), { mode: 0o600 });
  }
} finally {
  process.stderr.write('Relay captured the dictation.');
  process.exitCode = 2;
}
