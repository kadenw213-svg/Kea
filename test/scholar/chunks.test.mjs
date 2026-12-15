// Lessons in small chunks (Kea 0.177): electron/scholar/chunks.cjs, chunkPrompt.cjs, src/lib/chunkSteps.ts.
// A chunk is one must-know line of a concept: a short reading shown while it is written, two practice questions that
// don't count and open the next chunk, "Ask about this", and extras only on a click. Also here: what is written ahead
// (ahead.cjs: chunks, and a class being set up).
// The AI is a stand-in that answers each request by what it asks for, a few characters at a time.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { practiceState, chunkSteps, chunkReach, typedRight, chunkVerdict, answerKey } from '../../src/lib/chunkSteps.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-chunks-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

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

// ---------- The fixture class: CHE1011, Chapter 7, a concept with three must-know lines ----------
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
const LINES = ['Predict the direction a reaction shifts when a reactant concentration changes', 'Predict the shift when temperature changes for exothermic reactions', 'Predict the shift when pressure changes for gas reactions'];
function profile(name, lines = LINES) {
  const ws = path.join(dir, name);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', CODE), { recursive: true });
  fs.writeFileSync(path.join(ws, 'data', 'downloads', CODE, 'slides.txt'), SLIDES);
  lib.writeJson(lib.indexFile(CODE, ws), { version: lib.VERSION, updated: null, files: [{ key: 'content:1', title: 'Chapter 7 slides', kind: 'slides', chapter: CHAPTER, url: 'https://learn.school.edu/d2l/le/content/48213/viewContent/991/View', path: `downloads/${CODE}/slides.pptx`, text: `data/downloads/${CODE}/slides.txt`, chars: SLIDES.length }] });
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), mapOf(lines));
  return ws;
}
const T = { code: CODE, chapter: CHAPTER, conceptId: CONCEPT };

// ---------- A chunk that passes every check ----------
const filler = (n, tag) => Array.from({ length: n }, (_x, i) => `${tag}w${i}`).join(' ');
const STATES = ['Adding more reactant makes the reaction shift toward products when concentration changes', 'Raising the temperature makes an exothermic reaction shift toward reactants here', 'Raising the pressure makes a gas reaction shift toward fewer moles'];
const QUOTES = ['reaction shift toward products when concentration changes', 'temperature makes an exothermic reaction shift toward reactants', 'pressure makes a gas reaction shift toward fewer moles'];
const mc = (tag, q) => ({ type: 'mc', q, choices: [`${tag} alpha goes one way`, `${tag} beta goes other way`, `${tag} gamma stays as before`, `${tag} delta stops at once`], answer: 0, accept: [], hint: 'Look at which side of the balance was disturbed.', why: `Because ${tag} undoes part of the disturbance.` });
const goodChunk = (n) => ({
  reading: `${STATES[n - 1]}. ${filler(90, `p${n}r`)}`,
  title: `Part ${n} title`,
  checks: [mc(`p${n}a`, `A p${n}a flask sits at balance and one thing changes; what happens next?`), mc(`p${n}b`, `Which outcome follows for the p${n}b tank after a single disturbance to it?`)],
  meta: { quote: QUOTES[n - 1], general: [], both: false },
});

