// Saving into the Word file a document was read from (Kea 0.199). Kea's editor holds what Kea shows and edits; the file
// holds more: the styles, list definitions, sections and columns, headers and footers, fields, bookmarks, footnotes,
// tab stops, borders, spacing, fonts for other scripts, pictures' exact placement, and parts other apps added. Writing
// the file again from the editor (docxExport.ts) dropped or flattened all of that on every save, which is what "saving
// screws up the formatting" was. So a save now changes the file and nothing else in it:
//
//   - every block in the editor remembers the paragraph, table, row or cell it was read from (`origin`, docxImport.ts);
//   - the document is compared with the one that was opened, block by block. A block that is the same is written back
//     as the very text it had in word/document.xml. Blocks may be moved, removed or copied;
//   - a paragraph that changed keeps its paragraph properties and every run that wasn't touched. What Kea would write
//     for it before and after the change (docxExport.ts, for those paragraphs only) says which letters stayed, which
//     were typed, and which formatting Kea's tools changed; only that is applied to the original runs. Typed text
//     takes the formatting of the text it was typed into, as in Word;
//   - new blocks are written by docxExport.ts and put into the file, with their links, pictures, list numbering,
//     footnotes, comments and styles added to the file's own parts under new ids;
//   - what the editor never showed (empty lines it folded, bookmarks, section breaks, content it can't draw) stays
//     where it was;
//   - every other part of the file is carried over byte for byte. Nothing changed: the file itself.
//
// What can't be patched is written whole as before (saveDocx below says when): a document that wasn't read from a
// .docx, a file whose XML isn't laid out as expected, and a change to the header or footer text or to the document's
// default font and spacing.
import JSZip from 'jszip';
import { Xml, XNode, attrOf, setAttr, esc, escAttr, unesc } from './docxXml';
import { DocMeta, metaExtras } from './docMeta';
import type { DocxSource } from './docxImport';
import { LEGACY } from '../../lib/legacy';

export type JSONNode = { type: string; attrs?: any; content?: JSONNode[]; marks?: { type: string; attrs?: any }[]; text?: string };
/** The document as it was when the file was opened. */
export interface DocxBase {
  source: DocxSource;
  json: JSONNode;
  meta: DocMeta;
}
type Rebuild = (json: JSONNode, meta: DocMeta, title: string) => Promise<Uint8Array>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const layoutOf = (m: DocMeta) => ({ header: m.header, footer: m.footer, firstHeader: m.firstHeader ?? null, firstFooter: m.firstFooter ?? null, defaults: m.defaults });
const pageOf = (m: DocMeta) => ({ page: m.page, start: m.pageNumberStart });

/** True when a save of this document goes into the file it was read from. */
export function patchable(base: DocxBase | null | undefined, meta: DocMeta): boolean {
  return !!base && same(layoutOf(meta), layoutOf(base.meta));
}

/**
 * The .docx to save: the original file when nothing changed, the original with the changed blocks put in when it can
 * be patched, else the document written whole by `rebuild`.
 */
export async function saveDocx(base: DocxBase | null | undefined, json: JSONNode, meta: DocMeta, title: string, rebuild: Rebuild): Promise<Uint8Array> {
  if (!base || !patchable(base, meta)) return rebuild(json, meta, title);
  if (same(json, base.json) && same(meta, base.meta)) return base.source.bytes;
  try {
    const out = await new Patch(base, json, meta, title, rebuild).run();
    if (out) return out;
  } catch (err) {
    console.warn('Saving into the original Word file failed; writing it whole.', err);
  }
  return rebuild(json, meta, title);
}

/** True when a Word file is laid out so a save can go into it. */
export async function canPatch(bytes: Uint8Array): Promise<boolean> {
  try {
    return !!(await Pkg.open(bytes));
  } catch {
    return false;
  }
}

// ---------- A Word file's parts ----------
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT_WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const hash = (bytes: Uint8Array) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return `${bytes.length}-${(h >>> 0).toString(36)}`;
};
interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

class Pkg {
  doc!: Xml;
  body!: XNode;
  rels = new Map<string, Rel>();
  relsText = '';
  private media = new Map<string, string | null>();
  private notes: Map<string, string> | null = null;
  footnotes: Xml | null = null;
  private constructor(public zip: JSZip) {}

  static async open(bytes: Uint8Array): Promise<Pkg | null> {
    const pkg = new Pkg(await JSZip.loadAsync(bytes));
    const doc = Xml.read(await pkg.text('word/document.xml'));
    // (The patcher reads Word's own element names; a file that binds another prefix to them is written whole.)
    if (!doc || !/xmlns:w="http:\/\/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main"/.test(doc.text.slice(0, 6000))) return null;
    const root = doc.kid(doc.root, 'w:document');
    const body = doc.kid(root, 'w:body');
    if (!body) return null;
    pkg.doc = doc;
    pkg.body = body;
    pkg.relsText = (await pkg.text('word/_rels/document.xml.rels')) || '';
    for (const m of pkg.relsText.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = attrOf(m[0], 'Id');
      if (id) pkg.rels.set(id, { id, type: attrOf(m[0], 'Type') || '', target: attrOf(m[0], 'Target') || '', external: attrOf(m[0], 'TargetMode') === 'External' });
    }
    pkg.footnotes = Xml.read(await pkg.text('word/footnotes.xml'));
    // Pictures are told apart by their bytes: read the ones the document shows before anything needs them.
    for (const rel of pkg.rels.values()) if (/\/image$/.test(rel.type) && !rel.external) await pkg.loadMedia(rel.id);
    return pkg;
  }
  async text(path: string): Promise<string | null> {
    const f = this.zip.file(path);
    return f ? f.async('string') : null;
  }
  partPath(rel: Rel) {
    return rel.target.startsWith('/') ? rel.target.slice(1) : 'word/' + rel.target.replace(/^\.\//, '');
  }
  private async loadMedia(rid: string) {
    const rel = this.rels.get(rid)!;
    const f = this.zip.file(this.partPath(rel));
    this.media.set(rid, f && !/\.(emf|wmf)$/i.test(rel.target) ? hash(await f.async('uint8array')) : null);
  }
  /** What tells this picture from others (its bytes), or null when Kea doesn't show it. */
  imageKey(rid: string | undefined): string | null {
    return (rid && this.media.get(rid)) || null;
  }
  /** A footnote's text by its id (what the editor holds for it), or null for one Kea doesn't show. */
  noteKey(id: string | undefined): string | null {
    if (!this.notes) {
      this.notes = new Map();
      const x = this.footnotes;
      for (const fn of x ? x.all(x.root, 'w:footnote') : []) {
        const type = x!.attr(fn, 'w:type');
        const nid = x!.attr(fn, 'w:id');
        if (nid == null || type === 'separator' || type === 'continuationSeparator') continue;
        this.notes.set(nid, x!.all(fn, 'w:t').map((t) => x!.plain(t)).join('').trim());
      }
    }
    return id != null && this.notes.has(id) ? this.notes.get(id)! : null;
  }
}

/** Kea's own data in a Word file (citations, comments, goal…): where it is and what it holds. */
async function readKeaData(zip: JSZip): Promise<{ path: string; data: any } | null> {
  for (const name of Object.keys(zip.files).filter((n) => /^customXml\/[^/]+\.xml$/i.test(n))) {
    const xml = await zip.file(name)!.async('string');
    if (!(xml.includes('urn:kea:data') || xml.includes(LEGACY.docxDataNs))) continue;
    try {
      return { path: name, data: JSON.parse(decodeURIComponent(escape(atob(xml.replace(/<[^>]*>/g, '').trim())))) };
    } catch {
      return { path: name, data: {} };
    }
  }
  return null;
}

// ---------- A paragraph as a row of pieces ----------
// What a paragraph holds, flattened: each run's text, the single things the editor shows as one mark (a tab, a line
// break, a picture, a footnote number), and everything it doesn't show (field codes, bookmarks, comment anchors), each
// with the run it sits in and the elements around that run (a link, a tracked change, a field).
interface Wrap {
  /** Which element in the file this is (two pieces inside the same link share it). */
  id: number;
  open: string;
  close: string;
  /** What it is to Kea: 'link:<where>', 'ins:<who>', 'del:<who>', or '' for one Kea has no word for. */
  sig: string;
}
interface Run {
  id: number;
  node: XNode | null;
  open: string;
  /** The whole <w:rPr>…</w:rPr>, or ''. */
  rPr: string;
  /** How many items it is when written out piece by piece: one for each letter and each other thing in it. */
  size: number;
}
interface Piece {
  /** 'text': letters that can be split; 'one': a thing shown as one mark, kept or dropped whole; 'zw': not shown. */
  kind: 'text' | 'one' | 'zw';
  /** What the editor shows for it: the letters, or one stand-in character for a 'one'. */
  text: string;
  xml: string;
  tag: string;
  run: Run | null;
  wrap: Wrap[];
  /** The field it is inside (0: none). */
  field: number;
}
const PAGE_BREAK = '\uE001';
const KEA_STYLES = ['KeaBibliography', 'KeaTOC'].flatMap((s) => [s, LEGACY.docxStyle(s)]);

class Pieces {
  private nextId = 1;
  /** One stand-in character for each different picture, footnote and equation, the same in every file read. */
  private marks = new Map<string, string>();
  private mark(key: string) {
    if (!this.marks.has(key)) this.marks.set(key, String.fromCharCode(0xe100 + this.marks.size));
    return this.marks.get(key)!;
  }

