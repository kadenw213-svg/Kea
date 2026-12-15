// Written ahead (Kea 0.176): the owner hates waiting for practice questions and lessons to be written.
//   - Behind the daily check, questions are written for this week's and next week's chapters and for every chapter on
//     a test in the next 21 days: nearest first, a capped number a day, two at a time, nothing written twice, a quiet
//     stop offline or when the AI can't be reached (ahead.cjs). Lessons follow for tests in the next 7 days.
//   - A class the student made keeps the part being studied and the next one ready (madeStudy.cjs prefetch).
//   - Written on demand, the first question shows as soon as it is written and checked; the rest join as they arrive.
// A stand-in answers every call here: no real AI is ever called. Run: node --test test/scholar/questionsAhead.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ahead-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const lib = require('../../electron/scholar/library.cjs');
const maps = require('../../electron/scholar/conceptMaps.cjs');
const L = require('../../electron/scholar/lesson.cjs');
const Q = require('../../electron/scholar/questions.cjs');
const M = require('../../electron/scholar/madeStudy.cjs');
const mastery = require('../../electron/scholar/mastery.cjs');
const A = require('../../electron/scholar/ahead.cjs');
const PJ = require('../../electron/scholar/partialJson.cjs');
const D = Q._test.deps;
const LD = L._test.deps;
const MD = M._test.deps;
const AD = A._test.deps;
const realClasses = AD.classes;

// ---------- Fixture: real classes with a concept map per chapter ----------
const TODAY = '2026-12-15'; // a Tuesday
const NOW = () => Date.parse(`${TODAY}T15:00:00Z`);
const day = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** A chapter's map with `n` must-know concepts (one line each) and one that isn't must-know. */
function putMap(ws, code, chapter, n = 2) {
  const slug = chapter.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const concepts = Array.from({ length: n }, (_, i) => ({ id: `${slug}--idea-${code.toLowerCase()}-${i + 1}`, name: `${code} ${chapter} idea ${i + 1}`, gist: `What idea ${i + 1} of ${chapter} in ${code} says.`, mustKnow: true, sources: [], prereqs: [] }));
  const aside = { id: `${slug}--aside-${code.toLowerCase()}`, name: `${code} ${chapter} aside`, gist: 'An aside.', mustKnow: false, sources: [], prereqs: [] };
  const lines = concepts.map((c, i) => ({ id: `m${i + 1}`, text: `Explain ${c.name} on a test`, from: 'study guide', source: 'Guide' }));
  const map = { version: maps.VERSION, source: 'ai', code, chapter, label: chapter, concepts: [...concepts, aside], mustKnow: concepts.map((c) => c.id), lines, covers: Object.fromEntries(concepts.map((c, i) => [c.id, [`m${i + 1}`]])) };
  lib.writeJson(maps.mapFile(code, chapter, ws), map);
  return map;
}
const written = (ws, code, map) => map.concepts.filter((c) => fs.existsSync(Q.questionFile(code, c.id, ws))).map((c) => c.id);

// ---------- A stand-in for the AI ----------
let seed = 0;
const blankFields = { choices: [], answer: 0, answers: [], pairs: [], text: '', accept: [], value: 0, tolerance: 0, unit: '', calc: '', working: [] };
const mcq = (line, tag = `zq${++seed}`) => ({ ...blankFields, line, type: 'mc', q: `Which ${tag}a ${tag}b ${tag}c ${tag}d result follows the ${tag}e change?`, choices: [`${tag} moves toward one`, `${tag} moves toward two`, `${tag} stays where three`, `${tag} stops at four`], answer: 2 });
const textOf = (params) => params.messages[0].content.map((b) => b.text).join('\n\n');
const auto = (params) => ({ questions: [...textOf(params).matchAll(/^\[(M\d+)\] (.*)$/gm)].map((m) => mcq(m[1])) });
const tick = (ms = 4) => new Promise((r) => setTimeout(r, ms));
let calls;
let reply;
let open; // calls in flight
let most;
/** `chunks(json)`: the answer's text in pieces, sent one by one before the call ends (a streaming client). */
let chunks;
let ended;
function fakeClient(kind, tags) {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            calls.push({ kind, tags, params, opts });
            const json = reply(params, calls.length);
            let hear = () => {};
            return {
              on: (ev, cb) => ev === 'text' && (hear = cb),
              response: { headers: { get: (h) => (h === 'x-kea-model' ? 'claude-opus-5-5' : null) } },
              finalMessage: async () => {
                open++;
                most = Math.max(most, open);
                if (chunks) for (const piece of chunks(json)) hear(piece), await tick();
                else await tick();
                open--;
                ended++;
                return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }], usage: { input_tokens: 10, output_tokens: 10 } };
              },
            };
          },
        },
      },
    },
  };
}

