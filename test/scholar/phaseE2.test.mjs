// Phase E, part 2 (Kea 0.173): the bar, and the calm look.
// A real class's must-know ideas go Not started → Learning → Almost → Mastered from the saved answers
// (electron/scholar/conceptStates.cjs); red is only for a miss on a real test; the bar counts only must-know ideas.
// Also here: the save log's "Teach me this" note, the session id on a save, the words under the bar, the contrast of
// the colours this part sets, and the calm-miss rules in the styles. No AI is called.
// Run: node --test test/scholar/phaseE2.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createLog, historyFrom } from '../../src/lib/studyQueue.ts';
import { addCounts, countStates, countsLabel, countsWords, readyPct } from '../../src/lib/conceptBar.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phasee2-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const C = require('../../electron/scholar/conceptStates.cjs');
const lib = require('../../electron/scholar/library.cjs');
const study = require('../../electron/scholar/study.cjs');

// ---------- A small class: one chapter, three must-know ideas and one that is background ----------
const CODE = 'CHE1011';
const CH = 'Chapter 7';
// (k → where it belongs. `a1` and `a2` are two must-know lines of idea A; `as` is a spare on line a1.)
const WHERE = {
  a1: { concept: 'A', line: 'm1' },
  a2: { concept: 'A', line: 'm2' },
  as: { concept: 'A', line: 'm1', spare: true },
  b1: { concept: 'B', line: 'm3' },
  c1: { concept: 'C', line: 'm4' },
};
const where = (k) => WHERE[k] || null;
const DAY = 864e5;
const T0 = Date.parse('2026-12-01T10:00:00Z');
const at = (days, mins = 0) => new Date(T0 + days * DAY + mins * 60000).toISOString();
/** One save: a session, a time, its items. */
const save = (sid, when, ...items) => ({ at: when, sid, items });
const stateOf = (attempts, key, opts = {}) => C.linesFrom(C.eventsFrom(attempts), where, { now: T0 + 30 * DAY, ...opts }).lines.get(key)?.state || 'n';
/** n answers to other questions (not concept questions), right. */
const others = (n) => Array.from({ length: n }, (_x, i) => [`other-${i}`, true]);

test('not started → learning → almost → mastered, the second right answer in a later session', () => {
  assert.equal(stateOf({}, 'A|m1'), 'n');
  // A miss: Learning.
  const s1 = [save('s1', at(0), ['a1', false])];
  assert.equal(stateOf({ x: s1 }, 'A|m1'), 'l');
  // Right without help: Almost.
  const s2 = [...s1, save('s2', at(1), ['a1', true])];
  assert.equal(stateOf({ x: s2 }, 'A|m1'), 'a');
  // Right again in the same session, with two other questions in between: still Almost.
  const same = [...s1, save('s2', at(1), ['a1', true], ...others(2), ['a1', true])];
  assert.equal(stateOf({ x: same }, 'A|m1'), 'a');
  // Right again in a later session: Mastered.
  const later = [...s2, save('s3', at(2), ['a1', true])];
  assert.equal(stateOf({ x: later }, 'A|m1'), 'm');
});

test('the 8-questions rule: in one session, the second right answer proves it only after 8 other questions', () => {
  const start = save('s1', at(0), ['a1', false]);
  const seven = [start, save('s2', at(1), ['a1', true], ...others(7), ['a1', true])];
  assert.equal(stateOf({ x: seven }, 'A|m1'), 'a');
  const eight = [start, save('s2', at(1), ['a1', true], ...others(8), ['a1', true])];
  assert.equal(stateOf({ x: eight }, 'A|m1'), 'm');
  // (The answers may be saved one at a time, as the stream saves a real class's: the order is the saves' order.)
  const oneByOne = [start, save('s2', at(1, 0), ['a1', true]), ...others(8).map((o, i) => save('s2', at(1, i + 1), o)), save('s2', at(1, 20), ['a1', true])];
  assert.equal(stateOf({ x: oneByOne }, 'A|m1'), 'm');
  // The same line's own questions in between are not "other questions".
  const own = [start, save('s2', at(1), ['a1', true], ...others(7), ['as', true], ['a1', true])];
  assert.equal(stateOf({ x: own }, 'A|m1'), 'a');
  assert.equal(C.GAP, 8);
});

