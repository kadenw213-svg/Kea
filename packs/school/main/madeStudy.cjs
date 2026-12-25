// A class the student made, studied on the same engine as a real class (Kea 0.174; Kea Suite
// memory/learning-system-redesign.md, "Made classes"). It replaces the mastery study of mastery.cjs, which now only
// keeps the curriculum, the settings and the progress from before.
//
//   The unit    a concept of the class outline (conceptMaps.cjs fromOutline), with the questions written for it on
//               demand (questions.cjs: one for each of its question kinds, never fewer than two) and the states and
//               bar of conceptStates.cjs: Not started, Learning, Mastered.
//   In order    chapter, then subchapter, then concept, as the outline has them. A subchapter opens when every concept
//               of the one before it is Mastered or has had its lesson, or when the student chooses "Skip ahead"
//               (never blocked hard: skipAhead).
//   The probe   "What do you already know?", before a subchapter's lessons: two questions on each concept not started
//               yet, with no teaching. It is a quiz (its answers are saved under a "quiz-" session): both right and
//               the concept is Mastered (proof for its other lines too) and its lesson is skipped. Its questions still
//               come up in the chapter test, and a miss there drops it to Learning. One right: Learning, the lesson is
//               offered. None: the lesson comes first. The probe can be skipped ("Start learning").
//   Lessons     Teach me this (lesson.cjs, Tutor.tsx): a quick check after each message; two misses show the answer
//               and wait for Continue. Nothing in a lesson counts; finishing it makes the concept Learning.
//   Explain     once per subchapter after its last lesson: "In your own words, what's the main idea of …?", saved in
//               the class's notebook under that subchapter (explain). Optional; nothing marks it.
//   The test    "Take the chapter test now", any time: 15 questions from the chapter's concepts, 80% passes (both from
//               the class's settings). It is the quiz where Mastered is earned: every answer is saved under a
//               "quiz-" session (right: that line is Mastered; a miss: Learning). A failed test sends back only the
//               concepts missed on it (red, "missed on a test", until one of their questions is answered right again);
//               everything else keeps its progress.
//   Variants    a line the student has answered on keeps new versions of its question ready, one for practice and
//               one for the chapter test (questions.cjs reserve). A round and a test ask one question a line, the one
//               not yet seen, else the one answered longest ago (variants.cjs pick); after a miss the line's next
//               version joins the round (questions.cjs spare).
//   Minutes     each chapter's study time from the outline's hours, and each subchapter's share of it, in minutes.
//
// What isn't an answer is kept with the class's mastery state (mastery.json, synced with the rest of study progress):
//   mastery.json[courseId].made = { migrated: at,
//     seed:    { [conceptId]: { [line]: 'm' | 'l' } }   where a line with no answer yet starts (the probe's proof, or
//                                                       progress from before 0.174),
//     marks:   { [conceptId]: { test?: at, learning?: at (saved by 0.174 to 0.177), almost?: at (no longer read) } },
//     probes:  { [subId]: { at, skipped?, right: { [conceptId]: n } } },
//     lessons: { [conceptId]: { at, missed?: n } },
//     explained: { [subId]: { at, skipped? } },
//     skipped: { [subId]: at },                         "Skip ahead"
//     tests:   { [label]: { passed, best, tries: [{ at, score, total, missed: [conceptId] }] } } }
// Answers go to attempts.json under the class's stream bucket, like a real class's.
//
// On every PC: the outline travels with the class in its pool file (study/sets/mastery-<course>.json, a folder that
// already syncs between the person's computers), written by the PC that made the class and only when the outline
// changes (publish). A PC that didn't make the class reads the class from there (a pool from before 0.174 has no
// outline: it is put together again from the pool's curriculum). The questions and lessons are kept per PC in the
// class's library and written again where they are missing; answers are keyed by a question's place (its concept,
// line and number), so progress shows on every PC whether or not that PC has the questions yet (overlay keys).
//
// Questions ahead of time: when a chapter is opened, and when a class has just been made, its concepts' questions are
// written in the background, two at a time (prefetch), so the probe and the test rarely wait.
//
// A calendar target for a cumulative review opens a test over the chapters it covers (test, labels joined by "|").
//
// Progress from before 0.174 is carried over once (migrate): a mastered skill (concept × kind) starts that line
// Mastered, a skill being learned starts it Learning, a passed chapter test stays passed. Running it again changes
// nothing.
'use strict';

const fs = require('fs');
const path = require('path');

const deps = {
  settings: () => require('../../../electron/core/packs/api.cjs').settings,
  mastery: () => require('./mastery.cjs'),
  own: () => require('./ownClass.cjs'),
  maps: () => require('./conceptMaps.cjs'),
  questions: () => require('./questions.cjs'),
  states: () => require('./conceptStates.cjs'),
  study: () => require('./study.cjs'),
  profiles: () => require('./profiles.cjs'),
  classAi: () => require('./classAi.cjs'),
  notebooks: () => require('./notebooks.cjs'),
  notebookDir: () => {
    const d = require('./devices.cjs').notebookDir();
    return d || String(require('../../../electron/core/packs/api.cjs').settings.get('study.notebook.folder', '') || '').trim();
  },
  now: () => new Date(),
  rand: Math.random,
};

