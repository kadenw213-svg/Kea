// The run log: what every run did, what it changed and what it cost, with undo for a whole run or one step.
// (docs/contracts/stage10.md, section 4; Kea Suite plans/kea/rethink/build-plan.md 1.1 and Stage 10.)
//
// A run is one answer of a chat or one stretch of a background job (an adapter run). For each one the log keeps:
//   - its steps: every tool call that went through Kea's gate (Kea's own tools, and the engine's own shell, file and
//     connector tools where the engine asks Kea first), with its effect and how to take it back;
//   - the files it changed in its folder: a list of the folder is taken before the run (with a copy of each file small
//     enough to keep), and compared after it. That also catches what a program changed with its own tools or a
//     command, which never pass through Kea's tool server;
//   - what it used (tokens) and what that is worth at list prices.
// Undo puts files back exactly (a file changed again since the run is left alone and said so), and calls each tool's
// own undo where it has one. What can't be taken back (a sent email, a post, a payment) is labelled, never hidden.
//
// On disk, in the profile (this PC only):
//   core\runs\index.json          one line a run, newest last (the last 500)
//   core\runs\<run id>.json       the run with its steps and file changes
//   core\runs\snapshots\<ab>\<sha256>   the kept copies, each stored once whatever folder or run it came from
//   core\runs\seen.json           which file (path, size, time changed) is which copy, so a folder is read once
//
// No Electron in here: the folder, the clock and how a tool is called are handed in, so the tests run it as it is.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__', '.cache', '$RECYCLE.BIN', 'System Volume Information']);
const DEFAULTS = {
  maxFiles: 20000, // a folder with more is listed as far as this, and the run says its list is partial
  maxFileBytes: 2 * 1024 * 1024, // a bigger file is listed but no copy is kept: its change is shown, not undone
  maxCopyBytes: 100 * 1024 * 1024, // the most read into the store for one run's list
  keepRuns: 500,
  keepDays: 30
};

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const clip = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s ?? ''));
const rel = (folder, file) => path.relative(folder, file).replace(/\\/g, '/');
const yieldNow = () => new Promise((r) => setImmediate(r));

/** How a step can be taken back: 'files' (its files are restored), 'tool' (its own undo), 'editor' (Ctrl+Z in the open file), 'none'. */
function undoKind(step) {
  if (step.undo) return 'tool';
  if (step.files && step.files.length) return 'files';
  if (step.effect === 'read') return 'nothing';
  if (step.effect === 'write-local') return step.host === 'window' ? 'editor' : 'run';
  return 'none';
}
const WHY = {
  editor: 'Changed in the open file: undo it there (Ctrl+Z).',
  run: 'Its file changes are undone with the whole run.',
  none: 'Can’t be undone: it happened outside Kea.',
  nothing: ''
};

/**
 * o.dir       where the log is kept
 * o.now()     ms (tests)
 * o.call      async (name, input, { chat }) → { ok, text }: runs a tool's undo through the registry and the gate
 * o.price     (model, usage) → dollars at list prices (the Usage page's number)
 * o.onChange  (run header) → void: a run began, ended or was undone
 * o.caps      { maxFiles, maxFileBytes, maxCopyBytes, keepRuns, keepDays }
 */
