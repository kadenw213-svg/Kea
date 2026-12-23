// Made-by-you classes studied by mastery (packs/school/main/mastery.cjs, packs/school/lib/masteryQueue.ts; Kea Suite
// memory/mastery-classes.md): the outline with subchapters, keywords and types; each answer's effect (right, wrong,
// "I don't know" then right, a fresh variant); % per subchapter; the chapter test's gate and the reset rule; the variants
// in a batch; what gets written when; the pace; older made classes turned into items; and the whole thing through the
// same calls the window makes, on files in a throwaway profile. No AI is called.
// Run: node --test test/scholar/mastery.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createBatch } from '../../packs/school/lib/masteryQueue.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-mastery-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const mastery = require('../../packs/school/main/mastery.cjs');
const own = require('../../packs/school/main/ownClass.cjs');
const study = require('../../packs/school/main/study.cjs');
const { mergeProgress } = require('../../packs/school/main/studyMerge.cjs');
const { record, stateOf, progressOf, unlocked, testReady, pickTest, gradeTest, need, aheadOf, paceOf, spansOf, nextStep, termDefinitions, emptyState, unused } = mastery._test;
const { validateOutline, normalizeRequest } = own._test;

const seeded = (s = 1) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ---------- A class: Clinical medicine, with subchapters ----------
const teach = (t) => `${t} is taught here in plain words. It works like this, step by step, with one short example. The usual mistake is to confuse it with a neighbouring idea, so check the defining feature first.`;
const objectives = (n) => Array.from({ length: 6 }, (_, i) => (i === 0 && n > 1 ? `Recall Chapter ${n - 1} and build on it` : `Objective ${n}.${i + 1}`));
const kw = (term, types) => ({ term, types, teach: teach(term) });
export const OUTLINE = {
  title: 'Clinical Medicine',
  level: 'Professional',
  chapters: [
    {
      title: 'Patient Diagnosing',
      summary: 'Diagnosing common ailments.',
      sections: ['1.1 Asthma', '1.2 Diabetes'],
      objectives: objectives(1),
      subchapters: [
        { title: 'Asthma', keywords: [kw('Wheeze', ['recognize', 'next-step']), kw('Peak flow', ['interpret', 'case'])] },
        { title: 'Diabetes', keywords: [kw('HbA1c', ['interpret', 'case', 'next-step']), kw('Polyuria', ['recognize', 'cause'])] },
      ],
      hours: 6,
    },
    {
      title: 'Dosing Calculations',
      summary: 'Doses.',
      sections: ['2.1 Weight-based dosing'],
      objectives: objectives(2),
      keywords: [kw('mg/kg dose', ['compute', 'apply']), kw('Infusion rate', ['compute', 'interpret']), kw('Half-life', ['define', 'predict']), kw('Loading dose', ['compute', 'explain'])],
      hours: 4,
    },
    {
      title: 'Referral',
      summary: 'When to refer.',
      sections: ['3.1 Red flags'],
      objectives: objectives(3),
      keywords: [kw('Red flag', ['recognize', 'next-step']), kw('Urgent referral', ['case', 'next-step']), kw('Watchful waiting', ['define', 'apply']), kw('Safety netting', ['explain', 'apply'])],
      hours: 3,
    },
  ],
};
// (A request as builds before Kea 0.164 had it, a chapter count and no hours: these tests are about the mastery checks,
// not the sizing, which test/scholar/ownClass.test.mjs covers.)
const req = (({ hours, ...r }) => ({ ...r, chapters: 3 }))(normalizeRequest({ topic: 'Clinical medicine' }));
const outline = validateOutline(OUTLINE, req).outline;
const cur = mastery.curriculumOf(outline);

/** A pool with `n` variants for every item (numbered so a fresh one is easy to see). */
function poolWith(n, only = null) {
  const variants = {};
  for (const i of mastery.itemsOf(cur)) if (!only || only(i)) variants[i.id] = Array.from({ length: n }, (_, v) => ({ k: `${i.id}#${v}`, type: 'mc', q: `${i.id} variant ${v}`, choices: ['a', 'b'], answer: 0, item: i.id }));
  return { courseId: 'c1', curriculum: cur, settings: mastery.normalizeSettings({}), variants };
}

