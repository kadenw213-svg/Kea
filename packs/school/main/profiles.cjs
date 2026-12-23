// Kea Scholar's class-site workspaces. Each connected class site keeps its own scan engine, database
// (scholar/data/academic_sync.db), textbooks and state in the School pack's data folder,
// userData/packs/school/profiles/<id>/ (until Kea 0.200 userData/profiles/<id>/: data move 0004 carried them over,
// each folder as it was). The person never picks one: Kea reads every workspace
// together (one calendar, one class list), and each write or scan goes to the workspace its class or item is from.
//
// `active()` is the workspace the current code works on: inside `within(id, fn)` that workspace, else the first one
// (home()). The old saved `active` choice no longer matters.
//
// Ids from the first workspace stay as they are (so nothing saved before changes); ids from any other workspace carry
// its id in front ("personal__<id>"), so two workspaces can never hand the window the same id. qualify() and split() are
// the only places that rule is written.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { readJsonSafe, writeJsonSafe } = require('../../../electron/core/packs/api.cjs').stateFile;

// (A profile whose folders couldn't be moved yet, something had a file in them open as Kea started, is read where it
// still is; the move is tried again at the next start.)
const root = () => {
  const at = path.join(app.getPath('userData'), 'packs', 'school', 'profiles');
  const old = path.join(app.getPath('userData'), 'profiles');
  return !fs.existsSync(at) && fs.existsSync(path.join(old, 'profiles.json')) ? old : at;
};
const indexFile = () => path.join(root(), 'profiles.json');

// (Read on nearly every call, so kept until the file changes.)
let cache = null;
function read() {
  let st = null;
  try {
    st = fs.statSync(indexFile());
  } catch {}
  const stamp = st ? `${indexFile()}|${st.mtimeMs}|${st.size}` : null;
  if (stamp && cache && cache.stamp === stamp) return JSON.parse(cache.body);
  const { value: j, from } = readJsonSafe(indexFile(), null);
  if (j && Array.isArray(j.list) && j.list.length) {
    if (stamp && from === 'file') cache = { stamp, body: JSON.stringify(j) };
    return j;
  }
  if (from !== 'none') {
    // The list was lost but the profiles' folders are still here: rebuild it from them rather than start over.
    try {
      const list = fs
        .readdirSync(root(), { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^[a-z0-9-]+$/.test(e.name))
        .map((e) => ({ id: e.name, name: e.name === 'school' ? 'School' : e.name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), created: new Date().toISOString() }))
        // (The first workspace's ids are the unprefixed ones: School stays first, as it was made first.)
        .sort((a, b) => (b.id === 'school') - (a.id === 'school'));
      if (list.length) {
        console.error(`Kea: rebuilt the profile list from ${list.length} profile folder(s)`);
        const j2 = { active: list.some((p) => p.id === 'school') ? 'school' : list[0].id, list };
        write(j2); // (the damaged file is set aside first)
        return j2;
      }
    } catch {}
  }
  return null;
}

function write(j) {
  cache = null;
  writeJsonSafe(indexFile(), j);
}

/** The profile list, creating the first one ("School") the first time Scholar is used. */
function all() {
  let j = read();
  if (!j) {
    j = { active: 'school', list: [{ id: 'school', name: 'School', created: new Date().toISOString() }] };
    write(j);
  }
  if (!j.list.some((p) => p.id === j.active)) j.active = j.list[0].id;
  return j;
}

const scope = new AsyncLocalStorage();

/** Every workspace's id, the first (home) one first. */
const ids = () => all().list.map((p) => p.id);
/** The first workspace: where things with no class of their own live. */
const home = () => all().list[0].id;
const exists = (id) => typeof id === 'string' && all().list.some((p) => p.id === id);
/** The workspace the current code works on (see the top of this file). */
function active() {
  const id = scope.getStore();
  return id && exists(id) ? id : home();
}
/** Run fn with active() (and so paths()) set to workspace `id`, through everything it awaits. */
const within = (id, fn) => scope.run(exists(id) ? id : home(), fn);
const nameOf = (id) => all().list.find((p) => p.id === id)?.name || id;

const SEP = '__';
/** An id as the window sees it: the home workspace's as it is, another's with its workspace id in front. */
function qualify(ws, id) {
  if (id === null || id === undefined || id === '') return id;
  const s = String(id);
  if (!ws || ws === home()) return s;
  return s.startsWith(ws + SEP) ? s : `${ws}${SEP}${s}`;
}
/** Which workspace an id from the window belongs to, and the id as that workspace knows it: { ws, id }. */
function split(key) {
  const s = String(key ?? '');
  const i = s.indexOf(SEP);
  if (i > 0) {
    const ws = s.slice(0, i);
    if (ws !== home() && exists(ws)) return { ws, id: s.slice(i + SEP.length) };
  }
  return { ws: home(), id: s };
}

/** Add a workspace (another class site). */
function create(name) {
  const j = all();
  const clean = String(name || '').trim().slice(0, 40) || 'Profile';
  let id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profile';
  for (let n = 2; j.list.some((p) => p.id === id); n++) id = `${id.replace(/-\d+$/, '')}-${n}`;
  j.list.push({ id, name: clean, created: new Date().toISOString() });
  write(j);
  return j;
}

function rename(id, name) {
  const j = all();
  const p = j.list.find((x) => x.id === id);
  if (p && String(name || '').trim()) p.name = String(name).trim().slice(0, 40);
  write(j);
  return j;
}

/** Where a profile's things live. */
function paths(id = active()) {
  const dir = path.join(root(), id);
  return {
    dir,
    /** The scan engine's workspace (its own copy of the engine, its database and downloads). */
    workspace: path.join(dir, 'scholar'),
    db: path.join(dir, 'scholar', 'data', 'academic_sync.db'),
    /** One folder per class with its study PDFs ("textbook" chapters). */
    textbooks: path.join(dir, 'textbooks'),
    /** Kea's own state for the profile: what's checked off, notes. The engine's database is never written by Kea. */
    state: path.join(dir, 'kea.json')
  };
}

module.exports = { all, active, ids, home, exists, within, nameOf, qualify, split, create, rename, paths };
