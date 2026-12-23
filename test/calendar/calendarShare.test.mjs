// What Kea sends to the calendar link: each Calendar item as one feed event (docs/protocol.md, "Calendar link" in KeaC).
// Run: node --test test/calendar/calendarShare.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('../worker/electronStub.cjs');
const { toEvent, _test } = require('../../packs/school/main/calendarShare.cjs');

test('work due at a time is a point in time, on this computer\'s clock, sent as a UTC instant', () => {
  const e = toEvent({ id: 'a1', courseCode: 'BIO111', type: 'assignment', title: 'Lab 4 Report', date: '2026-11-20', due: '23:59', start: null, end: null, links: [{ url: 'https://school.example/dropbox/4' }] });
  assert.equal(e.title, 'BIO111 · Lab 4 Report');
  assert.equal(e.kind, 'Assignment');
  assert.equal(e.url, 'https://school.example/dropbox/4');
  // (Kea 0.119: the half hour before it's due, ending at the due time.)
  assert.equal(e.end, _test.instant('2026-11-20', '23:59'));
  assert.equal(Date.parse(e.end) - Date.parse(e.start), 30 * 60e3);
  assert.match(e.start, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(e.allDay, undefined);
});

test('an event says what it is, when it is due, its points, what it covers and every link by name', () => {
  const e = toEvent({ id: 'x1', courseCode: 'BIO1112', type: 'lab_practical', title: 'Lab Practical 2', date: '2026-11-30', due: '23:59', points: 60, covered: ['Ch 52', 'Ch 53'], description: 'Bring your lab notebook.', links: [{ label: 'Take the quiz', url: 'https://d2l.example/quiz/1' }, { label: 'Study guide', url: 'https://d2l.example/file/2' }, { label: 'bad', url: 'http://insecure.example' }] });
  assert.equal(e.title, 'BIO1112 · Lab Practical 2');
  assert.deepEqual(e.detail.lines.slice(0, 3), ['Lab practical · BIO1112', 'Due 11:59 PM · 60 points', 'Covers: Ch 52, Ch 53']);
  assert.deepEqual(e.detail.links.map((l) => l.label), ['Take the quiz', 'Study guide']);
  assert.match(e.notes, /Take the quiz: https:\/\/d2l\.example\/quiz\/1/);
  assert.match(e.notes, /Bring your lab notebook\./);
});

test('a break is one all-day event across its days, named without its dates, once for every class', async () => {
  const a = toEvent({ id: 'br1', courseCode: 'BIO1112', type: 'break', title: 'Thanksgiving Break 11/25/26-11/27/26 -- No Class', date: '2026-11-25', dateEnd: '2026-11-27' });
  assert.equal(a.title, 'Thanksgiving Break · No class');
  assert.deepEqual([a.allDay, a.start, a.end], [true, '2026-11-25', '2026-11-27']);
  assert.match(a.detail.lines[1], /No class Nov 25 – Nov 27/);
});

test('a class meeting has its start and end', () => {
  const e = toEvent({ id: 'c1', courseCode: 'CHEM101', type: 'lecture', title: 'Lecture', date: '2026-11-19', start: '09:00', end: '09:50', location: 'Science 210' });
  assert.equal(e.start, _test.instant('2026-11-19', '09:00'));
  assert.equal(e.end, _test.instant('2026-11-19', '09:50'));
  assert.equal(e.location, 'Science 210');
});

test('an item with no time is an all-day event, with its last day when it runs several', () => {
  const day = toEvent({ id: 'b1', type: 'break', title: 'Fall break', date: '2026-11-25', dateEnd: '2026-11-27' });
  assert.deepEqual([day.allDay, day.start, day.end], [true, '2026-11-25', '2026-11-27']);
  assert.equal(toEvent({ id: 'b2', type: 'exam', title: 'Exam 1', date: '2026-12-02' }).allDay, true);
});

test('done work, other people\'s odd data and unreadable items are left out', () => {
  assert.equal(toEvent({ id: 'd', title: 'Done', date: '2026-11-20', done: true }), null);
  assert.equal(toEvent({ id: 'w', title: 'Dropped class', date: '2026-11-20', withdrawn: true }), null);
  assert.equal(toEvent({ id: 'n', title: '', date: '2026-11-20' }), null);
  assert.equal(toEvent({ id: 'x', title: 'No date' }), null);
  assert.equal(toEvent(null), null);
});

test('ids are made safe for the server and links must be https', () => {
  const e = toEvent({ id: 'work:org 1/shift#7', title: 'Shift', date: '2026-11-20', start: '08:00', end: '16:00', links: [{ url: 'http://insecure.example' }] });
  assert.match(e.id, /^[\w.:@+-]+$/);
  assert.equal(e.url, undefined);
  assert.equal(toEvent({ id: 'k', courseCode: 'BIO111', title: 'BIO111 Quiz 2', date: '2026-11-20' }).title, 'BIO111 Quiz 2', 'the code is not added twice');
});

test('a break read from its name: the last day (db.breakEnd) and a clean name (itemRules.breakName)', async () => {
  const { breakEnd } = require('../../packs/school/main/db.cjs');
  assert.equal(breakEnd('Thanksgiving Break 11/25/26-11/27/26 -- No Class', '2026-11-25'), '2026-11-27');
  assert.equal(breakEnd('Labor Day Break: 9/7/26-09/08/26 -- No Classes', '2026-09-07'), '2026-09-08');
  assert.equal(breakEnd('November 23-29: Thanksgiving break', '2026-11-23'), '2026-11-29');
  assert.equal(breakEnd('Winter break Dec 21 - Jan 4', '2026-12-21'), '2027-01-04');
  assert.equal(breakEnd('HOLIDAY', '2026-11-29'), null);
  assert.equal(breakEnd('Break 1/5-6/30', '2026-01-05'), null, 'never more than 3 weeks');
  const { breakName, breakSpans } = await import('../../packs/school/ui/itemRules.ts');
  assert.equal(breakName('Thanksgiving Break 11/25/26-11/27/26 -- No Class'), 'Thanksgiving Break');
  assert.equal(breakName('November 23-29: Thanksgiving break'), 'Thanksgiving break');
  assert.equal(breakName('HOLIDAY'), 'Holiday');
  const spans = breakSpans([
    { id: '1', courseCode: 'BIO1112', type: 'break', title: 'Thanksgiving Break 11/25/26-11/27/26 -- No Class', date: '2026-11-25', dateEnd: '2026-11-27' },
    { id: '2', courseCode: 'CHE1011', type: 'break', title: 'Thanksgiving Break', date: '2026-11-25', dateEnd: '2026-11-27' },
    { id: '3', courseCode: 'BIO1112', type: 'lecture', title: 'Lecture', date: '2026-11-25' }
  ]);
  assert.equal(spans.length, 1);
  assert.deepEqual(spans[0].codes, ['BIO1112', 'CHE1011']);
});
