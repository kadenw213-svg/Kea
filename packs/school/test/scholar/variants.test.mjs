// No repeat questions (the owner, 2026-12-24): a must-know line keeps several versions of its question, and Kea asks
// one not yet seen, else the one answered longest ago, never the same one twice running; a test never reuses what
// practice showed while it has another. The versions are written by the person's own AI once a line is answered on
// (one call a concept, a reserve of one for practice and one for tests), or made by Kea itself (new numbers, a
// matching question's sides swapped). What counts as a repeat: half the stem's words shared AND the same right answer.
// A stand-in answers every call here: no real AI is ever called. Run: node --test packs/school/test/scholar/variants.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createQueue } from '../../lib/studyQueue.ts';
import { typedRight } from '../../lib/typedAnswer.ts';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-variants-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const lib = require('../../main/library.cjs');
const maps = require('../../main/conceptMaps.cjs');
const L = require('../../main/lesson.cjs');
const Q = require('../../main/questions.cjs');
const QC = require('../../main/questionChecks.cjs');
const P = require('../../main/questionsPrompt.cjs');
const V = require('../../main/variants.cjs');
const CS = require('../../main/conceptStates.cjs');
const study = require('../../main/study.cjs');
const D = Q._test.deps;
const LD = L._test.deps;
const CD = CS._test.deps;

// ---------- A fixture class: CHE1011, Chapter 7 ----------
const CODE = 'CHE1011';
const CHAPTER = 'Chapter 7';
const C1 = 'chapter-7--le-chatelier-s-principle';
const C2 = 'chapter-7--equilibrium-constant';
const C3 = 'chapter-7--dynamic-equilibrium';
const C4 = 'chapter-7--terms';
const SLIDES = 'Equilibrium slides. LeChatelier: a system at equilibrium that is disturbed shifts to undo part of the disturbance. Adding a reactant shifts the reaction toward products. Keq is products over reactants. At equilibrium the forward and reverse rates are equal.';
const MAP = {
  version: 1,
  source: 'ai',
  code: CODE,
  chapter: CHAPTER,
  label: 'Chapter 7: Equilibrium',
  concepts: [
    { id: C1, name: 'Le Chatelier’s principle', gist: 'A disturbed equilibrium shifts in the direction that partly undoes the disturbance.', mustKnow: true, sources: [{ file: 'Chapter 7 slides', quote: 'shifts to undo' }], prereqs: [] },
    { id: C2, name: 'The equilibrium constant', gist: 'Keq is products over reactants at equilibrium.', mustKnow: true, sources: [], prereqs: [] },
    { id: C3, name: 'Dynamic equilibrium', gist: 'Forward and reverse rates are equal.', mustKnow: true, sources: [], prereqs: [] },
    { id: C4, name: 'The chapter’s terms', gist: 'The words of the chapter.', mustKnow: true, sources: [], prereqs: [] },
  ],
  mustKnow: [C1, C2, C3, C4],
  lines: [
    { id: 'm1', text: 'Predict the direction a reaction shifts when a reactant concentration changes', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm2', text: 'Predict the shift when temperature changes for exothermic reactions', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm3', text: 'Calculate Keq from equilibrium concentrations', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm4', text: 'State what is equal at dynamic equilibrium', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm5', text: 'Match each term of the chapter with what it means', from: 'study guide', source: 'Exam 2 guide' },
  ],
  covers: { [C1]: ['m1', 'm2'], [C2]: ['m3'], [C3]: ['m4'], [C4]: ['m5'] },
};
function profile(name, { map = MAP } = {}) {
  const ws = path.join(dir, name);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', CODE), { recursive: true });
  fs.writeFileSync(path.join(ws, 'data', 'downloads', CODE, 'slides.txt'), SLIDES);
  lib.writeJson(lib.indexFile(CODE, ws), { version: lib.VERSION, updated: null, files: [{ key: 'content:1', title: 'Chapter 7 slides', kind: 'slides', chapter: CHAPTER, url: 'https://learn.school.edu/d2l/le/content/48213/viewContent/1/View', path: `${CODE}/slides.txt`, size: SLIDES.length, hash: 'abc', fetched: '2026-12-01T00:00:00.000Z' }] });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map);
  return ws;
}
const conceptOf = (id, map = MAP) => map.concepts.find((c) => c.id === id);
const savedFile = (ws, id) => JSON.parse(fs.readFileSync(Q.questionFile(CODE, id, ws), 'utf8'));
const lineOf = (ws, id, line) => savedFile(ws, id).questions.filter((q) => q.line === line);

// ---------- Questions as the model writes them ----------
let seed = 0;
const blankFields = { choices: [], answer: 0, answers: [], pairs: [], text: '', accept: [], value: 0, tolerance: 0, unit: '', calc: '', working: [] };
const mcq = (line, tag = `zq${++seed}`) => ({ ...blankFields, line, type: 'mc', q: `Which ${tag}a ${tag}b ${tag}c ${tag}d result follows the ${tag}e change?`, choices: [`${tag} moves toward one`, `${tag} moves toward two`, `${tag} stays where three`, `${tag} stops at four`], answer: 2 });
const numq = (line) => ({ ...blankFields, line, type: 'num', q: 'At equilibrium a vessel holds products at 12.0 M and reactants at 4.0 M. What is Keq for one product over one reactant?', value: 3, tolerance: 0.02, unit: '', calc: '12.0/4.0', working: ['Keq = [products]/[reactants]', '12.0/4.0 = 3'] });
const blankq = (line, tag = '') => ({ ...blankFields, line, type: 'blank', q: `At dynamic equilibrium${tag ? ` in a ${tag}` : ''} the forward and reverse ____ are equal.`, text: 'rates', accept: ['reaction rates'] });
const matchq = (line) => ({ ...blankFields, line, type: 'match', q: 'Match each term with its meaning.', pairs: [{ left: 'Reactant', right: 'A starting substance' }, { left: 'Product', right: 'A substance formed' }, { left: 'Catalyst', right: 'Speeds both directions' }, { left: 'Equilibrium', right: 'No net change over time' }] });
const slim = (raw, id = 'M1', line = 'm1') => Q._test.toSlim({ ...raw, line: id }, [{ id, line }]);

