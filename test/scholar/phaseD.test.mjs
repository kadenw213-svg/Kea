// Phase D (Kea 0.172): "Teach me this". What is left of it since Kea 0.179, when the whole-lesson writer was removed
// (a lesson is taught live, a message at a time: teachChat.test.mjs): the checks a lesson saved by
// an older Kea was held to (lessonChecks.cjs, which the live checks build on), which concept a lesson is about, and
// where the tutor is wired in. No real AI is ever called. Run: node --test test/scholar/phaseD.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phased-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const lib = require('../../electron/scholar/library.cjs');
const maps = require('../../electron/scholar/conceptMaps.cjs');
const L = require('../../electron/scholar/lesson.cjs');
const C = require('../../electron/scholar/lessonChecks.cjs');
const P = require('../../electron/scholar/lessonPrompt.cjs');
const D = L._test.deps;

// ---------- A fixture class: CHE1011, Chapter 7 ----------
const CODE = 'CHE1011';
const CHAPTER = 'Chapter 7';
const CONCEPT = 'chapter-7--le-chatelier-s-principle';
const SLIDES = 'Equilibrium slides. LeChatelier: a system at equilibrium that is disturbed shifts to undo part of the disturbance. Adding a reactant shifts the reaction toward products. Raising the temperature of an exothermic reaction shifts it toward reactants.';
const MAP = {
  version: 1,
  source: 'ai',
  code: CODE,
  chapter: CHAPTER,
  label: 'Chapter 7: Equilibrium',
  concepts: [
    { id: CONCEPT, name: 'Le Chatelier’s principle', gist: 'A disturbed equilibrium shifts in the direction that partly undoes the disturbance.', mustKnow: true, sources: [{ file: 'Chapter 7 slides', quote: 'shifts to undo part of the disturbance' }], prereqs: ['chapter-7--dynamic-equilibrium'], examples: ['the Haber process'] },
    { id: 'chapter-7--dynamic-equilibrium', name: 'Dynamic equilibrium', gist: 'Forward and reverse rates are equal.', mustKnow: true, sources: [], prereqs: [] },
    { id: 'chapter-7--equilibrium-constant', name: 'The equilibrium constant', gist: 'Keq is products over reactants at equilibrium.', mustKnow: true, sources: [], prereqs: [] },
  ],
  mustKnow: [CONCEPT],
  lines: [
    { id: 'm1', text: 'Predict the direction a reaction shifts when a reactant concentration changes', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm2', text: 'Predict the shift when temperature changes for exothermic reactions', from: 'study guide', source: 'Exam 2 guide' },
  ],
  covers: { [CONCEPT]: ['m1', 'm2'] },
};
/** A student's workspace holding the class's library and map (the same class, wherever the folder is). */
function profile(name, { map = MAP, host = 'learn.school.edu' } = {}) {
  const ws = path.join(dir, name);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', CODE), { recursive: true });
  fs.writeFileSync(path.join(ws, 'data', 'downloads', CODE, 'slides.txt'), SLIDES);
  lib.writeJson(lib.indexFile(CODE, ws), { version: lib.VERSION, updated: null, files: [{ key: 'content:1', title: 'Chapter 7 slides', kind: 'slides', chapter: CHAPTER, url: `https://${host}/d2l/le/content/48213/viewContent/991/View`, path: `downloads/${CODE}/slides.pptx`, text: `data/downloads/${CODE}/slides.txt`, chars: SLIDES.length }] });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map);
  return ws;
}