const bucketOf = (courseId) => `stream-${String(courseId || 'mine').replace(/[^A-Za-z0-9-]+/g, '-')}`;
const subOfConcept = (c) => String(c.outlineId || '').split('.').slice(0, 2).join('.');
const stamp = () => deps.now().toISOString();
/** A quiz's session id (conceptStates.cjs: "quiz-…" is what makes an answer count as a quiz answer). */
const quizSid = (sid, kind) => (/^quiz-[\w:.-]{1,35}$/.test(String(sid || '')) ? String(sid) : `quiz-${kind}-${Date.now().toString(36)}`);

// ---------- The class ----------
const builds = () => {
  try {
    return deps.own().list().filter((b) => b && b.status !== 'removed');
  } catch {
    return [];
  }
};
const home = (fn) => {
  const P = deps.profiles();
  return P.within(P.home(), fn);
};
/** What of the outline study needs (and what travels to the person's other computers). */
const slimOutline = (o) => ({
  title: o.title || '',
  description: String(o.description || '').slice(0, 2000),
  chapters: (o.chapters || []).map((c) => {
    const kw = (k) => ({ term: k.term, teach: k.teach || '', types: k.types || [], ...(Array.isArray(k.needs) ? { needs: k.needs } : {}) });
    return { label: c.label, title: c.title, summary: c.summary || '', hours: c.hours || null, objectives: c.objectives || [], ...((c.subchapters || []).length ? { subchapters: c.subchapters.map((s) => ({ title: s.title, keywords: (s.keywords || []).map(kw) })) } : { keywords: (c.keywords || []).map(kw) }) };
  }),
});
/** An outline put together again from a pool's curriculum (a pool written before 0.174 carries no outline). */
function outlineFromCurriculum(cur, title = '') {
  const term = new Map();
  for (const c of cur?.chapters || []) for (const s of c.subchapters || []) for (const k of s.keywords || []) term.set(k.id, k.term);
  const kw = (k) => ({ term: k.term, teach: k.teach || '', types: k.types || [], ...(k.after ? { needs: k.after.map((id) => term.get(id)).filter(Boolean) } : {}) });
  return {
    title: cur?.title || title,
    description: '',
    chapters: (cur?.chapters || []).map((c) => {
      const subs = c.subchapters || [];
      const flat = subs.length === 1 && subs[0].implicit;
      return { label: c.label, title: c.title, summary: c.summary || '', hours: null, objectives: [], ...(flat ? { keywords: subs[0].keywords.map(kw) } : { subchapters: subs.map((x) => ({ title: x.title, keywords: x.keywords.map(kw) })) }) };
    }),
  };
}
/** The class's pool file as a class: { courseId, code, outline, settings } or null. */
const fromPool = (pool) => {
  if (!pool?.courseId || !pool.code) return null;
  const outline = pool.outline?.chapters?.length ? pool.outline : pool.curriculum?.chapters?.length ? outlineFromCurriculum(pool.curriculum, pool.title) : null;
  return outline ? { courseId: pool.courseId, code: pool.code, outline, settings: pool.settings || {} } : null;
};
// (Pool files are read once each until they change, and the folder is listed at most once a second: every class's
// questions ask whether the class is a made one.)
const poolCache = new Map();
let listed = { at: 0, dir: '', out: [] };
/** The classes whose pool file is here (synced from the PC that made them, or this PC's own). */
function pooled() {
  return home(() => {
    const dir = path.dirname(deps.mastery()._test.poolFile('x'));
    if (listed.dir === dir && Date.now() - listed.at < 1000) return listed.out;
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((f) => /^mastery-.*\.json$/.test(f));
    } catch {
      return [];
    }
    const out = [];
    for (const f of names) {
      const file = path.join(dir, f);
      let m = 0;
      try {
        m = fs.statSync(file).mtimeMs;
      } catch {
        continue;
      }
      let hit = poolCache.get(file);
      if (!hit || hit.m !== m) {
        let pool = null;
        try {
          pool = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {}
        hit = { m, cls: fromPool(pool) };
        poolCache.set(file, hit);
      }
      if (hit.cls) out.push(hit.cls);
    }
    listed = { at: Date.now(), dir, out };
    return out;
  });
}
/** A made class by its id or its code: { courseId, code, outline, settings, b? }. This PC's build first, else the pool. */
function find(by) {
  const b = builds().find((x) => x.outline && x.code && x.courseId && by(x));
  if (b) return { courseId: b.courseId, code: b.code, outline: b.outline, settings: b.request?.advanced?.mastery || {}, b };
  return pooled().find(by) || null;
}
/**
 * The class's own AI for its questions, on the PC that made it: { brain, name, client() } or null (the usual route).
 * A class made on one of the person's own connections keeps having its questions written there (ownClass.cjs
 * questionsAi), as before 0.174. On another PC the build isn't there, so the usual route writes them.
 */