// ---------- The outline ----------
test('the outline: subchapters, keywords with 2–4 types and a teaching note; problems named for one fix', () => {
  const { outline: o, problems } = validateOutline(OUTLINE, req);
  assert.deepEqual(problems, []);
  assert.deepEqual(o.chapters[0].subchapters.map((s) => s.title), ['Asthma', 'Diabetes']);
  assert.deepEqual(o.chapters[0].subchapters[1].keywords[0].types, ['interpret', 'case', 'next-step']);
  assert.deepEqual(o.chapters[1].subchapters, []);
  assert.equal(o.chapters[1].keywords.length, 4);
  // (Key terms come from the keywords when the outline gives none.)
  assert.deepEqual(o.chapters[0].keyTerms, ['Wheeze', 'Peak flow', 'HbA1c', 'Polyuria']);
  // The curriculum: ids by position; a chapter without subchapters has one implicit subchapter.
  assert.deepEqual(cur.chapters[0].subchapters.map((s) => s.id), ['1.1', '1.2']);
  assert.equal(cur.chapters[1].subchapters.length, 1);
  assert.ok(cur.chapters[1].subchapters[0].implicit);
  assert.deepEqual(mastery.itemsOf(cur, 'Chapter 1', '1.1').map((i) => i.id), ['1.1.1:recognize', '1.1.1:next-step', '1.1.2:interpret', '1.1.2:case']);
  assert.equal(mastery.itemsOf(cur).length, 9 + 8 + 8);

  // Problems: too few or too many types, no teaching note, an empty subchapter, a chapter with no keywords at all.
  const bad = JSON.parse(JSON.stringify(OUTLINE));
  bad.chapters[0].subchapters[0].keywords[0].types = ['recognize'];
  bad.chapters[0].subchapters[0].keywords[1].types = ['Interpret', 'CASE', 'case', 'define', 'apply', 'compare'];
  bad.chapters[0].subchapters[1].keywords[0].teach = 'Short.';
  bad.chapters[0].subchapters.push({ title: 'Gout', keywords: [] });
  delete bad.chapters[2].keywords;
  bad.chapters[2].keyTerms = Array.from({ length: 9 }, (_, i) => `t${i}`);
  const v = validateOutline(bad, req);
  const c1 = v.outline.chapters[0];
  assert.deepEqual(c1.subchapters[0].keywords[1].types, ['interpret', 'case', 'define', 'apply']);
  // (Kept usable: a keyword short of types gets define and apply.)
  assert.deepEqual(c1.subchapters[0].keywords[0].types, ['recognize', 'define']);
  assert.equal(c1.subchapters.length, 2);
  assert.ok(v.problems.some((p) => /1 concept has fewer than 2 question kinds \(Wheeze\)/.test(p)), v.problems.join('\n'));
  assert.ok(v.problems.some((p) => /1 concept has no teaching note.*HbA1c/.test(p)));
  assert.ok(v.problems.some((p) => /subchapter “Gout” has no concepts/.test(p)));
  assert.ok(v.problems.some((p) => /Chapter 3 \(Referral\) has no concepts/.test(p)));
  // An older request (made before mastery) doesn't ask for concepts.
  assert.ok(!validateOutline(bad, { ...req, mastery: false }).problems.some((p) => /\) has no concepts/.test(p)));
});

// ---------- One answer at a time ----------
test('answers: right first try masters; a miss needs a fresh variant; right after a miss never counts', () => {
  const st = emptyState();
  const pool = poolWith(3);
  assert.equal(stateOf(st, '1.1.1:recognize'), 'n');
  // Right first try: mastered.
  assert.equal(record(st, '1.1.1:recognize', '1.1.1:recognize#0', 'right'), 'm');
  // "I don't know" (or a wrong pick), then the right answer on the same question: needs a fresh variant, not mastered.
  assert.equal(record(st, '1.1.1:next-step', '1.1.1:next-step#0', 'missed'), 'f');
  assert.equal(record(st, '1.1.1:next-step', '1.1.1:next-step#0', 'retry'), 'f');
  // Its next question is a fresh one (never the one just missed).
  assert.deepEqual(unused(pool, st, '1.1.1:next-step').map((q) => q.k), ['1.1.1:next-step#1', '1.1.1:next-step#2']);
  // A fresh variant, missed again: still needs one.
  assert.equal(record(st, '1.1.1:next-step', '1.1.1:next-step#1', 'missed'), 'f');
  // A fresh variant right first try: mastered.
  assert.equal(record(st, '1.1.1:next-step', '1.1.1:next-step#2', 'right'), 'm');
  assert.deepEqual(st.items['1.1.1:next-step'].used, ['1.1.1:next-step#0', '1.1.1:next-step#1', '1.1.1:next-step#2']);
  // % per subchapter and chapter: 2 of Asthma's 4 items, 2 of the chapter's 9.
  assert.deepEqual(progressOf(cur, st, 'Chapter 1', '1.1'), { mastered: 2, total: 4, pct: 0.5 });
  assert.deepEqual(progressOf(cur, st, 'Chapter 1', '1.2'), { mastered: 0, total: 5, pct: 0 });
  assert.equal(progressOf(cur, st, 'Chapter 1').mastered, 2);
  // A mastered item missed in review loses its mastery (it needs a fresh variant again).
  assert.equal(record(st, '1.1.1:recognize', '1.1.1:recognize#1', 'missed'), 'f');
  assert.equal(progressOf(cur, st, 'Chapter 1', '1.1').mastered, 1);
});

