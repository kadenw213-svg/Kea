// The hand-run harnesses (scripts/ai-eval/**, and the non-test scripts in packs/pipelines/test/**) write only outside this
// repo: the temp folder or %LOCALAPPDATA%\KeaBuild (scripts/harnessOut.cjs). A harness that wrote into the repo would
// overwrite tracked files or leave results to be committed by mistake (teach.mjs once wrote into the Kea Suite's
// research folder by default). Checked two ways: outPath() itself, and every harness's source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const { outPath, isInside, keaBuild, REPO } = require('../../scripts/harnessOut.cjs');

/** Every harness file: scripts/ai-eval/** and packs/pipelines/test/** (.mjs, .cjs), apart from the tests themselves. */
function harnesses() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(mjs|cjs)$/.test(e.name) && !e.name.endsWith('.test.mjs')) out.push(p);
    }
  };
  walk(path.join(ROOT, 'scripts', 'ai-eval'));
  walk(path.join(ROOT, 'packs', 'pipelines', 'test'));
  return out;
}
const code = (src) => src.split(/\r?\n/).map((l, i) => ({ n: i + 1, l })).filter(({ l }) => !/^\s*(\/\/|\*|\/\*)/.test(l));
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/');

test('outPath refuses anything inside the repo, and takes the temp folder and KeaBuild', () => {
  assert.equal(path.resolve(REPO), ROOT);
  for (const p of [ROOT, path.join(ROOT, 'research'), path.join(ROOT, 'packs', 'pipelines', 'test', 'out.json'), path.join(ROOT, 'scripts', 'ai-eval', 'x', '..', 'y')]) {
    assert.equal(isInside(p), true, p);
    assert.throws(() => outPath(p, '--out'), /inside the Kea repo/, p);
  }
  if (process.platform === 'win32') assert.throws(() => outPath(ROOT.toUpperCase()), /inside the Kea repo/, 'case doesn’t matter on Windows');
  // (Relative paths resolve against the working folder: a harness run from the repo with --out results is refused.)
  const cwd = process.cwd();
  try {
    process.chdir(ROOT);
    assert.throws(() => outPath('results'), /inside the Kea repo/);
  } finally {
    process.chdir(cwd);
  }
  assert.equal(isInside(`${ROOT}-sibling`), false, 'a folder whose name only starts the same is outside');
  assert.equal(outPath(path.join(os.tmpdir(), 'kea-ai-eval', 'x')), path.join(os.tmpdir(), 'kea-ai-eval', 'x'));
  assert.ok(!isInside(keaBuild('some-eval')));
  assert.throws(() => outPath(''), /no path given/);
});

test('every harness sends its output paths through outPath', () => {
  const files = harnesses();
  assert.ok(files.length > 20, `found the harnesses (${files.length})`);
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const { n, l } of code(src)) {
      // Output given on the command line or in the environment, and each harness's OUT.
      if (/\barg\(\s*'(out|work)'|process\.env\.(OUT|MATRIX_OUT|KEA_AUDIT_DIR)\b|\bconst OUT\s*=/.test(l) && !/\boutPath\(/.test(l)) bad.push(`${rel(f)}:${n} output path not checked by outPath: ${l.trim()}`);
      // A relative fallback lands in whatever folder the harness was started from (often the repo).
      if (/\|\|\s*'\.'/.test(l)) bad.push(`${rel(f)}:${n} falls back to the working folder: ${l.trim()}`);
      // A write straight into a folder named after the repo or the harness's own folder.
      if (/\b(writeFileSync|appendFileSync|mkdirSync|mkdtempSync|createWriteStream|cpSync|copyFileSync)\(\s*(path\.(join|resolve)\(\s*)?(here|__dirname|import\.meta\.dirname|root|ROOT|repo|REPO)\b/.test(l)) bad.push(`${rel(f)}:${n} writes into the repo: ${l.trim()}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('no harness builds a path from its own folder that leads out of the repo (into the Kea Suite folder or beyond)', () => {
  const bad = [];
  const ownDir = String.raw`(here|__dirname|import\.meta\.dirname|path\.dirname\(fileURLToPath\(import\.meta\.url\)\))`;
  const re = new RegExp(String.raw`path\.(join|resolve)\(\s*${ownDir}((?:\s*,\s*'[^']*')+)\s*\)`, 'g');
  let seen = 0;
  for (const f of harnesses()) {
    const src = fs.readFileSync(f, 'utf8');
    for (const { n, l } of code(src)) {
      for (const m of l.matchAll(re)) {
        seen++;
        const parts = [...m[3].matchAll(/'([^']*)'/g)].map((x) => x[1]);
        const to = path.resolve(path.dirname(f), ...parts);
        if (!isInside(to)) bad.push(`${rel(f)}:${n} reaches ${to}`);
      }
    }
  }
  assert.ok(seen > 0, 'the paths were found');
  assert.deepEqual(bad, []);
});
