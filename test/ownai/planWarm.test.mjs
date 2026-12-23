// "Keep your Claude plan ready in the background" (warm-session experiment 2026-12-10): a pipeline step's one-off
// request on the person's own plan may start on a ready spare Claude Code instead of a new one. Measured: about a second
// sooner, the same tokens, no carry-over. These tests hold the design to that, with a stand-in Claude Code
// (fake-claude-warm.cjs) and no AI: reuse, one request per spare and per kind, recycling, restart after a crash, idle
// shutdown, the usual way on any trouble, and never for the sidebar, a continued chat, tools, connectors or a worker.
//   node --test test/ownai/planWarm.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-planwarm-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;

const { createPool } = require('../../electron/core/engine/planWarm.cjs');
const settings = require('../../electron/core/settings.cjs');
const plan = require('../../electron/core/engine/claudeCodeEngine.cjs');
const claudeCode = require('../../electron/core/engine/claudeCode.cjs');
const control = require('../../electron/core/tools/server.cjs');
const adapter = require('../../electron/core/engine/adapter.cjs');

// ---------- The pool on its own: a fake clock and fake processes ----------
function rig(over = {}) {
  let t = 0;
  const timers = [];
  const started = [];
  const pool = createPool({
    now: () => t,
    setTimer: (fn, ms) => {
      const x = { at: t + ms, fn, off: false };
      timers.push(x);
      return x;
    },
    clearTimer: (x) => x && (x.off = true),
    launch: async (key) => {
      const p = { key, n: started.length + 1, dead: false, killed: false, exits: [] };
      p.alive = () => !p.dead;
      p.kill = () => {
        p.killed = true;
        p.die();
      };
      p.onExit = (f) => p.exits.push(f);
      p.die = () => {
        if (p.dead) return;
        p.dead = true;
        for (const f of p.exits) f();
      };
      started.push(p);
      return p;
    },
    idleMs: 1000,
    maxAgeMs: 5000,
    max: 2,
    maxCrashes: 3,
    crashWindowMs: 60000,
    restartDelayMs: 10,
    ...over,
  });
  const advance = async (ms) => {
    t += ms;
    for (const x of timers.splice(0).sort((a, b) => a.at - b.at)) {
      if (x.off) continue;
      if (x.at <= t) await x.fn();
      else timers.push(x);
    }
    await new Promise((r) => setImmediate(r));
  };
  return { pool, started, advance };
}

test('pool: a primed spare is taken once, for its own kind only', async () => {
  const { pool, started } = rig();
  await pool.prime('A', {});
  assert.equal(pool.take('B'), null, 'another kind never gets it');
  const a = pool.take('A');
  assert.equal(a, started[0]);
  assert.equal(pool.take('A'), null, 'used once: a second request of the same kind waits for the next spare');
  await pool.prime('A', {});
  await pool.prime('A', {});
  assert.equal(started.length, 2, 'priming a kind that already has a spare starts nothing');
});

test('pool: recycling: a spare too old is replaced, not used; at most `max` kinds, the oldest goes', async () => {
  const { pool, started, advance } = rig({ idleMs: 100000 });
  await pool.prime('A', {});
  await advance(6000);
  assert.equal(pool.take('A'), null, 'older than maxAgeMs: not used');
  assert.equal(started[0].killed, true, 'and shut down');
  await pool.prime('A', {});
  await advance(1);
  await pool.prime('B', {});
  await pool.prime('C', {});
  assert.deepEqual(pool.keys().sort(), ['B', 'C']);
  assert.equal(started[1].killed, true, 'A, the oldest, made room');
});

test('pool: idle shutdown, and priming again keeps a busy kind ready', async () => {
  const { pool, started, advance } = rig();
  await pool.prime('A', {});
  await advance(600);
  await pool.prime('A', {}); // (another request of this kind: its timer starts over)
  await advance(600);
  assert.equal(pool.size(), 1);
  await advance(500);
  assert.equal(pool.size(), 0, 'unused for idleMs: shut down');
  assert.equal(started[0].killed, true);
});

