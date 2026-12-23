import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { Workbook, Sheet, Cell, CellStyle, BookSource, newSheet, key, parseKey, Calc, usedRange, DEFAULT_COL_W, DEFAULT_ROW_H, DEFAULT_FONT, Border, Range, CondRule } from './model';
import { FormulaError, colIndex, parseAddr, addr } from './formula';
import { chartData, chartSvg, chartPng } from './chart';
import { fmtFromCode, codeFromFmt, hexToArgb, themeColors, colorHex, borderStyle, defaultFont, BUILT_IN_FORMATS } from './xlsxStyle';
import { patchXlsx, patchable, sheetSig, colWidthUnits } from './xlsxPatch';

/** Kea-only sheet features (live charts, rule details) live in a very hidden sheet with this name. */
const DATA_SHEET = '_kea_data';
const rangeRef = (g: Range) => `${addr(g.r1, g.c1)}:${addr(g.r2, g.c2)}`;
const readBorder = (b: any, theme: string[]): Border | undefined => (b?.style ? { style: borderStyle(b.style), color: colorHex(b.color, theme) } : undefined);
const writeBorder = (b?: Border) => (b ? { style: b.style as any, color: b.color ? { argb: hexToArgb(b.color) } : undefined } : undefined);

/**
 * A style from the file (a cell's, a row's or a column's) as Kea's. Colours come as plain RGB (Google Sheets), as a
 * theme colour with a tint (Excel) or from the old palette; all three are read (xlsxStyle.ts). The font's name and
 * size are kept only where they differ from the file's own default.
 */
function readStyle(st: any, theme: string[], font: BookSource['font']): CellStyle {
  const s: CellStyle = {};
  if (!st) return s;
  const f: any = st.font;
  if (f) {
    if (f.bold) s.b = true;
    if (f.italic) s.i = true;
    if (f.underline && f.underline !== 'none') s.u = true;
    if (f.strike) s.s = true;
    const col = colorHex(f.color, theme);
    if (col && col !== '#000000') s.color = col;
    if (f.size && f.size !== font.size) s.size = f.size;
    if (f.name && f.name !== font.name) s.font = f.name;
  }
  const fill: any = st.fill;
  if (fill?.type === 'pattern' && fill.pattern === 'solid') {
    const bg = colorHex(fill.fgColor, theme);
    if (bg && bg !== '#ffffff') s.bg = bg;
  }
  const al: any = st.alignment;
  if (al?.horizontal === 'center' || al?.horizontal === 'right' || al?.horizontal === 'left') s.align = al.horizontal;
  if (al?.vertical === 'top' || al?.vertical === 'middle') s.valign = al.vertical;
  if (al?.wrapText) s.wrap = true;
  Object.assign(s, fmtFromCode(st.numFmt));
  const bd: any = st.border;
  if (bd) {
    const t = readBorder(bd.top, theme),
      b = readBorder(bd.bottom, theme),
      l = readBorder(bd.left, theme),
      r = readBorder(bd.right, theme);
    if (t) s.bt = t;
    if (b) s.bb = b;
    if (l) s.bl = l;
    if (r) s.br = r;
  }
  return s;
}

/** A Kea style onto a cell, row or column of the file being written. `font`: the workbook's default font. */
function applyStyle(to: any, s: CellStyle, font: BookSource['font']) {
  if (s.b || s.i || s.u || s.s || s.color || s.size || s.font || font.name !== DEFAULT_FONT.name || font.size !== DEFAULT_FONT.size) {
    to.font = {
      bold: s.b || undefined,
      italic: s.i || undefined,
      underline: s.u || undefined,
      strike: s.s || undefined,
      color: s.color ? { argb: hexToArgb(s.color) } : undefined,
      size: s.size || font.size,
      name: s.font || font.name
    };
  }
  if (s.bg) to.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(s.bg) } };
  if (s.align || s.wrap || s.valign) to.alignment = { horizontal: s.align, vertical: s.valign, wrapText: s.wrap || undefined };
  const code = codeFromFmt(s);
  if (code) to.numFmt = code;
  if (s.bt || s.bb || s.bl || s.br) to.border = { top: writeBorder(s.bt), bottom: writeBorder(s.bb), left: writeBorder(s.bl), right: writeBorder(s.br) } as any;
}

