// The owner's 2026-12-08 changes to made-by-you classes and Study (Kea Suite memory/mastery-classes.md):
//   linear order (subchapters open in order, a chapter starts at its first unfinished one), building order inside a
//   subchapter (a concept never comes before what it builds on), cumulative reviews (the gate, the weighting, and a
//   fail that sends only the missed items back), the four-colour bar for made classes (concept × kind) and for real
//   classes (each saved question, from the answers Study already saves, older history included), and the Teach panel
//   after "I don't know" in a made class, which is never told the question or its answer.
// No AI is called. Run: node --test test/scholar/mastery-order.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createBatch, conceptSubject, skillsWords, skillsTip, SKILL_KINDS, answerWords, rightWords, offersLearnFirst } from '../../packs/school/lib/masteryQueue.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-mastery-order-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const mastery = require('../../packs/school/main/mastery.cjs');
const own = require('../../packs/school/main/ownClass.cjs');
const study = require('../../packs/school/main/study.cjs');
const { record, markOf, marksOf, progressOf, unlocked, testReady, reviewReady, openSubs, nextStep, pickTest, gradeTest, pickReview, gradeReview, reviewShares, reviewsOf, need, emptyState, unused } = mastery._test;
const { validateOutline, normalizeRequest } = own._test;

const seeded = (s = 1) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const teach = (t) => `${t} is taught here in plain words. It works like this, step by step, with one short example. The usual mistake is to confuse it with a neighbouring idea, so check the defining feature first.`;
const objectives = (n) => Array.from({ length: 6 }, (_, i) => (i === 0 && n > 1 ? `Recall Chapter ${n - 1} and build on it` : `Objective ${n}.${i + 1}`));
const concept = (term, types, needs) => ({ term, types, teach: teach(term), ...(needs ? { needs } : {}) });

// Six chapters (so two cumulative reviews by default: after 3 and after 6). Chapter 1 has three subchapters; its
// "Derivatives" subchapter lists concepts with explicit `needs`.
const chapter = (n, extra = {}) => ({
  title: `Topic ${n}`,
  summary: `Chapter ${n}.`,
  sections: [`${n}.1 Part`],
  objectives: objectives(n),
  concepts: [concept(`C${n}a`, ['explain', 'apply']), concept(`C${n}b`, ['explain', 'apply']), concept(`C${n}c`, ['explain', 'apply']), concept(`C${n}d`, ['explain', 'apply'])],
  ...extra,
});
const OUTLINE = {
  title: 'Calculus',
  chapters: [
    {
      ...chapter(1),
      concepts: undefined,
      subchapters: [
        { title: 'Limits', concepts: [concept('Limit', ['explain', 'compute']), concept('One-sided limit', ['compute', 'interpret'])] },
        { title: 'Continuity', concepts: [concept('Continuity', ['explain', 'apply']), concept('Removable discontinuity', ['identify', 'compute'])] },
        {
          title: 'Derivatives',
          concepts: [
            concept('Difference quotient', ['explain', 'compute'], []),
            concept('Tangent line', ['interpret', 'compute']),
            concept('Power rule', ['compute', 'apply'], []),
            concept('Derivative', ['explain', 'compute', 'interpret'], ['Difference quotient', 'Tangent line']),
          ],
        },
      ],
    },
    chapter(2),
    chapter(3),
    chapter(4),
    chapter(5),
    chapter(6),
  ],
};
// (A request as builds before Kea 0.164 had it, a chapter count and no hours: these tests are about the mastery checks,
// not the sizing, which test/scholar/ownClass.test.mjs covers.)
const req = (({ hours, ...r }) => ({ ...r, chapters: 6 }))(normalizeRequest({ topic: 'Calculus' }));
const outline = validateOutline(OUTLINE, req).outline;
const cur = mastery.curriculumOf(outline);
const S = mastery.normalizeSettings({});
function poolWith(n) {
  const variants = {};
  for (const i of mastery.itemsOf(cur)) variants[i.id] = Array.from({ length: n }, (_, v) => ({ type: 'mc', q: `${i.id} #${v}`, choices: ['a', 'b'], answer: 0, k: `${i.id}#${v}`, item: i.id, kw: i.kw }));
  return { curriculum: cur, settings: S, variants };
}
const masterAll = (st, label, sub = null) => mastery.itemsOf(cur, label, sub).forEach((i) => record(st, i.id, `${i.id}#0`, 'right'));
const passTest = (st, label) => {
  masterAll(st, label);
  st.tests[label] = { passed: '2027-01-01', tries: [{ score: 15, total: 15 }] };
};

