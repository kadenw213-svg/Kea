// The class sync (the rebuild's Stage 9): site adapters over the core's access order, only what changed read again,
// and the side-by-side check against the scan engine's class database. All on recorded pages (recorded.cjs), the
// engine's own syllabus fixture and the stored School profile: no class site, no sign-in, no AI.
//   node --test packs/school/test/sync/sync.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { missing, openProfile } from '../../../../test/profileFixture.mjs';

const require = createRequire(import.meta.url);
const { createLadder } = require('../../../../electron/core/logins/ladder.cjs');
const X = require('../../main/sync/extract.cjs');
const N = require('../../main/sync/normalize.cjs');
const A = require('../../main/sync/adapters.cjs');
const S = require('../../main/sync/sync.cjs');
const C = require('../../main/sync/compare.cjs');
const side = require('../../main/sync/sideBySide.cjs');
const R = require('./recorded.cjs');

const ladder = (steps) => (rungs) => createLadder(rungs, { retries: 1, waitMs: 0, sleep: async () => {}, onStep: (s) => steps?.push(s) });
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sync-'));
const by = (snap, key) => S.entriesOf(snap).find((e) => e.key === key);

test('dated lines: the engine’s syllabus fixture reads to the same kinds, titles, days and times the engine found', () => {
  const text = fs.readFileSync(new URL('../../resources/scholar/engine/fixtures/syllabi/bio1112_syllabus.txt', import.meta.url), 'utf8');
  const lines = X.datedLines(text, { year: 2026, from: '2026-08-24', to: '2026-12-12' });
  assert.deepEqual(
    lines.map((l) => [l.kind, l.title, l.date, l.time]),
    [
      ['lecture', 'Lecture: Evolution of Populations', '2026-09-01', null],
      ['lab', 'Lab: Evidence of Evolution', '2026-09-03', null],
      ['lecture', 'Lecture: Speciation', '2026-09-08', null],
      ['quiz', 'Online Quiz 1', '2026-09-10', '23:59'],
      ['quiz', 'Online Quiz 2', '2026-09-20', '23:59'],
      ['exam', 'Midterm Exam', '2026-10-15', null],
      ['administrative_deadline', 'Last day to withdraw from the course', '2026-10-30', '23:59']
    ]
  );
  assert.equal(X.classify('Pre-lab quiz 3'), 'pre_lab_quiz');
  assert.equal(X.classify('Final exam'), 'final_exam');
  assert.equal(X.classify('Welcome everyone'), null);
});

test('D2L: each area read from its API into entries (dates in the student’s time, instructions, rubric, hidden things left out)', async () => {
  const { t, cls } = R.d2l();
  assert.equal(A.pick(R.HOME, '').id, 'd2l');
  assert.deepEqual(await A.d2l.classes(t), [{ ou: R.OU, code: 'BIO1112', name: 'General Biology II', url: 'https://classes.example.edu/d2l/home/100001' }]);
  const steps = [];
  const r = await S.syncClass({ adapter: A.d2l, t, cls, before: null, ladder: ladder(steps), now: () => new Date(2026, 8, 5) });
  assert.deepEqual(r.areas.map((a) => [a.area, a.rung, a.state, a.entries]), [['news', 'api', 'changed', 1], ['dropbox', 'api', 'changed', 1], ['quizzes', 'api', 'changed', 2], ['discussions', 'api', 'changed', 1], ['calendar', 'api', 'changed', 4], ['content', 'api', 'changed', 2], ['grades', 'api', 'changed', 1], ['final', 'api', 'changed', 1]]);
  assert.ok(steps.every((s) => s.rung === 'api'), 'the data API answered: no page was opened');
  assert.deepEqual(t.opened, []);
  const lab = by(r.snapshot, 'dropbox:701');
  assert.deepEqual([lab.kind, lab.title, lab.date, lab.time, lab.points], ['lab_handout', 'Lab Report 1: Evidence of Evolution', '2026-09-17', '23:59', 50]);
  assert.equal(lab.text, 'Write up the fossil lab. Two pages.');
  assert.deepEqual(lab.rubric, [{ name: 'Lab report rubric', criteria: [{ name: 'Methods', levels: [{ points: 10, text: 'Complete and repeatable' }, { points: 5, text: 'Partly described' }] }] }]);
  assert.equal(lab.url, 'https://classes.example.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=701&ou=100001');
  assert.deepEqual([by(r.snapshot, 'quiz:802').kind, by(r.snapshot, 'quiz:802').date], ['quiz', '2026-09-20']);
  assert.deepEqual([by(r.snapshot, 'topic:3101').title, by(r.snapshot, 'topic:3101').date, by(r.snapshot, 'topic:3101').points], ['Weekly discussion: Speciation in the news', '2026-09-12', 10]);
  assert.deepEqual([by(r.snapshot, 'event:9001').kind, by(r.snapshot, 'event:9001').date], ['exam', '2026-10-15']);
  assert.equal(by(r.snapshot, 'news:501').text, 'Read the syllabus before the first lab.');
  assert.equal(by(r.snapshot, 'news:502'), undefined, 'a hidden announcement is not read');
  assert.equal(by(r.snapshot, 'content:4999'), undefined, 'a hidden module is not read');
  assert.equal(by(r.snapshot, 'grade:61').grade, '9 / 10');
});

