// Runs sent between the person's PCs, this PC's part (electron/core/account/pipelineRemote.cjs with the trigger
// service; docs/contracts/stage12.md, section 5). What travels is the pipeline's folder; the Pipelines pack packs and
// unpacks it (stand-ins here: remoteRun.test.mjs runs the real pack on two PCs against a real Kea account server).
// The desktop finds the same place in its own Kea cloud (another user name or drive), runs it whether or not it's
// on, and tells the server how it ended with the names of the files it made. A stop from the laptop stops it; a
// desktop that doesn't take runs refuses; an older server is never sent a folder.
//   node --test packs/pipelines/test/sentRuns.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

import { standInRunner } from './standInRunner.mjs';

const require = createRequire(import.meta.url);
let dir, svc, R, handlers, sent, calls, features, store, load, cancel, asked;
// The Pipelines pack's part, by the names the core asks for.
const PACK = {
  'pipelines.payload': (file) => (asked.push(['payload', file]), { v: 2, name: 'Clips', id: 'p0123456789', files: [{ path: 'pipeline.keapipe', text: '{}' }], left: ['footage.mp4'], approved: 'hash-1' }),
  'pipelines.take': (payload, to) => (asked.push(['take', payload, to]), { file: path.join(to, 'pipeline.keapipe'), name: payload.name, approved: payload.approved }),
  'pipelines.takeOld': (flow, to) => (asked.push(['takeOld', flow, to]), { file: path.join(to, 'pipeline.keapipe'), name: path.basename(to), approved: 'hash-old' })
};
let packOn = true;
const APP = () => ({ senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]) } });
const LAPTOP_ROOT = 'C:\\Users\\lap\\Kea cloud';
const cloud = () => path.join(dir, 'Kea cloud');

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sent-'));
  handlers = {};
  sent = [];
  calls = [];
  cancel = false;
  asked = [];
  features = ['pipelineQueue', 'pipelineJobs', 'pipelineJobs2'];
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
    if (req === '../packs/loader.cjs' && /pipelineRemote\.cjs$/.test(parent?.filename || '')) return { ask: (name, ...a) => (packOn ? PACK[name](...a) : undefined) };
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
  standInRunner(svc, handlers, sent);
  R.register({});
});
after(() => {
  R.stop();
  svc.shutdown();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the laptop’s Kea cloud folder in the pipeline’s text becomes this PC’s; its place is found in Kea cloud, never outside it', () => {
  const text = JSON.stringify({ folder: 'C:\\Users\\lap\\Kea cloud\\Spaces\\Media\\Footage', other: 'C:\\Users\\lap\\Kea cloudy\\x', fwd: 'c:/users/lap/Kea cloud/a.mp4' });
  const out = JSON.parse(R._test.rewriteRoots(text, LAPTOP_ROOT, 'D:\\Kea cloud'));
  assert.equal(out.folder, 'D:\\Kea cloud\\Spaces\\Media\\Footage');
  assert.equal(out.other, 'C:\\Users\\lap\\Kea cloudy\\x', 'a folder that only starts the same stays');
  assert.equal(out.fwd, 'D:/Kea cloud/a.mp4');
  assert.equal(R._test.rewriteRoots('x$1', 'a', '$&'), 'x$1');
  const here = { cloudRoot: 'D:\\Kea cloud', fallbackDir: 'C:\\Docs\\Sent' };
  assert.equal(R._test.placeForJob({ rel: 'Spaces/Media/Pipelines/Clips', name: 'Clips' }, here), path.join('D:\\Kea cloud', 'Spaces', 'Media', 'Pipelines', 'Clips'));
  // (An older Kea names its .keaflow file: the folder is named after it.)
  assert.equal(R._test.placeForJob({ rel: 'Spaces/Media/Pipelines/Clips.keaflow', name: 'Clips' }, here), path.join('D:\\Kea cloud', 'Spaces', 'Media', 'Pipelines', 'Clips'));
  for (const rel of ['../evil', 'a/../../b', 'C:/x', 'a//b', '']) assert.equal(R._test.placeForJob({ rel, name: 'Clips' }, here), path.join('C:\\Docs\\Sent', 'Clips'), rel);
  assert.equal(R._test.placeForJob({ rel: 'P/C', name: 'a/b:c' }, { cloudRoot: null, fallbackDir: 'C:\\S' }), path.join('C:\\S', 'a b c'));
});

