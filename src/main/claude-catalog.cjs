'use strict';

// Only the model list is needed, so skip user-level hooks, plugins and MCP servers: loading
// them on every Relay start ran the user's own startup hooks and MCP processes.
const catalogArgs = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--strict-mcp-config', '--setting-sources', 'project,local', '--disable-slash-commands'];

// Claude Code answers an initialize control request with its model catalog (as the Agent SDK uses).
// `start(args)` spawns Claude Code with piped stdin and stdout.
function claudeCatalog(start, { timeout = 20000, grace = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = start(catalogArgs);
    let buffer = '';
    let answered = false;
    // Never kill it right away: Claude Code may still be renewing its sign-in. The old refresh token
    // is spent the moment a new one is issued, so a kill before it is saved signs the user out.
    // Closing stdin lets it finish and exit by itself; the kill is only for a process that hangs.
    const release = () => {
      child.stdin.end();
      const stuck = setTimeout(() => child.kill(), grace);
      stuck.unref?.();
      child.once('exit', () => clearTimeout(stuck));
    };
    const timer = setTimeout(() => { release(); reject(new Error('Claude Code did not answer in time.')); }, timeout);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => {
      if (answered) return;
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (!line.includes('control_response')) continue;
        answered = true;
        clearTimeout(timer);
        release();
        try {
          const message = JSON.parse(line);
          resolve(message.response?.response ?? message.response ?? {});
        } catch (error) { reject(error); }
        return;
      }
    });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'relay-init', request: { subtype: 'initialize' } }) + '\n');
  });
}

module.exports = { claudeCatalog };
