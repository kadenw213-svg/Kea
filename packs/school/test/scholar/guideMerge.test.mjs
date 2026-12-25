// A new or replaced study guide only ADDS to a chapter (the owner, 2026-12-25: "i just want the new curriculum from
// the study guide added to the existing curriculum and count it as unlearned"). conceptMaps.cjs keepOld, with the
// states of conceptStates.cjs on top. No real AI is ever called: a stand-in answers.
// Run: node --test packs/school/test/scholar/guideMerge.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-guidemerge-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const lib = require('../../main/library.cjs');
const maps = require('../../main/conceptMaps.cjs');
const Q = require('../../main/questions.cjs');
const C = require('../../main/conceptStates.cjs');
const AI = require('../../../../electron/core/engine/aiCall.cjs');
const MT = maps._test;
const QD = Q._test.deps;

// ---------- A fixture class: one chapter, one study guide (and room for more of the teacher's lists) ----------
const CODE = 'BIO1010';
const CH = 'Chapter 7';
const CHAPTERS = [{ label: CH, title: 'Membranes' }, { label: 'Chapter 8', title: 'Energy' }];
const OSMOSIS = 'Explain how osmosis moves water across a membrane';
const TRANSPORT = 'Compare passive and active transport';
const MOSAIC = 'Describe the fluid mosaic model of the membrane';
const TONICITY = 'Define tonicity and name its three kinds';
const PUMP = 'Explain how the sodium potassium pump works';
const GUIDE = 'Ch 7 Study Guide.txt';
let wsN = 0;
const rel = (n) => `data/downloads/${CODE}/library/Content/${n}`;
const rec = (n, kind, chapter = CH) => ({ key: `content:${n}`, source: 'content', module: ['Content'], title: n.replace(/\.txt$/, ''), kind, chapter, path: rel(n), text: rel(n), chars: 100, stamp: 's1' });
/** Write (or write again) one of the class's files, as the daily check does when the teacher posts or changes it. */
function put(ws, n, lines, kind = 'study guide', chapter = CH) {
  fs.mkdirSync(path.dirname(path.join(ws, rel(n))), { recursive: true });
  fs.writeFileSync(path.join(ws, rel(n)), lines.join('\n'));
  const idx = lib.readJson(lib.indexFile(CODE, ws), null) || { version: 1, files: [] };
  const at = idx.files.findIndex((f) => f.key === `content:${n}`);
  const next = { ...rec(n, kind, chapter), stamp: `s${++wsN}-${Math.random()}` };
  if (at < 0) idx.files.push(next);
  else idx.files[at] = next;
  lib.writeJson(lib.indexFile(CODE, ws), idx);
}
function fixture(guide) {
  const ws = path.join(dir, `ws${++wsN}`);
  put(ws, GUIDE, guide);
  return ws;
}

