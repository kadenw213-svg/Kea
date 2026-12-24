// The notebook beside the questions opens the class's own notebook, never another class's (ux review 2026-12-13:
// CHE1011's study opened BIO1112's notebook). packs/school/ui/notebookPick.ts.
//   node --test packs/school/test/study/notebookPick.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let N;
before(async () => {
  const entry = path.join(os.tmpdir(), `kea-nbpick-${process.pid}.ts`);
  fs.writeFileSync(entry, `export * from ${JSON.stringify(path.join(root, 'packs/school/ui/notebookPick.ts'))};\n`);
  const out = entry.replace(/\.ts$/, '.cjs');
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  N = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

const list = (...names) => names.map((name) => ({ name }));

test('a class opens its own notebook, or none (to start one), never the newest of another class', () => {
  assert.equal(N.pickNotebook(list('BIO1112'), 'che', 'CHE1011', ''), '', 'the tester’s case: no CHE1011 notebook, so none');
  assert.equal(N.pickNotebook(list('BIO1112', 'CHE1011'), 'che', 'CHE1011', ''), 'CHE1011', 'the one named after the class');
  assert.equal(N.pickNotebook(list('BIO1112', 'che1011'), 'che', 'CHE1011', ''), 'che1011', 'whatever its case');
  assert.equal(N.pickNotebook(list('BIO1112', 'Lab notes'), 'che', 'CHE1011', 'Lab notes'), 'Lab notes', 'the one picked for this class last');
  assert.equal(N.pickNotebook(list('BIO1112'), 'che', 'CHE1011', 'BIO1112'), '', 'an old wrong memory (another class’s code) is passed over');
  assert.equal(N.pickNotebook(list('Mine', 'Old'), '', '', ''), 'Mine', 'no class: the newest, as before');
  assert.equal(N.notebookNameFor('BIO 111'), 'BIO 111');
  assert.equal(N.notebookNameFor('CHE/1011:A'), 'CHE 1011 A');
});
