// Phase B (Kea 0.170): scanning collects the curriculum. The materials library (every class file as text, slides
// included, decks never saved as .docx), test_questions from submitted attempts' review pages, the guard that never
// starts an attempt, the practice-exam ask, test → chapter links checked by code, the teacher's test notes, the stale
// "gaps" notes no longer read, and raw site copies no longer pruned.
// Run: node --test test/scholar/phaseB.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phaseb-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8');

const JSZip = require('jszip');
const lib = require('../../packs/school/main/library.cjs');
const links = require('../../packs/school/main/chapterLinks.cjs');
const guard = require('../../packs/school/main/attemptGuard.cjs');
const TQ = require('../../packs/school/main/testQuestions.cjs');
const notes = require('../../packs/school/main/testNotes.cjs');

const slide = (title, lines) =>
  `<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody>${lines.map((l) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
async function deck() {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<Types/>');
  z.file('ppt/presentation.xml', '<p:presentation/>');
  z.file('ppt/slides/slide2.xml', slide('Osmosis', ['Water moves toward more solute', 'Hypertonic &amp; hypotonic']));
  z.file('ppt/slides/slide1.xml', slide('Membrane transport', ['Passive transport needs no energy']));
  z.file('ppt/notesSlides/notesSlide1.xml', '<p:notes xmlns:a="a"><a:p><a:r><a:t>Ask about diffusion first</a:t></a:r></a:p><a:p><a:r><a:t>1</a:t></a:r></a:p></p:notes>');
  return z.generateAsync({ type: 'nodebuffer' });
}
async function wordFile() {
  const z = new JSZip();
  z.file('word/document.xml', '<w:document/>');
  return z.generateAsync({ type: 'nodebuffer' });
}
const PDF = Buffer.from('%PDF-1.4\n% a small review sheet\n');

// ---------- 1. A deck is a deck ----------
test('a PowerPoint download is kept as .pptx (never .docx) and its slides become text', async () => {
  const pptx = await deck();
  assert.equal(lib.sniff(pptx, 'application/octet-stream', 'Ch 7 Review'), 'pptx', 'by its bytes, whatever the site calls it');
  assert.equal(lib.sniff(await wordFile(), 'application/octet-stream', 'Ch 7 Review'), 'docx');
  assert.equal(lib.sniff(PDF, '', 'x'), 'pdf');
  assert.equal(lib.sniff(Buffer.from('<html><body><form><input type="password"></form></body></html>'), 'text/html', 'x'), null, 'a sign-in page is not a document');
  const text = await lib.pptxText(pptx);
  assert.match(text, /^--- slide 1 ---\nTITLE: Membrane transport\nPassive transport needs no energy\nNotes: Ask about diffusion first\n\n--- slide 2 ---\nTITLE: Osmosis\nWater moves toward more solute\nHypertonic & hypotonic$/);
  // The review-sheet download that lost decks: it now asks the bytes, and names pptx.
  const s = read('packs/school/main/study.cjs');
  assert.doesNotMatch(s, /head\.startsWith\('PK'\) \? 'docx'/, 'a zip is no longer assumed to be Word');
  assert.match(s, /const real = library\.sniff\(buf, r\.contentType, url\);/);
  assert.match(s, /\['pdf', 'docx', 'pptx', 'html'\]\.map/);
});

test('a deck saved as .docx before 0.170 is renamed to .pptx once', async () => {
  const study = require('../../packs/school/main/study.cjs');
  const d = path.join(dir, 'decks');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'Exam 2 Review.docx'), await deck());
  fs.writeFileSync(path.join(d, 'Real Word.docx'), await wordFile());
  assert.equal(study._test.repairDecks(d), 1);
  assert.deepEqual(fs.readdirSync(d).sort(), ['Exam 2 Review.pptx', 'Real Word.docx']);
  assert.equal(study._test.repairDecks(d), 0, 'nothing left to do the second time');
});

// ---------- 2. The materials library ----------
const CODE = 'BIO1010';
const ws = () => require('../../packs/school/main/profiles.cjs').paths().workspace;
const TOC = () => ({
  Modules: [
    {
      Title: 'Chapter 7: Membranes',
      Topics: [
        { TopicId: 11, TypeIdentifier: 'File', Title: 'Lecture deck', Url: '/content/enforced/1-BIO/ch7.pptx', LastModifiedDate: '2026-10-01T00:00:00Z' },
        { TopicId: 12, TypeIdentifier: 'File', Title: 'Study Guide', Url: '/content/enforced/1-BIO/guide.pdf', LastModifiedDate: '2026-10-01T00:00:00Z' },
        { TopicId: 13, TypeIdentifier: 'Link', Title: 'ALEKS', Url: 'https://www.aleks.com/x' },
        { TopicId: 14, TypeIdentifier: 'File', Title: 'Lecture recording', Url: '/content/enforced/1-BIO/wk7.mp4' },
        { TopicId: 15, TypeIdentifier: 'File', Title: 'Hidden key', Url: '/content/enforced/1-BIO/key.pdf', IsHidden: true }
      ],
      Modules: [{ Title: 'Readings', Topics: [{ TopicId: 21, TypeIdentifier: 'File', Title: 'Membrane structure', Url: '/content/enforced/1-BIO/reading.html', LastModifiedDate: '2026-10-02T00:00:00Z' }] }]
    }
  ]
});
const NEWS = [{ Id: 5, Title: 'Exam 2 info', Attachments: [{ FileId: 51, FileName: 'Practice Exam 2.pdf', Size: 33 }] }];
const DROPBOX = [{ Id: 8, Name: 'Lab 3 report', Attachments: [{ FileId: 81, FileName: 'Lab 3 handout.docx', Size: 500 }] }];
function fakeSite(files) {
  const asked = [];
  return {
    asked,
    async download(url, rel) {
      asked.push(url);
      const hit = Object.entries(files).find(([k]) => url.includes(k));
      if (!hit) throw new Error('The class site answered 404.');
      const dest = path.join(ws(), 'data', 'downloads', rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, hit[1].body);
      return { saved: path.relative(ws(), dest), bytes: hit[1].body.length, contentType: hit[1].type };
    },
    async getJson() {
      return { status: 200, data: null };
    }
  };
}
// (The engine's doc-text, standing in: a PDF's and a Word file's text copy; nothing for a deck, so Kea's own reader runs.)
const docText = async (file) => {
  if (/\.(pdf|docx)$/i.test(file)) fs.writeFileSync(`${file}.txt`, `text of ${path.basename(file)}`);
};

test('the library walks every module, topic and attachment, keeps slides, and records each file', async () => {
  const site = fakeSite({
    '/download/11/': { body: await deck(), type: 'application/octet-stream' },
    '/download/12/': { body: PDF, type: 'application/pdf' },
    '/download/21/': { body: Buffer.from('<html><body><h1>Membrane structure</h1><p>The fluid mosaic model.</p><script>x()</script></body></html>'), type: 'text/html' },
    '/news/5/attachments/51': { body: PDF, type: 'application/pdf' },
    '/dropbox/folders/8/attachments/81': { body: await wordFile(), type: 'application/octet-stream' }
  });
  const opts = { toc: TOC(), news: NEWS, dropbox: DROPBOX, ou: 4242, home: 'https://school.example/d2l/home', le: '1.67', chapters: [{ label: 'Chapter 7', title: 'Membranes' }], browser: site, docText, gapMs: 0, ws: ws() };
  const r = await lib.sync(CODE, opts);
  assert.equal(r.fetched, 5);
  assert.equal(r.failed, 0);
  const by = Object.fromEntries(lib.read(CODE, ws()).files.map((f) => [f.key, f]));
  // The deck: real extension, text made, labelled slides, linked to its chapter by the module it sits in.
  const d = by['content:11'];
  assert.equal(d.path, `data/downloads/${CODE}/library/Chapter 7 Membranes/Lecture deck.pptx`);
  assert.equal(d.text, `${d.path}.txt`);
  assert.match(fs.readFileSync(path.join(ws(), d.text), 'utf8'), /TITLE: Osmosis/);
  assert.deepEqual([d.kind, d.chapter, d.source, d.ext], ['slides', 'Chapter 7', 'content', 'pptx']);
  assert.deepEqual(d.module, ['Chapter 7: Membranes']);
  assert.ok(d.bytes > 100 && d.chars > 20 && d.url.endsWith('/content/enforced/1-BIO/ch7.pptx') && d.fetched);
  // Every field the index promises, on every collected file.
  for (const f of Object.values(by).filter((x) => x.path)) for (const k of ['module', 'title', 'kind', 'url', 'path', 'text', 'bytes', 'chapter']) assert.ok(k in f, `${f.key} has ${k}`);
  assert.equal(by['content:12'].kind, 'study guide');
  assert.equal(by['content:21'].kind, 'reading');
  assert.deepEqual(by['content:21'].module, ['Chapter 7: Membranes', 'Readings']);
  assert.equal(by['content:21'].chapter, 'Chapter 7', 'a nested module still belongs to its chapter');
  assert.equal(lib.textOf(by['content:21'], ws()), 'Membrane structure\nThe fluid mosaic model.');
  assert.deepEqual([by['announcement:5:51'].kind, by['announcement:5:51'].source], ['practice exam', 'announcement']);
  assert.deepEqual([by['dropbox:8:81'].source, by['dropbox:8:81'].ext], ['dropbox', 'docx']);
  // Listed, not downloaded: a link to another site and a recording. Hidden topics are left alone.
  assert.equal(by['content:13'].kind, 'link');
  assert.equal(by['content:14'].path, null);
  assert.equal(by['content:15'], undefined);
  assert.ok(!site.asked.some((u) => /aleks|\/14\/|\/15\//.test(u)));

  // Cheap: nothing changed, nothing fetched.
  site.asked.length = 0;
  const again = await lib.sync(CODE, opts);
  assert.equal(again.fetched, 0);
  assert.equal(site.asked.length, 0, 'an unchanged library makes no request');

  // Only the file that changed is fetched again; one the teacher takes down stays in the library.
  const toc = TOC();
  toc.Modules[0].Topics[0].LastModifiedDate = '2026-11-01T00:00:00Z';
  toc.Modules[0].Topics.splice(1, 1);
  const third = await lib.sync(CODE, { ...opts, toc });
  assert.equal(third.fetched, 1);
  assert.deepEqual(site.asked.map((u) => /\/download\/(\d+)\//.exec(u)[1]), ['11']);
  const gone = lib.read(CODE, ws()).files.find((f) => f.key === 'content:12');
  assert.ok(gone.gone && fs.existsSync(path.join(ws(), gone.path)), 'kept, marked as no longer listed');
});

test('a file a scan saved into the library folder is indexed too, and labels never exclude', async () => {
  const d = path.join(ws(), 'data', 'downloads', CODE, 'library', 'Chapter 7 Membranes');
  fs.writeFileSync(path.join(d, 'Week 7 pictures.pptx'), await deck());
  const r = await lib.sync(CODE, { toc: TOC(), news: NEWS, dropbox: DROPBOX, ou: 4242, home: 'https://school.example/', chapters: ['Chapter 7'], browser: fakeSite({}), docText, gapMs: 0, ws: ws(), max: 0 });
  const f = r.index.files.find((x) => x.title === 'Week 7 pictures.pptx');
  assert.deepEqual([f.source, f.kind], ['scan', 'slides']);
  assert.ok(fs.existsSync(path.join(ws(), f.text)));
  // The kind is a label: an ordinary name is "reading" or "other", and is still collected.
  assert.equal(lib.kindOf('Welcome', 'pdf'), 'reading');
  assert.equal(lib.kindOf('data', 'xlsx'), 'other');
  assert.equal(lib.kindOf('Ch 7', 'pptx'), 'slides');
  assert.equal(lib.kindOf('Chapter 7 Objectives', 'docx'), 'objectives');
  assert.equal(lib.kindOf('Key terms', 'pdf'), 'vocab');
  assert.equal(lib.kindOf('Exam 2 Review Sheet', 'pdf'), 'review sheet');
});

test('a chapter’s notes take its slides and ordinary files (the review-name gate is gone)', async () => {
  const study = require('../../packs/school/main/study.cjs');
  const files = study.classFiles(CODE);
  assert.ok(files.some((f) => /Lecture deck\.pptx\.txt$/.test(f.path)), 'the deck’s text is one of the class’s files');
  const out = await study._test.chapterNotes({ course: { code: CODE }, chapters: [{ label: 'Chapter 7', title: 'Membranes' }], tests: [], class_files: files }, docText);
  const review = out.notes[0].review;
  assert.match(review, /## Review material: Lecture deck\.pptx/, 'slides are in, though nothing in their name says "review"');
  assert.match(review, /TITLE: Osmosis/);
  assert.match(review, /Membrane structure/, 'an ordinary reading page of the chapter is in too');
  assert.ok(review.indexOf('Study Guide') < review.indexOf('Lecture deck'), 'review material still comes first (it ranks, it no longer excludes)');
  const s = read('packs/school/main/study.cjs');
  assert.doesNotMatch(s, /SKIP\.test\(f\.path\) \|\| !REVIEWISH\.test\(f\.path\)/);
  assert.doesNotMatch(s, /!SKIP\.test\(f\.path\) && REVIEWISH\.test\(f\.path\) &&/);
  // (An announcement attachment is judged by its own name, not by the word "Announcements" in its folder.)
  assert.equal(study._test.skipFile(`data/downloads/${CODE}/library/Announcements/Practice Exam 2.pdf.txt`), false);
  assert.equal(study._test.skipFile(`data/downloads/${CODE}/announcements/a.txt`), true);
});

test('Canvas announcements and assignments carry the files they link to', () => {
  const { fileLinks } = require('../../packs/school/main/canvas.cjs')._test;
  const got = fileLinks('<p>See <a class="instructure_file_link" href="https://c.example/courses/9/files/77?wrap=1">Exam 1 Review.pptx</a></p>', [{ id: 5, display_name: 'key.pdf', url: 'https://c.example/files/5/download?verifier=abc', size: 10, updated_at: '2026-10-01' }]);
  assert.deepEqual(got.map((f) => [String(f.FileId), f.FileName]), [['5', 'key.pdf'], ['77', 'Exam 1 Review.pptx']]);
  assert.match(got[1].KeaUrl, /\/courses\/9\/files\/77\/download$/);
  const e = lib.entries({ news: [{ Id: 1, Title: 'Review', KeaFiles: got }], ou: 9, home: 'https://c.example/' });
  assert.deepEqual(e.map((x) => x.key), ['announcement:1:5', 'announcement:1:77']);
});

// ---------- 3. test_questions ----------
test('a D2L attempt review page becomes questions: prompt, choices, the student’s answer, the right one, points, feedback', () => {
  const qs = TQ.parse(fixture('review-d2l.html'));
  assert.equal(qs.length, 3);
  assert.equal(qs[0].prompt, 'Which process moves water across a selectively permeable membrane?');
  assert.deepEqual(qs[0].choices.map((c) => c.text), ['Active transport', 'Osmosis', 'Endocytosis']);
  assert.deepEqual([qs[0].answer, qs[0].correct, qs[0].points, qs[0].right], [['Osmosis'], ['Osmosis'], { earned: 1, of: 1 }, true]);
  assert.deepEqual([qs[1].answer, qs[1].correct, qs[1].right], [['swell and burst'], ['lose water and shrink'], false]);
  assert.equal(qs[1].feedback, 'Hypertonic means more solute outside: water leaves the cell. See section 7.3.');
  assert.deepEqual([qs[2].type, qs[2].answer, qs[2].correct, qs[2].points], ['written', ['fluid mosaic'], null, { earned: 2, of: 4 }], 'no right answer shown: none invented');
});

test('a Canvas quiz results page becomes the same questions', () => {
  const qs = TQ.parse(fixture('review-canvas.html'));
  assert.equal(qs.length, 2);
  assert.equal(qs[0].prompt, 'Which molecule carries energy released by cellular respiration?');
  assert.deepEqual([qs[0].answer, qs[0].correct, qs[0].points, qs[0].right], [['ATP'], ['ATP'], { earned: 2, of: 2 }, true]);
  assert.deepEqual([qs[1].answer, qs[1].correct, qs[1].right], [['Mitochondrial matrix'], ['Cytoplasm'], false]);
  assert.match(qs[1].feedback, /Glycolysis happens in the cytoplasm/);
});

test('only submitted attempts are read, no attempt is ever started, and an untaken practice exam becomes an ask', async () => {
  const asked = [];
  const site = {
    async getJson(rel) {
      asked.push(rel);
      if (/quizzes\/70\/attempts/.test(rel)) return { status: 200, data: [{ AttemptId: 900, AttemptNumber: 1, Completed: '2026-10-12T09:20:00Z' }, { AttemptId: 901, AttemptNumber: 2, Completed: null }] };
      if (/quizzes\/72\/attempts/.test(rel)) return { status: 200, data: [{ AttemptId: 950, AttemptNumber: 1, Completed: null }] };
      return { status: 200, data: [] };
    },
    async pageHtml(rel) {
      asked.push(rel);
      return /ai=900/.test(rel) ? fixture('review-d2l.html') : '';
    }
  };
  const quizzes = [
    { QuizId: 70, Name: 'Quiz 7 (Ch. 7)', DueDate: '2026-10-12T23:59:00Z' },
    { QuizId: 71, Name: 'Practice Exam 2', EndDate: '2026-12-30T00:00:00Z' },
    { QuizId: 72, Name: 'Quiz 8', DueDate: '2026-10-19T23:59:00Z' }
  ];
  const now = () => Date.parse('2026-10-20T12:00:00Z');
  const opts = { ou: 4242, le: '1.67', quizzes, tests: [{ id: 'item-q7', title: 'Quiz 7 (Ch. 7)', chapters: ['Chapter 7'] }], chapters: ['Chapter 7', 'Chapter 8'], browser: site, ws: ws(), now };
  const r = await TQ.collect(CODE, opts);
  assert.equal(r.saved, 1);
  assert.equal(r.questions, 3);
  // Nothing Kea asked for starts or continues an attempt; the open attempts (901, 950) were never opened.
  assert.ok(asked.length >= 4);
  for (const rel of asked) assert.equal(guard.startsAttempt(`https://school.example${rel}`), false, rel);
  assert.ok(!asked.some((rel) => /ai=901|ai=950|start|take/i.test(rel)));
  const saved = TQ.read(CODE, ws());
  const q = saved.questions[1];
  assert.deepEqual([q.test, q.item_id, q.chapters, q.attempt, q.n], ['Quiz 7 (Ch. 7)', 'item-q7', ['Chapter 7'], 1, 2]);
  assert.ok(q.prompt && q.choices.length === 3 && q.answer.length && q.correct.length && q.points && q.feedback);
  assert.ok(fs.existsSync(path.join(lib.libraryDir(CODE, ws()), 'reviews', '70-900.html')), 'the review page itself is kept');
  // The ask, in the app's words.
  assert.deepEqual(r.asks.map((a) => a.text), ['Take Practice Exam 2 once so Kea can learn its format']);
  assert.deepEqual(TQ.asks(CODE, ws()).map((a) => a.quiz_id), ['71']);
  // The next day: the saved review isn't fetched again.
  asked.length = 0;
  const next = await TQ.collect(CODE, { ...opts, now: () => now() + 864e5 });
  assert.equal(next.saved, 0);
  assert.ok(!asked.some((rel) => /quiz_submissions_attempt/.test(rel)));
  assert.equal(next.questions, 3);
});

