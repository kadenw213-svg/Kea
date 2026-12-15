// Fast lessons (Kea 0.176): a new lesson opens on idea 1 while the rest is still being written.
// lesson.cjs streams the lesson; lessonParts.cjs reads it as it arrives (partialJson.cjs), checks each part by itself
// (lessonChecks.checkPart) and hands the passing ones to the tutor. A part that fails waits for the revision; a part
// once shown is never changed; what is saved and what is sent to the class's lesson store are as before (phaseD).
// The AI is a stand-in that writes the lesson a few hundred characters at a time.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stepsOf, stepOpen, reach, clampStep, stepPart } from '../../src/lib/tutorSteps.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-lessonfast-test-'));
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
const Parts = require('../../electron/scholar/lessonParts.cjs');
const PJ = require('../../electron/scholar/partialJson.cjs');
const D = L._test.deps;

// ---------- The fixture class of phaseD: CHE1011, Chapter 7 ----------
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
  ],
  mustKnow: [CONCEPT],
  lines: [
    { id: 'm1', text: 'Predict the direction a reaction shifts when a reactant concentration changes', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm2', text: 'Predict the shift when temperature changes for exothermic reactions', from: 'study guide', source: 'Exam 2 guide' },
  ],
  covers: { [CONCEPT]: ['m1', 'm2'] },
};
function profile(name) {
  const ws = path.join(dir, name);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', CODE), { recursive: true });
  fs.writeFileSync(path.join(ws, 'data', 'downloads', CODE, 'slides.txt'), SLIDES);
  lib.writeJson(lib.indexFile(CODE, ws), { version: lib.VERSION, updated: null, files: [{ key: 'content:1', title: 'Chapter 7 slides', kind: 'slides', chapter: CHAPTER, url: 'https://learn.school.edu/d2l/le/content/48213/viewContent/991/View', path: `downloads/${CODE}/slides.pptx`, text: `data/downloads/${CODE}/slides.txt`, chars: SLIDES.length }] });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), MAP);
  return ws;
}

// ---------- A lesson that passes every check (the same one whatever the test: no counter in its words) ----------
const filler = (n, tag) => Array.from({ length: n }, (_x, i) => `${tag}w${i}`).join(' ');
const mc = (tag) => ({ type: 'mc', q: `A ${tag} flask sits at balance and one thing changes; what happens next?`, choices: [`${tag} alpha goes one way`, `${tag} beta goes other way`, `${tag} gamma stays as before`, `${tag} delta stops at once`], answer: 0, feedback: [`Because ${tag} one.`, `That would hold if ${tag} two.`, `That would hold if ${tag} three.`, `That would hold if ${tag} four.`], value: 0, tolerance: 0, unit: '', calc: '', right: '', miss: '' });
const idea = (n, covers, says, tag = `i${n}`) => ({
  heading: `Idea ${n}`,
  reading: `${says.map((s) => `${s}.`).join(' ')} ${filler(120, `${tag}r`)}`,
  check: mc(`${tag}c`),
  again: `Picture it another way. ${filler(60, `${tag}a`)}`,
  retry: mc(`${tag}x`),
  figure: { search: '', caption: '', parts: [] },
  draw: '',
  meta: { covers, tested: covers, says: covers.map((id, i) => ({ id, quote: says[i].split(' ').slice(0, 8).join(' ') })), general: [] },
});
const SAYS = ['When a reactant concentration rises the reaction shifts toward products in that direction', 'When temperature rises an exothermic reaction shifts toward reactants and the constant changes'];
function goodLesson() {
  return {
    title: 'LeChatelier',
    intro: 'A disturbed balance pushes back. It decides every shift question.',
    ideas: [idea(1, ['M1'], [SAYS[0]]), idea(2, ['M2'], [SAYS[1]]), idea(3, [], ['Nothing here is listed'])],
    whatsFor: `Chemical plants use it. ${filler(130, 'wf')}`,
    exam: {
      worked: { question: 'A sealed vessel holds a mixture at balance and more of one gas is pumped in. Which way does it shift?\nA. toward the far side\nB. toward the near side\nC. it does not shift\nD. it stops reacting', solution: `Recognise it as a shift question. ${filler(60, 'ws')}` },
      turn: {
        question: 'A warm vessel is cooled while its reaction gives off heat. Which way does it shift?\nA. toward more heat released\nB. toward less heat released\nC. toward neither side\nD. toward both sides equally',
        start: `Heat counts as something the reaction makes. ${filler(25, 'ts')}`,
        check: { type: 'mc', q: 'The last step: which way?', choices: ['toward more heat released', 'toward less heat released', 'toward neither side', 'toward both sides equally'], answer: 0, feedback: ['Cooling removes heat, so it makes more.', 'That would hold if heat were used up.', 'That would hold with no heat change.', 'That would hold if both rates rose alike.'], value: 0, tolerance: 0, unit: '', calc: '', right: '', miss: '' },
      },
    },
    deeper: [
      { heading: 'Underneath', text: `Rates explain it. ${filler(90, 'd1')}` },
      { heading: 'Where it bends', text: `Solids do not count. ${filler(90, 'd2')}` },
    ],
    meta: { kind: 'other', parts: [{ part: 'extra', ideas: [3] }], conflicts: [] },
  };
}
const ITEMS = [
  { id: 'M1', text: 'Predict the direction a reaction shifts when a reactant concentration changes' },
  { id: 'M2', text: 'Predict the shift when temperature changes for exothermic reactions' },
];
const CTX = { items: ITEMS, depth: 'medium', quote: 'lettered' };
/** A revision reply that replaces the sections given and nothing else. */
const fixOf = (o = {}) => ({ intro: { title: '', intro: '' }, ideas: [], whatsFor: '', worked: [], turn: [], deeper: [], meta: [], ...o });

