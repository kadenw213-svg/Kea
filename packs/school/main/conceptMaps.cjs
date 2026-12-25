// Concept maps (Kea 0.171): one map per chapter, the same shape for a class from a class site and a class Kea made.
//
//   { chapter, label, concepts: [{ id, name, mustKnow, sources: [{ file, quote? }], prereqs: [ids], subchapter?,
//     examples?: [] }], mustKnow: [ids] }
//
// A class from a class site:
//   1. Kea gathers the chapter's lines by code (no AI): every line of the teacher's study guides, objectives,
//      vocabulary lists and review sheets in the library (library.cjs), each test's study focus, what the teacher said
//      is on the test (testNotes.cjs) and every real question of tests already handed in (testQuestions.cjs). Lines
//      the teacher said are NOT on the test are left out. Kea 0.179: code no longer decides what is a heading or
//      boilerplate, and nothing is cut by a count: every line goes to the AI, which sorts it.
//   2. One call (Opus 5.5, structured output) turns those lines plus the chapter's slides and readings into ideas
//      (concepts): close lines grouped into one idea, a list a student can work through (up to about 60), and every
//      line linked to its idea or listed as not an idea (a heading, a label). The model may not lose a line.
//   3. Kea checks the answer by code: every line is covered by a must-know concept or listed as not an idea, no id
//      twice, prerequisites name real concepts and never loop, quotes really are in the file. One re-ask names what is
//      wrong; after that the map is accepted and what is still wrong is logged and saved with it.
//   4. The map is saved with a fingerprint of what went in, and written again only when that changes:
//        data/library/<CODE>/concept-maps/<chapter>.json
//   5. Written again is a MERGE (Kea 0.179), never a fresh start: an idea keeps its id when it is the same idea (the
//      model says so, or it covers the same lines), a line keeps its id when its text is the same or it is the old
//      line reworded, and only what is new gets a new id. Progress and written questions hang on those ids.
//   6. Written again only ADDS (the owner, 2026-12-25: "the new curriculum from the study guide added to the existing
//      curriculum and count it as unlearned"). A line of the teacher's lists that the new or replaced list no longer
//      has stays in the map, in its idea, with its question and what was earned on it; an idea whose lines the list
//      no longer has stays too (keepOld). What is new from the list is a new line: no question answered, so Not
//      started, and an idea that gains one is Learning at most until that line is right in a quiz (conceptStates.cjs).
//      Only three things still take an idea off the list, hidden in `dropped` with its progress and questions
//      untouched: the teacher said it is not on the test; its file now belongs to another chapter; or all its lines
//      are still listed and the AI sorted them under other ideas or as not an idea (nothing left the lists).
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
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const lib = require('./library.cjs');
const { RULE, strip } = require('./fence.cjs');
const { OPUS } = require('../../../electron/core/packs/api.cjs').usage;
const AI = require('../../../electron/core/packs/api.cjs').aiCall;
const { localDay } = require('./localDay.cjs');

const VERSION = 1;
const PROMPT_ID = 'concept-map-2026-12-d';
const MODEL = OPUS;
const KIND = 'concept-map'; // x-kea-kind (Kea account server 0.36, health feature "conceptMap")
const OLD_KIND = 'guides'; // what an older Kea account server takes for an Opus call
const FEATURE = 'study:concept-map';
const MAX_TOKENS = 20000;
// (Up to about 60 ideas a chapter, the owner's number: a list a student can work through. A chapter with more lines
// than that has its close lines grouped. No lower bound: a short chapter has few ideas.)
const COUNT = { min: 1, max: 60 };
const PER_DAY = 3;
const MUST_KINDS = ['study guide', 'objectives', 'vocab', 'review sheet'];
const KIND_RANK = ['study guide', 'objectives', 'vocab', 'review sheet', 'slides', 'reading', 'practice exam', 'other'];
// (firm, maybe, questions, perFileItems: not limits on a real class, only a stop for a broken file. Past one, the
// rest are counted in `cut`, saved with the map and logged: never dropped without a trace.)
const BUDGET = { material: 150_000, perFile: 40_000, perFileItems: 1500, firm: 2000, maybe: 600, questions: 1000 };