// ---------- A stand-in for the AI ----------
let calls;
let logs;
let store;
let mapReply;
const msgOf = (json) => ({ content: [{ type: 'text', text: JSON.stringify(json) }], stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 } });
const clientFor = (which) => async (kind, tags) => ({
  client: { beta: { messages: { stream: (params) => (calls.push({ which, kind, tags, params }), { on: () => {}, finalMessage: async () => msgOf((which === 'map' ? mapReply : autoQ)(params)), response: { headers: { get: (h) => (h === 'x-kea-model' ? 'claude-opus-5-5' : null) } } }) } } },
});
const textOf = (params) => params.messages[0].content.map((b) => b.text).join('\n\n');
const mLines = (params) => [...(/<must_know>\n([\s\S]*?)\n<\/must_know>/.exec(textOf(params))?.[1] || '').matchAll(/^(m\d+) \[[^\]]*\] (.*)$/gm)].map((m) => ({ id: m[1], text: m[2] }));
const concept = (i, name, covers, id = '') => ({ ref: `c${i}`, id, name, gist: `What ${name} says.`, mustKnow: true, covers, sources: [], prereqs: [], subchapter: '', examples: [] });
/** One idea per line, named by the line's first words, and no id copied: Kea has to match each to its old self. */
const autoMap = (params) => ({ concepts: mLines(params).map((l, i) => concept(i + 1, l.text.split(/\s+/).slice(0, 5).join(' '), [l.id])), notIdeas: [] });
let seed = 0;
const blank = { choices: [], answer: 0, answers: [], pairs: [], text: '', accept: [], value: 0, tolerance: 0, unit: '', calc: '', working: [] };
const mcq = (line, tag = `zq${++seed}`) => ({ ...blank, line, type: 'mc', q: `Which ${tag}a ${tag}b ${tag}c ${tag}d result follows the ${tag}e change?`, choices: [`${tag} moves toward one`, `It holds ${tag} at two`, `Nothing of ${tag} is three`, `The ${tag} stops at four`], answer: 0, why: `Because ${tag} says so in the class material.` });
const autoQ = (params) => {
  const text = textOf(params);
  const only = /Write only the questions? for ([^\n]*?) now/i.exec(text);
  let ids = [...text.matchAll(/^\[(M\d+)\] /gm)].map((m) => m[1]);
  if (only) ids = ids.filter((id) => new RegExp(`\\b${id}\\b`).test(only[1]));
  return { questions: ids.map((id) => mcq(id)) };
};
const get = () => ({ get: (k, d) => (k in store ? store[k] : d), set: (o) => Object.assign(store, o) });
beforeEach(() => {
  calls = [];
  logs = [];
  store = {};
  mapReply = autoMap;
  const shared = { settings: get, online: () => true, route: () => 'kea', explainKea: (err) => ({ error: String(err?.message || err), code: err?.code || 'kea' }), follower: () => false, log: (l) => logs.push(l) };
  Object.assign(MT.deps, { ...shared, features: async () => ['aiRelay', 'strictModel', 'conceptMap'], keaClient: clientFor('map'), madeOutline: () => null, tally: () => {} });
  Object.assign(QD, { ...shared, keaClient: clientFor('q'), testQuestions: () => [], made: () => false, tally: () => {} });
  Q._test.checked.clear();
  Q._test.asked.clear();
  Object.assign(C._test.deps, { made: () => null, testQuestions: () => [] });
  Object.assign(AI._test.deps, { settings: get, explainKea: (err) => ({ error: String(err?.message || err), code: err?.code || 'kea' }) });
  AI._test.resetSalt();
});

const build = async (ws, tests = []) => (await maps.build(CODE, CH, { ws, chapters: CHAPTERS, tests })).map;
/** Write the questions of every idea of the map (only what is new or reworded costs a call). */
const write = async (ws, map) => {
  for (const c of map.concepts) await Q.ensure(CODE, map, c, { ws });
};
const questions = (ws, c) => (lib.readJson(Q.questionFile(CODE, c.id, ws), null)?.questions || []).filter((q) => !q.spare && !q.retired);
/** Every question of these ideas answered right in a quiz, without help: what makes an idea Mastered. */
const quizRight = (ws, ideas, n = 1) => ({ at: new Date(Date.UTC(2026, 11, n)).toISOString(), sid: `quiz-${n}`, items: ideas.flatMap((c) => questions(ws, c).map((q) => [q.id, true])) });
const bar = (ws, rows) => C.forClass(CODE, { ws, attempts: { [`stream-${CODE}`]: rows } }).chapters[CH];
const stateOf = (b, map, re) => b.concepts.find((x) => x.id === ideaOf(map, re).id)?.state;
const lineOf = (map, re) => map.lines.find((l) => re.test(l.text));
const ideaOf = (map, re) => map.concepts.find((c) => (map.covers[c.id] || []).includes(lineOf(map, re)?.id));
/** A chapter studied to the end: its map, its questions, and all of it Mastered. */
async function mastered(guide) {
  const ws = fixture(guide);
  const map = await build(ws);
  await write(ws, map);
  const rows = [quizRight(ws, map.concepts)];
  assert.deepEqual(bar(ws, rows).counts, { m: guide.length, l: 0, x: 0, n: 0 }, 'everything Mastered to begin with');
  return { ws, map, rows };
}

// =====================================================================================================================

