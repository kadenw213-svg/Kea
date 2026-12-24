// A Kea installed for one pack ("Kea for School", electron/core/app/firstRun.cjs): on the first start that pack is
// on and its workspace is the first thing shown; never again after that, and never for a pack this Kea doesn't have.
//   node --test test/core/firstRun.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = require('../../electron/core/app/firstRun.cjs');
const none = path.join(os.tmpdir(), 'kea-no-build-config.json');
const store = (v = {}) => ({ v, get: (k, d) => (k in v ? v[k] : d), set: (patch) => Object.assign(v, patch) });

test('which pack: --for on the command line, then KEA_FOR, then the build’s own file; anything that isn’t an id is nothing', () => {
  assert.equal(F.wanted({ argv: ['kea.exe', '--for=notes'], env: {}, buildFile: none }), 'notes');
  assert.equal(F.wanted({ argv: ['kea.exe'], env: { KEA_FOR: 'Notes' }, buildFile: none }), 'notes');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kea-first-')), 'buildConfig.json');
  fs.writeFileSync(file, JSON.stringify({ for: 'notes' }));
  assert.equal(F.wanted({ argv: ['kea.exe'], env: {}, buildFile: file }), 'notes');
  assert.equal(F.wanted({ argv: ['kea.exe', '--for=other'], env: { KEA_FOR: 'x' }, buildFile: file }), 'other');
  assert.equal(F.wanted({ argv: ['kea.exe'], env: {}, buildFile: none }), '');
  assert.equal(F.wanted({ argv: ['kea.exe', '--for=../etc'], env: {}, buildFile: none }), '');
});

test('the first start turns the pack on and asks the window to open it, once; a start after that changes nothing', () => {
  const s = store({ 'packs.notes.on': false });
  const o = { settings: s, has: (id) => id === 'notes', argv: ['kea.exe', '--for=notes'], env: {}, buildFile: none };
  assert.equal(F.apply(o), 'notes');
  assert.deepEqual(s.v, { 'packs.notes.on': true, 'firstRun.open': 'notes', 'firstRun.done': true });
  // (The window opened it and cleared the request; the person then turned the pack off.)
  Object.assign(s.v, { 'firstRun.open': '', 'packs.notes.on': false });
  assert.equal(F.apply(o), '');
  assert.deepEqual(s.v, { 'packs.notes.on': false, 'firstRun.open': '', 'firstRun.done': true });
});

test('a plain Kea, and a pack this Kea doesn’t have, set nothing', () => {
  const s = store();
  assert.equal(F.apply({ settings: s, has: () => true, argv: ['kea.exe'], env: {}, buildFile: none }), '');
  assert.equal(F.apply({ settings: s, has: () => false, argv: ['kea.exe', '--for=gone'], env: {}, buildFile: none }), '');
  assert.deepEqual(s.v, {});
});

test('the window opens that workspace after the start, once (App.tsx), and main asks before the packs start', () => {
  const app = fs.readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const first = String\(setting\('firstRun\.open'\) \|\| ''\);[\s\S]{0,200}set\(\{ 'firstRun\.open': '' \}\);[\s\S]{0,80}goWorkspace\('', first\)/);
  const main = fs.readFileSync(new URL('../../electron/main.cjs', import.meta.url), 'utf8');
  assert.ok(main.indexOf("firstRun.cjs').apply(") > 0 && main.indexOf("firstRun.cjs').apply(") < main.indexOf('packs.start('));
});