// ---------- 1. Linear order ----------
test('linear: subchapters open one after another; a chapter starts at its first unfinished one; nothing skips ahead', () => {
  const st = emptyState();
  assert.deepEqual([...openSubs(cur, st, 'Chapter 1')], ['1.1']);
  assert.deepEqual(nextStep(cur, st, S), { kind: 'learn', label: 'Chapter 1', sub: '1.1' });
  // Most of Limits mastered: Continuity is still shut.
  record(st, '1.1.1:explain', 'k', 'right');
  record(st, '1.1.1:compute', 'k', 'right');
  record(st, '1.1.2:compute', 'k', 'right');
  assert.deepEqual([...openSubs(cur, st, 'Chapter 1')], ['1.1']);
  record(st, '1.1.2:interpret', 'k', 'right');
  assert.deepEqual([...openSubs(cur, st, 'Chapter 1')], ['1.1', '1.2']);
  assert.deepEqual(nextStep(cur, st, S), { kind: 'learn', label: 'Chapter 1', sub: '1.2' });
  // No test until every subchapter is mastered, and no later chapter before the test.
  masterAll(st, 'Chapter 1', '1.2');
  assert.equal(testReady(cur, st, 'Chapter 1', S), false);
  assert.equal(unlocked(cur, st, 'Chapter 2', S), false);
  masterAll(st, 'Chapter 1', '1.3');
  assert.equal(testReady(cur, st, 'Chapter 1', S), true);
  // A failed test that sends Limits back: Limits opens again, Continuity and Derivatives keep their progress, and
  // Continue lands on Limits.
  const pool = poolWith(4);
  const t = pickTest(cur, st, pool, 'Chapter 1', 15, seeded(2));
  gradeTest(cur, st, 'Chapter 1', t.questions.map((x) => ({ item: x.item, k: x.q.k, right: !x.item.startsWith('1.1') })), 80);
  assert.equal(progressOf(cur, st, 'Chapter 1', '1.1').pct, 0);
  assert.equal(progressOf(cur, st, 'Chapter 1', '1.2').pct, 1);
  assert.deepEqual(nextStep(cur, st, S), { kind: 'learn', label: 'Chapter 1', sub: '1.1' });
  // (Once the test has been taken every subchapter stays open: a miss in Limits never locks Continuity again, which
  // was mastered before the test. Retest 2026-12-13: "12 of 15" showed a lock after a failed test.)
  assert.deepEqual([...openSubs(cur, st, 'Chapter 1')], ['1.1', '1.2', '1.3']);
});

