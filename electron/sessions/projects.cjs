// Claude Code sessions: Projects (Kea 0.152, part of the opt-in Sessions feature). A project is a folder (any folder;
// best a Kea cloud or synced one) linked to the Claude Code sessions worked on there. "Open project" goes back to where
// you left off: it continues the folder's last session, so you never hunt for the path.
//
// Sessions travel with a synced folder, when the person turns that on for the project:
//   - Kea keeps a copy of each linked session's transcript in the folder: .kea\sessions\<id>.jsonl, with <id>.json
//     beside it (where it ran, on which PC, when, its name), and .kea\project.json (the project's name and sessions).
//   - On another PC, opening the project puts each transcript back into that PC's Claude Code folder
//     (%USERPROFILE%\.claude\projects\<the folder's name as Claude Code writes it>\<id>.jsonl), with the folder's path
//     rewritten to where it is on this PC, so `claude --resume <id>` works there. (Checked with Claude Code 2.1.341:
//     it finds a session by id in any project folder, and a restored, rewritten transcript continues in place.)
//   - The same session continued on two PCs: whichever copy simply carries the other further is kept; if both went on
//     separately, the folder's copy keeps the session's id (so every PC agrees on it) and this PC's own continuation
//     is kept beside it as a separate session, which travels too. Nothing is lost and nothing is merged blindly.
// A transcript holds the conversation, and Claude Code also writes the account's email into it: it's only copied into
// a folder after the person agrees, and only for projects they turned it on for. Codex sessions are linked and opened
// the same way, but don't travel (Codex keeps them by date, not by folder).
// Pure Node (folders handed in), so tests use scratch folders.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^(claude|codex):[\w.-]{1,120}$/;
const MAX_COPY = 200 * 1024 * 1024; // a transcript bigger than this isn't copied (it says so)

// ---------- Where Claude Code keeps a folder's sessions ----------
/** The name Claude Code gives a folder's project directory: every character that isn't a letter or digit becomes "-". */
function projectDirName(folder) {
  return String(folder || '').replace(/[^a-zA-Z0-9]/g, '-');
}
/** Same folder, however it's written (case, slashes, a trailing slash). */
const sameFolder = (a, b) => !!a && !!b && path.resolve(String(a)).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(String(b)).replace(/[\\/]+$/, '').toLowerCase();
const isInside = (folder, p) => {
  const f = path.resolve(String(folder)).replace(/[\\/]+$/, '').toLowerCase();
  const x = path.resolve(String(p || '')).toLowerCase();
  return x === f || x.startsWith(`${f}\\`) || x.startsWith(`${f}/`);
};

