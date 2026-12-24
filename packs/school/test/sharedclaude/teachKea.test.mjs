// Teach lessons and typed-answer marking on Kea's own AI (teach.cjs, ai.engine 'kea-account', the default): one plain
// streamed call through the Kea account's AI relay, no Claude Code, no agent loop. A stand-in relay answers; nothing
// reaches a real server. Also: "Use my own Claude" and the plan provider keep Teach on Claude Code.
// Run: node --test packs/school/test/sharedclaude/teachKea.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-teach-kea-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const Anthropic = require('@anthropic-ai/sdk');
const settings = require('../../../../electron/core/settings.cjs');
const plan = require('../../../../electron/core/engine/claudeCodeEngine.cjs');
const study = require('../../main/study.cjs');
const teach = require('../../main/teach.cjs');

const sent = [];
let reply = 'lesson';
function sse(text) {
  const events = [
    { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', content: [], model: 'claude-sonnet-5-5', stop_reason: null, stop_sequence: null, usage: { input_tokens: 900, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 400 } },
    { type: 'message_stop' },
  ];
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}
const LESSON = '## Density\n\nIce floats.\n\n### Step 1: Lattice\n\nOpen.\n\n### Remember\n\nLess dense.\n\n```check\n[{"q":"Which is denser?","choices":["Ice","Water"],"answer":1,"why":"Water."}]\n```';
async function fakeRelay(url, init) {
  const body = JSON.parse(init.body);
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  sent.push({ url: String(url), headers, body });
  if (reply === 'budget') return Response.json({ type: 'error', error: 'Kea’s AI features are at their limit for this month. They’re back on 1 Dec 2026.', code: 'budget', retryAt: 1 }, { status: 503 });
  const text = reply === 'mark' ? '{"right": true, "why": "You named the open lattice."}' : LESSON;
  return new Response(sse(text), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const clientFor = (kind) => new Anthropic({ apiKey: 'kea-account', baseURL: 'http://relay.test/v1/ai', defaultHeaders: { authorization: 'Bearer t', 'x-kea-kind': kind }, maxRetries: 0, fetch: fakeRelay });
teach._test.deps.keaClient = async (kind) => ({ client: clientFor(kind) });
teach._test.deps.keaWords = (err) => ({ error: err.error.error, code: err.error.code, retryAt: err.error.retryAt });
let claudeCodeAsked = 0;
plan.findClaude = async () => {
  claudeCodeAsked++;
  return null;
};
const question = { type: 'mc', q: 'Why does ice float?', choices: ['Denser', 'Less dense'], answer: 1, explain: 'Density.' };
beforeEach(() => {
  sent.length = 0;
  reply = 'lesson';
  claudeCodeAsked = 0;
  settings.set({ 'ai.engine': null, 'claude.ownOnly': false });
});

test('by default lessons are Kea’s: the route says so, and Claude Code is never looked for', async () => {
  const r = await teach.route();
  assert.equal(r.via, 'kea');
  assert.equal(r.model, 'claude-opus-5-5');
  assert.equal(claudeCodeAsked, 0);
});

test('a lesson is one streamed call through the relay: the lesson prompt, no tools, Sonnet; saved with its checks', async () => {
  let streamed = '';
  const r = await teach.teach('t1', { k: 'k-ice', question, courseCode: 'CHEM 101', answer: 0, right: false }, (t) => (streamed += t));
  assert.ok(r.lesson, JSON.stringify(r));
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/v1\/ai\/v1\/messages(\?|$)/);
  assert.equal(sent[0].headers['x-kea-kind'], 'teach');
  // (Phase A, 2026-12-14: lessons ask for Opus, strictly, with adaptive thinking and an explicit effort; the
  // instructions go as a cached block; the lesson is stamped with the model that answered, here the stand-in's Sonnet.)
  assert.equal(sent[0].body.model, 'claude-opus-5-5');
  assert.equal(sent[0].headers['x-kea-strict-model'], '1');
  assert.deepEqual(sent[0].body.thinking, { type: 'adaptive' });
  assert.equal(sent[0].body.output_config?.effort, 'medium');
  assert.equal(sent[0].body.stream, true);
  assert.equal(sent[0].body.tools, undefined);
  assert.match(sent[0].body.system[0].text, /Kea's tutor/);
  assert.deepEqual(sent[0].body.system[0].cache_control, { type: 'ephemeral' });
  assert.equal(r.lesson.model, 'claude-sonnet-5-5', 'stamped from the reply, not from what was asked');
  assert.match(sent[0].body.messages[0].content, /Why does ice float\?/);
  assert.equal(sent[0].body.max_tokens, 24000);
  assert.match(streamed, /## Density/);
  assert.equal(r.lesson.via, 'kea');
  assert.equal(r.lesson.checks.length, 1);
  assert.doesNotMatch(r.lesson.text, /```check/);
  assert.equal(study.lessons('k-ice').length, 1);
  assert.equal(claudeCodeAsked, 0);
});

test('a follow-up sends the lesson it follows, and is saved under it', async () => {
  const first = await teach.teach('t2', { k: 'k-ice2', question, courseCode: 'CHEM 101' });
  sent.length = 0;
  const r = await teach.teach('t3', { k: 'k-ice2', question, lessonId: first.lesson.id, ask: 'Why open?' });
  assert.ok(r.lesson, JSON.stringify(r));
  assert.match(sent[0].body.messages[0].content, /Here is the lesson you wrote/);
  assert.match(sent[0].body.messages[0].content, /Why open\?/);
  assert.equal(r.lesson.followups.length, 1);
  assert.equal(r.lesson.followups[0].via, 'kea');
});

test('Kea’s AI at its limit: the relay’s own plain words, no fallback anywhere, nothing saved', async () => {
  reply = 'budget';
  const r = await teach.teach('t4', { k: 'k-ice3', question });
  assert.match(r.error, /at their limit for this month/);
  assert.equal(r.code, 'budget');
  assert.equal(study.lessons('k-ice3').length, 0);
  assert.equal(claudeCodeAsked, 0);
});

test('marking a typed answer: one short call, kind mark, Sonnet, low effort; the verdict comes back', async () => {
  reply = 'mark';
  const r = await teach.mark('m1', { question: { type: 'short', q: 'Why does ice float?', answer: 'Open lattice, less dense.' }, answer: 'its lattice is open' });
  assert.deepEqual(r, { right: true, why: 'You named the open lattice.' });
  assert.equal(sent[0].headers['x-kea-kind'], 'mark');
  assert.equal(sent[0].body.model, 'claude-sonnet-5-5');
  assert.equal(sent[0].body.output_config?.effort, 'medium');
  assert.equal(sent[0].body.output_config?.format?.type, 'json_schema', 'the verdict comes as structured output');
  assert.match(sent[0].body.system[0].text, /You mark one college student/);
  assert.equal(sent[0].headers['x-kea-strict-model'], undefined, 'marking never insists on a model');
  assert.equal(sent[0].body.thinking, undefined);
  assert.ok(sent[0].body.max_tokens <= 2000);
});

test('“Use my own Claude” or the plan provider: Teach stays on Claude Code, the relay is never asked', async () => {
  settings.set({ 'claude.ownOnly': true, 'ai.engine': 'claude-code' });
  assert.notEqual((await teach.route()).via, 'kea');
  settings.set({ 'claude.ownOnly': false, 'ai.engine': 'claude-code' });
  assert.notEqual((await teach.route()).via, 'kea');
  const m = await teach.mark('m2', { question: { type: 'short', q: 'Q', answer: 'A' }, answer: 'a' });
  assert.equal(m.error, 'no-claude');
  assert.equal(sent.length, 0);
});

test('own API key: the same call with their key; no key, a plain message', async () => {
  settings.set({ 'ai.engine': 'api', 'ai.model': 'own:anthropic:claude-opus-5-5' });
  teach._test.deps.ownKey = () => '';
  const r = await teach.teach('t5', { k: 'k-ice4', question });
  assert.match(r.error, /Add your API key/);
  assert.equal((await teach.route()).via, 'key');
});

test('out of AI credits on an account allowed to overflow: the shared lesson writer (the owner’s plan) writes it, with a note', async () => {
  const hub = require('../../../../electron/core/account/hub.cjs');
  const acctFeatures = require('../../../../electron/core/account/features.cjs');
  const keep = { signedIn: hub.signedIn, requestTeach: hub.requestTeach, feats: acctFeatures.accountFeatures, words: teach._test.deps.keaWords };
  hub.signedIn = () => true;
  acctFeatures.accountFeatures = async () => ['sharedTeach'];
  const asked = [];
  hub.requestTeach = async (body, onText) => {
    asked.push(body);
    onText('## Density\n\nShared.');
    return { text: '## Density\n\nShared.', model: 'claude-sonnet-5-5' };
  };
  teach._test.deps.keaWords = (err) => ({ error: err.error.error, code: err.error.code, overflow: true });
  try {
    reply = 'budget';
    const r = await teach.teach('t6', { k: 'k-ice6', question });
    assert.ok(r.lesson, JSON.stringify(r));
    assert.equal(r.lesson.via, 'shared');
    assert.match(r.note, /credits ran out/);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].draws, true, 'this Kea can show drawings');
  } finally {
    Object.assign(hub, { signedIn: keep.signedIn, requestTeach: keep.requestTeach });
    acctFeatures.accountFeatures = keep.feats;
    teach._test.deps.keaWords = keep.words;
  }
});

test('a draw block is drawn by Kea’s engine and saved with the lesson as a picture; a bad one is just left out', async () => {
  const keep = teach._test.deps.engine;
  const calls = [];
  teach._test.deps.engine = async (args) => {
    calls.push(args);
    const spec = path.join(dir, 'profiles');
    // (The engine draws each figure into img/ beside the spec.)
    const specFile = fs.readdirSync(path.join(dir), { recursive: true }).map(String).find((f) => f.endsWith('figures.json'));
    const full = path.join(dir, specFile);
    const figs = JSON.parse(fs.readFileSync(full, 'utf8')).figures;
    fs.mkdirSync(path.join(path.dirname(full), 'img'), { recursive: true });
    figs.forEach((f, i) => f.items ? fs.writeFileSync(path.join(path.dirname(full), 'img', f.file), '<svg xmlns="http://www.w3.org/2000/svg"/>') : null);
    return { saved: [], errors: [] };
  };
  try {
    const text = '## Rates\n\n```draw\n{"caption":"Rate vs time","xlabel":"t","items":[{"type":"function","expr":"exp(-x)","domain":[0,5]}]}\n```\n\n```draw\n{"caption":"broken"}\n```\n\nText.';
    const d = await teach._test.drawingsOf(text, 'lesson1');
    assert.equal(calls[0][0], 'study-pdf-figure');
    assert.match(calls[0][1], /^data\/study_pdfs\/_teach\/lesson1\/figures\.json$/);
    assert.equal(d.length, 1);
    assert.equal(d[0].caption, 'Rate vs time');
    assert.match(d[0].src, /^data:image\/svg\+xml;base64,/);
    // (The work folder is gone afterwards.)
    assert.equal(fs.readdirSync(dir, { recursive: true }).map(String).some((f) => f.includes('_teach') && f.endsWith('figures.json')), false);
    assert.match(teach._test.systemFor(2), /"draw"/);
    assert.doesNotMatch(teach._test.systemFor(2, false), /"draw"/);
  } finally {
    teach._test.deps.engine = keep;
  }
});
