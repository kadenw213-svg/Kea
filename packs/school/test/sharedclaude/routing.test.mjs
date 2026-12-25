// Where School's AI work runs (electron/core/engine/claudeRoute.cjs, packs/school/main/teach.cjs route()): on the AI
// the person chose in Settings → AI, always. Their own Claude at its limit or signed out says so and stops: nothing
// moves to the Kea account by itself, and the old switches for that (claude.ownOnly, claude.sharedFallback) are
// ignored. With no AI of their own: a lesson goes through the Kea account on an account the Kea owner marked, and
// for everyone else asking offers to set an AI up; a class scan or a question batch is asked through the Kea account
// (its server runs it only for the owner and marked accounts).
// A stand-in claude plays the person's own Claude Code; the Kea account is stubbed. No real Claude runs.
// Run: node --test packs/school/test/sharedclaude/routing.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-claude-route-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const route = require('../../../../electron/core/engine/claudeRoute.cjs');
const settings = require('../../../../electron/core/settings.cjs');
const plan = require('../../../../electron/core/engine/claudeCodeEngine.cjs');
const hub = require('../../../../electron/core/account/hub.cjs');
const acctFeatures = require('../../../../electron/core/account/features.cjs');
const teach = require('../../main/teach.cjs');
const runner = require('../../main/runner.cjs');
const FAKE = [process.execPath, path.join(import.meta.dirname, '..', '..', '..', '..', 'test', 'sharedclaude', 'fake-claude.cjs')];

const LIMIT_TEXT = 'Claude AI usage limit reached|1760035200';
const LIMIT_TEXT_2 = 'You’ve hit your session limit · resets 8:10pm';
const SIGNED_OUT = 'Invalid API key · Please run /login';

test('what stopped a Claude Code run: a usage limit or a signed-out Claude, read from Claude Code’s own output', () => {
  assert.equal(route.fallbackReason(LIMIT_TEXT), 'limit');
  assert.equal(route.fallbackReason(LIMIT_TEXT_2), 'limit');
  assert.equal(route.fallbackReason(SIGNED_OUT), 'signedOut');
  assert.equal(route.fallbackReason('Not logged in · Please run /login'), 'signedOut');
  // Ordinary failures: no fallback.
  for (const t of ['API Error: 529 overloaded', 'Request timed out', 'Prompt is too long', 'Error: tool failed', '', null]) assert.equal(route.fallbackReason(t), null, String(t));
  // A run that was stopped, whatever it said.
  assert.equal(route.fallbackReason(LIMIT_TEXT, { stopped: true }), null);
  assert.equal(route.noteFor('none'), 'Asked through your Kea account, because no AI of your own is set up here.');
});

// ---------- Teach ----------
const asked = [];
let ownClaude = FAKE;
let marked = false;
let owner = false;
beforeEach(() => {
  asked.length = 0;
  ownClaude = FAKE;
  marked = false;
  owner = false;
  delete process.env.FAKE_CLAUDE_FAIL;
  settings.set({ 'claude.ownOnly': null, 'claude.sharedFallback': null, 'ai.engine': 'claude-code' });
});
plan.findClaude = async () => ownClaude;
hub.signedIn = () => true;
hub.cached = () => ({ owner });
hub.accountJobs = () => marked || owner;
acctFeatures.accountFeatures = async () => ['sharedTeach', 'usageTracking'];
hub.requestTeach = async (body, onText) => {
  asked.push(body);
  onText('## Through the Kea account\n');
  return { text: '## Through the Kea account\nIt is 7.', model: 'claude-sonnet-5-5' };
};
const question = { type: 'mc', q: 'What is the pH of pure water at 25 C?', choices: ['5', '7', '9'], answer: 1 };
let n = 0;
const lesson = () => teach.teach(`req-${++n}`, { k: `q${n}`, question, courseCode: 'CHEM 1010', answer: 0, right: false });

