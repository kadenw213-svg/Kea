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

test('still taken off the list (hidden, progress kept): the teacher said it is not on the test; its file is another chapter’s now', async () => {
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

// ---------- Progress follows the line: nothing earned is lost, renamed away or handed to another topic ----------
const MITOSIS = 'Define mitosis and name its phases';
const MEIOSIS = 'Define meiosis and name its phases';
const ids = (map) => map.concepts.map((c) => c.id);

test('a different topic that reads almost the same is a new topic: the old one stays with what was earned, the new one is Not started', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, MITOSIS]);
  put(ws, GUIDE, [OSMOSIS, MEIOSIS]);
  const second = await build(ws);
  await write(ws, second);
  assert.ok(lineOf(second, /mitosis/)?.kept, 'the mitosis line is still in the map, kept');
  assert.equal(lineOf(second, /mitosis/).id, lineOf(first, /mitosis/).id);
  assert.notEqual(lineOf(second, /meiosis/).id, lineOf(first, /mitosis/).id, 'meiosis is not mitosis reworded');
  assert.notEqual(ideaOf(second, /meiosis/).id, ideaOf(first, /mitosis/).id);
  const b = bar(ws, rows);
  assert.equal(stateOf(b, second, /meiosis/), 'n', 'meiosis was never studied');
  assert.equal(stateOf(b, second, /mitosis/), 'm', 'mitosis keeps what was earned');
  assert.deepEqual(b.counts, { m: 2, l: 0, x: 0, n: 1 });
  // The bar for "the same line reworded": no topic word swapped. A task word may change; a little may be added.
  assert.equal(MT.reword(MITOSIS, MEIOSIS), 0);
  assert.equal(MT.reword('Know the structure of DNA', 'Know the structure of RNA'), 0);
  assert.equal(MT.reword(PUMP, 'Explain how the sodium calcium exchanger works'), 0);
  assert.ok(MT.reword(MITOSIS, 'Describe mitosis and list its phases'), 'only the task words changed');
  assert.ok(MT.reword(MOSAIC, 'Describe the fluid mosaic model of the cell membrane and its parts'), 'a little more said');
  assert.equal(MT.reword(OSMOSIS, 'Explain how osmosis, diffusion and active transport move water, ions and sugar across a membrane'), 0, 'much more said: a new line');
});

test('the AI groups two old ideas into one when the guide adds a line: both old ideas stay Mastered as they were, and only the new line is a new idea', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, TRANSPORT]);
  const before = Object.fromEntries(first.concepts.map((c) => [c.id, questions(ws, c)]));
  put(ws, GUIDE, [OSMOSIS, TRANSPORT, TONICITY]);
  mapReply = (params) => {
    const l = mLines(params);
    return { concepts: [concept(1, 'Movement across membranes', l.filter((x) => !/tonicity/i.test(x.text)).map((x) => x.id)), concept(2, 'Tonicity', l.filter((x) => /tonicity/i.test(x.text)).map((x) => x.id))], notIdeas: [] };
  };
  const second = await build(ws);
  assert.deepEqual(ids(second).slice(0, 2), ids(first), 'the old ideas, under their ids, in their places');
  assert.equal(second.concepts.length, 3);
  assert.ok(!second.dropped, 'nothing is hidden');
  assert.equal(second.lines.length, 3, 'no line is listed twice');
  for (const c of first.concepts) {
    assert.deepEqual(second.concepts.find((x) => x.id === c.id), c, `${c.name}: not renamed`);
    assert.deepEqual(second.covers[c.id], first.covers[c.id]);
    assert.ok(second.mustKnow.includes(c.id));
  }
  // No AI call for the lines that were there, and the same questions.
  const n = calls.length;
  for (const c of first.concepts) {
    assert.equal(Q.current(CODE, second, c, { ws }), true);
    assert.deepEqual(questions(ws, c), before[c.id]);
  }
  assert.equal(calls.length, n);
  await write(ws, second);
  const b = bar(ws, rows);
  assert.deepEqual(b.counts, { m: 2, l: 0, x: 0, n: 1 }, 'Mastered 2 of 2 became 2 of 3');
  assert.equal(stateOf(b, second, /tonicity/), 'n');
  // The whole chapter under one new idea: the same.
  put(ws, GUIDE, [OSMOSIS, TRANSPORT, TONICITY, PUMP]);
  mapReply = (params) => ({ concepts: [concept(1, 'Everything about membranes', mLines(params).map((x) => x.id))], notIdeas: [] });
  const third = await build(ws);
  await write(ws, third);
  assert.ok(!third.dropped);
  assert.deepEqual(ids(third).slice(0, 3), ids(second));
  assert.deepEqual(third.covers[ideaOf(third, /pump/).id], [lineOf(third, /pump/).id], 'the new idea holds only the line that is new');
  assert.deepEqual(bar(ws, rows).counts, { m: 2, l: 0, x: 0, n: 2 });
});

