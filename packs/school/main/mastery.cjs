// Since Kea 0.174 a made class is studied through madeStudy.cjs (the same engine as a real class). From this file it
// still uses the curriculum (curriculumOf), the settings, and the saved state, which now also holds `made`; the learn,
// answer and test functions below are no longer opened by the app.
//
// Made-by-you classes study by mastery (owner, 2026-12-08; Kea Suite memory/mastery-classes.md). Real school classes
// keep ordinary Study; this is only for classes made with "Make your own class" (ownClass.cjs).
//
//   The curriculum: chapters in learning order, each with subchapters (a chapter without any has one, implicit), each
//   with CONCEPTS (a teachable idea from the outline: never a vocabulary or spelling drill), each concept with 2–4
//   question kinds chosen to fit the subject (math: compute; medicine: recognize, next step, case...). One concept × one
//   kind is an ITEM: the unit of mastery. (Concepts are stored as `keywords` and items carry `kw`: the names 0.145 used,
//   kept so classes made then keep working.)
//   Linear (owner, 2026-12-08: "make them complete them in a linear order"): no skipping or testing out. Subchapters open
//   in order (the next one when the one before it is 100% mastered), and within a subchapter a concept's questions come
//   only after the concepts it builds on have been asked (the outline's `needs`, else the concept before it), and a
//   concept's later kinds after its first. Starting a chapter lands on its first unfinished subchapter.
//   Variants: each item has several questions written for it (genuinely different questions on the same thing; for
//   math, the same kind of problem with new numbers), written to the practice banks' standard (kea-practice). A variant
//   is asked once while there are fresh ones; an item out of fresh ones that can't get more here (no own AI) is asked
//   again with the one seen longest ago (reuseOf, 2026-12-13 retest), after every other skill, instead of a dead end.
//   Mastered: a variant answered right on the first try, without "I don't know". A miss (wrong pick or "I don't know")
//   never reveals the answer, opens the Teach panel on the concept, and marks the item "needs a fresh variant": a new
//   variant, later in the same batch, answered right first try, masters it. A right answer after a miss never counts
//   (it marks the item "assisted": yellow on the bar).
//   Chapter test: when every item of every subchapter is mastered, a cumulative test (15 questions, 80% to pass; both
//   in Advanced) from fresh variants unlocks the next chapter. A fail sends back only what was missed (2026-12-13,
//   usability review: wiping whole subchapters at 73% taught nothing and felt like a punishment): each missed item
//   needs a fresh variant again (red: "missed on a test"); everything else keeps its progress.
//   Cumulative review (owner, 2026-12-08): after every 3rd chapter (Advanced: every 2–5, or off) a review exam over
//   every chapter so far (20 fresh questions, older chapters weighted more, 80% to continue) must be passed before the
//   next chapter opens. A fail wipes nothing: each missed item goes back to "needs a fresh variant" in its own chapter;
//   once those are mastered again the review opens again, with fresh questions.
//   The set time gives a pace (ahead / on track / behind) and calendar targets; nothing locks by date.
//
// The bar (four parts per chapter and subchapter, Mastery.tsx): mastered, learning (a practice miss or "I don't know":
// the normal way to learn, so a calm colour, never red; since 2026-12-13), missed on a test or review (`t`), not tried.
//
// Files (profile `study/`, synced to the person's other devices like the rest of study progress):
//   mastery.json               { [courseId]: { _at, items: { [itemId]: { s: 'm'|'f'|'n', a?: 1, used: [variant key] } },
//                                 tests: { [chapter label]: { passed, best, tries: [{ at, score, total, missed, reset,
//                                   qs?, passMark? }] } },   (qs: the latest try's questions and answers, lastTestOf)
//                                 reviews: { [review id]: { passed, best, tries: [{ at, score, total, missed }] } } } }
//                              (merged by studyMerge.cjs: the copy saved last wins, per class)
//   sets/mastery-<course>.json { courseId, code, curriculum, settings, variants: { [itemId]: [question] }, migrated? }
//                              (the questions, written on the PC by ownClass.cjs; each question is in Kea's study-set
//                              format with `item` and `kw`)
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- Settings (Make your own class → Advanced) ----------
const DEFAULTS = { typesPerKeyword: 3, spares: 2, testSize: 15, passMark: 80, spacing: [3, 6], reviewEvery: 3, reviewSize: 20, reviewPassMark: 80 };
const SPACINGS = { '2-4': [2, 4], '3-6': [3, 6], '5-8': [5, 8] };
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== '' && v != null ? Math.max(lo, Math.min(hi, n)) : dflt;
};
/** The mastery settings, checked, with defaults filled in. `reviewEvery` 0 (or "off") turns cumulative reviews off. */
function normalizeSettings(a = {}) {
  a = a && typeof a === 'object' ? a : {};
  const sp = Array.isArray(a.spacing) ? a.spacing : SPACINGS[a.spacing] || DEFAULTS.spacing;
  const lo = clampInt(sp[0], 1, 10, 3);
  const off = a.reviewEvery === 0 || a.reviewEvery === '0' || a.reviewEvery === 'off' || a.reviewEvery === false;
  return {
    typesPerKeyword: clampInt(a.typesPerKeyword, 2, 4, DEFAULTS.typesPerKeyword),
    spares: clampInt(a.spares, 2, 3, DEFAULTS.spares),
    testSize: clampInt(a.testSize, 5, 30, DEFAULTS.testSize),
    passMark: clampInt(a.passMark, 50, 100, DEFAULTS.passMark),
    spacing: [lo, Math.max(lo, clampInt(sp[1], 1, 12, 6))],
    reviewEvery: off ? 0 : clampInt(a.reviewEvery, 2, 5, DEFAULTS.reviewEvery),
    reviewSize: clampInt(a.reviewSize, 10, 40, DEFAULTS.reviewSize),
    reviewPassMark: clampInt(a.reviewPassMark, 50, 100, DEFAULTS.reviewPassMark),
  };
}

