// Make your own class (electron/scholar/ownClass.cjs): the request's defaults, the outline's checks, chapters spread
// over the weeks, checkpoints that build, the class code, readings Kea opens itself, and a whole build on the person's
// own key with a stand-in API (nothing reaches a real server, no AI credits): outline → readings → saved as a synthetic
// class → notes → each chapter's question bank in Kea's study-set format → checkpoint sets.
// The storage part runs the real engine (own-class-save) when a Python with the engine's packages is found
// (KEA_ENGINE_PYTHON, or %LOCALAPPDATA%\KeaBuild\ownclass-engine\.venv); otherwise only that part is skipped.
// Run: node --test test/scholar/ownClass.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ownclass-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const Anthropic = require('@anthropic-ai/sdk');
const own = require('../../electron/scholar/ownClass.cjs');
const direct = require('../../electron/scholar/direct.cjs');
const profiles = require('../../electron/scholar/profiles.cjs');
const study = require('../../electron/scholar/study.cjs');
const db = require('../../electron/scholar/db.cjs');
const { deps, normalizeRequest, nextMonday, validateOutline, assignWeeks, weekTitle, checkpointsFor, classCode, verifyReading, payload, brief, create, notesFile } = own._test;
direct.core.deps.skillsDir = () => path.join(import.meta.dirname, '..', '..', 'scholar', 'skills');

