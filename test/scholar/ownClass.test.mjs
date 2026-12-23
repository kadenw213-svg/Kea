// Make your own class (packs/school/main/ownClass.cjs): the request's defaults, the outline's checks, chapters spread
// over the weeks, checkpoints that build, the class code, readings Kea opens itself, and a whole build on the person's
// own key with a stand-in API (nothing reaches a real server, no AI credits): outline → readings → saved as a synthetic
// class → each chapter's question items (no chapter notes since 2026-12-11: no AI-written textbook in any class; the
// Teach panel is the only teaching).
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
const own = require('../../packs/school/main/ownClass.cjs');
const direct = require('../../packs/school/main/direct.cjs');
const profiles = require('../../packs/school/main/profiles.cjs');
const study = require('../../packs/school/main/study.cjs');
const db = require('../../packs/school/main/db.cjs');
const { deps, normalizeRequest, nextMonday, validateOutline, assignWeeks, weekTitle, classCode, verifyReading, payload, brief, create, notesFile } = own._test;
// (A class just made has its first part's concept questions fetched in the background, Kea 0.174: noted here, never run.)
const prefetched = [];
deps.prefetch = (courseId) => prefetched.push(courseId);

// A build saved before Kea 0.164 (weeks, pacing, a chapter count, no class map): it still finishes exactly as asked.
function legacyRequest(input) {
  const r = { ...normalizeRequest(input), selfPaced: input.selfPaced === true, weeks: input.weeks ?? 8, pacing: input.pacing || 'moderate', start: input.start || '2027-01-04', chapters: input.advanced?.chapters ?? 8 };
  delete r.hours;
  return r;
}
function legacy(input) {
  const b = create(input);
  b.request = legacyRequest(input);
  delete b.mapFirst;
  return own._test.save(b);
}
direct.core.deps.skillsDir = () => path.join(import.meta.dirname, '..', '..', 'packs', 'school', 'resources', 'scholar', 'skills');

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
test('the request (Kea 0.164): always self-paced, sized by course hours; no weeks, pacing, start or chapter count', () => {
  assert.equal(nextMonday(new Date(2026, 11, 7)), '2026-12-07'); // a Monday: that day
  assert.equal(nextMonday(new Date(2026, 11, 9)), '2026-12-14'); // a Wednesday: the next Monday
  const r = normalizeRequest({ topic: '  Linear algebra ', weeks: 10, pacing: 'intensive', start: '2027-01-04', selfPaced: false, advanced: { chapters: 7 } }, new Date(2026, 11, 9));
  assert.deepEqual([r.topic, r.level, r.selfPaced, r.hours], ['Linear algebra', 'Introductory college', true, 40]);
  for (const k of ['weeks', 'pacing', 'start', 'chapters']) assert.equal(r[k], undefined, k);
  assert.deepEqual(r.advanced, { readings: true, model: '', itemsModel: '', mastery: { typesPerKeyword: 3, spares: 2, testSize: 15, passMark: 80, spacing: [3, 6], reviewEvery: 3, reviewSize: 20, reviewPassMark: 80 } });
  assert.equal(r.mastery, true);
  assert.deepEqual(normalizeRequest({ topic: 'x y', advanced: { mastery: { testSize: 20, passMark: 90, spacing: '2-4', spares: 3, typesPerKeyword: 2 } } }).advanced.mastery, { typesPerKeyword: 2, spares: 3, testSize: 20, passMark: 90, spacing: [2, 4], reviewEvery: 3, reviewSize: 20, reviewPassMark: 80 });
  assert.equal(normalizeRequest({ topic: 'x y', hours: 90 }).hours, 90);
  assert.equal(normalizeRequest({ topic: 'x y', hours: 2 }).hours, 5);
  assert.equal(normalizeRequest({ topic: 'x y', hours: 9999 }).hours, 300);
  assert.equal(normalizeRequest({ topic: 'x y', hours: 'lots' }).hours, 40);
  // (The Claude models from Advanced: only Kea's list, else Kea's choice.)
  assert.equal(normalizeRequest({ topic: 'x y', advanced: { model: 'claude-sonnet-5-5', itemsModel: 'gpt-x' } }).advanced.model, 'claude-sonnet-5-5');
  assert.equal(normalizeRequest({ topic: 'x y', advanced: { itemsModel: 'gpt-x' } }).advanced.itemsModel, '');
  assert.throws(() => normalizeRequest({ topic: ' ' }), /topic/);
});