// ---------- Question kinds ----------
const TYPE_LABELS = {
  define: 'Define',
  explain: 'Explain',
  apply: 'Apply',
  compute: 'Compute',
  solve: 'Solve',
  identify: 'Identify',
  predict: 'Predict',
  compare: 'Compare',
  classify: 'Classify',
  interpret: 'Interpret',
  recognize: 'Recognize',
  'next-step': 'Choose the next step',
  case: 'Case vignette',
  cause: 'Cause',
  significance: 'Significance',
  sequence: 'Sequence',
  translate: 'Translate',
  'fill-in': 'Fill in',
  'in-context': 'Use in context',
  spot: 'Spot it in an example',
  practice: 'Practice',
};
const typeSlug = (t) => String(t ?? '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
const typeLabel = (t) => TYPE_LABELS[t] || (t ? t[0].toUpperCase() + t.slice(1).replace(/-/g, ' ') : 'Practice');
// (The question formats a mastery item can use: each answered and graded in Kea, with nothing to mark by hand.)
const FORMATS = new Set(['mc', 'multi', 'tf', 'num', 'blank']);

// ---------- The curriculum ----------
const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

/**
 * The curriculum from a made class's outline (ownClass validateOutline): every chapter with its subchapters (one
 * implicit subchapter when it has none), every concept with its id, teaching note, kinds and what it builds on (`after`:
 * earlier concepts' ids in the same chapter; left out when the outline didn't say, which means the concept before it).
 * An outline from before mastery (key terms only) gets one kind per term, "practice", and the teaching notes found in
 * the chapter notes the AI wrote for such a class then (ownClass.notesOf: kept on disk, never shown; since 2026-12-11
 * no class gets chapter notes, so this is their only use: they feed the Teach panel).
 */
function curriculumOf(outline, { notesOf = () => null } = {}) {
  const chapters = (outline?.chapters || []).map((c, ci) => {
    const n = ci + 1;
    const legacy = !(c.subchapters || []).length && !(c.keywords || []).length;
    const defs = legacy ? termDefinitions(notesOf(c.label) || '') : new Map();
    const rawSubs = (c.subchapters || []).length
      ? c.subchapters
      : [{ title: c.title, implicit: true, keywords: legacy ? (c.keyTerms || []).map((term) => ({ term, teach: defs.get(String(term).toLowerCase()) || '', types: ['practice'] })) : c.keywords }];
    // (Terms to ids across the whole chapter, so a concept can build on one in an earlier subchapter.)
    const ids = new Map();
    const subchapters = rawSubs.map((s, si) => {
      const id = `${n}.${si + 1}`;
      return {
        id,
        title: text(s.title, 140) || c.title,
        ...(s.implicit ? { implicit: true } : {}),
        keywords: (s.keywords || []).map((k, ki) => {
          const kid = `${id}.${ki + 1}`;
          const after = Array.isArray(k.needs) ? [...new Set(k.needs.map((t) => ids.get(String(t).toLowerCase())).filter(Boolean))] : null;
          ids.set(text(k.term, 120).toLowerCase(), kid);
          return { id: kid, term: text(k.term, 120), teach: text(k.teach, 2000), types: (k.types || []).length ? k.types : ['practice'], ...(after ? { after } : {}) };
        }),
      };
    });
    return { label: c.label || `Chapter ${n}`, title: c.title, summary: c.summary || '', subchapters };
  });
  return { title: outline?.title || '', chapters };
}

/** "- **Term**: what it means" lines from a chapter's notes ("## Key terms"): { term → definition }. */
function termDefinitions(md) {
  const out = new Map();
  const at = String(md).search(/^##\s*Key terms/im);
  if (at < 0) return out;
  const part = String(md).slice(at).split(/\n##\s/)[0];
  for (const line of part.split('\n')) {
    const m = /^\s*[-*]\s*(?:\*\*)?([^*:—–]+?)(?:\*\*)?\s*[:—–]\s*(.+)$/.exec(line);
    if (m) out.set(m[1].trim().toLowerCase(), m[2].trim());
  }
  return out;
}

/** Every item of the curriculum, in learning order: { id, label, sub, kw, type, first } (`first`: the concept's first kind). */
function itemsOf(cur, label = null, subId = null) {
  const out = [];
  for (const c of cur.chapters)
    if (!label || c.label === label)
      for (const s of c.subchapters)
        if (!subId || s.id === subId) for (const k of s.keywords) k.types.forEach((t, ti) => out.push({ id: `${k.id}:${t}`, label: c.label, sub: s.id, kw: k.id, type: t, first: ti === 0 }));
  return out;
}
const chapterOf = (cur, label) => cur.chapters.find((c) => c.label === label) || null;
const keywordOf = (cur, kwId) => {
  for (const c of cur.chapters) for (const s of c.subchapters) for (const k of s.keywords) if (k.id === kwId) return k;
  return null;
};
const subOf = (cur, subId) => {
  for (const c of cur.chapters) for (const s of c.subchapters) if (s.id === subId) return s;
  return null;
};
/** The concepts a concept builds on: the outline's `needs`, else the concept before it in its subchapter. */
function afterOf(cur, kwId) {
  const k = keywordOf(cur, kwId);
  if (!k) return [];
  if (Array.isArray(k.after)) return k.after;
  const s = subOf(cur, kwId.split('.').slice(0, 2).join('.'));
  const i = s ? s.keywords.findIndex((x) => x.id === kwId) : -1;
  return i > 0 ? [s.keywords[i - 1].id] : [];
}
const labelOfItem = (id) => `Chapter ${String(id).split('.')[0]}`;
const subOfItem = (id) => String(id).split(':')[0].split('.').slice(0, 2).join('.');

// ---------- State (pure) ----------
const emptyState = () => ({ items: {}, tests: {}, reviews: {} });
const normState = (s) => ({ ...(s && typeof s === 'object' ? s : {}), items: { ...(s?.items || {}) }, tests: { ...(s?.tests || {}) }, reviews: { ...(s?.reviews || {}) } });
/** An item's state: 'm' mastered, 'f' needs a fresh variant (missed), 'n' not tried (or reset by a failed test). */
const stateOf = (st, id) => st.items[id]?.s || 'n';
const usedOf = (st, id) => new Set(st.items[id]?.used || []);
/**
 * Note a variant as just seen: `used` is kept in the order last seen (oldest first), so a question asked again (reuse,
 * below) moves to the end. Mutates and returns the list.
 */
function seen(used, k) {
  if (!k) return used;
  const at = used.indexOf(k);
  if (at >= 0) used.splice(at, 1);
  used.push(k);
  return used;
}
/**
 * An item's part of the bar: 'm' mastered, 'a' learning (missed or "I don't know" in practice, found with the lesson's
 * help or not: being learned, not failed), 'x' missed on a chapter test or review (`t`) and not mastered again since,
 * 'n' not tried. (Before 2026-12-13 'a' meant only "found with help" and every other miss was red; the review found a
 * red bar after "I don't know" read as failing.)
 */
const markOf = (st, id) => {
  const it = st.items[id];
  if (!it || !it.s || it.s === 'n') return 'n';
  if (it.s === 'm') return 'm';
  return it.t ? 'x' : 'a';
};
/** The four counts over some items: { m, a, x, n }. */
function marksOf(cur, st, label = null, subId = null, items = null) {
  const out = { m: 0, a: 0, x: 0, n: 0 };
  for (const i of items || itemsOf(cur, label, subId)) out[markOf(st, i.id)]++;
  return out;
}

/**
 * One answer to a variant: 'right' (first try, no "I don't know"), 'missed' (a wrong pick or "I don't know"), or
 * 'retry' (right after a miss: never counts, but marks the item assisted). The variant is used either way. Returns the
 * item's new state.
 */
function record(st, id, k, outcome) {
  const was = st.items[id];
  const it = (st.items[id] = { s: stateOf(st, id), used: [...usedOf(st, id)] });
  if (was?.a) it.a = 1;
  seen(it.used, k);
  if (outcome === 'right') (it.s = 'm'), delete it.a;
  else if (outcome === 'missed') (it.s = 'f'), delete it.a;
  else if (outcome === 'retry' && it.s === 'f') it.a = 1;
  return it.s;
}

/** Mastered of total, for a chapter or one subchapter: { mastered, total, pct (0..1) }. */
function progressOf(cur, st, label, subId = null) {
  const items = itemsOf(cur, label, subId);
  const mastered = items.filter((i) => stateOf(st, i.id) === 'm').length;
  return { mastered, total: items.length, pct: items.length ? mastered / items.length : 0 };
}

// ---------- Cumulative reviews ----------
/** The class's cumulative reviews: [{ id, n, title, after, chapters }], one after every `reviewEvery` chapters. */
function reviewsOf(cur, settings) {
  const every = normalizeSettings(settings).reviewEvery;
  if (!every) return [];
  const out = [];
  for (let upto = every, n = 1; upto <= cur.chapters.length; upto += every, n++) {
    const chapters = cur.chapters.slice(0, upto).map((c) => c.label);
    out.push({ id: `Review ${n}`, n, title: `Cumulative review ${n}`, after: chapters[chapters.length - 1], chapters });
  }
  return out;
}
const reviewAfter = (cur, settings, label) => reviewsOf(cur, settings).find((r) => r.after === label) || null;
const reviewById = (cur, settings, id) => reviewsOf(cur, settings).find((r) => r.id === id) || null;
/** Any of a chapter's items tried, or its test taken: begun before a review gate was added in front of it (0.145). */
const begun = (cur, st, label) => itemsOf(cur, label).some((i) => stateOf(st, i.id) !== 'n') || !!st.tests[label]?.tries?.length;

/**
 * Whether a chapter is open: the first one; or the one before it passed its test and, when a cumulative review sits
 * between them, the review passed too. (A chapter already begun before reviews existed stays open.)
 */
function unlocked(cur, st, label, settings = {}) {
  const i = cur.chapters.findIndex((c) => c.label === label);
  if (i <= 0) return i === 0;
  const prev = cur.chapters[i - 1].label;
  if (!st.tests[prev]?.passed) return false;
  const r = reviewAfter(cur, settings, prev);
  if (r && !st.reviews?.[r.id]?.passed) return begun(cur, st, label);
  return true;
}
/** Whether a chapter's test is open: the chapter is open, every item mastered, and the test not passed yet. */
const testReady = (cur, st, label, settings = {}) => unlocked(cur, st, label, settings) && !st.tests[label]?.passed && progressOf(cur, st, label).pct === 1;
/** Whether a review is open: its last chapter's test passed, every item it covers mastered, and not passed yet. */
function reviewReady(cur, st, r, settings = {}) {
  if (!r || st.reviews?.[r.id]?.passed) return false;
  if (!st.tests[r.after]?.passed || !unlocked(cur, st, r.after, settings)) return false;
  return r.chapters.every((l) => progressOf(cur, st, l).pct === 1);
}

/**
 * Which subchapters of a chapter are open: in order, each once every one before it is 100% mastered. (A subchapter a
 * failed test or review sent back is open again as soon as the ones before it are done.) Set of ids.
 */
function openSubs(cur, st, label) {
  const ch = chapterOf(cur, label);
  const out = new Set();
  if (!ch) return out;
  // (Once the chapter's test has been taken, every subchapter was 100% mastered: a failed test's misses never lock a
  // subchapter again. Before 2026-12-13 a miss in the first one locked the second, which had misses of its own to
  // practise: retest, ux-r1 28-after-fail.)
  if (testTaken(st, label)) return new Set(ch.subchapters.map((s) => s.id));
  for (const s of ch.subchapters) {
    out.add(s.id);
    if (progressOf(cur, st, label, s.id).pct < 1) break;
  }
  return out;
}
/** The chapter's test was taken at least once (or passed). */
const testTaken = (st, label) => !!(st.tests[label]?.passed || st.tests[label]?.tries?.length);
/** The first subchapter not fully mastered (where starting the chapter lands), or null when all are. */
const firstUnfinished = (cur, st, label) => chapterOf(cur, label)?.subchapters.find((s) => progressOf(cur, st, label, s.id).pct < 1) || null;

/** An item's questions not asked yet. */
const unused = (pool, st, id) => {
  const used = usedOf(st, id);
  return (pool?.variants?.[id] || []).filter((q) => !used.has(q.k));
};
/**
 * An item's questions already asked, the one seen longest ago first: what's asked again when it's out of fresh ones
 * and none can be written here (2026-12-13 retest: the last skill of a subchapter used to end the session on "new
 * questions are written by your own AI"). Asked again with its choices shuffled, a right answer still masters it: it
 * was seen a while ago (at least a few questions back, masteryQueue.ts), so getting it right is recall, not the lesson
 * just read. ("Right straight after the lesson doesn't count" is the retry on the same question, and stays.)
 */
const reuseOf = (pool, st, id) => {
  const byK = new Map((pool?.variants?.[id] || []).map((q) => [q.k, q]));
  return (st.items[id]?.used || []).map((k) => byK.get(k)).filter(Boolean);
};

// ---------- The chapter test ----------
const shuffler = (rand) => (a) => {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};
/**
 * The test's questions: `size` fresh variants spread over the chapter's subchapters, concepts and kinds (round robin,
 * shuffled within each), one per item while there are enough items, then a second variant of an item. { questions:
 * [{ item, q }], short } — `short` is how many more fresh variants are needed (written in the background first).
 */
function pickTest(cur, st, pool, label, size, rand = Math.random, { reuse = false } = {}) {
  const ch = chapterOf(cur, label);
  if (!ch) return { questions: [], short: size };
  const shuffle = shuffler(rand);
  // (Per subchapter: its items, concepts interleaved, so a test touches as many concepts as it can.)
  const lists = ch.subchapters.map((s) => {
    const byKw = s.keywords.map((k) => shuffle(k.types.map((t) => `${k.id}:${t}`)));
    const order = [];
    for (const kws = shuffle(byKw); kws.some((l) => l.length); ) for (const l of kws) if (l.length) order.push(l.shift());
    return order;
  });
  const out = [];
  const taken = new Map();
  for (let pass = 0; pass < 4 && out.length < size; pass++) {
    const queues = lists.map((l) => [...l]);
    while (out.length < size && queues.some((q) => q.length))
      for (const q of queues) {
        if (out.length >= size || !q.length) continue;
        const id = q.shift();
        const fresh = unused(pool, st, id).filter((v) => !(taken.get(id) || []).includes(v.k));
        if ((taken.get(id) || []).length !== pass || !fresh.length) continue;
        taken.set(id, [...(taken.get(id) || []), fresh[0].k]);
        out.push({ item: id, q: fresh[0] });
      }
  }
  // (No fresh ones to be had here, `reuse`: the rest from questions seen before, the ones seen longest ago first, over
  // as many items as it can. A whole test from seen questions beats a test that never opens.)
  if (reuse && out.length < size) {
    const inTest = new Set(out.map((x) => x.q.k));
    const queues = lists.map((l) => [...l]);
    for (let pass = 0; pass < 4 && out.length < size; pass++)
      for (const l of queues)
        for (const id of l) {
          if (out.length >= size) break;
          const q = reuseOf(pool, st, id).find((v) => !inTest.has(v.k));
          if (!q || (taken.get(id) || []).length > pass) continue;
          inTest.add(q.k);
          taken.set(id, [...(taken.get(id) || []), q.k]);
          out.push({ item: id, q });
        }
  }
  return { questions: shuffle(out), short: Math.max(0, size - out.length) };
}

/**
 * A finished test: `results` [{ item, k, right }]. Every variant is used. 80% (passMark) or better passes and opens the
 * next chapter (or its cumulative review). Otherwise only what was missed goes back: each missed item needs a fresh
 * variant again (red, "missed on a test"); every other item keeps its progress (2026-12-13: no more whole subchapters
 * back to 0%). `reset` lists the subchapters with something to practise again, `kept` the rest, `back` the items.
 * Returns what the results screen says.
 */
function gradeTest(cur, st, label, results, passMark, at = new Date().toISOString()) {
  const ch = chapterOf(cur, label);
  const total = results.length;
  const score = results.filter((r) => r.right).length;
  const pct = total ? Math.round((score / total) * 100) : 0;
  const passed = total > 0 && pct >= passMark;
  for (const r of results) {
    const it = (st.items[r.item] = { ...(st.items[r.item] || {}), s: stateOf(st, r.item), used: [...usedOf(st, r.item)] });
    seen(it.used, r.k);
  }
  const missedItems = results.filter((r) => !r.right).map((r) => r.item);
  const missedSubs = [...new Set(missedItems.map(subOfItem))];
  const reset = [];
  if (!passed && ch) {
    for (const s of ch.subchapters) if (missedSubs.includes(s.id)) reset.push(s.id);
    for (const id of new Set(missedItems)) {
      st.items[id].s = 'f';
      st.items[id].t = 1;
      delete st.items[id].a;
    }
  }
  const t = (st.tests[label] = { ...(st.tests[label] || {}), tries: [...(st.tests[label]?.tries || [])] });
  t.tries.push({ at, score, total, missed: missedItems, reset });
  t.tries = t.tries.slice(-20);
  t.best = Math.max(t.best || 0, pct);
  if (passed) t.passed = at;
  const kwTerm = (id) => keywordOf(cur, id.split(':')[0])?.term || id;
  return {
    label,
    score,
    total,
    pct,
    passed,
    passMark,
    missed: [...new Set(missedItems.map(kwTerm))],
    reset: reset.map((id) => ({ id, title: subOf(cur, id)?.title || id })),
    kept: (ch?.subchapters || []).filter((s) => !reset.includes(s.id)).map((s) => ({ id: s.id, title: s.title })),
    // (What goes back to practice on a fail: each missed concept × kind, once.)
    back: passed ? [] : [...new Set(missedItems)].map((id) => ({ item: id, term: kwTerm(id), sub: subOfItem(id) })),
    implicit: !!ch?.subchapters.every((s) => s.implicit),
    next: passed ? cur.chapters[cur.chapters.findIndex((c) => c.label === label) + 1]?.label || null : null,
  };
}

// ---------- The cumulative review ----------
/**
 * How many of a review's questions each chapter gets: older chapters more (weights n, n-1, ... 1 for chapters 1..n),
 * whole shares first, then the largest remainders. { [label]: count }.
 */
function reviewShares(r, size) {
  const n = r.chapters.length;
  const weights = r.chapters.map((_, i) => n - i);
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (size * w) / sum);
  const out = exact.map(Math.floor);
  let left = size - out.reduce((a, b) => a + b, 0);
  for (const i of exact.map((x, i) => i).sort((a, b) => (exact[b] % 1) - (exact[a] % 1) || a - b)) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return Object.fromEntries(r.chapters.map((l, i) => [l, out[i]]));
}

/**
 * The review's questions: `size` fresh variants over its chapters by reviewShares (a chapter short of fresh variants
 * passes its share on to the others, oldest first), each chapter's spread like a chapter test. { questions, short }.
 */
function pickReview(cur, st, pool, r, size, rand = Math.random, opts = {}) {
  const shares = reviewShares(r, size);
  const picks = new Map();
  let deficit = 0;
  for (const l of r.chapters) {
    const p = pickTest(cur, st, pool, l, shares[l], rand, opts);
    picks.set(l, p);
    deficit += p.short;
  }
  // (The shortfall goes to chapters that had enough, oldest first, each taking what it can.)
  for (const l of r.chapters) {
    if (!deficit || picks.get(l).short) continue;
    const p = pickTest(cur, st, pool, l, shares[l] + deficit, rand, opts);
    deficit = p.short;
    picks.set(l, p);
  }
  const questions = shuffler(rand)([...picks.values()].flatMap((p) => p.questions));
  return { questions, short: Math.max(0, size - questions.length) };
}

/**
 * A finished review: `results` [{ item, k, right }]. Every variant is used. reviewPassMark or better passes and opens
 * the next chapter. A fail wipes nothing: each missed item needs a fresh variant again (red), in its own chapter.
 */
function gradeReview(cur, st, r, results, passMark, at = new Date().toISOString()) {
  const total = results.length;
  const score = results.filter((x) => x.right).length;
  const pct = total ? Math.round((score / total) * 100) : 0;
  const passed = total > 0 && pct >= passMark;
  const missedItems = [...new Set(results.filter((x) => !x.right).map((x) => x.item))];
  for (const x of results) {
    const it = (st.items[x.item] = { ...(st.items[x.item] || {}), s: stateOf(st, x.item), used: [...usedOf(st, x.item)] });
    seen(it.used, x.k);
  }
  if (!passed)
    for (const id of missedItems) {
      st.items[id].s = 'f';
      st.items[id].t = 1;
      delete st.items[id].a;
    }
  st.reviews = st.reviews || {};
  const t = (st.reviews[r.id] = { ...(st.reviews[r.id] || {}), tries: [...(st.reviews[r.id]?.tries || [])] });
  t.tries.push({ at, score, total, missed: missedItems });
  t.tries = t.tries.slice(-20);
  t.best = Math.max(t.best || 0, pct);
  if (passed) t.passed = at;
  const kwTerm = (id) => keywordOf(cur, id.split(':')[0])?.term || id;
  const back = passed
    ? []
    : r.chapters
        .map((l) => ({ label: l, title: chapterOf(cur, l)?.title || l, count: missedItems.filter((id) => labelOfItem(id) === l).length, sub: firstUnfinished(cur, st, l)?.id || null }))
        .filter((x) => x.count);
  return {
    id: r.id,
    title: r.title,
    chapters: r.chapters,
    score,
    total,
    pct,
    passed,
    passMark,
    missed: [...new Set(missedItems.map(kwTerm))],
    back,
    next: passed ? cur.chapters[cur.chapters.findIndex((c) => c.label === r.after) + 1]?.label || null : null,
  };
}

// ---------- What to write next ----------
/** The reviews covering this chapter that are coming up: not passed, and their last chapter close to its test or past it. */
function reviewsNear(cur, st, label, settings) {
  return reviewsOf(cur, settings).filter((r) => r.chapters.includes(label) && !st.reviews?.[r.id]?.passed && (st.tests[r.after]?.passed || (unlocked(cur, st, r.after, settings) && progressOf(cur, st, r.after).pct >= 0.75)));
}
/**
 * The variants a chapter still needs written: [{ id, n }]. Never written: 1 + spares. Not mastered and out of fresh
 * variants (a miss needs a new one later in the batch): spares. When the chapter's test is open (or close), enough
 * fresh variants over its items for a whole test; and likewise for its share of a cumulative review coming up.
 */
function need(cur, st, pool, label, settings) {
  const s = normalizeSettings(settings);
  const items = itemsOf(cur, label);
  const want = new Map();
  for (const i of items) {
    const written = (pool?.variants?.[i.id] || []).length;
    const un = unused(pool, st, i.id).length;
    const state = stateOf(st, i.id);
    if (!written) want.set(i.id, 1 + s.spares);
    else if (state === 'f' && un < 1) want.set(i.id, s.spares);
    else if (state === 'n' && un < 1) want.set(i.id, s.spares);
  }
  const keep = (size) => {
    const per = Math.ceil(size / items.length);
    for (const i of items) {
      const short = per - unused(pool, st, i.id).length - (want.get(i.id) || 0);
      if (short > 0) want.set(i.id, (want.get(i.id) || 0) + Math.max(short, 1));
    }
  };
  // The test: once the chapter is nearly mastered, every item keeps enough fresh variants for its share of a test.
  const p = progressOf(cur, st, label);
  if (items.length && !st.tests[label]?.passed && p.pct >= 0.75) keep(s.testSize);
  // A cumulative review coming up: this chapter's share of it.
  if (items.length) for (const r of reviewsNear(cur, st, label, s)) keep(reviewShares(r, s.reviewSize)[label] || 0);
  return [...want].map(([id, n]) => ({ id, n }));
}

/** The next chapter to write ahead: the one after the chapter being studied, once that one is half mastered. */
function aheadOf(cur, st, label) {
  const i = cur.chapters.findIndex((c) => c.label === label);
  const next = cur.chapters[i + 1];
  if (!next) return null;
  return progressOf(cur, st, label).pct >= 0.5 || st.tests[label]?.passed ? next.label : null;
}

// ---------- Pace (the set time) ----------
const dayMs = 864e5;
const dayAt = (s) => new Date(`${s}T12:00`).getTime();
/**
 * Where the person stands against the set time: chapters done (passed, plus the current chapter's share, its test
 * counted as the last tenth) against chapters expected by today (each chapter's span of weeks, in proportion).
 * { status: 'ahead' | 'on-track' | 'behind', done, expected, next: { label, title, date } }, or null when self-paced.
 * `next` is the next target: the current chapter's test, or a cumulative review that's due before the next chapter.
 */
function paceOf(cur, st, spans, today, settings = {}) {
  if (!spans || !spans.length) return null;
  const now = dayAt(today);
  let expected = 0;
  for (const sp of spans) {
    const a = dayAt(sp.start);
    const b = dayAt(sp.end) + dayMs;
    expected += Math.max(0, Math.min(1, (now + dayMs - a) / (b - a)));
  }
  let done = 0;
  let current = null;
  for (const c of cur.chapters) {
    if (st.tests[c.label]?.passed) done += 1;
    else if (!current) {
      current = c;
      done += 0.9 * progressOf(cur, st, c.label).pct;
    }
  }
  const status = done >= expected + 0.5 ? 'ahead' : done <= expected - 0.5 ? 'behind' : 'on-track';
  const step = nextStep(cur, st, settings);
  if (step?.kind === 'review' || (step?.kind === 'learn' && step.review)) {
    const r = reviewById(cur, settings, step.kind === 'review' ? step.id : step.review);
    const sp = r ? spans.find((x) => x.label === r.after) : null;
    if (sp) return { status, done: Math.round(done * 100) / 100, expected: Math.round(expected * 100) / 100, next: { label: r.title, title: `Chapters ${r.chapters.length > 1 ? `1–${r.chapters.length}` : '1'}`, date: sp.end, review: true } };
  }
  const sp = current ? spans.find((x) => x.label === current.label) : null;
  return { status, done: Math.round(done * 100) / 100, expected: Math.round(expected * 100) / 100, next: sp ? { label: current.label, title: current.title, date: sp.end } : null };
}
/** Each chapter's span of days from the weekly plan (ownClass assignWeeks): [{ label, start, end }]. */
function spansOf(plan) {
  const out = new Map();
  for (const wk of plan || [])
    for (const p of wk.parts) {
      const had = out.get(p.label);
      out.set(p.label, { label: p.label, start: had ? had.start : wk.start, end: wk.end });
    }
  return [...out.values()];
}

/**
 * What "Continue" opens: the first open chapter's test when it's ready, else learning in its first unfinished
 * subchapter; and after a chapter whose cumulative review isn't passed yet, the review (or, after a failed one, learning
 * the missed items in the first chapter that has some: `review` names the review they're for).
 */
function nextStep(cur, st, settings = {}) {
  for (const c of cur.chapters) {
    if (st.tests[c.label]?.passed) {
      const r = reviewAfter(cur, settings, c.label);
      if (!r || st.reviews?.[r.id]?.passed) continue;
      // (Begun before reviews existed: the review waits, the chapter after it carries on.)
      const nextCh = cur.chapters[cur.chapters.findIndex((x) => x.label === c.label) + 1];
      if (nextCh && begun(cur, st, nextCh.label) && !st.reviews?.[r.id]?.tries?.length) continue;
      if (reviewReady(cur, st, r, settings)) return { kind: 'review', id: r.id };
      const back = r.chapters.find((l) => progressOf(cur, st, l).pct < 1);
      if (back) return { kind: 'learn', label: back, sub: subIdOf(firstUnfinished(cur, st, back)), review: r.id };
      return { kind: 'review', id: r.id };
    }
    if (!unlocked(cur, st, c.label, settings)) return null;
    if (testReady(cur, st, c.label, settings)) return { kind: 'test', label: c.label };
    return { kind: 'learn', label: c.label, sub: subIdOf(firstUnfinished(cur, st, c.label)) };
  }
  return { kind: 'done' };
}
const subIdOf = (s) => (s && !s.implicit ? s.id : null);

// ---------- Files ----------
const deps = {
  profiles: () => require('./profiles.cjs'),
  own: () => require('./ownClass.cjs'),
  send: (channel, payload) => {
    try {
      require('electron').BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, payload));
    } catch {}
  },
  now: () => new Date(),
  // This PC, as the Devices card names it (devices.cjs me / myName), for "written on the PC that made it".
  device: () => {
    const settings = require('../../../electron/core/packs/api.cjs').settings;
    return { id: String(settings.get('scholar.pcId', '') || ''), name: String(settings.get('scholar.deviceName', '') || require('os').hostname()) };
  },
  // The primary device, when this PC follows one (its requests are served there): { id, name, online } or null.
  primary: () => {
    try {
      const st = require('./devices.cjs').status();
      return st.role === 'follower' && st.primary ? st.primary : null;
    } catch {
      return null;
    }
  },
  relay: (req) => require('./devices.cjs').relay(req),
};
const studyDir = () => path.join(deps.profiles().paths().dir, 'study');
const stateFile = () => path.join(studyDir(), 'mastery.json');
const safe = (courseId) => String(courseId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'x';
const poolFile = (courseId) => path.join(studyDir(), 'sets', `mastery-${safe(courseId)}.json`);
function readJson(f, fallback) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    try {
      return JSON.parse(fs.readFileSync(f + '.bak', 'utf8'));
    } catch {
      return fallback;
    }
  }
}
function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(v));
  try {
    JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.copyFileSync(f, f + '.bak');
  } catch {}
  fs.renameSync(f + '.tmp', f);
}
const loadState = (courseId) => normState(readJson(stateFile(), {})[courseId]);
function saveState(courseId, st) {
  const all = readJson(stateFile(), {});
  all[courseId] = { ...st, _at: deps.now().toISOString() };
  writeJson(stateFile(), all);
}
const loadPool = (courseId) => readJson(poolFile(courseId), null);
const savePool = (courseId, pool) => writeJson(poolFile(courseId), pool);
function forget(courseId) {
  fs.rmSync(poolFile(courseId), { force: true });
  fs.rmSync(poolFile(courseId) + '.bak', { force: true });
  const all = readJson(stateFile(), {});
  if (all[courseId]) {
    delete all[courseId];
    writeJson(stateFile(), all);
  }
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const keyOf = (q) => crypto.createHash('sha1').update(norm(q.q) + norm(JSON.stringify(q.choices || [])) + norm(String(q.answer))).digest('hex').slice(0, 12);

/**
 * Add written variants to the pool: each cleaned (study.cleanQuestion; a format Kea grades itself), tagged with its
 * item, and left out when it repeats a question already in the pool. Returns how many were added.
 */
function addVariants(pool, cur, written, clean) {
  const known = new Set(Object.values(pool.variants || {}).flat().map((q) => q.k));
  const items = new Set(itemsOf(cur).map((i) => i.id));
  let added = 0;
  pool.variants = pool.variants || {};
  for (const entry of Array.isArray(written) ? written : []) {
    const id = String(entry?.item || '');
    if (!items.has(id)) continue;
    const kwId = id.split(':')[0];
    const kw = keywordOf(cur, kwId);
    const label = `Chapter ${kwId.split('.')[0]}`;
    for (const raw of Array.isArray(entry.variants) ? entry.variants : []) {
      const q = clean(raw);
      if (!q || !FORMATS.has(q.type)) continue;
      const v = { ...q, chapter: label, section: subOf(cur, kwId.split('.').slice(0, 2).join('.'))?.title || null, topic: kw?.term || null, item: id, kw: kwId };
      v.k = keyOf(v);
      if (known.has(v.k)) continue;
      known.add(v.k);
      (pool.variants[id] = pool.variants[id] || []).push(v);
      added++;
    }
  }
  return added;
}

// ---------- The build behind a class ----------
const buildOf = (courseId) => deps.own().list().find((b) => b.courseId === courseId && b.status !== 'removed') || null;

/**
 * The class's pool: written by its build. (A class made before mastery, 0.142–0.144, gets one too, with no questions
 * yet: they're written for mastery as the person nears each chapter, like any class's. Its old question banks are no
 * longer used.) The pool remembers the PC that made the class, so another PC can say where questions are written.
 */
function poolFor(courseId) {
  const pool = loadPool(courseId);
  if (pool?.curriculum) {
    // (A pool from before 0.153 learns which PC made it the first time that PC opens it.)
    if (!pool.madeOn && buildOf(courseId)) {
      pool.madeOn = deps.device();
      savePool(courseId, pool);
    }
    return pool;
  }
  const b = buildOf(courseId);
  if (!b?.outline || !b.courseId) return null;
  const own = deps.own();
  const cur = curriculumOf(b.outline, { notesOf: (label) => own.notesOf(courseId, label) });
  // (The title, code and each chapter's dates go with it, so the path shows on the person's other computers too, where
  // the build itself isn't.)
  const spans = b.request?.selfPaced ? [] : spansOf(own._test.assignWeeks(b.outline.chapters, b.request.weeks, b.request.start));
  const fresh = { courseId, code: b.code || '', title: b.outline.title, spans, curriculum: cur, settings: normalizeSettings(b.request?.advanced?.mastery), variants: {}, madeOn: deps.device(), ...(b.mastery ? {} : { migrated: true }) };
  savePool(courseId, fresh);
  return fresh;
}

/**
 * Whether new questions can be written for this class here, and if not, why, so the screen never waits on nothing
 * (H2, audit 2026-12-11):
 *   { can: true }                                   this PC made the class and has the person's own AI (a last
 *                                                   top-up's error, if any, in `error`);
 *   { can: false, why: 'otherPc', madeOn, ask }      the class was made on another PC, which writes its questions
 *                                                   (`ask`: that PC is the primary, so it can be asked from here);
 *   { can: false, why: 'noAi' }                      the person's own AI isn't set up (or Plus ended);
 *   { can: false, why: 'stopped', buildId, error }   making the class stopped or failed: Continue picks it up.
 */
function writeState(courseId, pool = loadPool(courseId)) {
  const b = buildOf(courseId);
  if (!b) {
    const madeOn = pool?.madeOn || null;
    const p = deps.primary();
    return { can: false, why: 'otherPc', madeOn: madeOn?.name || null, ask: !!(p && madeOn?.id && p.id === madeOn.id), online: !!p?.online };
  }
  if (b.status === 'needs-ai') return { can: false, why: 'noAi' };
  if (['stopped', 'failed'].includes(b.status)) return { can: false, why: 'stopped', buildId: b.id, error: b.error || null };
  // (The class's own AI for its questions: Claude of the person's own, or since 0.155 one of their own connections.)
  const ai = deps.own()._test.aiFor(b);
  if (!ai.ok) return { can: false, why: 'noAi', ...(ai.text ? { text: ai.text } : {}) };
  const writing = deps.own().writingItems(b.id);
  return { can: true, writing, ...(b.itemError && !writing ? { error: b.itemError } : {}) };
}

/** From another PC: ask the PC that made the class (when it's the primary) to write these chapters' questions. */
function askMaker(courseId, labels) {
  const w = writeState(courseId);
  if (w.why !== 'otherPc' || !w.ask) return { asked: false, ...w };
  const chapters = (Array.isArray(labels) ? labels : []).map(String).filter((l) => /^Chapter \d{1,2}$/.test(l)).slice(0, 6);
  if (!chapters.length || !/^[\w-]{1,80}$/.test(courseId)) return { asked: false, ...w };
  const r = deps.relay({ task: 'ownclass-items', arg: `${courseId} ${chapters.join(',')}` });
  return { asked: true, ...w, online: !!r?.online };
}
/** On the PC that made the class: another PC asked for these chapters' questions (devices.cjs serveRequest). */
function serveAsk(arg) {
  const at = String(arg || '').indexOf(' ');
  const courseId = at > 0 ? String(arg).slice(0, at) : String(arg || '');
  const list = at > 0 ? String(arg).slice(at + 1) : '';
  const b = buildOf(courseId);
  if (!b) return false;
  for (const label of list.split(',').filter((l) => /^Chapter \d{1,2}$/.test(l))) ensure(b, label);
  return true;
}
/** A pool's settings with today's defaults filled in (a 0.145 class gets cumulative reviews too). */
const settingsOf = (pool) => normalizeSettings(pool?.settings);

const todayStr = () => {
  const d = deps.now();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The class's map: chapters, subchapters, %, bars, locks, tests, reviews, the pace and what Continue opens. Null for other classes. */
function map(courseId) {
  const b = buildOf(courseId);
  const pool = poolFor(courseId);
  // (Still being made: what the build is really doing, so a stopped or failed one says so, with Continue: M3.)
  if (!pool) return b?.outline ? { courseId, making: true, title: b.outline.title, chapters: [], build: { id: b.id, status: b.status, error: b.error || null } } : null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  const own = deps.own();
  const spans = b?.outline ? (b.request?.selfPaced ? [] : spansOf(own._test.assignWeeks(b.outline.chapters, b.request.weeks, b.request.start))) : pool.spans || [];
  const reviews = reviewsOf(cur, s);
  return {
    courseId,
    buildId: b?.id || null,
    title: b?.outline?.title || pool.title || cur.title,
    // (The class's own description, with the AI's note on what it is for, e.g. "Written by AI for study; local
    // protocols always govern real practice": shown on the class page. Only where the build is; elsewhere Mastery.tsx
    // says the general line.)
    about: String(b?.outline?.description || '').slice(0, 2000),
    migrated: !!pool.migrated,
    settings: s,
    writing: b ? own.writingItems(b.id) : false,
    ai: own._test.aiFor(b || undefined).ok,
    write: writeState(courseId, pool),
    chapters: cur.chapters.map((c) => {
      const p = progressOf(cur, st, c.label);
      const t = st.tests[c.label] || {};
      const last = (t.tries || [])[t.tries?.length - 1] || null;
      const open = openSubs(cur, st, c.label);
      const r = reviews.find((x) => x.after === c.label);
      const rs = r ? st.reviews?.[r.id] || {} : null;
      const rlast = rs ? (rs.tries || [])[rs.tries?.length - 1] || null : null;
      return {
        label: c.label,
        title: c.title,
        summary: c.summary,
        unlocked: unlocked(cur, st, c.label, s),
        ...p,
        marks: marksOf(cur, st, c.label),
        written: itemsOf(cur, c.label).some((i) => (pool.variants[i.id] || []).length),
        target: spans.find((x) => x.label === c.label)?.end || null,
        test: { ready: testReady(cur, st, c.label, s), passed: t.passed || null, best: t.best ?? null, tries: (t.tries || []).length, last: last ? { pct: Math.round((last.score / Math.max(1, last.total)) * 100), at: last.at } : null, goOver: lastTestOf(cur, st, pool, c.label) },
        subchapters: c.subchapters.map((x) => ({ id: x.id, title: x.title, implicit: !!x.implicit, keywords: x.keywords.length, open: open.has(x.id), ...progressOf(cur, st, c.label, x.id), marks: marksOf(cur, st, c.label, x.id) })),
        ...(r
          ? {
              review: {
                id: r.id,
                title: r.title,
                chapters: r.chapters,
                size: s.reviewSize,
                passMark: s.reviewPassMark,
                ready: reviewReady(cur, st, r, s),
                passed: rs.passed || null,
                best: rs.best ?? null,
                tries: (rs.tries || []).length,
                last: rlast ? { pct: Math.round((rlast.score / Math.max(1, rlast.total)) * 100), at: rlast.at } : null,
                // (Items a failed review sent back, still to master again.)
                back: rs.tries?.length && !rs.passed ? r.chapters.reduce((n, l) => n + itemsOf(cur, l).filter((i) => stateOf(st, i.id) !== 'm').length, 0) : 0,
                target: spans.find((x) => x.label === r.after)?.end || null,
              },
            }
          : {}),
      };
    }),
    next: nextStep(cur, st, s),
    pace: paceOf(cur, st, spans, todayStr(), s),
  };
}

/**
 * A learn batch's items (one subchapter: the first unfinished one when none is given), each with its concept, kind,
 * fresh variants and the concepts it waits for (`needs`: ones in this batch it builds on that haven't been asked yet).
 * Mastered items only when the person chose to review (then the whole chapter). { items, settings, writing } or
 * { locked } / null.
 */
function learn(courseId, label, subId = null, review = false) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  if (!unlocked(cur, st, label, s)) return { locked: true };
  const ch = chapterOf(cur, label);
  if (!ch) return null;
  // Linear: a chapter starts at its first unfinished subchapter; a later one stays shut until those before it are done.
  let sub = subId;
  if (!review) {
    if (sub && !openSubs(cur, st, label).has(sub)) return { locked: true, sub };
    if (!sub) sub = firstUnfinished(cur, st, label)?.id || null;
  }
  // (After the chapter's test, what it sent back in the other subchapters comes in the same session, after this
  // subchapter's: so one skill out of questions never ends the session while others still have some. Retest
  // 2026-12-13.)
  const scope = review ? itemsOf(cur, label) : testTaken(st, label) ? [...itemsOf(cur, label, sub), ...itemsOf(cur, label).filter((i) => i.sub !== sub)] : itemsOf(cur, label, sub);
  const triedKw = new Set(itemsOf(cur, label).filter((i) => stateOf(st, i.id) !== 'n').map((i) => i.kw));
  const tried = (kwId) => triedKw.has(kwId) || labelOfItem(kwId) !== label;
  const items = scope
    .filter((i) => review || stateOf(st, i.id) !== 'm')
    .map((i) => {
      const kw = keywordOf(cur, i.kw);
      // (Building order: the concepts this one builds on, and for a later kind its own concept, until each has been asked.)
      const needs = [...new Set([...(i.first ? [] : [i.kw]), ...afterOf(cur, i.kw)])].filter((k) => !tried(k));
      // (`newConcept`: nothing on this concept tried yet, so its first question offers "Learn it first".)
      return { id: i.id, sub: i.sub, subTitle: subOf(cur, i.sub)?.title || '', kw: { id: kw.id, term: kw.term, teach: kw.teach }, type: i.type, typeLabel: typeLabel(i.type), state: stateOf(st, i.id), mark: markOf(st, i.id), needs: review ? [] : needs, newConcept: !review && !triedKw.has(i.kw), variants: unused(pool, st, i.id), reuse: reuseOf(pool, st, i.id) };
    });
  const b = buildOf(courseId);
  // (Nothing written for this chapter yet, or items out of variants: written now, in the background.)
  if (b) ensure(b, label);
  return { label, title: ch.title, summary: ch.summary, code: b?.code || pool.code || '', sub: review ? null : sub, items, settings: s, writing: b ? deps.own().writingItems(b.id) : false, write: writeState(courseId, pool), progress: subsProgress(cur, st, label), testReady: testReady(cur, st, label, s), next: nextStep(cur, st, s) };
}
const subsProgress = (cur, st, label) => {
  const open = openSubs(cur, st, label);
  return chapterOf(cur, label).subchapters.map((s) => ({ id: s.id, title: s.title, implicit: !!s.implicit, open: open.has(s.id), ...progressOf(cur, st, label, s.id), marks: marksOf(cur, st, label, s.id) }));
};

/** Fresh variants for these items (after a top-up arrived): { [itemId]: [question] }. */
function more(courseId, ids) {
  const pool = poolFor(courseId);
  if (!pool) return {};
  const st = loadState(courseId);
  return Object.fromEntries((ids || []).map((id) => [id, unused(pool, st, String(id))]));
}

/** Record one answer; writes ahead what's needed. Returns the item's state and the chapter's progress. */
function answer(courseId, itemId, k, outcome) {
  const pool = poolFor(courseId);
  if (!pool || !['right', 'missed', 'retry'].includes(outcome)) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  const label = labelOfItem(itemId);
  if (!itemsOf(cur, label).some((i) => i.id === itemId) || !unlocked(cur, st, label, s)) return null;
  const state = record(st, itemId, String(k || ''), outcome);
  saveState(courseId, st);
  const b = buildOf(courseId);
  if (b) ensure(b, label);
  return { state, mark: markOf(st, itemId), chapter: progressOf(cur, st, label), marks: marksOf(cur, st, label), progress: subsProgress(cur, st, label), testReady: testReady(cur, st, label, s), next: nextStep(cur, st, s) };
}

/** Ask the build to write what this chapter (the one ahead when close, and a coming review's chapters) still needs. */
function ensure(b, label) {
  const pool = poolFor(b.courseId);
  if (!pool) return;
  const cur = pool.curriculum;
  const st = loadState(b.courseId);
  const s = settingsOf(pool);
  const review = reviewsOf(cur, s).find((r) => r.chapters.includes(label) && reviewsNear(cur, st, label, s).some((x) => x.id === r.id));
  const wanted = [...new Set([label, aheadOf(cur, st, label), ...(review ? review.chapters : [])])].filter((l) => l && need(cur, st, pool, l, s).length);
  if (wanted.length) deps.own().requestItems(b.id, wanted);
}

/** The chapter test: its questions, or { short, writing } while fresh variants are written first. */
function test(courseId, label) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  if (!testReady(cur, st, label, s)) return { locked: true };
  let r = pickTest(cur, st, pool, label, s.testSize);
  const b = buildOf(courseId);
  // (Short of fresh questions and none can be written here (no own AI, made on another PC): the rest are questions
  // seen before, longest ago first, rather than a test that never opens. Retest 2026-12-13.)
  const can = !r.short || writeState(courseId, pool).can;
  if (!can) r = pickTest(cur, st, pool, label, s.testSize, Math.random, { reuse: true });
  if (r.short && (can || !r.questions.length)) {
    if (b) deps.own().requestItems(b.id, [label]);
    return { short: r.short, writing: true, write: writeState(courseId, pool) };
  }
  return { label, title: chapterOf(cur, label).title, code: b?.code || pool.code || '', passMark: s.passMark, questions: r.questions.map(({ item, q }) => questionOut(cur, item, q)) };
}
// (`kwId`, `teach`, `sub`: so a missed concept on the results screen can open its lesson.)
const questionOut = (cur, item, q) => ({ item, q, kw: keywordOf(cur, item.split(':')[0])?.term || '', kwId: item.split(':')[0], teach: keywordOf(cur, item.split(':')[0])?.teach || '', sub: subOfItem(item), typeLabel: typeLabel(item.split(':')[1]), subTitle: subOf(cur, subOfItem(item))?.title || '', label: labelOfItem(item), chapterTitle: chapterOf(cur, labelOfItem(item))?.title || '' });