// ---------- A stand-in for the AI, and the student's saved answers ----------
let calls;
let reply;
let tallied;
const textOf = (params) => params.messages[0].content.map((b) => b.text).join('\n\n');
const versionsAsked = (params) => [...textOf(params).matchAll(/^\[(V\d+)\] a new version on \[(M\d+)\]\nOriginal \((\w+)\)/gm)].map((m) => ({ id: m[1], mid: m[2], type: m[3] }));
function auto(params) {
  const asked = versionsAsked(params);
  if (asked.length) return { questions: asked.map((v) => ({ ...(v.type === 'blank' ? { ...blankq(v.id, `sealed zv${++seed} flask`), text: `speeds zv${seed}`, accept: [] } : v.type === 'match' ? matchq(v.id) : mcq(v.id)), how: 'another case' })) };
  const ids = [...textOf(params).matchAll(/^\[(M\d+)\] (.*)$/gm)];
  return { questions: ids.map((m) => (/^Calculate/.test(m[2]) ? numq(m[1]) : /^State what is equal/.test(m[2]) ? blankq(m[1]) : /^Match/.test(m[2]) ? matchq(m[1]) : mcq(m[1]))) };
}
function fakeClient() {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            calls.push({ params, opts });
            const json = reply(params, calls.length);
            return { on() {}, response: { headers: { get: (n) => (n === 'x-kea-model' ? 'claude-opus-5-5' : null) } }, finalMessage: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }], usage: { input_tokens: 1000, output_tokens: 300 } }) };
          },
        },
      },
    },
  };
}
// Saved answers, as attempts.json holds them: { [set]: [{ at, sid, items: [[key, right, tag?]] }] }.
let attempts;
let clock;
const answer = (items, sid = 'p-1') => attempts.push({ at: new Date(Date.UTC(2026, 11, 1, 10, 0, clock++)).toISOString(), sid, items: items.map((x) => (Array.isArray(x) ? x : [x, true])) });
const saved = () => ({ 'stream-c1': attempts });
/** Each question's history, as study.cjs works it out from the saved answers. */
function historyNow() {
  const out = {};
  for (const a of attempts)
    for (const [k, ok, tag] of a.items) {
      if (ok == null || tag === 'r') continue;
      const h = (out[k] = out[k] || { seen: 0, right: 0, last: '', lastRight: null });
      h.seen++;
      if (ok) h.right++;
      h.last = a.at;
      h.lastRight = !!ok;
    }
  return out;
}
const real = { ...D };
const realL = { ...LD };
const realC = { ...CD };
let online;
let settings;
let made;
let wide;
let route;
let testQs;
let logs;
beforeEach(() => {
  calls = [];
  reply = auto;
  tallied = [];
  attempts = [];
  clock = 0;
  online = true;
  settings = {};
  made = false;
  wide = true;
  route = 'key';
  logs = [];
  testQs = [];
  Q._test.checked.clear();
  Q._test.asked.clear();
  Object.assign(D, real, {
    settings: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }),
    online: () => online,
    // (An AI of the person's own, here their API key. Kea's included AI writes no variants: route 'kea'.)
    route: () => route,
    ownKey: async () => 'sk-test',
    keyClient: () => fakeClient().client,
    keaClient: async () => fakeClient(),
    explainKea: (e) => ({ error: String(e?.message || e) }),
    tally: (feature, usage, meta) => tallied.push({ feature, usage, meta }),
    study: () => ({ attempts: saved, history: historyNow, starred: () => ({}), marks: () => study.marksFrom(saved()) }),
    testQuestions: () => testQs,
    made: () => made,
    wideIds: () => wide,
    follower: () => false,
    log: (line) => logs.push(line),
  });
  Object.assign(LD, realL, { settings: () => ({ get: (_k, d) => d }), testQuestions: () => testQs, log: () => {} });
  Object.assign(CD, realC, { attempts: saved, testQuestions: () => testQs, made: () => null });
});
/** The line's next question once what is being written is there (what the Study stream asks after every answer). */
const nextOf = (ws, conceptId, id, seen = []) => Q.spare({ code: CODE, chapter: CHAPTER, conceptId, id, seen, wait: true, ws });

// ---------- 1. What counts as a repeat ----------
const DKA = { type: 'mc', q: 'Which finding differentiates DKA from HHS in a patient with a glucose of 600 mg/dL?', choices: ['Ketones in the urine with a low pH', 'A very high serum osmolality', 'Severe dehydration', 'An altered level of consciousness'], answer: 0 };
const HHS = { type: 'mc', q: 'Which finding differentiates HHS from DKA in a patient with a glucose of 600 mg/dL?', choices: ['Ketones in the urine with a low pH', 'An osmolality above 320, no ketones', 'Kussmaul respirations with nausea', 'A fruity odor on the breath today'], answer: 1 };
test('a repeat is half the stem’s words shared AND the same right answer: “DKA from HHS” then “HHS from DKA” is a new version, a reworded duplicate is refused', () => {
  // The owner's example: nearly every word shared, a different answer right. A new version.
  assert.equal(!!QC.repeats(HHS, [DKA]), false);
  assert.equal(QC.sameAnswer(HHS, DKA), false);
  // The same stem turned round with the same answer right: a repeat.
  const dup = { ...DKA, q: 'In a patient with a glucose of 600 mg/dL, which finding differentiates DKA from HHS?', choices: ['A very high serum osmolality', 'Ketones in the urine with a low pH', 'Severe dehydration', 'A slow pulse'], answer: 1 };
  assert.equal(!!QC.repeats(dup, [DKA]), true);
  // Few words shared: not a repeat, whatever the answer.
  assert.equal(!!QC.repeats({ ...DKA, q: 'A teenager with new type 1 diabetes is breathing fast and deeply. What explains it?' }, [DKA]), false);
  assert.equal(QC.REPEAT_AT, 0.5);
  // New numbers with a new answer are a new version; the same numbers reworded are a repeat.
  const n1 = { type: 'num', q: 'A solution holds 12.0 g of salt in 4.0 L of water. What is its concentration in g/L?', answer: 3, unit: 'g/L' };
  assert.equal(!!QC.repeats({ ...n1, q: 'A solution holds 18.0 g of salt in 4.0 L of water. What is its concentration in g/L?', answer: 4.5 }, [n1]), false);
  assert.equal(!!QC.repeats({ ...n1, q: 'In 4.0 L of water a solution holds 12.0 g of salt. What is its concentration in g/L?' }, [n1]), true);
  // True/false: the false form of a true statement is a pair, not a repeat.
  const t1 = { type: 'tf', q: 'Adding a reactant to a system at equilibrium shifts it toward the products.', answer: true };
  assert.equal(!!QC.repeats({ type: 'tf', q: 'Adding a reactant to a system at equilibrium shifts it toward the reactants.', answer: false }, [t1]), false);
  assert.equal(!!QC.repeats({ type: 'tf', q: 'Adding a reactant to a system at equilibrium shifts it toward the products side.', answer: true }, [t1]), true);
  // Fill in the blank: by the answer and the other forms that count.
  const b1 = { type: 'blank', q: 'At dynamic equilibrium the forward and reverse ____ are equal.', answer: 'rates', accept: ['reaction rates'] };
  assert.equal(!!QC.repeats({ type: 'blank', q: 'At dynamic equilibrium the forward and reverse reaction ____ are equal.', answer: 'Reaction rates' }, [b1]), true);
  assert.equal(!!QC.repeats({ type: 'blank', q: 'At dynamic equilibrium the forward and reverse rates are ____.', answer: 'equal' }, [b1]), false);
});

