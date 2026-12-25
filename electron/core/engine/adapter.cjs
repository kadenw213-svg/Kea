// The engine adapter: one way to run a conversation turn, whatever does the reasoning. An engine is a module with
//   { id, capabilities, start(runId, spec, emit) → Promise<Outcome>, stop(runId), send?(runId, content), usage() }
// and is the only thing that knows its program's flags and stream. Everything else (the chat, pipelines, grading)
// starts a run here with a `spec` and reads the same events back. The engines: Claude Code (claudeCodeEngine.cjs),
// Codex (codexEngine.cjs), Gemini CLI (geminiEngine.cjs) and Antigravity CLI (antigravityEngine.cjs), each a program
// on this PC; and two that Kea loops itself in this process (apiLoop.cjs): an API key or a model on this PC
// (apiEngine.cjs) and Kea's AI through the Kea account (keaAccountEngine.cjs). An engine may also have status() (installed, signed in), models() and refreshUsage().
// A run belongs to the main process: it goes on when the window closes, and what it used is recorded here.
// (docs/contracts/stage2.md, section 6.)
'use strict';

const ENGINES = {
  'claude-code': () => require('./claudeCodeEngine.cjs'),
  codex: () => require('./codexEngine.cjs'),
  'gemini-cli': () => require('./geminiEngine.cjs'),
  antigravity: () => require('./antigravityEngine.cjs'),
  api: () => require('./apiEngine.cjs'),
  'kea-account': () => require('./keaAccountEngine.cjs')
};
const engineOf = (id) => {
  const make = ENGINES[String(id || 'claude-code')];
  if (!make) throw new Error(`Kea has no engine called “${id}”.`);
  return make();
};

const runs = new Map(); // run id -> { engine, listeners }

// What watches every run, whoever started it (docs/contracts/stage10.md): the run log, the governor, a chat's news of
// its background jobs. A hook is { before?(spec, id) → spec to run instead (or nothing), ready?(spec, id) → a promise
// the engine's start waits for (the run log listing the run's folder), event?(id, spec, ev), after?(id, spec, outcome) }.
// None of them may break a run: what one throws is dropped. `ready` is waited for a moment only in a chat with the
// person (READY_MS), longer for a background job, where nobody is waiting.
const hooks = new Set();
const hook = (h) => (hooks.add(h), () => hooks.delete(h));
const each = (fn) => {
  for (const h of [...hooks]) {
    try {
      fn(h);
    } catch {}
  }
};
const READY_MS = 300;
const READY_JOB_MS = 20000;
async function whenReady(spec, id) {
  const waits = [];
  each((h) => {
    const p = h.ready && h.ready(spec, id);
    if (p && typeof p.then === 'function') waits.push(p.catch(() => {}));
  });
  if (!waits.length) return;
  let timer;
  await Promise.race([Promise.all(waits), new Promise((r) => (timer = setTimeout(r, spec.job ? READY_JOB_MS : READY_MS)))]);
  clearTimeout(timer);
}

/** What an engine can do: { followUps, toolSearch, streamsText, subAgents, ownFileTools, usageWindows, perRunMcp, asksThroughKea, vision }. */
const capabilities = (id) => ({ ...engineOf(id).capabilities });

/**
 * Start a run. → { id, on(listener) → off, stop(), done: Promise<Outcome> }.
 * Outcome: { session?, usage?, turns?, steps?, text?, error?, errorKind?, stopped? }.
 */
