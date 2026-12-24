// Kea's chats (Stage 5, docs/contracts/stage5.md): every conversation, kept on this PC by project. One chat is one
// file, <profile>/core/chats/<project folder>/<id>.jsonl: a first line with what the chat is (its engine session, its
// recap, what it was last given) and then one line an item, as the chat shows them. index.json lists them all, so the
// list on the left never opens a conversation to draw itself. Never synced: it stays in this PC's profile.
//
// A chat may be about one file (`about.kind: 'file'`): the conversation that shows beside that document. It follows
// the document: Kea's own Rename and Save as move or copy it; a document moved or renamed outside Kea is found again
// by what it held when it was last saved (or Windows' file id). This is what electron/core/chat/docChats.cjs did
// until Stage 5; data move 5 brings those conversations here.
// Pure Node apart from nothing: the folder is handed in, so tests use a scratch folder.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ITEMS = 300;
const MAX_TEXT = 20000;
const MAX_RECORD = 6 * 1024 * 1024;
const MAX_MESSAGES = 3 * 1024 * 1024;
const MAX_HASH = 200 * 1024 * 1024;
const MAX_CHATS = 4000;
const HOME = '_home';

// Keys that aren't a path on this PC (a Google file: "google:<id>") are kept as they are.
const isPath = (k) => /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(String(k || ''));
const norm = (k) => (isPath(k) ? path.resolve(String(k)).replace(/[\\/]+$/, '').toLowerCase() : String(k || ''));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^c[0-9a-f]{10}$/;
const newId = () => `c${crypto.randomBytes(5).toString('hex')}`;

/** The folder a project's chats are in: Home, a workspace by its name, a folder elsewhere by a short hash of its path. */
function folderOf(project) {
  const p = String(project || '').trim();
  if (!p) return HOME;
  if (isPath(p)) return `p-${crypto.createHash('sha256').update(norm(p)).digest('hex').slice(0, 10)}`;
  const safe = p.toLowerCase().replace(/[^a-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 40);
  return `w-${safe || 'x'}-${crypto.createHash('sha256').update(p.toLowerCase()).digest('hex').slice(0, 6)}`;
}

/** What the chat showed, made safe to keep: no pictures, long texts cut, the newest items only. */
function cleanItems(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items.slice(-MAX_ITEMS) : []) {
    if (!it || typeof it !== 'object' || typeof it.kind !== 'string') continue;
    const x = { ...it };
    delete x.image;
    if (Array.isArray(x.files)) x.files = x.files.slice(0, 20).map((f) => ({ name: String((f && f.name) || '').slice(0, 200) }));
    for (const k of ['text', 'result', 'focus']) if (typeof x[k] === 'string' && x[k].length > MAX_TEXT) x[k] = `${x[k].slice(0, MAX_TEXT)}…`;
    out.push(x);
  }
  return out;
}

/**
 * The conversation the AI is sent (not on a program like Claude Code, which keeps its own), made safe to keep:
 * pictures become a line, long tool results are cut, and the oldest turns go until it fits.
 */
function cleanMessages(list) {
  if (!Array.isArray(list)) return undefined;
  const block = (b) => {
    if (!b || typeof b !== 'object' || typeof b.type !== 'string') return null;
    if (b.type === 'image') return { type: 'text', text: '(A picture was here.)' };
    if (b.type === 'tool_result') {
      const content = typeof b.content === 'string' ? b.content.slice(0, MAX_TEXT) : Array.isArray(b.content) ? b.content.map(block).filter(Boolean) : '';
      return { ...b, content };
    }
    if (b.type === 'text' && typeof b.text === 'string' && b.text.length > MAX_TEXT * 5) return { ...b, text: b.text.slice(0, MAX_TEXT * 5) };
    return b;
  };
  let out = list
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content.slice(0, MAX_TEXT * 5) : Array.isArray(m.content) ? m.content.map(block).filter(Boolean) : '' }));
  const personTurn = (m) => m.role === 'user' && (typeof m.content === 'string' || (m.content.some((b) => b.type === 'text') && !m.content.some((b) => b.type === 'tool_result')));
  while (out.length && JSON.stringify(out).length > MAX_MESSAGES) {
    const next = out.findIndex((m, i) => i > 0 && personTurn(m));
    out = next > 0 ? out.slice(next) : [];
  }
  while (out.length && !personTurn(out[0])) out = out.slice(1);
  return out.length ? out : undefined;
}

