// Concept states (Kea 0.173): where the student stands on each must-know idea of a real class, and the bar's counts.
//
// The unit is a must-know concept of a chapter's concept map (conceptMaps.cjs). Its state comes from the answers saved
// for its questions (questions.cjs; attempts.json, study.cjs), one must-know line at a time:
//
//   'n' Not started   no answer and no lesson yet.
//   'l' Learning      studied (Teach me this opened on it) or missed.
//   'a' Almost        right once without help.
//   'm' Mastered      right without help again in a later session, or after at least 8 other questions in between.
//                     Known cold (right the first time, with no lesson before) is Mastered at once, with one quiet
//                     re-check a few days later.
//
// "Without help": not a relearn answer (the question shown again just after its miss), not in a session where Teach me
// this was opened on the concept earlier, and not a spare (one more question on the line) in a session where that line
// was missed. A helped right answer counts as studied, never as progress past Learning.
// A miss moves Mastered to Almost (so a missed re-check does) and Almost to Learning. It is never red.
//
// A concept is as far along as its least-known line: Mastered when every line is, Almost when every line is Almost or
// better, Learning once anything on it was answered or taught. A line with no question written yet doesn't count.
//
// Red ('x' in the counts) is only for a concept whose question on a real test or practice test was missed
// (testQuestions.cjs, `right: false`), until study brings the concept to Almost or Mastered. A miss in practice never
// makes anything red.
//
// A class the student made (Kea 0.174, madeStudy.cjs) is counted the same way, with three additions its overlay gives:
// a concept's lines are its question kinds whether or not their questions are written yet; a line with no answer can
// start from a proof kept with the class (two right answers in the "What do you already know?" probe, or progress
// from before 0.174); and a concept's state is adjusted by what happened outside practice (one right in the probe:
// Almost; two misses on a lesson's check: Learning; missed on a failed chapter test: red until answered right again).
//
// A note reviewed (Kea 0.175, notes.cjs: "Review your notes") counts too, on every line of its concept: "Not quite" is
// a miss, and "Got it" counts like a right answer without help only in a later session (tags 'v-' and 'v+').
//
// attempts.json: { [set]: [{ at, sid?, items: [[k, right, tag?]] }] }. `sid` is the study session the answers were
// given in (the Study stream's, since 0.173; without one, the day of `at`). Tag 'r' is a relearn answer; tag 't' with
// right null is "Teach me this was opened from this question" (it counts in no score).
const fs = require('fs');
const path = require('path');
const lib = require('./library.cjs');
const { validCode } = require('./safePaths.cjs');

/** Other questions that must come between two right answers for the second to prove it, in one session. */
const GAP = 8;
/** Days until a concept known cold is asked once more. */
const RECHECK_DAYS = 3;
const DAY = 864e5;
/** How long after the last thing done on a concept a note's "Got it" starts to count as a later session. */
const REVIEW_GAP = 2 * 36e5;
const ORDER = ['m', 'a', 'l', 'x', 'n'];
const NAMES = { m: 'mastered', a: 'almost', l: 'learning', x: 'missed on a test', n: 'not started' };

const deps = {
  workspace: () => require('./profiles.cjs').paths().workspace,
  study: () => require('./study.cjs'),
  questions: () => require('./questions.cjs'),
  maps: () => require('./conceptMaps.cjs'),
  testQuestions: (code, ws) => require('./testQuestions.cjs').read(code, ws).questions || [],
  attempts: () => require('./study.cjs').attempts(),
  /** A made class's overlay ({ lines(concept), seed(conceptId, line), adjust(conceptId, state, { miss, right }) }), else null. */
  made: (code) => {
    try {
      return require('./madeStudy.cjs').overlay(code);
    } catch {
      return null;
    }
  },
};

/**
 * Every saved answer and lesson opening, oldest first: [{ k, ok, r, t, at, sid }]. Within one save the order given is
 * the order answered. An answer left unmarked is not an event.
 */
