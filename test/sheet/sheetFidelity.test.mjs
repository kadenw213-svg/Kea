// Spreadsheets keep their look (reported by the owner, 2026-12-22: "sheets lose like all formatting… when I save it it
// screws formatting that existed"). Reproduced with workbooks written the way Google Sheets and Excel write them
// (fixtures.mjs), then fixed in three places, each tested here:
//   1. reading (io.ts readStyle): cells that only hold a fill or a border, theme and palette colours, fonts, Excel's
//      own currency formats, whole rows' and columns' styles;
//   2. saving (xlsxPatch.ts): the original file is patched, so everything that wasn't edited stays as it was, also what
//      Kea doesn't read at all;
//   3. dark themes (model.ts hasOwnColours, SheetEditor `paper`): a workbook with colours of its own shows them as the
//      file has them.
//   node --test test/sheet/sheetFidelity.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { googleWorkbook, excelWorkbook } from './fixtures.mjs';
import { themeColors, colorHex, applyTint, codeFromFmt, fmtFromCode, defaultFont } from '../../src/editors/sheet/xlsxStyle.ts';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const JSZip = require('jszip');
const ExcelJS = require('exceljs');
let IO, PATCH, MODEL;
before(async () => {
  const load = async (file) => {
    const out = path.join(os.tmpdir(), `kea-sheet-fidelity-${process.pid}-${path.basename(file, '.ts')}.cjs`);
    await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/editors/sheet', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
    const m = require(out);
    fs.rmSync(out, { force: true });
    return m;
  };
  IO = await load('io.ts');
  PATCH = await load('xlsxPatch.ts');
  MODEL = await load('model.ts');
});

// ---------- helpers ----------
/** Every part of an .xlsx: path → text. */
async function partsOf(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const out = {};
  for (const name of Object.keys(zip.files).sort()) if (!zip.files[name].dir) out[name] = await zip.files[name].async('string');
  return out;
}
/** A sheet's XML as { before, rows: { n: { open, cells: { A1: xml } } }, after }. */
function sheetOf(xml) {
  const at = xml.indexOf('<sheetData>');
  const end = xml.indexOf('</sheetData>');
  const rows = {};
  const order = [];
  for (const m of xml.slice(at, end).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells = {};
    for (const c of (m[2] || '').matchAll(/<c\b[^>]*?\sr="([A-Z]+\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) cells[c[1]] = c[0];
    rows[/\sr="(\d+)"/.exec(m[1])[1]] = { open: m[1], cells };
    order.push(/\sr="(\d+)"/.exec(m[1])[1]);
  }
  return { before: xml.slice(0, at), rows, order, after: xml.slice(end) };
}
const allCells = (sheet) => Object.assign({}, ...Object.values(sheet.rows).map((r) => r.cells));
/** The parts whose text differs between two files (or that only one has). */
function changedParts(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
}
/** The cells whose XML differs between two versions of a sheet. */
function changedCells(a, b) {
  const x = allCells(sheetOf(a));
  const y = allCells(sheetOf(b));
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]).sort();
}
const SHEET1 = 'xl/worksheets/sheet1.xml';
const open = async (make) => {
  const bytes = await make();
  return { bytes, wb: await IO.readWorkbook('book.xlsx', bytes) };
};
/** What the editor does when a value is typed into a cell: the value changes, the cell's look stays. */
const type = (sheet, k, v) => (sheet.cells[k] = { ...(sheet.cells[k] || {}), v });
const xfsOf = (styles) => /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)[1].match(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g);

