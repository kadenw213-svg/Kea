// Each document's sidebar conversation, kept on this PC (Kea 0.152): what the sidebar shows, the plan session it
// continues and a short recap, so reopening the document (after closing it, or Kea restarting) brings the chat back
// and the next message carries on. Kept in the profile (doc-chats\), never in the document's folder, so it never syncs
// anywhere. Policy on how a message continues: src/lib/docChatCore.ts.
//
// Which document a conversation belongs to: its path, plus a stable id that follows the document when it moves:
//   - Kea's own Rename and Save as move or copy it (editors/openSave.cjs file:rename, the window's file key change);
//   - a document moved or renamed outside Kea (File Explorer) is found again by its content: each save notes a
//     fingerprint of what was written, and a path Kea hasn't seen is matched to a conversation whose document is gone
//     from its old place and had exactly that content (or, failing that, the same file on disk: Windows' file id).
// A copy (Save as) gets the conversation too, marked to branch off into a session of its own at its next message, so
// two documents never continue one session.
// Pure Node apart from register(), so tests use a scratch folder.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ITEMS = 300;
const MAX_TEXT = 20000;
const MAX_RECORD = 6 * 1024 * 1024;
// (Kea 0.188: the conversation itself on routes other than the plan, so it goes on whole after a restart.)
const MAX_MESSAGES = 3 * 1024 * 1024;
const MAX_HASH = 200 * 1024 * 1024;
const MAX_DOCS = 2000;
// Keys that aren't a path on this PC (a Google file: "google:<id>") are kept as they are.
const isPath = (k) => /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(String(k || ''));
const norm = (k) => (isPath(k) ? path.resolve(String(k)).replace(/[\\/]+$/, '').toLowerCase() : String(k || ''));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the sidebar showed, made safe to keep: no pictures, long texts cut, the newest items only. */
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
 * The conversation the AI is sent (not on the plan: Claude Code keeps that), made safe to keep: pictures become a line,
 * long tool results are cut, and the oldest turns go (from a turn the person typed) until it fits.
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
    planSession: UUID.test(String((r && r.planSession) || '')) ? String(r.planSession) : undefined,
    planAt: n(r && r.planAt),
    planTokens: n(r && r.planTokens),
    forkNext: r && r.forkNext === true ? true : undefined,
    recap: s(r && r.recap, 12000),
    via: ['plan', 'api'].includes(r && r.via) ? r.via : undefined,
    messages: r && r.via !== 'plan' ? cleanMessages(r && r.messages) : undefined,
    assignmentSent: s(r && r.assignmentSent, 400),
    memorySent: s(r && r.memorySent, 200),
    notesSent: s(r && r.notesSent, 200),
    cardsSent: s(r && r.cardsSent, 200),
    lastModel: s(r && r.lastModel, 80),
    usage: r && r.usage && typeof r.usage === 'object' ? { input: n(r.usage.input) || 0, output: n(r.usage.output) || 0, cached: n(r.usage.cached) || 0 } : undefined
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

