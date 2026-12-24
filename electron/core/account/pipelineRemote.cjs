// Pipelines from anywhere (Kea 0.136, phase P5): Webhook and Kea form triggers, and this PC as a "runner".
//
// Webhooks and Kea forms are answered by the Kea account server, so they take events while this PC is off. A PC with
// "This PC runs my pipelines when I'm away" on (Settings → Pipelines, on by default) asks the server for them (a
// long-poll, only while a pipeline with such a trigger is on), runs each through
// the trigger service (pipelineTriggers.cjs: the same queue, missed-run policy, hourly cap, tray and log as triggers on
// this PC), keeps the server's 5-minute lease alive while it runs, and acknowledges it when the run ends (the server then
// drops the event). The server design is KeaC's server/pipelines.mjs (docs/protocol.md section 9).
//
// Older account servers without `pipelineQueue` in their features: the two triggers say plainly that they need a newer
// Kea account server, and stay off. Nothing else changes.
//
// What stays on this PC: a webhook's address secret and signing key (shown once by the server), sealed with Windows'
// protection in userData/pipeline-hooks.bin; nothing is kept when that protection isn't available (the person can make a
// new link instead). The pipeline file only holds the public id (hookId), so sharing a pipeline never shares a secret.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const FEATURE = 'pipelineQueue';
const WORDS = {
  old: 'Webhooks and Kea forms need a newer Kea account server. They stay off until it’s updated; everything else in your pipelines works.',
  signedOut: 'Sign in to your Kea account to use webhooks and Kea forms (they’re answered by Kea’s server while this PC is off).',
  offline: 'Can’t reach the Kea account server right now. Calls to your webhooks and forms wait there; Kea picks them up when it can reach it.'
};
const WAIT_MS = 25_000;
const HEARTBEAT_MS = 60_000;

let electron = null;
const E = () => electron || (electron = require('electron'));
const settings = () => require('../settings.cjs');
const svc = () => require('../jobs/pipelineTriggers.cjs');
// The Kea account server, swappable in tests: { req(method, path, body, opts), signedIn(), features(), url(), fetch(url, init) }.
let server = {
  req: (...a) => require('./hub.cjs').req(...a),
  signedIn: () => require('./hub.cjs').signedIn(),
  features: () => require('./features.cjs').accountFeatures(),
  url: () => require('./hub.cjs').url(),
  fetch: (url, init) => E().net.fetch(url, init)
};
let log = () => {};
// Organization pipelines (Kea 0.138): triggers with ids "o" + 26 letters belong to an organization and are kept by its
// server. The Work pack runs them while it is on and gives its half here (orgLinks); this module leaves them alone and
// hands their link calls there. While Work is off, an organization's link says so.
const WORK_OFF = 'This belongs to an organization. Turn on Work (Settings → Packs) to use it.';
const workOff = async () => {
  throw new Error(WORK_OFF);
};
const NO_ORG = { orgOfFile: () => null, create: workOff, info: async () => ({ available: false, state: 'off', text: WORK_OFF }), rotate: workOff, remove: workOff };
let orgLinks = null;
const org = () => orgLinks || NO_ORG;
/** The Work pack's half ({ orgOfFile, create, info, rotate, remove }), or null when it is turned off. */
const setOrgLinks = (impl) => void (orgLinks = impl || null);
const ORG_HOOK = /^o[a-z2-7]{26}$/;
const isOrg = (id) => ORG_HOOK.test(String(id || ''));
/** The person's own Webhook and Kea form steps of pipelines that are on (not an organization's). */
const ownTriggers = () => svc().remoteTriggers().filter((t) => !isOrg(t.config.hookId) && t.type !== 'org-event');

// ---------- This PC ----------
function runnerId() {
  let id = String(settings().get('pipelines.runnerId', '') || '');
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) {
    id = crypto.randomBytes(9).toString('base64url');
    settings().set({ 'pipelines.runnerId': id });
  }
  return id;
}
// (Paused while the Pipelines pack is turned off: this PC takes no runs.)
let paused = false;
const setPaused = (v) => void (paused = v === true);
const runnerOn = () => !paused && settings().get('pipelines.runner', true) !== false;
/** Whether this PC runs pipelines sent from the person's other PCs (off until turned on here: Settings → Pipelines). */
const takesRuns = () => runnerOn() && settings().get('pipelines.takeRuns', false) === true;
const pcName = () => String(settings().get('pipelines.runnerName', '') || os.hostname()).slice(0, 60);