// ---------- The stand-in for Kea's own AI ----------
let calls;
let reply; // (call) => a JSON object, or a string for a plain-text answer
let pace;
let ended;
const textOf = (params) => params.messages.flatMap((m) => m.content).map((b) => b.text).join('\n');
const partOf = (params) => Number(/Write part (\d+) of/.exec(textOf(params))?.[1] || 0);
const kindOf = (params) => {
  const sys = params.system[0].text;
  return sys === CP.SYSTEM ? (/Kea checked the part/.test(textOf(params)) ? 'revise' : 'chunk') : sys === CP.ASK_SYSTEM ? 'ask' : sys === CP.EXAM_SYSTEM ? 'exam' : sys === CP.DEEPER_SYSTEM ? 'deeper' : sys === LP.SYSTEM ? 'lesson' : 'other';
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
const auto = (call) => (call.what === 'chunk' || call.what === 'revise' ? goodChunk(call.part) : call.what === 'ask' ? 'It shifts because the system undoes part of what was added.' : {});
const real = { ...D };
const realA = { ...AD };
let online;
let logs;
let settings;
beforeEach(() => {
  calls = [];
  reply = auto;
  pace = { chunk: 120, delay: 3 };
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
  for (let i = 0; i < 400 && Ch._test.inflight.size; i++) await sleep(5);
  await sleep(5);
}
const chunkCalls = () => calls.filter((c) => c.what === 'chunk');
const savedFile = (ws) => lib.readJson(Ch.fileOf(CODE, CONCEPT, ws), null);

// ---------- 1. What a chunk is ----------
test('a chunk is one must-know line; a single line gets two chunks only when it has two parts', () => {
  const ws = profile('plan');
  const map = maps.get(CODE, CHAPTER, { ws });
  const ctx = Ch.context(CODE, map, map.concepts[0], ws);
  assert.deepEqual(ctx.plan.map((p) => [p.n, p.id, p.text]), LINES.map((t, i) => [i, `M${i + 1}`, t]));
  assert.equal(new Set(ctx.plan.map((p) => p.fingerprint)).size, 3);
  // One plain line: one chunk. One line that states two things: two, each with its own half.
  const one = profile('plan1', ['Predict the direction a reaction shifts when a reactant concentration changes']);
  const m1 = maps.get(CODE, CHAPTER, { ws: one });
  assert.equal(Ch.context(CODE, m1, m1.concepts[0], one).plan.length, 1);
  const two = profile('plan2', ['Adding a reactant shifts the reaction toward the products; raising the temperature shifts an exothermic reaction toward the reactants']);
  const m2 = maps.get(CODE, CHAPTER, { ws: two });
  const p2 = Ch.context(CODE, m2, m2.concepts[0], two).plan;
  assert.deepEqual(p2.map((p) => p.facet), ['Adding a reactant shifts the reaction toward the products', 'raising the temperature shifts an exothermic reaction toward the reactants']);
  assert.notEqual(p2[0].fingerprint, p2[1].fingerprint);
  // A concept with no line of its own: one chunk, on the concept itself.
  const none = Ch.context(CODE, map, map.concepts[1], ws).plan;
  assert.equal(none.length, 1);
});

// ---------- 2. The request ----------
test('the chunk request: prompt chunk-2026-12-e, the shared material first and cached, strict, structured with reading first, Opus 5.5 at the lesson’s effort', async () => {
  const ws = profile('request');
  const r = await L.open({ ...T, ws });
  assert.equal(r.chunked.total, 3);
  await settle();
  const [c1, c2] = chunkCalls();
  assert.equal(CP.PROMPT_ID, 'chunk-2026-12-e');
  assert.equal(c1.kind, 'teach');
  assert.equal(c1.tags.feature, 'study:lesson-chunk');
  assert.deepEqual(c1.opts, { headers: { 'x-kea-strict-model': '1' } });
  const p = c1.params;
  // (Opus 5.5 won the blind test of 2026-12-15; chunks are written ahead and one ahead, so its speed stays hidden.)
  assert.equal(p.model, OPUS);
  assert.deepEqual(p.thinking, { type: 'adaptive' });
  assert.equal(p.output_config.effort, 'medium');
  assert.deepEqual(Object.keys(p.output_config.format.schema.properties.meta.properties), ['quote', 'general', 'both']);
  assert.equal(p.output_config.format.type, 'json_schema');
  // (Reading first: structured output keeps the schema's property order, and the reading is what shows first.)
  assert.deepEqual(Object.keys(p.output_config.format.schema.properties), ['reading', 'title', 'checks', 'meta']);
  assert.deepEqual(p.output_config.format.schema.required, ['reading', 'title', 'checks', 'meta']);
  assert.ok(p.max_tokens <= 8000, 'a small answer');
  for (const k of ['temperature', 'top_p', 'top_k', 'tools', 'tool_choice']) assert.ok(!(k in p), k);
  assert.equal(p.messages.length, 1, 'no prefilled answer');
  assert.equal(p.messages[0].role, 'user');
  assert.deepEqual(p.system[0].cache_control, { type: 'ephemeral' });
  // The shared part first, with the cache mark; then this chunk's own line and the titles before it.
  const [shared, own] = p.messages[0].content;
  assert.deepEqual(shared.cache_control, { type: 'ephemeral' });
  assert.ok(!own.cache_control);
  for (const line of LINES) assert.ok(shared.text.includes(line), 'every line of the concept, so the chunk stays in its lane');
  assert.match(shared.text, /Concept: chapter-7--le-chatelier-s-principle: Le Chatelier’s principle/);
  assert.match(shared.text, /Reading depth: medium/);
  assert.match(shared.text, /How this class tests: Multiple choice/);
  assert.match(shared.text, /--- Chapter 7 slides \(slides\) ---\nEquilibrium slides\./);
  assert.match(own.text, /^Write part 1 of 3\.\nIts line: \[M1\] Predict the direction a reaction shifts/);
  assert.match(own.text, /none: this is the first part/);
  // Chunk 2 reads the same first part from the cache, and names the chunk before it by title.
  const [shared2, own2] = c2.params.messages[0].content;
  assert.equal(shared2.text, shared.text);
  assert.deepEqual(c2.params.system, p.system);
  assert.match(own2.text, /^Write part 2 of 3\.\nIts line: \[M2\]/);
  assert.match(own2.text, /Parts already written \(by title\):\n1\. Part 1 title/);
  // Shared with the class per chunk: the concept and the chunk are in the key.
  assert.deepEqual(Object.keys(p.share), ['classKey', 'conceptId', 'promptId', 'fingerprint']);
  assert.equal(p.share.conceptId, `${CONCEPT}:chunk-1`);
  assert.equal(c2.params.share.conceptId, `${CONCEPT}:chunk-2`);
  assert.equal(p.share.promptId, 'chunk-2026-12-e');
  assert.match(p.share.classKey, /^[0-9a-f]{32}$/);
  assert.match(p.share.fingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual(p.share.fingerprint, c2.params.share.fingerprint);
  // (The Kea account's lesson store takes any prompt id and concept id of these shapes: docs/protocol.md.)
  assert.match(p.share.conceptId, /^[a-z0-9._:-]{1,160}$/);
  assert.match(p.share.promptId, /^[a-z0-9._:-]{1,60}$/);
  // The prompt keeps the lesson's rules that still apply.
  for (const rule of [/Stay in your lane/, /not its mirror image/, /"simply", "obviously", "just", "easy"/, /Define every term/, /"reading": first/, /exactly 2 practice questions/]) assert.match(CP.SYSTEM, rule);
});

test('the chunk request is the same, byte for byte, for two students of the class; the teaching model is the setting’s', async () => {
  const a = profile('student-a');
  const b = profile('student-b');
  await L.open({ ...T, ws: a });
  await settle();
  await L.open({ ...T, ws: b });
  await settle();
  const all = chunkCalls();
  assert.equal(all.length, 4);
  assert.equal(JSON.stringify(all[0].params), JSON.stringify(all[2].params));
  assert.equal(JSON.stringify(all[1].params), JSON.stringify(all[3].params));
  assert.ok(!JSON.stringify(all[0].params).includes(dir.replace(/\\/g, '\\\\')), 'nothing of this PC');
  // A class the student made, or an account server without the store: no share.
  D.features = async () => ['aiRelay'];
  const c = profile('student-c');
  await L.open({ ...T, ws: c });
  await settle();
  assert.ok(!('share' in chunkCalls()[4].params));
  // Sonnet 5.5 from Settings ("Teaching model"): at low effort, the fastest. Ask about this has its own setting.
  settings['study.lesson.model'] = SONNET;
  settings['study.lesson.askModel'] = OPUS;
  const d = profile('student-d');
  await L.open({ ...T, ws: d });
  await settle();
  const o = chunkCalls()[6].params;
  assert.equal(o.model, SONNET);
  assert.equal(o.output_config.effort, 'low');
  assert.equal(Ch.CHUNK_MODEL, OPUS);
  assert.equal(Ch.ASK_MODEL, SONNET);
  assert.deepEqual([Ch.MODEL_SETTING, Ch.ASK_MODEL_SETTING], ['study.lesson.model', 'study.lesson.askModel']);
});

// ---------- 3. Fast ----------
test('the reading reaches the tutor while the answer is still being written; the practice questions only once checked', async () => {
  const ws = profile('stream');
  pace = { chunk: 40, delay: 3 };
  const events = [];
  const r = await L.open({ ...T, ws }, () => {}, (p) => events.push({ ...JSON.parse(JSON.stringify(p)), ended }));
  // Opening resolves at once, with nothing made up in the chunk's place: the first chunk is on its way.
  assert.equal(calls.length <= 1, true);
  assert.deepEqual(r.chunked.chunks, [null, null, null]);
  assert.equal(r.concept.name, 'Le Chatelier’s principle');
  const got = await Ch.at({ ...T, ws }, 0, (ev) => events.push({ chunk: JSON.parse(JSON.stringify(ev)), ended, joined: true }));
  assert.equal(got.chunk.title, 'Part 1 title');
  const mine = events.filter((e) => e.chunk?.n === 0 && !e.joined);
  const early = mine.filter((e) => e.chunk.streaming);
  assert.ok(early.length >= 3, `the reading arrived in ${early.length} pieces`);
  assert.equal(early[0].ended, 0, 'the first words before the answer ended');
  assert.ok(early[0].chunk.reading.length < 120 && STATES[0].startsWith(early[0].chunk.reading.slice(0, 20)), early[0].chunk.reading);
  for (let i = 1; i < early.length; i++) assert.ok(early[i].chunk.reading.startsWith(early[i - 1].chunk.reading), 'only ever more of the same reading');
  assert.ok(early.every((e) => !('checks' in e.chunk) && !e.chunk.chunk), 'no practice question before it is checked');
  assert.ok(early.some((e) => e.chunk.done), 'the tutor is told when the reading is whole');
  const last = mine[mine.length - 1];
  assert.equal(last.chunk.chunk.checks.length, 2);
  assert.equal(last.chunk.chunk.reading, goodChunk(1).reading);
  // (A second listener on a chunk being written gets it from where it stands.)
  assert.ok(events.some((e) => e.joined));
  // What the owner checks in the log: how long until the first words.
  assert.match(logs.join('\n'), /Chunk CHE1011 chapter-7--le-chatelier-s-principle part 1\/3 \(claude-opus-5-5\): first text after \d+\.\ds, reading after \d+\.\ds, practice ready after \d+\.\ds\./);
  await settle();
});

test('partialReading: only whole words of the reading, whatever the pieces, and nothing guessed', () => {
  const chunk = { reading: 'A "quoted" word, a \\ slash and a line\nbreak with é and $x^2$.', title: 't', checks: [], meta: {} };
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

test('always one chunk ahead, never further', async () => {
  const ws = profile('ahead-one');
  await L.open({ ...T, ws });
  await settle();
  // On chunk 1: chunks 1 and 2 are written, chunk 3 is not.
  assert.deepEqual(chunkCalls().map((c) => c.part), [1, 2]);
  assert.equal(Object.keys(savedFile(ws).chunks).length, 2);
  // Opening it again, or staying on chunk 1, writes nothing more.
  const again = await L.open({ ...T, ws });
  assert.deepEqual(again.chunked.chunks.map((c) => c?.title || null), ['Part 1 title', 'Part 2 title', null]);
  await Ch.at({ ...T, ws }, 0);
  await settle();
  assert.equal(chunkCalls().length, 2);
  // Moving to chunk 2 writes chunk 3 behind it.
  const two = await Ch.at({ ...T, ws }, 1);
  assert.equal(two.chunk.n, 1);
  await settle();
  assert.deepEqual(chunkCalls().map((c) => c.part), [1, 2, 3]);
  await Ch.at({ ...T, ws }, 2);
  await settle();
  assert.equal(chunkCalls().length, 3);
  // A chunk asked for twice while it is written is one call.
  const ws2 = profile('ahead-one-b');
  await Promise.all([Ch.at({ ...T, ws: ws2 }, 0), Ch.at({ ...T, ws: ws2 }, 0), L.open({ ...T, ws: ws2 })]);
  await settle();
  assert.deepEqual(chunkCalls().slice(3).map((c) => c.part), [1, 2]);
});

test('a changed line rewrites only its own chunk', async () => {
  const ws = profile('changed');
  await L.open({ ...T, ws });
  await Ch.at({ ...T, ws }, 1);
  await settle();
  assert.equal(chunkCalls().length, 3);
  const before = savedFile(ws);
  const lines = [...LINES];
  lines[1] = 'Predict the shift when temperature changes for endothermic and exothermic reactions';
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), mapOf(lines));
  const r = await L.open({ ...T, ws });
  assert.deepEqual(r.chunked.chunks.map((c) => !!c), [true, false, true]);
  await settle();
  // (On chunk 1, the one after it is written behind it: that is the changed one. Chunk 3 is not written again.)
  await Ch.at({ ...T, ws }, 1);
  await Ch.at({ ...T, ws }, 2);
  await settle();
  assert.deepEqual(chunkCalls().slice(3).map((c) => c.part), [2]);
  const now = savedFile(ws);
  const fp = (f) => Object.values(f.chunks).map((c) => [c.line, c.at]);
  assert.deepEqual(fp(now).filter(([l]) => l !== lines[1]), fp(before).filter(([l]) => l !== LINES[1]), 'the other chunks are the ones saved before');
  assert.equal(Object.keys(now.chunks).length, 3, 'the old chunk of the changed line is gone');
});

// ---------- 4. The checks ----------
test('each chunk is checked by itself; a failing chunk is revised once, with no share key', async () => {
  const ws = profile('revise');
  const bad = goodChunk(1);
  bad.reading = `${STATES[0]}. It is just easy.`; // too short, and banned words
  bad.checks[0].choices[0] = 'p1a alpha goes one way and this answer runs far longer than the others do';
  const map = maps.get(CODE, CHAPTER, { ws });
  const row = Ch.context(CODE, map, map.concepts[0], ws).plan[0];
  const rules = Ch.check(Ch.repair(bad, row), { row, depth: 'medium' }).map((f) => f.rule);
  for (const rule of ['K2', 'L23', 'Q8']) assert.ok(rules.includes(rule), `${rule} in ${rules}`);
  assert.deepEqual(Ch.check(Ch.repair(goodChunk(1), row), { row, depth: 'medium' }), []);
  // A quote that isn't in the reading, a hint that gives the answer, a second question that mirrors the first.
  const sly = goodChunk(1);
  sly.meta.quote = 'words that are not anywhere in this reading at all';
  sly.checks[0].hint = 'It is the one where p1a alpha goes one way.';
  sly.checks[1].q = sly.checks[0].q;
  const slyRules = Ch.check(Ch.repair(sly, row), { row, depth: 'medium' });
  for (const rule of ['L9', 'K5', 'Q11']) assert.ok(slyRules.some((f) => f.rule === rule), `${rule} in ${slyRules.map((f) => f.rule)}`);
  assert.equal(slyRules.find((f) => f.rule === 'Q11').where, 'check:1');
  // A hint may not use the words only the answer has, nor point at the answer by its place.
  const hinted = (hint) => {
    const c = goodChunk(1);
    c.checks[0].hint = hint;
    return Ch.check(Ch.repair(c, row), { row, depth: 'medium' }).filter((f) => f.rule === 'K5');
  };
  assert.match(hinted('Think about what alpha would do here.')[0].line, /the hint uses the answer's own words \("alpha"\)/);
  assert.match(hinted('Check the first of the four points again.')[0].line, /points at the answer by its place \("first of the"\)/);
  assert.deepEqual(hinted('Look at which side of the balance was disturbed.'), []);
  assert.equal(hinted('Think about what alpha would do here.')[0].kind, 'SOFT');
  // The answer written in its own question is a hard rule, for a blank and for multiple choice.
  const given = goodChunk(1);
  given.checks[0] = { type: 'blank', q: 'Adding a reactant shifts it toward the products, so it shifts toward the ____.', choices: [], answer: 0, accept: ['products'], hint: 'Look at the side that was added to.', why: 'It undoes part of the change.' };
  given.checks[1].q = 'A p1b tank is disturbed and p1b alpha goes one way; which outcome follows for it?';
  const k6 = Ch.check(Ch.repair(given, row), { row, depth: 'medium' }).filter((f) => f.rule === 'K6');
  assert.deepEqual(k6.map((f) => [f.kind, f.where]), [['BLOCK', 'check:0'], ['BLOCK', 'check:1']]);
  assert.match(k6[0].line, /is written in the question itself\. Reword the sentence so the blank is not given away, or make it multiple choice\./);
  for (const rule of [/never uses the answer's own words/, /"the first of the four points"/, /The answer is never written in its own question/, /every synonym or other form of it the reading itself uses or supports/, /make it "mc"/, /the two questions test different ideas of the line, the student answers both, and meta "both" is true/]) assert.match(CP.SYSTEM, rule);

  reply = (call) => (call.what === 'chunk' && call.part === 1 ? bad : goodChunk(call.part));
  // Shown live (a student is watching it arrive): soft failures cost no second call; the chunk is kept and logged.
  const live = profile('revise-live');
  await L.open({ ...T, ws: live }, () => {}, () => {});
  await settle();
  assert.deepEqual(calls.filter((c) => c.part === 1).map((c) => c.what), ['chunk']);
  const kept = Object.values(savedFile(live).chunks).find((c) => c.line === LINES[0]);
  assert.equal(kept.revised, false);
  assert.ok(kept.soft.some((l) => l.startsWith('K2')) && logs.some((l) => /part 1 .*kept with K2/.test(l)));
  // The quote check alone never asks for a revision, watched or not.
  const quote = profile('revise-quote');
  reply = (call) => (call.part === 1 ? { ...goodChunk(1), meta: { quote: 'words that are not anywhere in this reading at all', general: [], both: false } } : goodChunk(call.part));
  calls = [];
  await L.open({ ...T, ws: quote });
  await settle();
  assert.deepEqual(calls.filter((c) => c.part === 1).map((c) => c.what), ['chunk']);
  assert.ok(Object.values(savedFile(quote).chunks).find((c) => c.line === LINES[0]).soft.some((l) => l.startsWith('L9')));
  // Written with nobody waiting (ahead, or behind the chunk being read): one revision.
  reply = (call) => (call.what === 'chunk' && call.part === 1 ? bad : goodChunk(call.part));
  calls = [];
  const events = [];
  await L.open({ ...T, ws, ahead: true });
  events.push({ n: 0, chunk: (await Ch.at({ ...T, ws }, 0)).chunk });
  await settle();
  const mine = calls.filter((c) => c.part === 1);
  assert.deepEqual(mine.map((c) => c.what), ['chunk', 'revise']);
  assert.ok('share' in mine[0].params && !('share' in mine[1].params), 'the revision is this student’s own call');
  assert.match(mine[1].tags.reason, /^ahead:revision:/);
  assert.equal(mine[1].params.messages[0].content.length, 3);
  assert.equal(mine[1].params.messages[0].content[0].text, mine[0].params.messages[0].content[0].text, 'the same first part, read from the cache');
  assert.match(mine[1].params.messages[0].content[2].text, /Problems:\n- K2: the reading is \d+ words/);
  // What is shown and saved is the revised chunk, in the reading's place.
  const final = events.filter((e) => e.n === 0 && e.chunk).pop();
  assert.equal(final.chunk.reading, goodChunk(1).reading);
  const saved = Object.values(savedFile(ws).chunks).find((c) => c.line === LINES[0]);
  assert.equal(saved.revised, true);
  assert.deepEqual(saved.soft, []);
  assert.equal(calls.filter((c) => c.part === 2).length, 1, 'a chunk that passes costs one call');
  assert.match(read('electron/scholar/chunks.cjs'), /if \(hard \|\| \(softOnes && !watched\(\)\)\) \{/);
});

test('a practice question that still breaks a hard rule is left out; a reading that can’t be kept is not saved', async () => {
  const ws = profile('blocked');
  const three = goodChunk(1);
  three.checks[1].choices = ['p1b one', 'p1b two', 'p1b three']; // never four choices, even after the revision
  reply = (call) => (call.part === 1 ? three : goodChunk(call.part));
  await L.open({ ...T, ws });
  const r = await Ch.at({ ...T, ws }, 0);
  assert.equal(r.chunk.checks.length, 1, 'the reading and the good question stay');
  assert.match(logs.join('\n'), /part 1 .*a practice question left out, Q5/);
  await settle();
  // A question whose answer is in its own stem goes the same way; a hint that still gives the answer is not shown.
  const ws3 = profile('blocked3');
  const sly = goodChunk(1);
  sly.checks[0].q = 'A p1a flask is disturbed and p1a alpha goes one way; what happens to it next?';
  sly.checks[1].hint = 'Think about what alpha would do here.';
  reply = (call) => (call.part === 1 ? sly : goodChunk(call.part));
  calls = [];
  await L.open({ ...T, ws: ws3 });
  const kept = await Ch.at({ ...T, ws: ws3 }, 0);
  assert.deepEqual(kept.chunk.checks.map((c) => [c.q.slice(0, 12), c.hint]), [['Which outcom', '']]);
  assert.equal(calls.filter((c) => c.part === 1 && c.what === 'revise').length, 1, 'asked for once, in the one revision');
  assert.match(calls.find((c) => c.part === 1 && c.what === 'revise').params.messages[0].content[2].text, /- K6: practice question 1: its answer \("p1a alpha goes one way"\) is written in the question itself/);
  await settle();
  // No reading at all: nothing is saved, and the tutor is told plainly.
  const ws2 = profile('blocked2');
  reply = () => ({ ...goodChunk(1), reading: '' });
  await L.open({ ...T, ws: ws2 });
  const none = await Ch.at({ ...T, ws: ws2 }, 0);
  assert.equal(none.error, Ch.NOT_WRITTEN);
  assert.equal(savedFile(ws2), null);
  await settle();
});

// ---------- 5. Practice that opens the next chunk, and never counts ----------
test('practice: right opens the next chunk; a miss shows the hint and the second question; two misses show the answer and go on', () => {
  const c = { n: 0, total: 2, line: 'l', title: 't', reading: 'r', checks: goodChunk(1).checks };
  // A one-idea line. Not answered: the first question only, nothing open.
  const view = (st) => [st.open, st.shown, st.hints, st.retry, st.reveal, st.current, st.twice];
  assert.deepEqual(view(practiceState(c, {})), [false, [0], [], [], [], 0, false]);
  // Right, or Show me: on to the next chunk, the answer and its why showing.
  assert.deepEqual(view(practiceState(c, { '0:0': { picked: 0 } })), [true, [0], [], [], [0], null, false]);
  assert.equal(practiceState(c, { '0:0': { shown: true } }).open, true);
  // A miss: the hint, then the second question; the first answer is not shown yet.
  assert.deepEqual(view(practiceState(c, { '0:0': { picked: 2 } })), [false, [0, 1], [0], [], [], 1, false]);
  // The second right: open. The second missed too: the answer shows and the lesson goes on.
  assert.deepEqual(view(practiceState(c, { '0:0': { picked: 2 }, '0:1': { picked: 0 } })), [true, [0, 1], [0], [], [0, 1], null, false]);
  assert.deepEqual(view(practiceState(c, { '0:0': { picked: 2 }, '0:1': { picked: 3 } })), [true, [0, 1], [0], [], [0, 1], null, true]);

  // A line with two testable ideas: both questions are answered, each with its own hint and one more try.
  const two = { ...c, both: true };
  assert.deepEqual([answerKey(0, 1), answerKey(0, 1, true)], ['0:1', '0:1:2']);
  assert.deepEqual(view(practiceState(two, {})), [false, [0], [], [], [], 0, false]);
  // Right on the first: the second question opens, not the next chunk.
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 0 } })), [false, [0, 1], [], [], [0], 1, false]);
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 0 }, '0:1': { picked: 0 } })), [true, [0, 1], [], [], [0, 1], null, false]);
  // A miss: that question's hint and one more try at it; the other question waits.
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 2 } })), [false, [0], [0], [0], [], 0, false]);
  // The second try right: on to the second question. Missed again: its answer shows, and on to the second question.
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 2 }, '0:0:2': { picked: 0 } })), [false, [0, 1], [0], [0], [0], 1, false]);
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 2 }, '0:0:2': { picked: 3 } })), [false, [0, 1], [0], [0], [0], 1, true]);
  // The second question the same way; then the next chunk opens. Show me is never a miss.
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 0 }, '0:1': { picked: 1 } })), [false, [0, 1], [1], [1], [0], 1, false]);
  assert.deepEqual(view(practiceState(two, { '0:0': { picked: 0 }, '0:1': { picked: 1 }, '0:1:2': { picked: 2 } })), [true, [0, 1], [1], [1], [0, 1], null, true]);
  assert.deepEqual(view(practiceState(two, { '0:0': { shown: true }, '0:1': { shown: true } })), [true, [0, 1], [], [], [0, 1], null, false]);
  // (With one of the two kept back or left out, it is a one-question chunk again.)
  assert.equal(practiceState(two, { '0:1': { picked: 0 } }, ['0:0']).open, true);
  // A chunk with one question, or with a question kept back: nobody is trapped.
  const one = { ...c, checks: c.checks.slice(0, 1) };
  assert.deepEqual([practiceState(one, { '0:0': { picked: 1 } }).open, practiceState(one, { '0:0': { picked: 1 } }).reveal], [true, [0]]);
  assert.equal(practiceState(c, {}, ['0:0']).current, 1);
  assert.equal(practiceState(c, {}, ['0:0', '0:1']).open, true);
  // A typed answer: the wordings it takes, case and articles aside; a number within 1%.
  const blank = { type: 'blank', q: 'The reaction shifts toward the ____.', choices: [], answer: 0, accept: ['products', 'the product side', '2.50 mol'], hint: 'h', why: 'w' };
  for (const ok of ['Products', ' the products. ', 'product side', '2.5 mol', '2.50 MOL', '2.51 mol']) assert.equal(typedRight(blank, ok), true, ok);
  for (const no of ['reactants', '', '3 mol', '2.5 g', '2.5']) assert.equal(typedRight(blank, no), false, no);
  assert.equal(chunkVerdict(blank, { typed: 'reactants' }), 'missed');
  // The steps: a chunk is never passed before its practice, nor before it is written.
  const steps = chunkSteps(2, { note: true });
  assert.deepEqual(steps.map((s) => s.kind), ['chunk', 'chunk', 'note', 'end']);
  const c2 = { ...c, n: 1 };
  assert.equal(chunkReach(steps, [c, c2], {}), 0);
  assert.equal(chunkReach(steps, [c, null], { '0:0': { picked: 0 } }), 1);
  assert.equal(chunkReach(steps, [c, c2], { '0:0': { picked: 0 }, '1:0': { shown: true } }), 3);
  assert.equal(chunkReach(steps, [two, c2], { '0:0': { picked: 0 } }), 0, 'both questions before the next chunk');
  assert.equal(chunkReach(steps, [c, null], { '0:0': { picked: 0 } }, [], [1]), 3, 'a chunk that couldn’t be written can be passed');
});

