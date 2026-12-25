// Class reading where the AI points and code checks, on this PC (reading/read.cjs says how a document is read).
//
// It runs BESIDE the class scan, and only with Settings → Classes and study → Advanced → “Read class pages on my own
// AI, beside the class scan” on. The class scan and its database stay the calendar's source. What this reads goes
// into a side-by-side database of its own (<site>/scholar/data/reading/shadow.db, the same engine, the same checks),
// so nothing a person sees on the calendar changes until the side-by-side check (scripts/school-reading-compare.cjs
// --mode gate, sync/compare.cjs) says the two match on their own classes.
//
//   readNow()        after each class sync: for every class of every signed-in site, the site's own records into
//                    the side-by-side database (the engine's d2l-reconcile, from the daily check's saved answers),
//                    then every changed document and page through the pointing call on the person's chosen AI.
//                    Kea's included AI is never used for it (reading/ask.cjs); with it chosen or with no AI, code's
//                    own reading is kept as suggestions.
//   status()         { [site]: { [CODE]: { look, at } } }: how many dates need a look in each class
//   flags(code), settle(code, flag, action, pick)   the short list for one class, and the person's answer to one
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const api = require('../../../../electron/core/packs/api.cjs');
const profiles = require('../profiles.cjs');
const S = require('../sync/sync.cjs');
const D = require('./documents.cjs');
const { createReader, lastJson } = require('./read.cjs');
const { askOn } = require('./ask.cjs');

const SETTING = 'scholar.readingBeside';
const MAX_ASKS = 12; // AI calls for one class in one sync; the rest wait for the next
const MAX_FILES = 6; // files downloaded for one class in one sync
const deps = {
  settings: () => api.settings,
  browser: () => require('../browser.cjs'),
  workspace: () => require('../workspace.cjs'),
  proc: () => api.procTree,
  adapter: () => api.engines,
  choice: () => api.engineChoice.chosen(),
  remote: () => require('../remote.cjs'),
  log: (line) => api.pack('school').log('class reading', line)
};

const on = () => {
  try {
    return deps.settings().get(SETTING, false) === true;
  } catch {
    return false;
  }
};
const dirOf = (ws) => path.join(profiles.paths(ws).dir, 'reading');
const shadowOf = (ws) => path.join(profiles.paths(ws).workspace, 'data', 'reading', 'shadow.db');
const readJson = (file, d) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) || d;
  } catch {
    return d;
  }
};
const today = () => new Date().toLocaleDateString('en-CA');
const safeCode = (code) => (/^[A-Za-z0-9 ._-]{1,40}$/.test(String(code || '')) && !String(code).includes('..') ? String(code) : '');

/** The engine, run on the side-by-side database of the site being worked on. */
async function engineFor(ws) {
  const P = profiles.paths(ws);
  const W = deps.workspace();
  W.prepare();
  const uv = await W.findUv();
  if (!uv) return null;
  const env = { ...W.engineEnv(uv), ACADEMIC_SYNC_DB_PATH: shadowOf(ws), KEA_TASK: 'reading', KEA_RUN_ID: `${Date.now()}` };
  return (args) => deps.proc().runHidden(uv, ['run', 'academic-sync', ...args], { cwd: P.workspace, env });
}

/** The newest folder of the daily check's saved answers that has this class. */
function recordedDir(ws, code) {
  const base = path.join(profiles.paths(ws).workspace, 'data', 'digests', 'kea-precheck');
  let days = [];
  try {
    days = fs.readdirSync(base).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
  } catch {}
  for (const d of days) {
    try {
      if (fs.readdirSync(path.join(base, d)).some((f) => f.startsWith(`${code}-`) && f.endsWith('.json'))) return path.join(base, d);
    } catch {}
  }
  return '';
}

/** A class's files (a syllabus PDF, a Word schedule) as documents: downloaded when new or changed, at most MAX_FILES a sync. */
async function fileDocs(ws, code, snapshot, engine, state) {
  const out = [];
  let fetched = 0;
  const kept = (state.files = state.files || {});
  for (const f of D.files(snapshot)) {
    const k = `${code}|${f.key}`;
    const rel = path.join(code, 'reading', `${crypto.createHash('sha1').update(f.key).digest('hex').slice(0, 12)}.${f.ext}`);
    const file = path.join(profiles.paths(ws).workspace, 'data', 'downloads', rel);
    const txt = `${file}.txt`;
    if (kept[k]?.stamp !== f.stamp || !fs.existsSync(txt)) {
      if (fetched >= MAX_FILES || !deps.browser().isClassSite(f.url)) continue;
      fetched++;
      try {
        await deps.browser().download(f.url, rel);
        const r = lastJson((await engine(['doc-text', file])).out);
        if (!r) continue;
        kept[k] = { stamp: f.stamp, pages: r.pages || 0, pictures: (r.pages_without_text || []).length };
      } catch (e) {
        deps.log(`${code}: “${f.title}” couldn’t be fetched: ${String(e?.message || e).slice(0, 160)}`);
        continue;
      }
    }
    let text = '';
    try {
      text = fs.readFileSync(txt, 'utf8');
    } catch {}
    // (Pages that are pictures have no text for code to check: they are counted, and left for the class scan.)
    if (text.trim()) out.push(D.fromFile(f, text));
  }
  return out;
}