test('help does not count: after Teach me this in the same session, a relearn answer, a spare after a miss', () => {
  // Teach me this opened on the idea (from question a2), then a1 right in the same session: studied, so Learning.
  const taught = [save('s1', at(0), ['a2', false], ['a2', null, 't'], ['a1', true])];
  assert.equal(stateOf({ x: taught }, 'A|m1'), 'l');
  // The next session, right with no lesson opened: Almost (one right without help), not Mastered.
  const next = [...taught, save('s2', at(1), ['a1', true])];
  assert.equal(stateOf({ x: next }, 'A|m1'), 'a');
  // The note is saved after the card's own answer: a right answer given before the lesson was opened is without help.
  const after = [save('s0', at(-1), ['a1', false]), save('s1', at(0), ['a1', true], ['a1', null, 't'])];
  assert.equal(stateOf({ x: after }, 'A|m1'), 'a');
  // A relearn answer (the question shown again just after its miss) never moves it on.
  const relearn = [save('s1', at(0), ['a1', false], ['a1', true, 'r'])];
  assert.equal(stateOf({ x: relearn }, 'A|m1'), 'l');
  // A spare right after a miss on its line, same session: with help. In a later session it is an ordinary question.
  const spare = [save('s1', at(0), ['a1', false], ['as', true])];
  assert.equal(stateOf({ x: spare }, 'A|m1'), 'l');
  assert.equal(stateOf({ x: [...spare, save('s2', at(1), ['as', true])] }, 'A|m1'), 'a');
  // Help on an idea that is already Almost changes nothing.
  const almost = [save('s1', at(0), ['a1', false]), save('s2', at(1), ['a1', true]), save('s3', at(2), ['a1', null, 't'], ['a1', true])];
  assert.equal(stateOf({ x: almost }, 'A|m1'), 'a');
});

test('known cold: right the first time with no lesson is Mastered at once, with one re-check a few days later', () => {
  const cold = [save('s1', at(0), ['b1', true])];
  const now = (days) => ({ now: T0 + days * DAY });
  const line = (attempts, opts) => C.linesFrom(C.eventsFrom(attempts), where, opts).lines.get('B|m3');
  assert.equal(line({ x: cold }, now(1)).state, 'm');
  assert.equal(line({ x: cold }, now(1)).recheck, false, 'not asked again the next day');
  assert.equal(line({ x: cold }, now(C.RECHECK_DAYS + 1)).recheck, true, 'due a few days later');
  assert.equal(line({ x: cold }, now(C.RECHECK_DAYS + 1)).k, 'b1', 'the question to ask');
  // The re-check, right: nothing more is due.
  const passed = [...cold, save('s2', at(4), ['b1', true])];
  assert.equal(line({ x: passed }, now(10)).state, 'm');
  assert.equal(line({ x: passed }, now(10)).recheck, false);
  // The re-check, missed: Almost (never Learning, never red).
  const failed = [...cold, save('s2', at(4), ['b1', false])];
  assert.equal(line({ x: failed }, now(10)).state, 'a');
  assert.equal(line({ x: failed }, now(10)).recheck, false);
  // … and right again in a later session: Mastered again.
  assert.equal(line({ x: [...failed, save('s3', at(5), ['b1', true])] }, now(10)).state, 'm');
  // A lesson before the first answer: the idea was studied, so the first right answer is Almost, not known cold.
  const taughtFirst = [save('s0', at(-1), ['b1', null, 't']), save('s1', at(0), ['b1', true])];
  assert.equal(line({ x: taughtFirst }, now(1)).state, 'a');
  // (A lesson opened from the chapter's list of ideas leaves no note: the saved lesson's date says so.)
  assert.equal(line({ x: cold }, { ...now(1), studied: () => true }).state, 'a');
});