test('practice never counts: nothing in a chunked lesson records an answer or touches what is learned', () => {
  const screen = read('src/components/scholar/ChunkLesson.tsx');
  assert.match(screen, /Practice · doesn’t count/);
  for (const call of ['studyAttempt', 'questionCountRight', 'lessonMissed', 'conceptStates', 'onMissedTwice', 'studyAnswer']) assert.ok(!screen.includes(call), call);
  const steps = read('src/lib/chunkSteps.ts');
  assert.ok(!/api\b|ipc/i.test(steps.replace(/\/\/.*$/gm, '')), 'the steps are plain rules');
  const main = read('electron/scholar/chunks.cjs');
  for (const mod of ["require('./study.cjs')", "require('./conceptStates.cjs')", 'saveLesson', 'studyAttempt']) assert.ok(!main.includes(mod), mod);
  // (The chunk's answers stay in the tutor: the main process is never sent one, apart from which question is in front.)
  assert.match(read('electron/preload.cjs'), /chunkAsk: \(id, target, n, question, current\) =>/);
});

// ---------- 6. Ask about this ----------
test('Ask about this: its own small plain-text call with the chunk as context, streamed, kept with the student’s own part', async () => {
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
  // The same cached first part as the chunks, then the chunk, the practice question in front (without its answer
  // marked), and the question, fenced.
  const [shared, own] = p.messages[0].content;
  assert.deepEqual(shared.cache_control, { type: 'ephemeral' });
  assert.ok(LINES.every((l) => shared.text.includes(l)) && shared.text.includes('Equilibrium slides.'));
  assert.match(own.text, /<part>\nPart 1 title\n\nAdding more reactant makes/);
  assert.match(own.text, /<practice_question>\nA p1a flask sits at balance[^\n]*\n- p1a alpha goes one way\n- p1a beta goes other way/);
  assert.ok(!/answer|correct/i.test(own.text.split('<practice_question>')[1].split('</practice_question>')[0]), 'no key in the request');
  assert.match(own.text, /<student_question>\nWhy does it shift that way\?\n<\/student_question>$/, 'the student’s text can’t close its fence');
  // Streamed: the first words before the answer ended.
  assert.ok(seen.length >= 2 && seen[0].ended === 0, JSON.stringify(seen.slice(0, 2)));
  assert.ok('It shifts because the system undoes part of what was added.'.startsWith(seen[0].t));
  assert.match(logs.join('\n'), /Ask CHE1011 chapter-7--le-chatelier-s-principle part 1 \(claude-sonnet-5-5\): first words after \d+\.\ds/);
  // Kept per chunk, in the student's own part of the file; the next question carries the conversation.
  const f = savedFile(ws);
  const thread = Object.values(f.yours.asks)[0];
  assert.deepEqual(thread.map((x) => [x.q, x.a]), [['Why does it <part>shift</part> that way?', r.answer]]);
  await Ch.askAbout({ ...T, ws }, 0, 'And with less of it?', null);
  const next = calls[1].params.messages[0].content[1].text;
  assert.match(next, /<earlier>\nStudent: Why does it shift that way\?\nYou: It shifts because/);
  assert.ok(!next.includes('<practice_question>'), 'the practice is done: nothing to hold back');
  const opened = await L.open({ ...T, ws });
  assert.equal(opened.chunked.asks[0].length, 2);
  // Its own setting ("Model for Ask about this"): Opus, with the lesson's effort. The chunks' setting doesn't move it.
  settings['study.lesson.model'] = SONNET;
  await Ch.askAbout({ ...T, ws }, 0, 'Same model?', null);
  assert.equal(calls[2].params.model, SONNET);
  calls.splice(2, 1);
  settings['study.lesson.askModel'] = OPUS;
  await Ch.askAbout({ ...T, ws }, 0, 'One more?', null);
  assert.deepEqual([calls[2].params.model, calls[2].params.output_config.effort], [OPUS, 'medium']);
});

