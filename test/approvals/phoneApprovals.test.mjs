// Approvals on the phone (2026-12-11): the generic channel (electron/core/tools/outbox/approvals/), used by any pipeline approval and by
// the post queue. Nothing real: scratch folders stand in for Kea cloud's folder, a WebCrypto key made here stands in
// for the phone app's key, and the "real click" is the tracker's test press.
//   node --test test/approvals/phoneApprovals.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const core = require('../../electron/core/tools/outbox/approvals/core.cjs');
const { createApprovals } = require('../../electron/core/tools/outbox/approvals/index.cjs');
const { createTracker } = require('../../electron/core/tools/outbox/approvals/userAction.cjs');

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-approvals-'));
const KEY = crypto.randomBytes(32);

/** A phone: a P-256 key made the way the phone app makes it (WebCrypto), and its signed answers. */
async function makePhone(name = 'Pixel') {
  const kp = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const jwk = await crypto.webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const key = { name, jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
  return {
    key,
    code: core.codeOf(key.jwk),
    async answer(req, d, reply = '') {
      const sig = await crypto.webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(core.signedText(req.id, req.nonce, d, reply)));
      return { d, nonce: req.nonce, reply, at: new Date().toISOString(), key: core.codeOf(key.jwk), sig: Buffer.from(sig).toString('base64') };
    }
  };
}

/** A channel on scratch folders: `cloud` stands in for <Kea cloud>/Kea/<profile>. */
function channel({ now = () => Date.now(), cloud = scratch() } = {}) {
  const ud = scratch();
  const user = createTracker({ now });
  const sent = [];
  const ch = createApprovals({ stateFile: path.join(ud, 'phone-approvals.json'), keyFile: path.join(ud, 'approvals-key.bin'), cloudDir: () => cloud, user, now, send: (c, p) => sent.push([c, p]) });
  const feed = () => JSON.parse(fs.readFileSync(path.join(cloud, 'feed', 'approvals.json'), 'utf8'));
  // (The phone's phone.json, as Kea cloud brings it down: written, then its time moved on so the channel looks again.)
  let n = 0;
  const writePhone = (obj) => {
    const f = path.join(cloud, 'phone.json');
    fs.writeFileSync(f, JSON.stringify(obj));
    const t = new Date(Date.now() + ++n * 1000);
    fs.utimesSync(f, t, t);
  };
  return { ch, ud, cloud, user, sent, feed, writePhone };
}
/** Trust a phone on the PC: it sends its key in phone.json, the person clicks Trust (a real press). */
function trust(c, phone) {
  c.writePhone({ approvalKey: phone.key });
  c.ch.readPhone();
  assert.deepEqual(c.ch.phones().waiting.map((x) => x.id), [phone.code], 'the PC sees the phone waiting to be trusted, with its code');
  assert.throws(() => c.ch.trustPhone(phone.code), /click or tap/, 'trusting needs a real click');
  c.user._press();
  c.ch.trustPhone(phone.code);
  assert.equal(c.ch.phones().trusted.length, 1);
}

// ---------- The core ----------
test('a request decides once: the first answer wins and the other device sees it as already decided', () => {
  const b = core.createBook({ key: KEY });
  const r = b.open({ kind: 'email', title: 'Send 2 emails', rows: [{ key: '1', title: 'To Ava', fields: [{ label: 'Body', value: 'Hi' }] }] });
  assert.equal(r.status, 'waiting');
  assert.ok(r.nonce.length >= 20 && r.id !== r.nonce);
  const first = b.decide(r.id, { by: 'phone', decision: 'approve' });
  assert.equal(first.ok, true);
  assert.equal(first.request.status, 'approved');
  const second = b.decide(r.id, { by: 'pc', decision: 'reject' });
  assert.equal(second.ok, false);
  assert.equal(second.why, 'decided');
  assert.equal(second.request.decided.by, 'phone', 'the PC is told the phone decided');
});

test('a record edited on disk (a decision written in by hand, a pipeline or the AI) no longer counts', () => {
  const b = core.createBook({ key: KEY });
  const r = b.open({ title: 'Approve?' });
  const st = b.state();
  st.requests[0] = { ...st.requests[0], status: 'approved', decided: { by: 'phone', decision: 'approve', at: Date.now() } };
  const again = core.createBook({ key: KEY, state: st });
  assert.equal(again.get(r.id), null, 'the edited record is dropped');
  assert.equal(again.dropped(), 1);
  // A trusted phone written into the state by hand doesn't count either.
  const st2 = { ...b.state(), phones: [{ id: 'AAAA-BBBB-CCCC', name: 'Fake', jwk: {}, trustedAt: 1 }] };
  assert.equal(core.createBook({ key: KEY, state: st2 }).phones().length, 0);
});

