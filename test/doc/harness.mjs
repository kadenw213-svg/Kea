// Runs Kea's Word reading and saving (docxImport.ts, docxPatch.ts, docxExport.ts) outside the app, for the tests.
// Two things stand in for the browser:
//   - DOMParser: @xmldom/xmldom, with the `children` the reader uses;
//   - the editor: htmlToJson() turns the HTML the reader writes into the JSON TipTap would hold for it (the same node,
//     mark and attribute names as the editor's schema, for the tags docxImport.ts writes). The app itself is checked
//     through the screenshot harness.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const xmldom = require('@xmldom/xmldom');

const elementKids = (n) => Array.from(n.childNodes || []).filter((c) => c.nodeType === 1);
function installDom() {
  const probe = new xmldom.DOMParser().parseFromString('<a><b/></a>', 'text/xml');
  const proto = Object.getPrototypeOf(probe.documentElement);
  if (!Object.getOwnPropertyDescriptor(proto, 'children')) Object.defineProperty(proto, 'children', { get() { return elementKids(this); } });
  globalThis.DOMParser = class {
    parseFromString(text, type) {
      return new xmldom.DOMParser({ onError: () => {} }).parseFromString(text, type === 'text/html' ? 'text/html' : 'text/xml');
    }
  };
  // (Pictures: the size docxExport.ts asks the browser for.)
  globalThis.Image = class {
    naturalWidth = 2;
    naturalHeight = 2;
    async decode() {}
  };
}

/** The three modules, bundled once. */
export async function loadDoc() {
  installDom();
  const load = async (file) => {
    const out = path.join(os.tmpdir(), `kea-doc-fidelity-${process.pid}-${path.basename(file, '.ts')}.cjs`);
    await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/editors/doc', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' } });
    const m = require(out);
    fs.rmSync(out, { force: true });
    return m;
  };
  return { IMPORT: await load('docxImport.ts'), PATCH: await load('docxPatch.ts'), EXPORT: await load('docxExport.ts'), FORMAT: await load('wordFormat.ts'), XML: await load('docxXml.ts') };
}

// ---------- The editor's JSON for the reader's HTML ----------
const styleOf = (el) => {
  const out = {};
  for (const decl of (el.getAttribute('style') || '').split(';')) {
    const at = decl.indexOf(':');
    if (at > 0) out[decl.slice(0, at).trim().toLowerCase()] = decl.slice(at + 1).trim();
  }
  return out;
};
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const MARK_TAGS = { strong: 'bold', b: 'bold', em: 'italic', i: 'italic', u: 'underline', s: 'strike', sup: 'superscript', sub: 'subscript', code: 'code' };

