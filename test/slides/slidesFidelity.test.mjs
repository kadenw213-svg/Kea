// PowerPoint files keep what they hold (the owner's report of 2026-12-22 about Word and Google files, checked for
// slides too). Reproduced with a deck written the way PowerPoint writes one (fixtures.mjs): opening and saving it,
// edited or not, replaced every part with PptxGenJS's own and dropped the hidden slide, the table, the animation, the
// link, the theme and master, picture outlines and the text's spacing, small caps and strikethrough. Fixed in
// pptxPatch.ts, tested here: nothing edited is the same file; retyped text, moved or removed shapes, removed or
// reordered slides and speaker notes go into the file itself; anything else is still written whole, and says so
// (planPptx is null, so the "Save over …?" question of officeLosses.ts stays for those).
//   node --test test/slides/slidesFidelity.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { powerpointDeck } from './fixtures.mjs';
import { partsOf } from '../doc/fixtures.mjs';
import { loadDoc, copy } from '../doc/harness.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const xmldom = require('@xmldom/xmldom');
let IMPORT, PATCH;
before(async () => {
  await loadDoc(); // (the DOMParser the reader uses)
  const load = async (file) => {
    const out = path.join(os.tmpdir(), `kea-slides-fidelity-${process.pid}-${path.basename(file, '.ts')}.cjs`);
    await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/editors/slides', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
    const m = require(out);
    fs.rmSync(out, { force: true });
    return m;
  };
  IMPORT = await load('pptxImport.ts');
  PATCH = await load('pptxPatch.ts');
});

// ---------- helpers ----------
async function open() {
  const bytes = await powerpointDeck();
  const { deck, source } = await IMPORT.readPptxSource(bytes);
  const base = await PATCH.pptxBase(source, deck);
  assert.ok(base, 'the file can be saved into');
  return { bytes, deck, base, before: await partsOf(bytes) };
}
/** A copy of the deck to edit, as the editor makes one: changed slides are new objects, the others the same. */
const edit = (deck, slideAt, fn) => ({ ...deck, slides: deck.slides.map((s, i) => (i === slideAt ? fn(copy(s)) : s)) });
const el = (slide, text) => slide.els.find((e) => (e.html || '').includes(text));
/** Saves; fails when the deck was written whole and that wasn't expected. */
async function save(doc, deck, { whole = false } = {}) {
  let wrote = false;
  const marker = new Uint8Array([1, 2, 3]);
  const out = await PATCH.savePptx(doc.base, deck, async () => ((wrote = true), marker));
  assert.equal(wrote, whole, whole ? 'expected the deck to be written whole' : 'the deck was written whole, not patched');
  assert.equal(PATCH.pptxKeeps(doc.base, deck), !whole);
  if (whole) return null;
  const parts = await partsOf(out);
  for (const [name, text] of Object.entries(parts)) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    const errors = [];
    new xmldom.DOMParser({ onError: (level, msg) => errors.push(`${level}: ${msg}`) }).parseFromString(text, 'text/xml');
    assert.deepEqual(errors, [], `${name} is not well-formed XML`);
  }
  return { bytes: out, parts, back: (await IMPORT.readPptxSource(out)).deck };
}
const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
/** A slide's shapes as their XML, in order. */
const shapes = (xml) => xml.match(/<p:(sp|pic|graphicFrame|cxnSp)>[\s\S]*?<\/p:\1>/g) || [];
const plain = (html) => (html || '').replace(/<[^>]+>/g, '');

// ---------- tests ----------
test('nothing edited: the saved file is the file that was opened, byte for byte', async () => {
  const doc = await open();
  assert.equal(await PATCH.savePptx(doc.base, doc.deck, () => assert.fail('nothing to write')), doc.bytes);
  // Also when the editor hands back an equal copy of the deck.
  assert.equal(await PATCH.savePptx(doc.base, copy(doc.deck), () => assert.fail('nothing to write')), doc.bytes);
});

test('the fixture holds what a whole rewrite drops', async () => {
  const { before } = await open();
  assert.match(before['ppt/slides/slide1.xml'], /<p:timing>/);
  assert.match(before['ppt/slides/slide1.xml'], /<a:tbl>/);
  assert.match(before['ppt/slides/slide2.xml'], /show="0"/);
  assert.match(before['ppt/slides/slide3.xml'], /<a:hlinkClick /);
  assert.ok(before['customXml/item1.xml']);
});

