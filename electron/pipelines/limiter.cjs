// Pipelines (web blocks): the per-host rate limit every web step shares (one queue for the whole app, so ten parallel
// steps don't hit one site ten times at once). Per host: one request at a time, at least `gapMs` apart (never below
// 1 s for a site on the internet; robots.txt's Crawl-delay raises it), at most `maxPerRun` pages per host per run, and
// a back-off on 429 or 503 (2 s, 4 s, 8 s) before that host is given up after 3 tries. Pure: the clock and sleep can
// be replaced in tests.

class RateLimitError extends Error {}
class TaskTimeoutError extends Error {}
const DEFAULT_TASK_MS = 10 * 60_000;

function createLimiter({ now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), minGapMs = 1000, timer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t) } = {}) {
  const hosts = new Map(); // host -> { chain: Promise, last: number }
  const counts = new Map(); // `${run}|${host}` -> pages
  // (A host not used for 10 minutes is forgotten: its gap has long passed. Audit L8: the map only grew.)
  const IDLE_MS = 10 * 60_000;
  const sweep = () => {
    const t = now();
    for (const [k, h] of hosts) if (!h.busy && t - h.last > IDLE_MS) hosts.delete(k);
  };
  const state = (host) => {
    let h = hosts.get(host);
    if (!h) {
      sweep();
      hosts.set(host, (h = { chain: Promise.resolve(), last: -Infinity, busy: 0 }));
    }
    return h;
  };
  /**
   * Run `fn` for `host` when its turn comes. Options: gapMs (default 2000), run (an id to count pages per run),
   * maxPerRun (default 60), local (a test server on this computer: no 1 s floor), taskMs (the longest a task may hold
   * the site's turn, default 10 minutes: after that it fails with a plain reason and the next request goes ahead, so
   * one page that never ends can't block a site for the whole app).
   */
  // (again: the same page read once more right away, e.g. opened with its scripts after its plain download showed it
  // needs them: not a new page for the per-run count, and no gap after the download.)
  function schedule(host, fn, { gapMs = 2000, run = '', maxPerRun = 60, local = false, taskMs = DEFAULT_TASK_MS, again = false } = {}) {
    host = String(host || '').toLowerCase();
    const key = `${run}|${host}`;
    if (run && !again) {
      const n = (counts.get(key) || 0) + 1;
      if (n > maxPerRun) return Promise.reject(new RateLimitError(`Kea read ${maxPerRun} pages from ${host} in this run, the most it reads from one site, so it stopped there.`));
      counts.set(key, n);
    }
    const gap = again ? 0 : Math.max(local ? 0 : minGapMs, Number(gapMs) || 0);
    const h = state(host);
    h.busy++;
    const turn = h.chain.then(async () => {
      const wait = h.last + gap - now();
      if (wait > 0) await sleep(wait);
      let t;
      try {
        const cap = Number(taskMs) > 0 ? Number(taskMs) : DEFAULT_TASK_MS;
        return await Promise.race([fn(), new Promise((_, j) => (t = timer(() => j(new TaskTimeoutError(`Reading from ${host} took longer than ${Math.round(cap / 1000)} s, so Kea stopped waiting for it.`)), cap)))]);
      } finally {
        clearTimer(t);
        h.last = now();
        h.busy--;
      }
    });
    // (The next request waits for this one, whether it worked or not.)
    h.chain = turn.catch(() => {});
    return turn;
  }
  /** Forget one run's page counts. */
  const endRun = (run) => {
    for (const k of [...counts.keys()]) if (k.startsWith(`${run}|`)) counts.delete(k);
  };
  return { schedule, endRun, pages: (run, host) => counts.get(`${run}|${String(host).toLowerCase()}`) || 0, hostCount: () => hosts.size };
}

/**
 * Try `attempt()` again after a 429 or 503 (it returns a response with .status): 2 s, 4 s, 8 s, honouring a
 * Retry-After of up to 60 s. After 3 retries the last response is returned as it is.
 */
// (Research stress test 2026-12-09: a Retry-After over a minute was cut to 60 s, so Kea asked again before the time the
// site gave, three times. Now a longer wait isn't tried: the answer is returned for the step to say when to try again.
// Retry-After as a date ("Wed, 09 Dec 2026 10:00:00 GMT") counts too; it was read as no wait at all.)
const MAX_WAIT_S = 60;
async function withBackoff(attempt, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 3, baseMs = 2000, now = () => Date.now() } = {}) {
  let res;
  for (let k = 0; ; k++) {
    res = await attempt();
    if (!res || (res.status !== 429 && res.status !== 503) || k >= tries) return res;
    const ra = retryAfter(res.headers, now);
    if (ra !== null && ra > MAX_WAIT_S) return res;
    await sleep(ra !== null && ra > 0 ? ra * 1000 : baseMs * 2 ** k);
  }
}
/** A Retry-After header in seconds (a number or a date), or null when there's none or it can't be read. */
function retryAfter(headers, now = () => Date.now()) {
  const v = headers && (headers.get ? headers.get('retry-after') : headers['retry-after']);
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, n);
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? Math.max(0, Math.ceil((t - now()) / 1000)) : null;
}

module.exports = { createLimiter, withBackoff, retryAfter, RateLimitError, TaskTimeoutError, MAX_WAIT_S };
