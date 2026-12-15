// Written ahead of time (Kea 0.176): practice questions and lessons are ready before the student asks for them.
//
// The owner's call (2026-12-15): waiting while questions or a lesson are written is worse than a little AI spent on
// ones that are never opened. So, behind the daily check, once every class's files and concept maps are in:
//   1. Questions (feature study:questions, reason "ahead") for every must-know concept of
//        - the chapters taught this week and the weeks after it (scholar.questionsAheadWeeks, 1 = this week and next),
//        - every chapter on a test in the next 21 days.
//      Nearest date first, at most scholar.questionsAheadPerDay concepts a day across every class (the rest another
//      day), two at a time. A concept whose saved questions are still right is never written again.
//   2. Lessons (feature study:lesson, reason "ahead") for the must-know concepts of chapters on a test in the next 7
//      days, when none is saved and current: at most scholar.lessonsAheadPerDay a day, after the questions. Written by
//      the same function "Teach me this" uses (lesson.cjs open), so the same route and sharing rules hold.
// Offline, signed out, or the allowance used: the run stops quietly and the rest waits for the next check. Writing on
// demand stays as it was (questions.cjs open and next); spares are only ever written after a miss.
// A class the student made keeps its own questions ahead in madeStudy.cjs (prefetch).
const path = require('path');
const lib = require('./library.cjs');
const { validCode } = require('./safePaths.cjs');

const REASON = 'ahead';
const PER_DAY = 40; // concepts' questions a day, across every class
const LESSONS_PER_DAY = 15;
const TEST_DAYS = 21; // questions: tests this near
const LESSON_DAYS = 7; // lessons: tests this near
const AT_ONCE = 2;

const deps = {
  settings: () => require('../settings.cjs'),
  workspace: () => require('./profiles.cjs').paths().workspace,
  online: () => {
    try {
      const { net } = require('electron');
      return typeof net?.isOnline === 'function' ? net.isOnline() !== false : true;
    } catch {
      return true;
    }
  },
  maps: () => require('./conceptMaps.cjs'),
  questions: () => require('./questions.cjs'),
  lesson: () => require('./lesson.cjs'),
  /** Whether this class code is a class the student made (its questions are kept ahead by madeStudy.cjs). */
  made: (code) => {
    try {
      return !!require('./madeStudy.cjs').outlineFor(code);
    } catch {
      return false;
    }
  },
  /**
   * Each class's chapters, weeks and coming tests, from the class database:
   *   [{ code, chapters: [{ label, title }], weeks: [{ from, to, chapters: [label] }], tests: [{ date, title, chapters: [label] }] }]
   * A week's and a test's chapters are the class's own labels (chapterLinks.cjs).
   */
  classes: async (codes, dbFile = require('./profiles.cjs').paths().db) => {
    const db = require('./db.cjs');
    const links = require('./chapterLinks.cjs');
    const want = new Set(codes);
    const weeks = new Map((await db.weekReadings(dbFile)).map((x) => [x.code, x.weeks]));
    const out = [];
    for (const c of await db.testLinks(dbFile)) {
      if (!want.has(c.code)) continue;
      const own = (labels) => (c.chapters.length ? links.resolve(labels, c.chapters).chapters : []);
      const tests = (await db.upcomingTests(dbFile, c.code)).map((t) => ({ date: String(t.date || '').slice(0, 10), title: t.title, chapters: own(t.chapters) }));
      out.push({ code: c.code, chapters: c.chapters, weeks: (weeks.get(c.code) || []).map((w) => ({ from: w.from, to: w.to, chapters: own(w.chapters) })), tests });
    }
    return out;
  },
  log: (line) => console.log(line),
};

const DAY = 86400000;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (day, n) => dayOf(Date.parse(`${day}T00:00:00Z`) + n * DAY);
const count = (settings, key, fallback) => {
  const n = Math.floor(Number(settings.get(key, fallback)));
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
};

// ---------- Which chapters, and by when ----------
/**
 * The chapters of one class worth writing ahead, nearest date first: [{ chapter, date, why: 'week' | 'test', test? }].
 *   weeks: the class's weekly readings ({ from, to?, chapters }); a week with no last day runs to the day before the
 *   next one starts, seven days at most.
 *   weeksAhead: 0 = this week only, 1 = this week and next (the default), …
 *   testDays: tests from today to this many days on. `weeks: false` leaves the weeks out (the lessons' list).
 */
