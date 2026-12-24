// The governor: background work never just dies at a limit, and never eats the limit the person needs to keep talking.
// (docs/contracts/stage10.md, section 3; Kea Suite plans/kea/rethink/build-plan.md 1.1 and Stage 10.)
//
// It governs background work only: jobs a chat started, and the packs' own background jobs. A chat the person is
// typing in is never held back by it (the engine itself says when its limit is reached).
//
// For each engine it reads how full its limits are:
//   - an engine with plan windows (Claude Code's 5-hour and weekly windows, Codex's): how much of each is used;
//   - any other (an API key, a model on this PC, the Kea account, Gemini CLI, Antigravity CLI): the tokens background
//     work used on it today, against the daily amount the person set (none by default);
//   - a run that ended with "limit reached": that engine is at its limit until it resets (or, when the engine doesn't
//     say when, for a wait that doubles: 15 minutes, 30, an hour).
// From that, a level:
//   ok     everything runs
//   soft   no new background work starts (it waits in the queue); what is running goes on. Jobs marked high
//          priority still start.
//   hard   running background work is paused at its next checkpoint, and carries on by itself after the reset.
// The reading is only as good as it is new: the person may have used their plan elsewhere since (Claude Code in a
// terminal). While background work depends on it, a reading older than ten minutes is asked for again (keepFresh).
// Each job also has its own budget in tokens: near it the job is told to wrap up; at it the job pauses and the person
// is asked in the chat whether it should go on.
//
// No Electron in here: the clock, the timers, the readings and the settings are handed in, so the tests drive it
// with a fake clock and a fake usage feed.
'use strict';

