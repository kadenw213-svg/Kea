// Other packs' dated items on School's calendar (packs/school/main/datedItems.cjs): what the core's feed gives, as the
// calendar's own items. A shift, an organization's class session and an expiring certification look as they did when
// the calendar read Work itself (before Kea 0.201).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dates = require('../../electron/core/dates/index.cjs');
const D = require('../../packs/school/main/datedItems.cjs');

const BLANK = { due: null, module: null, locationUsual: false, instructor: null, contact: null, sourceWording: null, weeklyLinks: [], covered: [], studyFocus: [], points: null, optional: false, tentative: false, done: null, handIn: null, readings: [] };
// (Times on this PC's clock, as the calendar shows them.)
const at = (h, m = 0, day = 2) => new Date(2026, 11, day, h, m).toISOString();

test('a shift, a class session and a certification from the feed are calendar items of their kinds', async () => {
  dates._test.reset();
  dates._test.packs(() => [
    {
      pack: 'work',
      fn: () => [
        { id: 'shift:1', kind: 'shift', title: 'Lifeguard', start: at(8), end: at(12, 30), location: 'Deck', links: [], group: 'Pool', groupId: 'work:o' },
        { id: 'class:2', kind: 'class', title: 'CPR renewal', start: at(18), end: at(19), location: 'Online', links: [{ label: 'Join the meeting', url: 'https://meet.example/x', kind: 'meeting' }], group: 'Pool', groupId: 'work:o' },
        { id: 'cert:3', kind: 'cert', title: 'Lifeguard certification expires', start: '2026-12-20', description: 'Renew it with Pool before this date.', group: 'Pool', groupId: 'work:o' },
        { id: 'shift:4', kind: 'shift', title: 'Night', start: at(22), end: at(6, 0, 3), group: 'Pool', groupId: 'work:o' },
        { id: 'shift:5', kind: 'shift', title: 'Close', start: at(18, 0, 4), end: at(0, 0, 5), group: 'Pool', groupId: 'work:o' }
      ]
    },
    { pack: 'school', fn: () => [{ id: 's', kind: 'due', title: 'Essay', start: '2026-12-02' }] }
  ]);
  const got = await D.calendarItems({ from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(got, [
    { ...BLANK, id: 'work:shift:1', courseId: 'work:o', courseCode: 'Pool', type: 'work_shift', title: 'Lifeguard', date: '2026-12-02', dateEnd: null, start: '08:00', end: '12:30', location: 'Deck', description: null, links: [] },
    { ...BLANK, id: 'work:class:2', courseId: 'work:o', courseCode: 'Pool', type: 'class_session', title: 'CPR renewal', date: '2026-12-02', dateEnd: null, start: '18:00', end: '19:00', location: 'Online', description: null, links: [{ label: 'Join the meeting', url: 'https://meet.example/x', kind: 'meeting' }] },
    { ...BLANK, id: 'work:shift:4', courseId: 'work:o', courseCode: 'Pool', type: 'work_shift', title: 'Night', date: '2026-12-02', dateEnd: '2026-12-03', start: '22:00', end: '06:00', location: null, description: null, links: [] },
    { ...BLANK, id: 'work:shift:5', courseId: 'work:o', courseCode: 'Pool', type: 'work_shift', title: 'Close', date: '2026-12-04', dateEnd: null, start: '18:00', end: '00:00', location: null, description: null, links: [] },
    { ...BLANK, id: 'work:cert:3', courseId: 'work:o', courseCode: 'Pool', type: 'administrative_deadline', title: 'Lifeguard certification expires', date: '2026-12-20', dateEnd: null, start: null, end: null, location: null, description: 'Renew it with Pool before this date.', links: [] }
  ]);
});

test('School’s own items are left out, a pack that is off gives nothing, and a change redraws the calendar', async () => {
  dates._test.reset();
  dates._test.packs(() => [{ pack: 'school', fn: () => [{ id: 's', kind: 'due', title: 'Essay', start: '2026-12-02' }] }]);
  assert.deepEqual(await D.calendarItems({ from: '2026-12-01', to: '2026-12-31' }), []);
  let redrawn = 0;
  const off = D.watch(() => redrawn++);
  dates.changed('work');
  dates.changed('school');
  dates.changed('');
  off();
  dates.changed('work');
  assert.equal(redrawn, 2);
});