test('a sent folder: unpacked where it belongs with this PC’s folders in its text, run, and the server told how it ended with file names', async () => {
  const files = [{ path: 'pipeline.keapipe', text: '{}' }, { path: 'PIPELINE.md', text: `Read the footage in ${LAPTOP_ROOT}\\Footage.` }, { path: 'scripts/logo.png', b64: 'AAAA' }];
  await R._test.takeJobs([{ id: 'job-1', fromName: 'Laptop', pipelineName: 'Clips', payload: { v: 2, name: 'Clips', files, approved: 'hash-1', rel: 'Pipelines/Clips', cloudRoot: LAPTOP_ROOT } }]);
  const [, payload, to] = asked.find(([what]) => what === 'take');
  assert.equal(to, path.join(cloud(), 'Pipelines', 'Clips'), 'the same place in this PC’s Kea cloud');
  assert.equal(payload.files[1].text, `Read the footage in ${cloud()}\\Footage.`, 'with this PC’s folder');
  assert.deepEqual(payload.files[2], files[2], 'a file that isn’t text is left as it is');
  const ev = svc._test.queue().find((e) => e.job === 'job-1');
  assert.ok(ev, 'waiting to run');
  assert.deepEqual([ev.type, ev.from, ev.approved, ev.path], ['remote', 'Laptop', 'hash-1', path.join(to, 'pipeline.keapipe')], 'with the hash the person approved on the laptop');
  // The Pipelines pack runs it, and it ends.
  await handlers['pipelines:triggers:hello'](APP());
  assert.equal(await handlers['pipelines:triggers:took'](APP(), ev.id), true);
  assert.equal(svc.knowsJob('job-1'), true);
  await handlers['pipelines:triggers:finished'](APP(), ev.id, { status: 'done', files: [path.join(cloud(), 'Pipelines', 'clip1.mp4')] });
  await new Promise((r) => setTimeout(r, 20));
  const fin = calls.find(([m, p]) => m === 'POST' && p === '/v1/pipelines/jobs/job-1/finish');
  assert.ok(fin, 'told the server');
  assert.deepEqual([fin[2].status, fin[2].runner, fin[2].summary], ['done', 'desk-test-1234', 'Finished on Desktop.']);
  assert.deepEqual(fin[2].files, [path.join(cloud(), 'Pipelines', 'clip1.mp4')]);
  assert.equal(R._test.jobsHeld.has('job-1'), false);
});

test('the older form (a pipeline’s steps, from an older Kea) is handed to the pack to convert; a run that didn’t come through says so', async () => {
  asked.length = 0;
  calls.length = 0;
  const flow = JSON.stringify({ v: 1, name: 'Render', nodes: [{ id: 'm', type: 'manual', config: { folder: `${LAPTOP_ROOT}\\Footage` } }], edges: [] });
  await R._test.takeJobs([{ id: 'job-old', fromName: 'Old laptop', pipelineName: 'Render', payload: { v: 1, flow, name: 'Render', cloudRoot: LAPTOP_ROOT } }]);
  const [what, text, to] = asked[0];
  assert.equal(what, 'takeOld');
  assert.equal(to, path.join(dir, 'Kea pipelines', 'Sent from other PCs', 'Render'), 'no place in Kea cloud came with it: Documents');
  assert.ok(!text.includes('lap') && text.includes('Kea cloud'), 'with this PC’s folder');
  const ev = svc._test.queue().find((e) => e.job === 'job-old') || [...svc._test.inflight().values()].find((x) => x.job === 'job-old');
  assert.ok(ev, 'and run');
  await R._test.takeJobs([{ id: 'job-empty', fromName: 'Laptop', pipelineName: 'Nothing', payload: { name: 'Nothing' } }]);
  const no = calls.find(([, p]) => p === '/v1/pipelines/jobs/job-empty/finish');
  assert.deepEqual([no[2].status, no[2].summary], ['failed', 'The pipeline didn’t come through. Send it again.']);
});