test('own Claude: a lesson is written by it, and the Kea account isn’t asked', async () => {
  const r = await lesson();
  assert.ok(r.lesson, r.error);
  assert.match(r.lesson.text, /Neutral water/);
  assert.equal(r.lesson.via, undefined);
  assert.equal(r.note, undefined);
  assert.equal(asked.length, 0);
});

test('own Claude at its usage limit, signed out, or failing: the person sees its error, and nothing goes to the Kea account (a marked account too)', async () => {
  for (const mark of [false, true]) {
    marked = mark;
    for (const said of [LIMIT_TEXT_2, SIGNED_OUT, 'API Error: 529 overloaded']) {
      process.env.FAKE_CLAUDE_FAIL = said;
      const r = await lesson();
      assert.ok(r.error, said);
      assert.equal(r.lesson, undefined);
    }
  }
  assert.equal(asked.length, 0);
});

test('the switches from before Kea 0.223 are ignored: no fallback whatever they say, and no crash', async () => {
  for (const old of [{ 'claude.ownOnly': false }, { 'claude.ownOnly': true }, { 'claude.sharedFallback': true }, { 'claude.sharedFallback': false }, { 'study.teach.via': 'shared' }]) {
    settings.set({ 'claude.ownOnly': null, 'claude.sharedFallback': null, 'study.teach.via': null, ...old });
    marked = true;
    assert.equal(route.fallbackOn(), false, JSON.stringify(old));
    assert.equal((await teach.route()).via, 'own', JSON.stringify(old));
    process.env.FAKE_CLAUDE_FAIL = LIMIT_TEXT;
    assert.ok((await lesson()).error);
    delete process.env.FAKE_CLAUDE_FAIL;
  }
  assert.equal(asked.length, 0);
  assert.equal(typeof route.ownOnly, 'undefined');
  settings.set({ 'study.teach.via': null });
});

test('their Claude plan chosen but no Claude Code on this PC: it says so, and the Kea account isn’t asked', async () => {
  ownClaude = null;
  marked = true;
  const way = await teach.route();
  assert.equal(way.via, 'none');
  assert.match((await lesson()).error, /isn’t set up yet/);
  assert.equal(asked.length, 0);
});

test('no AI of their own: asking offers to set one up; a marked account’s lesson goes through the Kea account; the owner’s runs on the included AI', async () => {
  settings.set({ 'ai.engine': 'kea-account' });
  assert.equal(route.fallbackOn(), true);
  // Everyone else: the included AI's route, flagged so the window offers to set an AI up where the lesson would be.
  assert.deepEqual(await teach.route().then((w) => [w.via, w.setup]), ['kea', true]);
  // An account the owner marked: through the Kea account (and the Teach pane says so).
  marked = true;
  assert.deepEqual(await teach.route().then((w) => [w.via, w.setup]), ['shared', undefined]);
  const r = await lesson();
  assert.equal(r.lesson.via, 'shared');
  assert.equal(asked.length, 1);
  // Only the question and answers go: never a model or effort.
  assert.equal('model' in asked[0] || 'effort' in asked[0], false);
  // An account server without lessons (older): not offered, so it is the offer to set an AI up.
  acctFeatures.accountFeatures = async () => [];
  assert.deepEqual(await teach.route().then((w) => [w.via, w.setup]), ['kea', true]);
  acctFeatures.accountFeatures = async () => ['sharedTeach', 'usageTracking'];
  // Signed out, a marked account is asked to sign in (the route stays the Kea account's).
  hub.signedIn = () => false;
  assert.equal((await teach.route()).via, 'shared');
  hub.signedIn = () => true;
  // The Kea owner: the included AI, no offer.
  marked = false;
  owner = true;
  assert.deepEqual(await teach.route().then((w) => [w.via, w.setup]), ['kea', undefined]);
});

