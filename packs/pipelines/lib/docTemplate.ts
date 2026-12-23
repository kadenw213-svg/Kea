// Pipelines: filling a document template (Kea 0.137, the "Document from a template" step). No AI: each {{field}} in the
// template becomes the item's value of that name. Pure (jszip only), so the tests run it directly.
//
// - Word (.docx): Word often splits what you typed across several pieces of formatting ("{{Na" + "me}}"), so the
//   placeholders are found in the text of the whole document part, then written back into the first piece they start
//   in, keeping that piece's formatting. Body, headers, footers, footnotes and endnotes are filled.
// - Markdown, text: plain replacement. HTML: the values are escaped.
// - Names match loosely: {{ First name }}, {{first_name}} and {{FirstName}} all find "First name". A dotted name reads
//   inside a value ({{customer.city}}). {{text}} is the item's text, {{today}} and {{now}} the date, unless the item has
//   values of those names.
import JSZip from 'jszip';
import type { Item } from './types';

export const PLACEHOLDER = /\{\{\s*([^{}\n]{1,80}?)\s*\}\}/g;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const show = (v: any) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) ? v.map(show).join(', ') : JSON.stringify(v));

/** A placeholder's value from an item, or undefined when the item has nothing of that name. */
export function lookup(item: Item | undefined, name: string, now = new Date()): string | undefined {
  const json = item?.json || {};
  const find = (obj: any, key: string) => {
    if (!obj || typeof obj !== 'object') return undefined;
    if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
    const k = Object.keys(obj).find((x) => norm(x) === norm(key));
    return k === undefined ? undefined : obj[k];
  };
  let v = find(json, name.trim());
  if (v === undefined && name.includes('.')) {
    v = name
      .split('.')
      .map((p) => p.trim())
      .reduce((o: any, p) => (o === undefined ? undefined : find(o, p)), json);
  }
  if (v !== undefined && v !== null) return show(v);
  const n = norm(name);
  if (n === 'text' && item?.text) return item.text;
  if (n === 'today' || n === 'date') return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (n === 'now') return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return undefined;
}

export type MissingMode = 'keep' | 'blank' | 'fail';
export interface FillResult {
  filled: string[];
  /** Placeholders with no value (each name once, as written). */
  unfilled: string[];
}

/** Fill placeholders in plain text (`escape`: for HTML). */
export function fillText(text: string, item: Item | undefined, opts: { missing?: MissingMode; escape?: (s: string) => string; now?: Date } = {}): FillResult & { text: string } {
  const filled = new Set<string>();
  const unfilled = new Set<string>();
  const out = String(text ?? '').replace(PLACEHOLDER, (m, name) => {
    const v = lookup(item, name, opts.now);
    if (v === undefined) {
      unfilled.add(name.trim());
      return opts.missing === 'blank' ? '' : m;
    }
    filled.add(name.trim());
    return opts.escape ? opts.escape(v) : v;
  });
  return { text: out, filled: [...filled], unfilled: [...unfilled] };
}

const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export const escHtml = escXml;

/**
 * Fill one WordprocessingML part (document.xml, a header…). The text of every <w:t> is read in order (decoded), the
 * placeholders found across them, and each replaced in the piece it starts in (the pieces it spans are emptied).
 */
