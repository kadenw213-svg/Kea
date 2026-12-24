// Pipelines code audit 2026-12-05, triggers on this PC and from the Kea account server (electron/core/jobs/pipelineTriggers.cjs,
// pipelineTriggerCore.cjs, pipelineRemote.cjs). Each test reproduces one finding with the real services and a stand-in
// Electron and server.
//   node --test packs/pipelines/test/audit-triggers.test.mjs
// - M3: a watched file that changes fires again; files a run writes don't restart it, even before the run ends;
//   pipeline files are never trigger files.
// - M5: a webhook event delivered again after a restart runs once (acknowledged as a duplicate), and an
//   acknowledgement that couldn't be sent survives a restart.
// - M7: catching up an every-minute schedule after a day off fires one "once" run, not one per tick.
// - L5: a form answer to a field named like an object's own parts becomes an ordinary value.
process.env.TZ = 'America/Denver';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

import { standInRunner, described } from './standInRunner.mjs';

const require = createRequire(import.meta.url);
const C = require('../../../electron/core/jobs/pipelineTriggerCore.cjs');

const HOOK = 'abcdefghijklmnopqrstuvwxyz';
let dir, svc, R, handlers, sent, calls, store, load, failAck;
const APP = (extra = {}) => ({ senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]), ...extra } });
const until = async (f, ms = 5000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 50))) if (f()) return true;
  return false;
};
// (Events still waiting from earlier tests are sent again on each hello: each test looks at its own pipeline only.)
const fires = (f) => sent.filter(([ch, e]) => ch === 'pipelines:fire' && (!f || e.path === path.resolve(f))).map(([, e]) => e);

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-audit-trig-'));
  handlers = {};
  sent = [];
  calls = [];
  failAck = false;
  store = { 'pipelines.runnerId': 'pc-test-1234', 'pipelines.maxPerHour': 1000 };
  const fakeSettings = { get: (k, d) => (k in store ? store[k] : d), set: (p) => Object.assign(store, p) };
  const fake = {
    app: { getPath: () => dir, isPackaged: false, getVersion: () => '0.136.0' },
    ipcMain: { handle: (n, f) => (handlers[n] = f) },
    BrowserWindow: { getAllWindows: () => [] },
    Notification: class {
      static isSupported() {
        return false;
      }
    },
    powerMonitor: { on() {} },
    net: {},
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => String(b) }
  };
  load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../settings.cjs' && /pipeline(Triggers|Remote)\.cjs$/.test(parent?.filename || '')) return fakeSettings;
    return load.call(this, req, parent, ...rest);
  };
  svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  R = require('../../../electron/core/account/pipelineRemote.cjs');
  R._test.setServer({
    signedIn: () => true,
    features: async () => ['pipelineQueue'],
    url: () => 'https://kea.example',
    req: async (method, p, body) => {
      calls.push([method, p, body]);
      if (failAck && /\/(ack|fail)$/.test(p)) throw Object.assign(new Error('offline'), { status: 0 });
      if (p.startsWith('/v1/pipelines/runners')) return { runner: {}, runners: [] };
      // (The runner's long-poll: nothing waiting, after a moment, as the real server does.)
      if (p.startsWith('/v1/pipelines/next')) return new Promise((r) => setTimeout(() => r({ events: [] }), 1000).unref());
      return { ok: true };
    }
  });
  svc._test.reset();
  svc.register({ getWindow: () => null, wakeWindow: () => {} });
  standInRunner(svc, handlers, sent);
  R.register({});
});
after(() => {
  R.stop();
  svc.shutdown();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});
const write = (file, flow) => fs.writeFileSync(file, described(flow));
const node = (id, type, config) => ({ id, type, title: id, x: 0, y: 0, config });

// ---------- M7 ----------
test('M7: the slots of a long catch-up are the newest ones, so the last one is now', () => {
  const now = new Date(2026, 11, 4, 12, 0, 30);
  const from = new Date(now.getTime() - 24 * 3600_000 - 60_000);
  const slots = C.slotsBetween({ every: 'minutes', n: 1 }, from, now);
  assert.ok(slots.length <= 500);
  assert.equal(slots[slots.length - 1].getTime(), new Date(2026, 11, 4, 12, 0, 0).getTime(), `the newest slot is due now, not ${slots[slots.length - 1]}`);
});