// ---------- A class the student made ----------
const builds = [];
let n = 0;
function makeClass() {
  const t = `k${++n}x`;
  const kw = (term) => ({ term: `${term} ${t}`, teach: `How ${term} works, for ${t}.`, types: ['explain', 'apply'] });
  const outline = {
    title: `First aid ${t}`,
    description: 'Written by AI for study.',
    chapters: [
      { label: 'Chapter 1', title: 'The airway', summary: 'Opening an airway.', hours: 2, objectives: ['Open an airway'], subchapters: [{ title: 'Opening', keywords: [kw('Head tilt'), kw('Jaw thrust')] }, { title: 'Clearing', keywords: [kw('Recovery position')] }, { title: 'Checking', keywords: [kw('Airway check')] }] },
      { label: 'Chapter 2', title: 'Bleeding', summary: 'Stopping a bleed.', hours: 1, objectives: [], subchapters: [{ title: 'Pressure', keywords: [kw('Direct pressure')] }, { title: 'Tourniquets', keywords: [kw('Tourniquet')] }] },
    ],
  };
  const b = { id: `oc-${t}`, courseId: `own-${t}`, code: `MYAID${100 + n}`, status: 'done', mastery: 1, outline, request: { hours: 3, selfPaced: true, advanced: { mastery: {} } } };
  builds.push(b);
  const made = maps.fromOutline(outline, b.code);
  return { courseId: b.courseId, code: b.code, ch1: made[0], ch2: made[1] };
}

let online;
let settings;
let logs;
let classes;
let lessonCalls;
let lessonFails;
const real = { classAi: MD.classAi };
beforeEach(() => {
  calls = [];
  reply = auto;
  open = 0;
  most = 0;
  chunks = null;
  ended = 0;
  online = true;
  // (Whole lessons, as these tests were written for; lessons in chunks are in chunks.test.mjs.)
  settings = { 'study.lesson.style': 'whole' };
  logs = [];
  classes = [];
  lessonCalls = [];
  lessonFails = false;
  const get = () => ({ get: (k, d) => (k in settings ? settings[k] : d) });
  Q._test.checked.clear();
  Object.assign(D, { settings: get, online: () => online, route: () => 'kea', keaClient: async (kind, tags) => fakeClient(kind, tags), explainKea: (e) => ({ error: String(e?.message || e) }), testQuestions: () => [], made: (code) => builds.some((b) => b.code === code), classAi: () => null, tally: () => {}, log: () => {} });
  Object.assign(LD, { settings: get, testQuestions: () => [], log: () => {} });
  maps._test.deps.madeOutline = (code) => builds.find((b) => b.code === code)?.outline || null;
  Object.assign(MD, { settings: get, own: () => ({ list: () => builds }), classAi: real.classAi, rand: Math.random });
  mastery._test.deps.own = () => ({ list: () => builds, notesOf: () => '' });
  M._test.fetched.clear();
  M._test.forgetPools();
  Object.assign(AD, {
    settings: get,
    online: () => online,
    made: (code) => builds.some((b) => b.code === code),
    classes: async (codes) => classes.filter((c) => codes.includes(c.code)),
    log: (line) => logs.push(line),
    // The lesson writer's stand-in: it saves a current lesson the way lesson.cjs open does.
    lesson: () => ({
      ...L,
      open: async (target) => {
        lessonCalls.push(target);
        if (lessonFails) return { error: 'Kea’s AI couldn’t be reached.' };
        const map = maps.get(target.code, target.chapter, { ws: target.ws });
        const c = map.concepts.find((x) => x.id === target.conceptId);
        lib.writeJson(L.lessonFile(target.code, c.id, target.ws), { version: L.VERSION, concept: { id: c.id }, shared: { promptId: L.PROMPT_ID, fingerprint: L.inputsFor(target.code, map, c, { ws: target.ws }).fingerprint, lesson: { ideas: [] } }, yours: null });
        return { lesson: { ideas: [] } };
      },
    }),
  });
});