test('a miss in practice is Learning or Almost, never anything else', () => {
  assert.equal(stateOf({ x: [save('s1', at(0), ['a1', false], ['a1', false, 'r'])] }, 'A|m1'), 'l');
  // Mastered, then missed: Almost. Almost, then missed: Learning.
  const m = [save('s1', at(0), ['a1', false]), save('s2', at(1), ['a1', true]), save('s3', at(2), ['a1', true])];
  assert.equal(stateOf({ x: m }, 'A|m1'), 'm');
  assert.equal(stateOf({ x: [...m, save('s4', at(3), ['a1', false])] }, 'A|m1'), 'a');
  assert.equal(stateOf({ x: [...m, save('s4', at(3), ['a1', false], ['a1', false])] }, 'A|m1'), 'l');
  for (const s of C.linesFrom(C.eventsFrom({ x: [...m, save('s4', at(3), ['a1', false], ['b1', false], ['c1', false])] }), where).lines.values()) assert.notEqual(s.state, 'x');
});

test('a save without a session id counts by day; an unmarked answer is no event', () => {
  const byDay = { x: [{ at: at(0), items: [['a1', false], ['a1', true]] }, { at: at(0, 30), items: [['a1', true]] }] };
  assert.equal(stateOf(byDay, 'A|m1'), 'a', 'the same day is one session');
  byDay.x.push({ at: at(1), items: [['a1', true]] });
  assert.equal(stateOf(byDay, 'A|m1'), 'm', 'the next day is a later session');
  assert.equal(C.eventsFrom({ x: [{ at: at(0), items: [['a1', null], ['a1', null, 'r'], 'junk', [7, true]] }] }).length, 0);
});

test('a concept is as far along as its least-known line', () => {
  assert.equal(C.conceptState([]), 'n');
  assert.equal(C.conceptState([], true), 'l', 'taught, no question answered yet');
  assert.equal(C.conceptState(['n', 'n']), 'n');
  assert.equal(C.conceptState(['m', 'n']), 'l');
  assert.equal(C.conceptState(['m', 'l']), 'l');
  assert.equal(C.conceptState(['m', 'a']), 'a');
  assert.equal(C.conceptState(['m', 'm']), 'm');
});

// ---------- The bar's counts for a class ----------
const MAP = {
  chapter: CH,
  label: 'Chapter 7: Equilibrium',
  concepts: [
    { id: 'A', name: 'Le Chatelier’s principle', mustKnow: true },
    { id: 'B', name: 'The equilibrium constant', mustKnow: true },
    { id: 'C', name: 'Dynamic equilibrium', mustKnow: true },
    { id: 'D', name: 'Reaction quotient', mustKnow: true },
    { id: 'H', name: 'The history of the Haber process', mustKnow: false },
  ],
  mustKnow: ['A', 'B', 'C', 'D'],
  lines: [
    { id: 'm1', text: 'Predict the shift when a reactant is added', from: 'study guide' },
    { id: 'm4', text: 'At equilibrium, which statement about the forward and reverse rates is true?', from: 'test question' },
    { id: 'm9', text: 'Compare Q with K to predict the direction', from: 'test question' },
  ],
  covers: { A: ['m1', 'm2'], B: ['m3'], C: ['m4'], D: ['m9'] },
};
const item = (k, conceptId, line, extra = {}) => ({ k, id: k, conceptId, line, chapter: CH, section: MAP.concepts.find((c) => c.id === conceptId).name, type: 'mc', q: 'q', ...extra });
const ITEMS = [item('a1', 'A', 'm1'), item('a2', 'A', 'm2'), item('as', 'A', 'm1', { spare: true }), item('b1', 'B', 'm3'), item('c1', 'C', 'm4'), item('h1', 'H', 'h1')];
function fixture({ attempts = {}, tests = [], items = ITEMS, map = MAP } = {}) {
  const d = C._test.deps;
  d.questions = () => ({ forClass: () => items });
  d.maps = () => ({ list: () => [{ chapter: map.chapter }], get: () => map });
  d.testQuestions = () => tests;
  d.attempts = () => attempts;
  return (opts = {}) => C.forClass(CODE, { ws: dir, now: T0 + 30 * DAY, ...opts });
}