/** The test's answers, graded at the end: [{ item, k, right }]. */
function testDone(courseId, label, results) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  if (!testReady(cur, st, label, s)) return null;
  const clean = (Array.isArray(results) ? results : []).filter((r) => r && typeof r.item === 'string' && itemsOf(cur, label).some((i) => i.id === r.item)).map((r) => ({ item: r.item, k: String(r.k || ''), right: r.right === true, ...(r.y != null ? { y: String(r.y).slice(0, 400) } : {}) }));
  if (!clean.length) return null;
  const out = gradeTest(cur, st, label, clean, s.passMark);
  keepAnswers(st.tests[label], clean, s.passMark);
  // (Passed into a cumulative review: the result says so, and the next chapter waits for it.)
  const r = out.passed ? reviewAfter(cur, s, label) : null;
  if (r && !st.reviews?.[r.id]?.passed) out.review = { id: r.id, title: r.title, chapters: r.chapters, size: s.reviewSize, passMark: s.reviewPassMark };
  saveState(courseId, st);
  const b = buildOf(courseId);
  if (b) ensure(b, out.next || label);
  deps.send('scholar:changed');
  return out;
}

/**
 * The latest try keeps its questions and the person's answers (`qs`: item, variant key, right, their answer in words),
 * so its results can be gone over again from the class page after leaving them ("Go over the last test", 2026-12-13
 * retest). Only the latest try keeps them: small.
 */
