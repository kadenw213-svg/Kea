// Kea Plus in Kea: the own-AI gate's rules (electron/plusCore.cjs), only Stripe's own pages opened, waiting for a payment
// (stops when Plus is on, after 15 minutes, or when cancelled), and electron/plus.cjs against a stand-in Kea account
// server that sells Plus the way the contract says (GET /v1/plus, POST /v1/plus/checkout and /portal, /v1/me plus,
// "plus" in /v1/health features). No real server, payment or account is used.
//   node --test test/plus/plus.test.mjs
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-plus-'));

// (Electron isn't here: anything that asks for it gets a stand-in. plus.cjs takes its real helpers through deps.)
const handlers = new Map(); // ipcMain.handle(name, fn), for the IPC tests
const load = Module._load;
Module._load = function (req, parent, ...rest) {
  if (req === 'electron') return { app: { getPath: () => dir, on() {} }, ipcMain: { handle: (name, fn) => void handlers.set(name, fn) }, shell: { openExternal() {} }, BrowserWindow: { getAllWindows: () => [] } };
  return load.call(this, req, parent, ...rest);
};
const C = require('../../electron/plusCore.cjs');
const plus = require('../../electron/plus.cjs');
const O = require('../../electron/ownAi.cjs');

const DAY = 86400_000;
const ME = { id: 'acc-sam', owner: false };

// ---------- The rules ----------
test('gate: active, cached active while offline, server says canceled, old server, signed out, owner, worker', () => {
  const active = C.fromPlusAnswer(ME.id, { available: true, price: '$5 a month', plus: { active: true, status: 'active', renews: '2027-01-07T00:00:00Z' } });
  assert.deepEqual(C.gate({ signedIn: true, account: ME, cache: active }), { allowed: true, why: 'active' });
  assert.equal(active.renews, Date.parse('2027-01-07T00:00:00Z'));
  // Honor system: the gate never asks the network; a cached "active" is what counts while offline.
  assert.equal(C.gate({ signedIn: true, account: ME, cache: active }).allowed, true);
  const canceled = C.fromPlusAnswer(ME.id, { available: true, plus: { active: false, status: 'canceled', endsAt: Date.now() - DAY } });
  assert.deepEqual(C.gate({ signedIn: true, account: ME, cache: canceled }), { allowed: false, why: 'notActive' });
  // Canceled but paid to the end of the month: the server still says active.
  assert.equal(C.gate({ signedIn: true, account: ME, cache: C.fromPlusAnswer(ME.id, { plus: { active: true, status: 'canceled', endsAt: Date.now() + DAY } }) }).allowed, true);
  assert.deepEqual(C.gate({ signedIn: true, account: ME, cache: C.noFeature(ME.id) }), { allowed: true, why: 'oldServer' });
  // A server that sells Plus but says it can't yet (available: false): nobody is cut off either.
  assert.deepEqual(C.gate({ signedIn: true, account: ME, cache: C.fromPlusAnswer(ME.id, { available: false, plus: { active: false, status: 'none' } }) }), { allowed: true, why: 'notSold' });
  assert.deepEqual(C.gate({ signedIn: false, account: ME, cache: active }), { allowed: false, why: 'signedOut' });
  assert.deepEqual(C.gate({ signedIn: true, account: null, cache: active }), { allowed: false, why: 'signedOut' });
  assert.deepEqual(C.gate({ signedIn: true, account: { id: 'owner', owner: true }, cache: null }), { allowed: true, why: 'owner' });
  assert.deepEqual(C.gate({ signedIn: true, account: ME, cache: C.fromPlusAnswer(ME.id, { plus: { status: 'owner' } }) }), { allowed: true, why: 'owner' });
  assert.deepEqual(C.gate({ worker: true }), { allowed: true, why: 'worker' });
  assert.deepEqual(C.gate({ signedIn: true, account: ME, cache: null }), { allowed: false, why: 'unknown' });
  // Another account's answer never counts for this one.
  assert.deepEqual(C.gate({ signedIn: true, account: { id: 'acc-other' }, cache: active }), { allowed: false, why: 'unknown' });
  for (const status of ['past_due', 'trialing']) assert.equal(C.gate({ signedIn: true, account: ME, cache: C.fromPlusAnswer(ME.id, { plus: { active: true, status } }) }).allowed, true, status);
  assert.equal(C.gate({ signedIn: true, account: ME, cache: C.fromPlusAnswer(ME.id, { plus: { active: false, status: 'none' } }) }).allowed, false);
});

