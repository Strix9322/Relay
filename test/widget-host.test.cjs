const test = require('node:test');
const assert = require('node:assert');
const { createWidgetHost, widgetCsp } = require('../src/main/widget-host.cjs');

const view = 'ui://eleven/view.html';
function fake({ html = '<p>view</p>', approve = async () => false } = {}) {
  const calls = [];
  const servers = [
    { name: 'claude.ai ElevenLabs', status: 'connected', tools: [
      { name: 'creative_generate_speech', annotations: {}, _meta: { ui: { resourceUri: view } } },
      { name: 'creative_get_flow_run_status', annotations: {} },
      { name: 'agents_delete', annotations: {} },
      { name: 'model_only', annotations: { readOnly: true }, _meta: { ui: { visibility: ['model'] } } },
    ] },
    { name: 'claude.ai Canva', status: 'connected', tools: [{ name: 'search-designs', annotations: { readOnly: true }, _meta: { 'ui/resourceUri': 'ui://canva/search' } }] },
  ];
  const start = async () => ({
    async request(request) {
      calls.push(request);
      if (request.subtype === 'mcp_status') return { mcpServers: servers };
      if (request.subtype === 'mcp_read_resource') return { contents: [{ uri: request.uri, mimeType: 'text/html;profile=mcp-app', text: html, _meta: { ui: { csp: { resourceDomains: ['https://files.example.com'] } } } }] };
      return { content: 'done', structuredContent: { ok: 1 } };
    },
    close() {},
  });
  const host = createWidgetHost({ start, approve });
  return { host, calls, called: () => calls.filter((c) => c.subtype === 'mcp_call') };
}
const widget = { server: 'claude.ai ElevenLabs', tool: 'creative_generate_speech', uri: view };

test('describes a tool that has a window, under either metadata key', async () => {
  const { host } = fake();
  assert.deepEqual(await host.describe('mcp__claude_ai_ElevenLabs__creative_generate_speech'), widget);
  assert.equal((await host.describe('mcp__claude_ai_Canva__search-designs')).uri, 'ui://canva/search');
  assert.equal(await host.describe('mcp__claude_ai_ElevenLabs__agents_delete'), null);
  assert.equal(await host.describe('Bash'), null);
  host.close();
});

test('reads only the window a tool of that server names', async () => {
  const { host } = fake();
  assert.equal((await host.read(widget)).html, '<p>view</p>');
  await assert.rejects(host.read({ ...widget, uri: 'https://example.com/x' }));
  await assert.rejects(host.read({ ...widget, uri: 'ui://other/view' }));
  host.close();
});

test('refuses a window over 2 MB', async () => {
  const { host } = fake({ html: 'x'.repeat(2 * 1024 * 1024 + 1) });
  await assert.rejects(host.read(widget), /large/);
  host.close();
});

test('a read call runs without a question', async () => {
  const { host, called } = fake({ approve: async () => { throw new Error('asked'); } });
  const result = await host.call(widget, 'creative_get_flow_run_status', { id: 1 });
  assert.deepEqual(result.content, [{ type: 'text', text: 'done' }]);
  assert.equal(called()[0].tool, 'mcp__claude_ai_ElevenLabs__creative_get_flow_run_status');
  host.close();
});

test('any other call asks first; no means nothing runs', async () => {
  const asked = [];
  const no = fake({ approve: async (question) => { asked.push(question.tool); return false; } });
  assert.equal((await no.host.call(widget, 'creative_generate_speech', {})).isError, true);
  assert.equal(no.called().length, 0);
  assert.deepEqual(asked, ['creative_generate_speech']);
  const yes = fake({ approve: async () => true });
  await yes.host.call(widget, 'agents_delete', {});
  assert.equal(yes.called().length, 1);
  no.host.close(); yes.host.close();
});

test('the phone asks the user itself: needsApproval tells which calls need a yes, and approved skips the computer\'s dialog', async () => {
  const { host, called } = fake({ approve: async () => { throw new Error('asked'); } });
  assert.equal(await host.needsApproval(widget, 'creative_get_flow_run_status'), false);
  assert.equal(await host.needsApproval(widget, 'agents_delete'), true);
  assert.equal(await host.needsApproval(widget, 'model_only'), false);
  assert.equal(await host.needsApproval({ ...widget, uri: 'ui://other/view' }, 'agents_delete'), false);
  assert.equal((await host.call(widget, 'agents_delete', {}, true)).isError, undefined);
  assert.equal(called().length, 1);
  host.close();
});

test('a tool of another server, or one hidden from windows, is refused', async () => {
  const { host, called } = fake({ approve: async () => true });
  for (const tool of ['search-designs', 'model_only', 'mcp__claude_ai_Canva__search-designs']) assert.equal((await host.call(widget, tool, {})).isError, true, tool);
  assert.equal(called().length, 0);
  host.close();
});

test('the window policy allows only the named https sites', () => {
  const csp = widgetCsp({ resourceDomains: ['https://files.example.com', "https://x.com; script-src *", 'http://plain.example.com'], connectDomains: ['https://api.example.com'] });
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /media-src data: blob: https:\/\/files\.example\.com;/);
  assert.match(csp, /connect-src https:\/\/api\.example\.com;/);
  assert.ok(!csp.includes('x.com;') && !csp.includes('plain.example'));
  assert.match(widgetCsp(), /connect-src 'none'/);
});