// ---------- 1. Reading ----------
test('Google Sheets: cells that hold only a fill or a border keep it', async () => {
  const { wb } = await open(googleWorkbook);
  const s = wb.sheets[0];
  // F3:F8, the empty "Checked by" boxes: pale yellow, a thin grey line all round.
  for (let r = 2; r <= 7; r++) {
    const box = s.cells[`${r},5`]?.s;
    assert.equal(box?.bg, '#fff2cc', `F${r + 1} fill`);
    assert.deepEqual([box.bt, box.bb, box.bl, box.br], Array(4).fill({ style: 'thin', color: '#999999' }), `F${r + 1} lines`);
  }
  // E4 and E6: the grey band runs through the empty Note cells.
  assert.equal(s.cells['3,4']?.s?.bg, '#f3f3f3');
  assert.equal(s.cells['5,4']?.s?.bg, '#f3f3f3');
  // C9:F9: the double line above the totals runs the whole width.
  for (let c = 2; c <= 5; c++) assert.deepEqual(s.cells[`8,${c}`]?.s?.bt, { style: 'double', color: '#000000' });
  // The sheet with gridlines off still shows its two boxes.
  assert.equal(wb.sheets[1].gridlines, false);
  assert.equal(wb.sheets[1].cells['1,1']?.s?.bl?.style, 'thin');
});

test('Google Sheets: fonts, sizes and column widths come through', async () => {
  const { wb } = await open(googleWorkbook);
  const s = wb.sheets[0];
  assert.deepEqual(wb.source.font, { name: 'Arial', size: 10 });
  assert.equal(s.cells['10,0'].s.font, 'Georgia');
  assert.equal(s.cells['10,0'].s.size, 12);
  // (Arial, the file's own font, isn't repeated on every cell.)
  assert.equal(s.cells['2,0'].s, undefined);
  assert.equal(s.cells['0,0'].s.size, 14);
  // Google's default column is 12.63 wide and 100 pixels: 20.38 is 161 pixels beside it, 24 is 190.
  assert.deepEqual(s.colW, { 0: 161, 4: 190 });
  assert.deepEqual(s.freeze, { rows: 2, cols: 0 });
  assert.deepEqual(s.merges, [{ r1: 0, c1: 0, r2: 0, c2: 5 }]);
});

