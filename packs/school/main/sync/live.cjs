// The class sync on this PC: School's background job that reads each class site through its adapter and the core's
// access order, and keeps every class's notes in the vault.
//
//   syncNow()     every class site that is signed in: each class read through its adapter (sync/adapters.cjs) over
//                 the core's ladder (api, then the page as text), only what changed read again; the snapshots in
//                 <site folder>/sync/. No AI, and nothing is shown.
//   buildVault()  every class's project in the School workspace, from its class database and its snapshot
//                 (classVault.cjs). Run a few seconds after School starts, after a sync, and when a scan changed a
//                 class database.
// The class database is still the calendar's source, written by the scan: the sync runs beside it until the
// side-by-side check (sync/compare.cjs, scripts/school-sync-compare.cjs) says they match on the person's own
// classes. Only the primary device syncs; a shared-Claude worker (someone else's job) never does.
'use strict';
const fs = require('fs');
const path = require('path');
const api = require('../../../../electron/core/packs/api.cjs');
const profiles = require('../profiles.cjs');
const S = require('./sync.cjs');
const A = require('./adapters.cjs');

const EVERY_MS = 6 * 3600 * 1000;
const deps = {
  browser: () => require('../browser.cjs'),
  db: () => require('../db.cjs'),
  devices: () => require('../devices.cjs'),
  remote: () => require('../remote.cjs'),
  guides: () => require('../study.cjs').guidesAll(),
  vault: () => api.vault.get().vault,
  schoolDir: () => api.spaces.ensureBuiltin(api.spaces.homeHere(), 'school').dir,
  ladder: () => api.ladder,
  reading: () => require('../reading/live.cjs')
};

const syncDir = (ws) => path.join(profiles.paths(ws).dir, 'sync');
const stateFile = () => path.join(api.pack('school').dataDir(), 'vault.json');
const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {};
  } catch {
    return {};
  }
};
const writeState = (patch) => {
  try {
    const next = { v: 1, ...readState(), ...patch };
    fs.writeFileSync(stateFile(), `${JSON.stringify(next, null, 2)}\n`);
  } catch {}
};

/** The reader for the signed-in class site of the site being worked on (Kea's class-site browser). */
function reader() {
  const browser = deps.browser();
  const info = browser.schoolInfo();
  return {
    home: info.home,
    platform: info.platform,
    getJson: (rel) => browser.getJson(rel),
    open: async (url) => {
      const p = await browser.open(url);
      return p ? { title: p.title || '', url: p.url || url, text: p.text || '', links: (p.links || []).map((l) => ({ text: l.text || '', url: l.url || l.href || '' })) } : null;
    }
  };
}

let building = null;
/** Build (or bring up to date) every class's notes. → { classes, notes, wrote } or null when there is nothing to build. */
function buildVault() {
  if (building) return building;
  building = (async () => {
    const { createClassVault } = require('../classVault.cjs');
    const out = { classes: [], notes: 0, wrote: 0 };
    for (const ws of profiles.ids()) {
      const P = profiles.paths(ws);
      if (!fs.existsSync(P.db)) continue;
      const cv = createClassVault({ vault: deps.vault(), schoolDir: deps.schoolDir, site: ws });
      let guides = {};
      try {
        guides = await profiles.within(ws, () => deps.guides());
      } catch {}
      const r = await cv.build({ db: P.db, snapshot: (code) => S.read(S.fileFor(syncDir(ws), code)), guides });
      out.classes.push(...r.classes.map((c) => ({ ...c, site: ws })));
      out.notes += r.notes;
      out.wrote += r.wrote;
    }
    if (out.classes.length) writeState({ build: 'done', built: new Date().toISOString(), classes: out.classes.length, notes: out.notes });
    return out.classes.length ? out : null;
  })().finally(() => (building = null));
  return building;
}