test('the phone’s answer counts only with a trusted key, a good signature and the request’s own nonce, once', async () => {
  const b = core.createBook({ key: KEY });
  const phone = await makePhone();
  const r = b.open({ title: 'Approve?', reply: true });
  const good = await phone.answer(r, 'approve', 'Looks good');
  assert.deepEqual(b.fromPhone({ approvals: { [r.id]: good } }).refused, [{ id: r.id, why: 'untrusted' }], 'a key nobody trusted on the PC is refused');
  b.trustPhone(phone.key);
  // Forged: another key, a changed decision, the wrong nonce.
  const other = await makePhone('Other');
  assert.equal(b.fromPhone({ approvals: { [r.id]: { ...(await other.answer(r, 'approve')), key: phone.code } } }).refused[0].why, 'signature');
  assert.equal(b.fromPhone({ approvals: { [r.id]: { ...good, d: 'reject' } } }).refused[0].why, 'signature', 'the decision is signed');
  assert.equal(b.fromPhone({ approvals: { [r.id]: { ...good, reply: 'Changed' } } }).refused[0].why, 'signature', 'the reply is signed');
  assert.equal(b.fromPhone({ approvals: { [r.id]: { ...good, nonce: 'x'.repeat(24) } } }).refused[0].why, 'nonce');
  const res = b.fromPhone({ approvals: { [r.id]: good } });
  assert.equal(res.decided.length, 1);
  assert.equal(res.decided[0].decided.reply, 'Looks good');
  // Replayed: the same signed answer against the same request, and against a new request.
  assert.equal(b.fromPhone({ approvals: { [r.id]: good } }).decided.length, 0, 'decided already: nothing happens');
  const r2 = b.open({ title: 'Another' });
  assert.equal(b.fromPhone({ approvals: { [r2.id]: good } }).refused[0].why, 'nonce', 'an old answer never fits a new request');
  assert.equal(b.get(r2.id).status, 'waiting');
});

// ---------- The channel (main process) ----------
test('the round trip: the request goes to the phone feed, the phone’s signed answer comes back in phone.json and decides', async () => {
  const c = channel();
  const phone = await makePhone();
  trust(c, phone);
  const { request, phone: ready } = c.ch.open({ kind: 'items', title: 'Checkpoint: 1 item', message: 'Approve the refund?', rows: [{ key: '1', title: 'Item 1', fields: [{ label: 'Amount', value: '$40' }] }], urgent: true, reply: true, timeoutMin: 60, source: { type: 'pipeline' } });
  assert.deepEqual(ready, { ready: true });
  const feed = c.feed();
  const f = feed.requests.find((x) => x.id === request.id);
  assert.ok(f, 'the phone feed has it');
  assert.equal(f.urgent, true);
  assert.equal(f.rows[0].fields[0].value, '$40');
  assert.equal(f.nonce, request.nonce);
  assert.ok(feed.phones.includes(phone.code), 'the phone can see it is trusted');
  const waited = c.ch.wait(request.id);
  c.writePhone({ approvalKey: phone.key, approvals: { [request.id]: await phone.answer(f, 'approve', 'OK, refund it') } });
  c.ch.tick();
  const done = await waited;
  assert.equal(done.status, 'approved');
  assert.equal(done.decided.by, 'phone');
  assert.equal(done.decided.reply, 'OK, refund it');
  assert.equal(c.feed().requests.find((x) => x.id === request.id).status, 'approved', 'the phone sees it decided');
  assert.equal(c.feed().requests.find((x) => x.id === request.id).nonce, '', 'a decided request’s nonce is not offered again');
  // The PC card after that: already decided on the phone.
  c.user._press();
  const late = c.ch.decideFromPc(request.id, { decision: 'reject' });
  assert.equal(late.ok, false);
  assert.equal(late.request.decided.by, 'phone');
});