// ---------- A canned class ----------
const objectives = (n, link) => Array.from({ length: 7 }, (_, i) => (i === 0 && link ? `Recall ${link} and use it in this chapter` : `Objective ${n}.${i + 1}: compute or explain something specific`));
const terms = (n) => Array.from({ length: 9 }, (_, i) => `term ${n}-${i + 1}`);
const OUTLINE = {
  title: 'Linear Algebra',
  level: 'Introductory college',
  description: 'Vectors, matrices and linear maps.',
  chapters: [
    { title: 'Vectors and Linear Combinations', summary: 'What vectors are.', sections: ['1.1 Vectors', '1.2 Linear combinations'], objectives: objectives(1), keyTerms: terms(1), hours: 6, readings: [{ url: 'https://openstax.org/books/linear/pages/1-1-vectors', label: 'OpenStax — 1.1 Vectors' }, { url: 'https://contentfarm.example/vectors', label: 'Farm' }] },
    { title: 'Matrices and Matrix Multiplication', summary: 'Matrices.', sections: ['2.1 Matrices'], objectives: objectives(2, 'linear combinations from Chapter 1'), keyTerms: terms(2), hours: 8, readings: [{ url: 'https://openstax.org/books/linear/pages/2-1-gone', label: 'OpenStax — 2.1' }] },
    { title: 'Systems of Linear Equations', summary: 'Systems.', sections: ['3.1 Elimination'], objectives: objectives(3, 'matrix multiplication from Chapter 2'), keyTerms: terms(3), hours: 5, readings: [{ url: 'https://ocw.mit.edu/courses/18-06/pages/elimination', label: 'MIT OCW 18.06 — Elimination' }] },
    { title: 'Determinants', summary: 'Determinants.', sections: ['4.1 Cofactors'], objectives: objectives(4, 'elimination from Chapter 3'), keyTerms: terms(4), hours: 4, readings: [] },
  ],
};
const NOTES = (label) => `## What you'll learn\n\n${label} notes. ${'This explains the idea with a worked example. '.repeat(20)}\n\n## Key terms\n\n- term: meaning`;
const pages = {
  'https://openstax.org/books/linear/pages/1-1-vectors': '<html><title>1.1 Vectors</title><body>Vectors and linear combinations of vectors.</body></html>',
  'https://ocw.mit.edu/courses/18-06/pages/elimination': '<html><body>Gaussian elimination solves systems of linear equations.</body></html>',
};
const fakeFetch = async (url) => (pages[url] ? new Response(pages[url], { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('Not found', { status: 404 }));

// ---------- The request ----------
test('the request: defaults, the coming Monday, clamps, and how many chapters', () => {
  assert.equal(nextMonday(new Date(2026, 11, 7)), '2026-12-07'); // a Monday: that day
  assert.equal(nextMonday(new Date(2026, 11, 9)), '2026-12-14'); // a Wednesday: the next Monday
  const r = normalizeRequest({ topic: '  Linear algebra ' }, new Date(2026, 11, 9));
  assert.deepEqual([r.topic, r.level, r.weeks, r.pacing, r.start, r.selfPaced, r.chapters], ['Linear algebra', 'Introductory college', 8, 'moderate', '2026-12-14', false, 8]);
  assert.deepEqual(r.advanced, { chapters: 0, questions: 25, readings: true, checkpoints: true, checkpointEvery: 3, notesLength: 'standard', mastery: { typesPerKeyword: 3, spares: 2, testSize: 15, passMark: 80, spacing: [3, 6], reviewEvery: 3, reviewSize: 20, reviewPassMark: 80 } });
  assert.equal(r.mastery, true);
  assert.deepEqual(normalizeRequest({ topic: 'x y', advanced: { mastery: { testSize: 20, passMark: 90, spacing: '2-4', spares: 3, typesPerKeyword: 2 } } }).advanced.mastery, { typesPerKeyword: 2, spares: 3, testSize: 20, passMark: 90, spacing: [2, 4], reviewEvery: 3, reviewSize: 20, reviewPassMark: 80 });
  assert.equal(normalizeRequest({ topic: 'x y', weeks: 10, pacing: 'intensive' }).chapters, 15);
  assert.equal(normalizeRequest({ topic: 'x y', weeks: 2, pacing: 'light' }).chapters, 3);
  assert.equal(normalizeRequest({ topic: 'x y', selfPaced: true }).chapters, 10);
  assert.equal(normalizeRequest({ topic: 'x y', weeks: 400, advanced: { questions: 5000, chapters: 7 } }).weeks, 52);
  assert.equal(normalizeRequest({ topic: 'x y', advanced: { questions: 5000, chapters: 7 } }).advanced.questions, 100);
  assert.equal(normalizeRequest({ topic: 'x y', advanced: { chapters: 7 } }).chapters, 7);
  assert.equal(normalizeRequest({ topic: 'x y', pacing: 'warp', start: 'soon' }).pacing, 'moderate');
  assert.throws(() => normalizeRequest({ topic: ' ' }), /topic/);
});

// ---------- The outline ----------
test('the outline (made before mastery): labelled in order, cleaned, and its problems listed for one fix', () => {
  const req = { ...normalizeRequest({ topic: 'Linear algebra', advanced: { chapters: 4 } }), mastery: false };
  const { outline, problems } = validateOutline(OUTLINE, req);
  assert.deepEqual(outline.chapters.map((c) => c.label), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  assert.equal(outline.chapters[1].keyTerms.length, 9);
  assert.deepEqual(problems, []);
  // Too few objectives or terms, no link back, a repeated title, "Chapter 3:" in a title, a reading that isn't https.
  const bad = validateOutline(
    {
      chapters: [
        OUTLINE.chapters[0],
        { ...OUTLINE.chapters[1], title: 'Chapter 2: Matrices', objectives: ['Multiply matrices', 'Add', 'Scale', 'Transpose'], keyTerms: ['matrix'] },
        { ...OUTLINE.chapters[0] },
        { ...OUTLINE.chapters[2], objectives: objectives(3), readings: [{ url: 'http://openstax.org/x', label: 'x' }] },
        { title: 'Empty', objectives: ['one'] },
      ],
    },
    req
  );
  assert.equal(bad.outline.chapters.length, 3);
  assert.equal(bad.outline.chapters[1].title, 'Matrices');
  assert.deepEqual(bad.outline.chapters[2].readings, []);
  assert.ok(bad.problems.some((p) => /Chapter 2 \(Matrices\) has 4 objectives/.test(p)));
  assert.ok(bad.problems.some((p) => /1 key terms/.test(p)));
  assert.ok(bad.problems.some((p) => /Chapter 3 .*first objective must name the earlier chapter/.test(p)));
  assert.ok(bad.problems.some((p) => /Empty/.test(p)));
  assert.equal(validateOutline({ chapters: [OUTLINE.chapters[0]] }, req).outline, null);
  assert.equal(validateOutline('nonsense', req).outline, null);
});

// ---------- Weeks ----------
const labelsOf = (plan) => plan.map((w) => w.parts.map((p) => `${p.label}${p.of > 1 ? `#${p.part}/${p.of}` : ''}`).join('+'));
test('weeks: more chapters than weeks are grouped in order, the heaviest week as light as it can be', () => {
  const chapters = [3, 1, 1, 1, 3, 1].map((hours, i) => ({ label: `Chapter ${i + 1}`, title: `T${i + 1}`, hours }));
  const plan = assignWeeks(chapters, 3, '2027-01-04');
  assert.equal(plan.length, 3);
  // (3 | 1+1+1 | 3+1 hours: no week over 4.)
  assert.deepEqual(labelsOf(plan), ['Chapter 1', 'Chapter 2+Chapter 3+Chapter 4', 'Chapter 5+Chapter 6']);
  assert.deepEqual(labelsOf(assignWeeks(chapters.map((c) => ({ ...c, hours: 1 })), 3, '2027-01-04')), ['Chapter 1+Chapter 2', 'Chapter 3+Chapter 4', 'Chapter 5+Chapter 6']);
  assert.deepEqual(plan.map((w) => [w.start, w.end]), [['2027-01-04', '2027-01-10'], ['2027-01-11', '2027-01-17'], ['2027-01-18', '2027-01-24']]);
  // Every chapter exactly once, in order, every week with at least one.
  const many = Array.from({ length: 13 }, (_, i) => ({ label: `Chapter ${i + 1}`, title: 'x', objectives: Array(6 + (i % 4)).fill('o') }));
  const p2 = assignWeeks(many, 8, '2027-01-04');
  assert.equal(p2.length, 8);
  assert.ok(p2.every((w) => w.parts.length >= 1));
  assert.deepEqual(p2.flatMap((w) => w.parts.map((p) => p.label)), many.map((c) => c.label));
});
test('weeks: fewer chapters than weeks, so long chapters span weeks in proportion', () => {
  const chapters = [{ label: 'Chapter 1', title: 'A', hours: 2 }, { label: 'Chapter 2', title: 'B', hours: 6 }, { label: 'Chapter 3', title: 'C', hours: 2 }];
  const plan = assignWeeks(chapters, 6, '2027-01-04');
  // (Three extra weeks shared 0.6 : 1.8 : 0.6, the largest remainders first and earlier chapters on a tie.)
  assert.deepEqual(labelsOf(plan), ['Chapter 1#1/2', 'Chapter 1#2/2', 'Chapter 2#1/3', 'Chapter 2#2/3', 'Chapter 2#3/3', 'Chapter 3']);
  assert.equal(weekTitle(plan[2]), 'Chapter 2: B (part 1 of 3)');
  assert.equal(weekTitle(assignWeeks(chapters, 1, '2027-01-04')[0]), 'Chapter 1: A; Chapter 2: B; Chapter 3: C');
});

// ---------- Checkpoints ----------
test('checkpoints cover every chapter so far, then a final review; dated on the week a chapter ends', () => {
  const chapters = Array.from({ length: 8 }, (_, i) => ({ label: `Chapter ${i + 1}`, title: 'x', hours: 1 }));
  const plan = assignWeeks(chapters, 8, '2027-01-04');
  const c = checkpointsFor(chapters, plan, 3);
  assert.deepEqual(c.map((x) => x.title), ['Checkpoint 1 (Ch 1–3)', 'Checkpoint 2 (Ch 1–6)', 'Final review (all 8 chapters)']);
  assert.deepEqual(c[1].chapters, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5', 'Chapter 6']);
  assert.equal(c[0].date, '2027-01-24');
  assert.equal(c[2].date, plan[7].end);
  assert.ok(c[2].final && !c[0].final);
  // Self-paced: no dates. A checkpoint right before the final review is left out.
  assert.deepEqual(checkpointsFor(chapters.slice(0, 7), [], 3).map((x) => [x.title, x.date]), [['Checkpoint 1 (Ch 1–3)', null], ['Checkpoint 2 (Ch 1–6)', null], ['Final review (all 7 chapters)', null]].filter((x) => x[0] !== 'Checkpoint 2 (Ch 1–6)'));
});

test('the class code: short, from the title, never one already used', () => {
  assert.equal(classCode('Linear Algebra'), 'MYLA101');
  assert.equal(classCode('Introduction to the Spanish Language for Travel'), 'MYSLT101');
  assert.equal(classCode('Chemistry'), 'MYCHE101');
  assert.equal(classCode('Linear Algebra', ['MYLA101', 'myla102']), 'MYLA103');
  assert.equal(classCode('!!!'), 'MYCLS101');
  assert.ok(require('../../electron/scholar/safePaths.cjs').validCode(classCode('Ünïcode Ŝtuff')));
});

// ---------- Readings ----------
test('readings: only open sites, only pages that load and are about the chapter', async () => {
  const ch = validateOutline(OUTLINE).outline.chapters[0];
  assert.equal(await verifyReading({ url: 'https://openstax.org/books/linear/pages/1-1-vectors' }, ch, fakeFetch), true);
  assert.equal(await verifyReading({ url: 'https://contentfarm.example/vectors' }, ch, fakeFetch), false);
  assert.equal(await verifyReading({ url: 'https://openstax.org/books/linear/pages/2-1-gone' }, ch, fakeFetch), false);
  const offTopic = async () => new Response('<html>Cooking with garlic</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  assert.equal(await verifyReading({ url: 'https://openstax.org/books/x' }, ch, offTopic), false);
  // A redirect that leaves the open sites.
  const away = async () => Object.defineProperty(new Response('<html>Vectors</html>', { status: 200, headers: { 'content-type': 'text/html' } }), 'url', { value: 'https://evil.example/' });
  assert.equal(await verifyReading({ url: 'https://openstax.org/books/x' }, ch, away), false);
  const pdf = async () => new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } });
  assert.equal(await verifyReading({ url: 'https://openstax.org/x.pdf' }, ch, pdf), false);
});

// ---------- What the engine saves ----------
test('the save payload: a dated class with weeks, links and checkpoints; a self-paced one with none', () => {
  const b = { id: 'oc-test01', code: 'MYLA101', request: normalizeRequest({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4 } }), outline: validateOutline(OUTLINE).outline };
  const p = payload(b);
  assert.equal(p.name, 'Linear Algebra — Introductory college');
  assert.deepEqual([p.start, p.end, p.delivery], ['2027-01-04', '2027-01-31', '4 weeks · Moderate pacing']);
  assert.equal(p.chapters[0].vocabulary.split(', ').length, 9);
  assert.equal(p.chapters[0].reading_url, OUTLINE.chapters[0].readings[0].url);
  assert.equal(p.weeks.length, 4);
  assert.equal(p.weeks[0].chapters, 'Chapter 1: Vectors and Linear Combinations');
  assert.deepEqual(p.weeks[0].links, [{ label: 'Farm', url: 'https://contentfarm.example/vectors', kind: 'other' }]);
  assert.deepEqual(p.checkpoints.map((c) => c.title), ['Checkpoint 1 (Ch 1–3)', 'Final review (all 4 chapters)'].filter((t) => t !== 'Checkpoint 1 (Ch 1–3)'));
  const self = payload({ ...b, request: normalizeRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 4, checkpointEvery: 2 } }) });
  assert.deepEqual([self.start, self.end, self.weeks.length, self.checkpoints.length, self.delivery], [null, null, 0, 0, 'Self-paced']);
  assert.deepEqual(self._checkpoints.map((c) => c.title), ['Checkpoint 1 (Ch 1–2)', 'Final review (all 4 chapters)']);
  // The brief says what's asked and what's left.
  const text = brief({ ...b, outline: null });
  assert.match(text, /Topic: Linear algebra/);
  assert.match(text, /4 weeks, starting Monday, January 4, 2027\. Moderate pacing: about 5–8 hours/);
  assert.match(text, /- The outline: data\/own-class\/oc-test01\/outline\.json/);
});