  of(pkg: Pkg, paras: XNode[]): Piece[] {
    const x = pkg.doc;
    const out: Piece[] = [];
    const fields: number[] = [];
    const field = () => fields[fields.length - 1] || 0;
    const zw = (n: XNode, run: Run | null, wrap: Wrap[]) => out.push({ kind: 'zw', text: '', xml: x.of(n), tag: n.name, run, wrap, field: field() });
    const run = (r: XNode, wrap: Wrap[]) => {
      const rPrNode = x.kid(r, 'w:rPr');
      const me: Run = { id: this.nextId++, node: r, open: x.open(r).replace(/\/>$/, '>'), rPr: rPrNode ? x.of(rPrNode) : '', size: 0 };
      const one = (n: XNode, text: string) => out.push({ kind: 'one', text, xml: x.of(n), tag: n.name, run: me, wrap, field: field() });
      const before = out.length;
      for (const c of r.kids) {
        switch (c.name) {
          case 'w:rPr':
            break;
          case 'w:t':
          case 'w:delText':
            out.push({ kind: 'text', text: unesc(x.inner(c).replace(/<[^>]*>/g, '')), xml: '', tag: c.name, run: me, wrap, field: field() });
            break;
          case 'w:tab':
            one(c, '\t');
            break;
          case 'w:br':
            one(c, x.attr(c, 'w:type') === 'page' ? PAGE_BREAK : '\n');
            break;
          case 'w:cr':
            one(c, '\n');
            break;
          case 'w:noBreakHyphen':
            one(c, '‑');
            break;
          case 'w:sym': {
            const code = parseInt(x.attr(c, 'w:char') || '', 16);
            if (code) one(c, String.fromCharCode(code >= 0xf000 ? code - 0xf000 : code));
            else zw(c, me, wrap);
            break;
          }
          case 'w:footnoteReference': {
            const key = pkg.noteKey(x.attr(c, 'w:id'));
            if (key != null) one(c, this.mark('fn:' + key));
            else zw(c, me, wrap);
            break;
          }
          case 'w:drawing':
          case 'w:pict': {
            const text = x.of(c);
            const descr = unesc(/<wp:docPr\b[^>]*\sdescr="([^"]*)"/.exec(text)?.[1] || '');
            const math = ['kea-math:', LEGACY.mathPrefix].find((p) => descr.startsWith(p));
            const key = math ? 'math:' + descr.slice(math.length) : pkg.imageKey(/<a:blip\b[^>]*\sr:embed="([^"]*)"/.exec(text)?.[1] || /<v:imagedata\b[^>]*\sr:id="([^"]*)"/.exec(text)?.[1]);
            if (key) one(c, this.mark(key.startsWith('math:') ? key : 'img:' + key));
            else zw(c, me, wrap);
            break;
          }
          case 'w:fldChar': {
            const type = x.attr(c, 'w:fldCharType');
            if (type === 'begin') fields.push(this.nextId++);
            zw(c, me, wrap);
            if (type === 'end') fields.pop();
            break;
          }
          default:
            zw(c, me, wrap);
        }
      }
      me.size = out.slice(before).reduce((n, p) => n + (p.kind === 'text' ? p.text.length : 1), 0);
    };
    const walk = (parent: XNode, wrap: Wrap[]) => {
      for (const c of parent.kids) {
        if (c.name === 'w:pPr' || /Pr$/.test(c.name) || c.name === 'w:fldData') continue;
        if (c.name === 'w:r') run(c, wrap);
        else if (['w:hyperlink', 'w:ins', 'w:del', 'w:fldSimple', 'w:smartTag', 'w:customXml', 'w:sdt'].includes(c.name)) {
          const holder = c.name === 'w:sdt' ? x.kid(c, 'w:sdtContent') : c;
          const content = holder ? holder.kids.filter((k) => !/Pr$/.test(k.name) && k.name !== 'w:fldData') : [];
          const before = out.length;
          if (holder && content.length) {
            let sig = '';
            if (c.name === 'w:hyperlink') sig = `link:${pkg.rels.get(x.attr(c, 'r:id') || '')?.target ?? ''}#${x.attr(c, 'w:anchor') || ''}`;
            else if (c.name === 'w:ins' || c.name === 'w:del') sig = `${c.name.slice(2)}:${x.attr(c, 'w:author') || ''}`;
            walk(holder, [...wrap, { id: this.nextId++, open: x.text.slice(c.start, content[0].start), close: x.text.slice(content[content.length - 1].end, c.end), sig }]);
          }
          // (An element with nothing in it that the walk reads is kept as it is.)
          if (out.length === before) zw(c, null, wrap);
        } else if (c.name === 'm:oMath' || c.name === 'm:oMathPara') {
          // Word's own equation: the editor shows its text; the equation stays as long as some of that text does.
          const text = unesc((x.of(c).match(/<m:t\b[^>]*>[^<]*<\/m:t>/g) || []).map((t) => t.replace(/<[^>]*>/g, '')).join(''));
          out.push({ kind: text ? 'one' : 'zw', text, xml: x.of(c), tag: c.name, run: null, wrap, field: field() });
        } else zw(c, null, wrap);
      }
    };
    for (const p of paras) if (p.name === 'w:p') walk(p, []);
    return out;
  }
}

/** For each place in `a`, the place in `b` it lines up with (-1: nothing): the same letters in the same order. */
export function align(a: string, b: string): Int32Array {
  const map = new Int32Array(a.length).fill(-1);
  let pre = 0;
  const max = Math.min(a.length, b.length);
  while (pre < max && a.charCodeAt(pre) === b.charCodeAt(pre)) pre++;
  let suf = 0;
  while (suf < max - pre && a.charCodeAt(a.length - 1 - suf) === b.charCodeAt(b.length - 1 - suf)) suf++;
  for (let i = 0; i < pre; i++) map[i] = i;
  for (let i = 0; i < suf; i++) map[a.length - 1 - i] = b.length - 1 - i;
  const n = a.length - pre - suf;
  const m = b.length - pre - suf;
  // The middle: the longest run of letters both have, in order. (A very long changed stretch is taken as replaced.)
  if (n && m && n * m <= 6_000_000 && n < 65535 && m < 65535) {
    const w = m + 1;
    const t = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      const ca = a.charCodeAt(pre + i);
      for (let j = m - 1; j >= 0; j--) t[i * w + j] = ca === b.charCodeAt(pre + j) ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a.charCodeAt(pre + i) === b.charCodeAt(pre + j)) map[pre + i++] = pre + j++;
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
      else j++;
    }
  }
  return map;
}

// ---------- Properties: what Kea changed, applied to what the file had ----------
const kidsOf = (xml: string): { open: string; kids: [string, string][]; close: string } => {
  const x = Xml.read(xml);
  const root = x?.root.kids[0];
  if (!x || !root) return { open: '', kids: [], close: '' };
  return { open: x.open(root).replace(/\/>$/, '>'), kids: root.kids.map((k) => [k.name, x.of(k)]), close: `</${root.name}>` };
};
const attrsOf = (tag: string) => new Map([...tag.matchAll(/\s([\w:]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]] as [string, string]));
const OFF: Record<string, string> = { 'w:u': '<w:u w:val="none"/>', 'w:jc': '<w:jc w:val="left"/>' };
for (const t of ['b', 'bCs', 'i', 'iCs', 'strike', 'dstrike', 'caps', 'smallCaps']) OFF[`w:${t}`] = `<w:${t} w:val="0"/>`;
// (A highlight is written as w:highlight or as shading; setting or clearing one clears the other.)
const TWINS: Record<string, string> = { 'w:highlight': 'w:shd', 'w:shd': 'w:highlight' };
const PPR_ORDER = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'].map((n) => `w:${n}`);

/**
 * `orig` (a w:rPr or w:pPr of the file, or '') with what differs between `before` and `after` (what Kea would write
 * for the block as it was opened and as it is now) applied. What Kea didn't change stays exactly as the file has it.
 */
export function applyDelta(orig: string, before: string, after: string, tag: 'w:rPr' | 'w:pPr', skip: string[] = []): string {
  if (before === after) return orig;
  const b = new Map(kidsOf(before).kids);
  const a = new Map(kidsOf(after).kids);
  const o = kidsOf(orig || `<${tag}></${tag}>`);
  let kids = o.kids;
  const drop = (name: string) => (kids = kids.filter(([n]) => n !== name));
  const put = (name: string, xml: string) => {
    const at = kids.findIndex(([n]) => n === name);
    if (at >= 0) kids[at] = [name, xml];
    else if (tag === 'w:pPr') {
      // (A paragraph's properties have one allowed order.)
      const rank = (n: string) => (PPR_ORDER.indexOf(n) + 1 || PPR_ORDER.length) - 1;
      const before = kids.findIndex(([n]) => rank(n) > rank(name));
      kids.splice(before < 0 ? kids.length : before, 0, [name, xml]);
    } else {
      const tail = kids.findIndex(([n]) => n === 'w:rPrChange');
      kids.splice(tail < 0 ? kids.length : tail, 0, [name, xml]);
    }
  };
  for (const name of new Set([...b.keys(), ...a.keys()])) {
    if (skip.includes(name) || b.get(name) === a.get(name)) continue;
    const next = a.get(name);
    const had = kids.find(([n]) => n === name)?.[1];
    if (TWINS[name]) drop(TWINS[name]);
    if ((name === 'w:spacing' || name === 'w:ind') && tag === 'w:pPr' && had) {
      // Space and indents: only the values Kea sets change; the file's others (space before, a right indent) stay.
      const was = attrsOf(b.get(name) || '');
      const now = attrsOf(next || '');
      let el = had;
      for (const k of new Set([...was.keys(), ...now.keys()])) if (was.get(k) !== now.get(k)) el = setAttr(el, k, now.has(k) ? unesc(now.get(k)!) : null);
      if (attrsOf(el).size) put(name, el);
      else drop(name);
    } else if (next) put(name, next);
    else if (OFF[name]) put(name, OFF[name]);
    else drop(name);
  }
  return kids.length || orig ? `${o.open}${kids.map(([, xml]) => xml).join('')}${o.close}` : '';
}

// ---------- The editor's document as units ----------
interface ListCtx {
  kind: 'ol' | 'ul';
  level: number;
  /** The list the paragraph is an item of, and the outermost list around it. */
  list: JSONNode;
  root: JSONNode;
}
interface PUnit {
  kind: 'p';
  nodes: JSONNode[];
  src: string | null;
  list: ListCtx | null;
  claim?: boolean;
  /** Its place among what docxExport.ts is asked to write: as it is now, and as it was opened. */
  n?: number;
  b?: number;
}
interface TUnit {
  kind: 't';
  node: JSONNode;
  src: string | null;
  rows: { node: JSONNode; src: string | null; cells: { node: JSONNode; src: string | null; units: Unit[] }[] }[];
  claim?: boolean;
  n?: number;
}
interface GUnit {
  kind: 'g';
  node: JSONNode;
  src: string | null;
  claim?: boolean;
  n?: number;
}
type Unit = PUnit | TUnit | GUnit;
const listSig = (l: ListCtx | null) => (l ? `${l.kind}:${l.level}` : '');
const SPLITTERS = ['pageBreak', 'image'];