function aiFor(code) {
  const b = builds().find((x) => x.code === code && x.outline && x.courseId);
  if (!b) return null;
  let brain = '';
  let name = '';
  try {
    brain = deps.own().questionsAi(b);
    if (brain) name = deps.own().ownUsageName(brain);
  } catch {
    return null;
  }
  return brain ? { brain, name: name || brain, client: () => deps.classAi().client(brain) } : null;
}
/** The outline of the made class with this code (on any PC), or null: what conceptMaps.cjs builds its maps from. */
const outlineFor = (code) => find((x) => x.code === code)?.outline || null;
/**
 * On the PC that made the class: its outline goes into its pool file, which syncs to the person's other computers.
 * Written only when the outline (or the code) isn't there yet or has changed.
 */
function publish(b) {
  try {
    const M = deps.mastery();
    const pool = home(() => M.poolFor(b.courseId));
    if (!pool) return false;
    const outline = slimOutline(b.outline);
    if (pool.code === b.code && JSON.stringify(pool.outline || null) === JSON.stringify(outline)) return false;
    home(() => M.savePool(b.courseId, { ...pool, code: b.code, outline }));
    listed.at = 0;
    return true;
  } catch {
    return false;
  }
}
/** The class as study needs it: its code, outline, curriculum (mastery.cjs curriculumOf) and each chapter's map. */
function classOf(courseId) {
  const c = find((x) => x.courseId === courseId);
  if (!c) return null;
  if (c.b) publish(c.b);
  const cur = deps.mastery().curriculumOf(c.outline);
  const maps = deps.maps().fromOutline(c.outline, c.code);
  return { b: c.b || null, outline: c.outline, code: c.code, courseId, cur, maps, settings: deps.mastery().normalizeSettings(c.settings || {}) };
}
const load = (courseId) => {
  const st = deps.mastery().loadState(courseId);
  const m = st.made && typeof st.made === 'object' ? st.made : {};
  return { st, made: { seed: {}, marks: {}, probes: {}, lessons: {}, explained: {}, skipped: {}, tests: {}, ...m } };
};
const save = (courseId, st, made) => deps.mastery().saveState(courseId, { ...st, made });

// ---------- Progress from before 0.174 ----------
/**
 * Carry the old mastery progress over, once. Returns true when it did. A concept whose every old skill was mastered
 * stays Mastered (lines it has now that it had no skill for start Mastered too).
 */
function migrate(courseId) {
  const cls = classOf(courseId);
  if (!cls) return false;
  const { st, made } = load(courseId);
  if (made.migrated) return false;
  const Q = deps.questions();
  for (const map of cls.maps)
    for (const c of map.concepts) {
      const old = Object.entries(st.items || {}).filter(([id]) => id.split(':')[0] === c.outlineId);
      if (!old.length) continue;
      const all = old.every(([, it]) => it?.s === 'm');
      const seed = { ...(made.seed[c.id] || {}) };
      for (const line of Q.madeLines(c)) {
        const it = st.items[`${c.outlineId}:${line}`];
        const s = it ? (it.s === 'm' ? 'm' : it.s === 'f' ? 'l' : '') : all ? 'm' : '';
        if (s && !seed[line]) seed[line] = s;
      }
      if (Object.keys(seed).length) made.seed[c.id] = seed;
    }
  for (const [label, t] of Object.entries(st.tests || {})) {
    if (made.tests[label] || !t) continue;
    made.tests[label] = { passed: t.passed || null, best: t.best ?? null, tries: (t.tries || []).slice(-3).map((x) => ({ at: x.at, score: x.score, total: x.total, missed: [] })) };
  }
  made.migrated = stamp();
  save(courseId, st, made);
  return true;
}

// ---------- States ----------
/** What conceptStates.cjs adds for a made class (see its header), or null for any other class. */
function overlay(code) {
  const b = find((x) => x.code === code);
  if (!b) return null;
  const { made } = load(b.courseId);
  const Q = deps.questions();
  return {
    lines: (c) => Q.madeLines(c),
    // (Where each question of the class is, by its place: answers given on another PC count here too.)
    keys: (maps) => {
      const out = new Map();
      for (const m of maps) for (const c of m.concepts) for (const line of Q.madeLines(c)) for (let v = 0; v <= Q.MAX_VARIANT; v++) out.set(Q.idFor(c.id, line, v), { concept: `${m.chapter}\u0000${c.id}`, line, spare: v > 0 });
      return out;
    },
    seed: (id, line) => made.seed?.[id]?.[line] || '',
    adjust: (id, state, t) => adjust(made.marks?.[id], state, t),
  };
}
/** A concept's state after what happened outside practice. `t`: when it was last missed and last answered right. */
function adjust(mk, state, t = { miss: '', right: '' }) {
  if (!mk) return state;
  if (mk.test && !(t.right > mk.test)) return 'x';
  // (Two misses on a lesson's check, saved by Kea 0.174 to 0.177: Learning until answered right again.)
  if (mk.learning && state === 'm' && !(t.right > mk.learning)) return 'l';
  return state;
}
/** Every concept's state, by chapter: conceptStates.cjs forClass. */
const statesOf = (cls) => deps.states().forClass(cls.code);
const stateIn = (states, map, id) => states.chapters[map.chapter]?.concepts.find((c) => c.id === id)?.state || 'n';
/** What the bar shows for it (conceptStates.cjs `shown`: red when the last answer was wrong). */
const shownIn = (states, map, id) => {
  const c = states.chapters[map.chapter]?.concepts.find((x) => x.id === id);
  return c?.shown || c?.state || 'n';
};