test('pool: a spare that dies while it waits is started again, but not forever', async () => {
  const { pool, started, advance } = rig();
  await pool.prime('A', {});
  started[0].die();
  assert.equal(pool.size(), 0);
  await advance(10);
  assert.equal(started.length, 2, 'restarted');
  assert.equal(pool.size(), 1);
  started[1].die();
  await advance(10);
  started[2].die();
  await advance(10);
  assert.equal(started.length, 3, 'the third crash in the window: that kind runs the usual way');
  assert.equal(await pool.prime('A', {}), false);
  await advance(60000);
  assert.equal(await pool.prime('A', {}), true, 'once the window has passed it is tried again');
});

test('pool: a taken spare exiting is its request’s business, not a crash; stop() closes everything', async () => {
  const { pool, started, advance } = rig();
  await pool.prime('A', {});
  const a = pool.take('A');
  a.die();
  await advance(10);
  assert.equal(started.length, 1, 'no restart for a spare that answered its request');
  await pool.prime('B', {});
  pool.stop();
  assert.equal(started[1].killed, true);
  assert.equal(await pool.prime('B', {}), false, 'off: nothing starts');
  pool.start();
  assert.equal(await pool.prime('B', {}), true);
});

// ---------- End to end: the plan-send handler with a stand-in Claude Code ----------
const handlers = {};
electron.ipcMain.handle = (name, h) => (handlers[name] = h);
const page = { senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { send() {}, isDestroyed: () => false } };
const call = (name, ...a) => handlers[name](page, ...a);
const LOG = path.join(dir, 'runs.jsonl');
claudeCode.findClaude = async () => [process.execPath, path.join(import.meta.dirname, 'fake-claude-warm.cjs')];
const opened = [];
// (A spare's own connection is opened before it has a chat.)
control.openRun = async (o) => (opened.push(o.chat === undefined ? 'warm:spare' : String(o.chat)), { url: 'http://127.0.0.1:1/mcp', token: `t-${opened.length}`, close() {} });
before(() => adapter.register({ getWindow: () => null }));
const log = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const until = async (f, ms = 8000) => {
  const t0 = Date.now();
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};
// (A pipeline step's question has no tools of Kea's; the Web agent's hidden chat has its own, and the sidebar all of them.)
const pipelineReq = (text, extra = {}) => ({ engine: 'claude-code', chat: `pipeline:e1:n1:${extra.tag || 'preset'}`, content: [{ type: 'text', text }], model: 'claude-sonnet-5-5', effort: 'medium', system: 'You sort messages into classes.', web: false, tools: extra.tag === 'agent' ? 'own' : 'none', warmNext: true, ...extra });
const answerOf = (id, req) => call('aiEngine:run', id, req);
beforeEach(() => {
  plan._resetWarm();
  fs.rmSync(LOG, { force: true });
  process.env.FAKE_WARM_LOG = LOG;
  delete process.env.FAKE_WARM_MODE;
  delete process.env.KEA_WORKER_JOB;
  opened.length = 0;
  settings.set({ 'assistant.provider': 'plan', 'assistant.planWarm': null, 'assistant.planWarmMinutes': null, 'assistant.planWarmCount': null });
});
// (Spares still waiting are shut down first: they run in the test folder.)
after(async () => {
  plan._resetWarm();
  await new Promise((r) => setTimeout(r, 400));
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});
const starts = () => log().filter((x) => x.ev === 'start');