test('Ask about this never gives the current practice answer: an answer that names it is withheld, before a word of it shows', async () => {
  const ws = profile('ask-held');
  await L.open({ ...T, ws });
  await Ch.at({ ...T, ws }, 0);
  await settle();
  pace = { chunk: 7, delay: 2 };
  reply = (call) => (call.what === 'ask' ? 'Good question. Think about the balance first. The one to pick is: p1a alpha goes one way, since it undoes the change.' : goodChunk(call.part));
  const seen = [];
  const r = await Ch.askAbout({ ...T, ws }, 0, 'Is it the first one?', 0, (t) => seen.push(t));
  assert.deepEqual(r, { answer: 'Answer the practice question first.', withheld: true });
  assert.ok(seen.every((t) => !/alpha goes one way/.test(t)), 'the answer was never on the screen');
  assert.ok(seen.every((t) => !/p1a alpha goes one$/.test(t)));
  const thread = Object.values(savedFile(ws).yours.asks)[0];
  assert.deepEqual([thread[0].a, thread[0].withheld], ['Answer the practice question first.', true]);
  assert.match(logs.join('\n'), /withheld, it named the practice answer/);
  // The same words once the practice is done are fine; so is the second question's answer while the first is current.
  const after = await Ch.askAbout({ ...T, ws }, 0, 'So it was the first one?', null);
  assert.match(after.answer, /p1a alpha goes one way/);
  assert.ok(!calls[calls.length - 1].params.messages[0].content[1].text.includes('Answer the practice question first.'), 'a withheld answer is not carried on');
  // The rule itself: an answer's own words, unless the reading already shows them.
  const c = goodChunk(1).checks[0];
  assert.equal(Ch.reveals('Maybe p1a alpha goes one way.', c, 'the reading'), 'p1a alpha goes one way');
  assert.equal(Ch.reveals('Maybe p1a beta goes other way.', c, 'the reading'), '');
  const blank = { type: 'blank', q: 'It shifts toward the ____.', choices: [], answer: 0, accept: ['products', 'product side'], hint: '', why: '' };
  assert.equal(Ch.reveals('Toward the products.', blank, 'A reading about equilibrium.'), 'products');
  assert.equal(Ch.reveals('Toward the products.', blank, 'A reading that says products already.'), '');
  assert.equal(Ch.reveals('Anything.', null, ''), '');
});

