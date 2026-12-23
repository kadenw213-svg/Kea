// Made classes, retest of 2026-12-13 (round 2): no dead end when a skill runs out of fresh questions, every subchapter
// open after a failed test, and the last failed test kept to go over again from the class page.
//   - The session used to end on "new questions are written by your own AI… Kea Plus" once one skill had used its ~3
//     questions (mastering, the test, the re-practice), even while other missed skills had questions left, and the
//     chapter test could never reopen without own AI (ux-r1 30-practice.png).
//   - After a failed test the second subchapter showed a lock at "12 of 15" (ux-r1 28-after-fail.png).
//   - The failed test's review couldn't be reopened after leaving it.
// No AI is called. Run: node --test test/scholar/mastery-reuse.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createBatch } from '../../packs/school/lib/masteryQueue.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-mastery-reuse-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const mastery = require('../../packs/school/main/mastery.cjs');
const own = require('../../packs/school/main/ownClass.cjs');
const { record, emptyState, openSubs, pickTest, gradeTest, reuseOf, unused, stateOf } = mastery._test;
const { validateOutline, normalizeRequest } = own._test;

const teach = (t) => `${t} is taught here in plain words. It works like this, step by step, with one short example. The usual mistake is to confuse it with a neighbouring idea, so check the defining feature first.`;
const objectives = (n) => Array.from({ length: 6 }, (_, i) => (i === 0 && n > 1 ? `Recall Chapter ${n - 1} and build on it` : `Objective ${n}.${i + 1}`));
const kw = (term, types) => ({ term, types, teach: teach(term) });
const OUTLINE = {
  title: 'Field assessment',
  level: 'Professional',
  chapters: [
    {
      title: 'Anatomy',
      summary: 'Breathing and circulation.',
      sections: ['1.1 Breathing', '1.2 Circulation'],
      objectives: objectives(1),
      subchapters: [
        { title: 'Breathing', keywords: [kw('Airway', ['identify', 'explain']), kw('Alveoli', ['explain', 'apply'])] },
        { title: 'Circulation', keywords: [kw('Preload', ['explain', 'apply']), kw('Perfusion', ['identify', 'case'])] },
      ],
      hours: 6,
    },
    { title: 'Scene', summary: 'Scene size-up.', sections: ['2.1 Scene'], objectives: objectives(2), keywords: [kw('Hazard', ['identify', 'apply']), kw('Triage', ['explain', 'apply'])], hours: 4 },
  ],
};
const req = (({ hours, ...r }) => ({ ...r, chapters: 2 }))(normalizeRequest({ topic: 'Field assessment' }));
const outline = validateOutline(OUTLINE, req).outline;
const cur = mastery.curriculumOf(outline);
/** Three questions per item, as a class gets them (one to master, spares). */
const poolWith = (n) => {
  const variants = {};
  for (const i of mastery.itemsOf(cur)) variants[i.id] = Array.from({ length: n }, (_, v) => ({ k: `${i.id}#${v}`, type: 'mc', q: `${i.id} question ${v}`, choices: ['right', 'wrong', 'other'], answer: 0, item: i.id }));
  return { courseId: 'c-reuse', curriculum: cur, settings: mastery.normalizeSettings({}), variants };
};

// ---------- The batch ----------
test('a batch out of fresh questions: every other skill first; then, only when asked to, a question seen longest ago', () => {
  // it0 has one fresh question and two seen before (oldest first); it1 and it2 have fresh ones.
  const items = [
    { id: 'it0', state: 'f', variants: [{ k: 'it0#2' }], reuse: [{ k: 'it0#0' }, { k: 'it0#1' }] },
    { id: 'it1', state: 'n', variants: [{ k: 'it1#0' }, { k: 'it1#1' }] },
    { id: 'it2', state: 'n', variants: [{ k: 'it2#0' }] },
  ];
  const b = createBatch(items, { spacing: [3, 3], rand: () => 0 });
  const t0 = b.next();
  assert.equal(t0.q.k, 'it0#2');
  assert.equal(t0.reused, false);
  b.answer('missed'); // it0 is now out of fresh questions
  // The others come first, never a reused question while they last.
  const order = [];
  for (let t; (t = b.next()); ) {
    order.push(t.q.k);
    assert.equal(t.reused, false);
    b.answer('right');
  }
  assert.deepEqual(order, ['it1#0', 'it2#0']);
  // Nothing fresh left: without `reuse` it waits (new ones may be written); with it, it0's oldest question comes back.
  assert.deepEqual(b.waiting(), ['it0']);
  assert.equal(b.done(), false);
  const r = b.next({ reuse: true });
  assert.equal(r.item.id, 'it0');
  assert.equal(r.reused, true);
  assert.equal(r.q.k, 'it0#0', 'the one seen longest ago');
  assert.equal(r.counts, true, 'seen in an earlier session: a right answer counts');
  assert.equal(r.again, true);
  b.answer('right');
  assert.ok(b.done());
  assert.deepEqual(b.mastered().sort(), ['it0', 'it1', 'it2']);
});

