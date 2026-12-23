// Word and Google Docs files keep their formatting (reported by the owner, 2026-12-22: "when I save it it screws
// formatting that existed and Kea doesn't play nice with the formatting"). Reproduced with files written the way Word
// and Google Docs write them (fixtures.mjs): opening and saving one, edited or not, replaced every part of the file
// with Kea's own and dropped the styles, small caps, highlights, borders, shading, numbering formats, footnotes,
// fields, bookmarks, columns and other apps' parts. Fixed in two places, each tested here:
//   1. saving (docxPatch.ts): the file that was opened is patched; what wasn't edited stays as it was, also what Kea
//      doesn't read at all. Nothing edited: the very same bytes;
//   2. reading (docxImport.ts, wordFormat.ts): the page shows the styles' own look, small caps, double underlines,
//      letter spacing, cell fills and borders, and the numbering's format and start.
//   node --test test/doc/docFidelity.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { wordReport, googleDoc, partsOf } from './fixtures.mjs';
import { loadDoc, htmlToJson, textNodes, copy } from './harness.mjs';

const require = createRequire(import.meta.url);
const xmldom = require('@xmldom/xmldom');
let IMPORT, PATCH, EXPORT, FORMAT, XML;
before(async () => {
  ({ IMPORT, PATCH, EXPORT, FORMAT, XML } = await loadDoc());
});

// ---------- helpers ----------
/** A file opened as the editor opens it. */
async function open(make) {
  const bytes = await make();
  const d = await IMPORT.docxToDoc(bytes);
  const json = htmlToJson(d.html);
  return { bytes, html: d.html, ownColours: d.ownColours, json, meta: d.meta, base: { source: d.source, json: copy(json), meta: copy(d.meta) }, before: await partsOf(bytes) };
}
/** Saves an edited document; fails the test when the file was written whole and not patched. */
async function save(doc, json, meta = doc.meta, { whole = false } = {}) {
  let wrote = false;
  const out = await PATCH.saveDocx(doc.base, json, meta, 'Test', (j, m, t) => {
    if (!String(j.content?.[0]?.content?.[0]?.text || '').startsWith('\uE000')) wrote = true;
    return EXPORT.jsonToDocx(j, m, t);
  });
  assert.equal(wrote, whole, whole ? 'expected the file to be written whole' : 'the file was written whole, not patched');
  const parts = await partsOf(out);
  for (const [name, text] of Object.entries(parts)) if (/\.(xml|rels)$/.test(name)) wellFormed(text, name);
  return { bytes: out, parts, doc: parts['word/document.xml'] };
}
function wellFormed(text, name) {
  const errors = [];
  new xmldom.DOMParser({ onError: (level, msg) => errors.push(`${level}: ${msg}`) }).parseFromString(text, 'text/xml');
  assert.deepEqual(errors, [], `${name} is not well-formed XML`);
}
/** The blocks of a document.xml's body, as their XML. */
function bodyOf(xml) {
  const x = XML.Xml.read(xml);
  const body = x.kid(x.kid(x.root, 'w:document'), 'w:body');
  return body.kids.map((k) => x.of(k));
}
/** The names of the parts that differ between two files. */
const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
/** The paragraph (or heading) of a document whose text starts with `start`. */
function para(json, start) {
  let hit = null;
  const walk = (n) => {
    if (hit) return;
    if ((n.type === 'paragraph' || n.type === 'heading') && textNodes(n).map((t) => t.text).join('').startsWith(start)) hit = n;
    else (n.content || []).forEach(walk);
  };
  walk(json);
  assert.ok(hit, `no paragraph starts with "${start}"`);
  return hit;
}
/** The first block of the saved body that holds `text`. */
const blockWith = (xml, text) => bodyOf(xml).find((b) => b.includes(text));
/** What the saved file reads back as: every paragraph's text, in order. */
async function readBack(bytes) {
  const d = await IMPORT.docxToDoc(bytes);
  const out = [];
  const walk = (n) => {
    if (n.type === 'paragraph' || n.type === 'heading') out.push(textNodes(n).map((t) => t.text).join(''));
    else (n.content || []).forEach(walk);
  };
  walk(htmlToJson(d.html));
  return out;
}
const texts = (json) => {
  const out = [];
  const walk = (n) => {
    if (n.type === 'paragraph' || n.type === 'heading') out.push(textNodes(n).map((t) => t.text).join(''));
    else (n.content || []).forEach(walk);
  };
  walk(json);
  return out;
};