test('no list changed (new slides were posted) and the AI regroups the ideas: Mastered stays Mastered', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, TRANSPORT]);
  put(ws, 'Ch 7 slides.txt', ['Slide text about membranes and water.'], 'slides');
  mapReply = (params) => ({ concepts: [concept(1, 'Movement across membranes', mLines(params).map((x) => x.id))], notIdeas: [] });
  const second = await build(ws);
  await write(ws, second);
  assert.deepEqual(ids(second), ids(first), 'the two ideas as they were; the idea that only regrouped them is not written');
  assert.deepEqual(second.covers, first.covers);
  assert.ok(!second.dropped);
  assert.deepEqual(bar(ws, rows).counts, { m: 2, l: 0, x: 0, n: 0 });
});

test('the AI splits an old idea when the guide is replaced: the line still listed keeps its Mastered, under the idea it was under', async () => {
  const ws = fixture([OSMOSIS, TRANSPORT]);
  mapReply = (params) => ({ concepts: [concept(1, 'Movement across membranes', mLines(params).map((l) => l.id))], notIdeas: [] });
  const first = await build(ws);
  await write(ws, first);
  const rows = [quizRight(ws, first.concepts)];
  assert.deepEqual(bar(ws, rows).counts, { m: 1, l: 0, x: 0, n: 0 });
  put(ws, GUIDE, [OSMOSIS, TONICITY]);
  mapReply = autoMap; // one idea per line, no id copied
  const second = await build(ws);
  await write(ws, second);
  const b = bar(ws, rows);
  assert.equal(ideaOf(second, /osmosis/).id, first.concepts[0].id);
  assert.equal(ideaOf(second, /passive/).id, first.concepts[0].id, 'the line the guide no longer has is kept with it');
  assert.equal(stateOf(b, second, /osmosis/), 'm', 'osmosis was Mastered and its line never changed');
  assert.equal(stateOf(b, second, /tonicity/), 'n');
  assert.deepEqual(b.counts, { m: 1, l: 0, x: 0, n: 1 });
  // Both lines still listed, each given an idea of its own: the old idea, whole.
  put(ws, GUIDE, [OSMOSIS, TRANSPORT, TONICITY]);
  const third = await build(ws);
  await write(ws, third);
  assert.deepEqual(third.covers[first.concepts[0].id], first.covers[first.concepts[0].id]);
  assert.ok(!lineOf(third, /passive/).kept);
  assert.deepEqual(bar(ws, rows).counts, { m: 1, l: 0, x: 0, n: 1 });
});

test('the AI gives one idea’s line to another idea, or sorts it as not an idea: the line stays under its idea, with what was earned', async () => {
  const { ws, map: first, rows } = await mastered([OSMOSIS, TRANSPORT, MOSAIC]);
  put(ws, 'Ch 7 slides.txt', ['Slide text about membranes and water.'], 'slides');
  const [a, b2, c] = first.concepts;
  // The first idea, under its own id, takes the second idea's line; the second is not written; the third's line is "not an idea".
  mapReply = (params) => {
    const l = mLines(params);
    const ref = (re) => l.find((x) => re.test(x.text)).id;
    return { concepts: [concept(1, a.name, [ref(/osmosis/), ref(/passive/)], a.id), { ...concept(2, c.name, [], c.id), mustKnow: false }], notIdeas: [ref(/mosaic/)] };
  };
  const second = await build(ws);
  await write(ws, second);
  assert.deepEqual(ids(second), [a.id, b2.id, c.id]);
  assert.deepEqual(second.covers, first.covers);
  assert.deepEqual(second.notIdeas, []);
  assert.deepEqual([...second.mustKnow].sort(), [...first.mustKnow].sort());
  assert.ok(!second.dropped);
  assert.deepEqual(bar(ws, rows).counts, { m: 3, l: 0, x: 0, n: 0 });
});