let syncing = null;
/** Sync every signed-in class site now. → { sites: [{ site, adapter, classes }], skipped: [{ site, why }] } */
function syncNow({ only = null } = {}) {
  if (syncing) return syncing;
  syncing = (async () => {
    const out = { sites: [], skipped: [] };
    if (deps.remote().active()) return out;
    try {
      if (deps.devices().follower()) return { ...out, skipped: [{ site: '*', why: 'another device is the primary' }] };
    } catch {}
    const { createLadder } = deps.ladder();
    for (const ws of profiles.ids()) {
      if (only && ws !== only) continue;
      await profiles.within(ws, async () => {
        const browser = deps.browser();
        const info = browser.schoolInfo();
        if (!info.home) return void out.skipped.push({ site: ws, why: 'no class site' });
        // (Never a sign-in window from a background job: a site that isn't signed in is left for the daily check.)
        const st = await browser.status().catch(() => null);
        if (!st?.signedIn) return void out.skipped.push({ site: ws, why: 'not signed in' });
        const adapter = A.pick(info.home, info.platform);
        const t = reader();
        const P = profiles.paths(ws);
        const watch = await deps.db().watchList(P.db).catch(() => []);
        // The classes Kea keeps for this site, by the site's own id for each; the general reader takes their pages.
        const classes = adapter.id === 'general' ? (await deps.db().courses(P.db, P.textbooks, {}).catch(() => [])).filter((c) => c.url && !c.synthetic).map((c) => ({ ou: c.id, code: c.code, name: c.name, url: c.url })) : watch.map((c) => ({ ou: String(c.ou), code: c.code, name: '' }));
        if (!classes.length) return void out.skipped.push({ site: ws, why: 'no classes yet' });
        const r = await S.syncSite({
          adapter,
          t,
          dir: syncDir(ws),
          classes,
          ladder: (rungs) => createLadder(rungs, { timeoutMs: 60000 }),
          // A content page of the class site itself, read as text the first time and when it changes.
          detail: async (e) => (browser.isClassSite(e.url) ? (await t.open(e.url))?.text || '' : ''),
          log: (line) => api.pack('school').log('class sync', line)
        });
        out.sites.push({ site: ws, adapter: adapter.id, classes: r.classes.map(({ file, ...c }) => c) });
      }).catch((err) => out.skipped.push({ site: ws, why: String(err?.message || err).slice(0, 200) }));
    }
    writeState({ synced: new Date().toISOString() });
    if (out.sites.some((s) => s.classes.some((c) => c.wrote))) await buildVault().catch(() => null);
    // The new reading, beside the scan, when its Advanced setting is on (reading/live.cjs): never awaited by a sync.
    if (out.sites.length) deps.reading().readNow({ only }).catch((e) => api.pack('school').log('class reading', String(e?.message || e)));
    return out;
  })().finally(() => (syncing = null));
  return syncing;
}

/** What the window and Connections show: when the notes were built and the sites last synced. */
const status = () => {
  const s = readState();
  return { build: s.build || '', built: s.built || '', synced: s.synced || '', classes: s.classes || 0, notes: s.notes || 0 };
};

/** Start with the pack: the job, the first build, and a rebuild when a scan changes a class database. */
function register(ctx) {
  if (deps.remote().active()) return;
  ctx.jobs.add({ id: 'class-sync', every: EVERY_MS, about: 'Reads your class sites into each class’s notes. Only what changed is read again.', run: () => syncNow() });
  // The notes, once School is up (the data move's order, and every start after: a build that changes nothing writes nothing).
  ctx.timers.setTimeout(() => buildVault().catch((e) => ctx.log('class notes', String(e?.message || e))), 8000);
  ctx.timers.setTimeout(() => syncNow().catch((e) => ctx.log('class sync', String(e?.message || e))), 3 * 60000);
  let timer = null;
  const soon = () => {
    ctx.timers.clearTimeout(timer);
    timer = ctx.timers.setTimeout(() => buildVault().catch(() => null), 20000);
  };
  const watchers = [];
  for (const ws of profiles.ids()) {
    const dir = path.dirname(profiles.paths(ws).db);
    try {
      if (fs.existsSync(dir)) watchers.push(fs.watch(dir, (_e, name) => String(name || '').startsWith('academic_sync.db') && soon()));
    } catch {}
  }
  ctx.onUnload(() => watchers.forEach((w) => w.close()));
  // Linking a class site is a Connect: the core's connect run hands a class-site request to School (sync/link.cjs).
  const link = require('./link.cjs');
  ctx.connectors.add({ id: 'class-site', kind: 'login', label: 'Your class site', status: () => link.status(), matches: (input) => link.matches(input), connect: (input, run) => link.connect(input, run) });
  // The sign-ins School kept by itself move into Kea's one password vault (browser.cjs adoptLogins).
  for (const ws of profiles.ids()) {
    try {
      profiles.within(ws, () => deps.browser().adoptLogins());
    } catch (e) {
      ctx.log('class-site sign-ins', String(e?.message || e));
    }
  }
  ctx.provide('school.classNotes', () => buildVault());
  ctx.provide('school.classSync', (o) => syncNow(o || {}));
}

module.exports = { register, syncNow, buildVault, status, reader, _test: { deps } };
