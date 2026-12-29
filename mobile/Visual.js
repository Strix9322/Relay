import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { visualsPage } from './visualsPage';
import { useTheme } from './ui';

// A chart, slide deck, quiz, diagram, table, free-form HTML or simulation the AI made with show_visual. It is drawn by the same code as
// on the desktop (visualsPage.js is built from src/renderer/visuals.js), inside a WebView that cannot leave the page it was given.
export function Visual({ spec }) {
  const t = useTheme();
  const ref = useRef(null);
  const [height, setHeight] = useState(spec?.kind === 'interactive' ? 520 : 140);
  const theme = useMemo(
    () => ({
      '--accent': t.accent,
      '--accent-ink': t.ink,
      '--text': t.text,
      '--text-muted': t.muted,
      '--line': t.line,
      '--line-strong': t.line,
      '--surface-1': t.surface || t.bg,
      '--surface-2': t.card,
      '--surface-3': t.bubble || t.card,
      '--surface-hover': t.bubble || t.card,
      '--glass-edge': t.line,
      '--glass-sheen-soft': '#ffffff10',
      '--success': t.success,
    }),
    [t],
  );
  const ready = useRef(false);
  const show = () => ref.current?.injectJavaScript(`window.__show(${JSON.stringify(spec)},${JSON.stringify(theme)});true;`);
  // A visual that changes while the reply is still being written is drawn again in the page that is already open.
  useEffect(() => {
    if (ready.current) show();
  }, [spec, theme]);
  if (!spec || typeof spec !== 'object') return null;
  return (
    <View style={{ width: '100%', height }}>
      <WebView
        ref={ref}
        source={{ html: visualsPage }}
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
          if (message.type === 'ready') {
            ready.current = true;
            show();
          }
          else if (message.type === 'height' && Number.isFinite(message.height)) setHeight(Math.max(60, Math.min(4000, Math.ceil(message.height))));
        }}
        // The page only ever shows what it was given: nothing in it may load a web page or another app. A tap on a picture from the
        // web opens its page in the phone's browser (a gallery holds no code of its own, so only a tap can ask for this).
        onShouldStartLoadWithRequest={(request) => {
          if (spec.kind === 'gallery' && /^https?:/i.test(request.url)) Linking.openURL(request.url).catch(() => {});
          return !/^(?:https?|file|intent|market|tel|mailto|sms):/i.test(request.url);
        }}
      />
    </View>
  );
}
