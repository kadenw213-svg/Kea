// The engine adapter: one way to run a conversation turn, whatever does the reasoning. An engine is a module with
//   { id, capabilities, start(runId, spec, emit) → Promise<Outcome>, stop(runId), send?(runId, content), usage() }
// and is the only thing that knows its program's flags and stream. Everything else (the chat, pipelines, grading)
// starts a run here with a `spec` and reads the same events back. The engines: Claude Code (claudeCodeEngine.cjs),
// Codex (codexEngine.cjs), Gemini CLI (geminiEngine.cjs) and Antigravity CLI (antigravityEngine.cjs); the API loops
// come beside them. An engine may also have status() (installed, signed in), models() and refreshUsage().
// A run belongs to the main process: it goes on when the window closes, and what it used is recorded here.
// (docs/contracts/stage2.md, section 6.)
'use strict';

const ENGINES = {
  'claude-code': () => require('./claudeCodeEngine.cjs'),
  codex: () => require('./codexEngine.cjs'),
  'gemini-cli': () => require('./geminiEngine.cjs'),
  antigravity: () => require('./antigravityEngine.cjs')
};
const engineOf = (id) => {
  const make = ENGINES[String(id || 'claude-code')];
  if (!make) throw new Error(`Kea has no engine called “${id}”.`);
  return make();
};

const runs = new Map(); // run id -> { engine, listeners }

/** What an engine can do: { followUps, toolSearch, streamsText, subAgents, ownFileTools, usageWindows, perRunMcp, asksThroughKea, vision }. */
const capabilities = (id) => ({ ...engineOf(id).capabilities });

/**
 * Start a run. → { id, on(listener) → off, stop(), done: Promise<Outcome> }.
 * Outcome: { session?, usage?, turns?, steps?, text?, error?, errorKind?, stopped? }.
 */
function start(spec, id = require('crypto').randomUUID()) {
  const engine = engineOf(spec && spec.engine);
  const listeners = new Set();
  const emit = (ev) => {
    for (const l of [...listeners]) {
      try {
        l(ev);
      } catch {}
    }
  };
  runs.set(id, { engine, listeners });
  const done = Promise.resolve()
    .then(() => engine.start(id, spec || {}, emit))
    .catch((e) => {
      const error = String((e && e.message) || e);
      emit({ type: 'error', kind: 'failed', message: error });
      return { error, errorKind: 'failed' };
    })
    .finally(() => runs.delete(id));
  return { id, on: (l) => (listeners.add(l), () => listeners.delete(l)), stop: () => engine.stop(id), done };
}
/** Carry a conversation on: start() with the engine's session id. */
const resume = (spec, session, id) => start({ ...spec, resume: session }, id);
/** Stop a run by its id (one that hasn't started yet too). */
const stop = (id, engine) => ((runs.get(id) && runs.get(id).engine) || engineOf(engine)).stop(id);
/**
 * Another message from the person into a run that is still working (spec.followUps, an engine whose capabilities
 * say followUps). → false when the run can't take it: start a new run (resume) with it.
 */
const send = (id, content) => {
  const r = runs.get(String(id || ''));
  return !!(r && typeof r.engine.send === 'function' && Array.isArray(content) && r.engine.send(String(id), content));
};
/** The engine's last usage reading (Claude Code: the plan's 5-hour and weekly windows). */
const usage = (id) => engineOf(id).usage();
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
}

module.exports = { register, capabilities, start, resume, stop, send, usage, engines, status, models, _test: { ENGINES } };
