// Packs (the rebuild's Stage 4): School is a pack, and a pack's data lives in its own folder, <profile>/packs/<id>/.
//   profiles/                    → packs/school/profiles/   (every class site's folder, as it is: the class database,
//                                  textbooks, study sets, notes. Moved in one step, not copied.)
//   a file path saved inside the old folder (the class database's downloaded files, a setting) follows it.
//   School's switch: "School" in Settings → Home was scholar.enabled / modes.school; it is packs.school.on now.
//                    Written only when School was off (on is how a pack starts). Work's (modes.work) is carried to
//                    packs.work.on the same way, for when Work is a pack. The old settings are left as they are.
// A profile that has no classes, or already has packs/school/profiles, keeps its folders where they are.
// The copy taken before this move (the settings and each class database) stays in the profile's backups folder.
'use strict';
const fs = require('fs');
const path = require('path');

const SETTINGS = ['settings.json', 'settings.json.bak'];
const FROM = 'profiles';
const TO = 'packs/school/profiles';
const DB = ['scholar', 'data', 'academic_sync.db'];
/** The class database's columns that hold a file's place on this computer. */
const PATH_COLUMNS = [['sources', 'local_path'], ['study_pdfs', 'file_path'], ['study_pdfs', 'source_path']];

/** The pack switches for a profile's old settings (pure). → the keys to set. */
function switches(v) {
  const out = {};
  const asked = v['modes.asked'] === true;
  // (Before anyone answered "How do you use Kea?", School was on unless it was turned off; an old "Personal" answer
  // counted as School.)
  const school = asked ? v['modes.school'] === true || v['modes.personal'] === true : v['scholar.enabled'] !== false;
  if (v['packs.school.on'] === undefined && !school) out['packs.school.on'] = false;
  if (v['packs.work.on'] === undefined && v['modes.work'] === true) out['packs.work.on'] = true;
  return out;
}

/** `value` with every text that is a path inside `from` re-anchored to `to` (pure; settings are small). */
function repath(value, from, to) {
  const f = from.toLowerCase();
  const walk = (x) => {
    if (typeof x === 'string') {
      const l = x.toLowerCase();
      return l === f || l.startsWith(`${f}\\`) || l.startsWith(`${f}/`) ? to + x.slice(from.length) : x;
    }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)]));
    return x;
  };
  return walk(value);
}

/** The class-site folders in the old place. */
const sites = (ctx) => ctx.list(FROM).filter((n) => /^[a-z0-9-]+$/.test(n) && ctx.exists(`${FROM}/${n}/${DB.join('/')}`));
const willMove = (ctx) => ctx.exists(FROM) && !ctx.exists(TO);

/** Re-anchor the file paths one class database keeps. → how many rows changed (null: this Kea can't open it here). */
function repathDb(file, from, to, log) {
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(file);
    let n = 0;
    for (const [table, col] of PATH_COLUMNS) {
      const has = db.prepare("SELECT 1 AS x FROM pragma_table_info(?) WHERE name = ?").get(table, col);
      if (!has) continue;
      // (Only paths that start with the old folder; SQLite's LIKE would also read % and _ in a folder's name.)
      const r = db.prepare(`UPDATE ${table} SET ${col} = ? || substr(${col}, ?) WHERE lower(substr(${col}, 1, ?)) = ?`).run(to, from.length + 1, from.length + 1, `${from.toLowerCase()}\\`);
      n += Number(r.changes || 0);
    }
    return n;
  } catch (err) {
    // (The files are still found by their class and name; only "open the downloaded copy" looks in the old place.)
    log('data move', 'packs', 'class database paths left as they were:', String(err?.message || err));
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

module.exports = {
  id: 4,
  name: 'packs',
  about: 'School is a pack: its classes, study sets and textbooks move to the pack’s own folder (packs/school), and its on/off switch becomes the pack’s.',
  touches: (ctx) => [...SETTINGS, ...(willMove(ctx) ? sites(ctx).map((n) => `${FROM}/${n}/${DB.join('/')}`) : [])],
  run(ctx) {
    const out = { moved: false, settings: [], paths: 0 };
    const move = willMove(ctx);
    const from = path.join(ctx.profile, FROM);
    const to = path.join(ctx.profile, ...TO.split('/'));
    for (const file of SETTINGS) {
      const v = ctx.readJson(file);
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const next = { ...(move ? repath(v, from, to) : v), ...switches(v) };
      if (JSON.stringify(next) === JSON.stringify(v)) continue;
      ctx.writeJson(file, next);
      out.settings.push(file);
    }
    if (!move) {
      // (Classes made by an older Kea after this one had moved them: both folders stay, and this Kea reads its own.)
      if (ctx.exists(FROM) && ctx.exists(TO)) out.both = true;
      return out;
    }
    // (While they are still where the copies were taken from.)
    for (const n of sites(ctx)) {
      const changed = repathDb(ctx.path(`${FROM}/${n}/${DB.join('/')}`), from, to, ctx.log);
      if (changed) out.paths += changed;
    }
    ctx.rename(FROM, TO);
    out.moved = true;
    return out;
  },
  _test: { switches, repath }
};