function eventsFrom(attempts) {
  const out = [];
  let seq = 0;
  for (const list of Object.values(attempts || {}))
    for (const a of Array.isArray(list) ? list : []) {
      const at = String(a?.at || '');
      const sid = String(a?.sid || '') || `day-${at.slice(0, 10)}`;
      for (const it of Array.isArray(a?.items) ? a.items : []) {
        if (!Array.isArray(it) || typeof it[0] !== 'string') continue;
        const [k, ok, tag] = it;
        if (tag === 't') out.push({ k, t: true, at, sid, n: seq++ });
        else if (tag === 'w') out.push({ k, w: true, at, sid, n: seq++ });
        else if (tag === 'v+' || tag === 'v-') out.push({ k, v: true, ok: tag === 'v+', at, sid, n: seq++ });
        else if (ok != null) out.push({ k, ok: !!ok, r: tag === 'r', at, sid, n: seq++ });
      }
    }
  return out.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.n - y.n));
}

/**
 * The state of every must-know line that has an answer, and which concepts were taught.
 *   events     eventsFrom()
 *   where      (k) => { concept, line, spare } | null: the question's concept and must-know line (null: not a concept
 *              question, which still counts as one of the "other questions in between")
 *   studied    (concept, at) => boolean: a lesson was saved for the concept before `at` (for lessons opened from
 *              somewhere other than a question)
 * Returns { lines: Map(`${concept}|${line}` → { state, cold, coldAt, recheck, k }), taught: Set(concept) }.
 */
function linesFrom(events, where, { now = Date.now(), studied = () => false } = {}) {
  const lines = new Map();
  const taught = new Set(); // concepts a lesson was opened on, ever
  const taughtIn = new Set(); // `${concept}|${sid}`
  const missedIn = new Set(); // `${line key}|${sid}`
  const keys = []; // the line key of each answer so far, in order (null for other questions)
  const last = new Map(); // concept → { sid, at } of the last thing done on it (a lesson, an answer, a note)
  for (const e of events) {
    const w = where(e.k);
    const before = w ? last.get(w.concept) : null;
    if (w) last.set(w.concept, { sid: e.sid, at: e.at });
    if (e.w || e.v) {
      // A note written ('w') only marks the session. A note reviewed ('v') moves every line of its concept:
      //   "Not quite" is a miss (Mastered to Almost, anything else to Learning: never lower, never red);
      //   "Got it" counts like a right answer without help only in a later session (another session than the last
      //   thing done on the concept, and at least REVIEW_GAP after it), and lifts a line to Almost at most;
      //   otherwise it only counts as studied.
      // A note comes after a lesson, so a line is never "known cold" from a review.
      if (!w || !e.v) continue;
      const later = !taughtIn.has(`${w.concept}|${e.sid}`) && (!before || (before.sid !== e.sid && Date.parse(e.at) - Date.parse(before.at) >= REVIEW_GAP));
      for (const line of w.lines || []) {
        const key = `${w.concept}|${line}`;
        let s = lines.get(key);
        if (!s) lines.set(key, (s = { state: 'l', cold: false, coldAt: '', anchor: null, k: '' }));
        if (!e.ok) {
          if (s.state === 'm') (s.state = 'a'), (s.anchor = { at: keys.length, sid: e.sid });
          else s.state = 'l';
          s.cold = false;
        } else if (s.state === 'n' || !later) {
          if (s.state === 'n') s.state = 'l';
        } else if (s.state === 'l') {
          s.state = 'a';
          s.anchor = { at: keys.length, sid: e.sid };
        }
        // (Never Mastered from a self-rated review: green means a question was answered right in a later session.)
      }
      continue;
    }
    if (e.t) {
      if (w) taught.add(w.concept), taughtIn.add(`${w.concept}|${e.sid}`);
      continue;
    }
    const at = keys.length;
    if (!w) {
      keys.push(null);
      continue;
    }
    const key = `${w.concept}|${w.line}`;
    keys.push(key);
    let s = lines.get(key);
    if (!s) {
      // (A lesson before the first answer: the idea was studied, so a first right answer isn't "known cold".)
      s = { state: taught.has(w.concept) || studied(w.concept, e.at) ? 'l' : 'n', cold: false, coldAt: '', anchor: null, k: e.k };
      lines.set(key, s);
    }
    if (!e.ok) {
      missedIn.add(`${key}|${e.sid}`);
      if (s.state === 'm') (s.state = 'a'), (s.anchor = { at, sid: e.sid });
      else s.state = 'l';
      s.cold = false;
      continue;
    }
    const helped = e.r || taughtIn.has(`${w.concept}|${e.sid}`) || (w.spare && missedIn.has(`${key}|${e.sid}`));
    if (helped) {
      if (s.state === 'n') s.state = 'l';
      continue;
    }
    if (s.state === 'n') {
      s.state = 'm';
      s.cold = true;
      s.coldAt = e.at;
      s.coldSid = e.sid;
      s.k = e.k;
    } else if (s.state === 'l') {
      s.state = 'a';
      s.anchor = { at, sid: e.sid };
    } else if (s.state === 'a') {
      const others = s.anchor ? keys.slice(s.anchor.at + 1, at).filter((x) => x !== key).length : GAP;
      if (!s.anchor || e.sid !== s.anchor.sid || others >= GAP) s.state = 'm';
    } else if (s.cold && e.sid !== s.coldSid && Date.parse(e.at) - Date.parse(s.coldAt) >= RECHECK_DAYS * DAY) {
      // (The re-check, right: nothing more to confirm.)
      s.cold = false;
    }
  }
  for (const s of lines.values()) s.recheck = s.state === 'm' && s.cold && now - Date.parse(s.coldAt) >= RECHECK_DAYS * DAY;
  return { lines, taught };
}