// ---------- A stand-in for the AI that writes its answer a piece at a time ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls;
let replies;
let streamed; // the answers that were written piece by piece: [{ endedAt }]
let pace; // { chunk: characters a piece, delay: ms between pieces, breakAt: fail after this many characters }
let streaming; // false: the stand-in of phaseD, which gives the whole answer at the end
function fakeClient(kind, tags) {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            calls.push({ kind, tags, params, opts });
            const json = replies.length > 1 ? replies.shift() : replies[0];
            const text = JSON.stringify(json);
            const subs = [];
            const mine = { endedAt: null };
            return {
              on(ev, cb) {
                if (ev === 'text' && streaming) subs.push(cb);
              },
              response: { headers: { get: (n) => (n === 'x-kea-lesson-cache' ? 'miss' : n === 'x-kea-model' ? 'claude-opus-5-5' : null) } },
              finalMessage: async () => {
                if (streaming)
                  for (let i = 0; i < text.length; i += pace.chunk) {
                    await sleep(pace.delay);
                    if (pace.breakAt != null && i >= pace.breakAt) throw new Error('the connection dropped');
                    for (const cb of subs) cb(text.slice(i, i + pace.chunk));
                  }
                mine.endedAt = Date.now();
                streamed.push(mine);
                return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 10 } };
              },
            };
          },
        },
      },
    },
  };
}
const real = { ...D };
let online;
let logs;
beforeEach(() => {
  calls = [];
  replies = [goodLesson()];
  streamed = [];
  pace = { chunk: 300, delay: 6, breakAt: null };
  streaming = true;
  online = true;
  logs = [];
  Object.assign(D, real, {
    settings: () => ({ get: (k, d) => (k === 'study.lesson.depth' ? 'medium' : k === 'study.lesson.style' ? 'whole' : d) }),
    online: () => online,
    route: () => 'kea',
    features: async () => ['aiRelay', 'lessonStore'],
    keaClient: async (kind, tags) => fakeClient(kind, tags),
    explainKea: (e) => ({ error: String(e?.message || e) }),
    study: () => ({ questionOf: () => null, history: () => ({}), starred: () => ({}), catalog: () => [], lessons: () => [], saveLesson() {} }),
    testQuestions: () => [{ prompt: 'x', choices: [1, 2, 3, 4], chapters: [CHAPTER] }],
    drawings: async () => [],
    log: (line) => logs.push(line),
  });
});
/** Opens the lesson the way the tutor does: every part that arrives is kept, with when and whether the AI had finished. */
async function openWatched(ws, target = {}) {
  const parts = [];
  const t0 = Date.now();
  const r = await L.open({ code: CODE, chapter: CHAPTER, conceptId: CONCEPT, ws, ...target }, () => {}, (p) => parts.push({ ...JSON.parse(JSON.stringify(p)), ms: Date.now() - t0, answers: streamed.length }));
  return { r, parts, ms: Date.now() - t0 };
}

