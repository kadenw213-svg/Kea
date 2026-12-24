// Practice sets and worked steps as plain calls (packs/school/main/direct.cjs), on Kea's own AI by default: the skill's
// instructions (cached) plus Kea's brief, the set in parts, Kea's picture tools run here, Kea's own check and one round
// of fixes. A stand-in API answers; nothing reaches a real server.
// Run: node --test packs/school/test/scholar/direct.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-direct-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const Anthropic = require('@anthropic-ai/sdk');
const settings = require('../../../../electron/core/settings.cjs');
const direct = require('../../main/direct.cjs');
const { deps, jsonOf, flagged } = direct._test;
deps.skillsDir = () => path.join(import.meta.dirname, '..', '..', '..', '..', 'packs', 'school', 'resources', 'scholar', 'skills');

// ---------- The stand-in API: a queue of replies, each text or tool calls ----------
const sent = [];
let replies = [];
function sse(content, stop) {
  const ev = [{ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', content: [], model: 'claude-sonnet-5-5', stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 5000 } } }];
  content.forEach((b, i) => {
    if (b.type === 'text') {
      ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } });
    } else {
      ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    ev.push({ type: 'content_block_stop', index: i });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2000 } }, { type: 'message_stop' });
  return ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}
async function fakeApi(url, init) {
  sent.push({ url: String(url), headers: Object.fromEntries(new Headers(init.headers).entries()), body: JSON.parse(init.body) });
  const r = replies.shift();
  if (!r) return Response.json({ type: 'error', error: 'Nothing queued.' }, { status: 500 });
  if (r.status) return Response.json(r.body, { status: r.status });
  const content = r.tools ? r.tools.map((t, i) => ({ type: 'tool_use', id: `tu${i}`, ...t })) : [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r.json) }];
  return new Response(sse(content, r.tools ? 'tool_use' : 'end_turn'), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
deps.keaClient = async (kind) => ({ client: new Anthropic({ apiKey: 'kea-account', baseURL: 'http://relay.test/v1/ai', defaultHeaders: { 'x-kea-kind': kind }, maxRetries: 0, fetch: fakeApi }) });
deps.explainKea = (err) => ({ error: err?.error?.error || String(err?.message) });

// ---------- A workspace with one request ----------
const ws = path.join(dir, 'ws');
function request(id, count, kind = 'exam') {
  const d = path.join(ws, 'data', 'study', 'requests');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${id}.json`), JSON.stringify({ id, count, kind, course: { code: 'BIO 101' } }));
  fs.writeFileSync(path.join(d, `${id}.md`), `# Write ${count} new practice exam questions: BIO 101\n\nChapter 5: cells.`);
}
const q = (n) => ({ type: 'mc', q: `Question ${n}?`, choices: ['a', 'b', 'c', 'd'], answer: 0, explain: 'Because.', chapter: 'Chapter 5' });
const engineCalls = [];
let checks = [];
const engine = async (args) => {
  engineCalls.push(args);
  if (args[0] === 'study-image' && args[1] === 'search') return [{ file: 'File:Cell.jpg', description: 'An animal cell, labeled' }];
  if (args[0] === 'study-image' && args[1] === 'get') return { image: 'data/study/images/BIO101/bio-id-01.jpg', image_credit: 'Someone, CC BY' };
  if (args[0] === 'practice-check') return checks.shift() || { ok: true, problems: [] };
  return null;
};
beforeEach(() => {
  sent.length = 0;
  engineCalls.length = 0;
  replies = [];
  checks = [];
  // (The blind key check has its own test below.)
  settings.set({ 'ai.engine': null, 'claude.ownOnly': false, 'study.keyCheck': false });
});

test('the way: Kea by default, their own key on api, an agent run on their own plan or with "Use my own Claude"', () => {
  assert.equal(direct.way(), 'kea');
  settings.set({ 'ai.engine': 'api', 'ai.model': 'own:anthropic:claude-opus-5-5' });
  assert.equal(direct.way(), 'key');
  settings.set({ 'ai.engine': 'claude-code' });
  assert.equal(direct.way(), null);
  settings.set({ 'ai.engine': 'claude-code', 'claude.ownOnly': true });
  assert.equal(direct.way(), null);
});

test('replies are read as JSON with or without a fence; a check’s problems name their items', () => {
  assert.deepEqual(jsonOf('```json\n{"questions":[1]}\n```'), { questions: [1] });
  assert.deepEqual(jsonOf('[{"k":"a"}]'), [{ k: 'a' }]);
  assert.equal(jsonOf('no json'), null);
  assert.deepEqual([...flagged(['question 2 (mc): no explanation', 'question 12 (num): calc', 'blanks are over 25%'])], [2, 12]);
});

test('a 30-question set: instructions cached, brief once, pictures through Kea’s tools, two parts, a fix for what the check found', async () => {
  request('s1', 30);
  replies = [
    { tools: [{ name: 'image_search', input: { words: 'animal cell labeled' } }] },
    { tools: [{ name: 'image_get', input: { file: 'File:Cell.jpg', name: 'bio-id-01' } }] },
    { json: { questions: Array.from({ length: 25 }, (_, i) => q(i + 1)) } },
    { json: { questions: Array.from({ length: 5 }, (_, i) => q(i + 26)) } },
    { json: { replace: { 2: { ...q(2), explain: 'A better explanation.' } } } },
  ];
  checks = [{ ok: false, problems: ['question 2 (mc): every wrong choice needs its note in `wrong`'] }, { ok: true, problems: [] }];
  const steps = [];
  const r = await direct.practice('s1', { ws, engine, step: (m) => steps.push(m) });
  assert.equal(r.ok, true, r.summary);
  assert.equal(sent.length, 5);
  for (const s of sent) {
    assert.equal(s.headers['x-kea-kind'], 'questions');
    assert.equal(s.body.model, 'claude-sonnet-5-5');
    assert.ok(s.body.max_tokens <= 32000);
    assert.equal(s.body.system[0].cache_control.type, 'ephemeral');
    assert.match(s.body.system[0].text, /How this run works/);
    assert.match(s.body.system[0].text, /At least 60% of the questions/, 'the skill’s own rules');
    assert.deepEqual(s.body.cache_control, { type: 'ephemeral' });
    assert.deepEqual(s.body.tools.map((t) => t.name), ['image_search', 'image_get'], 'the same tools every turn');
  }
  // The brief goes once, at the start; then only the part asks, the tool results and the problems.
  assert.match(sent[0].body.messages[0].content, /Chapter 5: cells/);
  assert.match(sent[0].body.messages[0].content, /first items 1 to 25 of 30/);
  assert.match(sent[3].body.messages.at(-1).content, /next 5 \(26 to 30 of 30\)/);
  assert.match(sent[4].body.messages.at(-1).content, /question 2 \(mc\)/);
  // Kea ran the picture tools with the class filled in.
  // (The file name is Kea's, from the Commons file, never the model's: the model's names collided across sets.)
  const name = direct._test.pictureName('BIO 101', 'File:Cell.jpg');
  assert.match(name, /^bio101-[0-9a-f]{10}$/);
  assert.deepEqual(engineCalls.find((a) => a[1] === 'get'), ['study-image', 'get', 'File:Cell.jpg', '--course', 'BIO 101', '--name', name]);
  assert.equal(direct._test.pictureName('BIO 101', 'Cell.jpg'), name, 'the same Commons file, the same name');
  assert.notEqual(direct._test.pictureName('BIO 101', 'File:Cell2.jpg'), name, 'a different file, a different name');
  assert.equal(require('../../main/study.cjs').pictureName('BIO 101', 'File:Cell.jpg'), name, 'study.cjs names it the same way');
  const out = JSON.parse(fs.readFileSync(path.join(ws, 'data', 'study', 'out', 's1.json'), 'utf8'));
  assert.equal(out.questions.length, 30);
  assert.equal(out.questions[1].explain, 'A better explanation.');
  assert.ok(r.usage.cacheRead > 0);
});

test('an item still wrong after the fix is left out', async () => {
  request('s2', 3);
  replies = [{ json: { questions: [q(1), q(2), q(3)] } }, { json: { replace: {} } }];
  checks = [{ ok: false, problems: ['question 3 (num): calc gives 4.1, answer 4.5'] }, { ok: false, problems: ['question 3 (num): calc gives 4.1, answer 4.5'] }];
  const r = await direct.practice('s2', { ws, engine });
  assert.equal(r.ok, true);
  const out = JSON.parse(fs.readFileSync(path.join(ws, 'data', 'study', 'out', 's2.json'), 'utf8'));
  assert.deepEqual(out.questions.map((x) => x.q), ['Question 1?', 'Question 2?']);
});

test('Kea’s AI refusing (out of credit): the relay’s words, nothing written', async () => {
  request('s3', 5);
  replies = [{ status: 503, body: { type: 'error', error: 'Kea’s AI features are at their limit for this month.', code: 'budget' } }];
  const r = await direct.practice('s3', { ws, engine });
  assert.equal(r.ok, false);
  assert.match(r.summary, /at their limit/);
  assert.equal(fs.existsSync(path.join(ws, 'data', 'study', 'out', 's3.json')), false);
});

test('stopped before it starts: nothing is asked', async () => {
  request('s4', 5);
  const r = await direct.practice('s4', { ws, engine, ctl: { stopped: true } });
  assert.equal(r.ok, false);
  assert.equal(r.summary, 'Stopped.');
  assert.equal(sent.length, 0);
});

test('worked steps: the brief once, parts of 15 by key, written where Kea applies them', async () => {
  const keys = Array.from({ length: 17 }, (_, i) => `abcdef${String(i).padStart(2, '0')}`);
  const briefRel = 'data/study/steps/BIO101/Chapter 5.md';
  fs.mkdirSync(path.join(ws, 'data', 'study', 'steps', 'BIO101'), { recursive: true });
  fs.writeFileSync(path.join(ws, briefRel), keys.map((k, i) => `${i + 1}. k=${k} [mc]\n   Q: q${i}`).join('\n'));
  const fix = (k) => ({ k, asks: 'What it asks.', steps: [{ title: 'One', text: 'First.' }, { title: 'Two', text: 'Second.' }], final: { text: 'The answer.' } });
  replies = [keys.slice(0, 15).map(fix), keys.slice(15).map(fix)];
  replies = replies.map((json) => ({ json }));
  const r = await direct.steps(briefRel, 'data/study/steps/BIO101/Chapter 5.steps.json', { ws });
  assert.equal(r.ok, true, r.summary);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].headers['x-kea-kind'], 'steps');
  assert.match(sent[0].body.system[0].text, /step-by-step solutions/);
  assert.match(sent[1].body.messages.at(-1).content, /k=abcdef15, k=abcdef16/);
  assert.equal(sent[1].body.tools, undefined);
  const out = JSON.parse(fs.readFileSync(path.join(ws, 'data', 'study', 'steps', 'BIO101', 'Chapter 5.steps.json'), 'utf8'));
  assert.equal(out.length, 17);
});

