// "Which AI does what" follows the person to their other PCs (Kea 0.155). The choices (Settings → Pipelines → Which AI
// does what, the older "All AI steps", and Make your own class's AI) used to be plain settings on one PC, and an own
// connection was named by an id that exists only there. Now:
//   - each choice is kept in the PC-independent form (provider, model, and the connection's name when it has its own:
//     aiRef.cjs), and older id choices are rewritten to it once, on the PC whose connection they name (migrate);
//   - they travel in one small file, ".kea-which-ai.json", in the pipelines folder (Kea cloud › Pipelines by default,
//     core/vault/pipelineFolders.cjs), so they go wherever the person's pipelines go: the smallest channel there is, as Kea has
//     no settings sync of its own. Each choice carries when it was made; the newer one wins on every PC;
//   - on each PC a choice resolves to a connection of the same provider (the same name and model first). When there's
//     none, the picker says it isn't connected here, with Connect (lib/brains.ts describeBrain), and nothing runs
//     anywhere else.
// Nothing but these brain strings is ever written: no key, no address, no connection id (validBrain refuses anything
// else). A conflict copy hubsync made ("… (from another device).json") is merged in and removed.
'use strict';
const fs = require('fs');
const path = require('path');
const { validBrain, parseOwn, splitRef } = require('./aiRef.cjs');

const FILE = '.kea-which-ai.json';
const AT_KEY = 'aiChoices.at';
/** The settings that travel: one per kind of task, the older "All AI steps", and Make your own class's two. */
const isSynced = (k) => /^pipelines\.ai\.[a-z][a-z0-9-]{1,30}$/.test(k) || k === 'pipelines.model' || k === 'scholar.ownClassModel' || k === 'scholar.ownClassItemsModel';
// (Anything shaped like a key is never written, even typed as a model name by mistake.)
const KEYLIKE = /\b(sk|pk|rk|xai|gsk|AIza)[-_A-Za-z0-9]{16,}|\bBearer\s/;
/** A value that may travel: a brain string, and for an own connection only the PC-independent form (not an id). */
function travels(v) {
  if (!validBrain(v) || KEYLIKE.test(v)) return false;
  const p = parseOwn(v);
  return !p || (/^[a-z0-9]+(@[^:\s]*)?$/.test(p.ref) && !!require('./ownAiProviders.cjs').PROVIDERS[splitRef(p.ref).provider]);
}
const norm = (v) => (v === undefined || v === null || v === '' ? 'default' : String(v).trim());

// ---------- Pure parts (tested in test/ownai/aiChoices.test.mjs) ----------
/**
 * One PC's choices against the file's: { file, settings } with what each should become. The newer choice of each key
 * wins (ties keep this PC's); a value that may not travel is never put in the file, and one from the file that may not
 * is never taken.
 */
