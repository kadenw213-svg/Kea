// The Codex engine: a conversation turn on the person's own ChatGPT plan (or OpenAI key) runs Codex (OpenAI's
// command-line app, signed in by the person) in the background, from the main process.
//
// Kea drives Codex through its app server (`codex app-server`: JSON-RPC over its input and output), not `codex exec`:
// the app server streams words as they come, sends the plan's usage windows, and asks Kea before Codex runs a
// command or changes a file, so the one gate answers (core/tools/gate.cjs). Checked with Codex 0.179
// (Kea Suite research/kea-core-packs/engine-spikes.md).
//
// Kea's tools reach it over a private connection to the one tool server, given for this run only on the command line
// (nothing is written to the person's ~/.codex/config.toml; the token is in the environment). Codex has no tool
// search, so it gets the lean list: the pinned tools, find_tools and use_tool. Codex runs Kea's tools without asking
// (`default_tools_approval_mode = "approve"`): Kea's gate is the only gate for them.
// The window is sent the same normalised events as for every engine (adapter.cjs; docs/contracts/stage2.md section 6).
'use strict';
const { app } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const cli = require('./cli.cjs');
const C = require('./cliEngine.cjs');

const ID = 'codex';
const runs = C.createRuns();
const control = () => require('../tools/server.cjs');
const claude = () => require('./claudeCodeEngine.cjs');

/** Codex's program as a command ([file] or a stand-in), or null. (Not the Sessions stand-in, which speaks `exec`.) */
const find = async () => C.standIn(ID) || cli.findCodex(true);

/**
 * The command line: the app server, with Kea's tool server for this run. A tool call may wait for the person
 * (ask_person: up to 25 minutes), so its time limit is long.
 * `own`: whether the person's own Codex connectors and plug-ins load beside Kea's. They don't unless the run asks
 * (spec.connectors === true): Codex runs a tool of theirs that calls itself read-only without asking anyone, so
 * Kea's gate would not see it, and on the owner's PC they were 198 more tools sent with every model call.
 * (Their ChatGPT apps and plug-ins go here; the servers in their config.toml are turned off per thread: theirsOff.)
 */
function serverArgs(conn, own = false) {
  return [
    'app-server',
    ...(conn ? ['-c', `mcp_servers.kea={url=${JSON.stringify(conn.url)},bearer_token_env_var="KEA_MCP_TOKEN",default_tools_approval_mode="approve",tool_timeout_sec=1560}`] : []),
    ...(own ? [] : ['-c', 'features.apps=false', '-c', 'features.plugins=false'])
  ];
}
/** The thread settings that turn off each MCP server in the person's own Codex settings (never Kea's). */
function theirsOff(config) {
  const out = {};
  for (const name of Object.keys((config && config.mcp_servers) || {})) if (name !== 'kea' && /^[\w-]{1,80}$/.test(name)) out[`mcp_servers.${name}.enabled`] = false;
  return out;
}

const MODEL = /^[\w.:-]{1,80}$/;
const EFFORT = /^[a-z]{2,12}$/;
/** What a thread is started or carried on with. In a folder Codex may write there; without one it only reads. */
function threadParams(spec, cwd, home) {
  const p = { cwd: cwd || home, approvalPolicy: 'on-request', sandbox: cwd ? 'workspace-write' : 'read-only' };
  if (spec.system) p.developerInstructions = String(spec.system);
  if (spec.model && MODEL.test(String(spec.model))) p.model = String(spec.model);
  return p;
}
/** The message as Codex takes it: text, and pictures as data addresses. */
function inputOf(content) {
  const m = C.messageOf(content);
  return [{ type: 'text', text: m.text, text_elements: [] }, ...m.images.map((i) => ({ type: 'image', url: `data:${i.mediaType};base64,${i.data}` }))];
}

// ---------- The plan's usage windows ----------
const usageFile = () => path.join(app.getPath('userData'), 'codex-usage.json');
let lastUsage = null;
function readUsage() {
  if (lastUsage) return lastUsage;
  try {
    lastUsage = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
  } catch {}
  return lastUsage;
}
/**
 * Codex's rate-limit snapshot as Kea's reading (pure): every window it has, and the 5-hour and weekly ones by their
 * length when the plan has them (a free plan has one 30-day window). `used` is 0 to 1; `resetsAt` in ms.
 */
