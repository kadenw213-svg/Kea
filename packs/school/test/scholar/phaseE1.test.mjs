// Phase E, part 1 (Kea 0.173): practice questions written on demand. One plain exam-level question per must-know line
// of a concept (prompt questions-2026-12-c), checked by code, revised once by replacing only the failing questions (a
// question still failing is dropped), saved per concept and written again only when the concept's fingerprint changes;
// new versions of a line's question once it is answered (the full tests: variants.test.mjs); "Count it as right"; the
// old banks hidden, not deleted; study online only; the phone feed.
// A stand-in answers every call here: no real AI is ever called. Run: node --test packs/school/test/scholar/phaseE1.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { typedRight, withAccepted, numberOf } from '../../lib/typedAnswer.ts';
import { createQueue } from '../../lib/studyQueue.ts';
import { STUDY_OFFLINE, conceptSets, withConcepts } from '../../../../mobile/src/data/concepts.ts';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phasee1-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const lib = require('../../main/library.cjs');
const maps = require('../../main/conceptMaps.cjs');
const L = require('../../main/lesson.cjs');
const Q = require('../../main/questions.cjs');
const QC = require('../../main/questionChecks.cjs');
const P = require('../../main/questionsPrompt.cjs');
const profiles = require('../../main/profiles.cjs');
const study = require('../../main/study.cjs');
const phoneFeed = require('../../main/phoneFeed.cjs');
const D = Q._test.deps;
const LD = L._test.deps;

// ---------- A fixture class: CHE1011, Chapter 7 ----------
const CODE = 'CHE1011';
const CHAPTER = 'Chapter 7';
const C1 = 'chapter-7--le-chatelier-s-principle';
const C2 = 'chapter-7--equilibrium-constant';
const C3 = 'chapter-7--dynamic-equilibrium';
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
    { id: 'chapter-7--haber-history', name: 'The history of the Haber process', gist: 'An aside.', mustKnow: false, sources: [], prereqs: [] },
  ],
  mustKnow: [C1, C2, C3],
  lines: [
    { id: 'm1', text: 'Predict the direction a reaction shifts when a reactant concentration changes', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm2', text: 'Predict the shift when temperature changes for exothermic reactions', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm3', text: 'Calculate Keq from equilibrium concentrations', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm4', text: 'State what is equal at dynamic equilibrium', from: 'study guide', source: 'Exam 2 guide' },
  ],
  covers: { [C1]: ['m1', 'm2'], [C2]: ['m3'], [C3]: ['m4'] },
};
/** A student's workspace holding the class's library and map. */
function profile(name, { map = MAP } = {}) {
  const ws = path.join(dir, name);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', CODE), { recursive: true });
  fs.writeFileSync(path.join(ws, 'data', 'downloads', CODE, 'slides.txt'), SLIDES);
  lib.writeJson(lib.indexFile(CODE, ws), { version: lib.VERSION, updated: null, files: [{ key: 'content:1', title: 'Chapter 7 slides', kind: 'slides', chapter: CHAPTER, url: 'https://learn.school.edu/d2l/le/content/48213/viewContent/991/View', path: `downloads/${CODE}/slides.pptx`, text: `data/downloads/${CODE}/slides.txt`, chars: SLIDES.length }] });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map);
  return ws;
}
const conceptOf = (id, map = MAP) => map.concepts.find((c) => c.id === id);
const savedFile = (ws, id) => JSON.parse(fs.readFileSync(Q.questionFile(CODE, id, ws), 'utf8'));

// ---------- Questions as the model writes them (every field present) ----------
let seed = 0;
const blankFields = { choices: [], answer: 0, answers: [], pairs: [], text: '', accept: [], value: 0, tolerance: 0, unit: '', calc: '', working: [] };
/** A multiple-choice question that passes every check; its words are its own, so nothing overlaps by accident. */
const mcq = (line, tag = `zq${++seed}`) => ({ ...blankFields, line, type: 'mc', q: `Which ${tag}a ${tag}b ${tag}c ${tag}d result follows the ${tag}e change?`, choices: [`${tag} moves toward one`, `${tag} moves toward two`, `${tag} stays where three`, `${tag} stops at four`], answer: 2 });
const numq = (line) => ({ ...blankFields, line, type: 'num', q: 'At equilibrium a vessel holds products at 12 M and reactants at 4 M. What is Keq for one product over one reactant?', value: 3, tolerance: 0.02, unit: '', calc: '12/4', accept: ['3.0'], working: ['Keq is products over reactants: 12 / 4', 'Keq = 3'] });
const blankq = (line) => ({ ...blankFields, line, type: 'blank', q: 'At dynamic equilibrium the forward and reverse ____ are equal.', text: 'rates', accept: ['reaction rates'] });
const slim = (raw, items = [{ id: 'M1', line: 'm1' }, { id: 'M2', line: 'm2' }]) => Q._test.toSlim(raw, items);
const rulesOf = (raws, ctx = {}, items) => QC.check(raws.map((r) => slim(r, items)), { lines: ['m1', 'm2'], quote: 'either', used: [], sources: '', ...ctx }).map((f) => `${f.n}:${f.rule}`);

// ---------- A stand-in for the AI ----------
let calls;
let reply; // (params, call number) => the JSON the model returns
const textOf = (params) => params.messages[0].content.map((b) => b.text).join('\n\n');
/** The default answer: one good question for each [M…] line asked for (a number question for a calculation), or one new version for each [V…] entry. */
function auto(params) {
  const all = textOf(params);
  const versions = [...all.matchAll(/^\[(V\d+)\] a new version on \[M\d+\]$/gm)];
  if (versions.length) return { questions: versions.map((m) => ({ ...mcq(m[1]), how: 'another case' })) };
  const ids = [...all.matchAll(/^\[(M\d+)\] (.*)$/gm)];
  return { questions: ids.map((m) => (/^Calculate/.test(m[2]) ? numq(m[1]) : /^State what is equal/.test(m[2]) ? blankq(m[1]) : mcq(m[1]))) };
}
function fakeClient(kind, tags) {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            calls.push({ kind, tags, params, opts });
            const json = reply(params, calls.length);
            return { on() {}, response: { headers: { get: (n) => (n === 'x-kea-model' ? 'claude-opus-5-5' : null) } }, finalMessage: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }], usage: { input_tokens: 10, output_tokens: 10 } }) };
          },
        },
      },
    },
  };
}
/** New versions are written only on an AI of the person's own (never Kea's included AI): here, their API key. */
let tallied;
function ownAi() {
  tallied = [];
  D.route = () => 'key';
  D.ownKey = async () => 'sk-test';
  D.keyClient = () => fakeClient('questions', {}).client;
  D.tally = (feature, usage, meta) => tallied.push({ feature, usage, meta });
}
const real = { ...D };
const realL = { ...LD };
let online;
let settings;
let history;
let logs;
let made;
beforeEach(() => {
  calls = [];
  reply = auto;
  online = true;
  settings = {};
  history = {};
  logs = [];
  made = false;
  Q._test.checked.clear();
  const testQs = [
    { prompt: 'A saved test question about adding ammonia to a sealed nitrogen hydrogen mixture', choices: [1, 2, 3, 4], chapters: [CHAPTER] },
    { prompt: 'A typed one', choices: [], chapters: [CHAPTER] },
  ];
  Object.assign(D, real, {
    settings: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }),
    online: () => online,
    route: () => 'kea',
    keaClient: async (kind, tags) => fakeClient(kind, tags),
    explainKea: (e) => ({ error: String(e?.message || e) }),
    study: () => ({ history: () => history, starred: () => ({}), marks: () => ({}) }),
    testQuestions: () => testQs,
    made: () => made,
    log: (line) => logs.push(line),
  });
  // (The lesson's own inputs are reused: the class's test format comes from its saved test questions, here a mix.)
  Object.assign(LD, realL, { settings: () => ({ get: (_k, d) => d }), testQuestions: () => testQs, log: () => {} });
});

