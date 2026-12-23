// Saving into the PowerPoint file a deck was read from (Kea 0.199). Kea's deck holds what Kea shows: text boxes,
// shapes and pictures at their places. The file holds more: the theme, masters and layouts, tables, charts,
// animations, links, hidden slides, picture outlines, gradients and shadows. Writing the file again from the deck
// (pptxExport.ts) drops all of that, so wherever it can a save changes the file itself and nothing else in it:
//
//   - every slide and shape remembers where in the file it was read from (`from`, pptxImport.ts);
//   - nothing changed: the file as it was, byte for byte;
//   - a slide that wasn't touched keeps its part as it is. Slides can be removed and put in another order (hidden
//     slides stay where they were);
//   - on a changed slide a shape can be moved, resized, turned or removed, and its text retyped: the letters that
//     stayed keep their runs, typed text takes the formatting of the text beside it, and bold, italic and underline go
//     on top. Speaker notes are rewritten in the notes page the file has.
//
// Anything else (a new slide or shape, a copy, a new fill, colour, size or font, a new background or transition, a
// change to the order of shapes) can't be put into the file this way: planPptx() says so, and the deck is written
// whole by pptxExport.ts as before, after the question officeLosses.ts asks.
import JSZip from 'jszip';
import type { Deck, El, Slide } from './model';
import type { PptxSource } from './pptxImport';
import { Xml, XNode, attrOf, setAttr, esc } from '../doc/docxXml';
import { align } from '../doc/docxPatch';

const EMU = 12700;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface SlideInfo {
  key: string;
  path: string;
  x: Xml;
  /** Its shapes by number, and its entry in the presentation's slide list. */
  shapes: XNode[];
  entry: string;
  rid: string;
  notesPath: string | null;
  notes: Xml | null;
}
/** A deck as it was opened, and what of its file a save needs. */
export interface PptxBase {
  source: PptxSource;
  deck: Deck;
  slides: Map<string, SlideInfo>;
  /** Every slide of the file in its order, hidden ones included. */
  order: string[];
  plans: WeakMap<Deck, Plan | null>;
}
interface Plan {
  /** Parts with new text, parts to remove, and the new slide list (null: as it is). */
  parts: Map<string, string>;
  remove: SlideInfo[];
  list: string | null;
}

const resolve = (base: string, target: string) => {
  if (target.startsWith('/')) return target.slice(1);
  const out = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') out.pop();
    else if (seg !== '.') out.push(seg);
  }
  return out.join('/');
};
const relsOf = (path: string) => path.replace(/([^/]+)$/, '_rels/$1.rels');

/** Reads what a save into this file needs. Null: the file isn't laid out as expected, and is written whole. */
export async function pptxBase(source: PptxSource, deck: Deck): Promise<PptxBase | null> {
  try {
    const zip = await JSZip.loadAsync(source.bytes);
    const text = async (p: string) => (zip.file(p) ? zip.file(p)!.async('string') : null);
    const pres = await text('ppt/presentation.xml');
    const rels = await text('ppt/_rels/presentation.xml.rels');
    if (!pres || !rels || !/<p:sldIdLst>/.test(pres)) return null;
    const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attrOf(m[0], 'Id') || '', attrOf(m[0], 'Target') || ''] as [string, string]));
    const slides = new Map<string, SlideInfo>();
    const order: string[] = [];
    const entries = [...pres.slice(pres.indexOf('<p:sldIdLst>'), pres.indexOf('</p:sldIdLst>')).matchAll(/<p:sldId\b[^>]*\/>/g)].map((m) => m[0]);
    for (const [at, entry] of entries.entries()) {
      const key = `s${at}`;
      order.push(key);
      const rid = attrOf(entry, 'r:id') || '';
      const path = target.has(rid) ? resolve('ppt/presentation.xml', target.get(rid)!) : '';
      const x = Xml.read(await text(path));
      const tree = x ? x.all(x.root, 'p:spTree')[0] : null;
      if (!x || !tree) continue;
      const shapes: XNode[] = [];
      const number = (n: XNode) => {
        for (const k of n.kids) {
          if (k.name === 'p:grpSp') number(k);
          else if (['p:sp', 'p:pic', 'p:cxnSp', 'p:graphicFrame'].includes(k.name)) shapes.push(k);
        }
      };
      number(tree);
      const own = (await text(relsOf(path))) || '';
      const note = [...own.matchAll(/<Relationship\b[^>]*>/g)].find((m) => /\/notesSlide$/.test(attrOf(m[0], 'Type') || ''));
      const notesPath = note ? resolve(path, attrOf(note[0], 'Target') || '') : null;
      slides.set(key, { key, path, x, shapes, entry, rid, notesPath, notes: notesPath ? Xml.read(await text(notesPath)) : null });
    }
    return { source, deck, slides, order, plans: new WeakMap() };
  } catch {
    return null;
  }
}

