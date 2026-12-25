// `npm test`: every test file under test/ and packs/<id>/test/ (passed one by one: a folder argument fails on Windows).
//
// What it sets up, so a clean worktree (for example under %LOCALAPPDATA%\KeaBuild) runs the same tests as the checkout:
//   - KEAS_DIR: the old KeaS 0.5 Hub that the Hub, sync and Kea cloud tests run against (%TEMP%\keac-keas-0.5-de75286,
//     Kea Suite/context/repos.md, "Setting up on a new PC", step 4);
//   - the Kea Suite folder, and from it the current KeaS and KeaC repos: KEA_SUITE_DIR if set, else the folder above
//     this repo (or above the main checkout, for a git worktree) that has repos/KeaS and repos/KeaC, else KeaS and
//     KeaC beside this repo. From those: KEAC_DIR, KEAS_NEW_DIR, KEAS_ORG_DIR, KEA_COMPAT_KEAS_DIR and
//     KEA_COMPAT_KEAC_DIR (each only when not set already);
//   - KEA_FIXTURES_DIR: the stored profiles from released Keas that the data moves are tested on
//     (%LOCALAPPDATA%\KeaBuild\fixtures; test/profileFixture.mjs; scripts/profile-fixtures.cjs builds them).
//
// At the end it prints how many tests were skipped, and why. KEA_TEST_STRICT=1 (the release uses it) fails the run when
// any test was skipped, apart from the optional ones in OPTIONAL (downloads a PC may not have).
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.test.mjs')) files.push(path.relative(root, p));
  }
}
walk(path.join(root, 'test'));
// (A pack's own tests: packs/<id>/test.)
for (const e of fs.existsSync(path.join(root, 'packs')) ? fs.readdirSync(path.join(root, 'packs'), { withFileTypes: true }) : []) {
  const dir = path.join(root, 'packs', e.name, 'test');
  if (e.isDirectory() && fs.existsSync(dir)) walk(dir);
}

const env = { ...process.env };

// ---------- The KeaS 0.5 Hub fixture ----------
const fixture = path.join(os.tmpdir(), 'keac-keas-0.5-de75286');
if (!env.KEAS_DIR && fs.existsSync(path.join(fixture, 'hub', 'index.mjs'))) env.KEAS_DIR = fixture;
if (!env.KEAS_DIR)
  console.warn(`KEAS_DIR isn't set and ${fixture} isn't there, so the Hub, sync and Kea cloud tests will fail. Make it as in Kea Suite/context/repos.md, step 4 of "Setting up on a new PC".`);

// ---------- The stored profiles (data moves) ----------
const fixtures = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'fixtures');
if (!env.KEA_FIXTURES_DIR && fs.existsSync(fixtures)) env.KEA_FIXTURES_DIR = fixtures;
if (!env.KEA_FIXTURES_DIR)
  console.warn(`KEA_FIXTURES_DIR isn't set and ${fixtures} isn't there, so the data moves won't be tested on the stored Kea 0.195 profiles (those tests are skipped, which stops a release). Build them with scripts/profile-fixtures.cjs (docs/DEVELOPING.md, "Boundaries and data moves").`);

// ---------- The Kea Suite folder: the current KeaS and KeaC ----------
const nameOf = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name;
  } catch {
    return null;
  }
};
/** The main checkout of this repo, when this is a git worktree (its .git is a file naming .../.git/worktrees/<name>). */
function mainCheckout() {
  try {
    const dotgit = path.join(root, '.git');
    if (!fs.statSync(dotgit).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotgit, 'utf8'));
    if (!m) return null;
    const common = path.dirname(path.dirname(path.resolve(root, m[1].trim()))); // .../.git
    return path.basename(common) === '.git' ? path.dirname(common) : null;
  } catch {
    return null;
  }
}
/** { keas, keac } in a Suite folder (repos/KeaS, repos/KeaC) or a folder holding KeaS and KeaC side by side. */
function reposIn(dir) {
  for (const d of [path.join(dir, 'repos'), dir]) {
    const keas = path.join(d, 'KeaS');
    const keac = path.join(d, 'KeaC');
    if (nameOf(keas) === 'keas' && nameOf(keac) === 'keac') return { keas, keac };
  }
  return null;
}
function findSuite() {
  if (env.KEA_SUITE_DIR) {
    const r = reposIn(env.KEA_SUITE_DIR);
    if (r) return { ...r, from: 'KEA_SUITE_DIR' };
    console.warn(`KEA_SUITE_DIR is ${env.KEA_SUITE_DIR}, but it has no repos/KeaS and repos/KeaC.`);
  }
  for (const start of [root, mainCheckout()].filter(Boolean)) {
    for (let d = path.dirname(start); ; d = path.dirname(d)) {
      const r = reposIn(d);
      if (r) return { ...r, from: start === root ? 'beside this repo' : 'beside the main checkout' };
      if (path.dirname(d) === d) break;
    }
  }
  return null;
}
const suite = findSuite();
if (suite) {
  const set = (k, v) => {
    if (!env[k]) env[k] = v;
  };
  set('KEAC_DIR', suite.keac);
  set('KEAS_NEW_DIR', suite.keas);
  set('KEAS_ORG_DIR', suite.keas);
  set('KEA_COMPAT_KEAS_DIR', suite.keas);
  set('KEA_COMPAT_KEAC_DIR', suite.keac);
  console.log(`Testing against KeaS ${suite.keas} and KeaC ${suite.keac} (${suite.from}).`);
} else {
  console.warn('No Kea Suite folder found (no repos/KeaS and repos/KeaC above this repo or its main checkout), so the KeaS and KeaC tests will be skipped. Set KEA_SUITE_DIR.');
}

// ---------- Run, then count the skips ----------
// The spec reporter for the screen, and TAP into a temp file to count and list the skips.
const tap = path.join(os.tmpdir(), `kea-test-tap-${process.pid}-${Date.now()}.txt`);
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${tap}`, ...files], { cwd: root, env, stdio: 'inherit' });
let status = r.status ?? 1;

// Skips that are fine: a download a PC may not have, and the engines' real programs (test/engines: Codex, Gemini CLI
// and Antigravity CLI against stand-in model servers, run with KEA_ENGINES_REAL=1; the stand-in programs always run).
const OPTIONAL = [/KEA_MISAKI_DIR/, /KEA_ENGINES_REAL/, /KEA_ENGINE_UV/];
let text = '';
try {
  text = fs.readFileSync(tap, 'utf8');
} catch {}
fs.rmSync(tap, { force: true });
const skipped = [];
for (const line of text.split(/\r?\n/)) {
  const m = /^\s*ok \d+ - (.*?)\s+# SKIP\s*(.*)$/.exec(line);
  if (m) skipped.push({ name: m[1], why: m[2] || '(no reason given)', optional: OPTIONAL.some((re) => re.test(m[2] || '')) });
}
const required = skipped.filter((s) => !s.optional);
console.log(`\nskipped ${skipped.length}${skipped.length > required.length ? ` (${skipped.length - required.length} optional)` : ''}`);
for (const s of skipped) console.log(`  - ${s.name}: ${s.why}${s.optional ? ' (optional)' : ''}`);
if (process.env.KEA_TEST_STRICT === '1' && required.length) {
  console.error(`\nKEA_TEST_STRICT=1: ${required.length} test(s) skipped. Every test must run for a release (the reasons are above).`);
  if (status === 0) status = 1;
}
process.exit(status);