test('/v1/me: a plus object updates what Kea kept; an older server’s /v1/me changes nothing', () => {
  const prev = C.fromPlusAnswer(ME.id, { available: true, price: '$5 a month', plus: { active: false, status: 'none' } });
  const next = C.fromMe(prev, ME.id, { account: { id: ME.id }, plus: { active: true, status: 'active', renews: 1_900_000_000 } });
  assert.equal(next.active, true);
  assert.equal(next.price, '$5 a month', 'the price stays');
  assert.equal(next.renews, 1_900_000_000_000, 'seconds become ms');
  assert.equal(C.fromMe(prev, ME.id, { account: { id: ME.id } }), prev);
});

test('only Stripe’s own https pages are opened: checkout.stripe.com to pay, billing.stripe.com to manage', () => {
  assert.equal(C.stripeUrl('https://checkout.stripe.com/c/pay/cs_test_a1#fid', 'checkout'), 'https://checkout.stripe.com/c/pay/cs_test_a1#fid');
  assert.equal(C.stripeUrl('https://billing.stripe.com/p/session/test_123', 'portal'), 'https://billing.stripe.com/p/session/test_123');
  for (const bad of [
    'http://checkout.stripe.com/c/pay/x',
    'https://checkout.stripe.com.evil.example/c/pay/x',
    'https://evil.example/?u=https://checkout.stripe.com/',
    'https://user:pw@checkout.stripe.com/c/pay/x',
    'https://checkout.stripe.com:8443/c/pay/x',
    'https://billing.stripe.com/p/session/x',
    'javascript:alert(1)',
    'file:///C:/Windows/system32/calc.exe',
    '',
    null,
    42,
  ])
    assert.equal(C.stripeUrl(bad, 'checkout'), null, String(bad));
  assert.equal(C.stripeUrl('https://checkout.stripe.com/c/pay/x', 'portal'), null, 'a checkout page is not the billing page');
  assert.equal(C.stripeUrl('https://checkout.stripe.com/x', 'other'), null);
});

/** A clock and timers the test moves by hand. */
function fakeClock() {
  let t = 1_000_000;
  const q = new Map();
  let n = 0;
  return {
    now: () => t,
    timers: { set: (fn, ms) => (q.set(++n, { fn, at: t + ms }), n), clear: (id) => q.delete(id) },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...q.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        q.delete(next[0]);
        t = next[1].at;
        await next[1].fn();
        await new Promise((r) => setImmediate(r));
      }
      t = end;
    },
    pending: () => q.size,
  };
}

test('waiting for a payment: checks every few seconds, stops when Plus is on', async () => {
  const clock = fakeClock();
  let checks = 0;
  let on = false;
  const ends = [];
  const w = C.makeWaiter({ every: 4000, limit: 15 * 60_000, now: clock.now, timers: clock.timers, check: async () => (checks++, on), onEnd: (why) => ends.push(why) });
  await clock.advance(12_000);
  assert.equal(checks, 3);
  on = true;
  await clock.advance(4000);
  assert.deepEqual(ends, ['active']);
  await clock.advance(60_000);
  assert.equal(checks, 4, 'no more checks after it ended');
  assert.equal(clock.pending(), 0);
});

