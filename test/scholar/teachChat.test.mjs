// "Teach me this" as a plain chat (Kea 0.178): electron/scholar/chunks.cjs, chunkPrompt.cjs (section-2026-12-f),
// src/lib/teachChat.ts, src/components/scholar/TeachChat.tsx.
// A lesson is the whole idea in sections: each a group of the concept's must-know lines explained in depth, shown while
// it is written, with one multiple-choice question under it that opens the next section. The questions never count.
// The chat box answers the student's own questions and never gives the open question's answer away. Lessons saved
// before 0.178 open as sections without a call. Also here: what is written ahead (ahead.cjs), and a class being set up.
// The AI is a stand-in that answers each request by what it asks for, a few characters at a time.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { questionState, canTry, passed, shownCount, finished, askSection, openQuestion, questionOf, typedRight, answerName, MISSES } from '../../src/lib/teachChat.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-teachchat-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const exists = (p) => fs.existsSync(path.join(root, p));

const lib = require('../../electron/scholar/library.cjs');
const maps = require('../../electron/scholar/conceptMaps.cjs');
const L = require('../../electron/scholar/lesson.cjs');
const LP = require('../../electron/scholar/lessonPrompt.cjs');
const Ch = require('../../electron/scholar/chunks.cjs');
const CP = require('../../electron/scholar/chunkPrompt.cjs');
const A = require('../../electron/scholar/ahead.cjs');
const D = L._test.deps;
const AD = A._test.deps;
const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// ---------- The fixture class: CHE1011, Chapter 7, a concept with five must-know lines (two sections: 3 + 2) ----------
const CODE = 'CHE1011';
const CHAPTER = 'Chapter 7';
const CONCEPT = 'chapter-7--le-chatelier-s-principle';
const OTHER = 'chapter-7--dynamic-equilibrium';
const SLIDES = 'Equilibrium slides. LeChatelier: a system at equilibrium that is disturbed shifts to undo part of the disturbance. Adding a reactant shifts the reaction toward products. Raising the temperature of an exothermic reaction shifts it toward reactants. Raising the pressure shifts a gas reaction toward the side with fewer moles.';
const mapOf = (lines) => ({
  version: 1,
  source: 'ai',
  code: CODE,
  chapter: CHAPTER,
  label: 'Chapter 7: Equilibrium',
  concepts: [
    { id: CONCEPT, name: 'Le Chatelier’s principle', gist: 'A disturbed equilibrium shifts in the direction that partly undoes the disturbance.', mustKnow: true, sources: [{ file: 'Chapter 7 slides', quote: 'shifts to undo part of the disturbance' }], prereqs: [OTHER] },
    { id: OTHER, name: 'Dynamic equilibrium', gist: 'Forward and reverse rates are equal.', mustKnow: true, sources: [], prereqs: [] },
  ],
  mustKnow: [CONCEPT, OTHER],
  lines: lines.map((text, i) => ({ id: `m${i + 1}`, text, from: 'study guide', source: 'Exam 2 guide' })),
  covers: { [CONCEPT]: lines.map((_t, i) => `m${i + 1}`) },
});
const LINES = [
  'Predict the direction a reaction shifts when a reactant concentration changes',
  'Predict the shift when temperature changes for exothermic reactions',
  'Predict the shift when pressure changes for gas reactions',
  'Explain why a catalyst does not shift the position of equilibrium',
  'Relate the reaction quotient to the direction a reaction proceeds',
];
function profile(name, lines = LINES) {
  const ws = path.join(dir, name);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', CODE), { recursive: true });
  fs.writeFileSync(path.join(ws, 'data', 'downloads', CODE, 'slides.txt'), SLIDES);
  lib.writeJson(lib.indexFile(CODE, ws), { version: lib.VERSION, updated: null, files: [{ key: 'content:1', title: 'Chapter 7 slides', kind: 'slides', chapter: CHAPTER, url: 'https://learn.school.edu/d2l/le/content/48213/viewContent/991/View', path: `downloads/${CODE}/slides.pptx`, text: `data/downloads/${CODE}/slides.txt`, chars: SLIDES.length }] });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), mapOf(lines));
  return ws;
}
const T = { code: CODE, chapter: CHAPTER, conceptId: CONCEPT };
const ctxOf = (ws, n = 0) => {
  const map = maps.get(CODE, CHAPTER, { ws });
  return Ch.context(CODE, map, map.concepts[n], ws);
};

// ---------- A section that passes every check ----------
const filler = (n, tag) => Array.from({ length: n }, (_x, i) => `${tag}w${i}`).join(' ');
const mc = (tag, q) => ({ q, choices: [`${tag} alpha goes one way`, `${tag} beta goes other way`, `${tag} gamma stays as before`, `${tag} delta stops at once`], answer: 0, hint: 'Look at which side of the balance was disturbed.', why: `Because ${tag} undoes part of the disturbance.` });
/** The lines a section request names ("[M1] …" in its own part of the message), as [{ id, text }]. */
const textOf = (params) => params.messages.flatMap((m) => m.content).map((b) => b.text).join('\n');
const ownOf = (params) => params.messages[0].content[1].text;
const linesOf = (params) => [...ownOf(params).matchAll(/^\[(M\d+)\] (.+)$/gm)].map((m) => ({ id: m[1], text: m[2] }));
/** A good section on these lines: a title, one sub-heading a line (two at least), each line stated and quoted. */
function goodSection(n, lines, { words = 360 } = {}) {
  const points = lines.length > 1 ? lines : [lines[0], lines[0]];
  const each = Math.ceil(words / points.length);
  const body = points.map((m, i) => `### Point ${i + 1} of section ${n}\n\n${i < lines.length ? `${m.text} is the rule taught here.` : 'Here is one more case of it.'} ${filler(each, `s${n}p${i}`)}`);
  return {
    reading: [`## Section ${n} title`, ...body].join('\n\n'),
    question: mc(`s${n}`, `A s${n} flask sits at balance and one thing changes; what happens next?`),
    meta: { quotes: lines.map((m) => ({ id: m.id, quote: m.text.split(' ').slice(0, 8).join(' ') })), general: [] },
  };
}

// ---------- The stand-in for Kea's own AI ----------
let calls;
let reply; // (call) => a JSON object, or a string for a plain-text answer
let pace;
let ended;
const partOf = (params) => Number(/Write section (\d+) of/.exec(textOf(params))?.[1] || 0);
const kindOf = (params) => {
  const sys = params.system[0].text;
  return sys === CP.SYSTEM ? (/Kea checked the section/.test(textOf(params)) ? 'revise' : 'section') : sys === CP.ASK_SYSTEM ? 'ask' : sys === LP.SYSTEM ? 'lesson' : 'other';
};
function fakeClient(kind, tags) {
  return {
    client: {
      beta: {
        messages: {
          stream(params, opts) {
            const call = { kind, tags, params, opts, what: kindOf(params), part: partOf(params) };
            calls.push(call);
            const got = reply(call);
            const text = typeof got === 'string' ? got : JSON.stringify(got);
            const subs = [];
            return {
              on(ev, cb) {
                if (ev === 'text') subs.push(cb);
              },
              response: { headers: { get: (n) => (n === 'x-kea-lesson-cache' ? 'miss' : n === 'x-kea-model' ? params.model : null) } },
              finalMessage: async () => {
                for (let i = 0; i < text.length; i += pace.chunk) {
                  await sleep(pace.delay);
                  for (const cb of subs) cb(text.slice(i, i + pace.chunk));
                }
                ended++;
                return { model: params.model, stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 10 } };
              },
            };
          },
        },
      },
    },
  };
}
const good = (call) => goodSection(call.part, linesOf(call.params));
const auto = (call) => (call.what === 'section' || call.what === 'revise' ? good(call) : call.what === 'ask' ? 'It shifts because the system undoes part of what was added.' : {});
const real = { ...D };
const realA = { ...AD };
let online;
let logs;
let settings;
beforeEach(() => {
  calls = [];
  reply = auto;
  pace = { chunk: 400, delay: 2 };
  ended = 0;
  online = true;
  logs = [];
  settings = { 'study.lesson.depth': 'medium' };
  const get = () => ({ get: (k, d) => (k in settings ? settings[k] : d) });
  Ch._test.inflight.clear();
  Object.assign(D, real, {
    settings: get,
    online: () => online,
    route: () => 'kea',
    features: async () => ['aiRelay', 'lessonStore'],
    keaClient: async (kind, tags) => fakeClient(kind, tags),
    explainKea: (e) => ({ error: String(e?.message || e) }),
    study: () => ({ questionOf: () => null, history: () => ({}), starred: () => ({}), catalog: () => [], lessons: () => [], saveLesson() {} }),
    testQuestions: () => [{ prompt: 'x', choices: [1, 2, 3, 4], chapters: [CHAPTER] }],
    drawings: async () => [],
    log: (line) => logs.push(line),
  });
  Object.assign(AD, realA);
});
/** Until nothing is being written any more. */
async function settle() {
  for (let i = 0; i < 600 && Ch._test.inflight.size; i++) await sleep(5);
  await sleep(5);
}
const sectionCalls = () => calls.filter((c) => c.what === 'section');
const savedFile = (ws) => lib.readJson(Ch.fileOf(CODE, CONCEPT, ws), null);