test('the attempt guard refuses every way into a new attempt and allows reading a submitted one', () => {
  const start = [
    'https://s.example/d2l/lms/quizzing/user/attempt/quiz_start_frame_auto.d2l?ou=1&isprv=&qi=70&cfql=0',
    'https://s.example/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l?ou=1&qi=70',
    'https://c.example/courses/9/quizzes/3/take',
    'https://c.example/courses/9/quizzes/3/take?user_id=5',
    'https://m.example/mod/quiz/startattempt.php?cmid=4'
  ];
  for (const u of start) {
    assert.equal(guard.startsAttempt(u), true, u);
    assert.throws(() => guard.check(u), /never starts an attempt/);
    assert.ok(new RegExp(guard.START_SOURCE, 'i').test(u), 'the click guard sees the same addresses');
  }
  const fine = [
    'https://s.example/d2l/lms/quizzing/user/quiz_summary.d2l?qi=70&ou=1',
    'https://s.example/d2l/lms/quizzing/user/quiz_submissions.d2l?qi=70&ou=1',
    TQ.reviewUrl.d2l(1, 70, 900),
    'https://s.example/d2l/api/le/1.67/1/quizzes/70/attempts/',
    'https://c.example/courses/9/quizzes/3',
    `https://c.example${TQ.reviewUrl.canvas(9, 3, 1)}`,
    'https://s.example/d2l/le/content/1/viewContent/55/View'
  ];
  for (const u of fine) assert.equal(guard.startsAttempt(u), false, u);
  // Nothing is ever sent to a quiz.
  assert.equal(guard.startsAttempt('https://c.example/api/v1/courses/9/quizzes/3/submissions', 'POST'), true);
  assert.equal(guard.startsAttempt('https://c.example/api/v1/conversations', 'POST'), false);
  // Wired under every route a scan has: Claude's tools, Kea's own fetches and page opens, form posts, and clicks.
  assert.match(read('packs/school/main/mcp.cjs'), /require\('\.\/attemptGuard\.cjs'\)\.check\(u\.href\);/);
  const b = read('packs/school/main/browser.cjs');
  assert.match(b, /async function open\(url, offset = 0, opts = \{\}\) \{\n[^\n]*\n  if \(url\) require\('\.\/attemptGuard\.cjs'\)\.check\(url\);/);
  assert.match(b, /throw new Error\('Only https addresses can be fetched\.'\);\n[^\n]*\n  require\('\.\/attemptGuard\.cjs'\)\.check\(url\);/);
  assert.match(b, /require\('\.\/attemptGuard\.cjs'\)\.check\(url, 'POST'\);/);
  const pageRead = read('electron/core/logins/pageRead.cjs');
  const never = new RegExp(/const NEVER = \/(.+)\/i;/.exec(pageRead)[1], 'i');
  for (const label of ['Start Quiz!', 'Begin', 'Take the Quiz', 'Take the Quiz Again', 'Resume Quiz', 'Retake', 'New Attempt', 'Try again']) assert.ok(never.test(label), label);
  for (const label of ['View Submission', 'Quiz 7 results', 'Chapter 7 slides', 'Takeaways']) assert.ok(!never.test(label), label);
  assert.match(pageRead, /HREF_RE\.test\(el\.href/);
});

// ---------- 4. Test → chapter links ----------
const CHAPTERS = [
  { label: 'Chapter 5', title: 'Membrane Structure' },
  { label: 'Chapter 6', title: 'Cellular Respiration and Fermentation' },
  { label: 'Chapter 7', title: 'Photosynthesis' },
  { label: 'Chapter 32', title: 'Animal Diversity' }
];
test('saved chapter labels resolve to the class’s own chapters by alias; a stray one is dropped', () => {
  const to = (labels) => links.resolve(labels, CHAPTERS).chapters;
  assert.deepEqual(to(['Ch. 7']), ['Chapter 7']);
  assert.deepEqual(to(['chapter 7']), ['Chapter 7']);
  assert.deepEqual(to(['7']), ['Chapter 7']);
  assert.deepEqual(to(['7.1-7.4']), ['Chapter 7'], 'a section range is its chapter');
  assert.deepEqual(to(['Chapters 5 & 6']), ['Chapter 5', 'Chapter 6']);
  assert.deepEqual(to(['Ch5-Ch7']), ['Chapter 5', 'Chapter 6', 'Chapter 7']);
  assert.deepEqual(to(['Chapter 7: Photosynthesis']), ['Chapter 7']);
  assert.deepEqual(to(['Cellular Respiration']), ['Chapter 6'], 'a chapter’s name');
  assert.deepEqual(to(['Unit 2: Photosynthesis']), ['Chapter 7'], 'a unit’s name, in a class numbered by chapter');
  // The stray "33": this class has no Chapter 33, so it is dropped and reported, never guessed.
  const stray = links.resolve(['Chapter 32', '33'], CHAPTERS);
  assert.deepEqual([stray.chapters, stray.dropped], [['Chapter 32'], ['33']]);
  // In a class that has Chapter 33, the same "33" is that chapter.
  assert.deepEqual(links.resolve(['Chapter 32', '33'], [...CHAPTERS, 'Chapter 33']).chapters, ['Chapter 32', 'Chapter 33']);
  assert.deepEqual(links.resolve(['Quiz 7', 'the midterm'], CHAPTERS), { chapters: [], dropped: ['Quiz 7', 'the midterm'], merged: [] });
  // A class with no chapters has nothing to check against.
  assert.deepEqual(links.resolve(['Week 3'], []).chapters, ['Week 3']);
  // Kinds are kept apart: "Module 5" is not "Chapter 5".
  assert.deepEqual(links.resolve(['Module 5'], CHAPTERS).chapters, []);
  assert.deepEqual(links.resolve(['Module 2'], ['Module 1', 'Module 2']).chapters, ['Module 2']);
});

test('reading a test’s chapters validates them, and the repair pass is idempotent', () => {
  const { coveredOf } = require('../../packs/school/main/db.cjs')._test;
  const known = new Set(CHAPTERS.map((c) => c.label));
  assert.deepEqual(coveredOf({ title: 'Exam 4', covered_chapters_json: JSON.stringify(['Chapter 32', '33']) }, known, CHAPTERS), ['Chapter 32']);
  assert.deepEqual(coveredOf({ title: 'Quiz 7', covered_chapters_json: JSON.stringify(['Ch. 7']) }, known, CHAPTERS), ['Chapter 7']);
  // Nothing saved survives: the test's own title says what it covers.
  assert.deepEqual(coveredOf({ title: 'Quiz 6 (Ch 5-6)', covered_chapters_json: JSON.stringify(['33']) }, known, CHAPTERS), ['Chapter 5', 'Chapter 6']);
  const tests = [
    { id: 'a', title: 'Quiz 7', saved: ['Ch. 7'], inferred: [] },
    { id: 'b', title: 'Exam 4', saved: ['Chapter 32', '33'], inferred: [] },
    { id: 'c', title: 'Quiz 6 (Ch 5-6)', saved: ['33'], inferred: ['Chapter 5', 'Chapter 6'] },
    { id: 'd', title: 'Exam 1', saved: ['Chapter 5', 'Chapter 6'], inferred: [] },
    { id: 'e', title: 'Midterm', saved: [], inferred: [] }
  ];
  const fixes = links.fixes(tests, CHAPTERS);
  assert.deepEqual(fixes.map((f) => [f.id, f.to]), [['a', ['Chapter 7']], ['b', ['Chapter 32']], ['c', ['Chapter 5', 'Chapter 6']]]);
  assert.match(links.logLine('BIO1010', fixes[1]), /Test links BIO1010: "Exam 4" \["Chapter 32","33"\] → \["Chapter 32"\] \(dropped, no such chapter: 33\)/);
  // Applied, there is nothing left to fix.
  const after = tests.map((t) => ({ ...t, saved: fixes.find((f) => f.id === t.id)?.to || t.saved }));
  assert.deepEqual(links.fixes(after, CHAPTERS), []);
  // The engine only accepts labels the class has, and the scan runs the repair by code.
  assert.match(read('packs/school/resources/scholar/engine/src/academic_sync/cli.py'), /@app\.command\("test-links-set"\)/);
  const pre = read('packs/school/main/precheck.cjs');
  assert.ok(/'academic-sync', 'test-links-set', '--file', file\]/.test(pre) && /await repairTestLinks\(c\.code\)/.test(pre), 'the daily check runs the repair');
  assert.ok(/if \(!fixes\.length\) return fixes;/.test(pre), 'nothing to fix starts no engine');
});

// ---------- 5. Feedback and "not on the test" notes; the stale gaps notes ----------
test('what the teacher says is and isn’t on a test is kept per test and per chapter', () => {
  const tests = [
    { id: 't2', title: 'Exam 2', type: 'exam', chapters: ['Chapter 5', 'Chapter 6'], description: '', study_focus: ['Be sure to know the steps of glycolysis.'] },
    { id: 'mid', title: 'Midterm Exam', type: 'midterm', chapters: [] }
  ];
  const news = [{ Id: 1, Title: 'Exam 2 reminder', Body: { Html: '<p>Chapter 32 will not be on Exam 2. Exam 2 covers Chapters 5-6.</p><p>Bring a pencil.</p><p>Sections 7.3 and 7.4 are fair game for the midterm.</p>' }, StartDate: '2026-10-10', KeaUrl: 'https://s.example/news/1' }];
  const grades = [{ GradeObjectIdentifier: 9, GradeObjectName: 'Exam 2', DisplayedGrade: '41 / 50', Comments: { Text: 'Review osmosis: you mixed up hypertonic and hypotonic.' } }];
  const r = notes.update(CODE, { news, grades, tests, chapters: CHAPTERS, ws: ws() });
  assert.deepEqual(r, { scope: 4, feedback: 1 });
  const e2 = notes.forTest(CODE, 't2', ws());
  assert.deepEqual(e2.off.map((n) => [n.text, n.chapters, n.source.kind]), [['Chapter 32 will not be on Exam 2.', ['Chapter 32'], 'announcement']]);
  assert.deepEqual(e2.on.map((n) => n.chapters), [['Chapter 5', 'Chapter 6'], []]);
  assert.deepEqual(e2.feedback.map((f) => [f.score, f.text, f.chapters]), [['41 / 50', 'Review osmosis: you mixed up hypertonic and hypotonic.', ['Chapter 5', 'Chapter 6']]]);
  assert.deepEqual(notes.forTest(CODE, 'mid', ws()).on.map((n) => n.chapters), [['Chapter 7']], 'sections resolve to their chapter');
  assert.equal(notes.forChapter(CODE, 'Chapter 32', ws()).off.length, 1);
  // The same lists tomorrow add nothing; a note outlives its announcement.
  assert.deepEqual(notes.update(CODE, { news, grades, tests, chapters: CHAPTERS, ws: ws() }), { scope: 0, feedback: 0 });
  assert.deepEqual(notes.update(CODE, { news: [], grades: [], tests: [], chapters: CHAPTERS, ws: ws() }), { scope: 0, feedback: 0 });
  assert.equal(notes.read(CODE, ws()).scope.length, 4);
});

test('the stale "gaps" notes are no longer read anywhere, and a migration clears them', () => {
  assert.doesNotMatch(read('packs/school/main/db.cjs'), /depth_gaps\s*:/);
  assert.doesNotMatch(read('packs/school/main/study.cjs').replace(/\/\/[^\n]*/g, ''), /depth_gaps/);
  const m = read('packs/school/resources/scholar/engine/src/academic_sync/db/migrations.py');
  assert.match(m, /def _0025_clear_stale_gap_notes/);
  assert.match(m, /SET depth_verdict = NULL, depth_note = NULL[\s\S]{0,40}WHERE depth_verdict = 'gaps' AND \(depth_reviewed_at IS NULL OR depth_reviewed_at < '2026-12-15'\)/);
  assert.match(m, /_0024_guard_graded_into_meetings,\n    _0025_clear_stale_gap_notes,\n\]/);
  assert.ok(!/aimed\s+at this note/.test(read('packs/school/resources/scholar/skills/kea-curriculum/SKILL.md')), 'the skill no longer says the note shapes practice');
});

