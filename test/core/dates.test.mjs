// core/dates: the one feed of dated items (electron/core/dates/index.cjs, docs/contracts/stage4.md section 6).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dates = require('../../electron/core/dates/index.cjs');
beforeEach(() => dates._test.reset());

// (Times without a zone are this PC's clock, as a pack gives them from its own data.)
const shift = (id, day, hm, extra = {}) => ({ id, kind: 'shift', title: `Shift ${id}`, start: `${day}T${hm}:00`, end: `${day}T17:00:00`, ...extra });
/** What loaded packs gave ctx.dates.provide, as the loader hands it over. */
const packs = (o) => dates._test.packs(() => Object.entries(o).map(([pack, fn]) => ({ pack, fn })));

test('the feed is every loaded pack, earliest first, each item stamped with its pack', async () => {
  packs({
    work: () => [shift('b', '2027-01-05', '13:00'), shift('a', '2027-01-05', '08:00')],
    personal: async () => [{ id: 'p1', title: 'Dentist', start: '2027-01-04' }, { id: 'p2', title: 'All day on the 5th', start: '2027-01-05' }]
  });
  const got = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(got.map((i) => `${i.pack}:${i.id}`), ['personal:p1', 'personal:p2', 'work:a', 'work:b']);
  assert.deepEqual({ kind: got[0].kind, allDay: got[0].allDay, date: got[0].date }, { kind: 'event', allDay: true, date: '2027-01-04' });
  assert.deepEqual({ allDay: got[2].allDay, date: got[2].date, dateEnd: got[2].dateEnd }, { allDay: false, date: '2027-01-05', dateEnd: undefined });
  assert.deepEqual(dates.sources(), ['work', 'personal']);
});

test('a pack that is turned off is no longer asked: its items are gone at the next read', async () => {
  const on = { work: () => [shift('a', '2027-01-05', '08:00')], personal: () => [{ id: 'p', title: 'Dentist', start: '2027-01-04' }] };
  packs(on);
  assert.equal((await dates.items()).length, 2);
  delete on.work;
  packs(on);
  assert.deepEqual((await dates.items()).map((i) => i.pack), ['personal']);
});

test('only the asked days, counting an item that lasts into them', async () => {
  packs({
    personal: () => [
      { id: 'before', title: 'Before', start: '2026-12-30' },
      { id: 'span', title: 'Trip', start: '2026-12-30', end: '2027-01-02' },
      { id: 'in', title: 'In', start: '2027-01-10' },
      { id: 'after', title: 'After', start: '2027-02-01' }
    ]
  });
  const got = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(got.map((i) => i.id), ['span', 'in']);
  assert.equal(got[0].dateEnd, '2027-01-02');
  assert.equal((await dates.items()).length, 4);
});

test('a timed item that ends at midnight ends on the day before; overnight ends on the next day', async () => {
  packs({
    work: () => [
      { id: 'late', title: 'Close', start: '2027-01-05T18:00:00', end: '2027-01-06T00:00:00' },
      { id: 'night', title: 'Night', start: '2027-01-05T22:00:00', end: '2027-01-06T06:00:00' }
    ]
  });
  const got = await dates.items();
  assert.deepEqual(got.map((i) => [i.id, i.date, i.dateEnd]), [['late', '2027-01-05', undefined], ['night', '2027-01-05', '2027-01-06']]);
});

test('a provider is asked for the days it is given, and its own fields pass through', async () => {
  let asked = null;
  packs({ work: (q) => ((asked = q), [shift('a', '2027-01-05', '08:00', { group: 'Pool', orgId: 'org1', open: { place: 'work' } })]) });
  const [i] = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(asked, { from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual({ orgId: i.orgId, group: i.group, open: i.open }, { orgId: 'org1', group: 'Pool', open: { place: 'work' } });
});

test('items without an id, a title or a real start are left out, and an id is given once', async () => {
  packs({
    work: () => [null, { id: 'x', title: '', start: '2027-01-05' }, { id: 'y', title: 'No date', start: 'soon' }, { title: 'No id', start: '2027-01-05' }, { id: 'ok', title: 'Ok', start: '2027-01-05', end: 'later' }, { id: 'ok', title: 'Twice', start: '2027-01-05' }]
  });
  const got = await dates.items();
  assert.equal(got.length, 1);
  assert.deepEqual({ id: got[0].id, title: got[0].title, end: got[0].end }, { id: 'ok', title: 'Ok', end: undefined });
});

test('one pack, or every pack but one', async () => {
  packs({ work: () => [shift('a', '2027-01-05', '08:00')], school: () => [{ id: 's', title: 'Essay due', start: '2027-01-06', kind: 'due' }] });
  assert.deepEqual((await dates.items({ pack: 'work' })).map((i) => i.id), ['a']);
  assert.deepEqual((await dates.items({ except: 'school' })).map((i) => i.id), ['a']);
  assert.deepEqual((await dates.items({ pack: ['work', 'school'] })).map((i) => i.id), ['a', 's']);
});

test('a provider that fails leaves the others in the feed', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    packs({
      work: () => {
        throw new Error('offline');
      },
      personal: () => [{ id: 'p', title: 'Dentist', start: '2027-01-04' }]
    });
    assert.deepEqual((await dates.items()).map((i) => i.id), ['p']);
  } finally {
    console.warn = warn;
  }
});

test('the core can publish a source of its own, stop it, and tell the listeners', async () => {
  const heard = [];
  const off = dates.onChanged((s) => heard.push(s));
  const stop = dates.publish('gcal', () => [{ id: 'g', title: 'Flight', start: '2027-01-05' }]);
  assert.deepEqual((await dates.items()).map((i) => `${i.pack}:${i.id}`), ['gcal:g']);
  dates.changed('gcal');
  stop();
  assert.deepEqual(await dates.items(), []);
  assert.deepEqual(heard, ['gcal', 'gcal', 'gcal']);
  off();
  dates.changed('work');
  assert.equal(heard.length, 3);
  assert.throws(() => dates.publish('Work!', () => []), /short lowercase id/);
  assert.throws(() => dates.publish('work', []), /function/);
});
