// Folding the older notes stores into the vault (docs/contracts/stage6.md, section 7), losing nothing:
//   a folder's .kea-memory.md (its own notes, its pinned notes, its notes about one file, its history),
//   its knowledge cards (.kea-context), a workspace's session notes (.kea\log), a pipeline's memory (.keamemory.md),
//   a single file's knowledge cards (the profile's context-cards), and the notes the window kept in its own storage
//   (the person's own notes, and notes about files outside any folder).
//
// It copies; the older stores stay where they are, because the window still reads and writes them. So it is made to
// run again and again: what was folded is listed in the project's folded.json (each line by its id, each whole file by
// its path), a second run writes nothing, a line added there later is folded in then, and a note the person deleted
// in the vault never comes back. A line or file changed in the older store is changed here only if the person hasn't
// edited it here.
//
// retire() is the last step, for when nothing reads the older stores: a copy into the profile's backups, then they go.
// No Electron in here.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./layout.cjs');
const F = require('./facts.cjs');

const MEMORY = '.kea-memory.md';
const CARDS = '.kea-context';
const LOG = path.join('.kea', 'log');
const PIPE_MEMORY = /\.keamemory\.md$/i;
const CATS = ['People and availability', 'Decisions', 'Design', 'Preferences', 'Facts'];
// (The words older files and the model used for a category: src/lib/notesCore.ts CAT_KEY.)
const CAT_KEY = { people: CATS[0], person: CATS[0], availability: CATS[0], decision: CATS[1], decisions: CATS[1], design: CATS[2], preference: CATS[3], preferences: CATS[3], fact: CATS[4], facts: CATS[4], how: CATS[4], 'how things are done': CATS[4] };
const catOf = (s) => CAT_KEY[String(s || '').trim().toLowerCase()] || CATS.find((c) => c.toLowerCase() === String(s || '').trim().toLowerCase()) || 'Facts';
const sha = (s) => crypto.createHash('sha1').update(String(s).replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 12);
const firstHeading = (text) => (/^#\s+(.+?)\s*$/m.exec(text) || [])[1] || '';
const names = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** A pipeline's memory files under a folder: the folder itself and its Pipelines folder, three folders deep. */
function pipeMemories(dir) {
  const out = [];
  const walk = (d, depth) => {
    for (const e of names(d)) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 3 && (depth > 0 || e.name === 'Pipelines')) walk(p, depth + 1);
      } else if (PIPE_MEMORY.test(e.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out;
}

/** The older stores a project folder holds, each with its fingerprint: so a project nothing changed in is skipped. */
function legacyOf(dir) {
  const files = [];
  const add = (file) => {
    const stamp = L.stamp(file);
    if (stamp) files.push({ file, rel: path.relative(dir, file).split(path.sep).join('/'), stamp });
  };
  add(path.join(dir, MEMORY));
  for (const e of names(path.join(dir, CARDS))) if (e.isFile() && /\.md$/i.test(e.name) && e.name !== 'index.md') add(path.join(dir, CARDS, e.name));
  for (const e of names(path.join(dir, LOG))) if (e.isFile() && /\.md$/i.test(e.name)) add(path.join(dir, LOG, e.name));
  for (const f of pipeMemories(dir)) add(f);
  return files;
}

/**
 * o.vault     the vault
 * o.profile   the profile folder (single files' cards; the backups for retire)
 * o.state     { get, set }: this PC's record of what the fold last saw (a project nothing changed in is skipped)
 * o.log       (...parts) => void
 */
function createFold(o) {
  const vault = o.vault;
  const state = o.state || { get: () => undefined, set() {} };
  const log = o.log || (() => {});

  const foldedOf = (p) => {
    const j = L.readJson(L.of(p.dir).folded, null);
    return { v: 1, lines: {}, files: {}, ...(j && typeof j === 'object' ? j : {}) };
  };

  /** Lines into a note made of lines (or the brief): only the ones not folded before; a changed one follows if untouched here. */
  function foldLines(p, folded, lines, where, count) {
    // where(line) → { brief: true } | { note, title, kind, about? }; each target is read once and written once.
    const targets = new Map();
    const target = (w) => {
      const key = w.brief ? 'brief' : w.note;
      if (!targets.has(key)) {
        const have = w.brief ? null : vault.notes.find(p, w.note);
        targets.set(key, { w, text: w.brief ? vault.brief.read(p).text : have ? have.body : '', was: null });
        targets.get(key).was = targets.get(key).text;
      }
      return targets.get(key);
    };
    for (const line of lines) {
      const key = `${line.prefix || ''}${line.id}`;
      const hash = sha(line.text);
      const w = where(line);
      const { prefix, row, ...kept } = line;
      const written = F.lineOf(kept);
      if (folded.lines[key] === undefined) {
        const t = target(w);
        // (The same words already there, by any road: recorded, not written twice.)
        if (!F.parse(t.text).lines.some((l) => l.id === line.id || F.normText(l.text) === F.normText(line.text))) {
          t.text = F.addUnder(t.text, line.old ? F.HISTORY : w.brief ? 'Always' : '', written);
          count.lines++;
        }
        folded.lines[key] = hash;
      } else if (folded.lines[key] !== hash) {
        const t = target(w);
        const here = F.parse(t.text).lines.find((l) => l.id === line.id);
        // (Changed there since. Here it follows only if it still says what was folded: the person's edit wins.)
        if (here && sha(here.text) === folded.lines[key]) {
          t.text = F.setLine(t.text, line.id, written) || t.text;
          count.lines++;
        }
        folded.lines[key] = hash;
      }
    }
    for (const t of targets.values()) {
      if (t.text === t.was) continue;
      if (t.w.brief) vault.brief.write(p, t.text);
      else {
        vault.notes.write(p, { note: t.w.note, title: t.w.title, body: t.text, kind: t.w.kind, about: t.w.about });
        count.notes++;
      }
    }
  }

  /** A whole file (a card, a session's note, a pipeline's memory) as one note: made once, followed while untouched here. */
  function foldWhole(p, folded, key, text, w, count) {
    const body = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!body) return;
    const hash = sha(body);
    const was = folded.files[key];
    if (was === hash) return;
    const have = vault.notes.find(p, w.note);
    if (was === undefined ? !have : have && sha(have.body) === was) {
      vault.notes.write(p, { note: w.note, title: w.title, body, kind: w.kind, about: w.about });
      count.notes++;
    }
    folded.files[key] = hash;
  }

  const fileNote = (rel, salt = '') => `files/${L.slug(path.basename(String(rel)).replace(/\.[a-z0-9]{1,6}$/i, ''), 50) || 'file'}${salt ? `-${salt}` : ''}`;

  /** One project folder's older stores. */
  function foldProject(p, count, { force = false } = {}) {
    const legacy = legacyOf(p.dir);
    if (!legacy.length) return false;
    const sig = sha(legacy.map((f) => `${f.rel}:${f.stamp}`).join('|'));
    const stateKey = `fold:${p.dir.toLowerCase()}`;
    if (!force && state.get(stateKey) === sig && fs.existsSync(L.of(p.dir).folded)) {
      count.skipped++;
      return false;
    }
    const folded = foldedOf(p);
    for (const f of legacy) {
      const text = L.read(f.file) || '';
      if (f.rel === MEMORY) {
        const parsed = F.parse(text);
        if (parsed.flags.capture === false) folded.capture = false;
        else delete folded.capture;
        // (Two files in different folders with one name: the second gets a mark from its path.)
        const byDoc = new Map();
        for (const l of parsed.lines) if (l.doc && !byDoc.has(l.doc)) byDoc.set(l.doc, [...byDoc.values()].includes(fileNote(l.doc)) ? fileNote(l.doc, F.hash(l.doc).slice(0, 4)) : fileNote(l.doc));
        foldLines(
          p,
          folded,
          parsed.lines.map((l) => ({ ...l, subject: l.doc ? '' : catOf(l.subject) })),
          (l) => (l.doc ? { note: byDoc.get(l.doc), title: `About ${path.basename(l.doc)}`, kind: 'file', about: l.doc } : l.pin && !l.old ? { brief: true } : { note: L.slug(l.subject), title: l.subject, kind: 'note' }),
          count
        );
      } else if (f.rel.startsWith(`${CARDS}/`)) {
        const id = L.slug(path.basename(f.rel, '.md'), 60);
        if (id) foldWhole(p, folded, f.rel, text, { note: `cards/${id}`, title: firstHeading(text) || id, kind: 'card' }, count);
      } else if (f.rel.startsWith('.kea/log/')) {
        const id = L.slug(path.basename(f.rel, '.md'), 60);
        if (id) foldWhole(p, folded, f.rel, text, { note: `sessions/${id}`, title: firstHeading(text) || 'Session', kind: 'session' }, count);
      } else if (PIPE_MEMORY.test(f.rel)) {
        const name = path.basename(f.rel).replace(PIPE_MEMORY, '');
        foldWhole(p, folded, f.rel, text, { note: `pipelines/${L.slug(name, 60) || 'pipeline'}`, title: `${name}: pipeline memory`, kind: 'pipeline', about: f.rel.replace(PIPE_MEMORY, '.keaflow') }, count);
      }
    }
    L.writeJson(L.of(p.dir).folded, folded);
    state.set(stateKey, sig);
    count.projects++;
    return true;
  }

  /** A single file's knowledge cards, which older Keas kept in the profile: into Home. */
  function foldProfileCards(count) {
    if (!o.profile) return;
    const base = path.join(o.profile, 'context-cards');
    const home = vault.project('');
    const found = [];
    for (const k of names(base)) if (k.isDirectory()) for (const e of names(path.join(base, k.name, 'cards'))) if (e.isFile() && /\.md$/i.test(e.name) && e.name !== 'index.md') found.push({ key: k.name, name: e.name, file: path.join(base, k.name, 'cards', e.name) });
    if (!found.length) return;
    const sig = sha(found.map((f) => `${f.key}/${f.name}:${L.stamp(f.file)}`).join('|'));
    if (state.get('fold:profile-cards') === sig) return;
    const folded = foldedOf(home);
    for (const f of found) {
      const text = L.read(f.file) || '';
      const id = L.slug(f.name.slice(0, -3), 50);
      if (id) foldWhole(home, folded, `context-cards/${f.key}/${f.name}`, text, { note: `cards/${f.key.slice(0, 8)}-${id}`, title: firstHeading(text) || id, kind: 'card' }, count);
    }
    L.writeJson(L.of(home.dir).folded, folded);
    state.set('fold:profile-cards', sig);
  }

  /** What the window kept in its own storage: { me: the person's notes file, docs: { <file's key>: its notes file } }. */
  function foldLocal(local, count) {
    const home = vault.project('');
    const folded = foldedOf(home);
    const before = JSON.stringify(folded);
    if (typeof local.me === 'string' && local.me.trim()) {
      const cur = new Set(vault.me.read().lines.map((l) => l.id));
      for (const l of F.parse(local.me).lines) {
        if (l.old) continue;
        const key = `me:${l.id}`;
        const hash = sha(l.text);
        if (folded.lines[key] === undefined) {
          const n = vault.me.read().lines.length;
          vault.me.set({ subject: catOf(l.subject), text: l.text, id: l.id, at: l.at, until: l.until, src: l.src, by: l.by });
          if (vault.me.read().lines.length > n) count.lines++;
        } else if (folded.lines[key] !== hash && cur.has(l.id) && sha(vault.me.read().lines.find((x) => x.id === l.id).text) === folded.lines[key]) {
          vault.me.set({ id: l.id, text: l.text });
          count.lines++;
        }
        folded.lines[key] = hash;
      }
    }
    for (const [key, text] of Object.entries(local.docs && typeof local.docs === 'object' ? local.docs : {})) {
      if (typeof text !== 'string' || !text.trim() || key.startsWith('tab:')) continue;
      const note = fileNote(key.replace(/^[a-z]+:/i, (m) => (m.length > 2 ? '' : m)), F.hash(key.toLowerCase()).slice(0, 4));
      foldLines(home, folded, F.parse(text).lines.map((l) => ({ ...l, subject: catOf(l.subject), prefix: `doc:${F.hash(key.toLowerCase())}:` })), () => ({ note, title: `About ${path.basename(key.replace(/\\/g, '/')) || key}`, kind: 'file', about: key }), count);
    }
    if (JSON.stringify(folded) !== before) L.writeJson(L.of(home.dir).folded, folded);
  }

  /**
   * Fold everything there is. a: { dirs? (project folders outside the root), local? (the window's own stored notes),
   * force? } → { projects, notes, lines, skipped }.
   */
  function run(a = {}) {
    const count = { projects: 0, notes: 0, lines: 0, skipped: 0 };
    const seen = new Set();
    const each = (p) => {
      if (seen.has(p.dir.toLowerCase())) return;
      seen.add(p.dir.toLowerCase());
      try {
        foldProject(p, count, a);
      } catch (e) {
        log('vault fold', p.name, 'failed:', String(e?.message || e));
      }
    };
    for (const p of vault.projects()) if (p.id) each(p);
    // (Pipelines in no workspace, kept where workspaces are: Home's.)
    if (fs.existsSync(path.join(vault.root, 'Pipelines'))) {
      const home = vault.project('');
      const mem = pipeMemories(vault.root);
      if (mem.length) {
        const folded = foldedOf(home);
        const before = JSON.stringify(folded);
        for (const f of mem) {
          const name = path.basename(f).replace(PIPE_MEMORY, '');
          const rel = path.relative(vault.root, f).split(path.sep).join('/');
          foldWhole(home, folded, rel, L.read(f) || '', { note: `pipelines/${L.slug(name, 60) || 'pipeline'}`, title: `${name}: pipeline memory`, kind: 'pipeline', about: rel.replace(PIPE_MEMORY, '.keaflow') }, count);
        }
        if (JSON.stringify(folded) !== before) L.writeJson(L.of(home.dir).folded, folded);
      }
    }
    for (const d of Array.isArray(a.dirs) ? a.dirs : []) {
      try {
        each(vault.project(path.resolve(String(d))));
      } catch {}
    }
    try {
      foldProfileCards(count);
    } catch (e) {
      log('vault fold', 'cards failed:', String(e?.message || e));
    }
    if (a.local) foldLocal(a.local, count);
    return count;
  }

  /** Whether automatic notes were switched off for a project's folder (its older notes file said so). */
  const captureOff = (pid) => foldedOf(vault.project(pid)).capture === false;

  /**
   * The last step for one project: its .kea-memory.md and .kea-context are folded once more, copied into the profile's
   * backups\<day>\vault-fold\<project>\, and removed. For when nothing reads them any more. Returns what went.
   */
  function retire(pid, { now = () => new Date() } = {}) {
    if (!o.profile) throw new Error('No profile to keep the copy in.');
    const p = vault.project(pid);
    foldProject(p, { projects: 0, notes: 0, lines: 0, skipped: 0 }, { force: true });
    const gone = [];
    const to = path.join(o.profile, 'backups', L.day(now()), 'vault-fold', `${L.slug(p.name) || 'project'}-${F.hash(p.dir.toLowerCase())}`);
    for (const rel of [MEMORY, CARDS]) {
      const from = path.join(p.dir, rel);
      if (!fs.existsSync(from)) continue;
      fs.cpSync(from, path.join(to, rel), { recursive: true, force: true, preserveTimestamps: true });
      fs.rmSync(from, { recursive: true, force: true });
      gone.push(rel);
    }
    return { project: p.id, removed: gone, backup: gone.length ? to : null };
  }

  return { run, retire, captureOff, legacyOf };
}

module.exports = { createFold, catOf, CATS };
