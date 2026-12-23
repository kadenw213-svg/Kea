// The Work pack as a pack: its manifest is whole, and its main entry takes back everything it added when the pack is
// turned off (the page's calls, its dated items, organization links and Work event triggers).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-workpack-'));
const fakeElectron = { app: { getPath: () => dir, getVersion: () => '0.200.0', isPackaged: false }, ipcMain: { handle() {}, on() {} }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] }, shell: {}, powerMonitor: { on() {} }, net: {}, safeStorage: { isEncryptionAvailable: () => false } };
const load = Module._load;
Module._load = function (req, parent, ...rest) {
  if (req === 'electron') return fakeElectron;
  return load.call(this, req, parent, ...rest);
};
after(() => {
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pack.json is whole: Work’s own workspace, its place in it, and dated items', () => {
  const m = require('../../../electron/core/packs/manifest.cjs').read(path.join(here, '..'));
  assert.deepEqual([m.id, m.name, m.defaultOn, m.main, m.ui, m.dates], ['work', 'Work', false, 'main/index.cjs', 'ui/index.tsx', true]);
  assert.deepEqual(m.workspace, { name: 'Work', icon: 'Briefcase', title: 'Work: your schedule, availability and work files', tabs: ['home', 'work', 'files'], plain: true });
  assert.deepEqual(m.places.map((p) => [p.id, p.label, p.in, p.key]), [['work', 'Schedule', 'workspace', '4']]);
  assert.deepEqual(m.screens, [{ id: 'work' }]);
});

test('turned on, Work adds its calls, dated items and hooks; turned off, all of it is taken back', async () => {
  const entry = require('../main/index.cjs');
  const remote = require('../../../electron/core/account/pipelineRemote.cjs');
  const handlers = {};
  const providers = [];
  const unload = [];
  const ORG_HOOK = `o${'abcdefghijklmnopqrstuvwxyz'}`;
  const off = { available: false, state: 'off', text: 'This belongs to an organization. Turn on Work (Settings → Packs) to use it.' };
  assert.deepEqual(await remote._test.info(ORG_HOOK), off, 'before Work is on, an organization’s link says Work is off');
  entry.activate({ id: 'work', ipc: { handle: (n, f) => (handlers[n] = f) }, log() {}, dates: { provide: (fn) => providers.push(fn) }, onUnload: (fn) => unload.push(fn) });
  for (const name of ['hubOrg:call', 'hubOrg:events']) assert.equal(typeof handlers[name], 'function', name);
  assert.ok(Object.keys(handlers).some((n) => n.startsWith('orgPipelines:')), 'an organization’s pipelines');
  assert.equal(providers.length, 1);
  assert.deepEqual(await providers[0](), [], 'signed out: no dated items');
  assert.notDeepEqual(await remote._test.info(ORG_HOOK).catch(() => null), off);
  for (const fn of unload) fn();
  assert.deepEqual(await remote._test.info(ORG_HOOK), off);
});