test('the Kea account says no (a limit): the person sees which limit, in this PC’s time', async () => {
  settings.set({ 'ai.engine': 'kea-account' });
  marked = true;
  const real = hub.requestTeach;
  hub.requestTeach = async () => {
    throw Object.assign(new Error('That’s your 20 lessons for today through your Kea account. More at midnight UTC, or use an AI of your own.'), { status: 429, data: { limit: 'explainersPerDay', retryAt: Date.now() + 3600_000 } })
  };
  try {
    const r = await lesson();
    assert.match(r.error, /20 lessons for today/);
    assert.ok(!/UTC/.test(r.error));
  } finally {
    hub.requestTeach = real;
  }
});

// ---------- Scans and question batches ----------
const fakeHub = (over = {}) => ({ signedIn: () => true, requestScan: async () => (fakeHub.calls.push('scan'), { status: 'queued', message: '' }), requestQuestions: async (a) => (fakeHub.calls.push(['questions', a]), { status: 'queued' }), ...over });
fakeHub.calls = [];

test('a class scan or a question batch with no AI of their own: asked through the Kea account, with the note; never from an AI of their own', async () => {
  const { sharedInstead, FALLBACK_TASKS } = runner._test;
  assert.deepEqual(FALLBACK_TASKS, ['import', 'practice']);
  settings.set({ 'ai.engine': 'kea-account' });
  fakeHub.calls.length = 0;
  const r = await sharedInstead({ task: 'import', arg: '' }, 'none', fakeHub());
  assert.equal(r.ok, true);
  assert.match(r.note, /^Asked through your Kea account, because no AI of your own is set up here\./);
  assert.deepEqual(fakeHub.calls, ['scan']);
  // (Kea 0.117: a new class's scan names that class, so the per-term limit is per class.)
  const asked = [];
  await sharedInstead({ task: 'import', arg: 'CHE1011 -- new class shell: {"course_code":"CHE1011","org_unit_id":"55"}' }, 'none', fakeHub({ requestScan: async (o) => (asked.push(o), { status: 'queued' }) }));
  await sharedInstead({ task: 'import', arg: '' }, 'none', fakeHub({ requestScan: async (o) => (asked.push(o), { status: 'queued' }) }));
  assert.deepEqual(asked, [{ codes: ['CHE1011'] }, {}]);
  // Other runs (the daily check, textbooks, guides) aren't handed over.
  for (const task of ['daily', 'sync', 'study', 'guides', 'lookup']) assert.equal((await sharedInstead({ task, arg: '' }, 'none', fakeHub())).ok, false, task);
  // Signed out of the Kea account, or the account server says no (its plain line): not handed over.
  assert.equal((await sharedInstead({ task: 'import', arg: '' }, 'none', fakeHub({ signedIn: () => false }))).ok, false);
  const no = await sharedInstead({ task: 'import', arg: '' }, 'none', fakeHub({ requestScan: async () => { throw new Error('Class scans run on an AI of your own. Your classes still update without any AI.'); } }));
  assert.deepEqual(no, { ok: false, error: 'Class scans run on an AI of your own. Your classes still update without any AI.' });
  // An AI of their own, whichever: nothing is handed over, whatever stopped it and whatever the old switches say.
  for (const engine of ['claude-code', 'codex', 'gemini-cli', 'api']) {
    settings.set({ 'ai.engine': engine, 'claude.ownOnly': false, 'claude.sharedFallback': true });
    for (const why of ['none', 'limit', 'signedOut']) assert.equal((await sharedInstead({ task: 'import', arg: '' }, why, fakeHub())).ok, false, `${engine} ${why}`);
  }
  settings.set({ 'ai.engine': 'kea-account', 'claude.ownOnly': null, 'claude.sharedFallback': null });
  // Never in a worker copy (the owner's Claude already).
  process.env.KEA_WORKER_JOB = 'j';
  try {
    assert.equal((await sharedInstead({ task: 'import', arg: '' }, 'none', fakeHub())).ok, false);
  } finally {
    delete process.env.KEA_WORKER_JOB;
  }
});
