// Which settings in the schema (src/lib/settings.ts, SECTIONS) does any code read? Used by deadSettings.test.mjs.
//
// A setting counts as read when its key appears as a string in code outside the schema itself:
//   - anywhere in src/, electron/, mobile/src/ or scholar/ (the scan engine), except the files in NOT_A_READ;
//   - in settings.ts only below the schema (applyAppearance and friends), so a `when:` that hides another setting
//     doesn't count;
//   - or through a key built at run time, listed in DYNAMIC below.
// Finding a setting by search, listing it on the first Settings page or drawing its row is not a read.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SCHEMA = 'src/lib/settings.ts';
/** Code that names settings without acting on them. */
const NOT_A_READ = new Set(['src/lib/settingsSearch.ts']);
const DIRS = ['src', 'electron', 'mobile/src', 'scholar'];
const EXTS = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js', '.py']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'vendor', '.venv', '__pycache__', 'android', 'tests']);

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

/** The schema's sections, by bundling settings.ts for Node the way the app bundles it (as test/settings/search.test.mjs does). */
async function loadSections() {
  const g = globalThis;
  const had = { window: g.window, document: g.document };
  g.window = g.window || { api: { settings: { set() {}, get: async () => ({}), onChange() {} } } };
  g.document = g.document || { documentElement: { style: { setProperty() {} }, dataset: {}, classList: { toggle() {} } } };
  const out = path.join(os.tmpdir(), `kea-settings-use-${process.pid}.cjs`);
  try {
    await require('esbuild').build({ entryPoints: [path.join(ROOT, SCHEMA)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
    return require(out).SECTIONS;
  } finally {
    fs.rmSync(out, { force: true });
    if (had.window === undefined) delete g.window;
    if (had.document === undefined) delete g.document;
  }
}

/**
 * Settings read through a key built at run time. `code` is the text in `file` that builds it. With `call`, the file
 * has a helper that adds the prefix, and each helper('name') call in it is a read of prefix + name.
 */
const DYNAMIC = [
  { prefix: 'files.format.', file: 'src/lib/save.ts', code: '`files.format.${' },
  { prefix: 'study.mix.', file: 'src/lib/studyMix.ts', code: '`study.mix.${' },
  { prefix: 'study.listen.', file: 'src/components/scholar/Listen.tsx', code: '`study.listen.${' },
  { prefix: 'pipelines.ai.', file: 'src/lib/brains.ts', code: '`pipelines.ai.${' },
  { prefix: 'sites.dark.', file: 'electron/scholar/browser.cjs', code: 'g(`dark.${' },
  { prefix: 'sites.', file: 'electron/scholar/browser.cjs', code: 'settings.get(`sites.${k}`', call: 'g' }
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
  for (const file of sources()) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (NOT_A_READ.has(rel)) continue;
    let body = fs.readFileSync(file, 'utf8');
    if (rel === SCHEMA) {
      const at = body.indexOf('export const DEFAULTS');
      if (at < 0) throw new Error(`${SCHEMA}: "export const DEFAULTS" (the end of the schema) wasn't found`);
      body = body.slice(at);
    }
    text += `\n${body}`;
  }

  // Keys built at run time. Each entry is checked against its file, so the list can't outlive the code it describes.
  const prefixes = [];
  for (const d of DYNAMIC) {
    const body = fs.readFileSync(path.join(ROOT, d.file), 'utf8');
    if (!body.includes(d.code)) throw new Error(`settingsUse.cjs DYNAMIC: ${d.file} no longer contains ${d.code}; update or remove the entry for "${d.prefix}"`);
    if (d.call) {
      // A helper that adds the prefix: g('darkWarmth') reads sites.darkWarmth.
      for (const m of body.matchAll(new RegExp(`\\b${d.call}\\(['"]([\\w.]+)['"]`, 'g'))) text += `\n'${d.prefix}${m[1]}'`;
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
