// The rebuild's boundaries (Kea Suite/plans/kea/rethink/build-plan.md, section 1.3), checked from the source alone.
//
// Kea is being rebuilt as a core plus packs (School, Work, Pipelines, Personal). Until the code has moved into
// electron/core, src/core and packs/<id>, OWNERS below says which of today's files belongs to which side, from the
// plan's keep/move/delete map (section 2). A file already in its new place is owned by where it is.
//
// The four rules, each a list of what breaks it today:
//   1. core:      code of the core or the editors imports a pack's file.
//   2. packs:     a pack's file imports another pack's file, or a core file that isn't the pack API.
//   3. noPacks:   the core names a pack's file some other way (a glob, a path it builds, the installer's file lists),
//                 so a build with no packs would miss it.
//   4. tests:     a core test reads a pack's file, or a pack's test reads another pack's.
//
// test/boundary/allow.json holds today's violations. It may only shrink: test/boundary/boundaries.test.mjs fails on a
// violation that isn't listed, and on a listed one that is gone (run `node scripts/boundaries.cjs --prune` to take
// those out). Nothing here adds to the list.
//
//   node scripts/boundaries.cjs            how many violations each rule has, by owner
//   node scripts/boundaries.cjs --list 1   every violation of rule 1
//   node scripts/boundaries.cjs --prune    remove listed violations that are gone
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ALLOW = path.join(ROOT, 'test', 'boundary', 'allow.json');
const PACKS = ['school', 'work', 'pipelines', 'personal'];
/** The only core files a pack may import, once they exist (the pack API). */
const PACK_API = [/^electron\/core\/packs\/api(\.cjs|\/)/, /^src\/core\/packs\/api(\.tsx?|\/)/];

// ---------- Who owns a file ----------
// First match wins. A string is a folder (with its trailing slash) or one file; a RegExp is tested on the path.
const lib = (names) => new RegExp(`^src/lib/(${names})[^/]*\\.tsx?$`);
const OWNERS = [
  // Where things are going (owned by where they are, once they are there).
  ...PACKS.map((id) => [`packs/${id}/`, id]),
  ['electron/core/', 'core'],
  ['src/core/', 'core'],
  ['electron/editors/', 'editors'],

  // ----- The main process today -----
  // (Since Stage 1 the general plumbing is in electron/core and the editors' main side in electron/editors. What is left
  // in electron/scholar is School's; a pack's half of window.api, <name>.preload.cjs, sits beside the pack's file.)
  ['electron/scholar/', 'school'],
  ['electron/hubClasses.cjs', 'school'],
  ['electron/hubClasses.preload.cjs', 'school'],
  ['electron/hubNotes.cjs', 'school'],
  ['electron/calendarShare.cjs', 'school'],
  ['electron/calendarShare.preload.cjs', 'school'],
  ['scholar/', 'school'],
  ['electron/hubOrg.cjs', 'work'],
  ['electron/hubOrg.preload.cjs', 'work'],
  ['electron/orgPipelines.cjs', 'work'],
  ['electron/orgPipelines.preload.cjs', 'work'],
  ['electron/pipelineKeas.cjs', 'work'],
  ['electron/personalEvents.cjs', 'personal'],
  ['electron/personalEvents.preload.cjs', 'personal'],
  // (electron/pipelines/** is connections, tools and triggers: all core. The Pipelines pack's main side comes in Stage 12.)
  ['electron/', 'core'],

  // ----- The window today -----
  ['src/editors/flow/', 'pipelines'],
  ['src/editors/', 'editors'],
  ['src/components/scholar/HubAccount.tsx', 'core'],
  ['src/components/scholar/', 'school'],
  ['src/components/work/', 'work'],
  // The pipelines place and its library; the two lists kept for the outbox are the core's.
  ['src/components/studio/SocialQueue.tsx', 'core'],
  ['src/components/studio/WaitingList.tsx', 'core'],
  ['src/components/studio/social.css', 'core'],
  ['src/components/studio/', 'pipelines'],
  ['src/styles/studio.css', 'pipelines'],
  ['src/components/settings/PipelinesPanel.tsx', 'pipelines'],
  ['src/components/settings/LocalModels.tsx', 'pipelines'],
  ['src/components/settings/OrgRunnerPcs.tsx', 'work'],
  ['src/components/home/ContinueStudy.tsx', 'school'],
  ['src/components/home/studyNext.ts', 'school'],
  // Core stores that sit in lib/pipelines.
  [/^src\/lib\/pipelines\/(mcpServers|savedApis|connCatalog|connPlan|mcpSafety|apiImport|genServices|genPrices|usageLedger|sandbox)\.ts$/, 'core'],
  ['src/lib/pipelines/', 'pipelines'],
  // School's files in lib/ (the plan: study*, mastery*, lesson*, teach*, assignment*, gradeEstimate, dueDate, hubClasses…).
  // (studyNotes.ts is rewritten into the vault with the other notes files: core.)
  ['src/lib/studyNotes.ts', 'core'],
  [lib('study|mastery|lesson|teach|assignment|gradeEstimate|gradeRun|dueDate|hubClasses|conceptBar|typedAnswer|blank'), 'school'],
  ['src/lib/guidelines/academic.md', 'school'],
  ['src/lib/guidelines/classes.md', 'school'],
  ['src/styles/study.css', 'school'],
  ['src/styles/studyStream.css', 'school'],
  ['src/styles/teach.css', 'school'],
  ['src/', 'core'],

  // ----- Tests -----
  [/^test\/(scholar|study|canvas|guides|hubclasses|addressmap|worker|sharedclaude|calendar|dates)\//, 'school'],
  ['test/work/', 'work'],
  ['test/pipelines/', 'pipelines'],
  ['test/', 'core']
];

/** 'core' | 'editors' | a pack's id | null (not part of the app: scripts, the phone app, docs, build files). */
function ownerOf(rel) {
  for (const [rule, owner] of OWNERS) {
    if (typeof rule === 'string' ? (rule.endsWith('/') ? rel.startsWith(rule) : rel === rule) : rule.test(rel)) return owner;
  }
  return null;
}
const isPack = (o) => PACKS.includes(o);
const isCore = (o) => o === 'core' || o === 'editors';
const isPackApi = (rel) => PACK_API.some((re) => re.test(rel));
/** A test file: under test/, or in a pack's own test folder. */
const isTest = (rel) => rel.startsWith('test/') || /^packs\/[^/]+\/test\//.test(rel);

// ---------- The files ----------
const CODE = /\.(cjs|mjs|js|ts|tsx)$/;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'release', '.venv', '__pycache__', '.pytest_cache', '.ruff_cache']);
const TOP = ['electron', 'src', 'packs', 'test', 'scholar'];

