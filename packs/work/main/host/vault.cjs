// Payroll for an organization in this Kea (docs/contracts/stage13.md, section 4): the payroll vault
// (engine/server/index.mjs in vault mode, moved from KeaS unchanged) beside the organization's database, at
// <org folder>/payroll/payroll-vault.db. SSNs, bank details and pay runs live there, sealed with the vault passphrase,
// and nowhere else: not in the standby copy, not in the notes vault, not on the Kea account server.
//
// The vault answers on 127.0.0.1 only, on a free port, only while Payroll is open, and only to a session this module
// made in this process: the person at this PC typed the passphrase, and the token it is signed in with is signed by
// the organization's own key in its folder (orgHost.identity). Hours and pay codes come from the org engine in this
// process (never a route), and finalized stubs go back the same way.
//
// Nothing else in Kea talks to the vault. An AI tool, a pipeline, the relay and the staff page get gate.cjs's refusal
// (automation() below is the one answer). A pay run is finalized by a person in the Payroll window, and the vault
// itself refuses when the year's tax and labor tables aren't verified (engine/server/payroll/run.mjs).
// No Electron in here: the tests run it as it is. payrollWindow.cjs is the window.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const gate = require('./gate.cjs');
const { ENGINE } = require('./orgHost.cjs');
const { createPassKeeper } = require('./passkeeper.cjs');

class PayrollError extends Error { constructor(m, data) { super(m); this.data = data || null; } }
// (The vault wants an address for "the Hub" it never calls here: sign-in is in this process, with this PC's own key.)
const NO_HUB = 'http://127.0.0.1:9';

function createVaults({ host, now = () => Date.now(), log = () => {}, secureFolder = async () => {}, onLocked = () => {} }) {
  const open = new Map(); // org id -> { server, port, keeper, idleMs }
  const keepers = new Map();
  const keeper = (orgId) => { let k = keepers.get(orgId); if (!k) keepers.set(orgId, (k = createPassKeeper())); return k; };
  const dir = (orgId) => path.join(host.org(orgId).folder, 'payroll');
  const asErr = (e) => (e instanceof PayrollError ? e : new PayrollError(e.message, e.extra || e.data || null));

  /** The 15-minute "it's the person at this PC" token: signed with the organization's key, for its owner. */
  function token(orgId) {
    const o = host.org(orgId);
    const id = host.identity(orgId);
    const ownerId = o.meta.get('ownerId');
    const p = o.h.get('SELECT name, email FROM host_people WHERE id = ?', ownerId) ?? {};
    const t = Math.floor(now() / 1000);
    return id.sign({ iss: id.issuer, aud: 'keas-payroll', sub: ownerId, email: p.email || 'owner@this-computer.invalid', name: p.name || 'Owner', ev: true, iat: t, exp: t + 15 * 60 });
  }

  const starting = new Map();
  function start(orgId) {
    if (open.has(orgId)) return Promise.resolve(open.get(orgId));
    if (!starting.has(orgId)) starting.set(orgId, startOnce(orgId).finally(() => starting.delete(orgId)));
    return starting.get(orgId);
  }
  async function startOnce(orgId) {
    const { createApp } = await import(pathToFileURL(path.join(ENGINE, 'server', 'index.mjs')).href);
    fs.mkdirSync(dir(orgId), { recursive: true });
    // Only this Windows account can open the vault file and what Payroll exports.
    await secureFolder(dir(orgId));
    const id = host.identity(orgId);
    const server = createApp({
      dbFile: path.join(dir(orgId), 'payroll-vault.db'), vault: true, log: false, now,
      hubUrl: NO_HUB, localSignIn: false,
      hubTrustKeys: () => [{ kty: 'OKP', crv: 'Ed25519', x: id.key.jwk.x }], serverIssuer: () => id.issuer,
      // Hours, pay codes and approvals for a period: read from the org engine here, in this process.
      engineFeed: async ({ from, to }) => host.payFeed(orgId, { from, to }),
      publishStubs: async (b) => { const r = await host.publishStubs(orgId, b); if (r.status >= 400) throw new Error(r.body?.error || 'The stubs weren’t taken.'); return r.body; },
      setupToken: crypto.randomBytes(32).toString('base64url'),
      onVaultLock: (why) => { keeper(orgId).forget(); log('payroll locked', orgId, why); onLocked(orgId, why); },
    });
    const port = await server.listen(0);
    const v = { server, port, origin: `http://127.0.0.1:${port}` };
    open.set(orgId, v);
    log('payroll vault started', orgId);
    return v;
  }
  async function stop(orgId) {
    const v = open.get(orgId);
    open.delete(orgId);
    if (v) await v.server.close().catch(() => {});
  }

  return {
    PayrollError,
    dir, token, start, stop,
    running: (orgId) => open.has(orgId),
    exportsDir: (orgId) => path.join(dir(orgId), 'Exports'),
    /** Whether payroll is set up for this organization (the vault file exists and has an admin). No pay in it. */
    async status(orgId) {
      const was = open.has(orgId);
      try {
        const v = await start(orgId);
        const st = v.server.keas.status();
        return { initialized: st.initialized, unlocked: st.unlocked, remembered: keeper(orgId).has() };
      } catch (e) { return { initialized: null, error: e.message }; } finally { if (!was) await stop(orgId); }
    },
    /** Opens the vault for the window: a session, or what to ask the person for first ({ need: 'setup' | 'unlock' }). */
    async open(orgId) {
      const v = await start(orgId);
      const st = v.server.keas.status();
      if (!st.initialized) return { need: 'setup' };
      if (!keeper(orgId).has()) return { need: 'unlock' };
      try { return { session: v.server.keas.signIn({ hubToken: token(orgId), passphrase: keeper(orgId).get() }), origin: v.origin }; }
      catch (e) { if (e.extra?.passphrase) { keeper(orgId).forget(); return { need: 'unlock' }; } throw asErr(e); }
    },
    async setup(orgId, { passphrase }) {
      const v = await start(orgId);
      const org = host.org(orgId).row();
      try {
        const session = await v.server.keas.setup({ hubToken: token(orgId), passphrase, org: { name: org.name, state: org.state || undefined, tz: org.tz } });
        keeper(orgId).remember(passphrase);
        return { session, origin: v.origin };
      } catch (e) { throw asErr(e); }
    },
    async unlock(orgId, { passphrase }) {
      const v = await start(orgId);
      try {
        const session = v.server.keas.signIn({ hubToken: token(orgId), passphrase });
        keeper(orgId).remember(passphrase);
        return { session, origin: v.origin };
      } catch (e) { throw asErr(e); }
    },
    /** Payroll's window closed: the vault stops (its key leaves memory); the passphrase is forgotten a while later. */
    async closed(orgId) {
      const v = open.get(orgId);
      let idleMs = 15 * 60_000;
      try { idleMs = v.server.keas.status().idleMinutes * 60_000 || idleMs; } catch {}
      await stop(orgId);
      keeper(orgId).idle(idleMs);
    },
    async forget(orgId) { keeper(orgId).forget(); await stop(orgId); },
    /**
     * Anything that isn't a person in the Payroll window asking payroll to do something (an AI tool, a pipeline):
     * always the refusal, whatever was asked and whatever state the vault is in.
     */
    automation: (what) => gate.checkAutomation(what),
    async close() { for (const id of [...open.keys()]) await stop(id); for (const k of keepers.values()) k.forget(); },
  };
}

module.exports = { createVaults, PayrollError };
