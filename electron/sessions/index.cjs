// Claude Code and Codex sessions in Kea (Settings → AI & tools → Advanced → "Claude Code and Codex sessions", off by
// default; the owner's decision 2026-12-10). One IPC channel, 'sessions' (op, args), for Kea's own page only, and
// every op refuses while the feature is off. Events to the window: 'sessions:run' (a running session changed),
// 'sessions:removed', 'sessions:prompt' (a permission prompt, also a Windows notification when Kea isn't in front).
// Transcripts are read here, on this PC, and never sent anywhere; Kea's notes on them stay in the profile
// (sessions\meta.json). Kea never reads or keeps the tools' keys or tokens and never signs in for the person.
const { app, ipcMain, Notification, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { handleApp } = require('../core/ipc/ipcGuard.cjs');
const T = require('./transcripts.cjs');
const meta = require('./meta.cjs');
const cli = require('../core/engine/cli.cjs');
const { Sessions } = require('./live.cjs');
const P = require('./projects.cjs');

const settings = () => require('../core/settings.cjs');
const enabled = () => settings().get('sessions.enabled', false) === true;
const dir = () => path.join(app.getPath('userData'), 'sessions');
const OFF = 'Claude Code and Codex sessions are off. Turn them on in Settings → AI & tools → Advanced.';

let live = null;
const cache = new Map(); // transcript file -> its summary (read again only from where it grew)
let index = { at: 0, list: [] };
let indexing = null;
let statusCache = { at: 0, value: null };

/** The session list, refreshed (only what changed is read again); one refresh at a time. */
function refresh(force = false) {
  if (indexing) return indexing;
  if (!force && Date.now() - index.at < 4000) return Promise.resolve(index.list);
  indexing = T.refreshIndex(cache)
    .then((list) => {
      index = { at: Date.now(), list };
      return list;
    })
    .finally(() => (indexing = null));
  return indexing;
}
const byKey = (key) => index.list.find((s) => s.key === key) || null;

/** Whether a folder is one that syncs somewhere (Kea cloud, OneDrive, Google Drive, Dropbox, iCloud, Box). */
function syncedFolder(folder) {
  const f = path.resolve(String(folder || ''));
  try {
    const kc = require('../core/account/keaCloud.cjs');
    const root = kc.root();
    if (root && kc.isInside(root, f)) return 'Kea cloud';
  } catch {}
  for (const v of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const r = process.env[v];
    if (r && (f.toLowerCase() + '\\').startsWith(path.resolve(r).toLowerCase() + '\\')) return 'OneDrive';
  }
  const m = /[\\/](OneDrive[^\\/]*|Google Drive|My Drive|Dropbox|iCloudDrive|iCloud Drive|Box)([\\/]|$)/i.exec(f);
  return m ? m[1].replace(/ - .*/, '') : '';
}

/** A Markdown copy of a conversation (only when the person asks to save one into a folder). */
function markdownOf(s, m, read) {
  const lines = [`# ${m.name || s.title || s.firstPrompt || 'Session'}`, ''];
  if (m.description) lines.push(m.description, '');
  lines.push(`- ${s.cli === 'codex' ? 'Codex' : 'Claude Code'} session ${s.id}`, `- Folder: ${s.folder}`, `- ${new Date(s.start).toLocaleString()} to ${new Date(s.last).toLocaleString()}`, '');
  for (const x of read.messages) {
    lines.push(`## ${x.role === 'user' ? 'You' : s.cli === 'codex' ? 'Codex' : 'Claude'}`, '');
    if (x.text) lines.push(x.text, '');
    for (const t of x.tools || []) lines.push(`- ${t.name}${t.summary ? `: ${t.summary}` : ''}`);
    if ((x.tools || []).length) lines.push('');
  }
  if (read.files.length) lines.push('## Files changed', '', ...read.files.map((f) => `- ${f.path}`), '');
  return lines.join('\n');
}

// ---------- Projects (projects.cjs) ----------
/** A project as the window shows it: its sessions, where you left off, whether its folder syncs. */
function projectView(p, list, items) {
  const own = P.sessionsOf(p, list, items);
  const last = own[0] || null;
  let exists = false;
  try {
    exists = fs.statSync(p.folder).isDirectory();
  } catch {}
  const strip = (s) => (s ? (({ file, ...x }) => x)(s) : null);
  // (git: the folder is in a git work tree, said in the dialog before its sessions travel. fromPc: the last session came
  // from the folder and this PC hasn't opened it yet.)
  const copies = exists ? P.copiesIn(p.folder) : [];
  return { ...p, lastSession: strip(last), count: own.length, synced: exists ? syncedFolder(p.folder) : '', copies: copies.length, exists, git: exists && P.inGitRepo(p.folder), fromPc: last ? P.openCheck(p, last, '', copies).fromPc : '' };
}
const projectOf = (id) => {
  const p = P.load(dir()).find((x) => x.id === id);
  if (!p) throw new Error('That project isn’t in Kea any more.');
  return p;
};
/** This PC's transcript file for a Claude Code session, or null. */
const localTranscript = (id) => (T.claudeFiles(T.claudeRoot()).find((f) => f.id === id) || {}).file || null;
/**
 * Bring the folder's session copies in, then copy this PC's sessions out (a project whose sessions travel with its
 * folder). A session running in Kea is left until it stops.
 */
async function syncProject(p) {
  const out = { restored: [], updated: [], same: [], kept: [], conflicts: [], copied: [], skipped: [] };
  if (!p.portable || !fs.existsSync(p.folder)) return out;
  const busyIds = new Set((live ? live.list() : []).filter((r) => r.busy && r.sessionId).map((r) => r.sessionId));
  Object.assign(out, P.importSessions(p, { claudeRoot: T.claudeRoot(), findLocal: localTranscript, busy: (id) => busyIds.has(id) }));
  // (What came in from the folder waits for the person: Open never continues it by itself. Audit 2026-12-11 H3.)
  P.markForeign(dir(), p.id, out.foreign);
  // (A session continued on two PCs: this PC's own continuation is linked to the project, so it travels too.)
  if (out.conflicts.length) P.upsert(dir(), { id: p.id, sessions: [...(p.sessions || []), ...out.conflicts.map((c) => `claude:${c.newId}`)] });
  const list = await refresh(true);
  const items = meta.load(dir());
  const fresh = P.load(dir()).find((x) => x.id === p.id) || p;
  const mine = P.sessionsOf(fresh, list, items).filter((s) => s.cli === 'claude' && !busyIds.has(s.id));
  const e = P.exportSessions(fresh, mine.map((s) => ({ id: s.id, file: s.file, folder: s.folder, name: (items[s.key] || {}).name || s.title || '', description: (items[s.key] || {}).description || '' })));
  out.copied = e.copied;
  // (What this PC copied out is its own: never held back when the project opens.)
  P.markTrusted(dir(), p.id, e.copied);
  out.skipped = e.skipped;
  return out;
}
const syncTimers = new Map();
/** A session in a travelling project's folder just finished a message: copy it into the folder soon after. */
function syncSoon(folder) {
  for (const p of P.load(dir()))
    if (p.portable && P.isInside(p.folder, folder)) {
      clearTimeout(syncTimers.get(p.id));
      syncTimers.set(
        p.id,
        setTimeout(() => {
          syncTimers.delete(p.id);
          void syncProject(p).catch(() => {});
        }, 8000)
      );
    }
}

// (A workspace's session notes: a short note per session in the workspace's vault, so later work picks up from it.)
const logTimers = new Map();
const SESSION_NOTES = 200;
function logSoon(r) {
  let space = null;
  try {
    const sp = require('../core/vault/spaces.cjs');
    const name = sp.spaceOf(sp.homeHere(), r.folder);
    space = name ? sp.find(sp.homeHere(), name) : null;
  } catch {}
  if (!space) return;
  clearTimeout(logTimers.get(r.sessionId));
  logTimers.set(
    r.sessionId,
    setTimeout(() => {
      logTimers.delete(r.sessionId);
      try {
        const file = localTranscript(r.sessionId);
        if (!file || !/^[0-9a-f-]{36}$/i.test(String(r.sessionId))) return;
        const body = T.noteOf({ id: r.sessionId, name: r.name, kind: r.kind, pc: require('os').hostname(), space: space.dir, t: T.readClaude(file, 400) });
        const { vault } = require('../core/vault/index.cjs').get();
        const p = vault.project(space.name);
        vault.notes.write(p, { note: `sessions/${String(r.sessionId).toLowerCase()}`, title: (/^#\s+(.+)$/m.exec(body) || [])[1] || 'Session', body, kind: 'session' });
        // (The newest SESSION_NOTES are kept.)
        const all = vault.notes.list(p, { kind: 'session' }).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
        for (const old of all.slice(SESSION_NOTES)) vault.notes.remove(p, old.id);
      } catch (e) {
        console.warn('Session note:', e?.message || e);
      }
    }, 5000)
  );
}

/** A session's name in the usage record: a chat, a background agent, or a pipeline's "Ask Claude Code" step. */
const usageFeature = (kind) => (kind === 'pipeline' ? 'pipeline:claude-session' : kind === 'background' ? 'sessions:background' : 'sessions:chat');

function register({ getWindow }) {
  const send = (channel, payload) => {
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  };
  live = new Sessions({
    findCli: (c) => (c === 'codex' ? cli.findCodex(app.isPackaged) : cli.findClaude(app.isPackaged)),
    dir: dir(),
    concurrency: () => Math.max(1, Math.min(8, Number(settings().get('sessions.concurrent', 2)) || 2)),
    killTree: (pid) => require('../core/engine/procTree.cjs').killTree(pid),
    // (Kea's connections for a session that may use them: core/tools/server.cjs.)
    openConnectors: (o) => require('../core/tools/server.cjs').openConnectors(o),
    // (A project's own tools, scoped to its folder: 2026-12-11.)
    openProject: (o) => require('../core/tools/server.cjs').openProject(o),
    // (2026-12-14, track-every-ai-tool: every result of a Claude Code session counts in the day's totals and the
    // per-call report under its own name. Counts only; the run's id is the conversation.)
    onUsage: (r, ev) => {
      if (r.cli !== 'claude') return;
      const feature = usageFeature(r.kind);
      require('../core/governor/usageTally.cjs').recordResult(feature, ev, [], r.model || 'claude-opus-5-5', { kind: 'other', feature, conv: `sess-${String(r.id || '').slice(0, 40)}` });
    }
  });
  live.on('run', (r) => {
    send('sessions:run', r);
    if (!r.busy && r.sessionId && r.cli === 'claude' && enabled()) syncSoon(r.folder);
    if (!r.busy && r.sessionId && r.cli === 'claude') logSoon(r);
  });
  live.on('removed', (id) => send('sessions:removed', id));
  live.on('prompt', ({ run, prompt }) => {
    send('sessions:prompt', { runId: run.id, prompt });
    const w = getWindow();
    const away = !w || w.isDestroyed() || !w.isFocused() || w.isMinimized();
    if (away && settings().get('sessions.notify', true) !== false && Notification.isSupported()) {
      const n = new Notification({ title: `${run.cli === 'codex' ? 'Codex' : 'Claude Code'} asks to use ${prompt.tool}`, body: `${prompt.summary || ''}\n${run.name ? `In “${run.name}”` : run.folder}. Open Kea to allow or deny.`.trim() });
      n.on('click', () => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
          send('sessions:open', { runId: run.id });
        }
      });
      n.show();
    }
  });
  live.on('ended', (r) => {
    if (r.kind !== 'background') return;
    const w = getWindow();
    const away = !w || w.isDestroyed() || !w.isFocused();
    if (away && settings().get('sessions.notify', true) !== false && Notification.isSupported()) new Notification({ title: r.status === 'done' ? 'Background session finished' : r.status === 'failed' ? 'Background session failed' : 'Background session stopped', body: `${r.name || r.task}`.slice(0, 200) }).show();
  });
  // (Queued background runs from last time carry on when the feature is on.)
  if (enabled()) live.pump();
  settings().onChange((all) => {
    if (all['sessions.enabled'] === true) return live.pump();
    // Turned off: whatever runs stops (the sessions themselves stay in the tools' own history).
    for (const r of live.list()) if (!['done', 'failed', 'stopped', 'idle', 'queued'].includes(r.status)) live.stop(r.id);
  });

  handleApp(ipcMain, 'sessions', async (_e, op, a = {}) => {
    if (!enabled()) throw new Error(OFF);
    switch (op) {
      case 'status': {
        if (!a.fresh && statusCache.value && Date.now() - statusCache.at < 30000) return statusCache.value;
        const value = await cli.status(app.isPackaged);
        statusCache = { at: Date.now(), value };
        return value;
      }
      case 'list': {
        const list = await refresh(!!a.fresh);
        const profile = app.getPath('userData');
        const items = meta.load(dir());
        return { sessions: list.map(({ file, ...s }) => ({ ...s, kea: T.isKeaRun(s, profile) })), meta: items, tags: meta.allTags(items), roots: { claude: T.claudeRoot(), codex: T.codexRoot() } };
      }
      case 'search': {
        const list = await refresh();
        return T.search(list, meta.load(dir()), cache, a.q, 500);
      }
      case 'read': {
        await refresh();
        const s = byKey(a.key);
        if (!s) throw new Error('That session isn’t on this PC any more.');
        return s.cli === 'codex' ? T.readCodex(s.file) : T.readClaude(s.file);
      }
      case 'meta':
        return meta.update(dir(), a.key, a.patch);
      case 'synced':
        return syncedFolder(a.folder);
      case 'saveCopy': {
        // (Only when the person chose to save a copy into a folder that syncs; asked first in the window.)
        await refresh();
        const s = byKey(a.key);
        if (!s) throw new Error('That session isn’t on this PC any more.');
        const folder = String(a.folder || '');
        if (!path.isAbsolute(folder) || !fs.existsSync(folder)) throw new Error('That folder isn’t there.');
        const m = meta.load(dir())[s.key] || {};
        const read = s.cli === 'codex' ? T.readCodex(s.file) : T.readClaude(s.file);
        const base = (m.name || s.title || 'Session').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Session';
        const file = path.join(folder, `${base} (${s.cli === 'codex' ? 'Codex' : 'Claude Code'} session).md`);
        fs.writeFileSync(file, markdownOf(s, m, read));
        return file;
      }
      case 'terminal': {
        // Open a terminal in the session's folder with the session continuing there (the tool's own screen).
        await refresh();
        const s = byKey(a.key);
        if (!s) throw new Error('That session isn’t on this PC any more.');
        const { run } = cli.terminalCommand(s.cli, s.id, s.folder);
        const cwd = fs.existsSync(s.folder) ? s.folder : app.getPath('home');
        if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', 'Kea session', 'cmd.exe', '/k', run], { cwd, detached: true, windowsHide: true, stdio: 'ignore' }).unref();
        else shell.openPath(cwd);
        return true;
      }
      case 'projects': {
        const list = await refresh(!!a.fresh);
        const items = meta.load(dir());
        return P.load(dir()).map((p) => projectView(p, list, items));
      }
      case 'projectSave': {
        // (A folder that came from another PC says what its project is: its name and sessions come with it. Its
        // session copies only travel once the person agrees on this PC: `consent` from the window's dialog.)
        const patch = P.prepareSave(a.project, { consent: a.consent === true, trustConsent: a.trustConsent === true });
        const p = P.upsert(dir(), patch);
        const list = await refresh();
        return projectView(p, list, meta.load(dir()));
      }
      case 'projectRemove':
        return P.remove(dir(), String(a.id || ''));
      case 'projectLink': {
        const p = projectOf(String(a.id || ''));
        const key = String(a.key || '');
        const sessionsNow = a.on === false ? (p.sessions || []).filter((k) => k !== key) : [...(p.sessions || []), key];
        return P.upsert(dir(), { id: p.id, sessions: sessionsNow });
      }
      case 'projectSync':
        return syncProject(projectOf(String(a.id || '')));
      case 'projectOpen': {
        // Back to where you left off: the folder's copies in first (another PC may have gone on), then its last
        // session continues in Kea (or, with `terminal`, in a terminal); a project with none starts a new one there.
        const p = projectOf(String(a.id || ''));
        if (!fs.existsSync(p.folder)) throw new Error(`The project’s folder isn’t on this PC: ${p.folder}. Change it to where the folder is here.`);
        const sync = await syncProject(p).catch((err) => ({ error: String(err.message || err) }));
        const list = await refresh(true);
        const items = meta.load(dir());
        const last = P.lastOf(p, list, items);
        const where = last && last.folder && fs.existsSync(last.folder) ? last.folder : p.folder;
        // (A session brought in from the folder that this PC hasn't opened: never continued by itself. The window shows
        // where it came from, and the person opens it, or reads it first.)
        const fresh = P.load(dir()).find((x) => x.id === p.id) || p;
        const check = P.openCheck(fresh, last, String(a.confirm || ''), P.copiesIn(p.folder));
        if (!check.ok) return { run: null, sync, session: last.key, fromPc: check.fromPc, confirm: true };
        if (check.fromPc) P.clearForeign(dir(), p.id, last.key);
        if (last) P.upsert(dir(), { id: p.id, last: last.key });
        if (a.terminal) {
          if (!last) throw new Error('This project has no session to continue yet. Start one with Open.');
          const { run } = cli.terminalCommand(last.cli, last.id, where);
          if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', 'Kea session', 'cmd.exe', '/k', run], { cwd: where, detached: true, windowsHide: true, stdio: 'ignore' }).unref();
          else shell.openPath(where);
          return { run: null, sync, session: last.key };
        }
        // (A session already open in Kea is shown, not started twice.)
        const open = last && live.list().find((r) => r.kind === 'chat' && r.sessionId === last.id && !['done', 'failed', 'stopped'].includes(r.status));
        if (open) return { run: open, sync, session: last.key };
        const name = last ? (items[last.key] || {}).name || last.title || p.name : p.name;
        // (2026-12-11: the project's tools and brief, its model, and its trust when the person gave it.)
        const run = live.start({ kind: 'chat', cli: last ? last.cli : 'claude', folder: where, resume: last ? last.id : undefined, name, connectors: p.connectors || [], onlyKea: p.onlyKea === true, mode: ['acceptEdits', 'plan'].includes(settings().get('sessions.defaultMode', '')) ? settings().get('sessions.defaultMode', '') : undefined, model: (!last || last.cli === 'claude') && fresh.model ? fresh.model : undefined, ...P.sessionOptions(fresh), brief: String(a.brief || '') });
        return { run, sync, session: last ? last.key : '' };
      }
      case 'runs':
        return live.list();
      case 'start': {
        // (A session in a project folder gets the project's tools, brief and trust from Kea's own list, never from
        // what the window passes; a pipeline's session never does: live.cjs.)
        const { project: _p, trust: _t, brief, ...o } = a;
        const proj = o.kind !== 'pipeline' && o.folder ? P.projectFor(P.load(dir()), o.folder) : null;
        return live.start({ ...o, ...(proj ? { ...P.sessionOptions(proj), brief: String(brief || '') } : {}), source: a.kind === 'pipeline' ? 'pipeline' : '' });
      }
      case 'trustInfo':
        return { allows: require('./trust.cjs').ALLOWS, asks: require('./trust.cjs').ASKS };
      case 'wrapUp':
        // ("Save what it learned": one short message asking the session to keep its learnings in the folder's notes.)
        return live.send(a.id, 'Before we stop: save what you learned in this session that a later session would need, with notes_write (one sentence each, with a category; use `replaces` to update an older note). Skip anything already in the notes. Then say in one line what you saved.');
      case 'send':
        return live.send(a.id, a.text);
      case 'answer':
        return live.answer(a.id, a.requestId, a.decision, a.message);
      case 'stop':
        return live.stop(a.id);
      case 'close':
        return live.close(a.id);
      case 'remove':
        return live.remove(a.id);
      case 'again':
        return live.again(a.id);
      case 'wait':
        return live.wait(a.id);
      default:
        throw new Error(`Unknown sessions request: ${op}`);
    }
  });

  app.on('before-quit', () => {
    live && live.shutdown();
  });
}

module.exports = { register, syncedFolder, markdownOf };