function allFiles(root = ROOT) {
  const out = [];
  const walk = (dir) => {
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name));
      } else out.push(path.relative(root, path.join(dir, e.name)).replace(/\\/g, '/'));
    }
  };
  for (const t of TOP) walk(path.join(root, t));
  return out;
}

/** Comments out, strings kept: enough for finding imports and paths (a "//" inside a string is rare in these lines). */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

const IMPORTS = [
  /\bimport\s+(?:type\s+)?(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"\n]+)['"]/g,
  /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s+)?from\s+['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g
];
const EXTS = ['', '.ts', '.tsx', '.cjs', '.mjs', '.js', '.json', '/index.ts', '/index.tsx', '/index.cjs', '/index.js'];

/** A relative import as a repo path, or null (a package, or a file that isn't there). `has`: Set of repo paths. */
function resolve(from, spec, has) {
  if (!spec.startsWith('.')) return null;
  const clean = spec.replace(/[?#].*$/, '');
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), clean));
  for (const e of EXTS) if (has.has(base + e)) return base + e;
  return null;
}

/** Every import of every code file: [{ from, to }] (repo paths; only files in this repo). */
function importsOf(files, read, has) {
  const out = [];
  for (const f of files) {
    if (!CODE.test(f)) continue;
    const src = stripComments(read(f));
    const seen = new Set();
    for (const re of IMPORTS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        const to = resolve(f, m[1], has);
        if (to && !seen.has(to)) (seen.add(to), out.push({ from: f, to }));
      }
    }
  }
  return out;
}