let reading = null;
/** Read every class of every signed-in site now. → { sites: [{ site, classes: [{ code, asked, read, look }] }], off? } */
function readNow({ only = null } = {}) {
  if (reading) return reading;
  reading = (async () => {
    const out = { sites: [] };
    if (!on() || deps.remote().active()) return { ...out, off: true };
    const choice = deps.choice();
    const ask = askOn(deps.adapter(), choice, { log: deps.log });
    for (const ws of profiles.ids()) {
      if (only && ws !== only) continue;
      await profiles
        .within(ws, async () => {
          const P = profiles.paths(ws);
          if (!fs.existsSync(P.db)) return;
          const engine = await engineFor(ws);
          if (!engine) return;
          fs.mkdirSync(path.dirname(shadowOf(ws)), { recursive: true });
          const init = await engine(['reading-shadow-init', '--from', P.db]);
          if (init.code !== 0) return void deps.log(`${ws}: the side-by-side database couldn’t be set up: ${init.out.slice(-200)}`);
          const dir = dirOf(ws);
          fs.mkdirSync(dir, { recursive: true });
          const state = readJson(path.join(dir, 'state.json'), {});
          const recipes = (state.recipes = state.recipes || {});
          const status = readJson(path.join(dir, 'status.json'), {});
          const reader = createReader({ engine, dataDir: path.join(P.workspace, 'data'), ask, by: ask ? choice.engine : '', log: deps.log });
          const site = { site: ws, classes: [] };
          let files = [];
          try {
            files = fs.readdirSync(path.join(P.dir, 'sync')).filter((f) => f.endsWith('.json'));
          } catch {}
          for (const f of files) {
            const snapshot = S.read(path.join(P.dir, 'sync', f));
            const code = safeCode(snapshot?.code);
            if (!code) continue;
            // The site's own records first: they win over anything a document says.
            const rec = recordedDir(ws, code);
            if (rec) await engine(['d2l-reconcile', '--course', code, '--dir', rec, '--add-missing', '--fix-details', '--fill-links', '--apply-extensions', '--json']);
            const docs = [...D.fromSnapshot(snapshot), ...(await fileDocs(ws, code, snapshot, engine, state))];
            const r = await reader.readClass(code, docs, { maxAsks: MAX_ASKS, recipes: { store: recipes, today: today() } });
            const look = (await reader.flags(code)).length;
            status[code] = { look, at: new Date().toISOString(), by: ask ? choice.engine : '', waiting: r.waiting };
            site.classes.push({ code, asked: r.asked, read: r.docs.filter((d) => d.state !== 'known').length, look, waiting: r.waiting });
          }
          S.writeIfChanged(path.join(dir, 'state.json'), state);
          S.writeIfChanged(path.join(dir, 'status.json'), status);
          out.sites.push(site);
        })
        .catch((e) => deps.log(`${ws}: ${String(e?.message || e).slice(0, 300)}`));
    }
    return out;
  })().finally(() => (reading = null));
  return reading;
}

/** How many dates need a look, by class code, for the site a class is on. Nothing when the setting is off. */
function status() {
  if (!on()) return {};
  const out = {};
  for (const ws of profiles.ids()) for (const [code, v] of Object.entries(readJson(path.join(dirOf(ws), 'status.json'), {}))) if (v?.look) out[code] = { look: v.look, site: ws };
  return out;
}
const siteOf = (code) => profiles.ids().find((ws) => readJson(path.join(dirOf(ws), 'status.json'), {})[code]) || '';

async function flags(code) {
  const c = safeCode(code);
  const ws = c && on() ? siteOf(c) : '';
  if (!ws) return [];
  return profiles.within(ws, async () => {
    const engine = await engineFor(ws);
    return engine ? createReader({ engine, dataDir: '' }).flags(c) : [];
  });
}
async function settle(code, flag, action, pick) {
  const c = safeCode(code);
  const ws = c && on() ? siteOf(c) : '';
  if (!ws || !/^[a-f0-9]{8,40}$/.test(String(flag || '')) || !['confirm', 'dismiss'].includes(action) || (pick && !/^\d{4}-\d{2}-\d{2}$/.test(pick))) return { ok: false, error: 'That isn’t on the list any more.' };
  return profiles.within(ws, async () => {
    const engine = await engineFor(ws);
    if (!engine) return { ok: false, error: 'The class database isn’t set up on this PC.' };
    const reader = createReader({ engine, dataDir: '' });
    const r = await reader.settle(c, flag, action, pick || '', action === 'dismiss' ? 'dismissed in Kea' : '');
    if (r.ok) {
      const file = path.join(dirOf(ws), 'status.json');
      const st = readJson(file, {});
      st[c] = { ...(st[c] || {}), look: (await reader.flags(c)).length };
      S.writeIfChanged(file, st);
    }
    return r;
  });
}

module.exports = { readNow, status, flags, settle, on, SETTING, _test: { deps, shadowOf, dirOf } };
