// Phase G (Kea 0.175): notes on one idea, typed or drawn, kept per concept in the class notebook and synced with it,
// and "Review your notes" (cover and recall: the idea counts as studied). Since Kea 0.179 there is no "Check my note":
// nothing of a note goes to an AI, and nothing here calls one. Run: node --test test/scholar/phaseG.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { testSoon, chaptersSoon, startReview, showNote, rate, reviewTally } from '../../src/lib/studyNotes.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phaseg-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const lib = require('../../electron/scholar/library.cjs');
const maps = require('../../electron/scholar/conceptMaps.cjs');
const notebooks = require('../../electron/scholar/notebooks.cjs');
const sync = require('../../electron/scholar/notebookSync.cjs');
const L = require('../../electron/scholar/lesson.cjs');
const C = require('../../electron/scholar/conceptStates.cjs');
const study = require('../../electron/scholar/study.cjs');
const N = require('../../electron/scholar/notes.cjs');
const D = N._test.deps;

// ---------- A fixture class: CHE1011, Chapter 7 ----------
const CODE = 'CHE1011';
const CHAPTER = 'Chapter 7';
const CONCEPT = 'chapter-7--le-chatelier-s-principle';
const OTHER = 'chapter-7--dynamic-equilibrium';
const MAP = {
  version: 1,
  source: 'ai',
  code: CODE,
  chapter: CHAPTER,
  label: 'Chapter 7: Equilibrium',
  concepts: [
    { id: CONCEPT, name: 'Le Chatelier’s principle', gist: 'A disturbed equilibrium shifts in the direction that partly undoes the disturbance.', mustKnow: true, sources: [], prereqs: [] },
    { id: OTHER, name: 'Dynamic equilibrium', gist: 'Forward and reverse rates are equal.', mustKnow: true, sources: [], prereqs: [] },
  ],
  mustKnow: [CONCEPT, OTHER],
  lines: [
    { id: 'm1', text: 'Predict the direction a reaction shifts when a reactant concentration changes', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm2', text: 'Predict the shift when temperature changes for exothermic reactions', from: 'study guide', source: 'Exam 2 guide' },
    { id: 'm3', text: 'Define dynamic equilibrium', from: 'study guide', source: 'Exam 2 guide' },
  ],
  covers: { [CONCEPT]: ['m1', 'm2'], [OTHER]: ['m3'] },
};
const HEADING = 'Chapter 7: Equilibrium: Le Chatelier’s principle';
const TARGET = { code: CODE, chapter: CHAPTER, conceptId: CONCEPT };
// (The smallest thing that starts like a PNG: only the first bytes are looked at.)
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a drawing of a flask')]);
const PNG_URL = `data:image/png;base64,${PNG.toString('base64')}`;
const STROKES = [
  { tool: 'pen', width: 3, points: [[10, 10], [200.26, 120.04], [400, 60]] },
  { tool: 'eraser', width: 26, points: [[100, 80]] },
];

let n = 0;
let ws;
let nb;
let saved; // what was saved with the study answers
let settings;
let asks;
let online;
let now;
const real = { ...D };
const realL = { ...L._test.deps };
beforeEach(() => {
  ws = path.join(dir, `ws${++n}`);
  nb = path.join(ws, 'study', 'Notebooks');
  fs.mkdirSync(nb, { recursive: true });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), MAP);
  saved = [];
  settings = {};
  asks = [];
  online = true;
  now = new Date('2026-12-15T15:00:00Z');
  Object.assign(L._test.deps, realL);
  Object.assign(D, real, {
    workspace: () => ws,
    notebookDir: () => nb,
    ask: async (messages, opts) => (asks.push({ messages, opts }), { json: { right: ['A stress makes the reaction shift'], missing: [{ line: 'M2', what: 'what a temperature change does' }], wrong: ['Adding a reactant does not shift it toward reactants'] }, model: 'claude-opus-5-5' }),
    saveAttempt: (id, a) => saved.push({ id, ...a }),
    now: () => now,
    session: () => 'run1',
  });
});