function plan(cls, { today, weeksAhead = 1, weekStart = 0, testDays = TEST_DAYS, weeks = true } = {}) {
  const best = new Map();
  const put = (chapter, date, why, test) => {
    const had = best.get(chapter);
    if (!had || date < had.date) best.set(chapter, { chapter, date, why, ...(test ? { test } : {}) });
  };
  if (weeks) {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
    const first = addDays(today, -((dow - (Number(weekStart) || 0) + 7) % 7));
    const last = addDays(first, 7 * (1 + Math.max(0, Number(weeksAhead) || 0)) - 1);
    const rows = [...(cls.weeks || [])].filter((w) => w && w.from).sort((a, b) => a.from.localeCompare(b.from));
    rows.forEach((w, i) => {
      const next = rows.slice(i + 1).find((x) => x.from > w.from);
      const cap = addDays(w.from, 6);
      const to = w.to && w.to >= w.from ? w.to : next && addDays(next.from, -1) < cap ? addDays(next.from, -1) : cap;
      // (A week that is under way, or starts before the window ends; one already over is not written for.)
      if (to < today || w.from > last) return;
      // (A week already under way is due now.)
      for (const ch of w.chapters || []) put(ch, w.from < today ? today : w.from, 'week');
    });
  }
  const until = addDays(today, testDays);
  for (const t of cls.tests || []) {
    if (!t || !t.date || t.date < today || t.date > until) continue;
    for (const ch of t.chapters || []) put(ch, t.date, 'test', t.title || '');
  }
  return [...best.values()].sort((a, b) => a.date.localeCompare(b.date) || (a.why === b.why ? 0 : a.why === 'test' ? -1 : 1));
}

/** The chapters of one class in the questions' window (for the daily check: their concept maps are written first). */
async function windowChapters(code, { now = () => Date.now() } = {}) {
  const settings = deps.settings();
  if (settings.get('scholar.questionsAhead', true) === false) return [];
  const cls = (await deps.classes([code])).find((c) => c.code === code);
  if (!cls) return [];
  return plan(cls, { today: dayOf(now()), weeksAhead: count(settings, 'scholar.questionsAheadWeeks', 1), weekStart: settings.get('scholar.weekStart', '0') }).map((p) => p.chapter);
}

// ---------- The day's allowance ----------
const dayFile = (ws) => path.join(ws, 'data', 'library', 'ahead-day.json');
function dayRecord(ws, today) {
  const saved = lib.readJson(dayFile(ws), null);
  return saved?.day === today ? { day: today, questions: Number(saved.questions) || 0, lessons: Number(saved.lessons) || 0 } : { day: today, questions: 0, lessons: 0 };
}

/** Run `fn` over `list`, `AT_ONCE` at a time, until one says stop (returns false). */
async function inPairs(list, fn) {
  for (let i = 0; i < list.length; i += AT_ONCE) {
    const rs = await Promise.all(list.slice(i, i + AT_ONCE).map((x) => fn(x).catch(() => false)));
    if (rs.some((r) => r === false)) return i;
  }
  return -1;
}

// ---------- The run ----------
let running = Promise.resolve();
/**
 * Write ahead for these classes (the ones the daily check just collected). One run at a time.
 * Resolves { questions: { wrote, waiting, stopped? }, lessons: { wrote, waiting, stopped? }, skipped? }.
 */