/** True when saving this deck keeps everything the file holds: nothing changed, or every change goes into the file. */
export function pptxKeeps(base: PptxBase | null | undefined, deck: Deck): boolean {
  return !!base && planPptx(base, deck) !== null;
}

/** The .pptx to save: the original when nothing changed, the original with the changes put in, else the deck written whole. */
export async function savePptx(base: PptxBase | null | undefined, deck: Deck, rebuild: (deck: Deck) => Promise<Uint8Array>): Promise<Uint8Array> {
  const plan = base ? planPptx(base, deck) : null;
  if (!base || !plan) return rebuild(deck);
  if (!plan.parts.size && !plan.remove.length && plan.list === null) return base.source.bytes;
  try {
    const zip = await JSZip.loadAsync(base.source.bytes);
    for (const [path, text] of plan.parts) zip.file(path, text);
    if (plan.list !== null || plan.remove.length) {
      let pres = await zip.file('ppt/presentation.xml')!.async('string');
      let rels = await zip.file('ppt/_rels/presentation.xml.rels')!.async('string');
      let types = await zip.file('[Content_Types].xml')!.async('string');
      if (plan.list !== null) pres = pres.slice(0, pres.indexOf('<p:sldIdLst>') + 12) + plan.list + pres.slice(pres.indexOf('</p:sldIdLst>'));
      for (const s of plan.remove) {
        rels = rels.replace(new RegExp(`<Relationship\\b[^>]*\\sId="${s.rid}"[^>]*/>`), '');
        for (const path of [s.path, s.notesPath].filter(Boolean) as string[]) {
          zip.remove(path);
          zip.remove(relsOf(path));
          types = types.replace(new RegExp(`<Override\\b[^>]*PartName="/${path.replace(/[.]/g, '\\.')}"[^>]*/>`), '');
        }
      }
      zip.file('ppt/presentation.xml', pres);
      zip.file('ppt/_rels/presentation.xml.rels', rels);
      zip.file('[Content_Types].xml', types);
    }
    return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  } catch (err) {
    console.warn('Saving into the original PowerPoint file failed; writing it whole.', err);
    return rebuild(deck);
  }
}

/** What to change in the file for this deck, or null when a change can't be put into it. */
export function planPptx(base: PptxBase, deck: Deck): Plan | null {
  if (base.plans.has(deck)) return base.plans.get(deck)!;
  let plan: Plan | null = null;
  try {
    plan = makePlan(base, deck);
  } catch {
    plan = null;
  }
  base.plans.set(deck, plan);
  return plan;
}