// ---------- Reading the answer while it is written ----------
test('partialJson.top: a field is handed over once, when it is whole, whatever the pieces', () => {
  const lesson = goodLesson();
  lesson.title = 'A "quoted" title with a { brace and a \\ slash';
  const text = `\`\`\`json\n${JSON.stringify(lesson, null, 1)}`;
  for (const size of [1, 7, 300]) {
    const top = PJ.top();
    const got = {};
    const order = [];
    for (let i = size; i < text.length + size; i += size) {
      const fresh = top.push(text.slice(0, i));
      for (const k of Object.keys(fresh)) order.push(k), assert.ok(!(k in got), `${k} once`);
      Object.assign(got, fresh);
    }
    assert.deepEqual(order, ['title', 'intro', 'ideas', 'whatsFor', 'exam', 'deeper', 'meta']);
    assert.deepEqual(got, lesson);
  }
  // (A half-written text or number is not a value yet.)
  const top = PJ.top();
  assert.deepEqual(top.push('{"title":"Le Chat'), {});
  assert.deepEqual(top.push('{"title":"Le Chatelier","n":12'), { title: 'Le Chatelier' });
  assert.deepEqual(top.push('{"title":"Le Chatelier","n":123,'), { n: 123 });
});

test('per-part checks: each part is checked once, by its own rules, the moment it is whole', () => {
  const lesson = goodLesson();
  const text = JSON.stringify(lesson);
  const seen = [];
  const t = Parts.tracker(CTX, { onPart: (p) => seen.push(p) });
  for (let i = 50; i < text.length + 50; i += 50) t.push(text.slice(0, i));
  assert.deepEqual(t.checked.map((c) => c.section), ['intro', 'idea:1', 'idea:2', 'idea:3', 'whatsFor', 'worked', 'turn']);
  assert.ok(t.checked.every((c) => !c.held && !c.rules.length), JSON.stringify(t.checked));

  // A part's own failures and no other's; the lesson-wide rules wait for the whole lesson.
  const bad = goodLesson();
  bad.ideas[1].reading = 'Too short to teach anything.';
  bad.ideas[1].check.choices = ['one', 'two', 'three'];
  const upTo2 = C.repair({ title: bad.title, intro: bad.intro, ideas: bad.ideas.slice(0, 2) }).lesson;
  assert.deepEqual(C.checkPart(upTo2, 'idea:1', CTX), []);
  assert.deepEqual(C.checkPart(upTo2, 'intro', CTX), []);
  const two = C.checkPart(upTo2, 'idea:2', CTX);
  for (const rule of ['L3', 'L4', 'L9', 'L25']) assert.ok(two.some((f) => f.rule === rule), `${rule} in ${two.map((f) => f.rule)}`);
  assert.ok(two.every((f) => f.section === 'idea:2'));
  // (Two ideas of a lesson still being written: "write 3 to 6" (L2) and the missing sections (L1) are not this part's.)
  const whole = C.check(upTo2, CTX).map((f) => f.rule);
  assert.ok(whole.includes('L2') && whole.includes('L1'));
  // (Idea 3 teaches no must-know item and is named in the lesson's meta, which comes last: not judged without it.)
  const upTo3 = C.repair({ title: lesson.title, intro: lesson.intro, ideas: lesson.ideas }).lesson;
  assert.deepEqual(C.checkPart(upTo3, 'idea:3', CTX), []);
  assert.ok(C.check(upTo3, CTX).some((f) => f.rule === 'L8' && f.section === 'idea:3'));
  // Choice hygiene is one of a part's own rules.
  const tell = goodLesson();
  tell.ideas[0].check.choices[0] = 'i1cc alpha goes one way and this answer runs far longer than the others do';
  assert.ok(C.checkPart(C.repair({ title: tell.title, intro: tell.intro, ideas: tell.ideas.slice(0, 1) }).lesson, 'idea:1', CTX).some((f) => f.rule === 'L14'));
});