test('the checks: a version is held to the new rule against its own line, and to the strict rule against the lesson’s cases and real test questions', () => {
  const base = slim({ ...blankFields, ...DKA }, 'M1', 'm1');
  const other = { ...slim({ ...blankFields, ...HHS }, 'M1', 'm1'), how: 'the other side: asks what marks HHS' };
  const rules = (q, ctx = {}) => QC.check([q], { lines: ['m1'], quote: 'either', used: [], sources: '', peers: () => [base], bases: [base], ...ctx }).map((f) => f.rule);
  // The other side passes as a variant; the same question in the ordinary check (no peers) would not.
  assert.deepEqual(rules(other), []);
  assert.ok(QC.check([base, { ...other, line: 'm2' }], { lines: ['m1', 'm2'], quote: 'either', used: [], sources: '' }).some((f) => f.rule === 'Q11'), 'two lines of one writing are still held to the strict rule');
  // A reworded duplicate of its own line: refused (Q11, a hard rule).
  const dup = { ...base, q: 'In a patient with a glucose of 600 mg/dL, which finding differentiates DKA from HHS?', how: 'another case' };
  assert.ok(rules(dup).includes('Q11'));
  assert.ok(QC.HARD.has('Q11'));
  // A case the lesson used, or a real test question: never repeated or mirrored, even as the other side.
  assert.ok(rules(other, { used: [DKA.q] }).includes('Q11'));
  // V1: another type. V3: no "how". V2: a calculation with more steps than its original.
  assert.ok(rules({ ...other, type: 'tf', answer: true }).includes('V1'));
  assert.ok(rules({ ...other, how: '' }).includes('V3'));
  const n = (calc, value, extra = {}) => slim({ ...blankFields, type: 'num', q: `A vessel holds products at 12.0 M and reactants at 4.0 M (${calc}). What is Keq?`, value, tolerance: 0.02, unit: 'M', calc, working: ['a', 'b'], ...extra }, 'M1', 'm1');
  const nb = n('12.0/4.0', 3);
  const vr = (q) => QC.check([{ ...q, how: 'new numbers' }], { lines: ['m1'], quote: 'either', used: [], sources: '', peers: () => [nb], bases: [nb] }).map((f) => f.rule);
  assert.ok(vr(n('(12.0/4.0)*1000', 3000)).includes('V2'), 'an added conversion is a harder question');
  assert.ok(!vr(n('18.0/4.0', 4.5)).includes('V2'));
  assert.ok(vr(n('18.0/4.0', 4.5, { unit: 'mM' })).includes('V1'), 'another unit');
  assert.deepEqual([QC.stepsOf('12/4'), QC.stepsOf('(0.250*2.0)/1.5'), QC.stepsOf('-3+sqrt(4)')], [1, 2, 2]);
  for (const r of ['V1', 'V2', 'V3']) assert.ok(QC.HARD.has(r));
});

// ---------- 2. The picker ----------
test('the picker: not yet seen first, then answered longest ago; never the same one twice running; test versions never in practice', () => {
  const main = { id: 'a', line: 'm1' };
  const v1 = { id: 'b', line: 'm1', spare: true, v: 1, use: 'practice' };
  const v2 = { id: 'c', line: 'm1', spare: true, v: 2, use: 'test' };
  const v3 = { id: 'd', line: 'm1', spare: true, v: 3, use: 'practice' };
  const all = [main, v1, v2, v3];
  // Nothing answered: the line's first question.
  assert.equal(V.pick(all, {}).id, 'a');
  // Not yet seen first, in order.
  assert.equal(V.pick(all, { a: 5 }).id, 'b');
  assert.equal(V.pick(all, { a: 5, b: 6 }).id, 'd');
  // All practice ones seen: the one answered longest ago, and never the test version.
  assert.equal(V.pick(all, { a: 5, b: 6, d: 7 }).id, 'a');
  assert.equal(V.pick(all, { a: 9, b: 6, d: 7 }).id, 'b');
  for (let i = 0; i < 50; i++) assert.notEqual(V.pick(all, { a: i, b: 50 - i, d: 25 }).id, 'c');
  // Never the one just answered (`not`), nor the most recently answered, while the line has another.
  assert.equal(V.pick([main, v1], { a: 5, b: 6 }, { not: 'a' }).id, 'b');
  assert.equal(V.pick([main, v1], { a: 5, b: 6 }).id, 'a');
  assert.equal(V.pick([main, v1], { a: 7, b: 6 }).id, 'b');
  // A line with one question has only that one.
  assert.equal(V.pick([main], { a: 5 }, { not: 'a' }).id, 'a');
  // A test: a version written for tests that practice never showed, first.
  assert.equal(V.pick(all, { a: 5 }, { use: 'test' }).id, 'c');
  assert.equal(V.pick(all, { a: 5, c: 6 }, { use: 'test' }).id, 'b');
  // Everything seen: longest ago, and not the one the line's last test asked.
  assert.equal(V.pick(all, { a: 1, b: 2, c: 3, d: 4 }, { use: 'test', avoid: 'a' }).id, 'b');
  // A retired version is never asked.
  assert.equal(V.pick([main, { ...v1, retired: true }], { a: 5 }).id, 'a');
  // One question a line, in the lines' order.
  const two = [main, { id: 'x', line: 'm2' }, v1, { id: 'y', line: 'm2', spare: true, v: 1, use: 'practice' }];
  assert.deepEqual(V.pickLines(two, { a: 1 }).map((q) => q.id), ['b', 'x']);
  assert.deepEqual(V.pickLines(two, { a: 1, x: 2 }).map((q) => q.id), ['b', 'y']);
  assert.deepEqual(V.MAX_LINE, 8);
});

// ---------- 3. Made by Kea itself ----------
/** The answer a calculation gives, worked out here (not by the code under test). */
const worked = (calc) => Function(`"use strict"; return (${calc});`)();
test('number templates: new numbers in the stem and the calculation, and the answer computed from them', () => {
  const cases = [
    { type: 'num', id: 'q1', line: 'm3', q: 'A vessel holds products at 12.0 M and reactants at 4.0 M. What is Keq for one product over one reactant?', answer: 3, tolerance: 0.02, unit: '', calc: '12.0/4.0', working: ['x', 'y'] },
    { type: 'num', id: 'q2', line: 'm3', q: 'What is the molarity when 25.0 mL of 0.500 M HCl is diluted to 250.0 mL?', answer: 0.05, tolerance: 0.02, unit: 'M', calc: '(25.0*0.500)/250.0', working: ['x', 'y'] },
    { type: 'num', id: 'q3', line: 'm3', q: 'A nurse gives 1500 mL of fluid over 12 hours. What is the rate in mL per hour?', answer: 125, tolerance: 0.02, unit: 'mL/h', calc: '1500/12', working: ['x', 'y'] },
    { type: 'num', id: 'q4', line: 'm3', q: 'A 70 kg patient is ordered 15 mg per kg of a drug. How many mg is the dose?', answer: 1050, tolerance: 0.02, unit: 'mg', calc: '70*15', working: ['x', 'y'] },
  ];
  for (const base of cases) {
    const taken = [];
    for (let n = 1; n <= 7; n++) {
      const v = V.numbers(base, n, taken);
      assert.ok(v, `${base.id} v${n}`);
      // The answer is what the new calculation gives, worked out independently, to at least three figures.
      const want = worked(v.calc);
      assert.ok(Math.abs(v.answer - want) <= Math.abs(want) * 0.001, `${v.calc} = ${want}, saved ${v.answer}`);
      // Every number of the calculation is in the stem, and the old calculation is gone.
      for (const num of v.calc.match(/\d+(?:\.\d+)?/g)) assert.ok(v.q.includes(num), `${num} in "${v.q}"`);
      assert.notEqual(v.calc, base.calc);
      assert.notEqual(v.answer, base.answer);
      assert.ok(!taken.includes(v.answer), 'a different answer from the line’s other versions');
      taken.push(v.answer);
      // The same question: type, unit, tolerance, the number of steps, the words around the numbers.
      assert.deepEqual([v.type, v.unit, v.tolerance, QC.stepsOf(v.calc)], [base.type, base.unit, base.tolerance, QC.stepsOf(base.calc)]);
      assert.equal(v.q.replace(/\d+(?:\.\d+)?/g, '#'), base.q.replace(/\d+(?:\.\d+)?/g, '#'));
      assert.deepEqual([v.how, v.kind], ['new numbers', 'numbers']);
      // The same decimals as the original's numbers (12.0 stays one decimal).
      const dec = (s) => (s.match(/\d+(?:\.\d+)?/g) || []).map((x) => (x.split('.')[1] || '').length);
      assert.deepEqual(dec(v.calc), dec(base.calc));
      // And it passes Kea's own checks as a version of its original.
      const fails = QC.check([{ ...v, line: base.line }], { lines: [base.line], quote: 'either', used: [], sources: '', peers: () => [base], bases: [base] }).filter((f) => f.kind === 'BLOCK');
      assert.deepEqual(fails.map((f) => f.line), []);
    }
    // Made the same way every time (so two computers make the same version).
    assert.deepEqual(V.numbers(base, 3, []), V.numbers(base, 3, []));
  }
  // The typed answer is marked against the new answer.
  const v = V.numbers(cases[2], 1, []);
  assert.equal(typedRight(v, String(v.answer)), true);
  assert.equal(typedRight(v, '125'), false);
});

