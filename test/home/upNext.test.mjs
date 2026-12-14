// Home's Up next (src/components/home/upNextRules.ts, 2026-12-03 redesign): at most one big action, Due lists only work
// to hand in, one Next class line, and the missing count is the calendar's (from the start of the term).
//   node --test test/home/upNext.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let U;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-upnext-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/components/home/upNextRules.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  U = require(out);
  fs.rmSync(out, { force: true });
});

// Thursday 2026-12-03, 9:00 in the morning.
const NOW = new Date(2026, 11, 3, 9, 0);
let n = 0;
const item = (type, date, extra = {}) => ({ id: `i${++n}`, courseId: 'c1', courseCode: 'BIO1010', type, title: `${type} ${n}`, date, dateEnd: null, start: null, end: null, due: null, done: null, optional: false, withdrawn: false, ...extra });
// A plain stand-in for kinds.isMissing: to hand in, before today, not done.
const isMissing = (it) => U.DUE_KINDS.has(it.type) && !it.done && it.date < '2026-12-03';

test('the nearest quiz or test within a week is the one action: study for it', () => {
  const items = [item('assignment', '2026-12-03', { due: '23:59' }), item('quiz', '2026-12-05'), item('lecture', '2026-12-03', { start: '10:00', end: '11:00' })];
  const plan = U.planUpNext(items, { now: NOW, isMissing });
  assert.equal(plan.action.kind, 'study');
  assert.equal(plan.action.item.type, 'quiz');
  // The quiz isn't listed again under Due.
  assert.deepEqual(plan.due.map((i) => i.type), ['assignment']);
});

test('without a test coming up, finish what is due soonest', () => {
  const items = [item('paper', '2026-12-07'), item('discussion', '2026-12-04'), item('exam', '2026-12-20')];
  const plan = U.planUpNext(items, { now: NOW, days: 30, isMissing });
  assert.equal(plan.action.kind, 'finish');
  assert.equal(plan.action.item.type, 'discussion');
});

test('studying can be turned off', () => {
  const plan = U.planUpNext([item('quiz', '2026-12-04')], { now: NOW, study: false, isMissing });
  assert.equal(plan.action.kind, 'finish');
});

test('Due never lists lectures, labs or readings, and work comes before class sessions', () => {
  const items = [
    item('lab', '2026-12-03', { start: '14:00', end: '16:00' }),
    item('lab', '2026-12-03', { start: '16:00', end: '18:00' }),
    item('lecture', '2026-12-04', { start: '08:00' }),
    item('reading', '2026-12-04'),
    item('weekly_reading', '2026-12-04'),
    item('assignment', '2026-12-04', { due: '23:59' }),
    item('assignment', '2026-12-05')
  ];
  const plan = U.planUpNext(items, { now: NOW, isMissing });
  assert.ok([plan.action.item, ...plan.due].every((i) => U.DUE_KINDS.has(i.type)));
  assert.equal(plan.due.length + 1, 2);
});

test('Next class is the next session that has not ended', () => {
  const items = [item('lecture', '2026-12-03', { start: '07:00', end: '08:30' }), item('lab', '2026-12-03', { start: '13:00', end: '15:00' }), item('lecture', '2026-12-04', { start: '08:00' })];
  const plan = U.planUpNext(items, { now: NOW, isMissing });
  assert.equal(plan.nextClass.type, 'lab');
});

test('the missing count covers the whole term, not just recent weeks', () => {
  const items = [item('assignment', '2026-09-01'), item('assignment', '2026-11-30'), item('assignment', '2026-10-15', { done: '2026-10-15' }), item('lecture', '2026-11-01')];
  const plan = U.planUpNext(items, { now: NOW, isMissing });
  assert.equal(plan.missing, 2);
  assert.equal(U.countMissing(items, isMissing), 2);
  // Nothing due ahead: reviewing the missing work is the action.
  assert.equal(plan.action.kind, 'missing');
});

test('missingSince starts at the earliest class start (the same rule as the calendar)', () => {
  assert.equal(U.missingSince([{ start: '2026-08-24' }, { start: '2026-09-02' }], '2026-12-03'), '2026-08-24');
  // No start known: half a year back.
  assert.equal(U.missingSince([{ start: null }], '2026-12-03'), '2026-06-03');
  // A class starting in the future doesn't count.
  assert.equal(U.missingSince([{ start: '2027-01-10' }, { start: '2026-08-24' }], '2026-12-03'), '2026-08-24');
});

test('Due is capped and says how many more there are; nothing to do gives no action', () => {
  const items = Array.from({ length: 9 }, (_, i) => item('assignment', `2026-12-0${4 + (i % 5)}`));
  const plan = U.planUpNext(items, { now: NOW, max: 5, isMissing });
  assert.equal(plan.due.length, 5);
  assert.equal(plan.moreDue, 3);
  assert.equal(U.planUpNext([], { now: NOW, isMissing }).action, null);
});

test('done, withdrawn and optional work is left out', () => {
  const items = [item('assignment', '2026-12-04', { done: '2026-12-02' }), item('assignment', '2026-12-04', { withdrawn: true }), item('assignment', '2026-12-04', { optional: true })];
  const plan = U.planUpNext(items, { now: NOW, isMissing });
  assert.equal(plan.action, null);
  assert.equal(plan.due.length, 0);
});

test('the next exam or midterm is suggested beside the week\'s quiz, from up to three weeks ahead (2026-12-13 review)', () => {
  // The design fixture's shape: Quiz 4 in a few days, Midterm 2 in nine days.
  const quiz = item('quiz', '2026-12-07');
  const mid = item('midterm', '2026-12-12', { title: 'Midterm 2' });
  const plan = U.planUpNext([quiz, mid, item('assignment', '2026-12-04')], { now: NOW, isMissing });
  assert.equal(plan.action.kind, 'study');
  assert.equal(plan.action.item.id, quiz.id);
  assert.equal(plan.exam.id, mid.id);
  assert.equal(plan.examIn, 9);
  // The midterm isn't in Due (past the week), only on its own line.
  assert.ok(!plan.due.some((i) => i.id === mid.id));
});

test('the exam line never repeats the action, skips quizzes, and respects examDays and study: false', () => {
  const exam = item('exam', '2026-12-05');
  const plan = U.planUpNext([exam], { now: NOW, isMissing });
  assert.equal(plan.action.item.id, exam.id);
  assert.equal(plan.exam, null);
  // A later quiz alone is never "the next exam".
  assert.equal(U.planUpNext([item('quiz', '2026-12-15')], { now: NOW, isMissing }).exam, null);
  // Beyond examDays: not suggested; within a longer examDays: suggested.
  const far = item('final_exam', '2026-12-30');
  assert.equal(U.planUpNext([far], { now: NOW, isMissing }).exam, null);
  assert.equal(U.planUpNext([far], { now: NOW, examDays: 30, isMissing }).exam.id, far.id);
  // Studying turned off: no exam line either.
  assert.equal(U.planUpNext([item('midterm', '2026-12-12')], { now: NOW, study: false, isMissing }).exam, null);
  // Done or withdrawn ones don't count.
  assert.equal(U.planUpNext([item('midterm', '2026-12-12', { done: '2026-12-02' })], { now: NOW, isMissing }).exam, null);
});