// ---------- 1. Sections, not small parts ----------
test('the must-know lines are grouped in order: one section for 1 or 2 lines, about 2 to 4 a section, fewer when a line is wide', () => {
  const line = (i, text = `Plain line number ${i} about one thing only`) => ({ id: `M${i}`, text });
  const sizes = (items) => Ch.groups(items).map((g) => g.lines.map((m) => m.id).join('+'));
  const plain = (n) => Array.from({ length: n }, (_x, i) => line(i + 1));
  assert.deepEqual(sizes(plain(1)), ['M1']);
  assert.deepEqual(sizes(plain(2)), ['M1+M2']);
  assert.deepEqual(sizes(plain(3)), ['M1+M2+M3']);
  assert.deepEqual(sizes(plain(4)), ['M1+M2+M3+M4']);
  assert.deepEqual(sizes(plain(5)), ['M1+M2+M3', 'M4+M5']);
  assert.deepEqual(sizes(plain(7)), ['M1+M2+M3+M4', 'M5+M6+M7']);
  assert.deepEqual(sizes(plain(9)), ['M1+M2+M3', 'M4+M5+M6', 'M7+M8+M9']);
  // A wide line (it states two things, or it is long) counts as two: fewer lines in its section.
  const WIDE = 'Adding a reactant shifts the reaction toward the products; raising the temperature shifts an exothermic reaction toward the reactants';
  assert.deepEqual(sizes([line(1, WIDE), line(2, WIDE), line(3)]), ['M1+M2', 'M3']);
  assert.deepEqual(sizes([line(1, WIDE), line(2), line(3), line(4)]), ['M1+M2', 'M3+M4']);
  // One wide line alone may get two sections, one for each half; a short one stays one section.
  const LONG = 'Adding more of a reactant to a system at equilibrium shifts the reaction toward the products; raising the temperature of the system shifts an exothermic reaction back toward the reactants';
  const two = Ch.groups([line(1, LONG)]);
  assert.deepEqual(two.map((g) => g.facet), ['Adding more of a reactant to a system at equilibrium shifts the reaction toward the products', 'raising the temperature of the system shifts an exothermic reaction back toward the reactants']);
  assert.deepEqual(Ch.groups([line(1, WIDE)]).map((g) => g.facet), ['']);
  // The plan of the fixture concept: five lines, two sections, each with its own fingerprint.
  const ws = profile('plan');
  const plan = ctxOf(ws).plan;
  assert.deepEqual(plan.map((p) => [p.n, p.ids.join('+'), p.lines.map((m) => m.text)]), [[0, 'M1+M2+M3', LINES.slice(0, 3)], [1, 'M4+M5', LINES.slice(3)]]);
  assert.equal(new Set(plan.map((p) => p.fingerprint)).size, 2);
  // A concept with no line of its own: one section, on the concept itself.
  assert.equal(ctxOf(ws, 1).plan.length, 1);
});

// ---------- 2. The request ----------
test('the section request: prompt section-2026-12-f, the shared material first and cached, strict, structured with reading first, Opus 5.5 at the lesson’s effort', async () => {
  const ws = profile('request');
  const r = await L.open({ ...T, ws });
  assert.equal(r.chunked.total, 2);
  await settle();
  const [c1, c2] = sectionCalls();
  assert.equal(CP.PROMPT_ID, 'section-2026-12-f');
  assert.equal(Ch.PROMPT_ID, 'section-2026-12-f');
  assert.equal(c1.kind, 'teach');
  assert.equal(c1.tags.feature, 'study:lesson-chunk');
  assert.deepEqual(c1.opts, { headers: { 'x-kea-strict-model': '1' } });
  const p = c1.params;
  // (Opus 5.5 won the blind test of 2026-12-15; sections are written ahead and one ahead, so its speed stays hidden.)
  assert.equal(p.model, OPUS);
  assert.deepEqual(p.thinking, { type: 'adaptive' });
  assert.equal(p.output_config.effort, 'medium');
  assert.equal(p.output_config.format.type, 'json_schema');
  // (Reading first: structured output keeps the schema's property order, and the reading is what shows first.)
  const schema = p.output_config.format.schema;
  assert.deepEqual(Object.keys(schema.properties), ['reading', 'question', 'meta']);
  assert.deepEqual(schema.required, ['reading', 'question', 'meta']);
  // One multiple-choice question a section: four choices, a hint, a why. No second question, no typed answer.
  assert.equal(schema.properties.question.type, 'object');
  assert.deepEqual(Object.keys(schema.properties.question.properties), ['q', 'choices', 'answer', 'hint', 'why']);
  assert.deepEqual(Object.keys(schema.properties.meta.properties), ['quotes', 'general']);
  for (const k of ['temperature', 'top_p', 'top_k', 'tools', 'tool_choice']) assert.ok(!(k in p), k);
  assert.equal(p.messages.length, 1, 'no prefilled answer');
  assert.equal(p.messages[0].role, 'user');
  assert.deepEqual(p.system[0].cache_control, { type: 'ephemeral' });
  // The shared part first, with the cache mark; then this section's own lines and the titles before it.
  const [shared, own] = p.messages[0].content;
  assert.deepEqual(shared.cache_control, { type: 'ephemeral' });
  assert.ok(!own.cache_control);
  for (const line of LINES) assert.ok(shared.text.includes(line), 'every line of the concept, so the section stays in its lane');
  assert.match(shared.text, /Concept: chapter-7--le-chatelier-s-principle: Le Chatelier’s principle/);
  assert.match(shared.text, /Reading depth: medium/);
  assert.match(shared.text, /How this class tests: Multiple choice/);
  assert.match(shared.text, /--- Chapter 7 slides \(slides\) ---\nEquilibrium slides\./);
  assert.match(own.text, /^Write section 1 of 2\.\nIts 3 lines:\n\[M1\] Predict the direction a reaction shifts[^\n]*\n\[M2\] [^\n]*\n\[M3\] /);
  assert.match(own.text, /none: this is the first section/);
  // Section 2 reads the same first part from the cache, and names the section before it by title.
  const [shared2, own2] = c2.params.messages[0].content;
  assert.equal(shared2.text, shared.text);
  assert.deepEqual(c2.params.system, p.system);
  assert.match(own2.text, /^Write section 2 of 2\.\nIts 2 lines:\n\[M4\] [^\n]*\n\[M5\] /);
  assert.match(own2.text, /Sections already written \(by title\):\n1\. Section 1 title/);
  // Shared with the class per section: the concept and the section are in the key.
  assert.deepEqual(Object.keys(p.share), ['classKey', 'conceptId', 'promptId', 'fingerprint']);
  assert.equal(p.share.conceptId, `${CONCEPT}:section-1`);
  assert.equal(c2.params.share.conceptId, `${CONCEPT}:section-2`);
  assert.equal(p.share.promptId, 'section-2026-12-f');
  assert.match(p.share.classKey, /^[0-9a-f]{32}$/);
  assert.match(p.share.fingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual(p.share.fingerprint, c2.params.share.fingerprint);
  // (The Kea account's lesson store takes any prompt id and concept id of these shapes: docs/protocol.md.)
  assert.match(p.share.conceptId, /^[a-z0-9._:-]{1,160}$/);
  assert.match(p.share.promptId, /^[a-z0-9._:-]{1,60}$/);
  // The prompt: the lesson's rules that still apply, and the chat's format.
  for (const rule of [/Stay in your lane/, /not its mirror image/, /"simply", "obviously", "just", "easy"/, /Define every term/, /"reading": first/, /It starts with one "## " title/, /up to about 10 paragraphs/, /its own "### " sub-heading/, /2 to 4 sub-headings/, /"question": one multiple-choice question/, /Exactly 4 choices/, /each a near miss/, /"hint": one sentence shown after a miss/, /"why": one sentence shown with the answer after two misses/, /No tables, no block quotes/]) assert.match(CP.SYSTEM, rule);
  assert.doesNotMatch(CP.SYSTEM, /exactly 2 practice questions|"blank"|Go deeper|worked example/i);
});

test('the section request is the same, byte for byte, for two students of the class; the teaching model is the setting’s', async () => {
  const a = profile('student-a');
  const b = profile('student-b');
  await L.open({ ...T, ws: a });
  await settle();
  await L.open({ ...T, ws: b });
  await settle();
  const all = sectionCalls();
  assert.equal(all.length, 4);
  assert.equal(JSON.stringify(all[0].params), JSON.stringify(all[2].params));
  assert.equal(JSON.stringify(all[1].params), JSON.stringify(all[3].params));
  assert.ok(!JSON.stringify(all[0].params).includes(dir.replace(/\\/g, '\\\\')), 'nothing of this PC');
  // A class the student made, or an account server without the store: no share.
  D.features = async () => ['aiRelay'];
  const c = profile('student-c');
  await L.open({ ...T, ws: c });
  await settle();
  assert.ok(!('share' in sectionCalls()[4].params));
  // Sonnet 5.5 from Settings ("Teaching model"): at low effort, the fastest. The chat box has its own setting.
  settings['study.lesson.model'] = SONNET;
  settings['study.lesson.askModel'] = OPUS;
  const d = profile('student-d');
  await L.open({ ...T, ws: d });
  await settle();
  const o = sectionCalls()[6].params;
  assert.equal(o.model, SONNET);
  assert.equal(o.output_config.effort, 'low');
  assert.equal(Ch.CHUNK_MODEL, OPUS);
  assert.equal(Ch.ASK_MODEL, SONNET);
});

// ---------- 3. Shown while it is written; one ahead ----------
test('the reading reaches the chat while the answer is still being written; the question only once checked', async () => {
  const ws = profile('stream');
  pace = { chunk: 60, delay: 2 };
  const events = [];
  const r = await L.open({ ...T, ws }, () => {}, (p) => events.push({ ...JSON.parse(JSON.stringify(p)), ended }));
  // Opening resolves at once, with nothing made up in the section's place: the first section is on its way.
  assert.equal(calls.length <= 1, true);
  assert.deepEqual(r.chunked.chunks, [null, null]);
  assert.ok(!r.chunked.legacy);
  assert.equal(r.concept.name, 'Le Chatelier’s principle');
  const got = await Ch.at({ ...T, ws }, 0, (ev) => events.push({ chunk: JSON.parse(JSON.stringify(ev)), ended, joined: true }));
  assert.equal(got.chunk.title, 'Section 1 title');
  assert.match(got.chunk.reading, /^## Section 1 title\n\n### Point 1 of section 1\n\nPredict the direction/);
  const mine = events.filter((e) => e.chunk?.n === 0 && !e.joined);
  const early = mine.filter((e) => e.chunk.streaming);
  assert.ok(early.length >= 3, `the reading arrived in ${early.length} pieces`);
  assert.equal(early[0].ended, 0, 'the first words before the answer ended');
  assert.ok(early[0].chunk.reading.length < 120 && '## Section 1 title'.startsWith(early[0].chunk.reading.slice(0, 10)), early[0].chunk.reading);
  for (let i = 1; i < early.length; i++) assert.ok(early[i].chunk.reading.startsWith(early[i - 1].chunk.reading), 'only ever more of the same reading');
  assert.ok(early.every((e) => !('checks' in e.chunk) && !('question' in e.chunk) && !e.chunk.chunk), 'no question before it is checked');
  assert.ok(early.some((e) => e.chunk.done), 'the chat is told when the reading is whole');
  // One multiple-choice question a section, in the chat's shape.
  const last = mine[mine.length - 1].chunk.chunk;
  assert.equal(last.checks.length, 1);
  assert.deepEqual(Object.keys(last.checks[0]), ['type', 'q', 'choices', 'answer', 'accept', 'hint', 'why']);
  assert.deepEqual([last.checks[0].type, last.checks[0].choices.length, last.checks[0].answer], ['mc', 4, 0]);
  assert.ok(events.some((e) => e.joined), 'a second listener gets it from where it stands');
  // What the owner checks in the log: how long until the first words.
  assert.match(logs.join('\n'), /Section CHE1011 chapter-7--le-chatelier-s-principle 1\/2 \(claude-opus-5-5\): first text after \d+\.\ds, reading after \d+\.\ds, question ready after \d+\.\ds\./);
  await settle();
});

test('partialReading: only whole words of the reading, whatever the pieces, and nothing guessed', () => {
  const chunk = { reading: '## A title\n\nA "quoted" word, a \\ slash and a line\nbreak with é and $x^2$.', question: {}, meta: {} };
  const text = JSON.stringify(chunk);
  let prev = '';
  for (let i = 1; i <= text.length; i++) {
    const r = Ch.partialReading(text.slice(0, i));
    assert.ok(chunk.reading.startsWith(r.text), JSON.stringify(r.text));
    assert.ok(r.text.startsWith(prev));
    prev = r.text;
    if (r.done) assert.equal(r.text, chunk.reading);
  }
  assert.deepEqual(Ch.partialReading(text), { text: chunk.reading, done: true });
  assert.deepEqual(Ch.partialReading('{"read'), { text: '', done: false });
  assert.deepEqual(Ch.partialReading('{"reading":"Half a wor'), { text: 'Half a', done: false });
});

test('always one section ahead, never further; a changed line rewrites only its own section', async () => {
  const NINE = [...LINES, 'Explain what a closed system is in this chapter', 'Describe how a buffer resists a change in acidity', 'State what the equilibrium constant says about a mixture', 'Compare the forward and the reverse rate at equilibrium'];
  const ws = profile('ahead-one', NINE);
  assert.equal(ctxOf(ws).plan.length, 3);
  await L.open({ ...T, ws });
  await settle();
  // On section 1: sections 1 and 2 are written, section 3 is not.
  assert.deepEqual(sectionCalls().map((c) => c.part), [1, 2]);
  assert.equal(Object.keys(savedFile(ws).chunks).length, 2);
  // Opening it again, or staying on section 1, writes nothing more.
  const again = await L.open({ ...T, ws });
  assert.deepEqual(again.chunked.chunks.map((c) => c?.title || null), ['Section 1 title', 'Section 2 title', null]);
  await Ch.at({ ...T, ws }, 0);
  await settle();
  assert.equal(sectionCalls().length, 2);
  // Moving to section 2 writes section 3 behind it.
  assert.equal((await Ch.at({ ...T, ws }, 1)).chunk.n, 1);
  await settle();
  assert.deepEqual(sectionCalls().map((c) => c.part), [1, 2, 3]);
  // A section asked for twice while it is written is one call.
  const ws2 = profile('ahead-one-b', NINE);
  await Promise.all([Ch.at({ ...T, ws: ws2 }, 0), Ch.at({ ...T, ws: ws2 }, 0), L.open({ ...T, ws: ws2 })]);
  await settle();
  assert.deepEqual(sectionCalls().slice(3).map((c) => c.part), [1, 2]);
  // A line of section 2 changes: sections 1 and 3 are the ones saved before.
  const before = savedFile(ws);
  const lines = [...NINE];
  lines[4] = 'Relate the reaction quotient Q to the direction a reaction proceeds';
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), mapOf(lines));
  const r = await L.open({ ...T, ws });
  assert.deepEqual(r.chunked.chunks.map((c) => !!c), [true, false, true]);
  await settle();
  assert.deepEqual(sectionCalls().slice(5).map((c) => c.part), [2]);
  const now = savedFile(ws);
  const kept = (f) => Object.values(f.chunks).filter((c) => c.ids.join() !== 'M4,M5,M6').map((c) => [c.ids.join(), c.at]);
  assert.deepEqual(kept(now), kept(before), 'the other sections are the ones saved before');
  assert.equal(Object.keys(now.chunks).length, 3, 'the old section of the changed line is gone');
});