test('waiting for a payment: stops after 15 minutes, or when the person cancels; focus checks at once', async () => {
  const clock = fakeClock();
  let checks = 0;
  const ends = [];
  const w = C.makeWaiter({ every: 4000, limit: 15 * 60_000, now: clock.now, timers: clock.timers, check: async () => (checks++, false), onEnd: (why) => ends.push(why) });
  assert.equal(w.until - w.startedAt, 15 * 60_000);
  await clock.advance(15 * 60_000 + 10_000);
  assert.deepEqual(ends, ['timeout']);
  assert.ok(checks >= 220 && checks <= 225, `about one check every 4 s (${checks})`);
  assert.equal(clock.pending(), 0);

  const c2 = fakeClock();
  let n2 = 0;
  const e2 = [];
  const w2 = C.makeWaiter({ every: 4000, now: c2.now, timers: c2.timers, check: async () => (n2++, false), onEnd: (why) => e2.push(why) });
  w2.nudge();
  await new Promise((r) => setImmediate(r));
  assert.equal(n2, 1, 'the window got focus back: checked at once');
  w2.cancel();
  w2.cancel();
  assert.deepEqual(e2, ['cancelled']);
  await c2.advance(60_000);
  assert.equal(n2, 1);
});

// ---------- plus.cjs against a stand-in Kea account server ----------
const server = {
  up: true,
  features: ['google', 'plus'],
  available: true,
  plus: { active: false, status: 'none', since: null, renews: null, endsAt: null },
  checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_kea',
  portalUrl: 'https://billing.stripe.com/p/session/test_kea',
  checkoutStatus: 200,
  calls: [],
};
let srv;
let base = '';
function handle(method, p, sent) {
  if (p === '/v1/health') return [200, { ok: true, service: 'keac', features: server.features }];
  if (p.startsWith('/v1/owner/plus')) return ownerHandle(method, p, sent);
  if (!server.features.includes('plus')) return [404, { error: 'Not found.' }];
  if (method === 'GET' && p === '/v1/plus') return [200, { available: server.available, price: '$5 a month', plus: server.plus }];
  if (method === 'POST' && p === '/v1/plus/checkout') {
    if (server.plus.active) return [409, { error: 'Kea Plus is already on.', alreadyPlus: true }];
    if (!server.available || server.checkoutStatus === 503) return [503, { error: 'Kea Plus isn’t available yet.' }];
    return [200, { url: server.checkoutUrl }];
  }
  if (method === 'POST' && p === '/v1/plus/portal') return [200, { url: server.portalUrl }];
  return [404, { error: 'Not found.' }];
}
before(async () => {
  srv = http.createServer(async (req, res) => {
    server.calls.push(`${req.method} ${req.url}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let sent = null;
    try {
      sent = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    } catch {}
    const [status, body] = handle(req.method, req.url, sent);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => {
  srv?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// The signed-in account (hub.cjs's cached() and signedIn()), and requests that go to the stand-in like hub.cjs req().
const who = { token: 'tok', account: { id: ME.id, email: 'sam@example.com', owner: false } };
async function req(method, p, body) {
  if (!server.up) throw Object.assign(new Error('Can’t reach the Kea account server right now.'), { status: 0 });
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, data });
  return data;
}
let unreachable = false;
const opened = [];
const sent = [];
let clock;
const D = plus._test.deps;
Object.assign(D, {
  hub: () => ({ signedIn: () => !!who.token, cached: () => (who.token ? who.account : null), req }),
  features: async () => {
    try {
      const h = await req('GET', '/v1/health');
      unreachable = false;
      return h.features;
    } catch {
      unreachable = true;
      return [];
    }
  },
  unreachable: () => unreachable,
  file: () => path.join(dir, 'plus.json'),
  open: async (url) => void opened.push(url),
  broadcast: (s) => void sent.push(s),
  claudePlan: () => true,
  worker: () => false,
});
O._test.setGate(null); // (the real gate: plus.cjs)

beforeEach(() => {
  plus._test.reset();
  fs.rmSync(path.join(dir, 'plus.json'), { force: true });
  Object.assign(server, { up: true, features: ['google', 'plus'], available: true, plus: { active: false, status: 'none' }, checkoutStatus: 200, calls: [] });
  who.token = 'tok';
  who.account = { id: ME.id, email: 'sam@example.com', owner: false };
  opened.length = 0;
  sent.length = 0;
  clock = fakeClock();
  D.now = clock.now;
  D.timers = clock.timers;
});

test('plus.cjs: Plus on → own AI allowed; offline it stays on (honor system); the server saying canceled turns it off', async () => {
  assert.equal(plus.allowed(), false, 'nothing known yet');
  server.plus = { active: true, status: 'active', renews: Date.now() + 30 * DAY };
  await plus.refresh();
  assert.equal(plus.allowed(), true);
  assert.equal(O.ownAiAllowed(), true, 'ownAi.cjs asks plus.cjs');
  assert.equal(O.gateFor('own'), '');
  // Offline, and Kea restarted (the answer read back from the profile).
  server.up = false;
  plus._test.reset();
  const s = await plus.refresh();
  assert.equal(s.unreachable, true);
  assert.equal(plus.allowed(), true, 'offline never turns it off');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'plus.json'), 'utf8')).active, true);
  // Back online: the server says it was canceled and has ended.
  server.up = true;
  server.plus = { active: false, status: 'canceled', endsAt: Date.now() - DAY };
  await plus.refresh();
  assert.equal(plus.allowed(), false);
  assert.match(O.gateFor('own'), /part of Kea Plus/);
  assert.equal(sent.at(-1).allowed, false, 'the window was told');
});

test('plus.cjs: an older Kea account server without the "plus" feature keeps own AI allowed; signed out never is', async () => {
  server.features = ['google'];
  const s = await plus.refresh();
  assert.deepEqual([s.allowed, s.why, s.serverHasPlus], [true, 'oldServer', false]);
  assert.ok(!server.calls.includes('GET /v1/plus'), 'an older server isn’t asked for Plus');
  who.token = null;
  assert.equal(plus.allowed(), false);
  assert.equal(plus.state().signedIn, false);
});

test('plus.cjs: the owner’s account always has it, without asking', async () => {
  who.account = { id: 'acc-owner', email: 'owner@example.com', owner: true };
  server.up = false;
  assert.equal(plus.allowed(), true);
  const s = plus.state();
  assert.deepEqual([s.owner, s.active, s.status], [true, true, 'owner']);
});

test('plus.cjs: Get Kea Plus opens Stripe Checkout, waits, and stops once the server says Plus is on', async () => {
  await plus.refresh();
  const r = await plus.checkout();
  assert.equal(r.opened, true);
  assert.deepEqual(opened, [server.checkoutUrl]);
  assert.ok(plus.state().waiting, 'waiting for the payment');
  await clock.advance(8000);
  assert.ok(plus.state().waiting);
  server.plus = { active: true, status: 'active', renews: Date.now() + 30 * DAY };
  await clock.advance(4000);
  const s = plus.state();
  assert.deepEqual([s.waiting, s.lastWait, s.active, s.allowed], [null, 'active', true, true]);
  assert.equal(sent.at(-1).lastWait, 'active', 'the window was told (it shows “Kea Plus is on” and opens Settings → AI)');
  const checks = server.calls.filter((c) => c === 'GET /v1/plus').length;
  await clock.advance(60_000);
  assert.equal(server.calls.filter((c) => c === 'GET /v1/plus').length, checks, 'no more checks');
});

test('plus.cjs: the wait stops after 15 minutes, or when cancelled', async () => {
  await plus.refresh();
  await plus.checkout();
  await clock.advance(15 * 60_000 + 5000);
  assert.deepEqual([plus.state().waiting, plus.state().lastWait], [null, 'timeout']);
  await plus.checkout();
  assert.ok(plus.state().waiting);
  const s = plus.cancelWait();
  assert.deepEqual([s.waiting, s.lastWait], [null, 'cancelled']);
});

test('plus.cjs: a payment or billing address that isn’t Stripe’s own is never opened', async () => {
  await plus.refresh();
  for (const bad of ['https://checkout.stripe.com.evil.example/x', 'http://checkout.stripe.com/c/pay/x', 'https://evil.example/pay', 'kea://pay']) {
    server.checkoutUrl = bad;
    await assert.rejects(plus.checkout(), /doesn’t recognise/);
  }
  assert.deepEqual(opened, []);
  assert.equal(plus.state().waiting, null);
  server.plus = { active: true, status: 'active' };
  server.portalUrl = 'https://checkout.stripe.com/c/pay/x';
  await assert.rejects(plus.portal(), /doesn’t recognise/);
  server.portalUrl = 'https://billing.stripe.com/p/session/test_kea';
  assert.deepEqual(await plus.portal(), { opened: true });
  assert.deepEqual(opened, ['https://billing.stripe.com/p/session/test_kea']);
});

test('plus.cjs: already Plus (409), not sold yet (503), and signed out', async () => {
  server.plus = { active: true, status: 'active' };
  let r = await plus.checkout();
  assert.equal(r.already, true);
  assert.equal(r.state.active, true);
  server.plus = { active: false, status: 'none' };
  server.checkoutStatus = 503;
  await plus.refresh();
  r = await plus.checkout();
  assert.equal(r.unavailable, true);
  assert.equal(r.state.available, false);
  assert.deepEqual([r.state.allowed, r.state.why], [true, 'notSold'], 'a server that can’t take payments yet cuts nobody off');
  server.available = false;
  await plus.refresh();
  assert.equal(plus.state().available, false);
  who.token = null;
  await assert.rejects(plus.checkout(), /Sign in to your Kea account first/);
  assert.deepEqual(opened, []);
});

test('plus.cjs: /v1/me with plus (after a sign-in) updates the gate without another request', () => {
  plus.seenMe({ account: { id: ME.id }, plus: { active: true, status: 'active' } });
  assert.equal(plus.allowed(), true);
  plus.seenMe({ account: { id: ME.id }, plus: { active: false, status: 'canceled' } });
  assert.equal(plus.allowed(), false);
});

test('Scholar and the sidebar in main: your own key or plan chosen but no Kea Plus → the work runs on Kea’s AI', async () => {
  const settings = require('../../electron/settings.cjs');
  const route = require('../../electron/scholar/claudeRoute.cjs');
  settings.set({ 'assistant.provider': 'plan' });
  try {
    server.plus = { active: true, status: 'active' };
    await plus.refresh();
    assert.equal(route.provider(), 'plan');
    server.plus = { active: false, status: 'canceled' };
    await plus.refresh();
    assert.equal(route.provider(), 'kea');
    settings.set({ 'assistant.provider': 'api' });
    assert.equal(route.provider(), 'kea');
    assert.equal(settings.get('assistant.provider'), 'api', 'the person’s choice is kept for when Plus is on again');
  } finally {
    settings.set({ 'assistant.provider': 'kea' });
  }
});

// ---------- Payments setup (the owner's account; Kea account feature "plusRemote") ----------
const KEY = 'sk_test_51OwnerStandInKey0000abcdEFGH';
const ECHO = 'sk_test_51EchoesTheKey000000000zzzz';
const owner = { bodies: [], view: null };
function blankView() {
  return {
    setUp: false, available: false, checkout: true, keySet: false, mode: null, stripeAccount: null, checkedAt: null,
    price: { text: '$5 a month', cents: 500, id: null, found: null, override: null, productId: null },
    webhook: { url: 'https://keac.example.ts.net/v1/stripe/webhook', events: [], secretSet: false, auto: false, endpointId: null, problem: null, lastEventAt: null, lastEventType: null },
    portal: { ready: false, configurationId: null, isDefault: false, problem: null },
    publicUrl: 'https://keac.example.ts.net', quotaBytes: 10 * 1024 ** 3, defaultQuotaBytes: 10 * 1024 ** 3,
    members: [{ id: 'acc-sam', name: 'Sam', email: 'sam@example.com', deleted: false, active: true, status: 'active', since: null, renews: '2027-01-07T00:00:00.000Z', endsAt: null, customer: 'cus_1', subscription: 'sub_1' }],
    counts: { active: 1, all: 1 }, stripeApi: null,
  };
}
function ownerHandle(method, p, sent) {
  if (!who.account.owner) return [404, { error: 'Not found.' }];
  if (method === 'GET' && p === '/v1/owner/plus') return [200, owner.view];
  if (method !== 'POST') return [404, { error: 'Not found.' }];
  owner.bodies.push({ p, body: sent });
  // (KeaC 0.33, plusReauth: no codes; a change needs a Google sign-in in the last 15 minutes. owner.fresh stands for it.)
  if (server.features.includes('plusReauth')) {
    if (!owner.fresh) return [403, { error: 'Sign in with Google again to change payment settings: your last Google sign-in was more than 15 minutes ago.', reauthRequired: true, freshMinutes: 15 }];
    if (p === '/v1/owner/plus/key') Object.assign(owner.view, { keySet: true, mode: 'test', setUp: true, available: true });
    if (p === '/v1/owner/plus/settings' && typeof sent.checkout === 'boolean') owner.view.checkout = sent.checkout;
    if (p === '/v1/owner/plus/forget') Object.assign(owner.view, { keySet: false, setUp: false, available: false });
    return [200, owner.view];
  }
  // (KeaC 0.32.1: the first key, while none is saved, needs no code.)
  if (!sent?.code && !(p === '/v1/owner/plus/key' && !owner.view.keySet)) return [400, { error: 'Enter the 6-digit code from your authenticator app, or one of your backup codes.', codeRequired: true }];
  if (sent.code === '999999') return [403, { error: 'That code is wrong or already used.', codeWrong: true }];
  if (p === '/v1/owner/plus/key') {
    // (A server that, wrongly, repeats the key back: Kea must still never show it.)
    if (sent.key === ECHO) return [400, { error: `Stripe didn’t accept ${sent.key}.`, detail: sent.key }];
    Object.assign(owner.view, { keySet: true, mode: 'test', setUp: true, available: true, portal: { ready: true, configurationId: 'bpc_1', isDefault: false, problem: null }, secretKey: 'sk_test_shouldNeverReachTheWindow0' });
  }
  if (p === '/v1/owner/plus/settings' && typeof sent.checkout === 'boolean') owner.view.checkout = sent.checkout;
  if (p === '/v1/owner/plus/forget') Object.assign(owner.view, { keySet: false, setUp: false, available: false });
  return [200, owner.view];
}
const fromKea = { senderFrame: { url: 'app://kea/index.html', parent: null } };
const ipc = (name, arg) => handlers.get(name)(fromKea, arg);
/** Everything written to the console and stdout/stderr while fn runs. */
async function captured(fn) {
  const out = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug, o: process.stdout.write, e: process.stderr.write };
  for (const k of ['log', 'warn', 'error', 'info', 'debug']) console[k] = (...a) => void out.push(a.map(String).join(' '));
  // (Passed on too: the test runner reports through stdout.)
  process.stdout.write = (c, ...r) => (out.push(String(c)), orig.o.call(process.stdout, c, ...r));
  process.stderr.write = (c, ...r) => (out.push(String(c)), orig.e.call(process.stderr, c, ...r));
  try {
    return { value: await fn(), out: out.join('\n') };
  } finally {
    Object.assign(console, { log: orig.log, warn: orig.warn, error: orig.error, info: orig.info, debug: orig.debug });
    process.stdout.write = orig.o;
    process.stderr.write = orig.e;
  }
}
function registerOnce() {
  if (handlers.has('plus:owner')) return;
  const w = D.worker;
  D.worker = () => true; // (register's timers aren't wanted here)
  try {
    plus.register();
  } finally {
    D.worker = w;
  }
}
function ownerSetup() {
  registerOnce();
  who.account = { id: 'acc-owner', email: 'owner@example.com', owner: true };
  server.features = ['google', 'plus', 'plusRemote'];
  owner.view = blankView();
  owner.bodies = [];
}

test('payments setup: only for the owner, only on a server with plusRemote; the view has no secrets in it', async () => {
  ownerSetup();
  let r = await ipc('plus:owner');
  assert.equal(r.ok, true);
  assert.equal(r.value.supported, true);
  assert.deepEqual([r.value.view.keySet, r.value.view.mode, r.value.view.counts.active, r.value.view.members[0].email], [false, null, 1, 'sam@example.com']);
  assert.equal('customer' in r.value.view.members[0], false, 'only what the page shows');
  // A server without the feature: nothing shows, and it isn't asked.
  server.features = ['google', 'plus'];
  server.calls = [];
  r = await ipc('plus:owner');
  assert.deepEqual(r.value, { supported: false });
  assert.ok(!server.calls.some((c) => c.includes('/v1/owner/')));
  // Not the owner: refused in Kea, the server never asked.
  server.features = ['google', 'plus', 'plusRemote'];
  who.account = { id: ME.id, email: 'sam@example.com', owner: false };
  server.calls = [];
  for (const [name, arg] of [['plus:owner'], ['plus:ownerKey', { key: KEY, code: '123456' }], ['plus:ownerForget', { code: '123456' }]]) {
    r = await ipc(name, arg);
    assert.deepEqual([r.ok, r.status], [false, 404], name);
  }
  assert.ok(!server.calls.some((c) => c.includes('/v1/owner/')));
  // Another window or a frame can't call it.
  who.account = { id: 'acc-owner', owner: true };
  assert.throws(() => handlers.get('plus:ownerKey')({ senderFrame: { url: 'https://evil.example/', parent: null } }, { key: KEY, code: '123456' }), /Not allowed/);
  assert.throws(() => handlers.get('plus:owner')({ senderFrame: { url: 'app://kea/index.html', parent: {} } }), /Not allowed/);
});

test('payments setup: the first key can be sent without a code; after that a code is needed again', async () => {
  ownerSetup();
  let r = await ipc('plus:ownerKey', { key: KEY, first: true });
  assert.equal(r.ok, true);
  assert.deepEqual(owner.bodies.at(-1), { p: '/v1/owner/plus/key', body: { key: KEY } }, 'no code field sent');
  r = await ipc('plus:ownerKey', { key: KEY });
  assert.deepEqual([r.ok, r.data?.codeRequired], [false, true], 'not first: refused in Kea');
  r = await ipc('plus:ownerKey', { key: KEY, first: true });
  assert.deepEqual([r.ok, r.data?.codeRequired], [false, true], 'the server still asks once a key is saved');
});

test('payments setup: the key is passed straight through with the code, never logged, kept or repeated back', async () => {
  ownerSetup();
  // No code: refused in Kea before anything is sent.
  let r = await ipc('plus:ownerKey', { key: KEY });
  assert.deepEqual([r.ok, r.data?.codeRequired], [false, true]);
  r = await ipc('plus:ownerKey', { key: KEY, code: '   ' });
  assert.equal(r.ok, false);
  assert.equal(owner.bodies.length, 0, 'nothing sent without a code');
  // Not a Stripe secret key: refused in Kea.
  r = await ipc('plus:ownerKey', { key: 'pk_test_123456789012345', code: '123456' });
  assert.equal(r.ok, false);
  assert.equal(owner.bodies.length, 0);

  const { value, out } = await captured(() => ipc('plus:ownerKey', { key: `  ${KEY}\n`, code: '123 456' }));
  assert.equal(value.ok, true, JSON.stringify(value));
  assert.deepEqual(owner.bodies.at(-1), { p: '/v1/owner/plus/key', body: { key: KEY, code: '123456' } }, 'the key as pasted (trimmed) and the code, nothing else');
  assert.deepEqual([value.value.view.keySet, value.value.view.mode, value.value.view.portal.ready], [true, 'test', true]);
  assert.ok(!JSON.stringify(value).includes('sk_test_'), 'nothing key-shaped comes back to the window');
  assert.ok(!out.includes(KEY), 'not logged');

  // A wrong code: the server's words, nothing else.
  r = await ipc('plus:ownerKey', { key: KEY, code: '999999' });
  assert.deepEqual([r.ok, r.status, r.data.codeWrong], [false, 403, true]);
  // A server that repeats the key back in an error: Kea hides it.
  const echo = await captured(() => ipc('plus:ownerKey', { key: ECHO, code: '123456' }));
  assert.equal(echo.value.ok, false);
  assert.ok(!JSON.stringify(echo.value).includes(ECHO), JSON.stringify(echo.value));
  assert.ok(!echo.out.includes(ECHO));
  // Nothing in Kea's profile has it.
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isFile()) for (const k of [KEY, ECHO]) assert.ok(!fs.readFileSync(p, 'utf8').includes(k), `${f} has no key`);
  }
});

test('payments setup: the switch, the webhook and forgetting each need a code; only known settings are sent', async () => {
  ownerSetup();
  for (const [name, arg] of [['plus:ownerSettings', { checkout: false }], ['plus:ownerWebhook', {}], ['plus:ownerForget', {}]]) {
    const r = await ipc(name, arg);
    assert.deepEqual([r.ok, r.data?.codeRequired], [false, true], name);
  }
  assert.equal(owner.bodies.length, 0);
  let r = await ipc('plus:ownerSettings', { checkout: false, code: '123456', publicUrl: 'https://evil.example', webhookSecret: 'whsec_x' });
  assert.equal(r.ok, true);
  assert.deepEqual(owner.bodies.at(-1).body, { code: '123456', checkout: false });
  assert.equal(r.value.view.checkout, false);
  r = await ipc('plus:ownerSettings', { priceId: ' price_abc123 ', quotaGb: 12, code: '123456' });
  assert.deepEqual(owner.bodies.at(-1).body, { code: '123456', priceId: 'price_abc123', quotaGb: 12 });
  r = await ipc('plus:ownerSettings', { priceId: '', code: '123456' });
  assert.deepEqual(owner.bodies.at(-1).body, { code: '123456', priceId: null });
  assert.equal((await ipc('plus:ownerSettings', { code: '123456' })).ok, false, 'nothing to change');
  assert.equal((await ipc('plus:ownerWebhook', { code: '123456' })).ok, true);
  assert.deepEqual(owner.bodies.at(-1), { p: '/v1/owner/plus/webhook', body: { code: '123456' } });
  r = await ipc('plus:ownerForget', { code: '123456' });
  assert.deepEqual([r.ok, r.value.view.keySet], [true, false]);
});

test('payments setup on a server with plusReauth: no codes sent; an old Google sign-in asks to sign in again, then the change goes through', async () => {
  ownerSetup();
  server.features = ['google', 'plus', 'plusRemote', 'plusReauth'];
  owner.fresh = false;
  let reauths = 0;
  const hubWas = D.hub;
  D.hub = () => ({ ...hubWas(), reauth: async (a) => (reauths++, assert.deepEqual(a, { provider: 'google' }), (owner.fresh = true), { ok: true }) });
  try {
    const st = await ipc('plus:owner');
    assert.deepEqual([st.ok, st.value.supported, st.value.reauth], [true, true, true], 'the page learns it from the health check');
    // No code needed in Kea: sent without one (a code typed anyway is dropped). The server wants a fresh Google sign-in.
    let r = await ipc('plus:ownerSettings', { checkout: false });
    assert.deepEqual([r.ok, r.status, r.data?.reauthRequired], [false, 403, true]);
    assert.match(r.error, /Sign in with Google again/);
    assert.deepEqual(owner.bodies.at(-1), { p: '/v1/owner/plus/settings', body: { checkout: false } });
    r = await ipc('plus:ownerKey', { key: KEY, code: '123456' });
    assert.equal(r.data?.reauthRequired, true);
    assert.deepEqual(owner.bodies.at(-1), { p: '/v1/owner/plus/key', body: { key: KEY } }, 'no code sent');
    // "Sign in with Google": Google in the browser, then the same change again works.
    const re = await ipc('plus:ownerReauth');
    assert.deepEqual([re.ok, reauths], [true, 1]);
    r = await ipc('plus:ownerSettings', { checkout: false });
    assert.deepEqual([r.ok, r.value.view.checkout], [true, false]);
    assert.equal(r.value.reauth, true, 'every answer says Google sign-in, not codes (else the page asks for a code again)');
    assert.equal((await ipc('plus:ownerWebhook', {})).ok, true);
    assert.deepEqual(owner.bodies.at(-1), { p: '/v1/owner/plus/webhook', body: {} });
    assert.equal((await ipc('plus:ownerSettings', {})).ok, false, 'nothing to change');
    r = await ipc('plus:ownerForget', {});
    assert.deepEqual([r.ok, r.value.view.keySet], [true, false]);
    // Not the owner: refused in Kea before Google opens.
    who.account = { id: ME.id, email: 'sam@example.com', owner: false };
    assert.equal((await ipc('plus:ownerReauth')).ok, false);
    assert.equal(reauths, 1);
  } finally {
    D.hub = hubWas;
    owner.fresh = false;
  }
});
