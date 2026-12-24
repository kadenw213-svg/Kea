// Kea's tools, as the rest of the main process uses them: the one registry, the one gate, and how a call is run.
// The tool server (server.cjs) lists and calls through here for every engine; so does the window's own loop
// (IPC 'tools:*'). (docs/contracts/stage2.md.)
//
//   list(scope, { mode })              the records a chat is offered ("full" or "lean")
//   call(scope, name, input, { chat }) run one through the gate → { ok, text, image? }
//   find(scope, query)                 search them
'use strict';
const crypto = require('crypto');
const { createRegistry, plain, FIND, USE, tokensOf } = require('./registry.cjs');
const { createGate, classify } = require('./gate.cjs');
const windowHost = require('./windowHost.cjs');

let deps = { getWindow: () => null, log: () => {} };
const asks = new Map(); // askId -> { resolve, timer, sender }
// Waits for the person that answered "not yet": chat, tool and input -> { callId, chat, p } (see call()).
const held = new Map();
const STILL_WAITING = 'The person hasn’t answered yet; it is still open in the chat. Nothing is wrong: make the same call again, with the same input, to keep waiting.';
let personWaitMs = 4 * 60000;
const running = new Map(); // callId -> { chat, scope }
const ASK_MS = 25 * 60_000;

/** The gate's question, shown in the chat it is about. null: no one to ask (no window, a hidden chat, no answer). */
function ask({ chat, effect, what, where }) {
  const w = deps.getWindow();
  if (!w || w.isDestroyed() || !windowHost.isReady()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const askId = crypto.randomUUID();
    const timer = setTimeout(() => {
      asks.delete(askId);
      resolve(null);
    }, ASK_MS);
    asks.set(askId, { resolve, timer, sender: w.webContents });
    w.webContents.send('tools:ask', { askId, chat, effect, what, where });
  });
}

// What the person typed last in each chat, themselves (the window says so with 'tools:said'; '' for a message Kea
// sent on its own: a button, a pipeline step). A public action that message clearly asked for runs without a question.
const said = new Map();
const noteSaid = (chat, text) => {
  const c = String(chat || '');
  if (!c) return;
  if (text) said.set(c, String(text).slice(0, 8000));
  else said.delete(c);
  if (said.size > 500) said.delete(said.keys().next().value);
};

// A background job's own chat ("job:<id>", core/jobs): its questions are asked in the chat that started it, and what
// the person said there when they set it going counts as asked for.
let jobChats = { parentOf: () => '', saidFor: () => '', titleOf: () => '' };
const setJobs = (j) => (jobChats = { ...jobChats, ...j });
// Who is told about every call (the run log): { call?({ chat, record, input, out, ms, asked, undo }), foreign?(e), touch?(chat, files) }.
let watcher = {};
const watch = (w) => (watcher = w || {});

let askFn = ask;
// Stage 11 (docs/contracts/stage11.md, section 6): a playbook's reply job has its own rules for what goes out
// (`route`), and a public action nobody is there to approve waits in the outbox (`park`). Both are set by
// core/brain/index.cjs; the outbox runs what the person approved with a pass only it can get (passFor).
let routing = { route: null, park: null };
const setRouting = (r) => (routing = { ...routing, ...r });
const passes = new Set();
const passFor = () => {
  const p = crypto.randomUUID();
  passes.add(p);
  return p;
};
// The connections' limits (connect/caps.cjs main(), set in register(); tests hand one in with _test.setCaps).
let caps = null;
const limitsOf = (need) => (caps ? caps.get(need) : null);
const gate = createGate({
  ask: (q) => {
    const parent = jobChats.parentOf(q.chat);
    return askFn(parent ? { ...q, chat: parent, what: `${q.what} (the background job “${jobChats.titleOf(q.chat)}”)` } : q);
  },
  personSaid: (chat) => said.get(chat) || jobChats.saidFor(chat) || '',
  // (What each connection may do and may spend: connect/caps.cjs.)
  limits: (need) => limitsOf(need),
  touch: (chat, files) => watcher.touch?.(chat, files),
  onForeign: (e) => watcher.foreign?.(e),
  route: (a) => (routing.route ? routing.route(a) : null),
  park: (a) => (routing.park ? routing.park(a) : null)
});
const registry = createRegistry({
  // (A run with no Kea tools at all never wakes the window.)
  // (A connection's tool comes from the window with whether it changes anything; how public that change is, by its name.)
  window: async (scope) =>
    (((await windowHost.request('list', { scope })) || {}).tools || []).map((t) => (t && t.effect === 'by-name' ? { ...t, effect: classify(t.id) === 'read' ? 'write-external' : classify(t.id) } : t)),
  onError: (owner, e) => deps.log('tools', `the ${owner} tools couldn’t be listed:`, String(e?.message || e))
});