// ---------- Rule 3: other ways the core names a pack's file ----------
const STRING = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
/** Pack paths a core file names without importing them: globs, path.join(__dirname, …), plain repo paths. */
function namedPaths(f, src, has, dirs) {
  const out = new Set();
  const dir = path.posix.dirname(f);
  const hit = (p) => {
    const rel = path.posix.normalize(p).replace(/\/$/, '');
    if (rel.startsWith('..')) return;
    if (has.has(rel)) return out.add(rel);
    if (dirs.has(rel)) return out.add(`${rel}/`);
  };
  const code = stripComments(src);
  // import.meta.glob('../components/work/WorkScreen.tsx') and friends: the folder the pattern starts in.
  for (const m of code.matchAll(/import\.meta\.glob\s*\(\s*['"]([^'"\n]+)['"]/g)) {
    const fixed = m[1].split('*')[0];
    hit(path.posix.join(dir, fixed.endsWith('/') ? fixed : fixed.includes('.') ? fixed : path.posix.dirname(fixed)));
  }
  // path.join(__dirname, 'scholar', 'x.cjs'): the string arguments, joined.
  for (const m of code.matchAll(/path\.(?:join|resolve)\s*\(\s*__dirname\s*((?:,\s*['"][^'"\n]*['"]\s*)+)/g)) {
    const parts = [...m[1].matchAll(/['"]([^'"\n]*)['"]/g)].map((x) => x[1]);
    for (let n = parts.length; n > 0; n--) {
      const before = out.size;
      hit(path.posix.join(dir, ...parts.slice(0, n)));
      if (out.size > before) break;
    }
  }
  // A string that is a path from this file or from the repo's top ('./scholar/site-theme.js', 'electron/scholar/x').
  const imported = new Set();
  for (const re of IMPORTS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(code))) imported.add(m[1]);
  }
  for (const m of code.matchAll(STRING)) {
    const s = m[2];
    if (imported.has(s) || s.length > 200 || !/^(\.{1,2}\/|electron\/|src\/|packs\/|scholar\/)[\w./-]+$/.test(s)) continue;
    hit(s.startsWith('.') ? path.posix.join(dir, s) : s);
  }
  return [...out];
}

