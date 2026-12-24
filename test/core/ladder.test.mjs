// The access order (electron/core/logins/ladder.cjs): the site's API first, then a connection, then the page as text,
// and a picture only for something that is a picture; a rung with nothing passes to the next, a passing failure is
// tried once more, and what was tried comes back with the answer.
//   node --test test/core/ladder.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createLadder, ORDER, passing } = require('../../electron/core/logins/ladder.cjs');
const quick = { waitMs: 0, sleep: async () => {} };

test('the order is api, connector, page, vision, whatever order the rungs are handed in', async () => {
  assert.deepEqual(ORDER, ['api', 'connector', 'page', 'vision']);
  const calls = [];
  const l = createLadder({ vision: async () => (calls.push('vision'), 'seen'), page: async () => (calls.push('page'), 'text'), api: async () => (calls.push('api'), null), connector: async () => (calls.push('connector'), undefined) }, quick);
  assert.deepEqual(l.order, ORDER);
  const r = await l.read('the syllabus');
  assert.deepEqual([r.ok, r.rung, r.value], [true, 'page', 'text']);
  assert.deepEqual(r.tried, [{ rung: 'api', why: 'nothing there' }, { rung: 'connector', why: 'nothing there' }]);
  assert.deepEqual(calls, ['api', 'connector', 'page'], 'the first rung that answers wins; nothing after it runs');
});

test('vision is only for a picture: text is never read by looking at it', async () => {
  let looked = 0;
  const l = createLadder({ page: async () => null, vision: async () => (looked++, 'a diagram of a cell') }, quick);
  const text = await l.read('a page');
  assert.deepEqual([text.ok, looked], [false, 0]);
  assert.deepEqual(text.tried, [{ rung: 'page', why: 'nothing there' }, { rung: 'vision', why: 'not a picture' }]);
  const picture = await l.read('a figure', { image: true });
  assert.deepEqual([picture.ok, picture.rung, looked], [true, 'vision', 1]);
});

test('a failure that passes (a timeout, 429, a server error) is tried once more; any other goes straight to the next rung', async () => {
  let api = 0;
  const steps = [];
  const l = createLadder({ api: async () => { api++; if (api === 1) throw Object.assign(new Error('answered 503'), { status: 503 }); return 'data'; } }, { ...quick, onStep: (s) => steps.push([s.rung, s.ok, s.why || '']) });
  assert.deepEqual([(await l.read('grades')).value, api], ['data', 2]);
  assert.deepEqual(steps, [['api', false, 'answered 503'], ['api', true, '']]);

  let denied = 0;
  const r = await createLadder({ api: async () => { denied++; throw Object.assign(new Error('answered 401'), { status: 401 }); }, page: async () => 'the page' }, quick).read('grades');
  assert.deepEqual([denied, r.rung, r.tried], [1, 'page', [{ rung: 'api', why: 'answered 401' }]]);
  assert.equal(passing({ status: 429 }), true);
  assert.equal(passing({ status: 404 }), false);
  assert.equal(passing(new Error('net::ERR_CONNECTION_RESET')), true);
});

test('each rung has a time limit; `only` keeps a read to the rungs named; with nothing anywhere it says what was tried', async () => {
  const slow = createLadder({ api: () => new Promise(() => {}), page: async () => 'text' }, { ...quick, timeoutMs: 20, retries: 0 });
  const r = await slow.read({ what: 'the calendar' });
  assert.equal(r.rung, 'page');
  assert.match(r.tried[0].why, /api for the calendar timed out/);
  const only = await createLadder({ api: async () => 'data', page: async () => 'text' }, quick).read('x', { only: ['page'] });
  assert.equal(only.rung, 'page');
  const none = await createLadder({}, quick).read('x');
  assert.deepEqual(none, { ok: false, rung: '', value: null, tried: [] });
});