test('only what changed is read again: a second sync writes nothing and opens nothing; one moved quiz is the one change', async () => {
  const dir = scratch();
  const first = R.d2l();
  const details = [];
  const detail = async (e) => (details.push(e.key), (await first.t.open(e.url))?.text || '');
  const a = await S.syncSite({ adapter: A.d2l, t: first.t, dir, classes: [first.cls], ladder: ladder(), detail });
  assert.deepEqual([a.classes[0].wrote, a.classes[0].changed, a.classes[0].details], [true, true, 1]);
  // (The schedule page is a page of the site: opened once. The PDF is a file: not opened as a page.)
  assert.deepEqual(details, ['content:4001']);
  const file = S.fileFor(dir, 'BIO1112');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(by(S.read(file), 'content:4001').detail, /Last day to withdraw/);

  const b = await S.syncSite({ adapter: A.d2l, t: first.t, dir, classes: [first.cls], ladder: ladder(), detail });
  assert.deepEqual([b.classes[0].wrote, b.classes[0].changed, b.classes[0].details], [false, false, 0]);
  assert.ok(b.classes[0].areas.every((x) => x.state === 'same'));
  assert.deepEqual(details, ['content:4001'], 'no page opened again');
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'the snapshot is byte for byte as it was');

  const moved = R.d2l({ quiz2: R.at(2026, 9, 22, 23, 59) });
  const c = await S.syncSite({ adapter: A.d2l, t: moved.t, dir, classes: [moved.cls], ladder: ladder(), detail });
  assert.deepEqual(c.classes[0].areas.filter((x) => x.state === 'changed').map((x) => [x.area, x.added, x.changed, x.removed]), [['quizzes', 0, 1, 0]]);
  assert.equal(by(S.read(file), 'quiz:802').date, '2026-09-22');
  assert.match(by(S.read(file), 'content:4001').detail, /Last day to withdraw/, 'what was read before is kept');
  assert.deepEqual(details, ['content:4001']);
});