/** A concept's state from its lines' states (the lines that have a question), and whether it was taught. */
function conceptState(states, taught = false) {
  const list = states.length ? states : ['n'];
  if (states.length && list.every((s) => s === 'm')) return 'm';
  if (states.length && list.every((s) => s === 'm' || s === 'a')) return 'a';
  return taught || list.some((s) => s !== 'n') ? 'l' : 'n';
}

const zero = () => ({ m: 0, a: 0, l: 0, x: 0, n: 0 });
const add = (a, b) => Object.fromEntries(ORDER.map((k) => [k, (a[k] || 0) + (b[k] || 0)]));
const total = (c) => ORDER.reduce((n, k) => n + (c[k] || 0), 0);
/** "12 mastered · 3 almost · 5 learning · 8 not started" ("2 missed on a test" joins only when there are any). */
function countsText(c) {
  if (!total(c)) return 'No ideas listed yet';
  return ORDER.filter((k) => k !== 'x' || c.x).map((k) => `${c[k] || 0} ${NAMES[k]}`).join(' · ');
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 300);

/** The concepts of a chapter's map whose question on a real test or practice test was missed: Set(concept id). */
function missedOnTests(map, testQuestions) {
  const out = new Set();
  const missed = (testQuestions || []).filter((q) => q && q.right === false && q.prompt && (q.chapters || []).includes(map.chapter));
  if (!missed.length) return out;
  const want = new Set(missed.map((q) => norm(String(q.prompt).replace(/\s+/g, ' ').trim().slice(0, 300))));
  const lineIds = new Set((map.lines || []).filter((l) => want.has(norm(l.text))).map((l) => l.id));
  if (!lineIds.size) return out;
  for (const [id, covers] of Object.entries(map.covers || {})) if ((covers || []).some((l) => lineIds.has(l))) out.add(id);
  return out;
}

/**
 * A class's chapters, each with its must-know concepts' states and the bar's counts:
 *   { chapters: { [label]: { counts: { m, a, l, x, n }, total, concepts: [{ id, name, state, test }] } },
 *     recheck: [question keys due for the one re-check] }
 * A chapter with no concept map yet is not listed (Kea lists its ideas when the student starts it).
 */