test('the PC decides only from a real click, and the phone’s later answer is refused as already decided', async () => {
  const c = channel();
  const phone = await makePhone();
  trust(c, phone);
  const { request } = c.ch.open({ title: 'Approve?' });
  assert.throws(() => c.ch.decideFromPc(request.id, { decision: 'approve' }), /click or tap/, 'a call with no real press (a script, the AI) is refused');
  assert.equal(c.ch.get(request.id).status, 'waiting');
  c.user._press();
  assert.equal(c.ch.decideFromPc(request.id, { decision: 'approve', answer: { decisions: { 1: 'approve' } } }).ok, true);
  assert.throws(() => c.ch.decideFromPc(request.id, { decision: 'reject' }), /click or tap/, 'one press, one decision');
  c.writePhone({ approvalKey: phone.key, approvals: { [request.id]: await phone.answer(request, 'reject') } });
  const res = c.ch.readPhone();
  assert.deepEqual(res.refused, [{ id: request.id, why: 'decided' }]);
  assert.equal(c.ch.get(request.id).decided.by, 'pc');
});

test('a phone key written into phone.json by itself is only ever waiting to be trusted', async () => {
  const c = channel();
  const phone = await makePhone();
  const { request } = c.ch.open({ title: 'Approve?' });
  c.writePhone({ approvalKey: phone.key, approvals: { [request.id]: await phone.answer(request, 'approve') } });
  const res = c.ch.readPhone();
  assert.deepEqual(res.refused, [{ id: request.id, why: 'untrusted' }]);
  assert.equal(c.ch.get(request.id).status, 'waiting');
  assert.equal(c.ch.phones().trusted.length, 0);
  assert.equal(c.ch.open({ title: 'x' }).phone.why, 'no-phone', 'the step says no phone is set up yet');
});

test('time limits: rejected (or the run stopped) when nobody answers; “keep waiting” never times out', async () => {
  let t = Date.now();
  const c = channel({ now: () => t });
  const a = c.ch.open({ title: 'A', timeoutMin: 30, onTimeout: 'reject' });
  const b = c.ch.open({ title: 'B', timeoutMin: 30, onTimeout: 'stop' });
  const w = c.ch.open({ title: 'W', timeoutMin: 30, onTimeout: 'wait' });
  const pa = c.ch.wait(a.request.id);
  t += 29 * 60e3;
  c.ch.tick();
  assert.equal(c.ch.get(a.request.id).status, 'waiting');
  t += 2 * 60e3;
  c.ch.tick();
  const ra = await pa;
  assert.equal(ra.status, 'timeout');
  assert.equal(ra.decided.decision, 'reject');
  assert.equal(c.ch.get(b.request.id).decided.decision, 'stop');
  assert.equal(c.ch.get(w.request.id).status, 'waiting');
  assert.ok(c.sent.some(([ch, p]) => ch === 'approvals:decided' && p.id === a.request.id), 'the page is told (to tell the person)');
});

test('without Kea cloud the phone can’t get it, and the step says so', () => {
  const ud = scratch();
  const ch = createApprovals({ stateFile: path.join(ud, 's.json'), keyFile: path.join(ud, 'k.bin'), cloudDir: () => null });
  assert.equal(ch.open({ title: 'x' }).phone.why, 'no-cloud');
});

test('the phone feed writer leaves approvals.json alone', () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, 'feed'));
  fs.writeFileSync(path.join(dir, 'feed', 'approvals.json'), '{"schema":1}');
  require('../../packs/school/main/phoneFeed.cjs').write(dir, { courses: [], items: [] });
  assert.equal(fs.readFileSync(path.join(dir, 'feed', 'approvals.json'), 'utf8'), '{"schema":1}');
});

// ---------- A pipeline: new email → Approve checkpoint (Ask me on my phone) → continue ----------
let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-phone-approvals-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: { contents: "export * from './pure'; export * from './approval'; export * from './phoneApproval'; export * from './nodes/approve'; export * from './mailSpecs';", resolveDir: path.resolve(here, '../../packs/pipelines/lib'), loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent'
  });
  P = require(out);
  fs.rmSync(out, { force: true });
  P.addPhoneFields();
});