test('the bar counts only must-know ideas, each in one state', () => {
  const run = fixture({
    attempts: {
      x: [
        save('s1', at(0), ['a1', true], ['a2', false], ['b1', false], ['h1', true]),
        save('s2', at(1), ['b1', true]),
        save('s3', at(2), ['b1', true]),
      ],
    },
  });
  const r = run();
  const ch = r.chapters[CH];
  assert.equal(ch.total, 4, 'the background idea is not on the bar');
  assert.ok(!ch.concepts.some((c) => c.id === 'H'));
  // A: one line known cold, the other missed → Learning. B: Mastered. C: no answer → Not started. D: no question yet.
  assert.deepEqual(Object.fromEntries(ch.concepts.map((c) => [c.id, c.state])), { A: 'l', B: 'm', C: 'n', D: 'n' });
  assert.deepEqual(ch.counts, { m: 1, a: 0, l: 1, x: 0, n: 2 });
  assert.equal(C.countsText(ch.counts), '1 mastered · 0 almost · 1 learning · 2 not started');
  // Only the chapters asked for.
  assert.deepEqual(Object.keys(run({ chapters: ['Chapter 9'] }).chapters), []);
  // A class with no map yet: nothing listed (the page says Kea lists the ideas when the student starts).
  C._test.deps.maps = () => ({ list: () => [], get: () => null });
  assert.deepEqual(run().chapters, {});
});

test('red only from a miss on a real test or practice test, until study brings the idea to Almost', () => {
  const missedOnTest = [{ id: 't1', test: 'Exam 2', right: false, chapters: [CH], prompt: 'At equilibrium, which statement about the forward and reverse rates is true?' }];
  const gotOnTest = [{ ...missedOnTest[0], right: true }, { id: 't2', test: 'Exam 2', right: null, chapters: [CH], prompt: 'Compare Q with K to predict the direction' }];
  // A practice miss alone: Learning, never red.
  let r = fixture({ attempts: { x: [save('s1', at(0), ['c1', false])] } })().chapters[CH];
  assert.equal(r.counts.x, 0);
  assert.equal(r.concepts.find((c) => c.id === 'C').state, 'l');
  // The idea's question was missed on the real test: red, studied or not.
  r = fixture({ tests: missedOnTest })().chapters[CH];
  assert.deepEqual(r.counts, { m: 0, a: 0, l: 0, x: 1, n: 3 });
  assert.deepEqual(r.concepts.find((c) => c.id === 'C'), { id: 'C', name: 'Dynamic equilibrium', state: 'x', test: true });
  assert.equal(C.countsText(r.counts), '0 mastered · 0 almost · 0 learning · 1 missed on a test · 3 not started');
  r = fixture({ tests: missedOnTest, attempts: { x: [save('s1', at(0), ['c1', false])] } })().chapters[CH];
  assert.equal(r.concepts.find((c) => c.id === 'C').state, 'x');
  // Right without help after a lesson's worth of study: Almost, and no longer red.
  r = fixture({ tests: missedOnTest, attempts: { x: [save('s1', at(0), ['c1', false]), save('s2', at(1), ['c1', true])] } })().chapters[CH];
  assert.equal(r.concepts.find((c) => c.id === 'C').state, 'a');
  assert.equal(r.counts.x, 0);
  // Right on the test, or not marked: nothing is red.
  r = fixture({ tests: gotOnTest })().chapters[CH];
  assert.equal(r.counts.x, 0);
  // Another chapter's test miss is not this chapter's.
  r = fixture({ tests: [{ ...missedOnTest[0], chapters: ['Chapter 8'] }] })().chapters[CH];
  assert.equal(r.counts.x, 0);
});

