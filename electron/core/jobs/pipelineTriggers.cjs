// Pipelines, triggers on this PC (Kea 0.133): the trigger service in the main process. It knows every pipeline whose
// triggers are switched on ("Active" in the pipeline's toolbar, like n8n), watches for their events, and starts runs.
//
// Where runs happen: in the page (renderer), with phase 1's runner (packs/pipelines/lib/runner.ts), because runs need
// Kea's editors and the AI, which live there. The page opens the pipeline in a background tab (the way an AI step opens
// files: the screen stays as it was) and runs the saved file there. When Kea's window is closed and Kea sits in the
// notification area, this service opens the window hidden, runs there, and closes it again once nothing is running
// or waiting for the person. A hidden headless runner was not used: it would be a second copy of every editor and of
// the AI side panel, and a checkpoint needs the person's own window anyway.
//
// What it keeps (userData/pipeline-triggers.json): the active pipelines (by file), each trigger's state (next run, last
// fired, last error, the Form cursor, the folder snapshot, dedupe keys), the start times of the last hour's runs
// (the cap: 60 runs an hour per pipeline, then the pipeline turns itself off and says so) and the trigger log.
//
// The rules themselves (schedule maths, the missed-run policy, Form cursor, Sheet rows, folder filter) are pure, in
// pipelineTriggerCore.cjs, and tested in packs/pipelines/test/triggers.test.mjs.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./pipelineTriggerCore.cjs');

/** Trigger types that run by themselves (the rest, Manual start, Input and the form, run when Run is pressed). */
// (Kea 0.136: Webhook and Kea form fire on the Kea account server while this PC is off; pipelineRemote.cjs brings
// their events here.)
// (Kea 0.138: 'pipeline-failed', "When another pipeline fails": fired by pipelineFailed() below when the page reports a
// failed run, by the rules in core/jobs/failTrigger.cjs. 'org-event', "Organization event": fires on the organization's
// server; the Work pack brings its events here.)
const AUTO = new Set(['schedule', 'folder', 'gform', 'gsheet', 'school', 'calendar', 'webhook', 'keaform', 'work-trigger', 'pipeline-failed', 'org-event', 'email-new']);
const REMOTE = new Set(['webhook', 'keaform', 'org-event']);
const DEFAULT_POLICY = { schedule: 'once', folder: 'each', gform: 'each', gsheet: 'each', school: 'each', calendar: 'skip', webhook: 'each', keaform: 'each', 'work-trigger': 'each', 'pipeline-failed': 'each', 'org-event': 'each', 'email-new': 'each' };
const TYPE_WORDS = { schedule: 'Schedule', folder: 'File in folder', gform: 'Google Form', gsheet: 'Google Sheet', school: 'School', calendar: 'Calendar', webhook: 'Webhook', keaform: 'Kea form', 'work-trigger': 'Work', 'pipeline-failed': 'Another pipeline failed', 'org-event': 'Organization event', 'email-new': 'New email' };
const TICK_MS = 20_000;
const LOG_MAX = 300;

let deps = { log: () => {}, getWindow: () => null, wakeWindow: () => {}, showWindow: () => {}, releaseWindow: () => {}, onChange: () => {} };
let electron = null;
const E = () => electron || (electron = require('electron'));
const settings = () => require('../settings.cjs');
const file = () => path.join(E().app.getPath('userData'), 'pipeline-triggers.json');
const keyOf = (p) => path.resolve(String(p)).toLowerCase();
const tkey = (pk, node) => `${pk}#${node}`;

// ---------- The saved registry ----------
let db = null;
function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    db = null;
  }
  if (!db || typeof db !== 'object') db = {};
  db.v = 1;
  db.pipelines = db.pipelines && typeof db.pipelines === 'object' ? db.pipelines : {};
  db.state = db.state && typeof db.state === 'object' ? db.state : {};
  db.rate = db.rate && typeof db.rate === 'object' ? db.rate : {};
  db.log = Array.isArray(db.log) ? db.log : [];
  // (Audit 2026-12-09 R1: the events fired here whose runs haven't ended, kept on disk so a restart doesn't lose them.)
  db.pending = Array.isArray(db.pending) ? db.pending.filter((e) => e && typeof e === 'object' && e.id && e.path) : [];
  return db;
}
let saveTimer = null;
function save(now = false) {
  clearTimeout(saveTimer);
  const write = () => {
    try {
      const f = file();
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(load()));
      fs.renameSync(`${f}.tmp`, f);
    } catch (e) {
      deps.log('pipeline triggers: saving failed', e);
    }
  };
  if (now) write();
  else saveTimer = setTimeout(write, 400);
}
const stateOf = (pk, node) => (load().state[tkey(pk, node)] ||= {});
function addLog(entry) {
  const d = load();
  d.log.unshift({ at: new Date().toISOString(), ...entry });
  if (d.log.length > LOG_MAX) d.log.length = LOG_MAX;
  save();
  changed();
}
let changeTimer = null;
function changed() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    try {
      deps.onChange();
    } catch {}
    for (const f of changeListeners)
      try {
        f();
      } catch {}
    for (const w of E().BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('pipelines:triggers-changed');
  }, 150);
}

// ---------- Reading a pipeline: its published version (the .keaversions sidecar), else the saved file ----------
const versionsFile = (p) => String(p).replace(/\.keaflow$/i, '') + '.keaversions';
/**
 * The published version's flow, or null when the pipeline was never published (or the sidecar can't be read, or comes
 * from a newer Kea): then the saved file runs, as runs do (triggerApi.ts publishedFlow). Audit M1: the triggers came
 * from the draft the editor autosaves while runs used the published version.
 */
