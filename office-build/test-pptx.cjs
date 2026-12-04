// Round trip check of the .pptx converter:  node test-pptx.cjs
const esbuild = require('esbuild');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const out = path.join(__dirname, '.tmp-pptx.cjs');
  await esbuild.build({ entryPoints: [path.join(__dirname, 'src', 'pptx.js')], outfile: out, bundle: true, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const { toPptx, fromPptx } = require(out);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const run = (text, extra) => ({ text, ...extra });
  const deck = { size: { w: 13.333, h: 7.5 }, slides: [
    { id: 's1', background: '#FFFFFF', notes: 'Notatka do slajdu', elements: [
      { id: 'a', type: 'text', role: 'title', x: 1, y: 2, w: 11, h: 1.5, valign: 'middle', text: [{ align: 'center', runs: [run('Tytul prezentacji', { size: 44, bold: true, color: '#1F4E78' })] }] },
      { id: 'b', type: 'text', role: 'subtitle', x: 1, y: 3.8, w: 11, h: 1, text: [{ runs: [run('Podtytul', { size: 24 })] }] },
    ] },
    { id: 's2', background: '#F2F2F2', notes: '', elements: [
      { id: 'c', type: 'text', x: 0.7, y: 0.5, w: 12, h: 1, text: [{ runs: [run('Lista', { size: 32, bold: true })] }] },
      { id: 'd', type: 'text', x: 0.7, y: 1.8, w: 6, h: 3, text: [{ bullet: 'bullet', runs: [run('Punkt 1', { size: 20 })] }, { bullet: 'bullet', runs: [run('Punkt 2', { size: 20, italic: true })] }] },
      { id: 'e', type: 'shape', x: 8, y: 2, w: 3, h: 2, shape: 'ellipse', fill: '#ED7D31', line: { color: '#C55A11', width: 2 }, text: [{ align: 'center', runs: [run('Kolo', { size: 20, color: '#FFFFFF' })] }] },
      { id: 'f', type: 'image', x: 8, y: 5, w: 1, h: 1, src: png },
      { id: 'g', type: 'table', x: 0.7, y: 5, w: 6, h: 1.5, rows: [['A', 'B'], ['1', '2']], header: true, size: 14 },
    ] },
    { id: 's3', transition: 'fade', background: '#FFFFFF', notes: '', elements: [
      { id: 'h', type: 'chart', x: 1, y: 1, w: 8, h: 5, chart: { type: 'bar', title: 'Sprzedaz', labels: ['Q1', 'Q2', 'Q3'], series: [{ name: 'Rok', values: [4, 6, 9] }] } },
      { id: 'l', type: 'chart', x: 1, y: 1, w: 4, h: 3, chart: { type: 'line', title: 'L', labels: ['a', 'b'], series: [{ name: 'S', values: [1, -2] }] } },
    ] },
  ] };
  const animated = ['appear', 'fade', 'flyIn', 'wipe', 'zoom', 'pulse', 'grow', 'spin', 'disappear', 'fadeOut', 'flyOut', 'zoomOut'].map((effect, at) => ({ el: ['d', 'e', 'f', 'g'][at % 4], effect, start: ['with', 'click', 'after', 'with'][at % 4], dur: effect.includes('ppear') ? 0.5 : 1.5, delay: at % 3 ? 0.25 : 0 }));
  deck.slides[1].animations = animated;
  deck.slides[2].animations = [{ el: 'h', effect: 'fade', start: 'click', dur: 0.5, delay: 0 }];
  deck.slides[0].animations = [{ el: 'b', effect: 'zoom', start: 'click', dur: 1, delay: 0 }, { el: 'a', effect: 'fade', start: 'after', dur: 0.5, delay: 0 }];
  deck.slides[1].animations.push({ el: 'd', effect: 'fade', para: 0, start: 'click', dur: 0.5, delay: 0 }, { el: 'd', effect: 'fade', para: 1, start: 'click', dur: 0.5, delay: 0 });
  const buffer = await toPptx(deck);
  if (process.argv[2]) require('node:fs').writeFileSync(process.argv[2], Buffer.from(buffer));
  assert.ok(buffer.byteLength > 5000, 'pptx too small');
  const back = await fromPptx(buffer);
  assert.equal(back.slides.length, 3);
  assert.ok(Math.abs(back.size.w - 13.333) < 0.01);
  const texts = (slide) => slide.elements.filter((el) => el.text).map((el) => el.text.map((p) => p.runs.map((r) => r.text).join('')).join('|'));
  assert.ok(texts(back.slides[0]).includes('Tytul prezentacji'));
  assert.ok(texts(back.slides[0]).includes('Podtytul'));
  assert.equal(back.slides[0].notes.trim(), 'Notatka do slajdu');
  const title = back.slides[0].elements.find((el) => el.text?.[0]?.runs[0].text === 'Tytul prezentacji');
  assert.equal(title.text[0].runs[0].bold, true);
  assert.equal(title.text[0].runs[0].size, 44);
  assert.equal(title.text[0].align, 'center');
  assert.equal(back.slides[1].background.toUpperCase(), '#F2F2F2');
  const list = back.slides[1].elements.find((el) => el.text?.[0]?.bullet);
  assert.ok(list && list.text.length === 2);
  const shape = back.slides[1].elements.find((el) => el.type === 'shape');
  assert.equal(shape.shape, 'ellipse');
  assert.equal(shape.fill.toUpperCase(), '#ED7D31');
  assert.ok(back.slides[1].elements.some((el) => el.type === 'image' && el.src.startsWith('data:image/png')));
  const table = back.slides[1].elements.find((el) => el.type === 'table');
  assert.deepEqual(table.rows, [['A', 'B'], ['1', '2']]);
  assert.equal(title.role, 'title');
  assert.equal(back.slides[2].transition, 'fade');
  const chart = back.slides[2].elements.find((el) => el.type === 'chart');
  assert.deepEqual(chart.chart.series[0].values, [4, 6, 9]);
  assert.deepEqual(chart.chart.labels, ['Q1', 'Q2', 'Q3']);
  assert.deepEqual(back.slides[0].animations.map((entry) => [back.slides[0].elements.find((item) => item.id === entry.el).role, entry.effect]), [['body', 'zoom'], ['title', 'fade']]);
  const read = back.slides[1].animations;
  assert.deepEqual(read.map(({ el, ...rest }) => rest), animated.map(({ el, ...rest }) => rest));
  assert.equal(new Set(read.map((entry) => entry.el)).size, 4);
  assert.ok(read.every((entry) => back.slides[1].elements.some((item) => item.id === entry.el)));
  assert.equal(back.slides[2].elements.find((item) => item.id === back.slides[2].animations[0].el).type, 'chart');
  console.log('pptx round trip ok,', buffer.byteLength, 'bytes');
})().catch((error) => { console.error(error); process.exit(1); });
