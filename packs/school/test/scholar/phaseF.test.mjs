// Phase F (Kea 0.174): a class the student made studies on the same engine as a real class (madeStudy.cjs).
// Concept questions written on demand from the class outline (no class material), the same states and bar, the one
// question card; in order with "Skip ahead"; the "What do you already know?" probe; two misses on a lesson's check show
// the answer and move on; "explain it back" into the class notebook; the chapter test at any time; new versions of a
// question once its line is answered, joining a round only after a miss; progress from before carried over once.
// A stand-in answers every call here: no real AI is ever called. Run: node --test packs/school/test/scholar/phaseF.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { madeStudyFor } from '../../lib/masteryRoute.ts';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phasef-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const maps = require('../../main/conceptMaps.cjs');
const L = require('../../main/lesson.cjs');
const Q = require('../../main/questions.cjs');
const CS = require('../../main/conceptStates.cjs');
const mastery = require('../../main/mastery.cjs');
const study = require('../../main/study.cjs');
const M = require('../../main/madeStudy.cjs');
const D = Q._test.deps;
const LD = L._test.deps;
const MD = M._test.deps;

// ---------- Fixture classes: each test makes its own, with its own concept names (answers are kept per profile) ----------
const builds = [];
let n = 0;
/** A made class: Chapter 1 with two parts (three concepts, then one), Chapter 2 with no parts. `big`: Chapter 1 has 8 concepts. */
function makeClass({ big = false } = {}) {
  const t = `k${++n}x`;
  const kw = (term, types, teach = `How ${term} works, for ${t}.`) => ({ term: `${term} ${t}`, teach, types });
  const part1 = big
    ? Array.from({ length: 8 }, (_, i) => kw(`Idea ${i + 1}`, ['explain', 'apply']))
    : [kw('Head tilt chin lift', ['explain', 'apply'], 'Tilt the head back and lift the chin to move the tongue off the airway.'), kw('Jaw thrust', ['identify', 'apply', 'next-step']), kw('Airway check', ['explain', 'apply'])];
  const outline = {
    title: `First aid ${t}`,
    description: 'Written by AI for study; local protocols always govern real practice.',
    chapters: [
      { label: 'Chapter 1', title: 'The airway', summary: 'Opening and clearing an airway.', hours: 2, objectives: ['Open an airway without moving the neck', 'Clear an airway safely'], subchapters: [{ title: 'Opening the airway', keywords: part1 }, { title: 'Clearing the airway', keywords: [kw('Recovery position', ['define'])] }] },
      { label: 'Chapter 2', title: 'Bleeding', summary: 'Stopping a bleed.', hours: 1, objectives: [], keywords: [kw('Direct pressure', ['apply', 'explain'])] },
    ],
  };
  const b = { id: `oc-${t}`, courseId: `own-${t}`, code: `MYAID${100 + n}`, status: 'done', mastery: 1, outline, request: { hours: 3, selfPaced: true, advanced: { mastery: {} } } };
  builds.push(b);
  const made = maps.fromOutline(outline, b.code);
  return { b, courseId: b.courseId, code: b.code, outline, maps: made, ch1: made[0], ch2: made[1], ids: made[0].concepts.map((c) => c.id) };
}
const tick = () => new Promise((r) => setTimeout(r, 4));
const stateOf = (cls, id, chapter = 'Chapter 1') => CS.forClass(cls.code).chapters[chapter].concepts.find((c) => c.id === id)?.state;
const answer = async (cls, k, right, sid = `s${Date.now()}`) => {
  await tick();
  study.saveAttempt(`stream-${cls.courseId}`, { score: right ? 1 : 0, total: 1, n: 1, items: [[k, right]], sid });
  await tick();
};
const savedFile = (cls, id) => JSON.parse(fs.readFileSync(Q.questionFile(cls.code, id), 'utf8'));

// ---------- A stand-in for the AI ----------
let seed = 0;
const blankFields = { choices: [], answer: 0, answers: [], pairs: [], text: '', accept: [], value: 0, tolerance: 0, unit: '', calc: '', working: [] };
const mcq = (line, tag = `zq${++seed}`) => ({ ...blankFields, line, type: 'mc', q: `Which ${tag}a ${tag}b ${tag}c ${tag}d result follows the ${tag}e change?`, choices: [`${tag} moves toward one`, `${tag} moves toward two`, `${tag} stays where three`, `${tag} stops at four`], answer: 2 });
let calls;
const textOf = (params) => params.messages[0].content.map((b) => b.text).join('\n\n');
function auto(params) {
  const all = textOf(params);
  const versions = [...all.matchAll(/^\[(V\d+)\] a new version on \[M\d+\]$/gm)];
  if (versions.length) return { questions: versions.map((m) => ({ ...mcq(m[1]), how: 'another case' })) };
  return { questions: [...all.matchAll(/^\[(M\d+)\] (.*)$/gm)].map((m) => mcq(m[1])) };
}
function fakeClient(kind, tags) {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            calls.push({ kind, tags, params, opts });
            const json = auto(params);
            return { on() {}, response: { headers: { get: (h) => (h === 'x-kea-model' ? 'claude-opus-5-5' : null) } }, finalMessage: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }], usage: { input_tokens: 10, output_tokens: 10 } }) };
          },
        },
      },
    },
  };
}
const nbDir = path.join(dir, 'Notebooks');
// (What Kea really uses, kept for the test of another PC: beforeEach puts stand-ins over them.)
const real = { classAi: MD.classAi, madeOutline: maps._test.deps.madeOutline, made: D.made, own: MD.own, masteryOwn: mastery._test.deps.own };
let online;
beforeEach(() => {
  calls = [];
  online = true;
  Object.assign(D, {
    settings: () => ({ get: (_k, d) => d }),
    online: () => online,
    route: () => 'kea',
    keaClient: async (kind, tags) => fakeClient(kind, tags),
    explainKea: (e) => ({ error: String(e?.message || e) }),
    testQuestions: () => [],
    made: (code) => builds.some((b) => b.code === code),
    tally: () => {},
    log: () => {},
  });
  Object.assign(LD, { settings: () => ({ get: (_k, d) => d }), testQuestions: () => [], log: () => {} });
  maps._test.deps.madeOutline = (code) => builds.find((b) => b.code === code)?.outline || null;
  Object.assign(MD, { own: () => ({ list: () => builds }), classAi: real.classAi, notebookDir: () => nbDir, rand: Math.random });
  mastery._test.deps.own = () => ({ list: () => builds, notesOf: () => '' });
  M._test.fetched.clear();
  M._test.forgetPools();
});