// ---------- Order ----------
/** The class's subchapters in order: [{ id, title, implicit, label, map, concepts: [map concept] }]. */
function subsOf(cls) {
  const out = [];
  cls.cur.chapters.forEach((ch, ci) => {
    const map = cls.maps[ci];
    for (const s of ch.subchapters) out.push({ id: s.id, title: s.title, implicit: !!s.implicit, label: ch.label, map, concepts: map.concepts.filter((c) => subOfConcept(c) === s.id) });
  });
  return out;
}
/** A subchapter is done when every concept in it is Mastered or has had its lesson (Mastered itself is earned in the chapter test). */
const subDone = (sub, states, made) => sub.concepts.length > 0 && sub.concepts.every((c) => stateIn(states, sub.map, c.id) === 'm' || !!made?.lessons?.[c.id]);
/**
 * Which subchapters are open: the first; one whose predecessor is done; one the student skipped ahead to; and one
 * already begun. Set(sub id).
 */
function openSubs(subs, states, made) {
  const open = new Set();
  subs.forEach((s, i) => {
    const begun = !!made.probes[s.id] || s.concepts.some((c) => stateIn(states, s.map, c.id) !== 'n');
    if (i === 0 || begun || made.skipped[s.id] || subDone(subs[i - 1], states, made)) open.add(s.id);
  });
  return open;
}
/** "Skip ahead": open a subchapter before the one before it is done. Never refused. */
function skipAhead(courseId, subId) {
  const { st, made } = load(courseId);
  made.skipped[String(subId)] = made.skipped[String(subId)] || stamp();
  save(courseId, st, made);
  return { ok: true };
}

// ---------- Minutes ----------
const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
/** A chapter's study time in minutes (the outline's hours), or null when the outline has none. */
const chapterMinutes = (cls, ci) => (Number(cls.outline.chapters[ci]?.hours) > 0 ? Math.round(Number(cls.outline.chapters[ci].hours) * 60) : null);

// ---------- The class page ----------
/**
 * The class's path: every chapter with its bar, minutes, subchapters (open, done, probe) and test, and what Continue
 * opens. Null for a class that isn't made by you; { making } while it is still being made.
 */
function map(courseId) {
  const b = builds().find((x) => x.courseId === courseId) || null;
  // (Still being made on this PC: what the build is really doing.)
  if (b && b.status !== 'done' && (!b.outline || !b.code || ['stopped', 'failed', 'needs-ai'].includes(b.status))) return b.outline ? { courseId, making: true, title: b.outline.title, chapters: [], build: { id: b.id, status: b.status, error: b.error || null } } : null;
  const cls = classOf(courseId);
  if (!cls) return null;
  migrate(courseId);
  const { made } = load(courseId);
  const states = statesOf(cls);
  const subs = subsOf(cls);
  const open = openSubs(subs, states, made);
  const CS = deps.states();
  const chapters = cls.cur.chapters.map((ch, ci) => {
    const m = cls.maps[ci];
    const row = states.chapters[m.chapter] || { counts: CS.zero(), total: 0, concepts: [] };
    const minutes = chapterMinutes(cls, ci);
    const mine = subs.filter((s) => s.label === ch.label);
    const t = made.tests[ch.label] || {};
    const last = (t.tries || [])[(t.tries || []).length - 1] || null;
    return {
      label: ch.label,
      title: ch.title,
      summary: ch.summary,
      minutes,
      counts: row.counts,
      total: row.total,
      done: mine.every((s) => subDone(s, states, made)),
      test: { size: Math.min(cls.settings.testSize, m.concepts.length * 2) || cls.settings.testSize, passMark: cls.settings.passMark, passed: t.passed || null, best: t.best ?? null, tries: (t.tries || []).length, last: last ? { pct: Math.round((last.score / Math.max(1, last.total)) * 100), at: last.at, missed: (last.missed || []).map((id) => m.concepts.find((c) => c.id === id)?.name).filter(Boolean) } : null },
      subchapters: mine.map((s) => {
        const counts = CS.zero();
        for (const c of s.concepts) counts[shownIn(states, s.map, c.id)]++;
        return {
          id: s.id,
          title: s.title,
          implicit: s.implicit,
          concepts: s.concepts.length,
          minutes: minutes && m.concepts.length ? round5((minutes * s.concepts.length) / m.concepts.length) : null,
          counts,
          open: open.has(s.id),
          done: subDone(s, states, made),
          probe: made.probes[s.id] ? (made.probes[s.id].skipped ? 'skipped' : 'done') : 'todo',
        };
      }),
    };
  });
  const nextSub = subs.find((s) => open.has(s.id) && !subDone(s, states, made)) || subs.find((s) => !subDone(s, states, made));
  return { courseId, code: cls.code, buildId: b?.id || null, title: cls.outline.title, about: String(cls.outline.description || '').slice(0, 2000), settings: { testSize: cls.settings.testSize, passMark: cls.settings.passMark, reviewSize: cls.settings.reviewSize, reviewPassMark: cls.settings.reviewPassMark }, chapters, next: nextSub ? { kind: 'learn', label: nextSub.label, sub: nextSub.id } : { kind: 'done' } };
}