function publishedFlowOf(p) {
  try {
    const raw = JSON.parse(fs.readFileSync(versionsFile(p), 'utf8').replace(/^\uFEFF/, ''));
    const f = raw?.published?.flow;
    const v = f?.v ?? f?.version ?? 0;
    if (f && typeof f === 'object' && Array.isArray(f.nodes) && !(typeof v === 'number' && v > 1)) return f;
  } catch {}
  return null;
}
/** When the pipeline or its versions last changed on disk (either one changing means its triggers are read again). */
function stampOf(p) {
  const a = fs.statSync(p).mtimeMs;
  let b = 0;
  try {
    b = fs.statSync(versionsFile(p)).mtimeMs;
  } catch {}
  return `${a}|${b}`;
}
/** The trigger nodes of a pipeline that run by themselves (published version first): [{ node, type, title, config }], or throws. */
function readTriggers(p) {
  const raw = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  const pub = publishedFlowOf(p);
  const nodes = Array.isArray((pub || raw)?.nodes) ? (pub || raw).nodes : [];
  return {
    published: !!pub,
    name: String(raw?.name || path.basename(p).replace(/\.keaflow$/i, '')),
    triggers: nodes.filter((n) => n && AUTO.has(n.type)).map((n) => ({ node: String(n.id), type: n.type, title: String(n.title || TYPE_WORDS[n.type]), config: placed(n.type, n.config && typeof n.config === 'object' ? n.config : {}) }))
  };
}
/** A folder named by place (Kea cloud, a shared work folder: core/tools/builtin/biz.cjs) as this PC's path. */
function placed(type, c) {
  if (type !== 'folder' || !/^(kea-cloud:|shared:)/.test(String(c.folder || ''))) return c;
  const biz = require('../tools/builtin/biz.cjs');
  try {
    return { ...c, place: c.folder, folder: biz.resolvePlace(c.folder, biz.placesHere()).path };
  } catch (e) {
    // (A folder you can only view can still be watched.)
    return e.readOnly ? { ...c, place: c.folder, folder: e.path } : { ...c, place: c.folder, folder: '', folderProblem: e.message };
  }
}
/** What stops a trigger from being switched on, in plain words (or ''). */
function setupProblem(t) {
  const c = t.config;
  if (t.type === 'folder' && c.folderProblem) return `“${t.title}”: ${c.folderProblem}`;
  if (t.type === 'folder' && !String(c.folder || '').trim()) return `“${t.title}”: choose the folder to watch.`;
  if (t.type === 'folder' && !fs.existsSync(String(c.folder))) return `“${t.title}”: Kea can’t find the folder ${c.folder}.`;
  if (t.type === 'gform' && !String(c.formId || '').trim()) return `“${t.title}”: choose the Google Form.`;
  if (t.type === 'gsheet' && !String(c.sheetId || '').trim()) return `“${t.title}”: choose the Google Sheet.`;
  if (t.type === 'email-new') {
    const why = mailSetupProblem(c);
    if (why) return `“${t.title}”: ${why}`;
  }
  if (t.type === 'org-event' && !String(c.hookId || '').trim()) return `“${t.title}”: connect it to the organization first (click the step, then “Connect to the organization”).`;
  if (REMOTE.has(t.type) && !String(c.hookId || '').trim()) return `“${t.title}”: make its ${t.type === 'keaform' ? 'form page' : 'link'} first (click the step, then “Make the ${t.type === 'keaform' ? 'form page' : 'link'}”).`;
  if (t.type === 'schedule' && c.every === 'cron') {
    try {
      core.parseCron(c.cron);
    } catch (e) {
      return `“${t.title}”: ${e.message}`;
    }
  }
  return '';
}
/** Re-read a pipeline's file when it changed on disk (a save, or a sync from another PC). */
function refresh(pk) {
  const p = load().pipelines[pk];
  if (!p) return null;
  let st;
  try {
    st = fs.statSync(p.path);
  } catch {
    if (!p.missing) {
      p.missing = true;
      addLog({ path: p.path, name: p.name, what: 'error', text: 'Kea can’t find the pipeline file any more (moved, renamed or deleted). Its triggers are paused.' });
    }
    return p;
  }
  if (p.missing) p.missing = false;
  const stamp = stampOf(p.path);
  if (p.mtime === stamp && p.triggers) return p;
  try {
    const r = readTriggers(p.path);
    p.name = r.name;
    const before = JSON.stringify(p.triggers || []);
    p.triggers = r.triggers;
    p.mtime = stamp;
    // A trigger whose settings changed starts again from now (a new form, folder or schedule isn't "missed" work).
    if (before !== JSON.stringify(r.triggers)) for (const t of r.triggers) resetIfChanged(pk, t, JSON.parse(before));
    save();
  } catch (e) {
    p.error = `Kea couldn’t read the pipeline: ${e.message}`;
  }
  return p;
}
function resetIfChanged(pk, t, old) {
  const o = (old || []).find((x) => x.node === t.node);
  if (o && o.type === t.type && JSON.stringify(o.config) === JSON.stringify(t.config)) return;
  startState(pk, t);
}
/** A trigger's state when it's switched on: from now, nothing missed. */
function startState(pk, t, now = new Date()) {
  const s = (load().state[tkey(pk, t.node)] = { since: now.toISOString(), lastFired: stateOf(pk, t.node).lastFired || null, keys: stateOf(pk, t.node).keys || [] });
  if (t.type === 'schedule') s.lastSlot = now.toISOString();
  if (t.type === 'gform' || t.type === 'gsheet' || t.type === 'work-trigger' || t.type === 'email-new') s.pollAt = 0;
  if (t.type === 'folder') s.snap = null;
  return s;
}

// ---------- Switching pipelines on and off ----------
function setActive(p, on) {
  const pk = keyOf(p);
  const d = load();
  if (!on) {
    if (d.pipelines[pk]) {
      d.pipelines[pk].active = false;
      addLog({ path: d.pipelines[pk].path, name: d.pipelines[pk].name, what: 'off', text: 'Turned off.' });
    }
    reconcileWatchers();
    save(true);
    changed();
    return status(p);
  }
  if (!fs.existsSync(p)) throw new Error('Save the pipeline first, then turn it on.');
  const r = readTriggers(p);
  if (!r.triggers.length) throw new Error(r.published ? 'The published version of this pipeline has no trigger that runs by itself. Publish the pipeline after adding one (Schedule, File in folder, Google Form, Google Sheet, New email, School or Calendar).' : 'This pipeline has no trigger that runs by itself. Add one (Schedule, File in folder, Google Form, Google Sheet, New email, School or Calendar) as its first step.');
  for (const t of r.triggers) {
    const why = setupProblem(t);
    if (why) throw new Error(why);
  }
  const now = new Date();
  d.pipelines[pk] = { path: path.resolve(p), name: r.name, active: true, activatedAt: now.toISOString(), mtime: stampOf(p), triggers: r.triggers };
  delete d.rate[pk];
  for (const t of r.triggers) startState(pk, t, now);
  addLog({ path: d.pipelines[pk].path, name: r.name, what: 'on', text: `Turned on: ${r.triggers.map((t) => TYPE_WORDS[t.type]).join(', ')}.` });
  save(true);
  reconcileWatchers();
  changed();
  setTimeout(tick, 300);
  return status(p);
}
/** Forget a pipeline (Settings → Pipelines → Remove). */
function forget(p) {
  const pk = keyOf(p);
  const d = load();
  delete d.pipelines[pk];
  for (const k of Object.keys(d.state)) if (k.startsWith(`${pk}#`)) delete d.state[k];
  delete d.rate[pk];
  reconcileWatchers();
  save(true);
  changed();
  return true;
}
/**
 * A pipeline file moved or was renamed (My pipelines, pipelines/library.cjs, Kea 0.143): its triggers, their state and
 * its run cap follow it, so a pipeline that was on stays on.
 */
function moved(from, to) {
  const a = keyOf(from);
  const b = keyOf(to);
  if (a === b) return false;
  const d = load();
  let any = false;
  if (d.pipelines[a]) {
    d.pipelines[b] = { ...d.pipelines[a], path: path.resolve(to), missing: false };
    delete d.pipelines[a];
    any = true;
  }
  for (const k of Object.keys(d.state))
    if (k.startsWith(`${a}#`)) {
      d.state[`${b}#${k.slice(a.length + 1)}`] = d.state[k];
      delete d.state[k];
      any = true;
    }
  if (d.rate[a]) {
    d.rate[b] = d.rate[a];
    delete d.rate[a];
  }
  if (!any) return false;
  addLog({ path: path.resolve(to), name: d.pipelines[b]?.name || path.basename(to).replace(/\.keaflow$/i, ''), what: 'on', text: `Moved to ${path.dirname(to)}; its triggers moved with it.` });
  reconcileWatchers();
  save(true);
  changed();
  return true;
}
const activeList = () => Object.entries(load().pipelines).filter(([, p]) => p.active && !p.missing);
/** Whether any pipeline on this PC has a trigger switched on (Kea then stays in the notification area). */
// Paused while the Pipelines pack is turned off (its entry calls setPaused): nothing is checked, started or kept
// running for, and every pipeline keeps its triggers as they were for when it is back on.
let paused = false;
const setPaused = (v) => void (paused = v === true);
const anyActive = () => !paused && activeList().some(([, p]) => (p.triggers || []).length);
const activeCount = () => (paused ? 0 : activeList().filter(([, p]) => (p.triggers || []).length).length);