function limitsOf(snap) {
  if (!snap || typeof snap !== 'object') return null;
  const win = (w) => (w && typeof w === 'object' && Number.isFinite(Number(w.usedPercent)) ? { minutes: Number(w.windowDurationMins) || null, used: Math.max(0, Number(w.usedPercent)) / 100, resetsAt: w.resetsAt ? Number(w.resetsAt) * 1000 : null } : null);
  const windows = [win(snap.primary), win(snap.secondary)].filter(Boolean);
  if (!windows.length && !snap.planType) return null;
  const near = (mins) => windows.find((w) => w.minutes && Math.abs(w.minutes - mins) <= mins * 0.1) || null;
  return { windows, fiveHour: near(300), week: near(10080), plan: snap.planType || '', reached: snap.rateLimitReachedType || '', at: Date.now() };
}
function noteLimits(snap) {
  const l = limitsOf(snap);
  // (An update with no windows in it, a stand-in or a key with no plan, doesn't wipe the last real reading.)
  if (!l || (!l.windows.length && lastUsage && lastUsage.windows && lastUsage.windows.length)) return null;
  lastUsage = l;
  try {
    fs.writeFileSync(usageFile(), JSON.stringify(l));
  } catch {}
  return l;
}

// ---------- Codex's stream, as the events every engine sends (pure, for tests) ----------
/** A new run's state for eventsOf. */
const newState = () => ({ streamed: new Set(), tools: new Map(), names: [], calls: 0, said: '', soFar: { input: 0, output: 0, cached: 0 } });
const mcpText = (item) => {
  if (item.error && item.error.message) return item.error.message;
  const parts = (item.result && Array.isArray(item.result.content) ? item.result.content : []).filter((p) => p && p.type === 'text').map((p) => p.text);
  return parts.join('\n');
};
const mcpImage = (item) => {
  const p = (item.result && Array.isArray(item.result.content) ? item.result.content : []).find((x) => x && x.type === 'image' && x.data);
  return p ? `data:${p.mimeType || 'image/png'};base64,${p.data}` : null;
};
/** One of Codex's own steps (a command, a file change, a web search) as a tool call: [name, title, input]. */
function ownTool(item) {
  if (item.type === 'commandExecution') return ['shell', 'Run a command', { command: item.command }];
  if (item.type === 'fileChange') return ['edit_files', 'Change files', { files: (item.changes || []).map((c) => c.path) }];
  if (item.type === 'webSearch') return ['web_search', 'Search the web', { query: item.query || '' }];
  if (item.type === 'imageView') return ['view_image', 'Look at a picture', { path: item.path }];
  if (item.type === 'collabAgentToolCall') return [String(item.tool || 'agent'), 'A helper agent', {}];
  if (item.type === 'dynamicToolCall') return [String(item.tool || 'tool'), String(item.tool || 'tool'), item.arguments || {}];
  return null;
}
/**
 * One notification from the app server → the events the window is sent (docs/contracts/stage2.md section 6).
 * `turn/completed` gives `done` only when the turn completed; a failed or interrupted one is the run's outcome.
 */