// ---------- A lesson that passes every check (medium depth) ----------
let seed = 0;
/** `n` words no other text shares (so nothing matches by accident). */
const filler = (n, tag = `f${++seed}`) => Array.from({ length: n }, (_x, i) => `${tag}w${i}`).join(' ');
const mc = (tag, answer = 0) => ({ type: 'mc', q: `A ${tag} flask sits at balance and one thing changes; what happens next?`, choices: [`${tag} alpha goes one way`, `${tag} beta goes other way`, `${tag} gamma stays as before`, `${tag} delta stops at once`].map((c, i) => (i === answer ? c : c)), answer, feedback: [`Because ${tag} one.`, `That would hold if ${tag} two.`, `That would hold if ${tag} three.`, `That would hold if ${tag} four.`], value: 0, tolerance: 0, unit: '', calc: '', right: '', miss: '' });
const idea = (n, covers, says) => ({
  heading: `Idea ${n}`,
  reading: `${says.map((s) => `${s}.`).join(' ')} ${filler(120)}`,
  check: mc(`c${n}`, 0),
  again: `Picture it another way. ${filler(60)}`,
  retry: mc(`r${n}`, 0),
  figure: { search: '', caption: '', parts: [] },
  draw: '',
  meta: { covers, tested: covers, says: covers.map((id, i) => ({ id, quote: says[i].split(' ').slice(0, 8).join(' ') })), general: [] },
});
function goodLesson() {
  return {
    title: 'LeChatelier',
    intro: 'A disturbed balance pushes back. It decides every shift question.',
    ideas: [
      idea(1, ['M1'], ['When a reactant concentration rises the reaction shifts toward products in that direction']),
      idea(2, ['M2'], ['When temperature rises an exothermic reaction shifts toward reactants and the constant changes']),
      idea(3, [], ['Nothing here is listed']),
    ],
    whatsFor: `Chemical plants use it. ${filler(130)}`,
    exam: {
      worked: { question: 'A sealed vessel holds a mixture at balance and more of one gas is pumped in. Which way does it shift?\nA. toward the far side\nB. toward the near side\nC. it does not shift\nD. it stops reacting', solution: `Recognise it as a shift question. ${filler(60)}` },
      turn: {
        question: 'A warm vessel is cooled while its reaction gives off heat. Which way does it shift?\nA. toward more heat released\nB. toward less heat released\nC. toward neither side\nD. toward both sides equally',
        start: `Heat counts as something the reaction makes. ${filler(25)}`,
        check: { type: 'mc', q: 'The last step: which way?', choices: ['toward more heat released', 'toward less heat released', 'toward neither side', 'toward both sides equally'], answer: 0, feedback: ['Cooling removes heat, so it makes more.', 'That would hold if heat were used up.', 'That would hold with no heat change.', 'That would hold if both rates rose alike.'], value: 0, tolerance: 0, unit: '', calc: '', right: '', miss: '' },
      },
    },
    deeper: [
      { heading: 'Underneath', text: `Rates explain it. ${filler(90)}` },
      { heading: 'Where it bends', text: `Solids do not count. ${filler(90)}` },
    ],
    meta: { kind: 'other', parts: [{ part: 'extra', ideas: [3] }], conflicts: [] },
  };
}
const ITEMS = [
  { id: 'M1', text: 'Predict the direction a reaction shifts when a reactant concentration changes' },
  { id: 'M2', text: 'Predict the shift when temperature changes for exothermic reactions' },
];
const CTX = { items: ITEMS, depth: 'medium', quote: 'lettered' };
const rules = (lesson, ctx = CTX) => C.check(C.repair(lesson).lesson, ctx).map((f) => f.rule);

// ---------- A stand-in for the AI ----------
let calls;
let replies;
let cacheHit;
function fakeClient(kind, tags) {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            calls.push({ kind, tags, params, opts });
            const json = replies.length > 1 ? replies.shift() : replies[0];
            return { on() {}, response: { headers: { get: (n) => (n === 'x-kea-lesson-cache' ? (cacheHit ? 'hit' : 'miss') : n === 'x-kea-model' ? 'claude-opus-5-5' : null) } }, finalMessage: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }], usage: { input_tokens: 10, output_tokens: 10 } }) };
          },
        },
      },
    },
  };
}
const real = { ...D };
let online;
let features;
let studyStub;
beforeEach(() => {
  calls = [];
  replies = [goodLesson()];
  cacheHit = false;
  online = true;
  features = ['aiRelay', 'lessonStore'];
  studyStub = { questionOf: () => null, history: () => ({}), starred: () => ({}), catalog: () => [], lessons: () => [], saveLesson() {} };
  Object.assign(D, real, {
    settings: () => ({ get: (k, d) => (k === 'study.lesson.depth' ? 'medium' : d) }),
    online: () => online,
    route: () => 'kea',
    features: async () => features,
    keaClient: async (kind, tags) => fakeClient(kind, tags),
    explainKea: (e) => ({ error: String(e?.message || e) }),
    study: () => studyStub,
    testQuestions: () => [{ prompt: 'x', choices: [1, 2, 3, 4], chapters: [CHAPTER] }],
    log: () => {},
  });
});

// ---------- The checks ----------
test('a lesson that follows the rules passes every check', () => {
  assert.deepEqual(C.check(C.repair(goodLesson()).lesson, CTX), []);
});