// ---------- Secrets kept on this PC (sealed with Windows' protection) ----------
const secretsFile = () => path.join(E().app.getPath('userData'), 'pipeline-hooks.bin');
let secrets = null;
function readSecrets() {
  if (secrets) return secrets;
  secrets = {};
  try {
    const { safeStorage } = E();
    if (safeStorage?.isEncryptionAvailable?.()) secrets = JSON.parse(safeStorage.decryptString(fs.readFileSync(secretsFile()))) || {};
  } catch {}
  return secrets;
}
function keepSecret(id, patch) {
  const s = readSecrets();
  s[id] = { ...(s[id] || {}), ...patch };
  for (const k of Object.keys(s[id])) if (s[id][k] == null) delete s[id][k];
  return writeSecrets();
}
function writeSecrets() {
  const s = readSecrets();
  try {
    const { safeStorage } = E();
    if (!safeStorage?.isEncryptionAvailable?.()) return false;
    fs.mkdirSync(path.dirname(secretsFile()), { recursive: true });
    fs.writeFileSync(`${secretsFile()}.tmp`, safeStorage.encryptString(JSON.stringify(s)));
    fs.renameSync(`${secretsFile()}.tmp`, secretsFile());
    return true;
  } catch (e) {
    log('pipeline remote: keeping a secret failed', e);
    return false;
  }
}
function forgetSecret(id) {
  delete readSecrets()[id];
  writeSecrets();
}

// ---------- Can webhooks and forms be used here? ----------
let lastAvail = { state: 'unknown', at: 0 };
/** { ok, state: ok | signedOut | old | offline, text } */
async function availability() {
  if (!server.signedIn()) return (lastAvail = { ok: false, state: 'signedOut', text: WORDS.signedOut, at: Date.now() });
  let f = [];
  try {
    f = (await server.features()) || [];
  } catch {}
  if (!f.length) return (lastAvail = { ok: false, state: 'offline', text: WORDS.offline, at: Date.now() });
  if (!f.includes(FEATURE)) return (lastAvail = { ok: false, state: 'old', text: WORDS.old, at: Date.now() });
  return (lastAvail = { ok: true, state: 'ok', text: '', at: Date.now() });
}
async function must() {
  const a = await availability();
  if (!a.ok) throw new Error(a.text);
}

// ---------- A Kea form's fields (one per line, like "Manual start with a form"; files can't be sent to a web page) ----------
function formFields(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf(':');
    let label = (i >= 0 ? line.slice(0, i) : line).trim();
    const kindText = (i >= 0 ? line.slice(i + 1) : '').trim();
    const required = /\*$/.test(label);
    label = label.replace(/\*+$/, '').trim().slice(0, 80);
    if (!label || out.some((f) => f.label === label)) continue;
    const k = kindText.toLowerCase();
    let kind = 'text';
    let options;
    if (/^(long ?text|paragraph|notes?)$/.test(k)) kind = 'longtext';
    else if (/^(number|amount|count)$/.test(k)) kind = 'number';
    else if (/^date$/.test(k)) kind = 'date';
    else if (/^(e-?mail|email address)$/.test(k)) kind = 'email';
    else if (/^(yes ?\/ ?no|yes or no|checkbox|tick)$/.test(k)) kind = 'yesno';
    else if (/^(file|files|document|attachment)s?$/.test(k)) continue;
    else if (/^(choice|choose|one of)\b/.test(k)) {
      options = kindText
        .replace(/^(choice|choose|one of)\s*/i, '')
        .split(/\s*[/,|]\s*/)
        .map((o) => o.trim())
        .filter(Boolean)
        .slice(0, 30);
      kind = options.length ? 'choice' : 'text';
    }
    out.push({ label, kind, required, ...(kind === 'choice' ? { options } : {}) });
    if (out.length >= 30) break;
  }
  return out;
}
/** What the server keeps for a trigger: its status, this PC, the missed-run policy, how long events wait, a form's page. */
function serverShape(t) {
  const c = t.config || {};
  const days = Math.max(1 / 24, Math.min(30, Number(c.keepDays) || 7));
  return {
    status: 'active',
    title: String(t.title || '').slice(0, 120),
    pipelineName: String(t.name || '').slice(0, 120),
    runner: runnerOn() ? runnerId() : null,
    catchUp: ['each', 'once', 'skip'].includes(c.missed) ? c.missed : 'each',
    expireHours: Math.round(days * 24),
    // (Signed mode is changed only by its own switch, at once: never by a sync of an older saved file.)
    ...(t.type === 'keaform' ? { config: { title: String(c.formTitle || t.title || 'Form').slice(0, 120), intro: String(c.intro || '').slice(0, 1000), thanks: String(c.thanks || '').slice(0, 1000), fields: formFields(c.fields) } } : {})
  };
}