function run(opts = {}) {
  const p = running.then(() => runNow(opts));
  running = p.catch(() => {});
  return p;
}
async function runNow({ codes = [], ws = deps.workspace(), now = () => Date.now(), log = deps.log } = {}) {
  const none = { questions: { wrote: 0, waiting: 0 }, lessons: { wrote: 0, waiting: 0 } };
  const settings = deps.settings();
  const wantQ = settings.get('scholar.questionsAhead', true) !== false;
  const wantL = settings.get('scholar.lessonsAhead', true) !== false;
  if (!wantQ && !wantL) return { ...none, skipped: 'off' };
  if (!deps.online()) return { ...none, skipped: 'offline' };
  const Q = deps.questions();
  const maps = deps.maps();
  const mine = [...new Set(codes)].filter((c) => validCode(c) && !deps.made(c) && Q.active(c));
  if (!mine.length) return { ...none, skipped: 'nothing' };
  const classes = await deps.classes(mine);
  const today = dayOf(now());
  const day = dayRecord(ws, today);
  const save = () => lib.writeJson(dayFile(ws), day);
  const mapOf = new Map();
  const mapFor = (code, chapter) => {
    const k = `${code}|${chapter}`;
    if (!mapOf.has(k)) mapOf.set(k, maps.get(code, chapter, { ws }) || null);
    return mapOf.get(k);
  };
  /** Every must-know concept of the planned chapters, nearest date first across the classes. */
  const targets = (opts) => {
    const out = [];
    for (const cls of classes)
      for (const p of plan(cls, { today, ...opts })) {
        const map = mapFor(cls.code, p.chapter);
        if (!map) continue;
        const must = new Set(map.mustKnow || []);
        for (const concept of map.concepts || []) if (must.has(concept.id)) out.push({ code: cls.code, map, concept, date: p.date });
      }
    // (A stable sort: within a date, each class's chapters stay in their own order.)
    return out.sort((a, b) => a.date.localeCompare(b.date));
  };
  const result = { questions: { wrote: 0, waiting: 0 }, lessons: { wrote: 0, waiting: 0 } };

  // 1. Questions.
  let stopped = false;
  if (wantQ) {
    const cap = count(settings, 'scholar.questionsAheadPerDay', PER_DAY);
    const stale = targets({ weeksAhead: count(settings, 'scholar.questionsAheadWeeks', 1), weekStart: settings.get('scholar.weekStart', '0') }).filter((t) => !Q.current(t.code, t.map, t.concept, { ws }));
    const todo = stale.slice(0, Math.max(0, cap - day.questions));
    const done = [];
    const at = await inPairs(todo, async (t) => {
      const r = await Q.ensure(t.code, t.map, t.concept, { ws, reason: REASON });
      // (Offline, signed out, or the allowance is used: the rest wait for the next check rather than fail one by one.)
      if (r.error || r.offline || r.stale) return false;
      if (r.wrote) {
        day.questions++;
        save();
        done.push(t);
      }
      return true;
    });
    stopped = at >= 0;
    result.questions = { wrote: done.length, waiting: stale.length - done.length, ...(stopped ? { stopped: true } : {}) };
    if (done.length || result.questions.waiting) {
      const by = new Map();
      for (const t of done) by.set(`${t.code} ${t.map.chapter}`, (by.get(`${t.code} ${t.map.chapter}`) || 0) + 1);
      const wrote = done.length ? `questions for ${done.length} concept${done.length === 1 ? '' : 's'} (${[...by].map(([k, n]) => `${k}: ${n}`).join('; ')})` : 'no questions';
      const wait = result.questions.waiting ? `; ${result.questions.waiting} concept${result.questions.waiting === 1 ? ' waits' : 's wait'} for another day${stopped ? ' (Kea’s AI couldn’t be reached, or its allowance is used)' : ` (at most ${cap} a day: Settings → Classes → Advanced)`}` : '';
      log(`Written ahead: ${wrote}${wait}.`);
    }
  }

  // 2. Lessons, for tests this week. (Not when the questions just stopped: the same call would fail the same way.)
  if (wantL && !stopped) {
    const L = deps.lesson();
    const cap = count(settings, 'scholar.lessonsAheadPerDay', LESSONS_PER_DAY);
    const isCurrent = (t) => {
      const saved = lib.readJson(L.lessonFile(t.code, t.concept.id, ws), null)?.shared;
      return !!saved?.lesson && saved.promptId === L.PROMPT_ID && saved.fingerprint === L.inputsFor(t.code, t.map, t.concept, { ws }).fingerprint;
    };
    const stale = targets({ weeks: false, testDays: LESSON_DAYS }).filter((t) => !isCurrent(t));
    const todo = stale.slice(0, Math.max(0, cap - day.lessons));
    const done = [];
    const at = await inPairs(todo, async (t) => {
      const r = await L.open({ code: t.code, chapter: t.map.chapter, conceptId: t.concept.id, ws, ahead: true });
      if (!r || r.error || r.note || !isCurrent(t)) return false;
      day.lessons++;
      save();
      done.push(t);
      // (A question whose case the new lesson works is written again now, not when the student opens Study.)
      if (wantQ) await Q.ensure(t.code, t.map, t.concept, { ws, reason: REASON }).catch(() => null);
      return true;
    });
    result.lessons = { wrote: done.length, waiting: stale.length - done.length, ...(at >= 0 ? { stopped: true } : {}) };
    if (done.length || result.lessons.waiting) {
      const wait = result.lessons.waiting ? `; ${result.lessons.waiting} wait${result.lessons.waiting === 1 ? 's' : ''} for another day${at >= 0 ? ' (Kea’s AI couldn’t be reached, or its allowance is used)' : ` (at most ${cap} a day: Settings → Classes → Advanced)`}` : '';
      log(`Written ahead: ${done.length} lesson${done.length === 1 ? '' : 's'} for tests in the next ${LESSON_DAYS} days${done.length ? ` (${done.map((t) => `${t.code} ${t.concept.name}`).join('; ')})` : ''}${wait}.`);
    }
  }
  return result;
}

module.exports = { REASON, PER_DAY, LESSONS_PER_DAY, TEST_DAYS, LESSON_DAYS, plan, windowChapters, run, _test: { deps, dayFile } };