function merge(local, remote) {
  const file = {};
  const settings = {};
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})].filter(isSynced));
  for (const k of keys) {
    const l = local?.[k];
    const r = remote?.[k] && travels(norm(remote[k].value)) && typeof remote[k].at === 'string' ? remote[k] : null;
    const lOk = l && travels(norm(l.value)) ? l : null;
    // (Two choices from the same moment, as choices made before 0.155 are: a real choice beats an unset "Default".)
    const tieWin = lOk && r && r.at === lOk.at && norm(lOk.value) === 'default' && norm(r.value) !== 'default';
    if (r && (!lOk || r.at > lOk.at || tieWin)) {
      file[k] = { value: norm(r.value), at: r.at };
      if (!l || norm(l.value) !== norm(r.value)) settings[k] = { value: norm(r.value), at: r.at };
    } else if (lOk) file[k] = { value: norm(lOk.value), at: lOk.at };
    else if (r) file[k] = { value: norm(r.value), at: r.at };
  }
  return { file, settings };
}
/** This PC's choices from its settings: { key: { value, at } } (at: when it was set here, or long ago). */
function localChoices(all, at = {}) {
  const out = {};
  for (const [k, v] of Object.entries(all || {})) if (isSynced(k)) out[k] = { value: norm(v), at: String(at[k] || '1970-01-01T00:00:00.000Z') };
  for (const k of Object.keys(at || {})) if (isSynced(k) && !(k in out)) out[k] = { value: 'default', at: String(at[k]) };
  return out;
}
/** A choices file's contents (several, a conflict copy among them, merged), never throwing. */
function readFiles(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n === FILE || /^\.kea-which-ai \(from another device( \d+)?\)\.json$/.test(n));
  } catch {
    return { choices: {}, extra: [] };
  }
  let choices = {};
  for (const n of names.sort()) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (j && typeof j.choices === 'object') choices = merge(choices, j.choices).file;
    } catch {}
  }
  return { choices, extra: names.filter((n) => n !== FILE) };
}
function writeFile(dir, choices) {
  const f = path.join(dir, FILE);
  const body = JSON.stringify({ kea: 'which-ai', v: 1, about: 'Which AI does what in Kea, shared between your computers. No keys.', choices }, null, 1);
  try {
    if (fs.readFileSync(f, 'utf8') === body) return false;
  } catch {}
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${f}.tmp`, body);
  fs.renameSync(`${f}.tmp`, f);
  return true;
}

/**
 * One round on a folder: this PC's settings and the file merged. `s`: { all(), get(k, d), set(patch) } (settings.cjs).
 * Returns { applied: [keys taken from the file], wrote }.
 */
function syncIn(dir, s) {
  const at = s.get(AT_KEY, {}) || {};
  const { choices, extra } = readFiles(dir);
  const m = merge(localChoices(s.all(), at), choices);
  const applied = Object.keys(m.settings);
  if (applied.length) {
    const patch = {};
    for (const k of applied) {
      patch[k] = m.settings[k].value === 'default' ? null : m.settings[k].value;
      at[k] = m.settings[k].at;
    }
    s.set({ ...patch, [AT_KEY]: at });
  }
  const wrote = writeFile(dir, m.file);
  for (const n of extra)
    try {
      fs.rmSync(path.join(dir, n), { force: true });
    } catch {}
  return { applied, wrote };
}

/**
 * Older choices naming a connection by its id are rewritten to the portable form, with the time they were set kept
 * (long ago), so a newer choice from another PC still wins. `portable(v)`: ownAi.cjs portable. Returns the keys changed.
 */
function migrate(s, portable) {
  const patch = {};
  for (const [k, v] of Object.entries(s.all() || {})) {
    if (!isSynced(k) || typeof v !== 'string' || !parseOwn(v)) continue;
    const p = portable(v);
    if (p && p !== v) patch[k] = p;
  }
  if (Object.keys(patch).length) s.set(patch);
  return Object.keys(patch);
}

// ---------- Electron side ----------
let applying = false;
let last = '';
let timer = null;
const dirNow = () => require('../vault/pipelineFolders.cjs').baseRoot();
const sig = (all) => JSON.stringify(Object.entries(all || {}).filter(([k]) => isSynced(k)).sort());
function run() {
  const settings = require('../settings.cjs');
  try {
    applying = true;
    syncIn(dirNow(), settings);
  } catch (e) {
    console.warn('Which AI sync:', e?.message || e);
  } finally {
    applying = false;
    last = sig(settings.all());
  }
}
const soon = (ms = 2000) => {
  clearTimeout(timer);
  timer = setTimeout(run, ms);
  timer.unref?.();
};
/** After the window is up: migrate once, sync now, again whenever a choice changes here, and every few minutes. */
function start() {
  const settings = require('../settings.cjs');
  try {
    migrate(settings, (v) => require('./ownAi.cjs').portable(v));
  } catch {}
  last = sig(settings.all());
  settings.onChange((all) => {
    if (applying) return;
    const now = sig(all);
    if (now === last) return;
    // (A choice changed on this PC: it's stamped now, so it wins over older ones elsewhere.)
    const before = JSON.parse(last || '[]');
    const was = Object.fromEntries(before);
    const at = { ...(all[AT_KEY] || {}) };
    const stamp = new Date().toISOString();
    for (const [k, v] of Object.entries(all)) if (isSynced(k) && was[k] !== v) at[k] = stamp;
    for (const k of Object.keys(was)) if (!(k in all)) at[k] = stamp;
    last = now;
    applying = true;
    try {
      settings.set({ [AT_KEY]: at });
    } finally {
      applying = false;
    }
    soon();
  });
  soon(5000);
  const t = setInterval(run, 3 * 60_000);
  t.unref?.();
}

module.exports = { start, FILE, isSynced, travels, _test: { merge, localChoices, readFiles, writeFile, syncIn, migrate, AT_KEY } };
