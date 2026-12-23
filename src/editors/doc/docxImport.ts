import JSZip from 'jszip';
import { escapeHtml } from '../../lib/util';
import { DocMeta, defaultMeta, HeaderFooter, emptyHF } from './docMeta';
import { LEGACY } from '../../lib/legacy';
import { runLook } from './wordFormat';

/**
 * Converts a .docx file to HTML that the editor understands. Covers paragraphs,
 * headings, lists, tables, images, links, page breaks and character formatting
 * (bold/italic/underline/strike, colour, highlight, size, font, super/subscript).
 *
 * Since Kea 0.199 it also reads how the file looks beyond what Kea edits (the paragraph styles' own sizes, colours,
 * fills and borders, capitals, underline kinds, letter spacing, table cell fills, borders and alignment, list
 * numbering) so the page shows it, and it marks every block with the paragraph, table, row or cell of the file it came
 * from (data-src), so a save can put back only what changed (docxPatch.ts).
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

const HIGHLIGHT: Record<string, string> = {
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  blue: '#0000ff',
  red: '#ff0000',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0',
  black: '#000000',
  white: '#ffffff'
};

interface RunProps {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  color?: string;
  size?: number; // pt
  font?: string;
  highlight?: string;
  vert?: 'sup' | 'sub';
  caps?: 'all' | 'small' | false;
  /** An underline other than a single line: double, dotted, dashed or wavy. */
  uStyle?: string;
  /** Letter spacing in points. */
  spacing?: number;
}

/** One side of a border as CSS ("1.5pt solid #1155cc"), or 'none'. */
type Edge = string;
interface Edges {
  top?: Edge;
  left?: Edge;
  bottom?: Edge;
  right?: Edge;
  insideH?: Edge;
  insideV?: Edge;
}
interface ParaFmt {
  before?: number; // pt
  after?: number; // pt
  line?: number; // Word line multiple
  firstLine?: number; // inches (negative = hanging)
  right?: number; // pt
  fill?: string;
  edges?: Edges;
  /** Space between a border and the text, in points, per side. */
  pad?: Record<string, number>;
}

interface StyleDef {
  name: string;
  basedOn?: string;
  rPr: RunProps;
  jc?: string;
  numId?: string;
  ilvl?: number;
  outline?: number;
  fmt: ParaFmt;
  /** For a table style: the borders it gives a table. */
  tblEdges?: Edges;
}

const TW = 1440;
/** Word's ways of counting a numbered list that HTML has too. */
const OL_TYPES: Record<string, string> = { upperRoman: 'I', lowerRoman: 'i', upperLetter: 'A', lowerLetter: 'a' };
const UNDERLINES: Record<string, string> = { double: 'double', dotted: 'dotted', dottedHeavy: 'dotted', dash: 'dashed', dashedHeavy: 'dashed', dashLong: 'dashed', dashLongHeavy: 'dashed', dotDash: 'dashed', dashDotHeavy: 'dashed', dotDotDash: 'dashed', dashDotDotHeavy: 'dashed', wave: 'wavy', wavyHeavy: 'wavy', wavyDouble: 'wavy' };
const LINES: Record<string, string> = { double: 'double', triple: 'double', dotted: 'dotted', dashed: 'dashed', dashSmallGap: 'dashed', dotDash: 'dashed', dotDotDash: 'dashed' };
const hexOf = (v: string | null) => (v && /^[0-9a-fA-F]{6}$/.test(v) ? '#' + v.toLowerCase() : null);

/** A border element's sides (w:pBdr, w:tblBorders, w:tcBorders) as CSS. */
function parseEdges(el: Element | null): { edges: Edges; pad: Record<string, number> } | null {
  if (!el) return null;
  const edges: Edges = {};
  const pad: Record<string, number> = {};
  for (const c of Array.from(el.children)) {
    const side = c.localName === 'start' ? 'left' : c.localName === 'end' ? 'right' : c.localName;
    if (!['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].includes(side)) continue;
    const val = attr(c, 'val') || 'none';
    if (val === 'nil' || val === 'none') {
      (edges as any)[side] = 'none';
      continue;
    }
    // (Widths are eighths of a point; a hairline still shows.)
    const w = Math.max(0.5, Math.round((parseInt(attr(c, 'sz') || '4', 10) / 8) * 100) / 100);
    (edges as any)[side] = `${LINES[val] === 'double' ? Math.max(w, 2.25) : w}pt ${LINES[val] || 'solid'} ${hexOf(attr(c, 'color')) || 'currentColor'}`;
    const space = parseInt(attr(c, 'space') || '0', 10);
    if (space) pad[side] = space;
  }
  return { edges, pad };
}
/** A w:shd as a colour, or null when it is none. */
const fillOf = (shd: Element | null) => {
  const f = attr(shd, 'fill');
  return shd && attr(shd, 'val') !== 'nil' && f && f.toLowerCase() !== 'ffffff' ? hexOf(f) : null;
};

/** Spacing, indentation, fill and borders from a w:pPr. */
function parsePPrLayout(pPr: Element | null): ParaFmt {
  const out: ParaFmt = {};
  if (!pPr) return out;
  const sp = kid(pPr, 'spacing');
  const after = attr(sp, 'after');
  if (after != null) out.after = parseInt(after, 10) / 20;
  const before = attr(sp, 'before');
  if (before != null) out.before = parseInt(before, 10) / 20;
  const line = attr(sp, 'line');
  const rule = attr(sp, 'lineRule');
  if (line && (!rule || rule === 'auto')) out.line = Math.round((parseInt(line, 10) / 240) * 100) / 100;
  const ind = kid(pPr, 'ind');
  const fl = attr(ind, 'firstLine');
  const hg = attr(ind, 'hanging');
  if (hg != null && parseInt(hg, 10)) out.firstLine = -Math.round((parseInt(hg, 10) / TW) * 100) / 100;
  else if (fl != null) out.firstLine = Math.round((parseInt(fl, 10) / TW) * 100) / 100;
  const right = attr(ind, 'right') ?? attr(ind, 'end');
  if (right != null) out.right = parseInt(right, 10) / 20;
  const fill = fillOf(kid(pPr, 'shd'));
  if (fill) out.fill = fill;
  const bdr = parseEdges(kid(pPr, 'pBdr'));
  if (bdr) {
    out.edges = bdr.edges;
    out.pad = bdr.pad;
  }
  return out;
}
/** `over` on top of `base`, where only what `over` says counts. */
const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** True for a colour dark enough to be unreadable on a dark page, other than plain near-black text (which follows the page). */
const nearBlack = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(r, g, b) <= 0x50 && Math.max(r, g, b) - Math.min(r, g, b) <= 0x18;
};
const isDark = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.4;
};
const fontCss = (f: string) => {
  const name = f.replace(/[^\w .-]/g, '');
  return /\s/.test(name) ? `'${name}'` : name;
};

