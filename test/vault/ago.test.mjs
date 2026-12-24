// When a note was last changed, in words (src/core/vault/ago.ts). The vault keeps a note's day, not its minute: a day
// is said as a day, never as hours (a note written a minute ago read "7 hr ago" west of Greenwich).
//   node --test test/vault/ago.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let ago;
before(async () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ago-')), 'ago.mjs');
  await build({ entryPoints: [path.join(ROOT, 'src', 'core', 'vault', 'ago.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  ({ ago } = await import(pathToFileURL(out).href));
});

const day = (add) => {
  const d = new Date(Date.now() + add * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('a day is said as a day, in this PC’s own time', () => {
  assert.equal(ago(day(0)), 'today');
  assert.equal(ago(day(-1)), 'yesterday');
  assert.equal(ago(day(-3)), '3 days ago');
  assert.doesNotMatch(ago(day(-30)), /ago|hr|min/);
  assert.equal(ago(''), '');
});

test('a full time is still said by how long ago', () => {
  assert.equal(ago(new Date(Date.now() - 5 * 60_000).toISOString()), '5 min ago');
});