// ---------- 2. Building order ----------
test('building order: the outline check, the curriculum’s `after`, and a batch that never asks a concept before what it builds on', () => {
  const ch1 = cur.chapters[0];
  const derivs = ch1.subchapters[2].keywords;
  assert.deepEqual(derivs.map((k) => [k.term, k.after]), [['Difference quotient', []], ['Tangent line', undefined], ['Power rule', []], ['Derivative', ['1.3.1', '1.3.2']]]);
  assert.deepEqual(mastery._test.afterOf(cur, '1.3.2'), ['1.3.1'], 'no `needs`: the concept before it');
  assert.deepEqual(mastery._test.afterOf(cur, '1.3.3'), [], '`needs: []`: stands on its own');
  // The check: a concept naming a later concept (or an unknown one), and a chapter naming a later chapter.
  const bad = JSON.parse(JSON.stringify(OUTLINE));
  bad.chapters[0].subchapters[2].concepts[0].needs = ['Derivative'];
  bad.chapters[0].subchapters[2].concepts[2].needs = ['Chain rule'];
  bad.chapters[1].builds_on = [1, 4];
  const v = validateOutline(bad, req);
  assert.ok(v.problems.some((p) => /out of building order.*“Difference quotient” builds on “Derivative”, which comes after it/.test(p)), v.problems.join('\n'));
  assert.ok(v.problems.some((p) => /“Power rule” builds on “Chain rule”, which isn’t a concept/.test(p)));
  assert.ok(v.problems.some((p) => /Chapter 2 \(Topic 2\) builds on Chapter 4, which isn’t before it/.test(p)));
  // (The bad names are dropped, so the class still works in the listed order.)
  assert.deepEqual(v.outline.chapters[0].subchapters[2].keywords[0].needs, []);
  assert.deepEqual(validateOutline(OUTLINE, req).problems, []);

  // The batch, from learn()'s items: Derivative waits for Difference quotient and Tangent line; a concept's second
  // kind waits for its first. Check it over many random orders of misses.
  const st = emptyState();
  masterAll(st, 'Chapter 1', '1.1');
  masterAll(st, 'Chapter 1', '1.2');
  mastery._test.deps.own = () => ({ list: () => [], notesOf: () => null, writingItems: () => false, requestItems: () => {}, _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) } });
  const pool = { ...poolWith(4), courseId: 'order-1', title: 'Calculus', spans: [] };
  mastery.savePool('order-1', pool);
  fs.mkdirSync(path.dirname(mastery._test.stateFile()), { recursive: true });
  fs.writeFileSync(mastery._test.stateFile(), JSON.stringify({ 'order-1': st }));
  const l = mastery.learn('order-1', 'Chapter 1');
  assert.equal(l.sub, '1.3');
  const byId = Object.fromEntries(l.items.map((i) => [i.id, i]));
  assert.deepEqual(byId['1.3.4:explain'].needs, ['1.3.1', '1.3.2']);
  assert.deepEqual(byId['1.3.4:compute'].needs, ['1.3.4', '1.3.1', '1.3.2']);
  assert.deepEqual(byId['1.3.1:explain'].needs, []);
  assert.deepEqual(byId['1.3.2:interpret'].needs, ['1.3.1']);
  for (let seed = 1; seed <= 25; seed++) {
    const rand = seeded(seed);
    // (Shuffled, to show the order comes from `needs`, not from the list.)
    const shuffled = [...l.items].sort(() => rand() - 0.5);
    const b = createBatch(shuffled, { rand });
    const asked = new Set();
    for (let t; (t = b.next()); ) {
      for (const need of t.item.needs) assert.ok(asked.has(need), `seed ${seed}: ${t.item.id} before ${need}`);
      asked.add(t.item.kw.id);
      b.answer(rand() < 0.3 && !t.again ? 'missed' : 'right');
    }
    assert.ok(b.done());
  }
  // A concept it builds on waiting for its questions holds it back (it never jumps ahead), and comes once written.
  const thin = l.items.map((i) => (i.kw.id === '1.3.1' ? { ...i, variants: [] } : i));
  const b = createBatch(thin, { rand: seeded(1) });
  const order = [];
  for (let t; (t = b.next()); ) (order.push(t.item.id), b.answer('right'));
  assert.ok(!order.some((id) => id.startsWith('1.3.2') || id.startsWith('1.3.4')), order.join(' '));
  assert.ok(order.includes('1.3.3:compute'), 'Power rule stands on its own');
  b.supply('1.3.1:explain', [{ k: 'new1' }]);
  b.supply('1.3.1:compute', [{ k: 'new2' }]);
  for (let t; (t = b.next()); ) (order.push(t.item.id), b.answer('right'));
  assert.ok(order.indexOf('1.3.1:explain') < order.indexOf('1.3.2:interpret'));
  assert.ok(order.indexOf('1.3.2:interpret') < order.indexOf('1.3.4:explain'));
  assert.ok(b.done());
  mastery.forget('order-1');
});

// ---------- 3. Cumulative reviews ----------
test('cumulative review: after every 3rd chapter, gating the next chapter; 20 fresh questions weighted to older chapters', () => {
  assert.deepEqual(reviewsOf(cur, S).map((r) => [r.id, r.after, r.chapters.length]), [['Review 1', 'Chapter 3', 3], ['Review 2', 'Chapter 6', 6]]);
  assert.deepEqual(reviewsOf(cur, { reviewEvery: 2 }).map((r) => r.after), ['Chapter 2', 'Chapter 4', 'Chapter 6']);
  assert.deepEqual(reviewsOf(cur, { reviewEvery: 0 }), [], 'Advanced: off');
  assert.deepEqual(reviewsOf(cur, { reviewEvery: 'off' }), []);
  assert.deepEqual(reviewShares(reviewsOf(cur, S)[0], 20), { 'Chapter 1': 10, 'Chapter 2': 7, 'Chapter 3': 3 });
  const st = emptyState();
  for (const l of ['Chapter 1', 'Chapter 2']) passTest(st, l);
  masterAll(st, 'Chapter 3');
  assert.equal(unlocked(cur, st, 'Chapter 3', S), true);
  const r1 = reviewsOf(cur, S)[0];
  assert.equal(reviewReady(cur, st, r1, S), false, 'not before the Chapter 3 test');
  passTest(st, 'Chapter 3');
  assert.equal(unlocked(cur, st, 'Chapter 4', S), false, 'Chapter 4 waits for the review');
  assert.equal(unlocked(cur, st, 'Chapter 4', { reviewEvery: 0 }), true, 'with reviews off it opens at once');
  assert.equal(reviewReady(cur, st, r1, S), true);
  assert.deepEqual(nextStep(cur, st, S), { kind: 'review', id: 'Review 1' });
  // The questions: fresh variants only, older chapters weighted more, none repeated.
  const pool = poolWith(4);
  const p = pickReview(cur, st, pool, r1, 20, seeded(3));
  assert.equal(p.short, 0);
  assert.equal(p.questions.length, 20);
  const per = (l) => p.questions.filter((x) => x.item.startsWith(l.replace('Chapter ', '') + '.')).length;
  assert.deepEqual([per('Chapter 1'), per('Chapter 2'), per('Chapter 3')], [10, 7, 3]);
  assert.ok(p.questions.every((x) => !st.items[x.item].used.includes(x.q.k)));
  assert.equal(new Set(p.questions.map((x) => x.q.k)).size, 20);
  // A chapter short of fresh variants passes its share on.
  const short = poolWith(1);
  assert.equal(pickReview(cur, st, short, r1, 20).short, 20, 'every first variant was used in learning');
  // And what gets written ahead for it: each chapter's share.
  assert.ok(need(cur, st, poolWith(1), 'Chapter 1', S).length > 0);
  assert.deepEqual(need(cur, st, poolWith(6), 'Chapter 1', S), []);
});