function eventsOf(st, method, p = {}) {
  const out = [];
  const item = p.item || {};
  if (method === 'item/agentMessage/delta') {
    st.streamed.add(p.itemId);
    out.push({ type: 'text', id: String(p.itemId), delta: String(p.delta || '') });
  } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
    out.push({ type: 'thinking', id: String(p.itemId), delta: String(p.delta || '') });
  } else if (method === 'item/started') {
    if (item.type === 'mcpToolCall') {
      const own = item.server !== 'kea';
      const name = own ? `${item.server}: ${item.tool}` : String(item.tool);
      st.tools.set(item.id, name);
      st.names.push(own ? `mcp__${item.server}__${item.tool}` : name);
      out.push({ type: 'tool', id: item.id, name, title: name.replace(/[_-]+/g, ' '), input: item.arguments || {}, own });
    } else {
      const t = ownTool(item);
      if (t) {
        st.tools.set(item.id, t[0]);
        st.names.push(t[0]);
        out.push({ type: 'tool', id: item.id, name: t[0], title: t[1], input: t[2], own: true });
      }
    }
  } else if (method === 'item/completed') {
    if (item.type === 'agentMessage') {
      if (item.text) st.said = item.text;
      // Not streamed (an older Codex): the finished message.
      if (item.text && !st.streamed.has(item.id)) out.push({ type: 'message', id: item.id, text: item.text });
    } else if (st.tools.has(item.id)) {
      if (item.type === 'mcpToolCall') {
        const image = mcpImage(item);
        out.push({ type: 'tool-result', id: item.id, ok: item.status === 'completed' && !item.error, text: C.short(mcpText(item)), ...(image ? { image } : {}) });
      } else if (item.type === 'commandExecution') out.push({ type: 'tool-result', id: item.id, ok: item.status === 'completed' && (item.exitCode === 0 || item.exitCode == null), text: C.short(item.aggregatedOutput || (item.status === 'declined' ? 'Not run.' : '')) });
      else out.push({ type: 'tool-result', id: item.id, ok: item.status === 'completed' || item.status === undefined, text: item.status === 'declined' ? 'Not done.' : '' });
    }
  } else if (method === 'turn/started') {
    st.inTurn = true;
  } else if (method === 'thread/tokenUsage/updated') {
    // (A conversation carried on first repeats its last call's count, before the turn: that one was counted then.)
    if (!st.inTurn) return out;
    // (`last`: one model call. Codex counts cached tokens inside the input; Kea keeps them apart.)
    const u = (p.tokenUsage && p.tokenUsage.last) || {};
    const cached = Number(u.cachedInputTokens) || 0;
    const n = { input: Math.max(0, (Number(u.inputTokens) || 0) - cached), output: Number(u.outputTokens) || 0, cached };
    st.calls++;
    st.soFar.input += n.input;
    st.soFar.output += n.output;
    st.soFar.cached += n.cached;
    out.push({ type: 'usage', id: `${p.turnId || 'turn'}:${st.calls}`, ...n, context: n.input + n.cached + n.output });
  } else if (method === 'turn/completed') {
    if (p.turn && p.turn.status === 'completed') out.push({ type: 'done', usage: { ...st.soFar }, turns: Math.max(1, st.calls), steps: st.names.length });
  }
  return out;
}

/** What went wrong, from Codex's own error, in words the person can act on; and its kind. */
function explain(err) {
  const info = err && err.codexErrorInfo;
  const text = String((err && err.message) || err || '').trim();
  const kind = info === 'usageLimitExceeded' || info === 'rateLimitExceeded' || /usage limit|rate limit/i.test(text) ? 'limit' : info === 'unauthorized' || /not logged in|sign in|unauthorized|authentication required|\b401\b/i.test(text) ? 'signed_out' : 'failed';
  if (kind === 'signed_out') return { kind, text: 'Codex isn’t signed in. Open a terminal and run “codex login”, then try again. Kea never signs in for you.' };
  if (kind === 'limit') return { kind, text: `You’ve reached your ChatGPT plan’s usage limit for Codex. ${text.slice(0, 300)}` };
  return { kind, text: text.slice(0, 400) || 'Codex stopped without answering.' };
}

// ---------- Codex asking before it acts: the gate answers ----------
/**
 * Answer one request from the app server (pure but for `foreign`, the gate's answer for a tool the engine brings:
 * gate.foreign). Codex's command → as a command in the chat's folder; a file change → by where the files are; another
 * MCP server's tool (the person's own, from their Codex settings) → by its name; Kea's own tools never ask here.
 *   ctx: { chat, cwd, items: Map<itemId, item>, foreign }
 */
async function answer(method, p = {}, ctx) {
  const yes = async (tool, input) => ((await ctx.foreign({ tool, input, chat: ctx.chat, cwd: ctx.cwd || '', off: [], rules: { allow: [], deny: [] } })) || {}).behavior === 'allow';
  if (method === 'item/commandExecution/requestApproval') return { decision: (await yes('Bash', { command: String(p.command || '') })) ? 'accept' : 'decline' };
  if (method === 'item/fileChange/requestApproval') {
    const files = ((ctx.items.get(p.itemId) || {}).changes || []).map((c) => c.path).filter(Boolean);
    // (A change Kea can't see the files of is not waved through.)
    if (!files.length) return { decision: 'decline' };
    for (const f of files) if (!(await yes('Edit', { file_path: f }))) return { decision: 'decline' };
    return { decision: 'accept' };
  }
  if (method === 'mcpServer/elicitation/request') {
    const meta = p._meta && typeof p._meta === 'object' ? p._meta : {};
    const decline = { action: 'decline', content: null, _meta: null };
    if (meta.codex_approval_kind !== 'mcp_tool_call') return decline;
    if (p.serverName === 'kea') return { action: 'accept', content: {}, _meta: null };
    return (await yes(`mcp__${p.serverName}__${meta.tool_name}`, meta.tool_params && typeof meta.tool_params === 'object' ? meta.tool_params : {})) ? { action: 'accept', content: {}, _meta: null } : decline;
  }
  // More access than the run was started with (the network, files elsewhere): not from here.
  if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' };
  // A question of Codex's own for the person: Kea's ask_person is the way to ask; this one gets no answer.
  if (method === 'item/tool/requestUserInput') return { answers: {} };
  // (The older approval requests.)
  if (method === 'execCommandApproval' || method === 'applyPatchApproval') return { decision: 'denied' };
  throw new Error(`Kea doesn’t answer “${method}”.`);
}