/**
 * The file as the Excel library should parse it, and its default font. Excel names its own currency and accounting
 * formats by number only and the library doesn't know them (the cells came out with no format), so their codes are
 * added to the copy that is parsed. The original bytes are what Kea keeps and saves into.
 */
async function prepare(bytes: Uint8Array): Promise<{ bytes: Uint8Array; font: BookSource['font'] }> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const xml = (await zip.file('xl/styles.xml')?.async('string')) || '';
    const font = defaultFont(xml);
    const xfs = /<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(xml)?.[0] || '';
    const need = Object.keys(BUILT_IN_FORMATS).filter((id) => xfs.includes(`numFmtId="${id}"`) && !new RegExp(`<numFmt\\b[^>]*\\bnumFmtId="${id}"`).test(xml));
    if (!need.length) return { bytes, font };
    const defs = need.map((id) => `<numFmt numFmtId="${id}" formatCode="${BUILT_IN_FORMATS[+id].replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"/>`).join('');
    const bare = xml.replace(/<numFmts\b[^>]*\/>/, '');
    const out = /<numFmts\b[^>]*>/.test(bare) ? bare.replace(/<numFmts\b[^>]*>/, (m) => m + defs) : bare.replace(/<styleSheet\b[^>]*>/, (m) => `${m}<numFmts count="${need.length}">${defs}</numFmts>`);
    zip.file('xl/styles.xml', out);
    return { bytes: await zip.generateAsync({ type: 'uint8array' }), font };
  } catch {
    return { bytes, font: DEFAULT_FONT };
  }
}
import { extOf } from '../../lib/fileTypes';
import { bytesToText, textToBytes } from '../../lib/util';
import { LEGACY } from '../../lib/legacy';
import { readCsvSheet } from './csv';
export { parseCsv, writeCsv } from './csv';

const excelDateToSerial = (d: Date) => d.getTime() / 86400000 + 25569;

// ---------- Reading ----------
export async function readWorkbook(name: string, bytes: Uint8Array): Promise<Workbook> {
  const ext = extOf(name);
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return { sheets: [readCsvSheet(bytes, ext === 'tsv' ? '\t' : undefined, name)] };
  if (ext === 'xlsx' || ext === 'xlsm') {
    try {
      const { sheets, font } = await readXlsx(bytes);
      // (An .xlsm is saved as .xlsx without its macros, so it is written again from the model, not patched.)
      return ext === 'xlsx' ? { sheets, source: { bytes, sheetIds: sheets.map((s) => s.id), sigs: sheets.map((s) => sheetSig(s)), font } } : { sheets };
    } catch (err) {
      console.warn('ExcelJS failed, falling back to SheetJS', err);
    }
  }
  return readWithSheetJs(bytes);
}

