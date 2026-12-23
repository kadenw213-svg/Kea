// The AI's spreadsheet tools (src/editors/sheet/aiTools.ts): a whole range, a whole table's formats, rows and columns,
// find and replace, sorting and filtering, or a mixed list of them, each in one call and one undo step, with a short
// result and nothing to read back. (Owner, 2026-12-22: "editing a range in a sheet is taking like 20 steps".)
//   node --test test/sheet/aiTools.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let T, MODEL;
before(async () => {
  const load = async (file) => {
    const out = path.join(os.tmpdir(), `kea-sheet-ai-${process.pid}-${path.basename(file, '.ts')}.cjs`);
    await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/editors/sheet', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
    const m = require(out);
    fs.rmSync(out, { force: true });
    return m;
  };
  T = await load('aiTools.ts');
  MODEL = await load('model.ts');
});

/** A stand-in for the editor: a workbook, how often it was committed (undo steps), which sheet shows. */
function editor(sheets = ['Sheet1']) {
  const state = { wb: { sheets: sheets.map((n) => MODEL.newSheet(n, n)) }, commits: 0, shown: 0, selected: null };
  const ctx = { get: () => state.wb, commit: (wb) => ((state.wb = wb), state.commits++), shown: () => state.shown, show: (i) => (state.shown = i), select: (g) => (state.selected = g) };
  const tools = T.sheetTools(ctx);
  const call = async (name, input) => String(await tools.find((t) => t.name === name).run(input));
  const cell = (a, si = 0) => {
    const m = /^([A-Z]+)(\d+)$/.exec(a);
    const c = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return state.wb.sheets[si].cells[`${Number(m[2]) - 1},${c}`];
  };
  const value = (a, si = 0) => {
    const m = /^([A-Z]+)(\d+)$/.exec(a);
    const c = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return new MODEL.Calc(state.wb).value(state.wb.sheets[si], Number(m[2]) - 1, c);
  };
  return { state, tools, call, cell, value };
}
const TABLE = [
  ['Item', 'Region', 'Units', 'Price'],
  ['Pens', 'West', 40, 1.5],
  ['Paper', 'East', 12, 4.25],
  ['Ink', 'West', 7, 19],
  ['Tape', 'North', 30, 2]
];

test('the tools: the batch tool is pinned, every one names its family, and the one-cell tools are gone', () => {
  const e = editor();
  const names = e.tools.map((t) => t.name);
  for (const n of ['apply_edits', 'set_range', 'format_range', 'insert_rows', 'delete_rows', 'insert_columns', 'delete_columns', 'find_replace', 'sort_range', 'filter_range', 'read_range', 'describe_sheet']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('set_cells'), 'set_range took its place');
  assert.deepEqual(e.tools.filter((t) => t.pinned).map((t) => t.name), ['apply_edits']);
  for (const t of e.tools) {
    assert.ok(t.title, `${t.name} has a title`);
    assert.equal(t.tags[0], 'spreadsheet', t.name);
    assert.equal(t.input_schema.type, 'object');
  }
  for (const n of ['apply_edits', 'set_range', 'format_range', 'find_replace']) assert.ok(e.tools.find((t) => t.name === n).tags.includes('batch'), n);
});

test('set_range: a 10 × 5 block of typed values in one call, one undo step, a one-line result', async () => {
  const e = editor();
  const rows = Array.from({ length: 10 }, (_, r) => [`Row ${r + 1}`, r + 1, (r + 1) * 1.5, r % 2 === 0, `=B${r + 1}*2`]);
  const out = await e.call('set_range', { range: 'A1', values: rows });
  assert.equal(out, 'Wrote 50 cells (A1:E10).');
  assert.equal(e.state.commits, 1);
  assert.equal(e.cell('A3').v, 'Row 3');
  assert.equal(e.cell('B3').v, 3);
  assert.equal(e.cell('C3').v, 4.5);
  assert.equal(e.cell('D3').v, true);
  assert.equal(e.cell('E3').f, 'B3*2');
  assert.equal(e.value('E10'), 20);
  // Typed the way a person would: a date and money are understood, text marked with ' stays text.
  await e.call('set_range', { range: 'G1:G3', values: ['$12.50', '2026-03-15', "'007"] });
  assert.equal(e.cell('G1').v, 12.5);
  assert.equal(e.cell('G1').s.fmt, 'currency');
  assert.equal(e.cell('G2').s.fmt, 'date');
  assert.equal(e.cell('G3').v, '007');
});