// ---------- The project list (in Kea's profile: sessions\projects.json) ----------
function load(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'projects.json'), 'utf8'));
    return Array.isArray(j.projects) ? j.projects.filter((p) => p && p.id && p.folder) : [];
  } catch {
    return [];
  }
}
function save(dir, list) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'projects.json');
  fs.writeFileSync(`${f}.tmp`, JSON.stringify({ v: 1, projects: list }, null, 1));
  fs.renameSync(`${f}.tmp`, f);
}
/** A project's fields, cleaned. Throws on a folder that isn't a whole path. */
function clean(p, prev = {}) {
  const out = { ...prev };
  if ('name' in p) out.name = String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if ('folder' in p) {
    const f = String(p.folder || '').trim();
    if (!f || !path.isAbsolute(f)) throw new Error('Choose the project’s folder (a whole path, for example C:\\Users\\you\\Projects\\Site).');
    out.folder = f.slice(0, 1000);
  }
  if ('portable' in p) out.portable = p.portable === true;
  if ('sessions' in p) out.sessions = [...new Set((Array.isArray(p.sessions) ? p.sessions : []).map(String).filter((k) => KEY.test(k)))].slice(0, 500);
  if ('last' in p) out.last = KEY.test(String(p.last || '')) ? String(p.last) : '';
  if ('onlyKea' in p) out.onlyKea = p.onlyKea === true;
  // (2026-12-11: what the project is for (its sessions' brief), the Claude model its sessions use, its daily spending
  // limit in dollars (0: none), and "Trusted for normal work" (only with the person's OK: prepareSave).)
  if ('description' in p) out.description = String(p.description || '').replace(/\s+/g, ' ').trim().slice(0, 800);
  if ('model' in p) out.model = /^(|opus|sonnet|haiku|claude-[\w.-]{1,60})$/.test(String(p.model || '')) ? String(p.model || '') : '';
  if ('dailyLimit' in p) out.dailyLimit = Math.max(0, Math.min(1000, Number(p.dailyLimit) || 0));
  if ('trustedWork' in p) out.trustedWork = require('./trust.cjs').cleanTrust(p.trustedWork);
  if ('connectors' in p) out.connectors = require('../core/engine/cli.cjs').connectorRefs(p.connectors);
  // (Sessions brought in from the folder that this PC hasn't opened yet: { <session id>: the PC the folder says. })
  if ('foreign' in p) out.foreign = Object.fromEntries(Object.entries(p.foreign && typeof p.foreign === 'object' ? p.foreign : {}).filter(([id]) => UUID.test(id)).slice(0, 500).map(([id, pc]) => [id, String(pc || 'another PC').slice(0, 80)]));
  // (Sessions this PC copied into the folder itself, or the person chose to continue here: [session ids].)
  if ('trusted' in p) out.trusted = [...new Set((Array.isArray(p.trusted) ? p.trusted : []).map(String).filter((x) => UUID.test(x)))].slice(-1000);
  if (!out.name && out.folder) out.name = path.basename(out.folder) || out.folder;
  return out;
}
function upsert(dir, p) {
  const list = load(dir);
  const i = p.id ? list.findIndex((x) => x.id === p.id) : -1;
  if (i < 0 && p.folder && list.some((x) => sameFolder(x.folder, p.folder))) throw new Error('That folder is already a project.');
  const next = clean(p, i >= 0 ? list[i] : { id: crypto.randomUUID(), sessions: [], created: Date.now() });
  next.updated = Date.now();
  if (i >= 0) list[i] = next;
  else list.push(next);
  save(dir, list);
  return next;
}
/**
 * A project as the window asks to save it, checked (audit 2026-12-11 H3):
 *   - "travels with the folder" is only turned on with `consent` (the person agreed in Kea's dialog on this PC), never
 *     because the folder already holds session copies from somewhere else;
 *   - a new project for a folder that names its project (.kea\project.json) takes its name and linked sessions;
 *   - which sessions came from another PC is Kea's own note, never the window's to change.
 */
function prepareSave(input, { consent = false, trustConsent = false } = {}) {
  const patch = { ...(input || {}) };
  delete patch.foreign;
  delete patch.trusted;
  // ("Trusted for normal work" is only turned on after the person agreed in Kea's dialog; turning it off needs nothing.)
  if ('trustedWork' in patch && patch.trustedWork && patch.trustedWork.on === true) {
    if (trustConsent !== true) throw new Error('Trusting this project for normal work needs your OK in Kea’s dialog first.');
    patch.trustedWork = { on: true, at: Date.now() };
  } else if ('trustedWork' in patch) patch.trustedWork = null;
  if (patch.portable === true && consent !== true) throw new Error('Keeping this project’s sessions in its folder needs your OK on this PC first.');
  if (!patch.id && patch.folder) {
    const there = folderProject(patch.folder);
    if (there) {
      if (!patch.name) patch.name = there.name;
      patch.sessions = there.sessions;
    }
  }
  return patch;
}

// ---------- Sessions brought in from the folder ----------
/** Note sessions brought in from the folder (importSessions' `foreign`): they wait for the person before continuing. */
function markForeign(dir, id, list) {
  const p = load(dir).find((x) => x.id === id);
  if (!p || !Array.isArray(list) || !list.length) return p || null;
  const foreign = { ...(p.foreign || {}) };
  for (const f of list) if (f && UUID.test(String(f.id))) foreign[f.id] = String(f.pc || 'another PC');
  // (A copy the folder changed isn't trusted any more, whoever opened it before.)
  const trusted = (p.trusted || []).filter((x) => !(x in foreign));
  return upsert(dir, { id, foreign, trusted });
}
/** Sessions this PC copied into the folder itself (exportSessions' `copied`): its own, never held back. */
function markTrusted(dir, id, ids) {
  const p = load(dir).find((x) => x.id === id);
  if (!p || !Array.isArray(ids) || !ids.length) return p || null;
  return upsert(dir, { id, trusted: [...(p.trusted || []), ...ids] });
}
/** The person opened a session brought in from the folder: it's theirs to continue from now on. */
function clearForeign(dir, id, key) {
  const p = load(dir).find((x) => x.id === id);
  const sid = String(key || '').replace(/^claude:/, '');
  if (!p || !UUID.test(sid)) return p || null;
  const foreign = { ...(p.foreign || {}) };
  delete foreign[sid];
  return upsert(dir, { id, foreign, trusted: [...(p.trusted || []), sid] });
}
/** The PC a session came from through the folder, when this PC hasn't opened it yet; else ''. */
function foreignOf(project, key) {
  const sid = String(key || '').replace(/^claude:/, '');
  return (project && project.foreign && project.foreign[sid]) || '';
}
/**
 * Whether "Open where I left off" may continue `last` by itself: not when it came from the folder and this PC hasn't
 * opened it yet (it could hold a conversation someone planted there), unless the person chose it (`confirmed` is its key).
 */