test('length floors: a short "What it\'s for", Go deeper part, reading or again block fails L25', () => {
  const a = goodLesson();
  a.whatsFor = `Too thin. ${filler(40)}`;
  const f = C.check(a, CTX);
  assert.deepEqual(f.map((x) => [x.rule, x.kind, x.section]), [['L25', 'SOFT', 'whatsFor']]);
  assert.match(f[0].line, /"What it's for" is \d+ words; the limit for a medium lesson is 108 to 275/);
  const b = goodLesson();
  b.deeper[1].text = 'One line.';
  assert.deepEqual(C.check(b, CTX).map((x) => x.section), ['deeper:2']);
  const c = goodLesson();
  c.ideas[0].again = 'Short.';
  c.ideas[1].reading = `${c.ideas[1].reading.split('. ')[0]}. ${filler(20)}`;
  assert.deepEqual(C.check(c, CTX).map((x) => x.section), ['idea:1', 'idea:2']);
  const d = goodLesson();
  d.exam.worked.solution = 'B.';
  d.exam.turn.start = 'Think.';
  assert.deepEqual(C.check(d, CTX).map((x) => x.section), ['worked', 'turn']);
  // (A maths lesson has its own, shorter floors.)
  assert.deepEqual(C.LIMITS.short.whatsFor, [72, 165]);
  assert.deepEqual(C.LIMITS.short.deeperParts, [2, 2]);
});

test('"Your turn" must leave a real step: no elimination, no answer already shown', () => {
  const a = goodLesson();
  a.exam.turn.start += ' It cannot go toward less heat released, and toward neither side is ruled out as well.';
  const fa = C.check(a, CTX).filter((x) => x.rule === 'L27');
  assert.equal(fa.length, 1);
  assert.match(fa[0].line, /answered by elimination/);
  assert.equal(fa[0].section, 'turn');
  const b = goodLesson();
  b.exam.turn.start += ' So it goes toward more heat released.';
  assert.match(C.check(b, CTX).find((x) => x.rule === 'L27').line, /already states the answer/);
  // A number question: the worked part must stop before the final number, and calc must be a step.
  const num = (start, calc) => {
    const c = goodLesson();
    c.exam.turn = { question: 'A sample of 3.0 mol sits in 2.0 L. What is its concentration?', start: `${start} ${filler(25)}`, check: { type: 'num', q: 'The last step: divide.', choices: [], answer: 0, feedback: [], value: 1.5, tolerance: 0.02, unit: 'mol/L', calc, right: 'It is the amount in each litre.', miss: 'Divide 3.0 by 2.0.' } };
    return C.check(c, { ...CTX, quote: 'typed' });
  };
  const typedWorked = (list) => list.filter((x) => x.section === 'turn').map((x) => x.rule);
  assert.deepEqual(typedWorked(num('Concentration is amount over volume.', '3.0/2.0')), []);
  assert.deepEqual(typedWorked(num('Concentration is amount over volume, which gives 1.5.', '3.0/2.0')), ['L27']);
  assert.deepEqual(typedWorked(num('Concentration is amount over volume.', '1.5')), ['L27']);
  assert.deepEqual(typedWorked(num('Concentration is amount over volume.', '3.0*2.0')), ['L3']);
});

