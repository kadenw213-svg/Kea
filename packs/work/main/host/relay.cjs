// This Kea's side of the Work relay (docs/contracts/stage13.md, section 2; the Kea account server's side is KeaC's
// server/work.mjs). While Kea is open and signed in, it keeps one outbound request waiting at the account server for
// the organizations that live here. Staff's calls arrive on it, are answered by the org engine as the person the
// account server named, and the answers go back. Nothing listens on this PC for the outside.
//
// It also keeps the standby copy fresh (pushed shortly after the schedule, the people or a punch changed, and every
// few hours), and takes in what waited while this PC was off: in order, each through the same route and checks as a
// live call, at the time the account server stamped on it (orgHost.applyQueued).
// No Electron in here: the tests run it against a scratch account server.
'use strict';
const gate = require('./gate.cjs');
const { buildStandby, pageCall, staffFile } = require('./standby.cjs');

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

/**
 * host: orgHost. req(method, path, body, { timeout }): one call to the Kea account server as the signed-in account
 * (throws with .status on a refusal). signedIn(): whether there is an account to ask as. account(): { id } of it.
 */
function createRelay({ host, req, signedIn = () => true, account = () => null, log = () => {}, now = () => Date.now(), opts = {} }) {
  const P = { waitMs: 20_000, retryMs: 15_000, standbyDelayMs: 4_000, standbyEveryMs: 6 * 3600_000, ...opts };
  let on = false, loop = null, registered = new Map(); // org id -> { handle, page }
  let state = { connected: false, error: null, at: 0 };
  const timers = new Map();
  let lastStandby = new Map();
  const watchers = new Set();
  const tell = () => { for (const fn of watchers) { try { fn(status()); } catch {} } };
  const status = () => ({ signedIn: !!signedIn(), connected: state.connected, error: state.error, orgs: [...registered].map(([id, r]) => ({ id, ...r })) });

  async function register() {
    const list = host.list();
    if (!list.length) { registered = new Map(); return; }
    const r = await req('POST', '/v1/work/host', { orgs: list.map((o) => ({ id: o.id, name: o.name })) }, { timeout: 20_000 });
    const next = new Map();
    for (const o of r.orgs ?? []) {
      if (o.error) { log('work relay', o.id, o.error); continue; }
      host.setRegistered(o.id, { handle: o.handle, account: account()?.id ?? null });
      next.set(o.id, { handle: o.handle, page: o.page, waiting: o.waiting ?? 0 });
    }
    registered = next;
  }

  /** One call from the account server: always an answer, never a throw. */
  async function answer(c) {
    try {
      if (!host.has(c.orgId)) return { status: 404, body: { error: 'That organization isn’t on this computer.' } };
      if (c.kind === 'call') return await host.call(c.orgId, c.who ?? {}, c.method, c.path, c.body);
      if (c.kind === 'signin') {
        const person = host.checkLink(c.orgId, c.keyHash, c.pin);
        return person ? { status: 200, body: { person } } : { status: 401, body: { error: 'That link and PIN don’t match.' } };
      }
      if (c.kind === 'page') {
        if (gate.isPayroll(c.path)) return gate.checkRemote(c.orgId, 'GET', '/v1/payroll');
        return await pageCall(host, c.orgId, c.who, c.method, c.path, c.body, { now });
      }
      if (c.kind === 'file') {
        const f = staffFile(c.path);
        return f ? { status: 200, type: f.type, b64: f.data.toString('base64') } : { status: 404, body: { error: 'Not found.' } };
      }
      return { status: 400, body: { error: 'This Kea doesn’t know that kind of call. Update Kea on the organization’s computer.' } };
    } catch (e) {
      log('work relay answer', e?.stack || e);
      return { status: e?.status || 500, body: { error: e?.status ? e.message : 'Something went wrong in the organization’s Kea.' } };
    }
  }

  /** What waited while this PC was off, oldest first. Acked as it is taken in, so nothing is applied twice. */
  async function drain(orgId) {
    let taken = 0, conflicts = 0;
    for (;;) {
      const after = host.org(orgId).meta.get('queueThrough', 0) || 0;
      // (The account server still has what was acked? Tell it again first: an ack that didn't arrive.)
      const r = await req('GET', `/v1/work/host/queue?org=${encodeURIComponent(orgId)}&after=0`, undefined, { timeout: 20_000 });
      const items = r.items ?? [];
      if (!items.length) break;
      let through = after;
      for (const it of items) {
        const out = await host.applyQueued(orgId, it);
        if (out.applied) taken++;
        if (out.conflict) conflicts++;
        through = Math.max(through, it.seq);
      }
      await req('POST', '/v1/work/host/queue/ack', { org: orgId, through }, { timeout: 20_000 });
      if (!r.more) break;
    }
    if (taken || conflicts) { log('work relay', orgId, `took in ${taken} queued, ${conflicts} flagged`); pushSoon(orgId, 500); }
    return { taken, conflicts };
  }

  async function pushStandby(orgId) {
    if (!on || !registered.has(orgId) || !host.has(orgId)) return false;
    try {
      const copy = buildStandby(host, orgId, { now });
      await req('POST', `/v1/work/host/orgs/${encodeURIComponent(orgId)}/standby`, copy, { timeout: 30_000 });
      lastStandby.set(orgId, now());
      return true;
    } catch (e) {
      log('work relay standby', orgId, e.message);
      return false;
    }
  }
  function pushSoon(orgId, ms = P.standbyDelayMs) {
    if (!on) return;
    clearTimeout(timers.get(orgId));
    const t = setTimeout(() => { timers.delete(orgId); pushStandby(orgId); }, ms);
    t.unref?.();
    timers.set(orgId, t);
  }
  const off = host.onChanged((orgId, what) => {
    if (what === 'created') { wake(); return; }
    pushSoon(orgId);
  });

  let wakeFn = null;
  /** Something changed that the connection should know now (a new organization, signing in). */
  function wake() { stale = true; wakeFn?.(); }
  let stale = true;

  async function run() {
    while (on) {
      try {
        if (!signedIn() || !host.list().length) {
          if (state.connected || state.error) { state = { connected: false, error: null, at: now() }; tell(); }
          await Promise.race([sleep(P.retryMs), new Promise((r) => (wakeFn = r))]);
          continue;
        }
        if (stale) {
          await register();
          stale = false;
          for (const id of registered.keys()) { await drain(id); await pushStandby(id); }
          state = { connected: true, error: null, at: now() };
          tell();
        }
        const ids = [...registered.keys()];
        if (!ids.length) { await Promise.race([sleep(P.retryMs), new Promise((r) => (wakeFn = r))]); stale = true; continue; }
        const r = await req('GET', `/v1/work/host/calls?orgs=${ids.map(encodeURIComponent).join(',')}&wait=${P.waitMs}`, undefined, { timeout: P.waitMs + 15_000 });
        if (!on) break;
        // (Each answered on its own, so one slow call never holds the next poll.)
        for (const c of r.calls ?? []) answer(c).then((a) => req('POST', `/v1/work/host/calls/${encodeURIComponent(c.id)}/result`, { orgId: c.orgId, ...a }, { timeout: 20_000 })).catch((e) => log('work relay result', e.message));
        if (r.waiting) for (const id of ids) await drain(id);
        for (const id of ids) if (now() - (lastStandby.get(id) ?? 0) > P.standbyEveryMs) await pushStandby(id);
        if (!state.connected) { state = { connected: true, error: null, at: now() }; tell(); }
      } catch (e) {
        if (!on) break;
        // An older account server (no workRelay), no connection, or signed out: say so once, try again later.
        const error = e?.status === 404 ? 'The Kea account server is too old for organizations on this computer. It updates itself; Kea tries again.' : e?.status === 401 ? 'Sign in to your Kea account so your staff can reach the organization.' : 'Kea can’t reach the Kea account server right now. Your staff see the saved copy until it can.';
        if (state.connected || state.error !== error) { state = { connected: false, error, at: now() }; tell(); }
        stale = true;
        await Promise.race([sleep(P.retryMs), new Promise((r) => (wakeFn = r))]);
      }
    }
  }

  return {
    start() { if (on) return; on = true; stale = true; loop = run(); },
    async stop() { on = false; wakeFn?.(); for (const t of timers.values()) clearTimeout(t); timers.clear(); off(); await Promise.race([loop, sleep(50)]); },
    wake, status, answer, drain, pushStandby,
    onStatus(fn) { watchers.add(fn); return () => watchers.delete(fn); },
    /** The organization is leaving this PC (moved or deleted): the account server forgets it. */
    async remove(orgId) { registered.delete(orgId); try { await req('POST', `/v1/work/host/orgs/${encodeURIComponent(orgId)}/remove`, {}, { timeout: 20_000 }); return true; } catch { return false; } },
  };
}

module.exports = { createRelay };
