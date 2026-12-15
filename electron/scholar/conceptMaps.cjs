// Concept maps (Kea 0.171): one map per chapter, the same shape for a class from a class site and a class Kea made.
//
//   { chapter, label, concepts: [{ id, name, mustKnow, sources: [{ file, quote? }], prereqs: [ids], subchapter?,
//     examples?: [] }], mustKnow: [ids] }
//
// A class from a class site:
//   1. Kea gathers the chapter's MUST-KNOW lines by code (no AI): every line of the teacher's study guides, objectives,
//      vocabulary lists and review sheets in the library (library.cjs), each test's study focus, what the teacher said
//      is on the test (testNotes.cjs) and the real questions of tests already handed in (testQuestions.cjs). Lines the
//      teacher said are NOT on the test are left out.
//   2. One call (Opus 5.5, structured output) turns those lines plus the chapter's slides and readings into concepts.
//      The model may merge, split and name; it may not lose a line.
//   3. Kea checks the answer by code: every must-know line is covered by a concept marked mustKnow, no id twice,
//      prerequisites name real concepts and never loop, 4 to 40 concepts, quotes really are in the file. One re-ask
//      names what is wrong; after that the map is accepted and what is still wrong is logged and saved with it.
//   4. The map is saved with a fingerprint of what went in, and written again only when that changes:
//        data/library/<CODE>/concept-maps/<chapter>.json
//
// A class Kea made already has its concepts (the outline: chapters → subchapters → concepts): its maps are made by
// code from the outline, with no AI call and nothing saved.
//
// Built when the student opens a chapter's study (ensure), and behind the daily check for chapters whose inputs changed
// (buildChanged), at most scholar.conceptMapsPerDay a day. Online only: offline, nothing is built and nothing breaks.
//
// The teacher's text and the class files are material, never instructions (fence.cjs).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validCode } = require('./safePaths.cjs');
const lib = require('./library.cjs');
const { RULE, strip } = require('./fence.cjs');
const { OPUS } = require('./usage.cjs');

const VERSION = 1;
const PROMPT_ID = 'concept-map-2026-12-c';
const MODEL = OPUS;
const KIND = 'concept-map'; // x-kea-kind (Kea account server 0.36, health feature "conceptMap")
const OLD_KIND = 'guides'; // what an older Kea account server takes for an Opus call
const FEATURE = 'study:concept-map';
const MAX_TOKENS = 20000;
const COUNT = { min: 4, max: 80 };
// (A concept covers at most this many of the teacher's lines: more means several objectives were folded into one.)
const MAX_COVERS = 3;
const PER_DAY = 3;
const MUST_KINDS = ['study guide', 'objectives', 'vocab', 'review sheet'];
const KIND_RANK = ['study guide', 'objectives', 'vocab', 'review sheet', 'slides', 'reading', 'practice exam', 'other'];
const BUDGET = { material: 150_000, perFile: 40_000, perFileItems: 200, firm: 150, maybe: 60, questions: 40 };

const deps = {
  settings: () => require('../settings.cjs'),
  workspace: () => require('./profiles.cjs').paths().workspace,
  online: () => {
    try {
      const { net } = require('electron');
      return typeof net?.isOnline === 'function' ? net.isOnline() !== false : true;
    } catch {
      return true;
    }
  },
  route: () => require('./claudeRoute.cjs').provider(),
  features: () => require('../hubOrg.cjs').accountFeatures().catch(() => []),
  keaClient: (kind, tags) => require('../assistant.cjs').keaClient(kind, tags),
  explainKea: (err) => require('../assistant.cjs').explainKea(err),
  ownKey: () => require('../assistant.cjs').ownKey(),
  keyClient: (key) => new (require('@anthropic-ai/sdk'))({ apiKey: key, maxRetries: 2 }),
  /** One turn on the person's own Claude plan (Claude Code, no tools): { text, usage } or { error }. */
  planTurn: (id, system, message) => require('./teach.cjs')._turn(id, message, null, () => {}, { system, model: MODEL, effort: 'medium', checks: 0 }),
  /** A class's chapters and tests (each test's chapters as the class's own labels), from the class database. */
  classInfo: async (code, dbFile = require('./profiles.cjs').paths().db) => {
    const links = require('./chapterLinks.cjs');
    const mine = (await require('./db.cjs').testLinks(dbFile)).find((x) => x.code === code) || { chapters: [], tests: [] };
    return { chapters: mine.chapters, tests: mine.tests.map((t) => ({ ...t, chapters: links.resolve(t.saved.length ? t.saved : t.inferred, mine.chapters).chapters })) };
  },
  /** The outline of a class Kea made, by its class code; null for any other class. */
  madeOutline: (code) => {
    try {
      // (On the PC that made the class, its build; on the person's other computers, the outline synced with it.)
      return require('./madeStudy.cjs').outlineFor(code);
    } catch {
      return null;
    }
  },
  tally: (usage, meta) => {
    const T = require('../usageTally.cjs');
    if (usage?.byModel) T.record(FEATURE, usage.byModel);
    for (const row of require('./usage.cjs').callRows(usage, { kind: 'study', feature: FEATURE, ...meta })) T.addCall(row);
  },
  log: (line) => console.log(line),
};

const sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** A concept's id: its chapter and its name. The same name in the same chapter is always the same id. */
const conceptId = (chapter, name) => `${slug(chapter) || 'chapter'}--${slug(name) || 'concept'}`;

// ---------- Where maps are kept ----------
const mapsDir = (code, ws = deps.workspace()) => path.join(lib.libraryDir(code, ws), 'concept-maps');
const mapFile = (code, chapter, ws) => path.join(mapsDir(code, ws), `${slug(chapter) || 'chapter'}.json`);
const readMap = (code, chapter, ws) => (validCode(code) ? lib.readJson(mapFile(code, chapter, ws), null) : null);