// ---------- Keeping the server's triggers in step with the pipelines that are on ----------
const stateFile = () => path.join(E().app.getPath('userData'), 'pipeline-remote.json');
let state = null;
function loadState() {
  if (state) return state;
  try {
    state = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {}
  if (!state || typeof state !== 'object') state = {};
  state.synced = state.synced && typeof state.synced === 'object' ? state.synced : {};
  // (Acknowledgements that couldn't be sent yet are kept on disk, so a restart doesn't lose them and run the event
  // again. Audit M5.)
  state.pending = Array.isArray(state.pending) ? state.pending.slice(-500) : [];
  return state;
}
function saveState() {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(loadState()));
  } catch {}
}
let registeredAs = '';
async function registerRunner() {
  const want = JSON.stringify([runnerId(), pcName(), runnerOn(), takesRuns()]);
  if (registeredAs === want) return;
  // (`forms`: the newest form of a sent run this Kea can run: 2, a pipeline's folder. An older Kea leaves it out.)
  await server.req('PUT', `/v1/pipelines/runners/${runnerId()}`, { name: pcName(), on: runnerOn(), jobs: takesRuns(), forms: 2 });
  registeredAs = want;
}
let syncing = null;
/** Tell the server which webhooks and forms are on (and for this PC); turn off the ones no longer on. */
async function sync() {
  if (syncing) return syncing;
  syncing = (async () => {
    const list = ownTriggers();
    const a = await availability();
    for (const t of list) svc().setProblem(t.pk, t.node, a.ok || a.state === 'offline' ? '' : a.text);
    if (!a.ok) return a;
    const st = loadState();
    if (list.length || runnerOn()) await registerRunner().catch((e) => log('pipeline remote: register', e.message));
    const seen = new Set();
    for (const t of list) {
      const id = String(t.config.hookId);
      if (seen.has(id)) {
        svc().setProblem(t.pk, t.node, 'Another pipeline that’s on uses the same link (a copied pipeline?). Make a new link for this one.');
        continue;
      }
      seen.add(id);
      const body = serverShape(t);
      const k = JSON.stringify(body);
      if (st.synced[id] === k) continue;
      try {
        await server.req('PATCH', `/v1/pipelines/triggers/${encodeURIComponent(id)}`, body);
        st.synced[id] = k;
        svc().setProblem(t.pk, t.node, '');
      } catch (e) {
        if (e.status === 404) svc().setProblem(t.pk, t.node, `This ${t.type === 'keaform' ? 'form' : 'webhook'} was deleted on the Kea account server, or belongs to another Kea account. Make a new ${t.type === 'keaform' ? 'form page' : 'link'}.`);
        else if (e.status !== 0) svc().setProblem(t.pk, t.node, String(e.message || e));
      }
    }
    for (const id of Object.keys(st.synced)) {
      if (seen.has(id)) continue;
      try {
        await server.req('PATCH', `/v1/pipelines/triggers/${encodeURIComponent(id)}`, { status: 'paused' });
        delete st.synced[id];
      } catch (e) {
        if (e.status === 404) delete st.synced[id];
      }
    }
    saveState();
    return a;
  })().finally(() => (syncing = null));
  return syncing;
}

// ---------- The runner: wait for events, run them, keep their leases, acknowledge them ----------
let stopped = true;
let kickFn = null;
const nap = (ms) =>
  new Promise((resolve) => {
    const t = setTimeout(done, ms);
    t.unref?.();
    function done() {
      clearTimeout(t);
      kickFn = null;
      resolve();
    }
    kickFn = done;
  });