// ---------- 1. Which chapters ----------
test('the plan: this week’s and next week’s chapters and every chapter on a test in the next 21 days, nearest first', () => {
  const cls = {
    code: 'BIO1010',
    weeks: [
      { from: day(-8), to: null, chapters: ['Chapter 1'] }, // last week
      { from: day(-1), to: null, chapters: ['Chapter 2'] }, // this week (began yesterday)
      { from: day(6), to: day(12), chapters: ['Chapter 3'] }, // next week
      { from: day(13), to: null, chapters: ['Chapter 4'] }, // the week after
    ],
    tests: [
      { date: day(3), title: 'Quiz 2', chapters: ['Chapter 9'] },
      { date: day(21), title: 'Exam 1', chapters: ['Chapter 1', 'Chapter 2'] },
      { date: day(22), title: 'Exam 2', chapters: ['Chapter 8'] },
      { date: day(-2), title: 'Quiz 1', chapters: ['Chapter 7'] },
    ],
  };
  const p = A.plan(cls, { today: TODAY, weeksAhead: 1, weekStart: 0 });
  // (This week's chapter is due now; the quiz in 3 days; next week's; then the exam's other chapter.)
  assert.deepEqual(p.map((x) => [x.chapter, x.date, x.why]), [['Chapter 2', TODAY, 'week'], ['Chapter 9', day(3), 'test'], ['Chapter 3', day(6), 'week'], ['Chapter 1', day(21), 'test']]);
  // The number of weeks is the setting's: 0 = this week only, 2 = two more.
  assert.deepEqual(A.plan(cls, { today: TODAY, weeksAhead: 0 }).map((x) => x.chapter), ['Chapter 2', 'Chapter 9', 'Chapter 1']);
  assert.ok(A.plan(cls, { today: TODAY, weeksAhead: 2 }).some((x) => x.chapter === 'Chapter 4'));
  // The lessons' list: tests in the next 7 days only, no weeks.
  assert.deepEqual(A.plan(cls, { today: TODAY, weeks: false, testDays: A.LESSON_DAYS }).map((x) => x.chapter), ['Chapter 9']);
  assert.equal(A.TEST_DAYS, 21);
  assert.equal(A.LESSON_DAYS, 7);
});