// ---------- The app server, as a JSON-RPC peer ----------
/** Start the app server. → { child, request(method, params), notify(method, params), onNote, onRequest, closed: Promise, errText() }. */
function connect(cmd, args, { env, cwd }) {
  const child = spawn(cmd[0], [...cmd.slice(1), ...args], { cwd, env, windowsHide: true });
  let next = 0;
  let errText = '';
  let over = false;
  const waiting = new Map();
  const peer = { child, onNote: () => {}, onRequest: async () => ({}), errText: () => errText };
  const write = (o) => {
    C.log(ID, '>', JSON.stringify(o).slice(0, 2000));
    try {
      if (!over) child.stdin.write(`${JSON.stringify(o)}\n`);
    } catch {}
  };
  peer.request = (method, params) =>
    new Promise((resolve, reject) => {
      if (over) return reject(new Error('Codex has stopped.'));
      const id = ++next;
      waiting.set(id, { resolve, reject });
      write({ id, method, ...(params === undefined ? {} : { params }) });
    });
  peer.notify = (method, params) => write({ method, ...(params === undefined ? {} : { params }) });
  child.stdin.on('error', () => {});
  const flush = C.lines(child.stdout, (l) => {
    C.log(ID, '<', l.slice(0, 2000));
    let m;
    try {
      m = JSON.parse(l);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.method && m.id !== undefined && m.id !== null) {
      // Codex asks Kea something.
      Promise.resolve()
        .then(() => peer.onRequest(m.method, m.params || {}))
        .then(
          (result) => write({ id: m.id, result }),
          (e) => write({ id: m.id, error: { code: -32601, message: String((e && e.message) || e) } })
        );
    } else if (m.method) peer.onNote(m.method, m.params || {});
    else if (m.id !== undefined && waiting.has(m.id)) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w.reject(Object.assign(new Error(String(m.error.message || 'Codex refused the request.')), { rpc: m.error }));
      else w.resolve(m.result || {});
    }
  });
  child.stderr.on('data', (d) => (errText = (errText + d).slice(-4000)));
  peer.closed = C.exited(child, (e) => (errText += e.message)).then((code) => {
    over = true;
    flush();
    for (const w of waiting.values()) w.reject(new Error(errText.trim().split(/\r?\n/).pop() || `Codex exited (${code}).`));
    waiting.clear();
    return code;
  });
  return peer;
}
const HELLO = () => ({ clientInfo: { name: 'kea', title: 'Kea', version: app.getVersion() }, capabilities: null });
/** One short conversation with the app server and nothing else (no thread, no AI request): `fn(peer)`. */
async function ask(fn, ms = 30000) {
  const codex = await find();
  if (!codex) return null;
  const peer = connect(codex, ['app-server'], { env: process.env, cwd: C.runFolder(ID, 'none') });
  const timer = setTimeout(() => C.end(peer.child, true), ms);
  try {
    await peer.request('initialize', HELLO());
    peer.notify('initialized');
    return await fn(peer);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    C.end(peer.child);
  }
}

function ownConnectorsOn() {
  try {
    return require('../settings.cjs').get('ai.codexConnectors', false) === true;
  } catch {
    return false;
  }
}
/**
 * One turn: run `spec` (docs/contracts/stage2.md section 6) and resolve with its Outcome when Codex is done.
 * `emit(ev)`: each normalised event. `id`: the run's id (stop(id) stops it).
 */