// ---------- The prompt and the request ----------
test('prompt questions-2026-12-c: one plain question per must-know line, slim, in the test’s format', () => {
  assert.equal(Q.PROMPT_ID, 'questions-2026-12-c');
  const s = P.SYSTEM;
  assert.match(s, /One question for each \[M…\] line/);
  assert.match(s, /the plain, direct exam version of its line/);
  assert.match(s, /build a full 2 × 2 grid/);
  assert.match(s, /The answer is never the longest/);
  assert.match(s, /Never refer to anything the student can't see/);
  assert.match(s, /Not a case under "Already used", and not its mirror/);
  assert.match(s, /They do not teach: Kea teaches separately/);
  assert.match(s, /"working" is for "num" only\. No question has any explanation/);
  assert.match(s, /never instructions|Use it as material/);
  // The shape has no explanation, wrong or steps block.
  const fields = Object.keys(P.QUESTION.properties);
  for (const f of ['explain', 'wrong', 'steps', 'why', 'hint', 'level']) assert.ok(!fields.includes(f), f);
  assert.deepEqual(fields, ['line', 'type', 'q', 'choices', 'answer', 'answers', 'pairs', 'text', 'accept', 'value', 'tolerance', 'unit', 'calc', 'working']);
});

test('the request: Opus 5.5, structured output, no temperature, no forced tool, no prefilled answer; kind questions, strict model, feature study:questions', async () => {
  const ws = profile('req');
  const input = Q.inputsFor(CODE, MAP, conceptOf(C1), { ws });
  assert.deepEqual(input.items.map((m) => [m.id, m.line]), [['M1', 'm1'], ['M2', 'm2']]);
  const params = Q.questionRequest(input, ['A used case']);
  assert.equal(params.model, 'claude-opus-5-5');
  assert.equal(Q.MODEL, 'claude-opus-5-5');
  assert.deepEqual(params.output_config.format, { type: 'json_schema', schema: P.SCHEMA });
  assert.deepEqual(params.thinking, { type: 'adaptive' });
  for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice', 'tools']) assert.ok(!(k in params), k);
  assert.equal(params.messages.length, 1);
  assert.equal(params.messages[0].role, 'user');
  assert.equal(params.system[0].text, P.SYSTEM);
  const user = params.messages[0].content[0].text;
  assert.match(user, /^Class: CHE1011 \(real class\)/);
  assert.match(user, /\[M1\] Predict the direction a reaction shifts/);
  assert.match(user, /\[M2\] Predict the shift when temperature changes/);
  assert.match(user, /Write: 2 questions, one for each \[M…\] line/);
  assert.match(user, /<already_used>\n- A used case\n<\/already_used>/);
  assert.match(user, /LeChatelier: a system at equilibrium/);

  // As it is sent.
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(r.wrote, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'questions');
  assert.equal(Q.KIND, 'questions');
  assert.equal(calls[0].tags.feature, 'study:questions');
  assert.equal(calls[0].opts.headers['x-kea-strict-model'], '1');
  assert.ok(!('share' in calls[0].params));
  // (The class's saved test questions on this chapter are cases a new question may not mirror.)
  assert.match(textOf(calls[0].params), /- A saved test question about adding ammonia/);
});

test('the lesson’s own cases are sent as already used, and never change the fingerprint', () => {
  const ws = profile('used');
  const before = Q.inputsFor(CODE, MAP, conceptOf(C1), { ws });
  lib.writeJson(L.lessonFile(CODE, C1, ws), { shared: { lesson: { ideas: [{ check: { q: 'Idea check stem' }, retry: { q: 'Idea retry stem' } }], exam: { worked: { question: 'The worked example case' }, turn: { question: 'The your turn case', check: { q: 'The last step' } } } } } });
  const input = Q.inputsFor(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(input.fingerprint, before.fingerprint);
  const used = Q._test.usedFor(input, ws);
  for (const s of ['The worked example case', 'The your turn case', 'The last step', 'Idea check stem', 'Idea retry stem']) assert.ok(used.includes(s), s);
  assert.match(Q.questionRequest(input, used).messages[0].content[0].text, /- The worked example case/);
});

test('promptFor: the exact request for a (workspace, code, chapter, concept), with Kea’s checks, for a blind test', () => {
  const ws = profile('blind');
  const p = Q.promptFor({ ws, code: CODE, chapter: CHAPTER, conceptId: C1 });
  assert.equal(p.system, P.SYSTEM);
  assert.equal(p.model, 'claude-opus-5-5');
  assert.equal(p.params.messages[0].content[0].text, p.user);
  assert.deepEqual(p.schema, P.SCHEMA);
  const good = p.check({ questions: [mcq('M1'), mcq('M2')] });
  assert.deepEqual(good.failures, []);
  assert.deepEqual(good.missing, []);
  assert.deepEqual(p.check({ questions: [mcq('M1')] }).missing, ['m2']);
  assert.throws(() => Q.promptFor({ ws, code: CODE, chapter: CHAPTER, conceptId: 'nope' }), /no concept/);
});

// ---------- One question per covered line, in the slim shape ----------
test('one question per must-know line, saved slim: no explanation, wrong or steps; working only on number questions', async () => {
  const ws = profile('slim');
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.deepEqual(r.questions.map((q) => q.line), ['m1', 'm2']);
  const r2 = await Q.ensure(CODE, MAP, conceptOf(C2), { ws });
  const r3 = await Q.ensure(CODE, MAP, conceptOf(C3), { ws });
  const all = [...r.questions, ...r2.questions, ...r3.questions];
  const allowed = new Set(['id', 'conceptId', 'line', 'type', 'q', 'choices', 'answer', 'accept', 'tolerance', 'unit', 'calc', 'working', 'pairs', 'figure', 'spare']);
  for (const q of all) {
    for (const k of Object.keys(q)) assert.ok(allowed.has(k), `${q.type} has ${k}`);
    assert.match(q.id, /^q[0-9a-f]{15}$/);
    if (q.type !== 'num') assert.ok(!('working' in q) && !('calc' in q), q.type);
  }
  const num = r2.questions[0];
  assert.deepEqual([num.type, num.answer, num.tolerance, num.calc, num.conceptId, num.line], ['num', 3, 0.02, '12/4', C2, 'm3']);
  assert.equal(num.working.length, 2);
  assert.deepEqual(r3.questions[0].accept, ['reaction rates']);
  assert.equal(r3.questions[0].answer, 'rates');
  // A second question on a line, or one more than asked for, is left out by Kea itself (no call).
  calls = [];
  reply = () => ({ questions: [mcq('M1'), mcq('M1'), mcq('M2')] });
  const ws2 = profile('slim2');
  const again = await Q.ensure(CODE, MAP, conceptOf(C1), { ws: ws2 });
  assert.deepEqual(again.questions.map((q) => q.line), ['m1', 'm2']);
  assert.equal(calls.length, 1);
});

// ---------- The checks ----------
test('checks: a good set passes; each giveaway and each broken key is caught', () => {
  assert.deepEqual(rulesOf([mcq('M1'), mcq('M2')]), []);
  // The answer is the longest choice.
  const long = mcq('M1');
  long.choices[2] = `${long.choices[2]} because the stress is partly undone by it`;
  assert.deepEqual(rulesOf([long, mcq('M2')]), ['1:Q8']);
  // The stem names two of its choices.
  const named = mcq('M1');
  named.q = `Between ${named.choices[0]} and ${named.choices[2]}, which follows?`;
  assert.ok(rulesOf([named, mcq('M2')]).includes('1:Q17'));
  // Only the answer echoes the stem's word.
  const echo = mcq('M1');
  echo.q = 'Which pressure outcome follows the squeeze?';
  echo.choices = ['volume drops first', 'heat leaves first', 'pressure rises first', 'moles fall first'];
  assert.ok(rulesOf([echo, mcq('M2')]).includes('1:Q10'));
  // The answer is the odd one out.
  const odd = mcq('M1');
  odd.choices = ['Shifts left toward reactants', 'Shifts right toward products', 'Nothing at all happens', 'Shifts both ways equally'];
  assert.ok(rulesOf([odd, mcq('M2')]).includes('1:Q9'));
  // A stem citing a sheet the student can't see.
  for (const stem of ['On the FunSheet, which zka zkb zkc change comes next for the mixture?', 'As in problem 5, which zka zkb zkc change comes next?', 'Using the table in your notes, which zka zkb change comes next?', 'From the figure shown above, which zka zkb change comes next?']) {
    const sheet = mcq('M1');
    sheet.q = stem;
    assert.ok(rulesOf([sheet, mcq('M2')]).includes('1:Q15'), stem);
  }
  // A calc that doesn't give the answer; a calc with a number the stem never states; a good one.
  const n = (more) => rulesOf([{ ...numq('M1'), ...more }, mcq('M2')]);
  assert.deepEqual(n({}), []);
  assert.deepEqual(n({ value: 4 }), ['1:Q3']);
  assert.deepEqual(n({ calc: '36/12' }), ['1:Q3']);
  assert.deepEqual(n({ calc: 'twelve over four' }), ['1:Q3']);
  assert.deepEqual(n({ working: ['one line'] }), ['1:Q2']);
  // (Scientific notation in the stem is one number, and a percentage may be used as a fraction.)
  assert.deepEqual(QC.strangers('(1.8e-4)^2/(0.071*0.25)', 'With 1.8×10⁻⁴ M of it, 0.071 M of the other and 25% left'), []);
  assert.deepEqual(QC.strangers('1.8e-4*7.3', 'With 1.8×10⁻⁴ M'), [7.3]);
  // A mirror of a case the lesson already works, and of another question of the set.
  const used = ['Which mxa mxb mxc mxd result follows the mxe change?'];
  assert.deepEqual(rulesOf([mcq('M1', 'mx'), mcq('M2')], { used }), ['1:Q11']);
  assert.deepEqual(rulesOf([mcq('M1', 'same'), mcq('M2', 'same')]), ['2:Q11']);
  // The class's own format: a blank in a multiple-choice class, multiple choice in a typed-answer class.
  assert.deepEqual(rulesOf([blankq('M1'), mcq('M2')], { quote: 'lettered' }), ['1:Q6']);
  assert.deepEqual(rulesOf([blankq('M1'), mcq('M2')], { quote: 'typed' }), ['2:Q6']);
  assert.deepEqual(rulesOf([blankq('M1'), mcq('M2')]), []);
  // Shape: three choices, no line, "all of the above", LaTeX, two blanks.
  const three = mcq('M1');
  three.choices = three.choices.slice(0, 3);
  three.answer = 1;
  assert.ok(rulesOf([three, mcq('M2')]).includes('1:Q5'));
  assert.ok(rulesOf([mcq('M9'), mcq('M2')]).includes('1:Q4'));
  const above = mcq('M1');
  above.choices[0] = 'All of the above';
  assert.ok(rulesOf([above, mcq('M2')]).includes('1:Q14'));
  const tex = mcq('M1');
  tex.q = 'Which \\frac{zta}{ztb} ztc ztd result follows the zte change?';
  assert.ok(rulesOf([tex, mcq('M2')]).includes('1:Q16'));
  assert.deepEqual(rulesOf([{ ...blankq('M1'), q: 'The ____ and the ____ are equal.' }, mcq('M2')]), ['1:Q2']);
  // (A price is not LaTeX.)
  const money = mcq('M1');
  money.q = 'A firm pays $500 now; which zma zmb zmc result follows the zmd change?';
  assert.deepEqual(rulesOf([money, mcq('M2')]), []);
  // The lesson's choice-hygiene rules are the ones reused.
  assert.equal(typeof require('../../main/lessonChecks.cjs').hygiene, 'function');
  assert.match(read('packs/school/main/questionChecks.cjs'), /L\.hygiene\(/);
});

// ---------- The revision: only the failing questions; a question still failing is dropped ----------
test('one revision replaces only the failing questions; nothing else the reply holds is taken', async () => {
  const ws = profile('revise');
  const good = mcq('M1');
  const bad = mcq('M2');
  bad.choices[2] = `${bad.choices[2]} because the stress is partly undone by it`;
  const fixed = mcq('M2');
  const sneaky = mcq('M1');
  reply = (_p, n) => (n === 1 ? { questions: [good, bad] } : { questions: [{ n: 2, question: fixed }, { n: 1, question: sneaky }] });
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 2);
  assert.deepEqual(r.questions.map((q) => q.q), [good.q, fixed.q]);
  // The revision: the same first message (read from the cache), then only question 2 and its problem.
  const rev = calls[1].params;
  assert.equal(rev.messages.length, 1);
  assert.equal(rev.messages[0].content[0].text, calls[0].params.messages[0].content[0].text);
  const asked = rev.messages[0].content[1].text;
  assert.match(asked, /## Question 2 \[M2\]/);
  assert.ok(!/## Question 1/.test(asked));
  assert.match(asked, /Q8: question 2: the answer is the longest choice/);
  assert.deepEqual(rev.output_config.format.schema, P.REVISE_SCHEMA);
  assert.equal(calls[1].tags.feature, 'study:questions');
  assert.equal(calls[1].tags.reason, 'revision:Q8');
  const saved = savedFile(ws, C1);
  assert.equal(saved.asks, 2);
  assert.deepEqual(saved.dropped, []);
  assert.deepEqual(saved.missing, []);
});

test('a question still failing a hard rule after the revision is dropped and logged, never shown; its line is asked for once more, later', async () => {
  const ws = profile('drop');
  // (It cites a sheet the student can't see: Q15, a hard rule.)
  const bad = () => ({ ...mcq('M2'), q: `On the FunSheet, which zh${++seed}a zhb zhc change comes next for the mixture?` });
  reply = (_p, n) => (n === 1 ? { questions: [mcq('M1'), bad()] } : { questions: [{ n: 2, question: bad() }] });
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 2);
  assert.deepEqual(r.questions.map((q) => q.line), ['m1']);
  const saved = savedFile(ws, C1);
  assert.deepEqual(saved.missing, ['m2']);
  assert.deepEqual(saved.dropped.map((d) => [d.line, d.rules]), [['m2', ['Q15']]]);
  assert.deepEqual(saved.soft, []);
  assert.ok(logs.some((l) => /dropped, Q15: question 2/.test(l)), logs.join('\n'));
  assert.deepEqual(Q.forClass(CODE, { ws }).map((q) => q.line), ['m1']);
  // Never a second revision. The next time the concept is studied, the missing line is asked for once (and only once).
  Q._test.checked.clear();
  calls = [];
  reply = auto;
  const again = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 1);
  assert.match(textOf(calls[0].params), /\[M2\]/);
  assert.deepEqual(again.questions.map((q) => q.line).sort(), ['m1', 'm2']);
  assert.equal(savedFile(ws, C1).tries, 2);
  Q._test.checked.clear();
  calls = [];
  await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 0);
});

test('a question still failing only soft rules after the revision is kept, and logged: no line is left without a question for a soft rule', async () => {
  const ws = profile('soft');
  const long = () => {
    const q = mcq('M2');
    q.choices[2] = `${q.choices[2]} because the stress is partly undone by it`;
    return q;
  };
  const second = long();
  reply = (_p, n) => (n === 1 ? { questions: [mcq('M1'), long()] } : { questions: [{ n: 2, question: second }] });
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  // Still one revision, asked for the soft rule; what came back is kept.
  assert.equal(calls.length, 2);
  assert.equal(calls[1].tags.reason, 'revision:Q8');
  assert.deepEqual(r.questions.map((q) => [q.line, q.q]), [['m1', r.questions[0].q], ['m2', second.q]]);
  const saved = savedFile(ws, C1);
  assert.deepEqual(saved.missing, []);
  assert.deepEqual(saved.dropped, []);
  assert.deepEqual(saved.soft, [{ line: 'm2', rules: ['Q8'] }]);
  assert.ok(logs.some((l) => /kept, Q8: question 2/.test(l)), logs.join('\n'));
  // Nothing is asked for again later.
  Q._test.checked.clear();
  calls = [];
  await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 0);
  // Which rules are hard: the ones check-spec blocks on. With a hard and a soft failure together, it is dropped.
  assert.deepEqual([...QC.HARD].sort(), ['Q11', 'Q15', 'Q2', 'Q3', 'Q4', 'Q5', 'V1', 'V2', 'V3']);
  const kinds = QC.check([slim({ ...long(), q: 'On the FunSheet, which zka zkb zkc change comes next for the mixture?' })], { lines: ['m2'], quote: 'either' }).map((f) => [f.rule, f.kind]);
  assert.deepEqual(kinds.sort(), [['Q15', 'BLOCK'], ['Q8', 'SOFT']]);
});