async function readXlsx(raw: Uint8Array): Promise<{ sheets: Sheet[]; font: BookSource['font'] }> {
  const wb = new ExcelJS.Workbook();
  const { bytes, font } = await prepare(raw);
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const theme = themeColors((wb as any)._themes?.theme1);
  const sheets: Sheet[] = [];
  // Kea's own data for each sheet, if the file was saved by Kea.
  let extra: Record<string, any> = {};
  const dataWs = wb.getWorksheet(DATA_SHEET) || wb.getWorksheet(LEGACY.sheetData);
  if (dataWs) {
    let json = '';
    dataWs.eachRow((row) => (json += String(row.getCell(1).value ?? '')));
    try {
      extra = JSON.parse(json).sheets || {};
    } catch {}
  }
  wb.eachSheet((ws) => {
    if (ws.name === DATA_SHEET || ws.name === LEGACY.sheetData) return;
    const sheet = newSheet(ws.name);
    const validations: NonNullable<Sheet['validations']> = [];
    // Every row and cell the file has, also the ones that hold only a look (a filled or boxed cell with nothing in it:
    // the library's own loops skip those, which lost banding, input boxes and the lines under totals).
    for (const row of ((ws as any)._rows || []) as any[]) {
      if (!row) continue;
      const rn: number = row.number;
      if (row.hidden) (sheet.hiddenRows ||= {})[rn - 1] = true;
      if (row.height && Math.abs(row.height - 15) > 0.5) sheet.rowH[rn - 1] = Math.round((row.height * 4) / 3);
      const rs = readStyle(row.style, theme, font);
      if (Object.keys(rs).length) (sheet.rowS ||= {})[rn - 1] = rs;
      for (const cell of (row._cells || []) as any[]) {
        if (!cell) continue;
        const cn: number = cell.col;
        const c: Cell = {};
        const v: any = cell.value;
        switch (cell.type) {
          case ExcelJS.ValueType.Number:
            c.v = v;
            break;
          case ExcelJS.ValueType.String:
          case ExcelJS.ValueType.SharedString:
            c.v = String(v);
            break;
          case ExcelJS.ValueType.Boolean:
            c.v = !!v;
            break;
          case ExcelJS.ValueType.Date:
            c.v = excelDateToSerial(v);
            break;
          case ExcelJS.ValueType.RichText:
            c.v = (v.richText || []).map((t: any) => t.text).join('');
            break;
          case ExcelJS.ValueType.Hyperlink:
            c.v = typeof v.text === 'string' ? v.text : v.text?.richText?.map((t: any) => t.text).join('') || v.hyperlink;
            break;
          case ExcelJS.ValueType.Formula: {
            const f = (cell as any).formula || v.formula;
            if (f) c.f = String(f).replace(/^=/, '');
            // An array formula (Google's ARRAYFORMULA, UNIQUE, FILTER…): its range, settled in settleArrays below.
            if (f && v.shareType === 'array' && typeof v.ref === 'string' && v.ref.includes(':')) c.arr = v.ref.replace(/\$/g, '');
            else {
              const res = v.result;
              c.v = res instanceof Date ? excelDateToSerial(res) : typeof res === 'object' ? null : res;
            }
            break;
          }
          case ExcelJS.ValueType.Error:
            c.v = v?.error || '#N/A';
            break;
          case ExcelJS.ValueType.Merge:
            continue;
        }
        const s = readStyle(cell.style, theme, font);
        if (cell.type === ExcelJS.ValueType.Date && !s.fmt) s.fmt = 'date';
        // Dropdown lists from Excel (one rule per cell; merged with neighbours below).
        const dv: any = (cell as any).dataValidation;
        if (dv?.type === 'list' && dv.formulae?.[0]) {
          const f = String(dv.formulae[0]);
          const values = f.startsWith('"') ? f.replace(/^"|"$/g, '').split(',').map((x: string) => x.trim()) : undefined;
          const last = validations[validations.length - 1];
          const same = last && JSON.stringify(last.values) === JSON.stringify(values) && last.source === (values ? undefined : f) && last.range.c1 === cn - 1 && last.range.r2 === rn - 2;
          if (same) last.range.r2 = rn - 1;
          else validations.push({ id: `x${rn}_${cn}`, range: { r1: rn - 1, c1: cn - 1, r2: rn - 1, c2: cn - 1 }, type: 'list', values, source: values ? undefined : f.replace(/\$/g, ''), strict: dv.errorStyle !== 'warning' && dv.errorStyle !== 'information' });
        }
        if (Object.keys(s).length) c.s = s;
        if (c.v !== undefined || c.f !== undefined || c.s) sheet.cells[key(rn - 1, cn - 1)] = c;
      }
    }
    // Google Sheets gives its own default column width (12.63, its 100 pixels): widths are read against it, so a
    // column is as wide beside the others as it is in Google Sheets. Excel's are in its character units.
    const dcw = Number((ws as any).properties?.defaultColWidth);
    if (dcw > 0) sheet.colUnit = DEFAULT_COL_W / dcw;
    (ws.columns || []).forEach((col: any, i: number) => {
      if (col?.width && Math.abs(col.width - (dcw > 0 ? dcw : 8.43)) > 0.3) sheet.colW[i] = Math.max(24, Math.round(sheet.colUnit ? col.width * sheet.colUnit : col.width * 7 + 5));
      const cs = readStyle(col?.style, theme, font);
      if (Object.keys(cs).length) (sheet.colS ||= {})[i] = cs;
    });
    const view: any = ws.views?.[0];
    if (view?.state === 'frozen') sheet.freeze = { rows: view.ySplit || 0, cols: view.xSplit || 0 };
    if (view?.showGridLines === false) sheet.gridlines = false;
    if (validations.length) sheet.validations = validations;
    const af: any = (ws as any).autoFilter;
    const afRef = typeof af === 'string' ? af : af?.from && af?.to ? `${typeof af.from === 'string' ? af.from : addr(af.from.row - 1, af.from.column - 1)}:${typeof af.to === 'string' ? af.to : addr(af.to.row - 1, af.to.column - 1)}` : null;
    if (afRef) {
      const [a, b] = afRef.replace(/\$/g, '').split(':').map(parseAddr);
      if (a && b) sheet.filter = { range: { r1: a.r, c1: a.c, r2: b.r, c2: b.c }, cols: {} };
    }
    // Conditional formatting written by Excel (the common rule types).
    const cfs: any[] = (ws as any).conditionalFormattings || [];
    const rules: CondRule[] = [];
    for (const cfm of cfs) {
      const [a, b] = String(cfm.ref || '').split(' ')[0].replace(/\$/g, '').split(':').map(parseAddr);
      if (!a) continue;
      const range = { r1: a.r, c1: a.c, r2: (b || a).r, c2: (b || a).c };
      for (const r of cfm.rules || []) {
        const style = { bg: colorHex(r.style?.fill?.bgColor, theme) || colorHex(r.style?.fill?.fgColor, theme), color: colorHex(r.style?.font?.color, theme), b: r.style?.font?.bold || undefined };
        const id = `x${rules.length}`;
        if (r.type === 'cellIs') {
          const op: Record<string, CondRule['type']> = { greaterThan: 'gt', lessThan: 'lt', greaterThanOrEqual: 'gte', lessThanOrEqual: 'lte', equal: 'eq', notEqual: 'neq', between: 'between' };
          if (op[r.operator]) rules.push({ id, range, type: op[r.operator], a: String(r.formulae?.[0] ?? '').replace(/^"|"$/g, ''), b: r.formulae?.[1] !== undefined ? String(r.formulae[1]) : undefined, style });
        } else if (r.type === 'colorScale') rules.push({ id, range, type: 'scale', colors: (r.color || []).map((c: any) => colorHex(c, theme) || '#ffffff') });
        else if (r.type === 'dataBar') rules.push({ id, range, type: 'bars', colors: [colorHex(r.color, theme) || '#638ec6'] });
        else if (r.type === 'expression' && r.formulae?.[0]) rules.push({ id, range, type: 'formula', a: String(r.formulae[0]), style });
        else if (r.type === 'top10') rules.push({ id, range, type: r.bottom ? 'bottom' : 'top', n: r.rank || 10, style });
        else if (r.type === 'aboveAverage') rules.push({ id, range, type: r.aboveAverage === false ? 'belowAvg' : 'aboveAvg', style });
        else if (r.type === 'containsText' && r.text) rules.push({ id, range, type: r.operator === 'notContains' ? 'notContains' : 'contains', a: r.text, style });
      }
    }
    if (rules.length) sheet.condRules = rules;
    // Kea's own copy wins: it has live charts and the exact rule settings.
    const x = extra[ws.name];
    if (x) {
      if (x.charts) sheet.charts = x.charts;
      if (x.validations) sheet.validations = x.validations;
      if (x.condRules) sheet.condRules = x.condRules;
      if ('filter' in x) sheet.filter = x.filter;
      if (x.gridlines === false) sheet.gridlines = false;
    }
    const merges: string[] = (ws as any).model?.merges || [];
    if (merges.length) {
      sheet.merges = merges
        .map((m) => {
          const [a, b] = m.split(':').map(parseAddr);
          return a && b ? { r1: a.r, c1: a.c, r2: b.r, c2: b.c } : null;
        })
        .filter(Boolean) as any;
      // Lines round a merged block are on its edge cells in the file; Kea draws the block from its first cell.
      for (const m of sheet.merges!) {
        const first = sheet.cells[key(m.r1, m.c1)];
        const right = m.c2 > m.c1 ? readBorder((ws.getCell(m.r1 + 1, m.c2 + 1) as any).border?.right, theme) : undefined;
        const bottom = m.r2 > m.r1 ? readBorder((ws.getCell(m.r2 + 1, m.c1 + 1) as any).border?.bottom, theme) : undefined;
        if (first && (right || bottom)) first.s = { ...first.s, ...(right ? { br: right } : {}), ...(bottom ? { bb: bottom } : {}) };
      }
    }
    sheets.push(sheet);
  });
  if (!sheets.length) sheets.push(newSheet('Sheet1'));
  settleArrays({ sheets });
  return { sheets, font };
}

