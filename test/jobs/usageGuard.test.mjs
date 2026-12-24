// Nothing is cut off halfway at a usage limit (the owner's request, 2026-12-24): background work winds down before
// the limit, pauses where nothing is lost, and carries on from what it kept. Each test here failed before its fix.
// A scripted stand-in for the engines (no AI), Claude Code's own stream reader on written stream-json lines, a fake
// clock and a fake usage feed.
//   node --test test/jobs/usageGuard.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-usage-guard-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
electron._paths.userData = path.join(root, 'userData');
electron._paths.appData = electron._paths.userData;
fs.mkdirSync(electron._paths.userData, { recursive: true });

const { createJobs } = require('../../electron/core/jobs/jobs.cjs');
const { createGovernor } = require('../../electron/core/governor/governor.cjs');
const jobTools = require('../../electron/core/jobs/tools.cjs');
const claude = require('../../electron/core/engine/claudeCodeEngine.cjs');
const research = require('../../electron/core/brain/research.cjs');

const T0 = new Date(2026, 11, 23, 10, 0, 0).getTime();
const MIN = 60000;
const HOUR = 60 * MIN;
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

/** The engines' stand-in: each run is scripted by the test (emit events, finish with an outcome). */
function fakeAdapter({ live = true } = {}) {
  const runs = [];
  let n = 0;
  function make(spec, id, session) {
    const listeners = new Set();
    let resolve;
    const done = new Promise((r) => (resolve = r));
    const r = {
      id,
      spec,
      session: session || `sess-${++n}`,
      resumed: session || null,
      sent: [],
      ended: false,
      emit: (ev) => listeners.forEach((l) => l(ev)),
      work(tokens = 1000, tool = 'Edit') {
        r.emit({ type: 'usage', id: 'm', input: tokens, output: 0, cached: 0, context: tokens });
        r.emit({ type: 'tool', id: 'tw', name: tool, title: tool, input: {}, own: true });
        r.emit({ type: 'tool-result', id: 'tw', ok: true, text: 'ok' });
      },
      finish(out = {}) {
        if (r.ended) return;
        r.ended = true;
        resolve({ session: r.session, usage: { input: 0, output: 0, cached: 0 }, turns: 1, steps: 0, ...out });
      }
    };
    runs.push(r);
    queueMicrotask(() => r.emit({ type: 'started', engine: spec.engine, session: r.session }));
    return { id, on: (l) => (listeners.add(l), () => listeners.delete(l)), stop: () => r.finish({ stopped: true }), done };
  }
  return {
    runs,
    last: () => runs.at(-1),
    capabilities: (engine) => ({ ownFileTools: engine === 'claude-code', subAgents: engine === 'claude-code' }),
    start: (spec, id) => make(spec, id, null),
    resume: (spec, session, id) => make(spec, id, session),
    live: () => live,
    send(id, content) {
      const r = runs.find((x) => x.id === id && !x.ended);
      if (!r) return false;
      r.sent.push(content[0].text);
      return true;
    },
    stop(id) {
      const r = runs.find((x) => x.id === id && !x.ended);
      if (r) r.finish({ stopped: true });
      return true;
    }
  };
}