test('stopped from the laptop: the run is stopped here; a PC that doesn’t take runs, or has Pipelines off, refuses and says why', async () => {
  const files = [{ path: 'pipeline.keapipe', text: '{}' }];
  await R._test.takeJobs([{ id: 'job-3', fromName: 'Laptop', pipelineName: 'Render', payload: { v: 2, name: 'Render', files, approved: 'h' } }]);
  await new Promise((r) => setTimeout(r, 20));
  const ev = sent.filter(([ch, e]) => ch === 'pipelines:fire' && e.job === 'job-3').map(([, e]) => e)[0];
  assert.ok(ev, 'going');
  cancel = true;
  calls.length = 0;
  sent.length = 0;
  await R._test.jobsHeartbeat();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(sent.some(([ch, id]) => ch === 'pipelines:stop' && id === ev.id), 'the run is told to stop');
  assert.equal(svc.knowsJob('job-3'), false);
  assert.equal(calls.find(([, p]) => p === '/v1/pipelines/jobs/job-3/finish')?.[2].status, 'stopped');
  cancel = false;
  // Switched off here: refused, and the laptop is told why.
  store['pipelines.takeRuns'] = false;
  calls.length = 0;
  await R._test.takeJobs([{ id: 'job-4', fromName: 'Laptop', pipelineName: 'Render', payload: { v: 2, name: 'Render', files } }]);
  const no = calls.find(([, p]) => p === '/v1/pipelines/jobs/job-4/finish');
  assert.equal(no[2].status, 'failed');
  assert.match(no[2].summary, /set not to take runs/);
  store['pipelines.takeRuns'] = true;
  packOn = false;
  await R._test.takeJobs([{ id: 'job-5', fromName: 'Laptop', pipelineName: 'Render', payload: { v: 2, name: 'Render', files } }]);
  assert.match(calls.find(([, p]) => p === '/v1/pipelines/jobs/job-5/finish')[2].summary, /Pipelines is switched off on this PC/);
  packOn = true;
});

test('sending from the laptop: the folder, its place in Kea cloud and this PC’s folder travel as form 2; nothing to an older server', async () => {
  calls.length = 0;
  asked.length = 0;
  const file = path.join(cloud(), 'Spaces', 'Media', 'Pipelines', 'Clips', 'pipeline.keapipe');
  await R._test.sendRun({ to: 'laptop-other', path: file });
  assert.deepEqual(asked, [['payload', file]]);
  const [, , body] = calls.find(([m, pp]) => m === 'POST' && pp === '/v1/pipelines/jobs');
  assert.deepEqual(body.payload, { v: 2, name: 'Clips', id: 'p0123456789', files: [{ path: 'pipeline.keapipe', text: '{}' }], left: ['footage.mp4'], approved: 'hash-1', rel: 'Spaces/Media/Pipelines/Clips', cloudRoot: cloud() });
  assert.deepEqual([body.form, body.from, body.fromName, body.pipelineName], [2, 'desk-test-1234', 'Desktop', 'Clips']);
  // (Its folder works as well as its description file.)
  await R._test.sendRun({ to: 'laptop-other', path: path.dirname(file), name: 'Clips for Friday' });
  assert.equal(calls.filter(([m, pp]) => m === 'POST' && pp === '/v1/pipelines/jobs').at(-1)[2].pipelineName, 'Clips for Friday');
  await assert.rejects(R._test.sendRun({ to: 'desk-test-1234', path: file }), /That’s this PC/);
  await assert.rejects(R._test.sendRun({ to: 'x-other-pc' }), /There’s no pipeline to send/);
  // A Kea account server from before folders (KeaC 0.42): nothing is sent, and it says what is needed.
  features = ['pipelineQueue', 'pipelineJobs'];
  calls.length = 0;
  await assert.rejects(R._test.sendRun({ to: 'x-other-pc', path: file }), /Running a pipeline on another PC needs a newer Kea account server\./);
  assert.equal(calls.filter(([m]) => m === 'POST').length, 0);
  features = ['pipelineQueue', 'pipelineJobs', 'pipelineJobs2'];
});