// ---------- One subchapter ----------
const subFor = (cls, label, subId) => {
  const subs = subsOf(cls);
  return { subs, sub: subs.find((s) => s.id === subId) || subs.find((s) => s.label === label) || null };
};
/** A question as the card asks it, with its concept's name. (What Kea keeps with a variant for itself stays here.) */
const asked = ({ how: _how, by: _by, kind: _kind, ...q }, map, c) => ({ ...q, k: q.id, chapter: map.chapter, section: c.name, topic: c.name, explain: '', source: null });
/** Some questions were answered in a quiz: their lines' new versions are written in the background (questions.cjs). */
const answeredOn = (cls, list) => {
  try {
    Promise.resolve(deps.questions().answered?.({ code: cls.code, ids: list.map((r) => r.k) })).catch(() => {});
  } catch {}
};
/** The concept's saved questions, written now when there are none: { questions } or { questions: [], error, offline? }. */
const ensure = (cls, map, c, opts) => deps.questions().ensure(cls.code, map, c, opts);
/** Write (or read) the questions of some concepts, two at a time; `onStage({ done, total })` as each pair ends. */
async function ensureAll(cls, targets, onStage = () => {}, opts = undefined) {
  const out = new Map();
  let error = null;
  for (let i = 0; i < targets.length; i += 2) {
    onStage({ done: i, total: targets.length });
    const rs = await Promise.all(targets.slice(i, i + 2).map((t) => ensure(cls, t.map, t.c, opts).catch((e) => ({ questions: [], error: String(e?.message || e) }))));
    rs.forEach((r, j) => out.set(targets[i + j].c.id, r.questions || []));
    error = error || rs.find((r) => r.error) || null;
    // (Offline, or no AI: the rest would fail the same way.)
    if (rs.every((r) => r.error && !(r.questions || []).length)) break;
  }
  return { byConcept: out, error };
}
/**
 * What the subchapter's screen opens with: its concepts in order with their states, whether its probe, each lesson and
 * the explain-it-back are done, and whether it is open ({ locked: true } offers Skip ahead).
 */
function learn(courseId, label, subId = null) {
  const cls = classOf(courseId);
  if (!cls) return null;
  migrate(courseId);
  const { made } = load(courseId);
  const states = statesOf(cls);
  // (No subchapter named: the chapter's first one that is open and not done.)
  const all = subsOf(cls);
  const opened = openSubs(all, states, made);
  const first = subId ? null : all.find((s) => s.label === label && opened.has(s.id) && !subDone(s, states, made));
  const { subs, sub } = subFor(cls, label, subId || first?.id || null);
  if (!sub) return null;
  const at = subs.indexOf(sub);
  const next = subs[at + 1] || null;
  return {
    courseId,
    code: cls.code,
    label: sub.label,
    chapter: sub.map.chapter,
    title: cls.cur.chapters.find((c) => c.label === sub.label)?.title || '',
    sub: { id: sub.id, title: sub.title, implicit: sub.implicit },
    locked: !openSubs(subs, states, made).has(sub.id),
    probe: made.probes[sub.id] ? (made.probes[sub.id].skipped ? 'skipped' : 'done') : sub.concepts.some((c) => stateIn(states, sub.map, c.id) === 'n') ? 'todo' : 'none',
    concepts: sub.concepts.map((c) => ({ id: c.id, name: c.name, outlineId: c.outlineId, state: stateIn(states, sub.map, c.id), shown: shownIn(states, sub.map, c.id), lesson: !!made.lessons[c.id], probe: made.probes[sub.id]?.right?.[c.id] ?? null })),
    explained: !!made.explained[sub.id],
    done: subDone(sub, states, made),
    next: next ? { label: next.label, sub: next.id, title: next.title, sameChapter: next.label === sub.label } : null,
  };
}

// ---------- "What do you already know?" ----------
/**
 * The probe's questions: two on each concept of the subchapter that isn't started yet (written now when they aren't
 * saved). { concepts: [{ id, name, questions: [2] }] } or { concepts: [], error, offline? }.
 */
async function probe(courseId, label, subId, onStage = () => {}) {
  const cls = classOf(courseId);
  const sub = cls ? subFor(cls, label, subId).sub : null;
  if (!sub) return { concepts: [] };
  const states = statesOf(cls);
  const fresh = sub.concepts.filter((c) => stateIn(states, sub.map, c.id) === 'n');
  const { byConcept, error } = await ensureAll(cls, fresh.map((c) => ({ map: sub.map, c })), onStage);
  const Q = deps.questions();
  const concepts = fresh
    .map((c) => {
      const lines = Q.madeLines(c);
      const mine = (byConcept.get(c.id) || []).filter((q) => !q.spare).sort((a, b) => lines.indexOf(a.line) - lines.indexOf(b.line));
      return { id: c.id, name: c.name, questions: mine.slice(0, 2).map((q) => asked(q, sub.map, c)) };
    })
    // (Two questions are the proof: a concept with fewer written is left to its lesson.)
    .filter((c) => c.questions.length === 2);
  if (!concepts.length && error) return { concepts: [], error: error.error, ...(error.offline ? { offline: true } : {}) };
  return { concepts };
}
/**
 * The probe's answers ([{ k, conceptId, right }]), or `skipped` ("Start learning"). Two right on a concept: Mastered,
 * its lesson skipped; one: Learning, the lesson offered; none: the lesson first. The probe is a quiz: its answers are
 * saved under a "quiz-" session whatever session the screen is in.
 * { outcomes: [{ id, name, right, state, lesson: 'skip' | 'offer' | 'first' }] }
 */
