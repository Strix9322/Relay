// Round trip check of the .docx converter:  node test-docx.cjs
const esbuild = require('esbuild');
const path = require('node:path');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

(async () => {
  const out = path.join(__dirname, '.tmp-docx.cjs');
  await esbuild.build({ entryPoints: [path.join(__dirname, 'src', 'docx.js')], outfile: out, bundle: true, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const { toDocx, fromDocx, defaultMeta } = require(out);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const text = (value, marks) => ({ type: 'text', text: value, ...(marks && { marks }) });
  const doc = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('Raport kwartalny')] },
    { type: 'paragraph', attrs: { textAlign: 'justify', lineHeight: '1.5', spaceAfter: 12 }, content: [
      text('Zwykły tekst, '), text('pogrubiony', [{ type: 'bold' }]), text(' i '), text('kursywa', [{ type: 'italic' }, { type: 'textStyle', attrs: { color: '#C00000', fontSize: '14pt', fontFamily: 'Georgia' } }]),
      text(' oraz '), text('link', [{ type: 'link', attrs: { href: 'https://example.com' } }]), text('.') ] },
    { type: 'heading', attrs: { level: 2 }, content: [text('Lista')] },
    { type: 'bulletList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [text('Pierwszy')] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('Zagnieżdżony')] }] }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [text('Drugi')] }] } ] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('Krok jeden')] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [text('Krok dwa')] }] }] },
    { type: 'table', content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2, rowspan: 1 }, content: [{ type: 'paragraph', content: [text('Nagłówek')] }] }] },
      { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, backgroundColor: '#FFF2CC' }, content: [{ type: 'paragraph', content: [text('A')] }] }, { type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', content: [text('B')] }] }] } ] },
    { type: 'paragraph', content: [{ type: 'image', attrs: { src: png, width: 40, height: 40, alt: 'Piksel' } }] },
    { type: 'pageBreak' },
    { type: 'paragraph', content: [text('Druga strona')] },
  ] };
  const meta = { ...defaultMeta(), pageSize: 'Letter', orientation: 'landscape', margins: { top: 2, bottom: 2, left: 3, right: 3 }, header: 'Poufne', footer: 'Relay', pageNumbers: true, title: 'Raport' };

  const buffer = Buffer.from(await toDocx(doc, meta));
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('word/document.xml').async('string');
  assert.match(xml, /w:pStyle w:val="Heading1"/);
  assert.match(xml, /w:pStyle w:val="Heading2"/);
  assert.match(xml, /<w:numPr>/);
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /w:gridSpan w:val="2"/);
  assert.match(xml, /<w:hyperlink/);
  assert.match(xml, /<w:drawing>/);
  assert.match(xml, /w:type="page"/);
  assert.match(xml, /w:jc w:val="both"/);
  assert.match(xml, /w:orient="landscape"/);
  assert.match(xml, /w:w="15840" w:h="12240"/);
  assert.ok(zip.file('word/styles.xml') && zip.file('word/numbering.xml') && zip.file('word/footer1.xml') && zip.file('word/header1.xml'));
  assert.match(await zip.file('word/footer1.xml').async('string'), /PAGE/);

  const back = await fromDocx(buffer);
  const kinds = back.doc.content.map((node) => node.type);
  assert.deepEqual(kinds.slice(0, 3), ['heading', 'paragraph', 'heading']);
  assert.equal(back.doc.content[0].attrs.level, 1);
  assert.equal(back.doc.content[1].attrs.textAlign, 'justify');
  assert.equal(back.doc.content[1].attrs.lineHeight, '1.5');
  const runs = back.doc.content[1].content;
  assert.ok(runs.some((run) => run.text === 'pogrubiony' && run.marks?.some((mark) => mark.type === 'bold')));
  assert.ok(runs.some((run) => run.text === 'kursywa' && run.marks?.some((mark) => mark.type === 'textStyle' && mark.attrs.color === '#C00000' && mark.attrs.fontSize === '14pt')));
  assert.ok(runs.some((run) => run.text === 'link' && run.marks?.some((mark) => mark.type === 'link' && mark.attrs.href === 'https://example.com')));
  const list = back.doc.content.find((node) => node.type === 'bulletList');
  assert.equal(list.content.length, 2);
  assert.equal(list.content[0].content[1].type, 'bulletList');
  assert.ok(back.doc.content.some((node) => node.type === 'orderedList'));
  const table = back.doc.content.find((node) => node.type === 'table');
  assert.equal(table.content[0].content[0].attrs.colspan, 2);
  assert.equal(table.content[1].content[0].attrs.backgroundColor, '#FFF2CC');
  assert.ok(JSON.stringify(back.doc).includes('data:image/png;base64'));
  assert.ok(back.doc.content.some((node) => node.type === 'pageBreak'));
  assert.equal(back.meta.pageSize, 'Letter');
  assert.equal(back.meta.orientation, 'landscape');
  assert.equal(back.meta.margins.left, 3);
  assert.equal(back.meta.header, 'Poufne');
  assert.equal(back.meta.footer.includes('Relay'), true);
  assert.equal(back.meta.pageNumbers, true);
  {
    const mark = (type, extra) => ({ type, attrs: { author: 'You', date: '2026-11-25T10:00:00.000Z', ...extra } });
    const one = { type: 'doc', content: [
      { type: 'paragraph', attrs: { paraMark: { type: 'insertion', author: 'You', date: '2026-11-25T10:00:00.000Z' } }, content: [{ type: 'text', text: 'Cel', marks: [{ type: 'bookmark', attrs: { name: 'Mój cel' } }] }, { type: 'text', text: ' nowy', marks: [mark('insertion')] }] },
      { type: 'paragraph', attrs: { paraMark: { type: 'deletion', author: 'AI', date: '2026-11-25T10:00:00.000Z' } }, content: [{ type: 'text', text: 'stary', marks: [mark('deletion')] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'do celu', marks: [{ type: 'link', attrs: { href: '#Mój cel' } }] }, { type: 'text', text: ' śledzony', marks: [{ type: 'link', attrs: { href: '#Mój cel' } }, mark('insertion')] }, { type: 'text', text: ' www', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }, mark('deletion')] }] }] };
    const file = Buffer.from(await toDocx(one, defaultMeta()));
    if (process.argv[2]) require('node:fs').writeFileSync(process.argv[2], file);
    const read = (await fromDocx(file)).doc.content;
    assert.equal(read[0].attrs.paraMark.type, 'insertion');
    assert.equal(read[1].attrs.paraMark.type, 'deletion'); assert.equal(read[1].attrs.paraMark.author, 'AI');
    const linked = read[2].content.map((part) => part.marks.map((entry) => entry.type).sort().join('+'));
    assert.deepEqual(linked.slice(1), ['insertion+link+textStyle', 'deletion+link+textStyle'], JSON.stringify(linked));
    const name = read[0].content[0].marks.find((entry) => entry.type === 'bookmark').attrs.name;
    assert.equal(read[2].content[0].marks.find((entry) => entry.type === 'link').attrs.href, '#' + name);
  }
  console.log('docx round trip: ok');
  require('node:fs').rmSync(out, { force: true });
})().catch((error) => { console.error(error); process.exit(1); });