/** Wake the loop now (a pipeline was turned on, signed in, the switch changed). */
const kick = () => kickFn?.();
const held = new Map(); // server event id → { at }
// Acknowledgements that couldn't be sent yet ({ id, kind, body, at }): in the state file (loadState().pending).
const pendingDone = () => loadState().pending;
let startedAt = Date.now();
let lastPoll = { at: 0, error: '' };

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** What a webhook call or form answer becomes for the pipeline (the trigger's items). */
function itemOf(ev) {
  const p = ev.payload || {};
  const at = new Date(ev.receivedAt || Date.now()).toISOString();
  if (ev.kind === 'kea_form') {
    const answers = p.answers && typeof p.answers === 'object' ? p.answers : {};
    const json = { responseId: ev.id, submittedAt: p.submittedAt || at, answers };
    // (Own keys only: an answer to a field called "constructor" is that answer; "__proto__" stays in answers. Audit L5.)
    for (const [k, v] of Object.entries(answers)) if (!own(json, k) && k !== '__proto__') json[k] = v;
    return { json };
  }
  const body = p.body;
  const json = { body: body ?? null, query: p.query || {}, headers: p.headers || {}, method: p.method || 'POST', receivedAt: p.receivedAt || at, eventId: ev.id };
  if (body && typeof body === 'object' && !Array.isArray(body)) for (const [k, v] of Object.entries(body)) if (!own(json, k) && k !== '__proto__') json[k] = v;
  return { json, ...(typeof body === 'string' ? { text: body } : {}) };
}

async function done(id, kind, body) {
  try {
    await server.req('POST', `/v1/pipelines/events/${encodeURIComponent(id)}/${kind}`, { runner: runnerId(), ...body });
  } catch (e) {
    // Offline: sent later. Lost (409, the lease ran out and another PC took it) or gone (404): nothing to do.
    if (e.status === 0 || e.status >= 500) {
      pendingDone().push({ id, kind, body, at: Date.now() });
      saveState();
    }
  }
  held.delete(id);
}

/** Hand a batch of claimed events to the trigger service, with the trigger's missed-run policy. */
async function handle(events) {
  const byTrigger = new Map();
  for (const ev of events) {
    if (held.has(ev.id)) continue;
    held.set(ev.id, { at: Date.now() });
    if (!byTrigger.has(ev.trigger)) byTrigger.set(ev.trigger, []);
    byTrigger.get(ev.trigger).push(ev);
  }
  const triggers = ownTriggers();
  for (const [hookId, list] of byTrigger) {
    const t = triggers.find((x) => String(x.config.hookId) === hookId);
    if (!t) {
      for (const ev of list) await done(ev.id, 'fail', { release: true, error: 'The pipeline isn’t on on this PC.' });
      continue;
    }
    const policy = t.config.missed || 'each';
    const what = t.type === 'keaform' ? 'Kea form' : 'Webhook';
    // An event this PC already ran (the server sent it again: its acknowledgement was lost, or the lease ran out while
    // Kea restarted) is acknowledged as a duplicate, not run twice. Audit M5.
    const dups = list.filter((ev) => svc().seenKey(t.pk, t.node, `remote:${ev.id}`));
    for (const ev of dups) await done(ev.id, 'ack', { status: 'duplicate', summary: `Already ran on ${pcName()}.` });
    let run = list.filter((ev) => !dups.includes(ev));
    if (!run.length) continue;
    if (policy === 'skip') {
      // Missed: came in before this PC started asking (while it was off or away).
      const missed = list.filter((ev) => ev.receivedAt < startedAt - 60_000);
      run = list.filter((ev) => !missed.includes(ev));
      for (const ev of missed) await done(ev.id, 'ack', { status: 'skipped', summary: 'Skipped: it came in while the PC was off.' });
      if (missed.length) svc().logLine({ path: t.path, name: t.name, node: t.node, type: t.type, what: 'skipped', text: `${what}: skipped ${missed.length} that came in while the PC was off.` });
    }
    if (!run.length) continue;
    const groups = policy === 'once' && run.length > 1 ? [run] : run.map((ev) => [ev]);
    for (const g of groups) {
      const items = g.map(itemOf);
      const note = g.length > 1 ? `${what}: ${g.length} that came in while the PC was off, in one run` : `${what}: ${t.type === 'keaform' ? 'a new answer' : 'a call'}${g[0].attempts ? ` (try ${g[0].attempts + 1})` : ''}`;
      const r = svc().fireEx(t.pk, { node: t.node, type: t.type }, items, { note, remote: g.map((ev) => ev.id), key: `remote:${g[0].id}`, keys: g.slice(1).map((ev) => `remote:${ev.id}`) });
      if (r.why === 'dup') for (const ev of g) await done(ev.id, 'ack', { status: 'duplicate', summary: `Already ran on ${pcName()}.` });
      else if (!r.id) for (const ev of g) await done(ev.id, 'fail', { release: true, error: r.why === 'capped' ? 'The pipeline turned itself off (too many runs in an hour).' : 'The pipeline is off on this PC.' });
    }
  }
}

function onRunFinished({ remote, status, error, job, files }) {
  if (job) return jobEnded(job, status, error, files);
  const ok = status === 'done';
  for (const id of remote || []) {
    // (An organization's events are acknowledged by orgPipelines.cjs.)
    if (String(id).startsWith('org:')) continue;
    if (ok) done(id, 'ack', { status: 'ok', summary: `Ran on ${pcName()}.` });
    else done(id, 'fail', { error: error || (status === 'stopped' ? 'Stopped on the PC.' : 'The run failed.'), retry: status !== 'stopped' });
  }
}

async function heartbeat() {
  await jobsHeartbeat().catch(() => {});
  const waiting = pendingDone().splice(0);
  if (waiting.length) saveState();
  for (const p of waiting) await done(p.id, p.kind, p.body);
  // An event whose run the trigger service no longer knows (the page reloaded or crashed mid-run) is handed back to
  // the server to try again, not kept alive forever (audit L1). A moment's grace for the hand-over.
  for (const [id, h] of [...held]) if (Date.now() - h.at > 2 * 60_000 && !svc().knowsRemote(id)) await done(id, 'fail', { error: 'The run on this PC was lost (Kea’s window reloaded or closed).', retry: true });
  for (const id of [...held.keys()]) {
    try {
      await server.req('POST', `/v1/pipelines/events/${encodeURIComponent(id)}/heartbeat`, { runner: runnerId() });
    } catch (e) {
      if (e.status === 409 || e.status === 404) held.delete(id);
    }
  }
}

/** The ids this PC asks for: the Webhook and Kea form steps of its pipelines that are on. */
const wanted = () => [...new Set(ownTriggers().map((t) => String(t.config.hookId)))];

async function loop() {
  let backoff = 0;
  while (!stopped) {
    try {
      const ids = wanted();
      // (Runs sent from my other PCs: only with a Kea account server that has them; an older one would hand out every
      // webhook event to a PC asking for none.)
      const jobsToo = takesRuns() && server.signedIn() && (await jobsServer());
      if ((!ids.length && !jobsToo) || !runnerOn() || !server.signedIn()) {
        await nap(60_000);
        continue;
      }
      const a = await sync();
      if (!a?.ok) {
        await nap(a?.state === 'offline' ? 60_000 : 5 * 60_000);
        continue;
      }
      // (jobs=2: folders too, from a server that has them; jobs=1 asks an older server for the older form only.)
      const forms = jobsToo && (await jobs2Server()) ? 2 : 1;
      const which = ids.length ? `&triggers=${ids.map(encodeURIComponent).join(',')}` : '&notriggers=1';
      const r = await server.req('GET', `/v1/pipelines/next?runner=${encodeURIComponent(runnerId())}&wait=${WAIT_MS}&max=5${which}${jobsToo ? `&jobs=${forms}` : ''}`, undefined, { timeout: WAIT_MS + 10_000 });
      lastPoll = { at: Date.now(), error: '' };
      backoff = 0;
      if (Array.isArray(r?.events) && r.events.length) await handle(r.events);
      if (Array.isArray(r?.jobs) && r.jobs.length) await takeJobs(r.jobs);
    } catch (e) {
      lastPoll = { at: Date.now(), error: String(e?.message || e) };
      if (e?.data?.notRunner) registeredAs = '';
      backoff = Math.min(6, backoff + 1);
      await nap(Math.min(5 * 60_000, 5000 * 2 ** backoff));
    }
  }
}

// ---------- Runs sent between my PCs ("Run on: Desktop"; docs/contracts/stage12.md, section 5) ----------
// What travels through the Kea account server is the pipeline's folder: its description, its instructions and the
// scripts built for it, as text (KeaC 0.43 "pipelineJobs2", payload { v: 2, files }). Footage, renders and other big
// files never do: the desktop reads its own copies and keeps what it makes (owner 2026-12-20: syncing videos "will
// kill bandwidth and make lag"). The laptop gets a notice with the names of the files it made.
//
// The older form (Kea 0.189 to 0.208, KeaC 0.39 "pipelineJobs", payload { v: 1, flow }: the pipeline's steps as
// text) is still taken: a PC with an older Kea can send this PC a run, and the Pipelines pack converts it into a
// folder and runs that. This Kea only sends folders, and the server says plainly when the PC it is sent to has a
// Kea too old to run one.
const JOBS = 'pipelineJobs';
const JOBS2 = 'pipelineJobs2';
const JOB_WORDS = {
  old: 'Running a pipeline on another PC needs a newer Kea account server.',
  self: 'That’s this PC. Use Run.',
  off: 'Pipelines is switched off on this PC (Settings → Packs).'
};
const hasFeature = async (name) => {
  try {
    return ((await server.features()) || []).includes(name);
  } catch {
    return false;
  }
};
const jobsServer = () => hasFeature(JOBS);
const jobs2Server = () => hasFeature(JOBS2);
/** What the Pipelines pack offers by name (it packs, unpacks and converts; this file only carries). */
const pack = (name, ...args) => {
  const r = require('../packs/loader.cjs').ask(name, ...args);
  if (r === undefined) throw new Error(JOB_WORDS.off);
  return r;
};
const jobsHeld = new Map(); // job id → { at }
const jobsToTell = []; // finishes that couldn't be sent yet: { id, body }

/** Kea cloud on this PC (null when it's off). */
function cloudRootHere() {
  try {
    const kc = require('./keaCloud.cjs');
    return kc.enabled() ? kc.root() : null;
  } catch {
    return null;
  }
}
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * The sending PC's Kea cloud folder, written in the pipeline's text (its instructions, its description, a script),
 * becomes this PC's (a different user name or drive): as it is written in JSON, in plain text, and with forward
 * slashes. A folder that only starts the same ("Kea cloudy") is left. Pure: tested.
 */
function rewriteRoots(text, from, to) {
  if (!from || !to || from === to) return text;
  let out = String(text);
  for (const [a, b] of [
    [JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1)],
    [from, to],
    [from.replace(/\\/g, '/'), to.replace(/\\/g, '/')]
  ]) {
    if (a === b) continue;
    const bb = b.replace(/\$/g, '$$$$');
    out = out.replace(new RegExp(`${escRe(a)}(?![\\w-])`, 'gi'), bb);
  }
  return out;
}
/**
 * Where a sent pipeline's folder is on this PC: the same place in Kea cloud, or "Sent from other PCs" in Documents.
 * (`rel` is the folder's place in the sender's Kea cloud; an older Kea sends its .keaflow file's.) Pure: tested.
 */
