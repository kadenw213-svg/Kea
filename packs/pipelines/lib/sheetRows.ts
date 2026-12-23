// Pipelines, spreadsheet rows without the AI (Kea biz2): the pure part of "Add rows", "Read rows", "Find rows" and
// "Update a row". Everything works on a table (a header row and the rows under it, as plain values), and every change
// is a list of cell writes, so one plan is applied two ways: straight into a workbook read from the file (xlsx, csv),
// or through an open tab's own editor (nodes/sheets.ts). Google Sheets use the same plans (electron/core/tools/builtin/biz.cjs
// has its own copy of the few lines it needs, in CommonJS). Pure: tests load it directly.
//
// Values are written as what they are: numbers stay numbers, yes/no stays yes/no, and text stays text, so "007" never
// becomes 7 and "=SUM(...)" from a form is never run as a formula. "Read values like typing them" (Advanced) turns
// "12.50", "2026-12-05" or "45%" into numbers and dates, still never formulas.
import { Calc, formatValue, key, newSheet, parseInput, parseKey, type Cell, type Sheet, type Workbook } from '../../../src/core/packs/api/sheetModel';

export type Value = string | number | boolean | null;
export interface Table {
  /** Column names (a blank heading reads "Column C"). */
  header: string[];
  /** The rows under the header, as values; `rows[i]` is sheet row `first + i` (0-based). */
  rows: Value[][];
  /** The 0-based sheet row of the header (-1: the sheet is empty). */
  headerRow: number;
}
export interface CellWrite {
  r: number;
  c: number;
  v: Value;
}