// ---------- 2. The daily run ----------
test('the daily run writes the nearest concepts first, up to the day’s cap, two at a time, tagged ahead; the rest wait for another day; nothing is written twice', async () => {
  const ws = path.join(dir, 'run');
  const b2 = putMap(ws, 'BIO1010', 'Chapter 2', 2);
  const b3 = putMap(ws, 'BIO1010', 'Chapter 3', 2);
  const c9 = putMap(ws, 'CHE1011', 'Chapter 9', 3);
  const far = putMap(ws, 'CHE1011', 'Chapter 12', 2);
  classes = [
    { code: 'BIO1010', weeks: [{ from: day(-1), to: null, chapters: ['Chapter 2'] }, { from: day(6), to: null, chapters: ['Chapter 3'] }], tests: [] },
    // (Chapter 5 has no concept map yet: nothing to write from. Chapter 12's test is 30 days away.)
    { code: 'CHE1011', weeks: [], tests: [{ date: day(2), title: 'Quiz 4', chapters: ['Chapter 9', 'Chapter 5'] }, { date: day(30), title: 'Final', chapters: ['Chapter 12'] }] },
  ];
  settings['scholar.questionsAheadPerDay'] = 4;
  settings['scholar.lessonsAhead'] = false;
  const r = await A.run({ codes: ['BIO1010', 'CHE1011'], ws, now: NOW });
  assert.deepEqual(r.questions, { wrote: 4, waiting: 3 });
  // Nearest first: this week's chapter (due today), then the quiz in two days; next week's waits.
  assert.deepEqual(written(ws, 'BIO1010', b2), b2.mustKnow);
  assert.deepEqual(written(ws, 'CHE1011', c9), c9.mustKnow.slice(0, 2));
  assert.deepEqual(written(ws, 'BIO1010', b3), []);
  assert.deepEqual(written(ws, 'CHE1011', far), []);
  assert.equal(calls.length, 4);
  assert.ok(most <= 2, `two at a time, not ${most}`);
  // The feature name is the questions' own; the reason says they were written ahead.
  assert.ok(calls.every((c) => c.kind === Q.KIND && c.tags.feature === 'study:questions' && c.tags.reason === 'ahead'));
  assert.match(logs.join('\n'), /Written ahead: questions for 4 concepts \(BIO1010 Chapter 2: 2; CHE1011 Chapter 9: 2\); 3 concepts wait for another day \(at most 4 a day/);
  // The same day again: the allowance is used, so nothing more.
  const again = await A.run({ codes: ['BIO1010', 'CHE1011'], ws, now: NOW });
  assert.deepEqual(again.questions, { wrote: 0, waiting: 3 });
  assert.equal(calls.length, 4);
  // The next day: the rest, and what is saved and still right is not written again.
  const next = await A.run({ codes: ['BIO1010', 'CHE1011'], ws, now: () => NOW() + 86400000 });
  assert.deepEqual(next.questions, { wrote: 3, waiting: 0 });
  assert.equal(calls.length, 7);
  assert.deepEqual(written(ws, 'BIO1010', b3), b3.mustKnow);
  const at = JSON.parse(fs.readFileSync(Q.questionFile('BIO1010', b2.mustKnow[0], ws), 'utf8')).at;
  const third = await A.run({ codes: ['BIO1010', 'CHE1011'], ws, now: () => NOW() + 2 * 86400000 });
  assert.deepEqual(third.questions, { wrote: 0, waiting: 0 });
  assert.equal(calls.length, 7, 'current questions are never written again');
  assert.equal(JSON.parse(fs.readFileSync(Q.questionFile('BIO1010', b2.mustKnow[0], ws), 'utf8')).at, at);
  // (Only must-know ideas get questions.)
  assert.ok(!fs.existsSync(Q.questionFile('BIO1010', b2.concepts.at(-1).id, ws)));
  // A chapter whose map changed (a new must-know line): only that concept is written again.
  const changed = { ...b2, lines: [...b2.lines, { id: 'm9', text: 'Compare it with the idea before it', from: 'study guide', source: 'Guide' }], covers: { ...b2.covers, [b2.mustKnow[0]]: ['m1', 'm9'] } };
  lib.writeJson(maps.mapFile('BIO1010', 'Chapter 2', ws), changed);
  const after = await A.run({ codes: ['BIO1010'], ws, now: () => NOW() + 2 * 86400000 });
  assert.equal(after.questions.wrote, 1);
  assert.equal(calls.length, 8);
});

test('offline nothing is tried; when the AI can’t be reached the run stops quietly and the rest waits', async () => {
  const ws = path.join(dir, 'quiet');
  const m = putMap(ws, 'BIO1010', 'Chapter 2', 5);
  classes = [{ code: 'BIO1010', weeks: [{ from: day(0), to: null, chapters: ['Chapter 2'] }], tests: [{ date: day(2), title: 'Quiz', chapters: ['Chapter 2'] }] }];
  online = false;
  assert.equal((await A.run({ codes: ['BIO1010'], ws, now: NOW })).skipped, 'offline');
  assert.equal(calls.length, 0);
  // Signed out, or the allowance used: the first pair fails, and no more are tried.
  online = true;
  let asked = 0;
  D.keaClient = async () => (asked++, { error: 'Sign in to your Kea account.', code: 'signin' });
  const r = await A.run({ codes: ['BIO1010'], ws, now: NOW });
  assert.equal(asked, 2, 'one pair, not all five');
  assert.deepEqual(r.questions, { wrote: 0, waiting: 5, stopped: true });
  assert.deepEqual(r.lessons, { wrote: 0, waiting: 0 }, 'no lessons tried after the questions stopped');
  assert.equal(lessonCalls.length, 0);
  assert.deepEqual(written(ws, 'BIO1010', m), []);
  assert.match(logs.join('\n'), /5 concepts wait for another day \(Kea’s AI couldn’t be reached/);
});

test('with “Write practice questions ahead” off nothing is written; a class the student made is left to its own prefetch', async () => {
  const ws = path.join(dir, 'off');
  putMap(ws, 'BIO1010', 'Chapter 2', 2);
  classes = [{ code: 'BIO1010', weeks: [{ from: day(0), to: null, chapters: ['Chapter 2'] }], tests: [] }];
  settings['scholar.questionsAhead'] = false;
  settings['scholar.lessonsAhead'] = false;
  assert.equal((await A.run({ codes: ['BIO1010'], ws, now: NOW })).skipped, 'off');
  assert.deepEqual(await A.windowChapters('BIO1010', { now: NOW }), []);
  assert.equal(calls.length, 0);
  settings = {};
  assert.deepEqual(await A.windowChapters('BIO1010', { now: NOW }), ['Chapter 2']);
  const cls = makeClass();
  classes.push({ code: cls.code, weeks: [{ from: day(0), to: null, chapters: ['Chapter 1'] }], tests: [] });
  assert.equal((await A.run({ codes: [cls.code], ws, now: NOW })).skipped, 'nothing');
  assert.equal(calls.length, 0);
});

// ---------- 3. Lessons for tests this week ----------
test('lessons are written ahead for tests in the next 7 days, after the questions, up to their own cap, and only when none is saved and current', async () => {
  const ws = path.join(dir, 'lessons');
  const soon = putMap(ws, 'BIO1010', 'Chapter 2', 3);
  const later = putMap(ws, 'BIO1010', 'Chapter 3', 2);
  classes = [{ code: 'BIO1010', weeks: [], tests: [{ date: day(5), title: 'Quiz 2', chapters: ['Chapter 2'] }, { date: day(10), title: 'Exam', chapters: ['Chapter 3'] }] }];
  settings['scholar.lessonsAheadPerDay'] = 2;
  const order = [];
  D.keaClient = async (kind, tags) => (order.push('q'), fakeClient(kind, tags));
  const r = await A.run({ codes: ['BIO1010'], ws, now: NOW });
  assert.deepEqual(r.questions, { wrote: 5, waiting: 0 });
  // Only the chapter tested within 7 days, nearest first, two a day.
  assert.deepEqual(r.lessons, { wrote: 2, waiting: 1 });
  assert.deepEqual(lessonCalls.map((t) => [t.code, t.chapter, t.conceptId, t.ahead]), soon.mustKnow.slice(0, 2).map((id) => ['BIO1010', 'Chapter 2', id, true]));
  assert.equal(order.length, 5, 'every question call came before the lessons');
  assert.match(logs.join('\n'), /Written ahead: 2 lessons for tests in the next 7 days .*; 1 waits for another day \(at most 2 a day/);
  // The next day: the one left; the saved, current ones are not written again.
  const next = await A.run({ codes: ['BIO1010'], ws, now: () => NOW() + 86400000 });
  assert.deepEqual(next.lessons, { wrote: 1, waiting: 0 });
  assert.equal(lessonCalls.length, 3);
  assert.ok(!lessonCalls.some((t) => later.mustKnow.includes(t.conceptId)), 'a test 10 days away gets no lesson yet');
  await A.run({ codes: ['BIO1010'], ws, now: () => NOW() + 2 * 86400000 });
  assert.equal(lessonCalls.length, 3);
  // Its own setting turns it off; a failed lesson stops the rest quietly.
  const ws2 = path.join(dir, 'lessons2');
  putMap(ws2, 'BIO1010', 'Chapter 2', 3);
  settings['scholar.lessonsAhead'] = false;
  await A.run({ codes: ['BIO1010'], ws: ws2, now: NOW });
  assert.equal(lessonCalls.length, 3);
  settings['scholar.lessonsAhead'] = true;
  settings['scholar.lessonsAheadPerDay'] = 15;
  lessonFails = true;
  const failed = await A.run({ codes: ['BIO1010'], ws: ws2, now: NOW });
  assert.deepEqual(failed.lessons, { wrote: 0, waiting: 3, stopped: true });
  assert.equal(lessonCalls.length, 5, 'one pair tried, then it stops');
});

test('a lesson written ahead is the app’s own writer, counted as study:lesson with the reason ahead, and writes no personal note', async () => {
  const ws = path.join(dir, 'lesson-real');
  const map = putMap(ws, 'BIO1010', 'Chapter 2', 1);
  const asked = [];
  Object.assign(LD, { online: () => true, route: () => 'kea', features: async () => [], tally: () => {}, keaClient: async (kind, tags) => (asked.push({ kind, tags }), { error: 'Not in this test.', code: 'kea' }) });
  const r = await L.open({ code: 'BIO1010', chapter: 'Chapter 2', conceptId: map.mustKnow[0], ws, ahead: true });
  assert.ok(r.error);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].tags.feature, 'study:lesson');
  assert.equal(asked[0].tags.reason, 'ahead');
  // (Asked for by the student, there is no such reason.)
  await L.open({ code: 'BIO1010', chapter: 'Chapter 2', conceptId: map.mustKnow[0], ws });
  assert.equal(asked[1].tags.reason, undefined);
  const src = read('electron/scholar/lesson.cjs');
  assert.match(src, /!target\.saved && !target\.ahead && deps\.settings\(\)\.get\('study\.lesson\.yours'/);
  assert.match(read('electron/scholar/ahead.cjs'), /L\.open\(\{ code: t\.code, chapter: t\.map\.chapter, conceptId: t\.concept\.id, ws, ahead: true \}\)/);
});

// ---------- 4. A class the student made ----------
test('a made class keeps the part being studied and the next one written ahead', async () => {
  const cls = makeClass();
  const file = (c) => fs.existsSync(Q.questionFile(cls.code, c.id));
  const [a1, a2, b1, c1] = cls.ch1.concepts; // parts 1.1 (two concepts), 1.2, 1.3
  const [d1, e1] = cls.ch2.concepts; // parts 2.1, 2.2
  const subs = M._test.subsOf(M._test.classOf(cls.courseId));
  assert.equal(subs.length, 5);
  // Just made: the first two parts.
  assert.equal(await M.prefetch(cls.courseId, { first: true }), 3);
  assert.deepEqual([a1, a2, b1, c1, d1].map(file), [true, true, true, false, false]);
  assert.ok(calls.every((x) => x.tags.feature === 'study:questions' && x.tags.reason === 'ahead'));
  assert.ok(most <= 2);
  // Opening the chapter's last part: the chapter, and the next chapter's first part with it.
  const before = calls.length;
  assert.equal(await M.prefetch(cls.courseId, { label: 'Chapter 1', sub: subs[2].id }), 5);
  assert.deepEqual([c1, d1, e1].map(file), [true, true, false]);
  assert.equal(calls.length - before, 2, 'only what was not saved yet');
  // Opening it again asks nothing; opening the first part of a chapter stays inside the chapter.
  assert.equal(await M.prefetch(cls.courseId, { label: 'Chapter 1', sub: subs[2].id }), 0);
  assert.equal(await M.prefetch(cls.courseId, { label: 'Chapter 1', sub: subs[0].id }), 4);
  assert.equal(file(e1), false);
  // With the setting off nothing is written ahead: questions are then written when asked for.
  const other = makeClass();
  settings['scholar.questionsAhead'] = false;
  const n0 = calls.length;
  assert.equal(await M.prefetch(other.courseId, { first: true }), 0);
  assert.equal(calls.length, n0);
  const p = await M.practice(other.courseId, 'Chapter 1', M._test.subsOf(M._test.classOf(other.courseId))[0].id);
  assert.equal(p.questions.length, 4, 'on demand still works');
  assert.ok(calls.slice(n0).every((x) => x.tags.reason === undefined));
  // Wired: opening a part passes which part it is.
  assert.match(read('electron/scholar/madeStudy.cjs'), /if \(r\) prefetch\(s\(courseId\), \{ label: r\.label, sub: r\.sub\.id \}\)/);
});

// ---------- 5. On demand: the first question shows before the call ends ----------
test('reading an answer while it is written: each question as soon as its closing brace arrives', () => {
  const r = PJ.reader('questions');
  const text = JSON.stringify({ questions: [{ line: 'M1', q: 'A "quoted" brace } and bracket ] in a stem', choices: ['a', 'b'] }, { line: 'M2', q: 'Second', nested: { deep: [1, 2] } }] });
  const got = [];
  for (let i = 1; i <= text.length; i++) for (const q of r.push(text.slice(0, i))) got.push({ q, at: i });
  assert.deepEqual(got.map((x) => x.q.line), ['M1', 'M2']);
  assert.equal(got[0].q.q, 'A "quoted" brace } and bracket ] in a stem');
  assert.ok(got[0].at < got[1].at && got[1].at < text.length);
  assert.deepEqual(got[1].q.nested, { deep: [1, 2] });
  assert.deepEqual(PJ.reader('questions').push('{"other": [1, 2]'), []);
  assert.deepEqual(PJ.reader('questions').push('{"questions": ["text"'), []);
});

test('written on demand, the first question is handed over before the call ends; the rest join; a shown question is never changed afterwards', async () => {
  const ws = path.join(dir, 'stream');
  const map = putMap(ws, 'CHE1011', 'Chapter 7', 1);
  // (One concept with three must-know lines.)
  const c = map.concepts[0];
  map.lines = [1, 2, 3].map((i) => ({ id: `m${i}`, text: `Explain part ${i} of the idea on a test`, from: 'study guide', source: 'Guide' }));
  map.covers = { [c.id]: ['m1', 'm2', 'm3'] };
  lib.writeJson(maps.mapFile('CHE1011', 'Chapter 7', ws), map);
  // The answer arrives one question at a time. The second fails a check (three choices), so it waits for the revision.
  const good1 = mcq('M1');
  const bad2 = { ...mcq('M2'), choices: ['only one', 'and two', 'and three'], answer: 1 };
  const good3 = mcq('M3');
  const fixed2 = mcq('M2');
  reply = (_params, nth) => (nth === 1 ? { questions: [good1, bad2, good3] } : { questions: [{ n: 2, question: fixed2 }] });
  chunks = (json) => {
    const text = JSON.stringify(json);
    // (Cut after each question object, and once in the middle of the first.)
    const cuts = [20, ...[...text.matchAll(/\},\{"choices"|\}\]\}/g)].map((m) => m.index + 1), text.length];
    return cuts.map((to, i) => text.slice(i ? cuts[i - 1] : 0, to)).filter(Boolean);
  };
  const seen = [];
  const r = await Q.ensure('CHE1011', map, c, { ws, onQuestion: (q) => seen.push({ q, ended, calls: calls.length }) });
  // The first question came while the first call was still running, complete and with its id.
  assert.equal(seen.length, 2);
  assert.equal(seen[0].ended, 0, 'before the call ended');
  assert.equal(seen[0].calls, 1);
  assert.equal(seen[0].q.line, 'm1');
  assert.equal(seen[0].q.q, good1.q);
  assert.equal(seen[0].q.id, Q.idFor(c.id, 'm1'));
  assert.equal(seen[0].q.conceptId, c.id);
  // The failing one was not shown; the third was, still before the revision.
  assert.deepEqual(seen.map((x) => x.q.line), ['m1', 'm3']);
  assert.equal(seen[1].ended, 0);
  // The revision replaced only the question that was not shown; the shown ones are saved exactly as shown.
  assert.equal(calls.length, 2);
  assert.match(calls[1].tags.reason, /^revision:Q5/);
  assert.deepEqual(r.questions.map((q) => q.line), ['m1', 'm2', 'm3']);
  assert.deepEqual(r.questions[0], seen[0].q);
  assert.deepEqual(r.questions[2], seen[1].q);
  assert.equal(r.questions[1].q, fixed2.q);
  const saved = JSON.parse(fs.readFileSync(Q.questionFile('CHE1011', c.id, ws), 'utf8'));
  assert.deepEqual(saved.questions, r.questions);
});