// ---------- The first idea, before the lesson is finished ----------
test('idea 1 reaches the tutor before the answer ends, and the rest follows part by part', async () => {
  const ws = profile('early');
  const { r, parts, ms } = await openWatched(ws);
  assert.ok(r.lesson, r.error);
  assert.equal(calls.length, 1);
  const first = parts[0];
  assert.equal(first.answers, 0, 'the AI was still writing');
  assert.equal(first.writing, true);
  assert.equal(first.lesson.title, 'LeChatelier');
  assert.equal(first.lesson.intro, goodLesson().intro);
  assert.equal(first.lesson.ideas.length, 1);
  assert.equal(first.lesson.ideas[0].heading, 'Idea 1');
  assert.equal(first.more, true, 'further ideas may come');
  assert.deepEqual(first.pending, ['whatsFor', 'worked', 'turn', 'deeper']);
  assert.equal(first.concept.id, CONCEPT);
  assert.deepEqual(first.yours, []);
  // The tutor can open on it: one idea, its check in front of the student, the next step not there yet.
  const steps = stepsOf(first.lesson, {});
  assert.equal(reach(first.lesson, steps, {}, [], first.pending), 0);
  assert.equal(reach(first.lesson, steps, { c1: { shown: true } }, [], first.pending), 1, 'on to the step being written, and no further');
  // Then idea 2, idea 3, What it's for, Exam practice: each while the AI was still writing.
  const during = parts.filter((p) => p.answers === 0);
  assert.ok(during.some((p) => p.lesson.ideas.length === 3 && !p.more && p.pending.join() === 'whatsFor,worked,turn,deeper'));
  assert.ok(during.some((p) => p.pending.join() === 'deeper' && p.lesson.exam.turn.check.choices.length === 4));
  // The last one is the whole lesson, and so is the result.
  const last = parts.at(-1);
  assert.deepEqual(last.pending, []);
  assert.equal(last.more, false);
  assert.equal(last.lesson.deeper.length, 2);
  assert.deepEqual(r.lesson, last.lesson);
  assert.equal(r.writing, undefined);
  // How long: the first part against the whole lesson, and the line in the log.
  const full = streamed[0].endedAt;
  assert.ok(first.ms < ms, `${first.ms} < ${ms}`);
  const line = logs.find((l) => /first part after/.test(l));
  assert.match(line, /^Lesson CHE1011 chapter-7--le-chatelier-s-principle: first part after \d+\.\ds, full after \d+\.\ds \(0 parts held for the revision\)\.$/);
  assert.ok(full, 'the answer ended');
  console.log(`  stand-in AI (${pace.chunk} characters every ${pace.delay} ms): first part after ${first.ms} ms, whole lesson after ${ms} ms`);
});

test('a later idea that fails its checks is held, revised, and shown only once fixed', async () => {
  const ws = profile('held');
  const bad = goodLesson();
  bad.ideas[1].reading = `${SAYS[1]}. Too thin a reading.`;
  const fixed = idea(2, ['M2'], [SAYS[1]], 'fix2');
  replies = [bad, fixOf({ ideas: [{ n: 2, idea: fixed }] })];
  const { r, parts } = await openWatched(ws);
  assert.ok(r.lesson, r.error);
  assert.equal(calls.length, 2, 'one revision');
  assert.match(calls[1].tags.reason, /^revision:L25/);
  // Never shown as it was first written.
  for (const p of parts) for (const x of p.lesson.ideas) assert.ok(!x.reading.includes('Too thin a reading'), 'the failing idea was shown');
  // While the AI wrote, and while the revision ran, its step was "not there yet"; the passing parts around it were shown.
  const waiting = parts.filter((p) => p.pending.includes('idea:2'));
  assert.ok(waiting.length >= 2);
  assert.ok(waiting.some((p) => p.lesson.ideas.length === 3 && p.lesson.ideas[2].heading === 'Idea 3' && p.lesson.ideas[1].reading === ''));
  const beforeFix = parts.filter((p) => p.answers === 1);
  assert.ok(beforeFix.length >= 1, 'the whole lesson was in and the revision still running');
  assert.deepEqual(beforeFix.at(-1).pending, ['idea:2'], 'everything but the failing idea is shown before the revision');
  assert.equal(beforeFix.at(-1).lesson.deeper.length, 2);
  // The student can't walk past it: the steps stop at the part being written.
  const held = beforeFix.at(-1);
  const steps = stepsOf(held.lesson, {});
  assert.equal(reach(held.lesson, steps, { c1: { shown: true } }, [], held.pending), 1);
  assert.equal(stepOpen(held.lesson, steps[1], { c1: { shown: true }, c2: { shown: true } }, [], held.pending), false);
  // Then the fixed idea takes its place.
  const last = parts.at(-1);
  assert.deepEqual(last.pending, []);
  assert.equal(last.lesson.ideas[1].reading, fixed.reading);
  assert.equal(r.lesson.ideas[1].reading, fixed.reading);
  const saved = lib.readJson(L.lessonFile(CODE, CONCEPT, ws), null);
  assert.deepEqual(saved.shared.revised, ['idea:2']);
  assert.equal(saved.shared.lesson.ideas[1].reading, fixed.reading);
  assert.match(logs.find((l) => /first part after/.test(l)), /full after \d+\.\ds, revised after \d+\.\ds \(1 part held for the revision\)\.$/);
});