// `copies`: the folder's session copies now (copiesIn). One of them that this PC didn't copy out itself, and the person
// hasn't chosen to continue here, waits too, even if its transcript is already in this PC's Claude Code (brought in
// before, by an older Kea or a project removed and added again).
function openCheck(project, last, confirmed = '', copies = []) {
  const key = last ? last.key || `claude:${last.id}` : '';
  const sid = String(key).replace(/^claude:/, '');
  let fromPc = last && last.cli === 'claude' ? foreignOf(project, key) : '';
  if (!fromPc && last && last.cli === 'claude' && !(project.trusted || []).includes(sid)) {
    const copy = (copies || []).find((c) => c && c.id === sid);
    if (copy) fromPc = String((copy.meta && copy.meta.pc) || 'another PC').slice(0, 80);
  }
  return { ok: !fromPc || confirmed === key, fromPc };
}
/** Whether a folder is inside a git work tree (a .git folder or file in it or above it). */
function inGitRepo(folder) {
  let d = path.resolve(String(folder || ''));
  for (let i = 0; i < 64; i++) {
    try {
      if (fs.existsSync(path.join(d, '.git'))) return true;
    } catch {}
    const up = path.dirname(d);
    if (up === d) return false;
    d = up;
  }
  return false;
}

function remove(dir, id) {
  const list = load(dir);
  const next = list.filter((x) => x.id !== id);
  save(dir, next);
  return next.length !== list.length;
}

/**
 * A project's sessions: the ones linked to it, plus every session that ran in its folder (or one inside it), newest
 * first. `index`: the Sessions list (transcripts.cjs refreshIndex), `meta`: Kea's notes (a session linked to the
 * folder there counts too).
 */
function sessionsOf(project, index, meta = {}) {
  const linked = new Set(project.sessions || []);
  return index.filter((s) => linked.has(s.key) || isInside(project.folder, s.folder) || (meta[s.key] && meta[s.key].folder && sameFolder(meta[s.key].folder, project.folder))).sort((a, b) => b.last - a.last);
}
/** The project a folder belongs to (the folder itself, or the nearest project folder above it), or null. */
function projectFor(list, folder) {
  return (list || []).filter((p) => isInside(p.folder, folder)).sort((a, b) => b.folder.length - a.folder.length)[0] || null;
}
/** What a session started in a project gets: its tools, brief limit, model and trust (live.cjs start options). */
function sessionOptions(p) {
  if (!p) return {};
  return { project: { folder: p.folder, name: p.name, dailyLimit: p.dailyLimit || 0 }, ...(p.trustedWork && p.trustedWork.on ? { trust: p.trustedWork } : {}) };
}
/** Where you left off: the session last worked on in the project (the one opened last, if it's newer). */
function lastOf(project, index, meta = {}) {
  const list = sessionsOf(project, index, meta);
  return list[0] || null;
}

// ---------- Transcripts travelling with the folder ----------
const esc = (s) => JSON.stringify(String(s)).slice(1, -1);
const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Each way a folder's path can be written inside a transcript (JSON-escaped; backslashes or slashes; drive letter in either case). */
function spellings(folder) {
  const f = path.resolve(String(folder)).replace(/[\\/]+$/, '');
  const out = new Set();
  for (const v of [f, f.replace(/\\/g, '/')]) {
    out.add(v);
    if (/^[a-zA-Z]:/.test(v)) {
      out.add(v[0].toLowerCase() + v.slice(1));
      out.add(v[0].toUpperCase() + v.slice(1));
    }
  }
  return [...out];
}
/**
 * A transcript with its folder's path changed from `from` to `to` everywhere it's written (paths inside the folder
 * too), and Claude Code's project directory name with it.
 */