/** One pipeline's triggers as the editor shows them. */
function status(p) {
  const pk = keyOf(p);
  const e = load().pipelines[pk];
  const triggers = {};
  for (const t of e?.triggers || []) {
    const s = stateOf(pk, t.node);
    triggers[t.node] = { type: t.type, lastFired: s.lastFired || null, nextRun: e.active ? nextRunOf(t, s) : null, lastError: s.lastError || null, lastErrorAt: s.lastErrorAt || null, note: e.active ? noteOf(t, s) : '' };
  }
  return { known: !!e, active: !!e?.active && !e.missing, missing: !!e?.missing, name: e?.name || '', triggers, background: settings().get('pipelines.background', true) !== false };
}
function nextRunOf(t, s) {
  if (t.type === 'schedule') {
    try {
      return core.nextRun(t.config, new Date())?.toISOString() || null;
    } catch {
      return null;
    }
  }
  if (t.type === 'gform' || t.type === 'gsheet' || t.type === 'work-trigger' || t.type === 'email-new') return s.pollAt ? new Date(Math.max(Date.now(), s.pollAt)).toISOString() : null;
  return null;
}
function noteOf(t, s) {
  const c = t.config;
  if (t.type === 'schedule') return core.describeSchedule(c);
  if (t.type === 'folder') return `Watching ${path.basename(String(c.folder || ''))}`;
  if (t.type === 'gform') return `Checks for new responses every ${pollMinutes(t)} min${s.title ? ` (${s.title})` : ''}`;
  if (t.type === 'gsheet') return `Checks for new rows every ${pollMinutes(t)} min${s.title ? ` (${s.title})` : ''}`;
  if (t.type === 'calendar') return `${Number(c.minutes ?? 15)} min before events`;
  if (t.type === 'email-new') return `Checks ${c.mailbox === 'outlook' ? 'Outlook' : 'Gmail'}${s.mail?.self ? ` (${s.mail.self})` : ''} for new email every ${pollMinutes(t)} min`;
  if (t.type === 'school') return 'Listening for class updates';
  if (t.type === 'webhook') return 'Waits for calls to its link, even while this PC is off';
  if (t.type === 'keaform') return 'Takes answers on its form page, even while this PC is off';
  if (t.type === 'org-event') return 'Waits for the organization event; the organization’s runner PC runs it';
  if (t.type === 'work-trigger') return `Checks ${s.title || 'your organization'} every ${Math.max(2, Math.min(120, Number(c.interval) || 5))} min`;
  if (t.type === 'pipeline-failed') return c.watch === 'one' && c.pipeline ? `Runs when ${path.basename(String(c.pipeline)).replace(/\.keaflow$/i, '')} fails` : 'Runs when another pipeline fails';
  return '';
}
/** Every pipeline Kea knows, for Settings → Pipelines. */
function list() {
  return Object.entries(load().pipelines).map(([pk]) => {
    refresh(pk);
    const p = load().pipelines[pk];
    const st = status(p.path);
    return { path: p.path, name: p.name, active: !!p.active, missing: !!p.missing, error: p.error || null, triggers: (p.triggers || []).map((t) => ({ node: t.node, type: t.type, title: t.title, ...st.triggers[t.node] })) };
  });
}

// ---------- Firing ----------
let queue = []; // events waiting for the page: { id, path, node, type, items, at }
const inflight = new Map(); // id → { path, node, at }
let runnerWc = null;
/**
 * Start a run for a trigger. `key` keeps an event from running twice (a re-poll, a restart, two looks at a folder).
 * The cap: at most `pipelines.maxPerHour` (60) runs an hour per pipeline; past that the pipeline turns itself off.
 */
function fire(pk, t, items, opts = {}) {
  return !!fireEx(pk, t, items, opts).id;
}
/**
 * fire(), saying what happened: { id } (the run's event id), or { why: 'off' | 'dup' | 'capped' }. `remote`: the Kea
 * account server's event ids this run answers for (pipelineRemote.cjs acknowledges them when it finishes).
 */
function fireEx(pk, t, items, { key = '', keys = [], note = '', remote = null } = {}) {
  const d = load();
  const p = d.pipelines[pk];
  if (!p || !p.active) return { why: 'off' };
  const s = stateOf(pk, t.node);
  s.keys ||= [];
  if (key && !core.remember(s.keys, key)) return { why: 'dup' };
  for (const k of keys) core.remember(s.keys, k);
  const now = new Date();
  const max = Math.max(1, Number(settings().get('pipelines.maxPerHour', 60)) || 60);
  const r = core.rateCheck(d.rate[pk], now, max);
  d.rate[pk] = r.times;
  if (!r.ok) {
    p.active = false;
    const text = `Turned off: it started ${max} runs in the last hour, which usually means a loop (for example a pipeline that saves into the folder that starts it). Turn it on again when it’s fixed.`;
    s.lastError = text;
    s.lastErrorAt = now.toISOString();
    addLog({ path: p.path, name: p.name, node: t.node, type: t.type, what: 'paused', text });
    notify(`${p.name} was turned off`, `It started ${max} runs in an hour. Open it to check for a loop.`, p.path);
    reconcileWatchers();
    save(true);
    changed();
    return { why: 'capped' };
  }
  // (The files the trigger started it with stay in the main process too: a folder trigger never ignores them. Audit M3.)
  const inputs = [...new Set(items.flatMap((i) => (Array.isArray(i?.files) ? i.files.map(String) : [])))];
  const ev = { id: crypto.randomBytes(8).toString('hex'), path: p.path, node: t.node, type: t.type, items, at: now.toISOString(), ...(remote ? { remote } : {}), ...(inputs.length ? { inputs } : {}) };
  s.lastFired = ev.at;
  s.lastItems = core.clipItems(items);
  if (s.lastError && !/^Turned off/.test(s.lastError)) s.lastError = null;
  queue.push(ev);
  // (Audit 2026-12-09 R1: kept on disk until its run ends. Its key is remembered above, so an event lost in a restart
  // would never fire again. A Kea account server event isn't kept here: the server sends it again itself.)
  if (!remote) keepPending(ev);
  addLog({ path: p.path, name: p.name, node: t.node, type: t.type, what: 'fired', text: note || `${TYPE_WORDS[t.type]}: ${items.length === 1 ? 'started a run' : `${items.length} items`}` });
  save(!remote);
  pump();
  return { id: ev.id };
}
/**
 * A run sent from another of the person's PCs ("Run on: Desktop", Kea 0.189; pipelineRemote.cjs takes it from the Kea
 * account server). It runs the pipeline as it was sent, whether or not the pipeline is on here, the same way the Run
 * button does. Not kept on disk: if Kea closes mid-run, the server fails it after 5 minutes and the person is told
 * (a run that may have spent money is never started again by itself).
 */
function fireJob({ job, path: p, flow, from = '', name = '' }) {
  const ev = { id: crypto.randomBytes(8).toString('hex'), path: p, node: '', type: 'remote', items: [], at: new Date().toISOString(), job, flow, from };
  queue.push(ev);
  addLog({ path: p, name: name || path.basename(p, '.keaflow'), node: '', type: 'remote', what: 'fired', text: `Started from ${from || 'another PC'}.` });
  pump();
  return { id: ev.id };
}
/** Whether a sent run is still waiting or going here. */
const knowsJob = (job) => queue.some((e) => e.job === job) || [...inflight.values()].some((x) => x.job === job);
/** Stop a sent run (the person stopped it on the PC that sent it). */
function stopJob(job) {
  const waiting = queue.find((e) => e.job === job);
  if (waiting) {
    queue = queue.filter((e) => e !== waiting);
    for (const f of finishedListeners) try { f({ job, status: 'stopped', error: 'Stopped before it started.', files: [] }); } catch {}
    return true;
  }
  const id = [...inflight].find(([, x]) => x.job === job)?.[0];
  const wc = runnerWc && !runnerWc.isDestroyed() ? runnerWc : null;
  if (id && wc) wc.send('pipelines:stop', id);
  return !!id;
}
/** Keep a fired event on disk until its run ends (its items whole, unless they're very big). */
function keepPending(ev) {
  const d = load();
  let items = ev.items;
  try {
    if (JSON.stringify(items).length > 2_000_000) items = core.clipItems(items);
  } catch {
    items = [];
  }
  d.pending = [...d.pending.filter((x) => x.id !== ev.id), { id: ev.id, path: ev.path, node: ev.node, type: ev.type, items, at: ev.at, ...(ev.inputs ? { inputs: ev.inputs } : {}) }].slice(-200);
}
/** A pending event's run started (the page took it) or ended. */
function pendingTaken(id) {
  const e = load().pending.find((x) => x.id === id);
  if (e && !e.taken) {
    e.taken = new Date().toISOString();
    save();
  }
}
function pendingDone(id) {
  const d = load();
  if (!d.pending.some((x) => x.id === id)) return;
  d.pending = d.pending.filter((x) => x.id !== id);
  save();
}
/**
 * After a restart (Kea quit, crashed or updated itself): events that never started their run are started now; an event
 * whose run was going isn't run again by itself (it may have sent or written something already): its trigger says what
 * happened, so the person can look and run it again.
 */
