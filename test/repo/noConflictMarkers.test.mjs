// No leftover merge-conflict markers in the app's code or styles. (Kea 0.135.0 shipped flow.css with a stray "=======" and
// a cut comment from a merge: the build only warned.)
//   node --test test/repo/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXT = /\.(ts|tsx|js|cjs|mjs|css|html|json)$/;
const SKIP = new Set(['node_modules', 'dist', 'release', 'vendor', '.git']);

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (EXT.test(e.name)) yield p;
  }
}

test('no merge-conflict markers in src, electron, mobile/src or scripts', () => {
  const bad = [];
  for (const d of ['src', 'electron', 'mobile/src', 'scripts']) {
    const dir = path.join(root, d);
    if (!fs.existsSync(dir)) continue;
    for (const f of files(dir)) {
      const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
      lines.forEach((l, i) => {
        if (/^(<{7}|>{7})( |$)/.test(l) || l === '=======') bad.push(`${path.relative(root, f)}:${i + 1}`);
      });
    }
  }
  assert.deepEqual(bad, []);
});
