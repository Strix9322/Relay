// Builds vendor/design3d/three-studio.js (three.js and its extras for the 3D Design viewer).
const path = require('node:path');
require('esbuild').build({
  entryPoints: [path.join(__dirname, 'src/design3d-bundle.js')],
  outfile: path.join(__dirname, '../vendor/design3d/three-studio.js'),
  bundle: true, minify: true, format: 'iife', target: 'chrome130', legalComments: 'eof',
  alias: { 'xatlas-web': path.join(__dirname, 'src/no-xatlas.js') },
  define: { 'import.meta.url': '"file:///"' },
}).catch(() => process.exit(1));