function start(spec, id = require('crypto').randomUUID()) {
  const engine = engineOf(spec && spec.engine);
  const listeners = new Set();
  each((h) => {
    const next = h.before && h.before(spec || {}, id);
    if (next && typeof next === 'object') spec = next;
  });
  const emit = (ev) => {
    each((h) => h.event && h.event(id, spec || {}, ev));
    for (const l of [...listeners]) {
      try {
        l(ev);
      } catch {}
    }
  };
  // More messages from the person while it works (spec.followUps, `send` below). An engine that can take them into
  // its running program has `send` (Claude Code, Codex). For one that runs a program a message (Gemini CLI,
  // Antigravity CLI) they wait here, and the next turn of the same conversation starts in this run when the answer
  // under way is done: the same events, a `done` for each answer, one Outcome with the usage added up.
  const run = { engine, listeners, emit, more: spec && spec.followUps === true && typeof engine.send !== 'function' ? [] : null, again: null, gaveUp: '' };
  runs.set(id, run);
  const turns = async () => {
    await whenReady(spec || {}, id);
    let out = await engine.start(id, spec || {}, emit);
    for (;;) {
      // (The watchdog ended a run that stalled, after trying other ways: it ends with why, not as "stopped".)
      if (run.gaveUp) {
        const { stopped, ...rest } = out || {};
        out = { ...rest, error: run.gaveUp, errorKind: 'stalled' };
        break;
      }
      // (The watchdog's second route for a run that stalled: the engine's program was ended and the same conversation
      // starts again in this run, told to go another way. With no conversation to carry on yet, the run starts over.)
      if (run.again) {
        const content = run.again;
        run.again = null;
        out = out && out.session ? joined(out, await engine.start(id, { ...spec, content, resume: out.session, fork: undefined, warmNext: undefined }, emit)) : await engine.start(id, spec || {}, emit);
        continue;
      }
      if (run.more && run.more.length && out && !out.error && !out.stopped && out.session) {
        const content = run.more.splice(0).flat();
        out = joined(out, await engine.start(id, { ...spec, content, resume: out.session, fork: undefined, warmNext: undefined }, emit));
        continue;
      }
      break;
    }
    run.more = null; // (nothing more is taken once the last answer is in)
    return out;
  };
  const done = Promise.resolve()
    .then(turns)
    .catch((e) => {
      const error = String((e && e.message) || e);
      emit({ type: 'error', kind: 'failed', message: error });
      return { error, errorKind: 'failed' };
    })
    .then((out) => {
      runs.delete(id);
      each((h) => h.after && h.after(id, spec || {}, out || {}));
      return out;
    });
  return { id, on: (l) => (listeners.add(l), () => listeners.delete(l)), stop: () => engine.stop(id), done };
}
/** Two answers of one run as its Outcome: the later one's words and ending, what both used. */
function joined(a, b) {
  const sum = (k) => (Number(a.usage && a.usage[k]) || 0) + (Number(b.usage && b.usage[k]) || 0);
  return {
    ...b,
    session: b.session || a.session,
    ...(a.usage || b.usage ? { usage: { input: sum('input'), output: sum('output'), cached: sum('cached'), cacheWrite: sum('cacheWrite') } } : {}),
    turns: (a.turns || 0) + (b.turns || 0),
    steps: (a.steps || 0) + (b.steps || 0)
  };
}
/** Carry a conversation on: start() with the engine's session id. */
const resume = (spec, session, id) => start({ ...spec, resume: session }, id);
/** Stop a run by its id (one that hasn't started yet too). */
const stop = (id, engine) => ((runs.get(id) && runs.get(id).engine) || engineOf(engine)).stop(id);
/**
 * Another message from the person into a run that is still working (spec.followUps; every engine takes them).
 * → false when the run can't take it (it has answered everything, or ended): start a new run (resume) with it.
 */
const send = (id, content) => {
  const r = runs.get(String(id || ''));
  if (!r || !Array.isArray(content) || !content.length) return false;
  if (typeof r.engine.send === 'function') return !!r.engine.send(String(id), content);
  if (!r.more) return false;
  r.more.push(content);
  return true;
};
/**
 * End a stalled run's program and start its conversation again in the same run, with `content` saying to go another
 * way (the watchdog, watchdog.cjs). → false when the run is over.
 */
const again = (id, content) => {
  const r = runs.get(String(id || ''));
  if (!r || !Array.isArray(content) || !content.length) return false;
  r.again = content;
  Promise.resolve(r.engine.stop(String(id))).catch(() => {});
  return true;
};
/** End a run that stalled, with the words for whoever started it (the outcome's error, kind "stalled"). */
const giveUp = (id, message) => {
  const r = runs.get(String(id || ''));
  if (!r) return false;
  r.gaveUp = String(message || 'Nothing happened for too long, so Kea stopped it.');
  r.again = null;
  try {
    r.emit({ type: 'error', kind: 'stalled', message: r.gaveUp });
  } catch {}
  Promise.resolve(r.engine.stop(String(id))).catch(() => {});
  return true;
};
/**
 * Whether a message sent now reaches the run while it works (an engine that takes it into its running program), and
 * not only after its answer.
 */