// ---------- The chapter test ----------
const masterAll = (st, label) => mastery.itemsOf(cur, label).forEach((i) => record(st, i.id, `${i.id}#0`, 'right'));

test('the test gate: locked chapters, the test only at 100%, 15 fresh variants across the subchapters', () => {
  const st = emptyState();
  const pool = poolWith(4);
  assert.equal(unlocked(cur, st, 'Chapter 1'), true);
  assert.equal(unlocked(cur, st, 'Chapter 2'), false);
  masterAll(st, 'Chapter 1');
  record(st, '1.2.2:cause', '1.2.2:cause#0', 'missed');
  assert.equal(testReady(cur, st, 'Chapter 1'), false);
  record(st, '1.2.2:cause', '1.2.2:cause#1', 'right');
  assert.equal(testReady(cur, st, 'Chapter 1'), true);
  assert.deepEqual(nextStep(cur, st), { kind: 'test', label: 'Chapter 1' });
  const t = pickTest(cur, st, pool, 'Chapter 1', 15, seeded(3));
  assert.equal(t.short, 0);
  assert.equal(t.questions.length, 15);
  // Every item at least once (9 items), then second variants; never a variant used in learning; no repeats.
  assert.equal(new Set(t.questions.map((x) => x.item)).size, 9);
  assert.ok(t.questions.every((x) => !st.items[x.item].used.includes(x.q.k)));
  assert.equal(new Set(t.questions.map((x) => x.q.k)).size, 15);
  // Both subchapters (cumulative).
  assert.deepEqual([...new Set(t.questions.map((x) => x.item.slice(0, 3)))].sort(), ['1.1', '1.2']);
  // Not enough fresh variants: says how many more are needed.
  const thin = poolWith(1);
  assert.equal(pickTest(cur, st, thin, 'Chapter 1', 15).short, 15 - 0);
  const two = poolWith(2);
  // (One variant each left, but none for the item missed once: 8 of 15.)
  assert.equal(pickTest(cur, st, two, 'Chapter 1', 15).short, 15 - 8);
});

test('a passed test opens the next chapter; a failed one sends back only the items missed (2026-12-13)', () => {
  const st = emptyState();
  const pool = poolWith(4);
  masterAll(st, 'Chapter 1');
  // Every Diabetes question missed: a fail.
  let t = pickTest(cur, st, pool, 'Chapter 1', 15, seeded(5));
  const results = t.questions.map((x) => ({ item: x.item, k: x.q.k, right: !x.item.startsWith('1.2') }));
  let r = gradeTest(cur, st, 'Chapter 1', results, 80);
  assert.equal(r.passed, false);
  assert.equal(r.total, 15);
  // (`reset`: the subchapters with something to practise again; `kept`: the rest; `back`: the items missed.)
  assert.deepEqual(r.reset.map((x) => x.title), ['Diabetes']);
  assert.deepEqual(r.kept.map((x) => x.title), ['Asthma']);
  assert.ok(r.missed.every((m) => ['HbA1c', 'Polyuria'].includes(m)));
  const missedIds = [...new Set(results.filter((x) => !x.right).map((x) => x.item))];
  assert.deepEqual(r.back.map((x) => x.item).sort(), [...missedIds].sort());
  assert.ok(r.back.every((x) => ['HbA1c', 'Polyuria'].includes(x.term) && x.sub === '1.2'));
  assert.equal(progressOf(cur, st, 'Chapter 1', '1.1').pct, 1);
  // Only the missed items go back; Diabetes's other items stay mastered (not the whole subchapter to 0%).
  const diabetes = mastery.itemsOf(cur, 'Chapter 1', '1.2');
  for (const i of diabetes) assert.equal(stateOf(st, i.id), missedIds.includes(i.id) ? 'f' : 'm', i.id);
  assert.equal(progressOf(cur, st, 'Chapter 1', '1.2').mastered, diabetes.length - missedIds.length);
  // Failing at 73% (11 of 15): the 4 missed go back, everything else in the chapter stays mastered (it used to fall to 0).
  const s73 = emptyState();
  masterAll(s73, 'Chapter 1');
  const t73 = pickTest(cur, s73, pool, 'Chapter 1', 15, seeded(7));
  const r73 = gradeTest(cur, s73, 'Chapter 1', t73.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i >= 4 })), 80);
  assert.equal(r73.pct, 73);
  assert.equal(r73.passed, false);
  const gone = new Set(t73.questions.slice(0, 4).map((x) => x.item));
  const p73 = progressOf(cur, s73, 'Chapter 1');
  assert.equal(p73.mastered, p73.total - gone.size);
  for (const id of gone) assert.equal(mastery._test.markOf(s73, id), 'x', 'a test miss is "missed on a test"');
  assert.equal(testReady(cur, st, 'Chapter 1'), false);
  assert.equal(unlocked(cur, st, 'Chapter 2'), false);
  // Every variant in the test is used: none comes back.
  assert.ok(results.every((x) => st.items[x.item].used.includes(x.k)));
  assert.deepEqual(nextStep(cur, st), { kind: 'learn', label: 'Chapter 1', sub: '1.2' });
  // Master the missed ones again, then pass (14 of 15 = 93%).
  missedIds.forEach((id) => record(st, id, unused(pool, st, id)[0].k, 'right'));
  assert.equal(testReady(cur, st, 'Chapter 1'), true);
  t = pickTest(cur, st, poolWith(6), 'Chapter 1', 15, seeded(9));
  r = gradeTest(cur, st, 'Chapter 1', t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i !== 0 })), 80);
  assert.equal(r.passed, true);
  assert.equal(r.pct, 93);
  assert.equal(r.next, 'Chapter 2');
  assert.deepEqual(r.reset, []);
  assert.equal(unlocked(cur, st, 'Chapter 2'), true);
  assert.equal(st.tests['Chapter 1'].tries.length, 2);
  assert.equal(st.tests['Chapter 1'].best, 93);
  assert.equal(testReady(cur, st, 'Chapter 1'), false);
  // A chapter without subchapters: the same, only its misses go back.
  masterAll(st, 'Chapter 2');
  const t2 = pickTest(cur, st, poolWith(5), 'Chapter 2', 15, seeded(2));
  const r2 = gradeTest(cur, st, 'Chapter 2', t2.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i > 4 })), 80);
  assert.equal(r2.passed, false);
  assert.equal(r2.implicit, true);
  const miss2 = new Set(t2.questions.slice(0, 5).map((x) => x.item));
  const p2 = progressOf(cur, st, 'Chapter 2');
  assert.equal(p2.mastered, p2.total - miss2.size);
  assert.equal(r2.back.length, miss2.size);
  // Exactly 80% passes.
  const st3 = emptyState();
  masterAll(st3, 'Chapter 1');
  const t3 = pickTest(cur, st3, poolWith(4), 'Chapter 1', 15, seeded(4));
  assert.equal(gradeTest(cur, st3, 'Chapter 1', t3.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i >= 3 })), 80).passed, true);
});

