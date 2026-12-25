// Concept states: where the student stands on each must-know idea of a class, and the bar's counts.
//
// The ladder (the owner, 2026-12-15; Kea 0.179). The unit is a must-know concept of a chapter's concept map
// (conceptMaps.cjs). Its state comes from what is saved with the study answers (attempts.json, study.cjs), one
// must-know line at a time:
//
//   'n' Not started   nothing done on it yet.
//   'l' Learning      its lesson was finished, or it was practised (right or wrong).
//   'm' Mastered      answered right in a quiz, without help: a Practice test, a made class's chapter test, or the
//                     made class's "What do you already know?" questions.
//
// There is no "Almost". Practice alone never makes anything Mastered, however often it is right: "we cover all the
// material then go to that quiz mode and that is where you earn it". A miss in a quiz drops a line to Learning. A miss
// in practice changes nothing that was earned in a quiz.
//
// A concept is as far along as its least-known line: Mastered when every line that has a question is, Learning once
// anything on it was answered, taught or practised. A line with no question written yet doesn't count.
//
// Which answers are a quiz: the session id they were saved with (attempts.json `sid`).
//   "quiz-…"   a quiz (PracticeTest.tsx, MadeClass.tsx's chapter test and probe).
//   "p-…"      practice, saved by Kea 0.179 or newer (the Study stream, a made class's practice round).
//   anything else (or none): saved by an older Kea, before quizzes were told apart. Those answers are counted the way
//   that Kea counted them, so what was Mastered then stays Mastered (right without help, then right again in a later
//   session or after 8 other questions; right the first time with no lesson before). What was "Almost" reads as
//   Learning.
//
// Red ('x', "Missed") is a concept whose question on a real test or practice test from the class site was missed
// (testQuestions.cjs, `right: false`), until it is Mastered. On the bar (each concept's `shown`, and the counts), a
// concept that isn't Mastered and whose last answer was wrong, in practice or a quiz, is red too, until a question on
// it is answered right or its lesson is finished (never from a made class's "What do you already know?" questions) (the owner, 2026-12-17: the bar shows what the student has done, green, yellow and red). That
// is only what is shown: `state`, which ordering, tests and the made class's path go by, keeps the ladder above.
//
// A new or replaced study guide only adds (the owner, 2026-12-25; conceptMaps.cjs keepOld): the chapter's ideas and
// lines stay, each with what was earned on it. A line that is new from the guide has no answer, so it is Not started,
// and the bar falls by the share that is new. An idea that gains a new line is Learning until that line is right in
// a quiz. A line reworded (the same topic words, none swapped for another) is the same line and keeps what it earned;
// a line about something else, however alike it reads, is a new one. Progress follows the line: answers are kept
// under an idea's id and a line's id, so a line stays under the idea it was under even when the AI groups or splits
// the chapter's ideas another way (conceptMaps.cjs mergeIds).
//
// A lesson finished in Teach me this is saved as tag 't' under lessonKey() (chunks.cjs): the concept is Learning. So
// is "Teach me this" opened from a question (tag 't' on the question). A saved lesson file by itself says nothing: a
// lesson written and never read is not studied.
//
// A class the student made (madeStudy.cjs) is counted the same way, with what its overlay gives: a concept's lines are
// its question kinds whether or not their questions are written yet; a line with no answer can start from a proof kept
// with the class (both right in the probe, or progress from before 0.174); and a concept missed on a failed chapter
// test is red until it is answered right again.
//
// A note reviewed (notes.cjs: "Review your notes") counts as studied: Learning, never more.
//
// attempts.json: { [set]: [{ at, sid?, items: [[k, right, tag?]] }] }. Tag 'r' is a relearn answer; tag 't' with right
// null is "a lesson" (it counts in no score); 'w', 'v+', 'v-' are a note written and reviewed.
const fs = require('fs');
const path = require('path');
const lib = require('./library.cjs');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;

/** (Older answers only.) Other questions that had to come between two right answers for the second to prove it. */
const GAP = 8;
const ORDER = ['m', 'l', 'x', 'n'];
const NAMES = { m: 'mastered', l: 'learning', x: 'missed', n: 'not started' };
/** The session ids of Kea 0.179 and newer: a quiz, and practice. */
const QUIZ = /^quiz-/;
const NEW = /^(?:quiz|p)-/;
const isQuiz = (sid) => QUIZ.test(String(sid || ''));