// ---------- 1. Your note ----------
test('a typed note is saved per concept in the class notebook, under the chapter and the idea’s name', () => {
  // (The notebook already holds the student's own writing and a made class's "In my own words".)
  notebooks.write(nb, CODE, 'My own lines.\n\n## 7.1: Stress\n\n**In my own words** (2026-12-01)\n\nA push on the system.\n');
  const r = N.save(TARGET, { text: 'A stressed equilibrium shifts to undo the stress.\r\n## not a heading' });
  assert.equal(r.ok, true);
  assert.equal(r.notebook, CODE);
  assert.equal(r.heading, HEADING);
  const text = notebooks.read(nb, CODE);
  assert.ok(text.startsWith('My own lines.\n\n## 7.1: Stress\n\n**In my own words** (2026-12-01)\n\nA push on the system.\n'), 'what was there stays as it was');
  assert.ok(text.includes(`## ${HEADING}\n\n**My note** (2026-12-15)\n\nA stressed equilibrium shifts to undo the stress.\nnot a heading\n`), text);
  // (The same "## heading" section shape as a made class's explain-it-back, so both live in one notebook.)
  assert.match(read('electron/scholar/madeStudy.cjs'), /## \$\{heading\}/);
  const got = N.get(TARGET);
  assert.deepEqual({ text: got.note.text, day: got.note.day, peek: got.note.peek, drawing: got.note.drawing }, { text: 'A stressed equilibrium shifts to undo the stress.\nnot a heading', day: '2026-12-15', peek: false, drawing: null });
  // One note per idea: saving again replaces it; another idea gets its own section.
  now = new Date('2026-12-16T15:00:00Z');
  N.save(TARGET, { text: 'Second try.' });
  N.save({ ...TARGET, conceptId: OTHER }, { text: 'Both directions at the same rate.' });
  const again = notebooks.read(nb, CODE);
  assert.equal(again.match(/\*\*My note\*\*/g).length, 2);
  assert.ok(!again.includes('A stressed equilibrium'));
  assert.ok(again.includes('**My note** (2026-12-16)\n\nSecond try.'));
  assert.ok(again.includes('## Chapter 7: Equilibrium: Dynamic equilibrium\n\n**My note** (2026-12-16)\n\nBoth directions at the same rate.'));
  assert.ok(again.includes('**In my own words** (2026-12-01)\n\nA push on the system.'));
  // Writing a note is saved with the study answers as 'w' (no answer: right is null), in this run's session.
  assert.deepEqual(saved[0], { id: 'stream-notes-che1011', score: 0, total: 0, n: 0, items: [[`note:${CHAPTER}\u0000${CONCEPT}`, null, 'w']], sid: 'run1' });
  // Nothing to save is said so; a class with no map has no idea to file a note under.
  assert.match(N.save(TARGET, { text: '   ' }).error, /Write or draw something first/);
  assert.equal(N.save({ ...TARGET, chapter: 'Chapter 99' }, { text: 'x' }).ok, false);
  D.notebookDir = () => '';
  assert.match(N.save(TARGET, { text: 'x' }).error, /no notebook folder/);
});

test('a note the student edits in the notebook is the note, and it travels with the notebook', () => {
  N.save(TARGET, { text: 'First words.' });
  // (The notebook's editor saves Markdown again: the section survives, with the student's edit.)
  notebooks.write(nb, CODE, notebooks.read(nb, CODE).replace('First words.', 'First words, **fixed** in the notebook.'));
  assert.equal(N.get(TARGET).note.text, 'First words, **fixed** in the notebook.');
  // The synced path: the notebook is the default one, in the study folder's Notebooks, which notebookSync shares.
  assert.match(read('electron/scholar/notes.cjs'), /require\('\.\/devices\.cjs'\)\.notebookDir\(\)/);
  const shared = path.join(ws, 'shared', 'Notebooks');
  const other = path.join(ws, 'other', 'Notebooks');
  assert.equal(sync.publish(nb, shared), true);
  const r = sync.pull(other, shared, {}, 'Desk');
  assert.equal(r.changed, true);
  D.notebookDir = () => other;
  assert.equal(N.get(TARGET).note.text, 'First words, **fixed** in the notebook.');
});

test('a drawing is saved as a PNG plus its strokes, shown back, and synced', () => {
  const r = N.save(TARGET, { text: 'See the flask.', drawing: { png: PNG_URL, strokes: STROKES, size: [800, 500] } });
  assert.equal(r.ok, true);
  const files = fs.readdirSync(path.join(nb, 'Drawings')).sort();
  assert.equal(files.length, 2);
  const [json, png] = files;
  assert.match(png, /^che1011-le-chatelier-s-principle-[0-9a-f]{10}\.png$/);
  assert.equal(json, png.replace(/\.png$/, '.json'));
  assert.ok(fs.readFileSync(path.join(nb, 'Drawings', png)).equals(PNG));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(nb, 'Drawings', json), 'utf8')), { size: [800, 500], strokes: [{ tool: 'pen', width: 3, points: [[10, 10], [200.3, 120], [400, 60]] }, { tool: 'eraser', width: 26, points: [[100, 80]] }] });
  assert.ok(notebooks.read(nb, CODE).includes(`See the flask.\n\n*My drawing: Drawings/${png}*`));
  const note = N.get(TARGET).note;
  assert.equal(note.text, 'See the flask.');
  assert.equal(note.drawing.file, png);
  assert.equal(note.drawing.src, PNG_URL);
  assert.equal(note.drawing.strokes.length, 2);
  // Saving the words again keeps the drawing; a drawing alone is a note too; something that isn't a PNG is refused.
  N.save(TARGET, { text: 'New words.', keepDrawing: png });
  assert.equal(N.get(TARGET).note.drawing.file, png);
  assert.equal(N.save({ ...TARGET, conceptId: OTHER }, { drawing: { png: PNG_URL, strokes: STROKES } }).ok, true);
  assert.match(N.save(TARGET, { drawing: { png: `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`, strokes: [] } }).error, /couldn’t be read/);
  assert.equal(N.save(TARGET, { text: 'x', keepDrawing: '../../evil.png' }).note.drawing, null);

  // Synced like the notebook: the primary shares its drawings, another computer brings them in…
  const shared = path.join(ws, 'shared', 'Notebooks');
  const other = path.join(ws, 'other', 'Notebooks');
  N.save(TARGET, { text: 'New words.', keepDrawing: png });
  sync.publish(nb, shared);
  assert.ok(fs.existsSync(path.join(shared, 'Drawings', png)));
  assert.ok(fs.existsSync(path.join(shared, `${CODE}.md`)), 'publishing drawings leaves the notebooks alone');
  sync.pull(other, shared, {}, 'Desk');
  assert.ok(fs.readFileSync(path.join(other, 'Drawings', png)).equals(PNG));
  // …and a drawing made on another computer goes to the primary in its card, with the notebook that mentions it.
  const out = sync.outgoing(nb, {});
  const card = sync.outgoingDrawings(nb, out);
  // (Both ideas' drawings: the notebook mentions both.)
  const all = fs.readdirSync(path.join(nb, 'Drawings')).sort();
  assert.equal(all.length, 4);
  assert.deepEqual(Object.keys(card).sort(), all);
  const primary = path.join(ws, 'primary', 'Notebooks');
  assert.equal(sync.takeDrawings(primary, { ...card, '../evil.png': card[png], 'not-a-png.png': Buffer.from('hello there').toString('base64') }), true);
  assert.deepEqual(fs.readdirSync(path.join(primary, 'Drawings')).sort(), all);
  assert.equal(sync.takeDrawings(primary, card), false, 'already here: nothing to do');
  const dev = read('electron/scholar/devices.cjs');
  assert.match(dev, /drawings: drawingsOut\(notebooks\)/);
  assert.match(dev, /notebookSync\.takeDrawings\(nb, marks\.drawings\)/);
});