function placeForJob(payload, { cloudRoot, fallbackDir }) {
  const name = String(payload?.name || 'Pipeline').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 80) || 'Pipeline';
  const rel = String(payload?.rel || '').replace(/\.keaflow$/i, '');
  if (cloudRoot && rel && !rel.split('/').some((x) => x === '..' || x === '') && !path.isAbsolute(rel)) {
    const full = path.join(cloudRoot, ...rel.split('/'));
    const back = path.relative(cloudRoot, full);
    if (back && !back.startsWith('..') && !path.isAbsolute(back)) return full;
  }
  return path.join(fallbackDir, name);
}

async function takeJobs(list) {
  for (const j of list) {
    if (jobsHeld.has(j.id)) continue;
    jobsHeld.set(j.id, { at: Date.now() });
    try {
      const p = j.payload || {};
      if (!takesRuns()) throw new Error(`${pcName()} is set not to take runs from your other PCs.`);
      const cloudRoot = cloudRootHere();
      const dir = placeForJob(p, { cloudRoot, fallbackDir: path.join(E().app.getPath('documents'), 'Kea pipelines', 'Sent from other PCs') });
      let took;
      if (Array.isArray(p.files)) {
        // The folder as it was sent; the sender's Kea cloud folder, where its text names it, becomes this PC's.
        took = pack('pipelines.take', { ...p, files: p.files.map((f) => (f && typeof f.text === 'string' ? { ...f, text: rewriteRoots(f.text, p.cloudRoot, cloudRoot) } : f)) }, dir);
      } else if (p.flow && typeof p.flow === 'string') {
        // (An older Kea sent it: the pipeline as its steps. It becomes a folder here.)
        took = pack('pipelines.takeOld', rewriteRoots(p.flow, p.cloudRoot, cloudRoot), dir);
      } else throw new Error('The pipeline didn’t come through. Send it again.');
      svc().fireJob({ job: j.id, path: took.file, from: j.fromName || 'another PC', name: j.pipelineName || took.name || p.name || '', approved: took.approved || '' });
    } catch (e) {
      await jobEnded(j.id, 'failed', String(e?.message || e), []);
    }
  }
}
async function tellJob(id, body) {
  try {
    await server.req('POST', `/v1/pipelines/jobs/${encodeURIComponent(id)}/finish`, { runner: runnerId(), ...body });
  } catch (e) {
    if (e.status === 0 || e.status >= 500) jobsToTell.push({ id, body, n: 1 });
  }
}
function jobEnded(id, status, error, files) {
  jobsHeld.delete(id);
  const st = status === 'done' ? 'done' : status === 'stopped' ? 'stopped' : 'failed';
  return tellJob(id, { status: st, summary: st === 'done' ? `Finished on ${pcName()}.` : error || (st === 'stopped' ? 'Stopped.' : 'The run failed.'), files: files || [] });
}
async function jobsHeartbeat() {
  for (const t of jobsToTell.splice(0)) if (t.n < 20) await tellJob(t.id, t.body).catch(() => {});
  for (const [id, h] of [...jobsHeld]) {
    // (Kea's window reloaded or crashed mid-run: the run is gone, so the server is told now, not in 5 minutes.)
    if (Date.now() - h.at > 2 * 60_000 && !svc().knowsJob(id)) {
      await jobEnded(id, 'failed', 'The run on this PC was lost (Kea’s window reloaded or closed).', []);
      continue;
    }
    try {
      const r = await server.req('POST', `/v1/pipelines/jobs/${encodeURIComponent(id)}/progress`, { runner: runnerId() });
      if (r?.cancel) svc().stopJob(id);
    } catch (e) {
      if (e.status === 409 || e.status === 404) {
        jobsHeld.delete(id);
        svc().stopJob(id);
      }
    }
  }
}