/** Checks an input against its schema's top level: required fields there, and the right basic types. */
function invalid(record, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'The input wasn’t an object.';
  const schema = record.input_schema || {};
  for (const r of schema.required || []) if (input[r] === undefined) return `Missing “${r}”.`;
  for (const [k, spec] of Object.entries(schema.properties || {})) {
    const v = input[k];
    if (v === undefined || !spec || !spec.type) continue;
    const types = Array.isArray(spec.type) ? spec.type : [spec.type];
    const is = (t) => (t === 'null' ? v === null : t === 'array' ? Array.isArray(v) : t === 'integer' ? Number.isInteger(v) : t === 'number' ? typeof v === 'number' : t === 'object' ? typeof v === 'object' && v !== null && !Array.isArray(v) : typeof v === t);
    if (!types.some(is)) return `“${k}” should be ${types.map((t) => (t === 'integer' ? 'a whole number' : t === 'null' ? 'null' : `a ${t}`)).join(' or ')}.`;
  }
  return null;
}

const list = (scope = {}, opts = {}) => registry.list(scope, opts);
const find = (scope = {}, query = '', opts = {}) => registry.find(scope, query, opts);

/**
 * Run one tool for a scope, through the gate. Never throws: → { ok, text, image? }.
 * `chat`: the chat a question would be asked in (none: an unattended run). `callId`: to stop it with stop().
 */
async function call(scope = {}, name, input, { chat = '', callId = crypto.randomUUID(), pass = '' } = {}) {
  // (A pass is used once, and only the outbox has one: never from the window or a tool.)
  const approved = !!pass && passes.delete(pass);
  const started = Date.now();
  const args = input && typeof input === 'object' ? input : {};
  let record = null;
  let asked = false;
  const done = (out) => {
    const o = { ok: !!out.ok, text: String(out.text ?? (out.ok ? 'Done.' : 'Failed.')), ...(out.image ? { image: out.image } : {}) };
    gate.note({ chat, tool: String(name || ''), source: record?.source, host: record?.host, effect: record?.effect, ok: o.ok, ms: Date.now() - started, inBytes: JSON.stringify(args).length, outBytes: o.text.length + (o.image ? String(o.image.dataUrl || '').length : 0), asked });
    // (The run log's step. `undo`: what the tool says its undo tool needs to take this call back; never sent to the AI.)
    if (record) {
      try {
        watcher.call?.({ chat: chat || scope.chat || scope.tab || '', record, input: args, out: o, ms: Date.now() - started, asked, undo: o.ok && record.undo ? { tool: record.undo, input: out.undo && typeof out.undo === 'object' ? out.undo : null } : null });
      } catch {}
    }
    return o;
  };
  try {
    record = await registry.get(scope, String(name || ''));
    if (!record) return done({ ok: false, text: `There’s no tool called ${name} here.${(await registry.get(scope, FIND)) ? ` ${FIND} searches the tools there are.` : ''}` });
    const bad = invalid(record, args);
    if (bad) return done({ ok: false, text: `INVALID_INPUT: ${bad}` });
    const verdict = await gate.check({ record, input: args, chat, scope, approved });
    asked = verdict.asked;
    if (!verdict.allow) return done({ ok: false, text: verdict.text });
    const approve = async (a) => {
      asked = true;
      return gate.approve({ chat, effect: a?.effect === 'spends-money' ? 'spends-money' : 'public', what: a?.what, where: a?.where });
    };
    if (record.host === 'main' || record.host === 'sandbox') {
      const out = await record.run(args, { scope, chat, approve, call: (n, i, s) => call(s || scope, n, i, { chat }), find: (q, s) => find(s || scope, q), list: (s, o) => list(s || scope, o) });
      // (What a call that spends money cost: what the tool said it spent, else the most it says a call costs. Counted
      // against its connection's cap also when the call failed after spending.)
      if (record.effect === 'spends-money' && caps) {
        const said = out && typeof out === 'object' && out.spent != null && Number.isFinite(Number(out.spent)) ? Number(out.spent) : null;
        const usd = said !== null ? said : out && typeof out === 'object' && out.ok === false ? 0 : Number(record.cost) || 0;
        if (usd > 0) for (const n of record.needs) caps.spend(n, usd, record.id);
      }
      return done(out && typeof out === 'object' ? { ok: out.ok !== false, text: out.text, image: out.image, undo: out.undo } : { ok: true, text: String(out ?? 'Done.') });
    }
    if (record.host === 'window') {
      // (ask_person, a sign-in card, a hand-over to the person: the wait is the person's, not a stuck tool. But an
      // engine ends a tool call that stays silent too long (Claude Code: about 300 seconds, whatever its timeout is set
      // to), so the wait answers "not yet" before that and the same call made again goes on waiting for the same card.)
      const person = record.tags.includes('person');
      const key = person ? `${chat}\n${record.id}\n${JSON.stringify(args)}` : '';
      let h = key ? held.get(key) : null;
      if (!h) {
        running.set(callId, { chat, approve });
        h = {
          callId,
          chat,
          p: windowHost
            .request('call', { callId, scope, name: record.id, input: args, chat }, { waitsForPerson: person })
            .then((v) => ({ v }), (e) => ({ e }))
            .finally(() => running.delete(callId))
        };
        if (key) held.set(key, h);
      }
      let timer;
      const r = await Promise.race([h.p, ...(key ? [new Promise((res) => (timer = setTimeout(() => res(null), personWaitMs)))] : [])]);
      clearTimeout(timer);
      if (!r) return done({ ok: true, text: STILL_WAITING });
      if (key && held.get(key) === h) held.delete(key);
      if (r.e) throw r.e;
      return done(r.v || { ok: false, text: 'The editor gave no answer.' });
    }
    return done({ ok: false, text: `“${record.id}” runs in a ${record.host} host, which this Kea doesn’t have yet.` });
  } catch (e) {
    return done({ ok: false, text: String((e && e.message) || e) });
  }
}

