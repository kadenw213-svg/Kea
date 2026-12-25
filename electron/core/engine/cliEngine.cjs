// What the command-line engines beside Claude Code share (codexEngine.cjs, geminiEngine.cjs, antigravityEngine.cjs):
// the runs that can be stopped, reading a program's output line by line, a chat's own run folder, the message as plain
// text, and recording what a run used. Each engine file keeps what only it knows: its program, flags and stream.
// (Kea Suite plans/kea/rethink/build-plan.md 1.4; docs/contracts/stage3.md.)
'use strict';
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { killTree } = require('./procTree.cjs');

const exists = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};

/**
 * A stand-in for an engine's program while developing and in tests (never in an installed Kea):
 * KEA_ENGINE_CODEX / KEA_ENGINE_GEMINI / KEA_ENGINE_ANTIGRAVITY hold a JSON command, e.g. ["node", "fakeCodex.cjs"].
 */
function standIn(name) {
  if (app.isPackaged) return null;
  const v = process.env[`KEA_ENGINE_${String(name).toUpperCase()}`];
  if (!v) return null;
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) && a.length ? a.map(String) : null;
  } catch {
    return null;
  }
}

/**
 * Node, to run an engine that is a script (Gemini CLI): Kea's own program in Node mode, so the PC needs no Node of
 * its own. → { cmd: [program], env: {…} }.
 */
const nodeRunner = () => ({ cmd: [process.execPath], env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} });

/** The runs of one engine: which are going, and stopping one (also one that hasn't started yet). */
function createRuns() {
  const running = new Map(); // run id -> { stop(), stopped }
  const cancelled = new Set(); // Stop pressed before the program had started
  return {
    begin: (id) => cancelled.delete(id),
    /** Whether Stop was pressed while the run was still getting ready. */
    cancelledEarly: (id) => cancelled.delete(id),
    /** `handle.stop()` ends the program; `handle.stopped` is set first. */
    set: (id, handle) => running.set(id, handle),
    clear: (id, handle) => {
      if (running.get(id) === handle) running.delete(id);
    },
    stop(id) {
      const h = running.get(id);
      if (!h) {
        cancelled.add(id);
        return true;
      }
      h.stopped = true;
      try {
        h.stop();
      } catch {}
      return true;
    },
    stopAll() {
      for (const id of [...running.keys()]) this.stop(id);
    }
  };
}

// Developer aid (development copies only): KEA_ENGINE_LOG=file keeps what each engine's program said, line by line.
const LOG = app.isPackaged ? '' : process.env.KEA_ENGINE_LOG || '';
const log = (engine, what, line) => {
  if (LOG) fs.appendFileSync(LOG, `${new Date().toISOString()} ${engine} ${what} ${line}\n`);
};

/** Call `onLine` for each line a stream gives. → flush(): the last line, when the stream has ended without a newline. */
function lines(stream, onLine) {
  let buf = '';
  stream.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (l.trim()) onLine(l);
    }
  });
  return () => {
    const l = buf;
    buf = '';
    if (l.trim()) onLine(l);
  };
}

/**
 * End a program. `now` (the person pressed Stop): it and everything it started at once (Codex's shell, Gemini's
 * Node). Otherwise its input is closed so it can finish by itself, and whatever is still there a moment later is ended.
 */
function end(child, now = false) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const kill = () => {
    if (child.exitCode !== null || child.signalCode) return;
    if (child.pid) void killTree(child.pid);
    else child.kill();
  };
  if (now) return kill();
  try {
    child.stdin?.end();
  } catch {}
  const t = setTimeout(kill, 1500);
  child.once('exit', () => clearTimeout(t));
}

/**
 * When a program has ended: its exit code (-1 when it couldn't start). Its exit, not the closing of its output: a
 * helper it started can hold the output open long after (Codex's shell probes did, for half a minute). What it had
 * already printed is given a moment to arrive.
 */
function exited(child, onError = () => {}) {
  return new Promise((resolve) => {
    let over = false;
    const done = (code) => {
      if (over) return;
      over = true;
      resolve(code);
    };
    child.on('error', (e) => {
      onError(e);
      done(-1);
    });
    child.on('close', (code) => done(code));
    child.on('exit', (code) => {
      const t = setTimeout(() => done(code), 300);
      t.unref?.();
    });
  });
}

/**
 * A message (Anthropic content blocks, as the adapter's spec.content) as what a command-line engine can take:
 * → { text, images: [{ mediaType, data }] }. Other blocks (a PDF) are named in the text, so the AI can say it didn't
 * get them.
 */
function messageOf(content) {
  if (typeof content === 'string') return { text: content, images: [] };
  const text = [];
  const images = [];
  for (const b of Array.isArray(content) ? content : []) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') text.push(b.text);
    else if (b.type === 'image' && b.source && b.source.type === 'base64' && b.source.data) images.push({ mediaType: String(b.source.media_type || 'image/png'), data: String(b.source.data) });
    else if (b.type === 'document') text.push('(A file was attached that this AI can’t be sent. Say so if it matters.)');
  }
  return { text: text.join('\n\n'), images };
}

/**
 * A chat's own folder for one engine's runs, in Kea's profile: the program runs there, so what Kea writes for it
 * (where Kea's tools are, Kea's instructions) is never in the person's project or their own settings. The same folder
 * for the same chat, because some engines keep their sessions by folder.
 */