test('cumulative review: a fail wipes nothing, sends only the missed items back; re-mastered, it reopens with fresh questions', () => {
  const st = emptyState();
  for (const l of ['Chapter 1', 'Chapter 2', 'Chapter 3']) passTest(st, l);
  const r1 = reviewsOf(cur, S)[0];
  const pool = poolWith(6);
  let p = pickReview(cur, st, pool, r1, 20, seeded(5));
  // Five Chapter 1 questions missed: 15 of 20 = 75%, under 80%.
  let n = 0;
  const results = p.questions.map((x) => ({ item: x.item, k: x.q.k, right: !(x.item.startsWith('1.') && n++ < 5) }));
  const missed = results.filter((x) => !x.right).map((x) => x.item);
  const out = gradeReview(cur, st, r1, results, 80);
  assert.equal(out.passed, false);
  assert.equal(out.pct, 75);
  // Nothing wiped: the chapter tests stay passed, every item not missed stays mastered.
  for (const l of r1.chapters) assert.ok(st.tests[l].passed);
  for (const i of mastery.itemsOf(cur, 'Chapter 2')) assert.equal(st.items[i.id].s, 'm');
  for (const id of missed) assert.equal(st.items[id].s, 'f');
  // (Shown as "missed on a test" on the bar, not as learning.)
  for (const id of missed) assert.equal(markOf(st, id), 'x');
  assert.equal(mastery.itemsOf(cur, 'Chapter 1').filter((i) => st.items[i.id].s !== 'm').length, new Set(missed).size);
  assert.deepEqual(out.back.map((x) => [x.label, x.count]), [['Chapter 1', new Set(missed).size]]);
  // Every variant in it is used; the next chapter is still shut; the review waits for the misses to be re-mastered.
  assert.ok(results.every((x) => st.items[x.item].used.includes(x.k)));
  assert.equal(unlocked(cur, st, 'Chapter 4', S), false);
  assert.equal(reviewReady(cur, st, r1, S), false);
  const step = nextStep(cur, st, S);
  assert.equal(step.kind, 'learn');
  assert.equal(step.label, 'Chapter 1');
  assert.equal(step.review, 'Review 1');
  // Re-mastered with fresh variants: the review opens again, with questions never seen before.
  for (const id of new Set(missed)) record(st, id, unused(pool, st, id)[0].k, 'right');
  assert.equal(reviewReady(cur, st, r1, S), true);
  p = pickReview(cur, st, pool, r1, 20, seeded(6));
  assert.ok(p.questions.every((x) => !results.some((y) => y.k === x.q.k)));
  const pass = gradeReview(cur, st, r1, p.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i !== 0 })), 80);
  assert.equal(pass.passed, true);
  assert.equal(pass.next, 'Chapter 4');
  assert.equal(unlocked(cur, st, 'Chapter 4', S), true);
  assert.deepEqual(nextStep(cur, st, S), { kind: 'learn', label: 'Chapter 4', sub: null });
  // A class from 0.145 already into Chapter 4 when reviews arrived keeps it open; the review waits for it.
  const old = emptyState();
  for (const l of ['Chapter 1', 'Chapter 2', 'Chapter 3']) passTest(old, l);
  record(old, '4.1.1:explain', 'k', 'right');
  assert.equal(unlocked(cur, old, 'Chapter 4', S), true);
  assert.equal(nextStep(cur, old, S).label, 'Chapter 4');
  // The calendar: a target per test and per review.
  const plan = own._test.assignWeeks(outline.chapters, 6, '2027-01-04');
  const targets = own._test.targetsFor(outline.chapters, plan, 3);
  assert.deepEqual(targets.filter((t) => t.review).map((t) => [t.title, t.date]), [['Cumulative review 1 (Ch 1–3) (target)', '2027-01-24'], ['Cumulative review 2 (Ch 1–6) (target)', '2027-02-14']]);
  assert.equal(own._test.targetsFor(outline.chapters, plan, 0).filter((t) => t.review).length, 0);
});

