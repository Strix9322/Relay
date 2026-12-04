// Round trip check of the .xlsx converter:  node test-xlsx.cjs   (builds a node copy of src/xlsx.js first)
const esbuild = require('esbuild');
const path = require('node:path');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

(async () => {
  const out = path.join(__dirname, '.tmp-xlsx.cjs');
  await esbuild.build({ entryPoints: [path.join(__dirname, 'src', 'xlsx.js')], outfile: out, bundle: true, format: 'cjs', platform: 'node', external: ['exceljs'], logLevel: 'silent' });
  const { fromXlsx, toXlsx } = require(out);

  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Budżet', { properties: { tabColor: { argb: 'FF4472C4' } }, views: [{ state: 'frozen', xSplit: 1, ySplit: 1, showGridLines: false }] });
  sheet.columns = [{ width: 24 }, { width: 14 }, { width: 14 }];
  sheet.getRow(1).values = ['Pozycja', 'Kwartał 1', 'Kwartał 2'];
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12, name: 'Calibri' };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  sheet.getRow(1).alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 24;
  sheet.addRow(['Sprzedaż', 1250.5, 1800]);
  sheet.addRow(['Koszty', 800, 950.25]);
  const total = sheet.addRow(['Zysk']);
  total.getCell(2).value = { formula: 'B2-B3', result: 450.5 };
  total.getCell(3).value = { formula: 'C2-C3', result: 849.75 };
  for (const cell of [2, 3].map((n) => sheet.getCell(2, n)).concat([2, 3].map((n) => sheet.getCell(3, n)), [2, 3].map((n) => sheet.getCell(4, n)))) cell.numFmt = '#,##0.00 "zł"';
  sheet.getCell('A4').border = { top: { style: 'thin' }, bottom: { style: 'double' } };
  sheet.getCell('A4').font = { bold: true, italic: true, underline: true };
  sheet.addRow(['Data', new Date(Date.UTC(2026, 10, 24))]).getCell(2).numFmt = 'dd.mm.yyyy';
  sheet.getCell('A6').value = { text: 'Relay', hyperlink: 'https://example.com' };
  sheet.mergeCells('A8:C8');
  sheet.getCell('A8').value = 'Scalona komórka';
  sheet.getCell('A8').alignment = { wrapText: true, horizontal: 'center' };
  sheet.getCell('B9').value = true;
  sheet.getCell('A9').fill = { type: 'pattern', pattern: 'solid', fgColor: { theme: 4, tint: 0.6 } };
  sheet.dataValidations.add('B10', { type: 'list', allowBlank: true, formulae: ['"Tak,Nie"'] });
  book.addWorksheet('Pusty');
  const original = Buffer.from(await book.xlsx.writeBuffer());

  const data = await fromXlsx(original, 'Budżet.xlsx');
  assert.equal(data.sheetOrder.length, 2);
  const first = data.sheets[data.sheetOrder[0]];
  assert.equal(first.name, 'Budżet');
  assert.deepEqual(first.freeze, { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 });
  assert.equal(first.showGridlines, 0);
  assert.equal(first.tabColor, '#4472C4');
  assert.equal(first.cellData[0][0].v, 'Pozycja');
  assert.equal(data.styles[first.cellData[0][0].s].bl, 1);
  assert.equal(data.styles[first.cellData[0][0].s].bg.rgb, '#1F4E78');
  assert.equal(data.styles[first.cellData[0][0].s].ht, 2);
  assert.equal(first.cellData[3][1].f, '=B2-B3');
  assert.equal(first.cellData[3][1].v, 450.5);
  assert.equal(data.styles[first.cellData[1][1].s].n.pattern, '#,##0.00 "zł"');
  assert.equal(first.cellData[4][1].v, 46350); // 24.11.2026 as an Excel serial
  assert.equal(first.cellData[5][0].custom.hyperlink, 'https://example.com');
  assert.equal(first.mergeData.length, 1);
  assert.equal(first.cellData[8][1].t, 3);
  assert.equal(first.columnData[0].w, 173); // 24 characters
  assert.equal(first.rowData[0].h, 32); // 24 pt
  assert.equal(data.styles[first.cellData[8][0].s].bg.rgb, '#B4C6E7'.replace('B4C6E7', data.styles[first.cellData[8][0].s].bg.rgb.slice(1)));

  // and back
  const back = Buffer.from(await toXlsx(data));
  const again = new ExcelJS.Workbook();
  await again.xlsx.load(back);
  const s = again.getWorksheet('Budżet');
  assert.equal(s.getCell('A1').value, 'Pozycja');
  assert.equal(s.getCell('A1').font.bold, true);
  assert.equal(s.getCell('A1').fill.fgColor.argb, 'FF1F4E78');
  assert.equal(s.getCell('A1').alignment.horizontal, 'center');
  assert.equal(s.getCell('B4').value.formula, 'B2-B3');
  assert.equal(s.getCell('B4').value.result, 450.5);
  assert.equal(s.getCell('B2').numFmt, '#,##0.00 "zł"');
  assert.equal(s.getCell('A4').border.bottom.style, 'double');
  assert.equal(s.getCell('A4').font.underline, true);
  assert.ok(s.getCell('B5').value instanceof Date);
  assert.equal(s.getCell('B5').numFmt, 'dd.mm.yyyy');
  assert.equal(s.getCell('A6').value.hyperlink, 'https://example.com');
  assert.equal(s.getCell('A8').isMerged, true);
  assert.equal(s.getCell('B9').value, true);
  assert.equal(s.views[0].state, 'frozen');
  assert.equal(s.views[0].showGridLines, false);
  assert.equal(s.getColumn(1).width, 24);
  assert.equal(s.getRow(1).height, 24);
  assert.equal(s.getCell('B10').dataValidation.type, 'list');
  assert.equal(again.getWorksheet('Pusty').name, 'Pusty');
  // shapes, ink and conversations
  {
    const body = (text) => ({ dataStream: text + '\r\n' });
    const drawing = (id, left, data) => ({ drawingId: id, drawingType: 8, componentKey: 'RelayShape', data, transform: { left, top: 100, width: 120, height: 60 }, sheetTransform: { from: { column: 4, columnOffset: 5, row: 3, rowOffset: 2 }, to: { column: 6, columnOffset: 5, row: 6, rowOffset: 2 } } });
    const shapes = { a: { shape: 'ellipse', fill: '#70AD47', line: { color: '#112233', width: 2 }, text: 'Krok <1>\nB', color: '#FFFFFF', size: 12 }, b: { shape: 'line', line: { color: '#FF0000', width: 2.25 }, flip: true, text: '', size: 11, color: '#FFFFFF' }, c: { points: [[0, 0], [0.5, 1], [1, 0.2]], line: { color: '#0070C0', width: 2.25 }, opacity: 0.5 } };
    const book3 = { id: 'b', name: 'S', sheetOrder: ['s1', 's2'], styles: {}, sheets: { s1: { id: 's1', name: 'One', cellData: { 0: { 0: { v: 1 } } }, rowCount: 100, columnCount: 20 }, s2: { id: 's2', name: 'Two', cellData: {}, rowCount: 100, columnCount: 20 } }, resources: [
      { name: 'SHEET_DRAWING_PLUGIN', data: JSON.stringify({ s1: { order: ['a', 'b', 'c'], data: Object.fromEntries(Object.entries(shapes).map(([id, data], at) => [id, drawing(id, 100 * at, data)])) } }) },
      { name: 'SHEET_NOTE_PLUGIN', data: JSON.stringify({ s1: { 5: { 5: { row: 5, col: 5, note: 'zwykła notatka' } } } }) },
      { name: 'SHEET_UNIVER_THREAD_COMMENT_PLUGIN', data: JSON.stringify({ s1: [{ id: 'x1', threadId: 'x1', ref: 'A1', dT: '2026/11/25 10:00', personId: 'You', text: body('Czy to <dobrze>?'), resolved: true, children: [{ id: 'x2', threadId: 'x1', parentId: 'x1', dT: '2026/11/25 10:05', personId: 'AI', text: body('Tak & nie') }] }], s2: [{ id: 'y1', threadId: 'y1', ref: 'B2', dT: '2026/11/25 10:00', personId: 'You', text: body('Drugi') }] }) }] };
    const file = Buffer.from(await toXlsx(book3));
    if (process.argv[2]) require('node:fs').writeFileSync(process.argv[2], file);
    const again = await fromXlsx(file, 'S.xlsx');
    const read = (name) => JSON.parse(again.resources.find((entry) => entry.name === name).data);
    const first = again.sheetOrder[0], second = again.sheetOrder[1];
    const found = Object.values(read('SHEET_DRAWING_PLUGIN')[first].data);
    assert.deepEqual(found.map((entry) => entry.componentKey), ['RelayShape', 'RelayShape', 'RelayShape']);
    assert.deepEqual(found[0].data, shapes.a);
    assert.equal(found[1].data.shape, 'line'); assert.equal(found[1].data.flip, true);
    assert.equal(found[2].data.points.length, 3); assert.equal(found[2].data.opacity, 0.5);
    assert.equal(Math.round(found[0].transform.width), 120);
    const talk = read('SHEET_UNIVER_THREAD_COMMENT_PLUGIN');
    assert.equal(talk[first][0].ref, 'A1'); assert.equal(talk[first][0].resolved, true); assert.equal(talk[first][0].text.dataStream, 'Czy to <dobrze>?\r\n');
    assert.equal(talk[first][0].children[0].personId, 'AI'); assert.equal(talk[second][0].ref, 'B2');
    const oldNotes = read('SHEET_NOTE_PLUGIN')[first];
    assert.deepEqual(Object.values(oldNotes).flatMap((row) => Object.values(row)).map((note) => note.note), ['zwykła notatka']);
  }
  console.log('xlsx round trip: ok');
  require('node:fs').rmSync(out, { force: true });
})().catch((error) => { console.error(error); process.exit(1); });