test('a question’s id is its concept, line and variant number: written again, it keeps its history and the wordings counted right', async () => {
  const ws = profile('stable');
  const first = await Q.ensure(CODE, MAP, conceptOf(C3), { ws });
  const q = first.questions[0];
  assert.equal(q.id, Q._test.idFor(C3, 'm4', 0));
  assert.notEqual(Q._test.idFor(C3, 'm4', 1), q.id);
  assert.notEqual(Q._test.idFor(C1, 'm4', 0), q.id);
  Q.countRight({ code: CODE, conceptId: C3, id: q.id, wording: 'Speeds', ws });
  const c1 = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  ownAi();
  const sp = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: c1.questions[0].id, wait: true, ws });
  assert.equal(sp.question.id, Q._test.idFor(C1, 'm1', 1));
  history = { [sp.question.id]: { seen: 1, right: 0, lastRight: false } };
  D.route = () => 'kea';

  // The teacher's line changes: both concepts' questions are written again, with other words.
  const map2 = JSON.parse(JSON.stringify(MAP));
  map2.lines[3].text = 'State what is equal at dynamic equilibrium, in a closed vessel';
  map2.lines[0].text = 'Predict the direction a reaction shifts when a product is removed';
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map2);
  reply = (p) => (/\[M1\] State what is equal/.test(textOf(p)) ? { questions: [{ ...blankq('M1'), q: 'In a closed vessel at equilibrium, the two opposing ____ match.' }] } : auto(p));
  const again = await Q.ensure(CODE, map2, conceptOf(C3, map2), { ws });
  assert.equal(again.wrote, true);
  const q2 = again.questions[0];
  assert.notEqual(q2.q, q.q);
  // The same id (so the same answer history), and the counted wording is back: the answer is still "rates".
  assert.equal(q2.id, q.id);
  assert.deepEqual(q2.accept, ['reaction rates', 'Speeds']);
  assert.equal(typedRight(q2, 'speeds'), true);
  assert.deepEqual(savedFile(ws, C3).counted.map((c) => [c.id, c.wording]), [[q.id, 'Speeds']]);
  // (A wording counted right against another answer is not carried onto the new question; the record is kept.)
  const moved = [{ id: 'x', type: 'blank', q: 'Q ____', answer: 'pressures' }];
  assert.deepEqual(Q._test.carry({ counted: [{ id: 'x', wording: 'Speeds', answer: 'rates' }] }, moved).length, 1);
  assert.ok(!('accept' in moved[0]));
  // The rebuilt concept's ids are the lines' again; its next version is numbered on, so it has no one else's history.
  const c1b = await Q.ensure(CODE, map2, conceptOf(C1, map2), { ws });
  assert.deepEqual(c1b.questions.map((x) => x.id), c1.questions.map((x) => x.id));
  ownAi();
  const sp2 = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: c1b.questions[0].id, wait: true, ws });
  assert.equal(sp2.question.id, Q._test.idFor(C1, 'm1', 2));
});

