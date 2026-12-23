// Pipelines from anywhere (electron/core/account/pipelineRemote.cjs, src/lib/pipelines/remoteSpecs.ts): the Webhook and Kea form
// steps, keeping the Kea account server's triggers in step with the pipelines that are on, the runner handing claimed
// events to the trigger service with the missed-run policy and acknowledging them when the run ends, the "needs a newer
// Kea account server" words for a server without `pipelineQueue`, and the secrets kept only sealed on this PC.
// The server is a stand-in here (KeaC's own tests cover its side: test/pipelines.test.mjs there).
//   node --test test/pipelines/remote.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

// ---------- The step types (pure) ----------
let S;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-remote-specs-${process.pid}.cjs`);
  await require('esbuild').build({ stdin: { contents: "export * from './core'; export * from './remoteSpecs'; export { AUTO_TRIGGERS } from './triggerSpecs';", resolveDir: path.resolve(here, '../../src/lib/pipelines'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  S = require(out);
  fs.rmSync(out, { force: true });
});

test('Webhook and Kea form are trigger steps that run by themselves, with defaults, Advanced options and plain words', () => {
  for (const type of ['webhook', 'keaform']) {
    const s = S.specOf(type);
    assert.ok(s, type);
    assert.equal(s.category, 'trigger');
    assert.equal(s.inputs.length, 0);
    assert.ok(S.AUTO_TRIGGERS.has(type), `${type} turns on with the Active switch`);
    assert.ok(S.REMOTE_TRIGGERS.has(type));
    const f = S.fieldsOf(s);
    for (const x of f) assert.ok('default' in x && x.label, `${type}.${x.key}`);
    assert.ok(f.some((x) => x.key === 'missed' && x.advanced), 'missed-run policy under Advanced');
    assert.ok(f.some((x) => x.key === 'keepDays' && x.advanced), 'how long calls wait, under Advanced');
    const words = JSON.stringify([s.title, s.what, f.map((x) => [x.label, x.help])]);
    assert.ok(!/KeaC|Claude/.test(words), `${type} never names the server or the AI vendor`);
  }
  assert.ok(S.fieldsOf(S.specOf('webhook')).some((x) => x.key === 'signed' && x.advanced), 'signed mode is under Advanced');
  assert.equal(S.specOf('webhook').summary({}), 'No link yet');
  assert.equal(S.specOf('webhook').summary({ hookId: 'x', signed: true }), 'Runs on each call to its link (signed)');
  assert.equal(S.specOf('keaform').summary({ hookId: 'x', formTitle: 'Volunteers' }), 'Answers to Volunteers');
  const script = S.googleFormScript('https://example.test/h/abc/secret');
  assert.match(script, /const KEA_URL = 'https:\/\/example\.test\/h\/abc\/secret';/);
  assert.match(script, /'Idempotency-Key': r\.getId\(\)/, 'an answer sent twice runs once');
  assert.match(script, /onFormSubmit\(\)\.create\(\)/);
});

// ---------- The runner, with the trigger service and a stand-in server ----------
const HOOK = 'abcdefghijklmnopqrstuvwxyz'.slice(0, 26);
const FORM = 'zyxwvutsrqponmlkjihgfedcba';
let dir, svc, R, handlers, sent, calls, features, store, load;
const APP = () => ({ senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]) } });
function fakeServer() {
  return {
    signedIn: () => true,
    features: async () => features,
    url: () => 'https://kea.example',
    fetch: async () => new Response(JSON.stringify({ queued: 'q1' }), { status: 202 }),
    req: async (method, p, body) => {
      calls.push([method, p, body]);
      if (p === '/v1/pipelines/triggers' && method === 'POST') return { trigger: { id: HOOK, kind: body.kind }, url: `https://kea.example/h/${HOOK}/s3cr3t`, secret: 's3cr3t' };
      if (p.startsWith('/v1/pipelines/triggers/') && method === 'GET') return { trigger: { id: HOOK, kind: 'webhook', status: 'active', signed: false, queued: 2, running: 0, lastEventAt: null }, url: `https://kea.example/h/${HOOK}` };
      if (p.startsWith('/v1/pipelines/runners')) return { runner: {}, runners: [] };
      return { ok: true };
    }
  };
}
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-remote-'));
  handlers = {};
  sent = [];
  calls = [];
  features = ['pipelineQueue'];
  store = { 'pipelines.runnerId': 'pc-test-1234' };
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
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`sealed:${Buffer.from(s).toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(7), 'base64').toString() }
  };
  load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../settings.cjs' && /pipeline(Triggers|Remote)\.cjs$/.test(parent?.filename || '')) return fakeSettings;
    return load.call(this, req, parent, ...rest);
  };
  svc = require('../../electron/core/jobs/pipelineTriggers.cjs');
  R = require('../../electron/core/account/pipelineRemote.cjs');
  R._test.setServer(fakeServer());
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
const flowFile = () => path.join(dir, 'Orders.keaflow');
const writeFlow = (config = {}) =>
  fs.writeFileSync(flowFile(), JSON.stringify({ v: 1, name: 'Orders', nodes: [{ id: 'w1', type: 'webhook', title: 'Order came in', x: 0, y: 0, config: { hookId: HOOK, ...config } }, { id: 'f1', type: 'keaform', title: 'Sign-up', x: 0, y: 100, config: { hookId: FORM, formTitle: 'Volunteers', fields: 'Name*\nEmail*: email\nPhoto: file\nShift: choice Morning / Evening', thanks: 'Thanks!' } }], edges: [] }));
const until = async (f, ms = 4000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 50))) if (f()) return true;
  return false;
};

test('a Kea form’s questions: the same lines as a Manual start form, plus email; files are left out of a web page', () => {
  assert.deepEqual(R._test.formFields('Name*\nEmail*: email\nPhoto: file\nShift: choice Morning / Evening\nNotes: long text\nCar: yes/no'), [
    { label: 'Name', kind: 'text', required: true },
    { label: 'Email', kind: 'email', required: true },
    { label: 'Shift', kind: 'choice', required: false, options: ['Morning', 'Evening'] },
    { label: 'Notes', kind: 'longtext', required: false },
    { label: 'Car', kind: 'yesno', required: false }
  ]);
});

test('a call and a form answer as pipeline items', () => {
  const w = R._test.itemOf({ id: 'e1', kind: 'webhook', receivedAt: Date.UTC(2026, 11, 4), payload: { method: 'POST', query: { ref: 'x' }, headers: { 'x-shop': 'demo' }, body: { order: 42, body: 'clash' } } });
  assert.deepEqual(w.json.body, { order: 42, body: 'clash' });
  assert.equal(w.json.order, 42, 'a JSON body’s fields are also at the top');
  assert.deepEqual([w.json.query, w.json.headers['x-shop'], w.json.eventId], [{ ref: 'x' }, 'demo', 'e1']);
  const t = R._test.itemOf({ id: 'e2', kind: 'webhook', payload: { body: 'plain text' } });
  assert.equal(t.text, 'plain text');
  const f = R._test.itemOf({ id: 'e3', kind: 'kea_form', payload: { answers: { Name: 'Grace', Hours: 3 }, submittedAt: '2026-12-04T10:00:00.000Z' } });
  assert.deepEqual(f.json, { responseId: 'e3', submittedAt: '2026-12-04T10:00:00.000Z', answers: { Name: 'Grace', Hours: 3 }, Name: 'Grace', Hours: 3 }, 'the Google Form step’s shape');
});

test('turning a pipeline on tells the server (this PC runs it); turning it off pauses its link', async () => {
  writeFlow({ missed: 'once', keepDays: 2 });
  const r = await handlers['pipelines:triggers:setActive'](APP(), flowFile(), true);
  assert.equal(r.ok, true, r.error);
  assert.equal(svc.anyActive(), true, 'Kea stays in the notification area for it');
  calls.length = 0;
  await R.sync();
  const put = calls.find(([m, p]) => m === 'PUT' && p === '/v1/pipelines/runners/pc-test-1234');
  assert.ok(put, 'this PC is registered as a runner');
  const w = calls.find(([m, p]) => m === 'PATCH' && p === `/v1/pipelines/triggers/${HOOK}`);
  assert.deepEqual(w[2], { status: 'active', title: 'Order came in', pipelineName: 'Orders', runner: 'pc-test-1234', catchUp: 'once', expireHours: 48 });
  const f = calls.find(([m, p]) => m === 'PATCH' && p === `/v1/pipelines/triggers/${FORM}`);
  assert.deepEqual(f[2].config, { title: 'Volunteers', intro: '', thanks: 'Thanks!', fields: R._test.formFields('Name*\nEmail*: email\nShift: choice Morning / Evening') });
  calls.length = 0;
  await R.sync();
  assert.equal(calls.filter(([m]) => m === 'PATCH').length, 0, 'nothing changed: nothing sent (keeps traffic low)');
  await handlers['pipelines:triggers:setActive'](APP(), flowFile(), false);
  calls.length = 0;
  await R.sync();
  assert.deepEqual(calls.filter(([m]) => m === 'PATCH').map(([, p, b]) => [p, b.status]).sort(), [[`/v1/pipelines/triggers/${HOOK}`, 'paused'], [`/v1/pipelines/triggers/${FORM}`, 'paused']]);
});

test('claimed events run through the trigger service and are acknowledged when the run ends (or handed back)', async () => {
  writeFlow();
  await handlers['pipelines:triggers:setActive'](APP(), flowFile(), true);
  await handlers['pipelines:triggers:hello'](APP());
  sent.length = 0;
  calls.length = 0;
  await R._test.handle([{ id: 'ev-1', trigger: HOOK, kind: 'webhook', receivedAt: Date.now(), attempts: 0, payload: { body: { order: 7 } } }]);
  assert.ok(await until(() => sent.some(([ch]) => ch === 'pipelines:fire')));
  const ev = sent.find(([ch]) => ch === 'pipelines:fire')[1];
  assert.equal(ev.node, 'w1');
  assert.equal(ev.items[0].json.order, 7);
  assert.equal(ev.remote, undefined, 'the server’s ids stay in the main process');
  assert.ok(R._test.held.has('ev-1'), 'its lease is kept alive while it runs');
  await R._test.heartbeat();
  assert.ok(calls.some(([m, p]) => m === 'POST' && p === '/v1/pipelines/events/ev-1/heartbeat'));
  await handlers['pipelines:triggers:took'](APP(), ev.id);
  await handlers['pipelines:triggers:finished'](APP(), ev.id, { status: 'done' });
  assert.ok(await until(() => calls.some(([m, p]) => p === '/v1/pipelines/events/ev-1/ack')));
  const ack = calls.find(([, p]) => p === '/v1/pipelines/events/ev-1/ack')[2];
  assert.deepEqual([ack.status, ack.runner], ['ok', 'pc-test-1234']);
  assert.equal(R._test.held.has('ev-1'), false);
  // A failed run: the server tries it again later.
  sent.length = 0;
  await R._test.handle([{ id: 'ev-2', trigger: HOOK, kind: 'webhook', receivedAt: Date.now(), attempts: 0, payload: { body: {} } }]);
  assert.ok(await until(() => sent.some(([ch]) => ch === 'pipelines:fire')));
  const ev2 = sent.find(([ch]) => ch === 'pipelines:fire')[1];
  await handlers['pipelines:triggers:took'](APP(), ev2.id);
  await handlers['pipelines:triggers:finished'](APP(), ev2.id, { status: 'failed', error: 'The AI step failed' });
  assert.ok(await until(() => calls.some(([, p]) => p === '/v1/pipelines/events/ev-2/fail')));
  assert.deepEqual(calls.find(([, p]) => p === '/v1/pipelines/events/ev-2/fail')[2], { runner: 'pc-test-1234', error: 'The AI step failed', retry: true });
  // An event for a pipeline that isn't on here is handed back (not counted as a try).
  await R._test.handle([{ id: 'ev-3', trigger: 'b'.repeat(26), kind: 'webhook', receivedAt: Date.now(), payload: {} }]);
  assert.equal(calls.find(([, p]) => p === '/v1/pipelines/events/ev-3/fail')[2].release, true);
  // The log says what started it.
  assert.ok(handlers['pipelines:triggers:log'](APP(), 20).some((e) => e.what === 'fired' && /Webhook: a call/.test(e.text)));
});

test('the missed-run policy: once for all, or skip what came in while the PC was off', async () => {
  writeFlow({ missed: 'once' });
  await handlers['pipelines:triggers:setActive'](APP(), flowFile(), true);
  sent.length = 0;
  const old = Date.now() - 3 * 3600_000;
  await R._test.handle(['a', 'b', 'c'].map((x) => ({ id: `m-${x}`, trigger: HOOK, kind: 'webhook', receivedAt: old, payload: { body: { x } } })));
  assert.ok(await until(() => sent.some(([ch]) => ch === 'pipelines:fire')));
  const fired = sent.filter(([ch]) => ch === 'pipelines:fire').map(([, e]) => e);
  assert.equal(fired.length, 1, 'one run');
  assert.deepEqual(fired[0].items.map((i) => i.json.x), ['a', 'b', 'c']);
  await handlers['pipelines:triggers:took'](APP(), fired[0].id);
  calls.length = 0;
  await handlers['pipelines:triggers:finished'](APP(), fired[0].id, { status: 'done' });
  assert.ok(await until(() => calls.filter(([, p]) => /\/ack$/.test(p)).length === 3), 'all three are acknowledged');
  writeFlow({ missed: 'skip' });
  await handlers['pipelines:triggers:setActive'](APP(), flowFile(), true);
  R._test.setStartedAt(Date.now() - 60 * 60_000);
  sent.length = 0;
  calls.length = 0;
  await R._test.handle([
    { id: 's-old', trigger: HOOK, kind: 'webhook', receivedAt: Date.now() - 2 * 3600_000, payload: { body: { when: 'off' } } },
    { id: 's-new', trigger: HOOK, kind: 'webhook', receivedAt: Date.now(), payload: { body: { when: 'on' } } }
  ]);
  assert.deepEqual(calls.find(([, p]) => p === '/v1/pipelines/events/s-old/ack')[2].status, 'skipped');
  assert.ok(await until(() => sent.some(([ch]) => ch === 'pipelines:fire')));
  assert.deepEqual(sent.filter(([ch]) => ch === 'pipelines:fire').map(([, e]) => e.items[0].json.when), ['on']);
});

test('an older account server without pipelineQueue: the steps say it needs a newer one, and nothing is made', async () => {
  writeFlow();
  await handlers['pipelines:triggers:setActive'](APP(), flowFile(), true);
  features = ['hostedOrgs', 'aiRelay'];
  calls.length = 0;
  const a = await R.sync();
  assert.equal(a.state, 'old');
  assert.match(a.text, /need a newer Kea account server/);
  assert.equal(calls.length, 0, 'nothing is sent to an older server');
  const st = handlers['pipelines:triggers:status'](APP(), flowFile());
  assert.match(st.triggers.w1.lastError, /need a newer Kea account server/);
  const made = await handlers['pipelines:remote:create'](APP(), { kind: 'webhook', title: 'X' });
  assert.equal(made.ok, false);
  assert.match(made.error, /newer Kea account server/);
  const runners = await handlers['pipelines:remote:runners'](APP());
  assert.equal(runners.value.available, false);
  features = ['pipelineQueue'];
  await R.sync();
  assert.equal(handlers['pipelines:triggers:status'](APP(), flowFile()).triggers.w1.lastError, null, 'cleared once the server is new enough');
});

test('making a link: the secret is kept on this PC only sealed, and the full link is shown from it', async () => {
  features = ['pipelineQueue'];
  const r = await handlers['pipelines:remote:create'](APP(), { kind: 'webhook', title: 'Orders' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.hookId, HOOK);
  const raw = fs.readFileSync(path.join(dir, 'pipeline-hooks.bin'), 'utf8');
  assert.ok(!raw.includes('s3cr3t'), 'not stored in plain text');
  const i = await handlers['pipelines:remote:info'](APP(), HOOK);
  assert.equal(i.value.url, `https://kea.example/h/${HOOK}/s3cr3t`);
  assert.equal(i.value.hasSecret, true);
  assert.equal(i.value.queued, 2);
  const t = await handlers['pipelines:remote:test'](APP(), HOOK);
  assert.equal(t.ok, true, t.error);
  assert.match(t.value.text, /^Sent\./);
  assert.equal((await handlers['pipelines:remote:info'](APP(), 'not-an-id')).ok, false);
});
