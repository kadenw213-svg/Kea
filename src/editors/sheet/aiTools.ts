// The AI's tools for a spreadsheet. Each change is one step for the AI and one undo step for the person: a whole range
// of values or formulas (set_range), every format a table needs (format_range), rows and columns, find and replace,
// sorting, filtering, or a mixed list of all of those at once (apply_edits). A result says what changed in a line, so
// nothing has to be read back after a write. (Owner, 2026-12-22: "editing a range in a sheet is taking like 20 steps".)
//
// Every change is a pure function of the workbook (OPS below): the tools run them on the editor's workbook through
// `SheetAiCtx`, and the tests and the step-count measurement run the same ones without an editor.
import type { AssistantTool } from '../../store';
import { uid } from '../../lib/util';
import { Calc, DEFAULT_COL_W, editText, formatValue, insertAxis, key, parseInput, parseKey, usedRange, type Border, type Cell, type CellStyle, type Chart, type CondRule, type FilterState, type Range, type Sheet, type Workbook } from './model';
import { addr, colIndex, colName, compare, FormulaError, parseAddr, shiftFormula } from './formula';
import { filteredRows } from './features';

/** What the tools work on: the editor's workbook, or a stand-in for it. */
export interface SheetAiCtx {
  get(): Workbook;
  /** Replace the workbook: one undo step. */
  commit(wb: Workbook): void;
  /** The sheet on screen (its index), and showing another one. */
  shown(): number;
  show(i: number): void;
  /** Select a range of the sheet on screen, so the person sees it. */
  select?(g: Range): void;
}

const MAX_CELLS = 200_000;
const rangeName = (g: Range) => (g.r1 === g.r2 && g.c1 === g.c2 ? addr(g.r1, g.c1) : `${addr(g.r1, g.c1)}:${addr(g.r2, g.c2)}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "B2", "A1:D10", "C:C" or "2:5" (whole columns and rows end at the used range) → a range. */
export function parseRange(a: unknown, sheet?: Sheet): Range {
  const text = String(a ?? '').replace(/\$/g, '').trim();
  const bad = () => new Error(`“${text}” isn't a cell or range like B2, A1:D10, C:C or 2:5.`);
  if (!text) throw bad();
  const [p, q = p] = text.split(':').map((x) => x.trim());
  const used = sheet ? usedRange(sheet) : { rows: 1, cols: 1 };
  if (/^[A-Za-z]{1,3}$/.test(p) && /^[A-Za-z]{1,3}$/.test(q)) {
    const c1 = colIndex(p.toUpperCase());
    const c2 = colIndex(q.toUpperCase());
    return { r1: 0, c1: Math.min(c1, c2), r2: Math.max(0, used.rows - 1), c2: Math.max(c1, c2) };
  }
  if (/^\d+$/.test(p) && /^\d+$/.test(q)) {
    const r1 = Number(p) - 1;
    const r2 = Number(q) - 1;
    if (r1 < 0 || r2 < 0) throw bad();
    return { r1: Math.min(r1, r2), c1: 0, r2: Math.max(r1, r2), c2: Math.max(0, used.cols - 1) };
  }
  const s1 = parseAddr(p.toUpperCase());
  const s2 = parseAddr(q.toUpperCase());
  if (!s1 || !s2) throw bad();
  return { r1: Math.min(s1.r, s2.r), c1: Math.min(s1.c, s2.c), r2: Math.max(s1.r, s2.r), c2: Math.max(s1.c, s2.c) };
}