// ---------- 4. The four colours, made classes ----------
test('made class parts: mastered, learning (a practice miss or I don’t know: never red), missed on a test, not started (2026-12-13)', () => {
  const st = emptyState();
  assert.equal(markOf(st, '1.1.1:explain'), 'n');
  record(st, '1.1.1:explain', 'a#0', 'right');
  assert.equal(markOf(st, '1.1.1:explain'), 'm');
  // "I don't know" (or a wrong pick) in practice: learning, not a red miss.
  record(st, '1.1.1:compute', 'b#0', 'missed');
  assert.equal(markOf(st, '1.1.1:compute'), 'a');
  // Then the lesson, then the right answer on the same question: still learning, not mastered.
  record(st, '1.1.1:compute', 'b#0', 'retry');
  assert.equal(markOf(st, '1.1.1:compute'), 'a');
  assert.equal(st.items['1.1.1:compute'].s, 'f');
  // A fresh variant missed again: still learning; right first try: mastered (the help mark goes).
  record(st, '1.1.1:compute', 'b#1', 'missed');
  assert.equal(markOf(st, '1.1.1:compute'), 'a');
  record(st, '1.1.1:compute', 'b#2', 'right');
  assert.equal(markOf(st, '1.1.1:compute'), 'm');
  assert.equal(st.items['1.1.1:compute'].a, undefined);
  record(st, '1.1.2:compute', 'c#0', 'missed');
  record(st, '1.1.2:compute', 'c#0', 'retry');
  assert.deepEqual(marksOf(cur, st, 'Chapter 1', '1.1'), { m: 2, a: 1, x: 0, n: 1 });
  assert.deepEqual(marksOf(cur, st, 'Chapter 1'), { m: 2, a: 1, x: 0, n: 14 });
  // Older progress (no `t`): a miss reads as learning; nothing reads as mastered wrongly.
  const old = { items: { x1: { s: 'f', used: ['k'] }, x2: { s: 'm', used: ['k'] }, x3: { s: 'n', used: [] } }, tests: {} };
  assert.deepEqual(['x1', 'x2', 'x3', 'x4'].map((id) => markOf(old, id)), ['a', 'm', 'n', 'n']);
  // A failed test: only its misses go back, "missed on a test"; the rest of the chapter stays mastered.
  const s2 = emptyState();
  masterAll(s2, 'Chapter 2');
  const t = pickTest(cur, s2, poolWith(4), 'Chapter 2', 15, seeded(8));
  const miss = t.questions[0].item;
  gradeTest(cur, s2, 'Chapter 2', t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i > 3 })), 80);
  assert.equal(markOf(s2, miss), 'x');
  const m = marksOf(cur, s2, 'Chapter 2');
  const missed = new Set(t.questions.slice(0, 4).map((x) => x.item)).size;
  assert.equal(m.x, missed);
  assert.equal(m.m, 8 - missed);
  assert.equal(m.a + m.n, 0);
  // Practising one of them: a miss makes it learning (not red), a right answer masters it.
  record(s2, miss, 'z#0', 'missed');
  assert.equal(markOf(s2, miss), 'a');
  record(s2, miss, 'z#1', 'right');
  assert.equal(markOf(s2, miss), 'm');
  // (The test mark goes once it's practised.)
  assert.equal(s2.items[miss].t, undefined);
});