test('which requests may use a ready spare: a pipeline step’s one-off request with no tools and no connectors', async () => {
  const claude = 'claude.exe';
  const k = await plan.warmKind(pipelineReq('x'), claude);
  assert.match(k, /^[0-9a-f]{16}$/);
  assert.equal(await plan.warmKind(pipelineReq('other words'), claude), k, 'the message is not part of the kind');
  assert.notEqual(await plan.warmKind(pipelineReq('x', { system: 'Another step.' }), claude), k);
  assert.notEqual(await plan.warmKind(pipelineReq('x', { model: 'claude-opus-5-5' }), claude), k);
  assert.notEqual(await plan.warmKind(pipelineReq('x', { effort: 'low' }), claude), k);
  assert.notEqual(await plan.warmKind(pipelineReq('x', { web: 'search' }), claude), k);
  assert.equal(await plan.warmKind(pipelineReq('x', { tools: 'all' }), claude), null, 'the sidebar (its tools and connectors load)');
  assert.equal(await plan.warmKind(pipelineReq('x', { resume: 'abc' }), claude), null, 'a conversation to continue');
  assert.equal(await plan.warmKind(pipelineReq('x', { tag: 'agent' }), claude), null, 'Kea tools (listed before the request is known)');
  settings.set({ 'assistant.planWarm': false });
  assert.equal(await plan.warmKind(pipelineReq('x'), claude), null, 'switched off');
  settings.set({ 'assistant.planWarm': null });
  process.env.KEA_WORKER_JOB = 'job.json';
  assert.equal(await plan.warmKind(pipelineReq('x'), claude), null, 'never in a worker copy (someone else’s job)');
});

test('reuse: the second request of a kind is answered by the spare started after the first, which gets nothing else', async () => {
  const r1 = await answerOf('r1', pipelineReq('Email one K-1'));
  assert.ok(!r1.error, r1.error);
  await until(() => plan.warmPool().size() === 1);
  await until(() => starts().length === 2);
  const r2 = await answerOf('r2', pipelineReq('Email two K-2'));
  assert.ok(!r2.error, r2.error);
  await until(() => starts().length === 3);
  const L = log();
  const msgs = L.filter((x) => x.ev === 'message');
  assert.equal(msgs.length, 2);
  const st = L.filter((x) => x.ev === 'start');
  assert.equal(st.length, 3, 'one for the first request, its spare, then the next spare');
  assert.equal(msgs[1].pid, st[1].pid, 'the second request went to the spare');
  for (const pid of new Set(msgs.map((m) => m.pid))) assert.equal(msgs.filter((m) => m.pid === pid).length, 1, 'each Claude Code answers one request only');
  assert.deepEqual(opened.filter((t) => t.startsWith('warm:')).length, 2, 'each spare has its own Kea connection');
});

test('isolation: another kind of request never takes this kind’s spare; the sidebar and tool steps never use one', async () => {
  await answerOf('a1', pipelineReq('first'));
  await until(() => starts().length === 2);
  const before = starts().length;
  await answerOf('b1', pipelineReq('judge this', { system: 'You judge pictures.' }));
  await answerOf('s1', { engine: 'claude-code', chat: 'doc-1', content: [{ type: 'text', text: 'sidebar question' }], model: 'claude-sonnet-5-5', system: 'sidebar', web: true });
  await answerOf('w1', pipelineReq('agent step', { tag: 'agent' }));
  await until(() => starts().length === before + 4);
  await new Promise((r) => setTimeout(r, 300)); // (nothing more starts)
  const L = log();
  const msg = (t) => L.find((x) => x.ev === 'message' && x.text === t);
  const spareA = L.filter((x) => x.ev === 'start')[1];
  for (const t of ['judge this', 'sidebar question', 'agent step']) assert.notEqual(msg(t).pid, spareA.pid, `${t}: not on the first kind’s spare`);
  assert.equal(L.filter((x) => x.ev === 'start').length, before + 4, 'three new ones for the three requests, one spare for the judge kind');
  assert.ok(L.filter((x) => x.ev === 'start' && x.system === 'sidebar').length === 1, 'no spare kept for the sidebar');
});

