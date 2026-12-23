// A real class studied by week (owner, 2026-12-15): the grouping rules of the Study page (packs/school/lib/studyWeeks.ts), and
// that StudyHub.tsx uses them. Classes the student made keep their chapter list (MadeClass.tsx is not touched).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupWeeks, weekDates, testWords, alsoWords, tickState, tickWeek, addDays } from '../../packs/school/lib/studyWeeks.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const CHAPTERS = ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5', 'Chapter 9'];
const WEEKS = [
  { id: 'w1', title: 'Week 1 reading', date: '2027-01-06', dateEnd: '2027-01-12', chapters: ['Chapter 1'] },
  { id: 'w2', title: 'Week 2 reading', date: '2027-01-13', dateEnd: '2027-01-19', chapters: ['Chapter 2', 'Chapter 3'] },
  { id: 'w3', title: 'Week 3 reading', date: '2027-01-20', dateEnd: '2027-01-26', chapters: ['Chapter 3', 'Chapter 4'] },
  { id: 'w4', title: 'Week 4 reading', date: '2027-01-27', chapters: ['Chapter 5'] }
];
const TESTS = [
  { id: 't1', title: 'Quiz 1', date: '2027-01-15' },
  { id: 't2', title: 'Test 2', date: '2027-01-21' }
];
const TODAY = '2027-01-22';

test('this week is first and open, then the weeks ahead; each week has its number and dates', () => {
  const g = groupWeeks(WEEKS, CHAPTERS, TESTS, TODAY);
  assert.deepEqual(g.current.map((w) => w.id), ['w3', 'w4']);
  assert.equal(g.open, 'w3');
  assert.equal(g.current[0].when, 'now');
  assert.equal(g.current[1].when, 'ahead');
  assert.equal(g.current[0].label, 'Week 3 · Jan 20–26');
  // (No last day given: six days after the first, here over a month's end.)
  assert.equal(g.current[1].label, 'Week 4 · Jan 27–Feb 2');
});

test('weeks already over are apart (the Earlier weeks fold), latest first', () => {
  const g = groupWeeks(WEEKS, CHAPTERS, TESTS, TODAY);
  assert.deepEqual(g.past.map((w) => w.id), ['w2', 'w1']);
  assert.ok(g.past.every((w) => w.when === 'past'));
  assert.ok(!g.past.some((w) => w.id === g.open));
});

test('a chapter taught over two weeks is listed under its first week only, with "also Week N"', () => {
  const g = groupWeeks(WEEKS, CHAPTERS, TESTS, TODAY);
  const all = [...g.current, ...g.past];
  assert.equal(all.filter((w) => w.chapters.includes('Chapter 3')).length, 1);
  assert.deepEqual(all.find((w) => w.id === 'w2').chapters, ['Chapter 2', 'Chapter 3']);
  assert.deepEqual(all.find((w) => w.id === 'w3').chapters, ['Chapter 4']);
  assert.deepEqual(all.find((w) => w.id === 'w3').continued, [{ chapter: 'Chapter 3', n: 2 }]);
  // This week's tick and bar cover the chapter carried on into it too.
  assert.ok(all.find((w) => w.id === 'w3').study.includes('Chapter 3'));
  assert.deepEqual(g.also, { 'Chapter 3': [3] });
  assert.equal(alsoWords(g.also['Chapter 3']), 'also Week 3');
  assert.equal(alsoWords([4, 5]), 'also Weeks 4 and 5');
  // Every chapter of the page is somewhere exactly once.
  assert.deepEqual([...all.flatMap((w) => w.chapters), ...g.other].sort(), [...CHAPTERS].sort());
});

test('chapters no week names go in a last group, Other chapters', () => {
  const g = groupWeeks(WEEKS, CHAPTERS, TESTS, TODAY);
  assert.deepEqual(g.other, ['Chapter 9']);
  // (A chapter the calendar names but the page doesn't have is not invented.)
  const g2 = groupWeeks([{ id: 'w', date: '2027-01-20', chapters: ['Chapter 1', 'Chapter 77'] }], ['Chapter 1', 'Chapter 2'], [], TODAY);
  assert.deepEqual(g2.current[0].chapters, ['Chapter 1']);
  assert.deepEqual(g2.other, ['Chapter 2']);
});

test('no week data: null, so the page keeps its chapter list', () => {
  assert.equal(groupWeeks([], CHAPTERS, TESTS, TODAY), null);
  // (Weeks that name none of the page's chapters, or have no date, are no week data either.)
  assert.equal(groupWeeks([{ id: 'w', title: 'Week 1', date: '2027-01-06', chapters: [] }], CHAPTERS, TESTS, TODAY), null);
  assert.equal(groupWeeks([{ id: 'w', title: 'Week 1', date: '', chapters: ['Chapter 1'] }], CHAPTERS, TESTS, TODAY), null);
  assert.equal(groupWeeks([{ id: 'w', date: '2027-01-06', chapters: ['Inner Fish CH 6'] }], CHAPTERS, TESTS, TODAY), null);
});