// ---------- 5. The four colours, real classes ----------
test('real class colours: from the answers Study saves (relearn answers tagged r), oldest first; older history read correctly', () => {
  const marksFrom = study.marksFrom;
  // One stream save: a miss, then its relearn a few questions later right: assisted. Another missed and its relearn
  // wrong: missed. A right one: mastered. An unmarked written answer: nothing (grey).
  const one = { 'stream-c1': [{ at: '2027-01-02T10:00:00Z', items: [['q1', false], ['q2', false], ['q3', true], ['q1', true, 'r'], ['q2', false, 'r'], ['q4', null]] }] };
  assert.deepEqual(marksFrom(one), { q1: 'a', q2: 'x', q3: 'm' });
  // Later, in a practice exam: q1 right first look (green now); q3 missed (red now); spaced review "again" on q2 stays red.
  const later = { ...one, 'exam-x': [{ at: '2027-01-05T10:00:00Z', items: [['q1', true], ['q3', false]] }], review: [{ at: '2027-01-06T10:00:00Z', items: [['q2', false]] }] };
  assert.deepEqual(marksFrom(later), { q1: 'm', q2: 'x', q3: 'x' });
  // A relearn right on a question already green leaves it green; an assisted one missed on its relearn goes red.
  assert.deepEqual(marksFrom({ a: [{ at: '1', items: [['q', true], ['q', true, 'r']] }] }), { q: 'm' });
  assert.deepEqual(marksFrom({ a: [{ at: '1', items: [['q', false], ['q', true, 'r'], ['q', false, 'r']] }] }), { q: 'x' });
  // Order across saves is by time, not by which bucket comes first in the file.
  assert.deepEqual(marksFrom({ b: [{ at: '2027-02-01', items: [['q', true]] }], a: [{ at: '2027-01-01', items: [['q', false]] }] }), { q: 'm' });
  // Older history (before relearn answers were tagged, or before any of this): plain right/wrong answers read as such.
  assert.deepEqual(marksFrom({ old: [{ at: '2026-09-01', score: 1, total: 2, items: [['p', true], ['r', false]] }], ancient: [{ at: '2026-08-01', score: 3, total: 4 }] }), { p: 'm', r: 'x' });
  assert.deepEqual(marksFrom({}), {});
  assert.deepEqual(marksFrom(null), {});

  // Through study.pool (what the Study page reads), on a throwaway profile: each saved question of the chapter, with
  // its mark; one never answered is grey.
  const sd = path.dirname(mastery._test.stateFile());
  fs.mkdirSync(path.join(sd, 'sets'), { recursive: true });
  const qs = ['one', 'two', 'three', 'four'].map((w) => ({ type: 'mc', q: `Question ${w}?`, choices: ['a', 'b'], answer: 0, chapter: 'Chapter 1', section: '1.1 Basics', topic: w }));
  fs.writeFileSync(path.join(sd, 'index.json'), JSON.stringify([{ id: 'exam-bank-1', kind: 'exam', title: 'Bank', courseId: 'real-1', courseCode: 'BIO101', chapters: ['Chapter 1'], status: 'ready', source: 'claude' }]));
  fs.writeFileSync(path.join(sd, 'sets', 'exam-bank-1.json'), JSON.stringify({ questions: qs }));
  const keys = study.get('exam-bank-1').questions.map((q) => q.k);
  fs.writeFileSync(path.join(sd, 'attempts.json'), JSON.stringify({ 'stream-real-1': [{ at: '2027-01-02T10:00:00Z', items: [[keys[0], true], [keys[1], false], [keys[2], false], [keys[1], true, 'r']] }] }));
  // (Read as a class that studies from its saved sets does. Since Kea 0.173 a real class studies the questions written
  // for its concepts, with the same marks (questions.cjs pool), and its old banks are hidden unless study.legacyBanks.)
  const QD = require('../../packs/school/main/questions.cjs')._test.deps;
  const realSettings = QD.settings;
  QD.settings = () => ({ get: (k, d) => (k === 'study.legacyBanks' ? true : d) });
  const pool = study.pool('real-1', ['Chapter 1']);
  QD.settings = realSettings;
  assert.deepEqual(pool.map((p) => p.mark), ['m', 'a', 'x', 'n']);
  // The existing history and review logic are untouched: the relearn answer doesn't count in history.
  assert.deepEqual(pool.map((p) => p.seen), [1, 1, 1, 0]);
  assert.deepEqual(pool.map((p) => p.lastRight), [true, false, false, null]);
});