// ---------- 7. Extras only on a click ----------
const WORKED = { question: 'A sealed flask holds a gas mixture at balance. More of one starting gas is pumped in. What happens?\nA. It shifts toward the products\nB. It shifts toward the starting gases\nC. Nothing changes at all\nD. The reaction stops for good', solution: `Recognise it as a disturbance to a balance. ${filler(60, 'ws')}` };
const TURN = { question: 'A warm tank holds a heat-releasing reaction at balance and is heated further. What happens?\nA. zeta moves left\nB. zeta moves right\nC. zeta holds still\nD. zeta halts fully', start: `Heat counts as something the reaction gives out. ${filler(25, 'ts')}`, check: { type: 'mc', q: 'The last step: which way does it move?', choices: ['zeta moves left', 'zeta moves right', 'zeta holds still', 'zeta halts fully'], answer: 0, feedback: ['It undoes part of the added heat.', 'That would hold if heat were taken in.', 'That would hold if nothing was added.', 'That would hold if the balance broke.'], value: 0, tolerance: 0, unit: '', calc: '', right: '', miss: '' } };
test('exam-style practice and Go deeper are written only when asked for, once, as study:lesson-extra', async () => {
  const ws = profile('extras');
  reply = (call) => (call.what === 'exam' ? { worked: WORKED, turn: TURN } : call.what === 'deeper' ? { deeper: [{ heading: 'Why it works underneath', text: filler(90, 'd1') }, { heading: 'Where the rule breaks down', text: filler(90, 'd2') }] } : auto(call));
  const r = await L.open({ ...T, ws });
  assert.deepEqual([r.chunked.exam, r.chunked.deeper], [null, null]);
  for (const n of [0, 1, 2]) await Ch.at({ ...T, ws }, n);
  await settle();
  assert.deepEqual([...new Set(calls.map((c) => c.what))], ['chunk'], 'the whole walk writes chunks only');
  const exam = await Ch.extra({ ...T, ws }, 'exam');
  assert.equal(exam.exam.worked.question, WORKED.question);
  assert.equal(exam.exam.turn.check.answer, 0);
  const c = calls[calls.length - 1];
  assert.deepEqual([c.what, c.tags.feature, c.tags.reason, c.kind], ['exam', 'study:lesson-extra', 'exam', 'teach']);
  assert.ok(!('share' in c.params));
  assert.equal(c.params.output_config.format.type, 'json_schema');
  const [shared, own] = c.params.messages[0].content;
  assert.deepEqual(shared.cache_control, { type: 'ephemeral' });
  assert.match(own.text, /The lesson's parts:\n\n1\. Part 1 title\nAdding more reactant/);
  const deeper = await Ch.extra({ ...T, ws }, 'deeper');
  assert.deepEqual(deeper.deeper.map((d) => d.heading), ['Why it works underneath', 'Where the rule breaks down']);
  assert.equal(calls[calls.length - 1].tags.reason, 'deeper');
  // Kept: asking again, or opening the lesson again, costs nothing.
  const n = calls.length;
  await Ch.extra({ ...T, ws }, 'exam');
  await Ch.extra({ ...T, ws }, 'deeper');
  const again = await L.open({ ...T, ws });
  assert.equal(calls.length, n);
  assert.equal(again.chunked.exam.turn.question, TURN.question);
  assert.equal(again.chunked.deeper.length, 2);
  // The screen: both wait behind a button at the end.
  const screen = read('src/components/scholar/ChunkLesson.tsx');
  assert.match(screen, /onClick=\{\(\) => writeExtra\('exam'\)\}>\s*\{[^}]*\} Exam-style practice/);
  assert.match(screen, /onClick=\{\(\) => writeExtra\('deeper'\)\}>\s*\{[^}]*\} Go deeper/);
  assert.equal((screen.match(/chunkExtra\(/g) || []).length, 1, 'only from writeExtra');
});

