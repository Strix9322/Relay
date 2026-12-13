// Bundle KaTeX fonts locally so formulas also work without Internet access.
const fs=require('node:fs'),path=require('node:path');
const source=require.resolve('katex/dist/katex.min.css');
const css=fs.readFileSync(source,'utf8').replace(/src:url\((fonts\/[^)]+\.woff2)\)[^}]+/g,(_,name)=>
 'src:url(data:font/woff2;base64,'+fs.readFileSync(path.join(path.dirname(source),name)).toString('base64')+') format("woff2")');
fs.writeFileSync(path.join(__dirname,'math-style.json'),JSON.stringify({css}));