function rewrite(text, from, to) {
  let t = String(text);
  if (sameFolder(from, to)) return t;
  const target = path.resolve(String(to)).replace(/[\\/]+$/, '');
  for (const s of spellings(from).sort((a, b) => b.length - a.length)) {
    const slash = s.includes('/') && !s.includes('\\');
    const dest = slash ? target.replace(/\\/g, '/') : target;
    // (Only the folder itself or a path inside it: "…\Site" before a separator or the string's end, never "…\Site2".)
    const re = new RegExp(`${reEsc(esc(s))}(?=\\\\|/|"|$)`, 'g');
    t = t.replace(re, () => esc(dest));
  }
  // (Claude Code's directory names: "…-Site" or "…-Site-sub", never "…-Site2".)
  const fromDir = projectDirName(path.resolve(String(from)).replace(/[\\/]+$/, ''));
  const toDir = projectDirName(target);
  if (fromDir) t = t.replace(new RegExp(`${reEsc(fromDir)}(?![A-Za-z0-9])`, 'g'), () => toDir);
  return t;
}
/** The ids of a transcript's conversation lines, in order (what tells two copies apart). */
function lineIds(text) {
  const ids = [];
  for (const l of String(text).split('\n')) {
    const m = /"uuid":"([0-9a-f-]{36})"/.exec(l);
    if (m && /"type":"(user|assistant|attachment|system)"/.test(l)) ids.push(m[1]);
  }
  return ids;
}
/** How two copies of one session compare: 'same', 'a-ahead' (a carries b further), 'b-ahead' or 'diverged'. */
function compare(a, b) {
  const x = lineIds(a);
  const y = lineIds(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return 'diverged';
  return x.length === y.length ? 'same' : x.length > y.length ? 'a-ahead' : 'b-ahead';
}
/** A copy of a transcript as a separate session (a new id everywhere it's written). */
function asNewSession(text, id, newId = crypto.randomUUID()) {
  return { id: newId, text: String(text).split(id).join(newId) };
}

const keaDir = (folder) => path.join(folder, '.kea');
const copiesDir = (folder) => path.join(keaDir(folder), 'sessions');
function atomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

/**
 * .kea\.gitignore with "sessions/" (audit 2026-12-11 H3): the copies hold whole conversations and the account's email,
 * and a project folder is often a git repo, so `git add -A` must never pick them up. Lines already there are kept.
 */
function keepOutOfGit(folder) {
  const f = path.join(keaDir(folder), '.gitignore');
  let text = '';
  try {
    text = fs.readFileSync(f, 'utf8');
  } catch {}
  if (/^\/?sessions\/?\s*$/m.test(text)) return;
  const head = text ? '' : '# Kea: session copies hold whole conversations. Keep them out of git.\n';
  atomic(f, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${head}sessions/\n`);
}

/**
 * Copy the project's Claude Code sessions into its folder (.kea\sessions), each only when it changed. `sessions`:
 * [{ id, file, folder, name?, description? }] (Claude Code's own transcripts on this PC). Returns { copied, same, skipped }.
 */
function exportSessions(project, sessions, { pc = os.hostname() } = {}) {
  const out = { copied: [], same: [], skipped: [] };
  const dir = copiesDir(project.folder);
  for (const s of sessions) {
    if (!UUID.test(String(s.id))) continue;
    let text;
    try {
      if (fs.statSync(s.file).size > MAX_COPY) {
        out.skipped.push({ id: s.id, why: 'over 200 MB' });
        continue;
      }
      text = fs.readFileSync(s.file, 'utf8');
    } catch {
      out.skipped.push({ id: s.id, why: 'not readable' });
      continue;
    }
    const dest = path.join(dir, `${s.id}.jsonl`);
    let prev = null;
    try {
      prev = fs.readFileSync(dest, 'utf8');
    } catch {}
    // (The copy in the folder is written as from this PC's folder path; whoever restores it rewrites it.)
    if (prev !== null) {
      const c = compare(text, prev);
      if (c === 'same') {
        out.same.push(s.id);
        continue;
      }
      // Another PC carried it further, or both went on: importing deals with it, never an overwrite here.
      if (c === 'b-ahead' || c === 'diverged') {
        out.skipped.push({ id: s.id, why: c === 'b-ahead' ? 'newer in the folder' : 'continued on two PCs' });
        continue;
      }
    }
    atomic(dest, text);
    atomic(path.join(dir, `${s.id}.json`), JSON.stringify({ v: 1, id: s.id, cli: 'claude', folder: path.resolve(String(s.folder || project.folder)), projectFolder: path.resolve(project.folder), pc, at: Date.now(), name: s.name || '', description: s.description || '', lines: lineIds(text).length }, null, 1));
    out.copied.push(s.id);
  }
  atomic(path.join(keaDir(project.folder), 'project.json'), JSON.stringify({ v: 1, name: project.name || '', sessions: (project.sessions || []).filter((k) => k.startsWith('claude:')), last: project.last || '', at: Date.now() }, null, 1));
  keepOutOfGit(project.folder);
  return out;
}

/** The session copies in a folder: [{ id, meta }]. */
function copiesIn(folder) {
  let names = [];
  try {
    names = fs.readdirSync(copiesDir(folder));
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue;
    const id = n.slice(0, -6);
    if (!UUID.test(id)) continue;
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(path.join(copiesDir(folder), `${id}.json`), 'utf8'));
    } catch {}
    out.push({ id, file: path.join(copiesDir(folder), n), meta });
  }
  return out;
}
/** What a synced folder says about its project (.kea\project.json), or null. */
function folderProject(folder) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(keaDir(folder), 'project.json'), 'utf8'));
    return { name: String(j.name || '').slice(0, 120), sessions: Array.isArray(j.sessions) ? j.sessions.filter((k) => KEY.test(String(k))) : [], last: KEY.test(String(j.last || '')) ? j.last : '' };
  } catch {
    return null;
  }
}

/**
 * Put the folder's session copies back into this PC's Claude Code folder, rewritten for where the folder is here.
 * `claudeRoot`: %USERPROFILE%\.claude\projects. `findLocal(id)`: this PC's transcript file for a session, or null.
 * Returns { restored, updated, same, kept, conflicts: [{ id, newId, pc }] }.
 */
function importSessions(project, { claudeRoot, findLocal, busy = () => false }) {
  // (`foreign`: what came from the folder into this PC's Claude Code, [{ id, pc }]. It may hold a conversation someone
  // else put there, so it's never continued by itself: index.cjs notes it on the project, and Open asks first.)
  const out = { restored: [], updated: [], same: [], kept: [], conflicts: [], foreign: [] };
  const here = path.resolve(project.folder);
  for (const c of copiesIn(project.folder)) {
    let text;
    try {
      text = fs.readFileSync(c.file, 'utf8');
    } catch {
      continue;
    }
    // Where it ran (the folder itself, or one inside it) on the PC that copied it, mapped to here.
    const fromProject = c.meta.projectFolder || c.meta.folder || '';
    const ranIn = c.meta.folder || fromProject;
    const rel = fromProject && ranIn && isInside(fromProject, ranIn) ? path.relative(path.resolve(fromProject), path.resolve(ranIn)) : '';
    const localFolder = rel ? path.join(here, rel) : here;
    const fixed = fromProject ? rewrite(text, fromProject, here) : text;
    const local = findLocal(c.id);
    // (A session running in Kea right now is left alone until it stops.)
    if (local && busy(c.id)) {
      out.kept.push(c.id);
      continue;
    }
    if (!local) {
      atomic(path.join(claudeRoot, projectDirName(localFolder), `${c.id}.jsonl`), fixed);
      out.restored.push(c.id);
      out.foreign.push({ id: c.id, pc: c.meta.pc || 'another PC' });
      continue;
    }
    let mine;
    try {
      mine = fs.readFileSync(local, 'utf8');
    } catch {
      continue;
    }
    const how = compare(fixed, mine);
    if (how === 'same') out.same.push(c.id);
    else if (how === 'a-ahead') {
      // The folder's copy carries this PC's further (continued on another PC): it replaces this PC's.
      atomic(local, fixed);
      out.updated.push(c.id);
      out.foreign.push({ id: c.id, pc: c.meta.pc || 'another PC' });
    } else if (how === 'b-ahead') out.kept.push(c.id);
    else {
      // Both went on separately: the folder's copy keeps the id (every PC agrees on it); this PC's own continuation
      // is kept beside it as a separate session (it goes into the folder at the next copy).
      const twin = asNewSession(mine, c.id);
      atomic(path.join(path.dirname(local), `${twin.id}.jsonl`), twin.text);
      atomic(local, fixed);
      out.conflicts.push({ id: c.id, newId: twin.id, pc: c.meta.pc || 'another PC' });
      out.foreign.push({ id: c.id, pc: c.meta.pc || 'another PC' });
    }
  }
  return out;
}

module.exports = { projectFor, sessionOptions, load, save, upsert, remove, clean, prepareSave, markForeign, markTrusted, clearForeign, foreignOf, openCheck, inGitRepo, keepOutOfGit, sessionsOf, lastOf, projectDirName, sameFolder, isInside, rewrite, spellings, lineIds, compare, asNewSession, exportSessions, importSessions, copiesIn, folderProject, copiesDir };