/**
 * The cells an array formula fills come in the file as plain values (what the formula showed when it was saved). Kea
 * spills the formula into them itself, so they're cleared, or they'd block it (#SPILL!) and never update. Where Kea
 * can't spill the formula (a function it doesn't have), they're kept, and the formula is written back as an array
 * formula over its old range so Google Sheets and Excel fill them again. (Kea 0.129; reported by the owner.)
 */
export function settleArrays(wb: Workbook) {
  for (const sheet of wb.sheets) {
    const anchors = Object.entries(sheet.cells).filter(([, c]) => c.f !== undefined && c.arr);
    if (!anchors.length) continue;
    const held: Record<string, Cell> = {};
    for (const [k, c] of anchors) {
      const [a, b] = c.arr!.split(':').map(parseAddr);
      const { r, c: col } = parseKey(k);
      if (!a || !b || a.r !== r || a.c !== col || (b.r - a.r + 1) * (b.c - a.c + 1) > 100000) continue;
      for (let rr = a.r; rr <= b.r; rr++)
        for (let cc = a.c; cc <= b.c; cc++) {
          const kk = key(rr, cc);
          const cell = sheet.cells[kk];
          if (kk === k || !cell || cell.f !== undefined) continue;
          held[kk] = cell;
          delete sheet.cells[kk];
        }
    }
    const calc = new Calc(wb);
    for (const [k] of anchors) {
      const { r, c } = parseKey(k);
      calc.value(sheet, r, c);
    }
    const filled = new Set<string>();
    for (const [k] of anchors) {
      const { r, c } = parseKey(k);
      const area = calc.spillAreas.get(`${sheet.id}|${r},${c}`);
      if (!area) continue;
      for (let i = 0; i < area.rows; i++) for (let j = 0; j < area.cols; j++) filled.add(key(r + i, c + j));
      delete sheet.cells[k].arr; // Kea spills it: the range is Kea's own from here on.
    }
    // Not filled by Kea (it can't work the formula out): the values from the file stay, with their formatting.
    for (const [kk, cell] of Object.entries(held)) {
      if (!filled.has(kk)) sheet.cells[kk] = cell;
      else if (cell.s) sheet.cells[kk] = { s: cell.s };
    }
  }
}