test('number templates refuse what they can’t be sure of; small whole numbers stay as they are', () => {
  const base = { type: 'num', id: 'q', line: 'm3', tolerance: 0.02, unit: 'M', working: ['x', 'y'] };
  // A number in the stem that isn't in the calculation (25 °C here): changing only some would make a wrong question.
  assert.equal(V.numbers({ ...base, q: 'At 25 °C a vessel holds products at 12.0 M and reactants at 4.0 M. What is Keq?', answer: 3, calc: '12.0/4.0' }, 1, []), null);
  // The same number twice in the stem, or used twice in the calculation.
  assert.equal(V.numbers({ ...base, q: 'A vessel holds A at 4.0 M and B at 4.0 M. What is A times B?', answer: 16, calc: '4.0*4.0' }, 1, []), null);
  // Powers and scientific notation.
  assert.equal(V.numbers({ ...base, q: 'A cube has a side of 12.0 cm. What is its volume?', answer: 1728, calc: '12.0^3' }, 1, []), null);
  assert.equal(V.numbers({ ...base, q: 'What is 6.0 × 10^3 divided by 12.0?', answer: 500, calc: '6.0e3/12.0' }, 1, []), null);
  // A number of the calculation the stem doesn't give (a constant the student must know) stays as it is.
  const k = V.numbers({ ...base, q: 'How many grams are in 2.50 mol of water?', answer: 45, calc: '2.50*18.0', unit: 'g' }, 1, []);
  assert.match(k.calc, /^\d\.\d\d\*18\.0$/);
  assert.ok(Math.abs(k.answer - worked(k.calc)) <= 0.001 * k.answer);
  // An exact answer (no tolerance) comes out exact again, or the version isn't made.
  for (let n = 1; n <= 7; n++) {
    const e = V.numbers({ ...base, q: 'A nurse gives 1500 mL of fluid over 12 hours. What is the rate in mL per hour?', answer: 125, tolerance: 0, calc: '1500/12', unit: 'mL/h' }, n, []);
    if (e) assert.equal(e.answer, worked(e.calc), e.calc);
  }
  // Not a calculation.
  assert.equal(V.numbers({ ...base, type: 'mc', q: 'Which is 12.0/4.0?', choices: ['3', '4'], answer: 0, calc: '' }, 1, []), null);
  // A small whole number (a count, a coefficient: "2 moles", "3 doses") is never changed.
  const v = V.numbers({ ...base, q: 'A patient takes 3 doses of 250 mg each day. How many mg is that a day?', answer: 750, calc: '3*250', unit: 'mg' }, 1, []);
  assert.ok(v);
  assert.match(v.q, /takes 3 doses of \d+ mg/);
  assert.match(v.calc, /^3\*\d+$/);
  assert.ok(Math.abs(v.answer - worked(v.calc)) <= 0.001 * v.answer);
});

test('a matching question the other way round, or with some of its pairs: made by Kea, only when no AI writes versions', () => {
  const base = { id: 'q', line: 'm5', type: 'match', q: 'Match each hormone with its effect.', pairs: [['Insulin', 'Lowers blood glucose'], ['Glucagon', 'Raises blood glucose'], ['ADH', 'Keeps water'], ['Aldosterone', 'Keeps sodium']] };
  const f = V.flip(base);
  assert.equal(f.q, 'Match each effect with its hormone.');
  assert.deepEqual(f.pairs, base.pairs.map(([a, b]) => [b, a]));
  assert.deepEqual([f.kind, f.how], ['flip', 'the other side: the two columns swapped']);
  const s = V.subset(base, 2);
  assert.equal(s.pairs.length, 3);
  assert.ok(s.pairs.every((p) => base.pairs.some((b) => b[0] === p[0] && b[1] === p[1])));
  assert.equal(V.subset({ ...base, pairs: base.pairs.slice(0, 3) }, 2), null, 'three pairs are the fewest a matching question has');
  // With an AI to write real versions, Kea makes only what it can make as well as the AI: new numbers.
  assert.equal(V.byCode(base, { n: 1, peers: [base], every: false }), null);
  assert.equal(V.byCode(base, { n: 1, peers: [base], every: true }).kind, 'flip');
  // A choice question has no version Kea can make itself: its other side has another right answer, which needs the AI.
  assert.equal(V.byCode({ id: 'm', line: 'm1', ...DKA }, { n: 1, peers: [], every: true }), null);
});

// ---------- 4. The reserve ----------
test('a line answered on gets one version for practice and one for tests, in one call a concept and one write; a line never answered gets none', async () => {
  const ws = profile('reserve');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  const [q1, q2] = questions;
  assert.equal(calls.length, 1);
  // Nothing answered yet: nothing is written (a reserve, not a stockpile).
  assert.deepEqual(await Q.reserve(CODE, MAP, conceptOf(C1), { ws }), { wrote: 0, asked: 0, usage: [] });
  assert.equal(calls.length, 1);
  // Both lines answered: one call for the concept writes both lines' versions, and they are saved together.
  answer([q1.id, [q2.id, false]]);
  const file = Q.questionFile(CODE, C1, ws);
  const before = fs.statSync(file).mtimeMs;
  let writes = 0;
  const realWrite = lib.writeJson;
  lib.writeJson = (f, v) => (f === file && writes++, realWrite(f, v));
  let r;
  try {
    r = await Q.reserve(CODE, MAP, conceptOf(C1), { ws });
  } finally {
    lib.writeJson = realWrite;
  }
  assert.equal(calls.length, 2);
  assert.deepEqual([r.wrote, r.asked], [4, 1]);
  assert.equal(writes, 1, 'a concept’s versions go in one write');
  assert.ok(fs.statSync(file).mtimeMs >= before);
  assert.deepEqual(versionsAsked(calls[1].params).map((v) => v.mid), ['M1', 'M1', 'M2', 'M2']);
  assert.deepEqual(savedFile(ws, C1).questions.filter((q) => q.spare).map((q) => [q.line, q.v, q.use, q.by]), [['m1', 1, 'practice', 'ai'], ['m1', 2, 'test', 'ai'], ['m2', 1, 'practice', 'ai'], ['m2', 2, 'test', 'ai']]);
  // Counted under the variants' feature name, with why.
  assert.deepEqual([tallied.at(-1).feature, tallied.at(-1).meta.reason], ['study:question-spare', 'variant']);
  assert.equal(savedFile(ws, C1).variantPrompt, P.VARIANT_ID);
  // The reserve is full: asking again makes no call.
  assert.deepEqual(await Q.reserve(CODE, MAP, conceptOf(C1), { ws }), { wrote: 0, asked: 0, usage: [] });
  assert.equal(calls.length, 2);
  // The practice version is answered: the next look writes one more for practice (the test one is still unseen).
  const v1 = lineOf(ws, C1, 'm1').find((q) => q.v === 1);
  answer([v1.id]);
  await Q.reserve(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 3);
  assert.deepEqual(versionsAsked(calls[2].params).map((v) => v.mid), ['M1']);
  assert.deepEqual(lineOf(ws, C1, 'm1').map((q) => [q.v || 0, q.use || '']), [[0, ''], [1, 'practice'], [2, 'test'], [3, 'practice']]);
  // Two askings at once for one concept: one call, the second waits and finds the reserve full.
  answer([lineOf(ws, C1, 'm2').find((q) => q.v === 1).id]);
  await Promise.all([Q.reserve(CODE, MAP, conceptOf(C1), { ws }), Q.reserve(CODE, MAP, conceptOf(C1), { ws })]);
  assert.equal(calls.length, 4);
});

