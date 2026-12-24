// Data moves: how a profile made by an older Kea is brought to the shape this Kea expects.
//
// Each move is one numbered file in dataMoves/ (0001-….cjs). Moves run once each, in order, when Kea starts, before
// anything else reads the profile. What has run is recorded in <profile>/migrations.json. Before a move runs, every
// file and folder it says it touches is copied to <profile>/backups/<date>/<number-name>/, and the move can only
// write or delete inside what it named. A move that fails is undone from that copy, nothing after it runs, and it is
// tried again at the next start.
//
// A move:
//   module.exports = {
//     id: 1,                      // its number: the next one, never reused or reordered
//     name: 'removed-features',   // short, for the backup folder and the record
//     about: '…',                 // one plain sentence: what it changes and why
//     touches: (ctx) => ['settings.json', 'audit'],   // paths in the profile it may change (files or whole folders)
//     run: (ctx) => ({ … })       // does it, at once (no promises); what it returns is kept in the record
//   };
// ctx: profile (the folder), path(rel), exists(rel), readJson(rel, fallback), writeJson(rel, value), writeText(rel, s),
// remove(rel), list(rel), log(...). Writing or removing outside `touches` throws.
// ctx.rename(from, to) moves a file or a whole folder to a new place in the profile without copying it (a folder of
// any size moves at once). It needs no backup and isn't named in `touches`: nothing in it changes, and when the move
// fails it is put back where it was. `to` must not be there yet.
//
// A pack's own moves: packs/<id>/main/moves/0001-….cjs, numbered 1, 2, 3… within the pack. They run after the core's,
// in the same way, and may only touch the pack's own data folder, packs/<id>/ in the profile. They are recorded with
// the pack's id ({ id, pack, name, … }), so the core's numbers and a pack's never meet, and Kea with no packs (or
// with one taken out) still reads the record. The core finds them by listing the packs folder: it names no pack.
//
// No Electron in here: the profile folder is handed in, so tests run it on a copy of a stored profile
// (test/profileFixture.mjs).
'use strict';
const fs = require('fs');
const path = require('path');

const RECORD = 'migrations.json';
const BACKUPS = 'backups';

/** The moves in dataMoves/, in order. Their numbers must be 1, 2, 3… with no gap and no repeat. */
function builtIn() {
  const dir = path.join(__dirname, 'dataMoves');
  const list = fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}-[a-z0-9-]+\.cjs$/.test(f))
    .sort()
    .map((f) => ({ file: f, ...require(path.join(dir, f)) }));
  check(list);
  return list;
}

/** A list of moves is usable: numbered 1…n in order, each with a name, what it touches and a run. */
function check(moves) {
  moves.forEach((m, i) => {
    const where = m.file || `move ${i + 1}`;
    if (m.id !== i + 1) throw new Error(`Data move ${where} has number ${m.id}; it must be ${i + 1} (moves are numbered 1, 2, 3… and never renumbered).`);
    if (!/^[a-z0-9-]+$/.test(m.name || '')) throw new Error(`Data move ${where} needs a name of small letters, digits and dashes.`);
    if (m.file && m.file !== `${tag(m)}.cjs`) throw new Error(`Data move ${m.file} should be named ${tag(m)}.cjs.`);
    if (typeof m.touches !== 'function' || typeof m.run !== 'function' || !m.about) throw new Error(`Data move ${where} needs about, touches() and run().`);
  });
  return moves;
}
const tag = (m) => `${m.pack ? `${m.pack}-` : ''}${String(m.id).padStart(4, '0')}-${m.name}`;
const keyOf = (m) => (m.pack ? `${m.pack}:${m.id}` : String(m.id));

