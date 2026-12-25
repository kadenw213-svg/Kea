// Written ahead of time (Kea 0.176): practice questions are ready before the student asks for them.
//
// The owner's call (2026-12-15): waiting while questions are written is worse than a little AI spent on ones that are
// never opened. So, behind the daily check, once every class's files and concept maps are in:
//   1. Questions (feature study:questions, reason "ahead") for every must-know concept of
//        - the chapters taught this week and the weeks after it (scholar.questionsAheadWeeks, 1 = this week and next),
//        - every chapter on a test in the next 21 days.
//      Nearest date first, at most scholar.questionsAheadPerDay concepts a day across every class (the rest another
//      day), two at a time. A concept whose saved questions are still right is never written again.
//   0. A class being set up (firstRun: a class with no questions yet and maps for fewer than half its chapters): its
//      maps and questions are written in large batches (reason "setup"), the nearest tests and this week first, then
//      the rest in the class's own order: at most 20 maps and 150 ideas a run, and a run every two hours until the
//      whole class is done (about a day). It always ends: an idea that can't be written is passed over, and a class
//      still not done after three days is filled in day by day like any other.
// Kea 0.179 (the 2026-12-15 audit):
//   - Teaching is live now: no lesson or lesson section is written ahead any more (it was step 2 here).
//   - An idea whose call fails by itself (the answer cut at the limit, a refusal, an answer that can't be read) is
//     skipped and everything else goes on. It is tried again on a later day, three times in all, then left (it is
//     still written when the student opens it). It used to stop the whole run, every day, and be paid for each day.
//   - Only a failure every call would meet stops the run: offline, signed out, the allowance used, the AI busy.
//   - Background writing leaves room for the student: the Kea account stops it at a share of the day's allowance
//     (KeaC 0.38, code background_cap), so live teaching and asks still have about a quarter of the day.
//   - The day is the student's own day (localDay.cjs): the counts start again at their midnight, not at 5 pm.
//   - A computer that doesn't check the class site writes nothing: it reads what the one that does has shared.
// Writing on demand stays as it was (questions.cjs open and next).
// No repeat questions (2026-12-24): a line's new versions are written when the student answers on it (questions.cjs
// reserve). Here, after the day's questions and inside the same day's number:
//   2. Chapters on a test in the next 21 days, and ideas the student missed on a real test, get each line's version
//      for tests ready even before the line is practised, so a Practice test never has to reuse what practice showed.
// A class the student made keeps its own questions ahead in madeStudy.cjs (prefetch).
const fs = require('fs');
const path = require('path');
const lib = require('./library.cjs');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const { localDay, addDays } = require('./localDay.cjs');

const REASON = 'ahead';
const SETUP_REASON = 'setup';
const PER_DAY = 40; // concepts' questions a day, across every class
const TEST_DAYS = 21; // questions: tests this near
const AT_ONCE = 2;
// A class being set up: one run's batch, per class. Runs repeat every SETUP_EVERY until the class is done.
const FIRST_QUESTIONS = 150;
const FIRST_MAPS = 20;
const SETUP_EVERY = 2 * 3600000;
const SETUP_DAYS = 3; // after this long a class is no longer "being set up", whatever is left
// An idea that fails alone: tried this many times in all (the first, and twice more on later days).
const MAX_TRIES = 3;
const ALONE = new Set(['cut', 'refusal', 'unreadable']);