test('a saved lesson with no answers yet is Learning; a re-check that is due is listed by question', () => {
  // (Idea B's lesson was opened from the chapter's list of ideas: saved, no question answered.)
  const lessons = path.join(lib.libraryDir(CODE, dir), 'lessons');
  fs.mkdirSync(lessons, { recursive: true });
  fs.writeFileSync(path.join(lessons, 'B.json'), '{}');
  let r = fixture()();
  assert.equal(r.chapters[CH].concepts.find((c) => c.id === 'B').state, 'l');
  assert.equal(r.chapters[CH].concepts.find((c) => c.id === 'C').state, 'n');
  fs.rmSync(lessons, { recursive: true, force: true });
  // Idea C known cold 5 days ago: Mastered, and its question is due once more.
  r = fixture({ attempts: { x: [save('s1', at(0), ['c1', true])] } })({ now: T0 + 5 * DAY });
  assert.equal(r.chapters[CH].concepts.find((c) => c.id === 'C').state, 'm');
  assert.deepEqual(r.recheck, ['c1']);
  assert.deepEqual(fixture({ attempts: { x: [save('s1', at(0), ['c1', true])] } })({ now: T0 + DAY }).recheck, []);
});

// ---------- What is saved ----------
test('a save keeps its session and the Teach me this note; neither counts in a question’s history', () => {
  study.saveAttempt('stream-test', { score: 1, total: 1, n: 1, sid: 's-abc123', items: [['q1', true], ['q1', null, 't'], ['q2', false, 'r'], ['q3', true, 'zz']] });
  const saved = study.attempts()['stream-test'].at(-1);
  assert.equal(saved.sid, 's-abc123');
  assert.deepEqual(saved.items, [['q1', true], ['q1', null, 't'], ['q2', false, 'r'], ['q3', true]]);
  const h = study.history();
  assert.equal(h.q1.seen, 1);
  assert.equal(h.q2, undefined);
  assert.equal(study.marks().q1, 'm');
  // (A session id that is not a plain token is dropped, never saved as it came.)
  study.saveAttempt('stream-test', { score: 0, total: 0, n: 0, sid: '<script>', items: [] });
  assert.equal(study.attempts()['stream-test'].at(-1).sid, undefined);
  // The phone's history reads the same file.
  assert.equal(historyFrom(study.attempts()).q1.seen, 1);
});

test('the save log: the note goes after the card’s own answer, and waits behind an answer still being marked', () => {
  const log = createLog();
  log.add('q1', true, false);
  log.note('q1');
  const i = log.add('q2', null, false, true);
  log.note('q2');
  assert.deepEqual(log.take(), [['q1', true], ['q1', null, 't']]);
  log.mark(i, false);
  assert.deepEqual(log.take(), [['q2', false], ['q2', null, 't']]);
});

// ---------- The words ----------
test('the bar’s words: plain labels with counts, the same on the computer and in the main process', () => {
  const c = { m: 12, a: 3, l: 5, x: 0, n: 8 };
  assert.equal(countsWords(c), '12 mastered · 3 almost · 5 learning · 8 not started');
  assert.equal(countsWords(c), C.countsText(c));
  assert.equal(countsWords({ ...c, x: 2 }), '12 mastered · 3 almost · 5 learning · 2 missed on a test · 8 not started');
  assert.equal(countsWords({ ...c, x: 2 }), C.countsText({ ...c, x: 2 }));
  assert.equal(countsWords({ m: 0, a: 0, l: 0, x: 0, n: 4 }), '0 mastered · 0 almost · 0 learning · 4 not started');
  assert.equal(countsWords({ m: 0, a: 0, l: 0, x: 0, n: 0 }), 'No ideas listed yet');
  assert.equal(countsLabel(c, 'Ch 7'), 'Ch 7: 12 of 28 ideas mastered. 3 almost, 5 learning, 8 not started.');
  assert.equal(readyPct(c), 43);
  assert.deepEqual(addCounts([c, null, { m: 1, a: 0, l: 0, x: 1, n: 0 }]), { m: 13, a: 3, l: 5, x: 1, n: 8 });
  assert.deepEqual(countStates(['m', 'a', 'l', 'x', 'n', undefined, 'zz']), { m: 1, a: 1, l: 1, x: 1, n: 3 });
});

