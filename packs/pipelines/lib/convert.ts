// Pipelines, the Convert step's conversions (Kea 0.138). Pure (no app imports): bytes in, bytes out, so the tests check
// every conversion directly. The step itself (reading and saving files) is nodes/convert.ts.
//
// Tables: CSV, TSV, Excel (.xlsx, .xls), JSON (a list of objects, or an object holding one) ↔ CSV, Excel, JSON,
// a Markdown table, a web-page table, or items. Text: Markdown → web page, web page → Markdown, either → plain text.
import * as XLSX from 'xlsx';
import MarkdownIt from 'markdown-it';
import type { Item } from './types';

export const CONVERT_TO = [
  { value: 'xlsx', label: 'Excel (.xlsx)' },
  { value: 'csv', label: 'CSV (.csv)' },
  { value: 'json', label: 'JSON (.json)' },
  { value: 'md', label: 'Markdown (.md)' },
  { value: 'html', label: 'Web page (.html)' },
  { value: 'txt', label: 'Plain text (.txt)' },
  { value: 'items', label: 'Items (read the table into the pipeline)' }
];
export type ConvertTo = 'xlsx' | 'csv' | 'json' | 'md' | 'html' | 'txt' | 'items';
const TABLES = ['csv', 'tsv', 'xlsx', 'xls', 'json'];
const extOf = (name: string) => (/\.([^.\\/]+)$/.exec(name)?.[1] || '').toLowerCase();
const dec = (b: Uint8Array) => new TextDecoder().decode(b).replace(/^﻿/, '');
const enc = (s: string) => new TextEncoder().encode(s);

// ---------- CSV ----------
/** CSV text → rows (quotes, doubled quotes, new lines inside quotes). The separator is guessed when not given. */
export function parseCsv(text: string, sep?: string): string[][] {
  const s = String(text ?? '').replace(/^﻿/, '');
  const d = sep || ((s.split('\n')[0].match(/\t/g) || []).length > (s.split('\n')[0].match(/,/g) || []).length ? '\t' : (s.split('\n')[0].match(/;/g) || []).length > (s.split('\n')[0].match(/,/g) || []).length ? ';' : ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === d) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) row.push(cell), rows.push(row);
  return rows;
}
const csvCell = (v: any, sep: string) => {
  const t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /["\n\r]/.test(t) || t.includes(sep) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
export const toCsv = (rows: any[][], sep = ',') => rows.map((r) => r.map((v) => csvCell(v, sep)).join(sep)).join('\r\n') + '\r\n';

// ---------- Tables ↔ records ----------
/** Rows with a header row → records ({ column: value }); without a header, columns are A, B, C… */
export function recordsOf(rows: any[][], header = true): Record<string, any>[] {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const letters = (n: number) => {
    let s = '';
    for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const names = header && rows.length ? Array.from({ length: width }, (_, i) => String(rows[0][i] ?? '').trim() || letters(i)) : Array.from({ length: width }, (_, i) => letters(i));
  // (Two columns with the same name: the second is "Name 2".)
  const seen = new Map<string, number>();
  const keys = names.map((n) => {
    const k = seen.get(n) || 0;
    seen.set(n, k + 1);
    return k ? `${n} ${k + 1}` : n;
  });
  return (header ? rows.slice(1) : rows).filter((r) => r.some((v) => v !== '' && v != null)).map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
}
/** Records → rows with a header row (every key any record has, in the order first seen). */
export function rowsOf(records: Record<string, any>[]): any[][] {
  const keys: string[] = [];
  for (const r of records) for (const k of Object.keys(r || {})) if (!k.startsWith('_') && !keys.includes(k)) keys.push(k);
  return [keys, ...records.map((r) => keys.map((k) => (r?.[k] == null ? '' : typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k])))];
}
/** A JSON value as records: a list of objects, an object holding one list, or one object. */
export function recordsOfJson(v: any): Record<string, any>[] {
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : { value: x }));
  if (v && typeof v === 'object') {
    const list = Object.values(v).find((x) => Array.isArray(x) && x.some((y) => y && typeof y === 'object'));
    return list ? recordsOfJson(list) : [v];
  }
  return [{ value: v }];
}

