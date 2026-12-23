// Pipelines for organizations (Kea 0.138, P5 org part): this PC as an organization's runner PC, and the organization
// side of Webhook, Kea form and "Organization event" triggers.
//
// - A pipeline saved in one of an organization's shared folders belongs to that organization (teamFolders whereIs).
//   Its triggers are made on the organization's server (/v1/orgs/:id/pipelines/triggers: KeaC for hosted organizations,
//   the organization's KeaS otherwise), with ids "o" + 26 letters, so the person's own webhooks (pipelineRemote.cjs)
//   never mix with them.
// - An organization has one main runner PC and one backup (Settings → Pipelines → "PCs that run my pipelines", the
//   organization section, for people with pipelines.runner). This PC asks the organization's server for events of its
//   pipelines that are on here; the server hands them to the backup only while the main has been quiet for N minutes.
// - Before each run, the credential check: a pipeline that uses a saved connection runs only when this PC's copy is
//   exactly the version a runner holder approved (sha256 of the file against the server's approvedSha). Otherwise the
//   event goes back to wait (5 minutes) and the trigger says why.
// - A server without `orgPipelines` (an older KeaC or KeaS) answers 404: the organization section says it needs a
//   newer server, and nothing else changes.
'use strict';
const fs = require('fs');
const crypto = require('crypto');

const ORG_HOOK = /^o[a-z2-7]{26}$/;
const WAIT_HUB = 20_000;
const WAIT_KEAS = 5_000;
const HEARTBEAT_MS = 60_000;
const APPROVAL_RETRY_MS = 5 * 60_000;
const WORDS = {
  old: 'This organization’s server needs an update before its pipelines can run on PCs here. Everything else works.',
  notInFolder: 'Save this pipeline in one of the organization’s shared folders first: a pipeline there belongs to the organization.',
  notApproved: 'Waiting for approval: this pipeline uses saved connections, and this PC’s copy isn’t the version someone who runs the organization’s pipelines approved.'
};
// The same rule as the server's org/pipelines.mjs (and packs/pipelines/lib/orgSpecs.ts usesConnections).
const CREDENTIAL_TYPES = new Set(['email', 'gen-voice', 'gen-music', 'gen-sfx', 'gen-image', 'gen-video', 'gen-avatar', 'ideas-youtube', 'gsheet', 'gform', 'gsheet-add', 'gsheet-read', 'gsheet-update', 'chat-slack', 'chat-discord', 'chat-teams', 'hookout']);
function usesConnections(text) {
  let f;
  try {
    f = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    return [];
  }
  const out = new Set();
  for (const n of Array.isArray(f?.nodes) ? f.nodes : []) {
    const c = n?.config && typeof n.config === 'object' ? n.config : {};
    for (const k of ['connection', 'credential']) if (typeof c[k] === 'string' && c[k].trim()) out.add(c[k].trim());
    if (CREDENTIAL_TYPES.has(n?.type)) out.add(String(c.connection || n.title || n.type));
  }
  return [...out];
}

let electron = null;
const E = () => electron || (electron = require('electron'));
const api = require('../../../electron/core/packs/api.cjs');
const settings = () => api.settings;
const svc = () => api.pipelineTriggers;
const remote = () => api.pipelineRemote;
// The organization's server and this PC, swappable in tests.
let server = {
  // One org route, to the server that holds the organization; { timeout } for long-polls on the Kea account server.
  async req(orgId, method, p, body, { wait = 0 } = {}) {
    const src = await api.orgs.sourceOf(orgId);
    if (src === api.orgs.HUB) return api.hub.req(method, p, body, wait ? { timeout: wait + 10_000 } : undefined);
    return api.servers.req(src, method, p, body);
  },
  isHub: async (orgId) => {
    return (await api.orgs.sourceOf(orgId)) === api.orgs.HUB;
  },
  listOrgs: () => api.orgs.listOrgs(),
  whereIs: (file) => {
    try {
      return api.teamFolders._internal.core().whereIs(String(file || ''));
    } catch {
      return null;
    }
  },
  readFile: (p) => fs.readFileSync(p),
  signedIn: () => api.hub.signedIn()
};
let log = () => {};
const enc = encodeURIComponent;
const base = (orgId) => `/v1/orgs/${enc(orgId)}/pipelines`;
const runnerId = () => remote().runnerId();
const pcName = () => remote().pcName();
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
/** A 404 that means "this server has no organization pipelines" (not "no such organization"). */
const isOld = (e) => (e?.status === 404 || e?.status === 405) && !/organization not found/i.test(String(e?.message || ''));