// ---------- 6. Raw copies are kept ----------
test('raw copies: every distinct version is kept; only byte-identical old copies and old run logs go', () => {
  const P = require('../../packs/school/main/precheck.cjs');
  const w = path.join(dir, 'prune');
  const mk = (...p) => fs.mkdirSync(path.join(w, 'data', ...p), { recursive: true });
  const pc = (d, f) => path.join(w, 'data', 'digests', 'kea-precheck', d, f);
  const days = ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-12-12', '2026-12-13'];
  for (const d of days) {
    mk('digests', 'kea-precheck', d);
    fs.writeFileSync(pc(d, 'BIO1010-news.json'), '[]');
  }
  // A page that changed on 08-02 and then left the site: its 08-01 version differs, its 08-02 version is the only copy.
  fs.writeFileSync(pc('2026-08-01', 'BIO1010-review.html'), 'v1');
  fs.writeFileSync(pc('2026-08-02', 'BIO1010-review.html'), 'v2');
  mk('digests', 'kea-sync', '2026-08-01');
  fs.writeFileSync(path.join(w, 'data', 'digests', 'enrollments-2026-08-01.json'), '{}');
  fs.writeFileSync(path.join(w, 'data', 'digests', 'enrollments-2026-08-02.json'), '{}');
  fs.writeFileSync(path.join(w, 'data', 'digests', 'enrollments-2026-08-03.json'), '{"a":1}');
  mk('logs');
  fs.writeFileSync(path.join(w, 'data', 'logs', 'kea-daily-2026-08-01.log'), 'x');
  fs.writeFileSync(path.join(w, 'data', 'logs', 'kea-daily-2026-12-13.log'), 'x');
  P._test.resetPrune();
  P._test.prune(w, new Date('2026-12-14T12:00:00'));
  // Unchanged news: the old copies go, the newest three days stay.
  assert.ok(!fs.existsSync(pc('2026-08-01', 'BIO1010-news.json')));
  assert.ok(fs.existsSync(pc('2026-08-04', 'BIO1010-news.json')));
  assert.ok(fs.existsSync(pc('2026-12-12', 'BIO1010-news.json')));
  // Both distinct versions of the review page stay.
  assert.equal(fs.readFileSync(pc('2026-08-01', 'BIO1010-review.html'), 'utf8'), 'v1');
  assert.equal(fs.readFileSync(pc('2026-08-02', 'BIO1010-review.html'), 'utf8'), 'v2');
  // An emptied day folder is removed.
  assert.ok(!fs.existsSync(path.join(w, 'data', 'digests', 'kea-precheck', '2026-08-03')));
  assert.ok(fs.existsSync(path.join(w, 'data', 'digests', 'kea-sync', '2026-08-01')), 'a lone folder has nothing newer to match');
  assert.ok(!fs.existsSync(path.join(w, 'data', 'digests', 'enrollments-2026-08-01.json')), 'same as 08-02');
  assert.ok(fs.existsSync(path.join(w, 'data', 'digests', 'enrollments-2026-08-02.json')), 'differs from 08-03');
  assert.ok(fs.existsSync(path.join(w, 'data', 'digests', 'enrollments-2026-08-03.json')));
  assert.deepEqual(fs.readdirSync(path.join(w, 'data', 'logs')), ['kea-daily-2026-12-13.log']);
});