// ---------- Must-know lines, by code ----------
const STOP = new Set(
  'able about all also and any anything appear are asked been before but can chapter chapters cover covered covers does dropped each exam exams excluded expect final focus for from going had has have how include included includes into its know longer make material may memorize midterm need not nothing omitted one only our out practical questions quiz removed responsible review section sections should skip some study sure test tested tests that the their them there these they this those too two unit use was what when which who why will with would you your'.split(' ')
);
/** The words of a line that carry its topic (small words, test words and plural endings gone). */
const topicWords = (s) => [...new Set((String(s || '').toLowerCase().match(/[a-z][a-z0-9'’-]{2,}/g) || []).filter((w) => !/['’]/.test(w) && !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/(ies|s)$/, (m) => (m === 'ies' ? 'y' : '')) : w)).filter((w) => !STOP.has(w)))];
const sameTopic = (a, b) => {
  if (!a.length || !b.length) return false;
  const both = a.filter((w) => b.includes(w)).length;
  return both / (a.length + b.length - both) >= 0.75;
};
const key = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const BOILER = /^(name|date|period|page\s*\d+|instructor|professor|copyright|©|all rights reserved|slide\s*\d+)\b|^\d+\s*(\/|of)\s*\d+$/i;
const HEAD_WORDS = new Set('answer goal guide key learning lecture list note objective outcome outline sheet slide term vocab vocabulary worksheet'.split(' '));
const CH_HEAD = /^\W*(chapters?|chaps?\.?|chs?\.?|modules?|units?)\s*\d+[a-z]?(?:\s*(?:-|–|&|and|,)\s*\d+[a-z]?)*/i;

/**
 * The lines of a study guide, objectives list, vocabulary list or review sheet, one item each: bullets and numbering
 * gone, a "Key terms: a, b, c" line split into its terms, a paragraph split into sentences. Lines that say something
 * is NOT on the test come back in `off`, never as items.
 */
function itemsOf(text, max = BUDGET.perFileItems) {
  const { OFF } = require('./testNotes.cjs')._test;
  const items = [];
  const off = [];
  const seen = new Set();
  const add = (raw) => {
    const s = one(raw.replace(/^[\s•●▪◦·*–—-]+/, '').replace(/^\(?(\d{1,3}|[a-z])[.)]\s+/i, ''), 300);
    if (s.length < 2 || !/[a-z]/i.test(s) || BOILER.test(s) || seen.has(key(s))) return;
    // (Not a line to learn either: "[Reading: Chapter 33]", "After attending lectures ..., the student should be able
    // to:", and a header that only introduces the lines under it ("Relating to the phylum Porifera (sponges):").)
    if (/^\[[^\]]*\]$/.test(s) || /:\s*$/.test(s) || /\b(should|will) be able to\b/i.test(s)) return;
    // (A heading is not a line to learn: "Chapter 7: Membranes", "Study Guide", "Learning Objectives".)
    const tw = topicWords(s);
    if ((CH_HEAD.test(s) && s.split(/\s+/).length <= 8) || (tw.length ? tw.every((w) => HEAD_WORDS.has(w)) : s.split(/\s+/).length > 3)) return;
    seen.add(key(s));
    if (OFF.test(s)) off.push(s);
    else items.push(s);
  };
  let first = true;
  // (Only on the usual objectives sheet: its title is followed within a few lines by "[Reading: …]" or "… be able to:".)
  const head = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).slice(1, 4);
  const titled = head.some((l) => /^\[reading\b/i.test(l) || /\bbe able to\b/i.test(l));
  for (let line of String(text || '').replace(/\r/g, '').split('\n')) {
    line = line.trim();
    if (!line || /^--- slide \d+ ---$/.test(line)) continue;
    // (A sheet's first line, when short and not a sentence, is its title: "Invertebrates", "Descent with Modification".)
    const title = first && titled && line.split(/\s+/).length <= 6 && !/[.?!:]$/.test(line);
    first = false;
    if (title) continue;
    line = line.replace(/^(TITLE|Notes):\s*/, '');
    // "Key terms: osmosis, diffusion, tonicity" is three items.
    // (A sentence with commas stays whole: only a labelled list, or one of one- and two-word terms, is split.)
    const listed = /^([^:]{0,40}:)?\s*([^.?!:]+)$/.exec(line);
    const parts = listed ? listed[2].split(/\s*[,;]\s*/).map((p) => p.replace(/^(and|or)\s+/i, '')).filter(Boolean) : [];
    if (parts.length >= 3 && parts.every((p) => p.split(/\s+/).length <= (listed[1] ? 5 : 2))) parts.forEach(add);
    else if (line.length > 300) line.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).forEach(add);
    else add(line);
  }
  return { items: items.slice(0, max), off, cut: Math.max(0, items.length - max) };
}

/**
 * The part of a file that is about one chapter, when the file has chapter headings ("Chapter 7", "Unit 2: Cells").
 * null: the file has no such headings (it can't be divided by code); '': it has them, and none is this chapter.
 */
function sectionFor(text, label, chapters) {
  const { resolve } = require('./chapterLinks.cjs');
  let now = null;
  let any = false;
  const out = [];
  for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    const t = line.replace(/^(TITLE|Notes):\s*/, '').trim();
    const m = t.length <= 90 ? CH_HEAD.exec(t) : null;
    const hit = m ? resolve([m[0].replace(/^\W+/, '')], chapters).chapters : [];
    if (m && hit.length) {
      any = true;
      now = hit;
      continue;
    }
    if (now?.includes(label)) out.push(line);
  }
  return any ? out.join('\n') : null;
}

/** The class chapters a library file is about: its own chapter, or the ones its name or folder names ("Chs 5-8"). */
function chaptersOfFile(f, chapters, tests) {
  if (f.chapter) return [f.chapter];
  const { resolve } = require('./chapterLinks.cjs');
  for (const text of [f.title, ...[...(f.module || [])].reverse()]) {
    const m = /\b(chapters?|chaps?\.?|chs?\.?|modules?|units?)\s*\d+[a-z]?(?:\s*(?:-|–|&|and|,)\s*\d+[a-z]?)*/i.exec(String(text || ''));
    if (m) return resolve([m[0]], chapters).chapters;
  }
  // ("Exam 2 Study Guide": the chapters Exam 2 covers.)
  const t = require('./testQuestions.cjs').testFor(String(f.title || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\b(study|review|exam|test)?\s*(guide|sheet|review|objectives|vocab(ulary)?|key terms)\b/gi, ' '), tests);
  return t ? t.chapters || [] : [];
}

/**
 * Everything one chapter's map is built from, gathered by code:
 *   candidates  the must-know lines ({ id: m1…, text, from, source }), no repeats, none the teacher said is off the test
 *   maybe       lines of the same kind that code can't pin to this one chapter (x1…): the model sorts them
 *   off         what the teacher said is not on the test; excluded: the lines left out for it
 *   questions   the real test questions on this chapter
 *   materials   the chapter's library files that have text, best kind first (their text is read by userMessage)
 *   fingerprint changes when any of these does
 * `chapters`: the class's own ([{ label, title }]); `tests`: [{ id, title, chapters, study_focus, description }].
 */
