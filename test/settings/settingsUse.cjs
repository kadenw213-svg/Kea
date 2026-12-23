// Which settings in the schema (src/core/settings: SECTIONS, one file per section in sections/, and the section each
// pack adds: packs/<id>/ui/settings.ts) does any code read?
// Used by deadSettings.test.mjs.
//
// A setting counts as read when its key appears as a string in code outside the schema itself:
//   - anywhere in src/, electron/, mobile/src/ or packs/ (the scan engine too), except the files in NOT_A_READ;
//   - not in the schema's own files (src/core/settings/sections/, a pack's ui/settings.ts), so a `when:` that hides another setting doesn't
//     count; the rest of src/core/settings (applyAppearance and friends) does;
//   - or through a key built at run time, listed in DYNAMIC below.
// Finding a setting by search, listing it on the first Settings page or drawing its row is not a read.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
/** The settings module (it loads every section), and the folder of schema files. */
const SETTINGS = 'src/core/settings/index.ts';
const SCHEMA_DIR = 'src/core/settings/sections/';
/** A pack's own Settings section (whichever packs are in this copy of Kea: none is named here). */
const PACK_SCHEMA = /^packs\/[^/]+\/ui\/settings\.ts$/;
/** Code that names settings without acting on them. */
const NOT_A_READ = new Set(['src/core/settings/search.ts']);
const DIRS = ['src', 'electron', 'mobile/src', 'packs'];
const EXTS = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js', '.py']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'vendor', '.venv', '__pycache__', 'android', 'tests', 'test']);

function sources() {
  const out = [];
  const walk = (dir) => {
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(p);
      } else if (EXTS.has(path.extname(e.name)) && !/\.(test|spec)\.[a-z]+$/.test(e.name)) out.push(p);
    }
  };
  for (const d of DIRS) walk(path.join(ROOT, d));
  return out;
}

/** The schema's sections, by bundling the settings module for Node the way the app bundles it (as test/settings/search.test.mjs does). */
async function loadSections() {
  const g = globalThis;
  const had = { window: g.window, document: g.document };
  g.window = g.window || { api: { settings: { set() {}, get: async () => ({}), onChange() {} } } };
  g.document = g.document || { documentElement: { style: { setProperty() {} }, dataset: {}, classList: { toggle() {} } } };
  const out = path.join(os.tmpdir(), `kea-settings-use-${process.pid}.cjs`);
  try {
    await require('esbuild').build({ entryPoints: [path.join(ROOT, SETTINGS)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
    const sections = [...require(out).SECTIONS];
    // The sections packs add when they are on: each pack's ui/settings.ts exports them.
    for (const file of sources().filter((f) => PACK_SCHEMA.test(path.relative(ROOT, f).replace(/\\/g, '/')))) {
      await require('esbuild').build({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
      delete require.cache[require.resolve(out)];
      for (const v of Object.values(require(out))) if (v && typeof v === 'object' && Array.isArray(v.fields) && typeof v.id === 'string') sections.push(v);
    }
    return sections;
  } finally {
    fs.rmSync(out, { force: true });
    if (had.window === undefined) delete g.window;
    if (had.document === undefined) delete g.document;
  }
}

/**
 * Settings read through a key built at run time. `code` is the text that builds it, found in whichever source files
 * contain it (no file paths here, so this test doesn't reach into packs). With `call`, those files have a helper that
 * adds the prefix, and each helper('name') call in them is a read of prefix + name.
 */
const DYNAMIC = [
  { prefix: 'files.format.', code: '`files.format.${' },
  { prefix: 'study.mix.', code: '`study.mix.${' },
  { prefix: 'study.listen.', code: '`study.listen.${' },
  { prefix: 'pipelines.ai.', code: '`pipelines.ai.${' },
  { prefix: 'sites.dark.', code: 'g(`dark.${' },
  { prefix: 'sites.', code: 'settings.get(`sites.${k}`', call: 'g' }
];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * { keys, dead, sections }: every key in the schema, and the ones no code reads (sorted).
 * `sections` maps a key to its section id.
 */
async function settingsUse() {
  const SECTIONS = await loadSections();
  const sections = {};
  for (const s of SECTIONS) for (const f of s.fields) sections[f.key] = s.id;
  const keys = Object.keys(sections);

  let text = '';
  const bodies = [];
  for (const file of sources()) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (NOT_A_READ.has(rel) || rel.startsWith(SCHEMA_DIR) || PACK_SCHEMA.test(rel)) continue;
    const body = fs.readFileSync(file, 'utf8');
    bodies.push(body);
    text += `\n${body}`;
  }

  // Keys built at run time. Each entry must still be found in the code, so the list can't outlive the code it describes.
  const prefixes = [];
  for (const d of DYNAMIC) {
    const hits = bodies.filter((b) => b.includes(d.code));
    if (!hits.length) throw new Error(`settingsUse.cjs DYNAMIC: no source builds ${d.code} any more; update or remove the entry for "${d.prefix}"`);
    if (d.call) {
      // A helper that adds the prefix: g('darkWarmth') reads sites.darkWarmth.
      for (const body of hits) for (const m of body.matchAll(new RegExp(`\\b${d.call}\\(['"]([\\w.]+)['"]`, 'g'))) text += `\n'${d.prefix}${m[1]}'`;
    } else prefixes.push(d.prefix);
  }

  const dead = [];
  for (const k of keys) {
    if (new RegExp(`['"\`]${esc(k)}['"\`]`).test(text)) continue;
    if (prefixes.some((p) => k.startsWith(p))) continue;
    dead.push(k);
  }
  return { keys, dead: dead.sort(), sections };
}

module.exports = { settingsUse };