// ---------- Excel ----------
export function readXlsx(bytes: Uint8Array, sheet = ''): any[][] {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  const name = (sheet && wb.SheetNames.find((n) => n.toLowerCase() === sheet.toLowerCase())) || wb.SheetNames[0];
  if (sheet && name.toLowerCase() !== sheet.toLowerCase()) throw new Error(`The workbook has no sheet called “${sheet}” (it has ${wb.SheetNames.join(', ')}).`);
  const rows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
  return rows.map((r) => r.map((v) => (v instanceof Date ? v.toISOString().replace(/T00:00:00\.000Z$/, '') : v)));
}
export function writeXlsx(rows: any[][], sheet = 'Sheet1'): Uint8Array {
  // (Audit 2026-12-09: a value longer than an Excel cell holds failed with the library's own words, "Text length must
  // not exceed 32767 characters".)
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < (rows[r] || []).length; c++)
      if (typeof rows[r][c] === 'string' && rows[r][c].length > 32767) {
        const head = r > 0 && rows[0]?.[c] ? `“${String(rows[0][c]).slice(0, 40)}”` : `column ${c + 1}`;
        throw new Error(`Row ${r} has a value in ${head} that is ${rows[r][c].length.toLocaleString('en-US')} characters long, more than an Excel cell holds (32,767). Convert to CSV or JSON instead, or shorten it first.`);
      }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet.slice(0, 31) || 'Sheet1');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

// ---------- Markdown and web pages ----------
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const mdCell = (v: any) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
export function markdownTable(rows: any[][]): string {
  if (!rows.length) return '';
  const w = Math.max(...rows.map((r) => r.length));
  const line = (r: any[]) => `| ${Array.from({ length: w }, (_, i) => mdCell(r[i])).join(' | ')} |`;
  return [line(rows[0]), `| ${Array.from({ length: w }, () => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n') + '\n';
}
export function htmlTable(rows: any[][], title = ''): string {
  const [head, ...body] = rows.length ? rows : [[]];
  return page(title, `<table>\n<thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>\n<tbody>\n${body.map((r) => `<tr>${head.map((_, i) => `<td>${esc(r[i])}</td>`).join('')}</tr>`).join('\n')}\n</tbody>\n</table>`);
}
const page = (title: string, body: string) =>
  `<!doctype html>\n<html><head><meta charset="utf-8"><title>${esc(title)}</title>\n<style>body{font-family:system-ui,sans-serif;max-width:860px;margin:2em auto;padding:0 1em;line-height:1.5}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}</style></head>\n<body>\n${body}\n</body></html>\n`;
export function markdownToHtml(md: string, title = ''): string {
  return page(title, new MarkdownIt({ html: false, linkify: true }).render(String(md ?? '')));
}
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unent = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? m));
/** A web page → Markdown: headings, paragraphs, bold, italics, links, lists, code and tables (enough for most pages). */
export function htmlToMarkdown(html: string): string {
  let s = String(html ?? '');
  s = s.replace(/<(script|style|head|noscript)[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<table[\s\S]*?<\/table>/gi, (t) => {
    const rows = [...t.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => [...r[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => unent(c[1].replace(/<[^>]+>/g, '').trim())));
    return `\n\n${markdownTable(rows)}\n`;
  });
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n, t) => `\n\n${'#'.repeat(+n)} ${t.replace(/<[^>]+>/g, '').trim()}\n\n`);
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, t) => `\n\n\`\`\`\n${t.replace(/<[^>]+>/g, '').replace(/^`|`$/g, '')}\n\`\`\`\n\n`);
  s = s.replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, h, t) => `[${t.replace(/<[^>]+>/g, '').trim()}](${h})`);
  s = s.replace(/<img\b[^>]*src="([^"]*)"[^>]*?(?:alt="([^"]*)")?[^>]*>/gi, (_m, src, alt) => `![${alt || ''}](${src})`);
  s = s.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_m, t) => {
    let n = 0;
    return `\n\n${t.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_x: string, li: string) => `${++n}. ${li.trim()}\n`)}\n`;
  });
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, t) => `- ${t.trim()}\n`);
  s = s.replace(/<\/?(ul|ol)\b[^>]*>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '  \n');
  s = s.replace(/<\/(p|div|section|article|header|footer|blockquote)>/gi, '\n\n');
  s = s.replace(/<hr\b[^>]*>/gi, '\n\n---\n\n');
  s = s.replace(/<[^>]+>/g, '');
  return unent(s).replace(/[ \t]+\n/g, (m) => (m.endsWith('  \n') ? m : '\n')).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
