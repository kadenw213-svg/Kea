// Pipelines: a small cache of pages the web steps read (Kea 0.137), so asking for the same address again costs no
// new fetch and no waiting:
// - within one pipeline run (all its steps), a page is read once (always on);
// - for the session, a page read in the last few minutes is reused (the step's "Reuse pages read in the last …
//   minutes", 10 by default; 0 turns it off). Kept in memory and in Kea's data folder on this PC (web-cache), never in
//   a synced or project folder; files older than a day are removed.
// Never cached: pages sent with Cache-Control no-store, pages read with a signed-in session (memory for the run only),
// pages showing a sign-in form or a CAPTCHA, and error pages. A step's "refresh" reads the page again and replaces the
// copy.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_MEMORY = 120; // entries kept in memory (oldest dropped first)
const MAX_FILES = 300;
const MAX_ENTRY = 3 * 1048576; // characters; a bigger page isn't kept
const RUN_IDLE_MS = 60 * 60_000; // a run's own copies are forgotten an hour after its last use
const DISK_MAX_AGE = 24 * 3600_000;

let dirOverride = null;
let swept = false;
const memory = new Map(); // key -> { at, value }
const runs = new Map(); // run scope -> { used, pages: Map(key -> { at, value }) }

function dir() {
  if (dirOverride !== null) return dirOverride || null;
  try {
    return path.join(require('electron').app.getPath('userData'), 'web-cache');
  } catch {
    return null; // (plain Node, e.g. tests: memory only)
  }
}
/** Tests: where the cache files go ('' = memory only). */
const setDir = (d) => {
  dirOverride = d;
  swept = false;
};

/** An address as a cache key: the fragment (#…) never changes what's fetched. */
function normalize(url) {
  try {
    const u = new URL(String(url).trim());
    u.hash = '';
    return u.href;
  } catch {
    return String(url || '').trim();
  }
}
const keyOf = (kind, url, variant = '') => crypto.createHash('sha1').update(`${kind}|${normalize(url)}|${variant}`).digest('hex');
/** A run's id as its scope: "exec:step" → "exec", so every step of one pipeline run shares the run's copies. */
const scopeOf = (run) => String(run || '').split(':')[0];

function runPages(run, make = false) {
  const s = scopeOf(run);
  if (!s) return null;
  const now = Date.now();
  for (const [k, r] of runs) if (now - r.used > RUN_IDLE_MS) runs.delete(k);
  let r = runs.get(s);
  if (!r && make) runs.set(s, (r = { used: now, pages: new Map() }));
  if (r) r.used = now;
  return r ? r.pages : null;
}

function sweep(d) {
  if (swept) return;
  swept = true;
  try {
    const files = fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(d, f)).mtimeMs }));
    files.sort((a, b) => b.t - a.t);
    files.forEach((x, i) => {
      if (i >= MAX_FILES || Date.now() - x.t > DISK_MAX_AGE) fs.rmSync(path.join(d, x.f), { force: true });
    });
  } catch {}
}

/**
 * A cached page, or null: the run's own copy first (any age), then the session's when younger than `ttlMs`.
 * Returns { value, at, from: 'run' | 'session' }.
 */
function get(kind, url, { run, ttlMs = 0, variant = '', refresh = false } = {}) {
  if (refresh) return null;
  const key = keyOf(kind, url, variant);
  const mine = runPages(run)?.get(key);
  if (mine) return { ...mine, from: 'run' };
  if (!(ttlMs > 0)) return null;
  let e = memory.get(key);
  if (!e) {
    const d = dir();
    if (d) {
      try {
        e = JSON.parse(fs.readFileSync(path.join(d, `${key}.json`), 'utf8'));
        if (e && e.k === key) memory.set(key, e);
        else e = null;
      } catch {
        e = null;
      }
    }
  }
  if (!e || Date.now() - e.at > ttlMs) return null;
  return { value: e.value, at: e.at, from: 'session' };
}

/**
 * Keep a page. `session: false` keeps it for the run only (a signed-in page). Nothing is kept when `noStore`, or when
 * it's too big.
 */
function put(kind, url, value, { run, variant = '', session = true, noStore = false } = {}) {
  if (noStore) return false;
  const size = JSON.stringify(value).length;
  if (size > MAX_ENTRY) return false;
  const key = keyOf(kind, url, variant);
  const at = Date.now();
  runPages(run, true)?.set(key, { at, value });
  if (!session) return true;
  memory.delete(key);
  memory.set(key, { k: key, at, value });
  while (memory.size > MAX_MEMORY) memory.delete(memory.keys().next().value);
  const d = dir();
  if (d) {
    try {
      fs.mkdirSync(d, { recursive: true });
      sweep(d);
      fs.writeFileSync(path.join(d, `${key}.json`), JSON.stringify({ k: key, at, url: normalize(url), value }));
    } catch {}
  }
  return true;
}

/** Forget one address (e.g. it now shows a sign-in form). */
function drop(kind, url, { run, variant = '' } = {}) {
  const key = keyOf(kind, url, variant);
  runPages(run)?.delete(key);
  memory.delete(key);
  const d = dir();
  if (d) fs.rmSync(path.join(d, `${key}.json`), { force: true });
}

/** Whether a response's headers forbid keeping it (Cache-Control: no-store, or private with a sign-in). */
function noStore(headers = {}) {
  const v = (h) => {
    const x = headers[h] ?? headers[h.toLowerCase()] ?? Object.entries(headers).find(([k]) => k.toLowerCase() === h)?.[1];
    return Array.isArray(x) ? x.join(',') : String(x || '');
  };
  return /\bno-store\b/i.test(v('cache-control')) || /\bno-cache\b/i.test(v('pragma')) && !v('cache-control');
}

/** "2 min ago", "just now": how old a copy is, for the AI and the run log. */
function age(at) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 45 ? 'just now' : s < 90 ? '1 min ago' : `${Math.round(s / 60)} min ago`;
}

const clear = () => {
  memory.clear();
  runs.clear();
};

module.exports = { get, put, drop, noStore, age, normalize, scopeOf, setDir, clear, _test: { memory, runs, keyOf } };
