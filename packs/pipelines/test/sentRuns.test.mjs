// Runs sent between the person's PCs (Kea 0.189, electron/core/account/pipelineRemote.cjs + pipelineTriggers.cjs; KeaC 0.39 has its
// own test, test/pipeline-jobs.test.mjs there). The laptop sends only the pipeline's steps; the desktop finds the same
// place in its own Kea cloud (another user name or drive), writes the pipeline there only if it's missing, runs it
// hidden whether or not it's on, and tells the server how it ended with the names of the files it made. A stop from the
// laptop stops it; a desktop that doesn't take runs refuses; an older server is never asked (it would hand out every
// webhook event). The server is a stand-in here.
//   node --test packs/pipelines/test/sentRuns.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let dir, svc, R, handlers, sent, calls, features, store, load, cancel;
const APP = () => ({ senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]) } });
const LAPTOP_ROOT = 'C:\\Users\\lap\\Kea cloud';
const cloud = () => path.join(dir, 'Kea cloud');

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sent-'));
  handlers = {};
  sent = [];
  calls = [];
  cancel = false;
  features = ['pipelineQueue', 'pipelineJobs'];
  store = { 'pipelines.runnerId': 'desk-test-1234', 'pipelines.runnerName': 'Desktop', 'pipelines.takeRuns': true };
  const fakeSettings = { get: (k, d) => (k in store ? store[k] : d), set: (p) => Object.assign(store, p) };
  const fake = {
    app: { getPath: () => dir, isPackaged: false, getVersion: () => '0.189.0' },
    ipcMain: { handle: (n, f) => (handlers[n] = f) },
    BrowserWindow: { getAllWindows: () => [] },
    Notification: class {
      static isSupported() {
        return false;
      }
    },
    powerMonitor: { on() {} },
    net: {},
    safeStorage: { isEncryptionAvailable: () => false }
  };
  load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../settings.cjs' && /pipeline(Triggers|Remote)\.cjs$/.test(parent?.filename || '')) return fakeSettings;
    if (req === './keaCloud.cjs' && /pipelineRemote\.cjs$/.test(parent?.filename || '')) return { enabled: () => true, root: () => cloud() };
    return load.call(this, req, parent, ...rest);
  };
  svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  R = require('../../../electron/core/account/pipelineRemote.cjs');
  R._test.setServer({
    signedIn: () => true,
    features: async () => features,
    url: () => 'https://kea.example',
    req: async (method, p, body) => {
      calls.push([method, p, body]);
      if (/\/progress$/.test(p)) return { cancel };
      if (p === '/v1/pipelines/jobs' && method === 'POST') return { job: { id: 'sent-1', status: 'queued' }, online: true };
      if (p.startsWith('/v1/pipelines/runners')) return { runner: {}, runners: [] };
      return { ok: true };
    }
  });
  svc._test.reset();
  svc.register({ getWindow: () => null, wakeWindow: () => {} });
  R.register({});
});
after(() => {
  R.stop();
  svc.shutdown();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the laptop’s Kea cloud folder in the steps becomes this PC’s; the place is found in Kea cloud, never outside it', () => {
  const text = JSON.stringify({ nodes: [{ config: { folder: 'C:\\Users\\lap\\Kea cloud\\Spaces\\Media\\Footage', other: 'C:\\Users\\lap\\Kea cloudy\\x', fwd: 'c:/users/lap/Kea cloud/a.mp4' } }] });
  const out = JSON.parse(R._test.rewriteRoots(text, LAPTOP_ROOT, 'D:\\Kea cloud'));
  assert.equal(out.nodes[0].config.folder, 'D:\\Kea cloud\\Spaces\\Media\\Footage');
  assert.equal(out.nodes[0].config.other, 'C:\\Users\\lap\\Kea cloudy\\x', 'a folder that only starts the same stays');
  assert.equal(out.nodes[0].config.fwd, 'D:/Kea cloud/a.mp4');
  assert.equal(R._test.rewriteRoots('x$1', 'a', '$&'), 'x$1');
  const here = { cloudRoot: 'D:\\Kea cloud', fallbackDir: 'C:\\Docs\\Sent' };
  assert.equal(R._test.placeForJob({ rel: 'Spaces/Media/Pipelines/Clips.keaflow', name: 'Clips' }, here), path.join('D:\\Kea cloud', 'Spaces', 'Media', 'Pipelines', 'Clips.keaflow'));
  for (const rel of ['../evil.keaflow', 'a/../../b.keaflow', 'C:/x.keaflow', 'a//b.keaflow', 'notes.txt']) assert.equal(R._test.placeForJob({ rel, name: 'Clips' }, here), path.join('C:\\Docs\\Sent', 'Clips.keaflow'), rel);
  assert.equal(R._test.placeForJob({ rel: 'P/C.keaflow', name: 'a/b:c' }, { cloudRoot: null, fallbackDir: 'C:\\S' }), path.join('C:\\S', 'a b c.keaflow'));
});