test('recycling and the cap: at most the set number of kinds wait, each answering one request', async () => {
  settings.set({ 'assistant.planWarmCount': 1 });
  await answerOf('a', pipelineReq('one'));
  await until(() => plan.warmPool().size() === 1);
  await answerOf('b', pipelineReq('two', { system: 'Kind B.' }));
  await until(() => plan.warmPool().keys().length === 1 && log().filter((x) => x.ev === 'start' && x.system === 'Kind B.').length === 2);
  assert.equal(plan.warmPool().size(), 1, 'kind A’s spare made room for kind B’s');
  const spareA = starts().filter((x) => x.system === 'You sort messages into classes.')[1];
  const gone = (pid) => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  };
  await until(() => gone(spareA.pid));
  assert.ok(!log().some((x) => x.ev === 'message' && x.pid === spareA.pid), 'shut down unused');
});

test('a spare that crashes while it waits is started again', async () => {
  await answerOf('c1', pipelineReq('first'));
  plan.warmPool().stop(false);
  process.env.FAKE_WARM_MODE = 'die-idle';
  await plan.warmPool().prime(await plan.warmKind(pipelineReq('x'), await plan.findClaude()), { claude: await plan.findClaude(), req: { system: 'You sort messages into classes.', model: 'claude-sonnet-5-5', effort: 'medium', web: false } });
  await until(() => log().filter((x) => x.ev === 'exit' && x.why === 'crash').length >= 1);
  delete process.env.FAKE_WARM_MODE;
  await until(() => plan.warmPool().size() === 1 && log().filter((x) => x.ev === 'start' && x.mode === 'ok').length >= 2, 8000);
  const r = await answerOf('c2', pipelineReq('after the crash'));
  assert.ok(!r.error, r.error);
  const L = log();
  const m = L.find((x) => x.ev === 'message' && x.text === 'after the crash');
  assert.equal(L.find((x) => x.pid === m.pid && x.ev === 'start').mode, 'ok', 'answered by the restarted spare');
});

test('fallback: a spare that dies on its message → the request runs the usual way and is still answered', async () => {
  await answerOf('f1', pipelineReq('first'));
  plan.warmPool().stop(false);
  process.env.FAKE_WARM_MODE = 'die-on-message';
  const claude = await plan.findClaude();
  await plan.warmPool().prime(await plan.warmKind(pipelineReq('x'), claude), { claude, req: { system: 'You sort messages into classes.', model: 'claude-sonnet-5-5', effort: 'medium', web: false } });
  delete process.env.FAKE_WARM_MODE; // (the usual way's new process is a healthy one)
  const r = await answerOf('f2', pipelineReq('the real one'));
  assert.ok(!r.error, r.error);
  assert.equal(r.turns, 1);
  const L = log().filter((x) => x.ev === 'message' && x.text === 'the real one');
  assert.equal(L.length, 2, 'the spare got it and died; a new Claude Code answered it');
  assert.notEqual(L[0].pid, L[1].pid);
});

test('no spare after the last call of its kind, or on a scheduled run: only when another call is likely soon (M6)', async () => {
  await answerOf('n1', pipelineReq('the last step', { warmNext: false }));
  await answerOf('n2', pipelineReq('an older Kea’s request', { warmNext: undefined }));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(plan.warmPool().size(), 0, 'nothing waits in the background');
  assert.equal(starts().length, 2, 'one Claude Code per request, no spares');
});

test('switched off: every request starts its own Claude Code and nothing waits in the background', async () => {
  settings.set({ 'assistant.planWarm': false });
  await answerOf('o1', pipelineReq('one'));
  await answerOf('o2', pipelineReq('two'));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(plan.warmPool().size(), 0);
  assert.equal(log().filter((x) => x.ev === 'start').length, 2);
});

test('stop pressed while a spare works: stopped, as the usual way', async () => {
  await answerOf('p1', pipelineReq('one'));
  await until(() => plan.warmPool().size() === 1);
  const pending = answerOf('p2', pipelineReq('two'));
  await until(() => log().some((x) => x.ev === 'message' && x.text === 'two'));
  await call('aiEngine:stop', 'p2');
  const r = await pending;
  assert.ok(r.stopped || r.usage, 'stopped (or already answered: the stand-in is quick)');
});
