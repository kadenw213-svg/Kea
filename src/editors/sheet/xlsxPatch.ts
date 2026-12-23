// Saving into the .xlsx file a workbook was read from (Kea 0.197). Kea's model holds what Kea shows and edits; the file
// holds more (pictures, charts, comments, named ranges, pivot tables, rich text, the exact styles, parts other apps
// added). Writing the file again from the model dropped or flattened all of that on every save, which is what "saving
// screws up the formatting" was. So a save now changes the file and nothing else in it:
//
//   - the workbook is compared with a fresh read of the original bytes, cell by cell;
//   - in each sheet's XML only the rows holding a changed cell are rewritten, and in them only the changed cells; a
//     cell whose look didn't change keeps its style number; a look Kea has no style for is added to the END of
//     styles.xml (made from the cell's old style, so what Kea doesn't model stays), which leaves every other number be;
//   - column widths, row heights, merges, frozen panes and the gridlines switch are patched only when they changed;
//   - every other part of the file is carried over byte for byte.
//
// What can't be patched is written whole from the model as before (io.ts rebuildXlsx): sheets added, removed, renamed
// or reordered; rows or columns inserted or deleted (addresses in the parts Kea doesn't read would no longer line up);
// conditional formats, dropdowns, charts, filters or hidden rows changed in Kea. patchable() says which it is, without
// reading anything, so the editor can warn before a save that would drop something (lib/officeLosses.ts).
import JSZip from 'jszip';
import { Workbook, Sheet, Cell, CellStyle, Border, Calc, key, parseKey } from './model';
import { FormulaError, addr, parseAddr } from './formula';
import { codeFromFmt, hexToArgb } from './xlsxStyle';

// ---------- What decides between patching and writing whole ----------
const orNull = (a: any) => (a && (Array.isArray(a) ? a.length : Object.keys(a).length) ? a : null);

/** Everything in a sheet that a save can't patch into the file: when it differs from the file's, the file is written whole. */
export const sheetSig = (s: Sheet) => JSON.stringify([s.name, orNull(s.condRules), orNull(s.validations), orNull(s.charts), s.filter ?? null, orNull(s.hiddenRows), orNull(s.hiddenCols), orNull(s.rowS), orNull(s.colS)]);

/** True when this workbook can be saved into the file it came from. */
export function patchable(wb: Workbook): boolean {
  const src = wb.source;
  if (!src || wb.sheets.length !== src.sheetIds.length) return false;
  return wb.sheets.every((s, i) => s.id === src.sheetIds[i] && !s.shifted && sheetSig(s) === src.sigs[i]);
}

/** A column width in the file's units from Kea's pixels. */
export const colWidthUnits = (sheet: Sheet, px: number) => (sheet.colUnit ? px / sheet.colUnit : Math.max(1, (px - 5) / 7));

// ---------- Small XML helpers (these files are regular: no parser needed, and untouched text must stay as it is) ----------
const esc = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? m[1] ?? m[2] : undefined;
};
/** `tag` (an opening tag's text, with or without its closing > or />) with an attribute set, or removed with null. */
function setAttr(tag: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${name}=(?:"[^"]*"|'[^']*')`);
  if (re.test(tag)) return tag.replace(re, value === null ? '' : ` ${name}="${value}"`);
  if (value === null) return tag;
  const end = /\s*\/?>\s*$/.exec(tag);
  return end ? `${tag.slice(0, end.index)} ${name}="${value}"${end[0].trim()}` : `${tag} ${name}="${value}"`;
}
/** A style with its keys in a fixed order and nothing that means "off", so the same look always compares equal. */
export function canon(s: CellStyle | undefined): string {
  if (!s) return '';
  const side = (b?: Border) => (b ? `${b.style}/${b.color || ''}` : undefined);
  const flat: Record<string, unknown> = { ...s, bt: side(s.bt), bb: side(s.bb), bl: side(s.bl), br: side(s.br) };
  const keys = Object.keys(flat).filter((k) => flat[k] !== undefined && flat[k] !== false && flat[k] !== null && flat[k] !== '').sort();
  return keys.length ? keys.map((k) => `${k}=${flat[k]}`).join(';') : '';
}