// ---------- Which organizations this PC runs pipelines for (also on the server; kept here to know whom to ask) ----------
const roles = () => {
  const r = settings().get('pipelines.orgRunners', {});
  return r && typeof r === 'object' ? r : {};
};
function setLocalRole(orgId, role) {
  const r = { ...roles() };
  if (role) r[orgId] = role;
  else delete r[orgId];
  settings().set({ 'pipelines.orgRunners': r });
}

// ---------- Settings → Pipelines: the organization section ----------
/** Every organization I'm in, with what I may do with its pipelines and its runner PCs: [{ org, available, can, runners, me, settings, pipelines }]. */
async function overview() {
  if (!server.signedIn()) return { orgs: [], me: { id: runnerId(), name: pcName() } };
  const { orgs } = await server.listOrgs();
  const out = await Promise.all(
    (orgs || [])
      .filter((o) => !o.status || o.status === 'active')
      .map(async (o) => {
        const org = { id: o.id, name: o.name };
        try {
          const r = await server.req(o.id, 'GET', base(o.id));
          const mine = (r.runners || []).find((x) => x.id === runnerId());
          // (The server is the truth: keep the local list in step with it.)
          if ((mine?.role || null) !== (roles()[o.id] || null)) setLocalRole(o.id, mine?.role || null);
          return { org, available: true, can: r.can, runners: r.runners || [], settings: r.settings || {}, pipelines: (r.pipelines || []).filter((p) => p.needsApproval), waiting: r.waiting || 0, role: mine?.role || null };
        } catch (e) {
          if (isOld(e)) return { org, available: false, state: 'old', text: WORDS.old };
          return { org, available: false, state: e.status === 0 ? 'offline' : 'error', text: String(e.message || e) };
        }
      })
  );
  return { orgs: out.sort((a, b) => a.org.name.localeCompare(b.org.name)), me: { id: runnerId(), name: pcName() } };
}
async function setRole(orgId, role) {
  const r = await server.req(orgId, 'POST', `${base(orgId)}/runners/${enc(runnerId())}`, { role: role || null, name: pcName() });
  setLocalRole(orgId, role || null);
  kick();
  return r;
}
const setBackupAfter = (orgId, minutes) => server.req(orgId, 'POST', `${base(orgId)}/settings`, { backupAfterMin: Math.round(Number(minutes)) });
const approve = (orgId, pipelineId, sha) => server.req(orgId, 'POST', `${base(orgId)}/list/${enc(pipelineId)}/approve`, { sha256: sha }).then((r) => (kick(), r));

// ---------- Triggers of organization pipelines (pipelineRemote.cjs hands these here) ----------
const stateFile = () => require('path').join(E().app.getPath('userData'), 'org-pipelines.json');
let state = null;
function loadState() {
  if (state) return state;
  try {
    state = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {}
  if (!state || typeof state !== 'object') state = {};
  state.hooks = state.hooks && typeof state.hooks === 'object' ? state.hooks : {}; // hookId → orgId
  state.synced = state.synced && typeof state.synced === 'object' ? state.synced : {};
  return state;
}
function saveState() {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(loadState()));
  } catch {}
}
const orgOfHook = (id, config = {}) => config.orgId || loadState().hooks[id] || null;
/**
 * The organization an org trigger belongs to: as remembered, from a pipeline that's on, or by asking each organization
 * (a pipeline opened on another PC than the one that made its link). Remembered once found.
 */