function restorePending() {
  const d = load();
  const left = [];
  for (const ev of d.pending) {
    const pk = keyOf(ev.path);
    const p = d.pipelines[pk];
    if (!p || !p.active || p.missing) continue;
    const t = (p.triggers || []).find((x) => x.node === ev.node);
    if (!ev.taken) {
      if (!t) continue;
      queue.push({ id: ev.id, path: p.path, node: ev.node, type: ev.type, items: Array.isArray(ev.items) ? ev.items : [], at: ev.at, ...(ev.inputs ? { inputs: ev.inputs } : {}) });
      left.push(ev);
      addLog({ path: p.path, name: p.name, node: ev.node, type: ev.type, what: 'fired', text: 'Started after Kea restarted (it fired while Kea was closing, before its run began).' });
      continue;
    }
    const s = stateOf(pk, ev.node);
    s.lastError = `Kea closed while a run was going (it started ${new Date(ev.taken).toLocaleString()}). It wasn’t started again by itself, so nothing is sent or saved twice. Open the pipeline’s run history to see how far it got, and run it again if it needs to finish.`;
    s.lastErrorAt = new Date().toISOString();
    addLog({ path: p.path, name: p.name, node: ev.node, type: ev.type, what: 'failed', text: s.lastError });
    notify(`${p.name} didn’t finish`, 'Kea closed while it was running. Open it to check, and run it again if needed.', p.path);
  }
  d.pending = left;
  save(true);
}
/** Hand waiting events to the page (opening Kea's window hidden when it's closed). */
let waking = 0;
function pump() {
  if (!queue.length || paused) return;
  const wc = runnerWc && !runnerWc.isDestroyed() ? runnerWc : null;
  if (!wc) {
    runnerWc = null;
    const w = deps.getWindow();
    if ((!w || w.isDestroyed()) && Date.now() - waking > 30_000) {
      waking = Date.now();
      deps.log('pipeline triggers: opening Kea hidden for a run');
      deps.wakeWindow();
    }
    return;
  }
  for (const ev of queue) if (!ev.sent) (ev.sent = true), wc.send('pipelines:fire', withoutRemote(ev));
}
const withoutRemote = ({ remote, inputs, job, ...ev }) => ev;
/** Whether a key has been seen for a trigger (a remote event already run here). */
const seenKey = (pk, node, key) => (stateOf(pk, node).keys || []).includes(key);
/** Whether this service still knows a remote event (waiting, or its run in flight): pipelineRemote.cjs keeps its lease only then. */
const knowsRemote = (id) => queue.some((e) => (e.remote || []).includes(id)) || [...inflight.values()].some((x) => (x.remote || []).includes(id));
let releaseTimer = null;
function maybeRelease() {
  clearTimeout(releaseTimer);
  if (queue.length || inflight.size || needing.size) return;
  releaseTimer = setTimeout(() => {
    if (!queue.length && !inflight.size && !needing.size) deps.releaseWindow();
  }, 60_000);
  releaseTimer.unref?.();
}
const needing = new Set();

// ---------- The checks (every 20 seconds, on start, and when the PC wakes) ----------
let ticking = false;
const busy = new Set();
let lastSlow = 0;
async function tick() {
  if (ticking || paused) return;
  ticking = true;
  try {
    const now = new Date();
    abandonOld(now.getTime());
    const slow = now.getTime() - lastSlow > 4.5 * 60_000;
    if (slow) lastSlow = now.getTime();
    let calendar = null;
    for (const [pk] of activeList()) {
      const p = refresh(pk);
      if (!p || !p.active || p.missing) continue;
      for (const t of p.triggers || []) {
        try {
          if (t.type === 'schedule') schedule(pk, t, now);
          else if ((t.type === 'gform' || t.type === 'gsheet') && Date.now() >= (stateOf(pk, t.node).pollAt || 0)) pollGoogle(pk, t);
          else if (t.type === 'folder' && slow) scanFolder(pk, t);
          else if (t.type === 'work-trigger' && Date.now() >= (stateOf(pk, t.node).pollAt || 0)) pollWork(pk, t);
          else if (t.type === 'email-new' && Date.now() >= (stateOf(pk, t.node).pollAt || 0)) pollMail(pk, t);
          else if (t.type === 'calendar' || (t.type === 'school' && t.config.event === 'due' && slow)) {
            calendar ||= await calendarItems(now);
            if (t.type === 'calendar') for (const x of core.calendarSoon(calendar, t.config, now)) fire(pk, t, [calItem(x.item, { startsAt: x.startsAt.toISOString() })], { key: x.key, note: `Calendar: ${x.item.title}` });
            else for (const x of core.dueSoon(calendar, t.config, now)) fire(pk, t, [calItem(x.item, { dueAt: x.dueAt.toISOString(), event: 'due' })], { key: x.key, note: `School: ${x.item.title} is due soon` });
          }
        } catch (e) {
          problem(pk, t, e.message);
        }
      }
    }
    save();
  } finally {
    ticking = false;
  }
}
const calItem = (it, extra) => ({ json: { title: it.title, class: it.courseCode || '', date: it.date, start: it.start || null, due: it.due || null, location: it.location || '', type: it.type, id: it.id, ...extra } });
async function calendarItems(now) {
  try {
    const day = (k) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    return (await require('../packs/loader.cjs').ask('calendar.items', { from: day(-1), to: day(8) })) || [];
  } catch {
    return [];
  }
}
function problem(pk, t, text, { log = true } = {}) {
  const s = stateOf(pk, t.node);
  const same = s.lastError === text;
  s.lastError = text;
  s.lastErrorAt = new Date().toISOString();
  const p = load().pipelines[pk];
  if (log && !same) addLog({ path: p?.path, name: p?.name, node: t.node, type: t.type, what: 'error', text });
  changed();
}

function schedule(pk, t, now) {
  const s = stateOf(pk, t.node);
  const maxAgeMs = Math.max(1, Number(t.config.catchUpHours) || 24) * core.HOUR;
  const last = s.lastSlot ? new Date(s.lastSlot) : new Date(now.getTime() - 1000);
  // (After days off, start looking just before the oldest slot that may still run.)
  const from = new Date(Math.max(last.getTime(), now.getTime() - maxAgeMs - 60_000));
  const slots = core.slotsBetween(t.config, from, now);
  if (!slots.length) return;
  s.lastSlot = slots[slots.length - 1].toISOString();
  const plan = core.planSlots(slots, { policy: t.config.missed || DEFAULT_POLICY.schedule, now, maxAgeMs });
  if (!plan.length && slots.length) addLog({ path: load().pipelines[pk].path, name: load().pipelines[pk].name, node: t.node, type: t.type, what: 'skipped', text: `Skipped ${slots.length} run${slots.length === 1 ? '' : 's'} missed while the PC was off or asleep.` });
  for (const r of plan) {
    const iso = r.scheduledFor.toISOString();
    fire(pk, t, [{ json: { scheduledFor: iso, firedAt: now.toISOString(), missed: r.missed, late: !!r.late } }], { key: `sched:${t.node}:${iso}`, note: r.missed ? `Schedule: ran once for ${r.missed + 1} times missed while the PC was off or asleep` : r.late ? 'Schedule: a run missed while the PC was off or asleep' : 'Schedule: on time' });
  }
}