// ---------- Contrast (WCAG 2.1) of the colours this part sets, in every theme ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const lum = (h) => {
  const [r, g, b] = hex(h);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('contrast: text on the panels is 4.5:1 or more, the bar’s parts 3:1 or more, in every theme', () => {
  const themes = JSON.parse(read('electron/themes.json'));
  const report = [];
  for (const [name, t] of Object.entries(themes)) {
    const c = t.c;
    const panels = [c.surface, c['surface-2']];
    for (const panel of panels) {
      // The bar's words, the helper lines raised from --text-3, and the calm "miss" colour where it is text.
      for (const [what, colour] of [['--text', c.text], ['--text-2 (helper text, the bar’s words)', c['text-2']], ['--info (a miss, as text)', c.info]]) {
        const r = ratio(colour, panel);
        report.push(`${name} ${what} on ${panel}: ${r.toFixed(2)}`);
        assert.ok(r >= 4.5, `${name}: ${what} on ${panel} is ${r.toFixed(2)}:1`);
      }
    }
    // The bar's parts against the panel and against the track (the "not started" part).
    const track = c['surface-3'];
    for (const [what, colour] of [['mastered', c.good], ['almost', c.warn], ['learning', c.info], ['missed on a test', c.danger]]) {
      for (const [bg, against] of [['the panel', c.surface], ['the track', track]]) {
        const r = ratio(colour, against);
        report.push(`${name} bar ${what} against ${bg}: ${r.toFixed(2)}`);
        assert.ok(r >= 3, `${name}: the bar’s ${what} against ${bg} is ${r.toFixed(2)}:1`);
      }
    }
  }
  // (Why the helper text was raised: the lightest grey is under 4.5:1 on a panel in at least one theme.)
  assert.ok(Object.values(themes).some((t) => ratio(t.c['text-3'], t.c['surface-2']) < 4.5));
  if (process.env.KEA_PE2_REPORT) fs.writeFileSync(process.env.KEA_PE2_REPORT, report.join('\n'));
});

// ---------- The look and the wiring, in the sources ----------
test('misses in practice are calm: no red inside the Study stream; the bar keeps its own red for a real-test miss', () => {
  const css = read('src/styles/studyStream.css');
  const calm = css.slice(css.indexOf('Calm practice'));
  assert.match(calm, /\.st-stream,\n\.st-q\.ms-q \{\n  --st-miss: var\(--info, var\(--accent\)\);\n  --danger: var\(--st-miss\);\n\}/);
  assert.ok(!css.includes('Your pick ✗'), 'no cross beside the pick');
  // The explanation after a miss: the body size, about 70 characters a line.
  assert.match(calm, /font-size: 15px;\n  line-height: 1\.6;\n  max-width: 70ch;/);
  // Helper text raised to the stronger grey, and the loose lines on panels.
  assert.match(calm, /\.st-stream :is\(\.muted[^)]*\)[\s\S]*?color: var\(--text-2\);/);
  assert.match(calm, /\.st-stream > \.st-progress,\n\.st-stream > \.sch-empty,\n\.hub > \.hub-head,[\s\S]*?background: var\(--glass-sheen, none\), var\(--card\);/);
  const bar = read('src/styles/conceptBar.css');
  assert.match(bar, /:root \{\n  --test-miss: var\(--danger\);\n\}/);
  assert.match(bar, /--cb-x: var\(--test-miss\);/);
  assert.ok(!/--cb-x: var\(--danger\)/.test(bar), 'the bar’s red does not follow the calmed --danger');
  // Never colour alone: each part of the bar has its own pattern.
  for (const part of ['a', 'l', 'x']) assert.match(bar, new RegExp(`\\.cbar-seg\\.${part},\\n\\.cbar-swatch\\.${part} \\{\\n  background: (repeating-linear|radial)-gradient`));
});