const kids = (el: Element | null | undefined, local: string) =>
  el ? Array.from(el.children).filter((c) => c.localName === local) : [];
const kid = (el: Element | null | undefined, local: string) => kids(el, local)[0] || null;
const attr = (el: Element | null | undefined, name: string) => (el ? el.getAttributeNS(W, name) ?? el.getAttribute(`w:${name}`) : null);
const onOff = (el: Element | null) => {
  if (!el) return undefined;
  const v = attr(el, 'val');
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none');
};

function parseRPr(rPr: Element | null): RunProps {
  const p: RunProps = {};
  if (!rPr) return p;
  const b = onOff(kid(rPr, 'b'));
  if (b !== undefined) p.b = b;
  const i = onOff(kid(rPr, 'i'));
  if (i !== undefined) p.i = i;
  const u = kid(rPr, 'u');
  if (u) {
    const kind = attr(u, 'val') || 'single';
    p.u = kind !== 'none' && !UNDERLINES[kind];
    p.uStyle = UNDERLINES[kind] || '';
  }
  const small = onOff(kid(rPr, 'smallCaps'));
  const caps = onOff(kid(rPr, 'caps'));
  if (caps !== undefined || small !== undefined) p.caps = caps ? 'all' : small ? 'small' : false;
  const spc = attr(kid(rPr, 'spacing'), 'val');
  if (spc != null) p.spacing = parseInt(spc, 10) / 20;
  const s = onOff(kid(rPr, 'strike')) ?? onOff(kid(rPr, 'dstrike'));
  if (s !== undefined) p.s = s;
  const c = attr(kid(rPr, 'color'), 'val');
  if (c && c !== 'auto') p.color = '#' + c.toLowerCase();
  const sz = attr(kid(rPr, 'sz'), 'val');
  if (sz) p.size = parseInt(sz, 10) / 2;
  const fonts = kid(rPr, 'rFonts');
  const font = attr(fonts, 'ascii') || attr(fonts, 'hAnsi');
  if (font) p.font = font;
  const hl = attr(kid(rPr, 'highlight'), 'val');
  if (hl && hl !== 'none' && HIGHLIGHT[hl]) p.highlight = HIGHLIGHT[hl];
  const shd = attr(kid(rPr, 'shd'), 'fill');
  if (!p.highlight && shd && shd !== 'auto' && shd.toLowerCase() !== 'ffffff') p.highlight = '#' + shd.toLowerCase();
  const va = attr(kid(rPr, 'vertAlign'), 'val');
  if (va === 'superscript') p.vert = 'sup';
  if (va === 'subscript') p.vert = 'sub';
  return p;
}

export async function docxToHtml(bytes: Uint8Array): Promise<string> {
  return (await docxToDoc(bytes)).html;
}

/** The file a document was read from: a save changes this file instead of writing a new one (docxPatch.ts). */
export interface DocxSource {
  bytes: Uint8Array;
  /** What this reading's data-src marks start with, so a block pasted from another document isn't taken for one of this file's. */
  token: string;
}

/**
 * Word document → editor HTML plus page setup, headers/footers, default formatting and Kea data. `ownColours`: the file
 * has fills or dark text colours of its own, made for white paper.
 */