test('a sent run: written where it belongs (only if missing), run hidden, and the server told how it ended with file names', async () => {
  const flow = JSON.stringify({ v: 1, name: 'Clips', nodes: [{ id: 'm', type: 'manual', title: 'Start', x: 0, y: 0, config: { folder: `${LAPTOP_ROOT}\\Footage` } }], edges: [] });
  await R._test.takeJobs([{ id: 'job-1', fromName: 'Laptop', pipelineName: 'Clips', payload: { v: 1, flow, rel: 'Pipelines/Clips.keaflow', name: 'Clips', cloudRoot: LAPTOP_ROOT } }]);
  const file = path.join(cloud(), 'Pipelines', 'Clips.keaflow');
  assert.ok(fs.existsSync(file), 'made here');
  assert.match(fs.readFileSync(file, 'utf8'), /Kea cloud\\\\Footage/);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('lap'), 'with this PC’s folder');
  const ev = svc._test.queue().find((e) => e.job === 'job-1');
  assert.ok(ev, 'handed to the page');
  assert.equal(ev.type, 'remote');
  assert.equal(ev.from, 'Laptop');
  // An existing pipeline here is never overwritten by a sent one.
  fs.writeFileSync(file, 'MINE');
  await R._test.takeJobs([{ id: 'job-1b', fromName: 'Laptop', pipelineName: 'Clips', payload: { flow, rel: 'Pipelines/Clips.keaflow', name: 'Clips', cloudRoot: LAPTOP_ROOT } }]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'MINE');
  // The page takes it and finishes it.
  assert.equal(await handlers['pipelines:triggers:took'](APP(), ev.id), true);
  assert.equal(svc.knowsJob('job-1'), true);
  await handlers['pipelines:triggers:finished'](APP(), ev.id, { status: 'done', files: [path.join(cloud(), 'Pipelines', 'clip1.mp4')] });
  await new Promise((r) => setTimeout(r, 20));
  const fin = calls.find(([m, p]) => m === 'POST' && p === '/v1/pipelines/jobs/job-1/finish');
  assert.ok(fin, 'told the server');
  assert.equal(fin[2].status, 'done');
  assert.equal(fin[2].runner, 'desk-test-1234');
  assert.deepEqual(fin[2].files, [path.join(cloud(), 'Pipelines', 'clip1.mp4')]);
  assert.equal(R._test.jobsHeld.has('job-1'), false);
});

test('stopped from the laptop: a waiting run leaves, a going one is stopped in the page; a PC that doesn’t take runs refuses', async () => {
  const flow = JSON.stringify({ v: 1, name: 'Render', nodes: [], edges: [] });
  await R._test.takeJobs([{ id: 'job-2', fromName: 'Laptop', pipelineName: 'Render', payload: { flow, name: 'Render' } }]);
  assert.ok(fs.existsSync(path.join(dir, 'Kea pipelines', 'Sent from other PCs', 'Render.keaflow')), 'not in Kea cloud there: Documents');
  cancel = true;
  calls.length = 0;
  await R._test.jobsHeartbeat();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(svc.knowsJob('job-2'), false);
  assert.equal(calls.find(([, p]) => p === '/v1/pipelines/jobs/job-2/finish')?.[2].status, 'stopped');
  cancel = false;
  // Going: the page is told to stop it.
  await R._test.takeJobs([{ id: 'job-3', fromName: 'Laptop', pipelineName: 'Render', payload: { flow, name: 'Render' } }]);
  const ev = svc._test.queue().find((e) => e.job === 'job-3');
  await handlers['pipelines:triggers:hello'](APP());
  await handlers['pipelines:triggers:took'](APP(), ev.id);
  sent.length = 0;
  assert.equal(svc.stopJob('job-3'), true);
  assert.deepEqual(sent.find(([ch]) => ch === 'pipelines:stop'), ['pipelines:stop', ev.id]);
  // Switched off here: refused, and the laptop is told why.
  store['pipelines.takeRuns'] = false;
  calls.length = 0;
  await R._test.takeJobs([{ id: 'job-4', fromName: 'Laptop', pipelineName: 'Render', payload: { flow, name: 'Render' } }]);
  const no = calls.find(([, p]) => p === '/v1/pipelines/jobs/job-4/finish');
  assert.equal(no[2].status, 'failed');
  assert.match(no[2].summary, /set not to take runs/);
  store['pipelines.takeRuns'] = true;
});

test('sending from the laptop: the steps, the place in Kea cloud and this PC’s folder travel; nothing on an older server', async () => {
  calls.length = 0;
  const file = path.join(cloud(), 'Spaces', 'Media', 'Pipelines', 'Clips.keaflow');
  await R._test.sendRun({ to: 'laptop-other', flow: '{"v":1}', path: file, name: 'Clips' });
  const [, p, body] = calls.find(([m, pp]) => m === 'POST' && pp === '/v1/pipelines/jobs');
  assert.equal(p, '/v1/pipelines/jobs');
  assert.deepEqual(body.payload, { v: 1, flow: '{"v":1}', rel: 'Spaces/Media/Pipelines/Clips.keaflow', name: 'Clips', cloudRoot: cloud() });
  assert.equal(body.from, 'desk-test-1234');
  assert.equal(body.fromName, 'Desktop');
  await assert.rejects(R._test.sendRun({ to: 'desk-test-1234', flow: '{}' }), /That’s this PC/);
  features = ['pipelineQueue'];
  await assert.rejects(R._test.sendRun({ to: 'x-other-pc', flow: '{}' }), /newer Kea account server/);
  features = ['pipelineQueue', 'pipelineJobs'];
});
