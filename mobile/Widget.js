import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Label, Tap, row, useTheme } from './ui';

// A connector's own window (MCP Apps) in a reply, like on the desktop: the page comes from the computer, runs here in a frame that
// cannot reach anything but this bridge, and every tool it uses is run by the computer. useRelay hands the computer's answers on.
export const widgetBus = { session: null, send: () => false, listeners: new Set(), emit(message) { for (const listener of [...this.listeners]) listener(message); } };

const VERSION = '2026-01-26';
const MCP_TYPES = new Set(['text', 'image', 'audio', 'resource', 'resource_link']);
const mcpContent = (block) => (block?.source?.type === 'base64' ? { type: block.type, data: block.source.data, mimeType: block.source.media_type } : block);
const toolResult = (result = {}) => ({
  ...result,
  content: (typeof result.content === 'string' ? [{ type: 'text', text: result.content }] : result.content ?? []).map(mcpContent).filter((block) => MCP_TYPES.has(block?.type)),
});

let counter = 0;
const newId = () => Date.now().toString(36) + '-' + (counter++).toString(36) + '-' + Math.random().toString(36).slice(2, 8);

// The connector's page inside a sandboxed frame (no access to this page); its messages go to the app, the app's answers to it.
function pageFor(html, csp) {
  const policy = '<meta http-equiv="Content-Security-Policy" content="' + String(csp).replace(/"/g, '&quot;') + '">';
  const text = String(html);
  const doc = /<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (head) => head + policy) : policy + text;
  const code = JSON.stringify(doc).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;background:transparent}iframe{display:block;border:0;width:100%;height:100%;background:transparent}</style></head>