export async function docxToDoc(bytes: Uint8Array): Promise<{ html: string; meta: DocMeta; source: DocxSource; ownColours: boolean }> {
  const meta = defaultMeta();
  let ownColours = false;
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path: string) => {
    const f = zip.file(path);
    return f ? f.async('string') : null;
  };
  const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');

  const docXml = await read('word/document.xml');
  if (!docXml) throw new Error('This file is not a valid Word document.');

  // Kea's own data (citations, comments, goal…), stored in a custom XML part.
  let extra: any = null;
  for (const name of Object.keys(zip.files).filter((n) => /^customXml\/[^/]+\.xml$/i.test(n))) {
    const xml = await read(name);
    if (!xml || !(xml.includes('urn:kea:data') || xml.includes(LEGACY.docxDataNs))) continue;
    try {
      const b64 = (parse(xml).documentElement.textContent || '').trim();
      extra = JSON.parse(decodeURIComponent(escape(atob(b64))));
    } catch (err) {
      console.warn('Kea data', err);
    }
  }
  const citeRecords: { ids: string[]; page: string; text: string }[] = extra?.citations || [];
  let citeIdx = 0;

  // Comments (Word id → text) and the ids Kea used for them.
  const commentIds: Record<string, string> = extra?.commentIds || {};
  const cid = (wid: string) => commentIds[wid] || `w${wid}`;
  const wordComments: { id: string; author: string; at: number; text: string }[] = [];
  const cmXml = await read('word/comments.xml');
  if (cmXml) {
    for (const c of Array.from(parse(cmXml).getElementsByTagNameNS(W, 'comment'))) {
      const id = attr(c, 'id');
      if (id == null) continue;
      const text = Array.from(c.getElementsByTagNameNS(W, 'p'))
        .map((p) => Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent || '').join(''))
        .filter(Boolean)
        .join('\n');
      wordComments.push({ id: cid(id), author: attr(c, 'author') || 'Someone', at: Date.parse(attr(c, 'date') || '') || Date.now(), text });
    }
  }
  const openComments = new Set<string>();
  const wrapComments = (html: string) => {
    let out = html;
    for (const id of openComments) out = `<span data-comment="${escapeHtml(id)}">${out}</span>`;
    return out;
  };
  const changeAttrs = (el: Element) => {
    const at = Date.parse(attr(el, 'date') || '') || Date.now();
    return `data-change="r${escapeHtml(attr(el, 'id') || '0')}" data-author="${escapeHtml(attr(el, 'author') || 'Someone')}" data-at="${at}"`;
  };
  const doc = parse(docXml);

  // Where each block sits in the file: the paragraphs, tables, rows and cells, numbered in the order they are written
  // (docxPatch.ts counts them the same way).
  const token = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  const place = new Map<Element, string>();
  for (const [tag, k] of [['p', 'p'], ['tbl', 't'], ['tr', 'r'], ['tc', 'c']]) Array.from(doc.getElementsByTagNameNS(W, tag)).forEach((el, i) => place.set(el, `${token}:${k}${i}`));
  const src = (el: Element) => (place.has(el) ? ` data-src="${place.get(el)}"` : '');

  // Relationships (links + images)
  const rels: Record<string, { target: string; external: boolean }> = {};
  const relXml = await read('word/_rels/document.xml.rels');
  if (relXml) {
    for (const r of Array.from(parse(relXml).getElementsByTagName('Relationship'))) {
      rels[r.getAttribute('Id')!] = { target: r.getAttribute('Target')!, external: r.getAttribute('TargetMode') === 'External' };
    }
  }

  // Styles
  const styles: Record<string, StyleDef> = {};
  let defaultRun: RunProps = {};
  let defaultLayout: ReturnType<typeof parsePPrLayout> = {};
  let defaultParaStyle = 'Normal';
  const stylesXml = await read('word/styles.xml');
  if (stylesXml) {
    const sd = parse(stylesXml);
    const rDef = sd.getElementsByTagNameNS(W, 'rPrDefault')[0];
    if (rDef) defaultRun = parseRPr(kid(rDef, 'rPr'));
    const pDef = sd.getElementsByTagNameNS(W, 'pPrDefault')[0];
    if (pDef) defaultLayout = parsePPrLayout(kid(pDef, 'pPr'));
    for (const st of Array.from(sd.getElementsByTagNameNS(W, 'style'))) {
      const id = attr(st, 'styleId')!;
      const pPr = kid(st, 'pPr');
      const numPr = kid(pPr, 'numPr');
      const outline = attr(kid(pPr, 'outlineLvl'), 'val');
      styles[id] = {
        name: (attr(kid(st, 'name'), 'val') || id).toLowerCase(),
        basedOn: attr(kid(st, 'basedOn'), 'val') || undefined,
        rPr: parseRPr(kid(st, 'rPr')),
        jc: attr(kid(pPr, 'jc'), 'val') || undefined,
        numId: attr(kid(numPr, 'numId'), 'val') || undefined,
        ilvl: numPr ? parseInt(attr(kid(numPr, 'ilvl'), 'val') || '0', 10) : undefined,
        outline: outline != null ? parseInt(outline, 10) : undefined,
        fmt: parsePPrLayout(pPr),
        tblEdges: parseEdges(kid(kid(st, 'tblPr'), 'tblBorders'))?.edges
      };
      if (attr(st, 'type') === 'paragraph' && attr(st, 'default') === '1') defaultParaStyle = id;
    }
  }
  const resolveStyle = (id: string | null | undefined): StyleDef | null => {
    if (!id || !styles[id]) return null;
    const chain: StyleDef[] = [];
    let cur: StyleDef | undefined = styles[id];
    let guard = 0;
    while (cur && guard++ < 10) {
      chain.unshift(cur);
      cur = cur.basedOn ? styles[cur.basedOn] : undefined;
    }
    // (Only what a style says itself replaces what the one it is based on says.)
    return chain.reduce((acc, s) => ({ ...acc, ...defined(s), rPr: { ...acc.rPr, ...s.rPr }, fmt: { ...acc.fmt, ...s.fmt }, tblEdges: { ...acc.tblEdges, ...s.tblEdges } }), { name: '', rPr: {}, fmt: {} } as StyleDef);
  };
  const normal = resolveStyle(defaultParaStyle);
  const baseSize = normal?.rPr.size || defaultRun.size || 11;
  const baseFont = normal?.rPr.font || defaultRun.font;
  // Document defaults. Word's own fallback is single spacing with no space after.
  const baseAfter = normal?.fmt.after ?? defaultLayout.after ?? 0;
  const baseLine = normal?.fmt.line ?? defaultLayout.line ?? 1;
  const baseFirst = normal?.fmt.firstLine ?? defaultLayout.firstLine ?? 0;
  meta.defaults = { font: baseFont || 'Calibri', sizePt: baseSize, lineHeight: baseLine, spaceAfterPt: baseAfter, firstLineIn: baseFirst > 0 ? baseFirst : 0 };

  // Footnotes (id → text)
  const footnotes: Record<string, string> = {};
  const fnXml = await read('word/footnotes.xml');
  if (fnXml) {
    for (const fn of Array.from(parse(fnXml).getElementsByTagNameNS(W, 'footnote'))) {
      const id = attr(fn, 'id');
      const type = attr(fn, 'type');
      if (!id || type === 'separator' || type === 'continuationSeparator') continue;
      footnotes[id] = Array.from(fn.getElementsByTagNameNS(W, 't')).map((t) => t.textContent || '').join('').trim();
    }
  }

  // Numbering: numId -> level -> how it counts (bullet, decimal, upperRoman…) and from which number.
  const numFmt: Record<string, Record<number, string>> = {};
  const numStart: Record<string, Record<number, number>> = {};
  const numXml = await read('word/numbering.xml');
  if (numXml) {
    const nd = parse(numXml);
    const abstract: Record<string, { fmt: Record<number, string>; start: Record<number, number> }> = {};
    for (const an of Array.from(nd.getElementsByTagNameNS(W, 'abstractNum'))) {
      const fmt: Record<number, string> = {};
      const start: Record<number, number> = {};
      for (const lvl of kids(an, 'lvl')) {
        const i = parseInt(attr(lvl, 'ilvl') || '0', 10);
        fmt[i] = attr(kid(lvl, 'numFmt'), 'val') || 'bullet';
        start[i] = parseInt(attr(kid(lvl, 'start'), 'val') || '1', 10) || 1;
      }
      abstract[attr(an, 'abstractNumId')!] = { fmt, start };
    }
    for (const n of Array.from(nd.getElementsByTagNameNS(W, 'num'))) {
      const aid = attr(kid(n, 'abstractNumId'), 'val');
      if (!aid || !abstract[aid]) continue;
      const id = attr(n, 'numId')!;
      numFmt[id] = abstract[aid].fmt;
      numStart[id] = { ...abstract[aid].start };
      for (const o of kids(n, 'lvlOverride')) {
        const so = attr(kid(o, 'startOverride'), 'val');
        if (so != null) numStart[id][parseInt(attr(o, 'ilvl') || '0', 10)] = parseInt(so, 10) || 1;
      }
    }
  }
  /** How many items each list has shown so far at each level, so a list that carries on after a break keeps counting. */
  const numSeen: Record<string, number[]> = {};

  const images: Record<string, string> = {};
  const imageData = async (rid: string) => {
    if (images[rid]) return images[rid];
    const rel = rels[rid];
    if (!rel) return '';
    const path = rel.target.startsWith('/') ? rel.target.slice(1) : 'word/' + rel.target.replace(/^\.\//, '');
    const f = zip.file(path);
    if (!f) return '';
    const ext = path.split('.').pop()!.toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'bmp' ? 'image/bmp' : ext === 'svg' ? 'image/svg+xml' : 'image/jpeg';
    if (ext === 'emf' || ext === 'wmf') return '';
    images[rid] = `data:${mime};base64,${await f.async('base64')}`;
    return images[rid];
  };

  // ---------- Runs ----------
  const runHtml = async (r: Element, paraRun: RunProps): Promise<string> => {
    const rPr = kid(r, 'rPr');
    const rStyleId = attr(kid(rPr, 'rStyle'), 'val');
    // A Kea citation: rebuild it from the saved record when the text still matches.
    if (rStyleId === 'KeaCitation' || rStyleId === LEGACY.docxStyle('KeaCitation')) {
      const text = Array.from(r.getElementsByTagNameNS(W, 't')).map((t) => t.textContent || '').join('');
      const rec = citeRecords[citeIdx];
      if (rec && rec.text === text) {
        citeIdx++;
        return `<span data-cite="${escapeHtml(rec.ids.join(','))}"${rec.page ? ` data-page="${escapeHtml(rec.page)}"` : ''}>${escapeHtml(text)}</span>`;
      }
    }
    const charStyle = resolveStyle(rStyleId);
    const p: RunProps = { ...paraRun, ...(charStyle?.rPr || {}), ...parseRPr(rPr) };
    let inner = '';
    for (const c of Array.from(r.children)) {
      switch (c.localName) {
        case 't':
        case 'delText':
          inner += escapeHtml(c.textContent || '');
          break;
        case 'tab':
          // (Kept as a tab in the editor: plain white space in HTML would turn into a space.)
          inner += '<span style="white-space: pre">\t</span>';
          break;
        case 'br':
          if (attr(c, 'type') === 'page') inner += '\u0000PAGEBREAK\u0000';
          else inner += '<br>';
          break;
        case 'cr':
          inner += '<br>';
          break;
        case 'noBreakHyphen':
          inner += '‑';
          break;
        case 'footnoteReference': {
          const id = attr(c, 'id');
          if (id && id in footnotes) inner += `<sup data-footnote="${escapeHtml(footnotes[id])}"></sup>`;
          break;
        }
        case 'sym': {
          const ch = attr(c, 'char');
          if (ch) {
            // Symbol-font characters live in the private-use range F0xx.
            const code = parseInt(ch, 16);
            inner += escapeHtml(String.fromCharCode(code >= 0xf000 ? code - 0xf000 : code));
          }
          break;
        }
        case 'drawing':
        case 'pict': {
          const descr = c.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'docPr')[0]?.getAttribute('descr') || '';
          const mathPrefix = ['kea-math:', LEGACY.mathPrefix].find((p) => descr.startsWith(p));
          if (mathPrefix) {
            const k = descr.slice(mathPrefix.length);
            const display = k.startsWith('D:');
            inner += `<span data-math="${escapeHtml(k.slice(2))}"${display ? ' data-display' : ''}></span>`;
            break;
          }
          const blip = c.getElementsByTagNameNS(A, 'blip')[0];
          const rid = blip?.getAttributeNS(R, 'embed') || (c.getElementsByTagName('v:imagedata')[0]?.getAttributeNS(R, 'id') ?? null);
          if (rid) {
            const src = await imageData(rid);
            const ext = c.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'extent')[0];
            const wpx = ext ? Math.round(parseInt(ext.getAttribute('cx') || '0', 10) / 9525) : 0;
            const pct = wpx ? Math.min(100, Math.round((wpx / 624) * 100)) : null;
            if (src) inner += `\u0000IMG${pct ? `|${pct}` : ''}|${src}\u0000`;
          }
          break;
        }
      }
    }
    if (!inner) return '';
    // Images are lifted out as blocks later, so keep them unformatted.
    if (inner.includes('\u0000IMG') || inner.includes('PAGEBREAK') || inner.startsWith('<sup data-footnote') || inner.startsWith('<span data-math')) return inner;
    const css: string[] = [];
    if (p.color && p.color !== '#000000') css.push(`color: ${p.color}`);
    if (p.color && isDark(p.color) && !nearBlack(p.color)) ownColours = true;
    if (p.size && Math.abs(p.size - baseSize) > 0.01) css.push(`font-size: ${p.size}pt`);
    if (p.font && p.font !== baseFont) css.push(`font-family: ${fontCss(p.font)}`);
    // Capitals, an underline that isn't one plain line, and letter spacing: shown as the file has them (wordFormat.ts).
    const extra = `${p.caps ? ` data-caps="${p.caps}"` : ''}${p.uStyle ? ` data-uline="${p.uStyle}"` : ''}${p.spacing ? ` data-spacing="${p.spacing}"` : ''}`;
    if (extra && !css.length) css.push(runLook({ caps: p.caps || null, uline: p.uStyle || null, spacing: p.spacing || null }));
    let out = css.length ? `<span${extra} style="${css.join('; ')}">${inner}</span>` : inner;
    if (p.b) out = `<strong>${out}</strong>`;
    if (p.i) out = `<em>${out}</em>`;
    if (p.u) out = `<u>${out}</u>`;
    if (p.s) out = `<s>${out}</s>`;
    if (p.vert) out = `<${p.vert}>${out}</${p.vert}>`;
    if (p.highlight) out = `<mark data-color="${p.highlight}" style="background-color: ${p.highlight}">${out}</mark>`;
    return out;
  };

  const inlineHtml = async (container: Element, paraRun: RunProps): Promise<string> => {
    let html = '';
    for (const c of Array.from(container.children)) {
      switch (c.localName) {
        case 'r': {
          const h = await runHtml(c, paraRun);
          html += h && openComments.size && !h.includes('\u0000') ? wrapComments(h) : h;
          break;
        }
        case 'oMath':
        case 'oMathPara': {
          // Word's own equations: keep their text (Kea can't edit Office Math yet).
          const text = Array.from(c.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math', 't'))
            .map((t) => t.textContent || '')
            .join('');
          if (text) html += `<em>${escapeHtml(text)}</em>`;
          break;
        }
        case 'commentRangeStart': {
          const id = attr(c, 'id');
          if (id != null) openComments.add(cid(id));
          break;
        }
        case 'commentRangeEnd': {
          const id = attr(c, 'id');
          if (id != null) openComments.delete(cid(id));
          break;
        }
        case 'ins': {
          const inner = await inlineHtml(c, paraRun);
          html += inner ? `<ins ${changeAttrs(c)}>${inner}</ins>` : '';
          break;
        }
        case 'del': {
          const inner = await inlineHtml(c, paraRun);
          html += inner ? `<del ${changeAttrs(c)}>${inner}</del>` : '';
          break;
        }
        case 'hyperlink': {
          const rid = c.getAttributeNS(R, 'id');
          const anchor = attr(c, 'anchor');
          const href = rid && rels[rid] ? rels[rid].target : anchor ? `#${anchor}` : '';
          const inner = await inlineHtml(c, paraRun);
          html += href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
          break;
        }
        case 'smartTag':
        case 'customXml':
        case 'fldSimple':
          html += await inlineHtml(c, paraRun);
          break;
        case 'sdt':
          html += await inlineHtml(kid(c, 'sdtContent')!, paraRun);
          break;
        // w:instrText (field codes) is intentionally skipped.
      }
    }
    return html;
  };

  // ---------- Blocks ----------
  interface Block {
    kind: 'p' | 'list' | 'raw';
    html: string;
    empty?: boolean;
    list?: { ordered: boolean; level: number; numId: string; fmt: string };
  }

  const paraBlocks = async (p: Element): Promise<Block[]> => {
    const pPr = kid(p, 'pPr');
    const styleId = attr(kid(pPr, 'pStyle'), 'val') || defaultParaStyle;
    // Kea's bibliography and contents are rebuilt from live data, so their entries are skipped.
    const kea = (s: string) => styleId === s || styleId === LEGACY.docxStyle(s);
    if (kea('KeaBibliography') || kea('KeaTOC')) return [];
    if (kea('KeaBibliographyTitle')) {
      const title = Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent || '').join('');
      return [{ kind: 'raw', html: `<div data-bibliography data-title="${escapeHtml(title || 'Works Cited')}"${src(p)}></div>` }];
    }
    if (kea('KeaTOCTitle')) return [{ kind: 'raw', html: `<div data-toc${src(p)}></div>` }];
    const st = resolveStyle(styleId);
    const name = st?.name || '';
    let tag = 'p';
    const hm = name.match(/^heading (\d)$/);
    if (hm) tag = `h${parseInt(hm[1], 10)}`;
    else if (name === 'title') tag = 'h1';
    else if (name === 'subtitle') tag = 'h2';
    else if (st?.outline !== undefined && st.outline < 6 && name !== 'normal') tag = `h${st.outline + 1}`;
    // (The editor has four heading levels; a deeper one is a paragraph that keeps its style's look.)
    const deep = /^h[5-9]$/.test(tag);
    if (deep) tag = 'p';

    const attrs: string[] = [];
    const css: string[] = [];
    if (place.has(p)) attrs.push(`data-src="${place.get(p)}"`);
    const jc = attr(kid(pPr, 'jc'), 'val') || st?.jc;
    const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' || jc === 'distribute' ? 'justify' : null;
    if (align) css.push(`text-align: ${align}`);
    // Line spacing and first-line/hanging indent, kept only where they differ from the document default.
    const own = parsePPrLayout(pPr);
    const fmt: ParaFmt = { ...st?.fmt, ...own, edges: { ...st?.fmt.edges, ...own.edges }, pad: { ...st?.fmt.pad, ...own.pad } };
    const lineMul = fmt.line ?? baseLine;
    if (Math.abs(lineMul - baseLine) > 0.01) css.push(`line-height: ${lineMul}`);
    const fl = fmt.firstLine ?? baseFirst;
    if (tag === 'p' && Math.abs(fl - (baseFirst > 0 ? baseFirst : 0)) > 0.01) attrs.push(`data-text-indent="${fl}"`);
    const ind = kid(pPr, 'ind');
    const left = parseInt(attr(ind, 'left') || attr(ind, 'start') || '0', 10);

    const numPr = kid(pPr, 'numPr');
    const numId = attr(kid(numPr, 'numId'), 'val') || st?.numId;
    const ilvl = numPr ? parseInt(attr(kid(numPr, 'ilvl'), 'val') || '0', 10) : st?.ilvl || 0;
    const isList = !!numId && numId !== '0' && tag === 'p';
    if (!isList && left >= 360) attrs.push(`data-indent="${Math.min(8, Math.round(left / 720))}"`);

    const paraRun: RunProps = tag === 'p' ? { ...(st?.rPr || {}) } : {};

    // How the paragraph itself looks in the file: its space above and below, fill, borders, and (for a heading, whose
    // text takes its look from the style and not from each run) the style's size, colour, font and weight.
    const look: string[] = [];
    const heading = tag !== 'p';
    const styled = heading || styleId !== defaultParaStyle;
    if (fmt.before && (styled || own.before != null)) look.push(`margin-top: ${fmt.before}pt`);
    else if (heading && fmt.before === 0) look.push('margin-top: 0pt');
    if (fmt.after != null && (heading || Math.abs(fmt.after - baseAfter) > 0.01)) look.push(`margin-bottom: ${fmt.after}pt`);
    if (fmt.right) look.push(`margin-right: ${fmt.right}pt`);
    if (fmt.fill) {
      look.push(`background-color: ${fmt.fill}`);
      ownColours = true;
    }
    for (const side of ['top', 'left', 'bottom', 'right'] as const) {
      const e = fmt.edges?.[side];
      if (!e || e === 'none') continue;
      look.push(`border-${side}: ${e}`);
      if (fmt.pad?.[side]) look.push(`padding-${side}: ${fmt.pad[side]}pt`);
    }
    if (heading && st) {
      const r = st.rPr;
      if (r.size) look.push(`font-size: ${r.size}pt`);
      if (r.color && !nearBlack(r.color)) {
        look.push(`color: ${r.color}`);
        if (isDark(r.color)) ownColours = true;
      }
      if (r.font && r.font !== baseFont) look.push(`font-family: ${fontCss(r.font)}`);
      look.push(`font-weight: ${r.b ? 700 : 400}`);
      if (r.i) look.push('font-style: italic');
      if (r.caps) look.push(r.caps === 'all' ? 'text-transform: uppercase' : 'font-variant: small-caps');
      if (r.u) look.push('text-decoration: underline');
    }
    if (look.length) attrs.push(`data-look="${heading ? tag : 'p'}|${look.join('; ')}"`);
    let inner = await inlineHtml(p, paraRun);

    const blocks: Block[] = [];
    if (onOff(kid(pPr, 'pageBreakBefore'))) blocks.push({ kind: 'raw', html: '<div data-type="page-break"></div>' });

    const styleAttr = css.length ? ` style="${css.join('; ')}"` : '';
    const attrStr = (attrs.length ? ' ' + attrs.join(' ') : '') + styleAttr;
    // Split around page breaks and images, which must be block-level.
    const parts = inner.split('\u0000');
    let buf = '';
    const flush = (force = false) => {
      const text = buf.replace(/<[^>]+>/g, '').replace(/\s/g, '');
      const empty = !text && !buf.includes('<br');
      if (!empty || force) {
        const html = `<${tag}${attrStr}>${buf}</${tag}>`;
        if (isList) blocks.push({ kind: 'list', html: `<p${attrStr}>${buf}</p>`, empty, list: { ordered: (numFmt[numId!]?.[ilvl] || 'bullet') !== 'bullet', level: ilvl, numId: numId!, fmt: numFmt[numId!]?.[ilvl] || 'bullet' } });
        else blocks.push({ kind: 'p', html, empty });
      }
      buf = '';
    };
    let emitted = false;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (i % 2 === 1) {
        if (part === 'PAGEBREAK') {
          flush();
          blocks.push({ kind: 'raw', html: `<div data-type="page-break"${src(p)}></div>` });
        } else if (part.startsWith('IMG')) {
          flush();
          const [, a, b] = part.split('|');
          const pct = b ? a : null;
          blocks.push({ kind: 'raw', html: `<img src="${b || a}"${pct ? ` width="${pct}%"` : ''}${align ? ` data-align="${align}"` : ''}${src(p)}>` });
        }
        emitted = true;
      } else buf += part;
    }
    flush(!emitted || blocks.length === 0);
    return blocks;
  };

  const tableHtml = async (tbl: Element): Promise<string> => {
    const rows = kids(tbl, 'tr');
    // The table's own borders, over its style's. A table that names none anywhere keeps the editor's thin grid.
    const tblPr = kid(tbl, 'tblPr');
    const tblEdges: Edges = { ...resolveStyle(attr(kid(tblPr, 'tblStyle'), 'val'))?.tblEdges, ...parseEdges(kid(tblPr, 'tblBorders'))?.edges };
    const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').length;
    // Grid of cells to resolve vertical merges into rowspans.
    type Cell = { html: string; colspan: number; rowspan: number; header: boolean; skip: boolean; col: number; el: Element; look: string[]; own: Edges | null };
    const grid: Cell[][] = [];
    for (let ri = 0; ri < rows.length; ri++) {
      const tr = rows[ri];
      const header = !!onOff(kid(kid(tr, 'trPr'), 'tblHeader'));
      const cells: Cell[] = [];
      let col = 0;
      for (const tc of kids(tr, 'tc')) {
        const tcPr = kid(tc, 'tcPr');
        const span = parseInt(attr(kid(tcPr, 'gridSpan'), 'val') || '1', 10);
        const look: string[] = [];
        const fill = fillOf(kid(tcPr, 'shd'));
        if (fill) {
          look.push(`background-color: ${fill}`);
          ownColours = true;
        } else if (header) look.push('background-color: transparent');
        const va = attr(kid(tcPr, 'vAlign'), 'val');
        if (va === 'center' || va === 'bottom') look.push(`vertical-align: ${va === 'center' ? 'middle' : 'bottom'}`);
        // (A repeated header row isn't bold in Word unless its text is.)
        if (header) look.push('font-weight: 400');
        const vm = kid(tcPr, 'vMerge');
        const vmVal = vm ? attr(vm, 'val') || 'continue' : null;
        let inner = '';
        for (const child of Array.from(tc.children)) {
          if (child.localName === 'p') inner += blocksToHtml(await paraBlocks(child), true);
          else if (child.localName === 'tbl') inner += await tableHtml(child);
        }
        const cell: Cell = { html: inner || '<p></p>', colspan: span, rowspan: 1, header, skip: false, col, el: tc, look, own: parseEdges(kid(tcPr, 'tcBorders'))?.edges || null };
        if (vmVal === 'continue') {
          cell.skip = true;
          for (let up = ri - 1; up >= 0; up--) {
            const above = grid[up].find((c) => c.col === col && !c.skip);
            if (above) {
              above.rowspan++;
              break;
            }
          }
        }
        cells.push(cell);
        col += span;
      }
      grid.push(cells);
    }
    const anyEdges = Object.keys(tblEdges).length > 0 || grid.some((row) => row.some((c) => c.own));
    let html = `<table${src(tbl)}><tbody>`;
    grid.forEach((row, ri) => {
      html += `<tr${src(rows[ri])}>`;
      for (const c of row) {
        if (c.skip) continue;
        const t = c.header ? 'th' : 'td';
        if (anyEdges) {
          // Each side: the cell's own border, else the table's (its outer edge, or the lines between cells).
          const last = cols ? c.col + c.colspan >= cols : c === row[row.length - 1];
          const from: Record<string, Edge | undefined> = { top: ri === 0 ? tblEdges.top : tblEdges.insideH, bottom: ri + c.rowspan >= grid.length ? tblEdges.bottom : tblEdges.insideH, left: c.col === 0 ? tblEdges.left : tblEdges.insideV, right: last ? tblEdges.right : tblEdges.insideV };
          for (const side of ['top', 'left', 'bottom', 'right'] as const) c.look.push(`border-${side}: ${c.own?.[side] ?? from[side] ?? 'none'}`);
        }
        html += `<${t}${src(c.el)}${c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}${c.look.length ? ` data-look="p|${c.look.join('; ')}"` : ''}>${c.html}</${t}>`;
      }
      html += '</tr>';
    });
    return html + '</tbody></table>';
  };

  /** Group list paragraphs into nested <ul>/<ol>, and drop repeated blank lines. */
  function blocksToHtml(blocks: Block[], inCell = false): string {
    let html = '';
    const stack: { tag: string; level: number }[] = [];
    let openLi = false;
    let lastEmpty = false;
    const closeTo = (level: number) => {
      while (stack.length && stack[stack.length - 1].level > level) {
        html += '</li>' + `</${stack.pop()!.tag}>`;
      }
    };
    for (const b of blocks) {
      if (b.kind === 'list') {
        const tag = b.list!.ordered ? 'ol' : 'ul';
        const lvl = b.list!.level;
        const top = stack[stack.length - 1];
        // A numbered list opens with the file's way of counting (I, II… a, b…) and the number it has reached.
        const seen = (numSeen[b.list!.numId] ||= []);
        const open = () => {
          const type = OL_TYPES[b.list!.fmt];
          const start = (numStart[b.list!.numId]?.[lvl] ?? 1) + (seen[lvl] || 0);
          return tag === 'ol' ? `<ol${type ? ` type="${type}"` : ''}${start !== 1 ? ` start="${start}"` : ''}>` : '<ul>';
        };
        if (!top || lvl > top.level) {
          html += open();
          stack.push({ tag, level: lvl });
          openLi = false;
        } else {
          closeTo(lvl);
          const cur = stack[stack.length - 1];
          if (cur && cur.tag !== tag) {
            html += `</li></${stack.pop()!.tag}>${open()}`;
            stack.push({ tag, level: lvl });
            openLi = false;
          }
        }
        seen[lvl] = (seen[lvl] || 0) + 1;
        seen.length = lvl + 1;
        if (openLi) html += '</li>';
        html += `<li>${b.html}`;
        openLi = true;
        lastEmpty = false;
        continue;
      }
      if (stack.length) {
        closeTo(-1);
        openLi = false;
      }
      if (b.empty) {
        if (lastEmpty) continue;
        lastEmpty = true;
      } else lastEmpty = false;
      html += b.html;
    }
    closeTo(-1);
    if (!inCell) html = html.replace(/^(<p[^>]*><\/p>)+/, '').replace(/(<p[^>]*><\/p>)+$/, '');
    return html;
  }

  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  const collect = async (container: Element, out: Block[]) => {
    for (const el of Array.from(container.children)) {
      if (el.localName === 'p') out.push(...(await paraBlocks(el)));
      else if (el.localName === 'tbl') out.push({ kind: 'raw', html: await tableHtml(el) });
      else if (el.localName === 'sdt') await collect(kid(el, 'sdtContent')!, out);
      else if (el.localName === 'customXml') await collect(el, out);
    }
  };
  const blocks: Block[] = [];
  await collect(body, blocks);
  const html = blocksToHtml(blocks) || '<p></p>';

  // ---------- Page setup, headers and footers ----------
  const sectPrs = body ? kids(body, 'sectPr') : [];
  const sect = sectPrs[sectPrs.length - 1] || doc.getElementsByTagNameNS(W, 'sectPr')[0];
  if (sect) {
    const sz = kid(sect, 'pgSz');
    const w = parseInt(attr(sz, 'w') || '0', 10) / TW;
    const h = parseInt(attr(sz, 'h') || '0', 10) / TW;
    if (w && h) {
      const landscape = attr(sz, 'orient') === 'landscape' || w > h;
      const pw = Math.min(w, h);
      const ph = Math.max(w, h);
      const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
      meta.page.size = near(pw, 8.5) && near(ph, 11) ? 'letter' : near(pw, 8.27) && near(ph, 11.69) ? 'a4' : near(pw, 8.5) && near(ph, 14) ? 'legal' : near(pw, 5.83) && near(ph, 8.27) ? 'a5' : 'custom';
      meta.page.width = Math.round(pw * 100) / 100;
      meta.page.height = Math.round(ph * 100) / 100;
      meta.page.landscape = landscape;
    }
    const mg = kid(sect, 'pgMar');
    if (mg) {
      const v = (k: string, d: number) => {
        const x = attr(mg, k);
        return x != null ? Math.round((Math.abs(parseInt(x, 10)) / TW) * 100) / 100 : d;
      };
      meta.page.margins = { top: v('top', 1), right: v('right', 1), bottom: v('bottom', 1), left: v('left', 1) };
      meta.page.headerDistance = v('header', 0.5);
      meta.page.footerDistance = v('footer', 0.5);
    }
    const start = attr(kid(sect, 'pgNumType'), 'start');
    if (start) meta.pageNumberStart = parseInt(start, 10) || 1;
    const titlePg = kid(sect, 'titlePg') && onOff(kid(sect, 'titlePg'));

    // Header/footer text, with page-number fields turned into {PAGE}/{PAGES}.
    const hfText = async (ref: Element | undefined): Promise<HeaderFooter | null> => {
      if (!ref) return null;
      const rel = rels[ref.getAttributeNS(R, 'id') || ''];
      if (!rel) return null;
      const xml = await read('word/' + rel.target.replace(/^\.\//, ''));
      if (!xml) return null;
      const hf = emptyHF();
      for (const p of Array.from(parse(xml).getElementsByTagNameNS(W, 'p'))) {
        let text = '';
        let inField = false;
        let fieldCode = '';
        let skipResult = false;
        const fieldToken = (code: string) => (code === 'PAGE' ? '{PAGE}' : code === 'NUMPAGES' || code === 'SECTIONPAGES' ? '{PAGES}' : '');
        const walk = (el: Element) => {
          for (const c of Array.from(el.children)) {
            if (c.localName === 'fldSimple') {
              const code = (attr(c, 'instr') || '').trim().split(/\s+/)[0].toUpperCase();
              text += fieldToken(code) || Array.from(c.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join('');
              continue;
            }
            if (c.localName === 'fldChar') {
              const t = attr(c, 'fldCharType');
              if (t === 'begin') {
                inField = true;
                fieldCode = '';
              } else if (t === 'separate') {
                const tok = fieldToken(fieldCode.trim().split(/\s+/)[0].toUpperCase());
                text += tok;
                skipResult = !!tok;
                inField = false;
              } else if (t === 'end') {
                inField = false;
                skipResult = false;
              }
              continue;
            }
            if (c.localName === 'instrText') {
              if (inField) fieldCode += c.textContent || '';
              continue;
            }
            if (c.localName === 't') {
              if (!inField && !skipResult) text += c.textContent || '';
            } else if (c.localName === 'tab') text += '\t';
            else if (c.children.length) walk(c);
          }
        };
        walk(p);
        if (!text.trim()) continue;
        const jc = attr(kid(kid(p, 'pPr'), 'jc'), 'val');
        const parts = text.split('\t').map((s) => s.trim());
        if (parts.length >= 3) {
          hf.left ||= parts[0];
          hf.center ||= parts[1];
          hf.right ||= parts.slice(2).filter(Boolean).join(' ');
        } else if (parts.length === 2) {
          hf.left ||= parts[0];
          hf.right ||= parts[1];
        } else if (jc === 'center') hf.center ||= parts[0];
        else if (jc === 'right' || jc === 'end') hf.right ||= parts[0];
        else hf.left ||= parts[0];
      }
      return hf;
    };
    const refs = (name: string, type: string) => kids(sect, name).find((r) => (attr(r, 'type') || 'default') === type);
    meta.header = (await hfText(refs('headerReference', 'default'))) || emptyHF();
    meta.footer = (await hfText(refs('footerReference', 'default'))) || emptyHF();
    if (titlePg) {
      meta.firstHeader = (await hfText(refs('headerReference', 'first'))) || emptyHF();
      meta.firstFooter = (await hfText(refs('footerReference', 'first'))) || emptyHF();
    }
  }

  // Comments written in Word (or anything without Kea's richer copy).
  if (wordComments.length) meta.comments = wordComments.map((c) => ({ ...c, replies: [] }));

  // ---------- Kea's own data (citations, comments, goal…) ----------
  if (extra) {
    try {
      if (extra.sources) meta.sources = extra.sources;
      // Kea's copy has replies and resolved state; keep any comments added in Word since.
      if (extra.comments) meta.comments = [...extra.comments, ...wordComments.filter((w) => !extra.comments.some((c: any) => c.id === w.id)).map((c) => ({ ...c, replies: [] }))];
      if (extra.citationStyle) meta.citationStyle = extra.citationStyle;
      if ('wordGoal' in extra) meta.wordGoal = extra.wordGoal;
      if ('pageless' in extra) meta.pageless = extra.pageless;
      // Kea's own header/footer text keeps fields like {TITLE} that Word can't store.
      if (extra.header) meta.header = extra.header;
      if (extra.footer) meta.footer = extra.footer;
      if ('firstHeader' in extra) meta.firstHeader = extra.firstHeader;
      if ('firstFooter' in extra) meta.firstFooter = extra.firstFooter;
    } catch (err) {
      console.warn('Kea data', err);
    }
  }
  return { html, meta, source: { bytes, token }, ownColours };
}