test('a part already shown is never replaced: the revision changes the saved lesson, not what the student is reading', async () => {
  const ws = profile('frozen');
  const soft = goodLesson();
  // (A soft rule on idea 1: a banned word. The lesson would be kept with it, so the opening is not held for it.)
  soft.ideas[0].reading = soft.ideas[0].reading.replace('. ', '. It is simply so. ');
  const better = idea(1, ['M1'], [SAYS[0]], 'fix1');
  replies = [soft, fixOf({ ideas: [{ n: 1, idea: better }] })];
  const { r, parts } = await openWatched(ws);
  assert.ok(r.lesson, r.error);
  assert.equal(calls.length, 2);
  assert.match(calls[1].tags.reason, /^revision:L23/);
  assert.equal(parts[0].answers, 0, 'idea 1 was shown while the AI was still writing');
  const shown = parts[0].lesson.ideas[0];
  assert.ok(shown.reading.includes('It is simply so.'));
  // The same idea 1 in every part that followed, and in the result the tutor ends on.
  for (const p of parts) assert.deepEqual(p.lesson.ideas[0], shown);
  assert.deepEqual(r.lesson.ideas[0], shown);
  for (const p of parts) assert.equal(p.lesson.title, parts[0].lesson.title);
  // The saved lesson is the revised one: it opens next time.
  const saved = lib.readJson(L.lessonFile(CODE, CONCEPT, ws), null);
  assert.equal(saved.shared.lesson.ideas[0].reading, better.reading);
  assert.deepEqual(saved.shared.revised, ['idea:1']);
  const again = await openWatched(ws);
  assert.equal(calls.length, 2, 'a saved lesson opens at once, with no call');
  assert.deepEqual(again.parts, [], 'and all at once');
  assert.equal(again.r.lesson.ideas[0].reading, better.reading);
  assert.deepEqual(again.r.lesson, saved.shared.lesson);
});

test('idea 1 failing a hard check: nothing opens until it is fixed', async () => {
  const ws = profile('hardfirst');
  const bad = goodLesson();
  bad.ideas[0].check.choices = bad.ideas[0].check.choices.slice(0, 3);
  bad.ideas[0].check.feedback = bad.ideas[0].check.feedback.slice(0, 3);
  const fixed = idea(1, ['M1'], [SAYS[0]], 'fix1');
  replies = [bad, fixOf({ ideas: [{ n: 1, idea: fixed }] })];
  const { r, parts } = await openWatched(ws);
  assert.ok(r.lesson, r.error);
  assert.match(calls[1].tags.reason, /^revision:L4/);
  // (The tutor walks the ideas in order, so idea 2 never opens ahead of idea 1.)
  assert.ok(parts.every((p) => p.answers === 2), 'nothing was shown before the revision was in');
  for (const p of parts) assert.equal(p.lesson.ideas[0].check.choices.length, 4);
  assert.equal(r.lesson.ideas[0].reading, fixed.reading);
  // (Nothing was shown early, so what the student gets is the saved lesson itself.)
  assert.deepEqual(r.lesson, lib.readJson(L.lessonFile(CODE, CONCEPT, ws), null).shared.lesson);
});