// ---------- A whole build on the person's own key ----------
const sent = [];
let replies = [];
function sse(text) {
  const ev = [
    { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', content: [], model: 'claude-opus-5-5', stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2000 } },
    { type: 'message_stop' },
  ];
  return ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}
async function fakeApi(url, init) {
  const body = JSON.parse(init.body);
  sent.push(body);
  let r = replies.shift();
  if (typeof r === 'function') r = r(body);
  if (r === undefined) return Response.json({ type: 'error', error: { type: 'api_error', message: 'Nothing queued.' } }, { status: 500 });
  return new Response(sse(typeof r === 'string' ? r : JSON.stringify(r)), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
deps.client = async () => ({ client: new Anthropic({ apiKey: 'own-key', baseURL: 'http://api.test', maxRetries: 0, fetch: fakeApi }), kea: false });
deps.route = () => 'api';
deps.fetch = fakeFetch;
deps.send = () => {};

// The engine: the real one (own-class-save into a real class database) when a Python with its packages is here.
const enginePy = process.env.KEA_ENGINE_PYTHON || path.join(process.env.LOCALAPPDATA || '', 'KeaBuild', 'ownclass-engine', '.venv', 'Scripts', 'python.exe');
const haveEngine = fs.existsSync(enginePy);
const engineSrc = path.join(import.meta.dirname, '..', '..', 'scholar', 'engine', 'src');
function realEngine(args) {
  const p = profiles.paths();
  fs.mkdirSync(path.join(p.workspace, 'data'), { recursive: true });
  const out = execFileSync(enginePy, ['-c', 'import sys; from academic_sync.cli import app; sys.argv[0] = "academic-sync"; app()', ...args], {
    cwd: p.workspace,
    env: { ...process.env, PYTHONPATH: engineSrc, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', ACADEMIC_SYNC_DB_PATH: p.db, KEA_ENGINE_DATA_DIR: path.join(p.workspace, 'data') },
    encoding: 'utf8',
  });
  const at = out.search(/[[{]/);
  return at < 0 ? null : JSON.parse(out.slice(at));
}

// A practice run, as the runner would do it: Kea's brief for the set, then the questions written (canned here) and
// taken in by study.ingest, exactly as a real run's output is.
const practiceRuns = [];
const q = (ch, n) => ({ type: 'mc', q: `${ch} question ${n}: which is right?`, choices: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0, explain: 'Because it is.', chapter: ch, level: 'apply' });
deps.runner = () => ({
  run: async (task, id) => {
    practiceRuns.push(id);
    const req = JSON.parse(fs.readFileSync(path.join(profiles.paths().workspace, 'data', 'study', 'requests', `${id}.json`), 'utf8'));
    const out = path.join(profiles.paths().workspace, 'data', 'study', 'out', `${id}.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ questions: Array.from({ length: req.count }, (_, i) => q(req.chapters[0].label, i + 1)) }));
    return study.ingest(id, true) && { ok: true };
  },
});

const waitFor = async (fn, ms = 20000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

/** A build as Kea made them before mastery (0.142–0.144): banks and checkpoints. */
const legacy = (b) => {
  delete b.mastery;
  b.request.mastery = false;
  return own._test.save(b);
};

test('a whole build on the own key (made before mastery): outline, readings, a synthetic class, notes, question banks and checkpoints', { skip: !haveEngine && 'no Python with the engine packages here (set KEA_ENGINE_PYTHON)' }, async () => {
  deps.engine = async (args) => realEngine(args);
  realEngine(['db-init']);
  const b = legacy(create({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, questions: 12, checkpointEvery: 2 } }));
  // The outline (with a problem: Chapter 4 has too few terms, fixed in the second reply), then one reply per chapter.
  const first = JSON.parse(JSON.stringify(OUTLINE));
  first.chapters[3].keyTerms = ['determinant'];
  replies = [first, OUTLINE, ...OUTLINE.chapters.map((_, i) => NOTES(`Chapter ${i + 1}`))];
  const steps = [];
  const r = await own.pre({ arg: b.id, direct: {}, why: 'manual' }, (m) => steps.push(m));
  assert.equal(r.ok, true, r.skip);
  assert.match(r.skip, /^MYLA101 Linear Algebra: 4 chapters saved with their notes, over 4 weeks\. Each chapter’s 12 practice questions are being written now\. 2 readings/);
  // What went to the AI: the skill (cached), the brief; the fix round named the problem.
  assert.equal(sent[0].model, 'claude-opus-5-5');
  assert.match(sent[0].system[0].text, /^# \/kea-make-class/);
  assert.match(sent[0].system[0].text, /Kea is calling you directly/);
  assert.match(sent[1].messages[2].content, /Chapter 4 \(Determinants\) has 1 key terms/);
  assert.match(sent[2].messages[0].content[1].text, /Write the notes for Chapter 1: Vectors and Linear Combinations, about 1,600 words/);
  assert.equal(sent[2].messages[0].content[0].cache_control.type, 'ephemeral');
  // The class, as Kea's class list and class page read it.
  const p = profiles.paths();
  const list = await db.courses(p.db, p.textbooks, {});
  const c = list.find((x) => x.code === 'MYLA101');
  assert.ok(c && c.synthetic && c.term === 'Made by you');
  assert.deepEqual([c.start, c.end], ['2027-01-04', '2027-01-31']);
  const detail = await db.course(p.db, p.textbooks, {}, c.id);
  assert.equal(detail.synthetic, true);
  assert.deepEqual(detail.chapters.map((x) => x.title), OUTLINE.chapters.map((x) => x.title));
  assert.equal(detail.chapters[0].summary, 'What vectors are.');
  assert.equal(detail.chapters[0].readingUrl, OUTLINE.chapters[0].readings[0].url);
  // (The reading that didn't load is gone; the off-site one was never linked.)
  assert.equal(detail.chapters[1].readingUrl, null);
  assert.equal(detail.weeks.length, 4);
  assert.deepEqual(detail.weeks[2].readings.map((x) => x.chapter), ['Chapter 3']);
  // Checkpoints on the calendar: optional (never missing), covering every chapter so far.
  const items = await db.items(p.db, p.textbooks, {}, { from: '2027-01-01', to: '2027-02-28', courseId: c.id });
  const tests = items.filter((i) => ['quiz', 'final_exam'].includes(i.type));
  assert.deepEqual(tests.map((i) => [i.title, i.date, i.optional]), [['Checkpoint 1 (Ch 1–2)', '2027-01-17', true], ['Final review (all 4 chapters)', '2027-01-31', true]]);
  // The notes: saved per chapter, and beside the class's files for the practice briefs.
  assert.match(own.notesOf(c.id, 'Chapter 2'), /Chapter 2 notes/);
  assert.equal(own.notesOf(c.id, '../secret'), null);
  assert.ok(fs.existsSync(path.join(p.workspace, 'data', 'downloads', 'MYLA101', 'chapter-review', 'Chapter 3 study guide.md')));
  // The question banks, one per chapter, then the checkpoint sets from the saved questions.
  assert.ok(await waitFor(() => own.load(b.id)?.status === 'done'), `status ${own.load(b.id)?.status}: ${own.load(b.id)?.error}`);
  assert.equal(practiceRuns.length, 4);
  const sets = study.list().filter((e) => e.courseId === c.id);
  const banks = sets.filter((e) => e.bank);
  assert.equal(banks.length, 4);
  assert.ok(banks.every((e) => e.status === 'ready' && e.count === 12 && e.own === true && e.kind === 'exam'));
  // Kea's brief for a bank read the chapter's objectives and its notes.
  const md = fs.readFileSync(path.join(p.workspace, 'data', 'study', 'requests', `${banks[0].id}.json`), 'utf8');
  assert.match(md, /"objectives"/);
  const checks = sets.filter((e) => !e.bank);
  assert.deepEqual(checks.map((e) => e.title).sort(), ['Practice exam: Checkpoint 1 (Ch 1–2)', 'Practice exam: Final review (all 4 chapters)']);
  const fin = study.get(checks.find((e) => /Final/.test(e.title)).id);
  assert.equal(fin.questions.length, 48);
  assert.deepEqual([...new Set(fin.questions.map((x) => x.chapter))].sort(), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  // Study and flashcards work from it as from any class: the class's stream, and questions as cards.
  assert.equal(study.get(`stream:${c.id}`).questions.length, 48);
  assert.ok(study.get(banks[0].id).questions.every((x) => x.k && x.choices.length === 4));
  // Running the build again does nothing more; removing it takes the class off the list (archived) with its sets.
  assert.match((await own.pre({ arg: b.id, direct: {} }, () => {})).skip, /already made/);
  assert.equal(await own.remove(b.id), true);
  assert.equal((await db.courses(p.db, p.textbooks, {})).some((x) => x.code === 'MYLA101'), false);
  assert.equal(study.list().filter((e) => e.courseId === c.id).length, 0);
});

test('Kea’s own AI never makes a class: the build waits for the person’s own AI', async () => {
  deps.route = () => 'kea';
  const b = create({ topic: 'Organic chemistry' });
  const before = sent.length;
  const r = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(r.ok, false);
  assert.match(r.skip, /your own AI: your own Claude plan, or your own API key with Kea Plus/);
  assert.equal(own.load(b.id).status, 'needs-ai');
  assert.equal(sent.length, before);
  deps.route = () => 'api';
});

test('a stopped build keeps what was written and continues where it stopped', async () => {
  const savedEngine = deps.engine;
  deps.engine = async (args) => (args[0] === 'own-class-save' ? { ok: true, course_id: 'c-stop', code: 'MYOC101' } : { ok: true });
  const fakeStudy = { list: () => [], catalog: () => [], request: async () => ({ id: 'exam-x', ready: true }) };
  const savedStudy = deps.study;
  deps.study = () => fakeStudy;
  const b = legacy(create({ topic: 'Organic chemistry', selfPaced: true, advanced: { chapters: 4, readings: false } }));
  // The outline and two chapters' notes, then the API fails on the third.
  replies = [OUTLINE, NOTES('Chapter 1'), NOTES('Chapter 2')];
  const r = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(r.ok, false);
  let saved = own.load(b.id);
  assert.equal(saved.status, 'failed');
  assert.equal(saved.courseId, 'c-stop');
  assert.ok(saved.outline.chapters.every((c) => c.readings.length === 0));
  assert.ok(fs.existsSync(notesFile(b.id, 'Chapter 2')) && !fs.existsSync(notesFile(b.id, 'Chapter 3')));
  // Continuing asks only for what's missing.
  const n = sent.length;
  replies = [NOTES('Chapter 3'), NOTES('Chapter 4')];
  const again = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(again.ok, true, again.skip);
  assert.equal(sent.length - n, 2);
  assert.match(sent[n].messages[0].content[1].text, /Chapter 3/);
  saved = own.load(b.id);
  assert.ok(['questions', 'done'].includes(saved.status));
  deps.engine = savedEngine;
  deps.study = savedStudy;
});

// ---------- A mastery class (Kea 0.145) ----------
const kws = (n) => Array.from({ length: 4 }, (_, i) => ({ term: `keyword ${n}.${i + 1}`, types: ['define', 'apply'], teach: `Keyword ${n}.${i + 1} explained in plain words, with a short example and the mistake people make most often with it.` }));
const MOUTLINE = { ...OUTLINE, chapters: OUTLINE.chapters.map((c, i) => (i === 0 ? { ...c, subchapters: [{ title: 'Vectors', keywords: kws(1).slice(0, 2) }, { title: 'Combinations', keywords: kws(1).slice(2) }] } : { ...c, keywords: kws(i + 1) })) };
const RESEARCH = '# Research\n\nCourses on linear algebra start with vectors, then matrices, then systems, then determinants (OpenStax, MIT 18.06).';
/** The AI's items reply, written from what Kea asked for: each item with the number of variants it asks. */
const itemsReply = (body) => {
  const ask = body.messages[0].content.at(-1).text;
  const items = [...ask.matchAll(/item "([^"]+)": concept “([^”]+)”, kind \S+ \([^)]*\): write (\d+) variant/g)].map(([, item, term, n]) => ({ item, variants: Array.from({ length: Number(n) }, (_, v) => ({ type: v % 3 === 2 ? 'num' : 'mc', q: `${term} (${item}), version ${v} ${Math.random().toString(36).slice(2, 6)}?`, ...(v % 3 === 2 ? { answer: 10 + v, tolerance: 0 } : { choices: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0 }), explain: 'Because.' })) }));
  return { items };
};

test('a mastery class on the own key: research, outline with keywords and types, notes, Chapter 1’s items; then top-ups', async () => {
  const savedEngine = deps.engine;
  const savedStudy = deps.study;
  const savedRunner = deps.runner;
  deps.engine = async (args) => (args[0] === 'own-class-save' ? (fs.writeFileSync(path.join(profiles.paths().workspace, 'saved-payload.json'), fs.readFileSync(args[1])), { ok: true, course_id: 'c-mastery', code: 'MYLA109' }) : { ok: true });
  deps.study = () => ({ list: () => [], catalog: () => [], request: async () => assert.fail('no banks for a mastery class') });
  const mastery = require('../../electron/scholar/mastery.cjs');
  const b = create({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, readings: false, mastery: { spares: 2 } } });
  // The outline has one problem the first time (a keyword with one type), fixed in the second reply.
  const first = JSON.parse(JSON.stringify(MOUTLINE));
  first.chapters[2].keywords[0].types = ['define'];
  const n = sent.length;
  replies = [RESEARCH, first, MOUTLINE, ...OUTLINE.chapters.map((_, i) => NOTES(`Chapter ${i + 1}`)), itemsReply];
  const r = await own.pre({ arg: b.id, direct: {}, why: 'manual' }, () => {});
  assert.equal(r.ok, true, r.skip);
  assert.match(r.skip, /4 chapters saved with their notes, over 4 weeks, and Chapter 1’s questions are ready/);
  const mine = sent.slice(n);
  // 1. The research: web search, then its notes go into the outline's brief.
  assert.deepEqual(mine[0].tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }]);
  assert.match(mine[0].messages[0].content, /Do the research now/);
  assert.match(mine[1].messages[0].content, /## Research \(done first: build the outline on it\)\n# Research/);
  assert.match(mine[1].messages[0].content, /Studied by mastery, strictly in order: every concept gets about 3 question kinds.*after every 3 chapters a 20-question cumulative review/);
  assert.match(mine[2].messages[2].content, /Chapter 3 \(Systems of Linear Equations\): 1 concept has fewer than 2 question kinds/);
  // 2. Chapter 1's items: one call, every item with 1 + 2 spares, the notes in the cached prefix, on the items model.
  const ask = mine[7];
  assert.equal(ask.model, 'claude-sonnet-5-5');
  assert.match(ask.messages[0].content[1].text, /## The notes for Chapter 1/);
  assert.equal(ask.messages[0].content[1].cache_control.type, 'ephemeral');
  assert.match(ask.messages[0].content[2].text, /### Subchapter 1\.1: Vectors\n- item "1\.1\.1:define": concept “keyword 1\.1”, kind define \(Define\): write 3 variants\n  Teaching note: Keyword 1\.1 explained/);
  // Written to the practice banks' own standard: kea-practice's question rules, in the cached system prompt.
  const system = [].concat(ask.system).map((x) => (typeof x === 'string' ? x : x.text)).join('\n');
  assert.match(system, /## How to write every question \(the practice banks' rules: \/kea-practice\)/);
  assert.match(system, /## 2\. Exam-style questions/);
  assert.match(system, /Nothing but knowing the material should find the answer/);
  const saved = own.load(b.id);
  assert.equal(saved.status, 'done');
  assert.deepEqual(saved.itemJobs, []);
  // The calendar gets a target per chapter test, not checkpoints.
  const payload = JSON.parse(fs.readFileSync(path.join(profiles.paths().workspace, 'saved-payload.json'), 'utf8'));
  assert.deepEqual(payload.checkpoints.map((c) => c.title), ['Chapter 1 test (target)', 'Chapter 2 test (target)', 'Chapter 3 test (target)', 'Cumulative review 1 (Ch 1–3) (target)', 'Chapter 4 test (target)']);
  // The pool: Chapter 1's 8 items with 3 variants each; nothing for Chapter 2 yet.
  const pool = mastery.loadPool('c-mastery');
  assert.deepEqual(pool.curriculum.chapters[0].subchapters.map((x) => x.title), ['Vectors', 'Combinations']);
  const c1 = mastery.itemsOf(pool.curriculum, 'Chapter 1');
  assert.equal(c1.length, 8);
  assert.ok(c1.every((i) => pool.variants[i.id].length === 3));
  assert.ok(pool.variants['1.1.1:define'].some((q) => q.type === 'num' && q.answer === 12));
  assert.ok(!mastery.itemsOf(pool.curriculum, 'Chapter 2').some((i) => pool.variants[i.id]));
  // The window's map.
  const m = mastery.map('c-mastery');
  assert.deepEqual(m.chapters.map((c) => [c.unlocked, c.written]), [[true, true], [false, false], [false, false], [false, false]]);
  assert.deepEqual(m.next, { kind: 'learn', label: 'Chapter 1', sub: '1.1' });

  // Top-ups: an "I don't know" on an item down to its last variant asks for spares, in the background, in one run.
  own._test.deps.itemDelay = 0;
  const runs = [];
  deps.runner = () => ({ run: (task, id) => (runs.push(id), own.pre({ arg: id, direct: {}, why: 'manual' }, () => {})) });
  const id = '1.2.1:apply';
  replies = [itemsReply];
  const before = sent.length;
  for (const q of pool.variants[id]) mastery.answer('c-mastery', id, q.k, 'missed');
  const waitFor = async (fn) => {
    for (let i = 0; i < 200 && !fn(); i++) await new Promise((r2) => setTimeout(r2, 10));
    return fn();
  };
  assert.ok(await waitFor(() => mastery.loadPool('c-mastery').variants[id].length === 5), `${mastery.loadPool('c-mastery').variants[id].length}`);
  assert.equal(runs.length, 1);
  assert.equal(sent.length - before, 1);
  assert.match(sent.at(-1).messages[0].content[2].text, /item "1\.2\.1:apply".*write 2 variants\n.*\n  Already written \(write different ones\)/);
  assert.equal(mastery.more('c-mastery', [id])[id].length, 2);
  assert.ok(await waitFor(() => !own.writingItems(b.id)));
  // A top-up that fails leaves the class made, with a plain note; it's asked for again when needed.
  replies = [];
  for (const q of mastery.more('c-mastery', [id])[id]) mastery.answer('c-mastery', id, q.k, 'missed');
  assert.ok(await waitFor(() => own.load(b.id).itemError));
  assert.equal(own.load(b.id).status, 'done');
  assert.match(own.load(b.id).itemError, /The API answered/);
  assert.ok(await waitFor(() => !own.writingItems(b.id)));
  deps.engine = savedEngine;
  deps.study = savedStudy;
  deps.runner = savedRunner;
});

test('on the person’s Claude plan the agent run writes the outline and notes, then Kea carries on', async () => {
  deps.route = () => 'plan';
  const b = create({ topic: 'Statistics', advanced: { chapters: 4 } });
  const r = await own.pre({ arg: b.id, why: 'manual' }, () => {});
  assert.equal(r.prompt, `/kea-make-class data/own-class/${b.id}/brief.md`);
  const md = fs.readFileSync(path.join(own._test.workDir(b.id), 'brief.md'), 'utf8');
  assert.match(md, /Still to write\n- The research: data\/own-class\/oc-[a-z0-9]+\/research\.md\n- The outline/);
  // The run's tools: open-textbook sites only, no engine commands.
  const runner = require('../../electron/scholar/runner.cjs');
  const allowed = runner._test.allowedTools('ownclass', runner.TASKS.ownclass);
  assert.ok(allowed.includes('WebFetch(domain:openstax.org)') && allowed.includes('Write(data/**)'));
  assert.ok(!allowed.some((t) => /^Bash/.test(t)));
  deps.route = () => 'api';
});

test('on the person’s Claude plan, questions are written by an agent run into items/<Chapter N>.json, then taken in', async () => {
  const mastery = require('../../electron/scholar/mastery.cjs');
  const b = create({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, readings: false } });
  // A made class (as after the build), with Chapter 2 asked for.
  Object.assign(b, { status: 'done', courseId: 'c-plan', code: 'MYLA120', outline: validateOutline(MOUTLINE, b.request).outline, readingsChecked: true, itemJobs: ['Chapter 2'] });
  own._test.save(b);
  for (const c of b.outline.chapters) {
    fs.mkdirSync(path.dirname(notesFile(b.id, c.label)), { recursive: true });
    fs.writeFileSync(notesFile(b.id, c.label), NOTES(c.label));
  }
  deps.route = () => 'plan';
  const r = await own.pre({ arg: b.id, why: 'manual' }, () => {});
  assert.equal(r.prompt, `/kea-make-class data/own-class/${b.id}/brief.md`);
  const md = fs.readFileSync(path.join(own._test.workDir(b.id), 'brief.md'), 'utf8');
  assert.match(md, /- The question items for Chapter 2: data\/own-class\/oc-[a-z0-9]+\/items\/Chapter 2\.json/);
  assert.match(md, /## Question items for Chapter 2: Matrices and Matrix Multiplication/);
  assert.match(md, /- item "2\.1\.1:define": concept “keyword 2\.1”, kind define \(Define\): write 3 variants/);
  // (The agent run gets the practice banks' rules in its brief too.)
  assert.match(md, /## How to write every question[\s\S]*## 2\. Exam-style questions[\s\S]*## Question items for Chapter 2/);
  // The agent writes the file; Kea takes it in on the run after (one variant repeats another, and is left out).
  const reply = itemsReply({ messages: [{ content: [{ text: md }] }] });
  reply.items[0].variants.push({ ...reply.items[0].variants[0] });
  fs.writeFileSync(path.join(own._test.workDir(b.id), 'items', 'Chapter 2.json'), JSON.stringify(reply));
  const runs = [];
  const savedRunner = deps.runner;
  deps.runner = () => ({ run: (task, id) => runs.push(own.pre({ arg: id, why: 'manual' }, () => {})) });
  own._continue(b.id, true);
  const after = await runs[0];
  assert.equal(after.ok, true, after.skip);
  const pool = mastery.loadPool('c-plan');
  assert.equal(pool.variants['2.1.1:define'].length, 3);
  assert.ok(mastery.itemsOf(pool.curriculum, 'Chapter 2').every((i) => pool.variants[i.id].length === 3));
  assert.deepEqual(own.load(b.id).itemJobs, []);
  assert.ok(!fs.existsSync(path.join(own._test.workDir(b.id), 'items', 'Chapter 2.json')));
  // A run on their plan that wrote nothing leaves the class made, with a plain note.
  own._test.save({ ...own.load(b.id), itemJobs: ['Chapter 3'] });
  own._continue(b.id, false);
  assert.equal(own.load(b.id).status, 'done');
  assert.match(own.load(b.id).itemError, /didn’t write the new questions/);
  deps.runner = savedRunner;
  deps.route = () => 'api';
});