test('a question too close to one already shown is the one written again; a call that ends badly keeps what was shown', async () => {
  const ws = path.join(dir, 'stream2');
  const map = putMap(ws, 'CHE1011', 'Chapter 8', 1);
  const c = map.concepts[0];
  map.lines = [1, 2].map((i) => ({ id: `m${i}`, text: `Explain part ${i} of the idea on a test`, from: 'study guide', source: 'Guide' }));
  map.covers = { [c.id]: ['m1', 'm2'] };
  lib.writeJson(maps.mapFile('CHE1011', 'Chapter 8', ws), map);
  const first = mcq('M1');
  const twin = { ...mcq('M2'), q: first.q };
  const other = mcq('M2');
  reply = (_p, nth) => (nth === 1 ? { questions: [first, twin] } : { questions: [{ n: 2, question: other }] });
  chunks = (json) => [JSON.stringify(json).slice(0, 30), JSON.stringify(json).slice(30)];
  const seen = [];
  const r = await Q.ensure('CHE1011', map, c, { ws, onQuestion: (q) => seen.push(q) });
  assert.deepEqual(seen.map((q) => q.line), ['m1'], 'the twin was never shown');
  assert.match(calls[1].tags.reason, /^revision:Q11/);
  assert.deepEqual(r.questions.map((q) => q.q), [first.q, other.q]);

  // The call ends badly (cut short) after the first question was shown: it is kept, and the other line is asked again.
  const map2 = putMap(ws, 'CHE1011', 'Chapter 9', 1);
  const c2 = map2.concepts[0];
  map2.lines = map.lines;
  map2.covers = { [c2.id]: ['m1', 'm2'] };
  lib.writeJson(maps.mapFile('CHE1011', 'Chapter 9', ws), map2);
  const whole = JSON.stringify({ questions: [mcq('M1'), mcq('M2')] });
  D.keaClient = async (kind, tags) => {
    const k = fakeClient(kind, tags);
    const stream = k.client.beta.messages.stream;
    k.client.beta.messages.stream = (params, opts) => {
      const s = stream(params, opts);
      if (calls.length > 3) return s;
      let hear = () => {};
      return { ...s, on: (ev, cb) => ev === 'text' && (hear = cb), finalMessage: async () => (hear(whole.slice(0, whole.indexOf('},{') + 1)), { model: 'claude-opus-5-5', stop_reason: 'max_tokens', content: [{ type: 'text', text: whole.slice(0, 200) }], usage: { input_tokens: 1, output_tokens: 1 } }) };
    };
    return k;
  };
  const got = [];
  const cut = await Q.ensure('CHE1011', map2, c2, { ws, onQuestion: (q) => got.push(q) });
  assert.equal(got.length, 1);
  assert.deepEqual(cut.questions, got);
  const kept = JSON.parse(fs.readFileSync(Q.questionFile('CHE1011', c2.id, ws), 'utf8'));
  assert.deepEqual(kept.missing, ['m2']);
  assert.equal(Q.current('CHE1011', map2, c2, { ws }), false);
  // The next time, only the missing line is written, beside the shown one.
  const top = await Q.ensure('CHE1011', map2, c2, { ws });
  assert.deepEqual(top.questions.map((q) => q.line), ['m1', 'm2']);
  assert.deepEqual(top.questions[0], got[0]);
  assert.equal(Q.current('CHE1011', map2, c2, { ws }), true);
});

