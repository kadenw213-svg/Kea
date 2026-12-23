// "Keep your Claude plan ready in the background" (Settings → AI → Advanced): a few of Kea's own plan-route requests
// start on an already-running Claude Code instead of a new one. Measured 2026-12-10 (research/warm-session-2026-12-10.md
// in the workspace): starting Claude Code costs about a second before the first word, and waiting for it to exit after
// the answer about half a second more; prompt caching already works across processes, so tokens and plan usage are
// the same either way.
// How (the measured winner, "a ready spare", over one long-lived chat that is cleared between requests):
// - A spare is a Claude Code started ahead of time with exactly one request's settings (system prompt, model, effort,
//   web, no tools of Kea's, no connectors), waiting for its message. It answers ONE request and exits, so nothing from
//   one request can reach another and its context can't grow.
// - Each kind of request (the same settings) has at most one spare; there are at most `max` spares in all (about
//   230 MB each while they wait); the oldest kind makes room for a new one.
// - A spare unused for `idleMs` is shut down; one older than `maxAgeMs` is replaced rather than used (recycling).
// - A spare that dies while it waits is started again after `restartDelayMs`, at most `maxCrashes` times in
//   `crashWindowMs` for that kind; then that kind runs as before (a new Claude Code per request) until the window passes.
// - Anything that goes wrong is the caller's cue to run the request the usual way (claudeCodeEngine.cjs).
// Only for the person's own requests on their own plan: never in a worker copy of Kea (someone else's job).
'use strict';

/**
 * A pool of ready spares. `launch(key, spec)` starts one (it may be async) and returns
 * { alive(): boolean, kill(): void, onExit(fn): void } plus whatever the caller needs to use it, or null.
 * Numbers may be functions (read when used), so a changed setting applies at once.
 */
function createPool(o) {
  const val = (k, d) => {
    const v = typeof o[k] === 'function' ? o[k]() : o[k];
    return v === undefined || v === null || Number.isNaN(Number(v)) ? d : Number(v);
  };
  const now = o.now || Date.now;
  const setTimer = o.setTimer || ((fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  });
  const clearTimer = o.clearTimer || clearTimeout;
  const spares = new Map(); // key -> { key, spec, proc, at, idle, gone }
  const starting = new Set(); // keys being started
  const crashes = new Map(); // key -> [times]
  let off = false;
  let gen = 0; // bumped by stop(): a spare that finishes starting after it is dropped

  const recent = (key) => (crashes.get(key) || []).filter((t) => now() - t < val('crashWindowMs', 10 * 60000));
  function drop(e) {
    if (spares.get(e.key) === e) spares.delete(e.key);
    clearTimer(e.idle);
    if (e.gone) return;
    e.gone = true;
    try {
      e.proc.kill();
    } catch {}
  }
  function arm(e) {
    clearTimer(e.idle);
    e.idle = setTimer(() => drop(e), val('idleMs', 5 * 60000));
  }
  async function place(key, spec) {
    if (starting.has(key) || spares.has(key)) return;
    // Room for it: the kind primed longest ago goes.
    while (spares.size + starting.size >= val('max', 2) && spares.size) drop([...spares.values()].sort((a, b) => a.at - b.at)[0]);
    if (spares.size + starting.size >= val('max', 2)) return;
    starting.add(key);
    const g = gen;
    let proc = null;
    try {
      proc = await o.launch(key, spec);
    } catch {
      proc = null;
    } finally {
      starting.delete(key);
    }
    if (!proc) return;
    const e = { key, spec, proc, at: now(), idle: null, gone: false };
    if (off || g !== gen || spares.has(key)) {
      e.gone = true;
      try {
        proc.kill();
      } catch {}
      return;
    }
    spares.set(key, e);
    arm(e);
    proc.onExit(() => {
      if (e.gone) return; // shut down by us, or taken (its request's own handling)
      e.gone = true;
      if (spares.get(key) === e) spares.delete(key);
      clearTimer(e.idle);
      // Died while it waited: start it again, unless it keeps dying.
      const list = [...recent(key), now()];
      crashes.set(key, list);
      if (!off && list.length < val('maxCrashes', 3)) setTimer(() => void (!off && place(key, spec)), val('restartDelayMs', 1000));
    });
  }

  return {
    /** Have a spare ready for this kind of request (started in the background; resolves when it is placed). */
    prime(key, spec) {
      if (off || val('max', 2) < 1) return Promise.resolve(false);
      const e = spares.get(key);
      if (e) {
        arm(e);
        return Promise.resolve(true);
      }
      if (recent(key).length >= val('maxCrashes', 3)) return Promise.resolve(false);
      return place(key, spec).then(() => spares.has(key));
    },
    /** The ready spare for this kind, taken out of the pool (it answers this one request), or null. */
    take(key) {
      const e = spares.get(key);
      if (!e) return null;
      spares.delete(key);
      clearTimer(e.idle);
      let alive = false;
      try {
        alive = e.proc.alive();
      } catch {}
      if (!alive || now() - e.at > val('maxAgeMs', 20 * 60000)) {
        drop(e);
        return null;
      }
      e.gone = true; // (from here its request's own code watches it)
      return e.proc;
    },
    /** Shut every spare down; with `forGood` none are started again until start(). */
    stop(forGood = true) {
      if (forGood) off = true;
      gen++;
      for (const e of [...spares.values()]) drop(e);
    },
    start() {
      off = false;
    },
    size: () => spares.size,
    keys: () => [...spares.keys()],
  };
}

module.exports = { createPool };