function unitsOf(nodes: JSONNode[] | undefined, token: string, list: ListCtx | null = null, out: Unit[] = []): Unit[] {
  const srcOf = (n: JSONNode) => (typeof n.attrs?.origin === 'string' && n.attrs.origin.startsWith(token + ':') ? (n.attrs.origin.slice(token.length + 1) as string) : null);
  for (const n of nodes || []) {
    const src = srcOf(n);
    const last = out[out.length - 1];
    const lastNode = last?.kind === 'p' ? last.nodes[last.nodes.length - 1] : null;
    if (n.type === 'paragraph' || n.type === 'heading') {
      // (A paragraph the file holds as one, shown in pieces around a page break or a picture, is one unit.)
      if (src && last?.kind === 'p' && last.src === src && lastNode && SPLITTERS.includes(lastNode.type)) last.nodes.push(n);
      else out.push({ kind: 'p', nodes: [n], src, list });
    } else if (SPLITTERS.includes(n.type) && src) {
      if (last?.kind === 'p' && last.src === src) last.nodes.push(n);
      else out.push({ kind: 'p', nodes: [n], src, list: null });
    } else if (n.type === 'bulletList' || n.type === 'orderedList') {
      const kind = n.type === 'bulletList' ? 'ul' : 'ol';
      const ctx: ListCtx = { kind, level: list ? list.level + 1 : 0, list: n, root: list ? list.root : n };
      for (const item of n.content || []) {
        let first = true;
        for (const child of item.content || []) {
          if ((child.type === 'paragraph' || child.type === 'heading') && first) unitsOf([child], token, ctx, out);
          else if (child.type === 'bulletList' || child.type === 'orderedList') unitsOf([child], token, ctx, out);
          else unitsOf([child], token, null, out);
          first = false;
        }
      }
    } else if (n.type === 'table') {
      out.push({
        kind: 't',
        node: n,
        src,
        rows: (n.content || []).map((row) => ({ node: row, src: srcOf(row), cells: (row.content || []).map((cell) => ({ node: cell, src: srcOf(cell), units: unitsOf(cell.content, token) })) }))
      });
    } else out.push({ kind: 'g', node: n, src });
  }
  return out;
}
const eachUnit = (units: Unit[], fn: (u: Unit) => void) => {
  for (const u of units) {
    fn(u);
    if (u.kind === 't') for (const r of u.rows) for (const c of r.cells) eachUnit(c.units, fn);
  }
};
const textOf = (nodes: JSONNode[]): string => nodes.map((n) => (n.text != null ? n.text : textOf(n.content || []))).join('\n');

// ---------- The patch ----------
const MARK = (i: number) => `\uE000${i}\uE002`;

class Patch {
  private o!: Pkg;
  private gb: Pkg | null = null;
  private gn: Pkg | null = null;
  private genB: XNode[][] = [];
  private genN: XNode[][] = [];
  private pieces = new Pieces();
  private token: string;
  /** The file's paragraphs, tables, rows and cells by the number docxImport.ts gave them. */
  private at = new Map<string, XNode>();
  private parentOf = new Map<XNode, XNode>();
  /** As opened: each source's unit, and every source the editor showed. */
  private was = new Map<string, Unit>();
  private wasCell = new Map<string, JSONNode>();
  private units: Unit[] = [];
  private askN: JSONNode[][] = [];
  private askB: JSONNode[][] = [];
  /** Parts of the file that change, and what is added to them. */
  private parts = new Map<string, string | Uint8Array>();
  private addRels: string[] = [];
  private relIds = new Map<string, string>();
  private addTypes: string[] = [];
  private styleIds = new Map<string, string>();
  private addStyles: string[] = [];
  private numIds = new Map<string, string>();
  private addAbstract: string[] = [];
  private addNums: string[] = [];
  private listNums = new Map<JSONNode, Map<string, string>>();
  private noteIds = new Map<string, string>();
  private addNotes: string[] = [];
  private wholeNotes = false;
  /** Comments: the editor's id for each of the file's, the ones gone, and the new ones' ids in the file. */
  private keaData: { path: string; data: any } | null = null;
  private goneComments = new Set<string>();
  private newComments = new Map<string, string>();
  private genComment = new Map<string, string>();
  private addComments: string[] = [];
  private oldComments = new Set<string>();
  private nextId = 0;
  private relN = 0;

  constructor(private base: DocxBase, private json: JSONNode, private meta: DocMeta, private title: string, private rebuild: Rebuild) {
    this.token = base.source.token;
  }

  async run(): Promise<Uint8Array | null> {
    const o = await Pkg.open(this.base.source.bytes);
    if (!o) return null;
    this.o = o;
    this.index();
    this.keaData = await readKeaData(o.zip);
    this.plan();
    await this.write();
    this.numText = await o.text('word/numbering.xml');
    this.stylesText = await o.text('word/styles.xml');
    const oStyles = this.readStyles(this.stylesText);
    this.oStyles = { ids: new Set(oStyles.keys()), byName: new Map([...oStyles].reverse().map(([id, s]) => [`${s.type}:${s.name}`, id])) };
    const g = this.gn || this.gb;
    this.gStyles = this.readStyles(g ? await g.text('word/styles.xml') : null);
    this.gnComments = this.gn ? await this.gn.text('word/comments.xml') : null;
    this.gNumText = this.gn ? await this.gn.text('word/numbering.xml') : null;
    // (New footnotes, comments and tracked changes get numbers nothing in the file uses.)
    for (const part of [await o.text('word/comments.xml'), o.footnotes?.text]) for (const m of (part || '').matchAll(/\sw:id="(\d+)"/g)) this.nextId = Math.max(this.nextId, +m[1] + 1);
    const x = o.doc;
    let body = this.container(o.body, this.units);
    if (body === null) return null;
    if (!same(pageOf(this.meta), pageOf(this.base.meta))) body = this.pageSetup(body);
    const docXml = x.text.slice(0, o.body.openEnd) + body + x.text.slice(o.body.closeStart);
    return this.finish(docXml);
  }

  /** Numbers the file's blocks the way docxImport.ts did (in the order they are written). */
  private index() {
    const x = this.o.doc;
    const count: Record<string, number> = { 'w:p': 0, 'w:tbl': 0, 'w:tr': 0, 'w:tc': 0 };
    const letter: Record<string, string> = { 'w:p': 'p', 'w:tbl': 't', 'w:tr': 'r', 'w:tc': 'c' };
    const walk = (n: XNode) => {
      for (const k of n.kids) {
        this.parentOf.set(k, n);
        if (k.name in count) this.at.set(letter[k.name] + count[k.name]++, k);
        if (k.kids.length) walk(k);
      }
    };
    walk(x.root);
    let max = 0;
    for (const m of x.text.matchAll(/\sw:id="(\d+)"/g)) max = Math.max(max, +m[1]);
    this.nextId = max + 1;
  }

  /** Decides what each block of the document is to the file: the same, changed, a copy, or new. */
  private plan() {
    const wasUnits = unitsOf(this.base.json.content, this.token);
    eachUnit(wasUnits, (u) => {
      if (u.src && !this.was.has(u.src)) this.was.set(u.src, u);
      if (u.kind === 't') for (const r of u.rows) for (const c of r.cells) if (c.src && !this.wasCell.has(c.src)) this.wasCell.set(c.src, c.node);
    });
    this.units = unitsOf(this.json.content, this.token);
    // Who is the file's block, when several in the document came from it (a paragraph split in two, a copy pasted):
    // the one that is still as it was, else the one that kept most of its text.
    const by = new Map<string, Unit[]>();
    eachUnit(this.units, (u) => {
      const ok = u.src && this.at.has(u.src) && this.was.get(u.src)?.kind === u.kind;
      if (!ok) u.src = null;
      else by.set(u.src!, [...(by.get(u.src!) || []), u]);
    });
    for (const [src, list] of by) {
      const was = this.was.get(src)!;
      let best = list.find((u) => this.sameAs(u, was));
      if (!best && was.kind === 'p') {
        const t0 = textOf(was.nodes);
        const kept = (u: Unit) => {
          const t = textOf((u as PUnit).nodes);
          const m = align(t0.slice(0, 4000), t.slice(0, 4000));
          return m.reduce((n, v) => n + (v >= 0 ? 1 : 0), 0);
        };
        best = list.map((u) => [kept(u), u] as [number, Unit]).reduce((a, c) => (c[0] > a[0] ? c : a))[1];
      }
      (best || list[0]).claim = true;
    }
    // What docxExport.ts has to write: every block that isn't the file's own, unchanged.
    const ask = (u: Unit) => {
      if (u.kind === 'p') {
        if (u.claim && this.sameAs(u, this.was.get(u.src!)!)) return;
        u.n = this.askN.push(u.nodes) - 1;
        if (u.src) u.b = this.askB.push((this.was.get(u.src) as PUnit).nodes) - 1;
      } else if (u.kind === 't') {
        if (u.claim && this.sameAs(u, this.was.get(u.src!)!)) return;
        u.n = this.askN.push([u.node]) - 1;
        for (const r of u.rows) for (const c of r.cells) c.units.forEach(ask);
      } else if (!(u.claim && this.sameAs(u, this.was.get(u.src!)!))) u.n = this.askN.push([u.node]) - 1;
    };
    this.units.forEach(ask);

    // Comments taken off since the file was opened.
    const ids = (json: JSONNode, out = new Set<string>()) => {
      for (const m of json.marks || []) if (m.type === 'comment' && m.attrs?.id) out.add(m.attrs.id);
      (json.content || []).forEach((c) => ids(c, out));
      return out;
    };
    const then = ids(this.base.json);
    const now = ids(this.json);
    const named: Record<string, string> = this.keaData?.data?.commentIds || {};
    const x = this.o.doc;
    for (const c of x.text.matchAll(/<w:commentRangeStart\b[^>]*>|<w:commentReference\b[^>]*>/g)) {
      const wid = attrOf(c[0], 'w:id');
      if (wid == null) continue;
      const id = named[wid] || `w${wid}`;
      this.oldComments.add(id);
      if (then.has(id) && !now.has(id)) this.goneComments.add(wid);
    }
    for (const id of then) this.oldComments.add(id);
  }
  private sameAs(u: Unit, was: Unit) {
    if (u.kind === 'p') return was.kind === 'p' && same(u.nodes, was.nodes) && listSig(u.list) === listSig(was.list);
    return was.kind === u.kind && same(u.node, (was as TUnit | GUnit).node);
  }