// ---------- 6. The Teach panel after "I don't know" in a made class ----------
test('Teach after “I don’t know” in a made class: about the concept, never told the question, its choices or its answer', () => {
  const teachMod = require('../../packs/school/main/teach.cjs');
  const { lessonPrompt, isConcept, sharedRequest } = teachMod._test;
  const item = { kw: { id: '1.3.4', term: 'Derivative', teach: 'The derivative is the limit of the difference quotient: the slope of the tangent line.' }, typeLabel: 'Compute', subTitle: 'Derivatives' };
  const question = { type: 'mc', q: 'What is the derivative of x³ at x = 2?', choices: ['12', '8', '6', '3'], answer: 0, explain: 'By the power rule, 3x² = 12 at x = 2.', wrong: ['', 'cubed', 'forgot the square', 'only the exponent'] };
  const subject = conceptSubject('course-9', 'MYCA101', item, 'Chapter 1');
  // What the panel sends: no stem, no choices, no answer, no explanation of this question; the lesson is per concept.
  assert.equal(subject.k, 'concept:course-9:1.3.4:r', 'a reading: the step lessons saved before 0.167.3 are not shown again');
  assert.equal(subject.dunno, true);
  assert.equal(subject.answer, null);
  const sent = JSON.stringify(subject);
  for (const leak of [question.q, ...question.choices.filter((c) => c.length > 1), question.explain, 'power rule']) assert.ok(!sent.includes(leak), `leaks ${leak}`);
  assert.ok(isConcept(subject.q));
  // The lesson prompt: the concept and its teaching note, and the rule never to give a particular answer.
  const prompt = lessonPrompt({ item: subject.q, courseCode: 'MYCA101', chapter: 'Chapter 1' }, { dunno: true });
  assert.match(prompt, /Concept to teach: Derivative/);
  assert.match(prompt, /slope of the tangent line/);
  assert.match(prompt, /Never guess at, hint at or name a particular answer/);
  // (Owner 2026-12-13: a reading on the whole topic, in paragraphs; no steps.)
  assert.match(prompt, /Write this lesson as a reading, not a step-by-step list/);
  assert.match(prompt, /Teach the whole topic this concept belongs to/);
  assert.match(prompt, /Never number steps and never write "Step" headings/);
  assert.match(prompt, /About 1,200 to 1,800 words/);
  const withRest = conceptSubject('course-9', 'MYCA101', item, 'Chapter 1', null, [{ term: 'Derivative', teach: 'd' }, { term: 'Power rule', teach: 'p' }, { term: 'Chain rule', teach: 'c' }]);
  assert.deepEqual(withRest.q.related, ['Power rule', 'Chain rule']);
  assert.match(lessonPrompt({ item: withRest.q, courseCode: 'MYCA101' }, { dunno: true }), /The rest of this part of the class: Power rule; Chain rule\./);
  assert.doesNotMatch(lessonPrompt({ item: question, courseCode: 'BIO' }, { dunno: true }), /reading/, 'real classes keep their lessons');
  assert.doesNotMatch(prompt, /Correct answer/);
  assert.doesNotMatch(prompt, /x³|Choices/);
  // (A real class's lesson still gets its question and answer, as before.)
  assert.match(lessonPrompt({ item: question, courseCode: 'BIO', chapter: 'Chapter 1' }, { dunno: true }), /Correct answer: “12”/);
  // "I don't know" before the answer is shown (0.168, hide): never told the answer, its explanation or worked result.
  const hidden = lessonPrompt({ item: { ...question, explain: 'Because 12.', steps: [{ title: 'Multiply', text: '3 × 4 = 12' }], final: { text: '12' } }, courseCode: 'BIO', chapter: 'Chapter 1' }, { dunno: true, hide: true });
  assert.doesNotMatch(hidden, /Correct answer|Because 12|3 × 4 = 12|Result:/);
  assert.match(hidden, /never state, hint at or favour which choice or value is right/);
  assert.equal(sharedRequest(question.k || 'nope', { dunno: true, hide: true, question, courseCode: 'BIO' }).body?.hide, true, 'passed on to the shared AI');
  // A naming question ("What is it?", the concept's own name among the choices): a lesson on the concept would name
  // the answer, so Teach covers every choice alike, in a fixed order, under the subchapter's name, never told which.
  const wheeze = { kw: { id: '1.1.1', term: 'Wheeze', teach: 'A whistling sound on breathing out.' }, typeLabel: 'Recognize', subTitle: 'Asthma', sub: '1.1' };
  const naming = { type: 'mc', q: 'A whistling sound on breathing out that eases after salbutamol. What is it?', choices: ['Wheeze', 'Stridor', 'Crackles', 'Pleural rub'], answer: 0 };
  const ns = conceptSubject('course-9', 'MYCD101', wheeze, 'Chapter 1', naming);
  assert.equal(ns.named, true);
  assert.deepEqual(ns.q.options, ['Crackles', 'Pleural rub', 'Stridor', 'Wheeze']);
  assert.equal(ns.q.topic, 'Asthma');
  assert.ok(!JSON.stringify(ns).includes(naming.q) && !JSON.stringify(ns).includes('whistling'), 'no stem, no teaching note that describes the answer');
  // (The same lesson whichever order the choices were in, or which is right.)
  assert.equal(conceptSubject('course-9', 'MYCD101', wheeze, 'Chapter 1', { ...naming, choices: ['Stridor', 'Pleural rub', 'Wheeze', 'Crackles'], answer: 2 }).k, ns.k);
  const np = lessonPrompt({ item: ns.q, courseCode: 'MYCD101', chapter: 'Chapter 1' }, { dunno: true });
  assert.match(np, /Topic: Asthma/);
  assert.match(np, /Teach each of these with the same depth and in this order: Crackles; Pleural rub; Stridor; Wheeze/);
  assert.match(np, /never favour one option/);
  assert.doesNotMatch(np, /Concept to teach|Correct answer|whistling/);
  // A blank whose answer is the concept: the subchapter's concepts together.
  const nb = conceptSubject('course-9', 'MYCD101', wheeze, 'Chapter 1', { type: 'blank', q: 'This sound is a ____.', answer: 'wheeze' }, [{ term: 'Wheeze', teach: 'w' }, { term: 'Peak flow', teach: 'p' }]);
  assert.equal(nb.named, true);
  assert.equal(nb.k, 'concept:course-9:sub:1.1:r');
  assert.match(np, /Write this lesson as a reading/);
  assert.deepEqual(nb.q.options, ['Wheeze', 'Peak flow']);
  // A question that doesn't name the concept keeps the concept lesson.
  assert.equal(conceptSubject('course-9', 'MYCD101', wheeze, 'Chapter 1', { type: 'mc', q: 'Next step?', choices: ['Peak flow', 'X-ray', 'CT', 'Wait'], answer: 0 }).named, false);
  // On the shared Claude (another Kea writes it, perhaps an older one), the body sent is the same answer-free question.
  const r = sharedRequest(subject.k, { k: subject.k, question: subject.q, courseCode: 'MYCA101', dunno: true, answer: null });
  assert.ok(!JSON.stringify(r.body).includes(question.q));
  assert.equal(r.body.question.answer, '');
});