test('the reserve stops at 8 questions a line (the setting lowers it); then the one answered longest ago comes back, never twice running', async () => {
  const ws = profile('cap');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  let last = questions[0].id;
  const order = [last];
  for (let i = 0; i < 20; i++) {
    answer([last]);
    const got = await nextOf(ws, C1, last);
    assert.ok(got.question, `answer ${i}`);
    assert.notEqual(got.question.k, last, 'never the same question twice running');
    assert.notEqual(got.question.use, 'test', 'a version kept for tests is never practised');
    last = got.question.k;
    order.push(last);
  }
  const line = lineOf(ws, C1, 'm1');
  assert.equal(line.length, 8);
  assert.equal(line.filter((q) => q.use === 'test').length, 1);
  // Seven to practise: each is asked once before any comes back, and then they come back in the same order.
  assert.equal(new Set(order.slice(0, 7)).size, 7);
  assert.deepEqual(order.slice(7, 14), order.slice(0, 7));
  const made = calls.length;
  answer([last]);
  await nextOf(ws, C1, last);
  assert.equal(calls.length, made, 'at the cap nothing more is written');
  // The setting: at most 3 questions a line.
  const ws2 = profile('cap3');
  attempts = [];
  settings['scholar.variantsPerLine'] = 3;
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws: ws2 });
  last = r.questions[0].id;
  for (let i = 0; i < 6; i++) {
    answer([last]);
    last = (await nextOf(ws2, C1, last)).question.k;
  }
  assert.equal(lineOf(ws2, C1, 'm1').length, 3);
  // Both settings are in Settings → Classes → Advanced.
  const ui = read('packs/school/ui/settings.ts');
  assert.match(ui, /key: 'scholar\.variantsAhead', label: 'Write new versions of questions ahead', type: 'toggle', default: true, advanced: true/);
  assert.match(ui, /key: 'scholar\.variantsPerLine', label: 'Versions kept of one question', type: 'number', default: 8, min: 2, max: 8/);
});

test('no AI of the person’s own: Kea makes what it can itself (new numbers, a matching question the other way round) and says so; nothing is asked of the included AI', async () => {
  route = 'kea';
  const ws = profile('code');
  for (const id of [C1, C2, C4]) await Q.ensure(CODE, MAP, conceptOf(id), { ws });
  const made = calls.length;
  assert.equal(Q.variantsBy(CODE), 'code');
  const num = savedFile(ws, C2).questions[0];
  const match = savedFile(ws, C4).questions[0];
  const mc = savedFile(ws, C1).questions[0];
  answer([num.id, match.id, mc.id]);
  // The calculation: new numbers at once, its answer computed.
  const n = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C2, id: num.id, ws });
  assert.ok(n.question && !n.more);
  assert.notEqual(n.question.q, num.q);
  assert.ok(Math.abs(n.question.answer - worked(n.question.calc)) <= 0.001 * n.question.answer);
  assert.deepEqual(lineOf(ws, C2, 'm3').map((q) => [q.by || '', q.kind || '', q.use || '']), [['', '', ''], ['code', 'numbers', 'practice'], ['code', 'numbers', 'test']]);
  // The matching question: the other way round.
  const m = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C4, id: match.id, ws });
  assert.equal(m.question.q, 'Match each meaning with its term.');
  // The choice question has no version Kea can make: the line has only its one question.
  assert.deepEqual(await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: mc.id, ws }), { none: true });
  assert.equal(calls.length, made, 'no call');
  // With an AI of the person's own, a calculation's new numbers are still made by Kea (free, and checked by code).
  route = 'key';
  const ws2 = profile('code2');
  const c2 = await Q.ensure(CODE, MAP, conceptOf(C2), { ws: ws2 });
  const at = calls.length;
  answer([c2.questions[0].id]);
  const again = await nextOf(ws2, C2, c2.questions[0].id);
  assert.equal(again.question.spare, true);
  assert.equal(calls.length, at);
  // "Write new versions of questions ahead" off: the same as no AI.
  settings['scholar.variantsAhead'] = false;
  assert.equal(Q.variantsBy(CODE), 'code');
  // The Study page says it in one line, only then.
  const hub = read('packs/school/ui/StudyHub.tsx');
  assert.match(hub, /setOwnVersions\(!!r\?\.concept && r\.variants === 'code'\)/);
  assert.match(hub, /\{!empty && ownVersions && <p className="muted hub-versions-note">New versions of questions are made by Kea itself here \(new numbers, sides swapped\)\./);
  assert.match(read('packs/school/main/index.cjs'), /return code \? \{ concept: true, variants: questions\.variantsBy\(code\) \} : \{ concept: false \};/);
});

// ---------- 5. Rounds and tests ----------
test('a round asks one question a line; a test asks the version kept for tests, never what practice showed, and the next test asks another', async () => {
  const ws = profile('rounds');
  for (const id of [C1, C3]) await Q.ensure(CODE, MAP, conceptOf(id), { ws });
  const first = Q.forClass(CODE, { ws });
  assert.deepEqual(first.map((q) => q.line), ['m1', 'm2', 'm4']);
  assert.deepEqual(first.map((q) => q.slot), [`${C1}|m1`, `${C1}|m2`, `${C3}|m4`]);
  // Round 1 answered; the reserves fill.
  answer(first.map((q) => q.k));
  await Q.answered({ code: CODE, ids: first.map((q) => q.k), ws });
  // Round 2: one question a line still, each a version not seen, none of them a test version.
  const second = Q.forClass(CODE, { ws });
  assert.deepEqual(second.map((q) => q.line), ['m1', 'm2', 'm4']);
  for (const [i, q] of second.entries()) {
    assert.notEqual(q.k, first[i].k);
    assert.deepEqual([q.spare, q.use], [true, 'practice']);
    assert.ok(q.also.includes(first[i].k), 'the line’s other versions are named, so a question asked for by key finds its line');
    assert.ok(!('how' in q) && !('by' in q) && !('retired' in q), 'what Kea keeps for itself stays in the file');
  }
  // The Study page: one row a line, with the line's history.
  const pool = Q.pool(CODE, [], { ws });
  assert.deepEqual(pool.map((p) => [p.k, p.seen]), second.map((q) => [q.k, 1]));
  // The stream's history is the line's, under the key of the version it asks.
  const set = Q.streamSet('c1', CODE, { ws });
  assert.deepEqual(set.questions.map((q) => q.k), second.map((q) => q.k));
  assert.equal(set.history[second[0].k].seen, 1);
  // A Practice test: the versions written for tests, which practice has never shown.
  const t1 = Q.streamSet('c1', CODE, { ws, use: 'test' }).questions;
  assert.deepEqual(t1.map((q) => q.use), ['test', 'test', 'test']);
  const shown = new Set([...first, ...second].map((q) => q.k));
  assert.ok(t1.every((q) => !shown.has(q.k)));
  // The test is taken (a quiz); its lines get new test versions; the next test asks none of the first one's questions.
  answer(t1.map((q) => [q.k, true]), 'quiz-1');
  await Q.answered({ code: CODE, ids: t1.map((q) => q.k), ws });
  const t2 = Q.streamSet('c1', CODE, { ws, use: 'test' }).questions;
  assert.deepEqual(t2.map((q) => q.line), ['m1', 'm2', 'm4']);
  assert.ok(t2.every((q) => !t1.some((x) => x.k === q.k)), 'no question of the last test');
  assert.deepEqual(t2.map((q) => q.use), ['test', 'test', 'test']);
  // With writing off and every version seen, a test still never asks what the line's last test asked.
  settings['scholar.variantsAhead'] = false;
  answer(t2.map((q) => [q.k, true]), 'quiz-2');
  const t3 = Q.streamSet('c1', CODE, { ws, use: 'test' }).questions;
  assert.ok(t3.every((q) => !t2.some((x) => x.k === q.k)));
  // Practice never gets a test version, even when it has seen all of its own.
  const p = Q.forClass(CODE, { ws });
  assert.ok(p.every((q) => q.use !== 'test'));
  // In the app: the Practice test reads the test picks, and a past test's review opens the versions it asked.
  const pt = read('packs/school/ui/PracticeTest.tsx');
  assert.match(pt, /api\.scholar\.questionsFor\(\{ courseId: scope\.courseId, use: 'test' \}\)/);
  assert.match(pt, /api\.scholar\.questionsFor!\(\{ courseId: scope\.courseId, keys \}\)/);
  assert.match(read('packs/school/main/index.cjs'), /if \(Array\.isArray\(req\?\.keys\)\) return \{ concept: true, questions: questions\.byKeys\(code, strings\(req\.keys\)\) \};/);
});