let n = 0;
function setup(o = {}) {
  const dir = path.join(root, `case${++n}`);
  fs.mkdirSync(path.join(dir, 'Media'), { recursive: true });
  const s = { t: T0, feed: {}, timers: [], events: [], refreshed: [] };
  s.adapter = o.adapter || fakeAdapter();
  s.gov = createGovernor({
    now: () => s.t,
    setTimer(fn, ms) {
      const timer = { at: s.t + ms, fn };
      s.timers.push(timer);
      return () => (s.timers = s.timers.filter((x) => x !== timer));
    },
    setting: (k, d) => (o.settings && k in o.settings ? o.settings[k] : d),
    reading: (engine) => s.feed[engine] || null,
    refresh: o.refresh === false ? undefined : (engine) => void s.refreshed.push(engine),
    load: () => null,
    save: () => {},
    onWake: () => s.jobs.tick()
  });
  s.jobs = createJobs({
    file: path.join(dir, 'jobs.json'),
    now: () => s.t,
    adapter: s.adapter,
    governor: s.gov,
    choice: () => ({ engine: 'claude-code', model: 'claude-opus-5-5', effort: 'high' }),
    project: () => ({ id: 'Media', name: 'Media', dir: path.join(dir, 'Media') }),
    brief: () => '',
    emit: (ev) => s.events.push(ev),
    connectors: false,
    graceMs: 60000,
    subGraceMs: 10 * MIN,
    // (The real timers, moved by the test's clock.)
    setTimeout: (fn, ms) => {
      const timer = { at: s.t + ms, fn };
      s.timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => (s.timers = s.timers.filter((x) => x !== timer))
  });
  s.advance = (ms) => {
    s.t += ms;
    for (const timer of [...s.timers].sort((a, b) => a.at - b.at)) {
      if (timer.at > s.t) continue;
      s.timers = s.timers.filter((x) => x !== timer);
      timer.fn();
    }
  };
  /** The engine's reading changed (Claude Code's rate_limit_event → the governor: governor/index.cjs). */
  s.reading = (five, at = s.t) => {
    s.feed['claude-code'] = { fiveHour: { used: five, resetsAt: T0 + 2 * HOUR, status: '' }, week: { used: 0.2, resetsAt: T0 + 90 * HOUR, status: '' }, at };
    s.gov.noteReading(['claude-code']);
  };
  return s;
}

test('approaching the limit with no model call of its own to check at (sub-agents at work, a long tool): the reading alone pauses the job at its next checkpoint', async () => {
  const s = setup();
  s.reading(0.5);
  const j = s.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  const run = s.adapter.last();
  run.work(2000);
  // The window fills while the job's own conversation says nothing (its sub-agents are reading): Claude Code reports
  // it (a `limits` event), and no `usage` event follows.
  s.reading(0.96);
  assert.equal(run.ended, false, 'not cut off in the middle of a step');
  run.emit({ type: 'tool', id: 't2', name: 'WebFetch', title: 'WebFetch', input: {}, own: true });
  run.emit({ type: 'tool-result', id: 't2', ok: true, text: 'ok' });
  await settle();
  const p = s.jobs.get(j.id);
  assert.equal(p.state, 'paused', 'paused at the checkpoint, before the engine’s own limit ends the turn');
  assert.deepEqual(p.pause, { reason: 'limit', why: 'The 5-hour limit is 96% used.', resumeAt: T0 + 2 * HOUR });
});

test('at the soft level a running job is told once, in its running conversation, to save as it goes and to leave a note of where it is', async () => {
  const s = setup();
  s.reading(0.5);
  const j = s.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  const run = s.adapter.last();
  run.work(2000);
  assert.deepEqual(run.sent, []);
  s.reading(0.83);
  assert.equal(run.sent.length, 1, 'told when the reading moved, not at the next model call');
  assert.match(run.sent[0], /^\[Kea: your AI’s 5-hour limit is 83% used\. This job may be paused soon and carried on after the limit resets/);
  assert.match(run.sent[0], /save/i);
  assert.match(run.sent[0], /job_handoff/);
  assert.match(run.sent[0], /sub-agents/);
  run.work(500);
  s.reading(0.85);
  assert.equal(run.sent.length, 1, 'once');
  assert.equal(s.jobs.get(j.id).state, 'running', 'it goes on working');

  // An engine that reads a message only after its answer is not sent one: it would run a turn nobody asked for.
  const s2 = setup({ adapter: fakeAdapter({ live: false }) });
  s2.reading(0.5);
  s2.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  s2.adapter.last().work(2000);
  s2.reading(0.83);
  assert.deepEqual(s2.adapter.last().sent, []);
});

/** Claude Code's stream-json lines → the events Kea's engine sends on (claudeCodeEngine.cjs eventsOf). */
function claudeEvents(lines) {
  const st = claude.newState();
  return lines.flatMap((l) => claude.eventsOf(st, l));
}
const usage = { input_tokens: 900, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const SUB_AGENTS = [
  // The job's own conversation starts two sub-agents in one message.
  { type: 'assistant', message: { id: 'msg_1', usage, content: [{ type: 'tool_use', id: 'task_a', name: 'Task', input: { description: 'Angle 1' } }, { type: 'tool_use', id: 'task_b', name: 'Task', input: { description: 'Angle 2' } }] } },
  // Sub-agent A reads a page (its own tool call and result).
  { type: 'assistant', parent_tool_use_id: 'task_a', message: { id: 'msg_a1', usage, content: [{ type: 'tool_use', id: 'fetch_a1', name: 'WebFetch', input: {} }] } },
  { type: 'user', parent_tool_use_id: 'task_a', message: { content: [{ type: 'tool_result', tool_use_id: 'fetch_a1', content: 'page text' }] } }
];
const SUB_AGENTS_BACK = [
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'task_a', content: 'Findings of angle 1' }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'task_b', content: 'Findings of angle 2' }] } }
];