// ---------- A batch ----------
const items = (n, state = 'n', vars = 3) => Array.from({ length: n }, (_, i) => ({ id: `it${i}`, state, variants: Array.from({ length: vars }, (_, v) => ({ k: `it${i}#${v}` })) }));

test('a batch: a miss comes back as a fresh variant after 3 to 6 other questions; a right answer never repeats', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const b = createBatch(items(12), { rand: seeded(seed) });
    const asked = [];
    let missedAt = -1;
    for (let t; (t = b.next()); ) {
      asked.push(t);
      const miss = t.item.id === 'it1' && !t.again;
      if (miss) missedAt = asked.length - 1;
      b.answer(miss ? 'missed' : 'right');
    }
    const back = asked.findIndex((t, i) => i > missedAt && t.item.id === 'it1');
    const between = back - missedAt - 1;
    assert.ok(between >= 3 && between <= 6, `seed ${seed}: back after ${between}`);
    assert.ok(asked[back].again);
    assert.notEqual(asked[back].q.k, asked[missedAt].q.k);
    // Every variant once; every item asked once except the miss.
    assert.equal(new Set(asked.map((t) => t.q.k)).size, asked.length);
    assert.equal(asked.length, 13);
    assert.ok(b.done());
  }
});

test('a batch: near the end a miss comes back at once; with no fresh variant it waits for new ones', () => {
  const b = createBatch(items(2, 'n', 2), { rand: seeded(1) });
  const first = b.next();
  b.answer('right');
  const second = b.next();
  assert.equal(second.item.id, 'it1');
  b.answer('missed');
  // (Nothing else left: it comes back now, fresh.)
  const again = b.next();
  assert.equal(again.item.id, 'it1');
  assert.ok(again.again && again.q.k === 'it1#1');
  b.answer('missed');
  // Out of variants: waiting, not done.
  assert.equal(b.next(), null);
  assert.deepEqual(b.waiting(), ['it1']);
  assert.equal(b.done(), false);
  // New ones written: it comes back with one; known ones aren't added twice.
  b.supply('it1', [{ k: 'it1#0' }, { k: 'it1#9' }]);
  const t = b.next();
  assert.equal(t.q.k, 'it1#9');
  b.answer('right');
  assert.ok(b.done());
  assert.deepEqual(b.mastered().sort(), ['it0', 'it1']);
  assert.ok(first);
  // An item carried over as 'needs a fresh variant' says so on its first turn; one never written waits from the start.
  const c = createBatch([{ id: 'x', state: 'f', variants: [{ k: 'x#3' }] }, { id: 'y', state: 'n', variants: [] }]);
  assert.equal(c.next().again, true);
  c.answer('right');
  assert.equal(c.next(), null);
  assert.deepEqual(c.waiting(), ['y']);
});