test('a new study guide beside the old one adds its topics: nothing old goes, the new ones are Not started, the bar falls by their share', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, TRANSPORT, MOSAIC]);
  // The teacher posts an exam review with one line the chapter already has and two it doesn't.
  put(ws, 'Ch 7 Exam Review.txt', [OSMOSIS, TONICITY, PUMP], 'review sheet');
  const second = await build(ws);
  await write(ws, second);
  assert.deepEqual(first.concepts.map((c) => c.id).filter((id) => !second.concepts.some((c) => c.id === id)), [], 'every old idea is still there, under its id');
  assert.deepEqual(first.lines.map((l) => l.id).filter((id) => !second.lines.some((l) => l.id === id)), [], 'and every old line');
  assert.equal(second.concepts.length, 5, 'three old ideas and two new ones (the repeated line is not a new idea)');
  assert.ok(!second.dropped, 'nothing is hidden');
  const b = bar(ws, rows);
  assert.deepEqual(b.counts, { m: 3, l: 0, x: 0, n: 2 }, 'the bar: 3 of 3 Mastered became 3 of 5');
  for (const re of [/osmosis/, /passive/, /mosaic/]) assert.equal(stateOf(b, second, re), 'm', `${re}: an old topic keeps its state`);
  for (const re of [/tonicity/, /pump/]) assert.equal(stateOf(b, second, re), 'n', `${re}: a topic new from the guide is Not started`);
});

test('a replaced study guide removes nothing: the topics it no longer lists stay, with their questions and what was earned', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, TRANSPORT, MOSAIC]);
  const before = Object.fromEntries(first.concepts.map((c) => [c.id, questions(ws, c)]));
  // The teacher replaces the guide: the same file, two of its three lines gone, two new ones.
  put(ws, GUIDE, [OSMOSIS, TONICITY, PUMP]);
  const second = await build(ws);
  assert.deepEqual(second.concepts.map((c) => c.name.split(' ').slice(0, 2).join(' ')), ['Explain how', 'Compare passive', 'Describe the', 'Define tonicity', 'Explain how'], 'the old ideas keep their places; the new ones follow');
  for (const c of first.concepts) {
    assert.ok(second.concepts.some((x) => x.id === c.id), `${c.name}: still an idea of the chapter`);
    assert.ok(second.mustKnow.includes(c.id), `${c.name}: still must-know`);
    assert.deepEqual(second.covers[c.id], first.covers[c.id], `${c.name}: covers the same line`);
  }
  assert.ok(!second.dropped, 'nothing is hidden');
  assert.ok(lineOf(second, /passive/).kept && lineOf(second, /mosaic/).kept && !lineOf(second, /osmosis/).kept, 'the lines the guide no longer has are marked kept');
  assert.ok(logs.some((l) => /1 line unchanged, 0 reworded, 2 new; 2 lines the teacher's lists no longer have kept \(2 ideas with them\); 0 ideas no longer listed/.test(l)), logs.join('\n'));
  // Their questions are not written again, and not one is lost.
  const n = calls.length;
  for (const c of first.concepts) {
    const now = second.concepts.find((x) => x.id === c.id);
    assert.equal(Q.current(CODE, second, now, { ws }), true, `${c.name}: its questions are still current`);
    assert.equal((await Q.ensure(CODE, second, now, { ws })).wrote, false);
    assert.deepEqual(questions(ws, now), before[c.id], `${c.name}: the same questions`);
  }
  assert.equal(calls.length, n, 'no AI call for what was kept');
  await write(ws, second);
  const b = bar(ws, rows);
  assert.deepEqual(b.counts, { m: 3, l: 0, x: 0, n: 2 }, 'the bar: 3 of 3 Mastered became 3 of 5, by the share that is new');
  assert.equal(stateOf(b, second, /tonicity/), 'n');
  assert.equal(stateOf(b, second, /pump/), 'n');
  // A new topic is Learning after practice, and Mastered only from a quiz, like any other.
  const fresh = [ideaOf(second, /tonicity/)];
  const practice = { ...quizRight(ws, fresh, 2), sid: 'p-2' };
  assert.equal(stateOf(bar(ws, [...rows, practice]), second, /tonicity/), 'l', 'right in practice: Learning, never Mastered');
  assert.equal(stateOf(bar(ws, [...rows, practice, quizRight(ws, fresh, 3)]), second, /tonicity/), 'm');
});