/** Which sheet a tool means: by name, else the one on screen. */
export function sheetIndex(wb: Workbook, name: unknown, shown: number): number {
  if (name === undefined || name === null || name === '') return Math.min(Math.max(0, shown), wb.sheets.length - 1);
  const i = wb.sheets.findIndex((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (i < 0) throw new Error(`There's no sheet called “${name}”. Sheets: ${wb.sheets.map((x) => x.name).join(', ')}.`);
  return i;
}

/** The workbook with one sheet changed (a copy: the one given is left as it was). */
function edit(wb: Workbook, idx: number, fn: (s: Sheet) => void): Workbook {
  const sheets = [...wb.sheets];
  const s0 = sheets[idx];
  const s: Sheet = { ...s0, cells: { ...s0.cells }, colW: { ...s0.colW }, rowH: { ...s0.rowH }, merges: s0.merges ? [...s0.merges] : undefined };
  fn(s);
  sheets[idx] = s;
  return { ...wb, sheets };
}

/** One cell's new content, as a person would type it; its look stays. null or undefined: the cell is left alone. */
function put(sh: Sheet, r: number, c: number, v: unknown): boolean {
  if (v === null || v === undefined) return false;
  const k = key(r, c);
  const prev = sh.cells[k];
  let cell: Cell;
  let fmt: Partial<CellStyle> | undefined;
  if (typeof v === 'number' && isFinite(v)) cell = { v };
  else if (typeof v === 'boolean') cell = { v };
  else ({ cell, fmt } = parseInput(String(v), prev?.s));
  const style = fmt ? { ...(prev?.s || {}), ...fmt } : prev?.s;
  const next: Cell = { ...cell, ...(style ? { s: style } : {}) };
  if (next.v === undefined && next.f === undefined && !next.s) delete sh.cells[k];
  else sh.cells[k] = next;
  return true;
}

/** Formulas in a range that now show an error, in a few words (so a broken formula is seen without reading back). */
function errorsIn(wb: Workbook, idx: number, g: Range): string {
  const sh = wb.sheets[idx];
  const calc = new Calc(wb);
  const bad: string[] = [];
  let n = 0;
  for (let r = g.r1; r <= g.r2 && n < 5000; r++)
    for (let c = g.c1; c <= g.c2; c++) {
      if (sh.cells[key(r, c)]?.f === undefined) continue;
      n++;
      const v = calc.value(sh, r, c);
      if (v instanceof FormulaError) bad.push(`${addr(r, c)} ${v.code}`);
    }
  return bad.length ? ` ${plural(bad.length, 'formula shows', 'formulas show')} an error: ${bad.slice(0, 4).join(', ')}${bad.length > 4 ? '…' : ''}.` : '';
}

type Op = (wb: Workbook, idx: number, p: any) => { wb: Workbook; text: string };

/** The rows of `values` as a grid: a 2D array, one row, or one column when the range is a single column. */
function grid(values: unknown, g: Range): unknown[][] {
  if (!Array.isArray(values)) return [[values]];
  if (values.every((row) => Array.isArray(row))) return values as unknown[][];
  return g.c1 === g.c2 && g.r2 > g.r1 ? values.map((v) => [v]) : [values];
}

const BORDER_STYLES = ['thin', 'medium', 'thick', 'dashed', 'dotted', 'double'];
const NUM_FORMATS = ['general', 'number', 'currency', 'percent', 'date', 'datetime', 'text'];

/** Every change the AI can make to a sheet, by name. Each takes the workbook and gives back a new one. */
export const OPS: Record<string, Op> = {
  set(wb, idx, p) {
    const g = parseRange(p.range, wb.sheets[idx]);
    const formula = typeof p.formula === 'string' && p.formula.trim() ? p.formula.trim() : '';
    if (!formula && p.values === undefined) throw new Error('Give `values` (rows of cells) or `formula` (one formula filled through the range).');
    let n = 0;
    let end = g;
    const next = edit(wb, idx, (sh) => {
      if (formula) {
        if (!formula.startsWith('=')) throw new Error('`formula` starts with =, written for the range’s first cell (e.g. "=B2*C2").');
        if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > MAX_CELLS) throw new Error('That range is too big to fill at once.');
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) if (put(sh, r, c, `=${shiftFormula(formula.slice(1), r - g.r1, c - g.c1)}`)) n++;
        return;
      }
      const rows = grid(p.values, g);
      if (rows.reduce((t, row) => t + row.length, 0) > MAX_CELLS) throw new Error('That is too many cells to write at once.');
      let r2 = g.r1;
      let c2 = g.c1;
      rows.forEach((row, i) =>
        row.forEach((v, j) => {
          if (!put(sh, g.r1 + i, g.c1 + j, v)) return;
          n++;
          r2 = Math.max(r2, g.r1 + i);
          c2 = Math.max(c2, g.c1 + j);
        })
      );
      end = { r1: g.r1, c1: g.c1, r2, c2 };
    });
    return { wb: next, text: `Wrote ${plural(n, 'cell')} (${rangeName(end)}).${errorsIn(next, idx, end)}` };
  },

  format(wb, idx, p) {
    const g = parseRange(p.range, wb.sheets[idx]);
    if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > MAX_CELLS) throw new Error('That range is too big to format at once.');
    if (p.format !== undefined && !NUM_FORMATS.includes(p.format)) throw new Error(`“${p.format}” isn't a number format. Use one of ${NUM_FORMATS.join(', ')}, or number_format for an Excel format code.`);
    const line: Border = { style: BORDER_STYLES.includes(p.border_style) ? p.border_style : 'thin', color: p.border_color || '#c7c7c7' };
    const next = edit(wb, idx, (sh) => {
      for (let r = g.r1; r <= g.r2; r++)
        for (let c = g.c1; c <= g.c2; c++) {
          const k = key(r, c);
          const cell: Cell = { ...(sh.cells[k] || {}) } as Cell;
          const st: any = { ...(cell.s || {}) };
          if (p.bold !== undefined) st.b = !!p.bold;
          if (p.italic !== undefined) st.i = !!p.italic;
          if (p.underline !== undefined) st.u = !!p.underline;
          if (p.strike !== undefined) st.s = !!p.strike;
          if (p.color !== undefined) st.color = p.color || undefined;
          if (p.bg !== undefined) st.bg = p.bg || undefined;
          if (p.font !== undefined) st.font = p.font || undefined;
          if (p.size !== undefined) st.size = p.size;
          if (p.align !== undefined) st.align = p.align;
          if (p.valign !== undefined) st.valign = p.valign;
          if (p.wrap !== undefined) st.wrap = !!p.wrap;
          if (p.format !== undefined) (st.fmt = p.format), delete st.numFmt;
          if (p.number_format !== undefined) {
            if (p.number_format) (st.numFmt = String(p.number_format)), (st.fmt = 'general'), delete st.dp;
            else delete st.numFmt;
          }
          if (p.decimals !== undefined) st.dp = p.decimals;
          if (p.borders === 'none') delete st.bt, delete st.bb, delete st.bl, delete st.br;
          else if (p.borders === 'all') st.bt = st.bb = st.bl = st.br = line;
          else if (p.borders === 'bottom' && r === g.r2) st.bb = line;
          else if (p.borders === 'top' && r === g.r1) st.bt = line;
          else if (p.borders === 'outline') {
            if (r === g.r1) st.bt = line;
            if (r === g.r2) st.bb = line;
            if (c === g.c1) st.bl = line;
            if (c === g.c2) st.br = line;
          }
          cell.s = st;
          sh.cells[k] = cell;
        }
      if (p.column_width) for (let c = g.c1; c <= g.c2; c++) sh.colW[c] = Math.max(16, Math.min(1200, Number(p.column_width)));
      if (p.row_height) for (let r = g.r1; r <= g.r2; r++) sh.rowH[r] = Math.max(12, Math.min(600, Number(p.row_height)));
      if (p.merge !== undefined) {
        const overlaps = (m: Range) => !(m.r2 < g.r1 || m.r1 > g.r2 || m.c2 < g.c1 || m.c1 > g.c2);
        sh.merges = (sh.merges || []).filter((m) => !overlaps(m));
        if (p.merge && (g.r2 > g.r1 || g.c2 > g.c1)) sh.merges.push({ ...g });
      }
    });
    return { wb: next, text: `Formatted ${rangeName(g)}.` };
  },

  insert_rows: (wb, idx, p) => axis(wb, idx, 'row', p, 1),
  delete_rows: (wb, idx, p) => axis(wb, idx, 'row', p, -1),
  insert_columns: (wb, idx, p) => axis(wb, idx, 'col', p, 1),
  delete_columns: (wb, idx, p) => axis(wb, idx, 'col', p, -1),

  find_replace(wb, idx, p) {
    const find = String(p.find ?? '');
    if (!find) throw new Error('Give `find`: the text to look for.');
    const to = String(p.replace ?? '');
    const sh0 = wb.sheets[idx];
    const g = p.range ? parseRange(p.range, sh0) : null;
    const flags = p.match_case ? 'g' : 'gi';
    const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    let hits = 0;
    let cells = 0;
    const next = edit(wb, idx, (sh) => {
      for (const k of Object.keys(sh.cells)) {
        const { r, c } = parseKey(k);
        if (g && (r < g.r1 || r > g.r2 || c < g.c1 || c > g.c2)) continue;
        const cell = sh.cells[k];
        if (cell.f !== undefined && !p.in_formulas) continue;
        const text = editText(cell);
        if (!text) continue;
        if (p.whole_cell && (p.match_case ? text !== find : text.toLowerCase() !== find.toLowerCase())) continue;
        const found = text.match(re);
        if (!found) continue;
        hits += p.whole_cell ? 1 : found.length;
        cells++;
        // (A cell kept as text stays text: "007" isn't turned into 7 by a replacement elsewhere in it.)
        const out = p.whole_cell ? to : text.replace(re, () => to);
        if (typeof cell.v === 'string' && cell.f === undefined && !out.startsWith('=')) sh.cells[k] = { ...cell, v: out };
        else put(sh, r, c, out);
      }
    });
    if (!hits) return { wb, text: `“${find}” wasn't found${g ? ` in ${rangeName(g)}` : ''}: nothing changed.` };
    return { wb: next, text: `Replaced ${plural(hits, 'match', 'matches')} in ${plural(cells, 'cell')}.` };
  },

  sort(wb, idx, p) {
    const sh0 = wb.sheets[idx];
    const used = usedRange(sh0);
    if (!used.rows) throw new Error('The sheet is empty: nothing to sort.');
    const all = p.range ? parseRange(p.range, sh0) : { r1: 0, c1: 0, r2: used.rows - 1, c2: used.cols - 1 };
    const header = p.header !== false;
    const g = { ...all, r1: all.r1 + (header ? 1 : 0), r2: Math.min(all.r2, used.rows - 1) };
    if (g.r2 <= g.r1) return { wb, text: 'There is at most one row to sort: nothing changed.' };
    const by = (Array.isArray(p.by) ? p.by : [p.by ?? colName(g.c1)]).map((b: any) => {
      const o = b && typeof b === 'object' ? b : { column: b, descending: p.descending };
      const c = typeof o.column === 'number' ? o.column - 1 : colIndex(String(o.column || '').toUpperCase());
      if (!(c >= 0)) throw new Error(`“${o.column}” isn't a column: give its letter, e.g. "C".`);
      return { c, desc: !!o.descending };
    });
    const calc = new Calc(wb);
    const rows: { r: number; cells: (Cell | undefined)[]; keys: any[] }[] = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const cells: (Cell | undefined)[] = [];
      for (let c = g.c1; c <= g.c2; c++) cells.push(sh0.cells[key(r, c)]);
      rows.push({ r, cells, keys: by.map((b: { c: number }) => calc.value(sh0, r, b.c)) });
    }
    rows.sort((a, b) => {
      for (let i = 0; i < by.length; i++) {
        const ae = a.keys[i] === null || a.keys[i] === '';
        const be = b.keys[i] === null || b.keys[i] === '';
        if (ae !== be) return ae ? 1 : -1; // blanks last
        const c = compare(a.keys[i], b.keys[i]);
        if (c) return by[i].desc ? -c : c;
      }
      return a.r - b.r;
    });
    const next = edit(wb, idx, (sh) => {
      rows.forEach((row, i) => {
        const tr = g.r1 + i;
        row.cells.forEach((cell, j) => {
          const k = key(tr, g.c1 + j);
          if (!cell) delete sh.cells[k];
          else sh.cells[k] = cell.f !== undefined ? { ...cell, f: shiftFormula(cell.f, tr - row.r, 0) } : cell;
        });
      });
    });
    return { wb: next, text: `Sorted ${plural(rows.length, 'row')} (${rangeName(g)}) by ${by.map((b: { c: number; desc: boolean }) => `${colName(b.c)}${b.desc ? ' descending' : ''}`).join(', ')}.` };
  },

  filter(wb, idx, p) {
    const sh0 = wb.sheets[idx];
    if (p.clear) {
      if (!sh0.filter) return { wb, text: 'There is no filter on this sheet.' };
      return { wb: edit(wb, idx, (sh) => ((sh.filter = null), (sh.hiddenRows = {}))), text: 'Filter removed: every row shows.' };
    }
    const used = usedRange(sh0);
    const range = p.range ? parseRange(p.range, sh0) : sh0.filter?.range || { r1: 0, c1: 0, r2: Math.max(0, used.rows - 1), c2: Math.max(0, used.cols - 1) };
    const col = typeof p.column === 'number' ? p.column - 1 : colIndex(String(p.column || '').toUpperCase());
    if (!(col >= range.c1 && col <= range.c2)) throw new Error('Give `column`: the letter of a column inside the table, e.g. "C".');
    const calc = new Calc(wb);
    const shownText = (r: number) => formatValue(calc.value(sh0, r, col), sh0.cells[key(r, col)]?.s);
    let crit: FilterState['cols'][number];
    if (Array.isArray(p.keep)) {
      const keep = new Set(p.keep.map((x: unknown) => String(x).toLowerCase()));
      const hide = new Set<string>();
      for (let r = range.r1 + 1; r <= range.r2; r++) if (!keep.has(shownText(r).toLowerCase())) hide.add(shownText(r));
      crit = { hide: [...hide] };
    } else if (p.where && typeof p.where === 'object' && p.where.type) crit = { cond: { type: p.where.type, a: p.where.a === undefined ? undefined : String(p.where.a), b: p.where.b === undefined ? undefined : String(p.where.b) } };
    else throw new Error('Give `keep` (the values to show) or `where` ({type: "gt", a: "100"}), or clear: true.');
    let hidden = 0;
    const next = edit(wb, idx, (sh) => {
      const same = sh.filter && rangeName(sh.filter.range) === rangeName(range);
      const f: FilterState = { range, cols: { ...(same ? sh.filter!.cols : {}), [col]: crit } };
      sh.filter = f;
      sh.hiddenRows = filteredRows(sh, calc, f);
      hidden = Object.keys(sh.hiddenRows).length;
    });
    return { wb: next, text: `Filtered ${rangeName(range)} by column ${colName(col)}: ${plural(range.r2 - range.r1 - hidden, 'row')} shown, ${hidden} hidden.` };
  },

  freeze(wb, idx, p) {
    const next = edit(wb, idx, (sh) => {
      sh.freeze = { rows: Math.max(0, p.rows ?? sh.freeze.rows), cols: Math.max(0, p.cols ?? p.columns ?? sh.freeze.cols) };
    });
    const f = next.sheets[idx].freeze;
    return { wb: next, text: `Frozen: ${plural(f.rows, 'row')}, ${plural(f.cols, 'column')}.` };
  },

  chart(wb, idx, p) {
    const sh0 = wb.sheets[idx];
    const g = parseRange(p.range, sh0);
    const types = ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter'];
    if (!types.includes(p.type)) throw new Error(`A chart’s type is one of ${types.join(', ')}.`);
    const colX = (c: number) => Array.from({ length: c }, (_, i) => sh0.colW[i] ?? DEFAULT_COL_W).reduce((a, b) => a + b, 0);
    const chart: Chart = { id: uid(), type: p.type, range: g, title: p.title, x: p.x ?? colX(g.c2 + 1) + 40, y: p.y ?? 30, w: p.w ?? 480, h: p.h ?? 300, legend: p.legend ?? (['pie', 'doughnut'].includes(p.type) ? 'right' : 'bottom'), headerRow: true, labelCol: true, seriesBy: p.series_by ?? 'cols', stacked: p.stacked, showValues: p.show_values };
    return { wb: edit(wb, idx, (sh) => void (sh.charts = [...(sh.charts || []), chart])), text: `Added a ${p.type} chart (${chart.id}) of ${rangeName(g)}.` };
  },

  conditional_format(wb, idx, p) {
    const g = parseRange(p.range, wb.sheets[idx]);
    if (!p.type) throw new Error('Give the rule’s `type` (gt, lt, between, contains, dup, top, scale, bars, formula…).');
    const rule: CondRule = { id: uid(), range: g, type: p.type, a: p.a === undefined ? undefined : String(p.a), b: p.b === undefined ? undefined : String(p.b), n: p.n, style: p.type === 'scale' || p.type === 'bars' ? undefined : { bg: p.bg ?? '#fde68a', color: p.color, b: p.bold }, colors: p.colors ?? (p.type === 'scale' ? ['#f8696b', '#ffeb84', '#63be7b'] : p.type === 'bars' ? ['#5a8ac6'] : undefined) };
    return { wb: edit(wb, idx, (sh) => void (sh.condRules = [...(sh.condRules || []), rule])), text: `Added a ${p.type} rule on ${rangeName(g)}.` };
  }
};

