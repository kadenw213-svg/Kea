// The class page's lists (src/components/scholar/classPageRules.ts, 2026-12-13 usability review): long lists fold
// after a few rows, a class with no weeks built shows what's coming up, and the class list's badge says what it counts.
//   node --test test/scholar/classPage.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let R;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-classpage-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/components/scholar/classPageRules.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  R = require(out);
  fs.rmSync(out, { force: true });
});

test('34 missing rows fold to 5 with "Show all 34"; open shows every one', () => {
  const list = Array.from({ length: 34 }, (_, i) => i);
  const folded = R.foldList(list, false);
  assert.equal(folded.shown.length, 5);
  assert.equal(folded.hidden, 29);
  assert.deepEqual(R.foldList(list, true), { shown: list, hidden: 0 });
});

test('short lists never fold (and one extra row is shown rather than hidden behind a button)', () => {
  for (const n of [0, 1, 5, 6]) assert.equal(R.foldList(Array.from({ length: n }), false).hidden, 0, String(n));
  assert.equal(R.foldList(Array.from({ length: 7 }), false).hidden, 2);
  // Feedback folds after two.
  assert.deepEqual(R.foldList(['a', 'b', 'c', 'd'], false, 2), { shown: ['a', 'b'], hidden: 2 });
});

test('coming up: work and tests from today, soonest first, without done, withdrawn, week overviews or sessions', () => {
  let n = 0;
  const it = (type, date, extra = {}) => ({ id: `i${++n}`, type, date, due: null, start: null, done: null, withdrawn: false, ...extra });
  const todo = new Set(['assignment', 'quiz', 'exam', 'midterm']);
  const items = [
    it('assignment', '2026-12-01'),
    it('assignment', '2026-12-20', { due: '23:59' }),
    it('midterm', '2026-12-15'),
    it('lecture', '2026-12-14'),
    it('weekly_reading', '2026-12-14'),
    it('quiz', '2026-12-14', { done: '2026-12-10' }),
    it('assignment', '2026-12-14', { withdrawn: true }),
    it('quiz', '2026-12-13', { due: '09:00' })
  ];
  const got = R.comingUp(items, '2026-12-13', (i) => todo.has(i.type));
  assert.deepEqual(got.map((i) => [i.type, i.date]), [
    ['quiz', '2026-12-13'],
    ['midterm', '2026-12-15'],
    ['assignment', '2026-12-20']
  ]);
  assert.equal(R.comingUp(items, '2026-12-13', (i) => todo.has(i.type), 1).length, 1);
});

test('the class list badge says what it counts', () => {
  assert.equal(R.dueBadge(2), '2 due');
});

test('the book chapter in a reading label (the class numbers chapters its own way)', () => {
  assert.equal(R.bookChapter('Textbook (Connect eBook) - opens at Ch 22; go to Ch 26: History of Life on Earth and Human Evolution'), '26');
  assert.equal(R.bookChapter('Textbook (Connect eBook) - Ch 22: An Introduction to Evolution'), '22');
  assert.equal(R.bookChapter('OpenStax Biology 2e'), null);
  assert.equal(R.bookChapter(null), null);
});
