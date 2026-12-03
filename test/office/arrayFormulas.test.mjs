// Array formulas from Google Sheets (src/editors/sheet/io.ts settleArrays, Kea 0.129). Google writes ARRAYFORMULA,
// UNIQUE, FILTER… as an array formula in the first cell and plain values in the cells it fills. Kea used to keep those
// values, so they blocked the formula (#SPILL!), never updated, and the formula went back as a plain one: #VALUE! and
// #REF! in Google Sheets (reproduced 2026-12-03 with a real Google export).
//   node --test test/office/
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ExcelJS = require('exceljs');
let IO;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-office-arrays-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/editors/sheet/io.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  IO = require(out);
  fs.rmSync(out, { force: true });
});

/** Like Google's export: quantities in B2:B5, an array formula in D1 and a Google-only one in F1. */
async function googleLike() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  [3, 26, 30, 4].forEach((v, i) => (ws.getCell(i + 2, 2).value = v));
  ws.getCell('D1').value = { formula: 'B2:B5*2', result: 6, shareType: 'array', ref: 'D1:D4' };
  [52, 60, 8].forEach((v, i) => (ws.getCell(i + 2, 4).value = v));
  ws.getCell('F1').value = { formula: 'GOOGLEONLY(B2:B5)', result: 1, shareType: 'array', ref: 'F1:F2' };
  ws.getCell('F2').value = 2;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const cellsOf = async (bytes) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes));
  return wb.worksheets[0];
};

test('cells an array formula fills are left to the formula, so they update', async () => {
  const wb = await IO.readWorkbook('g.xlsx', await googleLike());
  const s = wb.sheets[0];
  assert.equal(s.cells['1,3'], undefined, 'D2 is filled by D1, not a fixed number');
  s.cells['2,1'] = { v: 5 }; // B3: 26 → 5
  const ws = await cellsOf(await IO.writeXlsx(wb));
  assert.deepEqual(ws.getCell('D1').value, { formula: 'B2:B5*2', result: 6, shareType: 'array', ref: 'D1:D4' });
  assert.deepEqual([2, 3, 4].map((r) => ws.getCell(r, 4).value), [10, 60, 8]);
});

test('a formula Kea can’t work out keeps its values and goes back as an array formula', async () => {
  const wb = await IO.readWorkbook('g.xlsx', await googleLike());
  assert.equal(wb.sheets[0].cells['1,5'].v, 2, 'F2 kept');
  const ws = await cellsOf(await IO.writeXlsx(wb));
  assert.equal(ws.getCell('F1').value.shareType, 'array');
  assert.equal(ws.getCell('F1').value.ref, 'F1:F2');
  assert.equal(ws.getCell('F2').value, 2);
});

test('ARRAYFORMULA and Google’s ARRAY_CONSTRAIN work in Kea', async () => {
  const wb = await IO.readWorkbook('g.xlsx', await googleLike());
  const s = wb.sheets[0];
  s.cells['0,7'] = { f: 'ARRAY_CONSTRAIN(ARRAYFORMULA(B2:B5*10), 2, 1)' };
  const ws = await cellsOf(await IO.writeXlsx(wb));
  assert.equal(ws.getCell('H1').value.ref, 'H1:H2');
  assert.equal(ws.getCell('H1').value.result, 30);
  assert.equal(ws.getCell('H2').value, 260);
  assert.equal(ws.getCell('H3').value, null);
});