/** Insert or delete rows or columns. `at`: a row number from 1, or a column letter (or number from 1). */
function axis(wb: Workbook, idx: number, which: 'row' | 'col', p: any, sign: 1 | -1) {
  const count = Math.max(1, Math.min(10_000, Math.round(Number(p.count) || 1)));
  const at = which === 'row' ? Number(p.at) - 1 : typeof p.at === 'number' ? p.at - 1 : colIndex(String(p.at || '').toUpperCase());
  if (!Number.isInteger(at) || at < 0) throw new Error(which === 'row' ? 'Give `at`: the row number (from 1) where the rows go or start.' : 'Give `at`: the column letter (e.g. "C") where the columns go or start.');
  const next = insertAxis(wb, idx, which, at, sign * count);
  const what = which === 'row' ? plural(count, 'row') : plural(count, 'column');
  const where = which === 'row' ? `row ${at + 1}` : `column ${colName(at)}`;
  return { wb: next, text: sign > 0 ? `Inserted ${what} at ${where}; what was there moved ${which === 'row' ? 'down' : 'right'}, and formulas follow.` : `Deleted ${what} from ${where}; formulas follow.` };
}

// ---------- Reading ----------

/** A range as a grid with row numbers and column letters; a formula cell shows as "value ⟨=formula⟩". */
export function gridText(wb: Workbook, idx: number, g: Range, calc = new Calc(wb), maxRows = 500, maxCols = 60): string {
  const sh = wb.sheets[idx];
  const r2 = Math.min(g.r2, g.r1 + maxRows - 1);
  const c2 = Math.min(g.c2, g.c1 + maxCols - 1);
  const lines: string[] = [];
  for (let r = g.r1; r <= r2; r++) {
    const row: string[] = [];
    for (let c = g.c1; c <= c2; c++) {
      const cell = sh.cells[key(r, c)];
      const v = formatValue(calc.value(sh, r, c), cell?.s);
      row.push(cell?.f !== undefined ? `${v} ⟨${editText(cell)}⟩` : v);
    }
    lines.push(`${r + 1}\t${row.join('\t').replace(/\t+$/, '')}`);
  }
  // (At most that many rows and columns come back; what was left out is said, never dropped silently.)
  const left = [g.r2 > r2 ? `[Rows ${r2 + 2}-${g.r2 + 1} were not read; read_range gives them.]` : '', g.c2 > c2 ? `[Columns ${colName(c2 + 1)}-${colName(g.c2)} were not read; read_range gives them.]` : ''].filter(Boolean);
  return `\t${Array.from({ length: c2 - g.c1 + 1 }, (_, i) => colName(g.c1 + i)).join('\t')}\n${lines.join('\n')}${left.length ? `\n${left.join('\n')}` : ''}`;
}