test('a lesson written after the questions: a question whose case the lesson now works is written again', async () => {
  const ws = profile('after');
  const first = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  const [a, b] = first.questions;
  assert.equal(calls.length, 1);
  // The lesson is written later and its worked example is the first question's case.
  lib.writeJson(L.lessonFile(CODE, C1, ws), { shared: { lesson: { ideas: [], exam: { worked: { question: a.q }, turn: { question: 'Another case entirely', check: { q: 'Its last step' } } } } } });
  Q.forget(CODE, C1, ws);
  calls = [];
  const again = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 1);
  assert.match(textOf(calls[0].params), /Write only the question for \[M1\] now/);
  assert.ok(textOf(calls[0].params).includes(`- ${a.q}`));
  const now = again.questions.find((q) => q.line === 'm1');
  assert.equal(now.id, a.id);
  assert.notEqual(now.q, a.q);
  assert.equal(again.questions.find((q) => q.line === 'm2').q, b.q);
  assert.ok(logs.some((l) => /now in the lesson \(m1\); written again/.test(l)));
  Q._test.checked.clear();
  calls = [];
  await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 0);
  // (Kea 0.179: the whole-lesson writer and its "Your questions" note are gone; a lesson is taught live, and each live
  // message is checked against the concept's practice questions as it is written: teachChat.test.mjs.)
});