// ---------- What to write, and when ----------
test('writing ahead: a whole chapter first; spares when a miss runs out; the chapter ahead at half way; a test’s worth', () => {
  const st = emptyState();
  const s = mastery.normalizeSettings({});
  // Nothing written: every item 1 + 2 spares.
  const empty = { curriculum: cur, variants: {} };
  const n0 = need(cur, st, empty, 'Chapter 1', s);
  assert.equal(n0.length, 9);
  assert.ok(n0.every((x) => x.n === 3));
  // Written; a miss that used up the last variant needs 2 more; nothing else needed.
  const pool = poolWith(1);
  record(st, '1.1.1:recognize', '1.1.1:recognize#0', 'missed');
  assert.deepEqual(need(cur, st, pool, 'Chapter 1', s), [{ id: '1.1.1:recognize', n: 2 }]);
  // The chapter ahead is written once this one is half mastered.
  assert.equal(aheadOf(cur, st, 'Chapter 1'), null);
  mastery.itemsOf(cur, 'Chapter 1').slice(0, 5).forEach((i) => record(st, i.id, 'z', 'right'));
  assert.equal(aheadOf(cur, st, 'Chapter 1'), 'Chapter 2');
  assert.equal(aheadOf(cur, st, 'Chapter 3'), null);
  // Near the test (75%+): every item keeps its share of a 15-question test (2 each for 9 items).
  const st2 = emptyState();
  masterAll(st2, 'Chapter 1');
  const p2 = poolWith(2);
  const n2 = need(cur, st2, p2, 'Chapter 1', s);
  assert.equal(n2.length, 9);
  assert.ok(n2.every((x) => x.n === 1));
  assert.deepEqual(need(cur, st2, poolWith(3), 'Chapter 1', s), []);
  // Advanced: 3 spares, a 20-question test.
  assert.ok(need(cur, emptyState(), empty, 'Chapter 1', { spares: 3 }).every((x) => x.n === 4));
  assert.deepEqual(mastery.normalizeSettings({ typesPerKeyword: 9, spares: 1, testSize: 20, passMark: 85, spacing: '5-8' }), { typesPerKeyword: 4, spares: 2, testSize: 20, passMark: 85, spacing: [5, 8], reviewEvery: 3, reviewSize: 20, reviewPassMark: 80 });
});

// ---------- Pace ----------
test('the pace from the set time: ahead, on track, behind; targets per chapter; none when self-paced', () => {
  const plan = own._test.assignWeeks(outline.chapters, 3, '2027-01-04');
  const spans = spansOf(plan);
  assert.deepEqual(spans.map((x) => [x.label, x.start, x.end]), [['Chapter 1', '2027-01-04', '2027-01-10'], ['Chapter 2', '2027-01-11', '2027-01-17'], ['Chapter 3', '2027-01-18', '2027-01-24']]);
  const st = emptyState();
  assert.equal(paceOf(cur, st, spans, '2027-01-04').status, 'on-track');
  assert.equal(paceOf(cur, st, spans, '2027-01-12').status, 'behind');
  assert.deepEqual(paceOf(cur, st, spans, '2027-01-12').next, { label: 'Chapter 1', title: 'Patient Diagnosing', date: '2027-01-10' });
  masterAll(st, 'Chapter 1');
  st.tests['Chapter 1'] = { passed: '2027-01-05' };
  assert.equal(paceOf(cur, st, spans, '2027-01-05').status, 'ahead');
  assert.equal(paceOf(cur, st, spans, '2027-01-10').status, 'on-track');
  assert.equal(paceOf(cur, st, [], '2027-01-10'), null);
  // The calendar: a target per chapter test, never a lock.
  const targets = own._test.targetsFor(outline.chapters, plan);
  assert.deepEqual(targets.map((x) => [x.title, x.date]), [['Chapter 1 test (target)', '2027-01-10'], ['Chapter 2 test (target)', '2027-01-17'], ['Chapter 3 test (target)', '2027-01-24']]);
  assert.match(targets[0].description, /nothing locks by date/);
});