export function fillWordXml(xml: string, item: Item | undefined, opts: { missing?: MissingMode; now?: Date } = {}): FillResult & { xml: string } {
  const re = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)|<w:t(?:\s[^>]*)?\/>/g;
  const pieces: { start: number; end: number; open: string; text: string; close: string; changed: boolean }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) if (m[1] !== undefined) pieces.push({ start: m.index, end: m.index + m[0].length, open: m[1], text: unXml(m[2]), close: m[3], changed: false });
  const offs: number[] = [];
  let all = '';
  for (const p of pieces) {
    offs.push(all.length);
    all += p.text;
  }
  const filled = new Set<string>();
  const unfilled = new Set<string>();
  const matches = [...all.matchAll(PLACEHOLDER)];
  const at = (pos: number) => {
    let i = 0;
    while (i + 1 < pieces.length && offs[i + 1] <= pos) i++;
    return i;
  };
  // (From the last to the first, so the earlier positions stay right.)
  for (let k = matches.length - 1; k >= 0; k--) {
    const mt = matches[k];
    const name = mt[1].trim();
    const v = lookup(item, name, opts.now);
    if (v === undefined) {
      unfilled.add(name);
      if (opts.missing !== 'blank') continue;
    } else filled.add(name);
    const value = v ?? '';
    const s = mt.index!;
    const e = s + mt[0].length;
    const si = at(s);
    const ei = at(e - 1);
    const a = pieces[si];
    if (si === ei) a.text = a.text.slice(0, s - offs[si]) + value + a.text.slice(e - offs[si]);
    else {
      a.text = a.text.slice(0, s - offs[si]) + value;
      for (let j = si + 1; j < ei; j++) (pieces[j].text = ''), (pieces[j].changed = true);
      pieces[ei].text = pieces[ei].text.slice(e - offs[ei]);
      pieces[ei].changed = true;
    }
    a.changed = true;
  }
  let out = '';
  let last = 0;
  for (const p of pieces) {
    out += xml.slice(last, p.start);
    if (!p.changed) out += xml.slice(p.start, p.end);
    else {
      const open = /xml:space=/.test(p.open) ? p.open : p.open.replace(/^<w:t/, '<w:t xml:space="preserve"');
      // (A line break in a value becomes a real line break.)
      out += open + p.text.split(/\r?\n/).map(escXml).join(`${p.close}<w:br/>${open}`) + p.close;
    }
    last = p.end;
  }
  out += xml.slice(last);
  return { xml: out, filled: [...filled], unfilled: [...unfilled] };
}

const WORD_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;

/** Fill a .docx template. Returns the new file's bytes and what was and wasn't filled. */
export async function fillDocx(bytes: Uint8Array | ArrayBuffer, item: Item | undefined, opts: { missing?: MissingMode; now?: Date } = {}): Promise<FillResult & { bytes: Uint8Array }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('The template isn’t a Word document Kea can read (.docx).');
  }
  const parts = Object.keys(zip.files).filter((n) => WORD_PARTS.test(n));
  if (!parts.includes('word/document.xml')) throw new Error('The template isn’t a Word document Kea can read (.docx).');
  const filled = new Set<string>();
  const unfilled = new Set<string>();
  for (const name of parts) {
    const xml = await zip.file(name)!.async('string');
    if (!xml.includes('{')) continue;
    const r = fillWordXml(xml, item, opts);
    r.filled.forEach((x) => filled.add(x));
    r.unfilled.forEach((x) => unfilled.add(x));
    zip.file(name, r.xml);
  }
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { bytes: out, filled: [...filled], unfilled: [...unfilled] };
}

/** The kind of template a file is, from its name. */
export function templateKind(path: string): 'docx' | 'html' | 'text' | null {
  const ext = String(path).split('.').pop()?.toLowerCase() || '';
  if (ext === 'docx' || ext === 'dotx') return 'docx';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (['md', 'markdown', 'txt', 'text', 'csv'].includes(ext)) return 'text';
  return null;
}

/** Fill any supported template's bytes. */
export async function fillTemplate(path: string, bytes: Uint8Array, item: Item | undefined, opts: { missing?: MissingMode; now?: Date } = {}): Promise<FillResult & { bytes: Uint8Array; ext: string }> {
  const kind = templateKind(path);
  const ext = (String(path).split('.').pop() || 'txt').toLowerCase().replace('dotx', 'docx');
  if (kind === 'docx') return { ...(await fillDocx(bytes, item, opts)), ext };
  if (!kind) throw new Error('Templates can be Word documents (.docx), Markdown, HTML or text files.');
  const r = fillText(new TextDecoder().decode(bytes), item, { ...opts, ...(kind === 'html' ? { escape: escHtml } : {}) });
  return { bytes: new TextEncoder().encode(r.text), filled: r.filled, unfilled: r.unfilled, ext };
}