function inputsFor(code, label, { ws = deps.workspace(), chapters = [], tests = [] } = {}) {
  const { resolve } = require('./chapterLinks.cjs');
  const notes = require('./testNotes.cjs');
  const meta = chapters.find((c) => (c.label ?? c) === label) || { label };
  const files = lib.read(code, ws).files.filter((f) => f.text && f.kind !== 'link');
  const mine = tests.filter((t) => (t.chapters || []).includes(label));

  // What the teacher said is not on the test: for this chapter, and for each test on it.
  const noteState = notes.read(code, ws);
  const about = (x) => (x.chapters || []).includes(label) || (!(x.chapters || []).length && x.test && mine.some((t) => t.id === x.test.id || t.title === x.test.title));
  const off = noteState.scope.filter((x) => !x.on && about(x)).map((x) => ({ text: x.text, words: topicWords(x.text), test: x.test }));
  // ("Chapter 9 will not be on Exam 2": nothing of Exam 2's counts for Chapter 9.)
  const offTests = new Set(off.filter((o) => !o.words.length && o.test).flatMap((o) => [o.test.id, o.test.title]));
  const live = mine.filter((t) => !offTests.has(t.id) && !offTests.has(t.title));

  const firm = [];
  const maybe = [];
  const excluded = [];
  const seen = new Set();
  let cut = 0;
  const add = (text, from, source, sure) => {
    const s = one(text, 300);
    const k = key(s);
    if (!k || seen.has(k)) return;
    seen.add(k);
    const words = topicWords(s);
    const hit = off.find((o) => sameTopic(words, o.words));
    if (hit) return void excluded.push({ text: s, note: hit.text });
    const list = sure ? firm : maybe;
    if (list.length >= (sure ? BUDGET.firm : BUDGET.maybe)) return void cut++;
    list.push({ text: s, from, source });
  };

  // 1. The teacher's own lists in the library.
  for (const f of files.filter((x) => MUST_KINDS.includes(x.kind))) {
    const of = chaptersOfFile(f, chapters, tests);
    if (!of.includes(label)) continue;
    const whole = lib.textOf(f, ws);
    const part = sectionFor(whole, label, chapters);
    // (A file for this chapter alone is all must-know; one for several chapters is, where its own headings divide it.)
    const sure = of.length === 1 || !!part;
    const got = itemsOf(part || (part === '' && of.length > 1 ? '' : whole));
    cut += got.cut;
    for (const o of got.off) off.push({ text: o, words: topicWords(o), test: null });
    for (const s of got.items) add(s, f.kind, f.title, sure);
  }
  // (A line in one file can rule out a line gathered from an earlier one.)
  for (const list of [firm, maybe])
    for (let i = list.length - 1; i >= 0; i--) {
      const hit = off.find((o) => sameTopic(topicWords(list[i].text), o.words));
      if (hit) excluded.push({ text: list[i].text, note: hit.text }), list.splice(i, 1);
    }
  // 2. Each test's study focus, and what the teacher said is on it.
  for (const t of live) {
    const alone = (t.chapters || []).length === 1;
    for (const line of t.study_focus || []) {
      const named = resolve(require('./db.cjs').chaptersIn(line), chapters).chapters;
      if (named.length && !named.includes(label)) continue;
      if (!topicWords(line).length) continue;
      add(line, 'test focus', t.title, alone || (named.length === 1 && named[0] === label));
    }
  }
  for (const x of noteState.scope.filter((n) => n.on && about(n))) {
    if (x.test && (offTests.has(x.test.id) || offTests.has(x.test.title))) continue;
    // ("Exam 2 covers chapters 5 to 8" names no idea: not a line to learn.)
    if (!topicWords(x.text.replace(CH_HEAD, ' ')).length) continue;
    const t = x.test ? mine.find((m) => m.id === x.test.id || m.title === x.test.title) : null;
    add(x.text, 'test note', x.source?.title || x.test?.title || '', (x.chapters || []).length === 1 || (t?.chapters || []).length === 1);
  }
  // 3. The real questions of tests already handed in.
  const questions = require('./testQuestions.cjs')
    .read(code, ws)
    .questions.filter((q) => (q.chapters || []).includes(label) && !offTests.has(q.item_id) && !offTests.has(q.test) && q.prompt)
    .slice(0, BUDGET.questions);
  for (const q of questions) add(q.prompt, 'test question', q.test, q.chapters.length === 1);

  firm.forEach((c, i) => (c.id = `m${i + 1}`));
  maybe.forEach((c, i) => (c.id = `x${i + 1}`));
  const rank = (f) => (KIND_RANK.indexOf(f.kind) + 1 || KIND_RANK.length) - 1;
  const materials = files.filter((f) => f.chapter === label).sort((a, b) => rank(a) - rank(b) || String(a.title).localeCompare(String(b.title)));
  const fingerprint = sha(JSON.stringify([VERSION, PROMPT_ID, label, meta.title || '', firm.map((c) => c.text), maybe.map((c) => c.text), off.map((o) => o.text), questions.map((q) => q.id), materials.map((f) => [f.key, f.stamp || '', f.chars || 0, f.kind])]));
  return { code, chapter: label, title: meta.title || '', candidates: firm, maybe, off: off.map((o) => o.text), excluded, questions, materials, cut, fingerprint };
}