test('sub-agents at work when the hard level is reached: the job is not stopped at a sub-agent’s own step (that would throw away what they read); it pauses when they have handed back', async () => {
  const s = setup();
  s.reading(0.5);
  const j = s.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  const run = s.adapter.last();
  // The hard level is reached as the job's own conversation starts its sub-agents; then one of them reads a page.
  s.reading(0.96);
  for (const ev of claudeEvents(SUB_AGENTS)) run.emit(ev);
  await settle();
  assert.equal(run.ended, false, 'a sub-agent finishing one page is not a place to stop: both are still working');
  assert.equal(s.jobs.get(j.id).state, 'running');
  // The usual minute passes: still waiting for them, as long as they are at work.
  s.advance(2 * MIN);
  assert.equal(run.ended, false);
  const [backA, backB] = claudeEvents2(SUB_AGENTS, SUB_AGENTS_BACK);
  run.emit(backA);
  await settle();
  assert.equal(run.ended, false, 'one is back, the other still at work');
  run.emit(backB);
  await settle();
  assert.equal(s.jobs.get(j.id).state, 'paused');

  // Never for ever: sub-agents that don't come back are stopped after the longer wait.
  const s2 = setup();
  s2.reading(0.5);
  const k = s2.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  const run2 = s2.adapter.last();
  s2.reading(0.96);
  for (const ev of claudeEvents(SUB_AGENTS)) run2.emit(ev);
  s2.advance(9 * MIN);
  assert.equal(run2.ended, false);
  s2.advance(2 * MIN);
  await settle();
  assert.equal(s2.jobs.get(k.id).state, 'paused');
});
/** The events of `more`, read after `before` in the same stream. */
function claudeEvents2(before, more) {
  const st = claude.newState();
  for (const l of before) claude.eventsOf(st, l);
  return more.flatMap((l) => claude.eventsOf(st, l));
}