// ---------- Google Forms and Sheets ----------
/** Kea's Google connection, or (a development copy only) KEA_FAKE_GOOGLE, a stand-in server for tests. */
async function googleJson(url) {
  const fake = !E().app.isPackaged && process.env.KEA_FAKE_GOOGLE;
  if (fake) {
    const res = await E().net.fetch(url.replace(/^https:\/\/(forms|sheets)\.googleapis\.com/, fake.replace(/\/$/, '')));
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(j.error?.message || `Google error ${res.status}`), { status: res.status });
    return j;
  }
  return require('../connect/google.cjs').api(url);
}
const pollMinutes = (t) => Math.max(1, Math.min(60, Number(t.config.interval) || 2));
async function pollGoogle(pk, t) {
  const k = tkey(pk, t.node);
  if (busy.has(k)) return;
  busy.add(k);
  const s = stateOf(pk, t.node);
  s.pollAt = Date.now() + pollMinutes(t) * 60_000 * (s.backoff || 1);
  try {
    const isForm = t.type === 'gform';
    const r = isForm ? await core.pollForm(googleJson, String(t.config.formId), s, t.config) : await core.pollSheet(googleJson, String(t.config.sheetId), s, t.config);
    Object.assign(s, r.state, { backoff: 1, lastPollAt: new Date().toISOString() });
    if (s.lastError && !/^Turned off/.test(s.lastError)) s.lastError = null;
    const what = isForm ? 'Google Form' : 'Google Sheet';
    const fresh = r.items.filter((x) => !(s.keys || []).includes(x.key));
    if (fresh.length) {
      if ((t.config.missed || 'each') === 'once' && fresh.length > 1) fire(pk, t, fresh.map((x) => x.item), { key: fresh.map((x) => x.key).join('|').slice(0, 300), note: `${what}: ${fresh.length} new, in one run` });
      else for (const x of fresh) fire(pk, t, [x.item], { key: x.key, note: `${what}: ${isForm ? 'a new response' : `new row ${x.item.json.row}`}` });
      if ((t.config.missed || 'each') === 'once') for (const x of fresh) core.remember((s.keys ||= []), x.key);
    }
    changed();
  } catch (e) {
    const g = core.googleProblem(e, t.type === 'gsheet' ? 'sheet' : 'form');
    if (g.backoff) s.backoff = Math.min(8, (s.backoff || 1) * 2);
    // (The Forms API switched off, or the form gone: checking every 2 minutes won't help; check every 15 or so until
    // it's fixed or chosen again.)
    if (g.pause || g.apiOff) s.backoff = Math.max(s.backoff || 1, Math.ceil(15 / pollMinutes(t)));
    s.pollAt = Date.now() + pollMinutes(t) * 60_000 * (s.backoff || 1);
    problem(pk, t, g.text);
    if (g.apiOff) deps.log('pipeline triggers:', g.text, String(e?.message || e));
  } finally {
    busy.delete(k);
  }
}
// ---------- Work events (an organization in Work) ----------
// The Work pack answers these while it is on: it gives { poll(config, state) → { state, title, items }, problem(err,
// title) → { text, backoff?, pause? } } (packs/work/main/pipelineKeas.cjs has the polling rules). Off: the trigger
// waits and says why.
let workEvents = null;
const setWorkEvents = (impl) => void (workEvents = impl || null);
async function pollWork(pk, t) {
  const k = tkey(pk, t.node);
  if (busy.has(k)) return;
  const work = workEvents;
  if (!work) {
    stateOf(pk, t.node).pollAt = Date.now() + 5 * 60_000;
    return problem(pk, t, 'Work is turned off. Turn it on in Settings → Packs to run this.');
  }
  busy.add(k);
  const s = stateOf(pk, t.node);
  const every = Math.max(2, Math.min(120, Number(t.config.interval) || 5));
  s.pollAt = Date.now() + every * 60_000 * (s.backoff || 1);
  try {
    const r = await work.poll(t.config, s.work || {});
    Object.assign(s, { work: r.state, title: r.title, backoff: 1, lastPollAt: new Date().toISOString() });
    if (s.lastError && !/^(Turned off|The last run)/.test(s.lastError)) s.lastError = null;
    const fresh = r.items.filter((x) => !(s.keys || []).includes(x.key));
    if (fresh.length) {
      if ((t.config.missed || 'each') === 'once' && fresh.length > 1) {
        fire(pk, t, fresh.map((x) => x.item), { key: fresh.map((x) => x.key).join('|').slice(0, 300), note: `Work: ${fresh.length} new, in one run` });
        for (const x of fresh) core.remember((s.keys ||= []), x.key);
      } else for (const x of fresh) fire(pk, t, [x.item], { key: x.key, note: `Work: ${x.item.json.name || x.item.json.form || x.item.json.schedule || 'something new'}` });
    }
    changed();
  } catch (e) {
    const w = work.problem(e, s.title);
    if (w.backoff) s.backoff = Math.min(8, (s.backoff || 1) * 2);
    if (w.pause) s.backoff = Math.max(s.backoff || 1, Math.ceil(30 / every));
    s.pollAt = Date.now() + every * 60_000 * (s.backoff || 1);
    problem(pk, t, w.text);
  } finally {
    busy.delete(k);
  }
}

// ---------- New email (Gmail or Outlook; the rules are in core/jobs/mailTrigger.cjs) ----------
/** What stops a New email trigger from being turned on (or ''). Kea never asks for a permission here: the step's button does. */
function mailSetupProblem(c) {
  if (c.mailbox === 'outlook') return String(c.connection || '').trim() ? '' : 'name your Outlook connection (Settings → Connections → Service for pipelines → Sign in with a service → Microsoft 365).';
  if (!E().app.isPackaged && process.env.KEA_FAKE_GMAIL_READ) return '';
  const mail = require('../connect/mail.cjs');
  if (!mail.hasScope('read')) return 'press “Allow Kea to read Gmail…” on the step first (Google asks you once).';
  if (c.markRead && !mail.hasScope('modify')) return '“Mark each email as read” needs the permission to change your mail: press “Allow Kea to read Gmail…” on the step again.';
  return '';
}
/**
 * The mailbox's JSON API with this PC's sign-in: Gmail through mail.cjs, Outlook through the named connection (its
 * token stays in the main process). A development copy can use KEA_FAKE_GMAIL_READ / KEA_FAKE_GRAPH, stand-in
 * servers for tests, instead.
 */
