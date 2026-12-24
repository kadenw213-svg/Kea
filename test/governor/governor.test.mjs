// The governor (electron/core/governor/governor.cjs, docs/contracts/stage10.md section 3): levels from each engine's
// limits, when background work may start, when it pauses and carries on, a job's own budget. A fake clock and a fake
// usage feed; no engine, no AI.
//   node --test test/governor/governor.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createGovernor } = require('../../electron/core/governor/governor.cjs');

const T0 = Date.parse('2026-12-23T10:00:00Z');
const MIN = 60000;
const HOUR = 60 * MIN;

/** A governor on a fake clock, with a usage feed and settings the test changes as it goes. */
function setup(kept) {
  const s = { t: T0, feed: {}, settings: {}, timers: [], wakes: 0, changes: 0, saved: kept || null };
  s.gov = createGovernor({
    now: () => s.t,
    setTimer(fn, ms) {
      const timer = { at: s.t + ms, fn };
      s.timers.push(timer);
      return () => (s.timers = s.timers.filter((x) => x !== timer));
    },
    setting: (k, d) => (k in s.settings ? s.settings[k] : d),
    reading: (engine) => s.feed[engine] || null,
    load: () => s.saved,
    save: (v) => (s.saved = JSON.parse(JSON.stringify(v))),
    onWake: () => s.wakes++,
    onChange: () => s.changes++
  });
  /** Move the clock on, running the timers that come due. */
  s.advance = (ms) => {
    s.t += ms;
    for (const timer of [...s.timers].sort((a, b) => a.at - b.at)) {
      if (timer.at > s.t) continue;
      s.timers = s.timers.filter((x) => x !== timer);
      timer.fn();
    }
  };
  return s;
}
const win = (used, inMs) => ({ used, resetsAt: T0 + inMs, status: '' });

test('plan windows: fine below the soft limit, no new work at it, running work pauses at the hard limit', () => {
  const s = setup();
  s.feed['claude-code'] = { fiveHour: win(0.42, 2 * HOUR), week: win(0.3, 50 * HOUR) };
  assert.equal(s.gov.level('claude-code').level, 'ok');
  assert.deepEqual(s.gov.admit({ engine: 'claude-code', running: 0 }), { ok: true });
  assert.equal(s.gov.shouldPause({ engine: 'claude-code' }), null);
  assert.deepEqual(s.gov.level('claude-code').windows.map((w) => [w.id, w.used]), [['fiveHour', 0.42], ['week', 0.3]]);

  // 80% of the 5-hour window: nothing new starts, except what the person is waiting for; what runs goes on.
  s.feed['claude-code'].fiveHour = win(0.81, 2 * HOUR);
  const soft = s.gov.level('claude-code');
  assert.equal(soft.level, 'soft');
  assert.equal(soft.why, 'The 5-hour limit is 81% used.');
  assert.equal(soft.resetsAt, T0 + 2 * HOUR);
  const held = s.gov.admit({ engine: 'claude-code', priority: 'normal', running: 0 });
  assert.equal(held.ok, false);
  assert.equal(held.retryAt, T0 + 2 * HOUR);
  assert.equal(s.gov.admit({ engine: 'claude-code', priority: 'low', running: 0 }).ok, false);
  assert.equal(s.gov.admit({ engine: 'claude-code', priority: 'high', running: 0 }).ok, true);
  assert.equal(s.gov.shouldPause({ engine: 'claude-code' }), null);

  // 95%: running work pauses, and nothing starts, high priority or not.
  s.feed['claude-code'].fiveHour = win(0.96, 2 * HOUR);
  assert.equal(s.gov.level('claude-code').level, 'hard');
  assert.deepEqual(s.gov.shouldPause({ engine: 'claude-code' }), { why: 'The 5-hour limit is 96% used.', resumeAt: T0 + 2 * HOUR });
  assert.equal(s.gov.admit({ engine: 'claude-code', priority: 'high', running: 0 }).ok, false);

  // The window resets: a reading from before the reset counts as empty, with no new reading needed.
  s.advance(2 * HOUR + MIN);
  assert.equal(s.gov.level('claude-code').level, 'ok');
  assert.equal(s.gov.admit({ engine: 'claude-code', running: 0 }).ok, true);

  // The weekly window decides when it is the fuller one; another engine is judged by itself.
  s.feed['claude-code'] = { fiveHour: win(0.1, 9 * HOUR), week: win(0.97, 60 * HOUR) };
  assert.equal(s.gov.level('claude-code').why, 'The weekly limit is 97% used.');
  assert.equal(s.gov.level('claude-code').resetsAt, T0 + 60 * HOUR);
  assert.equal(s.gov.level('codex').level, 'ok');
  // Codex's other windows (a free plan's one 30-day window).
  s.feed.codex = { fiveHour: null, week: null, windows: [{ minutes: 43200, used: 0.85, resetsAt: T0 + 200 * HOUR }] };
  assert.equal(s.gov.level('codex').why, 'The 30-day limit is 85% used.');
});