test('the access order: an area the API refuses is read from its page as text; one that fails keeps what it had; vision is never used', async () => {
  const steps = [];
  const refused = R.d2l({ refuse: ['quizzes', 'grades'] });
  const r = await S.syncClass({ adapter: A.d2l, t: refused.t, cls: refused.cls, before: null, ladder: ladder(steps) });
  const quizzes = r.areas.find((a) => a.area === 'quizzes');
  assert.deepEqual([quizzes.rung, quizzes.state], ['page', 'changed']);
  assert.deepEqual(S.entriesOf(r.snapshot).filter((e) => e.area === 'quizzes' && e.kind === 'quiz').map((e) => [e.title, e.date, e.time]), [['Online Quiz 1', '2026-09-10', '23:59'], ['Online Quiz 2', '2026-09-20', '23:59']]);
  // (Grades have no page to fall back to: nothing there, not a failure.)
  assert.deepEqual([r.areas.find((a) => a.area === 'grades').state, r.areas.find((a) => a.area === 'grades').why], ['none', undefined]);
  assert.ok(!steps.some((s) => s.rung === 'vision'));

  const ok = R.d2l();
  const before = (await S.syncClass({ adapter: A.d2l, t: ok.t, cls: ok.cls, before: null, ladder: ladder() })).snapshot;
  const broken = R.d2l({ fail: 'dropbox' });
  const tries = [];
  const again = await S.syncClass({ adapter: A.d2l, t: broken.t, cls: broken.cls, before, ladder: ladder(tries) });
  const dropbox = again.areas.find((a) => a.area === 'dropbox');
  assert.equal(dropbox.state, 'failed');
  assert.match(dropbox.why, /api: the class site answered 500/);
  assert.equal(tries.filter((s) => s.rung === 'api' && /dropbox/.test(s.want.what)).length, 2, 'a server error is tried once more');
  assert.deepEqual(again.snapshot.areas.dropbox, before.areas.dropbox, 'one bad request never empties a class');
});

test('a calendar date already past that the site stops listing is kept', async () => {
  const { t, cls, areas } = R.d2l();
  const before = (await S.syncClass({ adapter: A.d2l, t, cls, before: null, ladder: ladder(), now: () => new Date(2026, 8, 5) })).snapshot;
  areas.calendar.splice(1, 1);
  const later = await S.syncClass({ adapter: A.d2l, t, cls, before, ladder: ladder(), now: () => new Date(2026, 8, 20) });
  assert.ok(by(later.snapshot, 'event:9002'), 'the lecture of 1 September is still in the class');
  areas.calendar.splice(0, 1);
  const gone = await S.syncClass({ adapter: A.d2l, t, cls, before: later.snapshot, ladder: ladder(), now: () => new Date(2026, 8, 20) });
  assert.equal(by(gone.snapshot, 'event:9001'), undefined, 'a date still ahead that the site took away is gone');
});

test('Canvas: the same sync through canvas.cjs, on the Canvas fixtures', async () => {
  const F = require('../canvas/fixtures.cjs');
  const t = {
    home: F.HOST,
    platform: 'canvas',
    async getJson(rel) {
      const u = new URL(rel, F.HOST);
      const key = decodeURIComponent(u.pathname + u.search);
      const hit = F.routes[u.pathname + u.search] || F.routes[key] || (key.startsWith(F.calendar.prefix) ? { body: F.calendar.body } : null);
      return hit ? { status: hit.status || 200, data: hit.body ?? null, next: hit.next } : { status: 404, data: null };
    }
  };
  assert.equal(A.pick('https://school.instructure.com', '').id, 'canvas');
  assert.equal(A.pick(F.HOST, 'canvas').id, 'canvas');
  const classes = await A.canvas.classes(t);
  assert.ok(classes.some((c) => c.ou === String(F.C)), JSON.stringify(classes));
  const cls = classes.find((c) => c.ou === String(F.C));
  const r = await S.syncClass({ adapter: A.canvas, t, cls, before: null, ladder: ladder() });
  const all = S.entriesOf(r.snapshot);
  for (const a of F.assignments.filter((x) => x.published !== false && (x.submission_types || []).some((s) => /online_upload|online_text_entry|on_paper|none|external_tool/.test(s))).slice(0, 2)) assert.ok(all.some((e) => e.title === a.name), `${a.name} is read`);
  assert.ok(all.some((e) => e.area === 'calendar' && e.title === 'Lab practical' && e.kind === 'lab_practical'));
  assert.ok(r.areas.every((a) => a.rung === 'api' || a.state === 'none'), JSON.stringify(r.areas));
  const again = await S.syncClass({ adapter: A.canvas, t, cls, before: r.snapshot, ladder: ladder() });
  assert.equal(again.changed, false);
});