// ---------- Older made classes ----------
test('a class made before mastery: key terms become keywords (one type); its questions are written fresh for mastery (D5)', () => {
  const old = validateOutline({ chapters: [0, 1, 2].map((i) => ({ title: `Old ${i + 1}`, objectives: objectives(i + 1), keyTerms: ['vector', 'linear combination', 'span', 'basis', 'dimension', 'rank', 'null space', 'pivot'], sections: ['x'] })) }, { ...req, mastery: false }).outline;
  const notes = '## Key terms\n\n- **Vector**: an arrow with length and direction\n- span — every combination of the vectors\n\n## Check yourself';
  const c = mastery.curriculumOf(old, { notesOf: (l) => (l === 'Chapter 1' ? notes : null) });
  assert.equal(c.chapters[0].subchapters.length, 1);
  assert.deepEqual(c.chapters[0].subchapters[0].keywords[0], { id: '1.1.1', term: 'vector', teach: 'an arrow with length and direction', types: ['practice'] });
  assert.equal(c.chapters[0].subchapters[0].keywords[2].teach, 'every combination of the vectors');
  assert.equal(c.chapters[1].subchapters[0].keywords[0].teach, '');
  assert.equal(termDefinitions('no terms here').size, 0);
});

// ---------- Two devices ----------
test('two devices: per class, the copy saved last wins', () => {
  const base = { 'mastery.json': { c1: { _at: '2027-01-02', items: { a: { s: 'n' } }, tests: {} }, c2: { _at: '2027-01-01', items: {}, tests: {} } } };
  const other = { 'mastery.json': { c1: { _at: '2027-01-01', items: { a: { s: 'm' } }, tests: {} }, c2: { _at: '2027-01-03', items: { b: { s: 'm' } }, tests: {} } } };
  const { files, changed } = mergeProgress(base, other);
  assert.equal(changed, true);
  assert.equal(files['mastery.json'].c1.items.a.s, 'n');
  assert.equal(files['mastery.json'].c2.items.b.s, 'm');
});