// ---------- Saved and shared as before ----------
test('the saved lesson and the shared request are the same with and without showing it early', async () => {
  const run = async (name, watch) => {
    calls = [];
    replies = [goodLesson()];
    const ws = profile(name);
    const r = watch ? (await openWatched(ws)).r : await L.open({ code: CODE, chapter: CHAPTER, conceptId: CONCEPT, ws });
    assert.ok(r.lesson, r.error);
    return { r, call: calls[0], count: calls.length, saved: lib.readJson(L.lessonFile(CODE, CONCEPT, ws), null), ws };
  };
  const early = await run('same-early', true);
  streaming = false; // (phaseD's stand-in: the whole answer at the end, and no one watching)
  const plain = await run('same-plain', false);
  assert.equal(early.count, 1);
  assert.equal(plain.count, 1);
  // The request: the same bytes, and exactly what lessonRequest says is sent (phaseD: "the same, byte for byte").
  assert.equal(JSON.stringify(early.call.params), JSON.stringify(plain.call.params));
  const input = L.inputsFor(CODE, maps.get(CODE, CHAPTER, { ws: early.ws }), MAP.concepts[0], { ws: early.ws });
  assert.equal(JSON.stringify(early.call.params), JSON.stringify(L.lessonRequest(input, early.call.params.share)));
  assert.deepEqual(Object.keys(early.call.params.share).sort(), ['classKey', 'conceptId', 'fingerprint', 'promptId']);
  assert.deepEqual(early.call.opts, { headers: { 'x-kea-strict-model': '1' } });
  assert.deepEqual(early.call.tags, plain.call.tags);
  // The saved file: the same lesson, the same fields.
  const strip = (s) => ({ ...s, shared: { ...s.shared, at: '' } });
  assert.deepEqual(strip(early.saved), strip(plain.saved));
  assert.deepEqual(Object.keys(early.saved.shared), ['promptId', 'fingerprint', 'model', 'at', 'cached', 'shared', 'lesson', 'drawings', 'soft', 'revised', 'asks']);
  assert.deepEqual(early.saved.shared.lesson, C.repair(goodLesson()).lesson);
  // What the tutor ends on has every part of the saved lesson (the answers' positions as they were shown).
  assert.equal(early.r.lesson.ideas.length, 3);
  assert.deepEqual(plain.r.lesson, plain.saved.shared.lesson);
  assert.deepEqual(early.r.lesson.deeper, early.saved.shared.lesson.deeper);
});

test('a lesson written with no one watching (written ahead, or the saved-only open) shows nothing early', async () => {
  const ws = profile('ahead');
  const parts = [];
  const r = await L.open({ code: CODE, chapter: CHAPTER, conceptId: CONCEPT, ws, ahead: true }, () => {}, (p) => parts.push(p));
  assert.ok(r.lesson, r.error);
  assert.deepEqual(parts, []);
  assert.equal(calls[0].tags.reason, 'ahead');
  const none = await L.open({ code: CODE, chapter: CHAPTER, conceptId: 'chapter-7--dynamic-equilibrium', ws, saved: true }, () => {}, (p) => parts.push(p));
  assert.equal(none.none, true);
  assert.equal(calls.length, 1);
});

test('the same lesson asked for twice while it is written: the second caller gets the parts from where they stand', async () => {
  const ws = profile('twice');
  const a = [];
  const b = [];
  const p1 = L.open({ code: CODE, chapter: CHAPTER, conceptId: CONCEPT, ws }, () => {}, (p) => a.push(p));
  while (!a.length) await sleep(2);
  const p2 = L.open({ code: CODE, chapter: CHAPTER, conceptId: CONCEPT, ws }, () => {}, (p) => b.push(p));
  await sleep(0);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls.length, 1, 'written once');
  assert.deepEqual(r1, r2);
  assert.ok(b.length >= 1);
  assert.equal(b[0].lesson.ideas[0].heading, 'Idea 1');
  assert.deepEqual(b.at(-1), a.at(-1));
});

