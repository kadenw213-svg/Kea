// The week at a glance (src/components/scholar/weekPlan.ts): a headline for the week and one line per class saying what
// the week is about, with what it builds toward.
// Run: node --test test/scholar/weekPlan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekPlan, chapters, shortTitle } from '../../src/components/scholar/weekPlan.ts';

const C = [
  { id: 'bio', code: 'BIO 1112' },
  { id: 'eng', code: 'ENG 1010' },
  { id: 'math', code: 'MATH 1314' },
  { id: 'hist', code: 'HIST 1301' }
];
const code = Object.fromEntries(C.map((c) => [c.id, c.code]));
let n = 0;
const it = (courseId, type, title, date, o = {}) => ({ id: `i${++n}`, courseId, courseCode: code[courseId], type, title, date, dateEnd: null, done: null, optional: false, covered: [], readings: [], ...o });
// The week of Sun Dec 6 – Sat Dec 12, 2026.
const FROM = '2026-12-06';
const TO = '2026-12-12';

test('a test week reads "Study for …" with its day, and the week is big', () => {
  const items = [
    it('bio', 'exam', 'Exam 3: Cells and Energy', '2026-12-11'),
    it('bio', 'assignment', 'Homework 8', '2026-12-08', { done: '2026-12-07' }),
    it('bio', 'weekly_reading', 'Week 15', '2026-12-06', { dateEnd: '2026-12-12', readings: [{ chapter: 'Chapter 9', title: 'Cells' }, { chapter: 'Chapter 10', title: 'Energy' }] }),
    it('eng', 'paper', 'Essay 2 (final)', '2026-12-10'),
    it('math', 'quiz', 'Quiz 7', '2026-12-09'),
    it('hist', 'weekly_reading', 'Week 15', '2026-12-06', { readings: [{ chapter: 'Chapter 14', title: '' }] })
  ];
  const p = weekPlan(items, C, FROM, TO);
  const by = Object.fromEntries(p.classes.map((c) => [c.courseId, c]));
  assert.equal(by.bio.goal, 'Study for Exam 3 · Fri');
  assert.equal(by.bio.kind, 'test');
  assert.equal(by.bio.done, 1);
  assert.equal(by.bio.due.length, 2);
  assert.deepEqual(by.bio.readings.map((r) => r.chapter), ['Chapter 9', 'Chapter 10']);
  assert.equal(by.eng.goal, 'Essay 2 due Thu');
  assert.equal(by.math.goal, 'Study for Quiz 7 · Wed');
  assert.equal(by.hist.goal, 'Reading Ch 14');
  assert.equal(p.level, 'big');
  // Quizzes don't make the week big; the exam and the essay do.
  assert.equal(p.headline, 'Big week: BIO 1112 Exam 3 Fri, ENG 1010 Essay 2 Thu');
});

test('what the week builds toward: the next test, what it covers, and whether this week\'s chapters are on it', () => {
  const items = [
    it('bio', 'weekly_reading', 'Week 15', '2026-12-06', { readings: [{ chapter: 'Chapter 11', title: '' }] }),
    it('bio', 'quiz', 'Quiz 9', '2026-12-15'),
    it('bio', 'final_exam', 'Final exam', '2026-12-18', { covered: ['Chapter 9', 'Chapter 10', 'Chapter 11', 'Chapter 12'] }),
    it('eng', 'project', 'Portfolio', '2026-12-30')
  ];
  const p = weekPlan(items, C, FROM, TO);
  const bio = p.classes.find((c) => c.courseId === 'bio');
  // The final, not the quiz before it, is what the week builds toward.
  assert.equal(bio.next.item.title, 'Final exam');
  assert.equal(bio.next.covers, 'Ch 9–12');
  assert.equal(bio.next.onIt, true);
  assert.equal(bio.next.inDays, 6);
  // Nothing due this week but the final is within a week: start on it.
  assert.equal(bio.goal, 'Start on Final exam · Fri next week');
  assert.equal(bio.kind, 'soon');
  const eng = p.classes.find((c) => c.courseId === 'eng');
  assert.equal(eng.nextBig.title, 'Portfolio');
  assert.equal(eng.goal, 'Nothing due');
  assert.match(p.headline, /^Light week: nothing due · next week: BIO 1112 Final exam/);
});

test('ordinary work: one thing names it, several give a count and the next open one', () => {
  const items = [
    it('math', 'assignment', 'Homework 7', '2026-12-08', { done: 'x' }),
    it('math', 'assignment', 'Homework 8', '2026-12-10'),
    it('math', 'discussion', 'Discussion 5', '2026-12-12'),
    it('hist', 'assignment', 'Map work', '2026-12-09'),
    it('hist', 'assignment', 'Extra credit', '2026-12-09', { optional: true })
  ];
  const p = weekPlan(items, C, FROM, TO);
  assert.equal(p.classes.find((c) => c.courseId === 'math').goal, '3 due · next Homework 8 Thu');
  assert.equal(p.classes.find((c) => c.courseId === 'hist').goal, 'Map work · Wed');
  assert.equal(p.headline, 'Light week: 4 things due');
  const busy = [...items, it('bio', 'assignment', 'Lab 9', '2026-12-07'), it('eng', 'assignment', 'Response', '2026-12-08')];
  assert.equal(weekPlan(busy, C, FROM, TO).headline, 'Steady week: 6 things due');
});

test('a week off for every class is a break', () => {
  const items = C.map((c) => it(c.id, 'break', 'Winter break', '2026-12-05', { dateEnd: '2027-01-10' }));
  const p = weekPlan(items, C, FROM, TO);
  assert.equal(p.level, 'break');
  assert.ok(p.classes.every((c) => c.kind === 'break'));
});

test('items outside the week (and other classes) stay out of it', () => {
  const items = [it('bio', 'exam', 'Exam 2', '2026-12-05'), it('bio', 'exam', 'Exam 4', '2027-02-01')];
  const bio = weekPlan(items, C, FROM, TO).classes[0];
  assert.equal(bio.due.length, 0);
  assert.equal(bio.next, null);
});

test('chapter lists and short titles', () => {
  assert.equal(chapters(['Chapter 9', 'Chapter 10', 'Chapter 11']), 'Ch 9–11');
  assert.equal(chapters(['Chapter 9', 'Chapter 11']), 'Ch 9, Ch 11');
  assert.equal(chapters(['Unit 3']), 'Unit 3');
  assert.equal(shortTitle('Exam 3: Cells and Energy'), 'Exam 3');
  assert.equal(shortTitle('Exam 3 (Ch 9–11)'), 'Exam 3');
  assert.equal(shortTitle('Lab 7 - Report'), 'Lab 7 - Report');
});