// ---------- Through the window's calls, on files ----------
test('the window’s calls: map, learn, answers, a top-up request, the test and its result, on a throwaway profile', async () => {
  const requested = [];
  mastery._test.deps.own = () => ({
    list: () => [{ id: 'oc-abc123', courseId: 'course-1', status: 'done', mastery: 1, request: (({ hours, ...r }) => ({ ...r, selfPaced: false, weeks: 3, pacing: 'moderate', start: '2027-01-04', chapters: 3 }))(normalizeRequest({ topic: 'x y' })), outline }],
    notesOf: () => null,
    writingItems: () => false,
    requestItems: (id, labels) => requested.push(...labels),
    _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) },
  });
  mastery._test.deps.now = () => new Date(2027, 0, 5, 9);
  mastery._test.deps.send = () => {};
  // The pool, as ownClass writes it: from the outline, with Chapter 1 written (3 variants each, through cleanQuestion).
  const pool = mastery.poolFor('course-1');
  assert.ok(pool && !pool.migrated);
  const written = mastery.itemsOf(cur, 'Chapter 1').map((i) => ({ item: i.id, variants: [0, 1, 2].map((v) => ({ type: 'mc', q: `About ${i.id}, case ${v}?`, choices: ['right', 'wrong'], answer: 0, explain: 'Because.' })) }));
  written.push({ item: '9.9.9:nope', variants: [{ type: 'mc', q: 'x', choices: ['a', 'b'], answer: 0 }] });
  written[0].variants.push({ type: 'short', q: 'Write about it', answer: 'x' }, { type: 'mc', q: `About ${written[0].item}, case 0?`, choices: ['right', 'wrong'], answer: 0 });
  assert.equal(mastery.addVariants(pool, pool.curriculum, written, study.cleanQuestion), 27);
  mastery.savePool('course-1', pool);
  assert.ok(fs.existsSync(mastery._test.poolFile('course-1')));

  let m = mastery.map('course-1');
  assert.deepEqual(m.chapters.map((c) => [c.label, c.unlocked, c.written, c.total, c.target]), [['Chapter 1', true, true, 9, '2027-01-10'], ['Chapter 2', false, false, 8, '2027-01-17'], ['Chapter 3', false, false, 8, '2027-01-24']]);
  assert.deepEqual(m.next, { kind: 'learn', label: 'Chapter 1', sub: '1.1' });
  assert.equal(m.pace.status, 'on-track');
  assert.equal(mastery.learn('course-1', 'Chapter 2').locked, true);

  // Linear: the chapter starts at its first subchapter (Asthma); Diabetes stays shut until Asthma is mastered.
  const l1 = mastery.learn('course-1', 'Chapter 1');
  assert.equal(l1.sub, '1.1');
  assert.equal(l1.items.length, 4);
  assert.equal(l1.items[0].kw.term, 'Wheeze');
  assert.equal(l1.items[0].typeLabel, 'Recognize');
  assert.match(l1.items[0].kw.teach, /Wheeze is taught here/);
  // Nothing tried yet: every concept is new, so its first question offers "Learn it first" (2026-12-13).
  assert.ok(l1.items.every((i) => i.newConcept === true));
  assert.equal(mastery.learn('course-1', 'Chapter 1', '1.2').locked, true);
  for (const it of l1.items) mastery.answer('course-1', it.id, it.variants[0].k, 'right');
  const l = mastery.learn('course-1', 'Chapter 1');
  assert.equal(l.sub, '1.2');
  assert.equal(l.items.length, 5);
  assert.ok([...l1.items, ...l.items].every((i) => i.variants.length === 3 && i.variants.every((v) => v.item === i.id && v.topic === i.kw.term && v.chapter === 'Chapter 1')));
  // Answer everything right first try, except one "I don't know" and its fresh variant.
  const idk = l.items[0];
  assert.equal(mastery.answer('course-1', idk.id, idk.variants[0].k, 'missed').state, 'f');
  assert.equal(mastery.answer('course-1', idk.id, idk.variants[0].k, 'retry').state, 'f');
  // Its concept is no longer new; the concepts not tried yet still are.
  const again = mastery.learn('course-1', 'Chapter 1');
  assert.ok(again.items.filter((i) => i.kw.id === idk.kw.id).every((i) => !i.newConcept));
  assert.ok(again.items.filter((i) => i.kw.id !== idk.kw.id).every((i) => i.newConcept));
  for (const it of l.items) if (it !== idk) mastery.answer('course-1', it.id, it.variants[0].k, 'right');
  assert.equal(mastery.map('course-1').chapters[0].mastered, 8);
  // (Half way: Chapter 2 is asked for ahead.)
  assert.ok(requested.includes('Chapter 2'));
  assert.equal(mastery.test('course-1', 'Chapter 1').locked, true);
  const r = mastery.answer('course-1', idk.id, idk.variants[1].k, 'right');
  assert.equal(r.testReady, true);
  assert.deepEqual(mastery.more('course-1', [idk.id])[idk.id].map((q) => q.k), [idk.variants[2].k]);
  // The test: with 2 fresh variants left for most items and 1 for one, 15 are there.
  const t = mastery.test('course-1', 'Chapter 1');
  assert.equal(t.questions.length, 15);
  assert.equal(t.passMark, 80);
  assert.ok(t.questions.every((x) => x.kw && x.typeLabel && x.subTitle));
  // (What the results screen needs to open a missed concept's lesson: its id, teaching note and subchapter.)
  assert.ok(t.questions.every((x) => x.kwId === x.item.split(':')[0] && typeof x.teach === 'string' && /^1\.\d$/.test(x.sub)));
  assert.equal(typeof t.code, 'string');
  const res = mastery.testDone('course-1', 'Chapter 1', t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i !== 0 })));
  assert.equal(res.passed, true);
  m = mastery.map('course-1');
  assert.equal(m.chapters[0].test.passed != null, true);
  assert.equal(m.chapters[1].unlocked, true);
  assert.deepEqual(m.next, { kind: 'learn', label: 'Chapter 2', sub: null });
  assert.equal(m.pace.status, 'ahead');
  // Chapter 2 has no questions yet: learning it asks for them (and lists its items, waiting).
  requested.length = 0;
  const l2 = mastery.learn('course-1', 'Chapter 2');
  assert.equal(l2.items.length, 8);
  assert.ok(l2.items.every((i) => !i.variants.length));
  assert.deepEqual(requested, ['Chapter 2']);
  // Nonsense is refused.
  assert.equal(mastery.answer('course-1', '9.9.9:x', 'k', 'right'), null);
  assert.equal(mastery.answer('course-1', '2.1.1:compute', 'k', 'cheat'), null);
  // Removing the class forgets it.
  mastery.forget('course-1');
  assert.equal(fs.existsSync(mastery._test.poolFile('course-1')), false);
  assert.deepEqual(mastery.loadState('course-1').items, {});
});

test('another computer: the path, learning and the test work from the synced pool and progress, with no build there', () => {
  mastery._test.deps.own = () => ({ list: () => [], notesOf: () => null, writingItems: () => false, requestItems: () => assert.fail('only the PC that made the class writes questions'), _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) } });
  const pool = { ...poolWith(3), courseId: 'course-2', title: 'Clinical Medicine', spans: [{ label: 'Chapter 1', start: '2027-01-04', end: '2027-01-10' }] };
  mastery.savePool('course-2', pool);
  const m = mastery.map('course-2');
  assert.equal(m.title, 'Clinical Medicine');
  assert.equal(m.chapters[0].target, '2027-01-10');
  assert.equal(m.buildId, null);
  const l = mastery.learn('course-2', 'Chapter 1', '1.1');
  assert.equal(l.items.length, 4);
  assert.equal(mastery.answer('course-2', l.items[0].id, l.items[0].variants[0].k, 'right').state, 'm');
  assert.equal(mastery.map('course-3'), null);
  mastery.forget('course-2');
});