const PRIORITIES = ['high', 'normal', 'low'];
const SIZES = { small: 0.3, medium: 1, large: 3 };
const BACKOFF = [15, 30, 60]; // minutes, when a limit doesn't say when it resets
const STALE_MS = 10 * 60000; // a reading older than this is asked for again while background work depends on it
const { NAMES_RESET, resetTime } = require('../engine/runStops.cjs');
const DEFAULTS = { softAt: 80, hardAt: 95, maxJobs: 3, jobTokens: 500000, dailyTokens: 0 };
// The cheaper model an "easy" job may run on, per engine ('' or none: the same model).
const CHEAPER = { 'claude-code': 'claude-sonnet-5-5' };

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * o.now()                  ms
 * o.setTimer(fn, ms)       → cancel()   (default: setTimeout, unref'd)
 * o.setting(key, fallback) the person's settings (governor.*)
 * o.reading(engine)        the engine's last usage reading (adapter.usage): { fiveHour, week, windows? } with
 *                          used 0–1 and resetsAt in ms, or anything else for an engine without windows
 * o.refresh(engine)        ask the engine for its reading again (left out: readings are taken as they come)
 * o.load() / o.save(state) what is kept between starts: reactive limits and the day's background tokens
 * o.onWake()               a limit may have lifted: look at what is waiting
 * o.onChange()             the levels changed (the chat's budget chip)
 */
function createGovernor(o = {}) {
  const now = o.now || (() => Date.now());
  const setTimer =
    o.setTimer ||
    ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return () => clearTimeout(t);
    });
  const setting = (k, d) => {
    try {
      const v = o.setting ? o.setting(k, d) : d;
      return v === undefined || v === null || v === '' ? d : v;
    } catch {
      return d;
    }
  };
  const kept = (() => {
    try {
      const v = o.load ? o.load() : null;
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  })();
  /** engine -> { until, why, strikes }: a limit a run ran into. */
  const limits = kept.limits && typeof kept.limits === 'object' ? kept.limits : {};
  /** { day, byEngine: { engine: tokens } }: what background work used today. */
  let spent = kept.spent && kept.spent.day === day(now()) ? kept.spent : { day: day(now()), byEngine: {} };
  let cancelWake = null;
  let wakeAt = 0;
  let lastLevels = '';

  const save = () => {
    try {
      o.save?.({ limits, spent });
    } catch {}
  };
  const today = () => {
    if (spent.day !== day(now())) spent = { day: day(now()), byEngine: {} };
    return spent;
  };

  const softAt = () => Math.min(100, Math.max(10, num(setting('governor.softAt', DEFAULTS.softAt), DEFAULTS.softAt))) / 100;
  const hardAt = () => Math.max(softAt(), Math.min(100, num(setting('governor.hardAt', DEFAULTS.hardAt), DEFAULTS.hardAt)) / 100);
  const maxJobs = () => Math.min(8, Math.max(1, Math.round(num(setting('governor.maxJobs', DEFAULTS.maxJobs), DEFAULTS.maxJobs))));
  const dailyTokens = () => Math.max(0, num(setting('governor.dailyTokens', DEFAULTS.dailyTokens), 0));

  /** An engine's windows as one list: [{ id, label, used (0–1), resetsAt }]. A window past its reset counts as empty. */
  function windowsOf(engine) {
    let r = null;
    try {
      r = o.reading ? o.reading(engine) : null;
    } catch {}
    const out = [];
    const add = (id, label, w) => {
      if (!w || !Number.isFinite(Number(w.used))) return;
      const resetsAt = w.resetsAt ? Number(w.resetsAt) : null;
      out.push({ id, label, used: resetsAt && resetsAt <= now() ? 0 : Math.max(0, Number(w.used)), resetsAt });
    };
    if (r && typeof r === 'object') {
      add('fiveHour', '5-hour limit', r.fiveHour);
      add('week', 'weekly limit', r.week);
      // (A plan with other windows: Codex's free plan has one 30-day window.)
      for (const w of Array.isArray(r.windows) ? r.windows : []) {
        const m = Number(w && w.minutes) || 0;
        if (m === 300 || m === 10080 || !m) continue;
        add(`${m}m`, m >= 1440 ? `${Math.round(m / 1440)}-day limit` : `${Math.round(m / 60)}-hour limit`, w);
      }
    }
    const cap = dailyTokens();
    if (!out.length && cap > 0) {
      const used = (today().byEngine[engine] || 0) / cap;
      const midnight = Date.parse(`${day(now())}T00:00:00Z`) + 86400000;
      out.push({ id: 'day', label: 'daily amount for background work', used, resetsAt: midnight });
    }
    return out;
  }

  /** How things stand for an engine: { level, why, resetsAt, windows }. */
  function level(engine) {
    const id = String(engine || '');
    const windows = windowsOf(id);
    const hit = limits[id];
    if (hit && hit.until > now()) return { level: 'hard', why: hit.why || 'The AI’s limit is reached.', resetsAt: hit.until, windows };
    if (hit) {
      delete limits[id];
      save();
    }
    let worst = { level: 'ok', why: '', resetsAt: null };
    for (const w of windows) {
      const l = w.used >= hardAt() ? 'hard' : w.used >= softAt() ? 'soft' : 'ok';
      if (l === 'ok') continue;
      const pct = Math.round(w.used * 100);
      const why = `The ${w.label} is ${pct}% used.`;
      // (The worst window decides; among equals, the one that resets last.)
      if (worst.level === 'ok' || (l === 'hard' && worst.level === 'soft') || (l === worst.level && (w.resetsAt || 0) > (worst.resetsAt || 0))) worst = { level: l, why, resetsAt: w.resetsAt };
    }
    return { ...worst, windows };
  }

  /** May a new piece of background work start on this engine now? → { ok } or { ok: false, why, retryAt }. */
  function admit({ engine, priority = 'normal', running = 0 }) {
    if (running >= maxJobs()) return { ok: false, why: `${maxJobs()} background job${maxJobs() === 1 ? ' is' : 's are'} running already.`, retryAt: null, full: true };
    const l = level(engine);
    if (l.level === 'hard' || (l.level === 'soft' && priority !== 'high')) return { ok: false, why: l.why, retryAt: l.resetsAt || null, level: l.level };
    return { ok: true };
  }

  /** Should running background work on this engine pause at its next checkpoint? → null or { why, resumeAt }. */
  function shouldPause({ engine }) {
    const l = level(engine);
    return l.level === 'hard' ? { why: l.why, resumeAt: l.resetsAt || now() + BACKOFF[0] * 60000 } : null;
  }

  /** A run on this engine ended at its limit. `resetsAt`: when the engine said it resets, if it did. → when to try again. */
  function noteLimit(engine, { message = '', resetsAt = null } = {}) {
    const id = String(engine || '');
    const windows = windowsOf(id).filter((w) => w.resetsAt && w.resetsAt > now());
    // (The engine's own time, else the fullest window's reset, else a wait that doubles.)
    const fullest = windows.sort((a, b) => b.used - a.used)[0];
    const strikes = ((limits[id] && limits[id].strikes) || 0) + 1;
    // (The engine's own words: "resets 3:20pm". Read by the same code the School scans pause by.)
    if (!(resetsAt && resetsAt > now()) && NAMES_RESET.test(String(message || ''))) {
      try {
        resetsAt = resetTime(String(message), new Date(now())).getTime();
      } catch {}
    }
    const until = resetsAt && resetsAt > now() ? Number(resetsAt) : fullest && fullest.used >= softAt() ? fullest.resetsAt : now() + BACKOFF[Math.min(strikes, BACKOFF.length) - 1] * 60000;
    limits[id] = { until, why: String(message || 'The AI’s limit is reached.').slice(0, 300), strikes };
    save();
    wakeBy(until);
    changed();
    return until;
  }
  /** A run on this engine went through: a limit it ran into before is over. */
  function noteOk(engine) {
    const id = String(engine || '');
    if (!limits[id]) return;
    delete limits[id];
    save();
    changed();
  }

  /**
   * Background work depends on this engine's reading now: one that is old (or was never taken) is asked for again,
   * at most every ten minutes. → true when it was asked. (Settings → AI → Advanced, "Check my AI’s limits while
   * background work runs".)
   */
  const asked = {};
  function keepFresh(engine) {
    const id = String(engine || '');
    if (!o.refresh || setting('governor.refresh', true) === false) return false;
    let r = null;
    try {
      r = o.reading ? o.reading(id) : null;
    } catch {}
    const at = r && typeof r === 'object' ? Number(r.at) || 0 : 0;
    if (now() - at < STALE_MS || now() - (asked[id] || 0) < STALE_MS) return false;
    asked[id] = now();
    try {
      o.refresh(id);
    } catch {}
    return true;
  }

  /** Tokens background work used on an engine (counted against the daily amount, and shown on the Usage page). */
  function spend(engine, tokens) {
    const t = Math.max(0, Math.round(Number(tokens) || 0));
    if (!t) return;
    const s = today();
    s.byEngine[String(engine || '')] = (s.byEngine[String(engine || '')] || 0) + t;
    save();
    changed();
  }

  /** A job's budget in tokens, from its size (small, medium, large) or a number it was given. */
  function budgetFor({ size, tokens } = {}) {
    if (Number(tokens) > 0) return Math.round(Number(tokens));
    const base = Math.max(10000, num(setting('governor.jobTokens', DEFAULTS.jobTokens), DEFAULTS.jobTokens));
    return Math.round(base * (SIZES[size] || 1));
  }
  /** Where a job stands against its budget: 'ok', 'near' (80%: told to wrap up) or 'over' (it pauses and asks). */
  const against = (used, budget) => (!(budget > 0) ? 'ok' : used >= budget ? 'over' : used >= budget * 0.8 ? 'near' : 'ok');

  /**
   * Which engine and model a job runs on. An easy job may go to the engine's cheaper model (Settings → AI → Advanced,
   * "Easy background jobs run on"), and, when its engine is at its limit, to another engine that is ready (off unless
   * the person turned it on). `ready`: the other engines that are installed and signed in, best first.
   */
  function place({ engine, model = '', easy = false, ready = [] }) {
    const out = { engine, model, moved: '' };
    if (!easy) return out;
    if (setting('governor.easy', 'same') === 'cheaper' && CHEAPER[engine] && (!model || /fable|opus/.test(model))) {
      out.model = CHEAPER[engine];
      out.moved = 'model';
    }
    if (setting('governor.spill', false) === true && level(engine).level !== 'ok') {
      const other = ready.find((e) => e !== engine && level(e).level === 'ok');
      if (other) Object.assign(out, { engine: other, model: '', moved: 'engine' });
    }
    return out;
  }

  /** Call onWake at (or just after) a time, keeping only the earliest one asked for. */
  function wakeBy(at) {
    const when = Math.max(now() + 1000, Number(at) || 0);
    if (cancelWake && wakeAt && wakeAt <= when) return;
    cancelWake?.();
    wakeAt = when;
    cancelWake = setTimer(() => {
      cancelWake = null;
      wakeAt = 0;
      changed();
      try {
        o.onWake?.();
      } catch {}
    }, when - now() + 500);
  }

  function changed() {
    try {
      o.onChange?.();
    } catch {}
  }
  /** The engine's reading changed (a `limits` event, a refresh): say so when a level moved. */
  function noteReading(engines) {
    const sig = (engines || []).map((e) => `${e}:${level(e).level}`).join(',');
    if (sig === lastLevels) return;
    lastLevels = sig;
    changed();
    try {
      o.onWake?.();
    } catch {}
  }

  /** For the window: every engine asked about, the day's background tokens, and the numbers in force. */
  function state(engines = []) {
    return {
      engines: Object.fromEntries(engines.map((e) => [e, level(e)])),
      today: { day: today().day, byEngine: { ...today().byEngine } },
      softAt: Math.round(softAt() * 100),
      hardAt: Math.round(hardAt() * 100),
      maxJobs: maxJobs(),
      dailyTokens: dailyTokens(),
      jobTokens: budgetFor({})
    };
  }

  return { level, admit, shouldPause, noteLimit, noteOk, keepFresh, spend, budgetFor, against, place, wakeBy, noteReading, state, maxJobs, stop: () => cancelWake?.() };
}

module.exports = { createGovernor, PRIORITIES, SIZES, DEFAULTS, CHEAPER };