// ---------- 7. The scan skills ----------
test('the scan skills are Kea’s own: the library, saved reviews, never an attempt, site text as material', () => {
  const { RULE } = require('../../packs/school/main/fence.cjs');
  for (const s of ['academic-import', 'academic-sync', 'daily-overview', 'kea-curriculum']) {
    const t = read(`packs/school/resources/scholar/skills/${s}/SKILL.md`);
    assert.ok(t.includes(RULE), `${s}: the injection rule, word for word`);
    assert.ok(/data\/library\/<CODE>\/materials\.json/.test(t), `${s}: reads the library`);
    assert.ok(/[Nn]ever start a quiz or exam attempt/.test(t), `${s}: never starts an attempt`);
    assert.ok(!/claude-in-chrome|Google Calendar|create_event|update_event|send_message|LastPass|Gmail/.test(t), `${s}: no tools Kea doesn't have`);
  }
  for (const s of ['academic-import', 'academic-sync', 'daily-overview']) {
    const t = read(`packs/school/resources/scholar/skills/${s}/SKILL.md`);
    assert.ok(/Take <name> once so Kea can\s+learn its format/.test(t), `${s}: the practice-exam ask`);
    assert.ok(/--covered-chapters/.test(t), s);
  }
  const k = read('packs/school/resources/scholar/kea/CLAUDE.md');
  assert.ok(/## The materials library/.test(k) && /Never start a quiz or exam attempt/.test(k));
  // A scan can't write Kea's own records of the class.
  assert.ok(require('../../packs/school/main/runner.cjs')._test.DENY.includes('Write(data/library/**)'));
});