test('cut off mid-turn at the limit, and the engine no longer has the conversation at the reset: the job starts again with its own note of where it was and what it was writing', async () => {
  const s = setup();
  const reg = jobTools.records(s.jobs, { now: () => s.t });
  const tool = (id) => reg.self.find((t) => t.id === id);
  s.reading(0.5);
  const j = s.jobs.start({ goal: 'Compare the three schedulers.', title: 'Schedulers' }, { chat: 'tab-1' });
  await settle();
  const run = s.adapter.last();
  run.work(2000);
  s.jobs.report(`job:${j.id}`, 'Two of three read');
  assert.ok(tool('job_handoff'), 'a job can leave a note of where it is');
  const noted = await tool('job_handoff').run({ note: 'Done: Buffer and Later compared, table in schedulers.md. Next: read Hootsuite’s pricing page, then fill its column.' }, { chat: `job:${j.id}` });
  assert.match(typeof noted === 'string' ? noted : noted.text, /^Kept\./);
  run.emit({ type: 'text', id: 'a', delta: 'Hootsuite’s Professional plan is $99 a month for one user, which ' });
  // The engine's own limit ends the turn in the middle of the sentence.
  run.finish({ error: 'You’ve reached your Claude plan’s usage limit. resets 3:20pm', errorKind: 'limit' });
  await settle();
  const p = s.jobs.get(j.id);
  assert.equal(p.state, 'paused');
  assert.equal(s.jobs.status(j.id).handoff.note, 'Done: Buffer and Later compared, table in schedulers.md. Next: read Hootsuite’s pricing page, then fill its column.');

  // The reset the engine named, not a guess: 3:20 PM today (and a few minutes' grace).
  const at = new Date(T0);
  at.setHours(15, 20, 0, 0);
  assert.equal(p.pause.resumeAt, at.getTime() + 3 * MIN, 'carries on when the engine said the limit resets');

  s.advance(p.pause.resumeAt - s.t + MIN);
  await settle();
  const again = s.adapter.last();
  assert.equal(again.resumed, run.session);
  assert.match(again.spec.content[0].text, /\[Your own note from before it stopped: Done: Buffer and Later compared, table in schedulers\.md\. Next: read Hootsuite’s pricing page, then fill its column\.\]/);
  // The engine has lost that conversation: once more from the goal, with everything Kea itself kept.
  again.finish({ error: 'No conversation found with that session.', errorKind: 'failed' });
  await settle();
  const fresh = s.adapter.last();
  assert.equal(fresh.resumed, null);
  const said = fresh.spec.content[0].text;
  assert.match(said, /The job: Compare the three schedulers\./);
  assert.match(said, /- Two of three read/);
  assert.match(said, /\[Your own note from before it stopped: Done: Buffer and Later compared/);
  assert.match(said, /\[What you were writing when it stopped: “Hootsuite’s Professional plan is \$99 a month for one user, which”\]/);

  // Once it has worked on past that point, the old note and the cut-off words are behind it; a new note stays.
  fresh.work(500);
  assert.equal(s.jobs.status(j.id).handoff, null);
  await tool('job_handoff').run({ note: 'Done: all three compared. Next: write the recommendation.' }, { chat: `job:${j.id}` });
  fresh.work(500);
  assert.equal(s.jobs.status(j.id).handoff.note, 'Done: all three compared. Next: write the recommendation.');
  fresh.finish({ text: 'Compared: schedulers.md.' });
  await settle();
  assert.equal(s.jobs.get(j.id).state, 'done');
  assert.equal(s.jobs.status(j.id).handoff, null, 'a finished job has nothing to carry on from');
});

test('the reading is kept fresh while background work depends on it: an old one is asked for again, at most every ten minutes, and never when it is new', async () => {
  const s = setup();
  // Read two hours ago, at 40%: the person has used their plan elsewhere since (Claude Code in a terminal).
  s.reading(0.4, T0 - 2 * HOUR);
  s.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  assert.deepEqual(s.refreshed, ['claude-code'], 'asked for again when a job starts on an old reading');
  const run = s.adapter.last();
  run.work(1000);
  run.work(1000);
  assert.equal(s.refreshed.length, 1, 'not with every step');
  s.advance(11 * MIN);
  run.work(1000);
  assert.equal(s.refreshed.length, 2, 'again when it is still old ten minutes on');
  // The new reading arrives, and it is past the hard level: the running job pauses at its next checkpoint.
  s.reading(0.97);
  run.work(100);
  await settle();
  assert.equal(s.jobs.list({})[0].state, 'paused');
  s.advance(30 * MIN);
  assert.equal(s.refreshed.length, 2, 'nothing is running or waiting to start before the reset: nothing is asked');

  // A reading that is new is never asked for again; an engine with no reading to refresh neither.
  const s2 = setup();
  s2.reading(0.4);
  s2.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  s2.adapter.last().work(1000);
  assert.deepEqual(s2.refreshed, []);
  const g = createGovernor({ now: () => T0, reading: () => ({ fiveHour: { used: 0.4, resetsAt: T0 + HOUR }, at: T0 - 2 * HOUR }) });
  assert.equal(g.keepFresh('claude-code'), false, 'no way to refresh: nothing happens');
  // Turned off in Settings → AI → Advanced: readings are taken only as they come.
  const s3 = setup({ settings: { 'governor.refresh': false } });
  s3.reading(0.4, T0 - 2 * HOUR);
  s3.jobs.start({ goal: 'Research posting times.' }, { chat: 'tab-1' });
  await settle();
  assert.deepEqual(s3.refreshed, []);
});

test('research: sub-agents keep their own findings as they check them, so a pause or a limit loses none', () => {
  const rules = research.rules({}, { subAgents: true });
  assert.match(rules, /Tell each to keep every finding itself with research_save as soon as it has checked it/);
  assert.match(rules, /When Kea tells you the budget is nearly used or the AI’s limit is near/);
  assert.doesNotMatch(research.rules({}, { subAgents: false }), /sub-agents/);
});