test('the Study stream: the next version takes its line’s place, so a miss comes back as a different question and the next round asks different ones', () => {
  const item = (k, slot, chapter = 'Chapter 7') => ({ k, slot, type: 'mc', chapter, topic: 'T', section: 'T' });
  const items = [item('a0', 'L1'), item('b0', 'L2'), item('c0', 'L3'), item('d0', 'L4'), item('e0', 'L5')];
  const q = createQueue(items, {}, { rand: () => 0.5, missGap: 2 });
  const served = [];
  const serve = () => {
    const s = q.next();
    served.push(s.item.k);
    return s;
  };
  // A miss on the first card; its line's next version arrives before the miss comes back.
  const s1 = serve();
  q.answer(s1, false);
  assert.equal(q.swap(item(`${s1.item.k[0]}1`, s1.item.slot)), true);
  const missed = s1.item.k;
  const other = `${missed[0]}1`;
  let back = null;
  for (let i = 0; i < 6 && !back; i++) {
    const s = serve();
    if (s.item.slot === s1.item.slot) back = s;
    else q.answer(s, true);
  }
  assert.ok(back, 'the missed line comes back');
  assert.equal(back.relearn, true);
  assert.equal(back.item.k, other, 'as the other version, not the question missed');
  q.answer(back, true);
  // The round ends when every line has been asked: the swap added no line.
  while (!q.roundDone()) q.answer(serve(), true);
  assert.equal(q.progress().total, 5);
  assert.ok(!served.slice(1).includes(missed), 'the missed question is not asked again this round');
  // Next round: each line swapped to its next version asks that one.
  for (const it of items) q.swap(item(`${it.k[0]}2`, it.slot));
  q.newRound();
  const round2 = [];
  while (!q.roundDone()) {
    const s = q.next();
    round2.push(s.item.k);
    q.answer(s, true);
  }
  assert.deepEqual([...round2].sort(), ['a2', 'b2', 'c2', 'd2', 'e2']);
  // A version whose line isn't in the stream is left out; the same version again changes nothing.
  assert.equal(q.swap(item('z1', 'L9')), false);
  assert.equal(q.swap(item('a2', 'L1')), false);
  // Questions with no place of their own (the phone, saved sets) work as before: each is its own place.
  const plain = createQueue([{ k: 'x', type: 'mc', chapter: 'c' }, { k: 'y', type: 'mc', chapter: 'c' }], {}, { rand: () => 0.5 });
  const p1 = plain.next();
  plain.answer(p1, true);
  assert.notEqual(plain.next().item.k, p1.item.k);
});

// ---------- 6. Mastery ----------
test('mastery is by concept and line: a version answered right in a quiz masters its line', async () => {
  const ws = profile('mastery');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  const state = () => CS.forClass(CODE, { ws, attempts: saved() }).chapters[CHAPTER].concepts.find((c) => c.id === C1).state;
  assert.equal(state(), 'n');
  answer(questions.map((q) => [q.id, false]), 'p-1');
  await Q.answered({ code: CODE, ids: questions.map((q) => q.id), ws });
  assert.equal(state(), 'l');
  // The quiz asks the versions kept for tests: both right, and the concept is Mastered though its first questions never were.
  const quiz = Q.streamSet('c1', CODE, { ws, use: 'test' }).questions.filter((q) => q.conceptId === C1);
  assert.deepEqual(quiz.map((q) => q.use), ['test', 'test']);
  answer([[quiz[0].k, true]], 'quiz-1');
  assert.equal(state(), 'l', 'one line of two');
  answer([[quiz[1].k, true]], 'quiz-1');
  assert.equal(state(), 'm');
  // A version missed in a later quiz: its line, and so the concept, is Learning again.
  await Q.answered({ code: CODE, ids: quiz.map((q) => q.k), ws });
  const quiz2 = Q.streamSet('c1', CODE, { ws, use: 'test' }).questions.filter((q) => q.conceptId === C1);
  answer([[quiz2[0].k, false]], 'quiz-2');
  assert.equal(state(), 'l');
  // Practice on a version never masters.
  const p = Q.forClass(CODE, { ws }).find((q) => q.line === 'm1');
  answer([[p.k, true]], 'p-9');
  assert.equal(state(), 'l');
});

test('answered versions are never deleted: a failed test’s review reopens the version it asked, even after the line is reworded', async () => {
  const ws = profile('review');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  answer(questions.map((q) => q.id));
  await Q.answered({ code: CODE, ids: questions.map((q) => q.id), ws });
  const quiz = Q.streamSet('c1', CODE, { ws, use: 'test' }).questions;
  const missed = quiz[0];
  assert.equal(missed.use, 'test');
  answer([[missed.k, false], [quiz[1].k, true]], 'quiz-1');
  const unanswered = lineOf(ws, C1, 'm1').filter((q) => q.spare && q.id !== missed.k).map((q) => q.id);
  assert.ok(unanswered.length >= 1);
  // The review opens it by its key, with its own words.
  assert.deepEqual(Q.byKeys(CODE, [missed.k], { ws }).map((q) => [q.k, q.q]), [[missed.k, missed.q]]);
  // The teacher rewords the line: its question is written again; the answered version is kept (retired), the
  // unanswered ones go.
  const map2 = JSON.parse(JSON.stringify(MAP));
  map2.lines[0].text = 'Predict the direction a reaction shifts when a product is removed';
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map2);
  Q._test.checked.clear();
  const again = await Q.ensure(CODE, map2, conceptOf(C1, map2), { ws });
  assert.equal(again.wrote, true);
  const now = savedFile(ws, C1).questions;
  const kept = now.find((q) => q.id === missed.k);
  assert.ok(kept, 'the answered version is still in the file');
  assert.equal(kept.retired, true);
  for (const id of unanswered) assert.ok(!now.some((q) => q.id === id), 'an unanswered version of the old wording is gone');
  assert.ok(now.filter((q) => q.line === 'm2' && q.spare).length >= 1, 'the other line’s versions are untouched');
  // The review still opens it, though no round or test will ask it again.
  assert.deepEqual(Q.byKeys(CODE, [missed.k], { ws }).map((q) => q.q), [missed.q]);
  assert.ok(!Q.forClass(CODE, { ws }).some((q) => q.k === missed.k));
  assert.ok(!Q.streamSet('c1', CODE, { ws, use: 'test' }).questions.some((q) => q.k === missed.k));
  // And its answer still counts for its line (the line's id is the same).
  assert.equal(CS.forClass(CODE, { ws, attempts: saved() }).chapters[CHAPTER].concepts.find((c) => c.id === C1).state, 'l');
  // Its number is never given to a new question: a later version has no one else's history.
  answer([again.questions.find((q) => q.line === 'm1').id]);
  await Q.reserve(CODE, map2, conceptOf(C1, map2), { ws });
  const ids = savedFile(ws, C1).questions.filter((q) => q.line === 'm1').map((q) => q.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(missed.k));
});