// ---------- Offline and errors: as before ----------
test('offline, a dropped answer and a lesson that fails its checks end as they did before', async () => {
  online = false;
  const off = await openWatched(profile('offline'));
  assert.deepEqual(off.r, { error: 'Lessons need internet: Kea teaches with Claude.', offline: true });
  assert.deepEqual(off.parts, []);
  assert.equal(calls.length, 0);
  online = true;

  // The answer stops halfway (after idea 1 was shown): the same error as ever, nothing saved.
  pace.breakAt = 6000;
  const ws = profile('dropped');
  const dropped = await openWatched(ws);
  assert.equal(dropped.r.error, 'the connection dropped');
  assert.equal(dropped.r.lesson, undefined);
  assert.ok(dropped.parts.length >= 1 && dropped.parts[0].lesson.ideas[0].heading === 'Idea 1');
  assert.equal(fs.existsSync(L.lessonFile(CODE, CONCEPT, ws)), false);
  pace.breakAt = null;

  // A lesson that still fails a BLOCK rule after its one revision is not kept, shown early or not.
  const ws2 = profile('blocked');
  const bad = goodLesson();
  bad.ideas[1].meta = { covers: [], tested: [], says: [], general: [] };
  replies = [bad, fixOf()];
  calls = [];
  const blocked = await openWatched(ws2);
  assert.equal(blocked.r.error, 'Kea couldn’t write this lesson. Try again.');
  assert.equal(calls.length, 2, 'never a second revision');
  assert.equal(fs.existsSync(L.lessonFile(CODE, CONCEPT, ws2)), false);
  // (Idea 1 passed and was shown; the ideas after it were held, since the lesson's ideas as a whole had failed.)
  assert.ok(blocked.parts.length >= 1);
  assert.ok(blocked.parts.every((p) => p.writing === true));

  // An answer that isn't the lesson's shape shows nothing early and ends as before.
  replies = [{ note: 'not a lesson' }];
  const odd = await openWatched(profile('odd'));
  assert.deepEqual(odd.parts, []);
  assert.equal(odd.r.error, 'Kea couldn’t write this lesson. Try again.');
});

// ---------- The tutor ----------
test('the steps: a part still being written can be gone to and never past', () => {
  const lesson = { ...goodLesson(), ideas: [goodLesson().ideas[0], Parts.NO_IDEA, goodLesson().ideas[2]], exam: Parts.NO_EXAM, whatsFor: '' };
  const steps = stepsOf(lesson, {});
  const pending = ['idea:2', 'whatsFor', 'worked', 'turn', 'deeper'];
  assert.deepEqual(steps.map(stepPart), ['idea:1', 'idea:2', 'idea:3', 'whatsFor', 'worked', 'turn', '']);
  assert.equal(reach(lesson, steps, {}, [], pending), 0);
  const done1 = { c1: { picked: lesson.ideas[0].check.answer } };
  assert.equal(reach(lesson, steps, done1, [], pending), 1);
  assert.equal(clampStep(lesson, steps, done1, [], 5, pending), 1);
  assert.equal(stepOpen(lesson, steps[3], {}, [], pending), false, '"What it’s for" opens nothing while it is being written');
  // Once the parts are in, the steps are as they always were.
  const whole = goodLesson();
  assert.equal(reach(whole, stepsOf(whole, {}), done1, []), 1);
  assert.equal(stepOpen(whole, stepsOf(whole, {})[3], {}, []), true);
});

test('the tutor is wired for parts: the event, the waiting line, and a failed rest that keeps what was shown', () => {
  const tutor = read('src/components/scholar/Tutor.tsx');
  assert.match(tutor, /Writing the next part…/);
  assert.match(tutor, /m\.part\?\.lesson\) setRes\(\(cur\) => \(cur && !cur\.writing \? cur : m\.part!\)\)/);
  assert.match(tutor, /reach\(lesson, steps, answers, held, pending\)/);
  assert.match(tutor, /clampStep\(lesson, steps, answers, held, to, pending\)/);
  assert.match(tutor, /cur\?\.lesson && cur\.writing \? \{ \.\.\.cur, writing: false, more: false, failed:/);
  assert.doesNotMatch(tutor, /takes about a minute/);
  assert.match(read('electron/scholar/index.cjs'), /send\('scholar:lesson-event', part\?\.chunk \? \{ id: String\(id\), chunk: part\.chunk \} : \{ id: String\(id\), part \}\)/);
  // (The lesson is still Opus 5.5 at medium effort: it is faster to the first idea, not weaker.)
  const src = read('electron/scholar/lesson.cjs');
  assert.match(src, /const MODEL = OPUS;/);
  assert.match(src, /const EFFORT = 'medium';/);
  assert.match(src, /const ROOM = \{ lesson: 24000, revise: 16000, patch: 4000 \};/);
});
