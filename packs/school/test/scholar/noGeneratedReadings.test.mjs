// Kea no longer makes study PDFs or textbook chapters (0.156-0.158), so nothing may still read or link the old
// generated files a profile may hold (the study_pdfs table, "Weekly Study PDFs" on the Desktop): no "Class file" link
// in a class's chapter list, no Quiz me matched by a generated PDF's name, no generated PDFs brought in with an older
// Class Calendar Import folder. Real material stays: the chapter list, open reading links, and the chapter's textbook
// source for practice questions (packs/school/main/db.cjs, index.cjs; src/components/scholar).
// Run: node --test packs/school/test/scholar/noGeneratedReadings.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-nogen-test-'));
electron._paths.userData = path.join(base, 'user');
electron._paths.appData = path.join(base, 'user');
fs.mkdirSync(electron._paths.userData, { recursive: true });
after(() => fs.rmSync(base, { recursive: true, force: true }));

const initSqlJs = require('sql.js');
const db = require('../../main/db.cjs');
const root = path.join(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/([a-z]:)/i, '$1')), '..', '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const SCHEMA = `
CREATE TABLE courses (id TEXT PRIMARY KEY, course_code TEXT, name TEXT, term TEXT, instructor TEXT, instructor_contact TEXT, campus TEXT, delivery_format TEXT, d2l_url TEXT, start_date TEXT, end_date TEXT, status TEXT, is_synthetic INTEGER, d2l_identifier TEXT);
CREATE TABLE chapter_topics (course_id TEXT, chapter_label TEXT, title TEXT, summary TEXT, sections_json TEXT, objectives_json TEXT, added_objectives_json TEXT, vocabulary TEXT, added_vocabulary TEXT, reading_url TEXT, reading_label TEXT, depth_verdict TEXT, depth_note TEXT);
CREATE TABLE study_pdfs (course_id TEXT, chapters_json TEXT, source_path TEXT, file_path TEXT, page_count INTEGER, week_start TEXT);
CREATE TABLE academic_items (id TEXT PRIMARY KEY, course_id TEXT, item_type TEXT, title TEXT, date TEXT, date_range_end TEXT, start_time TEXT, end_time TEXT, due_time TEXT, status TEXT, description TEXT, source_wording TEXT, platform_location TEXT, location TEXT, instructor TEXT, points REAL, optional INTEGER, tentative INTEGER, module TEXT, covered_chapters_json TEXT, study_focus_json TEXT, weekly_links_json TEXT, submission_url TEXT, submission_url_label TEXT, reference_url TEXT, reference_url_label TEXT, resource_url TEXT, resource_url_label TEXT);
CREATE TABLE course_portal_links (course_id TEXT, kind TEXT, label TEXT, url TEXT);
CREATE TABLE digest_entries (course_id TEXT, kind TEXT, external_id TEXT, payload_json TEXT, first_seen TEXT);
CREATE TABLE course_grade_snapshots (course_id TEXT, overall_percent REAL, letter_grade TEXT, captured_at TEXT);
CREATE TABLE grade_snapshots (course_id TEXT, title TEXT, is_missing INTEGER);
`;

/** BIO111 with Chapter 22 (an open reading) and an old generated study PDF on disk for Chapters 22 and 23. */
async function makeDb(file, generated, source) {
  const S = await initSqlJs();
  const d = new S.Database();
  d.run(SCHEMA);
  const ins = (table, row) => d.run(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  ins('courses', { id: 'bio', course_code: 'BIO111', name: 'Biology', term: 'Fall 2026', status: 'active', is_synthetic: 0 });
  ins('chapter_topics', { course_id: 'bio', chapter_label: 'Chapter 22', title: 'Evolution', sections_json: '[]', objectives_json: '[]', added_objectives_json: '[]', vocabulary: '', reading_url: 'https://openstax.org/books/biology-2e/pages/18-1', reading_label: 'OpenStax 18.1' });
  ins('study_pdfs', { course_id: 'bio', chapters_json: '["Chapter 22", "Chapter 23"]', source_path: source, file_path: generated, page_count: 12, week_start: '2026-11-02' });
  ins('academic_items', { id: 'ex', course_id: 'bio', item_type: 'exam', title: 'Exam 4', date: '2099-12-01', status: 'active', covered_chapters_json: '["Chapter 22"]' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(d.export()));
  d.close();
}

test('an old generated study PDF on disk is never read or linked', async () => {
  const generated = path.join(base, 'Textbooks', 'BIO111', 'Week 10 - Chapter 22.pdf');
  const source = path.join(base, 'downloads', 'BIO111', 'Campbell Chapter 22.pdf');
  for (const f of [generated, source]) fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, '%PDF');
  const file = path.join(base, 'data', 'academic_sync.db');
  await makeDb(file, generated, source);
  const tb = path.join(base, 'Textbooks');

  const c = await db.course(file, tb, {}, 'bio');
  assert.equal(c.chapters.length, 1, 'only the chapter the class really has');
  assert.equal(c.chapters[0].pdf, undefined, 'no generated study PDF on the chapter');
  assert.equal(c.chapters[0].readingUrl, 'https://openstax.org/books/biology-2e/pages/18-1', 'the open reading stays');
  assert.equal(JSON.stringify(c).includes(generated.replace(/\\/g, '\\\\')), false, 'the generated file appears nowhere');

  const list = await db.courses(file, tb, {});
  assert.equal(JSON.stringify(list).includes('Week 10'), false);

  const chapters = await db.textbookChapters(file, tb);
  assert.deepEqual(chapters.map((x) => x.label), ['Chapter 22'], 'a chapter only a generated PDF named is not practised');

  const items = await db.items(file, tb, {}, { from: '2000-01-01', to: '2100-01-01' });
  const exam = items.find((i) => i.id === 'ex');
  assert.ok(exam, 'the exam is listed');
  assert.deepEqual(exam.readings.map((r) => r.chapter), ['Chapter 22']);
  assert.equal(exam.readings[0].pdf, undefined);

  assert.equal(db.textbookOf, undefined, 'no lookup of a PDF by the generated file name');

  // Kept (ambiguous: the source a study PDF was written from may be the real textbook chapter).
  const src = await db.practiceSources(file, tb, { courseId: 'bio', chapters: ['Chapter 22'] });
  assert.equal(src.chapters[0].textbook_source, source);
});

test('the app no longer links or reads generated study PDFs', () => {
  const screen = read('packs/school/ui/ScholarScreen.tsx');
  assert.doesNotMatch(screen, /ch\.pdf\b/, 'no "Class file" link to a chapter study PDF');
  assert.doesNotMatch(read('electron/preload.cjs'), /textbookOf/);
  assert.doesNotMatch(read('src/lib/api/school.ts'), /textbookOf/);
  assert.doesNotMatch(read('src/editors/pdf/PdfEditor.tsx'), /QuizMe/);
  assert.equal(fs.existsSync(path.join(root, 'packs/school/ui/QuizMe.tsx')), false);
  const index = read('packs/school/main/index.cjs');
  assert.doesNotMatch(index, /Weekly Study PDFs/, 'bringing in an old Class Calendar Import folder copies no generated PDFs');
  assert.doesNotMatch(index, /scholar:textbookOf/);
  assert.doesNotMatch(read('packs/school/main/db.cjs'), /SELECT[^']*file_path[^']*FROM study_pdfs/, 'the generated PDF path is never selected');
});