test('set_range: null leaves a cell alone, "" clears it, and the look of a cell stays', async () => {
  const e = editor();
  await e.call('set_range', { range: 'A1', values: [['a', 'b', 'c']] });
  await e.call('format_range', { range: 'A1:C1', bold: true, bg: '#ffee00' });
  await e.call('set_range', { range: 'A1', values: [['x', null, '']] });
  assert.equal(e.cell('A1').v, 'x');
  assert.equal(e.cell('A1').s.b, true, 'the bold header keeps its look');
  assert.equal(e.cell('B1').v, 'b');
  assert.equal(e.cell('C1').v, undefined);
  assert.equal(e.cell('C1').s.bg, '#ffee00');
});

test('set_range: one formula filled through a range, like a fill-down; a broken one is said without a read-back', async () => {
  const e = editor();
  await e.call('set_range', { range: 'A1', values: TABLE });
  const out = await e.call('set_range', { range: 'E2:E5', formula: '=C2*D2' });
  assert.equal(out, 'Wrote 4 cells (E2:E5).');
  assert.equal(e.cell('E4').f, 'C4*D4');
  assert.equal(e.value('E3'), 51);
  await e.call('set_range', { range: 'F2:F5', formula: '=C2/$C$6' });
  assert.equal(e.cell('F5').f, 'C5/$C$6', 'a $ reference stays put');
  const bad = await e.call('set_range', { range: 'G2:G3', formula: '=NOSUCHFN(C2)' });
  assert.match(bad, /^Wrote 2 cells \(G2:G3\)\. 2 formulas show an error: G2 #NAME\?, G3 #NAME\?\.$/);
  await assert.rejects(async () => e.call('set_range', { range: 'A1' }), /Give `values`/);
  await assert.rejects(async () => e.call('set_range', { range: 'nope', values: [[1]] }), /isn't a cell or range/);
});

test('format_range: a whole table in one call (header, number formats, borders, widths), one undo step', async () => {
  const e = editor();
  await e.call('set_range', { range: 'A1', values: TABLE });
  const before = e.state.commits;
  const out = await e.call('format_range', {
    formats: [
      { range: 'A1:D1', bold: true, bg: '#1f3864', color: '#ffffff', align: 'center' },
      { range: 'C2:C5', format: 'number', decimals: 0 },
      { range: 'D2:D5', format: 'currency', decimals: 2 },
      { range: 'A1:D5', borders: 'all', border_color: '#999999' },
      { range: 'A:A', column_width: 160 }
    ]
  });
  assert.equal(out, 'Formatted A1:D1, C2:C5, D2:D5, A1:D5, A:A.');
  assert.equal(e.state.commits, before + 1);
  assert.deepEqual([e.cell('A1').s.b, e.cell('A1').s.bg, e.cell('A1').s.color, e.cell('A1').s.align], [true, '#1f3864', '#ffffff', 'center']);
  assert.equal(e.cell('D3').s.fmt, 'currency');
  assert.equal(e.cell('D3').s.dp, 2);
  assert.equal(e.cell('C3').s.dp, 0);
  assert.deepEqual(e.cell('B4').s.bb, { style: 'thin', color: '#999999' });
  assert.equal(e.cell('A1').s.bt.color, '#999999', 'borders are added to the header without losing its fill');
  assert.equal(e.state.wb.sheets[0].colW[0], 160);
  assert.equal(e.cell('D3').v, 4.25, 'values are untouched');
  // One range still works on its own, with an Excel format code.
  await e.call('format_range', { range: 'D2:D5', number_format: '#,##0.000' });
  assert.equal(e.cell('D2').s.numFmt, '#,##0.000');
  assert.equal(MODEL.formatValue(1.5, e.cell('D2').s), '1.500');
  await assert.rejects(async () => e.call('format_range', {}), /Give `range`/);
  await assert.rejects(async () => e.call('format_range', { range: 'A1', format: 'money' }), /isn't a number format/);
});

test('rows and columns: inserted and deleted with formulas following', async () => {
  const e = editor();
  await e.call('set_range', { range: 'A1', values: TABLE });
  await e.call('set_range', { range: 'C6', values: [['=SUM(C2:C5)']] });
  assert.match(await e.call('insert_rows', { at: 3, count: 2 }), /^Inserted 2 rows at row 3/);
  assert.equal(e.cell('A5').v, 'Paper');
  assert.equal(e.cell('C8').f, 'SUM(C2:C7)');
  assert.equal(e.value('C8'), 89);
  assert.match(await e.call('delete_rows', { at: 3, count: 2 }), /^Deleted 2 rows from row 3/);
  assert.equal(e.cell('C6').f, 'SUM(C2:C5)');
  assert.match(await e.call('insert_columns', { at: 'B' }), /^Inserted 1 column at column B/);
  assert.equal(e.cell('C1').v, 'Region');
  assert.equal(e.cell('D6').f, 'SUM(D2:D5)');
  assert.match(await e.call('delete_columns', { at: 'B' }), /^Deleted 1 column from column B/);
  assert.equal(e.cell('B1').v, 'Region');
  assert.equal(e.state.wb.sheets[0].shifted, true, 'the next save writes the sheet whole (xlsxPatch.ts)');
  await assert.rejects(async () => e.call('insert_rows', { at: 0 }), /row number/);
});

test('find_replace: every match in one call; formulas only when asked; text cells stay text', async () => {
  const e = editor();
  await e.call('set_range', { range: 'A1', values: [...TABLE, ["'007", 'West', '=LEN("West")', 3]] });
  assert.equal(await e.call('find_replace', { find: 'west', replace: 'Pacific' }), 'Replaced 3 matches in 3 cells.');
  assert.equal(e.cell('B2').v, 'Pacific');
  assert.equal(e.cell('C6').f, 'LEN("West")', 'formulas are left alone');
  assert.equal(await e.call('find_replace', { find: 'West', replace: 'Pacific', in_formulas: true }), 'Replaced 1 match in 1 cell.');
  assert.equal(e.cell('C6').f, 'LEN("Pacific")');
  await e.call('find_replace', { find: '00', replace: '0' });
  assert.equal(e.cell('A6').v, '07', 'a cell kept as text stays text');
  assert.match(await e.call('find_replace', { find: 'Zebra', replace: 'x', range: 'A1:B3' }), /wasn't found in A1:B3: nothing changed/);
  const commits = e.state.commits;
  await e.call('find_replace', { find: 'Zebra', replace: 'x' });
  assert.equal(e.state.commits, commits, 'nothing found: no empty undo step');
  assert.equal(await e.call('find_replace', { find: 'East', replace: 'E', whole_cell: true, match_case: true }), 'Replaced 1 match in 1 cell.');
});

test('sort_range and filter_range', async () => {
  const e = editor();
  await e.call('set_range', { range: 'A1', values: TABLE });
  await e.call('set_range', { range: 'E2:E5', formula: '=C2*D2' });
  assert.equal(await e.call('sort_range', { by: [{ column: 'C', descending: true }] }), 'Sorted 4 rows (A2:E5) by C descending.');
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'A5'].map((a) => e.cell(a).v), ['Item', 'Pens', 'Tape', 'Paper', 'Ink']);
  assert.equal(e.cell('E3').f, 'C3*D3', 'a row’s formula moves with it');
  assert.equal(e.value('E3'), 60);
  await e.call('sort_range', { by: 'A', range: 'A1:E5' });
  assert.deepEqual(['A2', 'A3', 'A4', 'A5'].map((a) => e.cell(a).v), ['Ink', 'Paper', 'Pens', 'Tape']);
  assert.equal(await e.call('filter_range', { column: 'B', keep: ['West'] }), 'Filtered A1:E5 by column B: 2 rows shown, 2 hidden.');
  assert.deepEqual(Object.keys(e.state.wb.sheets[0].hiddenRows).map(Number), [2, 4]);
  assert.equal(await e.call('filter_range', { column: 'C', where: { type: 'gt', a: '10' } }), 'Filtered A1:E5 by column C: 1 row shown, 3 hidden.');
  assert.equal(await e.call('filter_range', { clear: true }), 'Filter removed: every row shows.');
  assert.deepEqual(e.state.wb.sheets[0].hiddenRows, {});
});

test('apply_edits: values, a formula column, formats and a new row together: one call, one undo step', async () => {
  const e = editor(['Sales', 'Notes']);
  const out = await e.call('apply_edits', {
    edits: [
      { op: 'set', range: 'A1', values: TABLE },
      { op: 'set', range: 'E1', values: [['Total']] },
      { op: 'set', range: 'E2:E5', formula: '=C2*D2' },
      { op: 'format', range: 'A1:E1', bold: true, bg: '#e8f0fe' },
      { op: 'format', range: 'D2:E5', format: 'currency' },
      { op: 'insert_rows', at: 1 },
      { op: 'set', range: 'A1', values: [['Sales by item']] },
      { op: 'freeze', rows: 2 },
      { op: 'set', range: 'A1', values: [['see Sales']], sheet: 'Notes' }
    ]
  });
  assert.equal(e.state.commits, 1);
  assert.match(out, /^9 edits made\. /);
  assert.ok(out.length < 420, `a short result (${out.length} characters)`);
  assert.equal(e.cell('A1').v, 'Sales by item');
  assert.equal(e.cell('E3').f, 'C3*D3', 'later edits see what the earlier ones moved');
  assert.equal(e.cell('A2').s.b, true);
  assert.equal(e.cell('E4').s.fmt, 'currency');
  assert.equal(e.state.wb.sheets[0].freeze.rows, 2);
  assert.equal(e.cell('A1', 1).v, 'see Sales');
  assert.equal(e.state.shown, 1, 'the sheet it last worked on shows');
});

test('apply_edits: a failed edit is named and the rest are still made; all failing changes nothing', async () => {
  const e = editor();
  const out = await e.call('apply_edits', { edits: [{ op: 'set', range: 'A1', values: [[1, 2]] }, { op: 'paint', range: 'A1' }, { op: 'format', range: '1x', bold: true }, { op: 'set', range: 'A2', values: [[3]] }] });
  assert.match(out, /^2 of 4 edits made, 2 failed \(redo only those\):\nEdit 2 \(paint\) FAILED: there is no edit “paint”[^\n]*\nEdit 3 \(format\) FAILED: “1x” isn't a cell or range[^\n]*\nMade: Wrote 2 cells \(A1:B1\)\. Wrote 1 cell \(A2\)\.$/);
  assert.equal(e.state.commits, 1);
  assert.equal(e.cell('A2').v, 3);
  await assert.rejects(async () => e.call('apply_edits', { edits: [{ op: 'format', range: '??' }] }), /Nothing was changed/);
  assert.equal(e.state.commits, 1);
  await assert.rejects(async () => e.call('apply_edits', { edits: [] }), /Give a list of edits/);
  await assert.rejects(async () => e.call('set_range', { range: 'A1', values: [[1]], sheet: 'Nope' }), /no sheet called “Nope”\. Sheets: Sheet1/);
});

test('what the AI reads: each sheet as a grid with row numbers, column letters and formulas; the context line', async () => {
  const e = editor(['Sales', 'Empty']);
  await e.call('set_range', { range: 'A1', values: TABLE });
  await e.call('set_range', { range: 'E2:E3', formula: '=C2*D2' });
  const text = T.workbookText(e.state.wb, 0);
  assert.match(text, /^Sheet "Sales" \(on screen\): used A1:E5\.\n\tA\tB\tC\tD\tE\n1\tItem\tRegion\tUnits\tPrice\n2\tPens\tWest\t40\t1\.5\t60 ⟨=C2\*D2⟩\n/);
  assert.match(text, /\n\nSheet "Empty": empty\.$/);
  assert.equal(T.workbookBrief(e.state.wb, 0), '"Sales" (on screen) A1:E5, "Empty" empty');
  assert.match(await e.call('read_range', { range: 'A1:B2' }), /^\tA\tB\n1\tItem\tRegion\n2\tPens\tWest$/);
  // A sheet too long for one read says what was left out.
  const long = editor();
  await long.call('set_range', { range: 'A1', values: Array.from({ length: 320 }, (_, i) => [i]) });
  assert.match(T.workbookText(long.state.wb, 0), /\[Rows 301-320 were not read; read_range gives them\.\]$/);
  assert.match(await long.call('describe_sheet', {}), /^Sheet "Sheet1": used A1:A320/);
  await long.call('select_range', { range: 'B2:C3' });
  assert.deepEqual(long.state.selected, { r1: 1, c1: 1, r2: 2, c2: 2 });
});
