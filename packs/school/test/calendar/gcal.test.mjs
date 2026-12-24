// Google Calendar sync: Kea's events as Google events, and only what changed is sent.
// Run: node --test packs/school/test/calendar/gcal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _test: G } = require('../../../../electron/core/connect/gcal.cjs');

test('event ids are stable and use only the characters Google allows', () => {
  const a = G.gid('item:42');
  assert.equal(a, G.gid('item:42'));
  assert.notEqual(a, G.gid('item:43'));
  assert.match(a, /^[0-9a-v]{5,1024}$/);
});

test('all-day events end the next day (Google’s end is exclusive); a due time gets 30 minutes', () => {
  const d = G.toGoogle({ id: 'x', title: 'ENG 102: Essay 2', allDay: true, start: '2026-11-28' });
  assert.deepEqual([d.start.date, d.end.date], ['2026-11-28', '2026-11-29']);
  const t = G.toGoogle({ id: 'y', title: 'Quiz', start: '2026-11-28T06:59:00Z' }, 'America/Denver');
  assert.equal(t.start.dateTime, '2026-11-28T06:59:00Z');
  assert.equal(t.end.dateTime, '2026-11-28T07:29:00Z');
  assert.equal(t.start.timeZone, 'America/Denver');
});

test('a Kea event shows formatted in Google: kind in bold, the lines, the details, named links, a colour', () => {
  const g = G.toGoogle({ id: 'q', title: 'BIO1112 · Quiz 9', start: '2026-11-28T06:29:00Z', end: '2026-11-28T06:59:00Z', notes: 'x', detail: { type: 'quiz', lines: ['Quiz · BIO1112', 'Due 11:59 PM · 10 points'], about: 'Chapters <52> & 53', links: [{ label: 'Take the quiz', url: 'https://d2l.example/q?a=1&b=2' }], codes: ['BIO1112'] } }, 'America/Denver');
  assert.equal(g.description, '<b>Quiz · BIO1112</b><br><br>Due 11:59 PM · 10 points<br><br>Chapters &lt;52&gt; &amp; 53<br><br><a href="https://kadensdesktop.tailc64e1d.ts.net/open?i=q&amp;d=2026-11-28">Open in Kea</a><br><a href="https://d2l.example/q?a=1&amp;b=2">Take the quiz</a><br><br><i>From Kea</i>');
  assert.equal(g.colorId, '6');
  assert.deepEqual(g.source, { title: 'Take the quiz', url: 'https://d2l.example/q?a=1&b=2' });
  const br = G.toGoogle({ id: 'b', title: 'Thanksgiving Break · No class', allDay: true, start: '2026-11-25', end: '2026-11-27', notes: '', detail: { type: 'break', lines: ['Break · BIO1112'], about: '', links: [], codes: ['BIO1112'] } });
  assert.deepEqual([br.start.date, br.end.date, br.transparency], ['2026-11-25', '2026-11-28', 'transparent']);
});

test('notes and the link go in the description', () => {
  const g = G.toGoogle({ id: 'z', title: 'Lab 4', allDay: true, start: '2026-12-01', notes: 'Bring goggles', url: 'https://school.edu/lab4' });
  assert.equal(g.description, 'Bring goggles\n\nhttps://school.edu/lab4');
});

test('only new or changed events are sent, and removed ones are deleted', () => {
  const ev = [
    { id: 'a', title: 'A', allDay: true, start: '2026-12-01' },
    { id: 'b', title: 'B', allDay: true, start: '2026-12-02' }
  ];
  const first = G.diff({}, ev, 'UTC');
  assert.equal(first.upserts.length, 2);
  const same = G.diff(first.next, ev, 'UTC');
  assert.equal(same.upserts.length, 0);
  assert.equal(same.deletes.length, 0);
  const changed = G.diff(first.next, [{ ...ev[0], title: 'A moved' }], 'UTC');
  assert.equal(changed.upserts.length, 1);
  assert.deepEqual(changed.deletes, [G.gid('b')]);
});

// Kea 0.166 (owner, 2026-12-12: Google Calendar "is completely useless and clutters"; "closer to Kea's calendar in
// showing what is due and when"). Reproduced on a copy of a real term: week-long "Chapter 9" and "No reading: the class
// schedule ... lists nothing after ..." banners, due work as half-hour blocks before midnight, two "Kea" calendars.
const cs = require('../../main/calendarShare.cjs');
const due = cs.toEvent({ id: 'a1', type: 'assignment', title: 'Lab 11 Handout', courseCode: 'BIO1112', date: '2026-11-16', due: '23:59' });
const week = cs.toEvent({ id: 'w1', type: 'weekly_reading', title: 'No reading: the class schedule lists nothing after the final', courseCode: 'BIO1112', date: '2026-12-07', dateEnd: '2026-12-13' });
const lecture = cs.toEvent({ id: 'l1', type: 'lecture', title: 'Chapter 54: Community Ecology', courseCode: 'BIO1112', date: '2026-11-16', start: '17:30', end: '18:45' });
const quiz = cs.toEvent({ id: 'q1', type: 'quiz', title: 'Online Quiz 5 (D2L quiz 1470283)', courseCode: 'BIO1112', date: '2026-11-01', due: '23:59' });

test('Google gets what is due and when: no week banners, due work on its day with the time, classes at their time', () => {
  const out = G.forGoogle([due, week, lecture, quiz]);
  assert.deepEqual(out.map((e) => e.title), ['BIO1112 · Lab 11 Handout · due 11:59 PM', 'BIO1112 · Class: Chapter 54: Community Ecology', 'BIO1112 · Online Quiz 5 · due 11:59 PM']);
  assert.deepEqual([out[0].allDay, out[0].start, out[0].end], [true, '2026-11-16', undefined]);
  assert.equal(out[1].allDay, undefined);
  const g = G.toGoogle(out[0], 'America/Denver');
  assert.deepEqual([g.start.date, g.end.date], ['2026-11-16', '2026-11-17']);
});

test('Advanced: week readings kept, and due work as the half-hour block', () => {
  const out = G.forGoogle([due, week], { readings: true, dueAs: 'block' });
  assert.equal(out.length, 2);
  assert.equal(out[0].title, 'BIO1112 · Lab 11 Handout');
  assert.ok(out[0].start.endsWith('Z') && !out[0].allDay);
});

test('every PC keeps the same "Kea" calendar (the lowest id) and the extras go; other calendars are never touched', () => {
  const D = 'Your Kea calendar: classes, assignments, work and personal events. Kea keeps it up to date; changes made here are replaced.';
  const list = [
    { id: 'zz@group', summary: 'Kea', description: D, accessRole: 'owner' },
    { id: 'aa@group', summary: 'Kea', description: D, accessRole: 'owner' },
    { id: 'me@gmail.com', summary: 'Kea', description: 'mine', accessRole: 'owner' },
    { id: 'holidays', summary: 'Holidays', accessRole: 'reader' }
  ];
  assert.deepEqual(G.pickCalendar(list), { keep: 'aa@group', extra: ['zz@group'] });
  assert.deepEqual(G.pickCalendar([]), { keep: null, extra: [] });
});