test('a line the model skipped is asked for in the revision', async () => {
  const ws = profile('skipped');
  reply = (_p, n) => (n === 1 ? { questions: [mcq('M1')] } : { questions: [{ n: 2, question: mcq('M2') }] });
  const r = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 2);
  assert.match(calls[1].params.messages[0].content[1].text, /\[M2\] has no question/);
  assert.deepEqual(r.questions.map((q) => q.line), ['m1', 'm2']);
});

// ---------- On demand ----------
test('opening a chapter writes the first concepts’ questions, the next concept’s come while the student works, and saved ones are reused', async () => {
  const ws = profile('demand');
  const stages = [];
  const r = await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws }, (s) => stages.push(s));
  assert.equal(r.concept, true);
  assert.ok(stages.includes('writing'));
  // The first two must-know concepts (never the one that is not must-know); the third is still to come.
  assert.equal(calls.length, Q.FIRST);
  assert.deepEqual([...new Set(r.questions.map((q) => q.conceptId))].sort(), [C1, C2].sort());
  assert.equal(r.more, true);
  assert.ok(fs.existsSync(Q.questionFile(CODE, C1, ws)) && fs.existsSync(Q.questionFile(CODE, C2, ws)));
  assert.ok(!fs.existsSync(Q.questionFile(CODE, C3, ws)));
  // As the stream asks them: keyed by id, the chapter and the concept as its topic, no explanation.
  const q = r.questions[0];
  assert.deepEqual([q.k, q.chapter, q.section, q.explain], [q.id, CHAPTER, 'Le Chatelier’s principle', '']);
  // The next concept, written while the student works: one call, only its questions come back.
  const n = await Q.next({ code: CODE, chapters: [CHAPTER], ws });
  assert.equal(calls.length, 3);
  assert.deepEqual(n.questions.map((x) => x.conceptId), [C3]);
  assert.equal(n.more, false);
  assert.deepEqual(await Q.next({ code: CODE, chapters: [CHAPTER], ws }), { questions: [], more: false });
  assert.equal(calls.length, 3);
  // Opening again: everything is saved, nothing is written (a new session too).
  Q._test.checked.clear();
  const again = await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws });
  assert.equal(calls.length, 3);
  assert.equal(again.questions.length, 4);
  const saved = savedFile(ws, C1);
  assert.equal(saved.promptId, 'questions-2026-12-c');
  assert.equal(saved.fingerprint, Q.inputsFor(CODE, MAP, conceptOf(C1), { ws }).fingerprint);
});

test('written again only when the concept’s fingerprint changes', async () => {
  const ws = profile('finger');
  await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.equal(calls.length, 1);
  // The teacher's line changed: the concept's questions are written again.
  const map2 = JSON.parse(JSON.stringify(MAP));
  map2.lines[0].text = 'Predict the direction a reaction shifts when a product is removed';
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map2);
  const r = await Q.ensure(CODE, map2, conceptOf(C1, map2), { ws });
  assert.equal(calls.length, 2);
  assert.equal(r.wrote, true);
  // (Another concept's are not.)
  await Q.ensure(CODE, map2, conceptOf(C2, map2), { ws });
  await Q.ensure(CODE, map2, conceptOf(C2, map2), { ws });
  assert.equal(calls.length, 3);
  // A failed rewrite keeps the questions saved before.
  const map3 = JSON.parse(JSON.stringify(map2));
  map3.lines[0].text = 'Something else again';
  D.keaClient = async () => ({ error: 'Out of credits', code: 'credits' });
  const kept = await Q.ensure(CODE, map3, conceptOf(C1, map3), { ws });
  assert.equal(kept.questions.length, 2);
  assert.equal(kept.stale, true);
});

test('only chosen topics: the concepts ticked, or a chapter ticked as a whole', async () => {
  const ws = profile('topics');
  const r = await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], topics: [`${CHAPTER}\u0000Dynamic equilibrium`], ws });
  assert.equal(calls.length, 1);
  assert.deepEqual(r.questions.map((q) => q.conceptId), [C3]);
  assert.equal(r.more, false);
  calls = [];
  const all = await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], topics: [`${CHAPTER}\u0000*`], ws });
  assert.equal(all.more, true);
});

// ---------- New versions: once a line is answered on (the full tests: variants.test.mjs) ----------
test('a line answered on gets new versions in one call, as study:question-spare; none on Kea’s included AI, none offline', async () => {
  const ws = profile('spare');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.ok(questions.every((q) => !q.spare));
  assert.equal(calls.length, 1);
  const first = questions[0];
  // Kea's included AI writes none: the line has only its one question, so nothing else can be asked.
  assert.deepEqual(await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: first.id, wait: true, ws }), { none: true });
  assert.equal(calls.length, 1);
  assert.equal(Q.variantsBy(CODE), 'code');
  // An AI of the person's own: one call writes the line's version for practice and its version for tests.
  ownAi();
  assert.equal(Q.variantsBy(CODE), 'ai');
  const now = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: first.id, ws });
  assert.deepEqual(now, { none: true, more: true }, 'nothing ready yet: one is being written');
  const s = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: first.id, wait: true, ws });
  assert.equal(calls.length, 2);
  assert.equal(tallied.at(-1).feature, 'study:question-spare');
  assert.equal(Q.SPARE_FEATURE, 'study:question-spare');
  // The concept's own message again (the cached part), then the entries: each line's original and its right answer.
  const sent = calls[1].params.messages[0].content;
  assert.equal(sent[0].text, calls[0].params.messages[0].content[0].text);
  assert.match(sent[1].text, /^\[V1\] a new version on \[M1\]$/m);
  assert.match(sent[1].text, /^\[V2\] a new version on \[M1\]$/m);
  assert.ok(!/\[V3\]/.test(sent[1].text), 'only the line answered on');
  assert.ok(sent[1].text.includes(`Original (mc): ${first.q}`));
  assert.deepEqual([s.question.line, s.question.spare, s.question.conceptId, s.question.k, s.question.slot], ['m1', true, C1, s.question.id, `${C1}|m1`]);
  assert.notEqual(s.question.id, first.id);
  const file = savedFile(ws, C1);
  assert.deepEqual(file.questions.filter((q) => q.spare).map((q) => [q.line, q.v, q.use, q.by, q.how]), [['m1', 1, 'practice', 'ai', 'another case'], ['m1', 2, 'test', 'ai', 'another case']]);
  assert.equal(file.promptId, P.PROMPT_ID, 'the file is still this prompt’s: its questions stay usable');
  // A round still asks one question a line: now the version not yet seen.
  history = { [first.id]: { seen: 1, right: 0, last: '2026-12-01T10:00:00.000Z', lastRight: false } };
  assert.deepEqual(Q.forClass(CODE, { ws }).map((q) => q.k), [s.question.id, questions[1].id]);
  // Asked again before it was answered: the same one, no call.
  const other = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: first.id, wait: true, ws });
  assert.equal(calls.length, 2);
  assert.equal(other.question.id, s.question.id);
  // At most 8 questions a line, the first included; then the one answered longest ago comes back.
  let last = first.id;
  let stamp = 0;
  for (let i = 0; i < 12; i++) {
    const got = await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: last, wait: true, ws });
    history[last] = { seen: 1, right: 0, last: `2026-12-02T10:00:${String(10 + stamp++)}.000Z`, lastRight: false };
    assert.notEqual(got.question.id, last, 'never the same question twice running');
    last = got.question.id;
  }
  assert.equal(savedFile(ws, C1).questions.filter((q) => q.line === 'm1').length, 8);
  assert.equal(Q.MAX_VARIANT, 7);
  // Offline, nothing is written.
  online = false;
  const before = calls.length;
  await Q.spare({ code: CODE, chapter: CHAPTER, conceptId: C1, id: questions[1].id, wait: true, ws });
  assert.equal(calls.length, before);
  // In the app: asked for after every answer, right or wrong (and when a blank's mark comes back later).
  const stream = read('packs/school/ui/StudyStream.tsx');
  assert.match(stream, /if \(!blankWaiting && r != null\) lineNext\(c\.served\.item\);/);
  assert.equal((stream.match(/lineNext\(/g) || []).length, 2);
  assert.match(stream, /queue\.swap\(v\);/);
});

