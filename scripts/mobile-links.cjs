// Builds mobile/linkMarks.js: how links are named (src/renderer/link-names.js) and the language logos in front of file names, so
// links look the same on the phone. Run: node scripts/mobile-links.cjs   (the test checks the committed file is up to date)
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const names = read('src/renderer/link-names.js').replace(/^if \(typeof module.*\n/m, '').replace('const relayLinkNames', 'export const linkNames');
const languages = vm.runInNewContext('(' + /const languages = (\{[\s\S]*?\n\});/.exec(read('src/renderer/renderer.js'))[1] + ')');
const logoOf = {};
for (const [extension, [, logo]] of Object.entries(languages)) if (logo) logoOf[extension] = logo;
const logos = {};
for (const logo of [...new Set(Object.values(logoOf))].sort()) if (logo !== 'markdown') logos[logo] = read('logos/lang/' + logo + '.svg').trim();

const out = `// Made by scripts/mobile-links.cjs from src/renderer/link-names.js, renderer.js and logos/lang. Do not edit.
${names}
// File extension -> logo.
export const logoOf = ${JSON.stringify(logoOf)};
export const logos = ${JSON.stringify(logos, null, 1)};
`;
const target = path.join(root, 'mobile', 'linkMarks.js');
if (process.argv.includes('--check')) process.exit(fs.existsSync(target) && fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') === out ? 0 : 1);
fs.writeFileSync(target, out);