test('retyping text changes that text box and nothing else in the file', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 0, (s) => {
    const body = el(s, 'six days');
    body.html = body.html.replace('Open ', 'Open all ').replace('Every chair staffed', 'Every chair and gate staffed');
    return s;
  });
  const out = await save(doc, deck);
  assert.deepEqual(changed(doc.before, out.parts), ['ppt/slides/slide1.xml']);
  const was = shapes(doc.before['ppt/slides/slide1.xml']);
  const now = shapes(out.parts['ppt/slides/slide1.xml']);
  assert.equal(now.length, was.length);
  assert.deepEqual(now.map((s, i) => s === was[i]), [true, false, true, true, true]);
  // The slide's animation and transition are where they were.
  assert.equal(out.parts['ppt/slides/slide1.xml'].slice(out.parts['ppt/slides/slide1.xml'].indexOf('</p:cSld>')), doc.before['ppt/slides/slide1.xml'].slice(doc.before['ppt/slides/slide1.xml'].indexOf('</p:cSld>')));
  // In the text box: the paragraphs' properties and the untouched runs are the file's own; typed text is in the run
  // it was typed into.
  const runs = (xml) => xml.match(/<a:r>[\s\S]*?<\/a:r>/g);
  const pPrs = (xml) => xml.match(/<a:pPr\b[^>]*?(\/>|>[\s\S]*?<\/a:pPr>)/g);
  assert.deepEqual(pPrs(now[1]), pPrs(was[1]));
  assert.deepEqual(runs(now[1]).slice(1, 3), runs(was[1]).slice(1, 3));
  assert.equal(runs(now[1])[0], runs(was[1])[0].replace('Open ', 'Open all '));
  assert.equal(runs(now[1])[3], runs(was[1])[3].replace('Every chair staffed', 'Every chair and gate staffed'));
  assert.equal(plain(el(out.back.slides[0], 'six days').html), 'Open all six days a weekEvery chair and gate staffed');
});

test('bold, italic and underline go on top of the run formatting the file has', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 1, (s) => {
    const box = el(s, 'city board');
    box.html = box.html.replace('>Send the plan to the </span>', '>Send the </span><b><span style="font-size:18px;font-family:\'Arial\'">plan</span></b><span style="font-size:18px;font-family:\'Arial\'"> to the </span>').replace(/<u>(.*?)<\/u>/, '$1');
    return s;
  });
  const out = await save(doc, deck);
  assert.deepEqual(changed(doc.before, out.parts), ['ppt/slides/slide3.xml']);
  const xml = out.parts['ppt/slides/slide3.xml'];
  assert.match(xml, /<a:rPr [^>]*\bb="1"[^>]*>(?:(?!<\/a:r>)[\s\S])*<a:t>plan<\/a:t>/);
  // The underlined link: underline off, the link itself kept.
  assert.match(xml, /<a:rPr [^>]*\bu="none"[^>]*>(?:(?!<\/a:r>)[\s\S])*<a:hlinkClick (?:(?!<\/a:r>)[\s\S])*<a:t>city board<\/a:t>/);
  // The second paragraph (right-aligned, 150% line spacing, small caps, struck through) is the file's own.
  const para = (t) => /<a:p>(?:(?!<\/a:p>)[\s\S])*Due Friday[\s\S]*?<\/a:p>/.exec(t)[0];
  assert.equal(para(xml), para(doc.before['ppt/slides/slide3.xml']));
});

test('text set plainly, as the AI’s slide tools set it, takes the formatting the file has', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 0, (s) => {
    el(s, 'Pool season').html = '<p><b>Pool season 2028</b></p>';
    el(s, 'six days').html = '<ul><li>Open six days a week</li><li>Every chair staffed</li><li>Gates checked daily</li></ul>';
    return s;
  });
  const out = await save(doc, deck);
  assert.deepEqual(changed(doc.before, out.parts), ['ppt/slides/slide1.xml']);
  const now = shapes(out.parts['ppt/slides/slide1.xml']);
  const was = shapes(doc.before['ppt/slides/slide1.xml']);
  assert.equal(now[0], was[0].replace('Pool season 2027', 'Pool season 2028'));
  const paras = (xml) => xml.match(/<a:p>[\s\S]*?<\/a:p>/g);
  assert.equal(paras(now[1]).length, 3);
  // The second level stays the second level (its letter spacing and shadow too; italic is off, as the new text has
  // it); the new line is like the one before it.
  assert.equal(paras(now[1])[1], paras(was[1])[1].replace('i="1"', 'i="0"'));
  assert.match(paras(now[1])[2], /<a:pPr lvl="1"[\s\S]*<a:t>Gates checked daily<\/a:t>/);
  // "six days" was bold in the file and isn't in the new text.
  assert.match(paras(now[1])[0], /<a:rPr [^>]*b="0"[^>]*\/?>(?:(?!<\/a:r>)[\s\S])*<a:t>six days<\/a:t>/);
});