function readWithSheetJs(bytes: Uint8Array): Workbook {
  const wb = XLSX.read(bytes, { type: 'array', cellFormula: true, cellNF: true, cellDates: false });
  const sheets: Sheet[] = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const sheet = newSheet(name);
    for (const a in ws) {
      if (a[0] === '!') continue;
      const p = parseAddr(a);
      if (!p) continue;
      const src: any = ws[a];
      const c: Cell = {};
      if (src.f) c.f = src.f;
      else if (src.t === 'n') c.v = src.v;
      else if (src.t === 'b') c.v = !!src.v;
      else if (src.t === 'e') c.v = src.w || '#N/A';
      else if (src.t === 'd') c.v = excelDateToSerial(new Date(src.v));
      else if (src.v !== undefined && src.v !== '') c.v = String(src.v);
      const fmt = fmtFromCode(src.z);
      if (Object.keys(fmt).length) c.s = fmt;
      if (c.v !== undefined || c.f !== undefined) sheet.cells[key(p.r, p.c)] = c;
    }
    (ws['!cols'] || []).forEach((col: any, i: number) => {
      if (col?.wpx) sheet.colW[i] = Math.round(col.wpx);
      else if (col?.wch) sheet.colW[i] = Math.round(col.wch * 7 + 5);
    });
    (ws['!merges'] || []).forEach((m: any) => {
      (sheet.merges ||= []).push({ r1: m.s.r, c1: m.s.c, r2: m.e.r, c2: m.e.c });
    });
    return sheet;
  });
  return { sheets: sheets.length ? sheets : [newSheet('Sheet1')] };
}