test('“Count it as right” carries to the line’s versions with the same answer, and to versions written later', async () => {
  const ws = profile('count');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C3), { ws });
  const q = questions[0];
  // Versions of the blank: one with the same answer ("rates"), one with another ("speeds").
  reply = (p) => {
    const asked = versionsAsked(p);
    if (!asked.length) return auto(p);
    return { questions: [{ ...blankq(asked[0].id), q: 'In a closed vessel at equilibrium, the two opposing ____ match.', text: 'Rates', accept: [], how: 'another case' }, { ...blankq(asked[1].id), q: 'A zv sealed flask has matching forward and reverse ____ once it settles.', text: 'speeds', accept: [], how: 'another case' }] };
  };
  answer([q.id]);
  await Q.reserve(CODE, MAP, conceptOf(C3), { ws });
  const [same, other] = lineOf(ws, C3, 'm4').filter((x) => x.spare);
  assert.deepEqual([same.answer, other.answer], ['Rates', 'speeds']);
  assert.equal(typedRight(same, 'velocities'), false);
  Q.countRight({ code: CODE, conceptId: C3, id: q.id, wording: 'velocities', ws });
  const after1 = lineOf(ws, C3, 'm4');
  assert.equal(typedRight(after1.find((x) => x.id === q.id), 'velocities'), true);
  assert.equal(typedRight(after1.find((x) => x.id === same.id), 'velocities'), true, 'the version with the same answer');
  assert.equal(typedRight(after1.find((x) => x.id === other.id), 'velocities'), false, 'never onto another answer');
  assert.deepEqual(savedFile(ws, C3).counted.map((c) => [c.id, c.line, c.wording]), [[q.id, 'm4', 'velocities']]);
  // A version written after the wording was counted takes it too.
  reply = (p) => ({ questions: versionsAsked(p).map((v) => ({ ...blankq(v.id), q: 'Once a reversible reaction settles, its two ____ no longer differ.', text: 'rates', accept: [], how: 'another case' })) });
  answer([same.id]);
  await Q.reserve(CODE, MAP, conceptOf(C3), { ws });
  const later = lineOf(ws, C3, 'm4').find((x) => x.v === 3);
  assert.ok(later);
  assert.equal(typedRight(later, 'Velocities'), true);
});

test('a lesson’s check question that matches a version not yet seen retires that version; one already answered stays', async () => {
  const ws = profile('lesson');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  answer([questions[0].id]);
  await Q.reserve(CODE, MAP, conceptOf(C1), { ws });
  const [v1, v2] = lineOf(ws, C1, 'm1').filter((q) => q.spare);
  // The lesson writes a check question that is v2 over again: v2 was never seen, so it goes and the lesson's stands.
  assert.equal(!!Q.repeatsPractice(v2.q, 'mc', CODE, C1, { ws }), false);
  assert.ok(!lineOf(ws, C1, 'm1').some((q) => q.id === v2.id));
  // One the student has answered is practice they have done: the lesson's question is the repeat.
  answer([v1.id]);
  assert.equal(!!Q.repeatsPractice(v1.q, 'mc', CODE, C1, { ws }), true);
  assert.ok(lineOf(ws, C1, 'm1').some((q) => q.id === v1.id));
  // The stems a lesson is told to stay clear of: each line's first question and the versions answered.
  const stems = Q.practiceStems(CODE, C1, { ws });
  assert.ok(stems.some((s) => s.q === questions[0].q) && stems.some((s) => s.q === v1.q));
});

// ---------- 7. Other computers, older Kea, the phone ----------
/** A question's id as Kea 0.218 works it out, and the places it lists for a class the student made (variants 0 to 3). */
const oldId = (conceptId, line, v) => `q${crypto.createHash('sha256').update(`${conceptId}|${line}|${v}`).digest('hex').slice(0, 15)}`;
test('a class the student made: versions stay within the places an older Kea counts answers for, until every computer is on a Kea with variants', async () => {
  made = true;
  wide = false;
  const map = { ...MAP, source: 'outline', lines: [], covers: {}, concepts: MAP.concepts.map((x) => ({ ...x, types: ['explain', 'apply'] })) };
  const ws = profile('made', { map });
  const c = conceptOf(C1, map);
  const r = await Q.ensure(CODE, map, c, { ws });
  assert.deepEqual(r.questions.map((q) => q.id), [oldId(C1, 'explain', 0), oldId(C1, 'apply', 0)], 'the same ids as before');
  assert.equal(Q.maxVariant(CODE), 3);
  let last = r.questions[0].id;
  for (let i = 0; i < 12; i++) {
    answer([last]);
    last = (await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: last, wait: true, ws })).question.k;
  }
  // Every question of the line is at a place the older Kea lists (its overlay: variants 0 to 3), so an answer given
  // here counts on the other computer.
  const known = new Set([0, 1, 2, 3].map((v) => oldId(C1, 'explain', v)));
  const line = savedFile(ws, C1).questions.filter((q) => q.line === 'explain');
  assert.equal(line.length, 4);
  assert.ok(line.every((q) => known.has(q.id)));
  // Every computer on a Kea with variants: the full 8.
  wide = true;
  assert.equal(Q.maxVariant(CODE), 7);
  for (let i = 0; i < 12; i++) {
    answer([last]);
    last = (await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: last, wait: true, ws })).question.k;
  }
  assert.equal(savedFile(ws, C1).questions.filter((q) => q.line === 'explain').length, 8);
  // This Kea's own list covers all eight (madeStudy.cjs overlay), so the answers count here.
  assert.match(read('packs/school/main/madeStudy.cjs'), /for \(let v = 0; v <= Q\.MAX_VARIANT; v\+\+\) out\.set\(Q\.idFor\(c\.id, line, v\)/);
  assert.equal(Q.idFor(C1, 'explain', 7), oldId(C1, 'explain', 7));
  // A real class is never held back: an older Kea places its answers by the saved questions, whatever their numbers.
  made = false;
  wide = false;
  assert.equal(Q.maxVariant(CODE), 7);
});