  /** Has docxExport.ts write the asked blocks, as they are now and as they were opened, and reads the two results. */
  private async write() {
    const make = async (ask: JSONNode[][], meta: DocMeta): Promise<[Pkg | null, XNode[][]]> => {
      if (!ask.length) return [null, []];
      const content: JSONNode[] = [];
      ask.forEach((nodes, i) => content.push({ type: 'paragraph', content: [{ type: 'text', text: MARK(i) }] }, ...nodes));
      const pkg = await Pkg.open(await this.rebuild({ type: 'doc', content }, meta, this.title));
      if (!pkg) throw new Error('docxExport.ts wrote a file this cannot read');
      const out: XNode[][] = ask.map(() => []);
      let cur = -1;
      for (const k of pkg.body.kids) {
        const m = k.name === 'w:p' ? /^\uE000(\d+)\uE002$/.exec(pkg.doc.plain(k)) : null;
        if (m) cur = +m[1];
        else if (cur >= 0 && k.name !== 'w:sectPr') out[cur].push(k);
      }
      return [pkg, out];
    };
    [this.gn, this.genN] = await make(this.askN, this.meta);
    [this.gb, this.genB] = await make(this.askB, this.base.meta);
    // Which of the editor's comments each number in the new text stands for.
    if (this.gn) for (const [n, id] of Object.entries(((await readKeaData(this.gn.zip))?.data?.commentIds || {}) as Record<string, string>)) this.genComment.set(n, id);
  }

  // ---------- Blocks ----------
  /** The source number of one of the file's blocks, or null. */
  private srcOf = (() => {
    let rev: Map<XNode, string> | null = null;
    return (n: XNode) => {
      if (!rev) rev = new Map([...this.at].map(([k, v]) => [v, k]));
      return rev.get(n) ?? null;
    };
  })();