function forClass(code, { ws = deps.workspace(), chapters = null, now = Date.now(), attempts = null } = {}) {
  const out = { chapters: {}, recheck: [] };
  if (!validCode(code)) return out;
  const maps = deps.maps();
  const saved = deps.questions().forClass(code, { ws, all: true });
  const byKey = new Map(saved.map((q) => [q.k, { concept: `${q.chapter}\u0000${q.conceptId}`, line: String(q.line || q.k), spare: !!q.spare }]));
  const made = deps.made(code);
  // (A made class: every question's place is known from the outline, so answers given on another PC count here too.)
  if (made?.keys) {
    const all = maps.list(code, { ws }).map((row) => maps.get(code, row.chapter, { ws })).filter(Boolean);
    for (const [k, w] of made.keys(all)) if (!byKey.has(k)) byKey.set(k, w);
  }
  const lessonsDir = path.join(lib.libraryDir(code, ws), 'lessons');
  const lessonAt = new Map();
  const lessonTime = (concept) => {
    if (!lessonAt.has(concept)) {
      const id = concept.split('\u0000')[1] || '';
      let t = null;
      try {
        t = fs.statSync(path.join(lessonsDir, `${String(id).replace(/[^a-z0-9._-]/gi, '-').slice(0, 120) || 'concept'}.json`)).mtimeMs;
      } catch {}
      lessonAt.set(concept, t);
    }
    return lessonAt.get(concept);
  };
  const events = eventsFrom(attempts || deps.attempts());
  // A concept's lines: its must-know lines that have a question (a made class: its question kinds).
  const mineOf = (map, c) => (made ? made.lines(c) : [...new Set(saved.filter((q) => q.chapter === map.chapter && q.conceptId === c.id && !q.spare).map((q) => String(q.line || q.k)))]);
  // (A note's events, notes.cjs: "note:<chapter>\u0000<concept id>" stands for every line of that concept.)
  const noted = new Map();
  const noteWhere = (ck) => {
    if (!noted.has(ck)) {
      const [chapter, id] = ck.split('\u0000');
      const map = maps.get(code, chapter, { ws });
      const c = map?.concepts?.find((x) => x.id === id);
      noted.set(ck, c ? { concept: ck, lines: mineOf(map, c) } : null);
    }
    return noted.get(ck);
  };
  const { lines, taught } = linesFrom(events, (k) => byKey.get(k) || (String(k).startsWith('note:') ? noteWhere(String(k).slice(5)) : null), { now, studied: (concept, at) => lessonTime(concept) != null && lessonTime(concept) < Date.parse(at) });
  const want = chapters && chapters.length ? new Set(chapters) : null;
  // (A made class: when each concept was last missed, and last answered right, for its overlay.)
  const times = new Map();
  if (made)
    for (const e of events) {
      const w = e.t ? null : byKey.get(e.k);
      if (!w) continue;
      const t = times.get(w.concept) || { miss: '', right: '' };
      if (!e.ok) t.miss = e.at;
      else if (!e.r) t.right = e.at;
      times.set(w.concept, t);
    }
  let tests = [];
  try {
    tests = deps.testQuestions(code, ws);
  } catch {}
  for (const row of maps.list(code, { ws })) {
    if (want && !want.has(row.chapter)) continue;
    const map = maps.get(code, row.chapter, { ws });
    if (!map || !Array.isArray(map.concepts)) continue;
    const red = missedOnTests(map, tests);
    const must = new Set(map.mustKnow || []);
    const counts = zero();
    const concepts = [];
    for (const c of map.concepts) {
      if (!must.has(c.id)) continue;
      const ck = `${map.chapter}\u0000${c.id}`;
      const mine = mineOf(map, c);
      const states = mine.map((line) => lines.get(`${ck}|${line}`)?.state || (made && made.seed(c.id, line)) || 'n');
      let state = conceptState(states, taught.has(ck) || lessonTime(ck) != null);
      let test = red.has(c.id);
      if (test && (state === 'n' || state === 'l')) state = 'x';
      if (made) {
        state = made.adjust(c.id, state, times.get(ck) || { miss: '', right: '' });
        test = state === 'x';
      }
      counts[state]++;
      concepts.push({ id: c.id, name: c.name, state, ...(test ? { test: true } : {}) });
      for (const line of mine) {
        const s = lines.get(`${ck}|${line}`);
        if (s?.recheck && s.k) out.recheck.push(s.k);
      }
    }
    out.chapters[map.chapter] = { counts, total: total(counts), concepts };
  }
  return out;
}

module.exports = { GAP, REVIEW_GAP, RECHECK_DAYS, ORDER, NAMES, eventsFrom, linesFrom, conceptState, countsText, missedOnTests, forClass, zero, add, total, _test: { deps } };
