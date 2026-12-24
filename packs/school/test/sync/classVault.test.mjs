// Classes live in the vault (the rebuild's Stage 9): School's data move on the stored Kea 0.195 profile, then each
// class built as a project in the School workspace, with its work, readings and class-site pages as linked notes that
// name their source and date; built again it writes nothing; what the student deleted or made theirs is left alone.
// Study and mastery data stay where they were.
//   node --test packs/school/test/sync/classVault.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { changes, missing, openProfile, snapshot } from '../../../../test/profileFixture.mjs';

const require = createRequire(import.meta.url);
const M = require('../../../../electron/core/dataMoves.cjs');
const { createVault } = require('../../../../electron/core/vault/vault.cjs');
const CV = require('../../main/classVault.cjs');
const S = require('../../main/sync/sync.cjs');
const A = require('../../main/sync/adapters.cjs');
const { createLadder } = require('../../../../electron/core/logins/ladder.cjs');
const R = require('./recorded.cjs');

const at = (iso) => () => new Date(iso);
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const note = (dir, id) => fs.readFileSync(path.join(dir, '.kea-vault', 'notes', `${id}.md`), 'utf8');

test('School’s data move on the Kea 0.195 profile: a copy of the class database first, the order to build the notes, study data untouched; a second start does nothing', { skip: missing('school') }, () => {
  const p = openProfile('school');
  try {
    const study = snapshot(path.join(p.profile, 'profiles', 'school', 'study'));
    const r = M.run({ profile: p.profile, app: 'test', now: at('2027-01-05T10:00:00') });
    assert.equal(r.failed, null, r.failed?.error);
    assert.ok(r.ran.includes('school-0001-classes-in-vault'));
    const rec = json(path.join(p.profile, 'migrations.json')).moves.find((m) => m.pack === 'school' && m.id === 1);
    assert.deepEqual(rec.result, { sites: ['school'], classes: { school: 3 } });
    // The class database as this Kea found it (after the core's own moves) is kept before anything is built from it.
    const db = path.join(p.profile, 'packs', 'school', 'profiles', 'school', 'scholar', 'data', 'academic_sync.db');
    assert.deepEqual(fs.readFileSync(path.join(p.profile, rec.backup, 'files', 'packs', 'school', 'profiles', 'school', 'scholar', 'data', 'academic_sync.db')), fs.readFileSync(db));
    const order = json(path.join(p.profile, 'packs', 'school', 'vault.json'));
    assert.deepEqual([order.v, order.build, order.sites], [1, 'pending', ['school']]);
    // Study sets, attempts, mastery: the same files, in the pack's own folder.
    assert.deepEqual(changes(study, snapshot(path.join(p.profile, 'packs', 'school', 'profiles', 'school', 'study'))), { added: [], removed: [], changed: [] });
    const settled = snapshot(p.profile);
    assert.deepEqual(M.run({ profile: p.profile, app: 'test' }), { ran: [], failed: null, newer: [] });
    assert.deepEqual(changes(settled, snapshot(p.profile)), { added: [], removed: [], changed: [] });
  } finally {
    p.close();
  }
});

test('a profile with no class site: the move runs, writes nothing and asks for nothing', () => {
  const move = require('../../main/moves/0001-classes-in-vault.cjs');
  const wrote = [];
  const ctx = { list: () => [], exists: () => false, path: (r) => r, writeJson: (...a) => wrote.push(a) };
  assert.deepEqual(move.touches(ctx), ['packs/school/vault.json']);
  assert.deepEqual(move.run(ctx), { sites: [], classes: {} });
  assert.deepEqual(wrote, []);
});

