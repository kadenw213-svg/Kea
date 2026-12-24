// How ready you are for a test, Weak spots, the "study for this test" pre-ticks and the practice test (ux review
// 2026-12-13, items 9-12): packs/school/ui/studyReady.ts.
//   node --test packs/school/test/study/studyReady.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let R;

before(async () => {
  const entry = path.join(os.tmpdir(), `kea-ready-${process.pid}.ts`);
  fs.writeFileSync(entry, `export * from ${JSON.stringify(path.join(root, 'packs/school/ui/studyReady.ts'))};\n`);
  const out = entry.replace(/\.ts$/, '.cjs');
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', nodePaths: [path.join(root, 'node_modules')] });
  R = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

const q = (k, chapter, section, mark) => ({ k, chapter, section, mark });

test('ready is the share of the test’s questions mastered, with the weakest topics named', () => {
  const pool = [
    q('a', 'Chapter 3', '3.1 Cells', 'm'),
    q('b', 'Chapter 3', '3.1 Cells', 'm'),
    q('c', 'Chapter 4', '4.2 Osmosis', 'x'),
    q('d', 'Chapter 4', '4.2 Osmosis', 'a'),
    q('e', 'Chapter 4', '4.1 Diffusion', 'm'),
    q('f', 'Chapter 4', '4.1 Diffusion', 'x'),
    q('g', 'Chapter 5', '5.1 Glycolysis', 'n'),
    q('h', 'Chapter 5', '5.1 Glycolysis', 'n'),
    q('z', 'Chapter 9', '9.1 Elsewhere', 'm')
  ];
  const r = R.readiness(pool, ['Chapter 3', 'Chapter 4', 'Chapter 5']);
  assert.equal(r.total, 8, 'only the test’s chapters count');
  assert.equal(r.mastered, 3);
  assert.equal(r.pct, 37, '3 of 8, rounded down: 100% only when every question is mastered');
  assert.deepEqual(r.weakest, ['4.2 Osmosis', '4.1 Diffusion'], 'never-tried topics aren’t called weak');
  assert.equal(R.readiness(pool.map((p) => ({ ...p, mark: 'm' })), ['Chapter 3']).pct, 100);
  assert.equal(R.readiness([], ['Chapter 3']).pct, 0);
  // (Spelled differently in the test's readings: still the same chapter.)
  assert.equal(R.readiness(pool, ['Ch 3']).total, 2);
});

test('weak spots count only missed and assisted questions, and go down as they’re mastered', () => {
  const pool = [q('a', 'Chapter 1', 'S1', 'x'), q('b', 'Chapter 1', 'S1', 'n'), q('c', 'Chapter 1', 'S1', 'n'), q('d', 'Chapter 1', 'S1', 'a'), q('e', 'Chapter 2', 'S2', 'm'), q('f', 'Chapter 2', 'S2', 'n')];
  const w = R.weakSpots(pool);
  assert.deepEqual(w.keys.sort(), ['a', 'd'], 'never-tried questions in a weak topic aren’t weak spots');
  assert.equal(w.missed, 1);
  assert.equal(w.assisted, 1);
  assert.deepEqual(w.names, ['S1']);
  assert.equal(R.weakWords(w), '1 not right yet, 1 right only after help');
  // Practising: trying new questions never adds to it; mastering a miss takes it away.
  const after = pool.map((p) => (p.k === 'b' ? { ...p, mark: 'm' } : p.k === 'a' ? { ...p, mark: 'm' } : p));
  assert.deepEqual(R.weakSpots(after).keys, ['d']);
  assert.equal(R.weakWords(R.weakSpots([])), 'None right now');
});

test('the test’s chapters are pre-ticked, however the chapter is spelled', () => {
  const pool = [q('a', 'Chapter 1', 'S1'), q('b', 'Chapter 1', null), q('c', 'Chapter 2', 'S2'), q('d', null, 'Loose'), q('e', 'Chapter 10', 'S10')];
  const keys = R.preTickKeys(pool, ['Chapter 1', 'Chapter 10'], ['Chapter 1', 'Chapter 2', 'Chapter 10']);
  const SEP = R.SEP;
  assert.deepEqual([...keys].sort(), [`Chapter 1${SEP}Loose`, `Chapter 1${SEP}Other`, `Chapter 1${SEP}S1`, `Chapter 10${SEP}S10`].sort(), 'its chapters (and a question with no chapter goes with the page’s first)');
  assert.equal(R.preTickKeys(pool, ['Ch 2'], ['Chapter 1', 'Chapter 2']).size, 1, '"Ch 2" ticks Chapter 2');
  assert.ok(!R.sameChapter('Chapter 1', 'Chapter 10'));
  assert.ok(R.sameChapter('chapter 7', 'Ch. 7'));
});

test('upcoming tests: from today on, soonest first, with their own chapters', () => {
  const it = (id, type, date, readings, more = {}) => ({ id, type, title: id, date, done: null, withdrawn: false, readings, covered: [], ...more });
  const r = (chapter, more = {}) => ({ chapter, title: null, ...more });
  const list = R.upcomingTests(
    [
      it('final', 'final_exam', '2026-12-20', [r('Chapter 1'), r('Chapter 2')]),
      it('mid', 'exam', '2026-12-15', [r('Chapter 3'), r('Chapter 4')]),
      it('past', 'exam', '2026-12-01', [r('Chapter 1')]),
      it('hw', 'assignment', '2026-12-16', [r('Chapter 1')]),
      it('guess', 'quiz', '2026-12-16', [r('Chapter 5', { inferred: true })]),
      it('site', 'quiz', '2026-12-17', [r('Chapter 5', { inferred: true })], { covered: ['Chapter 6'] }),
      it('done', 'quiz', '2026-12-17', [r('Chapter 1')], { done: '2026-12-10' })
    ],
    '2026-12-13'
  );
  assert.deepEqual(list.map((t) => t.id), ['mid', 'site', 'final']);
  assert.deepEqual(list[1].chapters, ['Chapter 6'], 'a week’s guessed chapter isn’t the test’s; what the site says it covers is');
  assert.equal(R.chapterRange(['Chapter 3', 'Chapter 4', 'Chapter 5']), 'Ch 3–5');
  assert.equal(R.chapterRange(['Chapter 1', 'Chapter 3']), 'Ch 1, 3');
  assert.equal(R.chapterRange(['Chapter 9']), 'Ch 9');
  assert.equal(R.whenWords('2026-12-22', new Date(2026, 11, 13, 20)), 'in 9 days');
  assert.equal(R.whenWords('2026-12-14', new Date(2026, 11, 13, 1)), 'tomorrow');
});

test('one topic ticked: the stream says the topic, not the chapter', () => {
  const SEP = R.SEP;
  const all = { 'Chapter 7': [`Chapter 7${SEP}7.1 Energy`, `Chapter 7${SEP}7.2 Rates`] };
  const of = (ch) => all[ch] || [];
  assert.equal(R.tickedTitle('CHE1011', [`Chapter 7${SEP}7.2 Rates`], of), 'CHE1011 · 7.2 Rates');
  assert.equal(R.tickedTitle('CHE1011', all['Chapter 7'], of), '', 'the whole chapter: the usual chapter header');
});

test('a practice test: spread over the topics, only its chapters, no written answers', () => {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const qs = [];
  for (const [ch, sec, n] of [['Chapter 3', '3.1', 10], ['Chapter 3', '3.2', 2], ['Chapter 4', '4.1', 10], ['Chapter 9', '9.1', 10]]) for (let i = 0; i < n; i++) qs.push({ k: `${sec}-${i}`, chapter: ch, section: sec, type: i === 0 ? 'short' : 'mc' });
  const t = R.drawTest(qs, { count: 6, chapters: ['Chapter 3', 'Chapter 4'], random });
  assert.equal(t.length, 6);
  assert.ok(t.every((x) => x.chapter !== 'Chapter 9' && x.type !== 'short'));
  const by = (s) => t.filter((x) => x.section === s).length;
  assert.ok(by('3.1') >= 2 && by('3.2') >= 1 && by('4.1') >= 2, 'every topic gets a share');
  assert.equal(new Set(t.map((x) => x.k)).size, 6, 'no question twice');
  assert.equal(R.drawTest(qs, { count: 100, chapters: ['Chapter 3'], random }).length, 10, 'fewer when there aren’t that many');
});

test('a practice test’s score: overall and by topic, a blank answer counts as wrong; scores kept per test', () => {
  const s = R.scoreTest([
    { chapter: 'Chapter 4', section: '4.2 Osmosis', right: false },
    { chapter: 'Chapter 4', section: '4.2 Osmosis', right: null },
    { chapter: 'Chapter 4', section: '4.2 Osmosis', right: true },
    { chapter: 'Chapter 3', section: '3.1 Cells', right: true },
    { chapter: 'Chapter 3', section: '3.1 Cells', right: true }
  ]);
  assert.equal(s.right, 3);
  assert.equal(s.total, 5);
  assert.equal(s.pct, 60);
  assert.deepEqual(s.topics.map((t) => [t.name, t.right, t.total]), [['4.2 Osmosis', 1, 3], ['3.1 Cells', 2, 2]], 'weakest topic first');

  const key = R.testKeyOf({ itemId: 'mid2', chapters: [] });
  let h = R.addHistory(null, 'bio', key, { at: '2026-12-10T10:00:00Z', right: 11, total: 20, title: 'Midterm 2' });
  h = R.addHistory(h, 'bio', key, { at: '2026-12-12T10:00:00Z', right: 15, total: 20, title: 'Midterm 2' });
  h = R.addHistory(h, 'his', key, { at: '2026-12-12T10:00:00Z', right: 1, total: 2, title: 'Other class' });
  assert.deepEqual(R.historyOf(h, 'bio', key).map(R.pctOf), [75, 55], 'newest first');
  for (let i = 0; i < 30; i++) h = R.addHistory(h, 'bio', key, { at: String(i), right: 1, total: 1, title: '' }, 20);
  assert.equal(R.historyOf(h, 'bio', key).length, 20, 'only the last 20 kept');
  assert.equal(R.testKeyOf({ chapters: ['Chapter 4', 'Ch 3'] }), R.testKeyOf({ chapters: ['Chapter 3', 'Chapter 4'] }), 'the same chapters, the same history');
  const id = R.practiceId({ courseId: 'bio', code: 'BIO 111', title: 'Midterm 2', itemId: 'mid2', chapters: ['Chapter 3'] });
  assert.deepEqual(R.parsePractice(id).chapters, ['Chapter 3']);
});

test('a past practice test keeps enough to reopen its results: topics, and what was missed on the newest few (round 2)', () => {
  const run = [
    { q: { k: 'a' }, order: [2, 0, 1, 3] },
    { q: { k: 'b' }, order: [] },
    { q: { k: 'c' }, order: [1, 0] },
    { q: { k: 'd' }, order: [0, 1, 2] }
  ];
  const missed = R.missedOf(run, [0, 'mitochondria', null, 2], [false, true, null, true]);
  assert.deepEqual(missed, [
    { k: 'a', o: [2, 0, 1, 3], a: 0, r: false },
    { k: 'c', o: [1, 0], r: null }
  ], 'wrong ones with your answer and the order shown; blanks without an answer; right ones not kept');
  const topics = Array.from({ length: 20 }, (_, i) => ({ name: `T${i}`, key: `t${i}`, chapter: 'Chapter 3', right: 0, total: 1 }));
  let h = null;
  for (let i = 0; i < 8; i++) h = R.addHistory(h, 'bio', i % 2 ? 'item:mid2' : 'ch:ch3', { at: `2026-12-0${i + 1}T10:00:00Z`, right: 1, total: 4, title: 'x', topics, missed });
  h = R.addHistory(h, 'his', 'ch:ch1', { at: '2026-11-01T10:00:00Z', right: 0, total: 1, title: 'y', missed });
  const all = Object.values(h.bio).flat();
  assert.equal(all.length, 8);
  assert.deepEqual(all.filter((e) => e.missed).map((e) => e.at).sort(), ['2026-12-04T10:00:00Z', '2026-12-05T10:00:00Z', '2026-12-06T10:00:00Z', '2026-12-07T10:00:00Z', '2026-12-08T10:00:00Z'], `only the class’s newest ${R.REVIEW_KEEP} keep what was missed`);
  assert.ok(all.every((e) => e.topics.length === R.TOPICS_KEEP), 'topics kept on every test, capped');
  assert.ok(h.his['ch:ch1'][0].missed, 'another class keeps its own');
  const old = R.findTest(h, 'bio', 'ch:ch3', '2026-12-01T10:00:00Z');
  assert.ok(old && !old.missed && R.canReview(old), 'an older test still reopens its score by topic');
  assert.ok(R.findTest(h, 'bio', 'item:mid2', '2026-12-08T10:00:00Z').missed.length === 2);
  assert.equal(R.findTest(h, 'bio', 'ch:ch3', 'nope'), null);
  assert.equal(R.canReview({ at: '', right: 1, total: 2, title: '' }), false, 'tests taken before this kept nothing to reopen');
  const id = R.practiceId({ courseId: 'bio', code: 'BIO 111', title: 'Midterm 2', chapters: ['Chapter 3'], review: { key: 'item:mid2', at: '2026-12-08T10:00:00Z' } });
  assert.deepEqual(R.parsePractice(id).review, { key: 'item:mid2', at: '2026-12-08T10:00:00Z' });
  assert.ok(JSON.stringify(h).length < 12000, 'the setting stays small');
});