// ---------- 1. Questions from the outline ----------
test('a made class’s concept questions: asked as study:questions, from the outline’s concept, objectives and teaching note, with no class material', async () => {
  const cls = makeClass();
  const [c1, c2] = cls.ch1.concepts;
  assert.equal(Q.active(cls.code), true);
  const input = Q.inputsFor(cls.code, cls.ch1, c1);
  assert.equal(input.made, true);
  // (Its must-know lines are its first two question kinds: always exactly two, so the probe's two questions cover it.)
  assert.deepEqual(input.items.map((m) => [m.id, m.line]), [['M1', 'explain'], ['M2', 'apply']]);
  assert.deepEqual(Q.madeLines(c2), ['identify', 'apply'], 'three kinds in the outline, two lines');
  assert.deepEqual(Q.madeLines({ types: ['define', 'apply', 'explain', 'identify'] }), ['define', 'apply']);
  assert.deepEqual(Q.madeLines({ types: [] }), ['apply', 'explain']);
  assert.deepEqual(Q.madeLines({ types: ['define'] }), ['define', 'apply']);
  assert.deepEqual(Q.madeLines({ types: ['practice'] }), ['practice', 'apply']);
  assert.deepEqual(input.sources, []);
  assert.deepEqual(input.testStems, []);
  const r = await Q.ensure(cls.code, cls.ch1, c1);
  assert.equal(r.wrote, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tags.feature, 'study:questions');
  const text = textOf(calls[0].params);
  assert.match(text, /\(a class the student made\)/);
  assert.match(text, /Section: Opening the airway/);
  assert.match(text, /\[M1\] Head tilt chin lift k\d+x: explain how or why it works \(the class outline\)/);
  assert.match(text, /\[M2\] Head tilt chin lift k\d+x: apply it to a new case/);
  assert.match(text, /The chapter's objectives:\n- Open an airway without moving the neck\n- Clear an airway safely/);
  assert.match(text, /The class's own teaching note: Tilt the head back and lift the chin/);
  // No class material: no file is quoted.
  assert.ok(!/^--- /m.test(text));
  // One question per line, keyed by its place; a second ask reads the saved ones.
  assert.deepEqual(r.questions.map((q) => [q.line, q.id]), [['explain', Q.idFor(c1.id, 'explain')], ['apply', Q.idFor(c1.id, 'apply')]]);
  assert.equal((await Q.ensure(cls.code, cls.ch1, c1)).wrote, false);
  assert.equal(calls.length, 1);
  // The phone doesn't study made classes yet: their questions aren't sent to it.
  assert.deepEqual(Q.phoneFiles({}), {});
  assert.match(read('packs/school/main/questions.cjs'), /if \(!active\(code\) \|\| deps\.made\(code\)\) continue;/);
});

// ---------- 2. Progress from before ----------
test('old progress is carried over once: a mastered concept stays Mastered, a skill being learned is Learning, a passed test stays passed', () => {
  const cls = makeClass();
  const [a, b, c, d] = cls.ids;
  mastery.saveState(cls.courseId, {
    items: { '1.1.1:explain': { s: 'm', used: ['x'] }, '1.1.1:apply': { s: 'm', used: [] }, '1.1.2:identify': { s: 'm', used: [] }, '1.1.2:apply': { s: 'f', used: [] }, '1.2.1:define': { s: 'm', used: [] } },
    tests: { 'Chapter 1': { passed: '2026-12-01T10:00:00.000Z', best: 87, tries: [{ at: '2026-12-01T10:00:00.000Z', score: 13, total: 15 }] } },
    reviews: {},
  });
  assert.equal(M.migrate(cls.courseId), true);
  assert.equal(stateOf(cls, a), 'm');
  assert.equal(stateOf(cls, b), 'l', 'one skill mastered, one being learned, one never tried');
  assert.equal(stateOf(cls, c), 'n');
  // (A concept with one old skill, all of it mastered: both of its lines start Mastered.)
  assert.equal(stateOf(cls, d), 'm');
  const map = M.map(cls.courseId);
  assert.equal(map.chapters[0].test.passed, '2026-12-01T10:00:00.000Z');
  assert.equal(map.chapters[0].test.best, 87);
  assert.deepEqual(map.chapters[0].counts, { m: 2, l: 1, x: 0, n: 1 });
  // Again: nothing changes.
  const before = JSON.stringify(mastery.loadState(cls.courseId).made);
  assert.equal(M.migrate(cls.courseId), false);
  assert.equal(JSON.stringify(mastery.loadState(cls.courseId).made), before);
  // The old record is kept as it was.
  assert.equal(mastery.loadState(cls.courseId).items['1.1.1:explain'].s, 'm');
});

// ---------- 3. In order, never blocked hard ----------
test('in order: chapter, subchapter, concept as the outline has them; the next part opens when the lessons are done, or by Skip ahead', () => {
  const cls = makeClass();
  let map = M.map(cls.courseId);
  assert.deepEqual(map.chapters.map((c) => c.label), ['Chapter 1', 'Chapter 2']);
  assert.deepEqual(map.chapters[0].subchapters.map((s) => [s.id, s.title, s.open]), [['1.1', 'Opening the airway', true], ['1.2', 'Clearing the airway', false]]);
  assert.deepEqual(map.chapters[1].subchapters.map((s) => [s.id, s.implicit, s.open]), [['2.1', true, false]]);
  assert.deepEqual(map.next, { kind: 'learn', label: 'Chapter 1', sub: '1.1' });
  // The concepts of a part come in the outline's order.
  assert.deepEqual(M.learn(cls.courseId, 'Chapter 1', '1.1').concepts.map((c) => c.outlineId), ['1.1.1', '1.1.2', '1.1.3']);
  // A part that isn't open says so and offers Skip ahead, which is never refused.
  assert.equal(M.learn(cls.courseId, 'Chapter 1', '1.2').locked, true);
  assert.deepEqual(M.skipAhead(cls.courseId, '1.2'), { ok: true });
  assert.equal(M.learn(cls.courseId, 'Chapter 1', '1.2').locked, false);
  assert.equal(M.map(cls.courseId).chapters[0].subchapters[1].open, true);
  assert.deepEqual(M.skipAhead(cls.courseId, '2.1'), { ok: true });
  assert.equal(M.learn(cls.courseId, 'Chapter 2', null).locked, false);
  // Without skipping: the next part opens once every concept of the one before it is Mastered or its lesson is done.
  const other = makeClass();
  const { st, made } = M._test.load(other.courseId);
  const [a, b, c] = other.ids;
  made.seed = { [a]: { explain: 'm', apply: 'm' }, [b]: { identify: 'm', apply: 'm', 'next-step': 'm' } };
  mastery.saveState(other.courseId, { ...st, made });
  assert.equal(M.map(other.courseId).chapters[0].subchapters[1].open, false, 'one concept is still not started');
  made.seed[c] = { explain: 'm', apply: 'm' };
  mastery.saveState(other.courseId, { ...st, made });
  map = M.map(other.courseId);
  assert.equal(map.chapters[0].subchapters[0].done, true);
  assert.equal(map.chapters[0].subchapters[1].open, true);
  assert.deepEqual(map.next, { kind: 'learn', label: 'Chapter 1', sub: '1.2' });
  // Where a Study button lands (the calendar, the week list): the chapter asked for, else where the student is.
  assert.deepEqual(madeStudyFor(map, ['Chapter 2']), { kind: 'learn', label: 'Chapter 2', sub: null });
  assert.deepEqual(madeStudyFor(map, ['Ch 1']), { kind: 'learn', label: 'Chapter 1', sub: '1.2' });
  assert.deepEqual(madeStudyFor(map, []), { kind: 'learn', label: 'Chapter 1', sub: '1.2' });
  assert.deepEqual(madeStudyFor({ making: true, chapters: [] }, []), { kind: 'class' });
  assert.deepEqual(madeStudyFor({ chapters: [{ label: 'Chapter 1', done: true }], next: { kind: 'done' } }, ['Chapter 1']), { kind: 'class' });
  // Pacing is in minutes: the chapter's hours, and each part's share of them.
  assert.equal(map.chapters[0].minutes, 120);
  assert.deepEqual(map.chapters[0].subchapters.map((s) => s.minutes), [90, 30]);
  assert.equal(map.chapters[1].minutes, 60);
});

// ---------- 4. "What do you already know?" ----------
test('the probe: two questions a concept, no teaching; it is a quiz: 2 right → Mastered and the lesson skipped, 1 → Learning, 0 → the lesson first; it can be skipped', async () => {
  const cls = makeClass();
  const [a, b, c] = cls.ids;
  assert.equal(M.learn(cls.courseId, 'Chapter 1', '1.1').probe, 'todo');
  const p = await M.probe(cls.courseId, 'Chapter 1', '1.1');
  assert.deepEqual(p.concepts.map((x) => [x.id, x.questions.length]), [[a, 2], [b, 2], [c, 2]]);
  // Written on demand, one call a concept, as concept questions: nothing teaches here.
  assert.equal(calls.length, 3);
  assert.ok(calls.every((x) => x.tags.feature === 'study:questions'));
  // (The first two lines of each concept, as the question card asks them.)
  assert.deepEqual(p.concepts[1].questions.map((q) => q.line), ['identify', 'apply']);
  assert.ok(p.concepts[0].questions.every((q) => q.k === q.id && q.conceptId === a && q.chapter === 'Chapter 1' && q.explain === ''));
  const res = (concept, rights) => concept.questions.map((q, i) => ({ k: q.k, conceptId: concept.id, right: rights[i] }));
  await tick();
  const r = M.probeDone(cls.courseId, 'Chapter 1', '1.1', { results: [...res(p.concepts[0], [true, true]), ...res(p.concepts[1], [true, false]), ...res(p.concepts[2], [false, false])], sid: 'probe1' });
  assert.deepEqual(r.outcomes.map((o) => [o.id, o.right, o.state, o.lesson]), [[a, 2, 'm', 'skip'], [b, 1, 'l', 'offer'], [c, 0, 'l', 'first']]);
  const learn = M.learn(cls.courseId, 'Chapter 1', '1.1');
  assert.equal(learn.probe, 'done');
  assert.deepEqual(learn.concepts.map((x) => [x.state, x.probe, x.lesson]), [['m', 2, false], ['l', 1, false], ['l', 0, false]]);
  // The answers are saved like any others, as a quiz's (whatever session id the screen sent).
  const saved = study.attempts()[`stream-${cls.courseId}`];
  assert.equal(saved.length, 1);
  assert.match(saved[0].sid, /^quiz-probe-/);
  assert.ok(CS.isQuiz(saved[0].sid));
  assert.equal(saved[0].items.length, 6);
  // Mastered by proof holds for the lines the probe didn't ask (a concept with three kinds).
  const big = makeClass();
  const pb = await M.probe(big.courseId, 'Chapter 1', '1.1');
  await tick();
  M.probeDone(big.courseId, 'Chapter 1', '1.1', { results: res(pb.concepts[1], [true, true]) });
  assert.equal(stateOf(big, big.ids[1]), 'm');
  // One right answer of two is Learning, and stays so when the concept is missed in practice.
  const missedQ = p.concepts[1].questions[0];
  await answer(cls, missedQ.k, false);
  assert.equal(stateOf(cls, b), 'l');
  // A concept already started isn't probed again.
  assert.deepEqual((await M.probe(cls.courseId, 'Chapter 1', '1.1')).concepts, []);
  // "Start learning": the probe is skipped, nothing is answered and nothing is written for it.
  const before = calls.length;
  assert.deepEqual(M.probeDone(cls.courseId, 'Chapter 1', '1.2', { skipped: true }), { outcomes: [] });
  assert.equal(M.learn(cls.courseId, 'Chapter 1', '1.2').probe, 'skipped');
  assert.equal(stateOf(cls, cls.ids[3]), 'n');
  assert.equal(calls.length, before);
  assert.equal(study.attempts()[`stream-${cls.courseId}`].length, 2);
  // Offline: nothing to ask, and the reason is given.
  const off = makeClass();
  online = false;
  const po = await M.probe(off.courseId, 'Chapter 1', '1.1');
  assert.deepEqual(po.concepts, []);
  assert.equal(po.offline, true);
  assert.equal(po.error, Q.OFFLINE);
});

// ---------- 6. Explain it back ----------
test('explain it back: once a part, saved in the class notebook under that part; optional, never marked', () => {
  const cls = makeClass();
  assert.equal(M.learn(cls.courseId, 'Chapter 1', '1.1').explained, false);
  const r = M.explain(cls.courseId, 'Chapter 1', '1.1', { text: 'Lifting the chin moves the tongue\r\noff the back of the throat.' });
  assert.deepEqual(r, { ok: true, notebook: cls.code });
  const file = path.join(nbDir, `${cls.code}.md`);
  let text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^## Chapter 1: Opening the airway\n\n\*\*In my own words\*\* \(\d{4}-\d\d-\d\d\)\n\nLifting the chin moves the tongue\noff the back of the throat\.\n$/);
  assert.equal(M.learn(cls.courseId, 'Chapter 1', '1.1').explained, true);
  // Another part gets its own heading; more on the first part goes under the first part's heading.
  M.explain(cls.courseId, 'Chapter 1', '1.2', { text: 'On their side so the airway drains.' });
  M.explain(cls.courseId, 'Chapter 1', '1.1', { text: 'A second thought.' });
  text = fs.readFileSync(file, 'utf8');
  const at = (s) => text.indexOf(s);
  assert.ok(at('## Chapter 1: Opening the airway') < at('A second thought.') && at('A second thought.') < at('## Chapter 1: Clearing the airway') && at('## Chapter 1: Clearing the airway') < at('On their side'));
  assert.equal((text.match(/^## /gm) || []).length, 2);
  // What the student already wrote in the notebook stays.
  assert.equal(M._test.putUnder('My own notes.\n', 'Chapter 2: Bleeding', 'Press hard.'), 'My own notes.\n\n## Chapter 2: Bleeding\n\nPress hard.\n');
  // Skipped: nothing is written, and it isn't asked again.
  const size = fs.statSync(file).size;
  assert.deepEqual(M.explain(cls.courseId, 'Chapter 2', '2.1', { skipped: true }), { ok: true });
  assert.equal(fs.statSync(file).size, size);
  assert.equal(M.learn(cls.courseId, 'Chapter 2', '2.1').explained, true);
  // No AI marks it in this phase.
  assert.equal(calls.length, 0);
  const ui = read('packs/school/ui/MadeClass.tsx');
  assert.match(ui, /In your own words, what’s the main idea of \{name\}\?/);
  assert.match(ui, /Save to my notebook/);
});

// ---------- 7. The chapter test, any time ----------
test('the chapter test at any time: 15 questions from the chapter’s concepts, 80% passes; a failed test sends back only the missed concepts', async () => {
  const cls = makeClass({ big: true });
  // Before anything is studied, the test is there.
  const info = M.map(cls.courseId).chapters[0];
  assert.deepEqual([info.test.size, info.test.passMark, info.test.passed, info.test.tries], [15, 80, null, 0]);
  assert.equal(info.counts.n, 9);
  const t = await M.test(cls.courseId, 'Chapter 1');
  assert.equal(t.questions.length, 15);
  assert.equal(t.size, 15);
  assert.equal(t.passMark, 80);
  // From every concept of the chapter (nine concepts: at least one question each), no spares.
  assert.equal(new Set(t.questions.map((q) => q.conceptId)).size, 9);
  assert.ok(t.questions.every((q) => !q.spare));
  assert.equal(new Set(t.questions.map((q) => q.k)).size, 15);
  const results = (missed) => t.questions.map((q) => ({ k: q.k, conceptId: q.conceptId, right: !missed.includes(q.conceptId) }));
  // Failed: the two concepts missed go back (red, "missed on a test"); the others keep what the test showed.
  const perConcept = (id) => t.questions.filter((q) => q.conceptId === id).length;
  const bad = cls.ids.filter((id) => perConcept(id) === 2).slice(0, 2);
  const lost = 4;
  await tick();
  const fail = M.testDone(cls.courseId, 'Chapter 1', { results: results(bad), sid: 'test1' });
  assert.equal(fail.total, 15);
  assert.equal(fail.score, 15 - lost);
  assert.equal(fail.pct, 73);
  assert.equal(fail.passed, false);
  assert.deepEqual(fail.missed.map((m) => m.id).sort(), [...bad].sort());
  for (const id of bad) assert.equal(stateOf(cls, id), 'x');
  const kept = cls.ids.filter((id) => !bad.includes(id));
  for (const id of kept) assert.notEqual(stateOf(cls, id), 'x');
  let ch = M.map(cls.courseId).chapters[0];
  assert.equal(ch.counts.x, 2);
  assert.equal(ch.test.passed, null);
  assert.equal(ch.test.last.pct, fail.pct);
  assert.equal(ch.test.last.missed.length, 2);
  // A missed concept leaves red when one of its questions is answered right again.
  const again = t.questions.find((q) => q.conceptId === bad[0]);
  await answer(cls, again.k, true);
  assert.notEqual(stateOf(cls, bad[0]), 'x');
  assert.equal(stateOf(cls, bad[1]), 'x');
  // Passed at 80% or more: nothing is sent back.
  await tick();
  const pass = M.testDone(cls.courseId, 'Chapter 1', { results: results([]).map((r, i) => ({ ...r, right: i < 12 })) });
  assert.equal(pass.pct, 80);
  assert.equal(pass.passed, true);
  ch = M.map(cls.courseId).chapters[0];
  assert.ok(ch.test.passed);
  assert.equal(ch.test.tries, 2);
  assert.equal(ch.test.best, 80);
  // The pick spreads over the concepts before any concept gets a second question.
  const picked = M._test.pickTest([['a1', 'a2', 'a3'], ['b1'], ['c1', 'c2']], 4, () => 0.5);
  assert.equal(picked.length, 4);
  assert.deepEqual([...new Set(picked.map((x) => x[0]))].sort(), ['a', 'b', 'c']);
  assert.equal(M._test.pickTest([['a1'], ['b1']], 15, () => 0.5).length, 2, 'a short chapter asks what it has');
  const ui = read('packs/school/ui/MadeClass.tsx');
  assert.match(ui, /'Take the chapter test again' : 'Chapter test'/);
  assert.match(ui, /If you don’t pass, only the ideas you miss go back to practice/);
  assert.match(ui, /Every question/);
});

// ---------- 8. Spares only after a miss ----------
test('a line answered on gets new versions; after a miss the next version joins the round, and the next round asks one question a line', async () => {
  const cls = makeClass();
  const [a] = cls.ids;
  // (New versions are written on an AI of the person's own, never Kea's included AI: here their API key.)
  const tallied = [];
  Object.assign(D, { route: () => 'key', ownKey: async () => 'sk-test', keyClient: () => fakeClient('questions', {}).client, tally: (feature) => tallied.push(feature) });
  M.probeDone(cls.courseId, 'Chapter 1', '1.1', { skipped: true });
  const round = await M.practice(cls.courseId, 'Chapter 1', '1.1');
  // The round: each line's question of the part's concepts, in the outline's order; one call a concept, no variants.
  assert.equal(calls.length, 3);
  assert.ok(tallied.every((f) => f === 'study:questions'));
  assert.deepEqual(round.questions.map((q) => q.conceptId), [a, a, cls.ids[1], cls.ids[1], cls.ids[2], cls.ids[2]]);
  assert.ok(savedFile(cls, a).questions.every((q) => !q.spare));
  // A miss: the line's next version, written then (one call: one for practice, one for the chapter test).
  await answer(cls, round.questions[1].k, false, 'sess');
  const s = await Q.spare({ code: cls.code, chapter: 'Chapter 1', conceptId: a, id: round.questions[1].k, wait: true });
  assert.equal(calls.length, 4);
  assert.equal(tallied.at(-1), 'study:question-spare');
  assert.equal(s.question.line, 'apply');
  assert.notEqual(s.question.k, round.questions[1].k);
  assert.deepEqual(savedFile(cls, a).questions.filter((q) => q.spare).map((q) => [q.line, q.v, q.use]), [['apply', 1, 'practice'], ['apply', 2, 'test']]);
  // What the card is given carries nothing Kea keeps for itself.
  assert.ok(!('how' in s.question) && !('by' in s.question));
  // The version answered right in the session of the miss is help: the line stays Learning.
  await answer(cls, s.question.k, true, 'sess');
  assert.equal(CS.forClass(cls.code).chapters['Chapter 1'].concepts[0].state, 'l');
  // The next round asks one question a line: for the missed line, the one answered longest ago (its first), never
  // the version kept for the test.
  const next = await M.practice(cls.courseId, 'Chapter 1', '1.1');
  const mine = next.questions.filter((q) => q.conceptId === a);
  assert.deepEqual(mine.map((q) => q.line), ['explain', 'apply']);
  assert.ok(next.questions.every((q) => q.use !== 'test'));
  // The chapter test asks the version kept for tests, which practice never showed; once a test has asked it, the
  // next test asks another of the line's questions.
  const forTest = () => Q.pickLines(savedFile(cls, a).questions, { use: 'test' }).find((q) => q.line === 'apply');
  const kept = forTest();
  assert.deepEqual([kept.use, kept.v], ['test', 2]);
  const t = await M.test(cls.courseId, 'Chapter 1');
  for (const q of t.questions.filter((x) => x.conceptId === a && x.line === 'apply')) assert.equal(q.k, kept.id);
  await answer(cls, kept.id, true, 'quiz-test-1');
  assert.notEqual(forTest().id, kept.id);
  assert.match(read('packs/school/main/madeStudy.cjs'), /Q\.pickLines\(byConcept\.get\(c\.id\) \|\| \[\], \{ use: 'test' \}\)/);
  // The screen keeps the next version ready after every answer, and adds it to the round only after a miss.
  const ui = read('packs/school/ui/MadeClass.tsx');
  assert.match(ui, /if \(q\.conceptId && q\.chapter && api\.scholar\.questionSpare\) \{/);
  assert.match(ui, /const join = \(r\?: \{ question\?: StudyQuestion \}\) => !ok && r\?\.question && setQueue/);
});

// ---------- 9. One engine, one card ----------
test('made classes are on the shared engine: the one question card, the ideas bar, the tutor; the old mastery screens are no longer opened', () => {
  const ui = read('packs/school/ui/MadeClass.tsx');
  assert.match(ui, /import \{ Answer, QuestionCard, Shown, grade, showQuestion \} from '\.\/Study';/);
  assert.match(ui, /import \{ ConceptBar, StateChip, StateSwatch \} from '\.\/ConceptBar';/);
  assert.match(ui, /<Tutor target=\{\{ code, chapter, conceptId: concept\.id, name: concept\.name \}\}/);
  assert.ok(!/from '\.\/Mastery'/.test(ui));
  assert.match(ui, /Skip ahead/);
  assert.match(ui, /Start learning/);
  assert.match(ui, /What do you already know\?/);
  assert.match(ui, /minutesText\(ch\.minutes\)/);
  assert.match(read('packs/school/ui/ScholarScreen.tsx'), /\{madeByYou && <MadeMap c=\{c\} \/>\}/);
  const player = read('packs/school/ui/Study.tsx');
  assert.match(player, /<MadeView id=\{id\} onClose=\{onClose\} \/>/);
  assert.ok(!/from '\.\/Mastery'/.test(player));
  assert.ok(!/from '\.\/Mastery'/.test(read('packs/school/ui/openStudyFor.ts')));
  assert.match(read('packs/school/main/ownClass.cjs'), /require\('\.\/madeStudy\.cjs'\)\.register\(ipcMain, handleApp\);/);
  assert.match(read('electron/preload.cjs'), /madeProbeDone/);
  // The bar's states come from conceptStates.cjs for a made class too, with its overlay.
  assert.match(read('packs/school/main/conceptStates.cjs'), /state = made\.adjust\(c\.id, state, times\.get\(ck\) \|\| \{ miss: '', right: '' \}\);/);
  const adjust = M._test.adjust;
  assert.equal(adjust(undefined, 'l'), 'l');
  // (A mark an older Kea saved for "Almost" is read as nothing: there is no Almost.)
  assert.equal(adjust({ almost: '2026-12-15T10:00:00.000Z' }, 'l', { miss: '', right: '' }), 'l');
  assert.equal(adjust({ learning: '2026-12-15T10:00:00.000Z' }, 'm', { miss: '', right: '2026-12-15T09:00:00.000Z' }), 'l');
  assert.equal(adjust({ learning: '2026-12-15T10:00:00.000Z' }, 'm', { miss: '', right: '2026-12-15T11:00:00.000Z' }), 'm');
  assert.equal(adjust({ test: '2026-12-15T10:00:00.000Z' }, 'm', { miss: '', right: '2026-12-15T09:00:00.000Z' }), 'x');
  assert.equal(adjust({ test: '2026-12-15T10:00:00.000Z' }, 'l', { miss: '', right: '2026-12-15T11:00:00.000Z' }), 'l');
  // A class that isn't made by the student has no overlay and no path.
  assert.equal(M.overlay('CHE1011'), null);
  assert.equal(M.map('no-such-class'), null);
});

// ---------- 10. On every PC ----------
test('a class made on one PC studies on another: only the synced files are there, and the path, the questions and the progress all work', async () => {
  const cls = makeClass();
  const [a, b, c] = cls.ids;
  // PC A (made the class): its outline goes into the class's pool file, once; a second look writes nothing.
  assert.equal(M.publish(cls.b), true);
  assert.equal(M.publish(cls.b), false, 'only when the outline changes');
  const poolFile = mastery._test.poolFile(cls.courseId);
  const pool = JSON.parse(fs.readFileSync(poolFile, 'utf8'));
  assert.equal(pool.code, cls.code);
  assert.deepEqual(pool.outline.chapters[0].objectives, ['Open an airway without moving the neck', 'Clear an airway safely']);
  assert.equal(pool.outline.chapters[0].hours, 2);
  // (The pool file is in study/sets, a folder Kea already syncs between the person's computers; so are the answers.)
  assert.match(poolFile.replace(/\\/g, '/'), /\/study\/sets\/mastery-/);
  assert.match(read('packs/school/main/devices.cjs'), /path\.join\('study', 'sets'\)/);
  // On A: the probe (two right on the first concept), and one miss on the second.
  M.probeDone(cls.courseId, 'Chapter 1', '1.1', { skipped: true });
  const round = await M.practice(cls.courseId, 'Chapter 1', '1.1');
  for (const q of round.questions.filter((x) => x.conceptId === a)) await answer(cls, q.k, true, `sa-${q.k}`);
  await answer(cls, round.questions.find((x) => x.conceptId === b).k, false);
  const onA = M.map(cls.courseId).chapters[0].counts;

  // PC B: the build isn't there, nor the class's library (questions, lessons). Only the synced files: the pool file,
  // mastery.json and attempts.json (the study folder is the same one in this test, as after a sync).
  const mine = builds.splice(builds.indexOf(cls.b), 1);
  fs.rmSync(path.dirname(path.dirname(Q.questionFile(cls.code, a))), { recursive: true, force: true });
  maps._test.deps.madeOutline = real.madeOutline;
  D.made = real.made;
  MD.own = () => ({ list: () => [] });
  mastery._test.deps.own = () => ({ list: () => [], notesOf: () => '' });
  try {
    assert.ok(M.outlineFor(cls.code), 'the outline is read from the synced pool file');
    assert.equal(Q.active(cls.code), true);
    // The path shows, with the minutes, the order and the progress made on A.
    const m = M.map(cls.courseId);
    assert.equal(m.title, cls.outline.title);
    assert.equal(m.buildId, null);
    assert.deepEqual(m.chapters.map((x) => [x.label, x.minutes, x.subchapters.length]), [['Chapter 1', 120, 2], ['Chapter 2', 60, 1]]);
    assert.deepEqual(m.chapters[0].counts, onA);
    assert.equal(stateOf(cls, a), 'm', 'answered right twice on A, cold');
    assert.equal(stateOf(cls, b), 'l');
    assert.equal(stateOf(cls, c), 'n');
    // It can be studied: the questions aren't here, so they are written here, to the same places (ids) as on A.
    const before = calls.length;
    const again = await M.practice(cls.courseId, 'Chapter 1', '1.1');
    assert.ok(calls.length > before, 'written on this PC');
    assert.deepEqual(again.questions.filter((q) => q.conceptId === b).map((q) => q.k), round.questions.filter((q) => q.conceptId === b).map((q) => q.k));
    assert.match(textOf(calls.at(-1).params), /The chapter's objectives:\n- Open an airway without moving the neck/);
    // An answer here counts.
    for (const q of again.questions.filter((x) => x.conceptId === c)) await answer(cls, q.k, true, `sb-${q.k}`);
    assert.equal(stateOf(cls, c), 'm');
    // The chapter test opens too.
    const t = await M.test(cls.courseId, 'Chapter 1');
    assert.ok(t.questions.length >= 4);
    // (A pool from before 0.174 has no outline: the class is put together from its curriculum, so it still opens.)
    fs.writeFileSync(poolFile, JSON.stringify({ ...pool, outline: undefined }));
    M._test.forgetPools();
    const old = M.map(cls.courseId);
    const shape = (x) => x.chapters.map((c) => [c.label, c.title, c.subchapters.map((s) => [s.id, s.title, s.concepts])]);
    assert.deepEqual(shape(old), shape(m));
    assert.equal(stateOf(cls, a), 'm');
  } finally {
    builds.push(...mine);
  }
});

// ---------- 11. Calendar review targets ----------
test('a calendar target for a cumulative review opens one test over the chapters it covers; a chapter target opens where the student is', async () => {
  const cls = makeClass();
  const m = M.map(cls.courseId);
  assert.deepEqual(madeStudyFor(m, ['Chapter 1', 'Chapter 2']), { kind: 'test', label: 'Chapter 1|Chapter 2' });
  assert.equal(madeStudyFor(m, ['Chapter 1']).kind, 'learn');
  // Since 0.180 the target opens the same Study page as a school class's test (its chapters ticked, Practice test).
  assert.match(read('packs/school/ui/openStudyFor.ts'), /openStudyHub\(scope\)/);
  // The test: questions from both chapters' concepts, at the review's size and pass mark.
  const t = await M.test(cls.courseId, 'Chapter 1|Chapter 2');
  assert.equal(t.review, true);
  assert.equal(t.title, 'Review of chapters 1, 2');
  assert.equal(t.passMark, 80);
  const ch2 = cls.ch2.concepts[0].id;
  assert.ok(t.questions.some((q) => q.conceptId === ch2) && t.questions.some((q) => q.conceptId === cls.ids[0]));
  assert.equal(t.questions.length, 10, 'every concept of both chapters, two questions each');
  // Marked like a chapter test: a failed one sends back only the missed concepts, in whichever chapter they are.
  const res = M.testDone(cls.courseId, 'Chapter 1|Chapter 2', { results: t.questions.map((q) => ({ k: q.k, conceptId: q.conceptId, right: q.conceptId !== ch2 && q.conceptId !== cls.ids[0] })) });
  assert.equal(res.passed, false);
  assert.deepEqual(res.missed.map((x) => [x.id, x.chapter]).sort(), [[cls.ids[0], 'Chapter 1'], [ch2, 'Chapter 2']].sort());
  assert.equal(stateOf(cls, ch2, 'Chapter 2'), 'x');
  // (A chapter's own test record is untouched by a review.)
  assert.equal(M.map(cls.courseId).chapters[0].test.tries, 0);
});

// ---------- 12. Questions ahead of time ----------
test('questions are written ahead: the first two parts when a class is made, a chapter when it is opened, two concepts at a time, once', async () => {
  const cls = makeClass({ big: true });
  // Just made: the first two parts' concepts (Kea 0.176: the next part is always ready too).
  let most = 0;
  let open = 0;
  const realClient = D.keaClient;
  D.keaClient = async (kind, tags) => {
    open++;
    most = Math.max(most, open);
    await tick();
    open--;
    return realClient(kind, tags);
  };
  assert.equal(await M.prefetch(cls.courseId, { first: true }), 9);
  assert.equal(calls.length, 9);
  assert.ok(most <= 2, `two at a time, not ${most}`);
  assert.ok(calls.every((x) => x.tags.feature === 'study:questions'));
  assert.ok(!fs.existsSync(Q.questionFile(cls.code, cls.ch2.concepts[0].id)), 'nothing for a later chapter');
  // Opening Chapter 2 writes its questions; opening it again doesn't ask twice; what is saved is never written again.
  assert.equal(await M.prefetch(cls.courseId, { label: 'Chapter 2' }), 1);
  assert.equal(calls.length, 10);
  assert.equal(await M.prefetch(cls.courseId, { label: 'Chapter 2' }), 0);
  M._test.fetched.clear();
  // (Chapter 1 opened: all nine of its concepts are saved already.)
  assert.equal(await M.prefetch(cls.courseId, { label: 'Chapter 1' }), 9);
  assert.equal(calls.length, 10, 'saved questions are read, not written again');
  // The probe then has nothing to wait for.
  const p = await M.probe(cls.courseId, 'Chapter 1', '1.1');
  assert.equal(calls.length, 10);
  assert.equal(p.concepts.length, 8);
  assert.ok(p.concepts.every((c) => c.questions.length === 2), 'two questions a concept: every line of it');
  // Wired: the build fetches the first part and writes no questions of its own; opening a chapter fetches it.
  const own = read('packs/school/main/ownClass.cjs');
  assert.match(own, /deps\.prefetch\(b\.courseId\);/);
  assert.match(own, /require\('\.\/madeStudy\.cjs'\)\.prefetch\(courseId, \{ first: true \}\)/);
  assert.doesNotMatch(own, /Chapter 1’s questions are ready|itemJobs = \[\.\.\.new Set\(\['Chapter 1'/);
  assert.match(read('packs/school/main/madeStudy.cjs'), /if \(r\) prefetch\(s\(courseId\), \{ label: r\.label, sub: r\.sub\.id \}\)/);
});

// ---------- 13. Whose AI writes them ----------
test('a made class with no AI of its own: its questions take the same route as a real class’s (Kea’s AI through the Kea account, or the person’s own plan or key)', async () => {
  const cls = makeClass();
  const [c1] = cls.ch1.concepts;
  // Kea's AI (the default): through the Kea account server, as a "questions" request it can route by account.
  await Q.ensure(cls.code, cls.ch1, c1);
  assert.deepEqual([calls[0].kind, calls[0].tags.feature], ['questions', 'study:questions']);
  // The one route function for every class: nothing in the made-class path picks a route of its own.
  const src = read('packs/school/main/madeStudy.cjs');
  assert.doesNotMatch(src, /planTurn|claudeRoute|ownKey|[^a-zA-Z]route\(/);
  const q = read('packs/school/main/questions.cjs');
  assert.equal((q.match(/const route = deps\.route\(\);/g) || []).length >= 1, true);
  // (The one exception, tested below: a class made on the person's own connection is written there.)
  assert.match(q, /const own = code \? deps\.classAi\(code\) : null;/);
});

// ---------- 14. A class made on the person's own AI ----------
test('a class made on one of the person’s own connections has its questions written there, counted as study:questions; any other class takes the usual route', async () => {
  const realOwn = require('../../main/ownClass.cjs');
  // (ownClass.cjs's rule: the questions AI chosen for the class, else the course's own connection; Claude → none.)
  assert.equal(realOwn.questionsAi({ request: { advanced: { model: 'own:openai:gpt-6.2-sol' } } }), 'own:openai:gpt-6.2-sol');
  assert.equal(realOwn.questionsAi({ request: { advanced: { model: 'own:openai:gpt-6.2-sol', itemsModel: 'own:gemini:gemini-3.8-flash' } } }), 'own:gemini:gemini-3.8-flash');
  assert.equal(realOwn.questionsAi({ request: { advanced: {} } }), '');
  assert.equal(realOwn.questionsAi({ request: { advanced: { model: 'own:openai:gpt-6.2-sol', itemsModel: 'claude-sonnet-5-5' } } }), '');

  const mine = makeClass();
  mine.b.request.advanced.model = 'own:openai:gpt-6.2-sol';
  const plain = makeClass();
  const ownCalls = [];
  const tallied = [];
  let problem = '';
  MD.own = () => ({ list: () => builds, questionsAi: (b) => realOwn.questionsAi(b), ownUsageName: (m) => realOwn.ownUsageName(m) });
  MD.classAi = () => ({
    client: (brain) =>
      problem
        ? { error: problem }
        : {
            client: {
              messages: {
                stream(params) {
                  ownCalls.push({ brain, params });
                  return { finalMessage: async () => ({ content: [{ type: 'text', text: JSON.stringify(auto(params)) }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 40 } }) };
                },
              },
            },
          },
  });
  D.tally = (feature, usage, meta) => tallied.push({ feature, usage, meta });
  const [c1, c2] = mine.ch1.concepts;
  // Its questions: on its own AI, never through the Kea account; the reply's shape asked for in words.
  const r = await Q.ensure(mine.code, mine.ch1, c1);
  assert.equal(r.wrote, true);
  assert.equal(calls.length, 0, 'nothing through the usual route');
  assert.equal(ownCalls.length, 1);
  assert.equal(ownCalls[0].brain, 'own:openai:gpt-6.2-sol');
  assert.match(ownCalls[0].params.messages[0].content.at(-1).text, /Reply with only the one JSON object/);
  assert.match(textOf(ownCalls[0].params), /\(a class the student made\)/);
  // Counted under the same feature name, with the provider and model (never the connection's name).
  assert.deepEqual([tallied[0].feature, tallied[0].meta.route], ['study:questions', 'own']);
  assert.deepEqual(Object.keys(tallied[0].usage.byModel), ['own:openai:gpt-6.2-sol']);
  // A new version of a question answered: there too, under the variants' name.
  const s = await Q.spare({ code: mine.code, chapter: 'Chapter 1', conceptId: c1.id, id: r.questions[0].id, wait: true });
  assert.ok(s.question?.spare);
  assert.equal(ownCalls.length, 2);
  assert.equal(tallied.at(-1).feature, 'study:question-spare');
  assert.equal(calls.length, 0);
  // The connection is gone on this PC: a plain sentence, and no quiet switch to another AI.
  problem = 'gpt-6.2-sol on OpenAI isn’t connected on this PC.';
  const gone = await Q.ensure(mine.code, mine.ch1, c2);
  assert.match(gone.error, /isn’t connected on this PC/);
  assert.equal(calls.length, 0);
  problem = '';
  // A class with no AI of its own (Claude): the usual route.
  await Q.ensure(plain.code, plain.ch1, plain.ch1.concepts[0]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tags.feature, 'study:questions');
  assert.equal(ownCalls.length, 2);
  // On a PC that didn't make the class (no build here): the usual route.
  builds.splice(builds.indexOf(mine.b), 1);
  await Q.ensure(mine.code, mine.ch1, c2);
  assert.equal(calls.length, 2);
  assert.equal(ownCalls.length, 2);
  builds.push(mine.b);
});

test('the test’s start page says the real number of questions when the chapters have fewer than the usual size', () => {
  const cls = makeClass();
  const m = M.map(cls.courseId);
  // (Chapter 1 has four ideas, two questions each; Chapter 2 has one.)
  assert.deepEqual(m.chapters.map((c) => c.test.size), [8, 2]);
  assert.equal(M.map(makeClass({ big: true }).courseId).chapters[0].test.size, 15);
  assert.match(read('packs/school/ui/MadeClass.tsx'), /Math\.min\(reviewMost, covered\.reduce\(\(n, c\) => n \+ ideas\(c\) \* 2, 0\)\)/);
});

test('a made class asks multiple choice with near-miss choices, typed answers only for a hand calculation (owner, 2026-12-15)', () => {
  const L = require('../../main/lesson.cjs');
  const t = L._test.testsFor('EMS101', 'Chapter 1', { made: true });
  assert.equal(t.quote, 'lettered');
  assert.match(t.line, /Multiple choice for every question/);
  assert.match(t.line, /Never a typed or fill-in-the-blank answer/);
});

// ---------- The ladder in a made class (Kea 0.179) ----------
test('0.179: lessons done open the next part; practice never makes Mastered; the chapter test does, and a miss there is Learning', async () => {
  const cls = makeClass();
  const [a, b, c] = cls.ids;
  const p = await M.probe(cls.courseId, 'Chapter 1', '1.1');
  await tick();
  M.probeDone(cls.courseId, 'Chapter 1', '1.1', { skipped: true });
  const qs = (i) => p.concepts[i].questions;
  // Practice, right every time, on three days: Learning, never Mastered.
  for (const day of ['p-1', 'p-2', 'p-3']) for (const q of qs(0)) await answer(cls, q.k, true, day);
  assert.equal(stateOf(cls, a), 'l');
  // The part is finished by its lessons, not by a state: every lesson done opens the next part.
  assert.equal(M.map(cls.courseId).chapters[0].subchapters[1].open, false);
  for (const id of [a, b, c]) M.lessonDone(cls.courseId, id);
  const map = M.map(cls.courseId);
  assert.equal(map.chapters[0].subchapters[0].done, true);
  assert.equal(map.chapters[0].subchapters[1].open, true);
  // Right in a quiz (the chapter test saves its answers as "quiz-…"): Mastered. A practice miss afterwards keeps it;
  // a quiz miss is Learning again.
  for (const q of qs(0)) await answer(cls, q.k, true, 'quiz-test-1');
  assert.equal(stateOf(cls, a), 'm');
  await answer(cls, qs(0)[0].k, false, 'p-4');
  assert.equal(stateOf(cls, a), 'm');
  await answer(cls, qs(0)[0].k, false, 'quiz-test-2');
  assert.equal(stateOf(cls, a), 'l');
  // The screens save their answers that way; the lesson tells a made class nothing about misses.
  const ui = read('packs/school/ui/MadeClass.tsx');
  assert.match(ui, /useRef\(`p-\$\{Date\.now\(\)\.toString\(36\)\}`\)/);
  assert.match(ui, /made\.testDone\([^\n]*sid: `quiz-\$\{/);
  assert.ok(!/Almost/.test(ui), 'no Almost anywhere in a made class');
  assert.ok(!ui.includes('onMissedTwice') && !ui.includes('lessonMissed'));
  assert.equal(M.lessonMissed, undefined);
  assert.ok(!read('electron/preload.cjs').includes('lessonMissed'));
  assert.match(read('packs/school/main/madeStudy.cjs'), /sid: quizSid\(sid, 'test'\)/);
});
