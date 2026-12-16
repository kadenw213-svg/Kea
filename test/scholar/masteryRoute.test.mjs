// Made-by-you classes open mastery from every Study button (H1, audit 2026-12-11): src/lib/masteryRoute.ts decides
// where, and src/components/scholar/openStudyFor.ts is the only way the calendar, the item sheet, the week list, the
// Week overview and Home open Study.
// Run: node --test test/scholar/masteryRoute.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { masteryStudyFor } from '../../src/lib/masteryRoute.ts';
import { weekPlan } from '../../src/components/scholar/weekPlan.ts';

const ch = (n, o = {}) => ({ label: `Chapter ${n}`, unlocked: false, pct: 0, test: { ready: false, passed: null }, ...o });

test('a chapter that is open and unfinished is learned; one whose test is ready gets its test', () => {
  const m = { chapters: [ch(1, { unlocked: true, pct: 1, test: { ready: true, passed: null } }), ch(2)], next: { kind: 'test', label: 'Chapter 1' } };
  assert.deepEqual(masteryStudyFor(m, ['Chapter 1']), { kind: 'test', label: 'Chapter 1' });
  const m2 = { chapters: [ch(1, { unlocked: true, pct: 0.4 })], next: { kind: 'learn', label: 'Chapter 1', sub: null } };
  assert.deepEqual(masteryStudyFor(m2, ['Ch 1']), { kind: 'learn', label: 'Chapter 1' });
});

test('a target for a later, locked chapter continues where the person really is (nothing is skipped)', () => {
  const m = { chapters: [ch(1, { unlocked: true, pct: 0.5 }), ch(2), ch(3)], next: { kind: 'learn', label: 'Chapter 1', sub: '1.2' } };
  assert.deepEqual(masteryStudyFor(m, ['Chapter 3']), { kind: 'learn', label: 'Chapter 1' });
});

test('a cumulative review target opens the review once it is ready', () => {
  const passed = { unlocked: true, pct: 1, test: { ready: true, passed: true } };
  const m = { chapters: [ch(1, passed), ch(2, passed), ch(3, { ...passed, review: { id: 'Review 1', chapters: ['Chapter 1', 'Chapter 2', 'Chapter 3'], ready: true, passed: null } }), ch(4)], next: { kind: 'review', id: 'Review 1' } };
  assert.deepEqual(masteryStudyFor(m, ['Chapter 1', 'Chapter 2', 'Chapter 3']), { kind: 'review', id: 'Review 1' });
});

test('still being made, finished, or no map: the class page', () => {
  assert.deepEqual(masteryStudyFor({ making: true, chapters: [] }, ['Chapter 1']), { kind: 'class' });
  assert.deepEqual(masteryStudyFor({ chapters: [ch(1, { unlocked: true, pct: 1, test: { ready: true, passed: true } })], next: { kind: 'done' } }, ['Chapter 1']), { kind: 'class' });
  assert.deepEqual(masteryStudyFor(null, []), { kind: 'class' });
});

test('every Study button outside the class page goes through openStudyFor, not straight to the ordinary Study page', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  for (const f of ['src/components/scholar/ScholarScreen.tsx', 'src/components/scholar/WeekOverview.tsx', 'src/components/home/homeData.ts']) {
    const s = read(f);
    assert.ok(!/openStudyHub\(/.test(s), `${f} calls openStudyHub directly`);
    assert.ok(/openStudyFor(Item)?\(/.test(s), `${f} uses openStudyFor`);
  }
  // Since 0.180 a made class opens the same Study page as a scanned class (owner, 2026-12-16), not its own path.
  const o = read('src/components/scholar/openStudyFor.ts');
  assert.match(o, /openStudyHub\(scope\)/);
  assert.ok(!/openMade|madeStudyFor/.test(o), 'openStudyFor no longer sends made classes to their own path');
});

test('the Week overview calls a made class’s pace target a target, not "Study for"', () => {
  const C = [{ id: 'own', code: 'MYBIO101' }];
  const items = [{ id: 't3', courseId: 'own', courseCode: 'MYBIO101', type: 'quiz', title: 'Chapter 3 test (target)', date: '2026-12-11', dateEnd: null, done: null, optional: false, covered: ['Chapter 3'], readings: [] }];
  const p = weekPlan(items, C, '2026-12-06', '2026-12-12');
  assert.match(p.classes[0].goal, /^Chapter 3 test target · /);
  assert.ok(!/Study for/.test(p.classes[0].goal));
});