test('what was kept stays kept: the next check changes nothing, and a line the teacher lists again is an ordinary line', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, TRANSPORT]);
  put(ws, GUIDE, [OSMOSIS, TONICITY]);
  const second = await build(ws);
  const since = lineOf(second, /passive/).kept;
  assert.ok(since);
  // Another change to the guide, weeks later: the kept line is still there, kept since the same day.
  put(ws, GUIDE, [OSMOSIS, TONICITY, PUMP]);
  const third = await build(ws);
  assert.equal(lineOf(third, /passive/).kept, since);
  assert.ok(third.concepts.some((c) => c.id === ideaOf(first, /passive/).id));
  await write(ws, third);
  assert.deepEqual(bar(ws, rows).counts, { m: 2, l: 0, x: 0, n: 2 });
  // The teacher puts the line back.
  put(ws, GUIDE, [OSMOSIS, TRANSPORT, TONICITY, PUMP]);
  const fourth = await build(ws);
  assert.equal(lineOf(fourth, /passive/).id, lineOf(first, /passive/).id);
  assert.ok(!lineOf(fourth, /passive/).kept);
  assert.equal(fourth.lines.filter((l) => /passive/.test(l.text)).length, 1, 'listed once');
  assert.equal(stateOf(bar(ws, rows), fourth, /passive/), 'm');
});

test('a matched topic keeps its state: the same line, and the same line reworded; a line whose content clearly changed is a new one', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, MOSAIC]);
  // Osmosis as it was; the mosaic line reworded (most of the same topic words).
  put(ws, GUIDE, [OSMOSIS, 'Describe the fluid mosaic model of the cell membrane and its parts']);
  const second = await build(ws);
  assert.equal(second.concepts.length, 2);
  assert.equal(lineOf(second, /mosaic/).id, lineOf(first, /mosaic/).id, 'reworded: the same line');
  assert.equal(ideaOf(second, /mosaic/).id, ideaOf(first, /mosaic/).id);
  await write(ws, second);
  const b = bar(ws, rows);
  assert.equal(stateOf(b, second, /osmosis/), 'm');
  assert.equal(stateOf(b, second, /mosaic/), 'm', 'what was earned on the line stays with it');
  // Now the mosaic line is replaced by one about something else: a new topic, and the old one is kept beside it.
  put(ws, GUIDE, [OSMOSIS, 'Name the proteins that carry glucose across the membrane']);
  const third = await build(ws);
  await write(ws, third);
  assert.equal(third.concepts.length, 3);
  assert.notEqual(lineOf(third, /glucose/).id, lineOf(first, /mosaic/).id);
  const b3 = bar(ws, rows);
  assert.deepEqual(b3.counts, { m: 2, l: 0, x: 0, n: 1 });
  assert.equal(stateOf(b3, third, /glucose/), 'n');
  assert.equal(stateOf(b3, third, /mosaic/), 'm');
});

test('an idea that gains a new line from the guide is no longer Mastered until that line is right in a quiz; its old line keeps what it earned', async () => {
  const ws = fixture([OSMOSIS, TRANSPORT]);
  // (The stand-in keeps one idea for the whole chapter, as the AI does with close lines.)
  mapReply = (params) => ({ concepts: [concept(1, 'Movement across membranes', mLines(params).map((l) => l.id))], notIdeas: [] });
  const first = await build(ws);
  await write(ws, first);
  const rows = [quizRight(ws, first.concepts)];
  assert.deepEqual(bar(ws, rows).counts, { m: 1, l: 0, x: 0, n: 0 });
  put(ws, GUIDE, [OSMOSIS, TONICITY]);
  const second = await build(ws);
  assert.equal(second.concepts.length, 1);
  assert.equal(second.concepts[0].id, first.concepts[0].id);
  assert.equal(second.covers[second.concepts[0].id].length, 3, 'the line that stayed, the new one, and the one the guide no longer has');
  await write(ws, second);
  assert.equal(questions(ws, second.concepts[0]).length, 3);
  assert.deepEqual(bar(ws, rows).counts, { m: 0, l: 1, x: 0, n: 0 }, 'Learning: one of its lines is new');
  const fresh = questions(ws, second.concepts[0]).filter((q) => q.line === lineOf(second, /tonicity/).id);
  const quiz = { at: new Date(Date.UTC(2026, 11, 9)).toISOString(), sid: 'quiz-9', items: fresh.map((q) => [q.id, true]) };
  assert.deepEqual(bar(ws, [...rows, quiz]).counts, { m: 1, l: 0, x: 0, n: 0 }, 'Mastered again with only the new line answered: the old lines kept theirs');
});