const EMAIL = { json: { from: 'ana@example.com', fromName: 'Ana Ruiz', subject: 'Refund for order 1042', date: '2026-12-11T09:00:00Z' }, text: 'Please refund my order.' };
const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
function flowOf(cpConfig) {
  return {
    v: 1,
    name: 'Refunds',
    nodes: [node('mail', 'email-new'), node('check', 'checkpoint', { mode: 'approve', show: 'items', askPhone: true, ...cpConfig }), node('after', 'set', {})],
    edges: [
      { from: 'mail', to: 'check' },
      { from: 'check', to: 'after', fromPort: 'approve' }
    ]
  };
}
/** The pipelines' phone channel wired straight to a scratch main-process channel (what lib/phoneApprovals.ts does over IPC). */
function wire(c) {
  P.setPhoneChannel({ open: async (i) => { const { request, phone } = c.ch.open(i); return { id: request.id, phone }; }, wait: (id) => c.ch.wait(id), cancel: (id) => void c.ch.cancel(id) });
}
const host = (asks) => ({ tabId: 't', folder: os.tmpdir(), ask: (req) => (asks.push(req), new Promise(() => {})), opened() {}, onStop() {} });
const run = (flow, asks) => P.executeFlow({ flow, execId: `e${Math.random()}`, trigger: 'email', host: host(asks), stopped: () => false, sleep: async () => {}, start: { node: 'mail', items: [EMAIL] } });
const until = async (fn) => {
  for (let i = 0; i < 200; i++) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out');
};

test('the Checkpoint and the sending steps have “Ask me on my phone”, with Advanced urgent, reply and time limit', () => {
  const cp = P.fieldsOf(P.specOf('checkpoint'));
  const ask = cp.find((f) => f.key === 'askPhone');
  assert.ok(ask && ask.default === false && !ask.advanced);
  assert.deepEqual(ask.showIf, { key: 'mode', equals: 'approve' });
  for (const k of ['phoneUrgent', 'phoneReply', 'phoneTimeout', 'phoneOnTimeout']) assert.ok(cp.find((f) => f.key === k)?.advanced, `${k} is under Advanced`);
  assert.equal(cp.find((f) => f.key === 'phoneOnTimeout').default, 'reject');
  assert.deepEqual(P.phoneOptsOf({ askPhone: true }), { urgent: false, reply: false, timeoutMin: 60, onTimeout: 'reject' });
});

test('email arrives → Approve checkpoint → approved on the phone → the run goes on with the reply', async () => {
  const c = channel();
  const phone = await makePhone();
  trust(c, phone);
  wire(c);
  const asks = [];
  const running = run(flowOf({ phoneReply: true, phoneUrgent: true }), asks);
  const ask = await until(() => asks[0]);
  assert.equal(ask.approve.phone.ready, true, 'the PC card says it’s on the phone too');
  const f = await until(() => c.feed().requests.find((x) => x.status === 'waiting'));
  assert.match(f.title, /check/);
  assert.equal(f.urgent, true);
  assert.ok(f.rows[0].fields.some((x) => x.value === 'Refund for order 1042'), 'the phone shows the email’s details');
  c.writePhone({ approvalKey: phone.key, approvals: { [f.id]: await phone.answer(f, 'approve', 'Refund approved') } });
  c.ch.tick();
  const r = await running;
  assert.equal(r.status, 'done');
  assert.equal(r.nodes.check.ports.approve.length, 1);
  assert.equal(r.nodes.check.ports.approve[0].json.approvalReply, 'Refund approved');
  assert.match(r.nodes.check.steps.join(' '), /on Pixel/);
  assert.equal(r.nodes.after.status, 'done', 'the step after the checkpoint ran');
});

test('rejected on the phone: the Rejected path, nothing after Approved runs', async () => {
  const c = channel();
  const phone = await makePhone();
  trust(c, phone);
  wire(c);
  const asks = [];
  const running = run(flowOf({}), asks);
  const f = await until(() => c.feed().requests.find((x) => x.status === 'waiting'));
  c.writePhone({ approvalKey: phone.key, approvals: { [f.id]: await phone.answer(f, 'reject') } });
  c.ch.tick();
  const r = await running;
  assert.equal(r.nodes.check.ports.approve.length, 0);
  assert.equal(r.nodes.check.ports.reject.length, 1);
  assert.notEqual(r.nodes.after?.status, 'done');
});

test('no answer in time: rejected by default, or the run stops when the step says so', async () => {
  let t = Date.now();
  const c = channel({ now: () => t });
  wire(c);
  const running = run(flowOf({ phoneTimeout: 10 }), []);
  await until(() => c.feed().requests.find((x) => x.status === 'waiting'));
  t += 11 * 60e3;
  c.ch.tick();
  const r = await running;
  assert.equal(r.nodes.check.ports.reject.length, 1);
  assert.match(r.nodes.check.steps.join(' '), /no answer in time/);

  const running2 = run(flowOf({ phoneTimeout: 10, phoneOnTimeout: 'stop' }), []);
  await until(() => c.feed().requests.filter((x) => x.status === 'waiting').length);
  t += 11 * 60e3;
  c.ch.tick();
  const r2 = await running2;
  assert.equal(r2.status, 'failed');
  assert.match(r2.nodes.check.error, /No answer within 10 minutes/);
});