test('the teacher reuses one file name for the next chapter’s guide: the old chapter keeps its topics', async () => {
  const ws = path.join(dir, `ws${++wsN}`);
  put(ws, 'Study Guide.txt', [OSMOSIS, TRANSPORT]);
  put(ws, 'Ch 7 slides.txt', ['Slide text about membranes and water.'], 'slides');
  const first = await build(ws);
  await write(ws, first);
  const rows = [quizRight(ws, first.concepts)];
  assert.deepEqual(bar(ws, rows).counts, { m: 2, l: 0, x: 0, n: 0 });
  // The same file, written over with chapter 8's guide; chapter 7's slides change too.
  put(ws, 'Study Guide.txt', ['State the first law of thermodynamics'], 'study guide', 'Chapter 8');
  put(ws, 'Ch 7 slides.txt', ['Slide text about membranes and water, edited.'], 'slides');
  mapReply = () => ({ concepts: [{ ...concept(1, 'Membranes and water', []), mustKnow: false }], notIdeas: [] });
  const second = await build(ws);
  for (const c of first.concepts) assert.ok(second.concepts.some((x) => x.id === c.id), `${c.name}: still an idea of chapter 7`);
  assert.ok(!second.dropped);
  assert.ok(lineOf(second, /osmosis/).kept && lineOf(second, /passive/).kept);
  assert.deepEqual(bar(ws, rows).counts, { m: 2, l: 0, x: 0, n: 0 });
  // A line that did go to chapter 8 with the file (the file has it now) leaves chapter 7.
  put(ws, 'Study Guide.txt', ['State the first law of thermodynamics', TRANSPORT], 'study guide', 'Chapter 8');
  put(ws, 'Ch 7 slides.txt', ['Slide text about membranes and water, edited again.'], 'slides');
  const third = await build(ws);
  assert.ok(third.concepts.some((x) => x.id === ideaOf(first, /osmosis/).id));
  assert.ok(third.dropped[ideaOf(first, /passive/).id], 'its line is in chapter 8’s file');
});

test('the class’s chapters can’t be read for one check: no map is built, and the chapter keeps its topics', async () => {
  const ws = path.join(dir, `ws${++wsN}`);
  // A guide that is chapter 7's by its name (no chapter saved on the file), and the chapter's slides.
  put(ws, GUIDE, [OSMOSIS, TRANSPORT], 'study guide', '');
  put(ws, 'Ch 7 slides.txt', ['Slide text about membranes and water.'], 'slides');
  const first = await build(ws);
  assert.equal(first.concepts.length, 2, 'the guide was read as chapter 7’s');
  await write(ws, first);
  const rows = [quizRight(ws, first.concepts)];
  const was = MT.deps.classInfo;
  try {
    mapReply = () => ({ concepts: [{ ...concept(1, 'Membranes and water', []), mustKnow: false }], notIdeas: [] });
    for (const info of [async () => { throw new Error('database is locked'); }, async () => ({ chapters: [], tests: [] })]) {
      MT.deps.classInfo = info;
      const n = calls.length;
      const r = await maps.build(CODE, CH, { ws, force: true });
      assert.equal(r.skipped, 'class');
      assert.deepEqual(r.map, first, 'the saved map, as it was');
      assert.equal(calls.length, n, 'no AI call');
      assert.deepEqual(maps.get(CODE, CH, { ws }), first);
      assert.deepEqual(bar(ws, rows).counts, { m: 2, l: 0, x: 0, n: 0 });
    }
    // The daily check: nothing built, and the chapters are not counted as done.
    MT.deps.classInfo = async () => { throw new Error('database is locked'); };
    const n = calls.length;
    assert.deepEqual(await maps.buildChanged(CODE, { ws }), { built: 0, waiting: 0, skipped: 'class', stopped: true });
    assert.equal(calls.length, n);
    assert.ok(logs.some((l) => /chapters couldn't be read \(database is locked\); the saved maps? (is|are) kept/.test(l)), logs.join('\n'));
  } finally {
    MT.deps.classInfo = was;
  }
});