const deps = {
  settings: () => require('../../../electron/core/packs/api.cjs').settings,
  workspace: () => require('./profiles.cjs').paths().workspace,
  online: () => {
    try {
      // (A model on this PC needs no internet: ownRoute.cjs.)
      if (require('../../../electron/core/packs/api.cjs').ownRoute.local()) return true;
      const { net } = require('electron');
      return typeof net?.isOnline === 'function' ? net.isOnline() !== false : true;
    } catch {
      return true;
    }
  },
  route: () => require('../../../electron/core/packs/api.cjs').claudeRoute.provider(),
  // Another AI of the person's own (Kea 0.186): ownRoute.cjs.
  own: () => require('../../../electron/core/packs/api.cjs').ownRoute,
  features: () => require('../../../electron/core/packs/api.cjs').features.accountFeatures().catch(() => []),
  keaClient: (kind, tags) => require('../../../electron/core/packs/api.cjs').claudeRoute.keaClient(kind, tags),
  explainKea: (err) => require('../../../electron/core/packs/api.cjs').claudeRoute.explainKea(err),
  ownKey: () => require('../../../electron/core/packs/api.cjs').claudeRoute.claudeKey(),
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
  /**
   * Whether another of the student's computers is the one that checks the class site (devices.cjs). That computer
   * writes the maps; this one reads the copies it shares (Kea 0.179) and never writes one of its own.
   */
  follower: () => {
    try {
      return require('./devices.cjs').follower();
    } catch {
      return false;
    }
  },
  tally: (usage, meta) => {
    const T = require('../../../electron/core/packs/api.cjs').usageTally;
    if (usage?.byModel) T.record(FEATURE, usage.byModel);
    for (const row of require('../../../electron/core/packs/api.cjs').usage.callRows(usage, { kind: 'study', feature: FEATURE, ...meta })) T.addCall(row);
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
const CH_HEAD = /^\W*(chapters?|chaps?\.?|chs?\.?|modules?|units?)\s*\d+[a-z]?(?:\s*(?:-|–|&|and|,)\s*\d+[a-z]?)*/i;

/**
 * The lines of a study guide, objectives list, vocabulary list or review sheet, one item each: bullets and numbering
 * gone, a "Key terms: a, b, c" line split into its terms, a paragraph split into sentences. Lines that say something
 * is NOT on the test come back in `off`, never as items.
 *
 * Kea 0.179 (the owner, 2026-12-15): code no longer decides that a line is a heading, a title or boilerplate. It used
 * to, and real objectives went with them ("Name the three domains of life…", "Students should be able to explain…",
 * "Period 3 elements show a trend…"). Every line with a word in it is an item now, and the AI that builds the idea
 * list sorts it: into an idea, or into "not an idea" where anyone can see it (the map's `notIdeas`).
 */
function itemsOf(text, max = BUDGET.perFileItems) {
  const { OFF } = require('./testNotes.cjs')._test;
  const items = [];
  const off = [];
  const seen = new Set();
  const add = (raw) => {
    const s = one(raw.replace(/^[\s•●▪◦·*–—-]+/, '').replace(/^\(?(\d{1,3}|[a-z])[.)]\s+/i, ''), 300);
    // (Only what has no word at all is not a line: a page number, a rule of dashes. And a line said twice is one line.)
    if (s.length < 2 || !/[a-z]/i.test(s) || seen.has(key(s))) return;
    seen.add(key(s));
    if (OFF.test(s)) off.push(s);
    else items.push(s);
  };
  for (let line of String(text || '').replace(/\r/g, '').split('\n')) {
    line = line.trim();
    if (!line || /^--- slide \d+ ---$/.test(line)) continue;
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
      // (Kea 0.179: the heading divides the file, and when it says more than the chapter's number it is also kept
      // as a line of that chapter: "Chapter 7: explain osmosis" may be an objective. The AI sorts it.)
      if (hit.includes(label) && topicWords(t.slice(m[0].length)).length) out.push(line);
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
  // (The lists that are another chapter's and not this one's: a line that left with its file is not kept here, keepOld.)
  const here = new Set();
  const elsewhere = new Set();
  for (const f of files.filter((x) => MUST_KINDS.includes(x.kind))) {
    const of = chaptersOfFile(f, chapters, tests);
    (of.includes(label) ? here : elsewhere).add(f.title);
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
  // 3. The real questions of tests already handed in: every one (a missed one can only show red on the bar when it
  //    is a line of the map, conceptStates.cjs).
  const allQuestions = require('./testQuestions.cjs')
    .read(code, ws)
    .questions.filter((q) => (q.chapters || []).includes(label) && !offTests.has(q.item_id) && !offTests.has(q.test) && q.prompt);
  const questions = allQuestions.slice(0, BUDGET.questions);
  cut += allQuestions.length - questions.length;
  for (const q of questions) add(q.prompt, 'test question', q.test, q.chapters.length === 1);

  // (m1…, x1…: how this call names the lines to the model. A line's lasting id is given when the map is saved: mergeIds.)
  firm.forEach((c, i) => (c.id = `m${i + 1}`));
  maybe.forEach((c, i) => (c.id = `x${i + 1}`));
  const rank = (f) => (KIND_RANK.indexOf(f.kind) + 1 || KIND_RANK.length) - 1;
  const materials = files.filter((f) => f.chapter === label).sort((a, b) => rank(a) - rank(b) || String(a.title).localeCompare(String(b.title)));
  const fingerprint = sha(JSON.stringify([VERSION, PROMPT_ID, label, meta.title || '', firm.map((c) => c.text), maybe.map((c) => c.text), off.map((o) => o.text), questions.map((q) => q.id), materials.map((f) => [f.key, f.stamp || '', f.chars || 0, f.kind])]));
  return { code, chapter: label, title: meta.title || '', candidates: firm, maybe, off: off.map((o) => o.text), excluded, questions, materials, cut, fingerprint, listsElsewhere: [...elsewhere].filter((t) => !here.has(t)) };
}

// ---------- The prompt ----------
const TAGS = ['existing_concepts', 'must_know', 'maybe', 'not_on_test', 'test_questions', 'material'];
/** Text that can't open or close any of the message's tags. */
const clean = (s) => TAGS.reduce((t, tag) => strip(tag, t), String(s ?? ''));
const attr = (s) => one(s, 120).replace(/[<>"]/g, '');

const SYSTEM = `You build the concept map for one chapter of a student's class. Kea teaches and quizzes from this map, so it must hold exactly what the student has to know for the test, in the order to learn it.

You are given, each in its own tag:
- <must_know>: every line Kea took from the teacher's study guides, objectives, vocabulary lists, review sheets, test focus, test notes and past test questions, exactly as written. Each has an id (m1, m2, ...). Kea did not sort them: among the things to learn are the sheets' own headings, titles, labels and instructions ("Chapter 7: Membranes", "Learning Objectives", "Name: ____", "After this lecture you should be able to:"). You sort them.
- <maybe>: lines of the same kinds from files that cover several chapters (x1, x2, ...). Only some belong to this chapter.
- <not_on_test>: what the teacher said is not on the test.
- <test_questions>: real questions from this class's past tests on this chapter, each with the id of its line in <must_know> or <maybe>, its choices and its right answer.
- <material id="f1" ...>: the chapter's slides and readings, as text.
- <existing_concepts>: the ideas this chapter's map already has, when it has one, each with its id and the lines it covered then.

Write the concepts (the chapter's ideas):
1. A concept is one idea a student can be taught in a few minutes and then asked about on a test: a process, a relationship, a rule, a kind of calculation, a comparison. It is not a chapter heading, and not a bare vocabulary word unless the teacher's list tests the word itself.
2. Every m-line goes to exactly one place. Either it is something to learn, and then a concept with "mustKnow": true lists its id in "covers"; or it is not an idea at all (a heading, a title, a label, a blank to fill in such as a name or date line, an instruction to the student, a page footer), and then its id goes in "notIdeas". Kea checks by code that no m-line is left out and sends the map back if one is. Be careful with "notIdeas": a line that states or asks something a test could ask is never one, however it starts ("Name the three domains of life", "Students should be able to explain osmosis", "Period 3 elements show a trend in atomic radius" are things to learn). A lead-in such as "Students will be able to" with the objective on the same line is the objective. When unsure, it is something to learn.
3. Group close lines into one idea: lines that ask the same thing in other words, the two sides of one comparison, a past test question and the objective it tests, the steps or parts of one process a student learns in one sitting. One concept then lists all of those lines in "covers". A line that asks about several separate things ("describe the symmetry, tissue layers and body cavity of ...") may be listed by one concept per thing. Do not fold unrelated lines into one broad concept: each line of a concept must be answerable from that one idea. Aim for a list a student can work through: at most ${COUNT.max} concepts for the chapter. With more lines than that, group closer, never leave lines out.
4. Every test question's line is covered by the concept it tests (rule 2 applies to it like any line), so a question the student missed can be traced to its idea.
5. Cover an x-line only if it belongs to this chapter. One that belongs to another chapter, or is not an idea, goes in "notIdeas".
6. "mustKnow" is true only for a concept that covers at least one m-line or x-line. When there is a list, nothing else is must-know, however much the material says about it (a striking example, a case study, a slide's aside). A concept that a must-know concept depends on, or that the material plainly spends time on, goes in with "mustKnow": false and "covers": []. Leave out asides, anecdotes and course logistics. Leave out anything under <not_on_test>: a concept that is only about something there is not written.
7. If <must_know> and <maybe> are both empty, the teacher gave no list. Then mark "mustKnow": true on the concepts the material states as objectives, defines in bold or as key terms, or returns to more than once, and false on the rest.
8. "name": 2 to 8 words in the material's own terms, specific enough to tell it from every other concept in the class ("Osmosis across a membrane", not "Transport"). "gist": one sentence stating the idea itself, as the student should know it (a fact, rule or relationship, not "Students should understand ..."), agreeing with the material where the material says it.
9. "sources": where the material teaches the concept. "file" is the material's id; "quote" is 4 to 20 words copied exactly from that material. At most 3. If no material teaches a must-know line, still write its concept from standard knowledge of the subject at this class's level, with "sources": []. Never make up a quote.
10. "prereqs": the refs of concepts in this map that must be learned first. Direct ones only, none for a concept that stands alone, and no loops.
11. "subchapter": the material's section heading the concept sits under, or "" when the material has none.
12. "examples": up to 3 worked cases, figures or named examples the material itself uses for this concept, a short phrase each. [] when it has none.
13. List the concepts in the order to learn them, prerequisites first, and give each a "ref": c1, c2, ... in that order.
14. "id": when <existing_concepts> has a concept that is the same idea, copy its id exactly, even if you would word its name differently now. Otherwise "". The student's progress is kept by this id, so keep the existing ideas and the lines they cover as they are wherever the lines and the material still support them: regroup only what the new lines change. An existing idea whose lines are all gone is simply not written.

Write as many concepts as the lines need and no more than ${COUNT.max}; 10 to 25 when there is no list. Keep the material's own terms, symbols and units.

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
    // (The lines that are not an idea: headings, titles, labels, instructions; x-lines of another chapter.)
    notIdeas: { type: 'array', items: { type: 'string' } },
  },
  required: ['concepts', 'notIdeas'],
  additionalProperties: false,
};
const FORMAT = { type: 'json_schema', schema: SCHEMA };
// (The person's own Claude plan runs through Claude Code, which has no structured output: the shape is asked for.)
const PLAN_NOTE = `\n\nReply with only one JSON object, nothing before or after it: {"concepts": [{"ref": "c1", "id": "", "name": "", "mustKnow": true, "covers": ["m1"], "sources": [{"file": "f1", "quote": ""}], "prereqs": [], "subchapter": "", "examples": []}], "notIdeas": ["m2"]}`;

/**
 * The user message for one chapter, from inputsFor's result. `prev`: the chapter's saved map, so ids carry over.
 * `textOf(file)`: a library file's text (the library's own reader by default). Returns { text, files: { f1: record } }.
 */
function userMessage(input, { prev = null, ws = deps.workspace(), textOf = (f) => lib.textOf(f, ws) } = {}) {
  const out = [`Class: ${attr(input.code)}`, `Chapter: ${attr(input.chapter)}${input.title ? ` (${attr(input.title)})` : ''}`, ''];
  const block = (tag, lines) => out.push(`<${tag}>`, ...(lines.length ? lines : ['(none)']), `</${tag}>`, '');
  // The ideas the chapter has now, each with the lines it covered (by this call's ids where the line is still here,
  // so the model can keep the grouping), then the ids of ideas it had before and no longer shows.
  const refOf = new Map([...input.candidates, ...input.maybe].map((c) => [key(c.text), c.id]));
  const oldText = new Map((prev?.lines || []).map((l) => [l.id, l.text]));
  const live = new Set((prev?.concepts || []).map((c) => c.id));
  const existing = (prev?.concepts || []).map((c) => {
    const lines = (prev.covers?.[c.id] || []).map((id) => oldText.get(id)).filter(Boolean);
    const still = lines.map((t) => refOf.get(key(t))).filter(Boolean);
    const gone = lines.filter((t) => !refOf.has(key(t)));
    return `${c.id}: ${clean(one(c.name, 120))}${still.length ? ` (covered ${still.join(', ')})` : ''}${gone.length ? ` (covered lines no longer listed: ${gone.slice(0, 4).map((t) => `“${clean(one(t, 90))}”`).join('; ')})` : ''}`;
  });
  const before = Object.entries(prev?.ids || {}).filter(([id]) => !live.has(id)).map(([id, name]) => `${id}: ${clean(one(name, 120))} (hidden now; use this id if the idea is back)`);
  if (existing.length || before.length) block('existing_concepts', [...existing, ...before]);
  const line = (c) => `${c.id} [${attr(c.from)}${c.source ? `: ${attr(c.source)}` : ''}] ${clean(c.text)}`;
  block('must_know', input.candidates.map(line));
  block('maybe', input.maybe.map(line));
  block('not_on_test', input.off.map((t) => `- ${clean(one(t, 300))}`));
  block(
    'test_questions',
    input.questions.map((q) => {
      const right = (q.correct || []).map((x) => one(x, 200)).join(' | ');
      const choices = (q.choices || []).map((c) => one(c.text, 160)).filter(Boolean);
      const ref = refOf.get(key(one(q.prompt, 300)));
      return clean(`- ${ref ? `${ref} ` : ''}[${attr(q.test)}] ${one(q.prompt, 600)}${choices.length ? ` Choices: ${choices.join(' | ')}.` : ''}${right ? ` Right answer: ${right}.` : ''}`);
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
 *   missing   must-know lines that are in neither place: no mustKnow concept covers them, and "notIdeas" doesn't
 *             list them
 *   notIdeas  the lines the model sorted out as not an idea (never one a concept covers: covered wins)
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
  if (concepts.length > COUNT.max) problems.push(`The map has ${concepts.length} concepts; a chapter has at most ${COUNT.max}. Group close lines into one concept (each still lists every line it covers); leave no line out.`);
  const covered = new Set(concepts.filter((c) => c.mustKnow).flatMap((c) => c._covers));
  // Not an idea: only lines Kea gave, and never one a concept covers. An x-line nobody placed is one of another
  // chapter (the model covers only the x-lines of this one).
  const anyCover = new Set(concepts.flatMap((c) => c._covers));
  const said = [...new Set((Array.isArray(raw?.notIdeas) ? raw.notIdeas : []).map(String))];
  const strange = said.filter((x) => !lines.has(x));
  if (strange.length) notes.push(`"notIdeas" lists ${strange.slice(0, 5).join(', ')}, which ${strange.length === 1 ? 'is not a line' : 'are not lines'} Kea gave.`);
  const notIdeas = said.filter((x) => lines.has(x) && !anyCover.has(x));
  const out = new Set(notIdeas);
  const missing = candidates.filter((c) => !covered.has(c.id) && !out.has(c.id));
  for (const x of maybe) if (!anyCover.has(x.id) && !out.has(x.id)) notIdeas.push(x.id);
  const covers = Object.fromEntries(concepts.filter((c) => c._covers.length).map((c) => [c.id, c._covers]));
  for (const c of concepts) {
    delete c._covers;
    delete c._pre;
  }
  return { concepts, mustKnow: concepts.filter((c) => c.mustKnow).map((c) => c.id), covers, notIdeas, missing, problems, notes };
}

/** What the one re-ask says: the lines not covered and each thing the check found. */
function fixMessage(r) {
  const out = ['Kea checked your map and found these problems. Write the whole map again with them fixed, changing nothing else.'];
  if (r.missing.length) out.push('', 'These lines are in neither place. Add each id to the "covers" of the concept (with "mustKnow": true) that teaches it, or write that concept; only a line that is a heading, a label or an instruction, with nothing a test could ask, goes in "notIdeas":', ...r.missing.map((c) => `- ${c.id}: ${clean(c.text)}`));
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
async function ask(messages, { conv, log = deps.log, reason = null } = {}) {
  const route = deps.route();
  const started = Date.now();
  // Another AI of the person's own: the same instructions and material, the map's JSON asked for in words, read
  // leniently and asked for once more when it can't be read. Kea's own checks of the map run on it as on Claude's.
  if (route === 'own') {
    const O = deps.own();
    const r = await O.ask({ system: SYSTEM, messages, maxTokens: MAX_TOKENS, effort: 'medium', json: true, schema: SCHEMA, note: PLAN_NOTE });
    O.tally(FEATURE, FEATURE, r.usage, { conv, effort: 'medium', ms: Date.now() - started, stop: r.stopped ? 'stopped' : r.error ? `error:${r.code || 'own'}` : r.stop || 'success' });
    if (r.error) return { error: r.code === 'unreadable' ? 'The concept map couldn’t be read.' : r.code === 'cut' ? 'The concept map was cut short.' : r.error, code: r.code || 'own', usage: r.usage || null };
    return { json: r.json, model: r.model, usage: r.usage };
  }
  if (route === 'plan') {
    const said = messages.map((m, i) => (i === 0 ? m.content[0].text : `${m.role === 'assistant' ? 'Your earlier answer' : 'Kea'}:\n${typeof m.content === 'string' ? m.content : m.content[0].text}`)).join('\n\n');
    const r = await deps.planTurn(conv, SYSTEM, `${said}${PLAN_NOTE}`);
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
    const k = await deps.keaClient(kind, { feature: FEATURE, conv, ...(reason ? { reason } : {}) });
    if (k.error) return { error: k.error, code: k.code || 'kea' };
    client = k.client;
  } else {
    const k = await Promise.resolve(deps.ownKey()).catch(() => '');
    if (!k) return { error: 'Add your API key in Settings → AI, or set Run AI features on back to Kea.', code: 'nokey' };
    client = deps.keyClient(k);
  }
  try {
    // (strict: the Kea account server runs exactly this model or refuses; it never quietly runs a smaller one. Kea
    // 0.179, aiCall.cjs: refused for the model, the call is asked again only on a model that passed a blind test for
    // concept maps; and an answer from any other model is not taken.)
    const { stream, msg } = await AI.strictCall('concept-map', MODEL, async (model, headers) => {
      const s = client.beta.messages.stream({ ...paramsFor(messages), model }, strict ? { headers } : undefined);
      return { stream: s, msg: await s.finalMessage() };
    });
    const usage = require('../../../electron/core/packs/api.cjs').backend.usageOfMessage(msg, MODEL);
    let said = '';
    try {
      said = String(stream.response?.headers?.get?.('x-kea-model') || '').trim();
    } catch {}
    const model = AI.ranOn('concept-map', said, typeof msg.model === 'string' ? msg.model : '');
    if (!model) {
      log(`Concept map: the answer came from a model Kea has not tested for concept maps (${said || msg.model}); it is not used.`);
      return { error: AI.UNAVAILABLE, code: 'model_unavailable', usage };
    }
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
    if (err?.unavailable) return { error: AI.UNAVAILABLE, code: 'model_unavailable' };
    if (route === 'kea') {
      const e = deps.explainKea(err) || {};
      return { error: e.error || 'Kea’s included AI couldn’t write the concept map.', code: e.code || 'kea' };
    }
    return { error: String(err?.message || err).slice(0, 200), code: 'api' };
  }
}

// ---------- Written again: a merge, never a fresh start (Kea 0.179) ----------
const lineHash = (text) => `l${sha(key(text)).slice(0, 10)}`;
const overlap = (a, b) => {
  if (!a.length || !b.length) return 0;
  const both = a.filter((w) => b.includes(w)).length;
  return both / (a.length + b.length - both);
};
/** The words that say what to do with a topic, not what the topic is: a line that only changes these is the same line. */
const TASK = new Set('define describe explain compare contrast name list identify state discuss understand recognize recall summarize outline illustrate distinguish differentiate give tell show label'.split(' '));
/**
 * How surely one line is another reworded: 0 when it is not. A rewording names the same things: no topic word of
 * either line is swapped for another ("Define mitosis…" and "Define meiosis…" are two topics, however alike the rest
 * is). One line may say a little more or less than the other, and the task word may change ("Explain" for "Describe").
 */
const REWORD = 0.6;
function reword(a, b) {
  const wa = topicWords(a).filter((w) => !TASK.has(w));
  const wb = topicWords(b).filter((w) => !TASK.has(w));
  if (!wa.length || !wb.length) return 0;
  const onlyA = wa.some((w) => !wb.includes(w));
  const onlyB = wb.some((w) => !wa.includes(w));
  if (onlyA && onlyB) return 0;
  const s = overlap(wa, wb);
  return s >= REWORD ? s : 0;
}
/**
 * Give this build's ideas and lines their lasting ids, matched to the chapter's previous map by meaning and never by
 * position (H5: ids used to be the lines' places, m1…mN, so one new line ahead of the others renamed all of them and
 * the progress kept under the old names was lost).
 *   `lines`: this build's lines ({ id: the call's own ref, text, from, source }); `r`: check()'s result (covers and
 *   notIdeas by ref); `prev`: the saved map or null.
 * A line: the id it had when its text is the same; the id of the old line it rewords (same idea, the old line gone,
 * the same topic words: reword()); else a new id made from its text. An idea: the id the model carried over (check());
 * else, when it covers most of the lines one old idea covered, no line of another old idea, and that id is free, that
 * idea's id.
 *
 * Progress follows the line. A question, and every answer given on it, is kept under its idea's id and
 * its line's id (questions.cjs idFor), so a line that was under an idea stays under that idea whatever the model does
 * with it: an idea that takes another idea's line does not get it, and a new idea made by grouping or splitting old
 * ones holds only the lines that are new (with none, it is not written). keepOld() puts each such line back under the
 * idea it was under. The model still names and orders what is new; it can't move what the student already earned.
 * Returns { lines, covers, notIdeas, concepts, mustKnow, renamed: { new id → old id }, refs: { the call's ref → lasting
 * id }, changes: { kept, reworded, added, dropped } }.
 */
function mergeIds(lines, r, prev) {
  const old = Array.isArray(prev?.lines) ? prev.lines : [];
  const byText = new Map(old.map((l) => [key(l.text), l.id]));
  const idOf = new Map(); // ref → lasting id
  const used = new Set();
  for (const l of lines) {
    const had = byText.get(key(l.text));
    if (had && !used.has(had)) idOf.set(l.id, had), used.add(had);
  }
  // Ideas first: a new idea that covers what an old one covered is that idea.
  const oldCovers = prev?.covers || {};
  const liveBefore = new Set((prev?.concepts || []).map((c) => c.id));
  const oldLine = new Map(old.map((l) => [l.id, l]));
  // (Where each old line was: the ideas that covered it. It stays there.)
  const home = new Map();
  for (const id of liveBefore) for (const l of new Set(oldCovers[id] || [])) if (oldLine.has(l)) home.set(l, [...(home.get(l) || []), id]);
  const taken = new Set(r.concepts.map((c) => c.id));
  const renamed = {};
  for (const c of r.concepts) {
    if (liveBefore.has(c.id) || prev?.ids?.[c.id]) continue;
    const mine = new Set((r.covers[c.id] || []).map((ref) => idOf.get(ref)).filter(Boolean));
    if (!mine.size) continue;
    let best = null;
    for (const [oid, ls] of Object.entries(oldCovers)) {
      if (taken.has(oid) || !ls.length) continue;
      const same = ls.filter((x) => mine.has(x)).length;
      if (same * 2 > ls.length && same * 2 >= mine.size && (!best || same > best.same)) best = { oid, same };
    }
    // (With a line of another old idea among its lines it is a regrouping, not that idea: it gets none of them.)
    if (best && [...mine].every((l) => !home.has(l) || home.get(l).includes(best.oid))) {
      renamed[c.id] = best.oid;
      taken.add(best.oid);
    }
  }
  // A line that was under an idea stays under it: no other idea of this build gets it.
  const cov = {};
  const emptied = new Map(); // an idea left with no line → the old idea its first line went back to
  for (const c of r.concepts) {
    const refs = r.covers[c.id] || [];
    const me = renamed[c.id] || c.id;
    const mine = refs.filter((ref) => !home.has(idOf.get(ref)) || home.get(idOf.get(ref)).includes(me));
    if (mine.length) cov[c.id] = mine;
    else if (refs.length && !liveBefore.has(me)) emptied.set(c.id, home.get(idOf.get(refs[0]))[0]);
  }
  // An idea whose lines were all reworded shares no line with its old self: it is matched by how close its new lines
  // are to the old idea's lines that are gone.
  const present = new Set(lines.map((l) => key(l.text)));
  const textOfRef = new Map(lines.map((l) => [l.id, l.text]));
  for (const c of r.concepts) {
    if (liveBefore.has(c.id) || prev?.ids?.[c.id] || renamed[c.id]) continue;
    const fresh = (cov[c.id] || []).filter((ref) => !idOf.has(ref)).map((ref) => textOfRef.get(ref) || '');
    if (!fresh.length) continue;
    let best = null;
    for (const [oid, ls] of Object.entries(oldCovers)) {
      if (taken.has(oid)) continue;
      for (const id of ls) {
        const o = oldLine.get(id);
        if (!o || used.has(id) || present.has(key(o.text))) continue;
        const s = Math.max(...fresh.map((t) => reword(t, o.text)));
        if (s && (!best || s > best.s)) best = { oid, s };
      }
    }
    if (best) {
      renamed[c.id] = best.oid;
      taken.add(best.oid);
    }
  }
  const cid = (id) => renamed[id] || id;
  // Lines: a reworded line keeps the id of the line it replaces, inside the same idea.
  let reworded = 0;
  for (const c of r.concepts) {
    const gone = (oldCovers[cid(c.id)] || []).filter((id) => !used.has(id) && oldLine.has(id) && !present.has(key(oldLine.get(id).text)));
    if (!gone.length) continue;
    for (const ref of cov[c.id] || []) {
      if (idOf.has(ref)) continue;
      const text = textOfRef.get(ref) || '';
      let best = null;
      for (const id of gone) {
        if (used.has(id)) continue;
        const s = reword(text, oldLine.get(id).text);
        if (s && (!best || s > best.s)) best = { id, s };
      }
      if (best) idOf.set(ref, best.id), used.add(best.id), reworded++;
    }
  }
  let added = 0;
  for (const l of lines) {
    if (idOf.has(l.id)) continue;
    let id = lineHash(l.text);
    for (let n = 2; used.has(id); n++) id = `${lineHash(l.text)}-${n}`;
    idOf.set(l.id, id);
    used.add(id);
    added++;
  }
  // (An idea that needed one left with no line: it needs the old idea that line is under.)
  const pre = (c) => [...new Set((c.prereqs || []).map((p) => cid(emptied.get(p) || p)))].filter((p) => p !== cid(c.id));
  const concepts = r.concepts.filter((c) => !emptied.has(c.id)).map((c) => ({ ...c, id: cid(c.id), prereqs: pre(c) }));
  const covers = Object.fromEntries(Object.entries(cov).map(([id, refs]) => [cid(id), refs.map((ref) => idOf.get(ref))]));
  const now = new Set(concepts.map((c) => c.id));
  return {
    lines: lines.map((l) => ({ id: idOf.get(l.id), text: l.text, from: l.from, source: l.source })),
    covers,
    notIdeas: (r.notIdeas || []).map((ref) => idOf.get(ref)).filter(Boolean),
    concepts,
    mustKnow: r.mustKnow.filter((id) => !emptied.has(id)).map(cid),
    renamed,
    refs: Object.fromEntries(idOf),
    changes: { kept: lines.length - added - reworded, reworded, added, dropped: [...liveBefore].filter((id) => !now.has(id)).length },
  };
}

/**
 * Written again only adds (the owner, 2026-12-25): what the chapter had stays, each line under the idea it was under.
 * `m`: mergeIds()'s result; `prev`: the saved map; `off`: what the teacher said is not on the test; `elsewhere`: the
 * titles of the teacher's lists that are another chapter's now; `inFile(title, text)`: whether that list has this
 * line now (a teacher who puts the next chapter's guide under the old one's name has not moved the old lines: they
 * are in no file any more, and stay); `at`: the time, as text.
 *   - A line this build gathered that was under an old idea is under that idea again (mergeIds took it out of any
 *     other): its question and the answers given on it are kept under the two ids.
 *   - A line this build did not gather is kept when it came from one of the teacher's lists (a study guide,
 *     objectives, vocabulary, a review sheet), an idea covered it, no line of this build took its id as its rewording,
 *     the teacher has not said it is off the test, and it did not move to another chapter with its file. It keeps its
 *     id, and is marked `kept` with the time.
 *   - Their idea, when it is in this build: the lines are listed under it.
 *   - Their idea, when it is not in this build: the idea is put back as it was, with those lines, in its old place
 *     after the idea it used to follow, and must-know if it was.
 * Lines from a test (its study focus, the teacher's note about it, its real questions) are not kept once the test no
 * longer has them: they follow the test. Returns `m` with lines, covers, concepts and mustKnow added to; carried:
 * { ideas: [ids put back with a kept line], lines: [kept ids] }; held: [ids put back for lines still listed].
 */
function keepOld(m, prev, { off = [], elsewhere = [], inFile = () => true, at = '' } = {}) {
  const carried = { ideas: [], lines: [] };
  const held = [];
  if (!prev || !Array.isArray(prev.lines) || !Array.isArray(prev.concepts)) return { ...m, carried, held };
  const listed = new Set(m.lines.map((l) => l.id));
  const offWords = off.map((t) => topicWords(t)).filter((w) => w.length);
  const moved = new Set(elsewhere);
  const stays = (l) => !!l && !listed.has(l.id) && MUST_KINDS.includes(l.from) && !(moved.has(l.source) && inFile(l.source, l.text)) && !offWords.some((o) => sameTopic(topicWords(l.text), o));
  const oldLine = new Map(prev.lines.map((l) => [l.id, l]));
  const live = new Set(m.concepts.map((c) => c.id));
  const lines = [...m.lines];
  const covers = { ...m.covers };
  const concepts = [...m.concepts];
  const mustKnow = [...m.mustKnow];
  const added = new Set();
  const again = new Set(); // ideas of this build that must be must-know as they were: a line of theirs is back
  let changed = false;
  prev.concepts.forEach((c, i) => {
    const ids = [...new Set(prev.covers?.[c.id] || [])].filter((id) => oldLine.has(id));
    const mine = ids.map((id) => oldLine.get(id)).filter(stays);
    const here = ids.filter((id) => listed.has(id) || mine.some((l) => l.id === id));
    if (!here.length) return;
    for (const l of mine) {
      if (added.has(l.id)) continue;
      added.add(l.id);
      lines.push({ id: l.id, text: l.text, from: l.from, source: l.source, kept: l.kept || at });
    }
    if (live.has(c.id)) {
      const back = here.filter((id) => !(covers[c.id] || []).includes(id));
      if (!back.length) return;
      changed = true;
      covers[c.id] = [...(covers[c.id] || []), ...back];
      if ((prev.mustKnow || []).includes(c.id) && !mustKnow.includes(c.id)) mustKnow.push(c.id), again.add(c.id);
      return;
    }
    changed = true;
    // (Where it was: after the nearest idea before it that the chapter still has.)
    let after = -1;
    for (let j = i - 1; j >= 0 && after < 0; j--) after = concepts.findIndex((x) => x.id === prev.concepts[j].id);
    concepts.splice(after + 1, 0, c);
    covers[c.id] = here;
    (mine.length ? carried.ideas : held).push(c.id);
    if ((prev.mustKnow || []).includes(c.id)) mustKnow.push(c.id);
  });
  carried.lines = [...added];
  if (!changed) return { ...m, carried, held };
  const ids = new Set(concepts.map((c) => c.id));
  const back = new Set([...carried.ideas, ...held]);
  const under = new Set(Object.values(covers).flat());
  return {
    ...m,
    lines,
    covers,
    notIdeas: (m.notIdeas || []).filter((id) => !under.has(id)),
    concepts: concepts.map((c) => (back.has(c.id) ? { ...c, prereqs: (c.prereqs || []).filter((p) => ids.has(p)) } : again.has(c.id) ? { ...c, mustKnow: true } : c)),
    mustKnow,
    carried,
    held,
  };
}

/**
 * Whether one of the teacher's lists that is another chapter's now has a line: (title, text) → boolean. Read only
 * when a line's file went to another chapter, and each file once.
 */
function listsHave(code, label, { ws, chapters, tests }) {
  const seen = new Map();
  return (title, text) => {
    if (!seen.has(title)) {
      const keys = new Set();
      for (const f of lib.read(code, ws).files.filter((x) => x.text && MUST_KINDS.includes(x.kind) && x.title === title && !chaptersOfFile(x, chapters, tests).includes(label))) {
        const got = itemsOf(lib.textOf(f, ws), Infinity);
        for (const s of [...got.items, ...got.off]) keys.add(key(s));
      }
      seen.set(title, keys);
    }
    return seen.get(title).has(key(text));
  };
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
async function buildNow(code, chapter, { ws, chapters = null, tests = null, force = false, log = deps.log, now = () => Date.now(), reason = null } = {}) {
  if (!validCode(code) || !chapter) return { map: null, skipped: 'nothing' };
  // (Another computer writes this class's maps: the copy it shared, as it is.)
  if (deps.follower()) return { map: readMap(code, chapter, ws), skipped: 'follower' };
  const prev = readMap(code, chapter, ws);
  if (!chapters || !tests) {
    // (The class's chapters decide which lists are this chapter's. When they can't be read, or come back empty for a
    // chapter that has a map, nothing is built: a map built without them would lose the chapter's lists.)
    let info = null;
    try {
      info = await deps.classInfo(code);
    } catch (err) {
      log(`Concept map ${code} ${chapter}: the class's chapters couldn't be read (${String(err?.message || err).slice(0, 120)}); the saved map is kept.`);
      return { map: prev, skipped: 'class' };
    }
    chapters = chapters || info.chapters || [];
    tests = tests || info.tests || [];
    if (prev && !chapters.length) {
      log(`Concept map ${code} ${chapter}: the class's chapters came back empty; the saved map is kept.`);
      return { map: prev, skipped: 'class' };
    }
  }
  const input = inputsFor(code, chapter, { ws, chapters, tests });
  if (prev && !force && prev.version === VERSION && prev.fingerprint === input.fingerprint) return { map: prev, built: false };
  // (A chapter with no list from the teacher and no file with text has nothing to map yet.)
  if (!input.candidates.length && !input.maybe.length && !input.materials.length) return { map: prev, skipped: 'nothing' };
  if (!deps.online()) return { map: prev, skipped: 'offline' };

  // (The label the Kea account keeps with the call: a code for this class and chapter, never their names. aiCall.cjs.)
  const conv = AI.conv('concept-map', [code, chapter], now().toString(36));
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
  const a = await ask([first], { conv, log, reason });
  if (a.error) {
    log(`Concept map ${code} ${chapter}: not written (${a.error})`);
    return { map: prev, skipped: 'error', error: a.error, code: a.code || null };
  }
  let r = check(a.json, ctx);
  let model = a.model;
  let asks = 1;
  if (r.missing.length || r.problems.length) {
    // One re-ask that names what is wrong; whatever it answers, the better of the two is kept.
    const b = await ask([first, { role: 'assistant', content: JSON.stringify(a.json) }, { role: 'user', content: fixMessage(r) }], { conv, log, reason: `${reason ? `${reason}:` : ''}recheck`.slice(0, 80) });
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
  if (r.missing.length) log(`Concept map ${code} ${chapter}: ${r.missing.length} line${r.missing.length === 1 ? ' is' : 's are'} still in no idea after the re-ask: ${r.missing.map((c) => `“${c.text}”`).join('; ')}`);
  if (input.cut) log(`Concept map ${code} ${chapter}: ${input.cut} line${input.cut === 1 ? '' : 's'} past Kea's safety bound for one chapter were left out (saved with the map as "cut").`);
  // The merge: every idea and line matched to its old self, so progress and written questions stay with them.
  // Then every line is put back under the idea it was under, with what the chapter had from the teacher's lists and
  // the lists no longer have: only added to.
  const at = new Date(now()).toISOString();
  const m = keepOld(mergeIds([...input.candidates, ...input.maybe], r, prev), prev, { off: input.off, elsewhere: input.listsElsewhere, inFile: listsHave(code, chapter, { ws, chapters, tests }), at });
  const nowIds = new Set(m.concepts.map((c) => c.id));
  const hidden = (prev?.concepts || []).filter((c) => !nowIds.has(c.id)).length;
  // Ideas the chapter had and no longer has (off the test, moved to another chapter with their file, or from a test
  // that no longer has them: keepOld): hidden, never deleted. Their questions and the student's answers stay where they are, and an idea that comes back under
  // its id has them again.
  const dropped = Object.fromEntries(Object.entries(prev?.dropped || {}).filter(([id]) => !nowIds.has(id)));
  for (const c of prev?.concepts || []) if (!nowIds.has(c.id)) dropped[c.id] = { name: c.name, at, mustKnow: (prev.mustKnow || []).includes(c.id), lines: (prev.covers?.[c.id] || []).slice(0, 40) };
  if (prev) log(`Concept map ${code} ${chapter}: merged with the saved map: ${m.changes.kept} line${m.changes.kept === 1 ? '' : 's'} unchanged, ${m.changes.reworded} reworded, ${m.changes.added} new; ${m.carried.lines.length} line${m.carried.lines.length === 1 ? '' : 's'} the teacher's lists no longer have kept${m.carried.ideas.length ? ` (${m.carried.ideas.length} idea${m.carried.ideas.length === 1 ? '' : 's'} with them)` : ''}; ${hidden} idea${hidden === 1 ? '' : 's'} no longer listed (hidden, progress kept)${m.held.length ? `; ${m.held.length} idea${m.held.length === 1 ? '' : 's'} the AI regrouped kept as ${m.held.length === 1 ? 'it was' : 'they were'}` : ''}${Object.keys(m.renamed).length ? `; ${Object.keys(m.renamed).length} matched to an old idea by its lines` : ''}.`);
  if (m.notIdeas.length) log(`Concept map ${code} ${chapter}: ${m.notIdeas.length} line${m.notIdeas.length === 1 ? ' was' : 's were'} sorted as not an idea (headings, labels, other chapters); they are saved with the map.`);
  const under = new Set(Object.values(m.covers).flat());
  r = { ...r, concepts: m.concepts, mustKnow: m.mustKnow, covers: m.covers, missing: r.missing.filter((c) => !under.has(m.refs[c.id])) };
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
    // Every line Kea gathered, each under its lasting id: covered by an idea (`covers`), sorted as not an idea
    // (`notIdeas`), or still in neither (`missing`). None is dropped without being in one of the three.
    lines: m.lines,
    covers: r.covers,
    notIdeas: m.notIdeas,
    missing: r.missing.map((c) => c.text),
    ...(input.cut ? { cut: input.cut } : {}),
    ...(Object.keys(dropped).length ? { dropped } : {}),
    excluded: input.excluded,
    problems: [...r.problems, ...r.notes],
    asks,
  };
  lib.writeJson(mapFile(code, chapter, ws), map);
  log(`Concept map ${code} ${chapter}: ${map.concepts.length} concepts, ${map.mustKnow.length} must-know, from ${input.candidates.length} line${input.candidates.length === 1 ? '' : 's'} and ${Object.keys(message.files).length} file${Object.keys(message.files).length === 1 ? '' : 's'} (${model}${asks > 1 ? ', asked twice' : ''}).`);
  return { map, built: true, changes: { ...m.changes, dropped: hidden, keptLines: m.carried.lines.length, keptIdeas: m.carried.ideas.length, heldIdeas: m.held.length } };
}

// ---------- A chapter whose map can't be written (Kea 0.179) ----------
// One chapter's call can fail by itself and for good (the answer cut at the limit, a refusal, an answer that can't be
// read). It used to stop every other chapter of the check, and was first in line again the next day. Now it is
// skipped so the rest go on, tried at most twice more on later days, then left until its inputs change (or the
// student opens the chapter, which always tries).
const ALONE = new Set(['cut', 'refusal', 'unreadable', 'empty']);
const MAX_TRIES = 3;
const skipFile = (code, ws) => path.join(lib.libraryDir(code, ws), 'concept-map-skips.json');
const readSkips = (code, ws) => {
  const s = lib.readJson(skipFile(code, ws), null);
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
};
/** Whether the daily check leaves this chapter alone today: it failed today already, or three times with these inputs. */
function skipped(skips, label, fingerprint, today) {
  const s = skips[slug(label) || 'chapter'];
  if (!s || s.fingerprint !== fingerprint) return false;
  return s.tries >= MAX_TRIES || s.day === today;
}

// ---------- Behind the daily check ----------
const dayFile = (ws) => path.join(ws, 'data', 'library', 'concept-maps-day.json');
// (The student's own day, so the count starts again at their midnight: localDay.cjs.)
const dayOf = (t) => localDay(t);
/**
 * After a class's curriculum was collected: write the maps of chapters whose inputs changed, the ones with a
 * teacher's list first, at most scholar.conceptMapsPerDay a day across every class (the rest wait for another day).
 * Returns { built, waiting, skipped? }.
 */
const SOON_PER_DAY = 20;
// (Kea 0.177, a class being set up, ahead.cjs firstRun: every chapter's map in that one run, whatever the daily
// numbers say, up to this many for the class.)
const ALL_MAX = 60;

async function buildChanged(code, { ws = deps.workspace(), chapters = null, tests = null, max = null, first = [], all = false, allMax = ALL_MAX, now = () => Date.now(), log = deps.log, reason = 'ahead' } = {}) {
  const settings = deps.settings();
  if (settings.get('scholar.conceptMaps', true) === false) return { built: 0, waiting: 0, skipped: 'off' };
  if (!validCode(code) || deps.madeOutline(code)) return { built: 0, waiting: 0, skipped: 'nothing' };
  if (deps.follower()) return { built: 0, waiting: 0, skipped: 'follower' };
  if (!deps.online()) return { built: 0, waiting: 0, skipped: 'offline' };
  const cap = Math.max(0, Math.floor(Number(max ?? settings.get('scholar.conceptMapsPerDay', PER_DAY))) || 0);
  if (!chapters || !tests) {
    // (When the class's chapters can't be read, nothing is built and the saved maps stay: buildNow. `stopped`: the
    // chapters still wait, so a class being set up is not counted as done.)
    let info = null;
    try {
      info = await deps.classInfo(code);
    } catch (err) {
      log(`Concept maps ${code}: the class's chapters couldn't be read (${String(err?.message || err).slice(0, 120)}); the saved maps are kept.`);
      return { built: 0, waiting: 0, skipped: 'class', stopped: true };
    }
    chapters = chapters || info.chapters || [];
    tests = tests || info.tests || [];
  }
  const today = dayOf(now());
  const saved = lib.readJson(dayFile(ws), null);
  const day = saved?.day === today ? saved : { day: today, built: 0 };
  const stale = [];
  const skips = readSkips(code, ws);
  let left = 0; // chapters that failed alone and wait for another day (or are given up on)
  for (const c of chapters) {
    const label = c.label ?? c;
    const input = inputsFor(code, label, { ws, chapters, tests });
    if (!input.candidates.length && !input.maybe.length && !input.materials.length) continue;
    const prev = readMap(code, label, ws);
    if (prev && prev.version === VERSION && prev.fingerprint === input.fingerprint) continue;
    if (skipped(skips, label, input.fingerprint, today)) {
      left++;
      continue;
    }
    stale.push({ label, listed: input.candidates.length > 0, soon: first.includes(label), fingerprint: input.fingerprint });
  }
  // (`first`: the chapters being taught now or on a coming test, whose questions are written ahead right after: ahead.cjs.)
  stale.sort((a, b) => b.soon - a.soon || b.listed - a.listed);
  let built = 0;
  let waiting = 0;
  let stopped = false;
  for (let i = 0; i < stale.length; i++) {
    // (Chapters taught now or on a coming test don't wait behind the daily number: their questions are written right
    // after. They have a bound of their own, SOON_PER_DAY, so a new term with every chapter listed can't run away.)
    const room = all ? built < allMax : stale[i].soon ? (day.soon || 0) < SOON_PER_DAY : day.built >= cap ? false : true;
    if (!room) {
      if (all) {
        waiting = stale.length - i;
        log(`Concept maps ${code}: the class is being set up, and ${allMax} maps is the most written in one run; ${waiting} chapter${waiting === 1 ? '' : 's'} follow in the next run.`);
        return { built, waiting, bounded: true, left };
      }
      if (stale[i].soon) { waiting++; continue; }
      waiting += stale.length - i;
      break;
    }
    const r = await build(code, stale[i].label, { ws, chapters, tests, now, log, reason: all ? 'setup' : reason });
    const k = slug(stale[i].label) || 'chapter';
    if (r.built) {
      built++;
      if (skips[k]) {
        delete skips[k];
        lib.writeJson(skipFile(code, ws), skips);
      }
      if (all) continue;
      if (stale[i].soon) day.soon = (day.soon || 0) + 1;
      else day.built++;
      lib.writeJson(dayFile(ws), day);
    } else if (r.skipped === 'error' && ALONE.has(r.code)) {
      // (This chapter alone: noted, skipped, and the others go on. Tried again on a later day, three times in all.)
      const had = skips[k]?.fingerprint === stale[i].fingerprint ? skips[k].tries || 0 : 0;
      skips[k] = { chapter: stale[i].label, fingerprint: stale[i].fingerprint, tries: had + 1, day: today, code: r.code };
      lib.writeJson(skipFile(code, ws), skips);
      left++;
      log(`Concept map ${code} ${stale[i].label}: skipped for today (${r.code}); ${had + 1 >= MAX_TRIES ? 'that was the third try, so it is left until its material changes or the chapter is opened' : 'the other chapters go on, and it is tried again on a later day'}.`);
    } else if (r.skipped === 'offline' || r.skipped === 'error') {
      // (Offline, signed out, or the allowance is used: the rest wait for the next check rather than fail one by one.)
      waiting = stale.length - i;
      stopped = true;
      break;
    }
  }
  if (all && built) log(`Concept maps ${code}: the class is being set up: ${built} chapter map${built === 1 ? '' : 's'} written in this run.`);
  if (waiting && !all) log(`Concept maps ${code}: ${built} written today, ${waiting} chapter${waiting === 1 ? '' : 's'} waiting (at most ${cap} a day: Settings → Classes → Advanced).`);
  return { built, waiting, left, ...(stopped ? { stopped: true } : {}) };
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
/** A chapter label as what identifies it: "Chapter 33", "Ch. 33" and "33" are one chapter (as studyWeeks.ts idOf). */
const chapterId = (label) => {
  const s = String(label || '').trim().toLowerCase();
  const m = /^(?:chapter|chap\.?|ch\.?)\s*([0-9]+[a-z]?)\b/.exec(s) || /^([0-9]+[a-z]?)$/.exec(s);
  return m ? `ch${m[1]}` : slug(s);
};
const sameChapter = (a, b) => a === b || slug(a) === slug(b) || chapterId(a) === chapterId(b);
/** One chapter's map, or null when it hasn't been written yet. Never calls the AI. */
function get(code, chapter, { ws = deps.workspace() } = {}) {
  const outline = deps.madeOutline(code);
  if (outline) return fromOutline(outline, code).find((m) => sameChapter(m.chapter, chapter)) || null;
  const own = readMap(code, chapter, ws);
  if (own || !validCode(code)) return own;
  // (The calendar says "33" and the class's chapter is "Chapter 33": the same chapter's map.)
  const want = chapterId(chapter);
  let names = [];
  try {
    names = fs.readdirSync(mapsDir(code, ws)).filter((f) => f.endsWith('.json'));
  } catch {}
  for (const f of names) {
    const m = lib.readJson(path.join(mapsDir(code, ws), f), null);
    if (m && Array.isArray(m.concepts) && chapterId(m.chapter) === want) return m;
  }
  return null;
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
  if (deps.follower()) return { map: get(code, chapter, opts), skipped: 'follower' };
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

module.exports = { VERSION, PROMPT_ID, MODEL, KIND, FEATURE, SYSTEM, SCHEMA, COUNT, get, list, ensure, build, buildChanged, fromOutline, inputsFor, userMessage, check, promptFor, conceptId, mapFile, _test: { deps, itemsOf, sectionFor, chaptersOfFile, topicWords, sameTopic, fixMessage, paramsFor, ask, OLD_KIND, dayFile, mergeIds, keepOld, reword, listsHave, skipFile, chapterId, BUDGET, MAX_TRIES } };