/** The packs folder: beside electron/ (in the installed app too); KEA_PACKS_DIR points tests at another. */
const packsDir = () => process.env.KEA_PACKS_DIR || path.join(__dirname, '..', '..', 'packs');
/** Each pack's own moves, in order: [{ pack, moves }]. A pack with none isn't listed. */
function packMoves(dir = packsDir()) {
  const out = [];
  let packs = [];
  try {
    packs = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^[a-z][a-z0-9-]*$/.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {}
  for (const pack of packs) {
    const from = path.join(dir, pack, 'main', 'moves');
    let files = [];
    try {
      files = fs.readdirSync(from).filter((f) => /^\d{4}-[a-z0-9-]+\.cjs$/.test(f)).sort();
    } catch {}
    if (!files.length) continue;
    // (Checked by their own numbers, then marked as the pack's.)
    const moves = check(files.map((f) => ({ file: f, ...require(path.join(from, f)) }))).map((m) => ({ ...m, pack }));
    out.push({ pack, moves });
  }
  return out;
}

const readJsonFile = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
/** Written beside the file and swapped in, so a crash part way leaves the old file. */
function writeFileSafe(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** A path in the profile as its parts, or an error when it leaves the profile. */
function inside(profile, rel) {
  const abs = path.resolve(profile, String(rel));
  const back = path.relative(path.resolve(profile), abs);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) throw new Error(`"${rel}" isn’t a path inside the profile.`);
  return { abs, rel: back.split(path.sep).join('/') };
}
const covers = (touched, rel) => touched.some((t) => rel === t || rel.startsWith(`${t}/`));

/** What has run in this profile: { v, moves: [{ id, name, at, app, backup, result }], failed? }. */
function record(profile) {
  const r = readJsonFile(path.join(profile, RECORD), null);
  return r && Array.isArray(r.moves) ? r : { v: 1, moves: [] };
}
const saveRecord = (profile, r) => writeFileSafe(path.join(profile, RECORD), `${JSON.stringify(r, null, 2)}\n`);

/** Copy what a move touches into its backup folder; the list of what was there and what wasn't is kept beside it. */
function backUp(profile, dir, touched) {
  const had = [];
  const absent = [];
  for (const rel of touched) {
    const from = path.join(profile, rel);
    if (!fs.existsSync(from)) {
      absent.push(rel);
      continue;
    }
    had.push(rel);
    fs.cpSync(from, path.join(dir, 'files', rel), { recursive: true, force: true, preserveTimestamps: true });
  }
  if (had.length) fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify({ had, absent }, null, 2)}\n`);
  return { had, absent };
}

/** Put a move's touched paths back as they were: what was copied is restored, what wasn't there is removed. */
function restore(profile, dir, { had, absent }) {
  for (const rel of [...had, ...absent]) fs.rmSync(path.join(profile, rel), { recursive: true, force: true });
  for (const rel of had) fs.cpSync(path.join(dir, 'files', rel), path.join(profile, rel), { recursive: true, force: true, preserveTimestamps: true });
}

function context(profile, touched, log, renamed = null) {
  const mine = (rel) => {
    const p = inside(profile, rel);
    if (!covers(touched, p.rel)) throw new Error(`This data move didn’t say it touches "${p.rel}" (it named: ${touched.join(', ') || 'nothing'}).`);
    return p.abs;
  };
  return {
    profile,
    path: (rel) => inside(profile, rel).abs,
    exists: (rel) => fs.existsSync(inside(profile, rel).abs),
    list: (rel) => {
      try {
        return fs.readdirSync(inside(profile, rel).abs);
      } catch {
        return [];
      }
    },
    readJson: (rel, fallback = null) => readJsonFile(inside(profile, rel).abs, fallback),
    writeJson: (rel, value) => writeFileSafe(mine(rel), JSON.stringify(value, null, 2)),
    writeText: (rel, text) => writeFileSafe(mine(rel), text),
    remove: (rel) => fs.rmSync(mine(rel), { recursive: true, force: true }),
    rename: (from, to) => {
      if (!renamed) throw new Error('Nothing can be moved while a data move only says what it touches.');
      const a = inside(profile, from);
      const b = inside(profile, to);
      if (covers([BACKUPS, RECORD], a.rel) || covers([BACKUPS, RECORD], b.rel)) throw new Error('A data move can’t touch migrations.json or the backups folder.');
      if (!fs.existsSync(a.abs)) throw new Error(`"${a.rel}" isn’t there to move.`);
      if (fs.existsSync(b.abs)) throw new Error(`"${b.rel}" is already there.`);
      fs.mkdirSync(path.dirname(b.abs), { recursive: true });
      fs.renameSync(a.abs, b.abs);
      renamed.push([a.abs, b.abs]);
    },
    log
  };
}

/**
 * Run the moves this profile hasn't had. Returns { ran: [tags], failed: null | { id, name, error }, newer: [ids] }.
 *   o.profile   the profile folder (required)
 *   o.moves     the moves (default: the ones in dataMoves/)
 *   o.packMoves [{ pack, moves }] (default: each pack's own, from the packs folder; none when o.moves is given)
 *   o.app       this Kea's version, for the record
 *   o.now       () => Date (tests)
 *   o.log       (...parts) => void
 * `newer`: moves recorded by a newer Kea than this one. Then nothing runs: this Kea is older than the profile.
 */
function run(o) {
  const profile = path.resolve(o.profile);
  const moves = o.moves ? check(o.moves) : builtIn();
  const log = o.log || (() => {});
  const now = o.now || (() => new Date());
  const out = { ran: [], failed: null, newer: [] };
  // (A profile that isn't there yet, a first start: nothing to move, and nothing is written until something is.)
  if (!fs.existsSync(profile)) return out;
  let rec = record(profile);
  const done = new Set(rec.moves.map(keyOf));
  out.newer = rec.moves
    .filter((m) => !m.pack && m.id > moves.length)
    .map((m) => m.id)
    .sort((a, b) => a - b);
  if (out.newer.length) {
    log('data moves', `this profile has moves from a newer Kea (${out.newer.join(', ')}); nothing run`);
    return out;
  }
  // A pack's moves come after the core's. One recorded by a newer version of the pack than this one: that pack's are
  // left alone.
  const mine = [];
  for (const { pack, moves: list } of o.packMoves || (o.moves ? [] : packMoves())) {
    const ran = rec.moves.filter((x) => x.pack === pack).map((x) => x.id);
    if (ran.some((id) => id > list.length)) {
      log('data moves', `this profile has ${pack} moves from a newer Kea; none of its moves run`);
      continue;
    }
    mine.push(...list.map((m) => ({ ...m, pack })));
  }
  for (const m of [...moves, ...mine]) {
    if (done.has(keyOf(m))) continue;
    const at = now();
    let touched = [];
    let dir = '';
    let kept = null;
    const renamed = [];
    try {
      // (touches() only looks: the context it gets can't write anywhere.)
      touched = [...new Set(m.touches(context(profile, [], log)).map((rel) => inside(profile, rel).rel))];
      if (touched.some((t) => covers([BACKUPS, RECORD], t) || covers([t], BACKUPS) || covers([t], RECORD))) throw new Error('A data move can’t touch migrations.json or the backups folder.');
      // (A pack's move stays in the pack's own data folder.)
      if (m.pack && touched.some((t) => !covers([`packs/${m.pack}`], t))) throw new Error(`A move of the ${m.pack} pack can only touch packs/${m.pack}/ in the profile.`);
      dir = backupDir(profile, at, m);
      kept = backUp(profile, dir, touched);
      // (Nothing of it was there: no empty backup folder is left behind.)
      if (!kept.had.length) dropBackup(profile, dir);
      const result = m.run(context(profile, touched, log, renamed));
      // (Kea reads its settings as it starts, before anything can be waited for: a move finishes at once.)
      if (result && typeof result.then === 'function') throw new Error('A data move must finish at once; this one returned a promise.');
      rec = record(profile);
      rec.moves.push({ id: m.id, ...(m.pack ? { pack: m.pack } : {}), name: m.name, at: at.toISOString(), app: o.app || null, backup: kept.had.length ? path.relative(profile, dir).split(path.sep).join('/') : null, result: result === undefined ? null : result });
      delete rec.failed;
      saveRecord(profile, rec);
      out.ran.push(tag(m));
      log('data move', tag(m), 'done');
    } catch (err) {
      const error = String(err?.message || err);
      // Back to how it was, so the next start tries the same move on the same data. The copy from this try goes once
      // it's put back (a move that fails at every start would otherwise fill the disk); it stays if putting back failed.
      try {
        // (What was moved goes back first, last one first, so the copies are put back where they were taken from.)
        for (const [from, to] of renamed.reverse()) {
          fs.mkdirSync(path.dirname(from), { recursive: true });
          if (fs.existsSync(to) && !fs.existsSync(from)) fs.renameSync(to, from);
        }
        if (kept) restore(profile, dir, kept);
        if (dir) dropBackup(profile, dir);
      } catch (e) {
        log('data move', tag(m), 'could not be undone:', String(e?.message || e));
      }
      rec = record(profile);
      rec.failed = { id: m.id, ...(m.pack ? { pack: m.pack } : {}), name: m.name, at: at.toISOString(), app: o.app || null, error };
      try {
        saveRecord(profile, rec);
      } catch {}
      out.failed = { id: m.id, ...(m.pack ? { pack: m.pack } : {}), name: m.name, error };
      log('data move', tag(m), 'failed:', error);
      break;
    }
  }
  return out;
}

/** <profile>/backups/<YYYY-MM-DD>/<0001-name>; a second try the same day gets "-2", "-3"…, so no copy is overwritten. */
function backupDir(profile, at, m) {
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  const base = path.join(profile, BACKUPS, day, tag(m));
  let dir = base;
  for (let n = 2; fs.existsSync(dir); n++) dir = `${base}-${n}`;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Remove one backup folder, and its day's folder and the backups folder when that leaves them empty. */
function dropBackup(profile, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const up of [path.dirname(dir), path.join(profile, BACKUPS)]) {
    try {
      fs.rmdirSync(up);
    } catch {
      break;
    }
  }
}

module.exports = { run, record, builtIn, packMoves, check, tag, RECORD, BACKUPS };