/** Stop a call that is running in the window. */
const stop = (callId) => windowHost.stop(callId);
/** A chat's run ended: a question to the person that nothing waits for any more is closed in the window. */
function release(chat) {
  for (const [key, h] of held) {
    if (h.chat !== chat) continue;
    held.delete(key);
    windowHost.stop(h.callId);
  }
}

/** The families that run in the main process (builtin/families.cjs). */
function addBuiltins() {
  for (const family of require('./builtin/families.cjs')) registry.add(family.owner, family.records, family.defaults);
}

function register(ipcMain, o) {
  deps = { ...deps, ...o };
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  windowHost.register(ipcMain, { getWindow: deps.getWindow, wakeWindow: deps.wakeWindow });
  addBuiltins();
  caps = require('../connect/caps.cjs').main();
  require('../engine/adapter.cjs').hook({ after: (_id, spec) => release(String((spec && spec.chat) || '')) });

  handleApp(ipcMain, 'tools:list', async (_e, scope, opts) => (await list(scope || {}, opts || {})).map(plain));
  handleApp(ipcMain, 'tools:find', async (_e, scope, query) => (await find(scope || {}, String(query || ''))).map(plain));
  handleApp(ipcMain, 'tools:call', (_e, scope, name, input, opts) => call(scope || {}, name, input, { chat: String(opts?.chat || ''), ...(opts?.call ? { callId: String(opts.call) } : {}) }));
  handleApp(ipcMain, 'tools:stop', (_e, callId) => (stop(String(callId || '')), true));
  handleApp(ipcMain, 'tools:stats', (_e, chat, since) => gate.stats(String(chat || ''), Number(since) || 0));
  // A window tool asking the gate about a stronger effect than its record says, mid-run.
  handleApp(ipcMain, 'tools:approve', async (_e, callId, a) => {
    const r = running.get(String(callId || ''));
    if (!r) return { allow: false };
    return { allow: await r.approve(a || {}) };
  });
  ipcMain.on('tools:said', (e, msg) => {
    const w = deps.getWindow();
    // (Only Kea's own window: a page Kea shows can't say what the person asked for.)
    if (!w || w.isDestroyed() || e.sender !== w.webContents || !msg) return;
    noteSaid(msg.chat, typeof msg.text === 'string' ? msg.text : '');
  });
  ipcMain.on('tools:answer', (e, msg) => {
    const a = asks.get(msg && msg.askId);
    if (!a || e.sender !== a.sender) return;
    asks.delete(msg.askId);
    clearTimeout(a.timer);
    // (allow: true or false; null when the chat has no one in it, a pipeline step's hidden chat.)
    a.resolve(msg.allow === true ? true : msg.allow === false ? false : null);
  });
}

module.exports = { register, registry, gate, list, find, call, stop, release, tokensOf, windowHost, FIND, USE, noteSaid, setJobs, setRouting, passFor, watch, said: (chat) => said.get(String(chat || '')) || '', _test: { setPersonWait: (ms) => (personWaitMs = ms), invalid, ask, addBuiltins, setAsk: (fn) => (askFn = fn), setCaps: (c) => (caps = c), approveFor: (callId, a) => running.get(callId).approve(a), setDeps: (o) => (deps = { ...deps, ...o }) } };
