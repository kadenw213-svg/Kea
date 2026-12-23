// Teach and typed-answer marking on the phone (mobile/src/teachPhone.ts), through the Kea account's AI relay: the
// prompts are teach.cjs's own word for word (lessons without drawings), a lesson or a mark is one relay call with the
// right kind, model, effort and size, lessons are saved like the PC's, and refusals come back in the relay's words.
//   node --test test/mobile/teachPhone.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-teachphone-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const T = require('../../packs/school/main/teach.cjs')._test;

let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-phone-teach-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../mobile/src/teachPhone.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
});

const mc = { k: 'k1', type: 'mc', q: 'Which organelle makes ATP?', choices: ['Nucleus', 'Mitochondrion', 'Ribosome', 'Golgi'], answer: 1, explain: 'Cellular respiration.', topic: 'cells', section: '2.3' };
const short = { k: 'k2', type: 'short', q: 'Why does ice float?', answer: 'Ice is less dense than water.', explain: 'Density.' };
const match = { k: 'k3', type: 'match', q: 'Match them.', pairs: [['H2O', 'water'], ['NaCl', 'salt']] };

test('the prompts are teach.cjs’s own, word for word (lessons without drawings)', () => {
  assert.equal(P.SYSTEM, T.SYSTEM);
  assert.equal(P.MARK_SYSTEM, T.MARK_SYSTEM);
  for (const n of [0, 1, 2, 5]) assert.equal(P.systemFor(n), T.systemFor(n, false));
  assert.ok(!P.systemFor(2).includes('"draw"'));
  const w = { item: mc, courseCode: 'BIO1112', chapter: 'Chapter 2' };
  for (const req of [{}, { answer: 0, right: false }, { answer: 1, right: true, focus: 'ATP' }, { dunno: true, again: true }]) assert.equal(P.lessonPrompt(w, req), T.lessonPrompt(w, req));
  assert.equal(P.lessonPrompt({ item: match }, { answer: [1, 0] }), T.lessonPrompt({ item: match }, { answer: [1, 0] }));
  const f = { ask: 'Why not the nucleus?', lesson: '## ATP\nText', earlier: [{ ask: 'a', text: 'b' }] };
  assert.equal(P.followupPrompt(f), T.followupPrompt(f));
  const reply = 'Lesson\n```check\n[{"q":"Q","choices":["a","b"],"answer":1,"why":"w"},{"q":"bad"}]\n```';
  // (Kea 0.116.4: the choices are shuffled, so compare what they say: the same questions, and the answer still the
  // choice "b" whatever its place.)
  const sameAs = (c) => c.map((x) => ({ q: x.q, choices: [...x.choices].sort(), right: x.choices[x.answer], why: x.why }));
  assert.deepEqual(sameAs(P.checksOf(reply)), sameAs(T.checksOf(reply)));
  for (let i = 0; i < 10; i++) for (const c of [P.checksOf(reply)[0], T.checksOf(reply)[0]]) assert.equal(c.choices[c.answer], 'b');
  assert.equal(P.bodyOf(reply), T.bodyOf(reply));
  for (const s of ['{"right": true, "why": "Same."}', 'x {"right": false} y', '{"right":"yes"}', 'none']) assert.deepEqual(P.verdictOf(s), T.verdictOf(s));
});

/** A phone with the relay answering `answer(request)`, a study store, and whether it's signed in. */
function phone(answer, { signedIn = true, settings = {} } = {}) {
  const calls = [];
  const saved = {};
  const t = P.createPhoneTeach({
    request: async (o) => (calls.push(o), answer(o)),
    study: { questionOf: (k) => (k === mc.k ? { item: mc, courseCode: 'BIO1112', chapter: 'Chapter 2' } : null), lessons: (k) => saved[k] || [], saveLesson: (k, l) => (saved[k] = [...(saved[k] || []).filter((x) => x.id !== l.id), l]) },
    signedIn: async () => signedIn,
    setting: (k, d) => (k in settings ? settings[k] : d)
  });
  return { t, calls, saved };
}
const sse = (text, stop = 'end_turn') =>
  [
    'event: message_start',
    `data: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5 } } })}`,
    '',
    ...text.match(/.{1,7}/gs).map((piece) => `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } })}\n`),
    `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 9 } })}`,
    'data: {"type":"message_stop"}'
  ].join('\n');