const deps = {
  settings: () => require('../../../electron/core/packs/api.cjs').settings,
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
  /** Whether this class code is a class the student made (its questions are kept ahead by madeStudy.cjs). */
  made: (code) => {
    try {
      return !!require('./madeStudy.cjs').outlineFor(code);
    } catch {
      return false;
    }
  },
  /** The ideas of a chapter whose question on a real test the student missed: Set(concept id) (conceptStates.cjs). */
  missedOnTests: (code, map, ws) => {
    try {
      const CS = require('./conceptStates.cjs');
      return CS.missedOnTests(map, require('./testQuestions.cjs').read(code, ws).questions || []);
    } catch {
      return new Set();
    }
  },
  /** Whether another of the student's computers is the one that checks the class site and writes (devices.cjs). */
  follower: () => {
    try {
      return require('./devices.cjs').follower();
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
  /** The repeating run for classes being set up (a timer that never keeps Kea open). Returns what stops it. */
  every: (fn, ms) => {
    const t = setInterval(fn, ms);
    t.unref?.();
    return () => clearInterval(t);
  },
  log: (line) => console.log(line),
};

// (The student's own day: localDay.cjs. Day arithmetic is on the "YYYY-MM-DD" text, so no time zone enters it.)
const dayOf = (t) => localDay(t);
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
 *   testDays: tests from today to this many days on. `weeks: false` leaves the weeks out.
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

// ---------- The day's count ----------
const dayFile = (ws) => path.join(ws, 'data', 'library', 'ahead-day.json');
function dayRecord(ws, today) {
  const saved = lib.readJson(dayFile(ws), null);
  return saved?.day === today ? { day: today, questions: Number(saved.questions) || 0 } : { day: today, questions: 0 };
}

// ---------- Ideas that can't be written ----------
// { "<CODE>|<concept id>": { tries, day, code, fingerprint } }: an idea whose call failed by itself. Skipped for the
// rest of that day; after the third try, left until what it is written from changes.
const skipFile = (ws) => path.join(ws, 'data', 'library', 'ahead-skips.json');
const readSkips = (ws) => {
  const s = lib.readJson(skipFile(ws), null);
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
};
const fingerprintOf = (Q, t, ws) => {
  try {
    return String(Q.inputsFor(t.code, t.map, t.concept, { ws }).fingerprint || '');
  } catch {
    return '';
  }
};

// ---------- A class being set up ----------
const firstFile = (code, ws) => path.join(lib.libraryDir(code, ws), 'first-run.json');
/** Whether any idea of the class has questions written already. */
function hasQuestions(code, ws) {
  try {
    return fs.readdirSync(path.join(lib.libraryDir(code, ws), 'questions')).some((f) => f.endsWith('.json'));
  } catch {
    return false;
  }
}
/**
 * Whether this class is being set up, asked by the daily check before it writes the class's concept maps. A class
 * starts being set up when it has no record of a first run, no questions written yet, and maps for fewer than half
 * its chapters; it stays so until its setup ends (runNow) or three days have passed.
 * Never (Kea 0.179): with "Write practice questions ahead" off (the setup could not end: its end is in the question
 * step, which doesn't run then), on a computer that only reads, or for a class that already has questions (a class
 * the student was already studying when Kea was updated is not new).
 */
function firstRun(code, chapters = [], { ws = deps.workspace(), now = () => Date.now() } = {}) {
  if (!validCode(code) || deps.made(code) || deps.follower()) return false;
  const saved = lib.readJson(firstFile(code, ws), null);
  const off = deps.settings().get('scholar.questionsAhead', true) === false;
  const at = new Date(now()).toISOString();
  if (saved?.state === 'pending') {
    const since = Date.parse(saved.since || '') || 0;
    const why = off ? 'off' : since && now() - since > SETUP_DAYS * 86400000 ? 'time' : '';
    if (!why) return arm(), true;
    lib.writeJson(firstFile(code, ws), { state: 'done', at, since: saved.since, ended: why });
    deps.log(why === 'off' ? `Setting up ${code}: ended, since writing questions ahead is turned off. Questions are written when a chapter is opened.` : `Setting up ${code}: ended after ${SETUP_DAYS} days; what is left is written day by day, and when a chapter is opened.`);
    return false;
  }
  if (saved?.state) return false;
  if (off) return false;
  const labels = (chapters || []).map((c) => c?.label ?? c).filter(Boolean);
  if (!labels.length) return false;
  if (hasQuestions(code, ws)) {
    lib.writeJson(firstFile(code, ws), { state: 'done', at, ended: 'had questions' });
    return false;
  }
  const maps = deps.maps();
  const have = labels.filter((label) => maps.get(code, label, { ws })).length;
  if (have * 2 >= labels.length) return false;
  lib.writeJson(firstFile(code, ws), { state: 'pending', since: at, chapters: labels.length, maps: have });
  arm();
  return true;
}
const firstPending = (code, ws) => lib.readJson(firstFile(code, ws), null)?.state === 'pending';
/**
 * After a setup run wrote the class's maps (conceptMaps.buildChanged with `all`): how many chapters still wait for
 * theirs. The setup ends only when none do. `result`: what buildChanged resolved (null when it threw).
 */
function setupMaps(code, result, { ws = deps.workspace() } = {}) {
  if (!validCode(code)) return;
  const saved = lib.readJson(firstFile(code, ws), null);
  if (saved?.state !== 'pending') return;
  const waiting = !result || result.stopped ? Math.max(1, Number(result?.waiting) || 0) : Number(result.waiting) || 0;
  lib.writeJson(firstFile(code, ws), { ...saved, mapsWaiting: waiting });
}
/** The classes being set up, from their records on disk. */
function pendingCodes(ws = deps.workspace()) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(ws, 'data', 'library'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {}
  return names.filter((code) => validCode(code) && firstPending(code, ws));
}

// The repeating run. Armed whenever a class is being set up; stops itself when none is.
let stopTimer = null;
function arm() {
  if (stopTimer) return;
  stopTimer = deps.every(() => setupTick().catch((err) => console.error('Setting up classes', err)), SETUP_EVERY);
}
function disarm() {
  if (stopTimer) stopTimer();
  stopTimer = null;
}
/**
 * One repeat of the setup: for every class still being set up, the next batch of maps, then the next batch of
 * questions. Resolves what the run resolved, or { skipped }.
 */
async function setupTick({ ws = deps.workspace(), now = () => Date.now(), log = deps.log } = {}) {
  const settings = deps.settings();
  const codes = pendingCodes(ws).filter((code) => firstRun(code, [], { ws, now }));
  if (!codes.length) return disarm(), { skipped: 'nothing' };
  if (!deps.online()) return { skipped: 'offline' };
  if (settings.get('scholar.conceptMaps', true) !== false)
    for (const code of codes) {
      const first = await windowChapters(code, { now }).catch(() => []);
      const r = await deps
        .maps()
        .buildChanged(code, { ws, first, all: true, allMax: FIRST_MAPS, now, log })
        .catch((err) => (console.error('Concept maps', code, err), null));
      setupMaps(code, r, { ws });
      // (Kea's AI can't be reached or the day's background share is used: the other classes would fail the same way.)
      if (r?.stopped) break;
    }
  return run({ codes, ws, now, log });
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
 * Resolves { questions: { wrote, waiting, skipped, stopped? }, variants?: { ideas, wrote }, first?: { classes, wrote, left, done, stopped? }, skipped? }.
 */
function run(opts = {}) {
  const p = running.then(() => runNow(opts));
  running = p.catch(() => {});
  return p;
}
async function runNow({ codes = [], ws = deps.workspace(), now = () => Date.now(), log = deps.log } = {}) {
  const none = { questions: { wrote: 0, waiting: 0, skipped: 0 } };
  const settings = deps.settings();
  if (settings.get('scholar.questionsAhead', true) === false) return { ...none, skipped: 'off' };
  if (deps.follower()) return { ...none, skipped: 'follower' };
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
  const result = { questions: { wrote: 0, waiting: 0, skipped: 0 } };

  // Ideas that failed by themselves: passed over today, and for good after the third try.
  const skips = readSkips(ws);
  const keyOf = (t) => `${t.code}|${t.concept.id}`;
  const passed = (t) => {
    const s = skips[keyOf(t)];
    if (!s) return false;
    if (s.day === today) return true;
    if ((s.tries || 0) < MAX_TRIES) return false;
    // (Left for good, unless what it is written from has changed since: then it is a new idea to Kea.)
    if (s.fingerprint && s.fingerprint === fingerprintOf(Q, t, ws)) return true;
    delete skips[keyOf(t)];
    lib.writeJson(skipFile(ws), skips);
    return false;
  };
  let why = ''; // why the run stopped, when it did
  /** Write one idea's questions. true: go on to the next; false: stop the run (nothing more would work now). */
  const write = async (t, reason, onWrote) => {
    const r = await Q.ensure(t.code, t.map, t.concept, { ws, reason });
    if (r.offline || r.follower) return (why = why || 'offline'), false;
    if (r.error || r.stale) {
      if (!ALONE.has(r.code)) return (why = why || String(r.code || 'error')), false;
      const k = keyOf(t);
      const fp = fingerprintOf(Q, t, ws);
      const had = skips[k] && skips[k].fingerprint === fp ? skips[k].tries || 0 : 0;
      skips[k] = { tries: had + 1, day: today, code: r.code, fingerprint: fp, name: String(t.concept.name || '').slice(0, 120) };
      lib.writeJson(skipFile(ws), skips);
      result.questions.skipped++;
      log(`Written ahead: “${t.concept.name}” (${t.code} ${t.map.chapter}) couldn’t be written (${r.code}); skipped, and the rest go on. ${had + 1 >= MAX_TRIES ? 'That was the third try: it is left now, and written when the chapter is opened.' : 'It is tried again on a later day.'}`);
      return true;
    }
    if (skips[keyOf(t)]) {
      delete skips[keyOf(t)];
      lib.writeJson(skipFile(ws), skips);
    }
    if (r.wrote) onWrote(t);
    return true;
  };
  const stopWords = () => (why === 'background_cap' ? 'today’s share of the AI for background writing is used (the rest of the day’s allowance is kept for studying)' : 'Kea’s AI couldn’t be reached, or its allowance is used');

  // 0. Classes being set up: every must-know idea of every chapter that has a map, the nearest dates first and then
  //    the class's own chapter order, two at a time, a large batch a run.
  let stopped = false;
  const settingUp = new Set(classes.filter((c) => firstPending(c.code, ws)).map((c) => c.code));
  for (const cls of classes) {
    if (stopped || !settingUp.has(cls.code)) continue;
    const dated = new Map(plan(cls, { today, weeksAhead: 52, weekStart: settings.get('scholar.weekStart', '0'), testDays: 366 }).map((p) => [p.chapter, p.date]));
    const labels = [...new Set([...dated.keys(), ...(cls.chapters || []).map((c) => c?.label ?? c)])];
    const all = [];
    for (const label of labels) {
      const map = mapFor(cls.code, label);
      if (!map) continue;
      const must = new Set(map.mustKnow || []);
      for (const concept of map.concepts || []) if (must.has(concept.id)) all.push({ code: cls.code, map, concept, date: dated.get(label) || '9999-12-31' });
    }
    all.sort((a, b) => a.date.localeCompare(b.date));
    const stale = all.filter((t) => !Q.current(t.code, t.map, t.concept, { ws }) && !passed(t));
    const todo = stale.slice(0, FIRST_QUESTIONS);
    let wrote = 0;
    const skippedBefore = result.questions.skipped;
    const at = await inPairs(todo, (t) => write(t, SETUP_REASON, () => wrote++));
    const left = at >= 0 ? stale.length - wrote : stale.length - todo.length;
    const state = lib.readJson(firstFile(cls.code, ws), null) || {};
    const mapsWaiting = Number(state.mapsWaiting) || 0;
    const done = at < 0 && left === 0 && mapsWaiting === 0;
    const f = result.first || { classes: 0, wrote: 0, left: 0, done: 0 };
    result.first = { ...f, classes: f.classes + 1, wrote: f.wrote + wrote, left: f.left + left, done: f.done + (done ? 1 : 0), ...(at >= 0 ? { stopped: true } : {}) };
    if (at >= 0) {
      stopped = true;
      log(`Setting up ${cls.code}: questions written for ${wrote} idea${wrote === 1 ? '' : 's'}, then ${stopWords()}; the rest follow in about two hours.`);
      break;
    }
    if (done) {
      const passedOver = result.questions.skipped - skippedBefore;
      lib.writeJson(firstFile(cls.code, ws), { state: 'done', at: new Date(now()).toISOString(), since: state.since, questions: (Number(state.questions) || 0) + wrote });
      settingUp.delete(cls.code);
      log(`Setting up ${cls.code}: done. Every must-know idea of its ${labels.filter((l) => mapFor(cls.code, l)).length} mapped chapters has its questions (${wrote} written in this run${passedOver ? `; ${passedOver} couldn’t be written and ${passedOver === 1 ? 'is' : 'are'} tried again another day` : ''}).`);
    } else {
      lib.writeJson(firstFile(cls.code, ws), { ...state, questions: (Number(state.questions) || 0) + wrote });
      log(`Setting up ${cls.code}: questions written for ${wrote} idea${wrote === 1 ? '' : 's'} in this run; ${left ? `${left} more` : 'the rest'}${mapsWaiting ? ` and ${mapsWaiting} chapter map${mapsWaiting === 1 ? '' : 's'}` : ''} follow in about two hours.`);
    }
  }
  if (settingUp.size) arm();

  // 1. Questions, for the classes not being set up: this week, the weeks ahead and the coming tests, the day's number.
  if (!stopped) {
    const cap = count(settings, 'scholar.questionsAheadPerDay', PER_DAY);
    const targets = [];
    for (const cls of classes) {
      if (settingUp.has(cls.code)) continue;
      for (const p of plan(cls, { today, weeksAhead: count(settings, 'scholar.questionsAheadWeeks', 1), weekStart: settings.get('scholar.weekStart', '0') })) {
        const map = mapFor(cls.code, p.chapter);
        if (!map) continue;
        const must = new Set(map.mustKnow || []);
        for (const concept of map.concepts || []) if (must.has(concept.id)) targets.push({ code: cls.code, map, concept, date: p.date });
      }
    }
    // (A stable sort: within a date, each class's chapters stay in their own order.)
    targets.sort((a, b) => a.date.localeCompare(b.date));
    const stale = targets.filter((t) => !Q.current(t.code, t.map, t.concept, { ws }) && !passed(t));
    const todo = stale.slice(0, Math.max(0, cap - day.questions));
    const done = [];
    const skippedBefore = result.questions.skipped;
    const at = await inPairs(todo, (t) =>
      write(t, REASON, () => {
        day.questions++;
        save();
        done.push(t);
      })
    );
    stopped = at >= 0;
    const passedOver = result.questions.skipped - skippedBefore;
    result.questions = { ...result.questions, wrote: done.length, waiting: stale.length - done.length - passedOver, ...(stopped ? { stopped: true, why } : {}) };
    if (done.length || result.questions.waiting) {
      const by = new Map();
      for (const t of done) by.set(`${t.code} ${t.map.chapter}`, (by.get(`${t.code} ${t.map.chapter}`) || 0) + 1);
      const wrote = done.length ? `questions for ${done.length} concept${done.length === 1 ? '' : 's'} (${[...by].map(([k, n]) => `${k}: ${n}`).join('; ')})` : 'no questions';
      const wait = result.questions.waiting ? `; ${result.questions.waiting} concept${result.questions.waiting === 1 ? ' waits' : 's wait'} for another day${stopped ? ` (${stopWords()})` : ` (at most ${cap} a day: Settings → Classes → Advanced)`}` : '';
      log(`Written ahead: ${wrote}${wait}.`);
    }
  } else result.questions = { ...result.questions, stopped: true, why };

  // 2. New versions for tests, with what is left of the day's number: the ideas missed on a real test first (what
  //    the teacher really asked), then the chapters on a test in the next 21 days, nearest first. Only ideas whose
  //    questions are written and current; an idea with nothing to add costs no call and none of the day's number.
  if (!stopped && settings.get('scholar.variantsAhead', true) !== false && typeof Q.reserve === 'function' && Q.variantsBy?.('') !== 'code') {
    const cap = count(settings, 'scholar.questionsAheadPerDay', PER_DAY);
    const targets = [];
    const seen = new Set();
    const put = (t) => !seen.has(`${t.code}|${t.concept.id}`) && seen.add(`${t.code}|${t.concept.id}`) && targets.push(t);
    for (const cls of classes) {
      if (settingUp.has(cls.code)) continue;
      const near = plan(cls, { today, weeks: false });
      for (const label of [...new Set([...(cls.chapters || []).map((c) => c?.label ?? c), ...near.map((p) => p.chapter)])]) {
        const map = mapFor(cls.code, label);
        if (!map) continue;
        const red = deps.missedOnTests(cls.code, map, ws);
        for (const concept of map.concepts || []) if (red.has(concept.id) && (map.mustKnow || []).includes(concept.id)) put({ code: cls.code, map, concept, date: '0000-00-00' });
      }
      for (const p of near) {
        const map = mapFor(cls.code, p.chapter);
        if (!map) continue;
        const must = new Set(map.mustKnow || []);
        for (const concept of map.concepts || []) if (must.has(concept.id)) put({ code: cls.code, map, concept, date: p.date });
      }
    }
    targets.sort((a, b) => a.date.localeCompare(b.date));
    let ideas = 0;
    let wrote = 0;
    for (const t of targets) {
      if (day.questions >= cap) break;
      if (!Q.current(t.code, t.map, t.concept, { ws })) continue;
      const r = await Q.reserve(t.code, t.map, t.concept, { ws, force: true, reason: REASON }).catch(() => ({ wrote: 0, asked: 0 }));
      if (r.asked) {
        day.questions++;
        save();
        ideas++;
      }
      wrote += r.wrote || 0;
      // (Only a failure every call would meet stops it: offline, signed out, the allowance used.)
      if (r.error && !ALONE.has(r.code)) break;
    }
    if (wrote) {
      result.variants = { ideas, wrote };
      log(`Written ahead: ${wrote} new version${wrote === 1 ? '' : 's'} of questions for coming tests (${ideas} idea${ideas === 1 ? '' : 's'} asked of the AI).`);
    }
  }
  return result;
}

module.exports = { REASON, SETUP_REASON, PER_DAY, TEST_DAYS, FIRST_QUESTIONS, FIRST_MAPS, SETUP_EVERY, SETUP_DAYS, MAX_TRIES, plan, windowChapters, firstRun, setupMaps, setupTick, run, _test: { deps, dayFile, firstFile, skipFile, pendingCodes, arm, disarm, armed: () => !!stopTimer } };