function runFolder(engine, chat) {
  const dir = path.join(app.getPath('userData'), 'engine-runs', String(engine), crypto.createHash('sha256').update(String(chat || 'none')).digest('hex').slice(0, 16));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A new, empty folder for one call that has no tools (Gemini CLI, Antigravity CLI), in the PC's temporary folder:
 * outside Kea's profile, the person's projects and every other chat's run folder, so a program that reads the folder
 * it starts in finds nothing there. → { dir, remove() }: remove() when the call has ended.
 */
function scratchFolder(engine) {
  const base = path.join(os.tmpdir(), 'kea-engine-scratch');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, `${String(engine)}-`));
  // (The program can hold its folder for a moment after it ends: tried again, never waited for.)
  return { dir, remove: () => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }, () => {}) };
}

/** A text Kea gives an engine as a file (named by its content): a long system prompt, a policy. */
function contentFile(text, ext = '.md') {
  const dir = path.join(os.tmpdir(), 'kea-engine-system');
  const file = path.join(dir, `${crypto.createHash('sha256').update(String(text || '')).digest('hex').slice(0, 24)}${ext}`);
  if (!exists(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, String(text || ''));
  }
  return file;
}
/** A long system prompt as a file, for an engine that reads it from one. */
const systemFile = (text) => contentFile(text, '.md');

/** Write a file of Kea's own only when it differs (a run folder's settings are the same from run to run). */
function writeIfChanged(file, text) {
  try {
    if (fs.readFileSync(file, 'utf8') === text) return;
  } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// ---------- What a run used ----------
/**
 * Record a finished run for the usage menu and the per-call report (usageTally.cjs), under the engine's own name:
 * "own:<engine>:<model>" in the day's totals (the person's own account: not priced as Kea's), "<engine>.<model>" per call.
 *   r.usage   { input, output, cached }   r.tools  names called   r.calls  model calls   r.ms   r.stop
 */
function recordRun(engine, spec, r) {
  try {
    const T = require('../governor/usageTally.cjs');
    const t = require('./claudeCodeEngine.cjs').tagsOf(spec);
    const model = String(r.model || spec?.model || 'default');
    const u = r.usage || {};
    const row = { input: u.input || 0, output: u.output || 0, cacheRead: u.cached || 0, cacheWrite: 0 };
    if (row.input || row.output || row.cacheRead) T.record(t.feature, { [`own:${engine}:${model}`]: row }, (r.tools || []).slice(0, 200), r.calls || 1);
    T.addCall({ route: 'plan', engine, kind: t.call.kind, feature: t.call.feature, reason: t.call.reason, conv: t.call.conv, model: `${engine}.${model}`, ...row, ms: r.ms, toolCalls: (r.tools || []).length, stop: r.stop || 'success', effort: spec?.effort, shape: t.call.shape || null });
  } catch {}
}

/**
 * An engine with no plan windows to read (Gemini CLI, Antigravity CLI): Kea counts the day's requests and tokens
 * itself, for the usage reading. → { add({ requests, input, output }), read() }.
 */
function dayCount(engine) {
  const file = () => path.join(app.getPath('userData'), `${engine}-usage.json`);
  const today = () => new Date().toISOString().slice(0, 10);
  const read = () => {
    try {
      const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
      if (j && j.day === today()) return j;
    } catch {}
    return { day: today(), requests: 0, input: 0, output: 0, at: 0 };
  };
  return {
    read,
    add(n) {
      const j = read();
      j.requests += Math.max(0, Number(n.requests) || 0);
      j.input += Math.max(0, Number(n.input) || 0);
      j.output += Math.max(0, Number(n.output) || 0);
      j.at = Date.now();
      try {
        fs.writeFileSync(file(), JSON.stringify(j));
      } catch {}
      return j;
    }
  };
}

// What an engine's own words mean, whatever the engine: out of quota, or not signed in.
const LIMIT = /usage limit|rate limit|quota|limit reached|resource_exhausted|too many requests|\b429\b/i;
const SIGNED_OUT = /not logged in|not signed in|sign in|login|unauthorized|invalid auth|api key not valid|authentication|\b401\b/i;
/** limit, signed_out or failed, from an engine's error text. */
const errorKind = (text) => (LIMIT.test(String(text || '')) ? 'limit' : SIGNED_OUT.test(String(text || '')) ? 'signed_out' : 'failed');

/** A tool result's text, short enough for the chat's step line. */
const short = (t, n = 2000) => {
  const s = String(t ?? '');
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

/**
 * A line for the instructions of a program that starts in Kea's own folder for the run (Gemini CLI, Antigravity
 * CLI): the first real check of Antigravity (2026-12-22) spent three of five steps reading that folder with its own
 * file tools before it used Kea's. `cwd`: the chat's own folder, when it has one.
 */
const runFolderNote = (cwd) =>
  `\n\nThe folder you start in holds only Kea’s set-up for this chat. Nothing of the person’s is in it: don’t list, search or read it. ${cwd ? `The person’s files for this chat are in ${cwd}: use your own file tools there. The file open beside the chat is read and changed` : 'The person’s documents and files are read and changed'} with Kea’s tools (the kea tools: find_tools says which, use_tool runs one).`;

module.exports = {
  runFolderNote, log, standIn, nodeRunner, createRuns, lines, end, exited, messageOf, runFolder, scratchFolder, contentFile, systemFile, writeIfChanged, recordRun, dayCount, errorKind, short, exists };