// ---------- 3. Review your notes ----------
test('the review is cover and recall: name, then the note, then Got it or Not quite', () => {
  let s = startReview(2);
  assert.deepEqual(s, { at: 0, phase: 'covered', results: [null, null] });
  assert.deepEqual(rate(s, true), s, 'no rating while the note is covered');
  s = showNote(s);
  assert.equal(s.phase, 'shown');
  assert.deepEqual(showNote(s), s);
  s = rate(s, true);
  assert.deepEqual(s, { at: 1, phase: 'covered', results: [true, null] }, 'the next note opens covered');
  s = rate(showNote(s), false);
  assert.deepEqual(s, { at: 1, phase: 'done', results: [true, false] });
  assert.deepEqual(reviewTally(s), { got: 1, notQuite: 1, total: 2 });
  assert.equal(startReview(0).phase, 'done');
  // Which ideas: those with a note, in chapter order, only the chapters asked for.
  assert.deepEqual(N.reviewList(CODE), []);
  N.save({ ...TARGET, conceptId: OTHER }, { text: 'Rates match.' });
  N.save(TARGET, { text: 'Shifts back.' });
  assert.deepEqual(N.reviewList(CODE).map((x) => [x.conceptId, x.name, x.label, x.day]), [[CONCEPT, 'Le Chatelier’s principle', 'Chapter 7: Equilibrium', '2026-12-15'], [OTHER, 'Dynamic equilibrium', 'Chapter 7: Equilibrium', '2026-12-15']]);
  assert.deepEqual(N.reviewList(CODE, { chapters: ['Chapter 8'] }), []);
  assert.equal(N.reviewList(CODE, { chapters: [CHAPTER] }).length, 2);
  // Offered when a test is at most 14 days away (the test's card and its chapters), and in the notebook.
  assert.equal(testSoon('2026-12-29', '2026-12-15'), true);
  assert.equal(testSoon('2026-12-30', '2026-12-15'), false);
  assert.equal(testSoon('2026-12-15', '2026-12-15'), true);
  assert.equal(testSoon('2026-12-14', '2026-12-15'), false);
  assert.equal(testSoon('', '2026-12-15'), false);
  assert.deepEqual(chaptersSoon([{ date: '2026-12-20', chapters: ['Chapter 7', 'Chapter 8'] }, { date: '2027-02-01', chapters: ['Chapter 9'] }], '2026-12-15'), ['Chapter 7', 'Chapter 8']);
  const hub = read('src/components/scholar/StudyHub.tsx');
  assert.match(hub, /testSoon\(test\.date, localDay\(\)\) && <ReviewNotesButton code=\{code\} chapters=\{test\.chapters\} \/>/);
  assert.match(hub, /soonChapters\.includes\(ch\) && \(\s*<div className="hub-ch-notes">\s*<ReviewNotesButton code=\{scope\.code\} chapters=\{\[ch\]\}/);
  assert.match(read('src/components/scholar/Notebook.tsx'), /<ReviewNotesButton code=\{code\} className/);
  const review = read('src/components/scholar/notes/NoteReview.tsx');
  for (const want of [/Show my note/, /Got it/, /Not quite/, /noteReview!\(/]) assert.match(review, want);
  assert.ok(!/noteCheck|lessonOpen|assistant/.test(review), 'no AI in the review');
  assert.ok(!/NoteCheckLists|Kea’s check/.test(review), 'no check of the note is shown');
});

// ---------- The review's effect on the concept's state ----------
const T0 = Date.parse('2026-12-01T12:00:00Z');
const HOUR = 36e5;
const at = (hours) => new Date(T0 + hours * HOUR).toISOString();
const row = (sid, when, ...items) => ({ at: when, sid, score: 0, total: 0, n: 0, items });
const NOTE = N.noteKey(CHAPTER, CONCEPT);
const ITEMS = [
  { k: 'q1', id: 'q1', conceptId: CONCEPT, line: 'm1', chapter: CHAPTER },
  { k: 'q2', id: 'q2', conceptId: CONCEPT, line: 'm2', chapter: CHAPTER },
  { k: 'q3', id: 'q3', conceptId: OTHER, line: 'm3', chapter: CHAPTER },
];
function stateAfter(...rows) {
  const d = C._test.deps;
  d.questions = () => ({ forClass: () => ITEMS });
  d.maps = () => ({ list: () => [{ chapter: CHAPTER }], get: () => MAP });
  d.testQuestions = () => [];
  d.made = () => null;
  const r = C.forClass(CODE, { ws, now: T0 + 30 * 24 * HOUR, attempts: { [`stream-${CODE}`]: rows.filter((x) => !x.items.some((i) => String(i[0]).startsWith('note:'))), [N.bucketOf(CODE)]: rows.filter((x) => x.items.some((i) => String(i[0]).startsWith('note:'))) } });
  return Object.fromEntries(r.chapters[CHAPTER].concepts.map((c) => [c.id, c.state]));
}

test('a note reviewed is saved with the study answers, and no score counts it', () => {
  N.save(TARGET, { text: 'Mine.' });
  N.review(TARGET, { got: true });
  N.review(TARGET, { got: false });
  assert.deepEqual(saved.map((s) => s.items[0]), [[NOTE, null, 'w'], [NOTE, null, 'v+'], [NOTE, null, 'v-']]);
  assert.ok(saved.every((s) => s.id === 'stream-notes-che1011' && s.sid === 'run1'));
  assert.ok(study.isStream(N.bucketOf(CODE)), 'never listed as a set');
  // (saveAttempt keeps the three tags with right left null, like 't'.)
  assert.match(read('electron/scholar/study.cjs'), /tag === 't' \|\| tag === 'w' \|\| tag === 'v\+' \|\| tag === 'v-' \? \[k, null, tag\]/);
  const attempts = { x: [row('s1', at(0), [NOTE, null, 'w'], [NOTE, null, 'v+'], [NOTE, null, 'v-'], ['q1', true])] };
  assert.deepEqual(Object.keys(study._test.historyFrom(attempts)), ['q1']);
  assert.deepEqual(study.marksFrom(attempts), { q1: 'm' });
  assert.deepEqual(C.eventsFrom(attempts).map((e) => [e.k, e.w ? 'w' : e.v ? (e.ok ? 'v+' : 'v-') : 'answer']), [[NOTE, 'w'], [NOTE, 'v+'], [NOTE, 'v-'], ['q1', 'answer']]);
});

test('a note reviewed is studying: Not started becomes Learning, and it is never Mastered or lowered by it', () => {
  const wrote = row('run1', at(1), [NOTE, null, 'w']);
  const got = (h, sid = 'run2') => row(sid, at(h), [NOTE, null, 'v+']);
  const notQuite = (h, sid = 'run2') => row(sid, at(h), [NOTE, null, 'v-']);
  // Writing a note only marks the day; reviewing it, either way, is studying. Only that idea.
  assert.equal(stateAfter(wrote)[CONCEPT], 'n');
  assert.deepEqual(stateAfter(wrote, got(26)), { [CONCEPT]: 'l', [OTHER]: 'n' });
  assert.equal(stateAfter(notQuite(1, 'run1'))[CONCEPT], 'l', 'never red, never Not started');
  // However often "Got it" is pressed, on however many days: Mastered is earned in a quiz.
  assert.equal(stateAfter(wrote, got(26), got(50, 'run3'), got(80, 'run4'))[CONCEPT], 'l');
  // What a quiz earned, a "Not quite" does not take away.
  const quiz = row('quiz-1', at(0), ['q1', true], ['q2', true]);
  assert.equal(stateAfter(quiz)[CONCEPT], 'm');
  assert.equal(stateAfter(quiz, notQuite(30), notQuite(60, 'run3'))[CONCEPT], 'm');
});

test('Check my note is gone (0.179): no AI call, no button, no handler; a check an older Kea wrote stays as plain text', () => {
  const src = read('electron/scholar/notes.cjs');
  assert.ok(!/noteCheck|noteOffered|study:note-check|deps\.ask|checkRequest/.test(src));
  assert.equal(N.check, undefined);
  assert.equal(N.offered, undefined);
  assert.equal(N.FEATURE, undefined);
  for (const f of ['electron/preload.cjs', 'src/lib/api/school.ts', 'src/lib/studyNotes.ts', 'src/components/scholar/notes/NoteReview.tsx']) assert.ok(!/noteCheck|noteOffered|NoteCheck/.test(read(f)), f);
  for (const f of ['NoteStep.tsx', 'InkPad.tsx']) assert.ok(!fs.existsSync(path.join(root, 'src/components/scholar/notes', f)), f);
  assert.ok(!/Check my note/.test(read('src/core/settings/sections/scholar.ts')));
  // A notebook that holds an older Kea's check: the note is read as before, the check is left where it is.
  N.save(TARGET, { text: 'Shifts back.' });
  const before = notebooks.read(nb, CODE);
  notebooks.write(nb, CODE, `${before.trimEnd()}\n\n**Kea’s check** (2026-12-14)\n\n**What’s right**\n\n- A stress makes it shift\n`);
  const note = N.get(TARGET).note;
  assert.equal(note.text, 'Shifts back.');
  assert.equal(note.check, undefined);
  assert.ok(notebooks.read(nb, CODE).includes('**Kea’s check** (2026-12-14)'));
});

test('a drawing whose strokes file is not one Kea would have saved is refused when the note is read', () => {
  const r = N.save(TARGET, { text: 'See the flask.', drawing: { png: PNG_URL, strokes: STROKES, size: [800, 500] } });
  const png = r.note.drawing.file;
  assert.equal(N.get(TARGET).note.drawing.strokes.length, 2);
  // (It may have arrived from another computer: only cleaned strokes are handed to the window. notebookSync.cjs.)
  const json = path.join(nb, 'Drawings', png.replace(/\.png$/, '.json'));
  fs.writeFileSync(json, '{"strokes":"<img src=x onerror=alert(1)>"');
  const bad = N.get(TARGET).note.drawing;
  assert.equal(bad.src, '');
  assert.equal(bad.missing, true);
  assert.match(read('electron/scholar/notes.cjs'), /require\('\.\/notebookSync\.cjs'\)\.cleanDrawing\(text\)/);
});