function mailFetcher(c) {
  const dev = !E().app.isPackaged;
  if (c.mailbox === 'outlook') {
    const fake = dev && process.env.KEA_FAKE_GRAPH;
    return async (url, init = {}) => {
      const target = fake ? url.replace(/^https:\/\/graph\.microsoft\.com/, fake.replace(/\/$/, '')) : url;
      let auth = {};
      if (!fake) {
        const name = String(c.connection || '').trim();
        const conn = await require('../connect/credentials.cjs').fresh(name, 'graph.microsoft.com');
        if (!conn?.value) throw Object.assign(new Error(`Kea can’t find a connection named “${name}” for Microsoft 365. Check the name in Settings → Connections.`), { code: 'NO_CONNECTION' });
        auth = { Authorization: `Bearer ${conn.value}` };
      }
      const res = await E().net.fetch(target, { ...init, headers: { ...(init.headers || {}), ...auth } });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(String(j?.error?.message || `Outlook answered ${res.status}`).slice(0, 300)), { status: res.status });
      return j;
    };
  }
  const fake = dev && process.env.KEA_FAKE_GMAIL_READ;
  if (fake)
    return async (url, init = {}) => {
      const res = await E().net.fetch(url.replace(/^https:\/\/gmail\.googleapis\.com/, fake.replace(/\/$/, '')), init);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(j?.error?.message || `Gmail error ${res.status}`), { status: res.status });
      return j;
    };
  return (url, init) => require('../connect/mail.cjs').gmailJson(url, init);
}
const mailPolled = new Set(); // triggers checked since Kea started (the first check finds what came in while it was off)
async function pollMail(pk, t) {
  const k = tkey(pk, t.node);
  if (busy.has(k)) return;
  busy.add(k);
  const s = stateOf(pk, t.node);
  s.pollAt = Date.now() + pollMinutes(t) * 60_000 * (s.backoff || 1);
  const mt = require('./mailTrigger.cjs');
  const c = t.config;
  const outlook = c.mailbox === 'outlook';
  try {
    const why = mailSetupProblem(c);
    if (why) throw Object.assign(new Error(why), { code: outlook ? 'NO_CONNECTION' : 'NO_READ' });
    const fetchJson = mailFetcher(c);
    const firstSinceStart = !mailPolled.has(k) && !!s.mail?.since;
    mailPolled.add(k);
    const r = await (outlook ? mt.pollOutlook : mt.pollGmail)(fetchJson, s, c);
    Object.assign(s, { mail: r.state.mail, backoff: 1, lastPollAt: new Date().toISOString() });
    if (s.lastError && !/^(Turned off|The last run)/.test(s.lastError)) s.lastError = null;
    const fresh = r.items.filter((x) => !(s.keys || []).includes(x.key));
    // "Save the attachments" (office stress test 2026-12-09): each email's files go into "Email attachments" beside the
    // pipeline, one folder per email, and come with its item as files (PDF text, Save and Send email use them). The
    // bytes never go into the trigger's saved state.
    for (const x of fresh) {
      const files = x.attachments;
      delete x.attachments;
      if (!files?.length) continue;
      try {
        const flowPath = load().pipelines[pk]?.path;
        const base = flowPath ? path.join(path.dirname(flowPath), 'Email attachments') : path.join(E().app.getPath('documents'), 'Kea', 'Email attachments');
        const when = String(x.item.json.date || new Date().toISOString()).slice(0, 10);
        const name = `${when} ${mt.attachmentName(String(x.item.json.subject || 'email').slice(0, 60))} ${String(x.item.json.messageId).slice(-6)}`.trim();
        const dir = path.join(base, name);
        fs.mkdirSync(dir, { recursive: true });
        x.item.files = files.map((f) => {
          const p = path.join(dir, mt.attachmentName(f.name));
          // (Never outside its folder, whatever the attachment calls itself.)
          if (path.dirname(p) !== dir) throw new Error(`an attachment name Kea won’t use: ${f.name}`);
          fs.writeFileSync(p, f.data);
          return p;
        });
      } catch (e) {
        x.item.json.attachmentsNote = `${x.item.json.attachmentsNote ? `${x.item.json.attachmentsNote}; ` : ''}the attachments couldn’t be saved: ${String(e?.message || e).slice(0, 120)}`;
      }
    }
    const policy = c.missed || DEFAULT_POLICY['email-new'];
    const what = outlook ? 'Outlook' : 'Gmail';
    if (fresh.length) {
      if (firstSinceStart && policy === 'skip') {
        for (const x of fresh) core.remember((s.keys ||= []), x.key);
        addLog({ path: load().pipelines[pk]?.path, name: load().pipelines[pk]?.name, node: t.node, type: t.type, what: 'skipped', text: `Skipped ${fresh.length} email${fresh.length === 1 ? '' : 's'} that came in while Kea was closed.` });
      } else if (policy === 'once' && fresh.length > 1) {
        fire(pk, t, fresh.map((x) => x.item), { key: fresh.map((x) => x.key).join('|').slice(0, 300), note: `${what}: ${fresh.length} new emails, in one run` });
        for (const x of fresh) core.remember((s.keys ||= []), x.key);
      } else for (const x of fresh) fire(pk, t, [x.item], { key: x.key, note: `${what}: ${String(x.item.json.subject || '(no subject)').slice(0, 80)} from ${x.item.json.fromName || x.item.json.from}` });
      if (c.markRead) {
        try {
          await mt.markRead(fetchJson, outlook ? 'outlook' : 'gmail', fresh.map((x) => x.item.json.messageId));
        } catch (e) {
          problem(pk, t, `The emails were picked up, but Kea couldn’t mark them as read: ${mt.mailProblem(e, outlook ? 'outlook' : 'gmail').text}`);
        }
      }
    }
    changed();
  } catch (e) {
    const m = mt.mailProblem(e, outlook ? 'outlook' : 'gmail');
    if (m.backoff) s.backoff = Math.min(8, (s.backoff || 1) * 2);
    // (A missing permission or connection won't fix itself in 2 minutes: check every 15 or so until it's fixed.)
    if (m.pause) s.backoff = Math.max(s.backoff || 1, Math.ceil(15 / pollMinutes(t)));
    s.pollAt = Date.now() + pollMinutes(t) * 60_000 * (s.backoff || 1);
    problem(pk, t, m.text);
    if (m.apiOff) deps.log('pipeline triggers:', m.text);
  } finally {
    busy.delete(k);
  }
}
/** "Allow Kea to read Gmail…" (the step's button): Google's consent for reading, or with `modify` changing, the mail. */
async function mailAccess(modify) {
  const r = await require('../connect/mail.cjs').grant({ modify: !!modify });
  // (Triggers that were waiting for the permission check again straight away.)
  for (const [pk, p] of activeList())
    for (const t of p.triggers || [])
      if (t.type === 'email-new' && (t.config.mailbox || 'gmail') === 'gmail') {
        const s = stateOf(pk, t.node);
        s.pollAt = 0;
        s.backoff = 1;
      }
  setTimeout(() => tick().catch(() => {}), 300);
  return r;
}

/** Google's picker for a form or sheet, then its title and questions (or tabs). */
async function pickGoogle(kind) {
  const isForm = kind !== 'sheet';
  const g = require('../connect/google.cjs');
  const picked = await g.pickFiles({ mimeTypes: [isForm ? 'application/vnd.google-apps.form' : 'application/vnd.google-apps.spreadsheet'], title: isForm ? 'Choose the form' : 'Choose the sheet' });
  const f = picked[0];
  if (!f) return null;
  try {
    if (isForm) {
      const form = await googleJson(`${core.FORMS}/v1/forms/${encodeURIComponent(f.id)}`);
      return { id: f.id, name: form?.info?.title || f.name, questions: Object.values(core.formQuestions(form)).slice(0, 60) };
    }
    const meta = await googleJson(`${core.SHEETS}/v4/spreadsheets/${encodeURIComponent(f.id)}?fields=properties.title,sheets.properties.title`);
    return { id: f.id, name: meta?.properties?.title || f.name, tabs: (meta?.sheets || []).map((x) => x.properties?.title).filter(Boolean) };
  } catch (e) {
    const p = core.googleProblem(e, isForm ? 'form' : 'sheet');
    if (p.apiOff) deps.log('pipeline triggers:', p.text);
    return { id: f.id, name: f.name, warning: p.text };
  }
}

