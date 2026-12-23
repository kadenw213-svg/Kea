// The Pipelines pack as a pack: its manifest is whole, and turning it off pauses the trigger service and the runs
// sent from the person's other PCs (nothing starts by itself), keeping every pipeline's triggers for when it is back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipespack-'));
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

test('pack.json is whole: the Pipelines screen and the pipeline editor, on by default, no workspace of its own', () => {
  const m = require('../../../electron/core/packs/manifest.cjs').read(path.join(here, '..'));
  assert.deepEqual([m.id, m.name, m.defaultOn, m.main, m.ui], ['pipelines', 'Pipelines', true, 'main/index.cjs', 'ui/index.tsx']);
  assert.deepEqual([m.screens, m.editors], [[{ id: 'studio' }], [{ id: 'flow' }]]);
  // (The Pipelines tab on a workspace's bar is the core's; it shows while this pack's `studio` screen is here.)
  assert.deepEqual(m.places, []);
  assert.equal(m.workspace, null);
});

test('turned off, no trigger counts as on and nothing is checked; turned on again, they are as they were', async () => {
  const svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  const flow = path.join(dir, 'daily.keaflow');
  fs.writeFileSync(flow, JSON.stringify({ v: 1, name: 'Daily', nodes: [{ id: 't1', type: 'schedule', title: 'Every day', x: 0, y: 0, config: { every: 'day', at: '09:00' } }], edges: [] }));
  await svc.setActive(flow, true);
  assert.equal(svc.anyActive(), true);
  const unload = [];
  const entry = require('../main/index.cjs');
  entry.activate({ id: 'pipelines', onUnload: (fn) => unload.push(fn) });
  assert.deepEqual([svc.anyActive(), svc.activeCount()], [true, 1]);
  for (const fn of unload) fn();
  assert.deepEqual([svc.anyActive(), svc.activeCount()], [false, 0], 'Kea is not kept running for pipelines while the pack is off');
  assert.equal(svc.status(flow).active, true, 'the pipeline keeps its switch');
  entry.activate({ id: 'pipelines', onUnload() {} });
  assert.deepEqual([svc.anyActive(), svc.activeCount()], [true, 1]);
});