// From the sending PC.
/** Send a pipeline to run on another of my PCs. `path`: its description file (or its folder). */
async function sendRun({ to, path: file, name }) {
  await must();
  if (!(await jobs2Server())) throw new Error(JOB_WORDS.old);
  if (String(to) === runnerId()) throw new Error(JOB_WORDS.self);
  if (!file) throw new Error('There’s no pipeline to send.');
  const payload = pack('pipelines.payload', String(file));
  const cloudRoot = cloudRootHere();
  const dir = /\.keapipe$/i.test(String(file)) ? path.dirname(path.resolve(String(file))) : path.resolve(String(file));
  let rel = '';
  if (cloudRoot) {
    const r = path.relative(cloudRoot, dir);
    if (r && !r.startsWith('..') && !path.isAbsolute(r)) rel = r.split(path.sep).join('/');
  }
  const pipelineName = String(name || payload.name || path.basename(dir)).slice(0, 120);
  return server.req('POST', '/v1/pipelines/jobs', { to: String(to), from: runnerId(), fromName: pcName(), pipelineName, form: 2, payload: { ...payload, rel, cloudRoot: cloudRoot || '' } });
}
async function jobs(n = 30) {
  await must();
  if (!(await jobsServer())) return { jobs: [], old: true };
  return server.req('GET', `/v1/pipelines/jobs?runner=${encodeURIComponent(runnerId())}&limit=${Math.max(1, Math.min(100, Number(n) || 30))}`);
}
async function cancelJob(id) {
  await must();
  return server.req('POST', `/v1/pipelines/jobs/${encodeURIComponent(String(id))}/cancel`, {});
}
async function setTakeRuns(on) {
  settings().set({ 'pipelines.takeRuns': !!on, ...(on ? { 'pipelines.runner': true } : {}) });
  registeredAs = '';
  const a = await availability();
  if (a.ok) await registerRunner();
  kick();
  return runners();
}