async function start(id, spec, emit = () => {}) {
  runs.begin(id);
  const codex = await find();
  if (!codex) return { error: 'Codex isn’t installed. Install it with “npm install -g @openai/codex” in a terminal, run “codex login”, then choose it again.', errorKind: 'signed_out' };
  const cwd = claude().workspaceOf(spec);
  const chat = String(spec.chat || '');
  // (The person's own ChatGPT apps and plug-ins: when the run asks, or, for a chat with all of Kea's tools, when
  // Settings → AI → Advanced "Let Codex chats use my own ChatGPT apps and plug-ins" is on. Off by default.)
  const own = typeof spec.connectors === 'boolean' ? spec.connectors : (spec.tools || 'all') === 'all' && ownConnectorsOn();
  let conn = null;
  if ((spec.tools || 'all') !== 'none') {
    try {
      conn = await control().openRun({ scope: claude().scopeOf(spec), chat, mode: 'lean' });
    } catch (err) {
      return { error: String(err.message || err), errorKind: 'failed' };
    }
  }
  const close = () => conn && conn.close();
  if (runs.cancelledEarly(id)) {
    close();
    return { session: spec.resume || null, stopped: true };
  }
  const started = Date.now();
  let peer;
  try {
    peer = connect(codex, serverArgs(conn, own), { cwd: cwd || C.runFolder(ID, chat), env: { ...process.env, ...(conn ? { KEA_MCP_TOKEN: conn.token } : {}) } });
  } catch (err) {
    close();
    return { error: `Codex couldn’t start: ${err.message}`, errorKind: 'failed' };
  }

  const st = newState();
  const items = new Map(); // item id -> the item, for an approval that names only its id
  let session = spec.resume || null;
  let turnId = null;
  let model = spec.model || '';
  let failure = null; // { message, codexErrorInfo }
  let ended = null; // the turn's last status
  let finishTurn;
  let turnDone;
  // A chat's run takes more messages while it works (spec.followUps): they wait here, and the next turn starts on the
  // same thread in the same app server when the answer under way is done.
  let more = spec.followUps === true ? [] : null;
  let base = { input: 0, output: 0, cached: 0 }; // what the run had used when the turn under way began
  const handle = {
    stopped: false,
    stop() {
      // Ask Codex to stop the turn (it then says so and the run ends); end the program either way.
      if (session && turnId) peer.request('turn/interrupt', { threadId: session, turnId }).catch(() => {});
      setTimeout(() => C.end(peer.child, true), turnId ? 400 : 0);
    }
  };
  runs.set(id, handle);
  if (more)
    sends.set(id, (content) => {
      if (!more || handle.stopped) return false;
      more.push(content);
      return true;
    });

  peer.onNote = (method, p) => {
    if (p.item && p.item.id) items.set(p.item.id, p.item);
    if (method === 'account/rateLimits/updated') {
      const l = noteLimits(p.rateLimits);
      if (l && l.windows.length) emit({ type: 'limits', fiveHour: l.fiveHour, week: l.week, windows: l.windows });
      return;
    }
    if (method === 'error' && p.error && !p.willRetry) failure = p.error;
    // (`done` carries its own answer's usage: a run that took more messages has one for each.)
    for (const e of eventsOf(st, method, p)) emit(e.type === 'done' ? { ...e, usage: { input: e.usage.input - base.input, output: e.usage.output - base.output, cached: e.usage.cached - base.cached } } : e);
    if (method === 'turn/completed') {
      ended = (p.turn && p.turn.status) || 'completed';
      if (p.turn && p.turn.error) failure = p.turn.error;
      finishTurn();
    }
  };
  const tools = () => require('../tools/index.cjs');
  peer.onRequest = (method, p) => answer(method, p, { chat, cwd, items, foreign: (a) => tools().gate.foreign(a) });

  let thrown = null;
  try {
    await peer.request('initialize', HELLO());
    peer.notify('initialized');
    const params = threadParams(spec, cwd, C.runFolder(ID, chat));
    if (!own) {
      // (Their settings are read for the servers' names only. If that fails the run stops here: it never goes on
      // with tools Kea's gate can't see.)
      const off = theirsOff((await peer.request('config/read', { includeLayers: false })).config);
      if (Object.keys(off).length) params.config = off;
    }
    const t = spec.resume ? await peer.request(spec.fork ? 'thread/fork' : 'thread/resume', { threadId: String(spec.resume), ...params }) : await peer.request('thread/start', params);
    session = (t.thread && t.thread.id) || session;
    model = t.model || model;
    emit({ type: 'started', engine: ID, session });
    if (handle.stopped) throw new Error('stopped');
    for (let input = inputOf(spec.content); ; ) {
      turnDone = new Promise((r) => (finishTurn = r));
      ended = null;
      const turn = await peer.request('turn/start', { threadId: session, input, ...(spec.effort && EFFORT.test(String(spec.effort)) ? { effort: String(spec.effort) } : {}) });
      turnId = (turn.turn && turn.turn.id) || null;
      if (handle.stopped) handle.stop();
      await Promise.race([turnDone, peer.closed]);
      if (ended !== 'completed' || handle.stopped || !more || !more.length) break;
      input = inputOf(more.splice(0).flat());
      base = { ...st.soFar };
      turnId = null;
    }
  } catch (e) {
    thrown = e;
  }
  more = null;
  sends.delete(id);
  C.end(peer.child, handle.stopped);
  await peer.closed;
  runs.clear(id, handle);
  close();

  const ms = Date.now() - started;
  const used = { ...st.soFar, cacheWrite: 0 };
  const record = (stop) => C.recordRun(ID, spec, { model, usage: st.soFar, tools: st.names, calls: st.calls, ms, stop });
  if (handle.stopped || ended === 'interrupted') {
    record('stopped');
    emit({ type: 'stopped' });
    return { session, stopped: true };
  }
  if (ended !== 'completed') {
    const why = explain(failure || (thrown && (thrown.rpc || thrown)) || peer.errText().trim().split(/\r?\n/).pop() || 'Codex stopped without answering.');
    record(`error:${why.kind}`);
    emit({ type: 'error', kind: why.kind, message: why.text });
    return { session, error: why.text, errorKind: why.kind };
  }
  record('success');
  return { session, usage: used, turns: Math.max(1, st.calls), steps: st.names.length, text: st.said };
}