/**
 * The workbook as the AI reads it (read_document): each sheet's used range, then its cells as a grid with row numbers
 * and column letters and each formula beside its value, so one read is enough to write to the right cells.
 */
export function workbookText(wb: Workbook, shown: number): string {
  const calc = new Calc(wb);
  return wb.sheets
    .map((s, i) => {
      const u = usedRange(s);
      const head = `Sheet "${s.name}"${wb.sheets.length > 1 && i === shown ? ' (on screen)' : ''}: ${u.rows ? `used A1:${addr(u.rows - 1, u.cols - 1)}` : 'empty'}${s.freeze.rows || s.freeze.cols ? `, frozen ${plural(s.freeze.rows, 'row')} and ${plural(s.freeze.cols, 'column')}` : ''}${s.filter ? `, filtered (${Object.keys(s.hiddenRows || {}).length} rows hidden)` : ''}.`;
      return u.rows ? `${head}\n${gridText(wb, i, { r1: 0, c1: 0, r2: u.rows - 1, c2: u.cols - 1 }, calc, 300, 40)}` : head;
    })
    .join('\n\n');
}

/** One line for the message's context: the file's sheets and their used ranges. */
export function workbookBrief(wb: Workbook, shown: number): string {
  return wb.sheets
    .map((s, i) => {
      const u = usedRange(s);
      return `"${s.name}"${wb.sheets.length > 1 && i === shown ? ' (on screen)' : ''} ${u.rows ? `A1:${addr(u.rows - 1, u.cols - 1)}` : 'empty'}`;
    })
    .join(', ');
}

