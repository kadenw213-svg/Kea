// core/dates: the one feed of dated items (electron/core/dates/index.cjs).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dates = require('../../electron/core/dates/index.cjs');
beforeEach(() => dates._test.reset());

const shift = (id, date, start, extra = {}) => ({ id, kind: 'shift', title: `Shift ${id}`, date, start, end: '17:00', ...extra });

test('the feed is every publisher, earliest first, each item stamped with its source', async () => {
  dates.publish('work', () => [shift('b', '2027-01-05', '13:00'), shift('a', '2027-01-05', '08:00')]);
  dates.publish('personal', async () => [{ id: 'p1', title: 'Dentist', date: '2027-01-04' }]);
  const got = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(got.map((i) => `${i.source}:${i.id}`), ['personal:p1', 'work:a', 'work:b']);
  assert.equal(got[0].kind, 'event');
  assert.equal(got[0].start, undefined);
  assert.deepEqual(dates.sources(), ['work', 'personal']);
});

test('only the asked days, counting an item that lasts into them', async () => {
  dates.publish('personal', () => [
    { id: 'before', title: 'Before', date: '2026-12-30' },
    { id: 'span', title: 'Trip', date: '2026-12-30', dateEnd: '2027-01-02' },
    { id: 'in', title: 'In', date: '2027-01-10' },
    { id: 'after', title: 'After', date: '2027-02-01' }
  ]);
  assert.deepEqual((await dates.items({ from: '2027-01-01', to: '2027-01-31' })).map((i) => i.id), ['span', 'in']);
  assert.equal((await dates.items()).length, 4);
});

test('a publisher asked for the days it is given, and its own fields pass through', async () => {
  let asked = null;
  dates.publish('work', (q) => ((asked = q), [shift('a', '2027-01-05', '08:00', { group: { id: 'org1', label: 'Pool' }, orgId: 'org1' })]));
  const [i] = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(asked, { from: '2027-01-01', to: '2027-01-31' });
  assert.equal(i.orgId, 'org1');
  assert.deepEqual(i.group, { id: 'org1', label: 'Pool' });
});

test('items without an id, a title or a real date are left out; a bad time makes it all day', async () => {
  dates.publish('work', () => [null, { id: 'x', title: '', date: '2027-01-05' }, { id: 'y', title: 'No date', date: 'soon' }, { title: 'No id', date: '2027-01-05' }, { id: 'ok', title: 'Ok', date: '2027-01-05', start: '9am', end: '10:00', dateEnd: '2027-01-01' }, { id: 'ok', title: 'Twice', date: '2027-01-05' }]);
  const got = await dates.items();
  assert.equal(got.length, 1);
  assert.deepEqual({ id: got[0].id, start: got[0].start, end: got[0].end, dateEnd: got[0].dateEnd }, { id: 'ok', start: undefined, end: undefined, dateEnd: undefined });
});

test('one source, or every source but one', async () => {
  dates.publish('work', () => [shift('a', '2027-01-05', '08:00')]);
  dates.publish('school', () => [{ id: 's', title: 'Essay due', date: '2027-01-06', kind: 'due' }]);
  assert.deepEqual((await dates.items({ source: 'work' })).map((i) => i.id), ['a']);
  assert.deepEqual((await dates.items({ except: 'school' })).map((i) => i.id), ['a']);
  assert.deepEqual((await dates.items({ source: ['work', 'school'] })).map((i) => i.id), ['a', 's']);
});

test('a publisher that fails leaves the others in the feed', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    dates.publish('work', () => {
      throw new Error('offline');
    });
    dates.publish('personal', () => [{ id: 'p', title: 'Dentist', date: '2027-01-04' }]);
    assert.deepEqual((await dates.items()).map((i) => i.id), ['p']);
  } finally {
    console.warn = warn;
  }
});

test('turning a publisher off takes its items out at once, and tells the listeners', async () => {
  const heard = [];
  const off = dates.onChanged((s) => heard.push(s));
  const stop = dates.publish('work', () => [shift('a', '2027-01-05', '08:00')]);
  dates.changed('work');
  stop();
  assert.deepEqual(await dates.items(), []);
  assert.deepEqual(heard, ['work', 'work', 'work']);
  off();
  dates.publish('work', () => []);
  assert.equal(heard.length, 3);
});

test('publishing again replaces the source; the first stop no longer removes it', async () => {
  const stop1 = dates.publish('work', () => [shift('old', '2027-01-05', '08:00')]);
  dates.publish('work', () => [shift('new', '2027-01-05', '08:00')]);
  stop1();
  assert.deepEqual((await dates.items()).map((i) => i.id), ['new']);
});

test('a source is a short lowercase id and a publisher is a function', () => {
  assert.throws(() => dates.publish('Work!', () => []), /short lowercase id/);
  assert.throws(() => dates.publish('work', []), /function/);
});