test('check-spec rules: choices, coverage, quotes, wording, exam format', () => {
  const three = goodLesson();
  three.ideas[0].check.choices.pop();
  three.ideas[0].check.feedback.pop();
  assert.ok(rules(three).includes('L4'));
  const uncovered = goodLesson();
  uncovered.ideas[1].meta = { covers: [], tested: [], says: [], general: [] };
  const fu = C.check(uncovered, CTX);
  assert.deepEqual(fu.filter((x) => x.rule === 'L6').map((x) => [x.kind, x.section]), [['BLOCK', 'core']]);
  const untested = goodLesson();
  untested.ideas[0].meta.tested = [];
  assert.ok(rules(untested).includes('L7'));
  const misquoted = goodLesson();
  misquoted.ideas[0].meta.says[0].quote = 'these eight words are nowhere in that reading';
  assert.ok(rules(misquoted).includes('L9'));
  const banned = goodLesson();
  banned.whatsFor = `You simply add more. ${filler(130)}`;
  assert.ok(rules(banned).includes('L23'));
  const told = goodLesson();
  told.ideas[2].reading = `You missed this before. ${told.ideas[2].reading}`;
  assert.deepEqual(C.check(told, CTX).filter((x) => x.rule === 'L22').map((x) => x.kind), ['BLOCK']);
  const usually = goodLesson();
  usually.intro = 'The exam usually asks this. It matters.';
  assert.ok(rules(usually).includes('L24'));
  const longest = goodLesson();
  longest.ideas[0].check.choices[0] = 'c1 alpha goes one way because the balance pushes back against the change every time';
  assert.ok(rules(longest).includes('L14'));
  const echo = goodLesson();
  echo.ideas[0].check.q = 'A flask holds ammonia at balance; what happens?';
  echo.ideas[0].check.choices[0] = 'more ammonia forms there';
  assert.ok(rules(echo).includes('L17'));
  const matched = goodLesson();
  matched.ideas[0].check.q = `${matched.ideas[0].reading.split(' ').slice(20, 30).join(' ')} what then?`;
  assert.ok(rules(matched).includes('L18'));
  // Exam format: a multiple-choice class gets lettered questions; a typed class gets none.
  const plain = goodLesson();
  plain.exam.worked.question = 'Describe which way it shifts.';
  assert.deepEqual(C.check(plain, CTX).map((x) => [x.rule, x.section]), [['L26', 'worked']]);
  assert.ok(rules(goodLesson(), { ...CTX, quote: 'typed' }).includes('L26'));
  // A maths reading with symbols and no sentence in plain words.
  const maths = goodLesson();
  maths.ideas[2].reading = Array.from({ length: 30 }, (_x, i) => `$a_${i} = b_${i}$ so x = ${i}.`).join(' ');
  assert.ok(C.check(maths, { ...CTX, depth: 'short' }).some((x) => x.rule === 'L28' && x.section === 'idea:3'));
});

test('Kea repairs by itself: answer positions (L13), broken LaTeX, pictures past three', () => {
  const l = goodLesson();
  const { lesson, fixed } = C.repair(l);
  assert.ok(fixed.includes('L13'));
  const answers = C.checksOf(lesson).map((x) => x.check.answer);
  assert.deepEqual(answers, [2, 0, 3, 1, 2, 0, 3]);
  for (const x of C.checksOf(lesson)) assert.match(x.check.feedback[x.check.answer], /^Because|Cooling removes heat/);
  assert.equal(l.ideas[0].check.answer, 0, 'the lesson given is not changed');
  const tex = goodLesson();
  tex.whatsFor = 'The ratio $\frac{a}{b}$ and $\beta$.';
  assert.equal(C.repair(tex).lesson.whatsFor, 'The ratio $\\frac{a}{b}$ and $\\beta$.');
  const pics = goodLesson();
  for (const x of pics.ideas) (x.figure = { search: 'a labeled diagram', caption: '', parts: [] }), (x.draw = '{"items":[]}');
  const kept = C.repair(pics).lesson.ideas;
  assert.equal(kept.filter((x) => x.draw).length + kept.filter((x) => x.figure.search).length, 3);
  const bad = goodLesson();
  bad.ideas[0].draw = 'not json';
  assert.equal(C.repair(bad).lesson.ideas[0].draw, '');
  assert.ok(Math.abs(C.calc('(1.8e-4)^2/(0.071*(9.2e-3)^3)') - 0.586) < 0.001);
  assert.ok(Number.isNaN(C.calc('process.exit(1)')));
});

test('parts of the lesson too close to a question not answered yet are held back', () => {
  const lesson = goodLesson();
  const hidden = { q: 'A sealed vessel holds a mixture at balance and more of one gas is pumped out. Which way does it shift?', choices: ['toward the far side', 'toward the near side'] };
  assert.deepEqual(C.heldBack(lesson, hidden), ['worked']);
  lesson.ideas[1].check.q = 'A sealed vessel holds a mixture at balance and more of one gas is pumped out; which way does it shift now?';
  assert.deepEqual(C.heldBack(lesson, hidden), ['idea:2:check', 'worked']);
  assert.deepEqual(C.heldBack(lesson, { q: 'What is the capital of France?', choices: [] }), []);
  assert.deepEqual(C.heldBack(lesson, null), []);
});

test('something that isn\'t a concept Kea can teach this way falls back, without a call', async () => {
  const ws = profile('fallback');
  assert.equal((await L.open({ code: CODE, chapter: '', ws })).fallback, true);
  assert.equal((await L.open({ code: CODE, chapter: CHAPTER, ws, question: { q: 'Who painted the Mona Lisa?', type: 'short', answer: 'Leonardo' } })).fallback, true);
  assert.equal(calls.length, 0);
});