// What each fixture holds that the old save dropped (the list scripts/cmp of the reproduction used).
const WORD_KEEPS = {
  'Title style': /<w:pStyle w:val="Title"\/>/,
  'custom style': /<w:pStyle w:val="Callout"\/>/,
  'small caps': /<w:smallCaps\/>/,
  highlight: /<w:highlight w:val="yellow"\/>/,
  'double underline': /<w:u w:val="double"/,
  'letter spacing': /<w:spacing w:val="40"\/>/,
  'tab stop with a dot leader': /<w:tab w:val="right" w:leader="dot"/,
  'table border colour': /w:color="1155CC"/,
  'cell shading': /w:fill="CFE2F3"/,
  'cell alignment': /<w:vAlign w:val="center"\/>/,
  'merged cell': /<w:gridSpan w:val="2"\/>/,
  footnote: /<w:footnoteReference w:id="2"\/>/,
  'tracked deletion': /<w:del [^>]*w:author="Reviewer"/,
  'tracked insertion': /<w:ins [^>]*w:author="Reviewer"/,
  'comment anchor': /<w:commentRangeStart w:id="0"\/>/,
  'paragraph border': /<w:pBdr>/,
  'keep with next': /<w:keepNext\/>/,
  'date field': /<w:instrText[^>]*>\s*DATE/,
  bookmark: /<w:bookmarkStart /,
  'two columns': /<w:cols w:num="2"/,
  'landscape section': /w:orient="landscape"/,
  'header and footer': /<w:headerReference [^>]*\/>[\s\S]*<w:footerReference /
};
const keeps = (xml, table) => Object.entries(table).filter(([, re]) => !re.test(xml)).map(([name]) => name);

// ---------- 1. saving ----------
test('nothing edited: the saved file is the file that was opened, byte for byte', async () => {
  for (const make of [wordReport, googleDoc]) {
    const doc = await open(make);
    const out = await PATCH.saveDocx(doc.base, copy(doc.json), copy(doc.meta), 'Test', () => assert.fail('nothing to write'));
    assert.equal(out, doc.bytes);
  }
});

test('the fixtures hold what the old save dropped', async () => {
  const doc = await open(wordReport);
  assert.deepEqual(keeps(doc.before['word/document.xml'], WORD_KEEPS), []);
  // Before the fix: a whole rewrite loses most of it.
  const whole = await partsOf(await EXPORT.jsonToDocx(doc.json, doc.meta, 'Test'));
  assert.ok(keeps(whole['word/document.xml'], WORD_KEEPS).length > 10);
});

test('typing in one paragraph changes that paragraph and nothing else in the file', async () => {
  for (const [make, start] of [[wordReport, 'Justified, indented'], [googleDoc, 'Open ']]) {
    const doc = await open(make);
    const json = copy(doc.json);
    const t = textNodes(para(json, start))[0];
    t.text = t.text.slice(0, 4) + ' new words' + t.text.slice(4);
    const out = await save(doc, json);
    assert.deepEqual(changed(doc.before, out.parts), ['word/document.xml']);
    const was = bodyOf(doc.before['word/document.xml']);
    const now = bodyOf(out.doc);
    assert.equal(now.length, was.length);
    const differ = now.map((b, i) => (b === was[i] ? -1 : i)).filter((i) => i >= 0);
    assert.equal(differ.length, 1, 'one block differs');
    // In that paragraph: its properties and every other run are the file's own.
    const x = XML.Xml.read(now[differ[0]]);
    const y = XML.Xml.read(was[differ[0]]);
    const runs = (z) => z.all(z.root, 'w:r').map((r) => z.of(r));
    assert.equal(x.of(x.kid(x.root.kids[0], 'w:pPr')), y.of(y.kid(y.root.kids[0], 'w:pPr')));
    assert.deepEqual(runs(x).slice(1), runs(y).slice(1));
    assert.match(runs(x)[0], / new words/);
    assert.deepEqual(await readBack(out.bytes), texts(json));
  }
});