function probeDone(courseId, label, subId, { results = [], skipped = false, sid = '' } = {}) {
  const cls = classOf(courseId);
  const sub = cls ? subFor(cls, label, subId).sub : null;
  if (!sub) return { outcomes: [] };
  const { st, made } = load(courseId);
  if (skipped) {
    made.probes[sub.id] = made.probes[sub.id] || { at: stamp(), skipped: true, right: {} };
    save(courseId, st, made);
    return { outcomes: [] };
  }
  const list = (Array.isArray(results) ? results : []).filter((r) => r && typeof r.k === 'string' && sub.concepts.some((c) => c.id === r.conceptId));
  if (list.length) deps.study().saveAttempt(bucketOf(courseId), { score: list.filter((r) => r.right).length, total: list.length, n: list.length, items: list.map((r) => [r.k, !!r.right]), sid: quizSid(sid, 'probe') });
  if (list.length) answeredOn(cls, list);
  const Q = deps.questions();
  const right = {};
  const at = stamp();
  for (const c of sub.concepts) {
    const mine = list.filter((r) => r.conceptId === c.id);
    if (!mine.length) continue;
    const n = mine.filter((r) => r.right).length;
    right[c.id] = n;
    if (mine.length >= 2 && n === mine.length) made.seed[c.id] = { ...(made.seed[c.id] || {}), ...Object.fromEntries(Q.madeLines(c).map((l) => [l, 'm'])) };
  }
  made.probes[sub.id] = { at, right };
  save(courseId, st, made);
  const states = statesOf(cls);
  return {
    outcomes: sub.concepts
      .filter((c) => c.id in right)
      .map((c) => {
        const state = stateIn(states, sub.map, c.id);
        return { id: c.id, name: c.name, right: right[c.id], state, lesson: state === 'm' ? 'skip' : right[c.id] >= 1 ? 'offer' : 'first' };
      }),
  };
}

// ---------- Lessons ----------
/** A concept's lesson was gone through (or skipped: it stays offered on the list). */
function lessonDone(courseId, conceptId) {
  const { st, made } = load(courseId);
  made.lessons[conceptId] = { ...(made.lessons[conceptId] || {}), at: stamp() };
  save(courseId, st, made);
  return { ok: true };
}

// ---------- Practice ----------
/**
 * The subchapter's practice round: one question for each line of its concepts that aren't Mastered, in the outline's
 * order (written now when a concept has none): the one not seen yet, else the one answered longest ago, never a
 * variant kept for the chapter test. { questions } or { questions: [], error, offline? }.
 */
async function practice(courseId, label, subId, onStage = () => {}) {
  const cls = classOf(courseId);
  const sub = cls ? subFor(cls, label, subId).sub : null;
  if (!sub) return { questions: [] };
  const states = statesOf(cls);
  const todo = sub.concepts.filter((c) => stateIn(states, sub.map, c.id) !== 'm');
  const { byConcept, error } = await ensureAll(cls, todo.map((c) => ({ map: sub.map, c })), onStage);
  const Q = deps.questions();
  const questions = todo.flatMap((c) => Q.pickLines(byConcept.get(c.id) || []).map((q) => asked(q, sub.map, c)));
  if (!questions.length && error) return { questions: [], error: error.error, ...(error.offline ? { offline: true } : {}) };
  return { questions };
}

// ---------- Explain it back ----------
const notebookName = (code) => String(code || '').replace(/[^A-Za-z0-9 _.()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'My class';
/** The notebook's text with `body` put under `heading` (a "## " section, added at the end when it isn't there). */
function putUnder(text, heading, body) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const at = lines.findIndex((l) => l.trim() === `## ${heading}`);
  const block = body.trim();
  if (at < 0) return `${src.trim() ? `${src.replace(/\s+$/, '')}\n\n` : ''}## ${heading}\n\n${block}\n`;
  let end = lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  if (end < 0) end = lines.length;
  const head = lines.slice(0, end).join('\n').replace(/\s+$/, '');
  const tail = lines.slice(end).join('\n');
  return `${head}\n\n${block}\n${tail ? `\n${tail}` : ''}`;
}
/**
 * "In your own words, what's the main idea of <subchapter>?": saved in the class's notebook (the one named after the
 * class code) under that subchapter. `skipped`: nothing is written. Nothing marks the answer.
 * { ok, notebook? } or { ok: false, error }.
 */
function explain(courseId, label, subId, { text = '', skipped = false } = {}) {
  const cls = classOf(courseId);
  const sub = cls ? subFor(cls, label, subId).sub : null;
  if (!sub) return { ok: false, error: 'Kea couldn’t find this part of the class.' };
  const { st, made } = load(courseId);
  const words = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, 8000);
  let notebook = null;
  if (!skipped && words) {
    const dir = deps.notebookDir();
    if (!dir) return { ok: false, error: 'Kea has no notebook folder to save this in. Choose one in Settings → Study.' };
    const N = deps.notebooks();
    notebook = notebookName(cls.code);
    const heading = `${sub.label}: ${sub.title}`.replace(/\s+/g, ' ').trim();
    const day = deps.now().toISOString().slice(0, 10);
    try {
      N.write(dir, notebook, putUnder(N.read(dir, notebook), heading, `**In my own words** (${day})\n\n${words}`));
    } catch (e) {
      return { ok: false, error: `Kea couldn’t save this to your notebook: ${String(e?.message || e)}` };
    }
  }
  made.explained[sub.id] = { at: stamp(), ...(notebook ? {} : { skipped: true }) };
  save(courseId, st, made);
  return { ok: true, ...(notebook ? { notebook } : {}) };
}