// ---------- Assignment guides (Kea 0.117) ----------
test('guides: the skill with the tools note, Kea reads files and the class site for it, parts of 5, templates and guides saved', async () => {
  const code = 'CHE101';
  const d = path.join(ws, 'data', 'guides', code);
  fs.mkdirSync(path.join(ws, 'data', 'downloads', code), { recursive: true });
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'content.md'), 'Week 1\nLab notebook guidelines: sign and date every page\nLate policy: 10% a day\n');
  fs.writeFileSync(path.join(d, 'templates.json'), JSON.stringify({ quiz: { sections: ['Study'] } }));
  fs.writeFileSync(path.join(ws, 'data', 'downloads', code, 'manual.txt'), 'x'.repeat(31000) + 'END');
  fs.writeFileSync(path.join(dir, 'outside.txt'), 'secret');
  const ids = Array.from({ length: 7 }, (_, i) => `id${i}`);
  fs.writeFileSync(path.join(d, 'brief.md'), `# Guides for ${code}\n\n## The assignments (7)\n\n${ids.map((id) => `### Lab ${id}\n- id: \`${id}\``).join('\n\n')}`);
  const g = (id) => ({ id, kind: 'lab', topic: `Topic ${id}`, goal: 'Goal.', steps: [{ title: 'Do it', text: 'Now.' }] });
  const site = [];
  replies = [
    { tools: [{ name: 'search_file', input: { path: `data/guides/${code}/content.md`, pattern: 'notebook' } }, { name: 'read_file', input: { path: `data/downloads/${code}/manual.txt` } }, { name: 'read_file', input: { path: '../outside.txt' } }, { name: 'd2l_open', input: { url: 'https://school.test/d2l/le/content/1/viewContent/2/View' } }] },
    { json: { templates: { lab: { sections: ['Before lab', 'Hand in'] } }, guides: ids.slice(0, 5).map(g) } },
    { json: { guides: ids.slice(5).map(g) } }
  ];
  const r = await direct.guides(`data/guides/${code}/brief.md`, `data/guides/${code}/out.json`, ids, { ws, callTool: async (name, a) => (site.push([name, a.url]), { title: 'Lab 3', text: 'Procedure: 1. Add acid.' }) });
  assert.equal(r.ok, true, r.summary);
  assert.match(r.summary, /Wrote 7 of 7 guides/);
  assert.equal(sent[0].headers['x-kea-kind'], 'guides');
  const sys = sent[0].body.system[0].text;
  assert.match(sys, /step-by-step guide|Who reads the guide/);
  assert.match(sys, /This run does have tools/);
  assert.deepEqual(sent[0].body.tools.map((t) => t.name), ['read_file', 'search_file', 'd2l_open', 'page_click', 'd2l_fetch', 'd2l_download']);
  assert.match(sent[0].body.messages[0].content, /Write the guides in parts: first the templates and the guides for id0, id1, id2, id3, id4/);
  // The tool results Kea sent back: the matching lines, the file's first 30,000 characters with where to go on, a refusal
  // outside the class folder, and the class site read through Kea's own tool.
  const results = sent[1].body.messages[2].content.map((x) => JSON.parse(x.content));
  assert.match(results[0], /Lab notebook guidelines/);
  assert.equal(results[1].text.length, 30000);
  assert.equal(results[1].next_offset, 30000);
  assert.match(results[2].error, /Only files in the class folder/);
  assert.ok(!JSON.stringify(results[2]).includes('secret'));
  assert.equal(results[3].text, 'Procedure: 1. Add acid.');
  assert.deepEqual(site, [['d2l_open', 'https://school.test/d2l/le/content/1/viewContent/2/View']]);
  assert.equal(sent.length, 3);
  assert.match(sent[2].body.messages.at(-1).content, /Now the guides for id5, id6/);
  const out = JSON.parse(fs.readFileSync(path.join(d, 'out.json'), 'utf8'));
  assert.deepEqual(out.guides.map((x) => x.id), ids);
  // The class's templates: the ones it had, plus the new one.
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(d, 'templates.json'), 'utf8'))).sort(), ['lab', 'quiz']);
});