test('opening Study hands each new question to the window as it is written; questions written ahead never stream', async () => {
  const ws = path.join(dir, 'open');
  const map = putMap(ws, 'CHE1011', 'Chapter 7', 2);
  chunks = (json) => [JSON.stringify(json)];
  D.study = () => ({ history: () => ({}), starred: () => ({}), marks: () => ({}) });
  const events = [];
  const r = await Q.open({ courseId: 'c1', code: 'CHE1011', chapters: ['Chapter 7'], ws }, () => {}, (q) => events.push({ q, ended }));
  assert.equal(events.length, 2);
  assert.ok(events.some((e) => e.ended === 0), 'the first reached the window before any call ended');
  // (As the Study stream asks them: its key, chapter and topic.)
  assert.equal(events[0].q.k, events[0].q.id);
  assert.equal(events[0].q.chapter, 'Chapter 7');
  assert.ok(events[0].q.topic);
  assert.deepEqual(r.questions.map((q) => q.k).sort(), events.map((e) => e.q.k).sort());
  // Wired through to the window, and the window starts on the first one.
  assert.match(read('electron/scholar/index.cjs'), /send\('scholar:questions-event', \{ id: String\(id\), question \}\)/);
  const stream = read('src/components/scholar/StudyStream.tsx');
  assert.match(stream, /setData\(\{ items: \[q\], history: \{\}, starred: new Set\(\), order: o \}\)/);
  assert.match(stream, /if \(arriving\.current\) return setWaitingMore\(true\);/);
  assert.match(stream, /Writing the next question…/);
});