// ---------- 4. The checks ----------
test('each section is checked by itself: length, format, the giveaway rules; a failing one is revised once, with no share key', async () => {
  const ws = profile('revise');
  const row = ctxOf(ws).plan[0];
  const lines = row.lines;
  const rulesOf = (raw) => Ch.check(Ch.repair(raw, row), { row, depth: 'medium' });
  assert.deepEqual(rulesOf(goodSection(1, lines)), []);
  // Too short, banned words, a longest answer.
  const bad = goodSection(1, lines);
  bad.reading = `## Section 1 title\n\n### One\n\n${lines[0].text} is the rule taught here. It is just easy.\n\n### Two\n\nMore.`;
  bad.question.choices[0] = 's1 alpha goes one way and this answer runs far longer than the others do';
  const rules = rulesOf(bad).map((f) => f.rule);
  for (const rule of ['K2', 'L23', 'Q8']) assert.ok(rules.includes(rule), `${rule} in ${rules}`);
  // The format: Kea repairs the title and the heading levels itself; the rest is asked for.
  const fixed = Ch.repair({ ...goodSection(1, lines), reading: `# Big title\n\n#### Deep point\n\n${filler(200, 'a')}\n\n## A second title\n\n${filler(200, 'b')}\n\n\`\`\`\n# a comment in code\n\`\`\`` }, row);
  assert.match(fixed.reading, /^## Big title\n\n### Deep point\n\n/);
  assert.match(fixed.reading, /\n\n### A second title\n\n/);
  assert.match(fixed.reading, /```\n# a comment in code\n```$/, 'code is left alone');
  assert.equal(fixed.title, 'Big title');
  assert.match(Ch.repair({ ...goodSection(1, lines), reading: 'No title at all here.' }, row).reading, /^## Predict the direction a reaction shifts when a reactant concentration changes\n\nNo title at all here\.$/);
  const noSubs = goodSection(1, lines);
  noSubs.reading = noSubs.reading.replace(/^### .*\n\n/gm, '');
  assert.match(rulesOf(noSubs).find((f) => f.rule === 'K7').line, /has 0 "### " sub-headings; give each smaller point its own, 2 to 4 in the section/);
  const many = goodSection(1, lines);
  many.reading = `## Section 1 title\n\n### One\n\n${Array.from({ length: 14 }, (_x, i) => `${i < 3 ? `${lines[i].text} is the rule taught here. ` : ''}${filler(24, `m${i}`)}`).join('\n\n')}\n\n### Two\n\nLast.`;
  assert.match(rulesOf(many).find((f) => f.rule === 'K7').line, /has 15 paragraphs; at most about 10/);
  const quoted = goodSection(1, lines);
  quoted.reading += '\n\n> A block quote.\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$' + 'x + '.repeat(20) + 'y$$';
  const fmt = rulesOf(quoted);
  assert.deepEqual(fmt.filter((f) => f.rule === 'K7').map((f) => /block quote|horizontal rule/.exec(f.line)[0]), ['block quote', 'horizontal rule']);
  assert.ok(fmt.some((f) => f.rule === 'L23' && /a table/.test(f.line)));
  assert.match(fmt.find((f) => f.rule === 'K8').line, /a display equation is \d+ characters on one line/);
  assert.ok(fmt.every((f) => f.kind === 'SOFT'));
  // A quote that isn't in the reading; a hint that gives the answer: its words, the words only it has, or its place.
  const sly = goodSection(1, lines);
  sly.meta.quotes[1].quote = 'words that are not anywhere in this reading at all';
  assert.ok(rulesOf(sly).some((f) => f.rule === 'L9'));
  const hinted = (hint) => {
    const c = goodSection(1, lines);
    c.question.hint = hint;
    return rulesOf(c).filter((f) => f.rule === 'K5');
  };
  assert.match(hinted('It is the one where s1 alpha goes one way.')[0].line, /the hint states the answer/);
  assert.match(hinted('Think about what alpha would do here.')[0].line, /the hint uses the answer's own words \("alpha"\)/);
  assert.match(hinted('Check the first of the four points again.')[0].line, /points at the answer by its place \("first of the"\)/);
  assert.deepEqual(hinted('Look at which side of the balance was disturbed.'), []);
  assert.equal(hinted('Think about what alpha would do here.')[0].kind, 'SOFT');
  // K6: the answer written in its own question is a hard rule.
  const given = goodSection(1, lines);
  given.question.q = 'A s1 tank is disturbed and s1 alpha goes one way; which outcome follows for it?';
  const k6 = rulesOf(given).filter((f) => f.rule === 'K6');
  assert.deepEqual(k6.map((f) => [f.kind, f.where]), [['BLOCK', 'check:0']]);
  assert.match(k6[0].line, /its answer \("s1 alpha goes one way"\) is written in the question itself/);
  // No question at all, or not four choices.
  assert.ok(rulesOf({ ...goodSection(1, lines), question: null }).some((f) => f.rule === 'K1' && f.kind === 'SOFT'));
  const three = goodSection(1, lines);
  three.question.choices.pop();
  assert.ok(rulesOf(three).some((f) => f.rule === 'Q5' && f.kind === 'BLOCK'));
  for (const rule of [/never uses the answer's own words/, /"the first of the four points"/, /The answer is never written in its own question/]) assert.match(CP.SYSTEM, rule);

  reply = (call) => (call.what === 'section' && call.part === 1 ? bad : good(call));
  // Shown live (a student is watching it arrive): soft failures cost no second call; the section is kept and logged.
  const live = profile('revise-live');
  await L.open({ ...T, ws: live }, () => {}, () => {});
  await settle();
  assert.deepEqual(calls.filter((c) => c.part === 1).map((c) => c.what), ['section']);
  const kept = Object.values(savedFile(live).chunks).find((c) => c.ids[0] === 'M1');
  assert.equal(kept.revised, false);
  assert.ok(kept.soft.some((l) => l.startsWith('K2')) && logs.some((l) => /Section CHE1011 \S+ 1 .*kept with K2/.test(l)));
  // Shown live with a hard failure: the one revision.
  const hard = profile('revise-hard');
  reply = (call) => (call.what === 'section' && call.part === 1 ? given : good(call));
  calls = [];
  await L.open({ ...T, ws: hard }, () => {}, () => {});
  await settle();
  assert.deepEqual(calls.filter((c) => c.part === 1).map((c) => c.what), ['section', 'revise']);
  // The quote check alone never asks for a revision, watched or not.
  const quote = profile('revise-quote');
  reply = (call) => (call.part === 1 ? sly : good(call));
  calls = [];
  await L.open({ ...T, ws: quote, ahead: 1 });
  await settle();
  assert.deepEqual(calls.filter((c) => c.part === 1).map((c) => c.what), ['section']);
  assert.ok(Object.values(savedFile(quote).chunks)[0].soft.some((l) => l.startsWith('L9')));
  // Written with nobody waiting (ahead, or behind the section being read): the full revision, soft failures too.
  reply = (call) => (call.what === 'section' && call.part === 1 ? bad : good(call));
  calls = [];
  await L.open({ ...T, ws, ahead: 1 });
  const shown = (await Ch.at({ ...T, ws }, 0)).chunk;
  await settle();
  const mine = calls.filter((c) => c.part === 1);
  assert.deepEqual(mine.map((c) => c.what), ['section', 'revise']);
  assert.ok('share' in mine[0].params && !('share' in mine[1].params), 'the revision is this student’s own call');
  assert.match(mine[1].tags.reason, /^ahead:revision:/);
  assert.equal(mine[1].params.messages[0].content.length, 3);
  assert.equal(mine[1].params.messages[0].content[0].text, mine[0].params.messages[0].content[0].text, 'the same first part, read from the cache');
  assert.match(mine[1].params.messages[0].content[2].text, /Problems:\n- K2: the reading is \d+ words/);
  assert.match(mine[1].params.messages[0].content[2].text, /The section as written:\n\{"reading":"## Section 1 title/);
  // What is shown and saved is the revised section.
  assert.equal(shown.reading, goodSection(1, lines).reading);
  const saved = Object.values(savedFile(ws).chunks).find((c) => c.ids[0] === 'M1');
  assert.equal(saved.revised, true);
  assert.deepEqual(saved.soft, []);
  assert.match(read('electron/scholar/chunks.cjs'), /if \(hard \|\| \(softOnes && !watched\(\)\)\) \{/);
});

test('a question that still breaks a hard rule is left out; a hint that still gives the answer is not shown; no reading, nothing saved', async () => {
  const ws = profile('blocked');
  const lines = ctxOf(ws).plan[0].lines;
  const three = goodSection(1, lines);
  three.question.choices = ['s1 one', 's1 two', 's1 three']; // never four choices, even after the revision
  reply = (call) => (call.part === 1 ? three : good(call));
  await L.open({ ...T, ws });
  const r = await Ch.at({ ...T, ws }, 0);
  assert.deepEqual(r.chunk.checks, [], 'the reading stays; the lesson goes on without a question here');
  assert.match(logs.join('\n'), /Section CHE1011 \S+ 1 .*its question left out, Q5/);
  await settle();
  const ws3 = profile('blocked3');
  const sly = goodSection(1, lines);
  sly.question.hint = 'Think about what alpha would do here.';
  reply = (call) => (call.part === 1 ? sly : good(call));
  await L.open({ ...T, ws: ws3, ahead: 1 });
  const kept = await Ch.at({ ...T, ws: ws3 }, 0);
  assert.deepEqual(kept.chunk.checks.map((c) => [c.q.slice(0, 10), c.hint]), [['A s1 flask', '']]);
  await settle();
  // No reading at all: nothing is saved, and the chat is told plainly.
  const ws2 = profile('blocked2');
  reply = (call) => ({ ...good(call), reading: '' });
  await L.open({ ...T, ws: ws2 });
  const none = await Ch.at({ ...T, ws: ws2 }, 0);
  assert.equal(none.error, Ch.NOT_WRITTEN);
  assert.equal(savedFile(ws2), null);
  await settle();
});

// ---------- 5. The question between sections ----------
const Q = { type: 'mc', q: 'Which way?', choices: ['left', 'right', 'up', 'down'], answer: 1, accept: [], hint: 'Think of the balance.', why: 'It undoes the change.' };
const sec = (n, total, q = Q) => ({ n, total, line: '', title: `S${n + 1}`, reading: `## S${n + 1}\n\ntext`, checks: q ? [q] : [] });
test('the gating: right opens the next section; a miss shows the hint and crosses the choice out; a second miss shows the answer and waits for Continue', () => {
  assert.equal(MISSES, 2);
  // Nothing answered: the question is open, nothing shows.
  assert.deepEqual(questionState(Q, []), { status: 'open', crossed: [], misses: 0, hint: false, reveal: false });
  // Right first time: no hint, the answer is marked, and no explanation is owed.
  assert.deepEqual(questionState(Q, [{ picked: 1 }]), { status: 'right', crossed: [], misses: 0, hint: false, reveal: true });
  // One miss: the hint, that choice crossed out, the same question still open with the other three.
  const one = questionState(Q, [{ picked: 0 }]);
  assert.deepEqual(one, { status: 'open', crossed: [0], misses: 1, hint: true, reveal: false });
  assert.equal(canTry(Q, [{ picked: 0 }], { picked: 0 }), false, 'a crossed-out choice can’t be picked again');
  assert.equal(canTry(Q, [{ picked: 0 }], { picked: 2 }), true);
  assert.equal(canTry(Q, [{ picked: 0 }], { picked: 7 }), false);
  // A miss, then right.
  assert.deepEqual(questionState(Q, [{ picked: 0 }, { picked: 1 }]), { status: 'right', crossed: [0], misses: 1, hint: true, reveal: true });
  // Two misses: the answer shows, and nothing more can be tried.
  const two = questionState(Q, [{ picked: 0 }, { picked: 3 }]);
  assert.deepEqual(two, { status: 'shown', crossed: [0, 3], misses: 2, hint: true, reveal: true });
  assert.equal(canTry(Q, [{ picked: 0 }, { picked: 3 }], { picked: 1 }), false);
  assert.equal(canTry(Q, [{ picked: 1 }], { picked: 0 }), false, 'settled');
  assert.equal(answerName(Q), 'B');

  // The sections on the screen: one, until its question is settled.
  const S = [sec(0, 3), sec(1, 3), sec(2, 3)];
  assert.equal(shownCount(S, {}), 1);
  assert.equal(shownCount(S, { 0: [{ picked: 0 }] }), 1, 'a miss opens nothing');
  assert.equal(shownCount(S, { 0: [{ picked: 1 }] }), 2, 'right opens the next section at once');
  // Two misses: nothing moves on by itself. Continue does.
  assert.equal(passed(S[0], { 0: [{ picked: 0 }, { picked: 2 }] }), false);
  assert.equal(shownCount(S, { 0: [{ picked: 0 }, { picked: 2 }] }), 1);
  assert.equal(shownCount(S, { 0: [{ picked: 0 }, { picked: 2 }] }, [], [0]), 2);
  assert.equal(passed(S[0], { 0: [{ picked: 0 }] }, [], [0]), false, 'Continue means nothing before the answer shows');
  // A section still being written is shown as it arrives and never passed; one with no question, or whose question
  // is kept back, opens the next straight away.
  assert.equal(shownCount([S[0], null, S[2]], { 0: [{ picked: 1 }] }), 2);
  assert.equal(shownCount([null, null], {}), 1);
  assert.equal(shownCount([sec(0, 2, null), sec(1, 2)], {}), 2);
  assert.equal(shownCount(S, {}, ['0:0']), 2);
  assert.equal(questionOf(S[0], ['0:0']), null);
  // The end: every section passed.
  assert.equal(finished(S, { 0: [{ picked: 1 }], 1: [{ picked: 1 }] }), false);
  assert.equal(finished(S, { 0: [{ picked: 1 }], 1: [{ picked: 1 }], 2: [{ picked: 1 }] }), true);
  assert.equal(finished([S[0], null], { 0: [{ picked: 1 }] }), false);
  // The chat box asks about the section in front; the open question is what it must not give away.
  assert.equal(askSection(S, 2), 1);
  assert.equal(askSection([S[0], null], 2), 0);
  assert.equal(askSection([null], 1), -1);
  assert.equal(openQuestion(S[0], {}), 0);
  assert.equal(openQuestion(S[0], { 0: [{ picked: 0 }] }), 0, 'still open after one miss');
  assert.equal(openQuestion(S[0], { 0: [{ picked: 1 }] }), null);
  assert.equal(openQuestion(S[0], { 0: [{ picked: 0 }, { picked: 2 }] }), null);
  assert.equal(openQuestion(S[0], {}, ['0:0']), null);
  // A lesson saved before 0.178 may carry a typed answer: the same two tries.
  const B = { type: 'blank', q: 'It shifts toward the ____.', choices: [], answer: 0, accept: ['products', '2.5 mol'], hint: 'h', why: 'w' };
  assert.equal(typedRight(B, ' The Products. '), true);
  assert.equal(typedRight(B, '2.51 mol'), true);
  assert.equal(typedRight(B, 'reactants'), false);
  assert.deepEqual([questionState(B, [{ typed: 'x' }]).status, questionState(B, [{ typed: 'x' }, { typed: 'products' }]).status, questionState(B, [{ typed: 'x' }, { typed: 'y' }]).status], ['open', 'right', 'shown']);
  assert.equal(answerName(B), 'products');
});

test('the questions never count: nothing in the lesson records an answer or touches what is learned', () => {
  const screen = read('src/components/scholar/TeachChat.tsx') + read('src/components/scholar/Tutor.tsx');
  for (const call of ['studyAttempt', 'questionCountRight', 'lessonMissed', 'conceptStates', 'onMissedTwice', 'studyAnswer', 'recordAnswer']) assert.ok(!screen.includes(call), call);
  const rules = read('src/lib/teachChat.ts');
  assert.ok(!/\bapi\b|ipc|localStorage/i.test(rules.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the rules are plain rules');
  const main = read('electron/scholar/chunks.cjs');
  for (const mod of ["require('./study.cjs')", "require('./conceptStates.cjs')", 'saveLesson', 'studyAttempt', 'lessonMissed']) assert.ok(!main.includes(mod), mod);
  // (The tries stay in the chat: the main process is never sent one, apart from whether the question is still open.)
  assert.match(read('electron/preload.cjs'), /chunkAsk: \(id, target, n, question, current\) =>/);
  assert.match(read('electron/scholar/index.cjs'), /String\(question \|\| ''\), current === 0 \? 0 : null,/);
  // A made class no longer hears about misses in the lesson.
  assert.ok(!read('src/components/scholar/MadeClass.tsx').includes('onMissedTwice'));
});

// ---------- 6. The chat box ----------
test('the chat box: its own small plain-text call with the section as context, Sonnet 5.5, streamed, kept with the student’s own part', async () => {
  const ws = profile('ask');
  await L.open({ ...T, ws });
  await Ch.at({ ...T, ws }, 0);
  await settle();
  calls = [];
  pace = { chunk: 12, delay: 3 };
  const seen = [];
  ended = 0;
  const r = await Ch.askAbout({ ...T, ws }, 0, 'Why does it <part>shift</part> that way?', 0, (t) => seen.push({ t, ended }));
  assert.deepEqual(r, { answer: 'It shifts because the system undoes part of what was added.' });
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.tags.feature, 'study:lesson-ask');
  assert.equal(c.kind, 'teach');
  const p = c.params;
  assert.equal(p.model, SONNET);
  assert.equal(p.output_config.effort, 'low');
  assert.ok(!('format' in p.output_config), 'plain text');
  assert.ok(!('share' in p), 'the student’s own: never shared');
  assert.ok(p.max_tokens <= 4000);
  assert.match(CP.ASK_SYSTEM, /at most 250 words/);
  assert.match(CP.ASK_SYSTEM, /Never state its answer/);
  // The same cached first part as the sections, then the section, the question in front (without its answer marked),
  // and the student's question, fenced.
  const [shared, own] = p.messages[0].content;
  assert.deepEqual(shared.cache_control, { type: 'ephemeral' });
  assert.ok(LINES.every((l) => shared.text.includes(l)) && shared.text.includes('Equilibrium slides.'));
  assert.match(own.text, /^<part>\n## Section 1 title\n\n### Point 1 of section 1\n\nPredict the direction/);
  assert.match(own.text, /<practice_question>\nA s1 flask sits at balance[^\n]*\n- s1 alpha goes one way\n- s1 beta goes other way/);
  assert.ok(!/answer|correct/i.test(own.text.split('<practice_question>')[1].split('</practice_question>')[0]), 'no key in the request');
  assert.match(own.text, /<student_question>\nWhy does it shift that way\?\n<\/student_question>$/, 'the student’s text can’t close its fence');
  // Streamed: the first words before the answer ended.
  assert.ok(seen.length >= 2 && seen[0].ended === 0, JSON.stringify(seen.slice(0, 2)));
  assert.ok('It shifts because the system undoes part of what was added.'.startsWith(seen[0].t));
  assert.match(logs.join('\n'), /Ask CHE1011 chapter-7--le-chatelier-s-principle section 1 \(claude-sonnet-5-5\): first words after \d+\.\ds/);
  // Kept per section, in the student's own part of the file; the next question carries the conversation.
  const thread = Object.values(savedFile(ws).yours.asks)[0];
  assert.deepEqual(thread.map((x) => [x.q, x.a]), [['Why does it <part>shift</part> that way?', r.answer]]);
  await Ch.askAbout({ ...T, ws }, 0, 'And with less of it?', null);
  const next = calls[1].params.messages[0].content[1].text;
  assert.match(next, /<earlier>\nStudent: Why does it shift that way\?\nYou: It shifts because/);
  assert.ok(!next.includes('<practice_question>'), 'the question is settled: nothing to hold back');
  assert.equal((await L.open({ ...T, ws })).chunked.asks[0].length, 2);
  // Its own setting ("Model for Ask about this"): Opus, with the lesson's effort. The sections' setting doesn't move it.
  settings['study.lesson.model'] = SONNET;
  settings['study.lesson.askModel'] = OPUS;
  await Ch.askAbout({ ...T, ws }, 0, 'One more?', null);
  assert.deepEqual([calls[2].params.model, calls[2].params.output_config.effort], [OPUS, 'medium']);
  // A section that isn't written yet has nothing to ask about.
  assert.equal((await Ch.askAbout({ ...T, ws: profile('ask-none') }, 0, 'Why?', 0)).error, Ch.NOT_WRITTEN);
});

test('the chat box never gives the open question’s answer: a reply that names it is withheld, before a word of it shows', async () => {
  const ws = profile('ask-held');
  await L.open({ ...T, ws });
  await Ch.at({ ...T, ws }, 0);
  await settle();
  pace = { chunk: 7, delay: 2 };
  reply = (call) => (call.what === 'ask' ? 'Good question. Think about the balance first. The one to pick is: s1 alpha goes one way, since it undoes the change.' : good(call));
  const seen = [];
  const r = await Ch.askAbout({ ...T, ws }, 0, 'Is it the first one?', 0, (t) => seen.push(t));
  assert.deepEqual(r, { answer: 'Answer the question first.', withheld: true });
  assert.ok(seen.length > 0 && seen.every((t) => !/alpha goes one way/.test(t)), 'the answer was never on the screen');
  assert.ok(seen.every((t) => !/s1 alpha goes one$/.test(t)));
  const thread = Object.values(savedFile(ws).yours.asks)[0];
  assert.deepEqual([thread[0].a, thread[0].withheld], ['Answer the question first.', true]);
  assert.match(logs.join('\n'), /withheld, it named the open question’s answer/);
  // The same words once the question is settled are fine.
  const after = await Ch.askAbout({ ...T, ws }, 0, 'So it was the first one?', null);
  assert.match(after.answer, /s1 alpha goes one way/);
  assert.ok(!calls[calls.length - 1].params.messages[0].content[1].text.includes('Answer the question first.'), 'a withheld answer is not carried on');
  // The rule itself: an answer's own words, unless the reading already shows them.
  const c = { type: 'mc', ...mc('s1', 'q') };
  assert.equal(Ch.reveals('Maybe s1 alpha goes one way.', c, 'the reading'), 's1 alpha goes one way');
  assert.equal(Ch.reveals('Maybe s1 beta goes other way.', c, 'the reading'), '');
  const blank = { type: 'blank', q: 'It shifts toward the ____.', choices: [], answer: 0, accept: ['products', 'product side'], hint: '', why: '' };
  assert.equal(Ch.reveals('Toward the products.', blank, 'A reading about equilibrium.'), 'products');
  assert.equal(Ch.reveals('Toward the products.', blank, 'A reading that says products already.'), '');
  assert.equal(Ch.reveals('Anything.', null, ''), '');
  // The screen sends whether the question is still open, and the prompt holds the rule.
  assert.match(read('src/components/scholar/TeachChat.tsx'), /\.chunkAsk\(id, ct, n, q, openQuestion\(chunks\[n\], tries, held\)\)/);
  assert.match(CP.ASK_SYSTEM, /never say which choice is right or can be ruled out/);
});

// ---------- 7. Lessons saved before 0.178 ----------
const oldCheck = (tag) => ({ type: 'mc', q: `An old ${tag} flask sits at balance and one thing changes; what happens next?`, choices: [`${tag} alpha goes one way`, `${tag} beta goes other way`, `${tag} gamma stays as before`, `${tag} delta stops at once`], answer: 2, accept: [], hint: `Old hint ${tag}.`, why: `Old why ${tag}.` });
/** The file Kea 0.177 saved: one small part a must-know line, each under the fingerprint 0.177 gave it. */
function oldChunks(ws, { only = Infinity, stale = false } = {}) {
  const ctx = ctxOf(ws);
  const input = ctx.input;
  const common = [1, 'chunk-2026-12-e', input.chapter, input.concept.id, input.concept.name, input.concept.gist, input.sources.map((s) => [s.title, sha256(s.text)]), input.depth, input.tests, input.note, input.examples];
  const chunks = {};
  input.items.slice(0, only).forEach((m, i) => {
    const fingerprint = stale ? `stale-${i}` : sha256(JSON.stringify([common, m.text, '']));
    chunks[fingerprint] = { promptId: 'chunk-2026-12-e', fingerprint, line: m.text, reading: `Old part ${i + 1} reading.`, title: `Old part ${i + 1}`, checks: [oldCheck(`o${i + 1}a`), oldCheck(`o${i + 1}b`)], meta: { quote: '', general: [], both: false }, model: OPUS, at: '2026-12-15T00:00:00.000Z' };
  });
  lib.writeJson(Ch.fileOf(CODE, CONCEPT, ws), { version: 1, concept: { id: CONCEPT }, chunks, extras: { exam: { fingerprint: input.fingerprint, worked: {}, turn: {} } }, yours: { asks: {} } });
}
const IDEA = (n, check) => ({ heading: `Idea ${n} heading`, reading: `Idea ${n} reading text.`, check, again: `Another way to see idea ${n}.`, retry: { type: 'mc', q: 'retry', choices: ['a', 'b', 'c', 'd'], answer: 0, feedback: ['', '', '', ''] } });
const WHOLE = {
  title: 'The whole lesson',
  intro: 'The intro of the whole lesson.',
  ideas: [IDEA(1, { type: 'mc', q: 'Whole question one?', choices: ['wa', 'wb', 'wc', 'wd'], answer: 1, feedback: ['fa', 'Because wb is so.', 'fc', 'fd'] }), IDEA(2, { type: 'num', q: 'The last step', value: 2, tolerance: 0.02, unit: 'mol', choices: [], feedback: [], answer: 0 })],
  whatsFor: 'What it is for.',
  exam: { worked: { question: 'A worked exam question', solution: 'Its solution' }, turn: { question: 'Your turn question', start: 's', check: {} } },
  deeper: [{ heading: 'Deeper heading', text: 'Deeper text' }],
};
function wholeLesson(ws, { fingerprint = null, lesson = WHOLE } = {}) {
  lib.writeJson(L.lessonFile(CODE, CONCEPT, ws), { version: L.VERSION, concept: { id: CONCEPT }, shared: { promptId: L.PROMPT_ID, fingerprint: fingerprint || ctxOf(ws).input.fingerprint, model: OPUS, at: '2026-12-14T00:00:00.000Z', lesson, drawings: {} }, yours: null });
}

test('the small parts of 0.177 open in the chat without a call: each part a section, its first question the section’s', async () => {
  const ws = profile('old-chunks');
  oldChunks(ws);
  assert.deepEqual(Ch.legacyPlan(ctxOf(ws).input).map((r) => r.fingerprint), Object.keys(savedFile(ws).chunks), 'the fingerprints 0.177 saved under');
  const r = await L.open({ ...T, ws });
  await settle();
  assert.equal(calls.length, 0, 'no AI call, no rewrite');
  assert.equal(r.chunked.legacy, true);
  assert.equal(r.chunked.total, 5);
  assert.deepEqual(r.chunked.chunks.map((c) => [c.n, c.total, c.title, c.reading]), [1, 2, 3, 4, 5].map((i) => [i - 1, 5, `Old part ${i}`, `## Old part ${i}\n\nOld part ${i} reading.`]));
  assert.deepEqual(r.chunked.chunks.map((c) => c.checks.length), [1, 1, 1, 1, 1], 'one question a section: the part’s first');
  assert.deepEqual(r.chunked.chunks[0].checks[0], { type: 'mc', q: oldCheck('o1a').q, choices: oldCheck('o1a').choices, answer: 2, accept: [], hint: 'Old hint o1a.', why: 'Old why o1a.' });
  assert.ok(!('exam' in r.chunked) && !('deeper' in r.chunked), 'the extras are not shown');
  // Moving through it and asking about it read the same saved parts; the file is not rewritten.
  const before = JSON.stringify(savedFile(ws).chunks);
  assert.equal((await Ch.at({ ...T, ws, legacy: true }, 3)).chunk.title, 'Old part 4');
  const a = await Ch.askAbout({ ...T, ws, legacy: true }, 1, 'Why?', 0);
  assert.equal(a.answer, 'It shifts because the system undoes part of what was added.');
  assert.deepEqual(calls.map((c) => c.what), ['ask']);
  assert.match(ownOf(calls[0].params), /^<part>\n## Old part 2\n\nOld part 2 reading\.\n<\/part>\n\n<practice_question>\nAn old o2a flask/);
  assert.equal(JSON.stringify(savedFile(ws).chunks), before);
  assert.deepEqual(Object.keys(savedFile(ws).yours.asks), ['legacy:1']);
  assert.deepEqual((await L.open({ ...T, ws })).chunked.asks, { 1: [{ q: 'Why?', a: a.answer }] });
  // Nothing is written ahead or on opening the chapter for a concept that has its older lesson.
  assert.deepEqual(Ch.have(CODE, ctxOf(ws).map, ctxOf(ws).concept, { ws }), { saved: 0, total: 2, legacy: true });
  assert.deepEqual(L.savedFor(CODE, CHAPTER, { ws }), { [CONCEPT]: true });
  // Only some of its parts were ever written (the first, written ahead): the lesson is written as sections now.
  const part = profile('old-chunks-part');
  oldChunks(part, { only: 1 });
  const p = await L.open({ ...T, ws: part });
  assert.ok(!p.chunked.legacy);
  assert.deepEqual(p.chunked.chunks, [null, null]);
  await settle();
  assert.deepEqual(sectionCalls().map((c) => c.part), [1, 2]);
  assert.ok(Object.values(savedFile(part).chunks).every((c) => c.promptId === 'section-2026-12-f'), 'the lone older part is dropped');
  // Offline (or only what is saved): whatever older parts there are still open, even after the files changed.
  const off = profile('old-chunks-off');
  oldChunks(off, { only: 2, stale: true });
  online = false;
  const o = await L.open({ ...T, ws: off });
  assert.deepEqual([o.chunked.legacy, o.chunked.chunks.map((c) => c.title)], [true, ['Old part 1', 'Old part 2']]);
  online = true;
  assert.equal((await L.open({ ...T, ws: off, saved: true })).chunked.legacy, true);
});

test('a whole lesson saved before 0.177 opens in the chat without a call: its ideas are the sections, each idea’s first check its question', async () => {
  const ws = profile('old-whole');
  wholeLesson(ws);
  const r = await L.open({ ...T, ws });
  await settle();
  assert.equal(calls.length, 0, 'no AI call, no rewrite');
  assert.ok(!('lesson' in r), 'the whole-lesson screen is gone: only sections are sent');
  assert.equal(r.chunked.legacy, true);
  assert.deepEqual(r.chunked.chunks.map((c) => [c.n, c.total, c.title]), [[0, 2, 'Idea 1 heading'], [1, 2, 'Idea 2 heading']]);
  // The intro opens the first section; each idea's heading is its title.
  assert.equal(r.chunked.chunks[0].reading, '## Idea 1 heading\n\nThe intro of the whole lesson.\n\nIdea 1 reading text.');
  assert.equal(r.chunked.chunks[1].reading, '## Idea 2 heading\n\nIdea 2 reading text.');
  // The first check is the question: its hint is "another way to see it", its why the check's own line on the answer.
  assert.deepEqual(r.chunked.chunks[0].checks, [{ type: 'mc', q: 'Whole question one?', choices: ['wa', 'wb', 'wc', 'wd'], answer: 1, accept: [], hint: 'Another way to see idea 1.', why: 'Because wb is so.' }]);
  assert.deepEqual(r.chunked.chunks[1].checks, [], 'a number to type is not carried over: the section opens the next');
  // What it's for, the worked example, Your turn and Go deeper are dropped.
  assert.ok(!/What it is for|worked exam question|Your turn|Deeper/.test(JSON.stringify(r)));
  assert.equal(JSON.stringify(lib.readJson(L.lessonFile(CODE, CONCEPT, ws)).shared.lesson), JSON.stringify(WHOLE), 'the saved lesson is not touched');
  assert.equal((await Ch.at({ ...T, ws, legacy: true }, 1)).chunk.title, 'Idea 2 heading');
  assert.equal(calls.length, 0);
  // The concept changes: the new lesson is sections.
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), mapOf([...LINES.slice(0, 4), 'Relate Q to the direction a reaction proceeds']));
  const next = await L.open({ ...T, ws });
  assert.ok(!next.chunked.legacy && !next.lesson);
  await settle();
  assert.deepEqual(sectionCalls().map((c) => c.part), [1, 2]);
  // Offline with the files changed: the whole lesson saved before still opens.
  const off = profile('old-whole-off');
  wholeLesson(off, { fingerprint: 'an-older-fingerprint' });
  online = false;
  const o = await L.open({ ...T, ws: off });
  assert.deepEqual([o.chunked.legacy, o.chunked.total], [true, 2]);
  // The whole-lesson writer is never reached from the app.
  online = true;
  calls = [];
  await L.open({ ...T, ws: profile('never-whole') });
  await settle();
  assert.ok(calls.length > 0 && calls.every((c) => c.what === 'section'));
  assert.equal(L._test.deps.whole(), false);
});

test('offline: saved sections open, nothing is written, and a section not there says lessons need internet', async () => {
  const ws = profile('offline');
  online = false;
  const none = await L.open({ ...T, ws });
  assert.deepEqual([none.error, none.offline], [L.OFFLINE, true]);
  online = true;
  await L.open({ ...T, ws, ahead: 1 });
  await settle();
  online = false;
  calls = [];
  const r = await L.open({ ...T, ws });
  assert.deepEqual(r.chunked.chunks.map((c) => !!c), [true, false]);
  assert.equal((await Ch.at({ ...T, ws }, 0)).chunk.n, 0);
  assert.deepEqual(await Ch.at({ ...T, ws }, 1), { error: L.OFFLINE, offline: true });
  assert.equal((await Ch.askAbout({ ...T, ws }, 0, 'Why?', null)).error, L.OFFLINE);
  assert.equal(calls.length, 0);
  // Only what is saved (no AI on this device): the saved sections, and never a call.
  online = true;
  const saved = await L.open({ ...T, ws, saved: true });
  assert.equal(saved.chunked.chunks.filter(Boolean).length, 1);
  await settle();
  assert.equal(calls.length, 0);
});

// ---------- 8. No "Lesson style", no extras ----------
test('there is no "Lesson style" setting, no whole-lesson switch and no extras: one kind of lesson', () => {
  const s = read('src/lib/settings.ts');
  assert.ok(!s.includes('study.lesson.style') && !s.includes('Lesson style') && !s.includes('Whole lesson'));
  assert.ok(!s.includes('study.notes.offer') && !s.includes('study.lesson.yours'), 'nothing is offered at the end of a lesson any more');
  for (const f of ['electron/scholar/lesson.cjs', 'electron/scholar/ahead.cjs', 'electron/scholar/chunks.cjs']) assert.ok(!read(f).includes('study.lesson.style'), f);
  assert.match(s, /\{ key: 'study\.lesson\.model', label: 'Teaching model', type: 'select', default: 'claude-opus-5-5', advanced: true, options: \[\{ value: 'claude-opus-5-5', label: 'Opus 5\.5 \(most careful\)' \}, \{ value: 'claude-sonnet-5-5', label: 'Sonnet 5\.5 \(faster\)' \}\]/);
  assert.match(s, /\{ key: 'study\.lesson\.askModel', label: 'Model for “Ask about this”', type: 'select', default: 'claude-sonnet-5-5', advanced: true/);
  // The panel's own width, apart from the AI sidebar's: dragged, or set in Advanced.
  assert.match(s, /\{ key: 'study\.teachWidth', label: 'Lesson panel width', type: 'number', default: 0, min: 0, max: 760, step: 10, unit: 'px', advanced: true/);
  assert.match(s, /if \(teachW >= 340\) root\.setProperty\('--teach-w', `\$\{Math\.min\(760, teachW\)\}px`\);\n\s+else root\.removeProperty\('--teach-w'\);/);
  // Exam-style practice and Go deeper are gone, front to back.
  for (const f of ['electron/scholar/chunks.cjs', 'electron/scholar/chunkPrompt.cjs', 'electron/scholar/index.cjs', 'electron/preload.cjs', 'src/lib/api.ts']) assert.ok(!/chunkExtra|lesson-extra|EXAM_SYSTEM|DEEPER_SYSTEM/.test(read(f)), f);
  assert.equal(Ch.extra, undefined);
});

// ---------- 9. The panel ----------
test('the panel is the sidebar’s chat and nothing else: none of the removed parts, classes or labels remain', () => {
  for (const gone of ['src/components/scholar/ChunkLesson.tsx', 'src/lib/chunkSteps.ts', 'src/lib/tutorSteps.ts']) assert.ok(!exists(gone), gone);
  const chat = read('src/components/scholar/TeachChat.tsx');
  const tutor = read('src/components/scholar/Tutor.tsx');
  const css = read('src/styles/teach.css');
  const all = chat + tutor + css;
  // Removed: the step chips, the cards and kickers, the extras, the note step, the footer.
  for (const cls of ['tut-', 'tc-choice', 'tc-letter', 'tc-text', 'ms-side-body', 'ms-side-head']) assert.ok(!all.includes(cls), cls);
  for (const label of ['Show me', 'Go deeper', 'Exam-style practice', 'Exam practice', 'Your note', 'Write a note', 'doesn’t count', 'two questions', 'Worked example', 'Your turn', 'Your questions', 'Another way to see it', 'What it’s for', 'Next part', 'Next idea', 'That’s this idea', 'That’s the lesson', 'Go on without it', 'I don’t know', 'Skip']) assert.ok(!all.includes(label), label);
  assert.doesNotMatch(all, /Part \{|Idea \{| of \{first\.total\}|>\s*Back\s*<|ArrowLeft|ChevronDown/);
  for (const gone of ['NoteStep', 'noteOffered', 'noteGet', 'chunkExtra', 'CheckCard', 'Quoted', 'stepsOf', 'chunkSteps', 'writeExtra', 'writeNote']) assert.ok(!all.includes(gone), gone);
  // Every button in the panel: close, a choice, Continue after two misses, the last one, send, and Try again on an error.
  const buttons = [...chat.matchAll(/<button\b[^>]*className="([^"`]*)"|<button\b[^>]*className=\{`([^`]*)`\}/g)].map((m) => (m[1] || m[2]).replace(/\$\{[^}]*\}/g, '').trim().replace(/\s+/g, ' '));
  assert.deepEqual(buttons.sort(), ['ai-send', 'as-ask-choice', 'btn primary sm teach-go', 'btn sm', 'btn sm', 'btn sm teach-go', 'icon-btn sm', 'icon-btn sm']);
  assert.equal((chat.match(/<button/g) || []).length, buttons.length);
  // It is built from the sidebar's own parts.
  for (const cls of ['className="ai-head as-head"', 'className="ai-list as-list"', 'className="ai-msg assistant"', 'className="ai-msg user"', 'className="ai-bubble"', 'className="ai-msg error"', 'className="ai-composer"', 'className="ai-send"', 'className="ai-resize"', 'className="ai-status"', 'as-ask teach-q', 'className="as-ask-choices"', 'className="ai-md teach-md"']) assert.ok(chat.includes(cls), cls);
  assert.match(chat, /import '\.\.\/\.\.\/styles\/ai\.css';\nimport '\.\.\/\.\.\/styles\/assistant\.css';\nimport '\.\.\/\.\.\/styles\/teach\.css';/);
  // No counter and no chips at the top: the heading is the idea's name and the close button.
  assert.match(chat, /<div className="ai-head as-head">\s+<b>\{name\}<\/b>\s+<button className="icon-btn sm" onClick=\{onClose\} title="Close the lesson">\s+<X size=\{15\} \/>\s+<\/button>\s+<\/div>/);
  // The reading as it arrives, then its question; a miss and two misses are ordinary messages.
  assert.match(chat, /live\[n\]\?\.text \? \(\s+<div className="ai-msg assistant" data-live>\s+<LessonText bare className="ai-md teach-md" text=\{live\[n\]\.text\} \/>/);
  assert.match(chat, /text=\{`\*\*Not quite\.\*\* \$\{q\.hint \|\| NO_HINT\}`\}/);
  assert.match(chat, /text=\{`\*\*The answer is \$\{answerName\(q\)\}\.\*\* \$\{q\.why\}`\}/);
  // Two misses wait for a click: Continue is the only way on, and nothing is timed.
  assert.match(chat, /st\?\.status === 'shown' && n < last && !continued\.includes\(n\) && \(\s+<button className="btn sm teach-go" onClick=\{\(\) => setContinued\(\(x\) => \[\.\.\.x, n\]\)\}>\s+Continue\s+<\/button>/);
  assert.ok(!/setTimeout|setInterval/.test(chat), 'nothing moves on by itself');
  // The chat box: only the student's own question; typing never answers the multiple-choice question.
  assert.match(chat, /placeholder="Ask about this"/);
  assert.match(chat, /if \(el\.tagName === 'TEXTAREA' \|\| el\.tagName === 'INPUT' \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;/);
  assert.match(chat, /api\.scholar\s*\.chunkAt\(id, ct, cur\)/);
  // Its own width: dragged on the left edge, saved apart from the AI sidebar's; double-click fits the window again.
  assert.match(chat, /useSettings\.getState\(\)\.set\(\{ 'study\.teachWidth': Math\.round\(Math\.min\(TEACH_MAX, Math\.max\(TEACH_MIN, startW \+ \(startX - ev\.clientX\)\)\)\) \}\)/);
  assert.match(chat, /onDoubleClick=\{\(\) => useSettings\.getState\(\)\.set\(\{ 'study\.teachWidth': 0 \}\)\}/);
  assert.ok(!chat.includes('ai.sidebarWidth'));
  // One loader for every way Teach me this opens: the class page, a made class, the drawer in Study.
  assert.match(tutor, /<TeachChat key=\{`\$\{key\}\|\$\{tries\}`\} target=\{target\} res=\{res\}/);
  assert.match(read('src/components/scholar/MadeClass.tsx'), /<aside className="ms-side md-side teach-side" aria-label="Lesson" ref=\{ref\}>\s+<Tutor target=/);
  assert.match(read('src/components/scholar/Mastery.tsx'), /<aside className="ms-side teach-side" aria-label="Teach" ref=\{ref\}>\s+<Tutor target=/);
  assert.match(read('src/components/scholar/StudySide.tsx'), /<aside className="st-reading st-side st-tutor teach-side">\s+<Tutor/);
  // The older panel's rules that fought each other are gone with it.
  assert.ok(!read('src/styles/made.css').includes('.md-side .ms-side-body'));
  const old = read('src/styles/tutor.css');
  for (const cls of ['.tut-steps', '.tut-body', '.tut-foot', '.tut-check', '.tut-hint', '.tut-twice', '.tut-ask', '.tut-extras', '.tut-extra', '.tut-deeper', '.tut-fold', 'margin: -12px -14px 0']) assert.ok(!old.includes(cls), cls);
});

test('the panel’s CSS: sidebar text sizes, fluid width, real padding, and nothing that can scroll sideways', () => {
  const css = read('src/styles/teach.css');
  // The sidebar's own text: nothing here sets a size of its own for Kea's messages.
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /\.teach-md[^{]*\{[^}]*font-size/);
  assert.match(read('src/styles/ai.css'), /\.ai-md \{\n  font-size: var\(--ai-font, 13px\);\n  line-height: 1\.6;/);
  // Fluid and resizable, never locked: 340 to 760, never more than 62% of the page; the drawer in Study the same.
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) clamp\(340px, var\(--teach-w, 46cqi\), min\(760px, 62cqi\)\);\n\s+max-width: 1760px;/);
  assert.match(css, /width: clamp\(340px, var\(--teach-w, 46%\), min\(760px, 62%\)\);/);
  // Padding: 16 to 28px, by the panel's own width; no negative margins anywhere.
  assert.match(css, /\.teach-side \{\n  container-type: inline-size;/);
  assert.match(css, /--teach-pad: clamp\(16px, 4cqi, 28px\);/);
  assert.match(css, /\.teach-chat \.ai-list \{\n  padding: 12px var\(--teach-pad\) 16px;\n  gap: 16px;\n  overflow-x: hidden;/);
  assert.doesNotMatch(css, /margin[^;]*:\s*[^;]*-\d/);
  assert.doesNotMatch(css, /white-space: nowrap/);
  // Wrapping: code wraps in place, tables keep to the panel, maths fits, the choices are one to a row.
  assert.match(css, /\.teach-md pre \{\n  max-width: 100%;\n  overflow-x: hidden;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;/);
  assert.match(css, /\.teach-md table \{\n  display: table;\n  table-layout: fixed;\n  width: 100%;/);
  assert.match(css, /\.teach-q \.as-ask-choices \{\n  flex-direction: column;/);
  assert.match(css, /\.teach-q \.as-ask-choice \{\n  display: flex;[^}]*width: 100%;\n  min-height: 40px;\n  padding: 9px 12px;/);
  assert.match(css, /--teach-resize: none;/);
});

// ---------- 10. Written ahead: section 1 ----------
const TODAY = '2026-12-15';
const NOW = () => Date.parse(`${TODAY}T15:00:00Z`);
const day = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
test('a chapter is opened: the first section of each of its concepts is written behind the screen, two at a time', async () => {
  const ws = profile('warm');
  const r = await Ch.warm(CODE, CHAPTER, { ws });
  assert.deepEqual(r, { wrote: 2 });
  assert.deepEqual(sectionCalls().map((c) => [c.part, c.tags.reason]), [[1, 'chapter'], [1, 'chapter']]);
  assert.match(logs.join('\n'), /Chapter opened, CHE1011 Chapter 7: the first section of 2 lessons written ahead\./);
  // Then the first click is instant: section 1 is there, and only section 2 is written.
  const o = await L.open({ ...T, ws });
  assert.equal(o.chunked.chunks[0].title, 'Section 1 title');
  await settle();
  assert.deepEqual(sectionCalls().slice(2).map((c) => c.part), [2]);
  // Again: nothing to write. Offline or switched off: nothing tried. A concept with its older lesson is left alone.
  assert.deepEqual(await Ch.warm(CODE, CHAPTER, { ws }), { wrote: 0 });
  const n = calls.length;
  const ws2 = profile('warm2');
  online = false;
  assert.equal((await Ch.warm(CODE, CHAPTER, { ws: ws2 })).skipped, 'offline');
  online = true;
  settings['scholar.lessonsAhead'] = false;
  assert.equal((await Ch.warm(CODE, CHAPTER, { ws: ws2 })).skipped, 'off');
  assert.equal(calls.length, n);
  settings['scholar.lessonsAhead'] = true;
  oldChunks(ws2);
  assert.deepEqual(await Ch.warm(CODE, CHAPTER, { ws: ws2 }), { wrote: 1 });
  assert.ok(calls.slice(n).every((c) => /Concept: chapter-7--dynamic/.test(textOf(c.params))));
  // Wired where a chapter's ideas are opened.
  assert.match(read('electron/scholar/index.cjs'), /handleApp\(ipcMain, 'scholar:lessonSaved', \(_e, code, chapter\) => \{\n\s+void require\('\.\/chunks\.cjs'\)\.warm\(/);
});

function aheadClass(ws, { weeks = [], tests = [] } = {}) {
  Object.assign(AD, {
    settings: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }),
    online: () => online,
    made: () => false,
    classes: async () => [{ code: CODE, chapters: [{ label: CHAPTER, title: 'Equilibrium' }], weeks, tests }],
    questions: () => ({ active: () => true, current: () => true, ensure: async () => ({}) }),
    log: (line) => logs.push(line),
  });
}
test('written ahead: section 1 of every must-know idea taught this week or next, or on a test in 7 days, reason ahead, the same daily cap', async () => {
  const ws = profile('ahead-week');
  aheadClass(ws, { weeks: [{ from: day(-1), to: null, chapters: [CHAPTER] }] });
  const r = await A.run({ codes: [CODE], ws, now: NOW });
  assert.deepEqual(r.lessons, { wrote: 2, waiting: 0, chunks: 2 });
  assert.deepEqual(sectionCalls().map((c) => [c.part, c.tags.reason, c.tags.feature]), [[1, 'ahead', 'study:lesson-chunk'], [1, 'ahead', 'study:lesson-chunk']]);
  assert.ok(sectionCalls().every((c) => 'share' in c.params), 'the same shared request a student’s own click sends');
  assert.match(logs.join('\n'), /Written ahead: the first section of 2 lessons \(2 sections; this week, next week and tests in the next 7 days\)\./);
  // Nothing twice.
  assert.deepEqual((await A.run({ codes: [CODE], ws, now: NOW })).lessons, { wrote: 0, waiting: 0, chunks: 0 });
  assert.equal(sectionCalls().length, 2);
  // A test in 5 days: section 1 of each idea, no further.
  const ws2 = profile('ahead-test');
  aheadClass(ws2, { tests: [{ date: day(5), title: 'Exam 2', chapters: [CHAPTER] }] });
  calls = [];
  const t = await A.run({ codes: [CODE], ws: ws2, now: NOW });
  assert.deepEqual(t.lessons, { wrote: 2, waiting: 0, chunks: 2 });
  assert.deepEqual(sectionCalls().map((c) => c.part), [1, 1]);
  assert.equal(A.TEST_CHUNKS, 1);
  // A test 10 days away, nothing taught this week: nothing yet. The day's number holds (lessons a day × 4).
  const ws3 = profile('ahead-later');
  aheadClass(ws3, { tests: [{ date: day(10), title: 'Exam 2', chapters: [CHAPTER] }] });
  calls = [];
  assert.deepEqual((await A.run({ codes: [CODE], ws: ws3, now: NOW })).lessons, { wrote: 0, waiting: 0, chunks: 0 });
  aheadClass(ws3, { tests: [{ date: day(5), title: 'Exam 2', chapters: [CHAPTER] }] });
  settings['scholar.lessonsAheadPerDay'] = 1; // 4 sections a day
  lib.writeJson(A._test.dayFile(ws3), { day: TODAY, questions: 0, lessons: 0, chunks: 3 });
  const capped = await A.run({ codes: [CODE], ws: ws3, now: NOW });
  assert.deepEqual(capped.lessons, { wrote: 1, waiting: 1, chunks: 1 });
  assert.match(logs.join('\n'), /1 waits for another day \(at most 4 sections a day/);
  assert.equal(A.CHUNKS_PER_LESSON, 4);
  assert.equal(A.LESSONS_PER_DAY, 15);
  // A concept that has its older lesson (0.177's parts, or a whole lesson) is not written again.
  const ws4 = profile('ahead-old');
  oldChunks(ws4);
  aheadClass(ws4, { weeks: [{ from: day(-1), to: null, chapters: [CHAPTER] }] });
  settings['scholar.lessonsAheadPerDay'] = 15;
  calls = [];
  assert.deepEqual((await A.run({ codes: [CODE], ws: ws4, now: NOW })).lessons, { wrote: 1, waiting: 0, chunks: 1 });
  assert.ok(sectionCalls().every((c) => /Concept: chapter-7--dynamic/.test(textOf(c.params))));
});

// ---------- 11. A class being set up ----------
test('a class being set up: every chapter’s map and every must-know idea’s questions in one run, past the daily numbers, inside a hard bound', async () => {
  const ws = path.join(dir, 'first');
  const CODE2 = 'BIO1112';
  const chapters = Array.from({ length: 30 }, (_x, i) => ({ label: `Chapter ${i + 1}`, title: `T${i + 1}` }));
  let mapped = new Set();
  const fakeMap = (label) => ({ chapter: label, concepts: Array.from({ length: 15 }, (_x, i) => ({ id: `${label}-c${i + 1}`, name: `c${i + 1}` })), mustKnow: Array.from({ length: 15 }, (_x, i) => `${label}-c${i + 1}`) });
  const written = [];
  const current = new Set();
  let open = 0;
  let most = 0;
  let fails = false;
  settings['scholar.lessonsAhead'] = false;
  Object.assign(AD, {
    settings: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }),
    online: () => true,
    made: () => false,
    maps: () => ({ get: (_code, label) => (mapped.has(label) ? fakeMap(label) : null) }),
    classes: async () => [{ code: CODE2, chapters, weeks: [{ from: day(-1), to: null, chapters: ['Chapter 7'] }], tests: [{ date: day(3), title: 'Quiz', chapters: ['Chapter 9'] }] }],
    questions: () => ({
      active: () => true,
      current: (_c, _m, concept) => current.has(concept.id),
      ensure: async (_c, _m, concept, o) => {
        most = Math.max(most, ++open);
        await sleep(1);
        open--;
        if (fails) return { error: 'Kea’s AI couldn’t be reached.' };
        written.push([concept.id, o.reason]);
        current.add(concept.id);
        return { wrote: true };
      },
    }),
    log: (line) => logs.push(line),
  });
  // Asked before the maps are written: no maps yet, so it is being set up, and stays so until its first run ends.
  assert.equal(A.firstRun(CODE2, chapters, { ws }), true);
  assert.equal(lib.readJson(A._test.firstFile(CODE2, ws)).state, 'pending');
  mapped = new Set(chapters.map((c) => c.label)); // (the same check wrote every map: conceptMaps.buildChanged all)
  assert.equal(A.firstRun(CODE2, chapters, { ws }), true);
  // Kea's AI can't be reached: the class stays "being set up" for the next check.
  fails = true;
  const failed = await A.run({ codes: [CODE2], ws, now: NOW });
  assert.equal(failed.first.stopped, true);
  assert.deepEqual(failed.questions, { wrote: 0, waiting: 0 }, 'the daily step isn’t tried after it');
  assert.equal(A.firstRun(CODE2, chapters, { ws }), true);
  fails = false;
  written.length = 0;
  // The run: 450 ideas are stale; 400 is the bound for one class. Not the day's 40.
  const r = await A.run({ codes: [CODE2], ws, now: NOW });
  assert.deepEqual(r.first, { classes: 1, wrote: 400, bounded: true });
  assert.equal(A.FIRST_QUESTIONS, 400);
  assert.equal(most, 2, 'two at a time');
  assert.ok(written.slice(0, 400).every(([, reason]) => reason === 'ahead'));
  // Nearest dates first: this week's chapter, then the quiz's, then the class's own order.
  assert.deepEqual([written[0][0], written[15][0], written[30][0]], ['Chapter 7-c1', 'Chapter 9-c1', 'Chapter 1-c1']);
  assert.match(logs.join('\n'), /Setting up BIO1112: questions written for all 400 must-know ideas of its 30 mapped chapters in this run; the safety bound of 400 ideas a class was reached, so 50 more are written as their chapters come up\./);
  // (The daily step ran after it as usual: nothing in its window was left.)
  assert.deepEqual(r.questions, { wrote: 0, waiting: 0 });
  // After the first run the class is set up: the daily check fills in what changed, by the day's number.
  assert.equal(lib.readJson(A._test.firstFile(CODE2, ws)).state, 'done');
  assert.equal(A.firstRun(CODE2, chapters, { ws }), false);
  for (const id of fakeMap('Chapter 7').mustKnow) current.delete(id);
  for (const id of fakeMap('Chapter 9').mustKnow) current.delete(id);
  settings['scholar.questionsAheadPerDay'] = 20;
  const daily = await A.run({ codes: [CODE2], ws, now: NOW });
  assert.ok(!daily.first);
  assert.deepEqual(daily.questions, { wrote: 20, waiting: 10 });

  // Which classes count: maps for fewer than half the chapters. Half or more, a class the student made, or one whose
  // first run is on record: no.
  const ws2 = path.join(dir, 'first2');
  mapped = new Set(chapters.slice(0, 15).map((c) => c.label));
  assert.equal(A.firstRun(CODE2, chapters, { ws: ws2 }), false);
  assert.equal(lib.readJson(A._test.firstFile(CODE2, ws2), null), null);
  mapped = new Set(chapters.slice(0, 14).map((c) => c.label));
  assert.equal(A.firstRun(CODE2, chapters, { ws: ws2 }), true);
  AD.made = () => true;
  assert.equal(A.firstRun('MYAID101', chapters, { ws: ws2 }), false);
  // The maps of a class being set up: all in one run, past the daily number, at most 60.
  const cm = read('electron/scholar/conceptMaps.cjs');
  assert.match(cm, /const ALL_MAX = 60;/);
  assert.match(cm, /const room = all \? built < ALL_MAX : /);
  assert.equal(A.FIRST_MAPS, 60);
  assert.match(read('electron/scholar/precheck.cjs'), /require\('\.\/ahead\.cjs'\)\.firstRun\(code, mine\.chapters\)/);
});

// ---------- 12. The wiring ----------
test('the chat is wired front to back: the section as it arrives, the chat box’s answer as it is written, an older lesson only read', () => {
  const index = read('electron/scholar/index.cjs');
  assert.match(index, /handleApp\(ipcMain, 'scholar:chunkAt', \(e, id, target, n\) => require\('\.\/chunks\.cjs'\)\.at\(chunkTarget\(target\), Number\(n\) \|\| 0, \(chunk\) => lessonSend\(e, \{ id: String\(id\), chunk \}\)\)\);/);
  assert.match(index, /'scholar:chunkAsk'[^\n]+lessonSend\(e, \{ id: String\(id\), ask: \{ n: Number\(n\) \|\| 0, text \} \}\)/);
  assert.match(index, /\.\.\.\(t\.legacy === true \? \{ legacy: true \} : \{\}\) \};/);
  const preload = read('electron/preload.cjs');
  for (const name of ['chunkAt', 'chunkAsk']) assert.match(preload, new RegExp(`${name}: \\(`));
  const chat = read('src/components/scholar/TeachChat.tsx');
  assert.match(chat, /\.\.\.\(first\?\.legacy \? \{ legacy: true \} : \{\}\)/);
  assert.match(chat, /if \(!ct \|\| cur < 0 \|\| ct\.legacy \|\| !api\.scholar\.chunkAt\) return;/);
  // Desktop only: the phone is not touched (it keeps its short, basic lessons).
  assert.ok(!fs.existsSync(path.join(root, 'src', 'mobile', 'TeachChat.tsx')));
});