test('ticking a week ticks its chapters (every topic of each), and again unticks them', () => {
  const g = groupWeeks(WEEKS, CHAPTERS, TESTS, TODAY);
  const w2 = g.past.find((w) => w.id === 'w2');
  const keysOf = (ch) => (ch === 'Chapter 2' ? ['Chapter 2|2.1', 'Chapter 2|2.2'] : [`${ch}|*`]);
  const before = new Set(['Chapter 9|*', 'Chapter 2|2.1']);
  const keys = w2.study.flatMap(keysOf);
  assert.equal(tickState(keys, before), 'some');
  const on = tickWeek(w2, before, keysOf);
  assert.deepEqual([...on].sort(), ['Chapter 2|2.1', 'Chapter 2|2.2', 'Chapter 3|*', 'Chapter 9|*']);
  assert.equal(tickState(keys, on), 'all');
  const off = tickWeek(w2, on, keysOf);
  assert.deepEqual([...off], ['Chapter 9|*']);
  assert.equal(tickState(keys, off), 'none');
});

test('a week shows its test; a week with nothing new only shows when it is this week or has a test', () => {
  const g = groupWeeks(WEEKS, CHAPTERS, TESTS, TODAY);
  assert.deepEqual(g.current[0].tests.map(testWords), ['Test 2 on Thu']);
  assert.deepEqual(g.past[0].tests.map(testWords), ['Quiz 1 on Fri']);
  const weeks = [
    { id: 'a', date: '2027-01-06', chapters: ['Chapter 1'] },
    { id: 'b', date: '2027-01-13', chapters: ['Chapter 1'] },
    { id: 'c', date: '2027-01-20', chapters: ['Chapter 1'] },
    { id: 'd', date: '2027-01-27', chapters: ['Chapter 1'] },
    { id: 'e', date: '2027-02-03', chapters: ['Chapter 1'] }
  ];
  const g2 = groupWeeks(weeks, ['Chapter 1'], [{ id: 't', title: 'Midterm', date: '2027-02-04' }], TODAY);
  // b (over, nothing new) and d (ahead, nothing new, no test) are left out; c is this week; e has the midterm.
  assert.deepEqual(g2.current.map((w) => w.id), ['c', 'e']);
  assert.deepEqual(g2.past.map((w) => w.id), ['a']);
  // This week's tick studies the chapter carried on into it.
  assert.deepEqual(g2.current[0].chapters, []);
  assert.deepEqual(g2.current[0].study, ['Chapter 1']);
  assert.deepEqual(g2.also, { 'Chapter 1': [2, 3, 4, 5] });
});

test('between weeks the next one is open; after the class nothing is; numbers come from the calendar order when titles have none', () => {
  const weeks = [
    { id: 'a', title: 'Cells', date: '2027-01-06', chapters: ['Ch 1'] },
    { id: 'b', title: 'Energy', date: '2027-01-20', chapters: ['2'] }
  ];
  const g = groupWeeks(weeks, ['Chapter 1', 'Chapter 2'], [], '2027-01-14');
  assert.equal(g.open, 'b');
  assert.deepEqual(g.current.map((w) => [w.n, w.when, w.chapters]), [[2, 'ahead', ['Chapter 2']]]);
  assert.deepEqual(g.past.map((w) => [w.n, w.chapters]), [[1, ['Chapter 1']]]);
  const over = groupWeeks(weeks, ['Chapter 1', 'Chapter 2'], [], '2027-06-01');
  assert.equal(over.open, null);
  assert.equal(over.current.length, 0);
  assert.equal(weekDates('2027-01-20', '2027-01-26'), 'Jan 20–26');
  assert.equal(addDays('2027-12-28', 6), '2028-01-03');
});

test('the Study page groups by week only for a class with weeks, and keeps its other rows', () => {
  const hub = read('packs/school/ui/StudyHub.tsx');
  assert.match(hub, /groupWeeks\(calendar,/);
  // Not on one test's page, a single chapter's, or a class with no chapters.
  assert.match(hub, /if \(whole \|\| scope\.itemId \|\| scope\.chapters\.length < 2\) return null;/);
  // No weeks: the chapter list as before.
  assert.match(hub, /\[\.\.\.tree\.keys\(\)\]\.map\(chapterRow\)/);
  assert.match(hub, /Earlier weeks \(\{weeks\.past\.length\}\)/);
  assert.match(hub, />Other chapters</);
  assert.match(hub, /tickWeek\(w, sel,/);
  for (const kept of ['<b>Bookmarked</b>', '<b>Weak spots</b>', 'Ideas in this chapter', 'ReviewNotesButton code={code} chapters={test.chapters}']) assert.ok(hub.includes(kept), kept);
  // Made classes stay by chapter: their page has nothing to do with weeks.
  assert.doesNotMatch(read('packs/school/ui/MadeClass.tsx'), /studyWeeks/);
});