// ---------- 8. Old lessons, the setting, offline ----------
const wholeLesson = (ws) => {
  const map = maps.get(CODE, CHAPTER, { ws });
  lib.writeJson(L.lessonFile(CODE, CONCEPT, ws), { version: L.VERSION, concept: { id: CONCEPT }, shared: { promptId: L.PROMPT_ID, fingerprint: L.inputsFor(CODE, map, map.concepts[0], { ws }).fingerprint, model: OPUS, at: '2026-12-14T00:00:00.000Z', lesson: { title: 'The whole lesson', intro: 'i', ideas: [], whatsFor: 'w', exam: { worked: {}, turn: {} }, deeper: [] }, drawings: {} }, yours: null });
};
test('a whole lesson saved before still opens as it was, until the concept changes; new lessons are chunked', async () => {
  const ws = profile('old');
  wholeLesson(ws);
  const r = await L.open({ ...T, ws });
  assert.equal(r.lesson.title, 'The whole lesson');
  assert.ok(!r.chunked);
  await settle();
  assert.equal(calls.length, 0, 'no rewrite cost');
  assert.deepEqual(L.savedFor(CODE, CHAPTER, { ws }), { [CONCEPT]: true });
  // The concept changes: the new lesson is chunks.
  lib.writeJson(maps.mapFile(CODE, CHAPTER, ws), mapOf([...LINES.slice(0, 2), 'Predict the shift when volume changes for gas reactions']));
  const next = await L.open({ ...T, ws });
  assert.ok(next.chunked && !next.lesson);
  await settle();
  assert.deepEqual(chunkCalls().map((c) => c.part), [1, 2]);
  // A concept with chunks only still counts as having a lesson saved.
  const ws2 = profile('old2');
  await L.open({ ...T, ws: ws2 });
  await settle();
  assert.deepEqual(L.savedFor(CODE, CHAPTER, { ws: ws2 }), { [CONCEPT]: true });
});

