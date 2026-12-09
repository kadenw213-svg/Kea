// Made-by-you classes study by mastery (owner, 2026-12-08; Kea Suite memory/mastery-classes.md). Real school classes
// keep ordinary Study; this is only for classes made with "Make your own class" (ownClass.cjs).
//
//   The curriculum: chapters in learning order, each with subchapters (a chapter without any has one, implicit), each
//   with keywords, each keyword with 2–4 question types chosen to fit the subject (math: compute; medicine: recognize,
//   next step, case...). One keyword × one type is an ITEM: the unit of mastery.
//   Variants: each item has several questions written for it (genuinely different questions on the same thing; for
//   math, the same kind of problem with new numbers). A variant is asked once, ever.
//   Mastered: a variant answered right on the first try, without "I don't know". A miss (wrong pick or "I don't know")
//   never reveals the answer, opens the learn sidebar, and marks the item "needs a fresh variant": a new variant, later
//   in the same batch, answered right first try, masters it. A right answer after a miss never counts.
//   Chapter test: when every item of every subchapter is mastered, a cumulative test (15 questions, 80% to pass; both
//   in Advanced) from fresh variants unlocks the next chapter. A fail sends each subchapter with a missed question back
//   to 0%; subchapters with no miss keep their progress (a chapter without subchapters resets whole).
//   The set time gives a pace (ahead / on track / behind) and calendar targets; nothing locks by date.
//
// Files (profile `study/`, synced to the person's other devices like the rest of study progress):
//   mastery.json               { [courseId]: { _at, items: { [itemId]: { s: 'm'|'f'|'n', used: [variant key] } },
//                                 tests: { [chapter label]: { passed, best, tries: [{ at, score, total, missed, reset }] } } } }
//                              (merged by studyMerge.cjs: the copy saved last wins, per class)
//   sets/mastery-<course>.json { courseId, curriculum, settings, variants: { [itemId]: [question] }, migrated? }
//                              (the questions, written on the PC by ownClass.cjs; each question is in Kea's study-set
//                              format with `item` and `kw`)
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- Settings (Make your own class → Advanced) ----------
const DEFAULTS = { typesPerKeyword: 3, spares: 2, testSize: 15, passMark: 80, spacing: [3, 6] };
const SPACINGS = { '2-4': [2, 4], '3-6': [3, 6], '5-8': [5, 8] };
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== '' && v != null ? Math.max(lo, Math.min(hi, n)) : dflt;
};
/** The mastery settings, checked, with defaults filled in. */
function normalizeSettings(a = {}) {
  const sp = Array.isArray(a.spacing) ? a.spacing : SPACINGS[a.spacing] || DEFAULTS.spacing;
  const lo = clampInt(sp[0], 1, 10, 3);
  return {
    typesPerKeyword: clampInt(a.typesPerKeyword, 2, 4, DEFAULTS.typesPerKeyword),
    spares: clampInt(a.spares, 2, 3, DEFAULTS.spares),
    testSize: clampInt(a.testSize, 5, 30, DEFAULTS.testSize),
    passMark: clampInt(a.passMark, 50, 100, DEFAULTS.passMark),
    spacing: [lo, Math.max(lo, clampInt(sp[1], 1, 12, 6))],
  };
}

// ---------- Question types ----------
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
 * implicit subchapter when it has none), every keyword with its id, teaching note and types. An outline from before
 * mastery (key terms only) gets one type per keyword, "practice", and the teaching notes found in the chapter notes.
 */