/** Stop a run (or one that hasn't started yet). */
const stop = (id) => runs.stop(id);
/** Another message from the person for a run that is still working (spec.followUps). False: it can't take it any more. */
const sends = new Map();
const send = (id, content) => {
  const f = sends.get(id);
  return f ? f(content) : false;
};

/** Whether Codex is installed and signed in (`codex login status`: Kea never reads the sign-in itself). */
async function status() {
  const codex = await find();
  if (!codex) return { installed: false, loggedIn: false, method: '', version: '', help: 'Codex isn’t installed. Install it with “npm install -g @openai/codex” in a terminal.' };
  const [v, a] = await Promise.all([cli.runShort(codex, ['--version']), cli.runShort(codex, ['login', 'status'])]);
  const auth = cli.parseCodexAuth(a.code, a.out);
  return { installed: true, ...auth, version: (/(\d+\.\d+\.\d+)/.exec(v.out) || [])[1] || '', help: auth.loggedIn ? '' : 'Codex isn’t signed in. Open a terminal and run “codex login”. Kea never signs in for you.' };
}
/** The models the person's plan has, with the effort levels each takes: [{ id, name, efforts, effort, isDefault, vision }]. No AI request. */
async function models() {
  const r = await ask((peer) => peer.request('model/list', {}));
  return ((r && r.data) || []).filter((m) => m && !m.hidden).map((m) => ({ id: String(m.id), name: String(m.displayName || m.id), efforts: (m.supportedReasoningEfforts || []).map((e) => String(e.reasoningEffort)), effort: String(m.defaultReasoningEffort || ''), isDefault: !!m.isDefault, vision: (m.inputModalities || []).includes('image') }));
}
/** Read the plan's usage windows now, without a conversation (no AI request). → the reading, or the last one. */
async function refreshUsage() {
  const r = await ask((peer) => peer.request('account/rateLimits/read'));
  if (r && r.rateLimits) noteLimits(r.rateLimits);
  return readUsage();
}

function register() {
  app.on('before-quit', () => runs.stopAll());
}

const capabilities = { followUps: true, toolSearch: false, streamsText: true, subAgents: true, ownFileTools: true, usageWindows: true, perRunMcp: true, asksThroughKea: true, vision: true };

module.exports = { id: ID, capabilities, start, stop, send, usage: () => readUsage(), refreshUsage, status, models, register, find, serverArgs, theirsOff, threadParams, inputOf, limitsOf, eventsOf, newState, answer, explain, _test: { reset: () => (lastUsage = null) } };