test('each computer says on its card how many places it counts; versions past the old four wait for every computer seen in the last 30 days', () => {
  const D2 = require('../../main/devices.cjs');
  const folder = path.join(dir, 'Devices-range');
  fs.mkdirSync(path.join(folder, 'devices'), { recursive: true });
  const card = (id, extra) => fs.writeFileSync(path.join(folder, 'devices', `${id}.json`), JSON.stringify({ id, name: id, ...extra }));
  const recent = new Date(Date.now() - 2 * 86400e3).toISOString();
  const old = new Date(Date.now() - 45 * 86400e3).toISOString();
  card('me', { version: '0.219.0', variants: 8, at: recent });
  assert.equal(D2.variantRange(folder, 'me'), true, 'only this computer');
  // Another computer on an older Kea (its card has no such line), used this week: wait.
  card('laptop', { version: '0.218.0', at: recent });
  assert.equal(D2.variantRange(folder, 'me'), false);
  // It updates: its card says 8.
  card('laptop', { version: '0.219.0', variants: 8, at: recent });
  assert.equal(D2.variantRange(folder, 'me'), true);
  // An old computer not seen for 45 days doesn't hold the others back.
  card('attic', { version: '0.200.0', at: old });
  assert.equal(D2.variantRange(folder, 'me'), true);
  assert.equal(D2.variantRange(null, 'me'), true, 'no shared folder: one computer');
  assert.match(read('packs/school/main/devices.cjs'), /const card = \{ id: me\(\), name: myName\(\), version: app\.getVersion\(\), variants: VARIANTS,/);
});

test('saved questions stay usable after the update: the prompt’s id is unchanged, an older file loads with no call, and an older spare is one of its line’s versions', async () => {
  assert.equal(P.PROMPT_ID, 'questions-2026-12-c');
  assert.equal(Q.PROMPT_ID, 'questions-2026-12-c');
  assert.notEqual(P.VARIANT_ID, P.PROMPT_ID);
  // The main prompt is as it was: nothing about variants in the instructions every question call sends.
  assert.ok(!/variant|new version/i.test(P.SYSTEM));
  const ws = profile('older');
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  // The file as Kea 0.218 left it: a spare written after a miss has no number, use or "how".
  const file = savedFile(ws, C1);
  const spare = { ...Q._test.finish(Q._test.toSlim({ ...mcq('M1') }, [{ id: 'M1', line: 'm1' }]), C1, 1), spare: true };
  assert.equal(spare.id, oldId(C1, 'm1', 1));
  lib.writeJson(Q.questionFile(CODE, C1, ws), { ...file, questions: [...file.questions, spare], spares: { m1: 1 } });
  Q._test.checked.clear();
  const made = calls.length;
  const again = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(again.wrote, false);
  assert.equal(calls.length, made, 'nothing is written again');
  assert.deepEqual(again.questions.filter((q) => !q.spare).map((q) => q.id), r.questions.map((q) => q.id));
  // The older spare takes its turn as a practice version; a new version is numbered past it.
  answer([r.questions[0].id]);
  const next = await nextOf(ws, C1, r.questions[0].id);
  assert.equal(next.question.k, spare.id);
  const line = lineOf(ws, C1, 'm1');
  assert.equal(new Set(line.map((q) => q.id)).size, line.length);
  assert.ok(line.some((q) => q.id === oldId(C1, 'm1', 2) && q.use === 'test'));
  // What an older Kea reads from the shared file: the same prompt id, every question whole, versions marked `spare`
  // (it asks a spare only once it has been answered).
  const now = savedFile(ws, C1);
  assert.equal(now.promptId, 'questions-2026-12-c');
  for (const q of now.questions) assert.ok(q.id && q.q && q.line && q.type && (q.spare === true || !('spare' in q)));
  assert.ok(now.questions.filter((q) => q.v).every((q) => q.spare === true));
});

test('the phone feed keeps one question a line and doesn’t change when versions are written, only when the student answers', async () => {
  const ws = profile('phone');
  for (const id of [C1, C2, C3]) await Q.ensure(CODE, MAP, conceptOf(id), { ws });
  const before = JSON.stringify(Q.phoneFiles({ ws }));
  const feed = Q.phoneFiles({ ws })[`concepts/${CODE}.json`];
  assert.deepEqual(feed.questions.map((q) => q.line), ['m1', 'm2', 'm3', 'm4']);
  // Versions are written for a test coming up (every line, nothing answered yet): the feed is the same, byte for byte.
  for (const id of [C1, C2, C3]) await Q.reserve(CODE, MAP, conceptOf(id), { ws, force: true });
  assert.ok(savedFile(ws, C1).questions.some((q) => q.spare));
  assert.equal(JSON.stringify(Q.phoneFiles({ ws })), before);
  // Nothing of the place bookkeeping goes to the phone.
  for (const q of feed.questions) assert.ok(!('slot' in q) && !('also' in q) && !('how' in q) && !('by' in q));
  // After an answer the line's next version is the one sent: still one a line.
  answer([feed.questions[0].k]);
  await Q.answered({ code: CODE, ids: [feed.questions[0].k], ws });
  const after2 = Q.phoneFiles({ ws })[`concepts/${CODE}.json`];
  assert.deepEqual(after2.questions.map((q) => q.line), ['m1', 'm2', 'm3', 'm4']);
  assert.notEqual(after2.questions[0].k, feed.questions[0].k);
  assert.deepEqual(after2.questions.slice(1), feed.questions.slice(1));
});

test('a computer that only reads writes nothing and asks the one that writes; offline nothing is asked', async () => {
  const ws = profile('reader');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  answer([questions[0].id]);
  const at = calls.length;
  const askedOf = [];
  D.follower = () => true;
  D.askPrimary = (req) => askedOf.push(req);
  assert.deepEqual(await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: questions[0].id, ws }), { none: true });
  await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: questions[0].id, ws });
  assert.equal(calls.length, at);
  assert.deepEqual(askedOf, [{ task: 'study-ahead', req: { code: CODE, chapters: [CHAPTER] } }], 'asked once, not on every answer');
  assert.deepEqual(await Q.reserve(CODE, MAP, conceptOf(C1), { ws }), { wrote: 0, asked: 0, usage: [] });
  // The one that writes fills the reserve when asked (study-ahead → writeFor).
  D.follower = () => false;
  const r = await Q.writeFor({ code: CODE, chapters: [CHAPTER], ws });
  assert.ok(r.wrote >= 1);
  assert.ok(lineOf(ws, C1, 'm1').some((q) => q.spare));
  // Offline: what is saved is still asked, nothing is written.
  online = false;
  const before = calls.length;
  answer([lineOf(ws, C1, 'm1').find((q) => q.v === 1).id]);
  await Q.reserve(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, before);
});

test('a version that fails Kea’s checks is asked for once more, then dropped: the line keeps what it has', async () => {
  const ws = profile('bad');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  answer([questions[0].id]);
  // The model returns the original over again, twice, for the practice version; a good one for the test version.
  const copy = (id) => ({ ...blankFields, line: id, type: 'mc', q: questions[0].q, choices: questions[0].choices, answer: questions[0].answer, how: 'another case' });
  reply = (p, n) => (versionsAsked(p).length && n === 2 ? { questions: [copy('V1'), { ...mcq('V2'), how: 'another case' }] } : n === 3 ? { questions: [{ n: 1, question: copy('V1') }] } : auto(p));
  const r = await Q.reserve(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 3, 'one revision');
  assert.deepEqual([r.wrote, r.asked], [1, 2]);
  assert.match(tallied.at(-1).meta.reason, /^variant:revision:Q11/);
  assert.deepEqual(lineOf(ws, C1, 'm1').map((q) => [q.v || 0, q.use || '']), [[0, ''], [2, 'test']]);
  assert.ok(savedFile(ws, C1).dropped.some((d) => d.variant && d.rules.includes('Q11')));
  assert.ok(logs.some((l) => /^Variants .*dropped, /.test(l)));
});