const live = (id) => {
  const r = runs.get(String(id || ''));
  return !!r && typeof r.engine.send === 'function';
};
/** The engine's last usage reading (Claude Code: the plan's 5-hour and weekly windows). */
const usage = (id) => engineOf(id).usage();
/** Ask the engine for its usage reading again, when it has a way to (Claude Code, Codex). → true when it was asked. */
const refreshUsage = async (id) => {
  const e = engineOf(id);
  if (typeof e.refreshUsage !== 'function') return false;
  await e.refreshUsage();
  return true;
};
/** The engines Kea has, by id. */
const engines = () => Object.keys(ENGINES);
/** Whether an engine's program is installed and signed in: { installed, loggedIn, method, version, help }. null: it doesn't say. */
const status = async (id) => (engineOf(id).status ? engineOf(id).status() : null);
/** The models an engine offers the person: [{ id, name, efforts, effort, isDefault, vision }]. []: it doesn't say. */
const models = async (id) => (engineOf(id).models ? engineOf(id).models() : []);

function register({ getWindow }) {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  for (const make of Object.values(ENGINES)) make().register?.({ getWindow });
  // (Kea's own copies of the engines' programs are kept up to date in the background: setup.cjs.)
  require('./setup.cjs').register();
  // Something the person asked for was refused by Kea's included AI (it only sets things up): the window offers to
  // set an AI of their own up. Once in a while at most, and never for what Kea does behind the screen.
  let offered = 0;
  const I = require('./includedAi.cjs');
  I.onOffer((kind, feature, reason) => {
    if (!I.personAsked(kind, feature, reason) || Date.now() - offered < 10 * 60_000) return;
    const w = getWindow && getWindow();
    if (!w || w.isDestroyed()) return;
    offered = Date.now();
    w.webContents.send('aiEngine:needs-setup', { words: I.OWN_AI_WORDS });
  });
  handleApp(ipcMain, 'aiEngine:capabilities', () => Object.fromEntries(Object.keys(ENGINES).map((id) => [id, capabilities(id)])));
  handleApp(ipcMain, 'aiEngine:run', (e, runId, spec) => {
    const run = start(spec && typeof spec === 'object' ? spec : {}, String(runId || ''));
    run.on((ev) => {
      if (!e.sender.isDestroyed()) e.sender.send('aiEngine:event', { run: run.id, ev });
    });
    return run.done;
  });
  handleApp(ipcMain, 'aiEngine:stop', (_e, runId, engine) => stop(String(runId || ''), engine));
  handleApp(ipcMain, 'aiEngine:send', (_e, runId, content) => send(runId, content));
  // The picker (the chat and Settings → AI): every engine with what it can do, whether it is ready (installed, signed
  // in, and what to do when it isn't), and its models. Each engine is asked by itself, so one that is slow or broken
  // doesn't hold the others' answers back.
  handleApp(ipcMain, 'aiEngine:list', async (_e, only) => {
    const ids = Object.keys(ENGINES).filter((id) => !only || id === only);
    return Promise.all(
      ids.map(async (id) => {
        const [st, list] = await Promise.all([status(id).catch((e) => ({ installed: false, loggedIn: false, method: '', version: '', help: String(e?.message || e) })), models(id).catch(() => [])]);
        // (An engine that can't say: taken as ready; it says what's missing when a run starts.)
        return { id, capabilities: capabilities(id), status: st || { installed: true, loggedIn: true, method: '', version: '', help: '' }, models: Array.isArray(list) ? list : [] };
      })
    );
  });
  handleApp(ipcMain, 'aiEngine:usage', (_e, engine) => {
    try {
      return usage(String(engine || ''));
    } catch {
      return null;
    }
  });
  // What part of the window looks like (an editor's area), for the AI to see: at most 1280 px on the long side.
  handleApp(ipcMain, 'assistant:capture', async (e, rect) => {
    // The page's CSS pixels, scaled by Kea's zoom (Settings → Appearance → Size of everything) to the window's own units.
    const z = e.sender.getZoomFactor();
    const r = { x: Math.round(rect.x * z), y: Math.round(rect.y * z), width: Math.max(1, Math.round(rect.width * z)), height: Math.max(1, Math.round(rect.height * z)) };
    let img = await e.sender.capturePage(r);
    const { width, height } = img.getSize();
    const k = Math.min(1, 1280 / Math.max(width, height)); // enough to judge a layout; fewer tokens per look
    if (k < 1) img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'good' });
    return { dataUrl: img.toDataURL(), width: img.getSize().width, height: img.getSize().height };
  });
}

module.exports = { register, capabilities, start, resume, stop, send, again, giveUp, live, usage, refreshUsage, engines, status, models, hook, _test: { ENGINES } };