test('decided on the PC card first (a real click): the phone’s later yes changes nothing', async () => {
  const c = channel();
  const phone = await makePhone();
  trust(c, phone);
  wire(c);
  const running = run(flowOf({}), []);
  const f = await until(() => c.feed().requests.find((x) => x.status === 'waiting'));
  c.user._press();
  c.ch.decideFromPc(f.id, { decision: 'reject', answer: { decisions: { 1: 'reject' } } });
  const r = await running;
  assert.equal(r.nodes.check.ports.reject.length, 1);
  c.writePhone({ approvalKey: phone.key, approvals: { [f.id]: await phone.answer(f, 'approve') } });
  assert.deepEqual(c.ch.readPhone().refused, [{ id: f.id, why: 'decided' }]);
});

test('a pipeline can’t approve its own request: the channel has no approve for it, and a forged card answer is ignored', async () => {
  const c = channel();
  wire(c);
  // The page's card answer arriving without the channel having decided (a script calling answer()): the run keeps waiting.
  const asks = [];
  let answered = false;
  const h = { tabId: 't', folder: os.tmpdir(), ask: (req) => (asks.push(req), Promise.resolve({ files: [], approval: { decisions: { 1: 'approve' } } })), opened() {}, onStop() {} };
  const running = P.executeFlow({ flow: flowOf({}), execId: 'x', trigger: 'email', host: h, stopped: () => false, sleep: async () => {}, start: { node: 'mail', items: [EMAIL] } }).then((r) => ((answered = true), r));
  await until(() => asks[0]);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(answered, false, 'still waiting: only the channel’s decision counts');
  assert.ok(!('approve' in c.ch) && !('decide' in c.ch), 'the module API has no approve for other code');
  c.ch.cancel(asks[0].approve.phone.id);
  const r = await running;
  assert.equal(r.status, 'failed', 'cancelled: the step stops');
});

// ---------- The phone app's side (mobile/src/data/approvals.ts) against the computer's ----------
test('the phone app’s key, code and signed answers are the ones the computer checks', async () => {
  const out = path.join(os.tmpdir(), `kea-phone-approvals-m-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../mobile/src/data/approvals.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  const M = require(out);
  fs.rmSync(out, { force: true });
  let kept = null;
  const store = { get: async () => kept, put: async (k) => void (kept = k), clear: async () => void (kept = null) };
  const key = await M.phoneKey(store);
  assert.equal(key.code, core.codeOf(key.jwk), 'the same code on both screens');
  assert.equal((await M.phoneKey(store)).code, key.code, 'made once, then kept');
  assert.equal(await M.signedText('a', 'n', 'approve', 'hi'), core.signedText('a', 'n', 'approve', 'hi'));
  // The round trip with the phone app's own code: trusted on the PC, a request, the app's answer in phone.json.
  const c = channel();
  c.writePhone({ approvalKey: { jwk: key.jwk, name: 'Kea on Android' } });
  c.ch.readPhone();
  c.user._press();
  c.ch.trustPhone(key.code);
  const { request } = c.ch.open({ kind: 'email', title: 'Send the refund email?', reply: { label: 'Note' } });
  const feed = M.parseApprovals(fs.readFileSync(path.join(c.cloud, 'feed', 'approvals.json'), 'utf8'));
  assert.ok(feed.phones.includes(key.code), 'the app sees it is trusted');
  const r = feed.requests.find((x) => x.id === request.id);
  assert.equal(M.stateOf(r, {}).kind, 'waiting');
  const a = await M.answer(key, r, 'approve', 'Go ahead');
  assert.equal(M.stateOf(r, { [r.id]: a }).kind, 'sent', 'answered here: waiting for the computer');
  c.writePhone({ approvalKey: { jwk: key.jwk, name: 'Kea on Android' }, approvals: { [r.id]: a } });
  c.ch.tick();
  const got = c.ch.get(request.id);
  assert.equal(got.status, 'approved');
  assert.equal(got.decided.reply, 'Go ahead');
  const after = M.parseApprovals(fs.readFileSync(path.join(c.cloud, 'feed', 'approvals.json'), 'utf8')).requests.find((x) => x.id === request.id);
  assert.deepEqual(M.stateOf(after, { [r.id]: a }), { kind: 'decided', text: 'Approved on this phone' });
  assert.equal(M.parseApprovals('{"schema":2}'), null, 'a newer format is left alone');
});