// ---------- styles.xml: new styles go on the end ----------
const FONT_ORDER = ['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme'];
const BUILT_IN_IDS: Record<string, number> = { '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '@': 49 };
const GROUPS = {
  font: ['b', 'i', 'u', 's', 'color', 'size', 'font'],
  fill: ['bg'],
  border: ['bt', 'bb', 'bl', 'br'],
  numFmt: ['fmt', 'dp', 'numFmt'],
  align: ['align', 'valign', 'wrap']
} as const;

class Styles {
  private lists: Record<string, { items: string[]; added: string[] }> = {};
  private made = new Map<string, number>();
  changed = false;
  constructor(private xml: string, private font: { name: string; size: number }) {}

  /** The entries of one list (fonts, fills, borders, cellXfs, numFmts), read when first needed. Null: not as expected. */
  private list(name: string, item: string) {
    if (this.lists[name]) return this.lists[name];
    const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(this.xml);
    if (!m) return name === 'numFmts' && !/<numFmts\b/.test(this.xml) ? (this.lists[name] = { items: [], added: [] }) : null;
    const items = m[1].match(new RegExp(`<${item}\\b[^>]*?(?:/>|>[\\s\\S]*?</${item}>)`, 'g')) || [];
    return (this.lists[name] = { items, added: [] });
  }
  private add(name: string, item: string, xml: string): number | null {
    const l = this.list(name, item);
    if (!l) return null;
    let i = l.items.indexOf(xml);
    if (i >= 0) return i;
    i = l.added.indexOf(xml);
    if (i >= 0) return l.items.length + i;
    this.changed = true;
    return l.items.length + l.added.push(xml) - 1;
  }

  private fontXml(base: string, s0: CellStyle, s1: CellStyle): string {
    const inner = /^<font\b[^>]*>([\s\S]*)<\/font>$/.exec(base)?.[1] || '';
    const parts = new Map<string, string>();
    for (const m of inner.matchAll(/<(\w+)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g)) parts.set(m[1], m[0]);
    const flag = (tag: string, on: boolean | undefined) => (on ? parts.set(tag, parts.get(tag) || `<${tag}/>`) : parts.delete(tag));
    flag('b', s1.b);
    flag('i', s1.i);
    flag('strike', s1.s);
    flag('u', s1.u);
    if (s1.size !== s0.size) parts.set('sz', `<sz val="${s1.size ?? this.font.size}"/>`);
    if (s1.color !== s0.color) parts.set('color', s1.color ? `<color rgb="${hexToArgb(s1.color)}"/>` : '<color theme="1"/>');
    if (s1.font !== s0.font) {
      parts.set('name', `<name val="${escAttr(s1.font ?? this.font.name)}"/>`);
      // (The scheme ties the font to the theme's; a font picked by name must not carry it.)
      parts.delete('scheme');
      parts.delete('family');
    }
    const order = [...FONT_ORDER, ...[...parts.keys()].filter((k) => !FONT_ORDER.includes(k))];
    return `<font>${order.map((k) => parts.get(k) || '').join('')}</font>`;
  }
  private borderXml(base: string, s0: CellStyle, s1: CellStyle): string {
    const open = /^<border\b[^>]*?(?=\/?>)/.exec(base)?.[0] || '<border';
    const old = (tag: string) => new RegExp(`<${tag}\\b[^>]*?(?:/>|>[\\s\\S]*?</${tag}>)`).exec(base)?.[0] || `<${tag}/>`;
    const side = (tag: string, a?: Border, b?: Border) => {
      if (canon({ bt: a }) === canon({ bt: b })) return old(tag);
      return b ? `<${tag} style="${b.style}">${b.color ? `<color rgb="${hexToArgb(b.color)}"/>` : '<color auto="1"/>'}</${tag}>` : `<${tag}/>`;
    };
    return `${open}>${side('left', s0.bl, s1.bl)}${side('right', s0.br, s1.br)}${side('top', s0.bt, s1.bt)}${side('bottom', s0.bb, s1.bb)}${old('diagonal')}</border>`;
  }
  private numFmtId(s: CellStyle): number | null {
    const code = codeFromFmt(s);
    if (!code || code === 'General') return 0;
    if (BUILT_IN_IDS[code]) return BUILT_IN_IDS[code];
    const l = this.list('numFmts', 'numFmt');
    if (!l) return null;
    let max = 163;
    for (const f of [...l.items, ...l.added]) {
      const id = Number(attr(f, 'numFmtId'));
      if (unesc(attr(f, 'formatCode') || '') === code) return id;
      if (id > max) max = id;
    }
    this.changed = true;
    l.added.push(`<numFmt numFmtId="${max + 1}" formatCode="${escAttr(code)}"/>`);
    return max + 1;
  }

  /**
   * The number of a style that looks like `s1`, made from style `baseId` (which looks like `s0` to Kea): only the parts
   * that differ between the two are replaced, so anything else the old style had (rotation, indent, protection, a theme
   * colour that wasn't touched) is kept. Null when styles.xml isn't laid out as expected.
   */
  derive(baseId: number, s0: CellStyle, s1: CellStyle): number | null {
    const id = `${baseId}|${canon(s0)}|${canon(s1)}`;
    const hit = this.made.get(id);
    if (hit !== undefined) return hit;
    const xfs = this.list('cellXfs', 'xf');
    const baseXf = xfs && (xfs.items[baseId] || xfs.items[0]);
    if (!xfs || !baseXf) return null;
    const differs = (g: keyof typeof GROUPS) => GROUPS[g].some((k) => canon({ [k]: (s0 as any)[k] } as CellStyle) !== canon({ [k]: (s1 as any)[k] } as CellStyle));
    let open = /^<xf\b[^>]*?\/?>/.exec(baseXf)![0].replace(/\s*\/?>$/, '');
    let inner = /^<xf\b[^>]*>([\s\S]*)<\/xf>$/.exec(baseXf)?.[1] || '';
    if (differs('font')) {
      const fonts = this.list('fonts', 'font');
      const n = fonts && this.add('fonts', 'font', this.fontXml(fonts.items[Number(attr(open, 'fontId')) || 0] || '<font></font>', s0, s1));
      if (n === null) return null;
      open = setAttr(setAttr(open, 'fontId', String(n)), 'applyFont', '1');
    }
    if (differs('fill')) {
      const n = s1.bg ? this.add('fills', 'fill', `<fill><patternFill patternType="solid"><fgColor rgb="${hexToArgb(s1.bg)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
      if (n === null) return null;
      open = setAttr(setAttr(open, 'fillId', String(n)), 'applyFill', '1');
    }
    if (differs('border')) {
      const borders = this.list('borders', 'border');
      const n = borders && this.add('borders', 'border', this.borderXml(borders.items[Number(attr(open, 'borderId')) || 0] || '<border/>', s0, s1));
      if (n === null) return null;
      open = setAttr(setAttr(open, 'borderId', String(n)), 'applyBorder', '1');
    }
    if (differs('numFmt')) {
      const n = this.numFmtId(s1);
      if (n === null) return null;
      open = setAttr(setAttr(open, 'numFmtId', String(n)), 'applyNumberFormat', '1');
    }
    if (differs('align')) {
      const old = /<alignment\b[^>]*\/>/.exec(inner)?.[0];
      let al = (old || '<alignment/>').replace(/\s*\/>$/, '');
      if (s0.align !== s1.align) al = setAttr(al, 'horizontal', s1.align || null);
      if (s0.valign !== s1.valign) al = setAttr(al, 'vertical', s1.valign === 'middle' ? 'center' : s1.valign || null);
      if (!!s0.wrap !== !!s1.wrap) al = setAttr(al, 'wrapText', s1.wrap ? '1' : null);
      const next = al === '<alignment' ? '' : `${al}/>`;
      inner = old ? inner.replace(old, () => next) : next + inner;
      open = setAttr(open, 'applyAlignment', '1');
    }
    const n = this.add('cellXfs', 'xf', inner ? `${open}>${inner}</xf>` : `${open}/>`);
    if (n !== null) this.made.set(id, n);
    return n;
  }

  /** styles.xml with the new entries on the end of their lists. */
  result(): string {
    let xml = this.xml;
    for (const name of Object.keys(this.lists)) {
      const l = this.lists[name];
      if (!l.added.length) continue;
      const count = l.items.length + l.added.length;
      if (!new RegExp(`<${name}\\b`).test(xml)) {
        // (Only numFmts can be missing; it is the first thing in the style sheet.)
        xml = xml.replace(/<styleSheet\b[^>]*>/, (m) => `${m}<${name} count="${count}">${l.added.join('')}</${name}>`);
        continue;
      }
      xml = xml.replace(new RegExp(`<${name}\\b[^>]*>`), (m) => (attr(m, 'count') !== undefined ? setAttr(m, 'count', String(count)) : m)).replace(`</${name}>`, () => `${l.added.join('')}</${name}>`);
    }
    return xml;
  }
}

// ---------- What each cell holds, as one comparable string ----------
const jsonOf = (v: unknown) => (v instanceof FormulaError ? `E${v.code}` : JSON.stringify(v ?? null));

/** The range a formula fills, when it fills one: where Kea spills it, or what the file said. */
function arrayRef(sheet: Sheet, calc: Calc, r: number, c: number, cell: Cell): string | undefined {
  const area = calc.spillAreas.get(`${sheet.id}|${r},${c}`);
  return area ? `${addr(r, c)}:${addr(r + area.rows - 1, c + area.cols - 1)}` : cell.arr;
}

/** Every cell that would be written for this sheet: "r,c" → what it holds (formula, value, look), as a string. */
function cellSigs(sheet: Sheet, calc: Calc): Map<string, string> {
  const out = new Map<string, string>();
  for (const k in sheet.cells) {
    const cell = sheet.cells[k];
    const { r, c } = parseKey(k);
    const look = canon(cell.s);
    if (cell.f !== undefined) {
      const res = calc.value(sheet, r, c);
      out.set(k, `F|${cell.f}|${arrayRef(sheet, calc, r, c, cell) || ''}|${jsonOf(res)}|${look}`);
    } else if (cell.v !== undefined && cell.v !== null && cell.v !== '') out.set(k, `V|${jsonOf(cell.v)}|${look}`);
    else if (look) out.set(k, `S|${look}`);
  }
  // The cells an array formula fills: values in the file, though not cells of the model.
  for (const [at, area] of calc.spillAreas) {
    if (!at.startsWith(`${sheet.id}|`)) continue;
    const { r, c } = parseKey(at.slice(sheet.id.length + 1));
    for (let i = 0; i < area.rows; i++)
      for (let j = 0; j < area.cols; j++) {
        if (!i && !j) continue;
        const k = key(r + i, c + j);
        const v = calc.value(sheet, r + i, c + j);
        if (v !== null && !(v instanceof FormulaError)) out.set(k, `V|${jsonOf(v)}|${canon(sheet.cells[k]?.s)}`);
      }
  }
  return out;
}

// ---------- One sheet ----------
interface Flags {
  /** A formula was added, removed or changed: the file's calculation order (calcChain) no longer fits. */
  formulas: boolean;
}
const CELL = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
const ROW = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
/** What comes after <mergeCells> in a sheet, in the order the format demands: a new one goes before the first of these. */
const AFTER_MERGES = ['phoneticPr', 'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];

function patchCols(xml: string, base: Sheet, cur: Sheet): string {
  const changed = [...new Set([...Object.keys(base.colW), ...Object.keys(cur.colW)])].map(Number).filter((c) => base.colW[c] !== cur.colW[c]);
  if (!changed.length) return xml;
  const m = /<cols\b[^>]*>([\s\S]*?)<\/cols>/.exec(xml);
  let segs = (m?.[1].match(/<col\b[^>]*\/>/g) || []).map((tag) => ({ min: Number(attr(tag, 'min')), max: Number(attr(tag, 'max')), tag }));
  for (const c of changed) {
    const n = c + 1;
    const px = cur.colW[c];
    const at = segs.findIndex((s) => s.min <= n && n <= s.max);
    const old = at >= 0 ? segs[at] : null;
    let tag = old ? old.tag : `<col min="${n}" max="${n}"/>`;
    tag = setAttr(setAttr(tag, 'min', String(n)), 'max', String(n));
    tag = px === undefined ? setAttr(setAttr(tag, 'width', null), 'customWidth', null) : setAttr(setAttr(tag, 'width', String(+colWidthUnits(cur, px).toFixed(4))), 'customWidth', '1');
    const mine = /^<col min="\d+" max="\d+"\s*\/>$/.test(tag.replace(/\s+/g, ' ')) ? [] : [{ min: n, max: n, tag }];
    const around = old ? [...(old.min < n ? [{ min: old.min, max: n - 1, tag: setAttr(old.tag, 'max', String(n - 1)) }] : []), ...(old.max > n ? [{ min: n + 1, max: old.max, tag: setAttr(old.tag, 'min', String(n + 1)) }] : [])] : [];
    segs = [...segs.filter((_, i) => i !== at), ...around, ...mine];
  }
  segs.sort((a, b) => a.min - b.min);
  const next = segs.length ? `<cols>${segs.map((s) => s.tag).join('')}</cols>` : '';
  return m ? xml.replace(m[0], () => next) : xml.replace(/<sheetData\b/, () => `${next}<sheetData`);
}

function patchMerges(xml: string, base: Sheet, cur: Sheet): string {
  const refs = (s: Sheet) => (s.merges || []).map((g) => `${addr(g.r1, g.c1)}:${addr(g.r2, g.c2)}`);
  const now = refs(cur);
  if (refs(base).join() === now.join()) return xml;
  const next = now.length ? `<mergeCells count="${now.length}">${now.map((r) => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>` : '';
  const old = /<mergeCells\b[^>]*?(?:\/>|>[\s\S]*?<\/mergeCells>)/.exec(xml);
  if (old) return xml.replace(old[0], () => next);
  const from = xml.search(/<\/sheetData>|<sheetData\b[^>]*\/>/);
  let at = xml.lastIndexOf('</worksheet>');
  for (const tag of AFTER_MERGES) {
    const i = xml.slice(from).search(new RegExp(`<${tag}\\b`));
    if (i >= 0 && from + i < at) at = from + i;
  }
  return xml.slice(0, at) + next + xml.slice(at);
}

/** The frozen panes and the gridlines switch. Null when the sheet has no view to change. */
function patchView(xml: string, base: Sheet, cur: Sheet): string | null {
  const frozen = base.freeze.rows !== cur.freeze.rows || base.freeze.cols !== cur.freeze.cols;
  const grid = (base.gridlines !== false) !== (cur.gridlines !== false);
  if (!frozen && !grid) return xml;
  const m = /<sheetView\b([^>]*?)(?:\/>|>([\s\S]*?)<\/sheetView>)/.exec(xml);
  if (!m) return null;
  let open = `<sheetView${m[1]}`;
  let inner = m[2] || '';
  if (grid) open = setAttr(open, 'showGridLines', cur.gridlines === false ? '0' : null);
  if (frozen) {
    const { rows, cols } = cur.freeze;
    // (The old selections belong to the old panes.)
    inner = rows || cols ? `<pane${cols ? ` xSplit="${cols}"` : ''}${rows ? ` ySplit="${rows}"` : ''} topLeftCell="${addr(rows, cols)}" activePane="${rows && cols ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
  }
  return xml.replace(m[0], () => (inner ? `${open}>${inner}</sheetView>` : `${open}/>`));
}

/** One sheet's XML with what changed between `base` (the file as read) and `cur`. The same string when nothing did. Null: can't. */
function patchSheet(xml: string, base: Sheet, cur: Sheet, calc0: Calc, calc1: Calc, styles: Styles, flags: Flags): string | null {
  const sig0 = cellSigs(base, calc0);
  const sig1 = cellSigs(cur, calc1);
  const changed = new Set<string>();
  for (const [k, v] of sig1) if (sig0.get(k) !== v) changed.add(k);
  for (const k of sig0.keys()) if (!sig1.has(k)) changed.add(k);
  const heights = [...new Set([...Object.keys(base.rowH), ...Object.keys(cur.rowH)])].map(Number).filter((r) => base.rowH[r] !== cur.rowH[r]);
  let out = xml;
  if (changed.size || heights.length) {
    const open = /<sheetData\b[^>]*?(\/?)>/.exec(xml);
    if (!open) return null;
    const bodyAt = open.index + open[0].length;
    const end = open[1] ? bodyAt : xml.indexOf('</sheetData>', bodyAt);
    if (end < 0) return null;
    const body = xml.slice(bodyAt, end);
    if (body.replace(ROW, '').trim()) return null;

    // A shared formula is written once, on its first cell; the others only point at it. When that first cell changes,
    // each of the others gets its own formula written out (the model has them all).
    const shared = new Set<string>();
    const fTags = [...body.matchAll(/<c\b[^>]*?\sr="([A-Z]+[0-9]+)"[^>]*>\s*(<f\b[^>]*>)/g)].filter((m) => attr(m[2], 't') === 'shared');
    for (const m of fTags) {
      const p = parseAddr(m[1]);
      const k = p && key(p.r, p.c);
      if (k && changed.has(k) && attr(m[2], 'ref') !== undefined && base.cells[k]?.f !== cur.cells[k]?.f) shared.add(attr(m[2], 'si') || '');
    }
    if (shared.size)
      for (const m of fTags) {
        const p = parseAddr(m[1]);
        if (p && shared.has(attr(m[2], 'si') || '')) changed.add(key(p.r, p.c));
      }

    // The style number each look has in this file, learned from the cells that have it.
    const known = new Map<string, number>();
    for (const m of body.matchAll(/<c\b[^>]*?\sr="([A-Z]+[0-9]+)"[^>]*>/g)) {
      const p = parseAddr(m[1]);
      const look = p && canon(base.cells[key(p.r, p.c)]?.s);
      if (look && !known.has(look)) known.set(look, Number(attr(m[0], 's')) || 0);
    }
    const colStyles = (/<cols\b[^>]*>([\s\S]*?)<\/cols>/.exec(xml)?.[1].match(/<col\b[^>]*\/>/g) || []).map((t) => ({ min: Number(attr(t, 'min')), max: Number(attr(t, 'max')), s: Number(attr(t, 'style')) || 0 })).filter((c) => c.s);

    const byRow = new Map<number, number[]>();
    for (const k of changed) {
      const { r, c } = parseKey(k);
      byRow.set(r, [...(byRow.get(r) || []), c]);
    }
    for (const r of heights) if (!byRow.has(r)) byRow.set(r, []);

    /** A cell's formula or value without its look. */
    const held = (sig: string | undefined) => sig?.slice(0, sig.lastIndexOf('|'));
    /** The new <c> for a changed cell ('' when it holds nothing now). `old`: the cell as the file has it, if it does. */
    const cellXml = (r: number, c: number, old: string | undefined, rowTag: string): string | null => {
      const k = key(r, c);
      const cell = cur.cells[k];
      const sig = sig1.get(k);
      if (!sig) return '';
      const look = canon(cell?.s);
      const was = base.cells[k]?.s;
      const oldId = old === undefined ? undefined : Number(attr(old, 's')) || 0;
      // (A cell with no look of its own takes its row's or column's, as Excel writes a new cell there.)
      const inherit = attr(rowTag, 'customFormat') === '1' && attr(rowTag, 's') ? Number(attr(rowTag, 's')) : colStyles.find((x) => x.min <= c + 1 && c + 1 <= x.max)?.s || 0;
      let id: number | null;
      if (oldId !== undefined && look === canon(was)) id = oldId;
      else if (!look) id = inherit;
      else if (known.has(look)) id = known.get(look)!;
      else id = oldId !== undefined ? styles.derive(oldId, was || {}, cell!.s!) : styles.derive(inherit, (inherit && (cur.rowS?.[r] ?? cur.colS?.[c])) || {}, cell!.s!);
      if (id === null) return null;
      // Only the look changed: the cell stays as the file has it (shared text, text in several fonts), with the new style.
      const oldF = old === undefined ? undefined : /<f\b[^>]*?(?:\/>|>[\s\S]*?<\/f>)/.exec(old)?.[0];
      const broken = !!oldF && shared.has(attr(oldF, 'si') ?? '-');
      if (old !== undefined && !broken && held(sig0.get(k)) === held(sig)) return old.replace(/^<c\b[^>]*?(?=\/?>)/, (o) => setAttr(o, 's', id ? String(id) : null));
      const head = `<c r="${addr(r, c)}"${id ? ` s="${id}"` : ''}`;
      const value = (v: unknown, f = ''): string => {
        if (typeof v === 'number') return `${head}>${f}<v>${v}</v></c>`;
        if (typeof v === 'boolean') return `${head} t="b">${f}<v>${v ? 1 : 0}</v></c>`;
        if (typeof v === 'string' && f) return `${head} t="str">${f}<v>${esc(v)}</v></c>`;
        if (typeof v === 'string') return `${head} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
        return f ? `${head}>${f}</c>` : `${head}/>`;
      };
      if (cell?.f !== undefined) {
        const res = calc1.value(cur, r, c);
        const ref = arrayRef(cur, calc1, r, c, cell);
        // (The same formula with a new result keeps its own <f>: it may be the first cell of a shared formula.)
        const same = !broken && base.cells[k]?.f === cell.f && held(sig0.get(k))?.startsWith(`F|${cell.f}|${ref || ''}|`);
        const f = oldF && same ? oldF : `<f${ref ? ` t="array" ref="${ref}"` : ''}>${esc(cell.f)}</f>`;
        // (What Kea can't work out is left for Excel or Google Sheets to fill in when they open the file.)
        if (res instanceof FormulaError) return res.code === '#NAME?' ? `${head}>${f}</c>` : `${head} t="e">${f}<v>${esc(res.code)}</v></c>`;
        return value(res, f);
      }
      return value(sig.startsWith('V|') ? (cell?.v !== undefined && cell.v !== null && cell.v !== '' ? cell.v : calc1.value(cur, r, c)) : null);
    };

    const rows = new Map<number, string>();
    const order: number[] = [];
    for (const m of body.matchAll(ROW)) {
      const n = Number(attr(m[0].slice(0, m[0].indexOf('>') + 1), 'r'));
      if (!n || rows.has(n)) return null;
      rows.set(n, m[0]);
      order.push(n);
    }
    for (const [r, cols] of byRow) {
      const n = r + 1;
      const raw = rows.get(n);
      const m = raw ? new RegExp(ROW.source).exec(raw)! : null;
      let tag = `<row${m ? m[1] : ` r="${n}"`}`;
      const inner = m?.[2] || '';
      if (inner.replace(CELL, '').trim()) return null;
      const cells = new Map<number, string>();
      for (const cm of inner.matchAll(CELL)) {
        const p = parseAddr(attr(`<c${cm[1]}`, 'r') || '');
        if (!p || p.r !== r) return null;
        cells.set(p.c, cm[0]);
      }
      for (const c of cols) {
        const next = cellXml(r, c, cells.get(c), tag);
        if (next === null) return null;
        if (next) cells.set(c, next);
        else cells.delete(c);
        const a = base.cells[key(r, c)];
        const b = cur.cells[key(r, c)];
        if (a?.f !== b?.f) flags.formulas = true;
      }
      if (base.rowH[r] !== cur.rowH[r]) tag = cur.rowH[r] === undefined ? setAttr(setAttr(tag, 'ht', null), 'customHeight', null) : setAttr(setAttr(tag, 'ht', String((cur.rowH[r] * 3) / 4)), 'customHeight', '1');
      // (spans is only a hint for readers; with cells added it could be wrong, so it goes.)
      if (cols.length) tag = setAttr(tag, 'spans', null);
      const sorted = [...cells.keys()].sort((a, b) => a - b);
      if (!raw && !sorted.length && cur.rowH[r] === undefined) continue;
      if (!raw) order.push(n);
      rows.set(n, sorted.length ? `${tag}>${sorted.map((c) => cells.get(c)).join('')}</row>` : `${tag}/>`);
    }
    order.sort((a, b) => a - b);
    const data = order.map((n) => rows.get(n)).join('');
    out = open[1] ? `${xml.slice(0, open.index)}${open[0].replace(/\s*\/>$/, '>')}${data}</sheetData>${xml.slice(bodyAt)}` : xml.slice(0, bodyAt) + data + xml.slice(end);
  }
  out = patchCols(out, base, cur);
  out = patchMerges(out, base, cur);
  return patchView(out, base, cur);
}

// ---------- The workbook ----------
/** Where each sheet's XML is in the file: sheet name → path. */
function sheetParts(book: string, rels: string): Map<string, string> {
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) targets.set(attr(m[0], 'Id') || '', attr(m[0], 'Target') || '');
  const out = new Map<string, string>();
  for (const m of book.matchAll(/<sheet\b[^>]*>/g)) {
    const id = /\s[\w]+:id=(?:"([^"]*)"|'([^']*)')/.exec(m[0]);
    const target = targets.get((id && (id[1] ?? id[2])) || '');
    if (target) out.set(unesc(attr(m[0], 'name') || ''), target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  return out;
}

/**
 * The workbook's original file with what changed since it was read. `base`: that file read again, untouched. Null when
 * the file isn't laid out the way this needs (the caller then writes it whole).
 */
export async function patchXlsx(cur: Workbook, base: Workbook): Promise<Uint8Array | null> {
  const src = cur.source;
  if (!src || !patchable(cur) || base.sheets.length !== cur.sheets.length) return null;
  const zip = await JSZip.loadAsync(src.bytes);
  const text = async (p: string) => (zip.file(p) ? zip.file(p)!.async('string') : null);
  const book = await text('xl/workbook.xml');
  const rels = await text('xl/_rels/workbook.xml.rels');
  const stylesXml = await text('xl/styles.xml');
  if (!book || !rels || !stylesXml) return null;
  const parts = sheetParts(book, rels);
  const styles = new Styles(stylesXml, src.font);
  const calc0 = new Calc(base);
  const calc1 = new Calc(cur);
  const flags: Flags = { formulas: false };
  let any = false;
  for (let i = 0; i < cur.sheets.length; i++) {
    const path = parts.get(base.sheets[i].name);
    const xml = path ? await text(path) : null;
    if (!path || !xml) return null;
    const next = patchSheet(xml, base.sheets[i], cur.sheets[i], calc0, calc1, styles, flags);
    if (next === null) return null;
    if (next !== xml) {
      zip.file(path, next);
      any = true;
    }
  }
  // Nothing changed: the file itself.
  if (!any) return src.bytes;
  if (styles.changed) zip.file('xl/styles.xml', styles.result());
  if (flags.formulas && zip.file('xl/calcChain.xml')) {
    // The list of formula cells in calculation order: Excel makes it again when it is missing, and calls the file
    // damaged when it names a cell that no longer holds a formula.
    zip.remove('xl/calcChain.xml');
    zip.file('xl/_rels/workbook.xml.rels', rels.replace(/<Relationship\b[^>]*\/calcChain"[^>]*\/>/, ''));
    const types = await text('[Content_Types].xml');
    if (types) zip.file('[Content_Types].xml', types.replace(/<Override\b[^>]*calcChain\.xml"[^>]*\/>/, ''));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