async function findOrg(id, config = {}) {
  let orgId = orgOfHook(id, config) || svc().remoteTriggers().find((t) => String(t.config.hookId) === id && t.config.orgId)?.config.orgId || null;
  if (!orgId) {
    const { orgs } = await server.listOrgs().catch(() => ({ orgs: [] }));
    for (const o of orgs || []) {
      try {
        await server.req(o.id, 'GET', `${base(o.id)}/triggers/${enc(id)}`);
        orgId = o.id;
        break;
      } catch {}
    }
  }
  if (orgId && loadState().hooks[id] !== orgId) {
    loadState().hooks[id] = orgId;
    saveState();
  }
  return orgId;
}
/** The organization a pipeline file belongs to (by its shared folder), or null. */
const orgOfFile = (file) => (file ? server.whereIs(file) : null);

/** Make a trigger on the organization's server for a pipeline saved in its shared folder. */
async function create({ kind, title, pipelineName, config = {}, path: file }) {
  const w = orgOfFile(file);
  if (!w) throw new Error(WORDS.notInFolder);
  const k = kind === 'keaform' || kind === 'kea_form' ? 'kea_form' : kind === 'org-event' || kind === 'org_event' ? 'org_event' : 'webhook';
  const body = { kind: k, title: String(title || pipelineName || '').slice(0, 120), folderId: w.folderId, path: w.rel, status: 'paused' };
  if (k === 'kea_form') body.config = { title: String(config.formTitle || title || 'Form').slice(0, 120), intro: String(config.intro || ''), thanks: String(config.thanks || ''), fields: remote()._test.formFields(config.fields) };
  if (k === 'org_event') body.config = { events: [String(config.events || 'member.joined')] };
  let r;
  try {
    r = await server.req(w.orgId, 'POST', `${base(w.orgId)}/triggers`, body);
  } catch (e) {
    if (isOld(e)) throw new Error(WORDS.old);
    if (e.status === 403) throw new Error(`Your role in ${w.orgName || 'the organization'} doesn’t let you make its pipeline triggers. Ask an admin.`);
    throw e;
  }
  const id = r.trigger.id;
  loadState().hooks[id] = w.orgId;
  saveState();
  const kept = r.secret ? remote().keepSecret(id, { secret: r.secret }) : true;
  return { hookId: id, kind: k, url: r.url, kept, orgId: w.orgId, orgName: w.orgName || '' };
}
async function info(id, config = {}) {
  const orgId = await findOrg(id, config);
  if (!orgId) return { available: true, id, missing: true, text: 'Kea doesn’t know which organization this link belongs to on this PC. Make a new one.' };
  try {
    const r = await server.req(orgId, 'GET', `${base(orgId)}/triggers/${enc(id)}`);
    const t = r.trigger;
    const s = remote().readSecrets()[id] || {};
    const url = t.url && s.secret && t.kind === 'webhook' ? `${t.url.replace(/\/+$/, '')}/${s.secret}` : t.url || null;
    return { available: true, id, kind: t.kind, status: t.status, signed: false, queued: t.queued, running: t.running, lastEventAt: t.lastEventAt, url, hasSecret: !!s.secret || t.kind !== 'webhook', org: true, orgId, needsApproval: !!t.pipeline?.needsApproval, events: t.config?.events || null };
  } catch (e) {
    if (e.status === 404 && !isOld(e)) return { available: true, id, missing: true, text: 'This link was deleted on the organization’s server. Make a new one.' };
    return { available: false, state: isOld(e) ? 'old' : e.status === 0 ? 'offline' : 'error', text: isOld(e) ? WORDS.old : String(e.message || e) };
  }
}
async function rotate(id, config = {}) {
  const orgId = await findOrg(id, config);
  if (!orgId) throw new Error('Kea doesn’t know which organization this link belongs to. Make a new one.');
  const r = await server.req(orgId, 'POST', `${base(orgId)}/triggers/${enc(id)}/rotate`, {});
  remote().keepSecret(id, { secret: r.secret });
  delete loadState().synced[id];
  return info(id, config);
}
async function remove(id, config = {}) {
  const orgId = await findOrg(id, config);
  if (orgId) {
    try {
      await server.req(orgId, 'POST', `${base(orgId)}/triggers/${enc(id)}/remove`, {});
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  remote().forgetSecret(id);
  delete loadState().hooks[id];
  delete loadState().synced[id];
  saveState();
  return true;
}

// ---------- Keeping the organization's triggers on while their pipelines are on here ----------
/** The organization triggers of pipelines that are on on this PC: [{ ...trigger, orgId }]. */
const orgTriggers = () =>
  svc()
    .remoteTriggers()
    .filter((t) => ORG_HOOK.test(String(t.config.hookId)))
    .map((t) => ({ ...t, orgId: orgOfHook(String(t.config.hookId), t.config) }))
    .filter((t) => t.orgId);
async function sync() {
  const st = loadState();
  for (const t of orgTriggers()) {
    const id = String(t.config.hookId);
    const body = { status: 'active', ...(t.type === 'org-event' ? { config: { events: [String(t.config.events || 'member.joined')] } } : {}) };
    const k = JSON.stringify(body);
    if (st.synced[id] === k) continue;
    try {
      await server.req(t.orgId, 'POST', `${base(t.orgId)}/triggers/${enc(id)}`, body);
      st.synced[id] = k;
      svc().setProblem(t.pk, t.node, '');
    } catch (e) {
      // (Someone who may only turn triggers on, not change them: turning it on is enough.)
      if (e.status === 403 && body.config) {
        try {
          await server.req(t.orgId, 'POST', `${base(t.orgId)}/triggers/${enc(id)}`, { status: 'active' });
          st.synced[id] = k;
          continue;
        } catch {}
      }
      if (isOld(e)) svc().setProblem(t.pk, t.node, WORDS.old);
      else if (e.status === 404) svc().setProblem(t.pk, t.node, 'This trigger was deleted on the organization’s server. Make a new one.');
      else if (e.status === 403) svc().setProblem(t.pk, t.node, 'Your role in the organization doesn’t let you turn its pipelines on. Ask someone who runs its pipelines.');
      else if (e.status !== 0) svc().setProblem(t.pk, t.node, String(e.message || e));
    }
  }
  saveState();
}

// ---------- The runner: per organization this PC runs pipelines for ----------
const held = new Map(); // event id → { orgId, at }
const remoteKey = (orgId, id) => `org:${orgId}:${id}`;
const parseKey = (k) => /^org:([^:]+):(.+)$/.exec(String(k || ''));
let stopped = true;
const kicks = new Set();
const kick = () => {
  for (const f of [...kicks]) f();
};
const nap = (ms) =>
  new Promise((resolve) => {
    const t = setTimeout(done, ms);
    t.unref?.();
    function done() {
      clearTimeout(t);
      kicks.delete(done);
      resolve();
    }
    kicks.add(done);
  });
const status = new Map(); // orgId → { at, error, active, takeover }

async function done(orgId, id, kind, body) {
  try {
    await server.req(orgId, 'POST', `${base(orgId)}/events/${enc(id)}/${kind}`, { runner: runnerId(), ...body });
  } catch (e) {
    log('org pipelines: finishing an event', e.message);
  }
  held.delete(id);
}

/** The item a webhook call, form answer or organization event becomes (the same shapes as a person's). */
function itemOf(ev) {
  if (ev.kind === 'org_event') {
    const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
    const json = { eventId: ev.id };
    for (const [k, v] of Object.entries(p)) if (k !== '__proto__' && !Object.prototype.hasOwnProperty.call(json, k)) json[k] = v;
    return { json };
  }
  return remote()._test.itemOf(ev);
}

/** Is this PC's copy the approved version (when it uses saved connections)? { ok } or { ok: false, why }. */
function credentialCheck(t, ev) {
  let buf;
  try {
    buf = server.readFile(t.path);
  } catch {
    return { ok: false, why: 'This PC can’t read its copy of the pipeline.' };
  }
  const uses = ev.pipeline?.connections?.length ? ev.pipeline.connections : usesConnections(buf.toString('utf8'));
  if (!uses.length) return { ok: true };
  if (!ev.pipeline?.approvedSha || sha256(buf) !== ev.pipeline.approvedSha) return { ok: false, why: WORDS.notApproved };
  return { ok: true };
}

async function handle(orgId, events) {
  const triggers = orgTriggers().filter((t) => t.orgId === orgId);
  for (const ev of events) {
    if (held.has(ev.id)) continue;
    held.set(ev.id, { orgId, at: Date.now() });
    const t = triggers.find((x) => String(x.config.hookId) === ev.trigger);
    if (!t) {
      await done(orgId, ev.id, 'fail', { release: true, retryAfterMs: 60_000, error: `The pipeline isn’t on on ${pcName()}.` });
      continue;
    }
    if (svc().seenKey(t.pk, t.node, remoteKey(orgId, ev.id))) {
      await done(orgId, ev.id, 'ack', { status: 'duplicate', summary: `Already ran on ${pcName()}.` });
      continue;
    }
    const ck = credentialCheck(t, ev);
    if (!ck.ok) {
      svc().setProblem(t.pk, t.node, ck.why);
      await done(orgId, ev.id, 'fail', { release: true, retryAfterMs: APPROVAL_RETRY_MS, error: ck.why });
      continue;
    }
    if (t.config.missed === 'skip' && ev.receivedAt < startedAt - 60_000) {
      await done(orgId, ev.id, 'ack', { status: 'skipped', summary: 'Skipped: it came in while the PC was off.' });
      continue;
    }
    const what = t.type === 'org-event' ? 'Organization event' : t.type === 'keaform' ? 'Kea form' : 'Webhook';
    const r = svc().fireEx(t.pk, { node: t.node, type: t.type }, [itemOf(ev)], { note: `${what} (${ev.title || 'organization'})${ev.attempts ? ` (try ${ev.attempts + 1})` : ''}`, remote: [remoteKey(orgId, ev.id)], key: remoteKey(orgId, ev.id) });
    if (r.why === 'dup') await done(orgId, ev.id, 'ack', { status: 'duplicate', summary: `Already ran on ${pcName()}.` });
    else if (!r.id) await done(orgId, ev.id, 'fail', { release: true, retryAfterMs: 60_000, error: r.why === 'capped' ? 'The pipeline turned itself off (too many runs in an hour).' : 'The pipeline is off on this PC.' });
  }
}

function onRunFinished({ remote: ids, status: st, error }) {
  for (const k of ids || []) {
    const m = parseKey(k);
    if (!m) continue;
    const [, orgId, id] = m;
    if (st === 'done') done(orgId, id, 'ack', { status: 'ok', summary: `Ran on ${pcName()}.` });
    else done(orgId, id, 'fail', { error: error || (st === 'stopped' ? 'Stopped on the PC.' : 'The run failed.'), retry: st !== 'stopped' });
  }
}

async function heartbeat() {
  for (const [id, h] of [...held]) {
    if (Date.now() - h.at > 2 * 60_000 && !svc().knowsRemote(remoteKey(h.orgId, id))) {
      await done(h.orgId, id, 'fail', { error: 'The run on this PC was lost (Kea’s window reloaded or closed).', retry: true });
      continue;
    }
    try {
      await server.req(h.orgId, 'POST', `${base(h.orgId)}/events/${enc(id)}/heartbeat`, { runner: runnerId() });
    } catch (e) {
      if (e.status === 409 || e.status === 404) held.delete(id);
    }
  }
}

let startedAt = Date.now();
const loops = new Map(); // orgId → promise
async function orgLoop(orgId) {
  let backoff = 0;
  while (!stopped && roles()[orgId]) {
    try {
      const ids = [...new Set(orgTriggers().filter((t) => t.orgId === orgId).map((t) => String(t.config.hookId)))];
      if (!ids.length || !server.signedIn()) {
        await nap(60_000);
        continue;
      }
      await sync();
      const hub = await server.isHub(orgId);
      const wait = hub ? WAIT_HUB : WAIT_KEAS;
      const r = await server.req(orgId, 'GET', `${base(orgId)}/next?runner=${enc(runnerId())}&wait=${wait}&max=5&triggers=${ids.map(enc).join(',')}`, undefined, { wait });
      status.set(orgId, { at: Date.now(), error: '', active: !!r?.active, takeover: !!r?.takeover, role: r?.role || roles()[orgId] });
      backoff = 0;
      if (Array.isArray(r?.events) && r.events.length) await handle(orgId, r.events);
      // (A backup that isn't needed asks less often: the main is about.)
      else if (r && r.active === false) await nap(hub ? 15_000 : 30_000);
      else if (!hub) await nap(10_000);
    } catch (e) {
      status.set(orgId, { at: Date.now(), error: isOld(e) ? WORDS.old : String(e?.message || e) });
      if (e?.data?.notRunner || e?.status === 403) setLocalRole(orgId, null);
      backoff = Math.min(6, backoff + 1);
      await nap(Math.min(5 * 60_000, 5000 * 2 ** backoff));
    }
  }
  loops.delete(orgId);
}
function reconcile() {
  if (stopped) return;
  for (const orgId of Object.keys(roles())) if (!loops.has(orgId)) loops.set(orgId, orgLoop(orgId).catch((e) => log('org pipelines: loop', e)));
}

// ---------- Start ----------
let hbTimer = null;
let unhook = [];
let recTimer = null;
/** The page's calls (window.api.orgPipelines), then start. `d.ipc`: the pack's ctx.ipc, so they go when Work is off. */
function register(d = {}) {
  log = d.log || log;
  const ipcMain = d.ipc || E().ipcMain;
  const { handleApp } = api.ipcGuard;
  const wrap = (fn) => async (_e, ...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };
  const ID = /^[\w-]{1,80}$/;
  const check = (v) => {
    if (!ID.test(String(v || ''))) throw new Error('Kea doesn’t know which organization that is.');
    return String(v);
  };
  handleApp(ipcMain, 'orgPipelines:overview', wrap(() => overview()));
  handleApp(ipcMain, 'orgPipelines:setRole', wrap((orgId, role) => setRole(check(orgId), ['main', 'backup'].includes(role) ? role : null)));
  handleApp(ipcMain, 'orgPipelines:setBackupAfter', wrap((orgId, min) => setBackupAfter(check(orgId), min)));
  handleApp(ipcMain, 'orgPipelines:approve', wrap((orgId, pid, sha) => approve(check(orgId), String(pid || ''), String(sha || ''))));
  handleApp(ipcMain, 'orgPipelines:status', wrap(() => Object.fromEntries(status)));
  start();
}
function start() {
  if (!stopped) return;
  stopped = false;
  startedAt = Date.now();
  let t = null;
  unhook = [
    svc().onFinished(onRunFinished),
    svc().onChanged(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (stopped) return;
        sync().catch(() => {});
        kick();
      }, 1500);
    })
  ];
  hbTimer = setInterval(() => heartbeat().catch(() => {}), HEARTBEAT_MS);
  hbTimer.unref?.();
  recTimer = setInterval(reconcile, 30_000);
  recTimer.unref?.();
  setTimeout(reconcile, 5000).unref?.();
}
function stop() {
  stopped = true;
  for (const off of unhook.splice(0)) off();
  clearInterval(hbTimer);
  clearInterval(recTimer);
  kick();
}

module.exports = {
  register,
  start,
  stop,
  sync,
  kick,
  create,
  info,
  rotate,
  remove,
  isOrgHook: (id) => ORG_HOOK.test(String(id || '')),
  orgOfFile,
  WORDS,
  _test: {
    setServer: (s) => (server = { ...server, ...s }),
    usesConnections,
    credentialCheck,
    handle,
    heartbeat,
    onRunFinished,
    itemOf,
    overview,
    setRole,
    held,
    roles,
    reconcile,
    loops,
    status,
    reset: () => ((state = null), held.clear(), status.clear(), (startedAt = Date.now())),
    setStartedAt: (t) => (startedAt = t),
    setState: (s) => (state = s)
  }
};