function inline(el, marks, out) {
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === 3) {
      const text = c.nodeValue;
      if (!text) continue;
      const last = out[out.length - 1];
      const m = marks.length ? { marks } : {};
      if (last && last.type === 'text' && JSON.stringify(last.marks || []) === JSON.stringify(marks)) last.text += text;
      else out.push({ type: 'text', text, ...m });
      continue;
    }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName.toLowerCase();
    const add = (mark) => inline(c, [...marks.filter((m) => m.type !== mark.type), mark], out);
    if (tag === 'br') out.push({ type: 'hardBreak' });
    else if ((tag === 'sup' || tag === 'span') && c.hasAttribute('data-footnote')) out.push({ type: 'footnote', attrs: { text: c.getAttribute('data-footnote') } });
    else if (tag === 'span' && c.hasAttribute('data-cite')) out.push({ type: 'citation', attrs: { ids: c.getAttribute('data-cite').split(',').filter(Boolean), page: c.getAttribute('data-page') || '', text: c.textContent } });
    else if (tag === 'span' && c.hasAttribute('data-comment')) add({ type: 'comment', attrs: { id: c.getAttribute('data-comment') } });
    else if ((tag === 'ins' || tag === 'del') && c.hasAttribute('data-change')) add({ type: tag === 'ins' ? 'insertion' : 'deletion', attrs: { id: c.getAttribute('data-change'), author: c.getAttribute('data-author') || '', at: Number(c.getAttribute('data-at')) || 0 } });
    else if (tag === 'a') add({ type: 'link', attrs: { href: c.getAttribute('href') } });
    else if (tag === 'mark') add({ type: 'highlight', attrs: { color: c.getAttribute('data-color') || styleOf(c)['background-color'] || null } });
    else if (MARK_TAGS[tag]) add({ type: MARK_TAGS[tag] });
    else if (tag === 'span') {
      const s = styleOf(c);
      const had = marks.find((m) => m.type === 'textStyle')?.attrs || {};
      const attrs = clean({
        color: s.color ?? had.color,
        fontFamily: s['font-family'] ?? had.fontFamily,
        fontSize: s['font-size'] ?? had.fontSize,
        caps: c.getAttribute('data-caps') || had.caps,
        uline: c.getAttribute('data-uline') || had.uline,
        spacing: Number(c.getAttribute('data-spacing')) || had.spacing
      });
      if (c.hasAttribute('style')) add({ type: 'textStyle', attrs });
      else inline(c, marks, out);
    } else inline(c, marks, out);
  }
  return out;
}
const blockAttrs = (el) => {
  const s = styleOf(el);
  return clean({
    origin: el.getAttribute('data-src') || undefined,
    look: el.getAttribute('data-look') || undefined,
    textAlign: s['text-align'],
    lineHeight: /^[\d.]+$/.test(s['line-height'] || '') ? s['line-height'] : undefined,
    textIndent: el.getAttribute('data-text-indent') ? Number(el.getAttribute('data-text-indent')) : undefined,
    indent: el.getAttribute('data-indent') ? Number(el.getAttribute('data-indent')) : undefined
  });
};
function blocks(el) {
  const out = [];
  for (const c of elementKids(el)) {
    const tag = c.tagName.toLowerCase();
    if (tag === 'p') out.push(clean({ type: 'paragraph', attrs: blockAttrs(c), content: inline(c, [], []) }));
    else if (/^h[1-4]$/.test(tag)) out.push({ type: 'heading', attrs: { ...blockAttrs(c), level: +tag[1] }, content: inline(c, [], []) });
    else if (tag === 'ul' || tag === 'ol')
      out.push({
        type: tag === 'ul' ? 'bulletList' : 'orderedList',
        ...(tag === 'ol' ? { attrs: clean({ start: Number(c.getAttribute('start')) || 1, type: c.getAttribute('type') || undefined }) } : {}),
        content: elementKids(c).map((li) => ({ type: 'listItem', content: blocks(li) }))
      });
    else if (tag === 'table') {
      const rows = elementKids(c).flatMap((k) => (k.tagName.toLowerCase() === 'tr' ? [k] : elementKids(k).filter((r) => r.tagName.toLowerCase() === 'tr')));
      out.push({
        type: 'table',
        attrs: clean({ origin: c.getAttribute('data-src') || undefined }),
        content: rows.map((tr) => ({
          type: 'tableRow',
          attrs: clean({ origin: tr.getAttribute('data-src') || undefined }),
          content: elementKids(tr).map((td) => ({
            type: td.tagName.toLowerCase() === 'th' ? 'tableHeader' : 'tableCell',
            attrs: clean({ origin: td.getAttribute('data-src') || undefined, look: td.getAttribute('data-look') || undefined, colspan: Number(td.getAttribute('colspan')) || 1, rowspan: Number(td.getAttribute('rowspan')) || 1, colwidth: td.getAttribute('data-colwidth') ? td.getAttribute('data-colwidth').split(',').map(Number) : null }),
            content: blocks(td)
          }))
        }))
      });
    } else if (tag === 'img') out.push({ type: 'image', attrs: clean({ src: c.getAttribute('src'), alt: c.getAttribute('alt') || undefined, width: c.getAttribute('width') || undefined, origin: c.getAttribute('data-src') || undefined }) });
    else if (tag === 'div' && c.getAttribute('data-type') === 'page-break') out.push({ type: 'pageBreak', attrs: clean({ origin: c.getAttribute('data-src') || undefined }) });
    else if (tag === 'div') out.push(...blocks(c));
  }
  return out;
}

/** The JSON the editor holds for the HTML docxImport.ts wrote. */
export function htmlToJson(html) {
  const doc = new xmldom.DOMParser({ onError: () => {} }).parseFromString(`<html><body>${html}</body></html>`, 'text/html');
  const body = doc.getElementsByTagName('body')[0];
  return { type: 'doc', content: blocks(body) };
}

/** Every text node of a document, in order. */
export function textNodes(json, out = []) {
  if (json.type === 'text') out.push(json);
  for (const c of json.content || []) textNodes(c, out);
  return out;
}
export const copy = (v) => JSON.parse(JSON.stringify(v));