test('an edited Word file keeps its styles, numbering, sections, fields, notes and tracked changes', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  // An edit in every kind of place: a heading, body text, a list item, a table cell, the footnote line.
  for (const start of ['Quarterly', 'Justified', 'A paragraph in a custom', 'Lessons', 'Roman numbered', 'Swim lessons', 'A sentence with', 'Commented', 'Paragraph with a rule', 'Printed', 'End of the two', 'Text on a landscape']) {
    const t = textNodes(para(json, start))[0];
    t.text = t.text.replace(/^(\S+)/, '$1 edited');
  }
  const out = await save(doc, json);
  assert.deepEqual(changed(doc.before, out.parts), ['word/document.xml']);
  assert.deepEqual(keeps(out.doc, WORD_KEEPS), []);
  assert.deepEqual(await readBack(out.bytes), texts(json));
  // The other app's own part, the styles and the numbering are untouched.
  for (const part of ['customXml/item1.xml', 'word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/comments.xml', 'word/header1.xml', 'word/footer1.xml']) assert.equal(out.parts[part], doc.before[part], part);
});

test('typed text takes the formatting of the text it was typed into', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  const small = textNodes(para(json, 'Justified')).find((t) => t.text === 'Small caps');
  small.text = 'Small tall caps';
  const out = await save(doc, json);
  const p = blockWith(out.doc, 'Small tall caps');
  assert.match(p, /<w:r><w:rPr><w:smallCaps\/><\/w:rPr><w:t xml:space="preserve">Small tall caps<\/w:t><\/w:r>/);
});

test('bold, colour and a link from Kea go on top of the formatting the file has', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  const p = para(json, 'Justified');
  const at = p.content.findIndex((t) => t.text === 'Small caps');
  const marks = p.content[at].marks;
  p.content.splice(at, 1, { type: 'text', text: 'Small ', marks }, { type: 'text', text: 'caps', marks: [...marks, { type: 'bold' }] });
  const georgia = p.content.find((t) => (t.text || '').startsWith('Georgia'));
  georgia.marks = [...georgia.marks, { type: 'link', attrs: { href: 'https://example.org/fonts' } }];
  const out = await save(doc, json);
  const xml = blockWith(out.doc, 'Justified');
  assert.match(xml, /<w:rPr><w:smallCaps\/><\/w:rPr><w:t xml:space="preserve">Small <\/w:t>/);
  assert.match(xml, /<w:rPr>(<w:b\/><w:bCs\/><w:smallCaps\/>|<w:smallCaps\/><w:b\/><w:bCs\/>)<\/w:rPr><w:t xml:space="preserve">caps<\/w:t>/);
  // The link: around the file's own run (font, size, colour kept), with a relationship of its own.
  const link = /<w:hyperlink [^>]*r:id="([^"]+)"[^>]*>([\s\S]*?)<\/w:hyperlink>/.exec(xml);
  assert.ok(link, 'the link is in the paragraph');
  assert.match(link[2], /w:ascii="Georgia"/);
  assert.match(link[2], /<w:color w:val="38761D"\/>/i);
  assert.match(out.parts['word/_rels/document.xml.rels'], new RegExp(`Id="${link[1]}"[^>]*Target="https://example.org/fonts"[^>]*TargetMode="External"`));
  // (The file had no style for links: Kea's is added to the end of its styles, which are otherwise untouched.)
  assert.deepEqual(changed(doc.before, out.parts), ['word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml']);
  const styles = doc.before['word/styles.xml'];
  assert.ok(out.parts['word/styles.xml'].startsWith(styles.slice(0, styles.lastIndexOf('</w:styles>'))));
  assert.match(out.parts['word/styles.xml'].slice(styles.lastIndexOf('</w:styles>')), /^<w:style [^>]*w:styleId="Hyperlink"/);
  assert.deepEqual(keeps(out.doc, WORD_KEEPS), []);
});