test('a reused question asked again a moment after it was shown here does not count; after a few others it does', () => {
  // One skill left with a single question (its only one), missed: it comes back, but straight away it can't count.
  const b = createBatch([{ id: 'x', state: 'n', variants: [{ k: 'x#0' }] }], { spacing: [3, 6], rand: () => 0 });
  assert.equal(b.next().q.k, 'x#0');
  b.answer('missed');
  assert.equal(b.next(), null);
  const again = b.next({ reuse: true });
  assert.equal(again.q.k, 'x#0');
  assert.equal(again.counts, false, 'the lesson’s answer remembered, not recall');
  // Two skills: the missed one's question seen 3 answers ago counts.
  const c = createBatch(
    [
      { id: 'a', state: 'n', variants: [{ k: 'a#0' }] },
      { id: 'b', state: 'n', variants: [{ k: 'b#0' }, { k: 'b#1' }, { k: 'b#2' }, { k: 'b#3' }] },
    ],
    { spacing: [3, 3], rand: () => 0 }
  );
  assert.equal(c.next().item.id, 'a');
  c.answer('missed');
  for (let i = 0; i < 3; i++) {
    const t = c.next();
    assert.equal(t.item.id, 'b');
    c.answer(i < 2 ? 'missed' : 'right');
  }
  // a: due again, no fresh question; b: missed twice and fresh ones left — b's fresh first, then a's reused one.
  const seen = [];
  for (let t; (t = c.next({ reuse: true })); ) {
    seen.push([t.item.id, t.reused, t.counts]);
    c.answer('right');
  }
  assert.deepEqual(seen.at(-1), ['a', true, true]);
  assert.ok(seen.slice(0, -1).every(([id, reused]) => id === 'b' && !reused));
  assert.ok(c.done());
});

test('an item never written at all still waits (nothing to reuse), so the screen can say why', () => {
  const b = createBatch([{ id: 'y', state: 'n', variants: [], reuse: [] }]);
  assert.equal(b.next({ reuse: true }), null);
  assert.deepEqual(b.waiting(), ['y']);
  assert.equal(b.done(), false);
});

// ---------- The state: order seen, subchapters after a test ----------
test('used questions are kept in the order last seen; reuseOf gives the oldest first', () => {
  const st = emptyState();
  const pool = poolWith(3);
  const id = '1.1.1:identify';
  record(st, id, `${id}#0`, 'right');
  record(st, id, `${id}#1`, 'missed');
  record(st, id, `${id}#2`, 'missed');
  assert.deepEqual(unused(pool, st, id), []);
  assert.deepEqual(reuseOf(pool, st, id).map((q) => q.k), [`${id}#0`, `${id}#1`, `${id}#2`]);
  // Asked again and right: it masters, and moves to the end (seen most recently).
  record(st, id, `${id}#0`, 'right');
  assert.equal(stateOf(st, id), 'm');
  assert.deepEqual(reuseOf(pool, st, id).map((q) => q.k), [`${id}#1`, `${id}#2`, `${id}#0`]);
});

test('after a failed test every subchapter stays open, and a session covers every skill the test sent back', () => {
  const d = mastery._test.deps;
  const was = d.own;
  d.own = () => ({ list: () => [], notesOf: () => null, writingItems: () => false, requestItems: () => {}, _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: false }) } });
  try {
    const pool = poolWith(3);
    mastery.savePool('c-reuse', pool);
    const st = emptyState();
    for (const i of mastery.itemsOf(cur, 'Chapter 1')) record(st, i.id, `${i.id}#0`, 'right');
    // The test misses one skill in each subchapter (60%: a fail).
    const t = pickTest(cur, st, pool, 'Chapter 1', 8, () => 0.5);
    assert.equal(t.short, 0);
    const miss = new Set(['1.1.1:identify', '1.2.1:explain']);
    gradeTest(cur, st, 'Chapter 1', t.questions.map((x) => ({ item: x.item, k: x.q.k, right: !miss.has(x.item) })), 80);
    assert.deepEqual([...openSubs(cur, st, 'Chapter 1')], ['1.1', '1.2'], 'Circulation is not locked by a miss in Breathing');
    let all = {};
    try {
      all = JSON.parse(fs.readFileSync(mastery._test.stateFile(), 'utf8'));
    } catch {}
    all['c-reuse'] = st;
    fs.writeFileSync(mastery._test.stateFile(), JSON.stringify(all));
    // Breathing's session also brings Circulation's sent-back skill, after its own.
    const l = mastery.learn('c-reuse', 'Chapter 1', '1.1');
    assert.deepEqual(l.items.map((i) => i.id), ['1.1.1:identify', '1.2.1:explain']);
    assert.ok(l.items.every((i) => Array.isArray(i.reuse) && i.reuse.length >= 2), 'each comes with the questions it has seen, for when it runs out');
    // The map: no lock on Circulation.
    const m = mastery.map('c-reuse');
    assert.ok(m.chapters[0].subchapters.every((s) => s.open));
  } finally {
    d.own = was;
    mastery.forget('c-reuse');
  }
});