test('the bar is above the question, on the chapter page and on the class page; each answer of a real class is saved with its session', () => {
  const stream = read('src/components/scholar/StudyStream.tsx');
  assert.match(stream, /<div className="st-bar" data-testid="st-bar">[\s\S]*?<ConceptBar counts=\{barCounts\} label=\{barLabel\} \/>/);
  assert.match(stream, /sid: sid\.current/);
  assert.match(stream, /if \(concept\.current \|\| log\.current\.waiting\(\) >= 10\) flush\(false\);/);
  assert.match(stream, /if \(c\.served\.item\.conceptId && taughtOn\.current\.has\(c\.served\.at\)\) log\.current\.note\(c\.served\.item\.k\);/);
  assert.match(stream, /queue\.serveNext\(due\)/);
  assert.ok(!/mastered this round/.test(stream), '"mastered" is the bar’s word, not the round counter’s');
  assert.ok(!/counts as missed/.test(stream) && !/counts as missed/.test(read('src/components/scholar/Study.tsx')));
  const hub = read('src/components/scholar/StudyHub.tsx');
  assert.match(hub, /<ConceptBar className="hub-ch-bar" label=\{label\} counts=\{ideas\.counts\} \/>/);
  // The declutter of 2026-12-15 (Kea Suite memory/no-reclutter.md): the bar says it. No count line under a bar, no
  // legend, no sentence repeating it; an idea's row is its name (the button that opens its lesson) and a swatch.
  const cls = read('src/components/scholar/ScholarScreen.tsx');
  const bar = read('src/components/scholar/ConceptBar.tsx');
  const made = read('src/components/scholar/MadeClass.tsx');
  assert.match(bar, /export function ConceptBar\(\{ counts, label, size = 'md', words = false,/);
  assert.match(bar, /export function IdeasBar\(\{ courseId, chapters, label, size = 'md', words = false,/);
  assert.match(bar, /role="img" aria-label=\{countsLabel\(counts, label\)\} title=/, 'the counts stay on hover and for screen readers');
  for (const [name, src] of [['StudyStream', stream], ['StudyHub', hub], ['MadeClass', made], ['ScholarScreen', cls], ['ConceptBar', bar]]) {
    assert.ok(!/<(ConceptLegend|MasteryLegend)|countsWords\(ideas|words=\{true\}|words \/>/.test(src), `${name}: no legend and no count line`);
  }
  assert.ok(!/right this round<|st-bar-head/.test(stream.split('st-progress')[0]), 'above the question: one row, the bar and "0 of 7"');
  assert.ok(!/must-know ideas on \{chapterRange/.test(hub), 'a test card: the percent and the bar');
  assert.ok(!/then Start'|hub-wk-now|hub-wk-cont|hub-also|continues this week|No new chapters this week/.test(hub));
  assert.ok(!/best learned|\$\{t\.passMark\}% passes\. If you/.test(made));
  assert.match(hub, /<button className=\{`hub-concept-name hub-concept-open [^>]*onClick=\{\(\) => side\.tutor!\(\{ code, chapter, courseId, conceptId: c\.id, name: c\.name \}\)\}/);
  assert.match(hub, /<StateSwatch className="hub-concept-state"/);
  assert.match(made, /<button className="md-cname md-cname-open" onClick=\{\(\) => setLesson\(\{ id: c\.id, name: c\.name \}\)\}/);
  assert.ok(!/<GraduationCap size=\{13\} \/> Teach me this/.test(hub), 'no button per idea row');
  assert.ok(!/Other ways to study|Kea lists this chapter’s must-know ideas when you start'|Bookmark any question to keep it here|most in \$\{/.test(hub));
  assert.match(hub, /\{bookmarked > 0 && \(/, 'no Bookmarked row while it is empty');
  assert.ok(!/\{main\.why\}<\/p>|md-test-link|No teaching yet, and no answers shown/.test(made));
  assert.match(hub, /<ConceptBar className="ready-cbar" counts=\{ideas\} label=\{test\.title\} \/>/);

  assert.match(cls, /<IdeasBar courseId=\{c\.id\} label=\{c\.code\} className="cls-go-bar" \/>/);
  assert.match(cls, /<IdeasBar courseId=\{c\.id\} chapters=\{\[r\.chapter\]\}/);
  assert.match(read('electron/scholar/index.cjs'), /handleApp\(ipcMain, 'scholar:conceptStates'/);
  assert.match(read('electron/preload.cjs'), /conceptStates: \(req\) => ipcRenderer\.invoke\('scholar:conceptStates', req\)/);
});