export const htmlToText = (html: string) =>
  htmlToMarkdown(html)
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/!?\[([^\]]*)\]\(([^)]*)\)/g, (_m, t, h) => (t && t !== h ? `${t} (${h})` : h))
    .replace(/`/g, '');
export const markdownToText = (md: string) => htmlToText(markdownToHtml(md));

// ---------- The conversions ----------
const outName = (base: string, to: string) => `${base}.${to}`;
/** What a file can become (for the step's check and its error). */
export function canConvert(fromName: string, to: ConvertTo): boolean {
  const ext = extOf(fromName);
  if (TABLES.includes(ext)) return ['xlsx', 'csv', 'json', 'md', 'html', 'items', 'txt'].includes(to) && ext !== to;
  if (ext === 'md' || ext === 'markdown') return to === 'html' || to === 'txt';
  if (ext === 'html' || ext === 'htm') return to === 'md' || to === 'txt';
  if (ext === 'txt') return to === 'md' || to === 'html';
  return false;
}

/** A table's rows from a file of any table kind. */
export function tableOfFile(name: string, bytes: Uint8Array, o: { sheet?: string; header?: boolean } = {}): any[][] {
  const ext = extOf(name);
  if (ext === 'xlsx' || ext === 'xls') return readXlsx(bytes, o.sheet);
  if (ext === 'json') {
    let v: any;
    try {
      v = JSON.parse(dec(bytes));
    } catch (e: any) {
      throw new Error(`${name} isn’t valid JSON: ${String(e?.message || e).replace(/^JSON\.parse: /, '')}`);
    }
    return rowsOf(recordsOfJson(v));
  }
  return parseCsv(dec(bytes), ext === 'tsv' ? '\t' : undefined);
}

/** A table (rows, header first) as a file of the chosen kind. */
export function fileOfTable(rows: any[][], to: Exclude<ConvertTo, 'items'>, title: string, header = true): Uint8Array {
  if (to === 'xlsx') return writeXlsx(rows);
  if (to === 'csv') return enc(toCsv(rows));
  if (to === 'json') return enc(JSON.stringify(recordsOf(rows, header), null, 2) + '\n');
  if (to === 'md') return enc(markdownTable(rows));
  if (to === 'html') return enc(htmlTable(rows, title));
  return enc(rows.map((r) => r.join('\t')).join('\n') + '\n');
}

/**
 * One file converted: { name, bytes } of the new file, or { items } when reading a table into items. `base` is the
 * new file's name without its ending. Throws in plain words for a conversion Kea doesn't make.
 */
export function convertFile(name: string, bytes: Uint8Array, to: ConvertTo, o: { base?: string; sheet?: string; header?: boolean } = {}): { name: string; bytes: Uint8Array } | { items: Item[] } {
  const ext = extOf(name);
  const base = o.base || name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  if (!canConvert(name, to)) throw new Error(`Kea can’t turn a .${ext || '(no ending)'} file into ${to === 'items' ? 'items' : `.${to}`}. ${TABLES.includes(ext) ? 'It’s already that kind.' : 'Spreadsheets (CSV, Excel, JSON), Markdown, web pages and text can be converted.'}`);
  if (TABLES.includes(ext)) {
    const rows = tableOfFile(name, bytes, o);
    if (to === 'items') return { items: recordsOf(rows, o.header !== false).map((json) => ({ json })) };
    return { name: outName(base, to), bytes: fileOfTable(rows, to, base, o.header !== false) };
  }
  const text = dec(bytes);
  if (ext === 'md' || ext === 'markdown') return { name: outName(base, to), bytes: enc(to === 'html' ? markdownToHtml(text, base) : markdownToText(text)) };
  if (ext === 'html' || ext === 'htm') return { name: outName(base, to), bytes: enc(to === 'md' ? htmlToMarkdown(text) : htmlToText(text)) };
  // (Plain text: as Markdown it's the same text; as a web page, paragraphs.)
  return { name: outName(base, to), bytes: enc(to === 'md' ? text : page(base, text.split(/\r?\n\s*\r?\n/).map((p) => `<p>${esc(p).replace(/\r?\n/g, '<br>')}</p>`).join('\n'))) };
}

/** Items' values as one file (no files came in): one row per item. */
export function itemsToFile(items: Item[], to: Exclude<ConvertTo, 'items'>, base: string): { name: string; bytes: Uint8Array } {
  const records = items.map((i) => ({ ...(i.json || {}), ...(i.text && !('text' in (i.json || {})) ? { text: i.text } : {}) }));
  return { name: outName(base, to), bytes: fileOfTable(rowsOf(records), to, base) };
}
