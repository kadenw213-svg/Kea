// The class sync: one class of one class site read through its adapter (sync/adapters.cjs) and the access order
// (core/logins/ladder.cjs), kept as a snapshot, with only what changed read again.
//
// - Each area (announcements, assignment folders, quizzes, discussions, the calendar, the content list, grades) is
//   one read. Its entries carry a fingerprint; an area whose fingerprints are all as last time is left exactly as it
//   was (nothing written, so nothing synced).
// - Only a new or changed entry gets its detail read (a content page's own text): `detail`, at most `maxDetails` a
//   sync, the rest at the next one.
// - The snapshot is the class as the site shows it now: <site folder>/sync/<CODE>.json. The vault's notes
//   (classVault.cjs) and the side-by-side check against the scan engine's database (sync/compare.cjs) read it.
// No Electron in here: the reader for the signed-in site is handed in, so the same code runs on recorded pages.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = 1;
const hash = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);

const read = (file) => {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && j.v === VERSION ? j : null;
  } catch {
    return null;
  }
};
/** Written beside the file and swapped in, and only when it differs. → whether it wrote. */
function writeIfChanged(file, value) {
  const text = `${JSON.stringify(value, null, 1)}\n`;
  try {
    if (fs.readFileSync(file, 'utf8') === text) return false;
  } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.kea-tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return true;
}
const safe = (code) => String(code || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'class';
const fileFor = (dir, code) => path.join(dir, `${safe(code)}.json`);

/**
 * Sync one class.
 *   o.adapter, o.t (the reader), o.cls { ou, code, name, url, term? }, o.before (its last snapshot or null),
 *   o.ladder (createLadder from the core), o.detail? async (entry) → text | null, o.maxDetails (default 40),
 *   o.areas? (only these), o.now
 * → { snapshot, areas: [{ area, rung, state: 'same' | 'changed' | 'none' | 'failed', entries, added, changed, removed, why? }],
 *     details, changed (whether anything differs from `before`) }
 */
async function syncClass(o) {
  const { adapter, t, cls } = o;
  const before = o.before && o.before.v === VERSION ? o.before : null;
  const now = (o.now || (() => new Date()))().toISOString();
  const report = [];
  const next = { v: VERSION, code: cls.code, ou: cls.ou, name: cls.name || '', adapter: adapter.id, home: t.home || '', areas: {} };
  let details = 0;
  let detailsLeft = 0;
  const max = o.maxDetails ?? 40;
  for (const area of (o.areas || adapter.areas).filter((a) => adapter.areas.includes(a))) {
    const was = before?.areas?.[area] || null;
    const r = await o.ladder(adapter.rungs(t, cls, area)).read({ what: `${area} of ${cls.code || cls.ou}` });
    if (!r.ok) {
      const failed = r.tried.some((x) => x.why && x.why !== 'nothing there' && x.why !== 'not a picture');
      // (An area that couldn't be read keeps what was read last time: one bad request never empties a class.)
      if (was && failed) next.areas[area] = was;
      report.push({ area, rung: '', state: failed ? 'failed' : 'none', entries: was && failed ? was.entries.length : 0, added: 0, changed: 0, removed: 0, ...(failed ? { why: r.tried.map((x) => `${x.rung}: ${x.why}`).join('; ') } : {}) });
      continue;
    }
    let entries = adapter.entries(area, r.value, cls, t);
    const old = new Map((was?.entries || []).map((e) => [e.key, e]));
    let added = 0;
    let changed = 0;
    entries = entries.map((e) => {
      const prev = old.get(e.key);
      // The same as last time: what was read for it then (its detail) is kept, and nothing is read again.
      if (prev && prev.stamp === e.stamp) return prev;
      if (prev) changed++;
      else added++;
      return e;
    });
    // Details, for what is new or changed only.
    if (o.detail)
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const prev = old.get(e.key);
        if (e.detail !== undefined || (prev && prev.stamp === e.stamp && prev.detail !== undefined)) continue;
        if (!wantsDetail(e)) continue;
        if (details >= max) {
          detailsLeft++;
          continue;
        }
        details++;
        let text = null;
        try {
          text = await o.detail(e, cls);
        } catch {}
        entries[i] = { ...e, detail: text ? String(text).slice(0, 200000) : '' };
      }
    // (The site lists calendar dates from a week back only: one already past that it no longer sends is kept as it was.)
    if (area === 'calendar' && was) {
      const have = new Set(entries.map((e) => e.key));
      const today = now.slice(0, 10);
      entries = [...was.entries.filter((e) => !have.has(e.key) && e.date && e.date < today), ...entries];
    }
    const keys = new Set(entries.map((e) => e.key));
    const removed = [...old.keys()].filter((k) => !keys.has(k)).length;
    const stamp = hash(entries.map((e) => [e.key, e.stamp, e.detail === undefined ? 0 : e.detail.length]));
    const same = !!was && was.stamp === stamp && was.rung === r.rung;
    next.areas[area] = same ? was : { stamp, rung: r.rung, at: now, entries };
    report.push({ area, rung: r.rung, state: same ? 'same' : 'changed', entries: entries.length, added, changed, removed });
  }
  const changedAny = !before || report.some((a) => a.state === 'changed') || Object.keys(before.areas || {}).some((a) => !next.areas[a]);
  return { snapshot: next, areas: report, details, detailsLeft, changed: changedAny };
}
/** A content page of the site itself with no text of its own yet: its page is worth opening once. */
const wantsDetail = (e) => e.area === 'content' && !!e.url && !e.text && !/\.(pdf|docx?|pptx?|xlsx?|zip|mp4|mov|mp3|png|jpe?g|gif)(\?|#|$)/i.test(e.url);

/** Every entry of a snapshot, in area order. */
const entriesOf = (snap) => Object.values(snap?.areas || {}).flatMap((a) => a.entries || []);

/**
 * A class as the sync has it, dated lines included: the snapshot's entries, plus the dated lines of every text read
 * for the class (a content page's own text in the snapshot, and `texts`: the class's documents as text, a syllabus,
 * a schedule). A line that names work the site's own records already list on that day is left out: the record wins.
 *   texts: [{ title, url?, text }];  term: { year?, from?, to? } for dates written without a year
 */
function withLines(snap, texts = [], term = {}) {
  const N = require('./normalize.cjs');
  const { sameWork, norm } = require('./compare.cjs');
  const base = entriesOf(snap);
  const pages = [...base.filter((e) => e.area === 'content' && String(e.detail || '').trim()).map((e) => ({ title: e.title, url: e.url, text: e.detail })), ...texts.filter((t) => String(t?.text || '').trim())];
  const out = [...base];
  const seen = new Set(base.map((e) => e.key));
  for (const p of pages)
    for (const e of N.pageEntries({ title: p.title, url: p.url || `text:${p.title}`, text: p.text }, term)) {
      if (e.area !== 'line' || seen.has(e.key)) continue;
      const k = norm(e.title);
      if (out.some((x) => x.date === e.date && x.kind !== 'page' && (norm(x.title) === k || sameWork(norm(x.title), k)))) continue;
      seen.add(e.key);
      out.push(e);
    }
  return out;
}

/**
 * Sync every class of a site and keep the snapshots in `dir`.
 * o: { adapter, t, dir, classes? (else the adapter's own list), ladder, detail?, maxDetails?, known? (code by ou), log? }
 * → { classes: [{ code, ou, wrote, changed, areas, details }] }
 */
async function syncSite(o) {
  const list = o.classes || (await o.adapter.classes(o.t));
  const out = [];
  for (const c of list) {
    const cls = { ...c, code: c.code || o.known?.[c.ou] || c.ou };
    const file = fileFor(o.dir, cls.code);
    const r = await syncClass({ ...o, cls, before: read(file) });
    const wrote = r.changed ? writeIfChanged(file, r.snapshot) : false;
    out.push({ code: cls.code, ou: cls.ou, file, wrote, changed: r.changed, areas: r.areas, details: r.details, detailsLeft: r.detailsLeft });
    o.log?.(`${cls.code}: ${r.areas.map((a) => `${a.area} ${a.state}${a.rung ? ` (${a.rung})` : ''}`).join(', ')}`);
  }
  return { classes: out };
}

module.exports = { syncClass, syncSite, entriesOf, withLines, read, writeIfChanged, fileFor, VERSION };