test('the person’s numbers: where soft and hard are, and how many jobs run at once', () => {
  const s = setup();
  s.feed['claude-code'] = { fiveHour: win(0.6, HOUR), week: null };
  assert.equal(s.gov.level('claude-code').level, 'ok');
  s.settings['governor.softAt'] = 50;
  s.settings['governor.hardAt'] = 60;
  assert.equal(s.gov.level('claude-code').level, 'hard');
  s.settings['governor.softAt'] = 90;
  s.settings['governor.hardAt'] = 70; // (never below the soft limit)
  assert.equal(s.gov.level('claude-code').level, 'ok');

  assert.equal(s.gov.maxJobs(), 3);
  const full = s.gov.admit({ engine: 'api', running: 3 });
  assert.equal(full.ok, false);
  assert.equal(full.full, true);
  assert.match(full.why, /3 background jobs are running already/);
  s.settings['governor.maxJobs'] = 1;
  assert.equal(s.gov.admit({ engine: 'api', running: 1 }).ok, false);
  assert.equal(s.gov.admit({ engine: 'api', running: 0 }).ok, true);
  const st = s.gov.state(['claude-code', 'api']);
  assert.deepEqual([st.softAt, st.hardAt, st.maxJobs], [90, 90, 1]);
  assert.equal(st.engines.api.level, 'ok');
});

test('an engine with no windows: the day’s background tokens against the amount the person set', () => {
  const s = setup();
  s.gov.spend('api', 900000);
  assert.equal(s.gov.level('api').level, 'ok', 'no daily amount set: never held back');
  s.settings['governor.dailyTokens'] = 1000000;
  const l = s.gov.level('api');
  assert.equal(l.level, 'soft');
  assert.equal(l.why, 'The daily amount for background work is 90% used.');
  assert.equal(l.resetsAt, Date.parse('2026-12-24T00:00:00Z'));
  s.gov.spend('api', 100000);
  assert.equal(s.gov.level('api').level, 'hard');
  assert.equal(s.gov.level('kea-account').level, 'ok', 'each engine is counted by itself');
  assert.equal(s.gov.state(['api']).today.byEngine.api, 1000000);
  // What was spent is kept across a restart, and starts again the next day.
  const again = setup(s.saved);
  again.settings['governor.dailyTokens'] = 1000000;
  assert.equal(again.gov.level('api').level, 'hard');
  again.advance(15 * HOUR);
  assert.equal(again.gov.level('api').level, 'ok');
  assert.deepEqual(again.gov.state(['api']).today, { day: '2026-12-24', byEngine: {} });
});