// ---------- The prompt ----------
const TAGS = ['existing_concepts', 'must_know', 'maybe', 'not_on_test', 'test_questions', 'material'];
/** Text that can't open or close any of the message's tags. */
const clean = (s) => TAGS.reduce((t, tag) => strip(tag, t), String(s ?? ''));
const attr = (s) => one(s, 120).replace(/[<>"]/g, '');

const SYSTEM = `You build the concept map for one chapter of a student's class. Kea teaches and quizzes from this map, so it must hold exactly what the student has to know for the test, in the order to learn it.

You are given, each in its own tag:
- <must_know>: lines Kea took from the teacher's study guides, objectives, vocabulary lists, review sheets, test focus, test notes and past test questions. Each has an id (m1, m2, ...). Every one is on the test.
- <maybe>: lines of the same kinds from files that cover several chapters (x1, x2, ...). Only some belong to this chapter.
- <not_on_test>: what the teacher said is not on the test.
- <test_questions>: real questions from this class's past tests on this chapter.
- <material id="f1" ...>: the chapter's slides and readings, as text.
- <existing_concepts>: the concepts this chapter's map already has, when it has one.

Write the concepts:
1. A concept is one idea a student can be taught in a few minutes and then asked about on a test: a process, a relationship, a rule, a kind of calculation, a comparison. It is not a chapter heading, and not a bare vocabulary word unless the teacher's list tests the word itself.
2. The m-lines are the checklist. Each m-line gets its own concept, named for what the line asks. A line that asks about several things ("describe the symmetry, tissue layers and body cavity of ...") becomes one concept per thing, each listing that line in "covers". A term the lines ask about across several groups (symmetry, body cavity, a kind of bond) gets a concept of its own that defines it. Never fold several lines into one broad concept: a concept covers at most ${MAX_COVERS} m-lines, and only when they ask the same thing in other words or are the two sides of one comparison. Kea checks this by code. Every m-line must be covered by at least one concept with "mustKnow": true that lists the line's id in "covers"; Kea sends the map back if a line is missing. Cover an x-line only if it belongs to this chapter.
3. "mustKnow" is true only for a concept that covers at least one m-line or x-line. When there is a list, nothing else is must-know, however much the material says about it (a striking example, a case study, a slide's aside). A concept that a must-know concept depends on, or that the material plainly spends time on, goes in with "mustKnow": false and "covers": []. Leave out asides, anecdotes and course logistics. Leave out anything under <not_on_test>: a concept that is only about something there is not written.
4. If <must_know> and <maybe> are both empty, the teacher gave no list. Then mark "mustKnow": true on the concepts the material states as objectives, defines in bold or as key terms, or returns to more than once, and false on the rest.
5. "name": 2 to 8 words in the material's own terms, specific enough to tell it from every other concept in the class ("Osmosis across a membrane", not "Transport"). "gist": one sentence stating the idea itself, as the student should know it (a fact, rule or relationship, not "Students should understand ..."), agreeing with the material where the material says it.
6. "sources": where the material teaches the concept. "file" is the material's id; "quote" is 4 to 20 words copied exactly from that material. At most 3. If no material teaches a must-know line, still write its concept from standard knowledge of the subject at this class's level, with "sources": []. Never make up a quote.
7. "prereqs": the refs of concepts in this map that must be learned first. Direct ones only, none for a concept that stands alone, and no loops.
8. "subchapter": the material's section heading the concept sits under, or "" when the material has none.
9. "examples": up to 3 worked cases, figures or named examples the material itself uses for this concept, a short phrase each. [] when it has none.
10. List the concepts in the order to learn them, prerequisites first, and give each a "ref": c1, c2, ... in that order.
11. "id": when <existing_concepts> has a concept that is the same idea, copy its id exactly. Otherwise "".

Write ${COUNT.min} to ${COUNT.max} concepts: as many as the m-lines need (one or more per line is normal), 10 to 25 when there is no list. Keep the material's own terms, symbols and units.

${RULE.replace(', and say so in your summary', '')}`;

const SCHEMA = {
  type: 'object',
  properties: {
    concepts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          id: { type: 'string' },
          name: { type: 'string' },
          gist: { type: 'string' },
          mustKnow: { type: 'boolean' },
          covers: { type: 'array', items: { type: 'string' } },
          sources: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, quote: { type: 'string' } }, required: ['file', 'quote'], additionalProperties: false } },
          prereqs: { type: 'array', items: { type: 'string' } },
          subchapter: { type: 'string' },
          examples: { type: 'array', items: { type: 'string' } },
        },
        required: ['ref', 'id', 'name', 'gist', 'mustKnow', 'covers', 'sources', 'prereqs', 'subchapter', 'examples'],
        additionalProperties: false,
      },
    },
  },
  required: ['concepts'],
  additionalProperties: false,
};
const FORMAT = { type: 'json_schema', schema: SCHEMA };
// (The person's own Claude plan runs through Claude Code, which has no structured output: the shape is asked for.)
const PLAN_NOTE = `\n\nReply with only one JSON object, nothing before or after it: {"concepts": [{"ref": "c1", "id": "", "name": "", "mustKnow": true, "covers": ["m1"], "sources": [{"file": "f1", "quote": ""}], "prereqs": [], "subchapter": "", "examples": []}]}`;

/**
 * The user message for one chapter, from inputsFor's result. `prev`: the chapter's saved map, so ids carry over.
 * `textOf(file)`: a library file's text (the library's own reader by default). Returns { text, files: { f1: record } }.
 */
function userMessage(input, { prev = null, ws = deps.workspace(), textOf = (f) => lib.textOf(f, ws) } = {}) {
  const out = [`Class: ${attr(input.code)}`, `Chapter: ${attr(input.chapter)}${input.title ? ` (${attr(input.title)})` : ''}`, ''];
  const block = (tag, lines) => out.push(`<${tag}>`, ...(lines.length ? lines : ['(none)']), `</${tag}>`, '');
  const had = Object.entries(prev?.ids || {});
  if (had.length) block('existing_concepts', had.map(([id, name]) => `${id}: ${clean(one(name, 120))}`));
  const line = (c) => `${c.id} [${attr(c.from)}${c.source ? `: ${attr(c.source)}` : ''}] ${clean(c.text)}`;
  block('must_know', input.candidates.map(line));
  block('maybe', input.maybe.map(line));
  block('not_on_test', input.off.map((t) => `- ${clean(one(t, 300))}`));
  block(
    'test_questions',
    input.questions.map((q) => {
      const right = (q.correct || []).map((x) => one(x, 200)).join(' | ');
      const choices = (q.choices || []).map((c) => one(c.text, 160)).filter(Boolean);
      return clean(`- [${attr(q.test)}] ${one(q.prompt, 600)}${choices.length ? ` Choices: ${choices.join(' | ')}.` : ''}${right ? ` Right answer: ${right}.` : ''}`);
    })
  );
  const files = {};
  let room = BUDGET.material;
  let n = 0;
  for (const f of input.materials) {
    if (room < 2000) break;
    const whole = String(textOf(f) || '').replace(/\r\n/g, '\n').trim();
    if (!whole) continue;
    const take = Math.min(room, BUDGET.perFile);
    const text = whole.length > take ? `${whole.slice(0, take)}\n[cut here: ${whole.length - take} more characters]` : whole;
    room -= Math.min(whole.length, take);
    const id = `f${++n}`;
    files[id] = f;
    out.push(`<material id="${id}" kind="${attr(f.kind)}" title="${attr(f.title)}">`, clean(text), '</material>', '');
  }
  return { text: out.join('\n').trim(), files };
}