// ---------- The tools ----------
const sheetProp = { sheet: { type: 'string', description: 'Sheet name (default: the sheet on screen)' } };
const hex = (what: string) => ({ type: 'string', description: `${what}, hex like "#1a73e8" ("" clears it)` });
const formatProps = {
  range: { type: 'string', description: 'e.g. "A1:F1", "C2:C40" or "B:B"' },
  bold: { type: 'boolean' },
  italic: { type: 'boolean' },
  underline: { type: 'boolean' },
  strike: { type: 'boolean' },
  color: hex('Text colour'),
  bg: hex('Fill colour'),
  font: { type: 'string' },
  size: { type: 'number', description: 'Points' },
  align: { type: 'string', enum: ['left', 'center', 'right'] },
  valign: { type: 'string', enum: ['top', 'middle', 'bottom'] },
  wrap: { type: 'boolean' },
  format: { type: 'string', enum: NUM_FORMATS, description: 'Number format' },
  decimals: { type: 'integer' },
  number_format: { type: 'string', description: 'An Excel format code when `format` isn’t enough, e.g. "#,##0.0;[Red]-#,##0.0" or "yyyy-mm-dd"' },
  borders: { type: 'string', enum: ['all', 'outline', 'bottom', 'top', 'none'] },
  border_style: { type: 'string', enum: BORDER_STYLES },
  border_color: { type: 'string' },
  merge: { type: 'boolean', description: 'Merge the range into one cell (true) or unmerge it (false)' },
  column_width: { type: 'number', description: 'Pixels, for every column of the range' },
  row_height: { type: 'number', description: 'Pixels, for every row of the range' }
};
const setProps = {
  range: { type: 'string', description: 'The top-left cell ("A1") or the range ("F2:F11")' },
  values: { type: 'array', description: 'Rows of cells, e.g. [["Name","Score"],["Ana",91],["Ben","=B2*2"]]', items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } } },
  formula: { type: 'string', description: 'Instead of values: one formula, written for the range’s first cell and filled through the range like a fill-down (relative references move, $ ones stay), e.g. range "F2:F11", formula "=D2*E2"' }
};