// ---------- What the step's panel and Settings use ----------
const hookUrl = (base, kind, id, secret) => `${String(base).replace(/\/+$/, '')}/${kind === 'kea_form' ? 'f' : 'h'}/${id}${secret && kind === 'webhook' ? `/${secret}` : ''}`;
async function create({ kind, title, pipelineName, config, path: file }) {
  // A pipeline in an organization's shared folder belongs to the organization: its triggers are made there.
  if (kind === 'org-event' || (file && org().orgOfFile(file))) return org().create({ kind, title, pipelineName, config: config || {}, path: file });
  await must();
  const k = kind === 'keaform' || kind === 'kea_form' ? 'kea_form' : 'webhook';
  const body = { kind: k, title: String(title || '').slice(0, 120), pipelineName: String(pipelineName || '').slice(0, 120), status: 'paused' };
  if (k === 'kea_form') body.config = { title: String(config?.formTitle || title || 'Form').slice(0, 120), intro: String(config?.intro || ''), thanks: String(config?.thanks || ''), fields: formFields(config?.fields) };
  const r = await server.req('POST', '/v1/pipelines/triggers', body);
  const id = r.trigger.id;
  const kept = r.secret ? keepSecret(id, { secret: r.secret }) : true;
  return { hookId: id, kind: k, url: r.url, kept };
}
async function info(id) {
  if (isOrg(id)) return org().info(id);
  const a = await availability();
  if (!a.ok) return { available: false, state: a.state, text: a.text };
  try {
    const r = await server.req('GET', `/v1/pipelines/triggers/${encodeURIComponent(id)}`);
    const s = readSecrets()[id] || {};
    const t = r.trigger;
    return { available: true, id, kind: t.kind, status: t.status, signed: t.signed, queued: t.queued, running: t.running, lastEventAt: t.lastEventAt, url: s.secret ? hookUrl(new URL(r.url).origin, t.kind, id, s.secret) : r.url, hasSecret: !!s.secret || t.kind === 'kea_form', signingKey: t.signed ? s.signingKey || null : null };
  } catch (e) {
    if (e.status === 404) return { available: true, id, missing: true, text: 'This link was deleted, or belongs to another Kea account. Make a new one.' };
    return { available: false, state: e.status === 0 ? 'offline' : 'error', text: e.status === 0 ? WORDS.offline : String(e.message || e) };
  }
}
async function rotate(id, { signed = false } = {}) {
  if (isOrg(id)) {
    if (signed) throw new Error('Signed calls aren’t available for an organization’s webhooks yet. Keep the link secret instead.');
    return org().rotate(id);
  }
  await must();
  const r = await server.req('POST', `/v1/pipelines/triggers/${encodeURIComponent(id)}/rotate`, signed ? { signed: true } : {});
  if (signed) keepSecret(id, { signingKey: r.signingKey });
  else keepSecret(id, { secret: r.secret });
  delete loadState().synced[id];
  return info(id);
}
async function setSigned(id, on) {
  if (on) return rotate(id, { signed: true });
  await must();
  await server.req('PATCH', `/v1/pipelines/triggers/${encodeURIComponent(id)}`, { signed: false });
  keepSecret(id, { signingKey: null });
  delete loadState().synced[id];
  return info(id);
}
async function remove(id) {
  if (isOrg(id)) return org().remove(id);
  await must();
  try {
    await server.req('DELETE', `/v1/pipelines/triggers/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  forgetSecret(id);
  delete loadState().synced[id];
  saveState();
  return true;
}
/** Calls the webhook's own address once, the way another service would (signed when it's in signed mode). */
async function testCall(id) {
  const i = await info(id);
  if (!i.available) throw new Error(i.text);
  if (i.missing) throw new Error(i.text);
  if (i.kind !== 'webhook') throw new Error('Only a webhook can be test-called.');
  if (i.status !== 'active') throw new Error('Turn the pipeline on (“Active” in its toolbar) first: a webhook that’s off refuses calls.');
  if (!i.hasSecret && !i.signed) throw new Error('This PC doesn’t have the link’s secret. Make a new secret (Advanced) to see the full link here.');
  if (i.signed && !i.signingKey) throw new Error('This PC doesn’t have the signing key. Make a new signing key (Advanced) first.');
  const body = JSON.stringify({ test: true, from: 'Kea', message: 'A test call from the Webhook step', at: new Date().toISOString() });
  const headers = { 'content-type': 'application/json', 'user-agent': 'Kea test call' };
  if (i.signed) {
    const t = Math.floor(Date.now() / 1000);
    headers['x-kea-signature'] = `t=${t},v1=${crypto.createHmac('sha256', Buffer.from(i.signingKey, 'base64url')).update(`${t}.${body}`).digest('hex')}`;
  }
  const res = await server.fetch(i.signed ? i.url.replace(/(\/h\/[a-z2-7]{26})\/.*$/, '$1') : i.url, { method: 'POST', headers, body });
  let j = {};
  try {
    j = await res.json();
  } catch {}
  kick();
  if (res.status === 202 || res.status === 200) return { ok: true, text: 'Sent. The run starts on a PC that runs your pipelines (this one, if its switch in Settings → Pipelines is on).' };
  return { ok: false, text: j.error || `The server answered ${res.status}.` };
}
async function runners() {
  const a = await availability();
  const me = { id: runnerId(), name: pcName(), on: runnerOn(), takeRuns: takesRuns() };
  if (!a.ok) return { available: false, state: a.state, text: a.text, me, list: [] };
  try {
    const r = await server.req('GET', '/v1/pipelines/runners');
    return { available: true, me, list: r.runners || [], lastPoll, jobs: await jobsServer() };
  } catch (e) {
    return { available: false, state: 'offline', text: e.status === 0 ? WORDS.offline : String(e.message || e), me, list: [] };
  }
}
async function setRunner(on, name) {
  const s = { 'pipelines.runner': !!on };
  if (typeof name === 'string') s['pipelines.runnerName'] = name.trim().slice(0, 60);
  settings().set(s);
  loadState().synced = {};
  registeredAs = '';
  const a = await availability();
  if (a.ok) {
    await registerRunner();
    await sync();
  }
  kick();
  return runners();
}
async function removeRunner(id) {
  await must();
  if (id === runnerId()) settings().set({ 'pipelines.runner': false });
  await server.req('DELETE', `/v1/pipelines/runners/${encodeURIComponent(id)}`);
  registeredAs = '';
  return runners();
}
async function runs(n = 50) {
  await must();
  return server.req('GET', `/v1/pipelines/runs?limit=${Math.max(1, Math.min(200, Number(n) || 50))}`);
}

// ---------- Start ----------
let hbTimer = null;
function register(d = {}) {
  log = d.log || log;
  const { ipcMain } = E();
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const wrap = (fn) => async (_e, ...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };
  const id = (v) => {
    const s = String(v || '');
    if (!/^o?[a-z2-7]{26}$/.test(s)) throw new Error('That isn’t a webhook or form id.');
    return s;
  };
  handleApp(ipcMain, 'pipelines:remote:availability', wrap(() => availability()));
  handleApp(ipcMain, 'pipelines:remote:create', wrap((a) => create(a || {})));
  handleApp(ipcMain, 'pipelines:remote:info', wrap((h) => info(id(h))));
  handleApp(ipcMain, 'pipelines:remote:rotate', wrap((h) => rotate(id(h))));
  handleApp(ipcMain, 'pipelines:remote:setSigned', wrap((h, on) => setSigned(id(h), !!on)));
  handleApp(ipcMain, 'pipelines:remote:remove', wrap((h) => remove(id(h))));
  handleApp(ipcMain, 'pipelines:remote:test', wrap((h) => testCall(id(h))));
  handleApp(ipcMain, 'pipelines:remote:runners', wrap(() => runners()));
  handleApp(ipcMain, 'pipelines:remote:setRunner', wrap((on, name) => setRunner(on, name)));
  handleApp(ipcMain, 'pipelines:remote:removeRunner', wrap((r) => removeRunner(String(r || ''))));
  handleApp(ipcMain, 'pipelines:remote:runs', wrap((n) => runs(n)));
  handleApp(ipcMain, 'pipelines:remote:sendRun', wrap((a) => sendRun(a || {})));
  handleApp(ipcMain, 'pipelines:remote:jobs', wrap((n) => jobs(n)));
  handleApp(ipcMain, 'pipelines:remote:cancelJob', wrap((id) => cancelJob(id)));
  handleApp(ipcMain, 'pipelines:remote:setTakeRuns', wrap((on) => setTakeRuns(!!on)));
  start();
}
function start() {
  if (!stopped) return;
  stopped = false;
  startedAt = Date.now();
  svc().onFinished(onRunFinished);
  let t = null;
  svc().onChanged(() => {
    clearTimeout(t);
    t = setTimeout(() => {
      sync().catch(() => {});
      kick();
    }, 1500);
  });
  hbTimer = setInterval(() => heartbeat().catch(() => {}), HEARTBEAT_MS);
  hbTimer.unref?.();
  setTimeout(() => loop().catch((e) => log('pipeline remote: loop', e)), 4000).unref?.();
}
function stop() {
  stopped = true;
  clearInterval(hbTimer);
  kick();
}

module.exports = {
  register,
  start,
  stop,
  sync,
  kick,
  availability,
  WORDS,
  FEATURE,
  setOrgLinks,
  setPaused,
  // (For the Work pack's organization pipelines: this PC's runner id and name, and the sealed secrets file.)
  runnerId,
  pcName,
  keepSecret,
  readSecrets,
  forgetSecret,
  _test: {
    setServer: (s) => (server = { ...server, ...s }),
    itemOf,
    formFields,
    serverShape,
    handle,
    heartbeat,
    onRunFinished,
    held,
    runnerId,
    create,
    info,
    rotate,
    testCall,
    runners,
    setRunner,
    reset: () => ((state = null), (secrets = null), (registeredAs = ''), held.clear(), (startedAt = Date.now())),
    pendingDone,
    setStartedAt: (t) => (startedAt = t),
    rewriteRoots,
    placeForJob,
    takeJobs,
    jobsHeld,
    jobsHeartbeat,
    sendRun
  }
};