test('Enter makes a paragraph like the one before it; removing a paragraph removes only that one', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 0, (s) => {
    const body = el(s, 'six days');
    body.html = body.html.replace('</li><li style="text-align:left;margin-left:24px">', '</li><li style="text-align:left;margin-left:0px"><span style="font-size:28px;font-family:\'Arial\'">Order rescue tubes</span></li><li style="text-align:left;margin-left:24px">');
    return s;
  });
  const out = await save(doc, deck);
  const now = shapes(out.parts['ppt/slides/slide1.xml'])[1];
  const was = shapes(doc.before['ppt/slides/slide1.xml'])[1];
  const paras = (xml) => xml.match(/<a:p>[\s\S]*?<\/a:p>/g);
  assert.equal(paras(now).length, 3);
  assert.equal(paras(now)[0], paras(was)[0]);
  assert.equal(paras(now)[2], paras(was)[1]);
  assert.match(paras(now)[1], /<a:t>Order rescue tubes<\/a:t>/);
  assert.equal(plain(el(out.back.slides[0], 'six days').html), 'Open six days a weekOrder rescue tubesEvery chair staffed');

  const less = edit(doc.deck, 0, (s) => {
    const body = el(s, 'six days');
    body.html = body.html.replace(/<li style="text-align:left;margin-left:24px">.*?<\/li>/, '');
    return s;
  });
  const out2 = await save(doc, less);
  assert.deepEqual(paras(shapes(out2.parts['ppt/slides/slide1.xml'])[1]), [paras(was)[0]]);
});

test('moving, resizing and turning a shape changes its place and nothing else about it', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 0, (s) => {
    const box = el(s, 'Opens May 30');
    Object.assign(box, { x: box.x + 100, w: 300, rot: 0 });
    const pic = s.els.find((e) => e.type === 'image');
    pic.y += 12;
    // The title takes its place from the layout: moved, it gets a place of its own.
    el(s, 'Pool season').x += 20;
    return s;
  });
  const out = await save(doc, deck);
  assert.deepEqual(changed(doc.before, out.parts), ['ppt/slides/slide1.xml']);
  const was = shapes(doc.before['ppt/slides/slide1.xml']);
  const now = shapes(out.parts['ppt/slides/slide1.xml']);
  const strip = (xml) => xml.replace(/<a:xfrm\b[\s\S]*?<\/a:xfrm>/, '');
  for (const i of [0, 2, 3]) assert.equal(strip(now[i]), strip(was[i]), `shape ${i}: only its place changed`);
  assert.match(now[2], /<a:xfrm><a:off x="2108200" y="4267200"\/><a:ext cx="3810000" cy="1219200"\/><\/a:xfrm>/);
  assert.match(now[2], /<a:gradFill/);
  assert.match(now[0], /<p:spPr><a:xfrm><a:off x="1092200" y="365125"\/>/);
  const back = out.back.slides[0];
  assert.equal(el(back, 'Opens May 30').x, 166);
  assert.equal(el(back, 'Opens May 30').rot, undefined);
  assert.equal(el(back, 'Pool season').x, 86);
});

test('a removed shape leaves the rest of the slide as it was', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 0, (s) => ({ ...s, els: s.els.filter((e) => e.type !== 'image') }));
  const out = await save(doc, deck);
  const was = shapes(doc.before['ppt/slides/slide1.xml']);
  assert.deepEqual(shapes(out.parts['ppt/slides/slide1.xml']), was.filter((s) => !s.startsWith('<p:pic>')));
  assert.match(out.parts['ppt/slides/slide1.xml'], /<a:tbl>/);
});