const EDIT_OPS =
  '{op:"set", range, values | formula} (as set_range), {op:"format", range, bold?, bg?, format?, borders?, …} (as format_range), ' +
  '{op:"insert_rows" | "delete_rows", at: row number, count?}, {op:"insert_columns" | "delete_columns", at: column letter, count?}, ' +
  '{op:"find_replace", find, replace, range?, match_case?, whole_cell?, in_formulas?}, {op:"sort", range?, by: column letter or [{column, descending}], header?}, ' +
  '{op:"filter", column, keep: [values] | where: {type, a, b}, range?} or {op:"filter", clear: true}, {op:"freeze", rows?, cols?}, ' +
  '{op:"chart", type, range, title?}, {op:"conditional_format", range, type, a?, b?, bg?}';

/** The spreadsheet's tools for the AI. */
export function sheetTools(ctx: SheetAiCtx): AssistantTool[] {
  /** Run changes on the editor's workbook as one undo step, and show the sheet they were made on. */
  const change = (name: unknown, fn: (wb: Workbook, idx: number) => { wb: Workbook; text: string }) => {
    const wb = ctx.get();
    const idx = sheetIndex(wb, name, ctx.shown());
    const out = fn(wb, idx);
    if (out.wb !== wb) ctx.commit(out.wb);
    if (idx !== ctx.shown()) ctx.show(idx);
    return out.text;
  };
  const one = (op: string) => (p: any) => change(p?.sheet, (wb, idx) => OPS[op](wb, idx, p || {}));
  const d = { tags: ['spreadsheet', 'sheet', 'batch'] };

  return [
    {
      name: 'apply_edits',
      title: 'Edit the sheet',
      pinned: true,
      ...d,
      description:
        'Change the spreadsheet: every edit you have ready, in one call and one undo step (values, formulas, formats, rows and columns together). Use it for anything more than a single change; never send edits one at a time. Each edit is one of:\n' +
        `${EDIT_OPS}.\n` +
        'An edit may name its own `sheet`. Cells are written the way a person types them (a number, text, a date, or a formula starting with =); null leaves a cell as it is and "" clears it. Edits run in order, so later ones see rows and columns the earlier ones moved. The result says what each did and names any that failed (the rest are still made): don’t read the sheet back to check.',
      input_schema: { type: 'object', properties: { edits: { type: 'array', items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] } }, ...sheetProp }, required: ['edits'] },
      run({ edits, sheet }) {
        if (!Array.isArray(edits) || !edits.length) throw new Error('Give a list of edits: [{op: "set", range: "A1", values: [[…]]}, …].');
        let wb = ctx.get();
        const first = wb;
        const done: string[] = [];
        const failed: string[] = [];
        let last = sheetIndex(wb, sheet, ctx.shown());
        edits.forEach((e: any, i: number) => {
          try {
            const op = OPS[String(e?.op || '')];
            if (!op) throw new Error(`there is no edit “${e?.op}” (set, format, insert_rows, delete_rows, insert_columns, delete_columns, find_replace, sort, filter, freeze, chart, conditional_format)`);
            const idx = sheetIndex(wb, e.sheet ?? sheet, ctx.shown());
            const out = op(wb, idx, e);
            wb = out.wb;
            last = idx;
            done.push(out.text);
          } catch (err: any) {
            failed.push(`Edit ${i + 1} (${e?.op}) FAILED: ${String(err?.message || err).replace(/\.+$/, '')}.`);
          }
        });
        if (failed.length === edits.length) throw new Error(`Nothing was changed.\n${failed.join('\n')}`);
        if (wb !== first) ctx.commit(wb);
        if (last !== ctx.shown()) ctx.show(last);
        // (Short: one line for many of the same kind, every failure in full.)
        const said = done.length > 6 ? `${done.slice(0, 5).join(' ')} …and ${done.length - 5} more.` : done.join(' ');
        return failed.length ? `${done.length} of ${edits.length} edits made, ${failed.length} failed (redo only those):\n${failed.join('\n')}\nMade: ${said}` : `${plural(edits.length, 'edit')} made. ${said}`;
      }
    },
    {
      name: 'set_range',
      title: 'Fill cells',
      ...d,
      description:
        'Write a whole block of cells in one call: `values` (rows of cells, filled right and down from the range’s first cell) or `formula` (one formula filled through the range, references moving as in a fill-down). Each cell is what a person would type: a number, text, a date, or a formula starting with =. null leaves a cell as it is; "" clears it. The cells keep their look. The result names any formula that shows an error, so there is no need to read the range back.',
      input_schema: { type: 'object', properties: { ...setProps, ...sheetProp }, required: ['range'] },
      run: one('set')
    },
    {
      name: 'format_range',
      title: 'Format cells',
      ...d,
      description:
        'Style cells so the sheet looks finished, a whole table in one call: give one range with its look, or `formats`, a list of them (header row, number columns, borders…) applied in order as one undo step. Bold, italic, underline, colours, font and size, alignment, wrap, number format with decimals (or an Excel format code), borders, merging, column width and row height. Only what you give changes.',
      input_schema: { type: 'object', properties: { ...formatProps, formats: { type: 'array', description: 'Several ranges at once: [{range: "A1:E1", bold: true, bg: "#1f3864", color: "#ffffff"}, {range: "C2:D11", format: "currency"}, {range: "A1:E11", borders: "all"}]', items: { type: 'object', properties: formatProps, required: ['range'] } }, ...sheetProp } },
      run(p) {
        const list: any[] = [...(p?.range ? [p] : []), ...(Array.isArray(p?.formats) ? p.formats : [])];
        if (!list.length) throw new Error('Give `range` with its look, or `formats`: a list of {range, …}.');
        return change(p.sheet, (wb, idx) => {
          for (const f of list) wb = OPS.format(wb, idx, f).wb;
          return { wb, text: `Formatted ${list.map((f) => String(f.range)).join(', ')}.` };
        });
      }
    },
    {
      name: 'insert_rows',
      title: 'Insert rows',
      ...d,
      description: 'Insert empty rows at a row number (what is there moves down). Formulas, merged cells and row heights follow.',
      input_schema: { type: 'object', properties: { at: { type: 'integer', description: 'Row number, from 1' }, count: { type: 'integer', description: 'How many (default 1)' }, ...sheetProp }, required: ['at'] },
      run: one('insert_rows')
    },
    {
      name: 'delete_rows',
      title: 'Delete rows',
      ...d,
      description: 'Delete whole rows, starting at a row number. Formulas that pointed at them show #REF!; the others follow.',
      input_schema: { type: 'object', properties: { at: { type: 'integer', description: 'First row to delete, from 1' }, count: { type: 'integer', description: 'How many (default 1)' }, ...sheetProp }, required: ['at'] },
      run: one('delete_rows')
    },
    {
      name: 'insert_columns',
      title: 'Insert columns',
      ...d,
      description: 'Insert empty columns at a column letter (what is there moves right). Formulas, merged cells and column widths follow.',
      input_schema: { type: 'object', properties: { at: { type: 'string', description: 'Column letter, e.g. "C"' }, count: { type: 'integer', description: 'How many (default 1)' }, ...sheetProp }, required: ['at'] },
      run: one('insert_columns')
    },
    {
      name: 'delete_columns',
      title: 'Delete columns',
      ...d,
      description: 'Delete whole columns, starting at a column letter. Formulas that pointed at them show #REF!; the others follow.',
      input_schema: { type: 'object', properties: { at: { type: 'string', description: 'First column to delete, e.g. "C"' }, count: { type: 'integer', description: 'How many (default 1)' }, ...sheetProp }, required: ['at'] },
      run: one('delete_columns')
    },
    {
      name: 'find_replace',
      title: 'Find and replace',
      ...d,
      description: 'Replace text in every cell that holds it, in one call: the whole sheet or one range. Formulas are left alone unless in_formulas is true. Returns how many matches were replaced in how many cells.',
      input_schema: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' }, range: { type: 'string', description: 'Only inside this range (default: the whole sheet)' }, match_case: { type: 'boolean' }, whole_cell: { type: 'boolean', description: 'Only cells whose whole content is `find`' }, in_formulas: { type: 'boolean' }, ...sheetProp }, required: ['find', 'replace'] },
      run: one('find_replace')
    },
    {
      name: 'sort_range',
      title: 'Sort rows',
      ...d,
      description: 'Sort a table’s rows by one or more columns. The first row of the range is kept as the header unless header is false. Without a range, the whole used range is sorted.',
      input_schema: {
        type: 'object',
        properties: { range: { type: 'string' }, by: { type: ['string', 'array'], description: 'A column letter ("C"), or [{column: "C", descending: true}, {column: "A"}]' }, descending: { type: 'boolean' }, header: { type: 'boolean', description: 'The first row is a header (default true)' }, ...sheetProp },
        required: ['by']
      },
      run: one('sort')
    },
    {
      name: 'filter_range',
      title: 'Filter rows',
      ...d,
      description: 'Show only the rows of a table that match, by one column: `keep` (the values to show) or `where` ({type: gt|lt|gte|lte|between|eq|neq|contains|notContains|startsWith|empty|notEmpty, a, b}). Nothing is deleted: the other rows are hidden. clear: true shows every row again.',
      input_schema: {
        type: 'object',
        properties: { column: { type: 'string', description: 'Column letter' }, keep: { type: 'array', items: { type: 'string' } }, where: { type: 'object', properties: { type: { type: 'string' }, a: { type: 'string' }, b: { type: 'string' } } }, range: { type: 'string', description: 'The table with its header row (default: the used range)' }, clear: { type: 'boolean' }, ...sheetProp }
      },
      run: one('filter')
    },
    {
      name: 'read_range',
      title: 'Read cells',
      tags: ['spreadsheet', 'sheet'],
      description: 'Read cells as a grid, with each cell’s shown value and, for formulas, the formula itself ("value  ⟨=formula⟩"). read_document already gives every sheet this way: use this for a sheet too big for it, or one range again.',
      input_schema: { type: 'object', properties: { range: { type: 'string', description: 'e.g. "A1:F30"' }, ...sheetProp }, required: ['range'] },
      run: ({ range, sheet }) => {
        const wb = ctx.get();
        const idx = sheetIndex(wb, sheet, ctx.shown());
        return gridText(wb, idx, parseRange(range, wb.sheets[idx]));
      }
    },
    {
      name: 'describe_sheet',
      title: 'Read the sheet’s layout',
      tags: ['spreadsheet', 'sheet'],
      description: 'The sheet’s structure: used range, frozen panes, merges, column widths, charts and conditional formats, and the styles in use (so new formatting matches what is there).',
      input_schema: { type: 'object', properties: { ...sheetProp } },
      run: ({ sheet }) => {
        const wb = ctx.get();
        const sh = wb.sheets[sheetIndex(wb, sheet, ctx.shown())];
        const u = usedRange(sh);
        const styles = new Map<string, number>();
        for (const c of Object.values(sh.cells)) if (c.s) styles.set(JSON.stringify(c.s), (styles.get(JSON.stringify(c.s)) || 0) + 1);
        return [
          `Sheet "${sh.name}": used A1:${addr(Math.max(0, u.rows - 1), Math.max(0, u.cols - 1))}; frozen ${sh.freeze.rows} row(s), ${sh.freeze.cols} col(s).`,
          sh.merges?.length ? `Merged: ${sh.merges.map(rangeName).join(', ')}` : '',
          Object.keys(sh.colW).length ? `Column widths (px): ${Object.entries(sh.colW).map(([c, w]) => `${colName(Number(c))}=${w}`).join(', ')}` : '',
          sh.charts?.length ? `Charts: ${sh.charts.map((c) => `${c.id} ${c.type} of ${rangeName(c.range)}${c.title ? ` “${c.title}”` : ''}`).join('; ')}` : '',
          sh.condRules?.length ? `Conditional formats: ${sh.condRules.map((r) => `${r.type} on ${rangeName(r.range)}`).join('; ')}` : '',
          styles.size ? `Styles in use (count): ${[...styles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} ×${n}`).join('; ')}` : 'No cell styles yet.'
        ]
          .filter(Boolean)
          .join('\n');
      }
    },
    {
      name: 'select_range',
      title: 'Select cells',
      tags: ['spreadsheet', 'sheet'],
      effect: 'read',
      description: 'Select a cell or range so the person sees it.',
      input_schema: { type: 'object', properties: { range: { type: 'string' }, ...sheetProp }, required: ['range'] },
      run: ({ range, sheet }) => {
        const wb = ctx.get();
        const idx = sheetIndex(wb, sheet, ctx.shown());
        if (idx !== ctx.shown()) ctx.show(idx);
        ctx.select?.(parseRange(range, wb.sheets[idx]));
        return `Selected ${range}.`;
      }
    },
    {
      name: 'freeze',
      title: 'Freeze rows and columns',
      tags: ['spreadsheet', 'sheet'],
      description: 'Freeze header rows and/or label columns so they stay visible while scrolling (0 to unfreeze).',
      input_schema: { type: 'object', properties: { rows: { type: 'integer' }, cols: { type: 'integer' }, ...sheetProp } },
      run: one('freeze')
    },
    {
      name: 'add_chart',
      title: 'Add a chart',
      tags: ['spreadsheet', 'sheet', 'chart'],
      description: 'Add a chart over the sheet from a data range (first row = series names, first column = category labels by default). Types: column, bar, line, area, pie, doughnut, scatter. Placed beside the data unless x/y (pixels over the grid) are given.',
      input_schema: {
        type: 'object',
        properties: { type: { type: 'string', enum: ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter'] }, range: { type: 'string' }, title: { type: 'string' }, legend: { type: 'string', enum: ['right', 'bottom', 'top', 'none'] }, stacked: { type: 'boolean' }, show_values: { type: 'boolean' }, series_by: { type: 'string', enum: ['cols', 'rows'] }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, ...sheetProp },
        required: ['type', 'range']
      },
      run: one('chart')
    },
    {
      name: 'add_conditional_format',
      title: 'Add a highlight rule',
      tags: ['spreadsheet', 'sheet'],
      description: 'Highlight cells by rule: gt/lt/gte/lte/eq/neq/between (a, b), contains/startsWith (a), dup/unique, top/bottom (n), aboveAvg/belowAvg, scale (2–3 colours low→high), bars (data bars, one colour), formula (a, e.g. "=B2>C2").',
      input_schema: {
        type: 'object',
        properties: { range: { type: 'string' }, type: { type: 'string', enum: ['gt', 'lt', 'gte', 'lte', 'between', 'eq', 'neq', 'contains', 'notContains', 'startsWith', 'empty', 'notEmpty', 'dup', 'unique', 'top', 'bottom', 'aboveAvg', 'belowAvg', 'scale', 'bars', 'formula'] }, a: { type: 'string' }, b: { type: 'string' }, n: { type: 'integer' }, bg: { type: 'string' }, color: { type: 'string' }, bold: { type: 'boolean' }, colors: { type: 'array', items: { type: 'string' } }, ...sheetProp },
        required: ['range', 'type']
      },
      run: one('conditional_format')
    }
  ];
}