// ---------- The chapter test ----------
const shuffled = (list, rand) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
/** `size` questions spread over the concepts: one from each in turn, until there are enough or none are left. */
function pickTest(perConcept, size, rand = deps.rand) {
  const piles = perConcept.map((list) => shuffled(list, rand));
  const out = [];
  for (let round = 0; out.length < size && piles.some((p) => p.length > round); round++) for (const p of piles) if (p[round] && out.length < size) out.push(p[round]);
  return shuffled(out, rand);
}
/**
 * "Take the chapter test now": `testSize` questions from the chapter's concepts (written now for the concepts that
 * have none yet), `passMark`% to pass. Available at any time. One question a line: a variant written for tests that
 * practice has never shown first, and never the one the line's last test asked while it has another.
 * { label, title, size, passMark, questions } or { questions: [], error, offline? }.
 */
async function test(courseId, label, onStage = () => {}) {
  const cls = classOf(courseId);
  const t = cls ? testOf(cls, label) : null;
  if (!t) return { questions: [] };
  const targets = t.maps.flatMap((m) => m.concepts.map((c) => ({ map: m, c })));
  const { byConcept, error } = await ensureAll(cls, targets, onStage);
  const Q = deps.questions();
  const per = targets.map(({ map: m, c }) => Q.pickLines(byConcept.get(c.id) || [], { use: 'test' }).map((q) => asked(q, m, c)));
  const questions = pickTest(per, t.size);
  if (!questions.length) return { questions: [], error: error?.error || deps.questions().NOT_WRITTEN, ...(error?.offline ? { offline: true } : {}) };
  return { label, title: t.title, review: t.review, size: questions.length, passMark: t.passMark, questions };
}
/**
 * What a test covers. One chapter: its test. Several chapters ("Chapter 1|Chapter 2|Chapter 3", a cumulative review's
 * calendar target): one test over all of them, with the review's size and pass mark.
 */
function testOf(cls, label) {
  const labels = String(label || '').split('|').map((s) => s.trim()).filter(Boolean);
  const at = [...new Set(labels.map((l) => cls.cur.chapters.findIndex((c) => c.label === l)).filter((i) => i >= 0))].sort((a, b) => a - b);
  if (!at.length) return null;
  const review = at.length > 1;
  const nums = at.map((i) => cls.cur.chapters[i].label.replace(/^Chapter\s+/, ''));
  return { maps: at.map((i) => cls.maps[i]), review, key: at.map((i) => cls.cur.chapters[i].label).join('|'), title: review ? `Review of chapters ${nums.join(', ')}` : cls.cur.chapters[at[0]].title, size: review ? cls.settings.reviewSize : cls.settings.testSize, passMark: review ? cls.settings.reviewPassMark : cls.settings.passMark };
}
/**
 * The test's answers ([{ k, conceptId, right }]). Each is saved as a quiz answer (a "quiz-" session). A failed test sends back only
 * the concepts missed on it; a passed one changes nothing else.
 * { passed, score, total, pct, passMark, missed: [{ id, name, outlineId }] }
 */
function testDone(courseId, label, { results = [], sid = '' } = {}) {
  const cls = classOf(courseId);
  const t = cls ? testOf(cls, label) : null;
  if (!t) return null;
  const concepts = t.maps.flatMap((m) => m.concepts);
  const m = { concepts };
  label = t.key;
  const list = (Array.isArray(results) ? results : []).filter((r) => r && typeof r.k === 'string' && concepts.some((c) => c.id === r.conceptId));
  if (!list.length) return null;
  const score = list.filter((r) => r.right).length;
  deps.study().saveAttempt(bucketOf(courseId), { score, total: list.length, n: list.length, items: list.map((r) => [r.k, !!r.right]), sid: quizSid(sid, 'test') });
  answeredOn(cls, list);
  const pct = Math.round((score / list.length) * 100);
  const passed = pct >= t.passMark;
  const missedIds = [...new Set(list.filter((r) => !r.right).map((r) => r.conceptId))];
  const { st, made } = load(courseId);
  const at = stamp();
  if (!passed) for (const id of missedIds) made.marks[id] = { ...(made.marks[id] || {}), test: at };
  const was = made.tests[label] || {};
  made.tests[label] = { passed: was.passed || (passed ? at : null), best: Math.max(was.best ?? 0, pct), tries: [...(was.tries || []), { at, score, total: list.length, missed: missedIds }].slice(-10) };
  save(courseId, st, made);
  return { passed, score, total: list.length, pct, passMark: t.passMark, review: t.review, title: t.title, missed: missedIds.map((id) => m.concepts.find((c) => c.id === id)).filter(Boolean).map((c) => ({ id: c.id, name: c.name, outlineId: c.outlineId, chapter: t.maps.find((x) => x.concepts.includes(c))?.chapter || '' })) };
}