test('any other site: the class’s own page and the pages it links to that look like its work, read as text', async () => {
  const w = R.website();
  assert.equal(A.pick(w.t.home, '').id, 'general');
  const steps = [];
  const r = await S.syncClass({ adapter: A.general, t: w.t, cls: w.cls, before: null, ladder: ladder(steps) });
  assert.deepEqual(w.opened, ['https://courses.example.org/hist210', 'https://courses.example.org/hist210/schedule'], 'another site and a page that isn’t about work are not opened');
  assert.deepEqual(S.entriesOf(r.snapshot).filter((e) => e.area === 'line').map((e) => [e.kind, e.title, e.date]), [['paper', 'Essay 1', '2026-09-14'], ['exam', 'Midterm Exam', '2026-10-05'], ['paper', 'Essay 2', '2026-11-02']]);
  assert.deepEqual(steps.map((s) => s.rung), ['page']);
});

test('the side-by-side check: same, a different day, only in the scan, only in the sync; ready only when it is the same calendar and the scan’s other duties are kept', () => {
  const old = [
    { id: 1, kind: 'quiz', title: 'Online Quiz 1', date: '2026-09-10', time: '23:59' },
    { id: 2, kind: 'quiz', title: 'Online Quiz 2', date: '2026-09-20', time: '23:59' },
    { id: 3, kind: 'exam', title: 'Midterm Exam', date: '2026-10-15', time: null },
    { id: 4, kind: 'lecture', title: 'Lecture: Speciation', date: '2026-09-08', time: null },
    { id: 5, kind: 'final_exam', title: 'Final Exam: see D2L', date: null, time: null }
  ];
  const e = (kind, title, date, time = null) => ({ key: `k:${title}`, area: 'quizzes', kind, title, date, time });
  const kept = C.PARITY.map((d) => ({ duty: d.duty, ok: true }));
  const all = C.compareClass(old, [e('quiz', 'Online Quiz 1', '2026-09-10'), e('quiz', 'Online Quiz 2', '2026-09-20'), e('exam', 'Midterm Exam', '2026-10-15'), e('lecture', 'Lecture: Speciation', '2026-09-08'), e('assignment', 'Lab Report 1', '2026-09-17'), e('announcement', 'Welcome', '2026-08-24')]);
  assert.deepEqual([all.same, all.score, all.onlyNew.map((x) => x.title), all.undatedOld.length], [4, 100, ['Lab Report 1'], 1]);
  // The strict gate: an extra item, a missing due time and duties nobody checked each keep it from being ready.
  assert.equal(all.ready, false);
  assert.deepEqual(all.timeDiffers.map((x) => [x.title, x.time, x.now]), [['Online Quiz 1', '23:59', null], ['Online Quiz 2', '23:59', null]]);
  assert.deepEqual(all.parity.map((x) => [x.duty, x.ok]), [['hiddenWork', null], ['handInLinks', null], ['extensions', null], ['curriculum', null], ['history', null]]);
  assert.deepEqual(all.why, ['1 only in the new reading', '2 due at a different time', 'hiddenWork: not checked', 'handInLinks: not checked', 'extensions: not checked', 'curriculum: not checked', 'history: not checked']);
  const exact = [e('quiz', 'Online Quiz 1', '2026-09-10', '23:59'), e('quiz', 'Online Quiz 2', '2026-09-20', '23:59:00'), e('exam', 'Midterm Exam', '2026-10-15'), e('lecture', 'Lecture: Speciation', '2026-09-08')];
  assert.equal(C.compareClass(old, exact).ready, false, 'the same calendar is not enough while the other duties are unchecked');
  assert.equal(C.compareClass(old, exact, { parity: kept }).ready, true);
  assert.equal(C.compareClass(old, exact, { parity: kept.map((d) => (d.duty === 'extensions' ? { ...d, ok: false, note: '1 extended date lost' } : d)) }).ready, false);
  // An extra item, a different kind and a class meeting or reading left out each count.
  assert.deepEqual(C.compareClass(old, [...exact, e('assignment', 'Lab Report 1', '2026-09-17')], { parity: kept }).why, ['1 only in the new reading']);
  assert.deepEqual(C.compareClass(old, exact.map((x) => (x.title === 'Midterm Exam' ? { ...x, kind: 'quiz' } : x)), { parity: kept }).why, ['1 of a different kind']);
  assert.deepEqual(C.compareClass(old, exact.slice(0, 3), { parity: kept }).why, ['1 in the scan only (0 graded)']);
  assert.equal(C.compareClass(old, exact.map((x) => (x.kind === 'lecture' ? { ...x, kind: 'event' } : x)), { parity: kept }).ready, true, 'a class meeting under another name is still a class meeting');
  const moved = C.compareClass(old, [e('quiz', 'Online Quiz 1', '2026-09-10'), e('quiz', 'Online Quiz 2', '2026-09-22'), e('exam', 'Midterm Exam', '2026-10-15')]);
  assert.equal(moved.ready, false);
  assert.deepEqual(moved.dateDiffers.map((x) => [x.title, x.date, x.now]), [['Online Quiz 2', '2026-09-20', '2026-09-22']]);
  assert.deepEqual(moved.onlyOld.map((x) => x.title), ['Lecture: Speciation']);
  const lost = C.compareClass(old, [e('quiz', 'Online Quiz 1', '2026-09-10'), e('quiz', 'Online Quiz 2', '2026-09-20')]);
  assert.equal(lost.ready, false, 'a missing exam means not ready');
  assert.match(C.words([{ code: 'BIO1112', result: moved }]), /Online Quiz 2 \(quiz\): the scan has 2026-09-20, the sync 2026-09-22/);
});