test('taking bold off text the file made bold says so, and keeps the rest of its formatting', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  const cell = para(json, '412');
  assert.ok(cell.content[0].marks.some((m) => m.type === 'bold'));
  cell.content[0].marks = cell.content[0].marks.filter((m) => m.type !== 'bold');
  const out = await save(doc, json);
  const run = /<w:r>(?:(?!<\/w:r>)[\s\S])*<w:t[^>]*>412<\/w:t><\/w:r>/.exec(blockWith(out.doc, 'Swim lessons'))[0];
  assert.match(run, /<w:b w:val="0"\/>/);
  assert.match(run, /<w:color w:val="7F6000"\/>/i);
  assert.equal((await readBack(out.bytes)).join('|'), texts(json).join('|'));
});

test('paragraphs can be removed, added, moved and split; the others stay as the file has them', async () => {
  const doc = await open(wordReport);
  const was = bodyOf(doc.before['word/document.xml']);
  const json = copy(doc.json);
  const top = json.content;
  const index = (start) => top.findIndex((n) => textNodes(n).map((t) => t.text).join('').startsWith(start));
  // Removed.
  top.splice(index('Paragraph with a rule'), 1);
  // Added.
  top.splice(index('A paragraph in a custom'), 0, { type: 'paragraph', content: [{ type: 'text', text: 'A brand new paragraph.' }] });
  // Moved to the top.
  top.unshift(top.splice(index('Printed'), 1)[0]);
  // Split in two by Enter: both halves name the same paragraph of the file.
  const at = index('A paragraph in a custom');
  const whole = top[at];
  const first = copy(whole);
  const second = copy(whole);
  textNodes(first)[0].text = 'A paragraph in a custom style:';
  textNodes(second)[0].text = 'shaded, boxed, navy.';
  top.splice(at, 1, first, second);
  const out = await save(doc, json);
  const now = bodyOf(out.doc);
  assert.deepEqual(await readBack(out.bytes), texts(json));
  assert.equal(now.filter((b) => was.includes(b)).length, was.length - 2, 'all but the removed and the split paragraph are the file’s own');
  assert.match(now[0], /DATE/);
  assert.ok(!out.doc.includes('Paragraph with a rule'));
  // Both halves are in the custom style, in the file's own run formatting.
  const halves = now.filter((b) => /<w:pStyle w:val="Callout"\/>/.test(b));
  assert.equal(halves.length, 2);
  // The new paragraph is plain body text.
  assert.match(blockWith(out.doc, 'A brand new paragraph.'), /^<w:p>/);
  assert.equal(out.parts['word/styles.xml'], doc.before['word/styles.xml']);
});

test('removing the paragraph that ends a section keeps the section', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  json.content = json.content.filter((n) => !textNodes(n).some((t) => t.text.startsWith('End of the two-column')));
  const out = await save(doc, json);
  assert.ok(!out.doc.includes('End of the two-column'));
  assert.match(out.doc, /<w:p><w:pPr><w:sectPr>[\s\S]*?<w:cols w:num="2"[\s\S]*?<\/w:sectPr><\/w:pPr><\/w:p>/);
});

