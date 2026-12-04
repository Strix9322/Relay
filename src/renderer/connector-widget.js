// Connector windows in a reply (MCP Apps): the connector's own page in an isolated frame, like in Claude. The page talks
// to Relay only with messages; this file answers them. Saved with the reply, it opens again with the same data.
(() => {
  const VERSION = '2026-01-26';
  // Claude Code gives results in the model API's shape; a window accepts only the MCP content types and rejects the rest.
  const mcpTypes = new Set(['text', 'image', 'audio', 'resource', 'resource_link']);
  const mcpContent = (block) => (block?.source?.type === 'base64' ? { type: block.type, data: block.source.data, mimeType: block.source.media_type } : block);
  const toolResult = (result = {}) => ({ ...result,
    content: (typeof result.content === 'string' ? [{ type: 'text', text: result.content }] : result.content ?? []).map(mcpContent).filter((block) => mcpTypes.has(block?.type)) });

  // What is saved with the reply: a very large result keeps only its structured part.
  function storedWidget(widget) {
    if (JSON.stringify(widget).length <= 200000) return widget;
    const structured = widget.result?.structuredContent;
    const small = structured !== undefined && JSON.stringify(structured).length <= 150000;
    return { ...widget, input: JSON.stringify(widget.input ?? {}).length > 20000 ? {} : widget.input, result: small ? { structuredContent: structured } : {} };
  }

  function createBridge({ widget, post, call, openLink, resize, say }) {
    return async function handle(message) {
      if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return;
      const { id, method, params = {} } = message;
      const wanted = id !== undefined && id !== null;
      const reply = (result) => { if (wanted) post({ jsonrpc: '2.0', id, result }); };
      const fail = (code, text) => { if (wanted) post({ jsonrpc: '2.0', id, error: { code, message: text } }); };
      try {
        if (method === 'ui/initialize') {
          reply({ protocolVersion: params.protocolVersion || VERSION, hostInfo: { name: 'Relay', version: '1.0.0' },
            hostCapabilities: { openLinks: {}, serverTools: {}, logging: {}, message: { text: {} } },
            hostContext: { theme: globalThis.document?.documentElement.hasAttribute('data-light') ? 'light' : 'dark', displayMode: 'inline', availableDisplayModes: ['inline'], platform: 'desktop', containerDimensions: { maxHeight: 900 } } });
        } else if (method === 'ui/notifications/initialized') {
          post({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: widget.input ?? {} } });
          post({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: toolResult(widget.result) });
        } else if (method === 'ui/notifications/size-changed') {
          if (Number.isFinite(params.height)) resize(Math.min(900, Math.max(80, Math.ceil(params.height))));
        } else if (method === 'tools/call') {
          reply(toolResult(await call(String(params.name ?? ''), params.arguments ?? {})));
        } else if (method === 'ui/open-link') {
          if (!/^https?:\/\//i.test(String(params.url ?? ''))) return fail(-32602, 'Only web links can be opened.');
          openLink(String(params.url));
          reply({});
        } else if (method === 'ui/message') {
          // Nothing is sent for the user: the text waits in the message box.
          const text = (Array.isArray(params.content) ? params.content : [params.content]).map((part) => part?.text ?? '').join('\n').trim();
          if (!text) return fail(-32602, 'The message is empty.');
          say(text.slice(0, 4000));
          reply({});
        } else if (method === 'ping') reply({});
        else if (method === 'ui/request-display-mode') reply({ mode: 'inline' });
        else fail(-32601, 'Not supported by Relay.');
      } catch (error) { fail(-32603, String(error?.message ?? error).slice(0, 300)); }
    };
  }

  if (typeof module !== 'undefined') module.exports = { createBridge, storedWidget };
  if (typeof window === 'undefined' || !window.document) return;

  // A frame that is moved loads again, so it is found by its window at the time of each message.
  window.addEventListener('message', (event) => {
    const frame = [...document.querySelectorAll('.connector-widget iframe')].find((node) => node.contentWindow === event.source);
    if (frame?.relayWidget && event.origin === frame.relayWidget.origin) void frame.relayWidget.handle(event.data);
  });

  function attach(row, widget) {
    const api = window.relayWidgetsApi;
    const body = row?.querySelector(':scope > .message-body');
    if (!api || !body || row.querySelector(`.connector-widget[data-id="${CSS.escape(String(widget.id))}"]`)) return;
    const box = document.createElement('section');
    box.className = 'connector-widget';
    box.dataset.id = widget.id;
    const head = document.createElement('div');
    head.className = 'connector-widget-head';
    const name = document.createElement('span');
    name.textContent = widget.server.replace(/^claude\.ai /, '');
    const tool = document.createElement('strong');
    const words = widget.tool.replace(/[_-]+/g, ' ');
    tool.textContent = words.charAt(0).toUpperCase() + words.slice(1);
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.title = 'Show or hide';
    fold.innerHTML = '<i class="ph ph-caret-down" aria-hidden="true"></i>';
    fold.addEventListener('click', () => box.toggleAttribute('data-folded'));
    head.append(name, tool, fold);
    const note = document.createElement('p');
    note.textContent = 'Loading the window…';
    box.append(head, note);
    // Windows follow the reply's text, in the order they came.
    const last = [...row.querySelectorAll(':scope > .connector-widget')].at(-1) ?? body;
    last.after(box);
    api.open({ server: widget.server, uri: widget.uri }).then((page) => {
      if (page.error) throw new Error(page.error);
      const frame = document.createElement('iframe');
      // Its own origin (relay-widget://…), so it cannot reach Relay's page, files or bridges.
      frame.sandbox = 'allow-scripts allow-same-origin';
      frame.allow = 'clipboard-write';
      frame.title = name.textContent;
      note.replaceWith(frame);
      const origin = new URL(page.url).origin;
      const source = () => frame.contentWindow;
      const handle = createBridge({
        widget,
        post: (message) => source()?.postMessage(message, origin),
        call: (toolName, args) => api.call({ server: widget.server, uri: widget.uri }, toolName, args),
        openLink: (url) => window.relayApp?.openExternal?.(url),
        resize: (height) => { frame.style.height = height + 'px'; },
        say: (text) => {
          const prompt = document.getElementById('prompt');
          if (!prompt) return;
          prompt.value = prompt.value ? prompt.value + '\n' + text : text;
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
          prompt.focus();
        },
      });
      frame.relayWidget = { origin, handle };
      frame.src = page.url;
    }).catch((error) => { note.textContent = 'The connector window is not available: ' + error.message; });
  }

  window.relayWidgets = { attach, stored: storedWidget };
})();