test('the outline is sized by hours, not a chapter count: any number of chapters that adds up to the course length', () => {
  const req = { ...normalizeRequest({ topic: 'Linear algebra', hours: 23 }), mastery: false };
  // (OUTLINE's four chapters add up to 23 hours.)
  assert.deepEqual(validateOutline(OUTLINE, req).problems, []);
  // Two chapters is a class (a short course); the hours just have to fit.
  const two = validateOutline({ ...OUTLINE, chapters: OUTLINE.chapters.slice(0, 2) }, { ...req, hours: 14 });
  assert.equal(two.outline.chapters.length, 2);
  assert.deepEqual(two.problems, []);
  // Far off the length: one problem saying so, for the AI's one fix.
  const off = validateOutline(OUTLINE, { ...req, hours: 90 });
  assert.ok(off.outline);
  assert.ok(off.problems.some((p) => /add up to 23 hours; the course is about 90 hours/.test(p)), off.problems.join('\n'));
  assert.ok(!off.problems.some((p) => /asked for \d+ chapters/.test(p)));
  // Every chapter gives its hours.
  const noHours = validateOutline({ ...OUTLINE, chapters: OUTLINE.chapters.map((c, i) => (i === 1 ? { ...c, hours: undefined } : c)) }, { ...req, hours: 15 });
  assert.ok(noHours.problems.some((p) => /Chapter 2 \(Matrices and Matrix Multiplication\) has no hours/.test(p)));
  assert.equal(noHours.outline.chapters[1].hours, null);
  // The brief: the course length, no chapter count, and the map's changes when there are some.
  const b = { id: 'oc-hours1', request: { ...req, changes: 'More on eigenvalues; drop determinants.' }, outline: null };
  const text = brief(b);
  assert.match(text, /- Course length: about 23 hours in all\. You decide how many chapters/);
  assert.match(text, /Self-paced, about 23 hours of study in all/);
  assert.doesNotMatch(text, /- Chapters: /);
  assert.match(text, /## Changes the student asked for on the class map \(follow them in the new outline\)\nMore on eigenvalues; drop determinants\./);
});

// ---------- The outline ----------
test('the outline (made before mastery): labelled in order, cleaned, and its problems listed for one fix', () => {
  const req = { ...legacyRequest({ topic: 'Linear algebra', advanced: { chapters: 4 } }), mastery: false };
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

test('the class code: short, from the title, never one already used', () => {
  assert.equal(classCode('Linear Algebra'), 'MYLA101');
  assert.equal(classCode('Introduction to the Spanish Language for Travel'), 'MYSLT101');
  assert.equal(classCode('Chemistry'), 'MYCHE101');
  assert.equal(classCode('Linear Algebra', ['MYLA101', 'myla102']), 'MYLA103');
  assert.equal(classCode('!!!'), 'MYCLS101');
  assert.ok(require('../../electron/core/logins/safePaths.cjs').validCode(classCode('Ünïcode Ŝtuff')));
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
test('the save payload: a dated class with weeks, links and targets; a self-paced one with none', () => {
  const b = { id: 'oc-test01', code: 'MYLA101', request: legacyRequest({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4 } }), outline: validateOutline(OUTLINE).outline };
  const p = payload(b);
  assert.equal(p.name, 'Linear Algebra — Introductory college');
  assert.deepEqual([p.start, p.end, p.delivery], ['2027-01-04', '2027-01-31', '4 weeks · Moderate pacing']);
  assert.equal(p.chapters[0].vocabulary.split(', ').length, 9);
  assert.equal(p.chapters[0].reading_url, OUTLINE.chapters[0].readings[0].url);
  assert.equal(p.weeks.length, 4);
  assert.equal(p.weeks[0].chapters, 'Chapter 1: Vectors and Linear Combinations');
  assert.deepEqual(p.weeks[0].links, [{ label: 'Farm', url: 'https://contentfarm.example/vectors', kind: 'other' }]);
  assert.deepEqual(p.checkpoints.map((c) => c.title), ['Chapter 1 test (target)', 'Chapter 2 test (target)', 'Chapter 3 test (target)', 'Cumulative review 1 (Ch 1–3) (target)', 'Chapter 4 test (target)']);
  const self = payload({ ...b, request: legacyRequest({ topic: 'x y', selfPaced: true, advanced: { chapters: 4 } }) });
  assert.deepEqual([self.start, self.end, self.weeks.length, self.checkpoints.length, self.delivery], [null, null, 0, 0, 'Self-paced']);
  // (A class made since 0.164: self-paced, its length in hours.)
  const now = payload({ ...b, request: normalizeRequest({ topic: 'x y', hours: 60 }) });
  assert.deepEqual([now.start, now.end, now.weeks.length, now.checkpoints.length, now.delivery], [null, null, 0, 0, 'Self-paced · about 60 hours']);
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
const engineSrc = path.join(import.meta.dirname, '..', '..', 'packs', 'school', 'resources', 'scholar', 'engine', 'src');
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

test('Kea’s own AI never makes a class: the build waits for the person’s own AI', async () => {
  deps.route = () => 'kea';
  const b = create({ topic: 'Organic chemistry' });
  const before = sent.length;
  const r = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(r.ok, false);
  // (M4: the words name exactly what works: Claude through a plan or an Anthropic key, or with Kea Plus any AI they
  // connect (Kea 0.155: test/scholar/ownClassAnyAi.test.mjs).)
  assert.match(r.skip, /your own AI: your own Claude plan, your own Anthropic \(Claude\) API key, or with Kea Plus any AI you connect/);
  assert.equal(own.load(b.id).status, 'needs-ai');
  assert.equal(sent.length, before);
  deps.route = () => 'api';
});

test('a class made since 0.164 stops at its class map: nothing saved until it is built; a redraw keeps the research', async () => {
  const savedEngine = deps.engine;
  const savedStudy = deps.study;
  const savedBegin = deps.begin;
  const engineCalls = [];
  deps.engine = async (args) => (engineCalls.push(args[0]), args[0] === 'own-class-save' ? { ok: true, course_id: 'c-map', code: 'MYLA120' } : { ok: true });
  deps.study = () => ({ list: () => [], catalog: () => [], request: async () => assert.fail('no banks for a mastery class') });
  const begun = [];
  deps.begin = (id) => begun.push(id);
  const b = create({ topic: 'Linear algebra', hours: 23, advanced: { readings: false } });
  assert.equal(b.mapFirst, true);
  // The research and the outline, then it stops: no readings opened, no class saved, no questions asked for.
  const n = sent.length;
  replies = [RESEARCH, MOUTLINE];
  const r = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(r.ok, true, r.skip);
  assert.match(r.skip, /Linear Algebra: the class map is ready/);
  assert.equal(sent.length - n, 2);
  assert.deepEqual(engineCalls, []);
  let saved = own.load(b.id);
  assert.equal(saved.status, 'map');
  assert.equal(saved.courseId, null);
  // The window gets the whole tree: chapters, subchapters and their topics, and the length.
  const s = own._test.summary(saved);
  assert.equal(s.hours, 23);
  assert.equal(s.map.hours, 23);
  assert.deepEqual(s.map.chapters.map((c) => c.title), ['Vectors and Linear Combinations', 'Matrices and Matrix Multiplication', 'Systems of Linear Equations', 'Determinants']);
  assert.deepEqual(s.map.chapters[0].parts, [{ title: 'Vectors', topics: ['keyword 1.1', 'keyword 1.2'] }, { title: 'Combinations', topics: ['keyword 1.3', 'keyword 1.4'] }]);
  assert.deepEqual(s.map.chapters[1].parts, [{ title: '', topics: ['keyword 2.1', 'keyword 2.2', 'keyword 2.3', 'keyword 2.4'] }]);
  // Running it again (Kea restarted) stops at the map again; it's never resumed on its own.
  const again = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.match(again.skip, /class map is ready/);
  assert.equal(sent.length - n, 2);
  // Redraw with changes: the research stays, the outline is set aside (never deleted), the changes go in the brief.
  assert.equal(own.redo(b.id, '  '), false);
  assert.equal(own.redo(b.id, 'More on eigenvalues.'), true);
  saved = own.load(b.id);
  assert.deepEqual([saved.status, saved.outline, saved.request.changes], ['outline', null, 'More on eigenvalues.']);
  assert.deepEqual(begun, [b.id]);
  const dir = own._test.workDir(b.id);
  assert.ok(fs.existsSync(path.join(dir, 'research.md')));
  assert.ok(!fs.existsSync(path.join(dir, 'outline.json')));
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('outline.json.replaced-')));
  const m = sent.length;
  replies = [MOUTLINE];
  await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(sent.length - m, 1, 'only the outline again, no new research');
  assert.match(sent[m].messages[0].content, /## Changes the student asked for on the class map \(follow them in the new outline\)\nMore on eigenvalues\./);
  assert.equal(own.load(b.id).status, 'map');
  // Build it: the rest of the build carries on (saved; no questions are written by the build since 0.174).
  assert.equal(own.approve('oc-nothing'), false);
  assert.equal(own.approve(b.id), true);
  assert.equal(own.approve(b.id), false, 'only from the map');
  replies = [];
  const built = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(built.ok, true, built.skip);
  assert.match(built.skip, /4 chapters saved\. Its questions are written as you reach each part\./);
  assert.ok(prefetched.includes('c-map'), 'the first part’s questions are fetched in the background');
  saved = own.load(b.id);
  assert.deepEqual([saved.status, saved.courseId], ['done', 'c-map']);
  assert.ok(engineCalls.includes('own-class-save'));
  deps.engine = savedEngine;
  deps.study = savedStudy;
  deps.begin = savedBegin;
});

test('a stopped build keeps what was written and continues where it stopped', async () => {
  const savedEngine = deps.engine;
  deps.engine = async (args) => (args[0] === 'own-class-save' ? { ok: true, course_id: 'c-stop', code: 'MYOC101' } : { ok: true });
  const fakeStudy = { list: () => [], catalog: () => [], request: async () => ({ id: 'exam-x', ready: true }) };
  const savedStudy = deps.study;
  deps.study = () => fakeStudy;
  const b = legacy({ topic: 'Organic chemistry', selfPaced: true, advanced: { chapters: 4, readings: false } });
  // The research comes back, then the API fails on the outline.
  replies = [RESEARCH];
  const r = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(r.ok, false);
  let saved = own.load(b.id);
  assert.equal(saved.status, 'failed');
  assert.ok(fs.existsSync(path.join(own._test.workDir(b.id), 'research.md')), 'the research is kept');
  // Continuing asks only for what's missing: the outline. No questions are written by the build (Kea 0.174).
  const n = sent.length;
  replies = [MOUTLINE];
  const again = await own.pre({ arg: b.id, direct: {} }, () => {});
  assert.equal(again.ok, true, again.skip);
  assert.equal(sent.length - n, 1, 'only the outline');
  assert.doesNotMatch(JSON.stringify(sent[n].messages), /## Question items for/);
  saved = own.load(b.id);
  assert.equal(saved.status, 'done');
  assert.equal(saved.courseId, 'c-stop');
  assert.ok(saved.outline.chapters.every((c) => c.readings.length === 0));
  assert.ok(prefetched.includes('c-stop'));
  // (No chapter notes are written: not one file.)
  assert.ok(!fs.existsSync(path.join(own._test.workDir(b.id), 'notes')));
  deps.engine = savedEngine;
  deps.study = savedStudy;
});

test('a mastery class on the own key: research, outline with keywords and types, no questions in the build (no notes); then an older Kea’s top-ups', async () => {
  const savedEngine = deps.engine;
  const savedStudy = deps.study;
  const savedRunner = deps.runner;
  deps.engine = async (args) => (args[0] === 'own-class-save' ? (fs.writeFileSync(path.join(profiles.paths().workspace, 'saved-payload.json'), fs.readFileSync(args[1])), { ok: true, course_id: 'c-mastery', code: 'MYLA109' }) : { ok: true });
  deps.study = () => ({ list: () => [], catalog: () => [], request: async () => assert.fail('no banks for a mastery class') });
  const mastery = require('../../packs/school/main/mastery.cjs');
  const b = legacy({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, readings: false, mastery: { spares: 2 } } });
  // The outline has one problem the first time (a keyword with one type), fixed in the second reply.
  const first = JSON.parse(JSON.stringify(MOUTLINE));
  first.chapters[2].keywords[0].types = ['define'];
  const n = sent.length;
  replies = [RESEARCH, first, MOUTLINE];
  const r = await own.pre({ arg: b.id, direct: {}, why: 'manual' }, () => {});
  assert.equal(r.ok, true, r.skip);
  assert.match(r.skip, /4 chapters saved, over 4 weeks\. Its questions are written as you reach each part\./);
  assert.doesNotMatch(r.skip, /notes/);
  const mine = sent.slice(n);
  // Three calls: the research, the outline and its fix. No questions (they are written per concept as the student
  // reaches each part: only the first part's are fetched, in the background). No chapter notes either.
  assert.equal(mine.length, 3);
  assert.ok(prefetched.includes('c-mastery'));
  assert.ok(!Object.keys(mastery.loadPool('c-mastery').variants || {}).length, 'no old-format questions written');
  // An older Kea on another of the person's computers may still ask for the old questions: that top-up still works.
  own._test.save({ ...own.load(b.id), itemJobs: ['Chapter 1'] });
  replies = [itemsReply];
  const up = await own.pre({ arg: b.id, direct: {}, why: 'manual' }, () => {});
  assert.equal(up.ok, true, up.skip);
  mine.push(...sent.slice(n + 3));
  assert.equal(mine.length, 4);
  const said = (body) => JSON.stringify(body.messages);
  assert.ok(mine.every((x) => !/Write the notes for|The notes for Chapter|what the student reads/.test(said(x))));
  assert.ok(!fs.existsSync(path.join(own._test.workDir(b.id), 'notes')));
  // 1. The research: web search, then its notes go into the outline's brief.
  assert.deepEqual(mine[0].tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }]);
  assert.match(mine[0].messages[0].content, /Do the research now/);
  assert.match(mine[1].messages[0].content, /## Research \(done first: build the outline on it\)\n# Research/);
  assert.match(mine[1].messages[0].content, /Studied by mastery, strictly in order: every concept gets about 3 question kinds.*after every 3 chapters a 20-question cumulative review/);
  assert.match(mine[2].messages[2].content, /Chapter 3 \(Systems of Linear Equations\): 1 concept has fewer than 2 question kinds/);
  // 2. Chapter 1's items: one call, every item with 1 + 2 spares, the brief in the cached prefix, on the items model.
  const ask = mine[3];
  assert.equal(ask.model, 'claude-sonnet-5-5');
  assert.equal(ask.messages[0].content.length, 2);
  assert.equal(ask.messages[0].content[0].cache_control.type, 'ephemeral');
  assert.match(ask.messages[0].content[1].text, /### Subchapter 1\.1: Vectors\n- item "1\.1\.1:define": concept “keyword 1\.1”, kind define \(Define\): write 3 variants\n  Teaching note: Keyword 1\.1 explained/);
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
  assert.match(sent.at(-1).messages[0].content[1].text, /item "1\.2\.1:apply".*write 2 variants\n.*\n  Already written \(write different ones\)/);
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

test('on the person’s Claude plan the agent run writes the research and outline (no notes), then Kea carries on', async () => {
  deps.route = () => 'plan';
  const b = legacy({ topic: 'Statistics', advanced: { chapters: 4 } });
  const r = await own.pre({ arg: b.id, why: 'manual' }, () => {});
  assert.equal(r.prompt, `/kea-make-class data/own-class/${b.id}/brief.md`);
  const md = fs.readFileSync(path.join(own._test.workDir(b.id), 'brief.md'), 'utf8');
  assert.match(md, /Still to write\n- The research: data\/own-class\/oc-[a-z0-9]+\/research\.md\n- The outline: data\/own-class\/oc-[a-z0-9]+\/outline\.json\n*$/);
  assert.doesNotMatch(md, /notes\/|Chapter notes|the notes for/i);
  assert.ok(!fs.existsSync(path.join(own._test.workDir(b.id), 'notes')));
  // The run's tools: open-textbook sites only, no engine commands.
  const runner = require('../../packs/school/main/runner.cjs');
  const allowed = runner._test.allowedTools('ownclass', runner.TASKS.ownclass);
  assert.ok(allowed.includes('WebFetch(domain:openstax.org)') && allowed.includes('Write(data/**)'));
  assert.ok(!allowed.some((t) => /^Bash/.test(t)));
  deps.route = () => 'api';
});

test('on the person’s Claude plan, questions are written by an agent run into items/<Chapter N>.json, then taken in', async () => {
  const mastery = require('../../packs/school/main/mastery.cjs');
  const b = legacy({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, readings: false } });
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
  // (A class made with notes before 2026-12-11: its notes stay on disk but never go into a brief.)
  assert.doesNotMatch(md, /notes\. This explains|the notes for|Chapter notes/i);
  assert.ok(fs.existsSync(notesFile(b.id, 'Chapter 2')));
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

test('a 0.145 class gets its cumulative-review targets on the calendar once (M9)', async () => {
  const savedEngine = deps.engine;
  const calls = [];
  deps.engine = async (args) => (calls.push(JSON.parse(fs.readFileSync(args[1], 'utf8'))), { ok: true, course_id: 'c-145', code: 'MYLA145' });
  try {
    const b = legacy({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, readings: false } });
    // As 0.145 saved it: mastery settings from before cumulative reviews, and a class already on the list.
    const { reviewEvery, reviewSize, reviewPassMark, ...older } = b.request.advanced.mastery;
    void reviewEvery, reviewSize, reviewPassMark;
    Object.assign(b, { courseId: 'c-145', code: 'MYLA145', status: 'done', outline: validateOutline(MOUTLINE, b.request).outline });
    b.request.advanced.mastery = older;
    own._test.save(b);
    assert.equal(await own.addReviewTargets(own.load(b.id)), true);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].checkpoints.some((c) => c.title === 'Cumulative review 1 (Ch 1–3) (target)'), 'the review target is saved');
    assert.equal(own.load(b.id).request.advanced.mastery.reviewEvery, 3);
    // Once only.
    assert.equal(await own.addReviewTargets(own.load(b.id)), false);
    assert.equal(calls.length, 1);
    // A class made now already has them: nothing to do.
    const fresh = create({ topic: 'Chemistry', weeks: 4, advanced: { chapters: 4 } });
    assert.equal(await own.addReviewTargets({ ...fresh, courseId: 'c-new', outline: validateOutline(MOUTLINE, fresh.request).outline }), false);
  } finally {
    deps.engine = savedEngine;
  }
});

// ---------- No AI-written textbook (owner, 2026-12-11: Kea Suite memory/no-generated-textbook.md) ----------
test('a class made with chapter notes before 2026-12-11: the notes are never shown, and a build cut off at "notes" goes on to the questions', async () => {
  const mastery = require('../../packs/school/main/mastery.cjs');
  const b = legacy({ topic: 'Linear algebra', weeks: 4, start: '2027-01-04', advanced: { chapters: 4, readings: false } });
  // As an older Kea left it: cut off while writing the notes, two chapters' notes on disk, an old notesLength setting.
  Object.assign(b, { status: 'notes', courseId: 'c-oldnotes', code: 'MYLA130', outline: validateOutline(MOUTLINE, b.request).outline, readingsChecked: true });
  b.request.advanced.notesLength = 'long';
  own._test.save(b);
  for (const label of ['Chapter 1', 'Chapter 2']) {
    fs.mkdirSync(path.dirname(notesFile(b.id, label)), { recursive: true });
    fs.writeFileSync(notesFile(b.id, label), NOTES(label));
  }
  // The window: no notes count, and the old status shows as the questions being written.
  const s = own._test.summary(own.load(b.id));
  assert.equal(s.status, 'questions');
  assert.ok(!('notes' in s));
  // No way to read them: the notes call is gone from the window's calls.
  const channels = [];
  own.register({}, (_ipc, channel) => channels.push(channel));
  assert.ok(channels.includes('scholar:ownClassList') && channels.includes('scholar:masteryMap'));
  assert.ok(!channels.some((c) => /notes/i.test(c)), channels.join(', '));
  // (The old files stay: user data. notesOf only reads them for the teaching-note migration.)
  assert.match(own.notesOf('c-oldnotes', 'Chapter 1'), /Chapter 1 notes/);
  // Continuing finishes the class: no notes for the two chapters that had none, and no questions (Kea 0.174).
  const savedEngine = deps.engine;
  deps.engine = async () => assert.fail('already saved');
  try {
    const n = sent.length;
    replies = [];
    const r = await own.pre({ arg: b.id, direct: {}, why: 'resume' }, () => {});
    assert.equal(r.ok, true, r.skip);
    assert.equal(sent.length - n, 0);
    assert.equal(own.load(b.id).status, 'done');
    assert.ok(!fs.existsSync(notesFile(b.id, 'Chapter 3')));
    assert.ok(fs.existsSync(notesFile(b.id, 'Chapter 1')), 'the old notes are left on disk');
  } finally {
    deps.engine = savedEngine;
    mastery.forget('c-oldnotes');
  }
});

test('the legacy migration still derives teaching notes from an old class’s notes (they feed the Teach panel only)', () => {
  const mastery = require('../../packs/school/main/mastery.cjs');
  const r = normalizeRequest({ topic: 'Linear algebra', selfPaced: true, advanced: { chapters: 3 } });
  // A class from before mastery (0.142): key terms only, and the notes the AI wrote then.
  const outline = validateOutline({ chapters: [1, 2, 3].map((n) => ({ title: `Old ${n}`, objectives: objectives(n), keyTerms: ['vector', 'span', 'basis', 'rank', 'pivot', 'dimension', 'null space', 'linear map'], sections: ['x'] })) }, { ...r, mastery: false }).outline;
  const b = create({ topic: 'Linear algebra', selfPaced: true, advanced: { chapters: 3 } });
  delete b.mastery;
  Object.assign(b, { status: 'done', courseId: 'c-legacy', code: 'MYLA140', outline, readingsChecked: true });
  own._test.save(b);
  fs.mkdirSync(path.dirname(notesFile(b.id, 'Chapter 1')), { recursive: true });
  fs.writeFileSync(notesFile(b.id, 'Chapter 1'), '## Key terms\n\n- **Vector**: an arrow with length and direction\n- span — every combination of the vectors\n');
  try {
    const pool = mastery.poolFor('c-legacy');
    const kws = pool.curriculum.chapters[0].subchapters[0].keywords;
    assert.equal(kws.find((k) => k.term === 'vector').teach, 'an arrow with length and direction');
    assert.equal(kws.find((k) => k.term === 'span').teach, 'every combination of the vectors');
  } finally {
    mastery.forget('c-legacy');
  }
});

test('no notes-writing prompt or "Read the notes" UI remains anywhere', () => {
  const root = path.join(import.meta.dirname, '..', '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const walk = (rel, ext) => fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(rel, e.name), ext) : ext.test(e.name) ? [path.join(rel, e.name)] : []));
  // The prompts: the make-class skill, the brief and every direct call.
  const prompts = [read('packs/school/resources/scholar/skills/kea-make-class/SKILL.md'), read('packs/school/main/ownClass.cjs'), read('packs/school/main/classAi.cjs'), brief(legacy({ topic: 'Statistics', advanced: { chapters: 4 } }))].join('\n');
  for (const re of [/Write the notes for/i, /## \d\. The chapter notes/, /notes\/Chapter N\.md`/, /notes the student reads/i, /NOTES_WORDS/, /notesLength/, /Chapter notes: about/, /For a chapter's notes, reply/, /class:notes/]) assert.doesNotMatch(prompts, re);
  assert.match(read('packs/school/resources/scholar/skills/kea-make-class/SKILL.md'), /Never write chapter notes, chapter readings, lesson pages or any textbook-like document/);
  // The window: no "Read the notes" (or chapter notes) button, no notes call, no notes length under Advanced.
  const hits = [];
  for (const file of [...walk('src', /\.(tsx?|css)$/), 'electron/preload.cjs'])
    for (const re of [/Read the (chapter )?notes/i, /Close the (chapter )?notes/i, /ownClass\.notes\b/, /ownClassNotes/, /ChapterNotes/, /notesLength/, /notes to read/i, /Chapter notes</]) if (re.test(read(file))) hits.push(`${file}: ${re}`);
  assert.deepEqual(hits, []);
  // The estimate under the form ("You get …") names no notes.
  const make = read('packs/school/ui/MakeClass.tsx');
  const plan = make.slice(make.indexOf('const plan = useMemo'), make.indexOf('const make = async'));
  assert.ok(plan.length > 100);
  assert.doesNotMatch(plan, /notes/i);
  assert.match(plan, /a lesson beside the question on any concept you don’t know yet/);
});