// ---------- Never waiting on nothing (H2, M3: audit 2026-12-11) ----------
test('another PC: learning says questions are written on the PC that made the class, and asks it when it is the primary', () => {
  const relayed = [];
  const d = mastery._test.deps;
  const was = { own: d.own, primary: d.primary, relay: d.relay, device: d.device };
  d.own = () => ({ list: () => [], notesOf: () => null, writingItems: () => false, requestItems: () => assert.fail('not here'), _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) } });
  d.relay = (r) => (relayed.push(r), { relayed: 'DESKTOP-X', online: true });
  try {
    mastery.savePool('course-4', { ...poolWith(0), courseId: 'course-4', title: 'Made elsewhere', madeOn: { id: 'pc-desk', name: 'DESKTOP-X' } });
    d.primary = () => null;
    const l = mastery.learn('course-4', 'Chapter 1', '1.1');
    assert.ok(l.items.every((i) => !i.variants.length), 'nothing written yet');
    assert.deepEqual(l.write, { can: false, why: 'otherPc', madeOn: 'DESKTOP-X', ask: false, online: false });
    assert.equal(mastery.askMaker('course-4', ['Chapter 1']).asked, false, 'not the primary: nothing to ask');
    assert.equal(relayed.length, 0);
    // The PC that made it is the primary: it can be asked.
    d.primary = () => ({ id: 'pc-desk', name: 'DESKTOP-X', online: true });
    assert.equal(mastery.map('course-4').write.ask, true);
    const r = mastery.askMaker('course-4', ['Chapter 1', 'rm -rf /']);
    assert.equal(r.asked, true);
    assert.deepEqual(relayed, [{ task: 'ownclass-items', arg: 'course-4 Chapter 1' }]);
    // On the PC that made it, the request asks the build for them.
    const asked = [];
    d.own = () => ({ list: () => [{ id: 'oc-made01', courseId: 'course-4', status: 'done', mastery: 1, request: normalizeRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 3 } }), outline }], notesOf: () => null, writingItems: () => false, requestItems: (id, labels) => asked.push(...labels), _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) } });
    assert.equal(mastery.serveAsk('course-4 Chapter 1'), true);
    assert.deepEqual(asked, ['Chapter 1']);
  } finally {
    Object.assign(d, was);
    mastery.forget('course-4');
  }
});

test('no own AI, or the build stopped: the write state says so instead of "writing"', () => {
  const d = mastery._test.deps;
  const wasOwn = d.own;
  const build = { id: 'oc-made02', courseId: 'course-5', status: 'done', mastery: 1, request: normalizeRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 3 } }), outline };
  const ownWith = (b, ai) => () => ({ list: () => [b], notesOf: () => null, writingItems: () => false, requestItems: () => false, _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: ai }) } });
  try {
    d.own = ownWith(build, false);
    assert.deepEqual(mastery.learn('course-5', 'Chapter 1').write, { can: false, why: 'noAi' });
    d.own = ownWith({ ...build, status: 'stopped', error: 'Stopped. Continue to pick up.' }, true);
    assert.deepEqual(mastery.writeState('course-5'), { can: false, why: 'stopped', buildId: 'oc-made02', error: 'Stopped. Continue to pick up.' });
    d.own = ownWith({ ...build, itemError: 'Your key ran out of credit.' }, true);
    assert.deepEqual(mastery.writeState('course-5'), { can: true, writing: false, error: 'Your key ran out of credit.' });
  } finally {
    d.own = wasOwn;
    mastery.forget('course-5');
  }
});

test('a class made before mastery (0.142) whose build stopped: it opens with its real state and Continue, never "still being made" (M3, D5)', () => {
  const d = mastery._test.deps;
  const wasOwn = d.own;
  const old = { id: 'oc-old142', courseId: 'course-6', code: 'MYOLD101', status: 'stopped', error: 'Some chapters’ questions weren’t written. Continue the class to try them again.', request: normalizeRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 3 } }), outline };
  delete old.mastery;
  d.own = () => ({ list: () => [old], notesOf: () => null, writingItems: () => false, requestItems: () => false, _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) } });
  try {
    const m = mastery.map('course-6');
    assert.ok(!m.making, 'not stuck on "still being made"');
    assert.equal(m.migrated, true);
    assert.equal(m.chapters.length, 3);
    assert.ok(m.chapters.every((c) => !c.written), 'its old banks are not used: questions are written fresh for mastery');
    assert.deepEqual(m.write, { can: false, why: 'stopped', buildId: 'oc-old142', error: old.error });
  } finally {
    d.own = wasOwn;
    mastery.forget('course-6');
  }
});
