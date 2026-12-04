// Writes a sample .xlsx for manual and automated checks:  node make-sample.cjs <output.xlsx>
const ExcelJS = require('exceljs');
(async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Raport', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [{ header: 'Region', width: 18 }, { header: 'Q1', width: 12 }, { header: 'Q2', width: 12 }, { header: 'Suma', width: 14 }];
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  const rows = [['Północ', 1200, 1500], ['Południe', 900, 1100], ['Wschód', 1750, 1600], ['Zachód', 640, 980]];
  rows.forEach(([name, a, b], index) => {
    const row = sheet.addRow([name, a, b]);
    row.getCell(4).value = { formula: `B${index + 2}+C${index + 2}`, result: a + b };
    for (const n of [2, 3, 4]) row.getCell(n).numFmt = '#,##0';
  });
  const total = sheet.addRow(['Razem']);
  total.getCell(2).value = { formula: 'SUM(B2:B5)', result: 4490 };
  total.getCell(3).value = { formula: 'SUM(C2:C5)', result: 5180 };
  total.getCell(4).value = { formula: 'SUM(D2:D5)', result: 9670 };
  total.font = { bold: true };
  total.border = { top: { style: 'thin' } };
  await book.xlsx.writeFile(process.argv[2]);
  console.log('written', process.argv[2]);
})();