// ---------- Writing ----------
/**
 * The workbook as an .xlsx file. One that was read from an .xlsx is saved into that file: only the cells, widths,
 * heights, merges and frozen panes that changed are rewritten, and everything else in it stays exactly as it was
 * (xlsxPatch.ts). A new workbook, or one changed in a way that can't be patched (savesInPlace), is written whole.
 */
export async function writeXlsx(wb: Workbook): Promise<Uint8Array> {
  if (wb.source && patchable(wb)) {
    try {
      const out = await patchXlsx(wb, { sheets: (await readXlsx(wb.source.bytes)).sheets });
      if (out) return out;
    } catch (err) {
      console.warn('Could not save into the original file; writing it whole', err);
    }
  }
  return rebuildXlsx(wb);
}

/** True when saving keeps everything the file holds, also what Kea doesn't show (pictures, charts, pivot tables…). */
export const savesInPlace = (wb: Workbook) => !!wb.source && patchable(wb);

async function rebuildXlsx(wb: Workbook): Promise<Uint8Array> {
  const font = wb.source?.font || DEFAULT_FONT;
  const calc = new Calc(wb);
  const out = new ExcelJS.Workbook();
  out.creator = 'Kea';
  out.created = new Date();
  const extra: Record<string, any> = {};
  for (const sheet of wb.sheets) {
    const frozen = sheet.freeze.rows || sheet.freeze.cols;
    const ws = out.addWorksheet(sheet.name.slice(0, 31), {
      views: frozen ? [{ state: 'frozen', xSplit: sheet.freeze.cols, ySplit: sheet.freeze.rows, showGridLines: sheet.gridlines !== false }] : sheet.gridlines === false ? [{ showGridLines: false } as any] : undefined
    });
    // (Rows' and columns' own looks first: a cell made after them starts with its row's or column's.)
    for (const c in sheet.colS || {}) applyStyle(ws.getColumn(+c + 1), sheet.colS![c], font);
    for (const r in sheet.rowS || {}) applyStyle(ws.getRow(+r + 1), sheet.rowS![r], font);
    for (const k in sheet.cells) {
      const { r, c } = parseKey(k);
      const src = sheet.cells[k];
      const cell = ws.getCell(r + 1, c + 1);
      if (src.f !== undefined) {
        const res = calc.value(sheet, r, c);
        const result = res instanceof FormulaError ? undefined : (res as any);
        // A formula that fills a range (Kea spills it, or the file said so) goes back as an array formula, with what it
        // shows in the cells it fills, the way Google Sheets and Excel write it. A plain formula there gets #VALUE! or
        // #REF! in Google Sheets and its range turns into numbers that never update. (Kea 0.129.)
        const area = calc.spillAreas.get(`${sheet.id}|${r},${c}`);
        const ref = area ? rangeRef({ r1: r, c1: c, r2: r + area.rows - 1, c2: c + area.cols - 1 }) : src.arr;
        if (area)
          for (let i = 0; i < area.rows; i++)
            for (let j = 0; j < area.cols; j++) {
              if (!i && !j) continue;
              const v = calc.value(sheet, r + i, c + j);
              if (v !== null && !(v instanceof FormulaError)) ws.getCell(r + i + 1, c + j + 1).value = v as any;
            }
        cell.value = (ref ? { formula: src.f, result, shareType: 'array', ref } : { formula: src.f, result }) as any;
      } else if (src.v !== undefined && src.v !== null) {
        cell.value = src.v as any;
      }
      // (A cell's own look replaces its row's or column's whole; one with none keeps theirs, or the default font.)
      if (src.s) {
        cell.style = {};
        applyStyle(cell, src.s, font);
      } else if (!sheet.rowS?.[r] && !sheet.colS?.[c]) applyStyle(cell, {}, font);
    }
    // Hidden rows (filters), the filter range itself, and dropdowns.
    for (const r in sheet.hiddenRows || {}) ws.getRow(+r + 1).hidden = true;
    if (sheet.filter) ws.autoFilter = rangeRef(sheet.filter.range);
    for (const v of sheet.validations || []) {
      const cells = (v.range.r2 - v.range.r1 + 1) * (v.range.c2 - v.range.c1 + 1);
      if (cells > 20000) continue;
      const list = v.type === 'checkbox' ? ['TRUE', 'FALSE'] : v.values;
      const dv: any =
        v.type === 'list' || v.type === 'checkbox'
          ? { type: 'list', allowBlank: true, formulae: [list?.length ? `"${list.join(',').replace(/"/g, '""')}"` : (v.source || '').replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')] }
          : v.type === 'number'
            ? { type: 'decimal', allowBlank: true, operator: v.min != null && v.max != null ? 'between' : v.min != null ? 'greaterThanOrEqual' : 'lessThanOrEqual', formulae: [v.min ?? v.max, ...(v.min != null && v.max != null ? [v.max] : [])] }
            : v.type === 'textLength'
              ? { type: 'textLength', allowBlank: true, operator: 'between', formulae: [v.min ?? 0, v.max ?? 32767] }
              : null;
      if (!dv) continue;
      Object.assign(dv, { showErrorMessage: true, errorStyle: v.strict ? 'stop' : 'warning', showInputMessage: !!v.help, prompt: v.help || undefined });
      for (let r = v.range.r1; r <= v.range.r2; r++) for (let c = v.range.c1; c <= v.range.c2; c++) ws.getCell(r + 1, c + 1).dataValidation = dv;
    }
    // Conditional formatting in Excel's own terms.
    for (const rule of sheet.condRules || []) {
      const ref = rangeRef(rule.range);
      const first = addr(rule.range.r1, rule.range.c1);
      const style = { fill: rule.style?.bg ? { type: 'pattern', pattern: 'solid', bgColor: { argb: hexToArgb(rule.style.bg) } } : undefined, font: rule.style?.color || rule.style?.b ? { color: rule.style?.color ? { argb: hexToArgb(rule.style.color) } : undefined, bold: rule.style?.b || undefined } : undefined };
      const q = (s?: string) => (s === undefined || s === '' || isNaN(Number(s)) ? `"${String(s ?? '').replace(/"/g, '""')}"` : s);
      const op: Record<string, string> = { gt: 'greaterThan', lt: 'lessThan', gte: 'greaterThanOrEqual', lte: 'lessThanOrEqual', eq: 'equal', neq: 'notEqual', between: 'between' };
      let r: any = null;
      if (op[rule.type]) r = { type: 'cellIs', operator: op[rule.type], formulae: rule.type === 'between' ? [q(rule.a), q(rule.b)] : [q(rule.a)], style };
      else if (rule.type === 'scale') {
        const cols = rule.colors?.length ? rule.colors : ['#f8696b', '#ffeb84', '#63be7b'];
        r = { type: 'colorScale', cfvo: cols.length >= 3 ? [{ type: 'min' }, { type: 'percentile', value: 50 }, { type: 'max' }] : [{ type: 'min' }, { type: 'max' }], color: cols.map((c) => ({ argb: hexToArgb(c) })) };
      } else if (rule.type === 'bars') r = { type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: hexToArgb(rule.colors?.[0] || '#638ec6') } };
      else if (rule.type === 'top' || rule.type === 'bottom') r = { type: 'top10', rank: rule.n || 10, bottom: rule.type === 'bottom', style };
      else if (rule.type === 'aboveAvg' || rule.type === 'belowAvg') r = { type: 'aboveAverage', aboveAverage: rule.type === 'aboveAvg', style };
      else {
        const abs = `$${ref.replace(':', ':$').replace(/([A-Z]+)(\d+)/g, '$1$$$2')}`;
        const expr: Record<string, string> = {
          contains: `ISNUMBER(SEARCH(${q(rule.a)},${first}))`,
          notContains: `NOT(ISNUMBER(SEARCH(${q(rule.a)},${first})))`,
          startsWith: `LEFT(${first},LEN(${q(rule.a)}))=${q(rule.a)}`,
          empty: `LEN(TRIM(${first}))=0`,
          notEmpty: `LEN(TRIM(${first}))>0`,
          dup: `COUNTIF(${abs},${first})>1`,
          unique: `COUNTIF(${abs},${first})=1`,
          formula: rule.a || 'FALSE'
        };
        if (expr[rule.type]) r = { type: 'expression', formulae: [expr[rule.type]], style };
      }
      if (r) {
        try {
          ws.addConditionalFormatting({ ref, rules: [{ priority: 1, ...r }] } as any);
        } catch {}
      }
    }
    // Charts: a picture Excel can show, plus the live chart in Kea's data.
    for (const ch of sheet.charts || []) {
      try {
        const svg = chartSvg(ch, chartData(ch, sheet, calc), ch.w, ch.h, 'light');
        const png = await chartPng(svg, ch.w, ch.h);
        const id = out.addImage({ buffer: png as any, extension: 'png' });
        let col = 0,
          x = 0;
        while (x + (sheet.colW[col] ?? DEFAULT_COL_W) <= ch.x) x += sheet.colW[col++] ?? DEFAULT_COL_W;
        let row = 0,
          y = 0;
        const rh = (r: number) => (sheet.hiddenRows?.[r] ? 0 : sheet.rowH[r] ?? DEFAULT_ROW_H);
        while (row < 1048575 && y + rh(row) <= ch.y) y += rh(row++);
        ws.addImage(id, { tl: { col: col + (ch.x - x) / (sheet.colW[col] ?? DEFAULT_COL_W), row: row + (ch.y - y) / (sheet.rowH[row] ?? DEFAULT_ROW_H) } as any, ext: { width: ch.w, height: ch.h } });
      } catch (err) {
        console.warn('chart image', (err as any)?.name, (err as any)?.message, err);
      }
    }
    if (sheet.charts?.length || sheet.validations?.length || sheet.condRules?.length || sheet.filter || sheet.gridlines === false) {
      extra[sheet.name.slice(0, 31)] = { charts: sheet.charts, validations: sheet.validations, condRules: sheet.condRules, filter: sheet.filter ?? null, gridlines: sheet.gridlines };
    }
    if (sheet.colUnit) ws.properties.defaultColWidth = DEFAULT_COL_W / sheet.colUnit;
    for (const c in sheet.colW) ws.getColumn(+c + 1).width = colWidthUnits(sheet, sheet.colW[c]);
    for (const r in sheet.rowH) ws.getRow(+r + 1).height = (sheet.rowH[r] * 3) / 4;
    for (const m of sheet.merges || []) {
      try {
        ws.mergeCells(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1);
      } catch {}
    }
  }
  if (Object.keys(extra).length) {
    const ds = out.addWorksheet(DATA_SHEET);
    ds.state = 'veryHidden';
    const json = JSON.stringify({ v: 1, sheets: extra });
    // Cells hold at most 32,767 characters, so long data is split across rows.
    for (let i = 0, row = 1; i < json.length; i += 30000, row++) ds.getCell(row, 1).value = json.slice(i, i + 30000);
  }
  const buf = await out.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export function writeOds(wb: Workbook): Uint8Array {
  const out = XLSX.utils.book_new();
  for (const sheet of wb.sheets) {
    const ws: any = {};
    const { rows, cols } = usedRange(sheet);
    for (const k in sheet.cells) {
      const { r, c } = parseKey(k);
      const src = sheet.cells[k];
      const a = XLSX.utils.encode_cell({ r, c });
      if (src.f !== undefined) ws[a] = { t: 'n', f: src.f };
      else if (typeof src.v === 'number') ws[a] = { t: 'n', v: src.v, z: codeFromFmt(src.s) };
      else if (typeof src.v === 'boolean') ws[a] = { t: 'b', v: src.v };
      else if (src.v !== undefined && src.v !== null) ws[a] = { t: 's', v: String(src.v) };
    }
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, rows - 1), c: Math.max(0, cols - 1) } });
    ws['!cols'] = Array.from({ length: cols }, (_, i) => ({ wpx: sheet.colW[i] || DEFAULT_COL_W }));
    XLSX.utils.book_append_sheet(out, ws, sheet.name.slice(0, 31));
  }
  return new Uint8Array(XLSX.write(out, { type: 'array', bookType: 'ods' }));
}

export { colIndex };
