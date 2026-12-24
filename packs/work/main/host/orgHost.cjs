// Organizations that live in this Kea (docs/contracts/stage13.md). Each one is a folder of its own in Work's data:
//
//   <profile>/packs/work/orgs/<org id>/
//     org.db            the org engine's tables (packs/work/main/engine/org: people, roles, schedules, the time clock,
//                       pay codes) and this host's own (who people are, staff links, offline punches that didn't fit)
//     org-data.key      seals pay code rates and stubs (never leaves this folder but in an export)
//     identity.pem      signs the "it's the person at this PC" token payroll asks for
//     payroll/          the payroll vault (payroll.cjs): SSNs, bank details and pay runs, sealed with its passphrase
//
// This Kea is that organization's server. The person using it is its owner. Everyone else reaches it through the Kea
// account server's relay (relay.cjs), or the staff page (staffPage.cjs), and is who the relay says they are.
// The engine is mounted once per organization, so one organization's data never shares a database with another's.
// No Electron in here: the tests run it as it is.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const gate = require('./gate.cjs');

const ENGINE = path.join(__dirname.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), '..', 'engine');
const load = (rel) => import(pathToFileURL(path.join(ENGINE, rel)).href);

const HOST_SCHEMA = `
CREATE TABLE IF NOT EXISTS host_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Who people are: a Kea account (as the relay said), or someone a manager made a personal link for.
CREATE TABLE IF NOT EXISTS host_people (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', email TEXT, kind TEXT NOT NULL DEFAULT 'account', updated_at INTEGER NOT NULL);
-- Personal links to the staff page: the link's key and the PIN, as hashes only.
CREATE TABLE IF NOT EXISTS host_links (key_hash TEXT PRIMARY KEY, person_id TEXT NOT NULL, salt TEXT NOT NULL, pin_hash TEXT NOT NULL, created_by TEXT, created_at INTEGER NOT NULL, revoked_at INTEGER, last_used INTEGER);
-- What people did while this PC was off that couldn't become a record as it was (flagged for a manager).
CREATE TABLE IF NOT EXISTS host_conflicts (id TEXT PRIMARY KEY, seq INTEGER, person_id TEXT NOT NULL, person_name TEXT, kind TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, error TEXT NOT NULL, created_at INTEGER NOT NULL, resolved_at INTEGER, resolved_by TEXT);
CREATE TABLE IF NOT EXISTS host_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT, action TEXT NOT NULL, target TEXT, detail TEXT);
`;
const ORG_ID = /^[\w-]{6,64}$/;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const J = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
class HostError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

function openDb(file) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const cache = new Map();
  const st = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  return {
    db,
    get: (sql, ...a) => st(sql).get(...a),
    all: (sql, ...a) => st(sql).all(...a),
    run: (sql, ...a) => st(sql).run(...a),
    tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    close: () => { cache.clear(); db.close(); },
  };
}
function makeRouter() {
  const routes = [];
  const add = (method, p, handler) => {
    const keys = [];
    const re = new RegExp('^' + p.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler });
  };
  const find = (method, pathname) => {
    const r = routes.find((x) => x.method === method && x.re.test(pathname));
    if (!r) return null;
    const m = pathname.match(r.re); const params = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    return { r, params };
  };
  return { add, find };
}

/**
 * dir: where the organizations' folders go (<profile>/packs/work/orgs). now(): the time. log(...).
 * publicBase(): the Kea account server's address, for staff links (null until Kea is signed in).
 */
