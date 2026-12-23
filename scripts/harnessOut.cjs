// Where the hand-run harnesses (scripts/ai-eval/*, packs/pipelines/test/audit-run-*, appHarness) may write: only outside
// this repo, in the temp folder or %LOCALAPPDATA%\KeaBuild. Every output folder or file a harness takes from --out, an
// environment variable or its own default goes through outPath(), which refuses a path inside the repo, so a run can
// never overwrite tracked files or leave results to be committed by mistake. test/harness/harnessPaths.test.mjs checks
// that every harness does.
'use strict';
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

/** True when `p` is `dir` itself or anywhere under it. */
function isInside(p, dir = REPO) {
  const rel = path.relative(norm(dir), norm(p));
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The absolute path, or an error when it's inside this repo. `what` names it in the message. */
function outPath(p, what = 'The output') {
  if (!p) throw new Error(`${what}: no path given`);
  const abs = path.resolve(String(p));
  if (isInside(abs)) throw new Error(`${what} ${abs} is inside the Kea repo (${REPO}). Harnesses write only outside it: the temp folder or %LOCALAPPDATA%\\KeaBuild.`);
  return abs;
}

/** %LOCALAPPDATA%\KeaBuild\<name> (the temp folder when LOCALAPPDATA isn't set), checked by outPath. */
const keaBuild = (...parts) => outPath(path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', ...parts));

module.exports = { REPO, isInside, outPath, keaBuild };
