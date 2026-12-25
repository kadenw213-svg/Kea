// The watchdog: no run sits stalled (docs/contracts/stage15.md, section 6).
//
// It watches every run of every engine through the adapter's hooks, whoever started it (a chat, a background job, a
// pipeline's step, a connecting run). A run is stalled when nothing has come from it for a while: no words, no tool
// call, no answer. Then, in order, and only as far as needed:
//
//   1. a nudge      the run is told, in its own conversation, that it has gone quiet and to go another way (the
//                   access order: the service's API, a connector, the page as text). For engines that take a message
//                   while they work;
//   2. start again  the engine's program is ended and the same conversation starts again in the same run, with the
//                   same words (adapter.again). What was done so far is kept;
//   3. the person   the run ends with why (the outcome's error, kind "stalled"), and whoever started it says so:
//                   the chat shows it, a job reports it and asks.
//
// What is not a stall: a wait for the person (a question in the chat, a hand-over; `hold`), one of Kea's own tools
// still working inside its time limit (`busy`; tools/index.cjs ends a call that hangs), and an engine's own tool at
// work (a command, a build), which gets longer before it counts.
// No Electron in here: the adapter, the clock and the timer are handed in.
'use strict';

const DEFAULTS = { stallMs: 5 * 60_000, toolMs: 20 * 60_000, checkMs: 30_000 };
const minutes = (ms) => {
  const m = Math.round(ms / 60_000);
  return m >= 1 ? `${m} minute${m === 1 ? '' : 's'}` : `${Math.max(1, Math.round(ms / 1000))} seconds`;
};
const NUDGE = (ms) =>
  `[From Kea, not the person] Nothing has come from this run for ${minutes(ms)}. If you are waiting on a tool, a page or a program that isn’t answering, stop waiting for it and go another way: the service’s own API first, then a connection Kea has for it, then the page read as text. If you are done, say so in one line.`;
const AGAIN = (ms) =>
  `[From Kea, not the person] This run went quiet for ${minutes(ms)} and was started again. Look at what is already done before redoing anything, then carry on by another route than the one that hung: the service’s own API first, then a connection Kea has for it, then the page read as text.`;
const GAVE_UP = (ms) => `Nothing happened for ${minutes(ms)}, twice, after Kea tried another way, so it stopped. Nothing was lost: ask again, or say what to try instead.`;

/**
 * o.adapter   { hook, send, live, again, giveUp }   (engine/adapter.cjs)
 * o.now, o.stallMs, o.toolMs, o.checkMs, o.onStep({ id, chat, step: 'nudged' | 'restarted' | 'stopped', idleMs })
 * → { start() → stop, tick(), hold(chat) → release, busy(chat) → done, watching() }
 */
function createWatchdog(o) {
  const cfg = { ...DEFAULTS, ...o };
  const now = cfg.now || (() => Date.now());
  const runs = new Map(); // run id -> { chat, last, tool, tries }
  const holds = new Map(); // chat -> how many waits for the person are open
  const working = new Map(); // chat -> how many of Kea's own tool calls are running
  const count = (map, chat, by) => {
    const c = String(chat || '');
    if (!c) return;
    const n = (map.get(c) || 0) + by;
    if (n > 0) map.set(c, n);
    else map.delete(c);
    // (Whatever ended, the run has just done something.)
    for (const r of runs.values()) if (r.chat === c) r.last = now();
  };
  const once = (fn) => {
    let done = false;
    return () => {
      if (!done) {
        done = true;
        fn();
      }
    };
  };
  /** A wait for the person in a chat: not the run's own time. → call when it is over. */
  const hold = (chat) => (count(holds, chat, 1), once(() => count(holds, chat, -1)));
  /** One of Kea's own tool calls running for a chat. → call when it is over. */
  const busy = (chat) => (count(working, chat, 1), once(() => count(working, chat, -1)));

  const step = (s) => {
    try {
      cfg.onStep?.(s);
    } catch {}
  };

  function tick() {
    const t = now();
    for (const [id, r] of [...runs]) {
      if (holds.has(r.chat) || working.has(r.chat)) {
        r.last = t;
        continue;
      }
      const idle = t - r.last;
      if (idle < (r.tool ? cfg.toolMs : cfg.stallMs)) continue;
      const tries = r.tries++;
      r.last = t;
      r.tool = false;
      const say = (text) => [{ type: 'text', text }];
      if (tries === 0 && cfg.adapter.live(id) && cfg.adapter.send(id, say(NUDGE(idle)))) {
        step({ id, chat: r.chat, step: 'nudged', idleMs: idle });
        continue;
      }
      if (tries <= 1 && cfg.adapter.again(id, say(AGAIN(idle)))) {
        // (A run that couldn't be nudged has now had its one restart.)
        r.tries = 2;
        step({ id, chat: r.chat, step: 'restarted', idleMs: idle });
        continue;
      }
      runs.delete(id);
      cfg.adapter.giveUp(id, GAVE_UP(idle));
      step({ id, chat: r.chat, step: 'stopped', idleMs: idle });
    }
  }

  function start() {
    const off = cfg.adapter.hook({
      before(spec, id) {
        // (A run that asks not to be watched: one whose silence is its own business, a long local model download.)
        if (spec && spec.watch === false) return;
        runs.set(id, { chat: String((spec && spec.chat) || ''), last: now(), tool: false, tries: 0 });
      },
      event(id, _spec, ev) {
        const r = runs.get(id);
        if (!r) return;
        r.last = now();
        if (ev && ev.type === 'tool') r.tool = true;
        else if (ev && ev.type !== 'wait' && ev.type !== 'usage' && ev.type !== 'limits') r.tool = false;
      },
      after(id) {
        runs.delete(id);
      }
    });
    const timer = setInterval(tick, cfg.checkMs);
    timer.unref?.();
    return () => {
      off();
      clearInterval(timer);
    };
  }

  return { start, tick, hold, busy, watching: () => [...runs.keys()] };
}

let dog = null;
/** The one watchdog of this Kea (started by main.cjs; the tools and the connect flow tell it of waits). */
function main() {
  return (dog ||= createWatchdog({ adapter: require('./adapter.cjs') }));
}

module.exports = { createWatchdog, main, DEFAULTS };