async function createHost({ dir, now = () => Date.now(), log = () => {}, publicBase = () => null }) {
  const E = await load('org/index.mjs');
  const { writeSecretFile } = await load('hub/lib/secureFile.mjs');
  const tokens = await load('hub/lib/tokens.mjs');
  fs.mkdirSync(dir, { recursive: true });
  const orgs = new Map(); // org id -> the open organization
  const listeners = new Set(); // (orgId, what) after something changed that the standby copy carries

  const changed = (orgId, what) => { for (const fn of listeners) { try { fn(orgId, what); } catch (e) { log('work host listener', e.message); } } };

  // ---------- one organization ----------
  function openOrg(folder) {
    const h = openDb(path.join(folder, 'org.db'));
    h.db.exec(HOST_SCHEMA);
    const meta = {
      get: (k, d = null) => { const r = h.get('SELECT value FROM host_meta WHERE key = ?', k); return r ? J(r.value, d) : d; },
      set: (k, v) => h.run('INSERT INTO host_meta (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)),
    };
    const keyFile = path.join(folder, 'org-data.key');
    if (!fs.existsSync(keyFile)) writeSecretFile(keyFile, crypto.randomBytes(32).toString('hex'));
    const dataKey = fs.readFileSync(keyFile, 'utf8').trim();
    const o = { folder, h, meta, id: null, at: null, lock: Promise.resolve(), router: makeRouter(), engine: null, identityKey: null };
    const person = (id) => h.get('SELECT * FROM host_people WHERE id = ?', id);
    const profile = (p) => ({ name: p.name || p.email || '', email: p.email ?? null, emailVerified: true, extras: () => ({}) });
    const identity = {
      who: (me) => { const p = person(me.id); return { id: me.id, name: p?.name || me.name || '', email: p?.email ?? me.email ?? null, emailVerified: true, superuser: !!me.id && me.id === meta.get('ownerId') }; },
      profiles(ids) {
        const m = new Map();
        for (let i = 0; i < ids.length; i += 500)
          for (const r of h.all('SELECT * FROM host_people WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids.slice(i, i + 500)))) m.set(r.id, profile(r));
        return m;
      },
      findByEmail: (email) => (email ? h.get('SELECT id FROM host_people WHERE email = ?', String(email).trim().toLowerCase())?.id ?? null : null),
      findBySub: (sub) => (sub ? h.get('SELECT id FROM host_people WHERE id = ?', String(sub))?.id ?? null : null),
      // One organization to a folder; it is made by the person at this PC (createOrg below).
      orgPolicy: (who) => (h.get('SELECT 1 FROM orgs LIMIT 1') || !who.superuser ? { allowed: false, message: 'An organization is made in Kea on the computer that will run it (Work, Set up an organization).' } : { allowed: true, autoApprove: true }),
    };
    const audit = (actor, action, target, detail) => { try { h.run('INSERT INTO host_audit (at, actor, action, target, detail) VALUES (?,?,?,?,?)', now(), actor ?? null, String(action), target ?? null, detail == null ? null : JSON.stringify(detail)); } catch {} };
    o.audit = audit;
    o.engine = E.mountOrg({ R: o.router.add, h, now: () => o.at ?? now(), audit, notify: () => {}, identity, dataKey });
    // (Closing the database also stops the engine's own timers, which would otherwise keep asking a closed database.)
    const closeDb = h.close;
    h.close = () => { try { o.engine.pipelines?.close?.(); } catch {} closeDb(); };
    o.id = h.get('SELECT id FROM orgs LIMIT 1')?.id ?? null;
    o.row = () => h.get('SELECT * FROM orgs LIMIT 1');
    o.upsertPerson = (p) => {
      if (!p?.id) return;
      const cur = person(p.id);
      const name = String(p.name ?? cur?.name ?? '').slice(0, 120);
      const email = p.email ? String(p.email).trim().toLowerCase().slice(0, 254) : cur?.email ?? null;
      if (cur && cur.name === name && cur.email === email) return;
      h.run('INSERT INTO host_people (id, name, email, kind, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, updated_at = excluded.updated_at', p.id, name, email, p.kind === 'link' ? 'link' : 'account', now());
    };
    mountHostRoutes(o);
    // Offline punches that didn't fit, in the to-do box of whoever approves timecards.
    o.engine.core.todoExtras.push((org, me, push, may) => {
      if (!may('timecards.approve')) return;
      const n = h.get('SELECT COUNT(*) AS n FROM host_conflicts WHERE resolved_at IS NULL').n;
      if (n) push('offline', 'conflicts', { title: n === 1 ? 'One thing sent while this computer was off needs a look' : `${n} things sent while this computer was off need a look`, detail: 'They couldn’t be recorded as they were sent.', urgency: 2, action: { type: 'offline' } });
    });
    return o;
  }
  /** This host's own routes, beside the engine's: staff links, offline conflicts, where the organization is reached. */
  function mountHostRoutes(o) {
    const { h, router, meta } = o;
    const as = (params, me, ability) => o.engine.core.asOrg(params.id, me, ability);
    const bad = (m) => { throw new E.OrgHttpError(400, m); };
    router.add('GET', '/v1/orgs/:id/host', ({ me, params }) => {
      as(params, me);
      const handle = meta.get('handle');
      return { here: true, handle, page: handle && publicBase() ? `${publicBase()}/w/${handle}/` : null, registered: !!handle };
    });
    router.add('GET', '/v1/orgs/:id/staff-links', ({ me, params }) => {
      as(params, me, 'people.edit');
      return { links: h.all('SELECT l.person_id, l.created_at, l.last_used, p.name FROM host_links l JOIN host_people p ON p.id = l.person_id WHERE l.revoked_at IS NULL ORDER BY p.name').map((l) => ({ personId: l.person_id, name: l.name, createdAt: l.created_at, lastUsed: l.last_used })) };
    });
    // A person without Kea: they're added to the organization, and get a personal link and a PIN (shown once).
    router.add('POST', '/v1/orgs/:id/staff-links', async ({ me, params, body }) => {
      as(params, me, 'people.edit');
      const handle = meta.get('handle');
      if (!handle || !publicBase()) bad('Sign in to your Kea account in Kea on the organization’s computer first: the staff page gets its address from it.');
      let personId = body.personId ? String(body.personId) : null;
      if (personId) {
        if (!h.get("SELECT 1 FROM org_members WHERE org_id = ? AND account_id = ? AND status = 'active'", o.id, personId)) bad('That person isn’t in the organization.');
      } else {
        const name = String(body.name ?? '').replace(/\s+/g, ' ').trim();
        if (name.length < 1 || name.length > 60) bad('Give the person’s name.');
        personId = `link:${crypto.randomUUID()}`;
        o.upsertPerson({ id: personId, name, kind: 'link' });
        // They join like anyone else: with a code made for one use, as a member.
        const owner = { id: meta.get('ownerId') };
        const code = await exec(o, owner, 'POST', `/v1/orgs/${o.id}/codes`, { role: 'member', needsApproval: false, maxUses: 1, expiresDays: 1, label: `Staff link: ${name}` });
        if (code.status >= 400) throw new E.OrgHttpError(code.status, code.body.error);
        const joined = await exec(o, { id: personId }, 'POST', '/v1/orgs/join', { code: code.body.code.code });
        if (joined.status >= 400) throw new E.OrgHttpError(joined.status, joined.body.error);
      }
      h.run('UPDATE host_links SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL', now(), personId);
      const key = crypto.randomBytes(32).toString('base64url');
      const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      const salt = crypto.randomBytes(16);
      h.run('INSERT INTO host_links (key_hash, person_id, salt, pin_hash, created_by, created_at) VALUES (?,?,?,?,?,?)', sha(key), personId, salt.toString('hex'), crypto.scryptSync(pin, salt, 32).toString('hex'), me.id, now());
      o.audit(me.id, 'host.staff_link', personId, null);
      changed(o.id, 'links');
      return { status: 201, body: { personId, name: h.get('SELECT name FROM host_people WHERE id = ?', personId)?.name ?? '', link: `${publicBase()}/w/${handle}/#k=${key}`, pin } };
    });
    router.add('POST', '/v1/orgs/:id/staff-links/:pid/revoke', ({ me, params }) => {
      as(params, me, 'people.edit');
      h.run('UPDATE host_links SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL', now(), params.pid);
      changed(o.id, 'links');
      return { ok: true };
    });
    router.add('GET', '/v1/orgs/:id/offline-conflicts', ({ me, params }) => {
      as(params, me, 'timecards.approve');
      return { conflicts: h.all('SELECT * FROM host_conflicts WHERE resolved_at IS NULL ORDER BY at').map((c) => ({ id: c.id, personId: c.person_id, name: c.person_name, kind: c.kind, at: c.at, body: J(c.body, {}), error: c.error })) };
    });
    router.add('POST', '/v1/orgs/:id/offline-conflicts/:cid/resolve', ({ me, params }) => {
      as(params, me, 'timecards.approve');
      h.run('UPDATE host_conflicts SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL', now(), me.id, params.cid);
      return { ok: true };
    });
  }

  /** One engine call as `who`, at `at` (now when not given). Always { status, body }; never throws for a refusal. */
  async function exec(o, who, method, p, body, { at = null, ip = 'local' } = {}) {
    const url = new URL(p, 'http://org');
    const found = o.router.find(method, url.pathname);
    if (!found) return { status: 404, body: { error: 'Not found.' } };
    const before = o.at;
    o.at = at ?? before;
    try {
      const out = await found.r.handler({ me: { id: who.id, name: who.name, email: who.email }, params: found.params, query: Object.fromEntries(url.searchParams), body: body && typeof body === 'object' ? body : {}, ip });
      if (out && typeof out.status === 'number' && 'body' in out) return { status: out.status, body: out.body };
      return { status: 200, body: out ?? {} };
    } catch (e) {
      if (typeof e?.status === 'number') return { status: e.status, body: { error: e.message, ...(e.extra || {}) } };
      log('work host', method, url.pathname, e?.stack || e);
      return { status: 500, body: { error: 'Something went wrong in the organization’s Kea.' } };
    } finally {
      o.at = before;
    }
  }
  /** The same, one at a time per organization: a call replayed at an earlier time never shares the clock with another. */
  function run(o, who, method, p, body, opts) {
    const job = () => exec(o, who, method, p, body, opts);
    const p2 = o.lock.then(job, job);
    o.lock = p2.catch(() => {});
    return p2;
  }
  const need = (orgId) => orgs.get(orgId) ?? (() => { throw new HostError(404, 'That organization isn’t on this computer.'); })();
  /** What changes the standby copy: the schedule, who is in, the clock's rules, punches. */
  const STANDBY_PATHS = /\/(schedules\/[^/]+\/(publish|clear)|shifts(\/|$)|drafts\/[^/]+\/apply|swaps\/|members\/|join$|leave$|clock$|punch-requests\/[^/]+\/decide)|^\/v1\/orgs\/[^/]+$/;

  /** The local person (this PC's owner of the organization). */
  const owner = (orgId) => ({ id: need(orgId).meta.get('ownerId') });
  /** A caller the relay named: the organization's owner signed in on another PC is the owner here too. */
  function mapWho(o, who) {
    const acct = o.meta.get('ownerAccount');
    return acct && who.id === acct ? { ...who, id: o.meta.get('ownerId') } : who;
  }

  async function call(orgId, who, method, p, body, opts = {}) {
    const o = need(orgId);
    const me = opts.local ? { id: o.meta.get('ownerId') } : mapWho(o, who);
    if (!opts.local) {
      const no = gate.checkRemote(orgId, method, p);
      if (no) return no;
      if (who?.name || who?.email) o.upsertPerson({ id: me.id, name: who.name, email: who.email, kind: who.kind });
    }
    const r = await run(o, me, String(method).toUpperCase(), p, body, opts);
    if (String(method).toUpperCase() === 'POST' && r.status < 400 && STANDBY_PATHS.test(new URL(p, 'http://org').pathname)) changed(orgId, 'schedule');
    return r;
  }

  const api = {
    HostError,
    dir,
    list: () => [...orgs.values()].map((o) => { const r = o.row(); return { id: o.id, name: r?.name ?? '', tz: r?.tz ?? null, state: r?.state ?? null, handle: o.meta.get('handle'), ownerId: o.meta.get('ownerId'), ownerAccount: o.meta.get('ownerAccount'), folder: o.folder }; }),
    has: (orgId) => orgs.has(orgId),
    org: need,
    owner,
    call,
    /** A call from this PC's own window: the person here is the organization's owner. Never payroll (gate.cjs). */
    callLocal(orgId, method, p, body) {
      const no = gate.checkWindow(method, p);
      return no ? Promise.resolve(no) : call(orgId, null, method, p, body, { local: true });
    },
    onChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /**
     * Makes an organization here, owned by the person at this PC. `who`: { id, name, email } (their Kea account when
     * signed in; otherwise a name, and an id made here that stays theirs).
     */
    async createOrg(who, { name, kind = 'private', tz, state = null, workweekStart = 0 } = {}) {
      const ownerId = who?.id || `local:${crypto.randomUUID()}`;
      const tmp = path.join(dir, `_new-${crypto.randomBytes(6).toString('hex')}`);
      let o = openOrg(tmp);
      try {
        o.meta.set('ownerId', ownerId);
        o.upsertPerson({ id: ownerId, name: who?.name || 'Owner', email: who?.email || null });
        const r = await run(o, { id: ownerId }, 'POST', '/v1/orgs', { name, kind, tz, state, workweekStart });
        if (r.status >= 400) throw new HostError(r.status, r.body.error);
        const id = r.body.org.id;
        o.meta.set('createdAt', now());
        o.h.close();
        o = null;
        fs.renameSync(tmp, path.join(dir, id));
        const opened = openOrg(path.join(dir, id));
        orgs.set(id, opened);
        changed(id, 'created');
        return { id, name: r.body.org.name };
      } catch (e) {
        try { o?.h.close(); } catch {}
        fs.rmSync(tmp, { recursive: true, force: true });
        throw e;
      }
    },
    /** What the Kea account server said when this organization was registered there (relay.cjs). */
    setRegistered(orgId, { handle, account }) {
      const o = need(orgId);
      if (handle && o.meta.get('handle') !== handle) o.meta.set('handle', handle);
      if (account && o.meta.get('ownerAccount') !== account) o.meta.set('ownerAccount', account);
    },
    /** A staff link's key (hashed) and PIN: the person it is for, or null. */
    checkLink(orgId, keyHash, pin) {
      const o = need(orgId);
      const l = o.h.get('SELECT * FROM host_links WHERE key_hash = ? AND revoked_at IS NULL', String(keyHash));
      if (!l) return null;
      let ok = false;
      try { ok = crypto.timingSafeEqual(Buffer.from(l.pin_hash, 'hex'), crypto.scryptSync(String(pin), Buffer.from(l.salt, 'hex'), 32)); } catch {}
      if (!ok || !o.h.get("SELECT 1 FROM org_members WHERE org_id = ? AND account_id = ? AND status = 'active'", o.id, l.person_id)) return null;
      o.h.run('UPDATE host_links SET last_used = ? WHERE key_hash = ?', now(), l.key_hash);
      return { id: l.person_id, name: o.h.get('SELECT name FROM host_people WHERE id = ?', l.person_id)?.name ?? '' };
    },
    /**
     * One thing from the Kea account server's queue (sent while this PC was off), stamped with that server's time:
     * the same route as a live one, with the clock set to when it was sent, so the same checks apply. What doesn't
     * fit (already clocked in, a later punch already recorded, no longer a member) is kept for a manager.
     * Returns { applied } or { conflict }. An item taken in before is skipped ({ skipped }).
     */
    async applyQueued(orgId, item) {
      const o = need(orgId);
      const seq = Number(item.seq) || 0;
      if (seq && seq <= (o.meta.get('queueThrough', 0) || 0)) return { skipped: true };
      const who = mapWho(o, item.who || {});
      const kind = /\/clock$/.test(item.path) ? 'punch' : /\/time-off$/.test(item.path) ? 'time-off' : 'availability';
      let error = null;
      const no = gate.checkRemote(orgId, item.method, item.path);
      if (no) error = no.body.error;
      else if (!Number.isInteger(item.at) || item.at > now() + 5 * 60_000) error = 'It carried no usable time.';
      else if (kind === 'punch') {
        // A punch already recorded after this one's time: putting this one before it would rewrite what was worked.
        const later = o.h.get('SELECT at FROM org_punches WHERE org_id = ? AND account_id = ? AND at >= ? ORDER BY at DESC LIMIT 1', o.id, who.id, item.at);
        if (later) error = 'A later clock punch is already recorded for them.';
      }
      if (!error) {
        const r = await call(orgId, { ...item.who, id: who.id }, item.method, item.path, item.body, { at: kind === 'punch' ? item.at : null });
        if (r.status >= 400) error = r.body?.error || 'It was refused.';
      }
      if (error) {
        o.h.run('INSERT INTO host_conflicts (id, seq, person_id, person_name, kind, at, body, error, created_at) VALUES (?,?,?,?,?,?,?,?,?)', crypto.randomUUID(), seq || null, who.id || '', o.h.get('SELECT name FROM host_people WHERE id = ?', who.id || '')?.name ?? item.who?.name ?? null, kind, item.at || now(), JSON.stringify(item.body ?? {}), error, now());
        o.audit(who.id, 'host.offline_conflict', null, { kind, error });
      }
      if (seq) o.meta.set('queueThrough', seq);
      return error ? { conflict: error } : { applied: true };
    },
    /** The key and the issuer payroll trusts for "it's the person at this PC" (payroll.cjs). */
    identity(orgId) {
      const o = need(orgId);
      if (!o.identityKey) o.identityKey = tokens.loadOrCreateKey(path.join(o.folder, 'identity.pem'));
      return { key: o.identityKey, issuer: `kea-work:${o.id}`, sign: (payload) => tokens.signToken(o.identityKey, payload) };
    },
    /** What the payroll vault pays a period from, read in this process only (never a route anything remote can ask). */
    payFeed: (orgId, { from, to }) => need(orgId).engine.payFeed(orgId, { from, to }),
    /** Finalized stubs for each member, published by the vault in this process. */
    publishStubs: (orgId, body) => run(need(orgId), owner(orgId), 'POST', `/v1/orgs/${orgId}/stubs`, body),
    /** Closes one organization (before its folder is moved or exported). */
    closeOrg(orgId) { const o = orgs.get(orgId); if (o) { orgs.delete(orgId); return o.lock.then(() => o.h.close()); } return Promise.resolve(); },
    openFolder(folder) { const o = openOrg(folder); if (!o.id) { o.h.close(); throw new HostError(400, 'That folder holds no organization.'); } orgs.set(o.id, o); return o.id; },
    async close() { for (const id of [...orgs.keys()]) await api.closeOrg(id); },
  };

  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || !ORG_ID.test(e.name) || e.name.startsWith('_') || !fs.existsSync(path.join(dir, e.name, 'org.db'))) continue;
    try {
      const o = openOrg(path.join(dir, e.name));
      if (o.id) orgs.set(o.id, o); else o.h.close();
    } catch (err) {
      log('work host: an organization couldn’t be opened', e.name, err.message);
    }
  }
  return api;
}

module.exports = { createHost, HostError, ENGINE, openDb, sha };
