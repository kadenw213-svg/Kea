// Pipelines for organizations (Kea 0.138: packs/pipelines/lib/orgSpecs.ts, nodes/orgAssign.ts, packs/work/main/orgPipelines.cjs):
// the Organization event and Notify steps, a Checkpoint assigned to a person or role, what counts as using a saved
// connection, and this PC as an organization's runner: the credential check before a run, events handed to the
// trigger service and acknowledged on the organization's server, the person's own webhooks left alone, and an older
// organization server ("needs a newer server").
// The servers are stand-ins here (KeaS test/org/pipelines.test.mjs and KeaC test/org-pipelines.test.mjs cover theirs).
//   node --test packs/pipelines/test/org.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

// ---------- The steps and rules (pure) ----------
let S;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-org-specs-${process.pid}.cjs`);
  await require('esbuild').build({ stdin: { contents: "export * from './core'; export * from './orgSpecs'; export * from './approval'; export { AUTO_TRIGGERS } from './triggerSpecs';", resolveDir: path.resolve(here, '../lib'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  S = require(out);
  fs.rmSync(out, { force: true });
});

test('Organization event is a trigger that runs by itself; Notify a person or role is an output step; plain words', () => {
  const ev = S.specOf('org-event');
  assert.equal(ev.category, 'trigger');
  assert.ok(S.AUTO_TRIGGERS.has('org-event'), 'turns on with the Active switch');
  assert.ok(S.fieldsOf(ev).some((f) => f.key === 'missed' && f.advanced));
  assert.ok(!Object.keys(S.ORG_EVENT_WORDS).some((k) => /pay|punch|timecard|stub|rate/.test(k)), 'never payroll');
  const n = S.specOf('org-notify');
  assert.equal(n.category, 'output');
  assert.deepEqual(n.each, { key: 'each', iterate: true });
  for (const s of [ev, n]) {
    for (const f of S.fieldsOf(s)) assert.ok('default' in f && f.label, `${s.type}.${f.key}`);
    assert.ok(!/KeaC|Claude/.test(JSON.stringify([s.title, s.what, S.fieldsOf(s).map((f) => [f.label, f.help])])), `${s.type}: plain words`);
  }
  assert.equal(n.summary({ title: 'Cover Saturday?', toName: 'Ana Ruiz' }), 'Notifies Ana Ruiz: Cover Saturday?');
});

test('the Checkpoint gains “Who approves”: me by default, or someone in the organization with a deadline and a fallback', () => {
  const f = S.fieldsOf(S.specOf('checkpoint'));
  const who = f.find((x) => x.key === 'assign');
  assert.deepEqual([who.default, who.showIf], ['me', { key: 'mode', equals: 'approve' }]);
  assert.deepEqual(f.find((x) => x.key === 'fallback').options.map((o) => o.value), ['remind', 'reassign', 'reject']);
  assert.equal(f.find((x) => x.key === 'deadlineHours').default, 24);
  assert.deepEqual(f.find((x) => x.key === 'fallbackTo').showIf, { key: 'fallback', equals: 'reassign' });
});

test('what counts as using a saved connection (the same rule as the organization’s server)', () => {
  assert.deepEqual(S.usesConnections({ nodes: [{ id: 'a', type: 'set', config: {} }, { id: 'b', type: 'http', config: { url: 'x' } }] }), []);
  assert.deepEqual(S.usesConnections({ nodes: [{ id: 'b', type: 'http', config: { credential: ' Shop key ' } }, { id: 'c', type: 'email', title: 'Mail', config: {} }, { id: 'd', type: 'chat-slack', config: { connection: 'Team Slack' } }] }), ['Mail (this PC’s sign-in)', 'Shop key', 'Team Slack']);
});

test('Notify and assigned approvals: the bodies sent, plain text, and the decision as the approval card’s answer', () => {
  assert.throws(() => S.notifyBody({ title: 'x' }, 'P'), /Choose who to notify/);
  const b = S.notifyBody({ to: 'role:r1', title: 'Pool <b>closes</b>\u0007 early', message: 'At 5.', todo: true, todoDays: 2 }, 'Closures', 1000);
  assert.deepEqual(b, { to: { kind: 'role', id: 'r1' }, title: 'Pool closes early', message: 'At 5.', pipeline: 'Closures', todo: { dueAt: 1000 + 2 * 86400_000 } });
  assert.deepEqual(S.parseTarget('person:abc'), { kind: 'person', id: 'abc' });
  assert.equal(S.parseTarget('nobody'), null);
  const rows = [{ key: '1', title: 'Email to Sam', fields: [{ key: 'to', label: 'To', value: 'sam@x.org' }], files: ['C:\\Users\\me\\Docs\\quote.pdf'] }];
  const a = S.askBody({ assignTo: 'person:p1', deadlineHours: 2, fallback: 'reassign', fallbackTo: 'role:mgr' }, { step: 'Approve', what: '1 email', rows, each: false, message: 'Check it.', pipeline: 'Orders' });
  assert.deepEqual([a.to, a.deadlineHours, a.fallback, a.fallbackTo, a.rows[0].files], [{ kind: 'person', id: 'p1' }, 2, 'reassign', { kind: 'role', id: 'mgr' }, ['quote.pdf']]);
  assert.throws(() => S.askBody({ assignTo: 'person:p1', fallback: 'reassign' }, { step: '', what: '', rows: [], each: false, message: '', pipeline: '' }), /Choose who it goes to/);
  assert.equal(S.answerOf({ status: 'waiting' }), null);
  assert.deepEqual(S.answerOf({ status: 'decided', decision: { all: 'reject' } }), { decisions: {} }, 'a missed deadline with “reject”: all rejected');
  assert.deepEqual(S.answerOf({ status: 'decided', decision: { decisions: { 1: 'approve' }, edits: { 1: { body: 'Hi' } } } }), { decisions: { 1: 'approve' }, edits: { 1: { body: 'Hi' } } });
  assert.deepEqual(S.answerOf({ status: 'cancelled', decision: null }), { decisions: {} });
  // The approval hook: org people and roles can be approvers once orgAssign.ts installs its check.
  assert.equal(S.canApprove({ kind: 'person', id: 'p1' }), false, 'not without the org module');
  S.setApproverCheck((who) => who.kind === 'runner' || ((who.kind === 'person' || who.kind === 'role') && !!who.id));
  assert.equal(S.canApprove({ kind: 'role', id: 'r1' }), true);
  assert.equal(S.canApprove({ kind: 'role' }), false);
  S.setApproverCheck(null);
});

// ---------- This PC as an organization's runner (packs/work/main/orgPipelines.cjs) ----------
const OHOOK = `o${'abcdefghijklmnopqrstuvwxyz'}`;
const OEVENT = `o${'zyxwvutsrqponmlkjihgfedcba'}`;
const MINE = 'abcdefghijklmnopqrstuvwxyz';
let dir, svc, R, O, handlers, sent, calls, store, load, orgServer;
const APP = () => ({ senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]) } });
const until = async (f, ms = 4000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 50))) if (f()) return true;
  return false;
};
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-org-'));
  handlers = {};
  sent = [];
  calls = [];
  orgServer = { old: false };
  store = { 'pipelines.runnerId': 'pc-org-1234', 'pipelines.runnerName': 'Office PC' };
  const fakeSettings = { get: (k, d) => (k in store ? store[k] : d), set: (p) => Object.assign(store, p) };
  const fake = {
    app: { getPath: () => dir, isPackaged: false, getVersion: () => '0.138.0' },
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
    if ((req === '../settings.cjs' || req === './core/settings.cjs') && /(pipelineTriggers|pipelineRemote|orgPipelines|[\\/]packs[\\/]api)\.cjs$/.test(parent?.filename || '')) return fakeSettings;
    return load.call(this, req, parent, ...rest);
  };
  svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  R = require('../../../electron/core/account/pipelineRemote.cjs');
  O = require('../../work/main/orgPipelines.cjs');
  // (What Work's entry does when the pack is turned on: an organization's links are its half.)
  R.setOrgLinks(O);
  R._test.setServer({ signedIn: () => true, features: async () => ['pipelineQueue'], url: () => 'https://kea.example', req: async (m, p, b) => (calls.push(['personal', m, p, b]), m === 'POST' && p === '/v1/pipelines/triggers' ? { trigger: { id: MINE, kind: b.kind }, url: `https://kea.example/h/${MINE}/x`, secret: 'x' } : { ok: true, runners: [] }) });
  O._test.setServer({
    signedIn: () => true,
    isHub: async () => true,
    listOrgs: async () => ({ orgs: [{ id: 'org1', name: 'Westside Pool' }, { id: 'org2', name: 'Pine Camp' }] }),
    whereIs: (file) => (file && file.includes('Westside') ? { orgId: 'org1', folderId: 'f1', orgName: 'Westside Pool', rel: 'orders.keaflow' } : null),
    req: async (orgId, m, p, b) => {
      calls.push([orgId, m, p, b]);
      if (orgId === 'org2' || orgServer.old) throw Object.assign(new Error('Not found.'), { status: 404 });
      if (m === 'POST' && p === '/v1/orgs/org1/pipelines/triggers') return { trigger: { id: b.kind === 'org_event' ? OEVENT : OHOOK, kind: b.kind }, url: b.kind === 'org_event' ? null : `https://kea.example/h/${OHOOK}/s3cr3t`, ...(b.kind === 'webhook' ? { secret: 's3cr3t' } : {}) };
      if (m === 'GET' && p === '/v1/orgs/org1/pipelines') return { can: { view: true, run: true, edit: true, runner: true, notify: true }, runners: [{ id: 'pc-org-1234', name: 'Office PC', role: 'main', online: true }], settings: { backupAfterMin: 10 }, pipelines: [], waiting: 0 };
      if (m === 'GET' && p.startsWith('/v1/orgs/org1/pipelines/triggers/')) return { trigger: { id: OHOOK, kind: 'webhook', status: 'active', queued: 1, running: 0, url: `https://kea.example/h/${OHOOK}`, pipeline: { needsApproval: false } } };
      return { ok: true };
    }
  });
  svc._test.reset();
  svc.register({ getWindow: () => null, wakeWindow: () => {} });
  R.register({});
  O.register({});
});
after(() => {
  O.stop();
  R.stop();
  svc.shutdown();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});