function curriculumOf(outline, { notesOf = () => null } = {}) {
  const chapters = (outline?.chapters || []).map((c, ci) => {
    const n = ci + 1;
    const legacy = !(c.subchapters || []).length && !(c.keywords || []).length;
    const defs = legacy ? termDefinitions(notesOf(c.label) || '') : new Map();
    const rawSubs = (c.subchapters || []).length
      ? c.subchapters
      : [{ title: c.title, implicit: true, keywords: legacy ? (c.keyTerms || []).map((term) => ({ term, teach: defs.get(String(term).toLowerCase()) || '', types: ['practice'] })) : c.keywords }];
    const subchapters = rawSubs.map((s, si) => {
      const id = `${n}.${si + 1}`;
      return {
        id,
        title: text(s.title, 140) || c.title,
        ...(s.implicit ? { implicit: true } : {}),
        keywords: (s.keywords || []).map((k, ki) => ({ id: `${id}.${ki + 1}`, term: text(k.term, 120), teach: text(k.teach, 2000), types: (k.types || []).length ? k.types : ['practice'] })),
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

/** Every item of the curriculum, in learning order: { id, label, sub, kw, type }. */
function itemsOf(cur, label = null, subId = null) {
  const out = [];
  for (const c of cur.chapters)
    if (!label || c.label === label)
      for (const s of c.subchapters)
        if (!subId || s.id === subId) for (const k of s.keywords) for (const t of k.types) out.push({ id: `${k.id}:${t}`, label: c.label, sub: s.id, kw: k.id, type: t });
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

// ---------- State (pure) ----------
const emptyState = () => ({ items: {}, tests: {} });
const normState = (s) => ({ ...(s && typeof s === 'object' ? s : {}), items: { ...(s?.items || {}) }, tests: { ...(s?.tests || {}) } });
/** An item's state: 'm' mastered, 'f' needs a fresh variant (missed), 'n' not tried (or reset by a failed test). */
const stateOf = (st, id) => st.items[id]?.s || 'n';
const usedOf = (st, id) => new Set(st.items[id]?.used || []);

/**
 * One answer to a variant: 'right' (first try, no "I don't know"), 'missed' (a wrong pick or "I don't know"), or
 * 'retry' (right after a miss: never counts). The variant is used either way. Returns the item's new state.
 */
function record(st, id, k, outcome) {
  const it = (st.items[id] = { s: stateOf(st, id), used: [...usedOf(st, id)] });
  if (k && !it.used.includes(k)) it.used.push(k);
  if (outcome === 'right') it.s = 'm';
  else if (outcome === 'missed') it.s = 'f';
  return it.s;
}

/** Mastered of total, for a chapter or one subchapter: { mastered, total, pct (0..1) }. */
function progressOf(cur, st, label, subId = null) {
  const items = itemsOf(cur, label, subId);
  const mastered = items.filter((i) => stateOf(st, i.id) === 'm').length;
  return { mastered, total: items.length, pct: items.length ? mastered / items.length : 0 };
}
/** Whether a chapter is open: the first one, or the one before it passed its test. */
function unlocked(cur, st, label) {
  const i = cur.chapters.findIndex((c) => c.label === label);
  if (i <= 0) return i === 0;
  return !!st.tests[cur.chapters[i - 1].label]?.passed;
}
/** Whether a chapter's test is open: the chapter is open, every item mastered, and the test not passed yet. */
const testReady = (cur, st, label) => unlocked(cur, st, label) && !st.tests[label]?.passed && progressOf(cur, st, label).pct === 1;

/** An item's questions not asked yet. */
const unused = (pool, st, id) => {
  const used = usedOf(st, id);
  return (pool?.variants?.[id] || []).filter((q) => !used.has(q.k));
};

// ---------- The chapter test ----------
/**
 * The test's questions: `size` fresh variants spread over the chapter's subchapters, keywords and types (round robin,
 * shuffled within each), one per item while there are enough items, then a second variant of an item. { questions:
 * [{ item, q }], short } — `short` is how many more fresh variants are needed (written in the background first).
 */
function pickTest(cur, st, pool, label, size, rand = Math.random) {
  const ch = chapterOf(cur, label);
  if (!ch) return { questions: [], short: size };
  const shuffle = (a) => {
    const b = [...a];
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };
  // (Per subchapter: its items, keywords interleaved, so a test touches as many keywords as it can.)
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
  return { questions: shuffle(out), short: Math.max(0, size - out.length) };
}

/**
 * A finished test: `results` [{ item, k, right }]. Every variant is used. 80% (passMark) or better passes and opens the
 * next chapter. Otherwise every subchapter with a missed question goes back to 0% (its items 'n'); the others keep
 * their progress. Returns what the results screen says.
 */
function gradeTest(cur, st, label, results, passMark, at = new Date().toISOString()) {
  const ch = chapterOf(cur, label);
  const total = results.length;
  const score = results.filter((r) => r.right).length;
  const pct = total ? Math.round((score / total) * 100) : 0;
  const passed = total > 0 && pct >= passMark;
  for (const r of results) {
    const it = (st.items[r.item] = { s: stateOf(st, r.item), used: [...usedOf(st, r.item)] });
    if (r.k && !it.used.includes(r.k)) it.used.push(r.k);
  }
  const missedItems = results.filter((r) => !r.right).map((r) => r.item);
  const subOfItem = (id) => id.split(':')[0].split('.').slice(0, 2).join('.');
  const missedSubs = [...new Set(missedItems.map(subOfItem))];
  const reset = [];
  if (!passed && ch) {
    for (const s of ch.subchapters)
      if (missedSubs.includes(s.id)) {
        reset.push(s.id);
        for (const i of itemsOf(cur, label, s.id)) if (st.items[i.id]) st.items[i.id].s = 'n';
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
    implicit: !!ch?.subchapters.every((s) => s.implicit),
    next: passed ? cur.chapters[cur.chapters.findIndex((c) => c.label === label) + 1]?.label || null : null,
  };
}

// ---------- What to write next ----------
/**
 * The variants a chapter still needs written: [{ id, n }]. Never written: 1 + spares. Not mastered and out of fresh
 * variants (a miss needs a new one later in the batch): spares. And when the chapter's test is open (or close), enough
 * fresh variants over its items for a whole test.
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
  // The test: once the chapter is nearly mastered, every item keeps enough fresh variants for its share of a test.
  const p = progressOf(cur, st, label);
  if (items.length && !st.tests[label]?.passed && p.pct >= 0.75) {
    const per = Math.ceil(s.testSize / items.length);
    for (const i of items) {
      const short = per - unused(pool, st, i.id).length - (want.get(i.id) || 0);
      if (short > 0) want.set(i.id, (want.get(i.id) || 0) + Math.max(short, 1));
    }
  }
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
 */
function paceOf(cur, st, spans, today) {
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

/** What "Continue" opens: the first open chapter's test when it's ready, else learning in its first unfinished subchapter. */
function nextStep(cur, st) {
  for (const c of cur.chapters) {
    if (st.tests[c.label]?.passed) continue;
    if (!unlocked(cur, st, c.label)) return null;
    if (testReady(cur, st, c.label)) return { kind: 'test', label: c.label };
    const sub = c.subchapters.find((s) => progressOf(cur, st, c.label, s.id).pct < 1);
    return { kind: 'learn', label: c.label, sub: sub && !sub.implicit ? sub.id : null };
  }
  return { kind: 'done' };
}

// ---------- Older made classes ----------
/**
 * A class made before mastery: its question banks become the items' variants, one type ("practice") per key term. Each
 * question goes to the key term it names (the longest that appears in it), or else to the term with the fewest so far.
 */
function migrateBanks(cur, questions) {
  const variants = {};
  for (const c of cur.chapters) {
    const kws = c.subchapters.flatMap((s) => s.keywords);
    if (!kws.length) continue;
    const count = new Map(kws.map((k) => [k.id, 0]));
    const byLen = [...kws].sort((a, b) => b.term.length - a.term.length);
    for (const q of questions.filter((x) => x.chapter === c.label)) {
      const hay = [q.q, ...(q.choices || []), q.explain, q.topic].join(' ').toLowerCase();
      let k = byLen.find((x) => x.term && hay.includes(x.term.toLowerCase()));
      if (!k) k = [...kws].sort((a, b) => count.get(a.id) - count.get(b.id))[0];
      count.set(k.id, count.get(k.id) + 1);
      const id = `${k.id}:${k.types[0]}`;
      (variants[id] = variants[id] || []).push({ ...q, item: id, kw: k.id });
    }
  }
  return variants;
}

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

/** The class's pool: written by its build; a class made before mastery gets one from its banks (once). */
function poolFor(courseId) {
  const pool = loadPool(courseId);
  if (pool?.curriculum) return pool;
  const b = buildOf(courseId);
  if (!b?.outline || !b.courseId) return null;
  // (A class made before mastery is turned into items once its banks are all written.)
  if (!b.mastery && b.status !== 'done') return null;
  const own = deps.own();
  const cur = curriculumOf(b.outline, { notesOf: (label) => own.notesOf(courseId, label) });
  // (The title and each chapter's dates go with it, so the path shows on the person's other computers too, where the
  // build itself isn't.)
  const spans = b.request?.selfPaced ? [] : spansOf(own._test.assignWeeks(b.outline.chapters, b.request.weeks, b.request.start));
  const fresh = { courseId, title: b.outline.title, spans, curriculum: cur, settings: normalizeSettings(b.request?.advanced?.mastery), variants: {} };
  if (!b.mastery) {
    const study = require('./study.cjs');
    fresh.variants = migrateBanks(cur, cur.chapters.flatMap((c) => study.catalog('exam', courseId, [c.label])));
    fresh.migrated = true;
  }
  savePool(courseId, fresh);
  return fresh;
}

/** The class's map: chapters, subchapters, %, locks, tests, the pace and what Continue opens. Null for other classes. */
function map(courseId) {
  const b = buildOf(courseId);
  const pool = poolFor(courseId);
  if (!pool) return b?.outline ? { courseId, making: true, title: b.outline.title, chapters: [] } : null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  const s = pool.settings;
  const own = deps.own();
  const spans = b?.outline ? (b.request?.selfPaced ? [] : spansOf(own._test.assignWeeks(b.outline.chapters, b.request.weeks, b.request.start))) : pool.spans || [];
  const today = (() => {
    const d = deps.now();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  return {
    courseId,
    buildId: b?.id || null,
    title: b?.outline?.title || pool.title || cur.title,
    migrated: !!pool.migrated,
    settings: s,
    writing: b ? own.writingItems(b.id) : false,
    ai: own._test.aiFor().ok,
    chapters: cur.chapters.map((c) => {
      const p = progressOf(cur, st, c.label);
      const t = st.tests[c.label] || {};
      const last = (t.tries || [])[t.tries?.length - 1] || null;
      return {
        label: c.label,
        title: c.title,
        summary: c.summary,
        unlocked: unlocked(cur, st, c.label),
        ...p,
        written: itemsOf(cur, c.label).some((i) => (pool.variants[i.id] || []).length),
        target: spans.find((x) => x.label === c.label)?.end || null,
        test: { ready: testReady(cur, st, c.label), passed: t.passed || null, best: t.best ?? null, tries: (t.tries || []).length, last: last ? { pct: Math.round((last.score / Math.max(1, last.total)) * 100), at: last.at } : null },
        subchapters: c.subchapters.map((x) => ({ id: x.id, title: x.title, implicit: !!x.implicit, keywords: x.keywords.length, ...progressOf(cur, st, c.label, x.id) })),
      };
    }),
    next: nextStep(cur, st),
    pace: paceOf(cur, st, spans, today),
  };
}

/**
 * A learn batch's items (a chapter, or one subchapter): each with its keyword, type and fresh variants. Mastered items
 * only when the person chose to review. { items, settings, writing } or { locked } / null.
 */
function learn(courseId, label, subId = null, review = false) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  if (!unlocked(cur, st, label)) return { locked: true };
  const ch = chapterOf(cur, label);
  const items = itemsOf(cur, label, subId)
    .filter((i) => review || stateOf(st, i.id) !== 'm')
    .map((i) => {
      const kw = keywordOf(cur, i.kw);
      return { id: i.id, sub: i.sub, subTitle: subOf(cur, i.sub)?.title || '', kw: { id: kw.id, term: kw.term, teach: kw.teach }, type: i.type, typeLabel: typeLabel(i.type), state: stateOf(st, i.id), variants: unused(pool, st, i.id) };
    });
  const b = buildOf(courseId);
  // (Nothing written for this chapter yet, or items out of variants: written now, in the background.)
  if (b) ensure(b, label);
  return { label, title: ch.title, summary: ch.summary, items, settings: pool.settings, writing: b ? deps.own().writingItems(b.id) : false, progress: subsProgress(cur, st, label), testReady: testReady(cur, st, label) };
}
const subsProgress = (cur, st, label) => chapterOf(cur, label).subchapters.map((s) => ({ id: s.id, title: s.title, implicit: !!s.implicit, ...progressOf(cur, st, label, s.id) }));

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
  const label = `Chapter ${String(itemId).split('.')[0]}`;
  if (!itemsOf(cur, label).some((i) => i.id === itemId) || !unlocked(cur, st, label)) return null;
  const s = record(st, itemId, String(k || ''), outcome);
  saveState(courseId, st);
  const b = buildOf(courseId);
  if (b) ensure(b, label);
  return { state: s, chapter: progressOf(cur, st, label), progress: subsProgress(cur, st, label), testReady: testReady(cur, st, label) };
}

/** Ask the build to write what this chapter (and the one ahead, when close) still needs. */
function ensure(b, label) {
  const pool = poolFor(b.courseId);
  if (!pool) return;
  const cur = pool.curriculum;
  const st = loadState(b.courseId);
  const wanted = [label, aheadOf(cur, st, label)].filter((l) => l && need(cur, st, pool, l, pool.settings).length);
  if (wanted.length) deps.own().requestItems(b.id, wanted);
}

/** The chapter test: its questions, or { short, writing } while fresh variants are written first. */
function test(courseId, label) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  if (!testReady(cur, st, label)) return { locked: true };
  const r = pickTest(cur, st, pool, label, pool.settings.testSize);
  const b = buildOf(courseId);
  if (r.short) {
    if (b) deps.own().requestItems(b.id, [label]);
    return { short: r.short, writing: true };
  }
  return {
    label,
    title: chapterOf(cur, label).title,
    passMark: pool.settings.passMark,
    questions: r.questions.map(({ item, q }) => ({ item, q, kw: keywordOf(cur, item.split(':')[0])?.term || '', typeLabel: typeLabel(item.split(':')[1]), subTitle: subOf(cur, item.split(':')[0].split('.').slice(0, 2).join('.'))?.title || '' })),
  };
}

/** The test's answers, graded at the end: [{ item, k, right }]. */
function testDone(courseId, label, results) {
  const pool = poolFor(courseId);
  if (!pool) return null;
  const cur = pool.curriculum;
  const st = loadState(courseId);
  if (!testReady(cur, st, label)) return null;
  const clean = (Array.isArray(results) ? results : []).filter((r) => r && typeof r.item === 'string' && itemsOf(cur, label).some((i) => i.id === r.item)).map((r) => ({ item: r.item, k: String(r.k || ''), right: r.right === true }));
  if (!clean.length) return null;
  const out = gradeTest(cur, st, label, clean, pool.settings.passMark);
  saveState(courseId, st);
  const b = buildOf(courseId);
  if (b) ensure(b, out.next || label);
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
}

module.exports = {
  register,
  map,
  learn,
  more,
  answer,
  test,
  testDone,
  forget,
  poolFor,
  loadPool,
  savePool,
  loadState,
  addVariants,
  curriculumOf,
  itemsOf,
  need,
  normalizeSettings,
  typeSlug,
  typeLabel,
  TYPE_LABELS,
  FORMATS,
  DEFAULTS,
  SPACINGS,
  _test: { deps, record, stateOf, progressOf, unlocked, testReady, pickTest, gradeTest, need, aheadOf, paceOf, spansOf, nextStep, migrateBanks, termDefinitions, emptyState, normState, keywordOf, subOf, unused, keyOf, poolFile, stateFile },
};
