// The Pipelines pack as a pack: its manifest is whole, and turning it off pauses the trigger service and the runs
// sent from the person's other PCs (nothing starts by itself), keeping every pipeline's triggers for when it is back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { described } from './standInRunner.mjs';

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

test('turned off, no trigger counts as on, nothing runs and the AI has no pipeline tools; turned on again, they are as they were', async () => {
  const svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  const flow = path.join(dir, 'Daily', 'pipeline.keapipe');
  fs.mkdirSync(path.dirname(flow));
  fs.writeFileSync(flow, described({ name: 'Daily', nodes: [{ id: 't1', type: 'schedule', title: 'Every day', config: { every: 'day', at: '09:00' } }] }));
  await svc.setActive(flow, true);
  assert.equal(svc.anyActive(), true);
  const entry = require('../main/index.cjs');
  /** What the pack loader hands a pack (electron/core/packs/loader.cjs), as far as Pipelines uses it. */
  const made = () => {
    const c = { unload: [], handlers: {}, offers: {}, tools: [] };
    c.ctx = {
      id: 'pipelines',
      log() {},
      dataDir: (...parts) => (fs.mkdirSync(path.join(dir, 'packs', 'pipelines'), { recursive: true }), path.join(dir, 'packs', 'pipelines', ...parts)),
      onUnload: (fn) => c.unload.push(fn),
      jobs: { start: () => ({ id: 'j1' }), get: () => null, on: () => () => {}, stop: () => '', send: () => '' },
      provide: (name, fn) => (c.offers[name] = fn),
      tools: { add: (owner, records) => c.tools.push([owner, records.map((r) => r.id)]) },
      ipc: { handle: (name, fn) => (c.handlers[name] = fn) },
      timers: { setTimeout: () => null },
      send() {},
      getWindow: () => null
    };
    return c;
  };
  const on = made();
  entry.activate(on.ctx);
  assert.deepEqual([svc.anyActive(), svc.activeCount()], [true, 1]);
  assert.deepEqual(on.tools, [['pipelines', ['pipeline_save', 'pipeline_list', 'pipeline_read', 'pipeline_run', 'pipeline_stop', 'pipeline_switch']]], 'one family of tools, on every engine');
  assert.deepEqual(Object.keys(on.offers).sort(), ['pipelines.list', 'pipelines.payload', 'pipelines.take', 'pipelines.takeOld'], 'what the core asks it for by name (Run on another PC)');
  assert.deepEqual(Object.keys(on.handlers), ['pipelines:op']);
  const page = { senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { send() {}, isDestroyed: () => false } };
  assert.deepEqual(await on.handlers['pipelines:op'](page, 'nope', {}), { ok: false, error: 'Pipelines has no “nope”.' });
  for (const fn of on.unload) fn();
  assert.deepEqual([svc.anyActive(), svc.activeCount()], [false, 0], 'Kea is not kept running for pipelines while the pack is off');
  assert.equal(svc.status(flow).active, true, 'the pipeline keeps its switch');
  assert.throws(() => entry._test.list(), /Pipelines is switched off/);
  entry.activate(made().ctx);
  assert.deepEqual([svc.anyActive(), svc.activeCount()], [true, 1]);
});

test('a project’s Claude Code session: the pipeline tools reach only the pipelines in that project’s folder, and save there', () => {
  const T = require('../main/tools.cjs');
  const F = require('../main/folder.cjs');
  const project = path.join(dir, 'Cooking');
  const inside = path.join(project, 'Pipelines', 'Weekly menu');
  const outside = path.join(dir, 'Elsewhere', 'Daily');
  const saved = [];
  const row = (d) => ({ dir: d, name: path.basename(d), about: 'x', starts: 'when asked', approved: true, everApproved: true, on: false, runs: 0, cost: { all: 0, month: 0, last: null }, last: null, triggers: [], steps: [], tools: [], project: '' });
  const records = T.records({
    F,
    list: () => [row(inside), row(outside)],
    get: (d) => ({ ...row(d), guide: 'g', steps: [], stepText: {}, triggers: [], files: [], runList: [] }),
    resolve: (name) => (name === 'Daily' ? outside : inside),
    save: (input) => (saved.push(input), { pipeline: { dir: inside, name: 'Weekly menu', steps: [], triggers: [] }, created: true }),
    setOn: (d) => ({ ...row(d), on: true }),
    runner: () => ({ start: (d) => ({ id: 'r1', name: path.basename(d), steps: [] }), get: () => ({ dir: outside }), stop: () => true }),
    engines: () => ['codex'],
    chosen: () => ({ engine: 'codex', model: '' }),
    builder: () => ({ engine: 'codex', model: '' })
  });
  const by = Object.fromEntries(records.map((r) => [r.id, r]));
  const session = { scope: { project } };
  // Offered there, in an ordinary chat and in a job; never to a pipeline's own step or a file's tools.
  assert.deepEqual([{ project }, { tab: 'tab-1' }, { tab: 'job:1' }, { tab: 'pipeline:r:s' }, { tab: 'tab-1', file: 'x' }, {}].map((s) => T.when(s)), [true, true, true, false, false, false]);
  assert.match(by.pipeline_list.run({}, session), /^1 pipeline\.\n- “Weekly menu”/);
  assert.match(by.pipeline_list.run({}, { scope: { tab: 'tab-1' } }), /^2 pipelines\./);
  for (const call of [() => by.pipeline_read.run({ pipeline: 'Daily' }, session), () => by.pipeline_run.run({ pipeline: 'Daily' }, session), () => by.pipeline_switch.run({ pipeline: 'Daily', on: true }, session), () => by.pipeline_save.run({ pipeline: 'Daily', about: 'changed' }, session)])
    assert.throws(call, /isn’t in this project’s folder/);
  assert.throws(() => by.pipeline_stop.run({ run: 'r1' }, session), /isn’t of a pipeline in this project’s folder/);
  assert.match(by.pipeline_run.run({ pipeline: 'Weekly menu' }, session), /^Started “Weekly menu”/);
  // Whatever project it names, a new pipeline is kept in the session's own folder.
  by.pipeline_save.run({ name: 'Weekly menu', project: 'Somewhere else' }, session);
  assert.equal(saved.at(-1).project, project);
  assert.equal(saved.length, 1);
});
