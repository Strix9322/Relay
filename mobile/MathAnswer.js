import React,{useState,useMemo} from 'react';
import {WebView} from 'react-native-webview';
import {useTheme} from './ui';
export function MathAnswer({html}){
 const t=useTheme();
 const [height,set]=useState(40);
 const source=useMemo(()=>({html:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27; style-src \x27unsafe-inline\x27; font-src data:; script-src \x27nonce-relay\x27"><style>'+require('./math-style.json').css+
 'body{margin:0;color:'+t.text+';font:16px/1.55 system-ui;overflow-wrap:anywhere}main{display:flow-root}p:first-child{margin-top:0}p:last-child{margin-bottom:0}pre,.katex-display{overflow-x:auto;padding:5px 0}.katex{font-size:1.12em}pre{background:'+t.card+';padding:10px;border-radius:12px}ul,ol{padding-left:22px}</style><main>'+html+'</main><script nonce="relay">new ResizeObserver(()=>window.ReactNativeWebView.postMessage(String(document.querySelector("main").offsetHeight))).observe(document.querySelector("main"))</script>'}),[t,html]);
 return <WebView style={{backgroundColor:'transparent',height,flex:0}} containerStyle={{height,flex:0}} scrollEnabled={false} source={source} allowFileAccess={false} originWhitelist={['*']} onShouldStartLoadWithRequest={r=>r.url==='about:blank'} onMessage={e=>{const h=Number(e.nativeEvent.data);if(h>0&&h<100000)set(h+2);}}/>;
}
