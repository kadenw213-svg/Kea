// Context cards and the scout (src/lib/contextCardsCore.ts, electron/core/vault/contextCards.cjs; plan §9 phase 1): map cards
// from a document's parts and a folder's files, the directory and its cap, card size caps, when the scout runs, its
// tools, its loop with a stubbed model (no real calls), and the context pack built from what it picked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let C;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-cards-'));
before(async () => {
  const out = path.join(tmp, 'core.cjs');
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/lib/contextCardsCore.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  C = require(out);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A long paper: headings with body paragraphs (as the editor's getDocument sections give them). */
function paper(n = 12, para = 2400) {
  const s = [];
  for (let i = 1; i <= n; i++) {
    s.push({ label: `Section ${i}: Topic ${i}`, text: `Section ${i}: Topic ${i}` });
    s.push({ label: `Paragraph ${i}`, text: `In section ${i} the study measured ${i * 7} samples of buffer ${i}. `.repeat(Math.ceil(para / 60)).slice(0, para) });
  }
  return s;
}

test('map cards: one per part, numbered as read_document, with an excerpt and how to read it whole', () => {
  const parts = C.docParts(paper(5, 900));
  const cards = C.partCards(parts);
  assert.equal(cards.length, parts.length);
  assert.equal(cards[0].id, 'p1');
  assert.match(cards[0].title, /^Part 1: Section 1: Topic 1$/);
  assert.match(cards[2].source, /read_document\(\{parts: \[3\]\}\)/);
  assert.deepEqual(cards[2].links, ['p2', 'p4']);
  assert.ok(cards[0].summary.length <= 160);
  for (const c of cards) assert.ok(C.cardText(c).length <= C.CARD_MAX, 'every card fits');
  // (Built again from the same text: the same hashes, so nothing needs rebuilding.)
  assert.deepEqual(C.partCards(parts).map((c) => c.sourceHash), cards.map((c) => c.sourceHash));
});

test('cards round-trip through Markdown, and a hand-edited card still reads', () => {
  const c = { id: 'k-thesis', kind: 'knowledge', title: 'The thesis', summary: 'Where it is', links: ['p1', 'p4'], source: 'parts 1 of the document', sourceParts: [1], sourceHash: 'abc', doc: 'C:\\x\\paper.docx', updated: '2026-12-03', body: 'Stated in part 1.\n\nRestated in part 4.' };
  const back = C.parseCard('k-thesis', C.cardText(c));
  assert.deepEqual({ ...back, kind: 'knowledge' }, c);
  const loose = C.parseCard('k-x', 'just some text someone typed');
  assert.equal(loose.body, 'just some text someone typed');
});

test('card size caps: capCard trims the body; save_card refuses an oversize card instead of cutting it', () => {
  const big = { id: 'p1', kind: 'part', title: 'T'.repeat(300), summary: 'S'.repeat(400), links: [], source: 'x', body: 'B'.repeat(5000) };
  const capped = C.capCard(big);
  assert.ok(C.cardText(capped).length <= C.CARD_MAX);
  assert.ok(capped.title.length <= 120 && capped.summary.length <= 240);
  const parts = C.docParts(paper(3, 500));
  assert.throws(() => C.knowledgeCard({ title: 'Long', body: 'x'.repeat(2000) }, parts, [], '2026-12-03'), /Split it into two cards/);
  assert.throws(() => C.knowledgeCard({ title: 'Login', body: 'The password is hunter2' }, parts, [], '2026-12-03'), /passwords/);
  assert.throws(() => C.knowledgeCard({ title: 'X', body: 'y', id: 'p3' }, parts, [], '2026-12-03'), /Map cards/);
  const k = C.knowledgeCard({ title: 'Plan of the paper', body: 'Intro, methods, results.', source_parts: [1, 2, 99] }, parts, [], '2026-12-03', 'paper.docx');
  assert.equal(k.id, 'k-plan-of-the-paper');
  assert.deepEqual(k.sourceParts, [1, 2]);
  const again = C.knowledgeCard({ title: 'Plan of the paper', body: 'Other.' }, parts, [k], '2026-12-03');
  assert.equal(again.id, 'k-plan-of-the-paper-2', 'a new card never replaces another by accident');
  const update = C.knowledgeCard({ id: 'k-plan-of-the-paper', title: 'Plan of the paper', body: 'Changed.' }, parts, [k], '2026-12-03');
  assert.equal(update.id, 'k-plan-of-the-paper');
});

test('a knowledge card is marked out of date when its parts change (only for the file it was written on)', () => {
  const parts = C.docParts(paper(3, 500));
  const k = C.knowledgeCard({ title: 'Methods', body: 'Uses buffer 2.', source_parts: [2] }, parts, [], '2026-12-03', 'a.docx');
  assert.equal(C.markStale([k], parts, 'a.docx')[0].stale, undefined);
  const edited = parts.map((p, i) => (i === 1 ? { ...p, text: `${p.text} Changed.` } : p));
  assert.equal(C.markStale([k], edited, 'a.docx')[0].stale, true);
  assert.equal(C.markStale([k], edited, 'b.docx')[0].stale, undefined);
  assert.match(C.dirLine({ ...k, stale: true }), /may be out of date/);
});

test('folder map: one card per file, text files show their first lines; unchanged files are not read again', async () => {
  const listed = [
    { rel: 'Syllabus.pdf', size: 200_000, mtime: 1 },
    { rel: 'Week 3/notes.md', size: 40, mtime: 1 },
    { rel: 'Week 3/notes.md.bak', size: 40, mtime: 1 }
  ];
  let reads = 0;
  const read = async (rel) => (reads++, rel.endsWith('.md') ? '# Lab 9 notes\nUse 0.1 M acetate.' : null);
  const first = await C.refreshFolder(listed, [], read);
  assert.equal(first.changed, true);
  assert.equal(reads, 1, 'only the text file is opened');
  const md = first.files.find((f) => f.rel === 'Week 3/notes.md');
  assert.equal(md.chars, '# Lab 9 notes\nUse 0.1 M acetate.'.length);
  const pdf = first.files.find((f) => f.rel === 'Syllabus.pdf');
  assert.equal(pdf.chars, C.estimateChars('Syllabus.pdf', 200_000));
  const again = await C.refreshFolder(listed, first.files, read);
  assert.equal(again.changed, false);
  assert.equal(reads, 1, 'nothing read the second time');
  // (Saved again with the same text: the new date is kept, the entry isn't rebuilt.)
  const touched = await C.refreshFolder(listed.map((f) => (f.rel === 'Week 3/notes.md' ? { ...f, mtime: 2 } : f)), first.files, read);
  assert.equal(touched.files.find((f) => f.rel === 'Week 3/notes.md').hash, md.hash);
  const cards = C.fileCards(first.files);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map((c) => c.id), ['f-syllabus-pdf', 'f-week-3-notes-md', 'f-week-3-notes-md-bak']);
  assert.match(cards[1].summary, /notes, 40 bytes: # Lab 9 notes/);
  assert.match(cards[0].source, /read_project_file\(\{file: "Syllabus.pdf"\}\)/);
});

test('the directory: one line per card, notes first, and a long one is summed up instead of cut silently', () => {
  const parts = C.docParts(paper(6, 900));
  const k = C.knowledgeCard({ title: 'Thesis', summary: 'Stated in part 1', body: 'x', links: ['p1'] }, parts, [], '2026-12-03');
  const dir = C.directory([...C.partCards(parts), k]);
  const lines = dir.split('\n');
  assert.equal(lines[0], '## Your notes on this material (knowledge cards)');
  assert.equal(lines[1], '[k-thesis] Thesis: Stated in part 1 (→ p1)');
  assert.equal(lines[2], '## The open document, by part');
  assert.match(lines[3], /^\[p1\] Part 1: Section 1: Topic 1: In section 1/);
  // (A long document first loses its excerpts, keeping every part listed, before anything is summed up.)
  const medium = C.directory(C.partCards(C.docParts(paper(40, 900))), 4000);
  assert.ok(medium.length <= 4000);
  assert.doesNotMatch(medium, /… and \d+ more/);
  assert.match(medium, /\[p40\] Part 40: Section 40: Topic 40/);
  const huge = C.partCards(C.docParts(paper(300, 900)));
  const capped = C.directory(huge, 3000);
  assert.ok(capped.length <= 3200);
  assert.match(capped, /… and \d+ more \(p\d+ to p\d+\): search or open_card to see them\./);
  assert.match(C.indexMd([k]), /^# Kea's notes for its AI on this material/);
});

test('the threshold: the scout runs only when the setting is on and the material is longer than the threshold', () => {
  assert.equal(C.shouldScout({ on: false, size: 1e6 }), false);
  assert.equal(C.shouldScout({ on: true, size: 20_000 }), false, 'at the default threshold: not over it');
  assert.equal(C.shouldScout({ on: true, size: 20_001 }), true);
  assert.equal(C.shouldScout({ on: true, size: 5_000, over: 4_000 }), true);
  assert.equal(C.shouldScout({ on: true, size: 5_000, over: 'nonsense' }), false, 'a bad setting falls back to the default');
  assert.equal(C.materialSize(12_000, [{ chars: 5_000 }, { chars: 4_000 }]), 21_000);
  assert.equal(C.materialSize(0, []), 0);
});

test('the scout’s tools: search finds parts and cards by keyword; read_part and read_card read them', () => {
  const parts = [
    { title: 'Introduction', text: 'This paper studies urban heat islands in Phoenix.' },
    { title: 'Methods', text: 'We placed 40 temperature loggers on rooftops and measured albedo.' },
    { title: 'Results', text: 'Cool roofs lowered rooftop temperatures by 4 degrees.' }
  ];
  const k = C.knowledgeCard({ title: 'Logger counts', body: 'The logger count (40) appears in Methods and in the abstract.' }, parts, [], '2026-12-03');
  const world = { cards: [k, ...C.partCards(parts)], parts };
  const s = C.scoutTool(world, 'search', { query: 'how many loggers' });
  assert.match(s.split('\n')[0], /^\[(p2|k-logger-counts)\]/);
  assert.match(s, /\[p2\] Part 2: Methods/);
  assert.match(s, /\[k-logger-counts\]/);
  assert.match(C.scoutTool(world, 'read_part', { parts: [3] }), /Cool roofs lowered/);
  assert.match(C.scoutTool(world, 'read_part', { parts: ['p1'] }), /Phoenix/);
  assert.match(C.scoutTool(world, 'read_card', { ids: ['k-logger-counts', 'nope'] }), /appears in Methods[\s\S]*\[nope\] No card/);
  assert.match(C.scoutTool(world, 'search', { query: 'zebra' }), /Nothing matched/);
});

test('the scout’s loop with a stubbed model: tools run, its JSON answer is read, usage is counted', async () => {
  const parts = C.docParts(paper(8, 3000));
  const world = { cards: C.partCards(parts), parts };
  const calls = [];
  const send = async (req) => {
    calls.push(req);
    if (calls.length === 1) return { content: [{ type: 'tool_use', id: 't1', name: 'search', input: { query: 'buffer 3' } }], usage: { input_tokens: 1000, output_tokens: 20 } };
    if (calls.length === 2) return { content: [{ type: 'tool_use', id: 't2', name: 'read_part', input: { parts: [3] } }], usage: { input_tokens: 1500, output_tokens: 20, cache_read_input_tokens: 900 } };
    return { content: [{ type: 'text', text: 'Here you go: {"pick":[{"ref":"p3","why":"the buffer 3 section","around":"buffer 3"}],"maybe":["p4"]}' }], usage: { input_tokens: 2000, output_tokens: 40 } };
  };
  const r = await C.runScout({ request: 'Fix the numbers in the buffer 3 section', world, directory: C.directory(world.cards), send });
  assert.deepEqual(r.answer, { pick: [{ ref: 'p3', why: 'the buffer 3 section', around: 'buffer 3' }], maybe: ['p4'] });
  assert.equal(r.calls, 3);
  assert.deepEqual(r.usage, { input: 4500, output: 80, cacheRead: 900, cacheWrite: 0 });
  assert.equal(calls[0].system, C.SCOUT_SYSTEM);
  assert.match(calls[0].messages[0].content[0].text, /^The person's request:\n«Fix the numbers in the buffer 3 section»\n\nThe directory:\n## The open document/);
  assert.equal(calls[1].messages[2].content[0].tool_use_id, 't1');
  assert.match(calls[2].messages[4].content[0].content, /^\[p3\] Part 3/);
  assert.match(C.SCOUT_SYSTEM, /Over-include on ties/);
});

test('the scout’s loop: a failed call or an answer that isn’t JSON gives no pack; it must answer after its last look', async () => {
  const world = { cards: [], parts: [] };
  const failed = await C.runScout({ request: 'x', world, directory: '', send: async () => ({ error: 'busy' }) });
  assert.equal(failed.answer, null);
  assert.equal(failed.error, 'busy');
  const chatty = await C.runScout({ request: 'x', world, directory: '', send: async () => ({ content: [{ type: 'text', text: 'I think part 2.' }] }) });
  assert.equal(chatty.answer, null);
  let n = 0;
  const seen = [];
  const looping = await C.runScout({
    request: 'x', world, directory: '', steps: 2,
    send: async (req) => (seen.push([...req.messages]), n++ < 2 ? { content: [{ type: 'tool_use', id: `t${n}`, name: 'search', input: { query: 'x' } }] } : { content: [{ type: 'text', text: '{"pick":[],"maybe":[]}' }] })
  });
  assert.equal(looping.calls, 3);
  assert.deepEqual(looping.answer, { pick: [], maybe: [] });
  assert.match(JSON.stringify(seen[2][seen[2].length - 1]), /last look/);
  let stop = false;
  const stopped = await C.runScout({ request: 'x', world, directory: '', stopped: () => stop, send: async () => ((stop = true), { content: [{ type: 'tool_use', id: 't', name: 'search', input: { query: 'x' } }] }) });
  assert.equal(stopped.error, 'stopped');
});

test('the context pack: Kea’s own text for each pick, in order, with why; within the budget; the rest named as maybe', async () => {
  const parts = C.docParts(paper(8, 4800));
  const world = { cards: C.partCards(parts), parts };
  const resolve = async (ref) => {
    const m = /^p(\d+)$/.exec(ref);
    const p = m && parts[Number(m[1]) - 1];
    return p ? { title: `Part ${m[1]}: ${p.title}`, text: p.text, more: `read_document({parts: [${m[1]}]})` } : null;
  };
  const answer = { pick: [{ ref: 'p3', why: 'the section asked about', around: 'buffer 3' }, { ref: 'p1', why: 'the definitions' }, { ref: 'p3', why: 'dup' }, { ref: 'zz', why: 'made up' }], maybe: ['p5', 'p1'] };
  const pack = await C.assemblePack(answer, resolve, 6000);
  assert.ok(pack.text.length <= 6000 + 400, `${pack.text.length} characters`);
  assert.deepEqual(pack.included, ['p3', 'p1']);
  assert.ok(pack.text.indexOf('### [p3]') < pack.text.indexOf('### [p1]'), 'in the scout’s order');
  assert.match(pack.text, /Why: the section asked about/);
  assert.match(pack.text, /buffer 3/);
  assert.match(pack.text, /\[Only part of it: read_document\(\{parts: \[3\]\}\) for all of it\.\]/);
  // (Kea 0.129: a "maybe" item comes with a short glimpse of its text, so a summary that must stay consistent is seen.)
  assert.match(pack.text, /Maybe relevant \(only a glimpse of each[^\n]*\n- \[p5\] Part 5: [^\n]*35 samples of buffer 5/);
  assert.doesNotMatch(pack.text, /- \[p1\]/, 'a pick is not repeated as a glimpse');
  // (The scout can say where to look in a "maybe" item.)
  const parsed = C.parseScoutAnswer('{"pick":[],"maybe":["p2",{"ref":"P4","around":"buffer 4"}]}');
  assert.deepEqual(parsed, { pick: [], maybe: ['p2', 'p4'], maybeAround: { p4: 'buffer 4' } });
  assert.match(pack.text, /Asked for but not found: zz/);
  assert.equal((pack.text.match(/### \[p3\]/g) || []).length, 1, 'a ref picked twice is included once');
  // (More picks than fit: each gets a share, and what's left over goes to "maybe" rather than vanishing.)
  const many = await C.assemblePack({ pick: parts.map((_, i) => ({ ref: `p${i + 1}`, why: 'all' })), maybe: [] }, resolve, 3000);
  assert.ok(many.included.length >= 2 && many.left.length >= 1);
  assert.deepEqual([...many.included, ...many.left].sort(), parts.map((_, i) => `p${i + 1}`).sort());
  // (Text short enough is given whole, with no "only part of it" note.)
  const short = await C.assemblePack({ pick: [{ ref: 'p1', why: 'x' }], maybe: [] }, async () => ({ title: 'Tiny', text: 'Short text.', more: 'x' }), 6000);
  assert.doesNotMatch(short.text, /Only part of it/);
});

test('what the main model is given: the pack, the directory, and how to open anything else', () => {
  const m = C.contextMessage({ pack: '### [p3] Part 3\nText', directory: '[p1] Part 1', scouted: true });
  assert.match(m, /^\[Kea gathered what looks relevant/);
  assert.match(m, /open_card\(ids\) or read_document\(\{parts: \[n\]\}\)/);
  assert.match(m, /<gathered>\n### \[p3\] Part 3\nText\n<\/gathered>/);
  assert.match(m, /\[Directory of the material in reach[^\n]*\n\[p1\] Part 1$/);
  assert.doesNotMatch(m, /Claude|Haiku|model/i, 'never names the model');
  const plain = C.contextMessage({ directory: '[p1] Part 1', scouted: false });
  assert.doesNotMatch(plain, /gathered/);
  assert.match(C.contextMessage({ directory: 'd', scouted: true, failed: true }), /couldn’t gather/);
});

test('the card files: knowledge cards in the folder’s .kea-context, map caches outside it; ids and sizes checked', () => {
  const { createStore } = require('../../electron/core/vault/contextCards.cjs');
  const data = path.join(tmp, 'appdata');
  const folder = path.join(tmp, 'Folder');
  fs.mkdirSync(folder, { recursive: true });
  const store = createStore(data);
  assert.throws(() => store.list({ dir: folder }), /isn’t a context folder/);
  fs.writeFileSync(path.join(folder, '.kea-project.json'), '{"name":"F"}');
  store.save({ dir: folder }, { id: 'k-plan', text: '# Plan\nSummary: x\n\nbody', index: 'index' });
  assert.ok(fs.existsSync(path.join(folder, '.kea-context', 'k-plan.md')));
  assert.equal(fs.readFileSync(path.join(folder, '.kea-context', 'index.md'), 'utf8'), 'index');
  assert.deepEqual(store.list({ dir: folder }), [{ id: 'k-plan', text: '# Plan\nSummary: x\n\nbody' }]);
  assert.throws(() => store.save({ dir: folder }, { id: '../evil', text: 'x' }), /lower-case/);
  assert.throws(() => store.save({ dir: folder }, { id: 'k-big', text: 'x'.repeat(5000) }), /at most/);
  store.saveMap({ dir: folder }, { v: 1, files: [] });
  assert.deepEqual(store.loadMap({ dir: folder }), { v: 1, files: [] });
  assert.ok(!fs.readdirSync(path.join(folder, '.kea-context')).includes('map.json'), 'the map cache is never in the folder');
  store.save({ file: 'C:\\Docs\\paper.docx' }, { id: 'k-a', text: '# A\n\nb' });
  assert.equal(store.list({ file: 'c:\\docs\\PAPER.docx' }).length, 1, 'a file is found by its key whatever the case');
  assert.throws(() => store.save({ file: 'tab:123' }, { id: 'k-a', text: 'x' }), /No place/);
  store.remove({ dir: folder }, { id: 'k-plan' });
  assert.deepEqual(store.list({ dir: folder }), []);
});

test('shared folders never send .kea-context files', () => {
  const src = fs.readFileSync(path.resolve(here, '../../electron/core/account/teamFoldersCore.cjs'), 'utf8');
  assert.match(src, /rel\.split\('\/'\)\.some\(\(s\) => s\.startsWith\('\.kea-'\)/);
});