test('still taken off the list (hidden, progress kept): the teacher said it is not on the test; its file is another chapter’s now; its lines were put under other ideas', async () => {
  // 1. Not on the test.
  {
    const { ws, map: first } = await mastered([OSMOSIS, TRANSPORT]);
    put(ws, GUIDE, [OSMOSIS, 'Passive and active transport will not be on the test']);
    const second = await build(ws);
    const gone = ideaOf(first, /passive/);
    assert.ok(!second.concepts.some((c) => c.id === gone.id), 'not on the test: not kept');
    assert.equal(second.dropped[gone.id].name, gone.name);
  }
  // 2. The file was another chapter's all along (the class's chapters were sorted out).
  {
    const { ws, map: first } = await mastered([OSMOSIS]);
    put(ws, 'Energy objectives.txt', ['State the first law of thermodynamics'], 'objectives');
    const second = await build(ws);
    assert.equal(second.concepts.length, 2);
    put(ws, 'Energy objectives.txt', ['State the first law of thermodynamics'], 'objectives', 'Chapter 8');
    const third = await build(ws);
    assert.deepEqual(third.concepts.map((c) => c.id), first.concepts.map((c) => c.id), 'the line left with its file');
    assert.ok(third.dropped[ideaOf(second, /thermodynamics/).id]);
  }
  // 3. Regrouped: both lines are still listed, under one idea now.
  {
    const { ws, map: first } = await mastered([OSMOSIS, TRANSPORT]);
    put(ws, GUIDE, [OSMOSIS, TRANSPORT, TONICITY]);
    mapReply = (params) => ({ concepts: [concept(1, 'Movement across membranes', mLines(params).map((l) => l.id))], notIdeas: [] });
    const second = await build(ws);
    assert.equal(second.concepts.length, 1);
    assert.equal(second.lines.length, 3, 'no line is listed twice');
    assert.ok(first.concepts.some((c) => c.id === second.concepts[0].id), 'the idea is one of the old two');
    assert.equal(Object.keys(second.dropped).length, 1, 'the other is hidden: its line is under the first');
  }
});

test('keepOld by itself: lines from a test follow the test; an idea with no line left to keep is not brought back; prerequisites that are gone are dropped', () => {
  const line = (id, text, from = 'study guide', source = 'Ch 7 Study Guide') => ({ id, text, from, source });
  const idea = (id, prereqs = []) => ({ id, name: id, mustKnow: true, sources: [], prereqs });
  const prev = {
    concepts: [idea('a'), idea('b', ['a', 'x']), idea('focus'), idea('moved'), idea('c', ['b'])],
    mustKnow: ['a', 'b', 'focus', 'moved'],
    lines: [line('l1', OSMOSIS), line('l2', TRANSPORT), line('l3', 'Know the Nernst equation', 'test focus', 'Exam 2'), line('l4', 'State the first law of thermodynamics', 'objectives', 'Energy objectives'), line('l5', MOSAIC)],
    covers: { a: ['l1'], b: ['l2'], focus: ['l3'], moved: ['l4'], c: ['l5'] },
  };
  // This build: only the osmosis line, under its idea.
  const m = { lines: [line('l1', OSMOSIS)], covers: { a: ['l1'] }, notIdeas: [], concepts: [idea('a')], mustKnow: ['a'], renamed: {}, changes: {} };
  const out = MT.keepOld(m, prev, { elsewhere: ['Energy objectives'], at: '2026-12-25T00:00:00.000Z' });
  assert.deepEqual(out.concepts.map((c) => c.id), ['a', 'b', 'c']);
  assert.deepEqual(out.carried, { ideas: ['b', 'c'], lines: ['l2', 'l5'] });
  assert.deepEqual(out.mustKnow, ['a', 'b'], 'must-know only if it was');
  assert.deepEqual(out.concepts[1].prereqs, ['a'], 'a prerequisite the chapter no longer has is dropped');
  assert.deepEqual(out.concepts[2].prereqs, ['b']);
  assert.deepEqual(out.lines.map((l) => [l.id, l.kept || '']), [['l1', ''], ['l2', '2026-12-25T00:00:00.000Z'], ['l5', '2026-12-25T00:00:00.000Z']]);
  // Nothing saved before, or nothing to keep: the build as it is.
  assert.equal(MT.keepOld(m, null).concepts, m.concepts);
  assert.equal(MT.keepOld(m, { ...prev, lines: [line('l1', OSMOSIS)], covers: { a: ['l1'] }, concepts: [idea('a')] }).lines, m.lines);
});