test('a run that hit the limit: the engine is held until it resets, the timer wakes the jobs, a good run clears it', () => {
  const s = setup();
  // The engine said when it resets.
  const until = s.gov.noteLimit('claude-code', { message: 'You’ve reached your Claude plan’s usage limit. resets 1pm', resetsAt: T0 + 3 * HOUR });
  assert.equal(until, T0 + 3 * HOUR);
  const l = s.gov.level('claude-code');
  assert.deepEqual([l.level, l.resetsAt], ['hard', T0 + 3 * HOUR]);
  assert.match(l.why, /usage limit/);
  assert.equal(s.timers.length, 1);
  s.advance(HOUR);
  assert.equal(s.wakes, 0);
  s.advance(2 * HOUR + MIN);
  assert.equal(s.wakes, 1, 'the jobs are looked at again after the reset');
  assert.equal(s.gov.level('claude-code').level, 'ok');

  // It didn't say: the fullest window's reset when one is nearly full…
  s.feed.codex = { fiveHour: win(0.99, 6 * HOUR), week: win(0.2, 90 * HOUR) };
  assert.equal(s.gov.noteLimit('codex', { message: 'limit' }), T0 + 6 * HOUR);
  // …else a wait that doubles: 15 minutes, 30, an hour, an hour.
  const at = s.t;
  assert.equal(s.gov.noteLimit('api', { message: 'Too many requests.' }), at + 15 * MIN);
  assert.equal(s.gov.noteLimit('api', {}), at + 30 * MIN);
  assert.equal(s.gov.noteLimit('api', {}), at + 60 * MIN);
  assert.equal(s.gov.noteLimit('api', {}), at + 60 * MIN);
  assert.equal(s.gov.level('api').level, 'hard');
  // A run that went through: the hold is over at once.
  s.gov.noteOk('api');
  assert.equal(s.gov.level('api').level, 'ok');
  assert.equal(s.gov.noteLimit('api', {}), at + 15 * MIN, 'and the wait starts from the beginning again');
  // The hold is kept across a restart.
  const again = setup(s.saved);
  again.t = s.t;
  assert.equal(again.gov.level('api').level, 'hard');
});

test('a job’s budget, from its size; where it stands; easy jobs on a cheaper model or another engine only when the person turned that on', () => {
  const s = setup();
  assert.equal(s.gov.budgetFor({}), 500000);
  assert.equal(s.gov.budgetFor({ size: 'small' }), 150000);
  assert.equal(s.gov.budgetFor({ size: 'large' }), 1500000);
  assert.equal(s.gov.budgetFor({ tokens: 42000 }), 42000);
  s.settings['governor.jobTokens'] = 200000;
  assert.equal(s.gov.budgetFor({ size: 'medium' }), 200000);
  assert.equal(s.gov.against(100000, 200000), 'ok');
  assert.equal(s.gov.against(160000, 200000), 'near');
  assert.equal(s.gov.against(200000, 200000), 'over');
  assert.equal(s.gov.against(999999, 0), 'ok');

  const same = { engine: 'claude-code', model: 'claude-opus-5-5', moved: '' };
  assert.deepEqual(s.gov.place({ engine: 'claude-code', model: 'claude-opus-5-5', easy: true, ready: ['codex'] }), same, 'off by default: the model the person chose');
  s.settings['governor.easy'] = 'cheaper';
  assert.deepEqual(s.gov.place({ engine: 'claude-code', model: 'claude-opus-5-5', easy: false }), same, 'only a job marked easy');
  assert.deepEqual(s.gov.place({ engine: 'claude-code', model: 'claude-opus-5-5', easy: true }), { engine: 'claude-code', model: 'claude-sonnet-5-5', moved: 'model' });
  assert.equal(s.gov.place({ engine: 'codex', model: 'gpt-5', easy: true }).model, 'gpt-5', 'an engine Kea knows no cheaper model for stays as it is');
  s.feed['claude-code'] = { fiveHour: win(0.97, HOUR), week: null };
  assert.equal(s.gov.place({ engine: 'claude-code', model: '', easy: true, ready: ['claude-code', 'codex'] }).engine, 'claude-code', 'moving to another engine is off by default');
  s.settings['governor.spill'] = true;
  assert.deepEqual(s.gov.place({ engine: 'claude-code', model: '', easy: true, ready: ['claude-code', 'codex'] }), { engine: 'codex', model: '', moved: 'engine' });
});

test('the chat is told when a level moves, and only then', () => {
  const s = setup();
  s.feed['claude-code'] = { fiveHour: win(0.5, HOUR), week: null };
  s.gov.noteReading(['claude-code']);
  const base = s.changes;
  s.feed['claude-code'].fiveHour = win(0.55, HOUR);
  s.gov.noteReading(['claude-code']);
  assert.equal(s.changes, base, 'the same level: nothing said');
  s.feed['claude-code'].fiveHour = win(0.9, HOUR);
  s.gov.noteReading(['claude-code']);
  assert.equal(s.changes, base + 1);
  assert.ok(s.wakes >= 1);
});