function keepAnswers(t, results, passMark) {
  if (!t?.tries?.length) return;
  t.tries = t.tries.map((x) => {
    const { qs, ...rest } = x;
    return rest;
  });
  const last = t.tries[t.tries.length - 1];
  last.qs = results.map((r) => ({ item: r.item, k: r.k, right: r.right, ...(r.y != null ? { y: r.y } : {}) }));
  last.passMark = passMark;
}

/**
 * The last try of a chapter's test, to go over again: when it was failed and the chapter isn't passed yet. Its result
 * (as the results screen showed it) and each question with the person's answer. Null when there's nothing to show.
 */
function lastTestOf(cur, st, pool, label) {
  const t = st.tests[label];
  const last = t?.tries?.[t.tries.length - 1];
  if (!last?.qs?.length || t.passed) return null;
  const ch = chapterOf(cur, label);
  const questions = [];
  const yours = [];
  const rights = [];
  for (const x of last.qs) {
    const q = (pool?.variants?.[x.item] || []).find((v) => v.k === x.k);
    if (!q) continue;
    questions.push(questionOut(cur, x.item, q));
    yours.push(x.y ?? null);
    rights.push(!!x.right);
  }
  if (!questions.length) return null;
  const kwTerm = (id) => keywordOf(cur, id.split(':')[0])?.term || id;
  const missedItems = [...new Set(last.qs.filter((x) => !x.right).map((x) => x.item))];
  const reset = last.reset || [];
  return {
    at: last.at,
    title: ch?.title || label,
    questions,
    yours,
    rights,
    result: {
      label,
      score: last.score,
      total: last.total,
      pct: Math.round((last.score / Math.max(1, last.total)) * 100),
      passed: false,
      passMark: last.passMark ?? settingsOf(pool).passMark,
      missed: [...new Set(missedItems.map(kwTerm))],
      reset: reset.map((id) => ({ id, title: subOf(cur, id)?.title || id })),
      kept: (ch?.subchapters || []).filter((s) => !reset.includes(s.id)).map((s) => ({ id: s.id, title: s.title })),
      back: missedItems.map((id) => ({ item: id, term: kwTerm(id), sub: subOfItem(id) })),
      implicit: !!ch?.subchapters.every((s) => s.implicit),
      next: null,
    },
  };
}