test('M7: an every-minute “once” schedule after a day off fires one run, not one per tick', async () => {
  const f = path.join(dir, 'Minute.keapipe');
  write(f, { name: 'Minute', nodes: [node('s1', 'schedule', { every: 'minutes', n: 1, missed: 'once' })] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  await handlers['pipelines:triggers:hello'](APP());
  const pk = svc.keyOf(f);
  svc._test.state(pk, 's1').lastSlot = new Date(Date.now() - 24 * 3600_000).toISOString();
  sent.length = 0;
  for (let i = 0; i < 4; i++) await svc.tick();
  await new Promise((r) => setTimeout(r, 200));
  const mine = fires().filter((e) => e.path.toLowerCase() === f.toLowerCase());
  assert.equal(mine.length, 1, `one catch-up run (got ${mine.length})`);
  assert.ok(Date.now() - Date.parse(mine[0].items[0].json.scheduledFor) < 2 * 60_000, 'for the newest slot');
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
});

// ---------- M3 ----------
test('M3: a watched file that changes fires every time it changes (the run’s own input isn’t ignored)', async () => {
  const watched = fs.mkdtempSync(path.join(dir, 'chg-'));
  const sheet = path.join(watched, 'hours.csv');
  fs.writeFileSync(sheet, 'a,b\n');
  const f = path.join(dir, 'Changed.keapipe');
  write(f, { name: 'Changed', nodes: [node('f1', 'folder', { folder: watched, change: 'changed', settle: 0 })] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  await handlers['pipelines:triggers:hello'](APP());
  await new Promise((r) => setTimeout(r, 900)); // the first look: a baseline
  sent.length = 0;
  fs.writeFileSync(sheet, 'a,b\n1,2\n');
  assert.ok(await until(() => fires().some((e) => e.path === path.resolve(f))), 'the change fired');
  const ev = fires().find((e) => e.path === path.resolve(f));
  await handlers['pipelines:triggers:took'](APP(), ev.id);
  // (What the page reports: every file of every step, here the input file passed through.)
  await handlers['pipelines:triggers:finished'](APP(), ev.id, { status: 'done', files: [sheet] });
  sent.length = 0;
  fs.writeFileSync(sheet, 'a,b\n1,2\n3,4\n');
  assert.ok(await until(() => fires().some((e) => e.path === path.resolve(f))), 'the next change fires too');
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
});

test('M3: a file a run writes into its watched folder doesn’t start it again, even before the run ends', async () => {
  const watched = fs.mkdtempSync(path.join(dir, 'out-'));
  const f = path.join(dir, 'Writer.keapipe');
  write(f, { name: 'Writer', nodes: [node('f1', 'folder', { folder: watched, change: 'added', settle: 0 })] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  await handlers['pipelines:triggers:hello'](APP());
  await new Promise((r) => setTimeout(r, 900));
  sent.length = 0;
  fs.writeFileSync(path.join(watched, 'in.txt'), 'x');
  assert.ok(await until(() => fires().some((e) => e.path === path.resolve(f))));
  const ev = fires().find((e) => e.path === path.resolve(f));
  await handlers['pipelines:triggers:took'](APP(), ev.id);
  sent.length = 0;
  // The run writes out.txt, then spends a while in a slow step.
  const out = path.join(watched, 'out.txt');
  fs.writeFileSync(out, 'made by the run');
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(fires().filter((e) => e.path === path.resolve(f)).length, 0, 'out.txt didn’t start a new run while the run was going');
  await handlers['pipelines:triggers:finished'](APP(), ev.id, { status: 'done', files: [path.join(watched, 'in.txt'), out] });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(fires().filter((e) => e.path === path.resolve(f)).length, 0, 'nor after it');
  // Someone drops a new file: that fires.
  fs.writeFileSync(path.join(watched, 'next.txt'), 'y');
  assert.ok(await until(() => fires().some((e) => e.path === path.resolve(f) && e.items[0].json.name === 'next.txt')));
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
});

test('M3: pipeline files and their sidecars are never trigger files', () => {
  for (const n of ['Ads.keapipe', 'Ads.keaversions', 'Ads.kearuns']) assert.equal(C.isTempName(n), true, n);
  assert.equal(C.isTempName('Ads.pdf'), false);
});

// ---------- M5 ----------
test('M5: the same webhook event delivered again after a restart runs once and is acknowledged as a duplicate', async () => {
  const f = path.join(dir, 'Dup.keapipe');
  write(f, { name: 'Dup', nodes: [node('w1', 'webhook', { hookId: HOOK })] });
  assert.equal((await handlers['pipelines:triggers:setActive'](APP(), f, true)).ok, true);
  await handlers['pipelines:triggers:hello'](APP());
  sent.length = 0;
  calls.length = 0;
  const ev = { id: 'dup-1', trigger: HOOK, kind: 'webhook', receivedAt: Date.now(), attempts: 0, payload: { body: { order: 1 } } };
  await R._test.handle([ev]);
  assert.ok(await until(() => fires(f).length === 1));
  // Kea restarts before it could acknowledge (what it held in memory is gone); the lease runs out and the server sends
  // the same event again.
  R._test.held.clear();
  await R._test.handle([{ ...ev, attempts: 1 }]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fires(f).length, 1, 'it ran once');
  const ack = calls.find(([, p]) => p === '/v1/pipelines/events/dup-1/ack');
  assert.ok(ack, 'the repeat is acknowledged');
  assert.equal(ack[2].status, 'duplicate');
  await handlers['pipelines:triggers:setActive'](APP(), f, false);
});

test('M5: an acknowledgement that couldn’t be sent survives a restart and is sent later', async () => {
  calls.length = 0;
  failAck = true;
  R._test.onRunFinished({ remote: ['offline-1'], status: 'done' });
  await new Promise((r) => setTimeout(r, 100));
  failAck = false;
  R._test.reset(); // Kea restarts: memory is gone, files stay
  calls.length = 0;
  await R._test.heartbeat();
  assert.ok(calls.some(([, p]) => p === '/v1/pipelines/events/offline-1/ack'), 'sent after the restart');
});

// ---------- L5 (Kea's side) ----------
test('L5: a form answer to a field called “constructor” or “__proto__” becomes an ordinary value', () => {
  const answers = JSON.parse('{"constructor":"Builder","__proto__":"p","Name":"Grace"}');
  const it = R._test.itemOf({ id: 'f1', kind: 'kea_form', payload: { answers } });
  assert.equal(it.json.constructor, 'Builder');
  assert.equal(it.json.Name, 'Grace');
  assert.equal(Object.getPrototypeOf(it.json), Object.prototype, 'the item’s prototype is untouched');
  const w = R._test.itemOf({ id: 'w1', kind: 'webhook', payload: { body: JSON.parse('{"constructor":"x","toString":"y"}') } });
  assert.equal(w.json.toString, 'y');
});