test('guides: only through Kea’s AI or the person’s own key; their own Claude plan keeps the agent run', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', '..', '..', 'packs', 'school', 'main', 'runner.cjs'), 'utf8');
  // (And Make your own class, ownClass.cjs, on the person's own key.)
  assert.match(src, /const DIRECT_TASKS = new Set\(\['practice', 'steps', 'guides', 'ownclass'\]\)/);
  assert.match(src, /require\('\.\/direct\.cjs'\)\.guides\(b\.brief, b\.output, mine\.map\(\(it\) => it\.id\)/);
});

// ---------- The blind key check (Kea 0.117) ----------
test('the answer key is solved again without it: agreed ones marked, a sure disagreement rechecked by the writer', async () => {
  settings.set({ 'study.keyCheck': true });
  request('k1', 5);
  const items = [
    { type: 'mc', q: 'Powerhouse of the cell?', choices: ['Nucleus', 'Mitochondrion', 'Ribosome'], answer: 1, explain: '.', chapter: 'Chapter 5' },
    { type: 'mc', q: 'Site of protein synthesis?', choices: ['Ribosome', 'Golgi'], answer: 1, explain: '.', chapter: 'Chapter 5' },
    { type: 'num', q: 'Moles in 18 g of water?', answer: 1.0, unit: 'mol', explain: '.', chapter: 'Chapter 5' },
    { type: 'tf', q: 'Plant cells have walls.', answer: false, explain: '.', chapter: 'Chapter 5' },
    { type: 'short', q: 'Name an organelle.', answer: 'Golgi', explain: '.', chapter: 'Chapter 5' }
  ];
  replies = [
    { json: { questions: items } },
    // The solver: agrees on 1 and 3; sure it's the ribosome (2) and true (4); short answers aren't asked.
    { json: { answers: [{ n: 1, answer: 2, sure: true }, { n: 2, answer: 1, sure: true }, { n: 3, answer: 1.01, sure: true }, { n: 4, answer: true, sure: true }] } },
    // The writer: fixes 2, says nothing about 4.
    { json: { replace: { 2: { ...items[1], answer: 0 } } } }
  ];
  const r = await direct.practice('k1', { ws, engine });
  assert.equal(r.ok, true, r.summary);
  const solver = sent[1].body;
  assert.match(solver.system[0].text, /You are not shown the key/);
  const asked = solver.messages[0].content;
  assert.match(asked, /Question 1 \(choose one\): Powerhouse/);
  assert.match(asked, / {2}2\) Mitochondrion/);
  assert.ok(!/Question 5/.test(asked), 'a short answer isn’t asked');
  assert.ok(!asked.includes('explain') && !/answer": 1/.test(asked), 'no key, no explanation');
  assert.match(sent[2].body.messages.at(-1).content, /Question 2: it answered “Ribosome”; your key says “Golgi”/);
  assert.match(sent[2].body.messages.at(-1).content, /Question 4: it answered true; your key says false/);
  const out = JSON.parse(fs.readFileSync(path.join(ws, 'data', 'study', 'out', 'k1.json'), 'utf8')).questions;
  assert.equal(out[0].keyChecked, true);
  assert.equal(out[1].answer, 0, 'the writer’s fix');
  assert.equal(out[2].keyChecked, true, 'within 2%');
  assert.equal(out[3].answerDisputed, true, 'not settled: marked doubtful');
  assert.match(r.summary, /disagreed on 2: 1 fixed, 0 confirmed, 1 marked doubtful/);
  // Not sure, or switched off: nothing is disputed, nothing is asked.
  sent.length = 0;
  request('k2', 1);
  replies = [{ json: { questions: [items[1]] } }, { json: { answers: [{ n: 1, answer: 1, sure: false }] } }];
  const r2 = await direct.practice('k2', { ws, engine });
  assert.equal(sent.length, 2);
  assert.ok(!/disagreed/.test(r2.summary));
  settings.set({ 'study.keyCheck': false });
  sent.length = 0;
  request('k3', 1);
  replies = [{ json: { questions: [items[0]] } }];
  await direct.practice('k3', { ws, engine });
  assert.equal(sent.length, 1, 'switched off: no check');
});
