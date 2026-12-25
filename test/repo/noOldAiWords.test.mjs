// Words from before the 2026-12-25 decision never come back into the app (owner: Kea's included AI only sets things
// up; the chat and every feature run on the person's own AI; no Kea Plus, no free AI mode, no "shared Claude").
// What this reads: every source file the app ships (src, packs, electron, scripts, docs, site), tests aside.
//   - "shared Claude", spaced or hyphenated: the jobs the Kea owner's Kea runs for marked accounts are "through your
//     Kea account" to the person and "account jobs" in the code. (Lower-case "shared-claude" stays where it is a
//     name other things point to: the compat test files, and the terms page's section id.)
//   - "Kea Plus", "Use my own Claude", "Included with your Kea account", "come(s) with a free Kea account": gone.
//   - the setting claude.ownOnly: only the data move that read it and the note that it is ignored name it.
//   - "Kea's AI" as a choice: no AI picker lists it (test/ownai/brains.test.mjs checks the picker itself; here, the
//     pipeline engines and the names a choice is shown under).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEXT = /\.(cjs|mjs|js|ts|tsx|css|json|md|html)$/;
const SKIP = new Set(['node_modules', 'test', 'dist', 'build', 'android', '.git', 'fixtures']);
const files = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (TEXT.test(e.name)) files.push(p);
  }
}
for (const d of ['src', 'packs', 'electron', 'scripts', 'docs', 'site', 'mobile/src']) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');
const read = (p) => fs.readFileSync(p, 'utf8');
/** Every line of the shipped source that matches, as "file:line: text", leaving out the files named. */
function hits(re, except = []) {
  const out = [];
  for (const f of files) {
    if (except.includes(rel(f))) continue;
    read(f)
      .split('\n')
      .forEach((line, i) => re.test(line) && out.push(`${rel(f)}:${i + 1}: ${line.trim().slice(0, 160)}`));
  }
  return out;
}

test('the source has files to read', () => {
  assert.ok(files.length > 500, `${files.length} files`);
});

test('nothing says "shared Claude"', () => {
  assert.deepEqual(hits(/[Ss]hared[ -]Claude|SHARED CLAUDE/), []);
});

test('nothing names Kea Plus, the "Use my own Claude" switch or an AI that comes free with the account', () => {
  // (The walk checks that two screens no longer name Kea Plus: scripts/walk/eval.js.)
  assert.deepEqual(hits(/Kea Plus/, ['scripts/walk/eval.js']), []);
  assert.deepEqual(hits(/Use my own Claude(?! plan)|Never fall back to|Included with your Kea account|comes? with a (free )?Kea account|Ask for 25 more questions/, ['electron/core/engine/claudeRoute.cjs', 'electron/core/dataMoves/0003-one-engine.cjs']), []);
  assert.deepEqual(hits(/claude\.ownOnly|claude\.sharedFallback|OwnClaude|own-claude/, ['electron/core/engine/claudeRoute.cjs', 'electron/core/dataMoves/0003-one-engine.cjs']), []);
});

test('Kea’s included AI is never a choice: not a pipeline engine, and no choice is called "Kea’s AI" or "Kea account"', () => {
  // (The pipeline pack's own test checks its list of engines: packs/pipelines/test/folder.test.mjs.)
  // engineChoice.cjs keeps 'kea-account' as the name of "no AI of their own chosen yet": the state, not a choice.
  assert.deepEqual(hits(/const ENGINES = \[[^\]]*kea-account/, ['electron/core/engine/engineChoice.cjs']), []);
  assert.deepEqual(hits(/(label|name|button): ['"`]Kea[’']s AI['"`]|['"]kea-account['"]: ['"]Kea account['"]|value: ['"]kea-account['"]/), []);
});