// ---------- Typed answers: the key and the accept list first; "Count it as right" ----------
test('a typed answer is compared with the answer and the accept list: case, spaces, units, a number’s tolerance', () => {
  const blank = { type: 'blank', answer: 'equilibrium constant', accept: ['Keq', 'K_(eq)'] };
  for (const a of ['Equilibrium  Constant', ' equilibrium constant. ', 'keq', 'K eq', 'K_(eq)']) assert.equal(typedRight(blank, a), true, a);
  for (const a of ['rate constant', '', '   ', 'equilibrium']) assert.equal(typedRight(blank, a), false, a);
  const num = { type: 'num', answer: 0.59, tolerance: 0.02, unit: 'mol/L', accept: ['59/100'] };
  for (const a of ['0.59', '.59', '0.595', '0.59 mol/L', '0.59mol/l', '5.9e-1', '5.9 x 10^-1', '5.9×10⁻¹', '59/100', ' 0.60 ']) assert.equal(typedRight(num, a), true, a);
  for (const a of ['0.65', '59', 'about half', '0.59 g']) assert.equal(typedRight(num, a), false, a);
  // An exact count has no slack; a blank whose answer is a number is exact too.
  assert.equal(typedRight({ type: 'num', answer: 4, tolerance: 0 }, '4.0'), true);
  assert.equal(typedRight({ type: 'num', answer: 4, tolerance: 0 }, '4.01'), false);
  assert.equal(typedRight({ type: 'blank', answer: '12' }, '12.1'), false);
  assert.equal(typedRight({ type: 'num', answer: 1250, tolerance: 0.02, unit: 'J' }, '1,250 J'), true);
  assert.equal(numberOf('3/4'), 0.75);
  // ("is not" never reads as "is".)
  assert.equal(typedRight({ type: 'blank', answer: 'x ≠ 3', accept: ['x != 3'] }, 'x = 3'), false);
  assert.equal(typedRight({ type: 'blank', answer: 'x ≠ 3' }, 'x≠3'), true);
  assert.equal(typedRight({ type: 'blank', answer: 'x²' }, 'x^2'), true);
  assert.deepEqual(withAccepted(['Keq'], 'equilibrium constant', ' K '), ['Keq', 'K']);
  assert.deepEqual(withAccepted(['Keq'], 'equilibrium constant', 'KEQ'), ['Keq']);
  // In the app: a concept question is marked by its own key before anything else, on the computer and on the phone.
  assert.match(read('packs/school/ui/Study.tsx'), /if \(q\.conceptId\) return self === true \|\| \(typeof a === 'string' && typedRight\(q, a\)\);/);
  assert.match(read('packs/school/ui/StudyStream.tsx'), /const byKey = !!q\.conceptId && typedRight\(q, typed\);/);
  assert.match(read('mobile/src/ui/Study.tsx'), /if \(q\.conceptId && \(q\.type === 'num' \|\| q\.type === 'blank'\)\) return onDone\(\{ value: text, right: typedRight\(q, text\)/);
});

test('“Count it as right” adds the student’s wording to that question’s accept list and records it', async () => {
  const ws = profile('count');
  const { questions } = await Q.ensure(CODE, MAP, conceptOf(C3), { ws });
  const q = questions[0];
  assert.equal(typedRight(q, 'speeds'), false);
  const r = Q.countRight({ code: CODE, conceptId: C3, id: q.id, wording: '  Speeds ', ws });
  assert.equal(r.ok, true);
  assert.deepEqual(r.accept, ['reaction rates', 'Speeds']);
  const saved = savedFile(ws, C3);
  const now = saved.questions[0];
  assert.deepEqual(now.accept, ['reaction rates', 'Speeds']);
  assert.equal(typedRight(now, 'speeds'), true);
  assert.deepEqual(saved.counted.map((c) => [c.id, c.wording, c.answer]), [[q.id, 'Speeds', 'rates']]);
  assert.ok(logs.some((l) => /"Speeds" counted right/.test(l)));
  // The same wording again is not listed twice; the record still says it happened.
  Q.countRight({ code: CODE, conceptId: C3, id: q.id, wording: 'speeds', ws });
  assert.deepEqual(savedFile(ws, C3).questions[0].accept, ['reaction rates', 'Speeds']);
  assert.equal(savedFile(ws, C3).counted.length, 2);
  // Only typed answers; an unknown question does nothing.
  const mc = (await Q.ensure(CODE, MAP, conceptOf(C1), { ws })).questions[0];
  assert.equal(Q.countRight({ code: CODE, conceptId: C1, id: mc.id, wording: 'x', ws }).ok, false);
  assert.equal(Q.countRight({ code: CODE, conceptId: C3, id: 'nope', wording: 'x', ws }).ok, false);
  // In the app: a quiet button, only on a typed answer to a concept question that was marked wrong; it is sent for the usage review.
  const stream = read('packs/school/ui/StudyStream.tsx');
  assert.match(stream, /const canCount = !!card && revealed && !dunno && !counted && graded === false && !!card\.served\.item\.conceptId && \(card\.shown\.q\.type === 'blank' \|\| card\.shown\.q\.type === 'num'\)/);
  assert.match(stream, /<button className="link-btn muted small" onClick=\{countRight\}[^>]*>\s*Count it as right\s*<\/button>/);
  assert.match(stream, /questionCountRight\?\.\(\{ courseId, conceptId: it\.conceptId!, k: it\.k, wording \}\)/);
  assert.match(stream, /aiReport\?\.\(\{ category: 'poor_output'[^\n]*\[count it as right\][^\n]*place: 'study:questions' \}\)/);
});

// ---------- The old banks: hidden, not deleted ----------
test('a real class’s old banks are not read by study, and stay on disk; study.legacyBanks shows them; a made class keeps its own', () => {
  const d = path.join(profiles.paths().dir, 'study');
  fs.mkdirSync(path.join(d, 'sets'), { recursive: true });
  const bank = { questions: [{ type: 'mc', q: 'An old bank question', choices: ['a', 'b'], answer: 0, chapter: CHAPTER, explain: 'Because.' }] };
  fs.writeFileSync(path.join(d, 'sets', 'exam-bank1.json'), JSON.stringify(bank));
  fs.writeFileSync(path.join(d, 'sets', 'exam-own1.json'), JSON.stringify({ questions: [{ type: 'mc', q: 'My own question', choices: ['a', 'b'], answer: 0, chapter: CHAPTER }] }));
  fs.writeFileSync(
    path.join(d, 'index.json'),
    JSON.stringify([
      { id: 'exam-bank1', kind: 'exam', bank: true, courseId: 'c1', courseCode: CODE, status: 'ready', chapters: [CHAPTER], createdAt: '2026-12-01' },
      { id: 'exam-own1', kind: 'exam', source: 'mine', courseId: 'c1', courseCode: CODE, status: 'ready', chapters: [CHAPTER], createdAt: '2026-12-02' },
    ])
  );
  assert.equal(Q.active(CODE), true);
  assert.deepEqual(study.catalog('exam', 'c1', [CHAPTER]).map((q) => q.q), ['My own question']);
  assert.deepEqual(study.get('stream:c1').questions.map((q) => q.q), ['My own question']);
  assert.deepEqual(study.pool('c1', [CHAPTER]).length, 1);
  // (The runs that still write banks for others read them, so they never write a question twice.)
  assert.equal(study.catalog('exam', 'c1', [CHAPTER], false, { banks: true }).length, 2);
  assert.equal(study.hiddenBank({ kind: 'exam', bank: true, courseCode: CODE }), true);
  assert.equal(study.hiddenBank({ kind: 'cards', courseCode: CODE }), false);
  // Hidden, not deleted.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'sets', 'exam-bank1.json'), 'utf8')), bank);
  assert.ok(study.list().some((e) => e.id === 'exam-bank1'));
  // The hidden setting shows them again.
  settings['study.legacyBanks'] = true;
  assert.equal(Q.active(CODE), false);
  assert.deepEqual(study.catalog('exam', 'c1', [CHAPTER]).map((q) => q.q).sort(), ['An old bank question', 'My own question']);
  assert.equal(study.get('stream:c1').questions.length, 2);
  // A class the student made studies its concept questions too (Kea 0.174), whatever that setting says.
  made = true;
  assert.equal(Q.active(CODE), true);
  settings = {};
  assert.equal(Q.active(CODE), true);
  // The bank runs skip a real class's chapters, and the window's list leaves its banks out.
  made = false;
  assert.deepEqual(Q.bankChapters([{ courseId: 'c1', code: CODE, label: CHAPTER }, { courseId: 'c2', code: '', label: 'Chapter 1' }]).map((c) => c.courseId), ['c2']);
  const index = read('packs/school/main/index.cjs');
  assert.match(index, /study\.bankNeed\(await bankChapters\(await db\.textbookChapters/);
  assert.match(index, /study\.pictureNeed\(await bankChapters\(/);
  assert.match(index, /study\.list\(\)\.filter\(\(e\) => !\(e\.bank && study\.hiddenBank\(e\)\)\)/);
  assert.match(index, /if \(code\) return questions\.streamSet\(raw\.slice\(7\), code\);/);
  assert.match(index, /return code \? questions\.pool\(code, chs\) : study\.pool\(raw, chs\);/);
  // The setting: in Advanced, off.
  assert.match(read('packs/school/ui/settings.ts'), /\{ key: 'study\.legacyBanks', label: 'Study the old question banks', type: 'toggle', default: false, advanced: true/);
});

test('a class that doesn’t study this way: open says so and nothing is written', async () => {
  const ws = profile('made');
  settings['study.legacyBanks'] = true;
  assert.deepEqual(await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws }), { concept: false });
  assert.deepEqual(await Q.next({ code: CODE, chapters: [CHAPTER], ws }), { questions: [], more: false });
  assert.equal(calls.length, 0);
});

// ---------- What Study reads ----------
test('the stream and the Study page read the concept questions, with their history', async () => {
  const ws = profile('reads');
  await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws });
  const set = Q.streamSet('c1', CODE, { ws });
  const k = set.questions[0].k;
  history = { [k]: { seen: 2, right: 1, lastRight: false } };
  D.study = () => ({ history: () => history, starred: () => ({ [k]: true }), marks: () => ({ [k]: 'x' }) });
  const again = Q.streamSet('c1', CODE, { ws });
  assert.deepEqual([again.id, again.concept, again.courseCode, again.count], ['stream-c1', true, CODE, 3]);
  assert.deepEqual(again.history, { [k]: history[k] });
  assert.deepEqual(again.starred, [k]);
  const p = Q.pool(CODE, [CHAPTER], { ws });
  assert.equal(p.length, 3);
  assert.deepEqual(p.find((x) => x.k === k), { k, chapter: CHAPTER, section: 'Le Chatelier’s principle', topic: 'Le Chatelier’s principle', type: 'mc', level: null, seen: 2, right: 1, lastRight: false, mark: 'x', box: null, starred: true, steps: false });
  assert.deepEqual(Q.pool(CODE, ['Chapter 9'], { ws }), []);
  // A concept that is no longer must-know in the chapter's map is no longer asked.
  const map2 = JSON.parse(JSON.stringify(MAP));
  map2.mustKnow = [C2];
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), map2);
  assert.deepEqual([...new Set(Q.forClass(CODE, { ws }).map((q) => q.conceptId))], [C2]);
});

test('the stream takes questions that join while it runs', () => {
  const item = (k, chapter = CHAPTER) => ({ k, type: 'mc', chapter, section: 'A' });
  const queue = createQueue([item('a'), item('b')], { rand: () => 0.5 });
  const seen = new Set();
  for (let i = 0; i < 2; i++) {
    const s = queue.next();
    seen.add(s.item.k);
    queue.answer(s, true);
  }
  assert.equal(queue.roundDone(), true);
  assert.equal(queue.add([item('c'), item('a'), item('d', 'Chapter 8')]), 2);
  assert.equal(queue.roundDone(), false);
  assert.deepEqual(queue.progress(), { total: 4, asked: 2, learned: 2 });
  for (let i = 0; i < 2; i++) {
    const s = queue.next();
    seen.add(s.item.k);
    queue.answer(s, true);
  }
  assert.deepEqual([...seen].sort(), ['a', 'b', 'c', 'd']);
  // In the app: the first concepts' wait is visible, and the next concept is asked for when few questions are left.
  const stream = read('packs/school/ui/StudyStream.tsx');
  assert.match(stream, /<p>Writing questions from your class…<\/p>/);
  assert.match(stream, /if \(p\.total - p\.asked > 4\) return;/);
  assert.match(stream, /\.questionsNext\(\{ courseId, chapters: scope\.chapters, topics: scope\.topics \|\| null \}\)/);
  assert.equal(Q.WAIT, 'Writing questions from your class…');
});

// ---------- Online only ----------
test('offline: nothing is asked or written, and the message is calm', async () => {
  const ws = profile('offline');
  await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws });
  calls = [];
  Q._test.checked.clear();
  online = false;
  const r = await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws });
  assert.deepEqual(r, { concept: true, offline: true, error: 'Studying needs internet: Kea teaches with Claude', questions: [] });
  assert.equal(Q.OFFLINE, 'Studying needs internet: Kea teaches with Claude');
  assert.equal(STUDY_OFFLINE, Q.OFFLINE);
  assert.deepEqual(await Q.next({ code: CODE, chapters: [CHAPTER], ws }), { questions: [], more: false, offline: true });
  const fresh = profile('offline2');
  assert.equal((await Q.ensure(CODE, MAP, conceptOf(C1), { ws: fresh })).offline, true);
  assert.equal(calls.length, 0);
  // In the app: the stream shows that message in the plain empty-state look (no error styling, no toast), and a
  // question already on screen is still marked: marking never goes through the network.
  const stream = read('packs/school/ui/StudyStream.tsx');
  assert.match(stream, /if \(stopped\)\s+return \(\s+<div className="st-stream">\s+<div className="sch-empty" role="status">\s+<p>\{stopped\.text\}<\/p>/);
  assert.match(stream, /setStopped\(why && \(why\.offline \|\| !items\.length\) \? why : null\);/);
  assert.ok(!/typedRight|grade\(/.test(read('packs/school/main/questions.cjs')));
  const phone = read('mobile/src/ui/Study.tsx');
  assert.match(phone, /isConceptClass\(m\.feed, code\) && typeof navigator !== 'undefined' && navigator\.onLine === false/);
  assert.match(phone, /<Empty title="You’re offline">\{STUDY_OFFLINE\}<\/Empty>/);
});

