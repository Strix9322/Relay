// Builds the office editors into ../vendor/office. Run with the bundled Node:  tools\node\node.exe build.cjs
// (the output is committed, so Relay itself needs none of this to run).
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');

const out = path.join(__dirname, '..', 'vendor', 'office');
fs.mkdirSync(out, { recursive: true });

const bundles = process.argv.slice(2).length ? process.argv.slice(2) : ['office'];
(async () => {
  for (const name of bundles) {
    const result = await esbuild.build({
      entryPoints: [path.join(__dirname, 'src', name + '.js')],
      outfile: path.join(out, name + '.js'),
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'chrome130',
      minify: true,
      sourcemap: false,
      legalComments: 'none',
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
      define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
      logLevel: 'info',
      metafile: true,
    });
    const size = Object.values(result.metafile.outputs).map((file) => file.bytes);
    console.log(name, 'built', size.map((bytes) => (bytes / 1048576).toFixed(1) + ' MB').join(' + '));
  }
})().catch((error) => { console.error(error.message); process.exit(1); });
