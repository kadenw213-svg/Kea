// Stage 14's sweep, kept from coming back (docs/contracts/stage14.md):
// - a toast never covers the message box (it shows at the top of the window);
// - the daily briefing follows Personal's preferences.
//   node --test test/core/sweep14.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

test('toasts show at the top of the window, clear of the message box', () => {
  const rule = read('src/styles/global.css').split('.toasts {')[1].split('}')[0];
  assert.match(rule, /\n\s*top: 10px;/);
  assert.doesNotMatch(rule, /\bbottom:/);
});

test('the briefing follows Personal’s preferences: hidden, or without what ran; what waits is never dropped while shown', () => {
  const { withPrefs } = require('../../electron/core/brain/briefing.cjs');
  const b = { due: { overdue: [1], today: [2], soon: [3] }, ran: ['a job'], waiting: { questions: ['q'], paused: [], running: 1, outbox: 2 }, research: ['r'], notes: { tidied: ['n'], stale: [] } };
  assert.equal(withPrefs(b, null), b, 'Personal off: as it was');
  assert.equal(withPrefs(b, { show: true, ran: true, days: 7 }), b);
  const quiet = withPrefs(b, { ran: false });
  assert.deepEqual(quiet.ran, []);
  assert.deepEqual([quiet.due, quiet.waiting], [b.due, b.waiting]);
  const off = withPrefs(b, { show: false });
  assert.deepEqual([off.due, off.ran, off.waiting.questions, off.research], [{ overdue: [], today: [], soon: [] }, [], [], []]);
});