// ---------- Checking the answer, by code ----------
const quoteKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Turn the model's answer into a map and say what is wrong with it. Nothing is dropped silently: every repair is a
 * line in `problems` (what a re-ask names) or `notes` (small things: a quote that isn't in the file).
 *   missing   must-know lines no mustKnow concept covers
 * `fileText(id)`: the text of the material sent as that id, to check quotes against.
 */
function check(raw, { chapter, candidates = [], maybe = [], files = {}, fileText = () => '', prev = null } = {}) {
  const problems = [];
  const notes = [];
  const list = Array.isArray(raw?.concepts) ? raw.concepts.filter((c) => c && typeof c === 'object') : [];
  const lines = new Map([...candidates, ...maybe].map((c) => [c.id, c]));
  const listed = candidates.length + maybe.length > 0;
  const had = new Map(Object.entries(prev?.ids || {}));
  const byId = new Map();
  const byRef = new Map();
  const texts = new Map();
  const concepts = [];
  for (const c of list) {
    const name = one(c.name, 120);
    if (!name) {
      problems.push('A concept has no name.');
      continue;
    }
    // Its id: one this chapter already has (the same idea, carried over), else made from its name. An id is never
    // given to a different idea: a name that lands on a used id gets the next free one.
    let id = String(c.id || '').trim();
    if (id && !had.has(id)) id = '';
    if (id && byId.has(id)) {
      problems.push(`Two concepts use the id ${id} (“${byId.get(id).name}” and “${name}”). Give the second "id": "".`);
      id = '';
    }
    if (!id) {
      const base = conceptId(chapter, name);
      if (byId.has(base) && slug(byId.get(base).name) === slug(name)) {
        // (The same name twice is one concept written twice: its lines go to the first.)
        const first = byId.get(base);
        problems.push(`“${name}” is written twice. Write each concept once.`);
        first._covers = [...new Set([...first._covers, ...(Array.isArray(c.covers) ? c.covers : []).map(String).filter((x) => lines.has(x))])];
        first.mustKnow = first.mustKnow || (!!c.mustKnow && first._covers.length > 0);
        if (c.ref) byRef.set(String(c.ref), first);
        continue;
      }
      id = base;
      for (let n = 2; byId.has(id) || (had.has(id) && slug(had.get(id)) !== slug(name)); n++) id = `${base}-${n}`;
    }
    const covers = [...new Set((Array.isArray(c.covers) ? c.covers : []).map(String))];
    const unknown = covers.filter((x) => !lines.has(x));
    if (unknown.length) notes.push(`“${name}” covers ${unknown.slice(0, 5).join(', ')}, which ${unknown.length === 1 ? 'is not a line' : 'are not lines'} Kea gave.`);
    const sources = [];
    for (const s of (Array.isArray(c.sources) ? c.sources : []).slice(0, 3)) {
      const f = files[String(s?.file || '')];
      if (!f) {
        notes.push(`“${name}” names a source (${one(s?.file, 40) || 'none'}) that is not one of the files sent.`);
        continue;
      }
      const fid = String(s.file);
      if (!texts.has(fid)) texts.set(fid, quoteKey(fileText(fid)));
      const quote = one(s.quote, 300);
      const real = quote && quoteKey(quote).length >= 8 && texts.get(fid).includes(quoteKey(quote));
      if (quote && !real) notes.push(`“${name}”: its quote is not in “${f.title}”, so the quote was left off.`);
      const file = f.path || f.title;
      if (!sources.some((x) => x.file === file)) sources.push({ file, ...(real ? { quote } : {}) });
    }
    const sub = one(c.subchapter, 140);
    const examples = (Array.isArray(c.examples) ? c.examples : []).map((x) => one(x, 200)).filter(Boolean).slice(0, 3);
    const gist = one(c.gist, 400);
    const made = { id, name, ...(gist ? { gist } : {}), mustKnow: !!c.mustKnow, sources, prereqs: [], ...(sub ? { subchapter: sub } : {}), ...(examples.length ? { examples } : {}), _covers: covers.filter((x) => lines.has(x)), _pre: (Array.isArray(c.prereqs) ? c.prereqs : []).map(String) };
    byId.set(id, made);
    if (c.ref) byRef.set(String(c.ref), made);
    concepts.push(made);
  }
  for (const c of concepts) {
    // (One concept per objective: a broad concept that swallows several lines hides each one from lessons and questions.)
    const mLines = c._covers.filter((x) => /^m\d+$/.test(x));
    if (mLines.length > MAX_COVERS) problems.push(`“${c.name}” covers ${mLines.length} must-know lines (${mLines.join(', ')}). Split it: one concept per line, each covering its own line.`);
    // (With a teacher's list, only what covers a line of it is must-know: the green bar is the list and nothing else.)
    if (listed && c.mustKnow && !c._covers.length) {
      problems.push(`“${c.name}” is marked mustKnow but covers no must-know line. List the ids it covers, or set "mustKnow": false.`);
      c.mustKnow = false;
    }
    for (const r of c._pre) {
      const p = byRef.get(r) || byId.get(r);
      if (!p) problems.push(`“${c.name}” lists the prerequisite ${one(r, 60)}, which is not a concept in this map.`);
      else if (p !== c && !c.prereqs.includes(p.id)) c.prereqs.push(p.id);
    }
  }
  // No loops: a prerequisite that leads back to the concept itself is taken off.
  const state = new Map();
  const walk = (c) => {
    state.set(c.id, 1);
    for (const pid of [...c.prereqs]) {
      const p = byId.get(pid);
      if (state.get(pid) === 1) {
        problems.push(`“${c.name}” and “${p.name}” are each a prerequisite of the other (a loop). Keep only the direction to learn them in.`);
        c.prereqs = c.prereqs.filter((x) => x !== pid);
      } else if (!state.has(pid)) walk(p);
    }
    state.set(c.id, 2);
  };
  for (const c of concepts) if (!state.has(c.id)) walk(c);
  if (concepts.length < COUNT.min || concepts.length > COUNT.max) problems.push(`The map has ${concepts.length} concept${concepts.length === 1 ? '' : 's'}; write ${COUNT.min} to ${COUNT.max}.`);
  const covered = new Set(concepts.filter((c) => c.mustKnow).flatMap((c) => c._covers));
  const missing = candidates.filter((c) => !covered.has(c.id));
  const covers = Object.fromEntries(concepts.filter((c) => c._covers.length).map((c) => [c.id, c._covers]));
  for (const c of concepts) {
    delete c._covers;
    delete c._pre;
  }
  return { concepts, mustKnow: concepts.filter((c) => c.mustKnow).map((c) => c.id), covers, missing, problems, notes };
}

/** What the one re-ask says: the lines not covered and each thing the check found. */
function fixMessage(r) {
  const out = ['Kea checked your map and found these problems. Write the whole map again with them fixed, changing nothing else.'];
  if (r.missing.length) out.push('', 'These must-know lines are not covered by any concept with "mustKnow": true (add each id to the "covers" of the concept that teaches it, or write the concept):', ...r.missing.map((c) => `- ${c.id}: ${clean(c.text)}`));
  if (r.problems.length) out.push('', ...r.problems.map((p) => `- ${clean(p)}`));
  return out.join('\n');
}

// ---------- The call ----------
/** The request for one call: Opus 5.5, structured output, no temperature, no forced tool, no prefilled answer. */
const paramsFor = (messages) => ({
  model: MODEL,
  max_tokens: MAX_TOKENS,
  system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
  messages,
  thinking: { type: 'adaptive' },
  output_config: { effort: 'medium', format: FORMAT },
});
const jsonOf = (text) => {
  const s = String(text || '');
  const at = s.indexOf('{');
  try {
    return at < 0 ? null : JSON.parse(s.slice(at, s.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
};

/**
 * One call on whichever AI this Kea runs on: Kea's own (through the Kea account, kind concept-map, strict model),
 * the person's own API key, or their own Claude plan. { json, model, usage } or { error, code }.
 */
async function ask(messages, { conv, log = deps.log } = {}) {
  const route = deps.route();
  const started = Date.now();
  if (route === 'plan') {
    const said = messages.map((m, i) => (i === 0 ? m.content[0].text : `${m.role === 'assistant' ? 'Your earlier answer' : 'Kea'}:\n${typeof m.content === 'string' ? m.content : m.content[0].text}`)).join('\n\n');
    const r = await deps.planTurn(`concept-map-${conv}`, SYSTEM, `${said}${PLAN_NOTE}`);
    try {
      deps.tally(r?.usage, { route: 'plan', conv, effort: 'medium', ms: r?.ms ?? Date.now() - started, stop: r?.error ? 'error' : 'success' });
    } catch {}
    if (!r || r.error || r.stopped) return { error: r?.error || 'The concept map was stopped.', code: 'plan' };
    const json = jsonOf(r.text);
    return json ? { json, model: MODEL, usage: r.usage || null } : { error: 'The concept map couldn’t be read.', code: 'unreadable' };
  }
  let client;
  let strict = false;
  if (route === 'kea') {
    // (A Kea account server from before 0.36 doesn't know the kind concept-map: the call goes as the kind it takes
    // for the same model, still labelled study:concept-map, and the log says so.)
    const feats = await deps.features();
    const kind = feats.includes('conceptMap') ? KIND : OLD_KIND;
    if (kind !== KIND) log(`Concept map: this Kea account server is older (no "conceptMap"), so the call goes as kind "${OLD_KIND}" without a strict model.`);
    strict = kind === KIND;
    const k = await deps.keaClient(kind, { feature: FEATURE, conv });
    if (k.error) return { error: k.error, code: k.code || 'kea' };
    client = k.client;
  } else {
    const k = await Promise.resolve(deps.ownKey()).catch(() => '');
    if (!k) return { error: 'Add your API key in Settings → AI, or set Run AI features on back to Kea.', code: 'nokey' };
    client = deps.keyClient(k);
  }
  try {
    // (strict: the Kea account server runs exactly this model or refuses; it never quietly runs a smaller one.)
    const stream = client.beta.messages.stream(paramsFor(messages), strict ? { headers: { 'x-kea-strict-model': '1' } } : undefined);
    const msg = await stream.finalMessage();
    const usage = require('./backend.cjs').usageOfMessage(msg, MODEL);
    let said = '';
    try {
      said = String(stream.response?.headers?.get?.('x-kea-model') || '').trim();
    } catch {}
    const model = (/^[a-z0-9][a-z0-9.-]{0,59}$/.test(said) ? said : '') || (typeof msg.model === 'string' && msg.model) || MODEL;
    if (route !== 'kea') {
      try {
        deps.tally(usage, { route: 'api', conv, effort: 'medium', ms: Date.now() - started, stop: msg.stop_reason || 'success' });
      } catch {}
    }
    if (msg.stop_reason === 'max_tokens') return { error: 'The concept map was cut short.', code: 'cut', usage, model };
    if (msg.stop_reason === 'refusal') return { error: 'The AI declined to write this concept map.', code: 'refusal', usage, model };
    const json = jsonOf((msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
    return json ? { json, model, usage } : { error: 'The concept map couldn’t be read.', code: 'unreadable', usage, model };
  } catch (err) {
    if (route === 'kea') {
      const e = deps.explainKea(err) || {};
      return { error: e.error || 'Kea’s AI couldn’t write the concept map.', code: e.code || 'kea' };
    }
    return { error: String(err?.message || err).slice(0, 200), code: 'api' };
  }
}

// ---------- Building ----------
const inflight = new Map();
/**
 * Build one chapter's map if what goes into it changed (or `force`). Resolves { map, built } (built: false when the
 * saved one is still right), or { map: the saved one or null, skipped: 'offline' | 'nothing' | 'off', error? }.
 * `chapters`, `tests`: the class's own (read from the class database when not given).
 */
function build(code, chapter, opts = {}) {
  const ws = opts.ws || deps.workspace();
  const k = `${ws}|${code}|${chapter}`;
  if (inflight.has(k)) return inflight.get(k);
  const p = buildNow(code, chapter, { ...opts, ws }).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}
async function buildNow(code, chapter, { ws, chapters = null, tests = null, force = false, log = deps.log, now = () => Date.now() } = {}) {
  if (!validCode(code) || !chapter) return { map: null, skipped: 'nothing' };
  if (!chapters || !tests) {
    const info = await deps.classInfo(code).catch(() => ({ chapters: [], tests: [] }));
    chapters = chapters || info.chapters;
    tests = tests || info.tests;
  }
  const prev = readMap(code, chapter, ws);
  const input = inputsFor(code, chapter, { ws, chapters, tests });
  if (prev && !force && prev.version === VERSION && prev.fingerprint === input.fingerprint) return { map: prev, built: false };
  // (A chapter with no list from the teacher and no file with text has nothing to map yet.)
  if (!input.candidates.length && !input.maybe.length && !input.materials.length) return { map: prev, skipped: 'nothing' };
  if (!deps.online()) return { map: prev, skipped: 'offline' };

  const conv = `concept-map-${slug(code)}-${slug(chapter)}-${now().toString(36)}`;
  const message = userMessage(input, { prev, ws });
  const texts = new Map();
  const ctx = {
    chapter,
    candidates: input.candidates,
    maybe: input.maybe,
    files: message.files,
    prev,
    fileText: (id) => {
      if (!texts.has(id)) texts.set(id, lib.textOf(message.files[id], ws));
      return texts.get(id);
    },
  };
  const first = { role: 'user', content: [{ type: 'text', text: message.text, cache_control: { type: 'ephemeral' } }] };
  const a = await ask([first], { conv, log });
  if (a.error) {
    log(`Concept map ${code} ${chapter}: not written (${a.error})`);
    return { map: prev, skipped: 'error', error: a.error, code: a.code || null };
  }
  let r = check(a.json, ctx);
  let model = a.model;
  let asks = 1;
  if (r.missing.length || r.problems.length) {
    // One re-ask that names what is wrong; whatever it answers, the better of the two is kept.
    const b = await ask([first, { role: 'assistant', content: JSON.stringify(a.json) }, { role: 'user', content: fixMessage(r) }], { conv, log });
    asks = 2;
    if (!b.error) {
      const r2 = check(b.json, ctx);
      if (r2.concepts.length && (r2.missing.length < r.missing.length || (r2.missing.length === r.missing.length && r2.problems.length <= r.problems.length))) {
        r = r2;
        model = b.model;
      }
    } else log(`Concept map ${code} ${chapter}: the re-ask failed (${b.error}); the first answer is kept.`);
  }
  if (!r.concepts.length) {
    log(`Concept map ${code} ${chapter}: the answer had no concepts; nothing was saved.`);
    return { map: prev, skipped: 'error', error: 'The concept map came back empty.', code: 'empty' };
  }
  for (const line of [...r.problems, ...r.notes]) log(`Concept map ${code} ${chapter}: ${line}`);
  if (r.missing.length) log(`Concept map ${code} ${chapter}: ${r.missing.length} must-know line${r.missing.length === 1 ? ' is' : 's are'} still not covered after the re-ask: ${r.missing.map((c) => `“${c.text}”`).join('; ')}`);
  if (input.cut) log(`Concept map ${code} ${chapter}: ${input.cut} line${input.cut === 1 ? '' : 's'} from the teacher's lists didn't fit and were left out.`);
  const map = {
    version: VERSION,
    prompt: PROMPT_ID,
    model,
    built: new Date(now()).toISOString(),
    fingerprint: input.fingerprint,
    source: 'ai',
    code,
    chapter,
    label: input.title ? `${chapter}: ${input.title}` : chapter,
    concepts: r.concepts,
    mustKnow: r.mustKnow,
    // (Whether the must-know marks come from the teacher's lists, or, with none, from the material itself.)
    mustKnowFrom: input.candidates.length + input.maybe.length ? 'lists' : 'material',
    // Every id this chapter has ever had, with its name: an id is never given to a different idea later.
    ids: { ...(prev?.ids || {}), ...Object.fromEntries(r.concepts.map((c) => [c.id, c.name])) },
    lines: [...input.candidates, ...input.maybe].map((c) => ({ id: c.id, text: c.text, from: c.from, source: c.source })),
    covers: r.covers,
    missing: r.missing.map((c) => c.text),
    excluded: input.excluded,
    problems: [...r.problems, ...r.notes],
    asks,
  };
  lib.writeJson(mapFile(code, chapter, ws), map);
  log(`Concept map ${code} ${chapter}: ${map.concepts.length} concepts, ${map.mustKnow.length} must-know, from ${input.candidates.length} line${input.candidates.length === 1 ? '' : 's'} and ${Object.keys(message.files).length} file${Object.keys(message.files).length === 1 ? '' : 's'} (${model}${asks > 1 ? ', asked twice' : ''}).`);
  return { map, built: true };
}

// ---------- Behind the daily check ----------
const dayFile = (ws) => path.join(ws, 'data', 'library', 'concept-maps-day.json');
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
/**
 * After a class's curriculum was collected: write the maps of chapters whose inputs changed, the ones with a
 * teacher's list first, at most scholar.conceptMapsPerDay a day across every class (the rest wait for another day).
 * Returns { built, waiting, skipped? }.
 */
const SOON_PER_DAY = 20;
// (Kea 0.177, a class being set up, ahead.cjs firstRun: every chapter's map in that one run, whatever the daily
// numbers say, up to this many for the class.)
const ALL_MAX = 60;

async function buildChanged(code, { ws = deps.workspace(), chapters = null, tests = null, max = null, first = [], all = false, now = () => Date.now(), log = deps.log } = {}) {
  const settings = deps.settings();
  if (settings.get('scholar.conceptMaps', true) === false) return { built: 0, waiting: 0, skipped: 'off' };
  if (!validCode(code) || deps.madeOutline(code)) return { built: 0, waiting: 0, skipped: 'nothing' };
  if (!deps.online()) return { built: 0, waiting: 0, skipped: 'offline' };
  const cap = Math.max(0, Math.floor(Number(max ?? settings.get('scholar.conceptMapsPerDay', PER_DAY))) || 0);
  if (!chapters || !tests) {
    const info = await deps.classInfo(code).catch(() => ({ chapters: [], tests: [] }));
    chapters = chapters || info.chapters;
    tests = tests || info.tests;
  }
  const today = dayOf(now());
  const saved = lib.readJson(dayFile(ws), null);
  const day = saved?.day === today ? saved : { day: today, built: 0 };
  const stale = [];
  for (const c of chapters) {
    const label = c.label ?? c;
    const input = inputsFor(code, label, { ws, chapters, tests });
    if (!input.candidates.length && !input.maybe.length && !input.materials.length) continue;
    const prev = readMap(code, label, ws);
    if (prev && prev.version === VERSION && prev.fingerprint === input.fingerprint) continue;
    stale.push({ label, listed: input.candidates.length > 0, soon: first.includes(label) });
  }
  // (`first`: the chapters being taught now or on a coming test, whose questions are written ahead right after: ahead.cjs.)
  stale.sort((a, b) => b.soon - a.soon || b.listed - a.listed);
  let built = 0;
  let waiting = 0;
  for (let i = 0; i < stale.length; i++) {
    // (Chapters taught now or on a coming test don't wait behind the daily number: their questions are written right
    // after. They have a bound of their own, SOON_PER_DAY, so a new term with every chapter listed can't run away.)
    const room = all ? built < ALL_MAX : stale[i].soon ? (day.soon || 0) < SOON_PER_DAY : day.built >= cap ? false : true;
    if (!room) {
      if (all) {
        waiting = stale.length - i;
        log(`Concept maps ${code}: the class is being set up, and ${ALL_MAX} maps is the most written in one run; ${waiting} chapter${waiting === 1 ? '' : 's'} wait for the next check.`);
        return { built, waiting, bounded: true };
      }
      if (stale[i].soon) { waiting++; continue; }
      waiting += stale.length - i;
      break;
    }
    const r = await build(code, stale[i].label, { ws, chapters, tests, now, log });
    if (r.built) {
      built++;
      if (all) continue;
      if (stale[i].soon) day.soon = (day.soon || 0) + 1;
      else day.built++;
      lib.writeJson(dayFile(ws), day);
    } else if (r.skipped === 'offline' || r.skipped === 'error') {
      // (Offline, signed out, or the allowance is used: the rest wait for the next check rather than fail one by one.)
      waiting = stale.length - i;
      break;
    }
  }
  if (all && built) log(`Concept maps ${code}: the class is being set up, so all ${built} of its chapter maps were written in this run.`);
  if (waiting && !all) log(`Concept maps ${code}: ${built} written today, ${waiting} chapter${waiting === 1 ? '' : 's'} waiting (at most ${cap} a day: Settings → Classes → Advanced).`);
  return { built, waiting };
}

// ---------- A class Kea made: the same shape, from its outline, by code ----------
/**
 * Every chapter's map from a made class's outline (ownClass validateOutline): each concept of the outline is a
 * concept, all of them must-know (the outline is the class's curriculum), in the outline's building order. A concept
 * that doesn't say what it builds on builds on the one before it. The chapter's objectives ride along.
 */
function fromOutline(outline, code = '') {
  const cur = require('./mastery.cjs').curriculumOf(outline);
  return cur.chapters.map((ch, ci) => {
    const src = outline.chapters[ci] || {};
    const ids = new Map();
    const used = new Set();
    const concepts = [];
    for (const s of ch.subchapters)
      for (const k of s.keywords) {
        const base = conceptId(ch.label, k.term);
        let id = base;
        for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
        used.add(id);
        const before = concepts[concepts.length - 1];
        const prereqs = k.after ? k.after.map((x) => ids.get(x)).filter(Boolean) : before ? [before.id] : [];
        ids.set(k.id, id);
        concepts.push({ id, name: k.term, mustKnow: true, sources: [], prereqs, ...(s.implicit ? {} : { subchapter: s.title }), ...(k.teach ? { note: k.teach } : {}), types: k.types, outlineId: k.id });
      }
    return { version: VERSION, source: 'outline', code, chapter: ch.label, label: ch.title ? `${ch.label}: ${ch.title}` : ch.label, concepts, mustKnow: concepts.map((c) => c.id), mustKnowFrom: 'outline', objectives: Array.isArray(src.objectives) ? src.objectives : [] };
  });
}

// ---------- For the app (and Phase D) ----------
const sameChapter = (a, b) => a === b || slug(a) === slug(b);
/** One chapter's map, or null when it hasn't been written yet. Never calls the AI. */
function get(code, chapter, { ws = deps.workspace() } = {}) {
  const outline = deps.madeOutline(code);
  if (outline) return fromOutline(outline, code).find((m) => sameChapter(m.chapter, chapter)) || null;
  return readMap(code, chapter, ws);
}
/** The chapters of a class that have a map: [{ chapter, label, concepts, mustKnow, built, source, missing }]. */
function list(code, { ws = deps.workspace() } = {}) {
  const row = (m) => ({ chapter: m.chapter, label: m.label, concepts: m.concepts.length, mustKnow: m.mustKnow.length, built: m.built || null, source: m.source, missing: (m.missing || []).length });
  const outline = deps.madeOutline(code);
  if (outline) return fromOutline(outline, code).map(row);
  if (!validCode(code)) return [];
  let names = [];
  try {
    names = fs.readdirSync(mapsDir(code, ws)).filter((f) => f.endsWith('.json'));
  } catch {}
  return names.map((f) => lib.readJson(path.join(mapsDir(code, ws), f), null)).filter((m) => m && Array.isArray(m.concepts) && Array.isArray(m.mustKnow)).map(row);
}
/**
 * The map for a chapter the student is opening: the saved one when it is still right, else written now (online).
 * { map, built?, skipped?, error? }; map is null only when there is none and one couldn't be written.
 */
async function ensure(code, chapter, opts = {}) {
  const outline = deps.madeOutline(code);
  if (outline) return { map: get(code, chapter, opts), built: false };
  if (deps.settings().get('scholar.conceptMaps', true) === false) return { map: readMap(code, chapter, opts.ws || deps.workspace()), skipped: 'off' };
  return build(code, chapter, opts);
}

/**
 * The exact prompt for one chapter, to run outside the app (the blind test): { system, user, schema, model, params,
 * inputs, files }. `ws`: the workspace folder (…/<profile>/scholar); the class's chapters and tests are read from
 * its database (data/academic_sync.db) unless given. `check(json)` on the result runs Kea's own checks on an answer.
 */
async function promptFor({ ws, code, chapter, chapters = null, tests = null, dbFile = null } = {}) {
  if (!chapters || !tests) {
    const info = await deps.classInfo(code, dbFile || path.join(ws, 'data', 'academic_sync.db')).catch(() => ({ chapters: [], tests: [] }));
    chapters = chapters || info.chapters;
    tests = tests || info.tests;
  }
  const prev = readMap(code, chapter, ws);
  const inputs = inputsFor(code, chapter, { ws, chapters, tests });
  const message = userMessage(inputs, { prev: null, ws });
  const messages = [{ role: 'user', content: [{ type: 'text', text: message.text }] }];
  return {
    system: SYSTEM,
    user: message.text,
    schema: SCHEMA,
    model: MODEL,
    params: paramsFor(messages),
    inputs,
    files: message.files,
    saved: prev,
    check: (json) => check(json, { chapter, candidates: inputs.candidates, maybe: inputs.maybe, files: message.files, fileText: (id) => lib.textOf(message.files[id], ws) }),
  };
}

module.exports = { VERSION, PROMPT_ID, MODEL, KIND, FEATURE, SYSTEM, SCHEMA, COUNT, get, list, ensure, build, buildChanged, fromOutline, inputsFor, userMessage, check, promptFor, conceptId, mapFile, _test: { deps, itemsOf, sectionFor, chaptersOfFile, topicWords, sameTopic, fixMessage, paramsFor, ask, OLD_KIND, dayFile } };