// ---------- 2026-12-13 usability review: one progress unit, learning in words, the test gone over ----------
test('progress in one unit, skills: "4 of 15 skills mastered", never % or "to go"; learning named as learning', () => {
  assert.equal(skillsWords({ m: 4, a: 2, x: 0, n: 9 }), '4 of 15 skills mastered');
  assert.equal(skillsWords({ m: 15, a: 0, x: 0, n: 0 }), 'All 15 skills mastered');
  assert.equal(skillsWords({ m: 0, a: 0, x: 0, n: 1 }), '0 of 1 skill mastered');
  assert.equal(skillsWords({ m: 0, a: 0, x: 0, n: 0 }), 'Nothing here yet');
  // (After a failed test: 17 kept, 13 back. The words and the tooltip agree with the bar; no "0" beside "13 missed".)
  const tip = skillsTip({ m: 17, a: 0, x: 13, n: 0 }, 'Chapter 1');
  assert.equal(tip, 'Chapter 1: 17 of 30 skills mastered · 13 missed on a test');
  assert.equal(skillsTip({ m: 2, a: 3, x: 0, n: 10 }), '2 of 15 skills mastered · 3 learning · 10 not started');
  for (const w of [tip, skillsWords({ m: 4, a: 2, x: 0, n: 9 })]) assert.doesNotMatch(w, /%|to go|down|assisted/);
  assert.deepEqual(SKILL_KINDS.map((k) => k.name), ['Mastered', 'Learning', 'Missed on a test', 'Not started']);
});

test('the test gone over: your answer and the right one in words, for every kind of question', () => {
  const mc = { type: 'mc', choices: ['Larynx', 'Carina', 'Pharynx'], answer: 0 };
  // Shown in another order: position 2 on screen is choice 1.
  assert.equal(answerWords(mc, [2, 0, 1], 2), 'Carina');
  assert.equal(rightWords(mc), 'Larynx');
  const multi = { type: 'multi', choices: ['a', 'b', 'c'], answer: [0, 2] };
  assert.equal(answerWords(multi, [0, 1, 2], [1, 2]), 'b; c');
  assert.equal(rightWords(multi), 'a; c');
  assert.equal(answerWords({ type: 'tf', answer: true }, [], false), 'False');
  assert.equal(rightWords({ type: 'tf', answer: true }), 'True');
  assert.equal(answerWords({ type: 'num', answer: 6, unit: 'L/min' }, [], '5.4'), '5.4 L/min');
  assert.equal(rightWords({ type: 'num', answer: 6, unit: 'L/min' }), '6 L/min');
  assert.equal(answerWords({ type: 'blank', answer: 'carina' }, [], 'trachea'), 'trachea');
  assert.equal(rightWords({ type: 'blank', answer: 'carina' }), 'carina');
  // No answer: nothing (the screen says "No answer").
  for (const a of [null, '', []]) assert.equal(answerWords(mc, [0, 1, 2], a), '');
});

test('learn it first: offered on the first question of a concept nothing has been tried on, once per batch', () => {
  const it = (id, newConcept) => ({ kw: { id }, newConcept });
  assert.equal(offersLearnFirst(it('1.1.1', true), new Set()), true);
  assert.equal(offersLearnFirst(it('1.1.1', true), new Set(['1.1.1'])), false, 'not after a question on it has been answered');
  assert.equal(offersLearnFirst(it('1.1.2', false), new Set()), false, 'not on a concept already tried');
  assert.equal(offersLearnFirst({ kw: { id: '1.1.3' } }, new Set()), false, 'an older Kea sends no flag: not offered');
});
