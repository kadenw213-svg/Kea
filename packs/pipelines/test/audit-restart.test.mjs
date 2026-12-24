// Pipelines audit 2026-12-09: Kea closing or restarting in the middle of pipeline work (electron/core/jobs/pipelineTriggers.cjs).
// Kea restarts by itself to install updates, so this happens. Each test reproduces one finding with the real trigger
// service and a stand-in Electron; "a restart" drops everything in memory and keeps the files, as a real one does.
//   node --test packs/pipelines/test/audit-restart.test.mjs
// - R1: a trigger event that fired but hadn't started its run when Kea closed was lost for good (its key was already
//   remembered, so it never fired again): a school announcement, a new email, a file dropped in a folder. Now it is
//   kept on disk until its run ends, and started after the restart.
// - R2: an event whose run was going when Kea closed isn't run again by itself (it may have sent something already);
//   the trigger says plainly what happened, and the log has it.
process.env.TZ = 'America/Denver';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

import { standInRunner, described } from './standInRunner.mjs';

const require = createRequire(import.meta.url);
let dir, svc, handlers, sent, load, store;
const APP = () => ({ senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]), on() {} } });
const fires = (f) => sent.filter(([ch, e]) => ch === 'pipelines:fire' && e.path.toLowerCase() === path.resolve(f).toLowerCase()).map(([, e]) => e);
const write = (file, flow) => fs.writeFileSync(file, described(flow));
const node = (id, type, config) => ({ id, type, title: id, x: 0, y: 0, config });

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-audit-restart-'));
  handlers = {};
  sent = [];
  store = { 'pipelines.maxPerHour': 1000 };
  const fakeSettings = { get: (k, d) => (k in store ? store[k] : d), set: (p) => Object.assign(store, p) };
  const fake = {
    app: { getPath: () => dir, isPackaged: false, getVersion: () => '0.145.0' },
    ipcMain: { handle: (n, f) => (handlers[n] = f) },
    BrowserWindow: { getAllWindows: () => [] },
    Notification: class {
      static isSupported() {
        return false;
      }
    },
    powerMonitor: { on() {} },
    net: {}
  };
  load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../settings.cjs' && /pipelineTriggers\.cjs$/.test(parent?.filename || '')) return fakeSettings;
    return load.call(this, req, parent, ...rest);
  };
  svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  svc._test.reset();
  svc.register({ getWindow: () => null, wakeWindow: () => {} });
  standInRunner(svc, handlers, sent);
});
after(() => {
  svc.shutdown();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Kea quits and starts again: memory gone, files kept, the page says hello again. */
async function restart() {
  svc.shutdown();
  svc._test.reset();
  svc.register({ getWindow: () => null, wakeWindow: () => {} });
  sent.length = 0;
  await handlers['pipelines:triggers:hello'](APP());
  await new Promise((r) => setTimeout(r, 120));
}

const announcement = (id) => ({ kind: 'announcement', course: 'BIO 101', title: `Lab moved ${id}`, id, from: 'Kristin Rowan', body: 'The lab is moved to Thursday.' });

test('R1: a trigger event that hadn’t started its run when Kea closed runs after the restart (it isn’t lost)', async () => {
  const f = path.join(dir, 'Announcements.keapipe');
  write(f, { name: 'Announcements', nodes: [node('t1', 'school', { event: 'announcement' }), node('n1', 'notify', { message: 'x' })], edges: [{ from: 't1', to: 'n1' }] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  // Kea's window isn't ready (it's starting, or closed in the notification area): the event waits.
  svc.schoolEvent(announcement('a-1'));
  assert.equal(svc._test.queue().length, 1, 'the event is waiting for the page');
  await new Promise((r) => setTimeout(r, 500)); // (the registry's delayed save)
  await restart();
  const got = fires(f);
  assert.equal(got.length, 1, `the event is handed to the page after the restart (got ${got.length})`);
  assert.equal(got[0].items[0].json.title, 'Lab moved a-1');
  assert.equal(got[0].items[0].text, 'The lab is moved to Thursday.', 'with all its values and text');
  // The page runs it and says it finished: it is gone for good, and a second restart doesn't run it again.
  await handlers['pipelines:triggers:took'](APP(), got[0].id);
  await handlers['pipelines:triggers:finished'](APP(), got[0].id, { status: 'done' });
  await restart();
  assert.equal(fires(f).length, 0, 'a finished event never runs again');
  // And the same announcement seen again later is still a duplicate.
  svc.schoolEvent(announcement('a-1'));
  assert.equal(svc._test.queue().filter((e) => e.path.toLowerCase() === f.toLowerCase()).length, 0);
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
});

test('R2: an event whose run was going when Kea closed isn’t run twice; the trigger says what happened', async () => {
  const f = path.join(dir, 'Mid.keapipe');
  write(f, { name: 'Mid', nodes: [node('t1', 'school', { event: 'announcement' }), node('n1', 'notify', { message: 'x' })], edges: [{ from: 't1', to: 'n1' }] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  await handlers['pipelines:triggers:hello'](APP());
  sent.length = 0;
  svc.schoolEvent(announcement('b-1'));
  await new Promise((r) => setTimeout(r, 120));
  const [ev] = fires(f);
  assert.ok(ev, 'handed to the page');
  await handlers['pipelines:triggers:took'](APP(), ev.id); // the run starts…
  await new Promise((r) => setTimeout(r, 500));
  await restart(); // …and Kea closes before it ends
  assert.equal(fires(f).length, 0, 'not run again by itself (it may have sent something already)');
  const st = handlers['pipelines:triggers:status'](APP(), f).triggers.t1;
  assert.match(st.lastError || '', /Kea closed while/, `the trigger says so (${st.lastError})`);
  assert.ok(svc._test.queue().length === 0 && svc._test.inflight().size === 0, 'nothing is left waiting');
  const log = handlers['pipelines:triggers:log'](APP(), 20).find((l) => l.path?.toLowerCase() === f.toLowerCase() && l.what === 'failed');
  assert.ok(log, 'and the trigger log has it');
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
});

test('R1: an event for a pipeline turned off meanwhile isn’t started after the restart', async () => {
  const f = path.join(dir, 'Off.keapipe');
  write(f, { name: 'Off', nodes: [node('t1', 'school', { event: 'announcement' })] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  svc.shutdown();
  svc._test.reset();
  svc.register({ getWindow: () => null, wakeWindow: () => {} }); // (no page yet)
  svc.schoolEvent(announcement('c-1'));
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
  await new Promise((r) => setTimeout(r, 500));
  await restart();
  assert.equal(fires(f).length, 0);
});