function makePlan(base: PptxBase, deck: Deck): Plan | null {
  const plan: Plan = { parts: new Map(), remove: [], list: null };
  const was = base.deck;
  if (deck === was) return plan;
  if (deck.w !== was.w || deck.h !== was.h || deck.font !== was.font) return null;
  const token = base.source.token + ':';
  const keyOf = (from: string | undefined) => (from && from.startsWith(token) ? from.slice(token.length) : null);
  const wasSlides = new Map(was.slides.map((s) => [keyOf(s.from), s] as [string | null, Slide]));
  const now: string[] = [];
  for (const slide of deck.slides) {
    const key = keyOf(slide.from);
    const info = key ? base.slides.get(key) : undefined;
    const old = wasSlides.get(key);
    // (A new slide, or a second copy of one, has no part of the file to go into.)
    if (!key || !info || !old || now.includes(key)) return null;
    now.push(key);
    if (slide === old) continue;
    if (slide.bg !== old.bg || !same(slide.transition, old.transition)) return null;
    if (slide.notes !== old.notes) {
      const notes = notesXml(info, slide.notes);
      if (notes === null) return null;
      plan.parts.set(info.notesPath!, notes);
    }
    if (slide.els !== old.els && !same(slide.els, old.els)) {
      const xml = slideXml(info, old, slide, (el) => {
        const k = keyOf(el.from);
        return k && k.startsWith(key + ':') ? k.slice(key.length + 1) : null;
      });
      if (xml === null) return null;
      if (xml !== info.x.text) plan.parts.set(info.path, xml);
    }
  }
  // The slide list: the deck's slides in their order, each hidden slide still behind the slide it followed.
  const shown = was.slides.map((s) => keyOf(s.from)!);
  if (!same(now, shown)) {
    const behind = new Map<string, string[]>();
    let anchor = '';
    for (const key of base.order) {
      if (shown.includes(key)) anchor = key;
      else behind.set(anchor, [...(behind.get(anchor) || []), key]);
    }
    const entry = (key: string) => base.slides.get(key)?.entry || '';
    const tail = (key: string) => (behind.get(key) || []).map(entry).join('');
    // (Hidden slides that followed a removed slide stay, where that slide was: behind the kept slide before it.)
    let list = tail('');
    const gone = new Set(shown.filter((k) => !now.includes(k)));
    const orphan = new Map<string, string>();
    let last = '';
    for (const key of shown) {
      if (gone.has(key)) orphan.set(last, (orphan.get(last) || '') + tail(key));
      else last = key;
    }
    list += orphan.get('') || '';
    for (const key of now) list += entry(key) + tail(key) + (orphan.get(key) || '');
    plan.list = list;
    for (const key of gone) plan.remove.push(base.slides.get(key)!);
  }
  return plan;
}

// ---------- A slide ----------
const GEOMETRY = ['x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV'] as const;

function slideXml(info: SlideInfo, old: Slide, slide: Slide, numberOf: (el: El) => string | null): string | null {
  const x = info.x;
  // What the masters and layouts draw isn't the slide's to change.
  const others = (s: Slide) => s.els.filter((e) => numberOf(e) === null);
  if (!same(others(slide), others(old))) return null;
  const wasEls = new Map(old.els.filter((e) => numberOf(e) !== null).map((e) => [numberOf(e)!, e] as [string, El]));
  const edits: { node: XNode; text: string }[] = [];
  const kept = new Set<string>();
  let lastAt = -1;
  for (const el of slide.els) {
    const n = numberOf(el);
    if (n === null) continue;
    const before = wasEls.get(n);
    const node = info.shapes[parseInt(n, 10)];
    // (A copy of a shape, or shapes in a new order, can't be told to the file.)
    if (!before || !node || kept.has(n) || parseInt(n, 10) < lastAt) return null;
    kept.add(n);
    lastAt = parseInt(n, 10);
    if (el === before || same(el, before)) continue;
    const text = shapeXml(x, node, before, el, n.endsWith('g'));
    if (text === null) return null;
    edits.push({ node, text });
  }
  for (const [n] of wasEls) if (!kept.has(n)) edits.push({ node: info.shapes[parseInt(n, 10)], text: '' });
  let out = x.text;
  for (const e of edits.sort((a, b) => b.node.start - a.node.start)) out = out.slice(0, e.node.start) + e.text + out.slice(e.node.end);
  return out;
}

