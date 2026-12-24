// Payroll's own pages (packs/work/main/engine/web: the KeaS web app, which the payroll vault serves to its window on
// 127.0.0.1). They are built ahead and kept in the repo (web/dist), like electron/preload.cjs, so Kea's build and its
// tests need no second build step. After changing anything under packs/work/main/engine/web:
//
//   node scripts/work-payroll-web.cjs          build web/dist and stamp it with its source's hash
//   node scripts/work-payroll-web.cjs --check   exit 1 when web/dist isn't what the source makes
//
// packs/work/test/payrollWeb.test.mjs runs the check.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'packs', 'work', 'main', 'engine', 'web');
const STAMP = path.join(WEB, 'dist', 'source.sha256');
const TEXT = /\.(tsx?|jsx?|css|html|json|svg|webmanifest|md)$/i;

/** Every source file of the pages (not dist), sorted. */
function sources(dir = WEB, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (!(dir === WEB && e.name === 'dist') && e.name !== 'node_modules') sources(f, out); } else out.push(f);
  }
  return out;
}
/** One hash over the source files (text with its line ends as LF, so a Windows checkout hashes the same). */
function sourceHash() {
  const h = crypto.createHash('sha256');
  for (const f of sources()) {
    let buf = fs.readFileSync(f);
    if (TEXT.test(f)) buf = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'));
    h.update(path.relative(WEB, f).replace(/\\/g, '/')).update('\0').update(buf).update('\0');
  }
  return h.digest('hex');
}
const stamped = () => { try { return fs.readFileSync(STAMP, 'utf8').trim(); } catch { return null; } };
/** null when web/dist is what the source makes; else what is wrong. */
function problem() {
  if (!fs.existsSync(path.join(WEB, 'dist', 'index.html'))) return 'packs/work/main/engine/web/dist is missing.';
  return stamped() === sourceHash() ? null : 'packs/work/main/engine/web changed since web/dist was built.';
}

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const p = problem();
    if (p) { console.error(`${p} Run: node scripts/work-payroll-web.cjs`); process.exit(1); }
    console.log('Payroll’s pages are built from the current source.');
  } else {
    const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    const r = spawnSync(process.execPath, [vite, 'build', WEB, '--config', path.join(WEB, 'vite.config.ts')], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status || 1);
    fs.writeFileSync(STAMP, `${sourceHash()}\n`);
    console.log('Built packs/work/main/engine/web/dist.');
  }
}

module.exports = { problem, sourceHash, sources };
