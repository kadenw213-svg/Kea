// Classes that have ended leave School's class list (src/components/scholar/pastClasses.ts, Kea 0.163): only current
// classes show; a finished one is kept under "Past classes". Run: node --test test/scholar/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pastAfter, isPastClass, splitPast } from '../../src/components/scholar/pastClasses.ts';

const fall = { id: 'bio', end: '2026-12-11' };
const spring = { id: 'eng', end: '2027-05-08' };
const selfPaced = { id: 'my', end: null };

test('a class is current through its end date and past the day after', () => {
  assert.equal(isPastClass(fall, '2026-12-11'), false);
  assert.equal(isPastClass(fall, '2026-12-12'), true);
  assert.equal(isPastClass({ end: '2026-12-11T23:59:00' }, '2026-12-12'), true);
});

test('a class with no end date (self-paced, unknown) is never past', () => {
  assert.equal(isPastClass(selfPaced, '2099-01-01'), false);
  assert.equal(isPastClass({ end: 'soon' }, '2099-01-01'), false);
  assert.equal(pastAfter(undefined), null);
});

test('the Advanced grace days keep a finished class in the list longer, across month ends', () => {
  assert.equal(pastAfter('2026-12-28', 7), '2027-01-04');
  assert.equal(isPastClass(fall, '2026-12-18', 7), false);
  assert.equal(isPastClass(fall, '2026-12-19', 7), true);
});

test('the list splits into current and past; hiding off keeps every class current', () => {
  const all = [fall, spring, selfPaced];
  assert.deepEqual(splitPast(all, '2026-12-12', 0), { current: [spring, selfPaced], past: [fall] });
  assert.deepEqual(splitPast(all, '2026-12-12', null), { current: all, past: [] });
  // (Between terms every class can be past: the list then shows only "Past classes".)
  assert.deepEqual(splitPast([fall], '2027-01-02', 0), { current: [], past: [fall] });
});

test('School lists only current classes, keeps the past ones behind "Past classes", and a deleted class leaves the calendar', () => {
  const screen = readFileSync(new URL('../../src/components/scholar/ScholarScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /\[\.\.\.current, \.\.\.\(showPast \? past : \[\]\)\]\.map/);
  assert.match(screen, /Past classes \(\$\{past\.length\}\)/);
  assert.match(screen, /api\.scholar\.deleteClass\(c\.id\)/);
  // (Any class can be deleted, not only one that has ended: a made class that came out wrong, one added by mistake.)
  // (0.168: both sit in the class's ⋯ menu.)
  assert.match(screen, /\{!pastClass && !c\.withdrawn && !c\.archived && \([\s\S]{0,900}<MenuButton[\s\S]{0,600}onClick=\{\(\) => \(close\(\), void setArchived\(c, true\)\)\}[\s\S]{0,300}onClick=\{\(\) => \(close\(\), void deleteClass\(c\)\)\}/);
  // A dropped class has Delete in its banner too (0.166: they were stuck in the list).
  assert.match(screen, /onClick=\{\(\) => setWithdrawn\(c, false\)\}>\s*Undo\s*<\/button>\s*<button className="btn sm danger" onClick=\{\(\) => void deleteClass\(c\)\}/);
  // A made class is deleted through Make your own class's remove, so its build leaves that list too.
  const ipc = readFileSync(new URL('../../electron/scholar/index.cjs', import.meta.url), 'utf8');
  assert.match(ipc, /if \(build\) return own\.remove\(build\.id\);/);
  const db = readFileSync(new URL('../../electron/scholar/db.cjs', import.meta.url), 'utf8');
  assert.match(db, /SELECT \* FROM courses WHERE course_code != 'MESSAGES' AND COALESCE\(status, 'active'\) != 'archived'/);
  assert.match(db, /SELECT \* FROM courses WHERE id = \? AND COALESCE\(status, 'active'\) != 'archived'/);
});

test('class checks stop for a class that ended more than the grace days ago; lookups still find it', async () => {
  const { createRequire } = await import('node:module');
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const require = createRequire(import.meta.url);
  require('../worker/electronStub.cjs');
  const db = require('../../electron/scholar/db.cjs');
  const dir = mkdtempSync(join(tmpdir(), 'kea-past-'));
  try {
    const file = join(dir, 'academic_sync.db');
    const s = new DatabaseSync(file);
    s.exec("CREATE TABLE courses (id TEXT, course_code TEXT, d2l_identifier TEXT, end_date TEXT, status TEXT, is_synthetic INTEGER)");
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const add = s.prepare('INSERT INTO courses VALUES (?, ?, ?, ?, ?, 0)');
    add.run('a', 'BIO111', '1', day(-40), 'active'); // ended long ago: no checks
    add.run('b', 'CHM111', '2', day(-3), 'active'); // just ended: still checked for final grades
    add.run('c', 'ENG1022', '3', day(90), 'active');
    add.run('d', 'MAT121', '4', null, 'active');
    add.run('e', 'HIS101', '5', day(90), 'archived'); // deleted
    s.close();
    assert.deepEqual((await db.watchList(file)).map((c) => c.code), ['CHM111', 'ENG1022', 'MAT121']);
    assert.deepEqual((await db.watchList(file, { all: true })).map((c) => c.code), ['BIO111', 'CHM111', 'ENG1022', 'MAT121']);
    assert.equal(db.checkCutoff(new Date('2026-12-12T12:00:00')), '2026-11-28');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Kea 0.166 (owner, 2026-12-12: dropped classes were "permanently stuck on the screen"; "allow me to delete classes or
// archive them and add them to past classes").
test('a dropped class and one moved to Past classes leave the list; a moved one even with hiding off', () => {
  const dropped = { id: 'd', end: '2027-05-08', withdrawn: { at: '2026-11-01', by: 'student' } };
  const archived = { id: 'a', end: '2027-05-08', archived: { at: '2026-12-12' } };
  const { current, past } = splitPast([spring, dropped, archived], '2026-12-12', 0);
  assert.deepEqual(current.map((c) => c.id), ['eng']);
  assert.deepEqual(past.map((c) => c.id), ['d', 'a']);
  const off = splitPast([spring, dropped, archived], '2026-12-12', null);
  assert.deepEqual(off.past.map((c) => c.id), ['a']);
});

test('archived.cjs: move to Past classes and back, read as the withdrawn shape db.cjs uses', async () => {
  const { createRequire } = await import('node:module');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const A = createRequire(import.meta.url)('../../electron/scholar/archived.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-archived-'));
  try {
    assert.equal(A.active(dir).size, 0);
    A.set(dir, 'c1', true, new Date('2026-12-12T10:00:00Z'));
    assert.deepEqual(A.active(dir).get('c1'), { at: '2026-12-12T10:00:00.000Z', by: 'archived' });
    A.set(dir, 'c1', false);
    assert.equal(A.active(dir).size, 0);
    // (It syncs with the profile like withdrawn.json.)
    assert.match(readFileSync(new URL('../../electron/scholar/devices.cjs', import.meta.url), 'utf8'), /'withdrawn\.json', 'archived\.json'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Delete brings the profile’s engine copy up to date first (an older copy has no course-remove)', () => {
  const ipc = readFileSync(new URL('../../electron/scholar/index.cjs', import.meta.url), 'utf8');
  assert.match(ipc, /const engineJson = async \(args\) => \{[\s\S]{0,400}workspace\.prepare\(\);/);
});
