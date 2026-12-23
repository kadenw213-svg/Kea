// Personal events on the Kea calendar: repeating, reminding, shown beside classes.
// Run: node --test test/calendar/personalEvents.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _test: P } = require('../../packs/personal/main/personalEvents.cjs');

test('an event needs a name and a date; times are kept only when it isn’t all day', () => {
  assert.throws(() => P.clean({ date: '2026-12-01' }), /name/);
  assert.throws(() => P.clean({ title: 'Dentist' }), /date/);
  const e = P.clean({ title: 'Dentist', date: '2026-12-01', allDay: false, start: '14:30', end: '15:00', remind: [60] });
  assert.equal(e.allDay, false);
  assert.equal(e.start, '14:30');
  assert.deepEqual(e.remind, [60]);
  assert.equal(P.clean({ title: 'Mom’s birthday', date: '1970-03-04' }).allDay, true);
});

test('a birthday repeats every year, found quickly however long ago it started', () => {
  const e = P.clean({ title: 'Mom’s birthday', date: '1970-03-04', repeat: 'yearly' });
  assert.deepEqual(P.occurrences(e, '2026-01-01', '2027-12-31'), ['2026-03-04', '2027-03-04']);
});

test('monthly on the 31st falls on the last day of short months; Feb 29 yearly on Feb 28', () => {
  const bill = P.clean({ title: 'Rent', date: '2026-01-31', repeat: 'monthly' });
  assert.deepEqual(P.occurrences(bill, '2026-01-01', '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  const leap = P.clean({ title: 'Leap', date: '2024-02-29', repeat: 'yearly' });
  assert.deepEqual(P.occurrences(leap, '2025-01-01', '2025-12-31'), ['2025-02-28']);
});

test('every few years (a recertification), weekly, until a date, and one-off', () => {
  const cert = P.clean({ title: 'CPR recertification', date: '2025-06-10', repeat: 'years', every: 2 });
  assert.deepEqual(P.occurrences(cert, '2026-01-01', '2031-12-31'), ['2027-06-10', '2029-06-10', '2031-06-10']);
  const gym = P.clean({ title: 'Gym', date: '2026-11-02', repeat: 'weekly', until: '2026-11-20' });
  assert.deepEqual(P.occurrences(gym, '2026-11-01', '2026-12-31'), ['2026-11-02', '2026-11-09', '2026-11-16']);
  const once = P.clean({ title: 'Party', date: '2026-11-28' });
  assert.deepEqual(P.occurrences(once, '2026-11-01', '2026-11-30'), ['2026-11-28']);
  assert.deepEqual(P.occurrences(once, '2026-12-01', '2026-12-31'), []);
});

test('each occurrence is a calendar item of its own', () => {
  const items = P.toItems([P.clean({ id: 'b1', title: 'Birthday', date: '2000-11-25', repeat: 'yearly' })], '2026-11-01', '2026-11-30');
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'personal:b1:2026-11-25');
  assert.equal(items[0].type, 'personal');
});

test('reminders fire once, ahead of time', () => {
  const e = P.clean({ id: 'd1', title: 'Dentist', date: '2026-12-01', allDay: false, start: '14:30', remind: [60 * 24] });
  const before = new Date(2026, 10, 30, 14, 0);
  const at = new Date(2026, 10, 30, 14, 31);
  assert.equal(P.dueReminders([e], new Set(), before).length, 0);
  const due = P.dueReminders([e], new Set(), at);
  assert.equal(due.length, 1);
  assert.equal(P.dueReminders([e], new Set([due[0].key]), at).length, 0);
});

test('on dates I pick: 9–5 on the 17th, 18th and 20th, each its own day, reminded each time', () => {
  const e = P.clean({ id: 'lg', title: 'Lifeguard recert', repeat: 'dates', date: '2026-12-20', dates: ['2026-12-20', '2026-12-17', '2026-12-18', '2026-12-18', 'bad'], allDay: false, start: '09:00', end: '17:00', remind: [60] });
  assert.equal(e.date, '2026-12-17', 'the earliest date leads');
  assert.deepEqual(e.dates, ['2026-12-17', '2026-12-18', '2026-12-20']);
  assert.equal(e.until, undefined);
  const items = P.toItems([e], '2026-12-01', '2026-12-31');
  assert.deepEqual(items.map((i) => [i.date, i.start, i.end, i.title]), [
    ['2026-12-17', '09:00', '17:00', 'Lifeguard recert'],
    ['2026-12-18', '09:00', '17:00', 'Lifeguard recert'],
    ['2026-12-20', '09:00', '17:00', 'Lifeguard recert']
  ]);
  assert.equal(P.dueReminders([e], new Set(), new Date(2026, 11, 18, 8, 30)).length, 2, 'the 17th and the 18th have both come due');
  assert.throws(() => P.clean({ title: 'x', repeat: 'dates', dates: [] }), /dates|date/);
  assert.equal(P.clean({ title: 'x', repeat: 'dates', date: '2026-12-01', dates: ['2026-12-01'] }).repeat, 'none', 'a single picked date is a one-off');
});

test('an event over several days is on every day of it, and so is each repeat', () => {
  const trip = P.clean({ id: 't', title: 'Conference', date: '2026-12-30', dateEnd: '2027-01-02' });
  const items = P.toItems([trip], '2026-12-31', '2027-01-31');
  assert.deepEqual(items.map((i) => i.date), ['2026-12-31', '2027-01-01', '2027-01-02'], 'a time that began before the range still shows');
  assert.equal(items[0].title, 'Conference (day 2 of 4)');
  assert.equal(items[0].id, 'personal:t:2026-12-31');
  const camp = P.clean({ title: 'Camp', date: '2026-07-10', dateEnd: '2026-07-11', repeat: 'yearly' });
  assert.deepEqual(P.daysOn(camp, '2027-01-01', '2027-12-31').map((d) => d.date), ['2027-07-10', '2027-07-11']);
  assert.deepEqual(P.dueReminders([P.clean({ ...trip, remind: [0] })], new Set(), new Date(2026, 11, 31, 9, 1)).map((r) => r.date), ['2026-12-30'], 'reminded only when it starts');
  assert.equal(P.clean({ title: 'x', date: '2026-12-05', dateEnd: '2026-12-01' }).dateEnd, undefined, 'an end before the start is dropped');
  assert.throws(() => P.clean({ title: 'x', date: '2026-01-01', dateEnd: '2026-12-31' }), /up to/);
});

test('every day, and weekly on chosen weekdays', () => {
  const daily = P.clean({ title: 'Meds', date: '2026-12-30', repeat: 'daily', until: '2027-01-02' });
  assert.deepEqual(P.occurrences(daily, '2026-12-01', '2027-01-31'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  // Mon, Wed, Fri from Wed Dec 2 2026: the Monday before the start is skipped.
  const gym = P.clean({ title: 'Gym', date: '2026-12-02', repeat: 'weekly', days: [5, 1, 3, 3, 9] });
  assert.deepEqual(gym.days, [1, 3, 5]);
  assert.deepEqual(P.occurrences(gym, '2026-11-29', '2026-12-12'), ['2026-12-02', '2026-12-04', '2026-12-07', '2026-12-09', '2026-12-11']);
  // Found quickly long after it started.
  assert.deepEqual(P.occurrences(gym, '2030-01-06', '2030-01-12'), ['2030-01-07', '2030-01-09', '2030-01-11']);
  // Weekly with no days chosen stays on its own weekday.
  assert.deepEqual(P.occurrences(P.clean({ title: 'x', date: '2026-12-02', repeat: 'weekly' }), '2026-12-01', '2026-12-16'), ['2026-12-02', '2026-12-09', '2026-12-16']);
});