function shapeXml(x: Xml, node: XNode, old: El, el: El, grouped: boolean): string | null {
  for (const k of new Set([...Object.keys(old), ...Object.keys(el)])) {
    if (k === 'html' || (GEOMETRY as readonly string[]).includes(k)) continue;
    if (!same((old as any)[k], (el as any)[k])) return null;
  }
  const edits: { start: number; end: number; text: string }[] = [];
  if (GEOMETRY.some((k) => old[k] !== el[k])) {
    if (grouped) return null;
    const holder = node.name === 'p:graphicFrame' ? node : x.kid(node, 'p:spPr');
    const xf = holder ? x.kid(holder, node.name === 'p:graphicFrame' ? 'p:xfrm' : 'a:xfrm') : null;
    const emu = (v: number) => String(Math.round(v * EMU));
    if (!holder) return null;
    const off = xf ? x.kid(xf, 'a:off') : null;
    const ext = xf ? x.kid(xf, 'a:ext') : null;
    const turn = (tag: string) => setAttr(setAttr(setAttr(tag, 'rot', el.rot ? String(Math.round(el.rot * 60000)) : null), 'flipH', el.flipH ? '1' : null), 'flipV', el.flipV ? '1' : null);
    if (xf && off && ext) {
      // Only what moved changes: the other numbers stay exactly the file's.
      let o = x.open(off);
      let e = x.open(ext);
      if (old.x !== el.x) o = setAttr(o, 'x', emu(el.x));
      if (old.y !== el.y) o = setAttr(o, 'y', emu(el.y));
      if (old.w !== el.w) e = setAttr(e, 'cx', emu(el.w));
      if (old.h !== el.h) e = setAttr(e, 'cy', emu(el.h));
      edits.push({ start: off.start, end: off.openEnd, text: o }, { start: ext.start, end: ext.openEnd, text: e });
      if (old.rot !== el.rot || old.flipH !== el.flipH || old.flipV !== el.flipV) edits.push({ start: xf.start, end: xf.openEnd, text: turn(x.open(xf)) });
    } else if (!xf && node.name !== 'p:graphicFrame') {
      // A placeholder that took its place from the layout gets a place of its own.
      const made = `${turn('<a:xfrm>')}<a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></a:xfrm>`;
      if (holder.openEnd === holder.end) edits.push({ start: holder.start, end: holder.end, text: `${x.open(holder).replace(/\/>$/, '>')}${made}</p:spPr>` });
      else edits.push({ start: holder.openEnd, end: holder.openEnd, text: made });
    } else return null;
  }
  if ((old.html || '') !== (el.html || '')) {
    const tx = node.name === 'p:sp' ? x.kid(node, 'p:txBody') : null;
    const paras = tx ? x.kids(tx, 'a:p') : [];
    if (!tx || !paras.length) return null;
    const text = textXml(x, paras, old.html || '', el.html || '');
    if (text === null) return null;
    edits.push({ start: paras[0].start, end: paras[paras.length - 1].end, text });
  }
  let out = x.text.slice(node.start, node.end);
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start - node.start) + e.text + out.slice(e.end - node.start);
  return out;
}