function createRunLog(o) {
  const dir = o.dir;
  const now = o.now || (() => Date.now());
  const caps = { ...DEFAULTS, ...(o.caps || {}) };
  const blobs = path.join(dir, 'snapshots');
  const indexFile = path.join(dir, 'index.json');
  const seenFile = path.join(dir, 'seen.json');
  const open = new Map(); // run id -> run (in memory while it goes on)
  const byChat = new Map(); // chat -> run id (the run going on in that chat)
  let index = null;
  let seen = null;
  let seenDirty = false;

  const readJson = (f, d) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return d;
    }
  };
  const writeJson = (f, v) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(v));
    fs.renameSync(tmp, f);
  };
  const loadIndex = () => (index ||= (() => {
    const v = readJson(indexFile, []);
    return Array.isArray(v) ? v : [];
  })());
  const loadSeen = () => (seen ||= readJson(seenFile, {}) || {});
  const saveSeen = () => {
    if (!seenDirty) return;
    seenDirty = false;
    const keys = Object.keys(seen);
    // (The newest 60,000 files: an older one is simply read again.)
    if (keys.length > 60000) for (const k of keys.slice(0, keys.length - 60000)) delete seen[k];
    try {
      writeJson(seenFile, seen);
    } catch {}
  };
  const runFile = (id) => path.join(dir, `${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
  const blobFile = (hash) => path.join(blobs, hash.slice(0, 2), hash);
  const hasBlob = (hash) => !!hash && fs.existsSync(blobFile(hash));
  function keep(buf) {
    const hash = sha(buf);
    const f = blobFile(hash);
    if (!fs.existsSync(f)) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(`${f}.tmp`, buf);
      fs.renameSync(`${f}.tmp`, f);
    }
    return hash;
  }
  const hashNow = (file) => {
    try {
      return sha(fs.readFileSync(file));
    } catch {
      return null; // (not there)
    }
  };

  // ---------- A folder's list ----------
  /**
   * Every file in a folder: Map<relative path, { size, mtime, hash? }>. `copies`: keep a copy of each file small
   * enough (the "before" list); without it only sizes and times are read (the "after" list).
   */
  async function listFolder(folder, { copies = false } = {}) {
    const files = new Map();
    let partial = false;
    let n = 0;
    const cache = loadSeen();
    // First every file's size and time (quick), then the copies: so the list says what the folder was at one moment.
    const walk = async (d) => {
      let entries;
      try {
        entries = await fsp.readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (files.size >= caps.maxFiles) return void (partial = true);
        const full = path.join(d, e.name);
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) await walk(full);
          continue;
        }
        if (!e.isFile() || e.name.endsWith('.kea-tmp')) continue;
        try {
          const st = await fsp.stat(full);
          files.set(rel(folder, full), { size: st.size, mtime: Math.round(st.mtimeMs) });
        } catch {}
        if (++n % 200 === 0) await yieldNow();
      }
    };
    await walk(folder);
    if (copies) {
      let copied = 0;
      for (const [p, rec] of files) {
        if (rec.size > caps.maxFileBytes) continue;
        const full = path.join(folder, p);
        const key = `${full}|${rec.size}|${rec.mtime}`;
        const known = cache[key];
        if (known && hasBlob(known)) {
          rec.hash = known;
          continue;
        }
        if (copied + rec.size > caps.maxCopyBytes) continue;
        try {
          const buf = await fsp.readFile(full);
          const st = await fsp.stat(full);
          // (Changed while the list was being made: no copy is better than a copy of the wrong moment.)
          if (st.size !== rec.size || Math.round(st.mtimeMs) !== rec.mtime || buf.length !== rec.size) continue;
          rec.hash = keep(buf);
          copied += rec.size;
          cache[key] = rec.hash;
          seenDirty = true;
        } catch {}
        if (++n % 50 === 0) await yieldNow();
      }
    }
    saveSeen();
    return { files, partial };
  }

  // ---------- A run ----------
  const header = (r) => ({
    id: r.id,
    chat: r.chat,
    kind: r.kind,
    job: r.job || undefined,
    title: r.title,
    engine: r.engine,
    model: r.model || undefined,
    feature: r.feature || undefined,
    folder: r.folder || undefined,
    startedAt: r.startedAt,
    endedAt: r.endedAt || undefined,
    state: r.state,
    steps: r.steps.length,
    changed: r.changes.length,
    usage: r.usage || undefined,
    cost: r.cost ?? undefined,
    error: r.error || undefined,
    undone: r.undone ? r.undone.at : undefined
  });
  function saveRun(r, final = false) {
    try {
      const { before, ...rest } = r;
      writeJson(runFile(r.id), rest);
    } catch (e) {
      o.log?.('runlog', 'a run couldn’t be saved:', String(e?.message || e));
    }
    const list = loadIndex();
    const i = list.findIndex((h) => h.id === r.id);
    if (i >= 0) list[i] = header(r);
    else list.push(header(r));
    if (final && list.length > caps.keepRuns) {
      for (const old of list.splice(0, list.length - caps.keepRuns)) {
        try {
          fs.rmSync(runFile(old.id), { force: true });
        } catch {}
      }
    }
    try {
      writeJson(indexFile, list);
    } catch {}
    try {
      o.onChange?.(header(r));
    } catch {}
  }

  /**
   * A run begins. `folder`: where it works (its files are listed now, in the background; nothing waits for it).
   * → the run's id.
   */
  function begin(a) {
    const id = String(a.id || crypto.randomUUID());
    const r = {
      v: 1,
      id,
      chat: String(a.chat || ''),
      kind: a.kind || 'chat',
      job: a.job || '',
      title: clip(a.title || '', 200),
      engine: String(a.engine || ''),
      model: String(a.model || ''),
      feature: String(a.feature || ''),
      folder: a.folder ? path.resolve(a.folder) : '',
      startedAt: now(),
      state: 'running',
      steps: [],
      changes: [],
      touched: {}
    };
    if (r.folder) r.before = listFolder(r.folder, { copies: true }).catch(() => ({ files: new Map(), partial: true }));
    open.set(id, r);
    if (r.chat) byChat.set(r.chat, id);
    saveRun(r);
    return id;
  }
  const runOf = (key) => open.get(String(key || '')) || open.get(byChat.get(String(key || '')) || '') || null;
  /** The list of a run's folder from before it is made (at once for a run with no folder). */
  const ready = async (key) => void (await runOf(key)?.before);

  /**
   * Before a file is changed by a tool that says which file (the gate knows for an engine's own Edit and Write): its
   * copy is kept now, so the step can be undone by itself, also outside the run's folder. → [{ path, before }].
   */
  function touch(key, files) {
    const r = runOf(key);
    const out = [];
    if (!r) return out;
    for (const f of Array.isArray(files) ? files : []) {
      if (!f) continue;
      const full = path.resolve(r.folder || '.', String(f));
      let before = null;
      let kept = true;
      try {
        const st = fs.statSync(full);
        if (st.isFile()) {
          if (st.size <= caps.maxFileBytes) before = keep(fs.readFileSync(full));
          else kept = false;
        }
      } catch {}
      // (The first time the run touches it is what it was before the run.)
      if (!(full in r.touched)) r.touched[full] = { before, kept };
      out.push({ path: full, before, kept });
    }
    return out;
  }

  /** One step of a run. `s.files`: from touch(). → the step, or null when no run is going on for that chat. */
  function step(key, s) {
    const r = runOf(key);
    if (!r) return null;
    const st = {
      id: `s${r.steps.length + 1}`,
      at: now(),
      tool: clip(s.tool, 120),
      title: clip(s.title || String(s.tool || '').replace(/[_-]+/g, ' '), 120),
      source: s.source || 'core',
      host: s.host || 'main',
      effect: s.effect || 'read',
      ok: s.ok !== false,
      ms: Math.max(0, Number(s.ms) || 0),
      ...(s.summary ? { summary: clip(s.summary, 400) } : {}),
      ...(s.result ? { result: clip(s.result, 300) } : {}),
      ...(s.asked ? { asked: true } : {}),
      ...(s.undo && s.undo.tool ? { undo: { tool: String(s.undo.tool), input: s.undo.input && typeof s.undo.input === 'object' ? s.undo.input : {} } } : {}),
      ...(s.files && s.files.length ? { files: s.files.map((f) => ({ path: f.path, before: f.before || null, kept: f.kept !== false })) } : {})
    };
    r.steps.push(st);
    // (Kept as it goes, at most every two seconds: a Kea that is killed mid-run still has the run's steps.)
    if (!r.saveAt || now() - r.saveAt > 2000) {
      r.saveAt = now();
      saveRun(r);
    }
    return st;
  }

  /** A run ends: its folder is compared with the list from before, and what it used is kept. → the run's header. */
  async function end(key, a = {}) {
    const r = runOf(key);
    if (!r) return null;
    open.delete(r.id);
    if (byChat.get(r.chat) === r.id) byChat.delete(r.chat);
    r.endedAt = now();
    r.state = a.stopped ? 'stopped' : a.error ? 'failed' : 'done';
    if (a.error) r.error = clip(a.error, 400);
    if (a.usage) r.usage = { input: Number(a.usage.input) || 0, output: Number(a.usage.output) || 0, cached: Number(a.usage.cached) || 0, cacheWrite: Number(a.usage.cacheWrite) || 0 };
    if (a.model) r.model = String(a.model);
    if (r.usage) {
      try {
        r.cost = Math.round((o.price ? o.price(r.model, r.usage) : 0) * 1e6) / 1e6;
      } catch {}
    }
    if (a.turns) r.turns = a.turns;
    const changes = new Map(); // full path -> change
    if (r.folder && r.before) {
      const before = await r.before;
      const after = await listFolder(r.folder);
      if (before.partial || after.partial) r.partial = true;
      for (const [p, b] of before.files) {
        const full = path.join(r.folder, p);
        const a2 = after.files.get(p);
        if (!a2) changes.set(full, { path: full, change: 'deleted', before: b.hash || null, after: null, kept: !!b.hash });
        else if (a2.size !== b.size || a2.mtime !== b.mtime) {
          const h = hashNow(full);
          if (h !== null && h === b.hash) continue; // (saved again with the same content)
          changes.set(full, { path: full, change: 'changed', before: b.hash || null, after: h, kept: !!b.hash });
        }
      }
      for (const [p] of after.files) {
        if (before.files.has(p)) continue;
        const full = path.join(r.folder, p);
        changes.set(full, { path: full, change: 'created', before: null, after: hashNow(full), kept: true });
      }
    }
    // Files a step named (also outside the folder): what they were before the run's first touch.
    for (const [full, t] of Object.entries(r.touched)) {
      if (changes.has(full)) {
        // (The copy taken just before the run's first change to it is the surest "before".)
        const c = changes.get(full);
        if (t.kept) Object.assign(c, { before: t.before, kept: true, ...(t.before === null && c.change === 'changed' ? { change: 'created' } : {}) });
        continue;
      }
      const h = hashNow(full);
      if (h === t.before) continue;
      changes.set(full, { path: full, change: t.before === null && t.kept ? 'created' : h === null ? 'deleted' : 'changed', before: t.before, after: h, kept: t.kept });
    }
    r.changes = [...changes.values()].sort((x, y) => x.path.localeCompare(y.path));
    delete r.touched;
    saveRun(r, true);
    return header(r);
  }

  // ---------- Reading ----------
  function get(id) {
    const live = open.get(String(id || ''));
    const r = live ? (({ before, ...rest }) => rest)(live) : readJson(runFile(id), null);
    if (!r) return null;
    return {
      ...r,
      steps: (r.steps || []).map((s) => {
        const how = s.undone ? 'undone' : undoKind(s);
        return { ...s, undoable: how === 'tool' || how === 'files', how, ...(WHY[how] ? { why: WHY[how] } : {}) };
      }),
      changes: (r.changes || []).map((c) => ({ ...c, undoable: c.kept !== false, ...(c.kept === false ? { why: 'Too large to keep a copy of: it can’t be put back.' } : {}) }))
    };
  }
  /** Run headers, newest first. `chat`, `job`: only theirs. `since`: ms. */
  function list({ chat, job, since = 0, limit = 100 } = {}) {
    return loadIndex()
      .filter((h) => (!chat || h.chat === chat) && (!job || h.job === job) && h.startedAt >= since)
      .slice(-Math.max(1, Math.min(500, limit)))
      .reverse();
  }

  // ---------- Undo ----------
  /** Put one file back to a kept copy (null: it wasn't there, so it is removed). `expect`: what it should hold now. */
  function restore(file, beforeHash, expect, force, out) {
    const cur = hashNow(file);
    if (cur === beforeHash) return void out.same.push(file);
    if (!force && expect !== undefined && cur !== expect) return void out.skipped.push({ path: file, why: cur === null ? 'It was deleted since.' : 'It was changed again since; left as it is.' });
    try {
      if (beforeHash === null) {
        fs.rmSync(file, { force: true });
        out.removed.push(file);
      } else {
        if (!hasBlob(beforeHash)) return void out.skipped.push({ path: file, why: 'Its kept copy is gone.' });
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.copyFileSync(blobFile(beforeHash), file);
        out.restored.push(file);
      }
    } catch (e) {
      out.skipped.push({ path: file, why: String(e?.message || e) });
    }
  }

  /**
   * Undo a whole run, or one of its steps.
   * → { ok, restored: [path], removed: [path], same: [path], skipped: [{ path, why }], tools: [{ step, tool, ok, text }],
   *     notUndone: [{ step, title, why }], text }
   */
  async function undo(id, { step: stepId, force = false } = {}) {
    if (open.has(String(id || ''))) throw new Error('That run is still going. Stop it first.');
    const r = readJson(runFile(id), null);
    if (!r) throw new Error('That run isn’t in the log any more.');
    const out = { ok: true, restored: [], removed: [], same: [], skipped: [], tools: [], notUndone: [] };
    const after = new Map((r.changes || []).map((c) => [c.path, c]));
    const steps = stepId ? (r.steps || []).filter((s) => s.id === stepId) : [...(r.steps || [])].reverse();
    if (stepId && !steps.length) throw new Error('That step isn’t in the run.');
    if (!stepId && r.undone) throw new Error('That run was already undone.');
    for (const s of steps) {
      if (s.undone) continue;
      const how = undoKind(s);
      if (how === 'tool') {
        let res;
        try {
          res = o.call ? await o.call(s.undo.tool, s.undo.input, { chat: r.chat }) : { ok: false, text: 'No way to run it.' };
        } catch (e) {
          res = { ok: false, text: String(e?.message || e) };
        }
        out.tools.push({ step: s.id, tool: s.undo.tool, ok: !!res.ok, text: clip(res.text, 300) });
        if (res.ok) s.undone = now();
      } else if (how === 'files' && stepId) {
        // (One step: each file back to what it was before that step. Later steps' changes to the same file go too.)
        for (const f of s.files) {
          if (!f.kept) out.skipped.push({ path: f.path, why: 'Too large to keep a copy of.' });
          else restore(f.path, f.before, after.get(f.path)?.after, force, out);
        }
        s.undone = now();
      } else if (how === 'editor' || how === 'none') {
        if (s.ok) out.notUndone.push({ step: s.id, title: s.title, why: WHY[how] });
      }
    }
    if (!stepId) {
      for (const c of r.changes || []) {
        if (c.kept === false) out.skipped.push({ path: c.path, why: 'Too large to keep a copy of.' });
        else restore(c.path, c.before, c.after, force, out);
      }
      r.undone = { at: now(), restored: out.restored.length + out.removed.length, skipped: out.skipped.length };
    }
    out.ok = !out.skipped.length && out.tools.every((t) => t.ok);
    const n = out.restored.length + out.removed.length;
    const parts = [];
    if (n) parts.push(`${n} file${n === 1 ? '' : 's'} put back`);
    const undoneTools = out.tools.filter((t) => t.ok).length;
    if (undoneTools) parts.push(`${undoneTools} action${undoneTools === 1 ? '' : 's'} taken back`);
    if (out.skipped.length) parts.push(`${out.skipped.length} left as ${out.skipped.length === 1 ? 'it is' : 'they are'}`);
    if (out.notUndone.length) parts.push(`${out.notUndone.length} can’t be undone`);
    out.text = parts.length ? `${parts.join(', ')}.` : 'Nothing to undo.';
    try {
      writeJson(runFile(r.id), r);
    } catch {}
    const list = loadIndex();
    const i = list.findIndex((h) => h.id === r.id);
    if (i >= 0) {
      list[i] = header(r);
      try {
        writeJson(indexFile, list);
      } catch {}
    }
    try {
      o.onChange?.(header(r));
    } catch {}
    return out;
  }

  /** At start: runs left "running" by a Kea that was closed are marked so; runs past the keep time and copies no run names go. */
  function sweep() {
    const list = loadIndex();
    const cutoff = now() - caps.keepDays * 86400000;
    const keepList = [];
    for (const h of list) {
      if (h.startedAt < cutoff) {
        try {
          fs.rmSync(runFile(h.id), { force: true });
        } catch {}
        continue;
      }
      if (h.state === 'running' && !open.has(h.id)) {
        const r = readJson(runFile(h.id), null);
        if (r) {
          r.state = 'interrupted';
          r.endedAt = r.endedAt || now();
          delete r.touched;
          try {
            writeJson(runFile(h.id), r);
          } catch {}
          keepList.push(header({ ...r, steps: r.steps || [], changes: r.changes || [] }));
          continue;
        }
        h.state = 'interrupted';
      }
      keepList.push(h);
    }
    index = keepList;
    try {
      writeJson(indexFile, index);
    } catch {}
    // Copies: one a kept run names stays; the rest go once they are older than the keep time.
    const used = new Set();
    for (const h of index) {
      const r = readJson(runFile(h.id), null);
      if (!r) continue;
      for (const c of r.changes || []) c.before && used.add(c.before);
      for (const s of r.steps || []) for (const f of s.files || []) f.before && used.add(f.before);
    }
    let removed = 0;
    try {
      for (const d of fs.readdirSync(blobs)) {
        for (const f of fs.readdirSync(path.join(blobs, d))) {
          if (used.has(f)) continue;
          const full = path.join(blobs, d, f);
          try {
            if (fs.statSync(full).mtimeMs < cutoff) {
              fs.rmSync(full, { force: true });
              removed++;
            }
          } catch {}
        }
      }
    } catch {}
    return { runs: index.length, removed };
  }

  return { begin, ready, step, touch, end, get, list, undo, sweep, runOf: (k) => runOf(k)?.id || '', _test: { listFolder, hasBlob, caps } };
}

module.exports = { createRunLog, undoKind, DEFAULTS };