// ---------- 6. Wiring and settings ----------
test('wired behind the daily check, with its settings in Advanced', () => {
  const pre = read('electron/scholar/precheck.cjs');
  // After the last class of a check is collected (its maps built), one run for the classes just collected.
  assert.match(pre, /\.then\(\(r\) => r && aheadFor\.add\(code\)\)/);
  assert.match(pre, /if \(--aheadQueued > 0 \|\| !aheadFor\.size\) return null;/);
  assert.match(pre, /require\('\.\/ahead\.cjs'\)\.run\(\{ codes \}\)\.catch\(/);
  // The window's chapters get their concept maps first, so their questions follow in the same run.
  assert.match(pre, /const soon = await require\('\.\/ahead\.cjs'\)\.windowChapters\(code\)\.catch\(\(\) => \[\]\);/);
  assert.match(pre, /\.buildChanged\(code, \{ chapters: mine\.chapters, tests, first: soon, all: setUp, log \}\)/);
  assert.match(read('electron/scholar/conceptMaps.cjs'), /stale\.sort\(\(a, b\) => b\.soon - a\.soon \|\| b\.listed - a\.listed\);/);
  // Spares stay on demand: nothing here ever asks for one.
  assert.doesNotMatch(read('electron/scholar/ahead.cjs'), /\.spare\(/);
  const s = read('src/lib/settings.ts');
  const row = (key) => s.split('\n').find((l) => l.includes(`key: '${key}'`)) || '';
  assert.match(row('scholar.questionsAhead'), /label: 'Write practice questions ahead', type: 'toggle', default: true, advanced: true/);
  assert.match(row('scholar.questionsAhead'), /uses some AI on questions you may never open/);
  assert.match(row('scholar.questionsAheadWeeks'), /type: 'number', default: 1, min: 0/);
  assert.match(row('scholar.questionsAheadPerDay'), /default: 40/);
  assert.match(row('scholar.lessonsAhead'), /label: 'Write lessons ahead for coming tests', type: 'toggle', default: true, advanced: true/);
  assert.match(row('scholar.lessonsAhead'), /uses AI on lessons that may never be opened/);
  assert.match(row('scholar.lessonsAheadPerDay'), /default: 15/);
  assert.equal(A.PER_DAY, 40);
  assert.equal(A.LESSONS_PER_DAY, 15);
  assert.equal(A.REASON, 'ahead');
  // The class database's weeks, as the plan reads them.
  assert.match(read('electron/scholar/db.cjs'), /async function weekReadings\(file\)/);
});

test('the class database gives each class’s weeks and coming tests with their chapters as the class’s own labels', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(dir, 'academic_sync.db');
  const s = new DatabaseSync(file);
  s.exec('CREATE TABLE courses (id TEXT, course_code TEXT)');
  s.exec('CREATE TABLE chapter_topics (course_id TEXT, chapter_label TEXT, title TEXT)');
  s.exec('CREATE TABLE academic_items (id TEXT, course_id TEXT, item_type TEXT, title TEXT, date TEXT, date_range_end TEXT, description TEXT, covered_chapters_json TEXT, study_focus_json TEXT, status TEXT, weekly_links_json TEXT, reference_url TEXT, reference_url_label TEXT, resource_url TEXT, resource_url_label TEXT)');
  s.prepare('INSERT INTO courses VALUES (?, ?)').run('a', 'BIO1010');
  s.prepare('INSERT INTO courses VALUES (?, ?)').run('b', 'ENG1022');
  for (const n of [3, 4, 5]) s.prepare('INSERT INTO chapter_topics VALUES (?, ?, ?)').run('a', `Chapter ${n}`, `Topic ${n}`);
  const real = (k) => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);
  const item = s.prepare("INSERT INTO academic_items (id, course_id, item_type, title, date, date_range_end, covered_chapters_json, status) VALUES (?, 'a', ?, ?, ?, ?, ?, ?)");
  item.run('w1', 'weekly_reading', 'Week 3: Ch. 3 and Chapter 4', real(-1), real(5), null, 'active');
  item.run('w2', 'weekly_reading', 'Week 4', real(6), null, '["5"]', 'active');
  item.run('w3', 'weekly_reading', 'Week 9: Chapter 3', real(40), null, null, 'cancelled');
  item.run('t1', 'quiz', 'Quiz 2 (Ch 4-5)', `${real(4)}T10:00:00`, null, null, 'active');
  s.close();
  const got = await realClasses(['BIO1010'], file);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].weeks, [{ from: real(-1), to: real(5), chapters: ['Chapter 3', 'Chapter 4'] }, { from: real(6), to: null, chapters: ['Chapter 5'] }]);
  assert.deepEqual(got[0].tests.map((t) => [t.date, t.chapters]), [[real(4), ['Chapter 4', 'Chapter 5']]]);
  assert.deepEqual(A.plan(got[0], { today: real(0) }).map((p) => [p.chapter, p.why]), [['Chapter 3', 'week'], ['Chapter 4', 'week'], ['Chapter 5', 'test']]);
});