// ---------- Folders ----------
const watchers = new Map(); // tkey → { w, dir, timer }
function listFolder(dir, sub) {
  const out = {};
  let n = 0;
  const walk = (d, rel, depth) => {
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (n >= 5000) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (sub && depth < 4 && !core.isTempName(e.name)) walk(path.join(d, e.name), r, depth + 1);
        continue;
      }
      if (!e.isFile()) continue;
      try {
        const st = fs.statSync(path.join(d, e.name));
        out[r] = { m: Math.round(st.mtimeMs), s: st.size };
        n++;
      } catch {}
    }
  };
  walk(dir, '', 0);
  return out;
}
function scanFolder(pk, t) {
  const s = stateOf(pk, t.node);
  const dir = String(t.config.folder || '');
  if (!fs.existsSync(dir)) return problem(pk, t, `Kea can’t find the folder ${dir}.`);
  const all = listFolder(dir, !!t.config.sub);
  const now = {};
  for (const [rel, e] of Object.entries(all)) if (core.fileWanted(rel, t.config)) now[rel] = e;
  const settleMs = Math.max(0, Number(t.config.settle ?? 2)) * 1000;
  if (!s.snap) {
    s.snap = now;
    s.fresh = true;
    return save();
  }
  const { changes, waiting } = core.folderChanges(s.snap, now, { change: t.config.change || 'added', settleMs, at: Date.now() });
  const next = { ...now };
  for (const rel of waiting) {
    if (s.snap[rel]) next[rel] = s.snap[rel];
    else delete next[rel];
  }
  // A run of this trigger in flight may be writing into the folder: what changed since it started waits until it ends,
  // when the files it wrote are known (audit M3: out.md written before a slow AI step started a second run).
  const busySince = Math.min(...[...inflight.values()].filter((x) => x.pk === pk && x.node === t.node).map((x) => x.at));
  const held = Number.isFinite(busySince) ? changes.filter((c) => c.mtime >= busySince - 2000) : [];
  for (const c of held) {
    if (s.snap[c.rel]) next[c.rel] = s.snap[c.rel];
    else delete next[c.rel];
  }
  s.snap = next;
  // (Ignored: a file a run wrote, as it was then. Changed again later, it counts. Older entries were by path only.)
  const ignore = new Set((s.ignore || []).filter((x) => x && typeof x === 'object').map((x) => `${String(x.p).toLowerCase()}|${x.m}|${x.s}`));
  const items = changes
    .filter((c) => !held.includes(c))
    .map((c) => {
      const full = path.join(dir, ...c.rel.split('/'));
      return { full, c };
    })
    .filter((x) => !ignore.has(`${x.full.toLowerCase()}|${x.c.mtime}|${x.c.size}`))
    .map(({ full, c }) => ({ key: `file:${c.rel}:${c.mtime}:${c.size}`, item: { json: { name: path.basename(full), path: full, kind: path.extname(full).slice(1).toLowerCase(), change: c.change, size: c.size, modified: new Date(c.mtime).toISOString() }, files: [full] } }));
  // Changes found on the first look after Kea started happened while it was closed: the missed-run policy applies.
  const startup = !!s.afterStart;
  s.afterStart = false;
  const policy = t.config.missed || DEFAULT_POLICY.folder;
  if (items.length) {
    if (startup && policy === 'skip') addLog({ path: load().pipelines[pk].path, name: load().pipelines[pk].name, node: t.node, type: t.type, what: 'skipped', text: `Skipped ${items.length} file${items.length === 1 ? '' : 's'} that changed while Kea was closed.` });
    else if (startup && policy === 'once' && items.length > 1) fire(pk, t, items.map((x) => x.item), { key: items.map((x) => x.key).join('|').slice(0, 300), note: `File in folder: ${items.length} files changed while Kea was closed, in one run` });
    else for (const x of items) fire(pk, t, [x.item], { key: x.key, note: `File in folder: ${x.item.json.name} (${x.item.json.change})` });
  }
  if (waiting.length || held.length) later(pk, t, Math.max(settleMs + 300, held.length ? 5000 : 0));
  save();
}
function later(pk, t, ms) {
  const k = tkey(pk, t.node);
  const w = watchers.get(k);
  if (!w) return;
  clearTimeout(w.timer);
  w.timer = setTimeout(() => {
    const p = load().pipelines[pk];
    const tt = p?.triggers?.find((x) => x.node === t.node);
    if (p?.active && tt) scanFolder(pk, tt);
  }, ms);
}
function reconcileWatchers() {
  const want = new Map();
  for (const [pk, p] of activeList()) for (const t of p.triggers || []) if (t.type === 'folder') want.set(tkey(pk, t.node), { pk, t });
  for (const [k, w] of watchers) {
    const x = want.get(k);
    if (!x || String(x.t.config.folder) !== w.dir || !!x.t.config.sub !== w.sub) {
      clearTimeout(w.timer);
      try {
        w.w.close();
      } catch {}
      watchers.delete(k);
    }
  }
  for (const [k, { pk, t }] of want) {
    if (watchers.has(k)) continue;
    const dir = String(t.config.folder || '');
    if (!fs.existsSync(dir)) continue;
    let w = null;
    try {
      w = fs.watch(dir, { recursive: !!t.config.sub }, (_ev, name) => {
        if (name && core.isTempName(path.basename(String(name)))) return;
        const settle = Math.max(0, Number(t.config.settle ?? 2)) * 1000;
        later(pk, load().pipelines[pk]?.triggers?.find((x) => x.node === t.node) || t, settle + 200);
      });
      w.on('error', () => {});
    } catch (e) {
      problem(pk, t, `Kea can’t watch ${dir}: ${e.message}`);
    }
    if (!w) continue;
    watchers.set(k, { w, dir, sub: !!t.config.sub, timer: null });
    // The first look catches what changed while Kea was closed.
    const s = stateOf(pk, t.node);
    if (s.snap) s.afterStart = true;
    setTimeout(() => scanFolder(pk, t), 500);
  }
}

// ---------- School events (Scholar's own checks call schoolEvent) ----------
/**
 * Something new from Scholar's checks: an assignment, grade, feedback, missing work, a class-site message, an
 * announcement, an update or a note that needs the student ({ kind, course, title, id, from, body, url, percent, score, due }).
 */
function schoolEvent(ev) {
  try {
    if (!ev || !ev.kind) return;
    for (const [pk, p] of activeList())
      for (const t of p.triggers || []) {
        if (t.type !== 'school' || !core.schoolWants(t.config, ev)) continue;
        const id = ev.id || `${ev.course}:${ev.kind}:${ev.title}`;
        // (The item's values: core.schoolItem. A message carries its whole text, so a pipeline can rewrite or answer it.)
        fire(pk, t, [{ json: core.schoolItem(ev), ...(ev.body ? { text: String(ev.body).slice(0, 20000) } : {}) }], { key: `school:${id}`, note: `School: ${ev.title || ev.kind}` });
      }
  } catch (e) {
    deps.log('pipeline triggers: school event', e);
  }
}

// ---------- For pipelineRemote.cjs: the Webhook and Kea form triggers of the pipelines that are on ----------
const finishedListeners = new Set();
const changeListeners = new Set();
/** Called with { remote, status, error, name } when a run fired with `remote` event ids ends. */
const onFinished = (f) => (finishedListeners.add(f), () => finishedListeners.delete(f));
/** Called (a little after) whenever the pipelines or their triggers change. */
const onChanged = (f) => (changeListeners.add(f), () => changeListeners.delete(f));
/** [{ pk, path, name, node, type, title, config }] for every Webhook and Kea form step of an active pipeline. */
function remoteTriggers() {
  const out = [];
  for (const [pk] of activeList()) {
    const p = refresh(pk);
    if (!p || !p.active || p.missing) continue;
    for (const t of p.triggers || []) if (REMOTE.has(t.type) && t.config.hookId) out.push({ pk, path: p.path, name: p.name, node: t.node, type: t.type, title: t.title, config: t.config });
  }
  return out;
}
/** A trigger's problem (or '' to clear it), shown on its card and in Settings. */
function setProblem(pk, node, text) {
  const p = load().pipelines[pk];
  const t = p?.triggers?.find((x) => x.node === node);
  if (!t) return;
  const s = stateOf(pk, node);
  if (!text) {
    if (s.lastError && !/^(Turned off|The last run)/.test(s.lastError)) {
      s.lastError = null;
      changed();
    }
    return;
  }
  if (s.lastError !== text) problem(pk, t, text);
}
/** A note in the trigger log. */
const logLine = (entry) => addLog(entry);

// ---------- Notifications ----------
function notify(title, body, p) {
  try {
    const { Notification } = E();
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: String(body || '').slice(0, 220) });
    n.on('click', () => {
      deps.showWindow();
      setTimeout(() => {
        const w = deps.getWindow();
        if (w && !w.isDestroyed() && p) w.webContents.send('pipelines:focus', p);
      }, 1500);
    });
    n.show();
  } catch {}
}

// ---------- IPC ----------
function register(d = {}) {
  deps = { ...deps, ...d };
  const { ipcMain, powerMonitor } = E();
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const wrap = (fn) => async (...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };
  const str = (v) => String(v || '');
  handleApp(ipcMain, 'pipelines:triggers:setActive', wrap((_e, p, on) => setActive(str(p), !!on)));
  handleApp(ipcMain, 'pipelines:triggers:status', (_e, p) => status(str(p)));
  handleApp(ipcMain, 'pipelines:triggers:list', () => list());
  handleApp(ipcMain, 'pipelines:triggers:log', (_e, n) => load().log.slice(0, Math.max(1, Math.min(LOG_MAX, Number(n) || 100))));
  handleApp(ipcMain, 'pipelines:triggers:forget', wrap((_e, p) => forget(str(p))));
  handleApp(ipcMain, 'pipelines:triggers:sample', (_e, p, node) => stateOf(keyOf(str(p)), str(node)).lastItems || null);
  handleApp(ipcMain, 'pipelines:triggers:pickGoogle', wrap((_e, kind) => pickGoogle(kind === 'sheet' ? 'sheet' : 'form')));
  handleApp(ipcMain, 'pipelines:triggers:mailAccess', wrap((_e, modify) => mailAccess(!!modify)));
  // The page that runs pipelines says it's ready: it gets every event waiting.
  handleApp(ipcMain, 'pipelines:triggers:hello', (e) => {
    // The page says hello when it loads: runs it had in flight before (it reloaded or crashed) will never finish.
    // (Audit L1: they stayed "in flight" for good, kept the hidden window open and the server's lease alive.)
    abandonAll('Kea’s window reloaded or closed before the run finished.');
    runnerWc = e.sender;
    watchRunner(e.sender);
    for (const ev of queue) ev.sent = false;
    setTimeout(pump, 50);
    return true;
  });
  handleApp(ipcMain, 'pipelines:triggers:took', (_e, id) => {
    const ev = queue.find((x) => x.id === id);
    if (!ev) return false;
    queue = queue.filter((x) => x.id !== id);
    inflight.set(id, { path: ev.path, pk: keyOf(ev.path), node: ev.node, type: ev.type, at: Date.now(), remote: ev.remote || null, inputs: ev.inputs || [], ...(ev.job ? { job: ev.job } : {}) });
    pendingTaken(id);
    return true;
  });
  handleApp(ipcMain, 'pipelines:triggers:needs', (_e, id, message, name) => {
    const r = inflight.get(str(id));
    needing.add(str(id));
    const w = deps.getWindow();
    if (!w || w.isDestroyed() || !w.isVisible() || !w.isFocused()) notify(`${str(name) || 'A pipeline'} needs you`, str(message) || 'A checkpoint is waiting for you.', r?.path || '');
    return true;
  });
  handleApp(ipcMain, 'pipelines:triggers:notify', (_e, a) => {
    const w = deps.getWindow();
    if (!w || w.isDestroyed() || !w.isVisible() || !w.isFocused()) notify(str(a?.title).slice(0, 120) || 'Kea', str(a?.body), str(a?.path));
    return true;
  });
  handleApp(ipcMain, 'pipelines:triggers:finished', (_e, id, r = {}) => finishRun(str(id), r));
  handleApp(ipcMain, 'pipelines:triggers:failed', (_e, info = {}) => pipelineFailed(info && typeof info === 'object' ? info : {}));
  // Start: re-read every active pipeline and catch up on what was missed.
  load();
  for (const [pk] of Object.entries(load().pipelines)) refresh(pk);
  // (Events that fired before a restart and never finished: audit 2026-12-09 R1/R2.)
  restorePending();
  reconcileWatchers();
  const timer = setInterval(() => tick().catch((e) => deps.log('pipeline triggers: tick', e)), TICK_MS);
  timer.unref?.();
  setTimeout(() => tick().catch(() => {}), 3000).unref?.();
  try {
    powerMonitor.on('resume', () => setTimeout(() => tick().catch(() => {}), 5000));
  } catch {}
}