const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'note';
/**
 * The key a concept's lesson (and its note) is saved under with the study answers. (The "note:" spelling is the one
 * notes.cjs has used since 0.175, so an older Kea on another computer reads a finished lesson as studied too.)
 */
const lessonKey = (chapter, conceptId) => `note:${chapter}\u0000${conceptId}`;
const lessonBucket = (code) => `stream-notes-${slug(code)}`;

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
 * Every saved answer and lesson, oldest first: [{ k, ok, r, t, at, sid }]. Within one save the order given is the
 * order answered. An answer left unmarked is not an event.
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
 *   where      (k) => { concept, line, spare } | { concept, lines } | null: the question's concept and must-know line,
 *              or a lesson's or note's concept with all its lines (null: not a concept question)
 *   studied    (concept, at) => boolean: for answers saved by an older Kea only, whether a lesson was saved for the
 *              concept before `at` (so a first right answer after reading it isn't "known cold")
 * Returns { lines: Map(`${concept}|${line}` → { state: 'n' | 'l' | 'm', k }), taught: Set(concept) }.
 */
function linesFrom(events, where, { studied = () => false } = {}) {
  const lines = new Map();
  const taught = new Set(); // concepts a lesson was finished or opened on, ever
  const missed = new Map(); // concept → its last answer was wrong (red on the bar)
  const taughtIn = new Set(); // `${concept}|${sid}`
  const missedIn = new Set(); // `${line key}|${sid}`
  const keys = []; // the line key of each answer so far, in order (null for other questions)
  for (const e of events) {
    const w = where(e.k);
    if (e.w || e.v) {
      // A note written only marks the day. A note reviewed, either way, is studying: Not started becomes Learning.
      if (!w || !e.v) continue;
      for (const line of w.lines || []) {
        const key = `${w.concept}|${line}`;
        const s = lines.get(key);
        if (!s) lines.set(key, { state: 'l', was: 'l', cold: false, anchor: null, k: '' });
        else if (s.state === 'n') s.state = s.was = 'l';
      }
      continue;
    }
    if (e.t) {
      if (w) taught.add(w.concept), taughtIn.add(`${w.concept}|${e.sid}`), missed.delete(w.concept);
      continue;
    }
    const at = keys.length;
    if (!w || !w.line) {
      keys.push(null);
      continue;
    }
    const key = `${w.concept}|${w.line}`;
    keys.push(key);
    const old = !NEW.test(e.sid);
    let s = lines.get(key);
    if (!s) {
      // (`was`: the state by the older rules, 'a' included, which only older answers move on from.)
      const start = old && (taught.has(w.concept) || studied(w.concept, e.at)) ? 'l' : 'n';
      s = { state: start, was: start, cold: false, anchor: null, k: e.k };
      lines.set(key, s);
    }
    // (Red on the bar: the last answer on the concept was wrong. A right answer on it, or its lesson, clears it. The
    // made class's "What do you already know?" questions never make anything red: nothing there counts against you.)
    if (!/^quiz-probe-/.test(e.sid)) missed.set(w.concept, !e.ok);
    if (!old) {
      // Kea 0.179 and newer. A quiz: right is Mastered, a miss is Learning. Practice: studied, and nothing more.
      if (isQuiz(e.sid)) s.state = s.was = e.ok && !e.r ? 'm' : 'l';
      else if (s.state === 'n') s.state = s.was = 'l';
      s.cold = false;
      s.anchor = null;
      continue;
    }
    // An answer saved by an older Kea, counted the way it was then.
    if (!e.ok) {
      missedIn.add(`${key}|${e.sid}`);
      if (s.was === 'm') (s.was = 'a'), (s.anchor = { at, sid: e.sid });
      else s.was = 'l';
      s.cold = false;
    } else {
      const helped = e.r || taughtIn.has(`${w.concept}|${e.sid}`) || (w.spare && missedIn.has(`${key}|${e.sid}`));
      if (helped) {
        if (s.was === 'n') s.was = 'l';
      } else if (s.was === 'n') {
        s.was = 'm';
        s.cold = true;
        s.k = e.k;
      } else if (s.was === 'l') {
        s.was = 'a';
        s.anchor = { at, sid: e.sid };
      } else if (s.was === 'a') {
        const others = s.anchor ? keys.slice(s.anchor.at + 1, at).filter((x) => x !== key).length : GAP;
        if (!s.anchor || e.sid !== s.anchor.sid || others >= GAP) s.was = 'm';
      }
    }
    // (What was "Almost" reads as Learning.)
    s.state = s.was === 'a' ? 'l' : s.was;
  }
  return { lines, taught, missed };
}

/** A concept's state from its lines' states (the lines that have a question), and whether it was taught. */
function conceptState(states, taught = false) {
  if (states.length && states.every((s) => s === 'm')) return 'm';
  return taught || states.some((s) => s !== 'n') ? 'l' : 'n';
}

const zero = () => ({ m: 0, l: 0, x: 0, n: 0 });
const add = (a, b) => Object.fromEntries(ORDER.map((k) => [k, (a[k] || 0) + (b[k] || 0)]));
const total = (c) => ORDER.reduce((n, k) => n + (c[k] || 0), 0);
/** "12 mastered · 5 learning · 8 not started" ("2 missed" joins only when there are any). */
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
 *   { chapters: { [label]: { counts: { m, l, x, n }, total, concepts: [{ id, name, state, test }] } },
 *     recheck: [] (Kea 0.173 to 0.178 asked a known-cold idea once more; nothing is re-checked now) }
 * A chapter with no concept map yet is not listed (Kea lists its ideas when the student starts it).
 */
function forClass(code, { ws = deps.workspace(), chapters = null, attempts = null } = {}) {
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
  // (For answers saved by an older Kea only: when the concept's lesson was saved, whole or in parts.)
  const lessonTime = (concept) => {
    if (!lessonAt.has(concept)) {
      const id = concept.split('\u0000')[1] || '';
      const name = `${String(id).replace(/[^a-z0-9._-]/gi, '-').slice(0, 120) || 'concept'}`;
      let t = null;
      for (const f of [`${name}.json`, `${name}.chunks.json`])
        try {
          const m = fs.statSync(path.join(lessonsDir, f)).mtimeMs;
          if (t == null || m < t) t = m;
        } catch {}
      lessonAt.set(concept, t);
    }
    return lessonAt.get(concept);
  };
  const events = eventsFrom(attempts || deps.attempts());
  // A concept's lines: its must-know lines that have a question (a made class: its question kinds).
  const mineOf = (map, c) => (made ? made.lines(c) : [...new Set(saved.filter((q) => q.chapter === map.chapter && q.conceptId === c.id && !q.spare).map((q) => String(q.line || q.k)))]);
  // (A lesson's and a note's events, lessonKey(): "note:<chapter>\u0000<concept id>" stands for every line of that concept.)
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
  const { lines, taught, missed } = linesFrom(events, (k) => byKey.get(k) || (String(k).startsWith('note:') ? noteWhere(String(k).slice(5)) : null), { studied: (concept, at) => lessonTime(concept) != null && lessonTime(concept) < Date.parse(at) });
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
      let state = conceptState(states, taught.has(ck));
      let test = red.has(c.id);
      if (test && state !== 'm') state = 'x';
      if (made) {
        state = made.adjust(c.id, state, times.get(ck) || { miss: '', right: '' });
        test = state === 'x';
      }
      // (On the bar, Missed too: not Mastered, and the last answer on it was wrong.)
      const shown = state !== 'm' && missed.get(ck) ? 'x' : state;
      counts[shown]++;
      concepts.push({ id: c.id, name: c.name, state, shown, ...(test ? { test: true } : {}) });
    }
    out.chapters[map.chapter] = { counts, total: total(counts), concepts };
  }
  return out;
}

module.exports = { GAP, ORDER, NAMES, QUIZ, isQuiz, lessonKey, lessonBucket, eventsFrom, linesFrom, conceptState, countsText, missedOnTests, forClass, zero, add, total, _test: { deps } };