/** One conversation as kept. Unknown fields are dropped. */
function cleanRecord(r) {
  const s = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : undefined);
  const n = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined);
  const out = {
    items: cleanItems(r && r.items),
    planSession: UUID.test(String((r && r.planSession) || '')) || /^[\w.:-]{6,120}$/.test(String((r && r.planSession) || '')) ? String(r.planSession) : undefined,
    sessionEngine: s(r && r.sessionEngine, 40),
    planAt: n(r && r.planAt),
    planTokens: n(r && r.planTokens),
    forkNext: r && r.forkNext === true ? true : undefined,
    recap: s(r && r.recap, 12000),
    via: ['plan', 'api'].includes(r && r.via) ? r.via : undefined,
    messages: r && r.via !== 'plan' ? cleanMessages(r && r.messages) : undefined,
    assignmentSent: s(r && r.assignmentSent, 400),
    vaultSent: s(r && r.vaultSent, 200),
    lastModel: s(r && r.lastModel, 80),
    usage: r && r.usage && typeof r.usage === 'object' ? { input: n(r.usage.input) || 0, output: n(r.usage.output) || 0, cached: n(r.usage.cached) || 0 } : undefined
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** A chat's name when the person hasn't given one: the first thing they said, on one line. */
function titleFrom(items) {
  const first = (Array.isArray(items) ? items : []).find((i) => i && i.kind === 'user' && !i.hidden && String(i.text || '').trim());
  const t = String((first && first.text) || '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57).replace(/\s+\S*$/, '')}…` : t;
}

/** What a chat is about: one file (the conversation beside that document), or nothing. */
function cleanAbout(a) {
  if (!a || typeof a !== 'object') return undefined;
  if (a.kind === 'file' && a.key) return { kind: 'file', key: norm(a.key), path: String(a.path || a.key).slice(0, 1000), name: String(a.name || '').slice(0, 200) || path.basename(String(a.path || a.key)) };
  if (a.kind === 'page' && a.page) return { kind: 'page', page: String(a.page).slice(0, 80), ...(a.name ? { name: String(a.name).slice(0, 200) } : {}) };
  return undefined;
}

/**
 * The store over one folder.
 *   o.dir()             the folder (…/core/chats)
 *   o.now()             the time, for tests
 *   o.projectOfPath(p)  the project a file on this PC is in ('' Home), so a document's chat is listed with its project
 */
function createChats(o) {
  const dir = () => (typeof o.dir === 'function' ? o.dir() : o.dir);
  const now = () => (o.now ? o.now() : Date.now());
  const indexFile = () => path.join(dir(), 'index.json');
  const fileOf = (meta) => path.join(dir(), meta.folder || folderOf(meta.project), `${meta.id}.jsonl`);

  function atomic(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }
  let cache = null;
  let cacheAt = '';
  function readIndex() {
    // (Read again only when the file changed: the list on the left asks often.)
    let stamp = '';
    try {
      const st = fs.statSync(indexFile());
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {}
    if (cache && stamp === cacheAt) return cache;
    try {
      const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
      cache = j && j.chats && typeof j.chats === 'object' ? j : { v: 1, chats: {} };
    } catch {
      cache = { v: 1, chats: {} };
    }
    cacheAt = stamp;
    return cache;
  }
  function writeIndex(ix) {
    const ids = Object.keys(ix.chats);
    if (ids.length > MAX_CHATS) {
      // (The oldest go first when there are very many.)
      for (const id of ids.sort((a, b) => (ix.chats[a].updatedAt || 0) - (ix.chats[b].updatedAt || 0)).slice(0, ids.length - MAX_CHATS)) {
        try {
          fs.rmSync(fileOf(ix.chats[id]), { force: true });
        } catch {}
        delete ix.chats[id];
      }
    }
    atomic(indexFile(), JSON.stringify(ix));
    cache = ix;
    try {
      const st = fs.statSync(indexFile());
      cacheAt = `${st.mtimeMs}:${st.size}`;
    } catch {
      cacheAt = '';
    }
  }

  const fileId = (p) => {
    try {
      const st = fs.statSync(p, { bigint: true });
      return st.isFile() ? { ino: String(st.ino), dev: String(st.dev) } : null;
    } catch {
      return null;
    }
  };
  const hashFile = (p) => {
    try {
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > MAX_HASH) return '';
      return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    } catch {
      return '';
    }
  };

  function readRec(meta) {
    let text = '';
    try {
      text = fs.readFileSync(fileOf(meta), 'utf8');
    } catch {
      return null;
    }
    let head = {};
    const items = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue; // (a line cut short by a crash: the rest still reads)
      }
      if (j && j.t === 'head') head = j;
      else if (j && j.t === 'item' && j.item) items.push(j.item);
    }
    const { t: _t, ...rest } = head;
    return cleanRecord({ ...rest, items });
  }
  function writeRec(meta, rec) {
    const clean = cleanRecord(rec);
    while (clean.items.length > 10 && JSON.stringify(clean).length > MAX_RECORD) clean.items.splice(0, Math.ceil(clean.items.length / 4));
    const { items, ...head } = clean;
    atomic(fileOf(meta), [JSON.stringify({ t: 'head', ...head }), ...items.map((item) => JSON.stringify({ t: 'item', item }))].join('\n') + '\n');
    return clean;
  }

  /** What the list shows of a chat. */
  const shown = (m) => ({ id: m.id, project: m.project || '', title: m.title || '', named: !!m.named, createdAt: m.createdAt || 0, updatedAt: m.updatedAt || 0, turns: m.turns || 0, ...(m.about ? { about: { ...m.about } } : {}), ...(m.movedFrom ? { movedFrom: m.movedFrom } : {}) });

  /** The project a chat belongs to now: a document's chat goes where its document is. */
  function homeOf(m) {
    if (m.about && m.about.kind === 'file' && isPath(m.about.path) && o.projectOfPath) {
      try {
        return String(o.projectOfPath(m.about.path) || '');
      } catch {}
    }
    return m.project || '';
  }
  /** Put a chat's file where its project is (a workspace was renamed, a document moved into one). */
  function settle(ix, m) {
    const want = homeOf(m);
    const folder = folderOf(want);
    if ((m.project || '') === want && m.folder === folder) return false;
    const from = fileOf(m);
    const next = { ...m, project: want, folder };
    try {
      fs.mkdirSync(path.dirname(fileOf(next)), { recursive: true });
      if (fs.existsSync(from)) fs.renameSync(from, fileOf(next));
    } catch {
      return false;
    }
    ix.chats[m.id] = next;
    return true;
  }

  /**
   * The chats, newest first. `project`: only that project's ('' Home); left out, every project's. A document's chat is
   * listed under the project its document is in now.
   */
  function list({ project, limit } = {}) {
    const ix = readIndex();
    let moved = false;
    for (const m of Object.values(ix.chats)) if (settle(ix, m)) moved = true;
    if (moved) writeIndex(ix);
    let all = Object.values(ix.chats).map(shown);
    if (typeof project === 'string') {
      const want = isPath(project) ? norm(project) : project.toLowerCase();
      all = all.filter((c) => (isPath(c.project) ? norm(c.project) : c.project.toLowerCase()) === want);
    }
    all.sort((a, b) => b.updatedAt - a.updatedAt);
    return limit ? all.slice(0, limit) : all;
  }

  /** One chat whole: what the list shows of it, and its conversation. Null when there is none. */
  function get(id) {
    const ix = readIndex();
    const m = ix.chats[String(id || '')];
    if (!m) return null;
    const rec = readRec(m);
    if (!rec) return null;
    return { ...shown(m), ...rec };
  }

  /**
   * Keep a chat. `id` left out: a new one. `meta`: { project?, title?, about? } (a title given here is the person's
   * own name for it only with `named`). An empty conversation that was never kept is not kept; one that was kept and
   * is now empty is forgotten.
   */
  function put(id, rec, meta = {}) {
    const ix = readIndex();
    const have = id && ix.chats[String(id)];
    if (id && !ID.test(String(id))) throw new Error('That isn’t a chat’s id.');
    const clean = cleanRecord(rec);
    if (!clean.items.length && !clean.planSession) {
      if (have) remove(id);
      return null;
    }
    const cid = have ? have.id : id || newId();
    const about = meta.about !== undefined ? cleanAbout(meta.about) : have ? have.about : undefined;
    const base = have || { id: cid, createdAt: now() };
    const turns = clean.items.filter((i) => i.kind === 'user').length;
    const m = {
      ...base,
      project: typeof meta.project === 'string' ? meta.project : base.project || '',
      title: meta.title && (meta.named || !base.named) ? String(meta.title).slice(0, 120) : base.named ? base.title : titleFrom(clean.items) || base.title || (about && about.name) || 'New chat',
      named: meta.named ? true : !!base.named,
      // (Only a conversation that grew counts as used again: opening one doesn't move it up the list.)
      updatedAt: have && turns === (have.turns || 0) && JSON.stringify(about || null) === JSON.stringify(have.about || null) ? have.updatedAt || now() : now(),
      turns
    };
    if (about) m.about = about;
    else delete m.about;
    if (m.about && m.about.kind === 'file' && isPath(m.about.path)) {
      const fid = fileId(m.about.path);
      if (fid) Object.assign(m, fid);
      if (!m.hash) {
        const h = hashFile(m.about.path);
        if (h) m.hash = h;
      }
    }
    m.project = homeOf(m);
    const old = have ? fileOf(have) : '';
    m.folder = folderOf(m.project);
    writeRec(m, clean);
    if (old && old !== fileOf(m)) {
      try {
        fs.rmSync(old, { force: true });
      } catch {}
    }
    ix.chats[cid] = m;
    writeIndex(ix);
    return shown(m);
  }

  /** The person's own name for a chat ('' gives it back its automatic one). */
  function rename(id, title) {
    const ix = readIndex();
    const m = ix.chats[String(id || '')];
    if (!m) return null;
    const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    ix.chats[m.id] = t ? { ...m, title: t, named: true } : { ...m, named: false, title: titleFrom((readRec(m) || {}).items) || 'New chat' };
    writeIndex(ix);
    return shown(ix.chats[m.id]);
  }

  /** Move a chat to another project (not a document's chat: that one goes where its document is). */
  function move(id, project) {
    const ix = readIndex();
    const m = ix.chats[String(id || '')];
    if (!m) return null;
    if (m.about && m.about.kind === 'file' && isPath(m.about.path)) return shown(m);
    const next = { ...m, project: String(project || '') };
    const from = fileOf(m);
    next.folder = folderOf(next.project);
    try {
      fs.mkdirSync(path.dirname(fileOf(next)), { recursive: true });
      if (from !== fileOf(next) && fs.existsSync(from)) fs.renameSync(from, fileOf(next));
    } catch (e) {
      throw new Error(`That chat couldn’t be moved: ${e.message}`);
    }
    ix.chats[m.id] = next;
    writeIndex(ix);
    return shown(next);
  }

  function remove(id) {
    const ix = readIndex();
    const m = ix.chats[String(id || '')];
    if (!m) return false;
    try {
      fs.rmSync(fileOf(m), { force: true });
    } catch {}
    delete ix.chats[m.id];
    writeIndex(ix);
    return true;
  }

  /** Forget every chat (`about: 'file'`: only the ones kept with a document). */
  function removeAll({ about } = {}) {
    const ix = readIndex();
    let n = 0;
    for (const m of Object.values(ix.chats)) {
      if (about && (!m.about || m.about.kind !== about)) continue;
      try {
        fs.rmSync(fileOf(m), { force: true });
      } catch {}
      delete ix.chats[m.id];
      n++;
    }
    writeIndex(ix);
    return n;
  }

  // ----- A document's chat -----
  const idOfKey = (ix, key) => {
    const k = norm(key);
    // (The newest when a document somehow has two.)
    return Object.values(ix.chats).filter((m) => m.about && m.about.kind === 'file' && m.about.key === k).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]?.id || null;
  };
  /**
   * The chat kept with a document, or null. A path Kea hasn't seen may be a document moved outside Kea: it is matched
   * by what it held (or Windows' file id) to a chat whose document is no longer where it was.
   */
  function forFile(key) {
    const ix = readIndex();
    let id = idOfKey(ix, key);
    if (!id && isPath(key) && fs.existsSync(key)) {
      const gone = Object.values(ix.chats).filter((m) => m.about && m.about.kind === 'file' && isPath(m.about.path) && !fs.existsSync(m.about.path));
      if (gone.length) {
        const h = hashFile(key);
        const fid = fileId(key);
        const hit = (h && gone.find((m) => m.hash === h)) || (fid && gone.find((m) => m.ino && m.ino === fid.ino && m.dev === fid.dev)) || null;
        if (hit) {
          ix.chats[hit.id] = { ...hit, movedFrom: hit.about.path, about: { ...hit.about, key: norm(key), path: String(key), name: path.basename(String(key)) } };
          settle(ix, ix.chats[hit.id]);
          writeIndex(ix);
          id = hit.id;
        }
      }
    }
    return id ? get(id) : null;
  }
  /** A document was saved: note what it now holds, to find it again if it is moved outside Kea. */
  function saved(key, buf) {
    const ix = readIndex();
    const id = idOfKey(ix, key);
    if (!id) return false;
    const fid = fileId(key);
    ix.chats[id] = { ...ix.chats[id], hash: crypto.createHash('sha256').update(buf).digest('hex'), ...(fid || {}) };
    writeIndex(ix);
    return true;
  }
  /**
   * A document moved (Rename) or was copied (Save as: `copy`). A copy gets the conversation too, marked to branch off
   * into a session of its own. Nothing happens when the new place already has a chat.
   */
  function fileMoved(from, to, { copy = false } = {}) {
    const ix = readIndex();
    const id = idOfKey(ix, from);
    if (!id || idOfKey(ix, to)) return false;
    const m = ix.chats[id];
    const about = { ...m.about, key: norm(to), path: String(to), name: path.basename(String(to)) };
    if (!copy) {
      ix.chats[id] = { ...m, about };
      settle(ix, ix.chats[id]);
      writeIndex(ix);
      return true;
    }
    const rec = readRec(m);
    if (!rec) return false;
    const next = { ...m, id: newId(), about, createdAt: now(), updatedAt: now() };
    delete next.hash;
    delete next.ino;
    delete next.dev;
    next.project = homeOf(next);
    next.folder = folderOf(next.project);
    writeRec(next, { ...rec, ...(rec.planSession ? { forkNext: true } : {}) });
    ix.chats[next.id] = next;
    writeIndex(ix);
    return true;
  }

  return { list, get, put, rename, move, remove, removeAll, forFile, saved, fileMoved };
}

module.exports = { createChats, cleanItems, cleanRecord, cleanAbout, titleFrom, folderOf, newId, isPath, norm, HOME };