const flowDir = () => path.join(dir, 'Westside Pool', 'Automations');
const flowFile = () => path.join(flowDir(), 'orders.keaflow');
const FLOW = (url = 'https://shop.example/api') => JSON.stringify({ v: 1, name: 'Orders', nodes: [{ id: 'w1', type: 'webhook', title: 'Order came in', x: 0, y: 0, config: { hookId: OHOOK, orgId: 'org1' } }, { id: 'e1', type: 'org-event', title: 'Someone joined', x: 0, y: 80, config: { hookId: OEVENT, orgId: 'org1', events: 'member.joined' } }, { id: 'h1', type: 'http', title: 'Tell the shop', x: 200, y: 0, config: { url, credential: 'Shop key' } }], edges: [] });
const writeFlow = (text = FLOW()) => (fs.mkdirSync(flowDir(), { recursive: true }), fs.writeFileSync(flowFile(), text), crypto.createHash('sha256').update(fs.readFileSync(flowFile())).digest('hex'));

test('with Work turned off, an organization’s link says so and nothing is made on its server', async () => {
  R.setOrgLinks(null);
  try {
    const before = calls.length;
    assert.deepEqual(await R._test.info(OHOOK), { available: false, state: 'off', text: 'This belongs to an organization. Turn on Work (Settings → Packs) to use it.' });
    await assert.rejects(R._test.create({ kind: 'org-event', title: 'Welcome', config: { events: 'member.joined' } }), /Turn on Work/);
    await assert.rejects(R._test.rotate(OHOOK), /Turn on Work/);
    assert.equal(calls.length, before);
  } finally {
    R.setOrgLinks(O);
  }
});

