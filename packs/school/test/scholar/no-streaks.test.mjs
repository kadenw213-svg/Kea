// No streaks anywhere in Kea (owner, 2026-12-08: "i dont like streaks actually remove all of it from the app all
// together"). The Kea account server still sends `progress.streak`; Kea ignores it and never shows or styles one.
// Run: node --test packs/school/test/scholar/no-streaks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const CODE = /\.(tsx?|cjs|mjs|js|css|html)$/;
function* walk(dir) {
  let list = [];
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of list) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (CODE.test(e.name)) yield p;
  }
}

test('no streak in the app’s code, text or styles (desktop, phone, main process, skills)', () => {
  const hits = [];
  for (const top of ['src', 'electron', 'mobile/src', 'scholar', 'index.html'])
    for (const f of fs.existsSync(path.join(root, top)) && fs.statSync(path.join(root, top)).isFile() ? [path.join(root, top)] : walk(path.join(root, top))) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((l, i) => /streak|days? in a row/i.test(l) && hits.push(`${path.relative(root, f)}:${i + 1}: ${l.trim().slice(0, 120)}`));
    }
  assert.deepEqual(hits, []);
});