// ---------- Rule 4: what a test reads ----------
/** Repo files a test names in a string ('src/lib/x.ts', '../../electron/x.cjs', or join(root, 'electron', 'x.cjs')). */
function testReads(f, src, has, dirs) {
  const out = new Set();
  const dir = path.posix.dirname(f);
  const code = stripComments(src);
  const hit = (p) => {
    const rel = path.posix.normalize(p).replace(/\/$/, '');
    if (rel.startsWith('..') || rel === f) return;
    if (has.has(rel)) out.add(rel);
    else if (dirs.has(rel) && rel.split('/').length > 1) out.add(`${rel}/`);
  };
  for (const m of code.matchAll(STRING)) {
    const s = m[2];
    if (s.length > 200 || /[\s*{}$]/.test(s)) continue;
    if (/^\.{1,2}\//.test(s)) hit(path.posix.join(dir, s));
    else if (/^(electron|src|packs|scholar)\/[\w./-]+$/.test(s)) hit(s);
  }
  // join(repo, 'electron', 'scholar', 'x.cjs'): string arguments that start at a top folder.
  for (const m of code.matchAll(/\(\s*[\w.]+\s*((?:,\s*['"][\w.-]+['"]\s*){2,})\)/g)) {
    const parts = [...m[1].matchAll(/['"]([\w.-]+)['"]/g)].map((x) => x[1]);
    if (['electron', 'src', 'packs', 'scholar'].includes(parts[0])) hit(parts.join('/'));
  }
  return [...out];
}

// ---------- The four lists ----------
/**
 * Today's violations: { core: [...], packs: [...], noPacks: [...], tests: [...] }, each "from -> to" (sorted).
 * `o.files` + `o.read` let a test hand in a made-up tree.
 */
function violations(o = {}) {
  const files = o.files || allFiles();
  const read = o.read || ((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const has = new Set(files);
  const dirs = new Set();
  for (const f of files) for (let d = path.posix.dirname(f); d && d !== '.'; d = path.posix.dirname(d)) dirs.add(d);
  const ownerOfPath = (p) => (p.endsWith('/') ? ownerOf(`${p}x`) : ownerOf(p));

  const app = files.filter((f) => !isTest(f));
  const tests = files.filter(isTest);
  const core = [];
  const packs = [];
  for (const { from, to } of importsOf(app, read, has)) {
    const a = ownerOf(from);
    const b = ownerOf(to);
    if (!a || !b) continue;
    if (isCore(a) && isPack(b)) core.push(`${from} -> ${to}`);
    else if (isPack(a) && isPack(b) && a !== b) packs.push(`${from} -> ${to}`);
    else if (isPack(a) && isCore(b) && !isPackApi(to)) packs.push(`${from} -> ${to}`);
  }

  const noPacks = [];
  for (const f of app) {
    if (!CODE.test(f) || !isCore(ownerOf(f))) continue;
    for (const p of namedPaths(f, read(f), has, dirs)) if (isPack(ownerOfPath(p))) noPacks.push(`${f} -> ${p}`);
  }
  // The installer's file lists (package.json "build"): a pack's folder named there ships whether the pack is on or not.
  if (o.packageJson !== null) {
    let build = null;
    try {
      build = (o.packageJson || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))).build;
    } catch {}
    const named = [];
    for (const r of build?.extraResources || []) named.push(typeof r === 'string' ? r : r.from);
    for (const p of [...(build?.asarUnpack || []), ...(build?.files || [])]) named.push(String(p).replace(/^!/, '').split('*')[0]);
    for (const p of named) {
      const rel = String(p || '').replace(/\\/g, '/').replace(/\/$/, '');
      if (!rel || rel.startsWith('node_modules') || rel.startsWith('dist')) continue;
      const owner = has.has(rel) ? ownerOf(rel) : dirs.has(rel) ? ownerOf(`${rel}/x`) : null;
      if (isPack(owner)) noPacks.push(`package.json -> ${dirs.has(rel) && !has.has(rel) ? `${rel}/` : rel}`);
    }
  }

  const testList = [];
  const testImports = importsOf(tests, read, has);
  const reads = new Map();
  const note = (from, to) => {
    if (!reads.has(from)) reads.set(from, new Set());
    reads.get(from).add(to);
  };
  for (const { from, to } of testImports) note(from, to);
  // (The boundary tests name files of every owner to check this map; they read none of them.)
  for (const f of tests) if (CODE.test(f) && !f.startsWith('test/boundary/')) for (const p of testReads(f, read(f), has, dirs)) note(f, p);
  for (const [from, set] of reads) {
    const a = ownerOf(from);
    for (const to of set) {
      if (isTest(to)) continue;
      const b = ownerOfPath(to);
      if (!isPack(b)) continue;
      if (isCore(a) || (isPack(a) && a !== b)) testList.push(`${from} -> ${to}`);
    }
  }
  const tidy = (l) => [...new Set(l)].sort();
  return { core: tidy(core), packs: tidy(packs), noPacks: tidy(noPacks), tests: tidy(testList) };
}

const RULES = ['core', 'packs', 'noPacks', 'tests'];
const readAllow = (file = ALLOW) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** For one rule: what is new (not listed) and what is stale (listed, gone). */
function compare(found, allowed) {
  const a = new Set(allowed);
  const f = new Set(found);
  return { added: found.filter((v) => !a.has(v)), gone: allowed.filter((v) => !f.has(v)) };
}

/** The list file's text: one violation per line, so a merge of two shrinking branches is a plain line merge. */
function allowText(lists) {
  const body = RULES.map((r) => `  ${JSON.stringify(r)}: [${lists[r].length ? `\n${lists[r].map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ` : ''}]`).join(',\n');
  return `{\n${body}\n}\n`;
}

module.exports = { ROOT, ALLOW, PACKS, RULES, OWNERS, ownerOf, isPackApi, allFiles, importsOf, resolve, violations, compare, readAllow, allowText };

if (require.main === module) {
  const arg = process.argv[2];
  const found = violations();
  if (arg === '--prune') {
    const allow = readAllow();
    const next = {};
    let removed = 0;
    for (const r of RULES) {
      const f = new Set(found[r]);
      next[r] = (allow[r] || []).filter((v) => f.has(v));
      removed += (allow[r] || []).length - next[r].length;
    }
    fs.writeFileSync(ALLOW, allowText(next));
    console.log(`Removed ${removed} violation(s) that are gone. Now: ${RULES.map((r) => `${r} ${next[r].length}`).join(', ')}.`);
  } else if (arg === '--list') {
    const which = RULES[Number(process.argv[3]) - 1] || process.argv[3];
    for (const v of found[which] || []) console.log(v);
  } else {
    for (const r of RULES) {
      const by = {};
      for (const v of found[r]) {
        const [from, to] = v.split(' -> ');
        const k = `${from === 'package.json' ? 'build' : ownerOf(from)} -> ${ownerOf(to.endsWith('/') ? `${to}x` : to)}`;
        by[k] = (by[k] || 0) + 1;
      }
      console.log(`${r}: ${found[r].length}  ${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    }
  }
}