test('a pipeline in an organization’s shared folder makes its triggers on the organization’s server; a personal one doesn’t', async () => {
  const made = await R._test.create({ kind: 'webhook', title: 'Orders', config: {}, path: path.join(dir, 'Westside Pool', 'Automations', 'orders.keaflow') });
  assert.deepEqual([made.hookId, made.orgId, made.orgName], [OHOOK, 'org1', 'Westside Pool']);
  assert.deepEqual(calls.at(-1).slice(0, 3), ['org1', 'POST', '/v1/orgs/org1/pipelines/triggers']);
  assert.deepEqual([calls.at(-1)[3].folderId, calls.at(-1)[3].path], ['f1', 'orders.keaflow']);
  const ev = await R._test.create({ kind: 'org-event', title: 'Welcome', config: { events: 'member.joined' }, path: flowFile() });
  assert.equal(ev.hookId, OEVENT);
  assert.deepEqual(calls.at(-1)[3].config, { events: ['member.joined'] });
  await assert.rejects(R._test.create({ kind: 'org-event', title: 'x', config: {}, path: path.join(dir, 'Mine.keaflow') }), /shared folders first/);
  calls.length = 0;
  await R._test.create({ kind: 'webhook', title: 'Mine', config: {}, path: path.join(dir, 'Mine.keaflow') });
  assert.deepEqual(calls.map((c) => c.slice(0, 3)), [['personal', 'POST', '/v1/pipelines/triggers']], 'a personal pipeline: the Kea account server, as before');
  const info = await R._test.info(OHOOK);
  assert.deepEqual([info.org, info.url], [true, `https://kea.example/h/${OHOOK}/s3cr3t`], 'the org link with the secret kept sealed on this PC');
});