test('slides can be removed and put in another order; the hidden slide stays', async () => {
  const doc = await open();
  const swapped = { ...doc.deck, slides: [doc.deck.slides[1], doc.deck.slides[0]] };
  const out = await save(doc, swapped);
  assert.deepEqual(changed(doc.before, out.parts), ['ppt/presentation.xml']);
  const ids = (xml) => [.../<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/.exec(xml)[1].matchAll(/r:id="([^"]+)"/g)].map((m) => m[1]);
  const [a, hidden, b] = ids(doc.before['ppt/presentation.xml']);
  assert.deepEqual(ids(out.parts['ppt/presentation.xml']), [b, a, hidden]);
  assert.deepEqual(out.back.slides.map((s) => plain(s.els[0].html)), ['Next steps', 'Pool season 2027']);

  const less = { ...doc.deck, slides: [doc.deck.slides[0]] };
  const out2 = await save(doc, less);
  assert.deepEqual(ids(out2.parts['ppt/presentation.xml']), [a, hidden]);
  assert.ok(!out2.parts['ppt/slides/slide3.xml'] && !out2.parts['ppt/slides/_rels/slide3.xml.rels'] && !out2.parts['ppt/notesSlides/notesSlide1.xml']);
  assert.ok(!out2.parts['[Content_Types].xml'].includes('slide3.xml') && !out2.parts['ppt/_rels/presentation.xml.rels'].includes('slide3.xml'));
  for (const part of ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/theme/theme1.xml', 'ppt/slideMasters/slideMaster1.xml', 'customXml/item1.xml']) assert.equal(out2.parts[part], doc.before[part], part);
  assert.equal(out2.back.slides.length, 1);
});

test('speaker notes are rewritten in the notes page the file has', async () => {
  const doc = await open();
  const deck = edit(doc.deck, 1, (s) => ({ ...s, notes: 'Ask for the vote in May.\nBring the budget.' }));
  const out = await save(doc, deck);
  assert.deepEqual(changed(doc.before, out.parts), ['ppt/notesSlides/notesSlide1.xml']);
  assert.equal(out.back.slides[1].notes, 'Ask for the vote in May.\nBring the budget.');
  // A slide with no notes page can't take notes this way.
  await save(doc, edit(doc.deck, 0, (s) => ({ ...s, notes: 'New notes' })), { whole: true });
});

test('what can’t be put into the file is written whole, and says so first', async () => {
  const doc = await open();
  const cases = {
    'a new shape': edit(doc.deck, 0, (s) => ({ ...s, els: [...s.els, { id: 'new', type: 'text', x: 10, y: 10, w: 100, h: 40, html: '<p>New</p>' }] })),
    'a copy of a shape': edit(doc.deck, 0, (s) => ({ ...s, els: [...s.els, { ...s.els[2], id: 'copy', x: 400 }] })),
    'a new slide': { ...doc.deck, slides: [...doc.deck.slides, { id: 'n', bg: '#ffffff', els: [], notes: '' }] },
    'a copy of a slide': { ...doc.deck, slides: [...doc.deck.slides, { ...doc.deck.slides[0], id: 'dup' }] },
    'a new fill': edit(doc.deck, 0, (s) => ((el(s, 'Opens May 30').fill = '#ff0000'), s)),
    'a new text colour': edit(doc.deck, 0, (s) => ((el(s, 'Pool season').html = el(s, 'Pool season').html.replace('font-size:44px', 'font-size:44px;color:#ff0000')), s)),
    'a new background': edit(doc.deck, 0, (s) => ({ ...s, bg: '#000000' })),
    'a new transition': edit(doc.deck, 1, (s) => ({ ...s, transition: { type: 'push', duration: 1 } })),
    'shapes in a new order': edit(doc.deck, 0, (s) => ({ ...s, els: [...s.els].reverse() })),
    'text in the table': edit(doc.deck, 0, (s) => ((el(s, 'Guards').html = '<p>Changed</p>'), s))
  };
  for (const [name, deck] of Object.entries(cases)) {
    assert.equal(PATCH.planPptx(doc.base, deck), null, name);
    await save(doc, deck, { whole: true });
  }
});

test('a text box’s HTML is read as letters with their formatting, however it is spelled', () => {
  const a = PATCH.parseHtml('<p style="text-align:left"><b><span style="font-size:18px;color:#FF0000">Hi</span></b> there</p><ul><li>One<br>two</li></ul>');
  assert.equal(a.text, 'Hi there\nOne\vtwo');
  assert.deepEqual(a.blocks, ['p||', 'ul>li||']);
  assert.deepEqual([a.marks[0].b, a.marks[0].rest, a.marks[3].b, a.marks[3].rest], [true, 'color:#ff0000;font-size:18px', false, '']);
  const b = PATCH.parseHtml('<p style="text-align: left;"><span style="color: rgb(255, 0, 0); font-size: 18px; font-weight: 700;">Hi</span> there</p>');
  assert.deepEqual([b.marks[0].b, b.marks[0].rest], [true, 'color:#ff0000;font-size:18px']);
  assert.equal(PATCH.parseHtml('<p><span style="font-size:18px"><br></span></p><p>A &amp; B</p>').text, '\nA & B');
});