test('Lesson style in Advanced: "whole lesson" writes the lesson as before; "chunks" is the default', async () => {
  const ws = profile('style');
  settings['study.lesson.style'] = 'whole';
  reply = () => ({});
  await L.open({ ...T, ws });
  await settle();
  assert.deepEqual(calls.map((c) => c.what).slice(0, 1), ['lesson']);
  assert.equal(calls[0].params.model, OPUS);
  assert.equal(calls[0].tags.feature, 'study:lesson');
  assert.ok(calls.every((c) => c.what !== 'chunk'));
  const s = read('src/lib/settings.ts');
  assert.match(s, /\{ key: 'study\.lesson\.style', label: 'Lesson style', type: 'select', default: 'chunks', advanced: true, options: \[\{ value: 'chunks', label: '[^']+' \}, \{ value: 'whole', label: 'Whole lesson' \}\]/);
  assert.match(s, /\{ key: 'study\.lesson\.model', label: 'Teaching model', type: 'select', default: 'claude-opus-5-5', advanced: true, options: \[\{ value: 'claude-opus-5-5', label: 'Opus 5\.5 \(most careful\)' \}, \{ value: 'claude-sonnet-5-5', label: 'Sonnet 5\.5 \(faster\)' \}\]/);
  assert.match(s, /\{ key: 'study\.lesson\.askModel', label: 'Model for “Ask about this”', type: 'select', default: 'claude-sonnet-5-5', advanced: true/);
});

test('offline: saved chunks open, nothing is written, and a chunk not there says lessons need internet', async () => {
  const ws = profile('offline');
  online = false;
  const none = await L.open({ ...T, ws });
  assert.deepEqual([none.error, none.offline], [L.OFFLINE, true]);
  online = true;
  await L.open({ ...T, ws });
  await settle();
  online = false;
  calls = [];
  const r = await L.open({ ...T, ws });
  assert.deepEqual(r.chunked.chunks.map((c) => !!c), [true, true, false]);
  assert.equal((await Ch.at({ ...T, ws }, 1)).chunk.n, 1);
  assert.deepEqual(await Ch.at({ ...T, ws }, 2), { error: L.OFFLINE, offline: true });
  assert.equal((await Ch.askAbout({ ...T, ws }, 0, 'Why?', null)).error, L.OFFLINE);
  assert.equal((await Ch.extra({ ...T, ws }, 'exam')).error, L.OFFLINE);
  assert.equal(calls.length, 0);
  // Only what is saved (no AI on this device): the saved chunks, and never a call.
  online = true;
  const saved = await L.open({ ...T, ws, saved: true });
  assert.equal(saved.chunked.chunks.filter(Boolean).length, 2);
  await settle();
  assert.equal(calls.length, 0);
});

// ---------- 9. Written ahead ----------
const TODAY = '2026-12-15';
const NOW = () => Date.parse(`${TODAY}T15:00:00Z`);
const day = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
test('a chapter is opened: the first chunk of each of its concepts is written behind the screen, two at a time', async () => {
  const ws = profile('warm');
  let open = 0;
  let most = 0;
  const inner = reply;
  reply = (call) => {
    most = Math.max(most, ++open);
    setTimeout(() => open--, 0);
    return inner(call);
  };
  // (The second concept has no line of its own: its one chunk is on the concept itself.)
  reply = (call) => (call.part === 1 && /Concept: chapter-7--dynamic/.test(textOf(call.params)) ? { ...goodChunk(1), reading: `Forward and reverse rates are equal in a dynamic equilibrium here. ${filler(90, 'dq')}`, meta: { quote: 'Forward and reverse rates are equal in a dynamic equilibrium', general: [] } } : auto(call));
  const r = await Ch.warm(CODE, CHAPTER, { ws });
  assert.deepEqual(r, { wrote: 2 });
  assert.deepEqual(chunkCalls().map((c) => [c.part, c.tags.reason]), [[1, 'chapter'], [1, 'chapter']]);
  assert.match(logs.join('\n'), /Chapter opened, CHE1011 Chapter 7: the first part of 2 lessons written ahead\./);
  // Then the first click is instant: chunk 1 is there, and only chunk 2 is written.
  const o = await L.open({ ...T, ws });
  assert.equal(o.chunked.chunks[0].title, 'Part 1 title');
  await settle();
  assert.deepEqual(chunkCalls().slice(2).map((c) => c.part), [2]);
  // Again: nothing to write. Offline, switched off, or whole lessons: nothing tried.
  assert.deepEqual(await Ch.warm(CODE, CHAPTER, { ws }), { wrote: 0 });
  const n = calls.length;
  const ws2 = profile('warm2');
  online = false;
  assert.equal((await Ch.warm(CODE, CHAPTER, { ws: ws2 })).skipped, 'offline');
  online = true;
  settings['scholar.lessonsAhead'] = false;
  assert.equal((await Ch.warm(CODE, CHAPTER, { ws: ws2 })).skipped, 'off');
  settings['scholar.lessonsAhead'] = true;
  settings['study.lesson.style'] = 'whole';
  assert.equal((await Ch.warm(CODE, CHAPTER, { ws: ws2 })).skipped, 'off');
  assert.equal(calls.length, n);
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
test('written ahead: the first chunk of every must-know idea taught this week or next, the first two for a test in 7 days, reason ahead', async () => {
  const ws = profile('ahead-week');
  aheadClass(ws, { weeks: [{ from: day(-1), to: null, chapters: [CHAPTER] }] });
  reply = (call) => (/Concept: chapter-7--dynamic/.test(textOf(call.params)) ? { ...goodChunk(1), reading: `Forward and reverse rates are equal in a dynamic equilibrium here. ${filler(90, 'dq')}`, meta: { quote: 'Forward and reverse rates are equal in a dynamic equilibrium', general: [] } } : auto(call));
  const r = await A.run({ codes: [CODE], ws, now: NOW });
  assert.deepEqual(r.lessons, { wrote: 2, waiting: 0, chunks: 2 });
  assert.deepEqual(chunkCalls().map((c) => [c.part, c.tags.reason, c.tags.feature]), [[1, 'ahead', 'study:lesson-chunk'], [1, 'ahead', 'study:lesson-chunk']]);
  assert.ok(chunkCalls().every((c) => 'share' in c.params), 'the same shared request a student’s own click sends');
  assert.match(logs.join('\n'), /Written ahead: the first part of 2 lessons \(2 parts; this week, next week and tests in the next 7 days\)\./);
  // Nothing twice.
  assert.deepEqual((await A.run({ codes: [CODE], ws, now: NOW })).lessons, { wrote: 0, waiting: 0, chunks: 0 });
  assert.equal(chunkCalls().length, 2);
  // A test in 5 days: the first two chunks of each idea that has two.
  const ws2 = profile('ahead-test');
  aheadClass(ws2, { tests: [{ date: day(5), title: 'Exam 2', chapters: [CHAPTER] }] });
  calls = [];
  const t = await A.run({ codes: [CODE], ws: ws2, now: NOW });
  assert.deepEqual(t.lessons, { wrote: 2, waiting: 0, chunks: 3 });
  assert.deepEqual(chunkCalls().map((c) => c.part).sort(), [1, 1, 2]);
  assert.ok(chunkCalls().every((c) => c.tags.reason === 'ahead'));
  // A test 10 days away, nothing taught this week: nothing yet. The day's number holds (lessons a day × 4 parts).
  const ws3 = profile('ahead-later');
  aheadClass(ws3, { tests: [{ date: day(10), title: 'Exam 2', chapters: [CHAPTER] }] });
  calls = [];
  assert.deepEqual((await A.run({ codes: [CODE], ws: ws3, now: NOW })).lessons, { wrote: 0, waiting: 0, chunks: 0 });
  aheadClass(ws3, { tests: [{ date: day(5), title: 'Exam 2', chapters: [CHAPTER] }] });
  settings['scholar.lessonsAheadPerDay'] = 0.5; // 2 parts today
  settings['scholar.lessonsAheadPerDay'] = 1; // 4 parts a day
  lib.writeJson(A._test.dayFile(ws3), { day: TODAY, questions: 0, lessons: 0, chunks: 2 });
  const capped = await A.run({ codes: [CODE], ws: ws3, now: NOW });
  assert.deepEqual(capped.lessons, { wrote: 1, waiting: 1, chunks: 2 });
  assert.match(logs.join('\n'), /1 waits for another day \(at most 4 parts a day/);
  assert.equal(A.CHUNKS_PER_LESSON, 4);
});

// ---------- 10. A class being set up ----------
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

// ---------- 11. The tutor ----------
test('the tutor is wired for chunks: the reading as it arrives, the waiting line only after it, Ask about this, and the label', () => {
  const tutor = read('src/components/scholar/Tutor.tsx');
  assert.match(tutor, /if \(res\?\.chunked && res\.concept\)\s+return \(\s+<LessonEnvContext\.Provider value=\{DESKTOP_LESSON_ENV\}>\s+<ChunkLesson /);
  const screen = read('src/components/scholar/ChunkLesson.tsx');
  // The reading shows while it is written; nothing made up stands in for it before.
  assert.match(screen, /live\[n\]\?\.text \? \(\s+<LessonText className="tc-text tut-live" text=\{live\[n\]\.text\} \/>/);
  assert.match(screen, /!chunk && !errs\[n\] && live\[n\]\?\.done && \(\s+<p className="muted small tut-practice-wait" role="status">\s+<span className="dot-pulse" \/> Writing your practice question…/);
  assert.match(screen, /placeholder="Ask about this"/);
  assert.match(screen, /api\.scholar\s*\.chunkAt\(id, ct, n\)/);
  assert.match(screen, /\.chunkAsk\(id, ct, n, q, st\?\.current \?\? null\)/);
  assert.match(screen, /That’s two misses, so the answer is shown above\./);
  // Both questions of a two-idea line: a second try at the same question, its first answer crossed out.
  assert.match(screen, /const again = st\.retry\.includes\(i\);\n\s+const key = answerKey\(n, i, again\);/);
  assert.match(screen, /tried=\{again \? answers\[answerKey\(n, i\)\] : undefined\}/);
  const index = read('electron/scholar/index.cjs');
  assert.match(index, /handleApp\(ipcMain, 'scholar:chunkAt', \(e, id, target, n\) => require\('\.\/chunks\.cjs'\)\.at\(chunkTarget\(target\), Number\(n\) \|\| 0, \(chunk\) => lessonSend\(e, \{ id: String\(id\), chunk \}\)\)\);/);
  assert.match(index, /'scholar:chunkAsk'[^\n]+lessonSend\(e, \{ id: String\(id\), ask: \{ n: Number\(n\) \|\| 0, text \} \}\)/);
  const preload = read('electron/preload.cjs');
  for (const name of ['chunkAt', 'chunkAsk', 'chunkExtra']) assert.match(preload, new RegExp(`${name}: \\(`));
  // Desktop only: the phone is not touched (it keeps its short, basic lessons).
  assert.ok(!fs.existsSync(path.join(root, 'src', 'mobile', 'ChunkLesson.tsx')));
});