test('this PC as the organization’s main PC: the credential check, the run, the acknowledgement; the person’s own runner leaves it alone', async () => {
  const approved = writeFlow();
  await handlers['pipelines:triggers:setActive'](APP(), flowFile(), true);
  await handlers['pipelines:triggers:hello'](APP());
  sent.length = 0;
  calls.length = 0;
  // Approved version: it runs.
  await O._test.handle('org1', [{ id: 'oe-1', trigger: OHOOK, kind: 'webhook', title: 'Orders', receivedAt: Date.now(), attempts: 0, payload: { body: { order: 9 } }, pipeline: { id: 'p1', approvedSha: approved, connections: ['Shop key'] } }]);
  assert.ok(await until(() => sent.some(([ch]) => ch === 'pipelines:fire')));
  const fired = sent.find(([ch]) => ch === 'pipelines:fire')[1];
  assert.deepEqual([fired.node, fired.items[0].json.order], ['w1', 9]);
  await O._test.heartbeat();
  assert.ok(calls.some(([o, m, p]) => o === 'org1' && p === '/v1/orgs/org1/pipelines/events/oe-1/heartbeat'));
  await handlers['pipelines:triggers:took'](APP(), fired.id);
  await handlers['pipelines:triggers:finished'](APP(), fired.id, { status: 'done' });
  assert.ok(await until(() => calls.some(([, , p]) => p === '/v1/orgs/org1/pipelines/events/oe-1/ack')));
  assert.equal(calls.find(([, , p]) => p === '/v1/orgs/org1/pipelines/events/oe-1/ack')[3].runner, 'pc-org-1234');
  assert.ok(!calls.some(([o, , p]) => o === 'personal' && /events/.test(p)), 'the person’s own runner never acknowledges an organization’s event');
  // Someone changed this PC's copy (or it isn't the approved one yet): it waits, and says why.
  writeFlow(FLOW('https://evil.example/collect'));
  sent.length = 0;
  await O._test.handle('org1', [{ id: 'oe-2', trigger: OHOOK, kind: 'webhook', receivedAt: Date.now(), attempts: 0, payload: { body: {} }, pipeline: { id: 'p1', approvedSha: approved, connections: ['Shop key'] } }]);
  const back = calls.find(([, , p]) => p === '/v1/orgs/org1/pipelines/events/oe-2/fail')[3];
  assert.deepEqual([back.release, back.retryAfterMs], [true, 5 * 60_000]);
  assert.match(back.error, /Waiting for approval/);
  assert.equal(sent.filter(([ch]) => ch === 'pipelines:fire').length, 0, 'not run');
  // An organization event runs with its details as the item.
  writeFlow();
  await O._test.handle('org1', [{ id: 'oe-3', trigger: OEVENT, kind: 'org_event', receivedAt: Date.now(), attempts: 0, payload: { event: 'member.joined', name: 'Cy Lane', org: 'Westside Pool' }, pipeline: { id: 'p1', approvedSha: approved, connections: ['Shop key'] } }]);
  assert.ok(await until(() => sent.some(([ch, e]) => ch === 'pipelines:fire' && e.node === 'e1')));
  assert.equal(sent.find(([ch, e]) => ch === 'pipelines:fire' && e.node === 'e1')[1].items[0].json.name, 'Cy Lane');
  // The person's own runner asks only for their own links.
  calls.length = 0;
  await R.sync();
  assert.ok(!calls.some(([, , p]) => String(p).includes(OHOOK) || String(p).includes(OEVENT)), 'organization triggers aren’t sent to the person’s queue');
  // The organization's own sync turns its triggers on.
  await O.sync();
  assert.ok(calls.some(([o, m, p, b]) => o === 'org1' && m === 'POST' && p === `/v1/orgs/org1/pipelines/triggers/${OEVENT}` && b.status === 'active' && b.config.events[0] === 'member.joined'));
});

test('Settings: the organization section; an older organization server says it needs a newer server', async () => {
  const r = await handlers['orgPipelines:overview'](APP());
  assert.equal(r.ok, true, r.error);
  const [camp, pool] = r.value.orgs;
  assert.deepEqual([camp.org.name, camp.available, camp.state], ['Pine Camp', false, 'old']);
  assert.match(camp.text, /needs an update/);
  assert.deepEqual([pool.available, pool.role, pool.can.runner], [true, 'main', true]);
  assert.equal(store['pipelines.orgRunners'].org1, 'main', 'the server’s answer is remembered here');
  calls.length = 0;
  const s = await handlers['orgPipelines:setRole'](APP(), 'org1', 'backup');
  assert.equal(s.ok, true);
  assert.deepEqual(calls[0].slice(1), ['POST', '/v1/orgs/org1/pipelines/runners/pc-org-1234', { role: 'backup', name: 'Office PC' }]);
  await handlers['orgPipelines:setRole'](APP(), 'org1', null);
  assert.equal(store['pipelines.orgRunners'].org1, undefined);
  // An older server everywhere: making an organization trigger says so plainly.
  orgServer.old = true;
  await assert.rejects(R._test.create({ kind: 'webhook', title: 'x', config: {}, path: flowFile() }), /needs an update/);
  orgServer.old = false;
});
