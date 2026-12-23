// The phone feed (Kea 0.121, the phone rebuild): the phone copy of a profile's class data as small files in
// <Kea folder>/<profile>/feed/, which Kea cloud sync (hubsync.cjs) mirrors to the person's Kea storage. The phone
// follows KeaC's change journal and fetches only the files that changed, so checking off one assignment moves one
// month's file instead of the whole snapshot. Plan: plans/kea/phone-rebuild.md.
//
//   feed/meta.json            { schema, keaVersion, synced, device, files: { name: sha256 } }: written last
//   feed/courses.json         sites, classes and their details, look, profile, school, withdrawn classes
//   feed/items-YYYY-MM.json   calendar items by the month they fall in (items-undated.json for ones without a date)
//   feed/grades.json          grades by class code
//   feed/inbox.json           the Inbox (newest 300) and what was deleted from it
//   feed/mail.json            the class site's messages
//   feed/done.json            when each item was checked off or not
//   feed/notebooks.json       study notebooks (only from the first site)
//   feed/study/<path>.json    one file per study file (sets/<id>.json, index.json, progress)
//   feed/approvals.json       (2026-12-11) what waits for the person's Approve on the phone: written by
//                             electron/core/tools/outbox/approvals/index.cjs, never by this file, and left alone here
//
// A file is only rewritten when its content changed, and meta.json only when one did, so a sync with nothing new
// uploads nothing. Pure, apart from write(): tests call split() and write() on a scratch folder.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCHEMA = 1;
/** Feed files another part of Kea writes (the approvals channel): never deleted here. */
const KEEP = new Set(['approvals.json']);
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const monthOf = (d) => (typeof d === 'string' && /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : null);
/** A study file's path, made safe as a path under feed/study (no "..", no absolute paths, .json only). */
const studyPath = (rel) => {
  const segs = String(rel).split(/[\\/]/).filter((s) => s && s !== '.' && s !== '..');
  return segs.length && /\.json$/i.test(segs[segs.length - 1]) ? `study/${segs.join('/')}` : null;
};

/** The snapshot as the feed's files: { "courses.json": text, … } (meta.json not included). */
function split(snap) {
  const s = snap || {};
  const files = {};
  const put = (name, v) => (files[name] = JSON.stringify(v));
  put('courses.json', {
    sites: s.sites || null,
    profile: s.profile || '',
    home: s.home || '',
    platform: s.platform || '',
    look: s.look || null,
    courses: s.courses || [],
    details: s.details || [],
    withdrawn: s.withdrawn || {}
  });
  const months = {};
  for (const it of s.items || []) {
    const m = monthOf(it && it.date) || 'undated';
    (months[m] = months[m] || []).push(it);
  }
  for (const [m, items] of Object.entries(months)) put(`items-${m}.json`, { month: m === 'undated' ? null : m, items });
  put('grades.json', { grades: s.grades || {} });
  put('inbox.json', { inbox: s.inbox || [], inboxDeleted: s.inboxDeleted || [] });
  put('mail.json', { mail: s.mail || [] });
  put('done.json', { doneLog: s.doneLog || {} });
  if (Array.isArray(s.notebooks)) put('notebooks.json', { notebooks: s.notebooks });
  for (const [rel, v] of Object.entries(s.study || {})) {
    const p = studyPath(rel);
    if (p) put(p, v);
  }
  return files;
}

/** Every file under dir, as paths relative to it with "/". */
function listAll(dir, rel = '', out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) listAll(dir, r, out);
    else out.push(r);
  }
  return out;
}
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};
/** Written beside and then renamed over (hubsync skips .tmp files), so a half-written file never goes up. */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

/**
 * Bring <profileDir>/feed up to date with the snapshot: write the files that changed, delete the ones that are gone,
 * and rewrite meta.json if anything did. Returns { changed: [names], removed: [names] }.
 */
function write(profileDir, snap, { device = '', now = () => new Date().toISOString() } = {}) {
  const dir = path.join(profileDir, 'feed');
  const files = split(snap);
  const changed = [];
  const removed = [];
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, ...name.split('/'));
    if (readText(file) !== text) {
      writeAtomic(file, text);
      changed.push(name);
    }
  }
  for (const rel of listAll(dir)) {
    if (rel === 'meta.json' || KEEP.has(rel) || files[rel] != null) continue;
    fs.rmSync(path.join(dir, ...rel.split('/')), { force: true });
    if (!/\.tmp$/.test(rel)) removed.push(rel);
  }
  // (Empty study folders left by deleted sets go too.)
  const prune = (d) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) if (e.isDirectory()) prune(path.join(d, e.name));
    if (d !== dir && !fs.readdirSync(d).length) fs.rmdirSync(d);
  };
  prune(dir);
  const metaFile = path.join(dir, 'meta.json');
  if (changed.length || removed.length || readText(metaFile) == null) {
    const meta = {
      schema: SCHEMA,
      keaVersion: (snap && snap.keaVersion) || '',
      synced: now(),
      device,
      files: Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha256(t)]).sort(([a], [b]) => a.localeCompare(b)))
    };
    writeAtomic(metaFile, JSON.stringify(meta));
  }
  return { changed, removed };
}

module.exports = { SCHEMA, split, write, studyPath };
