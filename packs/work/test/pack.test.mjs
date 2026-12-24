// The Work pack as a pack: its manifest is whole, and its main entry takes back everything it added when the pack is
// turned off (the organizations on this PC, the page's calls, its tool and its dated items).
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

test('turned on, Work opens its organizations, adds its calls, its one tool and dated items; turned off, all of it is taken back', async () => {
  const entry = require('../main/index.cjs');
  const handlers = {};
  const providers = [];
  const unload = [];
  const tools = [];
  const offers = {};
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-work-pack-'));
  after(() => fs.rmSync(data, { recursive: true, force: true }));
  const started = await entry.activate({
    id: 'work', ipc: { handle: (n, f) => (handlers[n] = f) }, log() {}, dates: { provide: (fn) => providers.push(fn) }, onUnload: (fn) => unload.push(fn),
    dataDir: (...parts) => path.join(data, ...parts), tools: { add: (owner, records) => tools.push([owner, records.map((r) => [r.id, r.effect])]) }, provide: (name, fn) => (offers[name] = fn)
  });
  assert.ok(started, 'the org host started');
  for (const name of ['hubOrg:call', 'hubOrg:events', 'work:host', 'work:payroll:open', 'work:org:export', 'work:org:import']) assert.equal(typeof handlers[name], 'function', name);
  assert.ok(!Object.keys(handlers).some((n) => n.startsWith('orgPipelines:')), 'organizations have no pipelines');
  assert.deepEqual(tools, [['work', [['work_payroll', 'read']]]]);
  assert.ok(fs.existsSync(path.join(data, 'orgs')), 'organizations are kept in Work’s own data folder');
  assert.equal(providers.length, 1);
  assert.deepEqual(await providers[0](), [], 'no organization yet: no dated items');
  // With no organization on this PC, Work doesn't ask Kea to stay in the notification area.
  assert.equal(offers['background.wanted'](), '');
  // Payroll for an organization that isn't here is refused before anything opens.
  const APP = { senderFrame: { url: 'app://kea/index.html', parent: null } };
  assert.deepEqual([(await handlers['work:payroll:open'](APP, { orgId: 'nope' })).ok, (await handlers['work:host'](APP, {})).value.here], [false, []]);
  for (const fn of unload) fn();
  assert.equal((await handlers['hubOrg:call'](APP, { method: 'GET', path: '/v1/orgs' })).ok, false, 'off: nothing answers');
});