/** "A", "B", … "AA" for a 0-based column. */
export const colName = (i: number) => {
  let s = '';
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
const blank = (v: Value | undefined) => v === null || v === undefined || (typeof v === 'string' && !v.trim());
const norm = (s: any) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** A grid of values (rows of cells, first row the header when `header`) as a table. Leading empty rows are skipped. */
export function tableOf(grid: Value[][], header = true): Table {
  let start = 0;
  while (start < grid.length && (grid[start] || []).every(blank)) start++;
  if (start >= grid.length) return { header: [], rows: [], headerRow: -1 };
  if (!header) {
    const width = Math.max(0, ...grid.map((r) => r.length));
    return { header: Array.from({ length: width }, (_, i) => `Column ${colName(i)}`), rows: grid.slice(start).map((r) => [...r]), headerRow: start - 1 };
  }
  const head = (grid[start] || []).map((h, i) => String(h ?? '').trim() || `Column ${colName(i)}`);
  const rows = grid.slice(start + 1).map((r) => [...r]);
  // (Rows wider than the header get "Column X" names for the extra cells.)
  const width = Math.max(head.length, ...rows.map((r) => r.length));
  for (let i = head.length; i < width; i++) head.push(`Column ${colName(i)}`);
  // Trailing empty rows aren't part of the table.
  while (rows.length && rows[rows.length - 1].every(blank)) rows.pop();
  return { header: head, rows, headerRow: start };
}

/** The column for a name (case and spacing don't matter), or -1. */
export const columnOf = (t: Table, name: string) => t.header.findIndex((h) => norm(h) === norm(name));

/** One row as an item's values: { <column>: value, row: <sheet row number, from 1> }. */
export function rowItem(t: Table, i: number): Record<string, any> {
  const json: Record<string, any> = {};
  t.header.forEach((h, c) => {
    const v = t.rows[i]?.[c];
    json[h] = v === undefined ? null : v;
  });
  json.row = t.headerRow + 2 + i;
  return json;
}

/** Every row (skipping empty ones) as items' values. */
export const allRows = (t: Table): Record<string, any>[] => t.rows.map((r, i) => (r.every(blank) ? null : rowItem(t, i))).filter(Boolean) as Record<string, any>[];

export type MatchOp = 'equals' | 'contains' | 'startsWith' | 'notEmpty' | 'empty';
/** Does a cell match a value? Text compares without case; numbers compare as numbers ("12" equals 12). */
export function cellMatches(cell: Value | undefined, op: MatchOp, want: any): boolean {
  if (op === 'empty') return blank(cell);
  if (op === 'notEmpty') return !blank(cell);
  const a = norm(cell);
  const b = norm(want);
  if (op === 'contains') return !!b && a.includes(b);
  if (op === 'startsWith') return !!b && a.startsWith(b);
  if (a === b) return true;
  const na = Number(a);
  const nb = Number(b);
  return a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

/** The rows (indexes into t.rows) whose `column` matches. Throws in plain words when the column isn't there. */
export function findRows(t: Table, column: string, op: MatchOp, want: any): number[] {
  const c = columnOf(t, column);
  if (c < 0) throw new Error(`The sheet has no column “${column}”. Its columns: ${t.header.join(', ') || '(none yet)'}.`);
  const out: number[] = [];
  t.rows.forEach((r, i) => {
    if (!r.every(blank) && cellMatches(r[c], op, want)) out.push(i);
  });
  return out;
}

/** A value from an item, as something a cell holds: objects and lists become JSON text. */
export function cellValue(v: any): Value {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : String(v);
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
}

/** One record per item: column → value, from the mapping rows ({ column, value }), or every field of the item. */
export interface Mapping {
  column: string;
  value: any;
}

/**
 * Add records as new rows under the table. Columns are matched by name; a record's names the sheet lacks become new
 * columns at the right (`addColumns`, the default), or are reported as skipped. An empty sheet gets a header row from
 * the records' names first. Returns the writes, the rows they went to and the header afterwards.
 */
export function planAdd(t: Table, records: Record<string, any>[], { addColumns = true }: { addColumns?: boolean } = {}): { writes: CellWrite[]; rows: number[]; header: string[]; added: string[]; skipped: string[]; headerRow: number } {
  const writes: CellWrite[] = [];
  const header = [...t.header];
  const headerRow = t.headerRow < 0 ? 0 : t.headerRow;
  const added: string[] = [];
  const skipped = new Set<string>();
  const want = (name: string) => {
    let c = header.findIndex((h) => norm(h) === norm(name));
    if (c >= 0) return c;
    if (!addColumns && t.headerRow >= 0) {
      skipped.add(name);
      return -1;
    }
    header.push(name);
    added.push(name);
    c = header.length - 1;
    writes.push({ r: headerRow, c, v: name });
    return c;
  };
  // (Columns first, in the order the records name them, so the header is written once.)
  for (const rec of records) for (const k of Object.keys(rec)) want(k);
  let r = headerRow + 1 + t.rows.length;
  const rows: number[] = [];
  for (const rec of records) {
    for (const [k, v] of Object.entries(rec)) {
      const c = header.findIndex((h) => norm(h) === norm(k));
      if (c < 0) continue;
      const cv = cellValue(v);
      if (cv === null || cv === '') continue;
      writes.push({ r, c, v: cv });
    }
    // (A record with nothing to write still takes its row, so items and rows stay in step.)
    rows.push(r++);
  }
  return { writes, rows, header, added, skipped: [...skipped], headerRow };
}

/** Change the given columns of one row (an index into t.rows). New columns are added when `addColumns`. */
export function planUpdate(t: Table, rowIndex: number, record: Record<string, any>, { addColumns = true }: { addColumns?: boolean } = {}): { writes: CellWrite[]; header: string[]; skipped: string[] } {
  const writes: CellWrite[] = [];
  const header = [...t.header];
  const skipped: string[] = [];
  const r = t.headerRow + 1 + rowIndex;
  for (const [k, v] of Object.entries(record)) {
    let c = header.findIndex((h) => norm(h) === norm(k));
    if (c < 0) {
      if (!addColumns) {
        skipped.push(k);
        continue;
      }
      header.push(k);
      c = header.length - 1;
      writes.push({ r: Math.max(0, t.headerRow), c, v: k });
    }
    writes.push({ r, c, v: cellValue(v) });
  }
  return { writes, header, skipped };
}

/** Apply writes to the table itself (so several updates in one run see each other). */
export function applyToTable(t: Table, writes: CellWrite[], header: string[]): Table {
  const headerRow = t.headerRow < 0 ? 0 : t.headerRow;
  const rows = t.rows.map((r) => [...r]);
  for (const w of writes) {
    if (w.r === headerRow) continue;
    const i = w.r - headerRow - 1;
    while (rows.length <= i) rows.push([]);
    rows[i][w.c] = w.v;
  }
  return { header: [...header], rows, headerRow };
}

// ---------- Workbooks (a file read with the sheet editor's own io) ----------
/** Which sheet: by name (case doesn't matter), else the first. Throws in plain words when a named one isn't there. */
export function sheetIndexOf(wb: Workbook, name: string): number {
  const n = String(name || '').trim();
  if (!n) return 0;
  const i = wb.sheets.findIndex((s) => s.name.toLowerCase() === n.toLowerCase());
  if (i < 0) throw new Error(`The spreadsheet has no sheet called “${n}”. Its sheets: ${wb.sheets.map((s) => s.name).join(', ')}.`);
  return i;
}

/** A sheet's values as a grid: numbers stay numbers, dates read as their shown text (2026-12-05), formulas as results. */
export function gridOfSheet(wb: Workbook, si: number): Value[][] {
  const sheet = wb.sheets[si];
  const calc = new Calc(wb);
  let rows = 0;
  let cols = 0;
  for (const k in sheet.cells) {
    const c = sheet.cells[k];
    if (c.v === undefined && c.f === undefined) continue;
    const p = parseKey(k);
    rows = Math.max(rows, p.r + 1);
    cols = Math.max(cols, p.c + 1);
  }
  const grid: Value[][] = [];
  for (let r = 0; r < Math.min(rows, 100000); r++) {
    const row: Value[] = [];
    for (let c = 0; c < Math.min(cols, 500); c++) {
      const cell = sheet.cells[key(r, c)];
      if (!cell || (cell.v === undefined && cell.f === undefined)) {
        row.push(null);
        continue;
      }
      const v = calc.value(sheet, r, c) as any;
      const fmt = cell.s?.fmt;
      if (typeof v === 'number' && (fmt === 'date' || fmt === 'datetime')) row.push(isoOf(v, fmt === 'datetime'));
      else if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') row.push(v);
      else if (v == null) row.push(null);
      else row.push(formatValue(v, cell.s));
    }
    grid.push(row);
  }
  return grid;
}
const pad = (n: number) => String(n).padStart(2, '0');
/** A sheet date serial as "2026-12-05" (or "2026-12-05 14:30"). */
function isoOf(serial: number, time: boolean) {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  const s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return time ? `${s} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : s;
}

/** A value as a cell. Text stays text unless `interpret`; even then text starting with = is never a formula. */
export function toCell(v: Value, interpret = false, keepStyle?: Cell['s']): Cell | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' || typeof v === 'boolean') return { v, ...(keepStyle ? { s: keepStyle } : {}) };
  if (!interpret || v.startsWith('=')) return { v, ...(keepStyle ? { s: keepStyle } : {}) };
  const { cell, fmt } = parseInput(v, keepStyle);
  if (cell.f !== undefined) return { v };
  const s = fmt ? { ...(keepStyle || {}), ...fmt } : keepStyle;
  return { ...cell, ...(s ? { s } : {}) };
}

/** Write cells into a sheet of a workbook (a new sheet when `si` is past the end). Edited cells lose their CSV original. */
export function applyToSheet(wb: Workbook, si: number, writes: CellWrite[], interpret = false) {
  if (!wb.sheets[si]) wb.sheets.push(newSheet(`Sheet${wb.sheets.length + 1}`));
  const sheet: Sheet = wb.sheets[si];
  for (const w of writes) {
    const k = key(w.r, w.c);
    const prev = sheet.cells[k];
    const next = toCell(w.v, interpret, prev?.s);
    if (!next) delete sheet.cells[k];
    else sheet.cells[k] = next;
  }
}

/**
 * What a person would type into a cell for the sheet editor's `set` edit (an open tab), so it lands as the same value as
 * toCell: text is marked as text with a leading apostrophe, numbers and yes/no as themselves.
 */
export function typedFor(v: Value, interpret = false): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v === '') return '';
  if (interpret && !v.startsWith('=') && !v.startsWith("'")) return v;
  return `'${v}`;
}

/** Writes grouped into runs of cells along one row (one `set` edit each). */
export function rowRuns(writes: CellWrite[]): { r: number; c: number; values: Value[] }[] {
  const byCell = new Map<string, CellWrite>();
  for (const w of writes) byCell.set(`${w.r},${w.c}`, w);
  const sorted = [...byCell.values()].sort((a, b) => a.r - b.r || a.c - b.c);
  const out: { r: number; c: number; values: Value[] }[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && last.r === w.r && last.c + last.values.length === w.c) last.values.push(w.v);
    else out.push({ r: w.r, c: w.c, values: [w.v] });
  }
  return out;
}

/** An open sheet editor's text (its getDocument section: "Sheet "name"", then tab-separated rows) as a grid. */
export function gridOfText(text: string): Value[][] {
  const lines = String(text || '').split('\n');
  if (/^Sheet ".*"$/.test(lines[0] || '')) lines.shift();
  const grid = lines.map((l) => l.split('\t').map((x) => (x === '' ? null : (x as Value))));
  while (grid.length && grid[grid.length - 1].every((x) => x === null)) grid.pop();
  return grid;
}

/** The kinds of file these steps can change safely. */
export const WRITABLE = ['xlsx', 'csv', 'tsv'];
export const READABLE = ['xlsx', 'xlsm', 'xls', 'csv', 'tsv', 'ods'];