// ---------- The test with no own AI ----------
test('the chapter test opens without own AI: short of fresh questions, the rest are ones seen longest ago', () => {
  const d = mastery._test.deps;
  const was = d.own;
  const build = { id: 'oc-reuse1', courseId: 'c-test', status: 'done', mastery: 1, request: normalizeRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 2 } }), outline };
  const asked = [];
  const ownWith = (ai) => () => ({ list: () => [build], notesOf: () => null, writingItems: () => false, requestItems: (id, l) => asked.push(...l), _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: ai }) } });
  try {
    d.own = ownWith(false);
    const pool = mastery.poolFor('c-test');
    Object.assign(pool.variants, poolWith(2).variants);
    mastery.savePool('c-test', pool);
    // Every item mastered with one question and the other one used too: nothing fresh is left anywhere.
    for (const i of mastery.itemsOf(cur, 'Chapter 1')) {
      mastery.answer('c-test', i.id, `${i.id}#0`, 'missed');
      mastery.answer('c-test', i.id, `${i.id}#1`, 'right');
    }
    const t = mastery.test('c-test', 'Chapter 1');
    assert.ok(t.questions, 'the test opens instead of waiting on writing that can’t happen');
    assert.equal(t.questions.length, 15);
    assert.equal(new Set(t.questions.map((x) => x.q.k)).size, 15, 'no question twice in one test');
    assert.equal(new Set(t.questions.map((x) => x.item)).size, 8, 'every skill');
    // With own AI it still waits for fresh ones, as before.
    d.own = ownWith(true);
    const w = mastery.test('c-test', 'Chapter 1');
    assert.equal(w.writing, true);
    assert.ok(asked.includes('Chapter 1'));
  } finally {
    d.own = was;
    mastery.forget('c-test');
  }
});

// ---------- Go over the last test ----------
test('the last failed test is kept (questions and answers in words) to go over again; only the latest try; gone once passed', () => {
  const d = mastery._test.deps;
  const was = { own: d.own, send: d.send };
  const build = { id: 'oc-reuse2', courseId: 'c-last', status: 'done', mastery: 1, request: normalizeRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 2 } }), outline };
  d.own = () => ({ list: () => [build], notesOf: () => null, writingItems: () => false, requestItems: () => {}, _test: { assignWeeks: own._test.assignWeeks, aiFor: () => ({ ok: true }) } });
  d.send = () => {};
  try {
    const pool = mastery.poolFor('c-last');
    Object.assign(pool.variants, poolWith(10).variants);
    mastery.savePool('c-last', pool);
    const master = () => {
      for (const i of mastery.itemsOf(cur, 'Chapter 1')) {
        if (stateOf(mastery.loadState('c-last'), i.id) === 'm') continue;
        mastery.answer('c-last', i.id, mastery.more('c-last', [i.id])[i.id][0].k, 'right');
      }
    };
    master();
    assert.equal(mastery.map('c-last').chapters[0].test.goOver, null, 'no test taken yet');
    const take = (rightFrom) => {
      const t = mastery.test('c-last', 'Chapter 1');
      return mastery.testDone('c-last', 'Chapter 1', t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: i >= rightFrom, y: i >= rightFrom ? 'right' : 'wrong' })));
    };
    const r1 = take(5);
    assert.equal(r1.passed, false);
    let g = mastery.map('c-last').chapters[0].test.goOver;
    assert.equal(g.questions.length, 15);
    assert.deepEqual(g.rights.filter((x) => !x).length, 5);
    assert.deepEqual(g.yours.slice(0, 5), ['wrong', 'wrong', 'wrong', 'wrong', 'wrong']);
    assert.equal(g.result.pct, 67);
    assert.equal(g.result.passed, false);
    assert.deepEqual(g.result.missed.sort(), r1.missed.sort());
    assert.ok(g.questions.every((x) => x.kw && x.q && x.q.q));
    // A second failed try replaces it; only the latest keeps its answers.
    master();
    take(4);
    const st = mastery.loadState('c-last');
    assert.equal(st.tests['Chapter 1'].tries.length, 2);
    assert.equal(st.tests['Chapter 1'].tries[0].qs, undefined);
    assert.equal(st.tests['Chapter 1'].tries[1].qs.length, 15);
    g = mastery.map('c-last').chapters[0].test.goOver;
    assert.equal(g.result.pct, 73);
    // Passed: nothing to go over.
    master();
    assert.equal(take(0).passed, true);
    assert.equal(mastery.map('c-last').chapters[0].test.goOver, null);
  } finally {
    Object.assign(d, was);
    mastery.forget('c-last');
  }
});