  /**
   * What goes inside one of the file's block containers (the body, a table cell, a content control) for the units the
   * editor now has there. `holder` null: a new cell.
   */
  private container(holder: XNode | null, units: Unit[], skipFirst = 0): string | null {
    const x = this.o.doc;
    const kids = holder ? holder.kids.slice(skipFirst) : [];
    // What each of the file's blocks here is to the editor: one it showed (itself, or a control with shown blocks
    // inside), or one it never showed.
    type Kid = { node: XNode; src: string | null; inside: Set<string> | null; owned: boolean };
    const info: Kid[] = kids.map((node) => {
      const src = node.name === 'w:p' || node.name === 'w:tbl' ? this.srcOf(node) : null;
      const shown = src && this.was.has(src) ? src : null;
      let inside: Set<string> | null = null;
      if (!shown && (node.name === 'w:sdt' || node.name === 'w:customXml')) {
        inside = new Set();
        const walk = (n: XNode) => {
          for (const k of n.kids) {
            const s = k.name === 'w:p' || k.name === 'w:tbl' ? this.srcOf(k) : null;
            if (s && this.was.has(s)) inside!.add(s);
            else if (k.kids.length && k.name !== 'w:tbl') walk(k);
          }
        };
        walk(node);
        if (!inside.size) inside = null;
      }
      const style = node.name === 'w:p' ? x.attr(x.kid(x.kid(node, 'w:pPr'), 'w:pStyle'), 'w:val') : undefined;
      return { node, src: shown, inside, owned: !shown && !!style && KEA_STYLES.includes(style) };
    });
    const whole = (k: Kid, i: number) => x.text.slice(i ? info[i - 1].node.end : holder ? (skipFirst ? holder.kids[skipFirst - 1].end : holder.openEnd) : 0, k.node.end);

    // Which unit stands where each shown block stood.
    const unitAt = new Map<Kid, number>();
    const kidOf = new Map<string, Kid>();
    for (const k of info) {
      if (k.src) kidOf.set(k.src, k);
      for (const s of k.inside || []) kidOf.set(s, k);
    }
    units.forEach((u, i) => {
      const k = u.claim && u.src ? kidOf.get(u.src) : undefined;
      if (k && !unitAt.has(k)) unitAt.set(k, i);
    });
    // What the editor never showed stays behind the shown block it followed; after the last shown block, at the end.
    const after = new Map<number, string[]>();
    const push = (at: number, s: string) => after.set(at, [...(after.get(at) || []), s]);
    let anchor = -1;
    let lastShown = -1;
    info.forEach((k, i) => (k.src || k.inside ? (lastShown = i) : 0));
    info.forEach((k, i) => {
      if (k.src || k.inside) {
        if (unitAt.has(k)) anchor = unitAt.get(k)!;
        else if (k.src && !this.claimed(k.src) && k.node.name === 'w:p') {
          // A removed paragraph that ended a section: the section's settings stay, on an empty paragraph.
          const sect = x.kid(x.kid(k.node, 'w:pPr'), 'w:sectPr');
          if (sect) push(anchor, `<w:p><w:pPr>${x.of(sect)}</w:pPr></w:p>`);
        }
      } else if (k.owned) {
        // Kea's own bibliography and contents lines belong to the title above them: kept only when that block is
        // written as the file has it.
        const title = info.slice(0, i).reverse().find((p) => !p.owned);
        const at = title ? unitAt.get(title) : undefined;
        if (at !== undefined && units[at].n === undefined) push(at, whole(k, i));
      } else push(i > lastShown ? units.length : anchor, whole(k, i));
    });

    let out = (after.get(-1) || []).join('');
    const done = new Set<Kid>();
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const k = u.claim && u.src ? kidOf.get(u.src) : undefined;
      if (k?.inside && !done.has(k)) {
        // A content control: the units that came from inside it, as far as they still follow each other.
        let j = i;
        while (j + 1 < units.length && units[j + 1].claim && units[j + 1].src && k.inside.has(units[j + 1].src!)) j++;
        const inner = k.node.name === 'w:sdt' ? x.kid(k.node, 'w:sdtContent')! : k.node;
        const first = inner.kids.findIndex((c) => !/Pr$/.test(c.name));
        const body = this.container(inner, units.slice(i, j + 1), Math.max(0, first));
        if (body === null) return null;
        const gap = whole(k, info.indexOf(k)).slice(0, -(k.node.end - k.node.start));
        out += gap + x.text.slice(k.node.start, first > 0 ? inner.kids[first - 1].end : inner.openEnd) + body + x.text.slice(inner.closeStart, k.node.end);
        done.add(k);
        for (let t = i; t <= j; t++) out += (after.get(t) || []).join('');
        i = j;
        continue;
      }
      const xml = this.unit(u, k && !k.inside && !done.has(k) ? whole(k, info.indexOf(k)) : null);
      if (xml === null) return null;
      if (k) done.add(k);
      out += xml + (after.get(i) || []).join('');
    }
    out += (after.get(units.length) || []).join('');
    if (holder && holder.kids.length > skipFirst) out += x.text.slice(holder.kids[holder.kids.length - 1].end, holder.closeStart);
    // (A table cell must hold a paragraph.)
    if (holder?.name === 'w:tc' && !/<w:p[ >/]/.test(out)) out += '<w:p/>';
    return out;
  }
  private claimedSet: Set<string> | null = null;
  private claimed(src: string) {
    if (!this.claimedSet) {
      this.claimedSet = new Set();
      eachUnit(this.units, (u) => u.claim && u.src && this.claimedSet!.add(u.src));
    }
    return this.claimedSet.has(src);
  }

  /** One unit's XML. `own`: the file's text for it when it stands here (with what was written before it), else null. */
  private unit(u: Unit, own: string | null): string | null {
    const x = this.o.doc;
    const node = u.claim && u.src ? this.at.get(u.src)! : null;
    const lead = own && node ? own.slice(0, own.length - (node.end - node.start)) : '';
    if (node && u.n === undefined) return lead + x.of(node);
    if (u.kind === 'g') return lead + this.adopt(this.genN[u.n!].map((n) => this.gn!.doc.of(n)).join(''));
    if (u.kind === 't') {
      const t = node ? this.table(u, node) : null;
      return lead + (t ?? this.newTable(u, node));
    }
    return lead + this.paragraph(u, node);
  }

  // ---------- Tables ----------
  /** The file's table with its rows and cells as the editor now has them, or null when its shape changed. */
  private table(u: TUnit, tbl: XNode): string | null {
    const x = this.o.doc;
    const rows = x.kids(tbl, 'w:tr');
    if (!rows.length) return null;
    const used = new Set<XNode>();
    const out: string[] = [];
    const plan = u.rows.map((r) => {
      const tr = r.src ? this.at.get(r.src) : undefined;
      const mine = tr && rows.includes(tr) && !used.has(tr) ? tr : null;
      if (mine) used.add(mine);
      return mine;
    });
    for (let i = 0; i < u.rows.length; i++) {
      const r = u.rows[i];
      // A row the file doesn't have is made like the nearest one it does (the row above, else below).
      let tr = plan[i];
      const fresh = !tr;
      if (!tr) tr = plan.slice(0, i).reverse().find(Boolean) || plan.slice(i + 1).find(Boolean) || null;
      if (!tr) return null;
      const cells = x.kids(tr, 'w:tc');
      // (Merged-down cells are in the file's row but not in the editor's.)
      const shownCells = cells.filter((tc) => {
        const vm = x.kid(x.kid(tc, 'w:tcPr'), 'w:vMerge');
        return !vm || x.attr(vm, 'w:val') === 'restart';
      });
      if (shownCells.length !== r.cells.length || (fresh && shownCells.length !== cells.length)) return null;
      const made = new Map<XNode, string>();
      for (let c = 0; c < r.cells.length; c++) {
        const cell = r.cells[c];
        const tc = shownCells[c];
        const was = !fresh && cell.src && this.at.get(cell.src) === tc ? this.wasCell.get(cell.src) : null;
        if (!fresh && (!was || (was.attrs?.colspan || 1) !== (cell.node.attrs?.colspan || 1) || (was.attrs?.rowspan || 1) !== (cell.node.attrs?.rowspan || 1))) return null;
        if (fresh && ((cell.node.attrs?.colspan || 1) !== +(x.attr(x.kid(x.kid(tc, 'w:tcPr'), 'w:gridSpan'), 'w:val') || 1) || (cell.node.attrs?.rowspan || 1) !== 1)) return null;
        const pr = x.kid(tc, 'w:tcPr');
        const skip = pr ? tc.kids.indexOf(pr) + 1 : 0;
        const body = fresh ? this.container(null, cell.units) : this.container(tc, cell.units, skip);
        if (body === null) return null;
        const head = fresh ? `<w:tc>${pr ? x.of(pr).replace(/<w:vMerge\b[^>]*\/>/, '') : ''}` : x.text.slice(tc.start, skip ? tc.kids[skip - 1].end : tc.openEnd);
        made.set(tc, `${head}${body}${fresh && !/<w:p[ >/]/.test(body) ? '<w:p/>' : ''}</w:tc>`);
      }
      // The row: its own text, with each shown cell replaced.
      let row = '';
      let at = tr.start;
      for (const tc of cells) {
        if (!made.has(tc)) continue;
        row += x.text.slice(at, tc.start) + made.get(tc);
        at = tc.end;
      }
      row += x.text.slice(at, tr.end);
      // (A new row is not a second heading row.)
      out.push(fresh ? row.replace(/<w:tblHeader\b[^>]*\/>/, '') : row);
    }
    return x.text.slice(tbl.start, rows[0].start) + out.join('') + x.text.slice(rows[rows.length - 1].end, tbl.end);
  }
  /** A table written new by docxExport.ts: with the file's table properties, and each cell the file had kept as it was. */
  private newTable(u: TUnit, tbl: XNode | null): string | null {
    const gx = this.gn!.doc;
    const gen = this.genN[u.n!].find((n) => n.name === 'w:tbl');
    if (!gen) return null;
    const x = this.o.doc;
    let out = gx.text.slice(gen.start, gen.openEnd);
    const usedCells = new Set<XNode>();
    const genRows = gx.kids(gen, 'w:tr');
    for (const k of gen.kids) {
      if (k.name === 'w:tblPr' && tbl && x.kid(tbl, 'w:tblPr')) out += x.of(x.kid(tbl, 'w:tblPr')!);
      else if (k.name !== 'w:tr') out += this.adopt(gx.of(k));
      else {
        const r = u.rows[genRows.indexOf(k)];
        // (docxExport.ts adds a cell under each one that is merged down; the editor's cells are the others, in order.)
        const mine = gx.kids(k, 'w:tc').filter((tc) => {
          const vm = gx.kid(gx.kid(tc, 'w:tcPr'), 'w:vMerge');
          return !vm || gx.attr(vm, 'w:val') === 'restart';
        });
        let row = gx.text.slice(k.start, k.openEnd);
        for (const tc of k.kids) {
          const cell = r?.cells[mine.indexOf(tc)];
          const old = cell?.src ? this.at.get(cell.src) : undefined;
          if (tc.name !== 'w:tc' || !cell || !old || usedCells.has(old) || !this.wasCell.has(cell.src!)) {
            row += tc.name === 'w:tc' && cell ? this.genCell(tc, cell.units) : this.adopt(gx.of(tc));
            continue;
          }
          usedCells.add(old);
          // The file's cell: its fill, borders and alignment, with the new width and merging.
          const pr = x.kid(old, 'w:tcPr');
          const genPr = gx.kid(tc, 'w:tcPr');
          const keep = pr ? kidsOf(x.of(pr)).kids.filter(([n]) => !['w:tcW', 'w:gridSpan', 'w:vMerge', 'w:hMerge'].includes(n)) : [];
          const shape = genPr ? kidsOf(gx.of(genPr)).kids.filter(([n]) => ['w:tcW', 'w:gridSpan', 'w:vMerge'].includes(n)) : [];
          const order = ['w:tcW', 'w:gridSpan', 'w:vMerge'];
          const tcPr = [...shape.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])), ...keep].map(([, s]) => s).join('');
          const body = this.container(old, cell.units, pr ? old.kids.indexOf(pr) + 1 : 0);
          if (body === null) return null;
          row += `<w:tc>${tcPr ? `<w:tcPr>${tcPr}</w:tcPr>` : ''}${body}</w:tc>`;
        }
        out += row + gx.text.slice(k.closeStart, k.end);
      }
    }
    return out + gx.text.slice(gen.closeStart, gen.end);
  }
  /** A new cell as docxExport.ts wrote it, with the blocks inside that came from the file kept as they were. */
  private genCell(tc: XNode, units: Unit[]): string {
    const gx = this.gn!.doc;
    const pr = gx.kid(tc, 'w:tcPr');
    const body = units.some((u) => u.src) ? this.container(null, units) : null;
    if (body === null) return this.adopt(gx.of(tc));
    return `<w:tc>${pr ? this.adopt(gx.of(pr)) : ''}${body}${/<w:p[ >/]/.test(body) ? '' : '<w:p/>'}</w:tc>`;
  }

  // ---------- Paragraphs ----------
  private paragraph(u: PUnit, own: XNode | null): string {
    const x = this.o.doc;
    const g = this.gn!;
    const genN = this.genN[u.n!].filter((n) => n.name === 'w:p');
    const like = own || (u.src ? this.at.get(u.src)! : null);
    if (!like || like.name !== 'w:p') {
      // New: as docxExport.ts wrote it, in the list it now sits in.
      const xml = genN.map((n) => this.adopt(g.doc.of(n)));
      if (u.list && genN.length) {
        const p = genN[0];
        const pr = g.doc.kid(p, 'w:pPr');
        const rest = this.adopt(g.doc.text.slice(pr ? pr.end : p.openEnd, p.closeStart));
        xml[0] = `${g.doc.open(p).replace(/\/>$/, '>')}${this.listed(pr ? this.adopt(g.doc.of(pr)) : '', u, false)}${rest}</w:p>`;
      }
      return xml.join('');
    }
    const was = this.was.get(u.src!) as PUnit;
    const genB = u.b !== undefined ? this.genB[u.b].filter((n) => n.name === 'w:p') : [];
    // Paragraph properties: the file's, with what Kea changed.
    const pPrNode = x.kid(like, 'w:pPr');
    let pPr = pPrNode ? x.of(pPrNode) : '';
    if (!own) pPr = pPr.replace(/<w:sectPr\b[\s\S]*<\/w:sectPr>|<w:sectPr\b[^>]*\/>/, '');
    const gpPr = (pkg: Pkg | null, list: XNode[]) => {
      const n = list[0] && pkg ? pkg.doc.kid(list[0], 'w:pPr') : null;
      return n ? pkg!.doc.of(n) : '';
    };
    pPr = applyDelta(pPr, this.styled(gpPr(this.gb, genB)), this.adopt(gpPr(g, genN)), 'w:pPr', ['w:numPr', 'w:rPr']);
    if (listSig(u.list) !== listSig(was.list)) pPr = this.listed(pPr, u, true);
    if (/^<w:pPr\b[^>]*><\/w:pPr>$/.test(pPr)) pPr = '';

    const O = this.pieces.of(this.o, [like]);
    const B = this.gb ? this.pieces.of(this.gb, genB) : [];
    const N = this.pieces.of(g, genN);
    const markRPr = pPrNode && x.kid(pPrNode, 'w:rPr') ? x.of(x.kid(pPrNode, 'w:rPr')!) : '';
    const inner = this.merge(O, B, N, !own, markRPr);
    return `${x.open(like).replace(/\/>$/, '>')}${pPr}${inner}</w:p>`;
  }

  /** Paragraph properties numbered or bulleted as the editor's list says, or not at all. `own`: they are the file's. */
  private listed(pPr: string, u: PUnit, own: boolean): string {
    const num = u.list ? this.numFor(u) : null;
    const k = kidsOf(pPr || '<w:pPr></w:pPr>');
    let kids = k.kids.filter(([n]) => n !== 'w:numPr');
    if (num) {
      const rank = (n: string) => (PPR_ORDER.indexOf(n) + 1 || PPR_ORDER.length) - 1;
      const at = kids.findIndex(([n]) => rank(n) > rank('w:numPr'));
      kids.splice(at < 0 ? kids.length : at, 0, ['w:numPr', `<w:numPr><w:ilvl w:val="${num.level}"/><w:numId w:val="${num.id}"/></w:numPr>`]);
      // (The list sets the indent.)
      if (!own) kids = kids.filter(([n]) => n !== 'w:ind');
    } else kids = kids.filter(([n, xml]) => n !== 'w:ind' || !/w:hanging=/.test(xml));
    return kids.length ? `${k.open}${kids.map(([, s]) => s).join('')}${k.close}` : '';
  }
  /** The file's list a paragraph now belongs to: a neighbour's in the same list, else a new one. */
  private numFor(u: PUnit): { id: string; level: number } {
    const x = this.o.doc;
    const l = u.list!;
    const donor = (list: JSONNode): { id: string; level: number } | null => {
      for (const item of list.content || []) {
        const first = item.content?.[0];
        const src = typeof first?.attrs?.origin === 'string' && first.attrs.origin.startsWith(this.token + ':') ? first.attrs.origin.slice(this.token.length + 1) : null;
        // (Only an item that was this kind of list when the file was opened: bullets turned into numbers aren't.)
        const was = src ? this.was.get(src) : undefined;
        const node = src && was?.kind === 'p' && was.list?.kind === l.kind ? this.at.get(src) : null;
        const numPr = node ? x.kid(x.kid(node, 'w:pPr'), 'w:numPr') : null;
        const id = x.attr(x.kid(numPr, 'w:numId'), 'w:val');
        if (id && id !== '0') return { id, level: +(x.attr(x.kid(numPr, 'w:ilvl'), 'w:val') || 0) };
      }
      return null;
    };
    const hit = donor(l.list);
    if (hit) return hit;
    // A list the file doesn't have: bullets or numbers of its own, one per list in the editor.
    const mine = this.listNums.get(l.root) || new Map<string, string>();
    this.listNums.set(l.root, mine);
    if (!mine.has(l.kind)) mine.set(l.kind, this.newNum(l.kind));
    return { id: mine.get(l.kind)!, level: Math.min(8, l.level) };
  }
  private numText: string | null | undefined;
  private usedNumIds(): number[] {
    const text = this.numText || '';
    return [...text.matchAll(/w:(?:numId|abstractNumId)="(\d+)"/g)].map((m) => +m[1]);
  }
  private numSeq = 0;
  private newNum(kind: 'ol' | 'ul'): string {
    const next = Math.max(0, ...this.usedNumIds()) + 1 + this.numSeq++;
    const bullets = ['●', '○', '■'];
    const formats = ['decimal', 'lowerLetter', 'lowerRoman'];
    const levels = Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${kind === 'ul' ? 'bullet' : formats[i % 3]}"/><w:lvlText w:val="${kind === 'ul' ? bullets[i % 3] : `%${i + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${540 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('');
    this.addAbstract.push(`<w:abstractNum w:abstractNumId="${next}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`);
    this.addNums.push(`<w:num w:numId="${next}"><w:abstractNumId w:val="${next}"/></w:num>`);
    return String(next);
  }

  /**
   * A changed paragraph's content: the file's runs where the text stayed, what was typed in between, and Kea's
   * formatting changes on top. `O`: the file's paragraph; `B` and `N`: what docxExport.ts writes for it as opened and
   * as it is now.
   */
  private merge(O: Piece[], B: Piece[], N: Piece[], copy: boolean, markRPr: string): string {
    type Pos = { p: number; k: number };
    const flat = (ps: Piece[]) => {
      let s = '';
      const at: Pos[] = [];
      ps.forEach((piece, p) => {
        for (let k = 0; k < piece.text.length; k++) at.push({ p, k });
        s += piece.text;
      });
      return { s, at };
    };
    const fo = flat(O);
    const fb = flat(B);
    const fn = flat(N);
    const ob = align(fo.s, fb.s);
    const bn = align(fb.s, fn.s);
    // Where each of the file's letters went: a place in the new text, gone (-1), or never in the editor (-2: stays
    // while the letter before it does).
    const dest = new Int32Array(fo.s.length);
    let prev = -1;
    let seen = false;
    for (let i = 0; i < dest.length; i++) {
      if (ob[i] >= 0) {
        dest[i] = bn[ob[i]];
        prev = dest[i];
        seen = true;
      } else dest[i] = seen ? (prev >= 0 ? -2 : -1) : -3;
    }
    // (Letters before the first one the editor showed go with that first one.)
    const firstShown = [...dest].find((d) => d !== -3);
    for (let i = 0; i < dest.length && dest[i] === -3; i++) dest[i] = firstShown === undefined || firstShown >= 0 ? -2 : -1;
    // A thing kept or dropped whole (a field's result, an equation) goes by any of its letters.
    const keptPiece = new Array<boolean>(O.length).fill(false);
    fo.at.forEach((pos, i) => {
      if (dest[i] !== -1) keptPiece[pos.p] = true;
    });
    const fromO = new Int32Array(fn.s.length).fill(-1);
    dest.forEach((d, i) => {
      if (d >= 0) fromO[d] = i;
    });
    // Fields whose shown text is all gone go too (their codes would write the text back).
    const fieldHad = new Set<number>();
    const fieldHas = new Set<number>();
    O.forEach((p, i) => {
      if (!p.field || !p.text) return;
      fieldHad.add(p.field);
      if (keptPiece[i]) fieldHas.add(p.field);
    });

    // What the paragraph is made of now, in order.
    interface Item {
      /** The run it is written in (pieces of one run that stay together are one run again), or '' outside any run. */
      key: string;
      open: string;
      rPr: string;
      wrap: Wrap[];
      /** Letters to write as text, or ready XML. */
      text?: string;
      xml?: string;
      /** For the file's own run written whole: which piece of it this is. */
      of?: Piece;
      whole?: boolean;
    }
    const items: Item[] = [];
    const bRun = (i: number) => (ob[i] >= 0 ? B[fb.at[ob[i]].p] : null);
    const sigOf = (w: Wrap[]) => w.map((c) => c.sig).filter(Boolean).join('|');
    const adopted = new Map<number, Wrap>();
    const adoptWrap = (w: Wrap[]): Wrap[] =>
      w
        .filter((c) => c.sig)
        .map((c) => {
          if (!adopted.has(c.id)) adopted.set(c.id, { ...c, open: this.fresh(this.adopt(c.open)), id: -c.id });
          return adopted.get(c.id)!;
        });
    let nAt = 0;
    const newZw = N.map((p, i) => ({ p, i, before: 0 })).filter((z) => z.p.kind === 'zw');
    {
      let chars = 0;
      N.forEach((p, i) => {
        const z = newZw.find((q) => q.i === i);
        if (z) z.before = chars;
        chars += p.text.length;
      });
    }
    let zAt = 0;
    /** New comment anchors that stand before place `n` of the new text. */
    const anchors = (n: number) => {
      for (; zAt < newZw.length && newZw[zAt].before <= n; zAt++) {
        const z = newZw[zAt].p;
        const xml = this.newAnchor(z);
        if (!xml) continue;
        if (z.run) items.push({ key: `N|z${zAt}`, open: '<w:r>', rPr: this.adopt(z.run.rPr), wrap: [], xml });
        else items.push({ key: '', open: '', rPr: '', wrap: [], xml });
      }
    };
    /** What was typed at place `n` of the new text, formatted like the file's letter `like` plus Kea's changes. */
    const typed = (n: number, like: number) => {
      const np = N[fn.at[n].p];
      const base = like >= 0 ? O[fo.at[like].p] : null;
      const bp = like >= 0 ? bRun(like) : null;
      const baseRPr = base?.run ? base.run.rPr : base ? '' : markRPr;
      const rPr = this.rPr(baseRPr, bp?.run?.rPr || '', np.run?.rPr || '');
      const sameWrap = !!base && sigOf(bp?.wrap || []) === sigOf(np.wrap);
      const wrap = sameWrap ? base!.wrap : adoptWrap(np.wrap);
      const key = base?.run && sameWrap && rPr === base.run.rPr ? `O${base.run.id}` : `N|${rPr}|${wrap.map((w) => w.id).join(',')}`;
      const open = base?.run && key.startsWith('O') ? base.run.open : '<w:r>';
      if (np.kind === 'text') items.push({ key, open, rPr, wrap, text: fn.s[n] });
      else if (fn.at[n].k === 0) items.push({ key, open, rPr: np.run ? rPr : '', wrap, xml: this.adopt(np.xml) });
    };
    const flush = (like: number) => {
      while (nAt < fn.s.length && fromO[nAt] < 0) {
        anchors(nAt);
        typed(nAt, like);
        nAt++;
      }
    };
    /** The file's letter the next typed text takes after: the one it replaces, else the one before, else the one after. */
    const likeAt = (i: number) => {
      for (let j = i + 1; j < dest.length && dest[j] < 0; j++) if (dest[j] === -1) return j;
      if (i >= 0) return i;
      return dest.length ? 0 : -1;
    };
    let waitField = 0;
    let last = -1;
    let oAt = 0;
    const nextKeptField = (from: number) => {
      for (let j = from; j < dest.length; j++) if (dest[j] >= 0) return O[fo.at[j].p].field;
      return 0;
    };
    flush(likeAt(-1));
    O.forEach((piece, pi) => {
      if (waitField && piece.field !== waitField) {
        waitField = 0;
        flush(likeAt(last));
      }
      const dropField = piece.field && fieldHad.has(piece.field) && !fieldHas.has(piece.field);
      const item = (extra: Partial<Item>): Item => ({ key: piece.run ? `O${piece.run.id}` : '', open: piece.run?.open || '', rPr: piece.run?.rPr || '', wrap: piece.wrap, of: piece, ...extra });
      if (piece.kind === 'zw') {
        if (dropField || this.goneAnchor(piece) || (copy && /^w:(bookmark|commentR|perm|moveFromRange|moveToRange)/.test(piece.tag))) return;
        if (copy && piece.field && !fieldHas.has(piece.field)) return;
        items.push(item({ xml: piece.xml, whole: true }));
        return;
      }
      const start = oAt;
      oAt += piece.text.length;
      if (piece.kind === 'one') {
        const i = start;
        const kept = keptPiece[pi];
        if (kept && piece.run) {
          const d = dest[i];
          const bp = bRun(i);
          const np = d >= 0 ? N[fn.at[d].p] : null;
          const rPr = bp && np ? this.rPr(piece.run.rPr, bp.run?.rPr || '', np.run?.rPr || '') : piece.run.rPr;
          const xml = bp && np ? this.resized(piece.xml, bp.xml, np.xml) : piece.xml;
          if (d >= 0) anchors(d);
          items.push(item({ xml, rPr, key: rPr === piece.run.rPr ? `O${piece.run.id}` : `O${piece.run.id}|${rPr}`, whole: rPr === piece.run.rPr && xml === piece.xml }));
        } else if (kept) items.push(item({ xml: piece.xml, whole: true }));
        for (let k = start; k < oAt; k++) if (dest[k] >= 0) nAt = Math.max(nAt, dest[k] + 1);
        if (kept) last = oAt - 1;
      } else {
        for (let i = start; i < oAt; i++) {
          const d = dest[i];
          if (d === -1) continue;
          if (d >= 0) {
            anchors(d);
            nAt = d + 1;
          }
          const bp = d >= 0 ? bRun(i) : null;
          const np = d >= 0 ? N[fn.at[d].p] : null;
          let rPr = piece.run!.rPr;
          let wrap = piece.wrap;
          if (bp && np) {
            rPr = this.rPr(rPr, bp.run?.rPr || '', np.run?.rPr || '');
            if (sigOf(bp.wrap) !== sigOf(np.wrap)) wrap = [...piece.wrap.filter((w) => !w.sig), ...adoptWrap(np.wrap)];
          }
          const plain = rPr === piece.run!.rPr && wrap === piece.wrap;
          items.push(item({ text: fo.s[i], rPr, wrap, key: plain ? `O${piece.run!.id}` : `O${piece.run!.id}|${rPr}|${wrap.map((w) => w.id).join(',')}`, whole: plain && i === start && piece.text.length === 1 }));
          last = i;
          // What was typed after this letter goes right behind it; after a field's result, behind the field.
          if (nAt < fn.s.length && fromO[nAt] < 0) {
            if (piece.field && nextKeptField(i + 1) !== piece.field) waitField = piece.field;
            else flush(likeAt(i));
          }
        }
        // (A run's text that stayed whole is marked so the run can be written as the file has it.)
        const mine = items.filter((it) => it.of === piece && it.text !== undefined);
        if (mine.length === piece.text.length && mine.every((it) => it.key === `O${piece.run!.id}`)) mine.forEach((it) => (it.whole = true));
      }
      if (piece.kind === 'one' && nAt < fn.s.length && fromO[nAt] < 0 && keptPiece[pi]) {
        if (piece.field && nextKeptField(oAt) !== piece.field) waitField = piece.field;
        else flush(likeAt(oAt - 1));
      }
    });
    flush(likeAt(last));
    anchors(fn.s.length);

    // Written out: runs put back together, inside the elements they were in.
    let out = '';
    const openWrap: Wrap[] = [];
    const closeTo = (depth: number) => {
      while (openWrap.length > depth) out += openWrap.pop()!.close;
    };
    for (let i = 0; i < items.length; ) {
      const it = items[i];
      let depth = 0;
      while (depth < openWrap.length && depth < it.wrap.length && openWrap[depth].id === it.wrap[depth].id) depth++;
      closeTo(depth);
      for (const w of it.wrap.slice(depth)) {
        openWrap.push(w);
        out += w.open;
      }
      if (!it.key) {
        out += it.xml || '';
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < items.length && items[j + 1].key === it.key && sameIds(items[j + 1].wrap, it.wrap)) j++;
      const group = items.slice(i, j + 1);
      const run = it.of?.run;
      // The file's own run, all of it and nothing else: as the file has it.
      if (run?.node && group.length === run.size && group.every((p) => p.whole && p.of?.run === run)) {
        out += this.o.doc.of(run.node);
      } else {
        const inDel = it.wrap.some((w) => /^<w:(del|moveFrom)\b/.test(w.open));
        let body = '';
        let text = '';
        const endText = () => {
          if (text) body += `<w:${inDel ? 'delText' : 't'} xml:space="preserve">${esc(text)}</w:${inDel ? 'delText' : 't'}>`;
          text = '';
        };
        for (const p of group) {
          if (p.text !== undefined) text += p.text;
          else {
            endText();
            body += p.xml;
          }
        }
        endText();
        if (body) out += `${it.open}${it.rPr}${body}</w:r>`;
      }
      i = j + 1;
    }
    closeTo(0);
    return out;
  }
  /** The file's picture with the size Kea now gives it, when that changed. */
  private resized(xml: string, before: string, after: string): string {
    const size = (s: string) => /<wp:extent\b[^>]*\scx="(\d+)"[^>]*\scy="(\d+)"/.exec(s);
    const b = size(before);
    const a = size(after);
    if (!b || !a || (b[1] === a[1] && b[2] === a[2])) return xml;
    return xml.replace(/(<(?:wp:extent|a:ext)\b[^>]*?)\scx="\d+"([^>]*?)\scy="\d+"/g, `$1 cx="${a[1]}"$2 cy="${a[2]}"`);
  }

  // ---------- Comments ----------
  /** True for one of the file's comment anchors whose comment was taken off in the editor. */
  private goneAnchor(piece: Piece): boolean {
    if (!this.goneComments.size || !/^w:comment(RangeStart|RangeEnd|Reference)$/.test(piece.tag)) return false;
    const id = attrOf(piece.xml, 'w:id');
    return id != null && this.goneComments.has(id);
  }
  /** A comment anchor docxExport.ts wrote, numbered for this file; '' for a comment the file already has. */
  private newAnchor(piece: Piece): string {
    if (!/^w:comment(RangeStart|RangeEnd|Reference)$/.test(piece.tag)) return '';
    const n = attrOf(piece.xml, 'w:id');
    const id = n != null ? this.genComment.get(n) : undefined;
    if (!id || this.oldComments.has(id)) return '';
    if (!this.newComments.has(id)) {
      const wid = String(this.nextId++);
      this.newComments.set(id, wid);
      const defs = this.gnComments || '';
      const def = new RegExp(`<w:comment\\b[^>]*\\sw:id="${n}"[^>]*>[\\s\\S]*?</w:comment>`).exec(defs)?.[0];
      if (def) this.addComments.push(this.styled(setAttr(/^<w:comment\b[^>]*>/.exec(def)![0], 'w:id', wid) + def.slice(def.indexOf('>') + 1)));
    }
    return setAttr(piece.xml, 'w:id', this.newComments.get(id)!);
  }
  private gnComments: string | null = null;

  // ---------- What new XML brings with it ----------
  /** Tracked changes and bookmarks written new get numbers the file doesn't use. */
  private fresh(xml: string): string {
    return xml.replace(/<w:(ins|del)\b[^>]*>/g, (tag) => setAttr(tag, 'w:id', String(this.nextId++)));
  }
  private gStyles: Map<string, { name: string; type: string; xml: string }> | null = null;
  private oStyles: { ids: Set<string>; byName: Map<string, string> } | null = null;
  private stylesText: string | null = null;
  private readStyles(text: string | null) {
    const out = new Map<string, { name: string; type: string; xml: string }>();
    for (const m of (text || '').matchAll(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g)) {
      const open = /^<w:style\b[^>]*>/.exec(m[0])![0];
      const id = attrOf(open, 'w:styleId');
      if (id) out.set(id, { name: (attrOf(/<w:name\b[^>]*>/.exec(m[0])?.[0] || '', 'w:val') || id).toLowerCase(), type: attrOf(open, 'w:type') || 'paragraph', xml: m[0] });
    }
    return out;
  }
  /** The file's id for a style docxExport.ts used: the file's style of that name, else the style is added to the file. */
  private styleId(id: string): string {
    if (this.styleIds.has(id)) return this.styleIds.get(id)!;
    const o = this.oStyles!;
    const gen = this.gStyles!.get(id);
    let to = id;
    if (gen) {
      const named = o.byName.get(`${gen.type}:${gen.name}`);
      if (named) to = named;
      else {
        if (o.ids.has(id)) to = `${id}Kea`;
        this.styleIds.set(id, to);
        o.ids.add(to);
        const open = /^<w:style\b[^>]*>/.exec(gen.xml)![0];
        this.addStyles.push(setAttr(open, 'w:styleId', to) + gen.xml.slice(open.length).replace(/<w:(basedOn|next|link)\b[^>]*\/>/g, (el) => setAttr(el, 'w:val', this.styleId(attrOf(el, 'w:val') || ''))));
      }
    } else if (!o.ids.has(id)) to = id;
    this.styleIds.set(id, to);
    return to;
  }
  /**
   * XML that docxExport.ts wrote, made part of this file: its styles named as the file names them, and its links,
   * pictures, list numbering and footnotes added to the file's parts under ids of the file's own.
   */
  private adopt(xml: string): string {
    if (!xml) return xml;
    const g = this.gn!;
    let out = this.styled(xml);
    out = out.replace(/\s(r:id|r:embed|r:link)="([^"]*)"/g, (all, name: string, rid: string) => {
      const to = this.relId(g, unesc(rid));
      return to ? ` ${name}="${to}"` : all;
    });
    out = out.replace(/<w:numId\b[^>]*\/>/g, (el) => setAttr(el, 'w:val', this.numId(g, attrOf(el, 'w:val') || '')));
    out = out.replace(/<w:footnoteReference\b[^>]*\/>/g, (el) => setAttr(el, 'w:id', this.noteId(g, attrOf(el, 'w:id') || '')));
    return out;
  }
  /** XML that docxExport.ts wrote, with its styles named as the file names them. */
  private styled(xml: string): string {
    return xml ? xml.replace(/<w:(pStyle|rStyle|tblStyle)\b[^>]*\/>/g, (el) => setAttr(el, 'w:val', this.styleId(attrOf(el, 'w:val') || ''))) : xml;
  }
  private deltas = new Map<string, string>();
  /** A run's properties in the file with Kea's change to them (between what it wrote for the text before and now). */
  private rPr(orig: string, before: string, after: string): string {
    if (before === after) return orig;
    const key = `${orig}\u0000${before}\u0000${after}`;
    if (!this.deltas.has(key)) this.deltas.set(key, applyDelta(orig, this.styled(before), this.adopt(after), 'w:rPr'));
    return this.deltas.get(key)!;
  }
  private relId(g: Pkg, rid: string): string | null {
    const rel = g.rels.get(rid);
    if (!rel) return null;
    const key = `${rel.type}|${rel.target}|${rel.external}`;
    if (this.relIds.has(key)) return this.relIds.get(key)!;
    let id = '';
    do id = `rIdKea${++this.relN}`;
    while (this.o.rels.has(id));
    let target = rel.target;
    if (!rel.external) {
      // A picture: its file goes into this file's media under a name of its own.
      const from = g.partPath(rel);
      const ext = (from.split('.').pop() || 'bin').toLowerCase();
      const to = `word/media/kea-${id.slice(6)}-${this.nextId++}.${ext}`;
      this.media.push([from, to]);
      target = to.slice(5);
      const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'bmp' ? 'image/bmp' : ext === 'svg' ? 'image/svg+xml' : 'image/jpeg';
      this.addTypes.push(`D|${ext}|${mime}`);
    }
    this.addRels.push(`<Relationship Id="${id}" Type="${escAttr(rel.type)}" Target="${escAttr(target)}"${rel.external ? ' TargetMode="External"' : ''}/>`);
    this.relIds.set(key, id);
    return id;
  }
  private media: [string, string][] = [];
  private gNumText: string | null = null;
  /** A list docxExport.ts defined, added to the file's numbering under a new number. */
  private numId(g: Pkg, id: string): string {
    if (this.numIds.has(id)) return this.numIds.get(id)!;
    const text = this.gNumText || '';
    const num = new RegExp(`<w:num\\b[^>]*\\sw:numId="${id}"[^>]*>[\\s\\S]*?</w:num>`).exec(text)?.[0];
    const absId = num ? attrOf(/<w:abstractNumId\b[^>]*>/.exec(num)?.[0] || '', 'w:val') : undefined;
    const abs = absId != null ? new RegExp(`<w:abstractNum\\b[^>]*\\sw:abstractNumId="${absId}"[^>]*>[\\s\\S]*?</w:abstractNum>`).exec(text)?.[0] : undefined;
    if (!num || !abs) return id;
    const next = String(Math.max(0, ...this.usedNumIds()) + 1 + this.numSeq++);
    const absOpen = /^<w:abstractNum\b[^>]*>/.exec(abs)![0];
    this.addAbstract.push((setAttr(absOpen, 'w:abstractNumId', next) + abs.slice(absOpen.length)).replace(/<w:pStyle\b[^>]*\/>/g, ''));
    this.addNums.push(`<w:num w:numId="${next}"><w:abstractNumId w:val="${next}"/></w:num>`);
    this.numIds.set(id, next);
    return next;
  }
  private noteId(g: Pkg, id: string): string {
    if (this.noteIds.has(id)) return this.noteIds.get(id)!;
    const gx = g.footnotes;
    const def = gx ? gx.all(gx.root, 'w:footnote').find((n) => gx.attr(n, 'w:id') === id) : null;
    if (!gx || !def) return id;
    let to = id;
    if (this.o.footnotes) {
      to = String(this.nextId++);
      this.addNotes.push(this.styled(setAttr(gx.open(def), 'w:id', to) + gx.text.slice(def.openEnd, def.end)));
    } else this.wholeNotes = true;
    this.noteIds.set(id, to);
    return to;
  }

  // ---------- Page setup ----------
  /** The body with the last section's page size, margins and first page number as the document now has them. */
  private pageSetup(body: string): string {
    const at = body.lastIndexOf('<w:sectPr');
    const pg = this.meta.page;
    const tw = (inches: number) => String(Math.round(inches * 1440));
    const w = pg.landscape ? pg.height : pg.width;
    const h = pg.landscape ? pg.width : pg.height;
    const size = (old: string) => setAttr(setAttr(setAttr(old, 'w:w', tw(w)), 'w:h', tw(h)), 'w:orient', pg.landscape ? 'landscape' : null);
    const mar = (old: string) => ['top', 'right', 'bottom', 'left'].reduce((el, s) => setAttr(el, `w:${s}`, tw((pg.margins as any)[s])), setAttr(setAttr(old, 'w:header', tw(pg.headerDistance)), 'w:footer', tw(pg.footerDistance)));
    let sect = at < 0 ? '<w:sectPr></w:sectPr>' : body.slice(at);
    const head = at < 0 ? body : body.slice(0, at);
    sect = sect.replace(/<w:sectPr\b([^>]*)\/>/, '<w:sectPr$1></w:sectPr>');
    const set = (name: string, make: (old: string) => string, blank: string, beforeNames: string[]) => {
      const re = new RegExp(`<w:${name}\\b[^>]*/>`);
      if (re.test(sect)) sect = sect.replace(re, (el) => make(el));
      else {
        const next = beforeNames.map((n) => sect.indexOf(`<w:${n}`)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? sect.lastIndexOf('</w:sectPr>');
        sect = sect.slice(0, next) + make(blank) + sect.slice(next);
      }
    };
    set('pgSz', size, '<w:pgSz/>', ['pgMar', 'paperSrc', 'pgBorders', 'lnNumType', 'pgNumType', 'cols', 'formProt', 'vAlign', 'noEndnote', 'titlePg', 'textDirection', 'bidi', 'rtlGutter', 'docGrid', 'printerSettings', 'sectPrChange']);
    set('pgMar', mar, '<w:pgMar w:gutter="0"/>', ['paperSrc', 'pgBorders', 'lnNumType', 'pgNumType', 'cols', 'formProt', 'vAlign', 'noEndnote', 'titlePg', 'textDirection', 'bidi', 'rtlGutter', 'docGrid', 'printerSettings', 'sectPrChange']);
    if (this.meta.pageNumberStart !== this.base.meta.pageNumberStart) {
      set('pgNumType', (old) => setAttr(old, 'w:start', this.meta.pageNumberStart > 1 || /w:start=/.test(old) ? String(this.meta.pageNumberStart) : null), '<w:pgNumType/>', ['cols', 'formProt', 'vAlign', 'noEndnote', 'titlePg', 'textDirection', 'bidi', 'rtlGutter', 'docGrid', 'printerSettings', 'sectPrChange']);
    }
    return head + sect;
  }

  // ---------- The file ----------
  private async finish(docXml: string): Promise<Uint8Array> {
    const o = this.o;
    const zip = o.zip;
    let types = (await o.text('[Content_Types].xml')) || '';
    let rels = o.relsText;
    const addPart = (path: string, type: string, relType: string) => {
      if (!types.includes(`PartName="/${path}"`)) types = types.replace('</Types>', `<Override PartName="/${path}" ContentType="${type}"/></Types>`);
      if (!new RegExp(`Target="/?(?:word/)?${path.replace(/^word\//, '').replace(/[.]/g, '\\.')}"`).test(rels)) {
        let id = '';
        do id = `rIdKea${++this.relN}`;
        while (o.rels.has(id));
        rels = rels.replace('</Relationships>', `<Relationship Id="${id}" Type="${REL_NS}/${relType}" Target="${path.startsWith('word/') ? path.slice(5) : `../${path}`}"/></Relationships>`);
      }
    };
    const append = (text: string, close: string, add: string) => {
      const at = text.lastIndexOf(close);
      return at < 0 ? text : text.slice(0, at) + add + text.slice(at);
    };

    // Comments: new ones added, and the ones taken off removed once nothing in the text points at them.
    let comments = await o.text('word/comments.xml');
    const commentIds: Record<string, string> = { ...(this.keaData?.data?.commentIds || {}) };
    for (const [id, wid] of this.newComments) commentIds[wid] = id;
    if (this.addComments.length) {
      if (comments) comments = append(comments, '</w:comments>', this.addComments.join(''));
      else {
        comments = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${this.addComments.join('')}</w:comments>`;
        addPart('word/comments.xml', `${CT_WORD}.comments+xml`, 'comments');
      }
    }
    for (const wid of this.goneComments) {
      if (new RegExp(`<w:comment(?:Reference|RangeStart|RangeEnd)\\b[^>]*\\sw:id="${wid}"`).test(docXml)) continue;
      if (comments) comments = comments.replace(new RegExp(`<w:comment\\b[^>]*\\sw:id="${wid}"[^>]*>[\\s\\S]*?</w:comment>`), '');
      delete commentIds[wid];
    }
    if (comments !== null && comments !== (await o.text('word/comments.xml'))) zip.file('word/comments.xml', comments);

    // Styles, list numbering and footnotes that new blocks brought.
    if (this.addStyles.length && this.stylesText) zip.file('word/styles.xml', append(this.stylesText, '</w:styles>', this.addStyles.join('')));
    if (this.addNums.length) {
      const text = this.numText;
      if (text) {
        // (Definitions come before the lists that use them.)
        const firstNum = text.search(/<w:num\b(?!I)/);
        const withAbs = firstNum < 0 ? append(text, '</w:numbering>', this.addAbstract.join('')) : text.slice(0, firstNum) + this.addAbstract.join('') + text.slice(firstNum);
        const tail = withAbs.search(/<w:numIdMacAtCleanup\b/);
        zip.file('word/numbering.xml', tail < 0 ? append(withAbs, '</w:numbering>', this.addNums.join('')) : withAbs.slice(0, tail) + this.addNums.join('') + withAbs.slice(tail));
      } else {
        zip.file('word/numbering.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${this.addAbstract.join('')}${this.addNums.join('')}</w:numbering>`);
        addPart('word/numbering.xml', `${CT_WORD}.numbering+xml`, 'numbering');
      }
    }
    if (this.addNotes.length && o.footnotes) zip.file('word/footnotes.xml', append(o.footnotes.text, '</w:footnotes>', this.addNotes.join('')));
    else if (this.wholeNotes && this.gn?.footnotes) {
      zip.file('word/footnotes.xml', this.styled(this.gn.footnotes.text));
      addPart('word/footnotes.xml', `${CT_WORD}.footnotes+xml`, 'footnotes');
    }
    for (const [from, to] of this.media) zip.file(to, await this.gn!.zip.file(from)!.async('uint8array'));
    for (const t of new Set(this.addTypes)) {
      const [, ext, mime] = t.split('|');
      if (!new RegExp(`<Default\\b[^>]*Extension="${ext}"`, 'i').test(types)) types = types.replace(/<Types\b[^>]*>/, (m) => `${m}<Default Extension="${ext}" ContentType="${mime}"/>`);
    }
    if (this.addRels.length) rels = rels.replace('</Relationships>', `${this.addRels.join('')}</Relationships>`);

    // Kea's own data (sources, citations, comment threads, the word goal): kept where the file has it, added when
    // there is some. The header, footer and page settings stay the file's own.
    const cites: { ids: string[]; page: string; text: string }[] = [];
    const walk = (n: JSONNode) => {
      if (n.type === 'citation') cites.push({ ids: n.attrs?.ids || [], page: n.attrs?.page || '', text: String(n.attrs?.text || '') });
      (n.content || []).forEach(walk);
    };
    walk(this.json);
    const ex = metaExtras(this.meta);
    const mine = { v: ex.v, citationStyle: ex.citationStyle, sources: ex.sources, comments: ex.comments, wordGoal: ex.wordGoal, pageless: ex.pageless, citations: cites, commentIds };
    const had = this.keaData?.data;
    const baseEx = metaExtras(this.base.meta);
    const needed = had || cites.length || ex.sources.length || ex.wordGoal || ex.pageless !== baseEx.pageless || !same(ex.comments, baseEx.comments) || ex.citationStyle !== baseEx.citationStyle;
    const next = { ...(had || {}), ...mine };
    if (needed && !same(next, had)) {
      const path = this.keaData?.path || 'customXml/keaData.xml';
      zip.file(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><kea xmlns="urn:kea:data">${btoa(unescape(encodeURIComponent(JSON.stringify(next))))}</kea>`);
      if (!this.keaData) {
        if (!types.includes(`/${path}"`)) types = types.replace('</Types>', `<Override PartName="/${path}" ContentType="application/xml"/></Types>`);
        rels = rels.replace('</Relationships>', `<Relationship Id="rIdKeaData" Type="${REL_NS}/customXml" Target="../${path}"/></Relationships>`);
      }
    }

    if (docXml !== o.doc.text) zip.file('word/document.xml', docXml);
    if (rels !== o.relsText) zip.file('word/_rels/document.xml.rels', rels);
    if (types !== (await o.text('[Content_Types].xml'))) zip.file('[Content_Types].xml', types);
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }
}
const sameIds = (a: Wrap[], b: Wrap[]) => a.length === b.length && a.every((w, i) => w.id === b[i].id);