test('the tutor is wired in: Teach me this on the question, in a made class and on a concept of the chapter', () => {
  const tutor = read('src/components/scholar/Tutor.tsx');
  // (Since 0.178 the lesson is a plain chat, TeachChat: teachChat.test.mjs. The tutor only opens it.)
  assert.match(tutor, /<TeachChat /);
  assert.match(tutor, /lessonOpen\(/);
  assert.match(read('src/components/scholar/Study.tsx'), /Teach me this/);
  assert.match(read('src/components/scholar/StudyStream.tsx'), /side\?\.tutor\?\.\(target/);
  assert.match(read('src/components/scholar/MadeClass.tsx'), /<Tutor\b/);
  assert.match(read('src/components/scholar/StudySide.tsx'), /<Tutor\b/);
  assert.match(read('src/components/scholar/StudyHub.tsx'), /Teach me this/);
  assert.match(read('electron/scholar/index.cjs'), /scholar:lessonOpen/);
  assert.match(read('electron/preload.cjs'), /lessonOpen/);
  // (The worker tells the account server how a queued lesson ended, so only a whole one is kept for the class.)
  assert.match(read('electron/core/account/hub.cjs'), /out\.ok && out\.stop \? \{ stop: out\.stop \}/);
});

test('blind-test fixes (lesson-2026-12-d): one-item concepts may have 2 ideas; a recognition-only Your turn is flagged', () => {
  const C = require('../../electron/scholar/lessonChecks.cjs');
  const idea = { heading: 'h', reading: 'r', again: 'a', check: { type: 'mc', q: 'q', choices: ['a', 'b', 'c', 'd'], answer: 0 }, retry: { type: 'mc', q: 'q', choices: ['a', 'b', 'c', 'd'], answer: 0 } };
  const two = C.check({ ideas: [idea, idea] }, { items: [{ id: 'M1', text: 'one item' }] }).filter((f) => f.rule === 'L2');
  assert.equal(two.length, 0, 'two ideas are fine for one item');
  const twoOfTwo = C.check({ ideas: [idea, idea] }, { items: [{ id: 'M1', text: 'x' }, { id: 'M2', text: 'y' }] }).filter((f) => f.rule === 'L2');
  assert.equal(twoOfTwo.length, 1, 'three still needed for two items');
  const item = 'The water vascular system functions in locomotion and feeding';
  const lesson = { exam: { turn: { question: 'q', start: 'Look at the system.', check: { type: 'mc', q: 'Which?', choices: ['It functions in locomotion and feeding', 'It pumps blood', 'It digests food', 'It exchanges gases'], answer: 0 } } } };
  assert.ok(C.check(lesson, { items: [{ id: 'M1', text: item }] }).some((f) => f.rule === 'L29'));
  const applied = { exam: { turn: { question: 'q', start: 'Look at the system.', check: { type: 'mc', q: 'Which?', choices: ['The sea star cannot hold onto the rock', 'It swims faster', 'It digests faster', 'Nothing changes'], answer: 0 } } } };
  assert.ok(!C.check(applied, { items: [{ id: 'M1', text: item }] }).some((f) => f.rule === 'L29'));
});

test('blind-test round 2: a stem that names its choices, and a Your turn start that gives the answer, are flagged', () => {
  const C = require('../../electron/scholar/lessonChecks.cjs');
  const turn = (start, choices, answer = 0) => ({ exam: { turn: { question: 'q', start, check: { type: 'mc', q: 'Which?', choices, answer } } } });
  const given = turn('Each foot can stick, release and stick again, so it moves by repeated grip and release.', ['Moving by repeated grip and release', 'Swimming with its arms', 'Drifting on currents', 'Burrowing in sand']);
  assert.ok(C.check(given, { items: [] }).some((f) => f.rule === 'L27'));
  const fair = turn('Each foot is a hydraulic unit behind a valve.', ['Moving by repeated grip and release', 'Swimming with its arms', 'Drifting on currents', 'Burrowing in sand']);
  assert.ok(!C.check(fair, { items: [] }).some((f) => f.rule === 'L27'));
  const seq = turn('x', ['Ring canal', 'Ampulla', 'Madreporite', 'Tube foot']);
  seq.exam.turn.check.q = 'Water flows: Madreporite, stone canal, ____, radial canal, Ampulla, Tube foot. What fills the blank?';
  assert.ok(C.check(seq, { items: [] }).some((f) => f.rule === 'L30'));
});