function makeDocChats({ dir }) {
  const indexFile = () => path.join(dir(), 'index.json');
  const recFile = (id) => path.join(dir(), `${id}.json`);
  function readIndex() {
    try {
      const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
      return j && j.docs && typeof j.docs === 'object' ? j : { v: 1, docs: {} };
    } catch {
      return { v: 1, docs: {} };
    }
  }
  function atomic(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }
  function writeIndex(ix) {
    // (The oldest go first when there are very many.)
    const ids = Object.keys(ix.docs);
    if (ids.length > MAX_DOCS) {
      for (const id of ids.sort((a, b) => (ix.docs[a].at || 0) - (ix.docs[b].at || 0)).slice(0, ids.length - MAX_DOCS)) {
        delete ix.docs[id];
        try {
          fs.rmSync(recFile(id), { force: true });
        } catch {}
      }
    }
    atomic(indexFile(), JSON.stringify(ix));
  }
  const idOfKey = (ix, key) => {
    const k = norm(key);
    return Object.keys(ix.docs).find((id) => ix.docs[id].key === k) || null;
  };
  const fileId = (p) => {
    try {
      const st = fs.statSync(p, { bigint: true });
      return st.isFile() ? { ino: String(st.ino), dev: String(st.dev), size: Number(st.size) } : null;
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
  function readRec(id) {
    try {
      return JSON.parse(fs.readFileSync(recFile(id), 'utf8'));
    } catch {
      return null;
    }
  }

  /**
   * The conversation kept for a document, or null. A path Kea hasn't seen may be a document moved outside Kea: it's
   * matched by content (or Windows' file id) to a conversation whose document is no longer where it was.
   */
  function get(key) {
    const ix = readIndex();
    let id = idOfKey(ix, key);
    if (!id && isPath(key) && fs.existsSync(key)) {
      const gone = Object.keys(ix.docs).filter((x) => isPath(ix.docs[x].path) && !fs.existsSync(ix.docs[x].path));
      if (gone.length) {
        const h = hashFile(key);
        const fid = fileId(key);
        id = (h && gone.find((x) => ix.docs[x].hash === h)) || (fid && gone.find((x) => ix.docs[x].ino && ix.docs[x].ino === fid.ino && ix.docs[x].dev === fid.dev)) || null;
        if (id) {
          ix.docs[id] = { ...ix.docs[id], key: norm(key), path: String(key), movedFrom: ix.docs[id].path, at: Date.now() };
          writeIndex(ix);
        }
      }
    }
    if (!id) return null;
    const rec = readRec(id);
    if (!rec) return null;
    return { id, path: ix.docs[id].path, ...cleanRecord(rec), ...(ix.docs[id].movedFrom ? { movedFrom: ix.docs[id].movedFrom } : {}) };
  }

  /** Keep a document's conversation (replacing what was kept). An empty one is forgotten. */
  function put(key, rec) {
    if (!key) throw new Error('Kea needs the document’s path to keep its conversation.');
    const clean = cleanRecord(rec);
    if (!clean.items.length && !clean.planSession) return forget(key), null;
    const text = JSON.stringify(clean);
    if (text.length > MAX_RECORD) {
      // (Too big: the oldest items go until it fits.)
      while (clean.items.length > 10 && JSON.stringify(clean).length > MAX_RECORD) clean.items.splice(0, Math.ceil(clean.items.length / 4));
    }
    const ix = readIndex();
    let id = idOfKey(ix, key);
    if (!id) id = crypto.randomUUID();
    const prev = ix.docs[id] || {};
    const fid = isPath(key) ? fileId(key) : null;
    ix.docs[id] = { ...prev, key: norm(key), path: String(key), at: Date.now(), ...(fid ? { ino: fid.ino, dev: fid.dev } : {}) };
    if (isPath(key) && !prev.hash) {
      const h = hashFile(key);
      if (h) ix.docs[id].hash = h;
    }
    atomic(recFile(id), JSON.stringify(clean));
    writeIndex(ix);
    return id;
  }

  /** A document was saved (editors/openSave.cjs file:write): note what it now holds, to find it again if it's moved outside Kea. */
  function saved(key, buf) {
    const ix = readIndex();
    const id = idOfKey(ix, key);
    if (!id) return false;
    const fid = fileId(key);
    ix.docs[id] = { ...ix.docs[id], hash: crypto.createHash('sha256').update(buf).digest('hex'), ...(fid ? { ino: fid.ino, dev: fid.dev } : {}) };
    writeIndex(ix);
    return true;
  }

  /**
   * A document moved (Rename) or was copied (Save as: `copy`). A copy gets the conversation too, marked to branch off
   * into a session of its own. Nothing happens when the new place already has a conversation.
   */
  function move(from, to, { copy = false } = {}) {
    const ix = readIndex();
    const id = idOfKey(ix, from);
    if (!id || idOfKey(ix, to)) return false;
    if (!copy) {
      ix.docs[id] = { ...ix.docs[id], key: norm(to), path: String(to), at: Date.now() };
      writeIndex(ix);
      return true;
    }
    const rec = readRec(id);
    if (!rec) return false;
    const nid = crypto.randomUUID();
    atomic(recFile(nid), JSON.stringify({ ...cleanRecord(rec), ...(rec.planSession ? { forkNext: true } : {}) }));
    ix.docs[nid] = { key: norm(to), path: String(to), at: Date.now() };
    writeIndex(ix);
    return true;
  }

  function forget(key) {
    const ix = readIndex();
    const id = idOfKey(ix, key);
    if (!id) return false;
    delete ix.docs[id];
    writeIndex(ix);
    try {
      fs.rmSync(recFile(id), { force: true });
    } catch {}
    return true;
  }

  /** Every kept conversation's document (for Settings: how many, and forgetting them all). */
  function list() {
    const ix = readIndex();
    return Object.entries(ix.docs).map(([id, d]) => ({ id, path: d.path, at: d.at }));
  }
  function forgetAll() {
    const ix = readIndex();
    for (const id of Object.keys(ix.docs))
      try {
        fs.rmSync(recFile(id), { force: true });
      } catch {}
    writeIndex({ v: 1, docs: {} });
    return true;
  }

  return { get, put, saved, move, forget, list, forgetAll };
}

let store = null;
function main() {
  if (!store) {
    const { app } = require('electron');
    store = makeDocChats({ dir: () => path.join(app.getPath('userData'), 'doc-chats') });
  }
  return store;
}

function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  handleApp(ipcMain, 'docchats', (_e, op, a = {}) => {
    const s = main();
    if (op === 'get') return s.get(String(a.key || ''));
    if (op === 'put') return s.put(String(a.key || ''), a.rec || {});
    if (op === 'move') return s.move(String(a.from || ''), String(a.to || ''), { copy: !!a.copy });
    if (op === 'forget') return s.forget(String(a.key || ''));
    if (op === 'list') return s.list();
    if (op === 'forgetAll') return s.forgetAll();
    throw new Error(`Unknown request: ${op}`);
  });
}

/** For editors/openSave.cjs: a save or a rename (never fails the save itself). */
function saved(p, buf) {
  try {
    return main().saved(p, buf);
  } catch {
    return false;
  }
}
function renamed(from, to) {
  try {
    return main().move(from, to);
  } catch {
    return false;
  }
}

module.exports = { register, makeDocChats, cleanItems, cleanRecord, saved, renamed, isPath, norm };