// ---------- Text ----------
interface Mark {
  b: boolean;
  i: boolean;
  u: boolean;
  /** Everything else that formats the letter (size, colour, font, a link…), in one fixed spelling. */
  rest: string;
}
interface Parsed {
  /** The text, paragraphs separated by \n, line breaks as \v. */
  text: string;
  marks: (Mark | null)[];
  /** Each paragraph's kind and alignment. */
  blocks: string[];
}
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITY[e.toLowerCase()] ?? all));
const styleMap = (tag: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const decl of decode(attrOf(tag, 'style') || '').split(';')) {
    const at = decl.indexOf(':');
    if (at < 0) continue;
    let value = decl.slice(at + 1).trim().toLowerCase().replace(/\s+/g, ' ').replace(/["']/g, '');
    value = value.replace(/rgb\((\d+), ?(\d+), ?(\d+)\)/g, (_, r, g, b) => '#' + [r, g, b].map((n) => (+n).toString(16).padStart(2, '0')).join(''));
    out.set(decl.slice(0, at).trim().toLowerCase(), value.replace(/(\d)\.0+(px|pt)/, '$1$2'));
  }
  return out;
};

/** The text of a text box's HTML, with what formats each letter and each paragraph. */
export function parseHtml(html: string): Parsed {
  const paras: { block: string; chars: string[]; marks: Mark[] }[] = [];
  let cur: (typeof paras)[number] | null = null;
  const stack: { tag: string; b?: boolean; i?: boolean; u?: boolean; style: Map<string, string>; extra: string }[] = [];
  const lists: string[] = [];
  const mark = (): Mark => {
    const m: Mark = { b: false, i: false, u: false, rest: '' };
    const style = new Map<string, string>();
    const extra: string[] = [];
    for (const s of stack) {
      if (s.b !== undefined) m.b = s.b;
      if (s.i !== undefined) m.i = s.i;
      if (s.u !== undefined) m.u = s.u;
      for (const [k, v] of s.style) style.set(k, v);
      if (s.extra) extra.push(s.extra);
    }
    m.rest = [...[...style].sort().map(([k, v]) => `${k}:${v}`), ...extra].join(';');
    return m;
  };
  const BLOCKS = ['p', 'li', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
  for (const t of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g)) {
    if (t[4] !== undefined) {
      const text = decode(t[4]);
      if (!cur && !text.trim()) continue;
      if (!cur) paras.push((cur = { block: 'p|', chars: [], marks: [] }));
      const m = mark();
      for (const ch of text) {
        cur.chars.push(ch);
        cur.marks.push(m);
      }
      continue;
    }
    const tag = t[2].toLowerCase();
    const open = !t[1];
    if (tag === 'ul' || tag === 'ol') {
      if (open) lists.push(tag);
      else lists.pop();
    } else if (BLOCKS.includes(tag)) {
      if (open) {
        const style = styleMap(t[0]);
        const kind = tag === 'li' ? `${lists[lists.length - 1] || 'ul'}>li` : 'p';
        paras.push((cur = { block: `${kind}|${['text-align', 'margin-left'].map((k) => (style.get(k) || '').replace(/^(left|0px)$/, '')).join('|')}`, chars: [], marks: [] }));
      } else cur = null;
    } else if (tag === 'br') {
      if (!cur) paras.push((cur = { block: 'p|', chars: [], marks: [] }));
      cur.chars.push('\v');
      cur.marks.push(mark());
    } else if (open && !/\/\s*$/.test(t[3])) {
      const style = styleMap(t[0]);
      const s: (typeof stack)[number] = { tag, style, extra: '' };
      if (tag === 'b' || tag === 'strong') s.b = true;
      else if (tag === 'i' || tag === 'em') s.i = true;
      else if (tag === 'u') s.u = true;
      else if (tag !== 'span' && tag !== 'font') s.extra = tag + (attrOf(t[0], 'href') ? `[${attrOf(t[0], 'href')}]` : '');
      // (Bold, italic and underline written as CSS are the same marks.)
      const weight = style.get('font-weight');
      if (weight) s.b = weight === 'bold' || +weight >= 600;
      if (style.has('font-style')) s.i = style.get('font-style') === 'italic';
      const deco = style.get('text-decoration') || style.get('text-decoration-line');
      if (deco) s.u = deco.includes('underline');
      for (const k of ['font-weight', 'font-style', 'text-decoration', 'text-decoration-line']) style.delete(k);
      stack.push(s);
    } else if (!open) {
      const at = stack.map((s) => s.tag).lastIndexOf(tag);
      if (at >= 0) stack.splice(at, 1);
    }
  }
  const out: Parsed = { text: '', marks: [], blocks: [] };
  paras.forEach((p, i) => {
    // (An empty paragraph is written as a line break alone.)
    if (p.chars.length === 1 && p.chars[0] === '\v') p.chars.length = p.marks.length = 0;
    if (i) {
      out.text += '\n';
      out.marks.push(null);
    }
    out.text += p.chars.join('');
    out.marks.push(...p.marks);
    out.blocks.push(p.block);
  });
  return out;
}

// Text set without any formatting of its own (as the AI's slide tools write it: "<p>Title</p>") takes the file's;
// text that names a size, colour or font must name the one the file's text has.
const fits = (now: Mark, was: Mark) => !now.rest || now.rest === was.rest;
const blockFits = (now: string, was: string) => now === was || (now.endsWith('||') && now.split('|')[0] === was.split('|')[0]);

/** The paragraphs of a text box for its new HTML: the file's runs where the text stayed, typed text beside them. */
function textXml(x: Xml, paras: XNode[], oldHtml: string, html: string): string | null {
  // The file's text, letter by letter, with the run each letter is in.
  interface Ch {
    ch: string;
    rPr: string;
    /** A line break or a field, written as it is while all of it stays. */
    whole?: { id: number; xml: string; size: number };
  }
  const O: (Ch | null)[] = [];
  const meta: { open: string; pPr: string; end: string; last: string }[] = [];
  let wholes = 0;
  for (const [pi, p] of paras.entries()) {
    if (pi) O.push(null);
    const m = { open: x.open(p).replace(/\/>$/, '>'), pPr: '', end: '', last: '' };
    for (const k of p.kids) {
      const rPrNode = x.kid(k, 'a:rPr');
      const rPr = rPrNode ? x.of(rPrNode) : '';
      const t = x.kid(k, 'a:t');
      if (k.name === 'a:pPr') m.pPr = x.of(k);
      else if (k.name === 'a:endParaRPr') m.end = x.of(k);
      else if (k.name === 'a:r') {
        if (k.kids.some((c) => c.name !== 'a:rPr' && c.name !== 'a:t')) return null;
        for (const ch of t ? x.plain(t) : '') O.push({ ch, rPr });
        m.last = rPr;
      } else if (k.name === 'a:br') O.push({ ch: '\v', rPr, whole: { id: ++wholes, xml: x.of(k), size: 1 } });
      else if (k.name === 'a:fld') {
        const text = t ? x.plain(t) : '';
        const whole = { id: ++wholes, xml: x.of(k), size: [...text].length };
        for (const ch of text) O.push({ ch, rPr, whole });
      } else return null;
    }
    meta.push(m);
  }
  const was = parseHtml(oldHtml);
  const now = parseHtml(html);
  // (What Kea showed for the text box must be the file's text, or the letters can't be matched.)
  const flat = O.map((c) => (c ? c.ch : '\n')).join('');
  if (flat !== was.text || was.blocks.length !== meta.length || [...flat].length !== flat.length || [...now.text].length !== now.text.length) return null;
  const map = align(was.text, now.text);
  const from = new Int32Array(now.text.length).fill(-1);
  map.forEach((j, i) => j >= 0 && (from[j] = i));
  const paraOf: number[] = [];
  for (let i = 0, p = 0; i < O.length; i++) {
    paraOf.push(p);
    if (!O[i]) p++;
  }
  const flags = (rPr: string, a: Mark, b: Mark): string => {
    if (a.b === b.b && a.i === b.i && a.u === b.u) return rPr;
    let tag = /^<a:rPr\b[^>]*?\/?>/.exec(rPr)?.[0] || '<a:rPr/>';
    const rest = rPr ? rPr.slice(tag.length) : '';
    if (a.b !== b.b) tag = setAttr(tag, 'b', b.b ? '1' : '0');
    if (a.i !== b.i) tag = setAttr(tag, 'i', b.i ? '1' : '0');
    if (a.u !== b.u) tag = setAttr(tag, 'u', b.u ? 'sng' : 'none');
    return tag + rest;
  };

  // The new paragraphs, one by one.
  let out = '';
  const lines = now.text.split('\n');
  // Whose paragraph properties each paragraph has: the file's paragraph its first kept letter is from. A paragraph
  // of typed text alone is like the one before it (Enter at its end), else like the one after it.
  const starts: number[] = [];
  const srcs = lines.map((line, k) => {
    starts.push(k ? starts[k - 1] + lines[k - 1].length + 1 : 0);
    for (let j = starts[k]; j < starts[k] + line.length; j++) if (from[j] >= 0) return paraOf[from[j]];
    return -1;
  });
  for (let k = 0; k < lines.length; k++) {
    if (srcs[k] >= 0) continue;
    const after = srcs.slice(k + 1).find((s) => s >= 0);
    const like = [k ? srcs[k - 1] : -1, after ?? -1, 0].filter((s) => s >= 0);
    srcs[k] = like.find((s) => blockFits(now.blocks[k], was.blocks[s])) ?? like[0];
  }
  for (const [k, line] of lines.entries()) {
    const start = starts[k];
    const src = srcs[k];
    if (!blockFits(now.blocks[k], was.blocks[src])) return null;
    const m = meta[src];
    type Item = { rPr: string; text: string } | { xml: string };
    const items: Item[] = [];
    let prev: { rPr: string; mark: Mark } | null = null;
    for (let j = start; j < start + line.length; j++) {
      const mark = now.marks[j]!;
      const i = from[j];
      const o = i >= 0 ? O[i] : null;
      if (o) {
        const before = was.marks[i]!;
        if (!fits(mark, before)) return null;
        const rPr = flags(o.rPr, before, mark);
        if (o.whole) {
          // All of a field or a break, in order and unchanged: as the file has it. Else its letters as plain text.
          let n = 1;
          while (n < o.whole.size && from[j + n] === i + n && O[i + n]?.whole === o.whole) n++;
          if (n === o.whole.size && rPr === o.rPr && (!i || O[i - 1]?.whole !== o.whole)) {
            items.push({ xml: o.whole.xml });
            j += n - 1;
            prev = { rPr, mark };
            continue;
          }
          if (o.ch === '\v') {
            items.push({ xml: o.whole.xml });
            continue;
          }
        }
        items.push({ rPr, text: o.ch });
        prev = { rPr, mark };
        continue;
      }
      if (now.text[j] === '\v') {
        items.push({ xml: '<a:br/>' });
        continue;
      }
      // Typed: like the letter before it, else like the next letter of the file in this paragraph.
      let like = prev;
      for (let n = j + 1; !like && n < start + line.length; n++) {
        const oi = from[n] >= 0 ? O[from[n]] : null;
        if (oi && !(oi.whole && oi.ch === '\v')) like = { rPr: flags(oi.rPr, was.marks[from[n]]!, now.marks[n]!), mark: now.marks[n]! };
      }
      let rPr = m.last || m.end.replace(/^<a:endParaRPr/, '<a:rPr').replace(/<\/a:endParaRPr>$/, '</a:rPr>');
      if (like) {
        if (!fits(mark, like.mark)) return null;
        rPr = flags(like.rPr, like.mark, mark);
      }
      items.push({ rPr, text: now.text[j] });
      prev = { rPr, mark };
    }
    let body = '';
    for (let n = 0; n < items.length; n++) {
      const it = items[n];
      if ('xml' in it) {
        body += it.xml;
        continue;
      }
      let text = it.text;
      while (n + 1 < items.length && 'text' in items[n + 1] && (items[n + 1] as { rPr: string }).rPr === it.rPr) text += (items[++n] as { text: string }).text;
      body += `<a:r>${it.rPr}<a:t>${esc(text)}</a:t></a:r>`;
    }
    out += `${m.open}${m.pPr}${body}${m.end}</a:p>`;
  }
  return out;
}

// ---------- Speaker notes ----------
function notesXml(info: SlideInfo, notes: string): string | null {
  const x = info.notes;
  if (!x || !info.notesPath) return null;
  const body = x.all(x.root, 'p:sp').find((sp) => /<p:ph\b[^>]*\stype="body"/.test(x.of(sp)));
  const tx = body ? x.kid(body, 'p:txBody') : null;
  const paras = tx ? x.kids(tx, 'a:p') : [];
  if (!tx || !paras.length) return null;
  const rPr = /<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/.exec(x.of(paras[0]))?.[0] || '';
  const text = notes.split('\n').map((line) => (line ? `<a:p><a:r>${rPr}<a:t>${esc(line)}</a:t></a:r></a:p>` : '<a:p/>')).join('');
  return x.text.slice(0, paras[0].start) + text + x.text.slice(paras[paras.length - 1].end);
}