test('a lesson is one streamed relay call (kind teach, Sonnet, 8000 tokens, effort medium) and is saved with the question', async () => {
  const text = '## Mitochondria\nThey make ATP.\n```check\n[{"q":"Where is ATP made?","choices":["Mitochondria","Nucleus"],"answer":0,"why":"Respiration."}]\n```';
  const { t, calls, saved } = phone(() => ({ status: 200, body: sse(text) }));
  const r = await t.teach('run1', { k: mc.k, answer: 0, right: false });
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.path, '/v1/ai/v1/messages');
  assert.equal(c.kind, 'teach');
  assert.ok(c.readMs >= 90000);
  const body = JSON.parse(c.body);
  // (Phase A, 2026-12-14: Opus, asked for strictly, adaptive thinking, 24,000 tokens, the instructions as a cached block.)
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(c.strictModel, true);
  assert.equal(body.max_tokens, 24000);
  assert.deepEqual(body.thinking, { type: 'adaptive' });
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.equal(body.stream, true);
  assert.deepEqual(body.system, [{ type: 'text', text: T.systemFor(2, false), cache_control: { type: 'ephemeral' } }]);
  assert.equal(r.lesson.model, 'claude-sonnet-5-5', 'stamped with the model the reply names');
  assert.equal(body.messages[0].content, T.lessonPrompt({ item: mc, courseCode: 'BIO1112', chapter: 'Chapter 2' }, { answer: 0, right: false, dunno: false, focus: '', again: false }));
  assert.equal(r.lesson.text, '## Mitochondria\nThey make ATP.');
  assert.equal(r.lesson.checks.length, 1);
  assert.equal(r.lesson.via, 'kea');
  assert.deepEqual(saved[mc.k], [r.lesson]);

  // A follow-up: the lesson it follows goes with it; the answer is added to the same lesson.
  const f = await t.teach('run2', { k: mc.k, lessonId: r.lesson.id, ask: 'Why not the nucleus?' });
  assert.equal(JSON.parse(calls[1].body).max_tokens, 12000, 'a follow-up is a short lesson');
  // (Kea 0.116.4: the question the lesson was about goes first, as on the PC.)
  assert.equal(JSON.parse(calls[1].body).messages[0].content, T.followupPrompt({ ask: 'Why not the nucleus?', lesson: r.lesson.text, earlier: [] }, T.lessonPrompt({ item: mc, courseCode: 'BIO1112', chapter: 'Chapter 2' }, { answer: null, right: null, dunno: false })));
  assert.equal(f.lesson.followups.length, 1);
  assert.equal(saved[mc.k].length, 1);
});

test('refusals come back in the relay’s words; signed out, offline and a stopped lesson say so and save nothing', async () => {
  const limit = phone(() => ({ status: 429, body: JSON.stringify({ type: 'error', error: 'You’ve used today’s AI allowance. It resets at midnight.', code: 'daily', retryAt: 123 }) }));
  assert.deepEqual(await limit.t.teach('a', { k: mc.k }), { error: 'You’ve used today’s AI allowance. It resets at midnight.', code: 'daily', retryAt: 123 });
  assert.deepEqual(limit.saved, {});

  const out = phone(() => ({ status: 200, body: '' }), { signedIn: false });
  assert.equal((await out.t.teach('b', { k: mc.k })).error, P.SIGN_IN_FIRST);
  assert.equal(out.calls.length, 0);
  assert.deepEqual(await out.t.route(), { via: 'none', error: P.SIGN_IN_FIRST });
  assert.equal((await phone(() => ({})).t.route()).via, 'kea');

  const offline = phone(() => Promise.reject(new Error('timeout')));
  assert.match((await offline.t.teach('c', { k: mc.k })).error, /Can’t reach your Kea account/);

  const declined = phone(() => ({ status: 200, body: sse('Sorry', 'refusal') }));
  assert.equal((await declined.t.teach('d', { k: mc.k })).error, 'Kea’s AI declined to answer this one.');

  let release;
  const slow = phone(() => new Promise((res) => (release = () => res({ status: 200, body: sse('## Late') }))));
  const p = slow.t.teach('e', { k: mc.k });
  await new Promise((r) => setTimeout(r, 10));
  slow.t.stopTeach('e');
  assert.equal((await p).stopped, true);
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(slow.saved, {});
  for (const s of [limit, out, offline, declined, slow]) assert.ok(!JSON.stringify(s.calls).includes('Claude'));
});

test('a typed answer is marked in one plain relay call (kind mark, 2000 tokens, effort medium, structured verdict)', async () => {
  const { t, calls } = phone(() => ({ status: 200, body: JSON.stringify({ type: 'message', content: [{ type: 'text', text: '{"right": true, "why": "Same idea."}' }], stop_reason: 'end_turn' }) }));
  assert.deepEqual(await t.mark('m1', { question: short, answer: 'less dense' }), { right: true, why: 'Same idea.' });
  const body = JSON.parse(calls[0].body);
  assert.equal(calls[0].kind, 'mark');
  assert.equal(body.max_tokens, 2000);
  assert.equal(body.output_config.effort, 'medium');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.match(body.messages[0].content, /<student_answer>/, 'the answer is fenced off as data');
  assert.equal(body.stream, undefined);
  assert.equal(body.system, T.MARK_SYSTEM);
  assert.ok(body.messages[0].content.includes('Model answer: Ice is less dense than water.') && body.messages[0].content.endsWith('</student_answer>') && body.messages[0].content.includes('less dense'));
  const bad = phone(() => ({ status: 503, body: JSON.stringify({ type: 'error', error: 'Kea’s AI features are paused for now. Try again later.', code: 'paused' }) }));
  assert.deepEqual(await bad.t.mark('m2', { question: short, answer: 'x' }), { error: 'Kea’s AI features are paused for now. Try again later.' });
  assert.ok((await phone(() => ({}), { signedIn: false }).t.mark('m3', { question: short, answer: 'x' })).error);
});