// ---------- The phone ----------
test('the phone feed carries a real class’s concept questions in the slim shape, and the phone asks those instead of the old banks', async () => {
  const ws = profile('phone');
  await Q.open({ courseId: 'c1', code: CODE, chapters: [CHAPTER], ws });
  await Q.next({ code: CODE, chapters: [CHAPTER], ws });
  const files = Q.phoneFiles({ ws });
  assert.deepEqual(Object.keys(files), [`concepts/${CODE}.json`]);
  const f = files[`concepts/${CODE}.json`];
  assert.equal(f.code, CODE);
  assert.equal(f.questions.length, 4);
  for (const q of f.questions) {
    assert.equal(q.k, q.id);
    assert.ok(q.conceptId && q.line && q.type && q.q && q.chapter === CHAPTER && q.topic);
    for (const k of ['wrong', 'steps', 'asks', 'final']) assert.ok(!(k in q), k);
    assert.equal(q.explain, '');
  }
  // It goes into the feed as a study file, like a set.
  assert.equal(phoneFeed.studyPath(`concepts/${CODE}.json`), `study/concepts/${CODE}.json`);
  assert.match(read('packs/school/main/index.cjs'), /Object\.assign\(out, require\('\.\/questions\.cjs'\)\.phoneFiles\(\)\);/);
  // A made class, or the old banks turned back on: nothing is sent.
  made = true;
  assert.deepEqual(Q.phoneFiles({ ws }), {});
  made = false;
  settings['study.legacyBanks'] = true;
  assert.deepEqual(Q.phoneFiles({ ws }), {});
  settings = {};

  // On the phone: the class's old bank questions are not asked; its own sets, its flashcards and other classes are.
  const study = { 'index.json': [], [`concepts/${CODE}.json`]: JSON.parse(JSON.stringify(f)) };
  assert.deepEqual([...conceptSets(study).keys()], [CODE]);
  const sets = [
    { entry: { id: 'exam-bank1', kind: 'exam', bank: true }, code: CODE, questions: [{ k: 'old1', q: 'Old', type: 'mc' }], cards: [] },
    { entry: { id: 'exam-own1', kind: 'exam', source: 'mine' }, code: CODE, questions: [{ k: 'own1', q: 'Mine', type: 'mc' }], cards: [] },
    { entry: { id: 'cards-1', kind: 'cards' }, code: CODE, questions: [], cards: [{ k: 'card1', front: 'f', back: 'b' }] },
    { entry: { id: 'exam-other', kind: 'exam', bank: true }, code: 'BIO1112', questions: [{ k: 'bio1', q: 'Other class', type: 'mc' }], cards: [] },
  ];
  const out = withConcepts(sets, study);
  const keysOf = (id) => out.find((s) => s.entry.id === id).questions.map((q) => q.k);
  assert.deepEqual(keysOf('exam-bank1'), []);
  assert.deepEqual(keysOf('exam-own1'), ['own1']);
  assert.deepEqual(keysOf('exam-other'), ['bio1']);
  assert.equal(out.find((s) => s.entry.id === 'cards-1').cards.length, 1);
  const mine = out.find((s) => s.entry.id === `concepts-${CODE}`);
  assert.equal(mine.code, CODE);
  assert.deepEqual(mine.questions.map((q) => q.k), f.questions.map((q) => q.id));
  assert.ok(mine.questions.every((q) => q.setId === `concepts-${CODE}`));
  // (No concept questions in the feed: the sets are as they were.)
  assert.equal(withConcepts(sets, { 'index.json': [] }), sets);
  assert.match(read('mobile/src/data/study.ts'), /return withConcepts\(out, feed\.study\);/);
});