test('a table keeps its borders, fills and merged cells when a cell is edited or a row is added', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  const table = json.content.find((n) => n.type === 'table');
  textNodes(table.content[1].content[0])[0].text = 'Swim lessons (all ages)';
  // A new row, as the editor's "add row below" makes it: fresh cells with no place in the file.
  table.content.push({ type: 'tableRow', content: ['Water polo', '60', '+2%'].map((text) => ({ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) });
  const out = await save(doc, json);
  const x = XML.Xml.read(blockWith(out.doc, 'Water polo'));
  const y = XML.Xml.read(blockWith(doc.before['word/document.xml'], 'Swim lessons'));
  const rows = x.all(x.root, 'w:tr');
  const oldRows = y.all(y.root, 'w:tr');
  assert.equal(rows.length, 3);
  assert.equal(x.of(x.kid(x.root.kids[0], 'w:tblPr')), y.of(y.kid(y.root.kids[0], 'w:tblPr')));
  assert.equal(x.of(rows[0]), y.of(oldRows[0]), 'the heading row is untouched');
  const cells = (z, row) => z.kids(row, 'w:tc').map((tc) => z.of(tc));
  assert.deepEqual(cells(x, rows[1]).slice(1), cells(y, oldRows[1]).slice(1), 'the other cells of the edited row are untouched');
  assert.match(cells(x, rows[1])[0], /Swim lessons \(all ages\)/);
  // The new row is made like the row above it: the same cell borders, fill and alignment.
  const pr = (z, row) => z.kids(row, 'w:tc').map((tc) => z.of(z.kid(tc, 'w:tcPr')));
  assert.deepEqual(pr(x, rows[2]), pr(y, oldRows[1]));
  assert.deepEqual(await readBack(out.bytes), texts(json));
  assert.deepEqual(changed(doc.before, out.parts), ['word/document.xml']);
});

test('removing a column rebuilds only the table, with its own properties and cell formatting', async () => {
  const doc = await open(googleDoc);
  const json = copy(doc.json);
  const table = json.content.find((n) => n.type === 'table');
  for (const row of table.content) row.content.pop();
  const out = await save(doc, json);
  const xml = bodyOf(out.doc).find((b) => b.startsWith('<w:tbl'));
  assert.match(xml, /w:fill="d9ead3"/i);
  assert.match(xml, /w:color="38761d"/i);
  assert.equal((xml.match(/<w:tc>/g) || []).length, 2);
  assert.deepEqual(await readBack(out.bytes), texts(json));
  const was = bodyOf(doc.before['word/document.xml']);
  assert.equal(bodyOf(out.doc).filter((b) => was.includes(b)).length, was.length - 1);
});

test('a new item joins the list it is added to; a new list gets numbering of its own', async () => {
  const doc = await open(googleDoc);
  const json = copy(doc.json);
  const bullets = json.content.find((n) => n.type === 'bulletList');
  bullets.content.push({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Buy sunscreen' }] }] });
  json.content.push({ type: 'orderedList', attrs: { start: 1 }, content: ['One', 'Two'].map((text) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Step ${text}` }] }] })) });
  const out = await save(doc, json);
  const numId = (text) => /<w:numId w:val="(\d+)"\/>/.exec(blockWith(out.doc, text))?.[1];
  assert.equal(numId('Buy sunscreen'), numId('Hire four guards'));
  const fresh = numId('Step One');
  assert.ok(fresh && fresh === numId('Step Two') && fresh !== numId('First, training') && fresh !== numId('Hire four guards'));
  const numbering = out.parts['word/numbering.xml'];
  assert.match(numbering, new RegExp(`<w:num w:numId="${fresh}"><w:abstractNumId w:val="(\\d+)"/></w:num>`));
  assert.ok(numbering.startsWith(doc.before['word/numbering.xml'].slice(0, doc.before['word/numbering.xml'].indexOf('<w:num '))), 'the file’s own list definitions are untouched');
  assert.deepEqual(changed(doc.before, out.parts), ['word/document.xml', 'word/numbering.xml']);
  assert.deepEqual(await readBack(out.bytes), texts(json));
});

test('bullets turned into numbers are numbered in the file', async () => {
  const doc = await open(googleDoc);
  const json = copy(doc.json);
  const bullets = json.content.find((n) => n.type === 'bulletList');
  bullets.type = 'orderedList';
  bullets.attrs = { start: 1 };
  const out = await save(doc, json);
  const numId = (text) => /<w:numId w:val="(\d+)"\/>/.exec(blockWith(out.doc, text))?.[1];
  const id = numId('Hire four guards');
  assert.equal(numId('Order rescue tubes'), id);
  assert.ok(id !== '1' && id !== '2', 'not the bullets, and not the other numbered list (which would carry its count on)');
  const abs = new RegExp(`<w:num w:numId="${id}"><w:abstractNumId w:val="(\\d+)"/>`).exec(out.parts['word/numbering.xml'])[1];
  assert.match(out.parts['word/numbering.xml'], new RegExp(`<w:abstractNum w:abstractNumId="${abs}">(?:(?!</w:abstractNum>)[\\s\\S])*?<w:numFmt w:val="decimal"/>`));
  const back = htmlToJson((await IMPORT.docxToDoc(out.bytes)).html);
  const lists = back.content.filter((n) => /List$/.test(n.type));
  assert.ok(lists.every((n) => n.type === 'orderedList'));
  assert.equal(lists.reduce((n, l) => n + l.content.length, 0), 4);
});

test('turning a paragraph into a heading, centring it and taking it out of a list use the file’s own styles', async () => {
  const doc = await open(googleDoc);
  const json = copy(doc.json);
  const p = para(json, 'Open ');
  p.attrs = { ...p.attrs, textAlign: 'center' };
  const closing = json.content.findIndex((n) => textNodes(n).some((t) => t.text === 'Centred closing line'));
  json.content[closing] = { ...json.content[closing], type: 'heading', attrs: { ...json.content[closing].attrs, level: 2, textAlign: 'left' } };
  // The second bullet becomes body text.
  const bullets = json.content.findIndex((n) => n.type === 'bulletList');
  const item = json.content[bullets].content.pop();
  json.content.splice(bullets + 1, 0, item.content[0]);
  const out = await save(doc, json);
  assert.match(blockWith(out.doc, 'six days'), /<w:jc w:val="center"\/>/);
  const h = blockWith(out.doc, 'Centred closing line');
  assert.match(h, /<w:pStyle w:val="Heading2"\/>/);
  assert.match(h, /<w:smallCaps/, 'the text keeps its small caps');
  assert.ok(!/<w:numPr>/.test(blockWith(out.doc, 'Order rescue tubes')));
  assert.equal(out.parts['word/styles.xml'], doc.before['word/styles.xml']);
  assert.deepEqual(await readBack(out.bytes), texts(json));
});

test('an edited Google Docs file keeps its ids, picture, link and page break', async () => {
  const doc = await open(googleDoc);
  const json = copy(doc.json);
  const link = textNodes(para(json, 'Open ')).find((t) => t.text === 'city board');
  link.text = 'city parks board';
  const out = await save(doc, json);
  assert.deepEqual(changed(doc.before, out.parts), ['word/document.xml']);
  const p = blockWith(out.doc, 'city parks board');
  assert.match(p, /^<w:p [^>]*w14:paraId=/);
  assert.match(p, /<w:hyperlink r:id="rId6">(?:(?!<\/w:hyperlink>)[\s\S])*city parks board/);
  assert.match(out.doc, /descr="A red square"/);
  assert.match(out.doc, /<w:br w:type="page"\/>/);
  assert.ok(out.parts['word/media/image1.png'] === doc.before['word/media/image1.png']);
});

test('a comment added in Kea goes into the file’s comments; one removed leaves them', async () => {
  const doc = await open(wordReport);
  const json = copy(doc.json);
  const t = textNodes(para(json, 'Text on a landscape'))[0];
  t.marks = [{ type: 'comment', attrs: { id: 'c-new' } }];
  const old = textNodes(para(json, 'Commented'))[0];
  old.marks = (old.marks || []).filter((m) => m.type !== 'comment');
  const meta = copy(doc.meta);
  meta.comments = [...meta.comments.filter((c) => c.id !== 'w0'), { id: 'c-new', kind: 'comment', author: 'Kea user', at: 1796119200000, text: 'Check this page', replies: [], resolved: false }];
  const out = await save(doc, json, meta);
  const p = blockWith(out.doc, 'Text on a landscape');
  const id = /<w:commentRangeStart w:id="(\d+)"\/>/.exec(p)?.[1];
  assert.ok(id && id !== '0');
  assert.match(p, new RegExp(`<w:commentRangeEnd w:id="${id}"/>`));
  assert.match(out.parts['word/comments.xml'], new RegExp(`<w:comment [^>]*w:id="${id}"[\\s\\S]*Check this page`));
  assert.ok(!/<w:comment [^>]*w:id="0"/.test(out.parts['word/comments.xml']));
  assert.ok(!/commentRangeStart w:id="0"/.test(out.doc));
  // It reads back as the same comments.
  const back = await IMPORT.docxToDoc(out.bytes);
  assert.deepEqual(back.meta.comments.map((c) => c.text), ['Check this page']);
  assert.match(back.html, /data-comment="c-new"/);
});

test('page setup changes the last section and leaves the others; header text is written whole', async () => {
  const doc = await open(wordReport);
  const meta = copy(doc.meta);
  meta.page.margins.left = 2;
  const out = await save(doc, copy(doc.json), meta);
  assert.deepEqual(changed(doc.before, out.parts), ['word/document.xml']);
  const sects = out.doc.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g);
  assert.equal(sects.length, 2);
  assert.match(sects[0], /<w:cols w:num="2"/);
  assert.match(sects[1], /<w:pgMar [^>]*w:left="2880"/);
  assert.match(sects[1], /w:orient="landscape"/);
  assert.match(sects[1], /<w:headerReference /);
  assert.deepEqual(bodyOf(out.doc).slice(0, -1), bodyOf(doc.before['word/document.xml']).slice(0, -1));

  const other = copy(doc.meta);
  other.header = { ...other.header, center: 'A new header' };
  assert.equal(PATCH.patchable(doc.base, other), false);
  await save(doc, copy(doc.json), other, { whole: true });
});

test('written whole, a Word file still keeps what Kea shows of it: small caps, underline kinds, spacing, cell fills', async () => {
  const doc = await open(wordReport);
  const whole = (await partsOf(await EXPORT.jsonToDocx(doc.json, doc.meta, 'Test')))['word/document.xml'];
  assert.match(whole, /<w:smallCaps\/>/);
  assert.match(whole, /<w:u w:val="double"\/>/);
  assert.match(whole, /<w:spacing w:val="40"\/>/);
  assert.match(whole, /w:fill="CFE2F3"/);
  assert.match(whole, /w:fill="FFF2CC"/);
});

test('a document that was not read from a Word file is written whole', async () => {
  const json = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] };
  const doc = await open(wordReport);
  let wrote = 0;
  await PATCH.saveDocx(null, json, doc.meta, 'Test', (j, m, t) => (wrote++, EXPORT.jsonToDocx(j, m, t)));
  assert.equal(wrote, 1);
});

test('a file Kea wrote itself is saved into the same way', async () => {
  const first = await open(googleDoc);
  const own = await open(() => EXPORT.jsonToDocx(first.json, first.meta, 'Test'));
  assert.equal(await PATCH.saveDocx(own.base, copy(own.json), copy(own.meta), 'Test', () => assert.fail('nothing to write')), own.bytes);
  const json = copy(own.json);
  const t = textNodes(para(json, 'Open '))[0];
  t.text = 'Opening ';
  json.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'One more line.' }] });
  const out = await save(own, json);
  assert.deepEqual(changed(own.before, out.parts), ['word/document.xml']);
  assert.deepEqual(await readBack(out.bytes), texts(json));
  const was = bodyOf(own.before['word/document.xml']);
  assert.equal(bodyOf(out.doc).filter((b) => was.includes(b)).length, was.length - 1);
});

test('pasted blocks from another document are new blocks, not that document’s paragraphs', async () => {
  const doc = await open(wordReport);
  const other = await open(googleDoc);
  const json = copy(doc.json);
  json.content.splice(2, 0, copy(para(other.json, 'Open ')));
  const out = await save(doc, json);
  assert.deepEqual(await readBack(out.bytes), texts(json));
  const was = bodyOf(doc.before['word/document.xml']);
  assert.equal(bodyOf(out.doc).filter((b) => was.includes(b)).length, was.length);
  // Its link came along as a relationship of this file.
  const rid = /<w:hyperlink [^>]*r:id="([^"]+)"/.exec(blockWith(out.doc, 'six days'))?.[1];
  assert.match(out.parts['word/_rels/document.xml.rels'], new RegExp(`Id="${rid}"[^>]*Target="https://example.org/board"`));
});

// ---------- 2. reading ----------
test('the page shows the styles’ own look', async () => {
  const { html, ownColours } = await open(wordReport);
  assert.equal(ownColours, true);
  // The Title style: its size, colour and capitals, not Kea's Heading 1.
  assert.match(html, /<h1 [^>]*data-look="h1\|[^"]*font-size: 26pt[^"]*color: #134f5c[^"]*text-transform: uppercase[^"]*"[^>]*>Quarterly pool report/);
  // A custom paragraph style: fill and border.
  assert.match(html, /data-look="p\|[^"]*background-color: #e8f0fe[^"]*border-left: 3pt solid #1f3864[^"]*"/);
  // Text: small caps, double underline, letter spacing, highlight.
  assert.match(html, /<span data-caps="small" style="font-variant: small-caps">Small caps<\/span>/);
  assert.match(html, /data-uline="double" style="[^"]*text-decoration: underline double/);
  assert.match(html, /data-spacing="2" style="[^"]*letter-spacing: 2pt/);
  assert.match(html, /<mark data-color="#ffff00"/i);
  // Numbering: the list's own format and start.
  assert.match(html, /<ol type="I" start="4">/);
  assert.match(html, /<ol type="a">/);
  // Table cells: fill, alignment and the borders the file sets.
  assert.match(html, /<th [^>]*data-look="p\|background-color: #cfe2f3;[^"]*border-top: 1\.5pt solid #1155cc/);
  assert.match(html, /<td [^>]*data-look="p\|background-color: #fff2cc; vertical-align: middle/);
  // A tab stays a tab.
  assert.match(html, /Lessons<span style="white-space: pre">\t<\/span>412/);
});

test('a Google Docs file shows its title, subtitle, cell fills and borders', async () => {
  const { html } = await open(googleDoc);
  assert.match(html, /<h1 [^>]*data-look="h1\|[^"]*font-size: 26pt[^"]*"[^>]*>Summer swim season/);
  assert.match(html, /<h2 [^>]*data-look="h2\|[^"]*font-size: 15pt; color: #666666[^"]*"[^>]*>Plan for the board/);
  assert.match(html, /<td [^>]*data-look="p\|background-color: #d9ead3; border-top: 1pt solid #38761d/);
  assert.match(html, /font-family: 'Roboto Mono'/);
  assert.match(html, /data-caps="small"/);
});

test('a look shows only on the kind of block it was read for, and only as plain CSS', () => {
  assert.equal(FORMAT.cleanLook('h1|font-size: 26pt; color: #134f5c'), 'h1|font-size: 26pt; color: #134f5c');
  assert.equal(FORMAT.cleanLook('font-size: 26pt'), null);
  assert.equal(FORMAT.cleanLook('p|background-color: url(https://example.org/x.png); position: fixed; color: #111111'), 'p|color: #111111');
  assert.equal(FORMAT.cleanLook('p|font-family: var(--x)'), null);
  assert.equal(FORMAT.runLook({ caps: 'small', uline: 'double', spacing: 2 }), 'font-variant: small-caps; text-decoration: underline double; letter-spacing: 2pt');
  assert.equal(FORMAT.runLook({ caps: 'weird', uline: 'blink', spacing: 900 }), '');
});
