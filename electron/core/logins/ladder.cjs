// The access order: how Kea gets something from a site, cheapest and most exact way first.
//
//   1. api        the site's own data API, with the person's signed-in session
//   2. connector  a connection Kea has for the service (an MCP server, a saved API)
//   3. page       the page's structure as text (headings, text, links, numbered controls)
//   4. vision     looking at a picture; only for something that really is a picture
//
// A reader (a site adapter, a pack's sync) hands in one function per rung it has, and asks for a thing by name. The
// first rung that answers wins; a rung that has nothing, fails or runs out of time is passed over and the next one is
// tried. Each rung gets a time limit and a retry for failures that pass (a dropped connection, a 5xx). What was tried
// comes back with the answer, so a sync can say how it read each thing and a test can check nothing reached for
// vision when text would do.
// No Electron in here.
'use strict';

const ORDER = ['api', 'connector', 'page', 'vision'];
const DEFAULTS = { timeoutMs: 45000, retries: 1, waitMs: 1200 };

/** A failure worth one more try: nothing came back, a timeout, too many requests, a server error. */
const passing = (err) => {
  const status = Number(err?.status) || 0;
  if (status) return status === 408 || status === 429 || status >= 500;
  return /timed out|ECONNRESET|ETIMEDOUT|ERR_CONNECTION|ERR_NETWORK_CHANGED|socket hang up/i.test(String(err?.message || err));
};

function withTimeout(promise, ms, what) {
  if (!ms) return promise;
  let t = null;
  const limit = new Promise((_, reject) => {
    t = setTimeout(() => reject(Object.assign(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`), { timedOut: true })), ms);
    t.unref?.();
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(t));
}

/**
 * A ladder over the rungs a reader has.
 *   rungs: { api?, connector?, page?, vision? }, each `async (want) => value`. A rung answers `undefined` or `null`
 *          when it has nothing for this (the next rung is tried), throws when it failed.
 *   o.timeoutMs, o.retries, o.waitMs; o.onStep({ want, rung, ok, ms, why? }) after every try; o.sleep for tests.
 * → { read(want, { image?, only?, timeoutMs? }) → { ok, rung, value, tried: [{ rung, why }] }, order }
 */
function createLadder(rungs = {}, o = {}) {
  const cfg = { ...DEFAULTS, ...o };
  const sleep = cfg.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const have = ORDER.filter((r) => typeof rungs[r] === 'function');
  const step = (s) => {
    try {
      cfg.onStep?.(s);
    } catch {}
  };

  async function read(want, opts = {}) {
    const tried = [];
    const label = typeof want === 'string' ? want : want?.what || want?.url || 'a read';
    for (const rung of have) {
      if (opts.only && !opts.only.includes(rung)) continue;
      // Looking at a picture is for pictures: text is never read that way.
      if (rung === 'vision' && !opts.image) {
        tried.push({ rung, why: 'not a picture' });
        continue;
      }
      let why = '';
      for (let attempt = 0; attempt <= cfg.retries; attempt++) {
        const started = Date.now();
        try {
          const value = await withTimeout(Promise.resolve(rungs[rung](want)), opts.timeoutMs ?? cfg.timeoutMs, `${rung} for ${label}`);
          if (value === undefined || value === null) {
            why = 'nothing there';
            step({ want, rung, ok: false, ms: Date.now() - started, why });
            break;
          }
          step({ want, rung, ok: true, ms: Date.now() - started });
          return { ok: true, rung, value, tried };
        } catch (err) {
          why = String(err?.message || err).slice(0, 200);
          step({ want, rung, ok: false, ms: Date.now() - started, why });
          if (attempt < cfg.retries && (err?.timedOut || passing(err))) {
            await sleep(cfg.waitMs * (attempt + 1));
            continue;
          }
          break;
        }
      }
      tried.push({ rung, why });
    }
    return { ok: false, rung: '', value: null, tried };
  }

  return { read, order: have };
}

module.exports = { createLadder, ORDER, passing };