/** A cumulative review: its questions, or { short, writing } while fresh variants are written first. */
function reviewTest(courseId, id) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  const r = reviewById(cur, s, id);
  if (!r) return null;
  if (!reviewReady(cur, st, r, s)) return { locked: true, passed: !!st.reviews?.[r.id]?.passed };
  let pick = pickReview(cur, st, pool, r, s.reviewSize);
  const b = buildOf(courseId);
  const can = !pick.short || writeState(courseId, pool).can;
  if (!can) pick = pickReview(cur, st, pool, r, s.reviewSize, Math.random, { reuse: true });
  if (pick.short && (can || !pick.questions.length)) {
    if (b) deps.own().requestItems(b.id, r.chapters.filter((l) => need(cur, st, pool, l, s).length));
    return { short: pick.short, writing: true, write: writeState(courseId, pool) };
  }
  return { id: r.id, title: r.title, chapters: r.chapters, code: b?.code || pool.code || '', passMark: s.reviewPassMark, questions: pick.questions.map(({ item, q }) => questionOut(cur, item, q)) };
}

/** A review's answers, graded at the end: [{ item, k, right }]. */
function reviewDone(courseId, id, results) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = settingsOf(pool);
  const r = reviewById(cur, s, id);
  if (!r || !reviewReady(cur, st, r, s)) return null;
  const ids = new Set(r.chapters.flatMap((l) => itemsOf(cur, l).map((i) => i.id)));
  const clean = (Array.isArray(results) ? results : []).filter((x) => x && typeof x.item === 'string' && ids.has(x.item)).map((x) => ({ item: x.item, k: String(x.k || ''), right: x.right === true }));
  if (!clean.length) return null;
  const out = gradeReview(cur, st, r, clean, s.reviewPassMark);
  saveState(courseId, st);
  const b = buildOf(courseId);
  if (b) for (const l of out.passed ? [out.next].filter(Boolean) : out.back.map((x) => x.label)) ensure(b, l);
  deps.send('scholar:changed');
  return out;
}