test('Excel: theme colours with tints, palette colours and the built-in currency formats are read', async () => {
  const { wb } = await open(excelWorkbook);
  const s = wb.sheets[0];
  // The header: white (theme 0) bold on accent 1 (theme 4).
  assert.deepEqual(s.cells['0,0'].s, { b: true, color: '#ffffff', bg: '#4472c4', align: 'center' });
  // The band: accent 1, 80% lighter (Excel shows #D9E2F3; one step of rounding either way is fine).
  const band = s.cells['2,0'].s.bg;
  assert.match(band, /^#d[9a]e[23]f3$/);
  // Dark green text on pale green.
  assert.match(s.cells['2,4'].s.color, /^#38[5-6][67]2[3-4]$/);
  assert.match(s.cells['2,4'].s.bg, /^#e[12][ef]\wd[9a]$/);
  // The accounting format ($ button), which the file names only by number.
  assert.equal(s.cells['1,2'].s.fmt, 'currency');
  assert.equal(s.cells['1,2'].s.dp, 2);
  // Boxes drawn in the "automatic" colour, on cells that hold nothing.
  assert.equal(s.cells['1,4'].s.bt.style, 'thin');
  // A thick line in accent 2.
  assert.deepEqual(s.cells['6,0'].s.bb, { style: 'thick', color: '#ed7d31' });
});

test('Excel: a whole column and a whole row with a style show it on cells the file never wrote', async () => {
  const { wb } = await open(excelWorkbook);
  const s = wb.sheets[0];
  assert.match(s.colS[5].bg, /^#c[45]e0b[34]$/);
  assert.deepEqual(s.rowS[6], { b: true, bb: { style: 'thick', color: '#ed7d31' } });
  assert.equal(s.cells['3,5'], undefined, 'F4 is not a cell of the file');
  assert.equal(MODEL.styleAt(s, 3, 5), s.colS[5]);
  assert.equal(MODEL.styleAt(s, 6, 3), s.rowS[6]);
  // A cell's own style wins over its column's.
  assert.equal(MODEL.styleAt(s, 0, 5).bg, '#4472c4');
});

test('colours: theme, tint, palette and plain RGB', () => {
  const theme = themeColors('<a:theme><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:lt1><a:srgbClr val="FEFEFE"/></a:lt1><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>');
  assert.equal(theme[0], 'fefefe');
  assert.equal(theme[1], '111111');
  assert.equal(theme[4], '4472c4');
  assert.equal(theme[5], 'ed7d31', 'a colour the theme leaves out is Office’s');
  assert.equal(colorHex({ argb: 'FF1155CC' }, theme), '#1155cc');
  assert.equal(colorHex({ theme: 4 }, theme), '#4472c4');
  assert.equal(colorHex({ indexed: 10 }, theme), '#ff0000');
  assert.equal(colorHex({ indexed: 64 }, theme), '#000000');
  assert.equal(colorHex(undefined, theme), undefined);
  assert.equal(applyTint('000000', 0.5), '808080');
  assert.equal(applyTint('ffffff', -0.5), '808080');
  assert.equal(applyTint('4472c4', 0), '4472c4');
});

test('number formats: the file’s own code is written back while it still says what the cell shows', () => {
  const accounting = '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)';
  const s = fmtFromCode(accounting);
  assert.equal(codeFromFmt(s), accounting);
  // Decimals changed in Kea: the old code no longer fits, so a plain one is written.
  assert.equal(codeFromFmt({ ...s, dp: 0 }), '"$"#,##0');
  assert.equal(codeFromFmt(fmtFromCode('[$€-407]#,##0.00')), '[$€-407]#,##0.00');
  assert.equal(codeFromFmt({ fmt: 'percent', dp: 1 }), '0.0%');
  assert.deepEqual(defaultFont('<styleSheet><fonts count="2"><font><sz val="10.0"/><name val="Arial"/></font><font><sz val="14"/><name val="X"/></font></fonts></styleSheet>'), { name: 'Arial', size: 10 });
});

// ---------- 2. Saving ----------
for (const [app, make] of [['Google Sheets', googleWorkbook], ['Excel', excelWorkbook]]) {
  test(`${app}: one number changed and saved: nothing else in the file changes`, async () => {
    const { bytes, wb } = await open(make);
    const s = wb.sheets[0];
    assert.ok(IO.savesInPlace(wb));
    // B4 in the Google budget (the total in B9 adds it up); C2 in the Excel sheet (C10, the first cell of a shared formula, doubles it).
    const k = app === 'Excel' ? '1,2' : '3,1';
    const ref = app === 'Excel' ? 'C2' : 'B4';
    type(s, k, 700);
    const saved = await IO.writeXlsx(wb);
    const a = await partsOf(bytes);
    const b = await partsOf(saved);
    // Every part but the one sheet is the same text: styles, the workbook, shared strings, the theme, the other sheet,
    // and the parts Kea never reads.
    assert.deepEqual(changedParts(a, b), [SHEET1]);
    const x = sheetOf(a[SHEET1]);
    const y = sheetOf(b[SHEET1]);
    // In that sheet: everything around the cells (views, columns, merges, conditional formats, rules, page setup)…
    assert.equal(y.before, x.before);
    assert.equal(y.after, x.after);
    // …and every cell but the one typed in and the formula that adds it up.
    const formula = app === 'Excel' ? 'C10' : 'B9';
    assert.deepEqual(changedCells(a[SHEET1], b[SHEET1]), [ref, formula].sort());
    // The changed cell kept its style number; the formula kept its style and its text, with the new result.
    const styleOf = (xml) => /\ss="(\d+)"/.exec(xml)?.[1];
    assert.equal(styleOf(allCells(y)[ref]), styleOf(allCells(x)[ref]));
    assert.match(allCells(y)[ref], /<v>700<\/v>/);
    assert.equal(styleOf(allCells(y)[formula]), styleOf(allCells(x)[formula]));
    assert.match(allCells(y)[formula], app === 'Excel' ? /<f[^>]*>C2\*2<\/f><v>1400<\/v>/ : /<f>SUM\(B3:B8\)<\/f><v>3450\.87<\/v>/);
    // Rows that weren't touched are the same text, attributes and all.
    for (const n of Object.keys(x.rows)) if (![ref, formula].some((c) => c.replace(/\D/g, '') === n)) assert.deepEqual(y.rows[n], x.rows[n], `row ${n}`);
    // And it reads back as the same workbook with the one change.
    const again = await IO.readWorkbook('book.xlsx', saved);
    assert.equal(again.sheets[0].cells[k].v, 700);
    assert.deepEqual(again.sheets[0].cells[k].s, s.cells[k].s);
    assert.deepEqual(Object.keys(again.sheets[0].cells).sort(), Object.keys((await open(make)).wb.sheets[0].cells).sort());
  });
}

test('saved with nothing changed: the very same file', async () => {
  const { bytes, wb } = await open(googleWorkbook);
  assert.equal(await IO.writeXlsx(wb), bytes);
});

test('Excel: what Kea doesn’t read is still in the file after a save', async () => {
  const { bytes, wb } = await open(excelWorkbook);
  type(wb.sheets[0], '1,0', 'Avery Q.');
  const a = await partsOf(bytes);
  const b = await partsOf(await IO.writeXlsx(wb));
  assert.deepEqual(changedParts(a, b), [SHEET1]);
  assert.match(b['xl/workbook.xml'], /<definedName name="PayRange">Staff!\$C\$2:\$C\$5<\/definedName>/);
  assert.match(b[SHEET1], /<dataValidation type="whole"[^>]*sqref="C2:C5">/);
  assert.match(b[SHEET1], /<pageSetup orientation="landscape" fitToHeight="0"\/>/);
  assert.match(b[SHEET1], /<oddFooter>&amp;CPage &amp;P<\/oddFooter>/);
  assert.equal(b['customXml/item1.xml'], a['customXml/item1.xml']);
  assert.equal(b['xl/printerSettings/printerSettings1.bin'], a['xl/printerSettings/printerSettings1.bin']);
  // The cell in two fonts, and the one turned 45 degrees, are as they were; the text typed in sits in the cell itself.
  assert.match(b['xl/sharedStrings.xml'], /<r><rPr><b\/>[\s\S]*?<t>Two <\/t><\/r>/);
  assert.equal(allCells(sheetOf(b[SHEET1])).B9, allCells(sheetOf(a[SHEET1])).B9);
  assert.equal(allCells(sheetOf(b[SHEET1])).A9, allCells(sheetOf(a[SHEET1])).A9);
  assert.match(allCells(sheetOf(b[SHEET1])).A2, /^<c r="A2" t="inlineStr"><is><t xml:space="preserve">Avery Q\.<\/t><\/is><\/c>$/);
  // Excel and the other readers can open it.
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(await IO.writeXlsx(wb)));
  assert.equal(x.worksheets[0].getCell('A2').value, 'Avery Q.');
  assert.equal(require('xlsx').read(Buffer.from(await IO.writeXlsx(wb))).Sheets.Staff.A2.v, 'Avery Q.');
});

test('a cell made bold: one style is added on the end, made from the cell’s old one; no other style moves', async () => {
  const { bytes, wb } = await open(excelWorkbook);
  const s = wb.sheets[0];
  // A9 is turned 45 degrees, indented and unlocked on a pale band: Kea shows the band only.
  assert.deepEqual(s.cells['8,0'].s && Object.keys(s.cells['8,0'].s), ['bg', 'align']);
  s.cells['8,0'] = { ...s.cells['8,0'], s: { ...s.cells['8,0'].s, b: true } };
  const a = await partsOf(bytes);
  const b = await partsOf(await IO.writeXlsx(wb));
  assert.deepEqual(changedParts(a, b), ['xl/styles.xml', SHEET1]);
  const before = xfsOf(a['xl/styles.xml']);
  const after = xfsOf(b['xl/styles.xml']);
  assert.deepEqual(after.slice(0, before.length), before, 'the styles the file had keep their numbers and text');
  assert.equal(after.length, before.length + 1);
  // The new one: the old style with a new font, so the turn, the indent, the fill and the unlocked flag are all kept.
  const made = after[after.length - 1];
  assert.match(made, /fillId="3"/);
  assert.match(made, /<alignment horizontal="left" textRotation="45" indent="2" shrinkToFit="1"\/><protection locked="0"\/>/);
  const fonts = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(b['xl/styles.xml'])[1].match(/<font>[\s\S]*?<\/font>/g);
  // (The old font with bold switched on is one the file already has, so it is used: still the theme's text colour and
  // font, not a flattened copy, and no font is added.)
  assert.match(b['xl/styles.xml'], /<fonts count="4">/);
  assert.equal(fonts[Number(/fontId="(\d+)"/.exec(made)[1])], '<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>');
  // The cell itself is as it was (its text still in the shared strings), with the new style's number.
  assert.equal(allCells(sheetOf(b[SHEET1])).A9, allCells(sheetOf(a[SHEET1])).A9.replace(' s="11"', ` s="${after.length - 1}"`));
  assert.deepEqual(changedCells(a[SHEET1], b[SHEET1]), ['A9']);
  // A second cell given the same change uses the same new style: nothing more is added.
  s.cells['2,0'] = { ...s.cells['2,0'], s: { ...s.cells['2,0'].s, b: true, color: '#cc0000', bt: { style: 'thin', color: '#000000' }, fmt: 'percent', dp: 1, align: 'right' } };
  const c = await partsOf(await IO.writeXlsx(wb));
  const again = await IO.readWorkbook('book.xlsx', await IO.writeXlsx(wb));
  assert.deepEqual(again.sheets[0].cells['2,0'].s, { b: true, color: '#cc0000', bg: s.cells['2,0'].s.bg, align: 'right', fmt: 'percent', dp: 1, numFmt: '0.0%', bt: { style: 'thin', color: '#000000' } });
  assert.deepEqual(again.sheets[0].cells['8,0'].s, { b: true, bg: s.cells['8,0'].s.bg, align: 'left' });
  assert.equal(xfsOf(c['xl/styles.xml']).length, before.length + 2);
});

test('new cells: text typed into an empty cell, into a styled column, and a new row', async () => {
  const { bytes, wb } = await open(excelWorkbook);
  const s = wb.sheets[0];
  type(s, '3,5', 'ok'); // F4: column F has a style, the file has no cell there
  type(s, '6,2', 12.5); // C7: row 7 has a style
  type(s, '14,1', true); // B15: a row the file doesn't have
  s.cells['15,0'] = { f: 'C2+C3' }; // A16: a formula
  delete s.cells['4,0']; // A5 cleared, look and all
  const a = await partsOf(bytes);
  const saved = await IO.writeXlsx(wb);
  const b = await partsOf(saved);
  const y = sheetOf(b[SHEET1]);
  assert.equal(allCells(y).F4, '<c r="F4" s="8" t="inlineStr"><is><t xml:space="preserve">ok</t></is></c>');
  assert.equal(allCells(y).C7, '<c r="C7" s="10"><v>12.5</v></c>');
  assert.equal(allCells(y).B15, '<c r="B15" t="b"><v>1</v></c>');
  assert.equal(allCells(y).A16, '<c r="A16"><f>C2+C3</f><v>78.5</v></c>');
  assert.equal(allCells(y).A5, undefined);
  assert.deepEqual(y.order, ['1', '2', '3', '4', '5', '7', '9', '10', '15', '16'], 'rows stay in order');
  assert.deepEqual(changedCells(a[SHEET1], b[SHEET1]), ['A16', 'A5', 'B15', 'C7', 'F4']);
  assert.deepEqual(changedParts(a, b), [SHEET1]);
  const again = await IO.readWorkbook('book.xlsx', saved);
  assert.equal(again.sheets[0].cells['3,5'].v, 'ok');
  assert.equal(again.sheets[0].cells['14,1'].v, true);
  assert.equal(again.sheets[0].cells['15,0'].f, 'C2+C3');
});

test('a shared formula’s first cell changed: the cells that pointed at it get their own formula', async () => {
  const { bytes, wb } = await open(excelWorkbook);
  const s = wb.sheets[0];
  assert.equal(s.cells['9,3'].f, 'D2*2', 'the reader gives each cell its formula');
  s.cells['9,2'] = { ...s.cells['9,2'], f: 'C2*3' };
  const b = await partsOf(await IO.writeXlsx(wb));
  const y = allCells(sheetOf(b[SHEET1]));
  assert.equal(y.C10, '<c r="C10" s="6"><f>C2*3</f><v>115.5</v></c>');
  assert.equal(y.D10, '<c r="D10"><f>D2*2</f><v>1.84</v></c>');
  assert.match(y.E10, /^<c r="E10"><f>E2\*2<\/f>/);
  assert.doesNotMatch(b[SHEET1], /t="shared"/);
  assert.ok(bytes);
});

test('widths, heights, merges, frozen panes and gridlines are patched where they changed, and only there', async () => {
  const { bytes, wb } = await open(googleWorkbook);
  const s = wb.sheets[0];
  const a = await partsOf(bytes);
  s.colW = { ...s.colW, 1: 150 };
  let b = await partsOf(await IO.writeXlsx(wb));
  assert.deepEqual(changedParts(a, b), [SHEET1]);
  // Column B is new in the list, in Google's units (150 px of 100 = 18.945); A and E are as they were.
  assert.match(b[SHEET1], /<cols><col customWidth="1" min="1" max="1" width="20.38"\/><col min="2" max="2" width="18.945" customWidth="1"\/><col customWidth="1" min="5" max="5" width="24.0"\/><\/cols>/);
  assert.equal(b[SHEET1].replace(/<cols>.*?<\/cols>/, ''), a[SHEET1].replace(/<cols>.*?<\/cols>/, ''));

  s.colW = { 0: 161, 4: 190 };
  s.rowH = { ...s.rowH, 4: 40 };
  s.merges = [...s.merges, { r1: 10, c1: 3, r2: 10, c2: 4 }];
  s.freeze = { rows: 2, cols: 1 };
  wb.sheets[1].gridlines = true;
  b = await partsOf(await IO.writeXlsx(wb));
  assert.deepEqual(changedParts(a, b), [SHEET1, 'xl/worksheets/sheet2.xml']);
  assert.match(b[SHEET1], /<row r="5" ht="30" customHeight="1">/);
  assert.match(b[SHEET1], /<mergeCells count="2"><mergeCell ref="A1:F1"\/><mergeCell ref="D11:E11"\/><\/mergeCells><conditionalFormatting/);
  assert.match(b[SHEET1], /<sheetView workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"\/><\/sheetView>/);
  assert.deepEqual(changedCells(a[SHEET1], b[SHEET1]), []);
  assert.match(b['xl/worksheets/sheet2.xml'], /<sheetView workbookViewId="0"\/>/);
  const again = await IO.readWorkbook('book.xlsx', await IO.writeXlsx(wb));
  assert.deepEqual(again.sheets[0].freeze, { rows: 2, cols: 1 });
  assert.equal(again.sheets[0].rowH[4], 40);
  assert.equal(again.sheets[1].gridlines, undefined);
  assert.equal(again.sheets[0].merges.length, 2);
});

test('what can’t be patched is written whole, and still keeps the look Kea shows', async () => {
  const { wb } = await open(googleWorkbook);
  assert.ok(PATCH.patchable(wb));
  // A sheet added, a rule changed, rows shifted: each means the file is written from the model.
  assert.equal(PATCH.patchable({ ...wb, sheets: [...wb.sheets, { ...wb.sheets[1], id: 'new' }] }), false);
  assert.equal(PATCH.patchable({ ...wb, sheets: [{ ...wb.sheets[0], condRules: [] }, wb.sheets[1]] }), false);
  assert.equal(PATCH.patchable({ ...wb, sheets: [{ ...wb.sheets[0], name: 'Renamed' }, wb.sheets[1]] }), false);
  const shifted = { ...wb, sheets: [{ ...wb.sheets[0], shifted: true }, wb.sheets[1]] };
  assert.equal(IO.savesInPlace(shifted), false);
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(await IO.writeXlsx(shifted)));
  const ws = x.worksheets[0];
  // The file's own font, not Calibri 11, on cells with and without a look of their own.
  assert.equal(ws.getCell('A2').font.name, 'Arial');
  assert.equal(ws.getCell('A2').font.size, 10);
  assert.equal(ws.getCell('A3').font.name, 'Arial');
  assert.equal(ws.getCell('A11').font.name, 'Georgia');
  // The empty boxes and the band are still there.
  assert.equal(ws.getCell('F5').fill.fgColor.argb, 'FFFFF2CC');
  assert.equal(ws.getCell('F5').border.left.style, 'thin');
  assert.equal(ws.getCell('E4').fill.fgColor.argb, 'FFF3F3F3');
  assert.equal(ws.getCell('D9').border.top.style, 'double');
  assert.equal(Math.round(ws.getColumn(1).width), 20);
  assert.equal(ws.properties.defaultColWidth, 12.63);
});

test('Excel written whole: a column’s and a row’s style go back as the column’s and the row’s', async () => {
  const { wb } = await open(excelWorkbook);
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(await IO.writeXlsx({ ...wb, sheets: [{ ...wb.sheets[0], shifted: true }] })));
  const ws = x.worksheets[0];
  assert.match(ws.getColumn(6).style.fill.fgColor.argb, /^FFC[45]E0B[34]$/);
  assert.equal(ws.getRow(7).style.border.bottom.style, 'thick');
  assert.equal(ws.getCell('A1').fill.fgColor.argb, 'FF4472C4');
  assert.equal(ws.getCell('A1').font.color.argb, 'FFFFFFFF');
  // (A cell with its own style in the styled column doesn't pick up the column's fill.)
  assert.equal(ws.getCell('F1').fill.fgColor.argb, 'FF4472C4');
  assert.match(ws.getCell('C2').numFmt, /^_\("\$"\* #,##0\.00_\)/);
});

test('frozen rows are drawn once, also while the scrolled window still starts inside them', () => {
  // (Reproduced 2026-12-22: a Google Sheet with a frozen header left its header cells on every other sheet.)
  assert.deepEqual(MODEL.shownIndexes(2, 0, 5), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(MODEL.shownIndexes(2, 10, 12), [0, 1, 10, 11, 12]);
  assert.deepEqual(MODEL.shownIndexes(0, 3, 6, { 4: true }), [3, 5, 6]);
  const rows = MODEL.shownIndexes(3, 1, 40);
  assert.equal(new Set(rows).size, rows.length);
});

// ---------- 3. Dark themes ----------
test('a workbook with colours of its own is shown as the file has them; a plain one follows the theme', async () => {
  assert.equal(MODEL.hasOwnColours((await open(googleWorkbook)).wb), true);
  assert.equal(MODEL.hasOwnColours((await open(excelWorkbook)).wb), true);
  assert.equal(MODEL.hasOwnColours({ sheets: [{ ...MODEL.newSheet('Plain'), cells: { '0,0': { v: 1, s: { b: true, fmt: 'number' } } } }] }), false);
  assert.equal(MODEL.hasOwnColours({ sheets: [{ ...MODEL.newSheet('Col'), colS: { 2: { bg: '#ffff00' } } }] }), true);
  const css = fs.readFileSync(path.resolve(here, '../../src/editors/sheet/sheet.css'), 'utf8');
  const paper = /\.sheet-editor\.paper\.paper \.sheet-body \{([^}]*)\}/.exec(css)?.[1] || '';
  assert.match(paper, /--grid-bg: #ffffff;/);
  assert.match(paper, /--cell-text: #202124;/);
  assert.match(css, /\.cell \{[^}]*color: var\(--cell-text, var\(--text\)\);/);
});
