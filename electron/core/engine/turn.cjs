// One model call for the window, on the engines' own providers (the rebuild's Stage 3). A few pipeline steps still
// run a tool loop of their own in the window with tools the registry doesn't hold (the web agent's pages, a step's
// give_result, the scout's readers): they send one request and get one answer, in Anthropic's message shapes, from
// the same code that answers an engine's run (keaAccountEngine.cjs and apiEngine.cjs providerFor). Nothing is chosen
// here: the caller names the way (`via`), and there is no key, gate or routing of its own. Conversations go through
// the adapter (adapter.cjs); this goes when those steps do (Stage 12).
//
//   assistant:send (id, { via: 'kea' | 'api' | 'own', kind, tags, model, effort, system, messages, tools })
//     → { content, stop_reason, usage, model } | { error, code?, retry? } | { stopped: true }
//       via 'kea': Kea's AI through the Kea account. 'api': the person's Claude API key (model: a Claude model).
//       'own': one of their AI connections (model: "own:<connection>:<model>").
//   assistant:stop (id)
//   assistant:status → { hasKey, hint, models }   whether a Claude API key is connected (Your own AI)
//   assistant:set-key (key) → { ok, error? }     connect one (a connection under Your own AI), or '' to remove it
'use strict';

const L = require('./apiLoop.cjs');
const kea = () => require('./keaAccountEngine.cjs');
const apiEngine = () => require('./apiEngine.cjs');
const own = () => require('./ownAi.cjs');

const live = new Map(); // request id → AbortController

/** The provider that answers a request sent the given way, or { error, code }. */
function providerOf(req) {
  const via = req?.via === 'api' || req?.via === 'own' ? req.via : 'kea';
  const spec = { model: String(req?.model || ''), web: false, tags: { call: { kind: req?.kind || 'panel', ...(req?.tags || {}) } } };
  if (via === 'kea') return { provider: kea().providerFor(spec), tags: spec.tags };
  if (via === 'api' && !spec.model.startsWith('own:')) spec.model = `own:anthropic:${spec.model || 'claude-opus-5-5'}`;
  const found = apiEngine().resolve(spec);
  if (found.error) return { error: found.error, code: found.code };
  return { provider: apiEngine().providerFor(spec, found.conn, found.model), tags: spec.tags };
}

/** One request → one answer. Never throws. */
async function send(id, req, emit = () => {}) {
  const p = providerOf(req);
  if (p.error) return { error: p.error, code: p.code };
  const ac = new AbortController();
  live.set(id, ac);
  try {
    const r = await p.provider.turn(
      { model: p.provider.model, effort: req.effort, system: String(req.system || ''), messages: Array.isArray(req.messages) ? req.messages : [], tools: Array.isArray(req.tools) ? req.tools : [], tags: p.tags },
      { emit, signal: ac.signal, onRetry: () => {} }
    );
    if (ac.signal.aborted) return { stopped: true };
    return { content: r.content || [], stop_reason: r.stop_reason, usage: r.usage, model: r.model || p.provider.usageName };
  } catch (e) {
    if (ac.signal.aborted || e?.code === 'stopped') return { stopped: true };
    return { error: String(e?.message || e).slice(0, 600) || 'No answer came back. Try again.', code: e?.code || 'failed', kind: L.kindOf(e?.code) };
  } finally {
    live.delete(id);
  }
}
function stop(id) {
  const ac = live.get(id);
  if (ac) ac.abort();
  return !!ac;
}

/** The person's Claude API key connection (Anthropic's own address), or null. */
function claudeConnection() {
  try {
    return own().list().find((c) => c.provider === 'anthropic' && !c.baseUrl) || null;
  } catch {
    return null;
  }
}

function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  handleApp(ipcMain, 'assistant:send', (e, id, req) =>
    send(String(id), req || {}, (ev) => {
      if (e.sender.isDestroyed()) return;
      if (ev?.type === 'text' || ev?.type === 'thinking') e.sender.send('assistant:event', { id, type: ev.type, text: ev.delta || ev.text || '' });
    })
  );
  handleApp(ipcMain, 'assistant:stop', (_e, id) => stop(String(id)));
  handleApp(ipcMain, 'assistant:status', () => {
    const c = claudeConnection();
    return { hasKey: !!c, hint: c ? String(c.hint || c.name || '') : '', models: [] };
  });
  handleApp(ipcMain, 'assistant:set-key', async (_e, key) => {
    const k = String(key || '').trim();
    const had = claudeConnection();
    if (!k) {
      if (had) await own().run('remove', { id: had.id });
      return { ok: true };
    }
    const r = await own().run('save', { ...(had ? { id: had.id } : {}), provider: 'anthropic', key: k, name: had?.name || 'Claude API key' });
    return r && !r.error ? { ok: true } : { ok: false, error: (r && r.error) || 'That key didn’t work.' };
  });
}

module.exports = { register, send, stop, _test: { providerOf } };