function register(ipcMain, handleApp) {
  const home = (fn) => deps.profiles().within(deps.profiles().home(), fn);
  handleApp(ipcMain, 'scholar:masteryMap', (_e, courseId) => home(() => map(String(courseId))));
  handleApp(ipcMain, 'scholar:masteryLearn', (_e, courseId, label, sub, review) => home(() => learn(String(courseId), String(label), sub ? String(sub) : null, !!review)));
  handleApp(ipcMain, 'scholar:masteryMore', (_e, courseId, ids) => home(() => more(String(courseId), Array.isArray(ids) ? ids.map(String) : [])));
  handleApp(ipcMain, 'scholar:masteryAnswer', (_e, courseId, item, k, outcome) => home(() => answer(String(courseId), String(item), String(k || ''), String(outcome))));
  handleApp(ipcMain, 'scholar:masteryTest', (_e, courseId, label) => home(() => test(String(courseId), String(label))));
  handleApp(ipcMain, 'scholar:masteryTestDone', (_e, courseId, label, results) => home(() => testDone(String(courseId), String(label), results)));
  handleApp(ipcMain, 'scholar:masteryReview', (_e, courseId, id) => home(() => reviewTest(String(courseId), String(id))));
  handleApp(ipcMain, 'scholar:masteryReviewDone', (_e, courseId, id, results) => home(() => reviewDone(String(courseId), String(id), results)));
  // (Whether new questions can be written here, and asking the PC that made the class: H2.)
  handleApp(ipcMain, 'scholar:masteryWrite', (_e, courseId) => home(() => writeState(String(courseId))));
  handleApp(ipcMain, 'scholar:masteryAsk', (_e, courseId, labels) => home(() => askMaker(String(courseId), labels)));
}

module.exports = {
  register,
  map,
  learn,
  more,
  answer,
  test,
  testDone,
  reviewTest,
  reviewDone,
  forget,
  poolFor,
  writeState,
  askMaker,
  serveAsk,
  loadPool,
  savePool,
  loadState,
  saveState,
  addVariants,
  curriculumOf,
  itemsOf,
  need,
  normalizeSettings,
  reviewsOf,
  typeSlug,
  typeLabel,
  TYPE_LABELS,
  FORMATS,
  DEFAULTS,
  SPACINGS,
  _test: { deps, record, seen, reuseOf, lastTestOf, keepAnswers, stateOf, markOf, marksOf, progressOf, unlocked, testReady, reviewReady, openSubs, firstUnfinished, afterOf, pickTest, gradeTest, pickReview, gradeReview, reviewShares, reviewsOf, need, aheadOf, paceOf, spansOf, nextStep, termDefinitions, emptyState, normState, keywordOf, subOf, unused, keyOf, poolFile, stateFile },
};