/** A run ended (or was given up): its trigger's state, the files it wrote, the log, and the remote events it answers for. */
function finishRun(id, r = {}) {
  const str = (v) => String(v || '');
  {
    const x = inflight.get(id);
    inflight.delete(id);
    needing.delete(id);
    pendingDone(id);
    // (A run sent from another PC: no trigger state here; pipelineRemote.cjs tells the Kea account server how it ended.)
    if (x?.job) {
      const files = Array.isArray(r.files) ? r.files.map(String).slice(0, 50) : [];
      addLog({ path: x.path, name: path.basename(x.path, '.keaflow'), node: '', type: 'remote', what: r.status === 'done' ? 'done' : 'failed', text: r.status === 'done' ? 'The run finished.' : `The run ${r.status === 'stopped' ? 'was stopped' : 'failed'}${r.error ? `: ${str(r.error).slice(0, 300)}` : '.'}` });
      for (const f of finishedListeners) try { f({ job: x.job, status: r.status, error: r.error ? str(r.error).slice(0, 300) : '', files }); } catch {}
      maybeRelease();
      return true;
    }
    if (x) {
      const pk = keyOf(x.path);
      const p = load().pipelines[pk];
      const s = stateOf(pk, x.node);
      const ok = r.status === 'done';
      if (!ok) {
        s.lastError = r.error ? `The last run ${r.status === 'stopped' ? 'was stopped' : 'failed'}: ${str(r.error).slice(0, 300)}` : `The last run ${r.status === 'stopped' ? 'was stopped' : 'failed'}.`;
        s.lastErrorAt = new Date().toISOString();
      } else if (s.lastError && /^The last run/.test(s.lastError)) s.lastError = null;
      // Files the run wrote never start it again (a pipeline that saves into its own watched folder): each as it is now
      // (path, time and size), and only files changed during the run that weren't what started it. Audit M3.
      if (x.type === 'folder') {
        const inputs = new Set((x.inputs || []).map((f) => path.resolve(f).toLowerCase()));
        const add = [];
        for (const f of Array.isArray(r.files) ? r.files.map(String) : []) {
          if (!f || inputs.has(path.resolve(f).toLowerCase())) continue;
          try {
            const st = fs.statSync(f);
            if (st.isFile() && st.mtimeMs >= x.at - 2000) add.push({ p: path.resolve(f), m: Math.round(st.mtimeMs), s: st.size });
          } catch {}
        }
        s.ignore = [...(s.ignore || []).filter((e) => e && typeof e === 'object'), ...add].slice(-500);
        const t = p?.triggers?.find((tt) => tt.node === x.node);
        if (t && p.active) later(pk, t, 300);
      }
      addLog({ path: x.path, name: p?.name, node: x.node, type: x.type, what: ok ? 'done' : 'failed', text: ok ? 'The run finished.' : s.lastError });
      if (x.remote) for (const f of finishedListeners) try { f({ remote: x.remote, status: r.status, error: r.error ? str(r.error).slice(0, 300) : '', name: p?.name || '' }); } catch {}
    }
    maybeRelease();
    return true;
  }
}
/**
 * A run failed (the page reports every failed real run, triggered or not): start the "When another pipeline fails"
 * triggers that match it (core/jobs/failTrigger.cjs). Returns how many runs it started.
 */
function pipelineFailed(info) {
  const ft = require('./failTrigger.cjs');
  const clean = { path: String(info.path || ''), name: String(info.name || '').slice(0, 200), step: String(info.step || '').slice(0, 200), error: String(info.error || '').slice(0, 2000), trigger: String(info.trigger || ''), triggered: !!info.triggered, dry: !!info.dry, runId: String(info.runId || '').slice(0, 80), at: new Date().toISOString() };
  let started = 0;
  for (const [pk] of activeList()) {
    const p = refresh(pk);
    if (!p || !p.active || p.missing) continue;
    for (const t of p.triggers || []) {
      if (t.type !== 'pipeline-failed' || !ft.matches(t.config, clean, p.path)) continue;
      if (fire(pk, t, [ft.itemOf(clean)], { key: `fail:${clean.runId || clean.at}:${clean.path.toLowerCase()}`, note: `${clean.name || 'A pipeline'} failed${clean.step ? ` at “${clean.step}”` : ''}` })) started++;
    }
  }
  return started;
}
/** Give up every run in flight (the page that runs them reloaded, crashed or closed). */
function abandonAll(why) {
  for (const id of [...inflight.keys()]) finishRun(id, { status: 'failed', error: why });
}
// Runs left in flight too long are given up: 12 hours running, 7 days waiting for the person at a checkpoint.
const MAX_RUN_MS = 12 * 3600_000;
const MAX_NEEDS_MS = 7 * 24 * 3600_000;
function abandonOld(now = Date.now()) {
  for (const [id, x] of [...inflight]) if (now - x.at > (needing.has(id) ? MAX_NEEDS_MS : MAX_RUN_MS)) finishRun(id, { status: 'failed', error: needing.has(id) ? 'It waited a week for you at a checkpoint, so Kea stopped waiting.' : 'It didn’t finish within 12 hours, so Kea stopped waiting for it.' });
}
const watched = new WeakSet();
function watchRunner(wc) {
  if (!wc || watched.has(wc) || typeof wc.on !== 'function') return;
  watched.add(wc);
  const gone = () => {
    if (runnerWc === wc) runnerWc = null;
    abandonAll('Kea’s window stopped (it crashed or closed) before the run finished.');
  };
  wc.on('render-process-gone', gone);
  wc.on('destroyed', gone);
}

/** Stop watching (tests, quitting). */
function shutdown() {
  for (const [, w] of watchers) {
    clearTimeout(w.timer);
    try {
      w.w.close();
    } catch {}
  }
  watchers.clear();
  save(true);
}

module.exports = { register, setWorkEvents, setPaused, moved, pipelineFailed, anyActive, activeCount, setActive, status, list, schoolEvent, tick, shutdown, AUTO, REMOTE, fireEx, seenKey, knowsRemote, remoteTriggers, onFinished, onChanged, setProblem, logLine, keyOf, fireJob, knowsJob, stopJob, _test: { readTriggers, setupProblem, fire, state: stateOf, inflight: () => inflight, queue: () => queue, setDeps: (d) => (deps = { ...deps, ...d }), reset: () => ((db = null), (queue = []), inflight.clear()) } };