// ---------- Questions ahead of time ----------
const fetched = new Set();
/**
 * Write the questions of a chapter's concepts in the background, two at a time, so the student never waits for them
 * (the owner's call, 2026-12-15: some written ahead go unused, and that is fine):
 *   `first`: a class that has just been made: its first two parts.
 *   `label` (+ `sub`): a chapter being opened: the whole chapter, and the part that follows the one opened (`sub`)
 *   when that is in the next chapter, so the next part is always ready.
 * Once each session for the same chapter and part (questions.cjs itself writes nothing offline, and reads what is
 * saved). Nothing with "Write practice questions ahead" off (Settings → Classes → Advanced): they are then written
 * when asked for. Resolves how many concepts were looked at.
 */
async function prefetch(courseId, { label = null, sub = null, first = false } = {}) {
  if (deps.settings().get('scholar.questionsAhead', true) === false) return 0;
  const cls = classOf(courseId);
  if (!cls) return 0;
  const subs = subsOf(cls);
  const at = sub ? subs.findIndex((s) => s.id === String(sub)) : -1;
  const next = at >= 0 ? subs[at + 1] || null : null;
  const want = first ? subs.slice(0, 2) : [...subs.filter((s) => s.label === label), ...(next && next.label !== label ? [next] : [])];
  const key = `${courseId}|${first ? 'first' : `${label}|${next && next.label !== label ? next.id : ''}`}`;
  if (!want.length || fetched.has(key)) return 0;
  fetched.add(key);
  const targets = want.flatMap((s) => s.concepts.map((c) => ({ map: s.map, c })));
  // (Counted as written ahead: the reason tag tells them from questions written while the student waits.)
  const r = await ensureAll(cls, targets, () => {}, { reason: 'ahead' }).catch(() => ({ error: true }));
  // (It failed, e.g. signed out: tried again the next time the chapter is opened.)
  if (r.error) fetched.delete(key);
  return targets.length;
}

function register(ipcMain, handleApp) {
  const s = (v) => String(v ?? '');
  const stage = (e, id) => (m) => !e.sender.isDestroyed() && e.sender.send('scholar:made-event', { id: s(id), ...m });
  handleApp(ipcMain, 'scholar:madeMap', (_e, courseId) => home(() => map(s(courseId))));
  handleApp(ipcMain, 'scholar:madeLearn', (_e, courseId, label, sub) =>
    home(() => {
      const r = learn(s(courseId), s(label), sub ? s(sub) : null);
      // (The chapter is being opened: its questions, and the next part's, are written in the background, so the probe and test rarely wait.)
      if (r) prefetch(s(courseId), { label: r.label, sub: r.sub.id }).catch(() => {});
      return r;
    })
  );
  handleApp(ipcMain, 'scholar:madeSkipAhead', (_e, courseId, sub) => home(() => skipAhead(s(courseId), s(sub))));
  handleApp(ipcMain, 'scholar:madeProbe', (e, id, courseId, label, sub) => home(() => probe(s(courseId), s(label), s(sub), stage(e, id))));
  handleApp(ipcMain, 'scholar:madeProbeDone', (_e, courseId, label, sub, r) => home(() => probeDone(s(courseId), s(label), s(sub), r || {})));
  handleApp(ipcMain, 'scholar:madeLessonDone', (_e, courseId, conceptId) => home(() => lessonDone(s(courseId), s(conceptId))));
  handleApp(ipcMain, 'scholar:madePractice', (e, id, courseId, label, sub) => home(() => practice(s(courseId), s(label), s(sub), stage(e, id))));
  handleApp(ipcMain, 'scholar:madeExplain', (_e, courseId, label, sub, r) => home(() => explain(s(courseId), s(label), s(sub), r || {})));
  handleApp(ipcMain, 'scholar:madeTest', (e, id, courseId, label) => home(() => test(s(courseId), s(label), stage(e, id))));
  handleApp(ipcMain, 'scholar:madeTestDone', (_e, courseId, label, r) => home(() => testDone(s(courseId), s(label), r || {})));
}

module.exports = { register, overlay, aiFor, outlineFor, publish, prefetch, migrate, map, learn, skipAhead, probe, probeDone, lessonDone, practice, explain, test, testDone, _test: { deps, fetched, forgetPools: () => ((listed.at = 0), poolCache.clear()), outlineFromCurriculum, testOf, adjust, putUnder, pickTest, openSubs, subsOf, classOf, load, bucketOf } };