<body><iframe id="f" sandbox="allow-scripts allow-forms allow-popups" allow="clipboard-write"></iframe>
<script>
var frame = document.getElementById('f');
window.__toFrame = function (message) { if (frame.contentWindow) frame.contentWindow.postMessage(message, '*'); };
window.addEventListener('message', function (event) {
  if (event.source !== frame.contentWindow) return;
  window.ReactNativeWebView.postMessage(JSON.stringify(event.data));
});
frame.srcdoc = ${code};
</script></body></html>`;
}

export function Widget({ widget }) {
  const t = useTheme();
  const ref = useRef(null);
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [height, setHeight] = useState(320);
  const [folded, setFolded] = useState(false);
  const calls = useRef(new Map());
  const state = useRef({ widget, t });
  state.current = { widget, t };
  const name = String(widget.server || '').replace(/^claude\.ai /, '');
  const words = String(widget.tool || '').replace(/[_-]+/g, ' ');
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  const ready = useRef(false);

  useEffect(() => {
    let alive = true;
    const listener = (message) => {
      if (!alive) return;
      const { server, uri } = state.current.widget;
      if (message.widget && message.widget.server === server && message.widget.uri === uri) {
        if (message.widget.error) setError(message.widget.error);
        else if (message.widget.html) setPage({ html: message.widget.html, csp: message.widget.csp });
      } else if (message.widgetCall && calls.current.has(message.widgetCall.rid)) {
        calls.current.get(message.widgetCall.rid)(message.widgetCall.result);
      } else if (message.widgetAsk && calls.current.has(message.widgetAsk.rid)) {
        const ask = message.widgetAsk;
        Alert.alert(
          'Connector action',
          `Allow ${name} to run “${ask.tool}”?\n\nThe connector window asks for this. It may change your data or use credits.\n\n${ask.args}`,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => widgetBus.send({ op: 'allow', rid: ask.rid, allowed: false }) },
            { text: 'Allow', onPress: () => widgetBus.send({ op: 'allow', rid: ask.rid, allowed: true }) },
          ],
          { cancelable: false },
        );
      }
    };
    widgetBus.listeners.add(listener);
    const open = () => {
      if (!widgetBus.send({ op: 'open', server: widget.server, uri: widget.uri })) setError('Not connected to the computer.');
    };
    open();
    return () => {
      alive = false;
      widgetBus.listeners.delete(listener);
    };
  }, [widget.server, widget.uri, name]);

  const source = useMemo(() => (page ? { html: pageFor(page.html, page.csp) } : null), [page]);

  const post = (message) => ref.current?.injectJavaScript(`window.__toFrame(${JSON.stringify(message)});true;`);
  const handle = async (message) => {
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return;
    const { id, method, params = {} } = message;
    const wanted = id !== undefined && id !== null;
    const reply = (result) => wanted && post({ jsonrpc: '2.0', id, result });
    const fail = (code, text) => wanted && post({ jsonrpc: '2.0', id, error: { code, message: text } });
    try {
      if (method === 'ui/initialize') {
        reply({
          protocolVersion: params.protocolVersion || VERSION,
          hostInfo: { name: 'Relay', version: '1.0.0' },
          hostCapabilities: { openLinks: {}, serverTools: {}, logging: {} },
          hostContext: { theme: state.current.t.light ? 'light' : 'dark', displayMode: 'inline', availableDisplayModes: ['inline'], platform: 'mobile', containerDimensions: { maxHeight: 900 } },
        });
      } else if (method === 'ui/notifications/initialized') {
        ready.current = true;
        post({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: state.current.widget.input ?? {} } });
        post({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: toolResult(state.current.widget.result) });
      } else if (method === 'ui/notifications/size-changed') {
        if (Number.isFinite(params.height)) setHeight(Math.min(900, Math.max(80, Math.ceil(params.height))));
      } else if (method === 'tools/call') {
        const rid = newId();
        const result = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ isError: true, content: [{ type: 'text', text: 'The computer did not answer.' }] }), 180000);
          calls.current.set(rid, (value) => {
            clearTimeout(timer);
            resolve(value);
          });
          const { server, uri } = state.current.widget;
          if (!widgetBus.send({ op: 'call', server, uri, rid, name: String(params.name ?? ''), args: params.arguments ?? {} })) {
            clearTimeout(timer);
            resolve({ isError: true, content: [{ type: 'text', text: 'Not connected to the computer.' }] });
          }
        });
        calls.current.delete(rid);
        reply(toolResult(result));
      } else if (method === 'ui/open-link') {
        if (!/^https?:\/\//i.test(String(params.url ?? ''))) return fail(-32602, 'Only web links can be opened.');
        void Linking.openURL(String(params.url)).catch(() => {});
        reply({});
      } else if (method === 'ping') reply({});
      else if (method === 'ui/request-display-mode') reply({ mode: 'inline' });
      else fail(-32601, 'Not supported by Relay.');
    } catch (e) {
      fail(-32603, String(e?.message ?? e).slice(0, 300));
    }
  };

  return (
    <View style={{ borderRadius: 14, borderWidth: 0.6, borderColor: t.line, overflow: 'hidden', backgroundColor: t.card }}>
      <Tap onPress={() => setFolded((value) => !value)} style={[row, { gap: 8, paddingHorizontal: 12, paddingVertical: 9 }]}>
        <Label muted size={12.5}>
          {name}
        </Label>
        <Label strong size={13} style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </Label>
        <Label muted size={12}>
          {folded ? 'Show' : 'Hide'}
        </Label>
      </Tap>
      {!folded && (
        <View style={{ height: source ? height : 56, justifyContent: 'center' }}>
          {source ? (
            <WebView
              ref={ref}
              source={source}
              originWhitelist={['*']}
              style={{ backgroundColor: 'transparent' }}
              containerStyle={{ backgroundColor: 'transparent' }}
              scrollEnabled={false}
              nestedScrollEnabled
              javaScriptEnabled
              domStorageEnabled={false}
              allowFileAccess={false}
              allowUniversalAccessFromFileURLs={false}
              setSupportMultipleWindows={false}
              mixedContentMode="never"
              overScrollMode="never"
              onMessage={(event) => {
                let message;
                try {
                  message = JSON.parse(event.nativeEvent.data);
                } catch {
                  return;
                }
                void handle(message);
              }}
              // The window never navigates away; links go through ui/open-link.
              onShouldStartLoadWithRequest={(request) => !/^(?:https?|file|intent|market|tel|mailto|sms):/i.test(request.url)}
            />
          ) : (
            <Label muted size={13} style={{ paddingHorizontal: 12 }}>
              {error ? 'The connector window is not available: ' + error : 'Loading the window…'}
            </Label>
          )}
        </View>
      )}
    </View>
  );
}