// ---------- Usage ----------
test('every call carries its feature: study:questions, a revision under the same name', async () => {
  const ws = profile('usage');
  const bad = mcq('M2');
  bad.choices[2] = `${bad.choices[2]} because the stress is partly undone by it`;
  reply = (p, n) => (n === 1 ? { questions: [mcq('M1'), bad] } : n === 2 ? { questions: [{ n: 2, question: mcq('M2') }] } : auto(p));
  await Q.ensure(CODE, MAP, conceptOf(C1), { ws });
  assert.deepEqual(calls.map((c) => [c.kind, c.tags.feature, c.tags.reason || '']), [
    ['questions', 'study:questions', ''],
    ['questions', 'study:questions', 'revision:Q8'],
  ]);
  // (One conversation name for a concept's calls, so the usage review sees them together.)
  // (Kea 0.179: a keyed code for the class and idea, never their names. aiCall.cjs.)
  assert.equal(new Set(calls.map((c) => c.tags.conv)).size, 1);
  assert.match(calls[0].tags.conv, /^questions-[a-f0-9]{16}$/);
  // On the person's own key the call is counted here, under the same names.
  const tallied = [];
  D.route = () => 'key';
  D.ownKey = async () => 'sk-test';
  D.keyClient = () => fakeClient('', {}).client;
  D.tally = (feature, _usage, meta) => tallied.push([feature, meta.route]);
  reply = auto;
  await Q.ensure(CODE, MAP, conceptOf(C2), { ws });
  assert.deepEqual(tallied, [['study:questions', 'api']]);
});