test('the stored School profile, side by side: the class site’s recorded answers and the class’s syllabus give every dated item the scan engine found', { skip: missing('school') }, async () => {
  const p = openProfile('school');
  try {
    const site = path.join(p.profile, 'profiles', 'school');
    // From the class site's own records alone: everything but the withdrawal date, which only a document has.
    const { areas } = R.d2l();
    const recorded = { BIO1112: { ...areas, discussions: areas['discussions/31'].map((x) => ({ ...x, ForumName: 'Weekly discussion' })) } };
    const r = await side.compareSite(site, { home: R.HOME, recorded });
    const bio = r.classes.find((c) => c.code === 'BIO1112');
    assert.equal(bio.source, 'recorded');
    assert.deepEqual([bio.result.same, bio.result.old - bio.result.undatedOld.length, bio.result.score], [7, 7, 100]);
    // (Not ready by the strict gate: the sync has two items the scan didn't, and the scan's other duties aren't checked here.)
    assert.equal(bio.result.ready, false);
    assert.deepEqual(bio.result.dateDiffers, []);
    assert.deepEqual(bio.result.onlyOld, []);
    assert.deepEqual([bio.siteOnly.same, bio.siteOnly.ready], [6, false]);
    // What the sync has that the scan didn't: the lab report and the discussion.
    assert.deepEqual(bio.result.onlyNew.map((x) => x.title).sort(), ['Lab Report 1: Evidence of Evolution', 'Weekly discussion: Speciation in the news']);
    // A class with nothing saved says so instead of passing.
    assert.equal(r.classes.find((c) => c.code === 'ENG1101').source, 'none');
    assert.ok(!r.classes.some((c) => c.code === 'LINALG'), 'a made class has no class site to compare');
    const text = side.words([r]);
    assert.match(text, /BIO1112: does not match yet: 7 of 7 dated items the same \(100%\); the sync read 9\./);
    assert.match(text, /ENG1101: nothing to compare yet/);
    assert.match(text, /0 of 1 compared class match; 1 had nothing to compare\./);

    // The same from files, as the owner's run reads them: the daily check's saved answers in the profile.
    const day = path.join(site, 'scholar', 'data', 'digests', 'kea-precheck', '2026-09-05');
    fs.mkdirSync(day, { recursive: true });
    for (const [area, data] of Object.entries(recorded.BIO1112)) if (A.d2l.areas.includes(area)) fs.writeFileSync(path.join(day, `BIO1112-${area}.json`), JSON.stringify(data));
    fs.writeFileSync(path.join(day, 'BIO1112-quizzes.min.json'), '{}');
    const fromFiles = await side.compareSite(site, { home: R.HOME });
    assert.deepEqual(fromFiles.classes.find((c) => c.code === 'BIO1112').result, bio.result);
  } finally {
    p.close();
  }
});