test('each class is a project in the School workspace: work, readings, pages and the schedule as linked notes with their source and date', { skip: missing('school') }, async () => {
  const p = openProfile('school');
  try {
    M.run({ profile: p.profile, app: 'test' });
    const db = path.join(p.profile, 'packs', 'school', 'profiles', 'school', 'scholar', 'data', 'academic_sync.db');
    const home = path.join(p.dir, 'vault-home');
    const school = path.join(home, 'School');
    fs.mkdirSync(school, { recursive: true });
    const vault = createVault({ root: home });
    const cv = CV.createClassVault({ vault, schoolDir: () => school, site: 'school' });
    const first = await cv.build({ db });
    assert.deepEqual(first.classes.map((c) => [c.code, c.notes]), [['BIO1112', 6], ['ENG1101', 0], ['LINALG', 0]]);
    const bio = path.join(school, 'BIO1112');
    const proj = json(path.join(bio, '.kea-project.json'));
    assert.deepEqual([proj.name, proj.kind, proj.school.code, proj.school.site], ['BIO1112 General Biology II', 'personal', 'BIO1112', 'school']);
    const project = vault.project(bio);
    assert.deepEqual(vault.notes.all(project).map((n) => n.id).sort(), ['assignments/final-exam-see-d2l-for-the-room-assignment-and-exact-time', 'assignments/midterm-exam', 'assignments/online-quiz-1', 'assignments/online-quiz-2', 'pages/bio-1112-syllabus', 'schedule/schedule']);
    const quiz = vault.notes.find(project, 'assignments/online-quiz-1');
    assert.deepEqual([quiz.title, quiz.by, quiz.kind], ['Online Quiz 1', 'kea', 'note']);
    assert.match(quiz.body, /Due 2026-09-10 at 23:59\./);
    assert.match(quiz.body, /\[\[pages\/bio-1112-syllabus\|BIO 1112 syllabus\]\]/, 'linked to the page it came from');
    assert.equal(quiz.sourceList[0].title, 'BIO 1112 syllabus');
    assert.match(quiz.sourceList[0].date, /^\d{4}-\d{2}-\d{2}$/, 'the source carries its date');
    assert.match(note(bio, 'schedule/schedule'), /\[\[assignments\/midterm-exam\|Midterm Exam\]\]/);
    assert.match(vault.brief.read(project).text, /General Biology II/);
    // A made class is a project too (its chat and notes have a home); its study data is not copied into notes.
    assert.ok(fs.existsSync(path.join(school, 'LINALG', '.kea-project.json')));

    // Built again: nothing is written (so nothing is synced or re-indexed).
    const settled = snapshot(home);
    const again = await cv.build({ db });
    assert.equal(again.wrote, 0);
    assert.deepEqual(changes(settled, snapshot(home)), { added: [], removed: [], changed: [] });

    // A note the student deleted stays deleted; one they made theirs is not overwritten; their own note is kept.
    vault.notes.remove(project, 'assignments/online-quiz-2');
    vault.notes.write(project, { note: 'assignments/midterm-exam', title: 'Midterm Exam', body: 'My own plan for the midterm.', by: 'you' });
    vault.notes.write(project, { note: 'study-group', title: 'Study group', body: 'Thursdays at 6.', by: 'you' });
    const third = await cv.build({ db });
    const mine = third.classes.find((c) => c.code === 'BIO1112');
    assert.equal(mine.kept, 1);
    assert.equal(vault.notes.find(project, 'assignments/online-quiz-2'), null);
    assert.equal(vault.notes.find(project, 'assignments/midterm-exam').body.trim(), 'My own plan for the midterm.');
    assert.equal(vault.notes.find(project, 'study-group').body.trim(), 'Thursdays at 6.');
    assert.equal((await cv.build({ db })).wrote, 0);

    // With the class sync's snapshot: the site's own instructions and rubric join the class, as notes that link.
    const { t, cls } = R.d2l();
    const snap = (await S.syncClass({ adapter: A.d2l, t, cls, before: null, ladder: (rungs) => createLadder(rungs, { retries: 0 }), detail: async (e) => (await t.open(e.url))?.text || '' })).snapshot;
    const withSync = await cv.build({ db, snapshot: (code) => (code === 'BIO1112' ? snap : null) });
    assert.ok(withSync.classes.find((c) => c.code === 'BIO1112').notes > 6);
    const ids = vault.notes.all(project).map((n) => n.id);
    const lab = ids.find((id) => /^assignments\/lab-report-1/.test(id));
    assert.ok(lab, ids.join(', '));
    assert.match(note(bio, lab), /Write up the fossil lab\. Two pages\./);
    const rubric = ids.find((id) => /^rubrics\//.test(id));
    assert.ok(rubric, 'the rubric is a note of its own');
    assert.match(note(bio, rubric), /Methods/);
    assert.match(note(bio, lab), new RegExp(`\\[\\[${rubric.replace('/', '\\/')}\\|`), 'the assignment links to its rubric');
    assert.ok(ids.some((id) => /^pages\/start-here-course-schedule/.test(id)), 'a content page of the class site is a note');
    assert.equal(vault.notes.find(project, 'assignments/online-quiz-2'), null, 'still deleted');
    assert.equal((await cv.build({ db, snapshot: (code) => (code === 'BIO1112' ? snap : null) })).wrote, 0);
  } finally {
    p.close();
  }
});
