// Pipelines, the business steps (Kea 0.137): Send email, the Approve checkpoint, "Ask me before it sends", the chat
// posts and webhooks with secret web addresses, Document from a template, "When this pipeline fails, tell me" and the
// activity log. Nothing real is ever sent: Gmail is a fake, and the webhooks go to a local HTTP server.
//   node --test packs/pipelines/test/business.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const JSZip = require('jszip');
let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-business-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: {
      contents: "export * from './pure'; export * from './sendSpecs'; export * from './approval'; export * from './activity'; export * from './failAlert'; export * from './docTemplate'; export * from './nodes/send'; export * from './nodes/approve'; export * from './nodes/doctemplate';",
      resolveDir: path.resolve(here, '../lib'),
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent'
  });
  P = require(out);
  fs.rmSync(out, { force: true });
  P.registerSpec({ type: 'src_test', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'rows', type: 'json', label: 'Rows', default: {} }] });
  P.registerRun('src_test', async (ctx) => (ctx.node.config.rows.list || []).map((x) => (x.json ? x : { json: x })), { dry: 'self' });
});

// ---------- Helpers ----------
const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges) => ({ v: 1, name: 'Biz', nodes, edges: edges.map(([from, to, fromPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}) })) });
const src = (list) => node('src', 'src_test', { rows: { list } });
const PEOPLE = [
  { Name: 'Ava Brooks', Email: 'ava@example.com', Plan: 'Gold' },
  { Name: 'Ben Ortiz', Email: 'ben@example.com', Plan: 'Silver' }
];
/** A fake app: what was sent, what was logged, what the person was asked (and how they answer). */
function fakeApp(answer = (req) => ({ files: [], approval: { decisions: Object.fromEntries(req.approve.rows.map((r) => [r.key, 'approve'])) } })) {
  const app = { emails: [], posts: [], logs: [], asks: [], fail: null };
  P.setOutbound({
    email: async (m) => {
      if (app.fail && app.fail(m)) throw new Error('Gmail said no');
      app.emails.push(m);
      return { id: `m${app.emails.length}` };
    },
    post: async (a) => {
      app.posts.push(a);
      return { status: 200 };
    },
    log: async (entries) => void app.logs.push(...entries)
  });
  app.host = {
    tabId: 't',
    folder: path.join(os.tmpdir(), 'kea-biz-out'),
    ask: async (req) => {
      app.asks.push(req);
      return answer(req);
    },
    opened() {},
    onStop() {}
  };
  return app;
}
const run = (flow, app, opts = {}) => P.executeFlow({ flow, execId: opts.execId || `e${Math.random()}`, trigger: 'manual', host: app.host, stopped: () => false, sleep: async () => {}, ...opts });

// ---------- The step types ----------
test('the business steps are declared with defaults, Advanced options, plain words, and ask before sending', () => {
  for (const type of ['email', 'slack', 'discord', 'teams', 'hookout', 'doctemplate']) {
    const s = P.specOf(type);
    assert.ok(s, type);
    const f = P.fieldsOf(s);
    for (const x of f) assert.ok('default' in x && x.label, `${type}.${x.key} has a default and a label`);
    const words = JSON.stringify([s.title, s.what, f.map((x) => [x.label, x.help, x.placeholder])]);
    assert.ok(!/KeaC|Claude/.test(words), `${type} never names the server or the AI vendor`);
    if (type === 'doctemplate') continue;
    assert.equal(s.cost, 'outside', `${type} reaches outside Kea, so the AI asks before a real run`);
    const ask = f.find((x) => x.key === 'askFirst');
    assert.ok(ask && ask.default === true && !ask.advanced, `${type}: “Ask me before it sends” is on by default and in plain sight`);
    assert.ok(f.some((x) => x.advanced), `${type} has an Advanced part`);
  }
  assert.equal(P.asksFirst({}), true, 'a step saved before the setting existed still asks');
  assert.equal(P.asksFirst({ askFirst: false }), false);
  assert.match(P.describeSpec(P.specOf('email')), /askFirst \(toggle; default true\)/, 'the AI sees the setting');
  // The Checkpoint gets an Approve mode with two outputs.
  const cp = P.specOf('checkpoint');
  assert.deepEqual(P.fieldsOf(cp).find((x) => x.key === 'mode').options.map((o) => o.value), ['done', 'approve']);
  assert.deepEqual(P.portsOf('checkpoint', { mode: 'approve' }).outputs.map((p) => p.id), ['approve', 'reject']);
  assert.deepEqual(P.portsOf('checkpoint', { mode: 'done' }).outputs.map((p) => p.id), ['out']);
  // The estimate (and so the AI's pipeline_run) lists the sending steps.
  const est = P.estimateRun(mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}' })], [['src', 'mail']]));
  assert.deepEqual(est.outside.map((o) => o.id), ['mail']);
});

test('addresses are read from commas, semicolons and lines, with names, and bad ones reported', () => {
  assert.deepEqual(P.parseAddresses('Ava <ava@x.org>, ben@y.com; ben@Y.com\ncara@z.net'), { valid: ['ava@x.org', 'ben@y.com', 'cara@z.net'], bad: [] });
  assert.deepEqual(P.parseAddresses('not-an-address, ok@x.io'), { valid: ['ok@x.io'], bad: ['not-an-address'] });
  assert.deepEqual(P.parseAddresses(''), { valid: [], bad: [] });
});

test('each chat service gets its own message format', () => {
  assert.deepEqual(P.chatPayload('slack', { message: 'Hi *team*' }), { text: 'Hi *team*' });
  const d = P.chatPayload('discord', { message: 'x'.repeat(2500), username: 'Kea bot' });
  assert.equal(d.content.length, 2000);
  assert.equal(d.username, 'Kea bot');
  assert.deepEqual(d.allowed_mentions, { parse: [] }, 'no @everyone from a pipeline');
  const t = P.chatPayload('teams', { message: 'Order 12 shipped', title: 'New order' });
  assert.equal(t.type, 'message');
  assert.equal(t.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  assert.deepEqual(t.attachments[0].content.body.map((b) => b.text), ['New order', 'Order 12 shipped']);
  assert.deepEqual(P.chatPayload('zapier', { message: '', item: { json: { a: 1, _approved: { x: 1 } }, text: 'hi', files: ['C:\\x\\f.pdf'] } }), { a: 1, text: 'hi', files: ['f.pdf'] }, 'Kea’s own marks never go out');
  assert.deepEqual(P.chatPayload('zapier', { message: '', body: 'custom', custom: '{"n": 1}' }), { n: 1 });
  assert.throws(() => P.chatPayload('zapier', { message: '', body: 'custom', custom: '{bad' }), /isn’t valid JSON/);
});

// ---------- Send email ----------
test('a test run sends nothing: it says “would send N emails” and gives the previews on', async () => {
  const app = fakeApp();
  const f = mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'Welcome, {{ $json.Name }}', body: 'Your plan: {{ $json.Plan }}' })], [['src', 'mail']]);
  const r = await run(f, app, { dry: true });
  assert.equal(r.status, 'done');
  assert.equal(app.emails.length, 0, 'nothing sent');
  assert.equal(app.asks.length, 0, 'a test run never stops to ask');
  assert.equal(app.logs.length, 0, 'and logs nothing');
  assert.match(r.nodes.mail.steps[0], /Test run: would send 2 emails \(nothing was sent\)/);
  assert.deepEqual(r.nodes.mail.items.map((i) => i.json.wouldSend.subject), ['Welcome, Ava Brooks', 'Welcome, Ben Ortiz']);
  assert.equal(r.nodes.mail.items[1].json.wouldSend.body, 'Your plan: Silver');
  assert.equal(r.nodes.mail.items[0].json.wouldSend.to, 'ava@example.com');
});

test('a real run asks first by default, with every email on the card, then sends one email per item', async () => {
  const app = fakeApp();
  const f = mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'Welcome, {{ $json.Name }}', body: 'Hi {{ $json.Name }}' })], [['src', 'mail']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.equal(app.asks.length, 1, 'one approval card for the step');
  const card = app.asks[0].approve;
  assert.equal(card.kind, 'email');
  assert.equal(card.each, true, 'they can be approved one by one');
  assert.equal(card.who.kind, 'runner', 'the person running it approves (org roles later)');
  assert.deepEqual(card.rows.map((x) => x.fields.find((f) => f.key === 'to').value), ['ava@example.com', 'ben@example.com']);
  assert.ok(card.rows.every((x) => x.fields.find((f) => f.key === 'body').editable), 'the body can be changed before sending');
  assert.deepEqual(app.emails.map((m) => [m.to, m.subject, m.body]), [
    [['ava@example.com'], 'Welcome, Ava Brooks', 'Hi Ava Brooks'],
    [['ben@example.com'], 'Welcome, Ben Ortiz', 'Hi Ben Ortiz']
  ]);
  assert.deepEqual(r.nodes.mail.items.map((i) => i.json.emailSent), [true, true]);
  assert.deepEqual(app.logs.map((l) => [l.kind, l.to, l.result, l.approved]), [
    ['email', 'ava@example.com', 'sent', 'you'],
    ['email', 'ben@example.com', 'sent', 'you']
  ]);
});

test('rejected emails aren’t sent; changes made on the card are what’s sent', async () => {
  const app = fakeApp((req) => ({ files: [], approval: { decisions: { 1: 'approve', 2: 'reject' }, edits: { 1: { subject: 'Changed subject', body: 'Changed body' } } } }));
  const f = mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'S', body: 'B' })], [['src', 'mail']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.deepEqual(app.emails.map((m) => [m.to[0], m.subject, m.body]), [['ava@example.com', 'Changed subject', 'Changed body']]);
  assert.deepEqual(r.nodes.mail.items.map((i) => [i.json.emailSent, !!i.json.emailRejected]), [
    [true, false],
    [false, true]
  ]);
  assert.deepEqual(app.logs.map((l) => l.result), ['sent', 'rejected']);
});

test('with approval turned off it sends without asking (and the log says so); one email for all; Cc and attachments', async () => {
  const app = fakeApp();
  const list = [{ json: { Name: 'Ava' }, files: ['C:\\in\\a.pdf'], text: 'Line A' }, { json: { Name: 'Ben' }, files: ['C:\\in\\b.pdf'], text: 'Line B' }];
  const f = mk([src(list), node('mail', 'email', { to: 'boss@example.com', cc: 'team@example.com', subject: 'Daily report', body: '{{ $text }}', each: false, attach: true, askFirst: false })], [['src', 'mail']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.equal(app.asks.length, 0);
  assert.equal(app.emails.length, 1);
  assert.deepEqual(app.emails[0].cc, ['team@example.com']);
  assert.equal(app.emails[0].body, 'Line A\n\nLine B');
  assert.deepEqual(app.emails[0].attachments, ['C:\\in\\a.pdf', 'C:\\in\\b.pdf']);
  assert.equal(app.logs[0].approved, 'not asked');
});

test('bad addresses and too many emails stop the step before anything is sent', async () => {
  const app = fakeApp();
  let r = await run(mk([src([{ Email: 'ava@example.com' }, { Email: 'nope' }]), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'x' })], [['src', 'mail']]), app);
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.mail.error, /Email 2: “nope” isn’t an email address/);
  r = await run(mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}', maxEmails: 1 })], [['src', 'mail']]), app);
  assert.match(r.nodes.mail.error, /would send 2 emails, more than its limit of 1/);
  assert.equal(app.emails.length + app.asks.length, 0);
});

test('a partial failure is reported on the items without failing the step (a retry can’t send twice); all failing fails it', async () => {
  const app = fakeApp();
  app.fail = (m) => m.to[0] === 'ben@example.com';
  const f = mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'x', askFirst: false, retries: 2 })], [['src', 'mail']]);
  let r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.equal(app.emails.length, 1, 'Ava’s email went once');
  assert.equal(r.nodes.mail.items[1].json.emailError, 'Gmail said no');
  assert.deepEqual(app.logs.map((l) => l.result), ['sent', 'failed']);
  app.fail = () => true;
  r = await run(f, app);
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.mail.error, /No email was sent: Gmail said no/);
});

// ---------- The Approve checkpoint ----------
test('Approve checkpoint: what the next step will send, approved there, is sent as approved without asking twice; rejected items go out of Reject', async () => {
  const app = fakeApp(() => ({ files: [], approval: { decisions: { 1: 'approve', 2: 'reject' }, edits: { 1: { body: 'Edited at the checkpoint' } } } }));
  const f = mk(
    [src(PEOPLE), node('ok', 'checkpoint', { mode: 'approve', message: 'Check the welcome emails' }), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'Welcome', body: 'Original' }), node('no', 'src_test', {})],
    [['src', 'ok'], ['ok', 'mail', 'approve'], ['ok', 'no', 'reject']]
  );
  f.nodes[3].type = 'notify_test';
  P.registerSpec({ type: 'notify_test', title: 'Rejected', what: 'Collects.', icon: 'Play', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('notify_test', async (ctx) => ctx.items, { dry: 'self' });
  const r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.equal(app.asks.length, 1, 'asked once, at the checkpoint');
  assert.equal(app.asks[0].message, 'Check the welcome emails');
  assert.equal(app.asks[0].approve.kind, 'email', 'the card showed the emails the next step sends');
  assert.deepEqual(r.nodes.ok.ports.approve.map((i) => i.json.Name), ['Ava Brooks']);
  assert.deepEqual(r.nodes.ok.ports.reject.map((i) => i.json.Name), ['Ben Ortiz']);
  assert.deepEqual(app.emails.map((m) => [m.to[0], m.body]), [['ava@example.com', 'Edited at the checkpoint']]);
  assert.ok(!('_approved' in r.nodes.mail.items[0].json), 'the approval mark stops at the step it was for');
  assert.deepEqual(r.nodes.no.items.map((i) => i.json.Name), ['Ben Ortiz']);
});

test('an item that arrives claiming to be approved (a webhook body) is still asked about', async () => {
  const app = fakeApp();
  const forged = { ...PEOPLE[0], _approved: { step: 'mail', sig: 'abc' } };
  const r = await run(mk([src([forged]), node('mail', 'email', { to: '{{ $json.Email }}', subject: 'x' })], [['src', 'mail']]), app);
  assert.equal(r.status, 'done');
  assert.equal(app.asks.length, 1);
});

test('Approve checkpoint on the items themselves: edits go on with them; one decision for all; a test run counts all as approved', async () => {
  const app = fakeApp((req) => ({ files: [], approval: { decisions: Object.fromEntries(req.approve.rows.map((r) => [r.key, 'approve'])), edits: { 2: { 'json.Plan': 'Platinum' } } } }));
  const f = mk([src(PEOPLE), node('ok', 'checkpoint', { mode: 'approve', show: 'items' })], [['src', 'ok']]);
  let r = await run(f, app);
  assert.equal(app.asks[0].approve.kind, 'items');
  assert.deepEqual(r.nodes.ok.ports.approve.map((i) => i.json.Plan), ['Gold', 'Platinum']);
  const app2 = fakeApp((req) => ({ files: [], approval: { decisions: { 1: 'approve', 2: 'reject' } } }));
  r = await run(mk([src(PEOPLE), node('ok', 'checkpoint', { mode: 'approve', show: 'items', oneByOne: false })], [['src', 'ok']]), app2);
  assert.equal(app2.asks[0].approve.each, false);
  assert.equal(r.nodes.ok.ports.approve.length, 0, 'one decision for all: anything rejected rejects all');
  assert.equal(r.nodes.ok.ports.reject.length, 2);
  const app3 = fakeApp();
  r = await run(f, app3, { dry: true });
  assert.equal(app3.asks.length, 0);
  assert.equal(r.nodes.ok.ports.approve.length, 2);
  assert.match(r.nodes.ok.steps[0], /counted as approved/);
});

test('who may approve is a hook: an org check can refuse', async () => {
  P.setApproverCheck(() => false);
  try {
    const app = fakeApp();
    const r = await run(mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}' })], [['src', 'mail']]), app);
    assert.equal(r.status, 'failed');
    assert.match(r.nodes.mail.error, /can’t approve/);
  } finally {
    P.setApproverCheck(null);
  }
});

// ---------- Chat posts ----------
test('Post to Slack / Discord / Teams and the webhook step: each asks first, formats for its service and logs only the connection name', async () => {
  const app = fakeApp();
  const f = mk(
    [src(PEOPLE), node('s', 'slack', { connection: 'Team Slack', message: 'New: {{ $json.Name }}', each: true }), node('d', 'discord', { connection: 'Shop Discord', message: '{{ $count }} sign-ups' }), node('t', 'teams', { connection: 'Sales', title: 'Sign-up', message: '{{ $json.Name }}' }), node('z', 'hookout', { connection: 'My Zap' })],
    [['src', 's'], ['src', 'd'], ['src', 't'], ['src', 'z']]
  );
  const r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.equal(app.asks.length, 4, 'every sending step asked');
  assert.deepEqual(app.posts.filter((p) => p.service === 'slack').map((p) => p.payload), [{ text: 'New: Ava Brooks' }, { text: 'New: Ben Ortiz' }]);
  assert.deepEqual(app.posts.find((p) => p.service === 'discord').payload.content, '2 sign-ups', 'one post for all by default');
  assert.equal(app.posts.find((p) => p.service === 'teams').payload.attachments[0].content.body[0].text, 'Sign-up');
  assert.deepEqual(app.posts.filter((p) => p.service === 'zapier').map((p) => p.payload.Email), ['ava@example.com', 'ben@example.com'], 'the webhook sends each item by default');
  assert.ok(app.logs.every((l) => !/https?:/.test(JSON.stringify(l))));
  assert.deepEqual([...new Set(app.logs.map((l) => l.to))].sort(), ['My Zap', 'Sales', 'Shop Discord', 'Team Slack']);
  // A test run: previews only.
  const app2 = fakeApp();
  const d = await run(f, app2, { dry: true });
  assert.equal(app2.posts.length, 0);
  assert.match(d.nodes.s.steps[0], /would send 2 posts to Team Slack/);
  assert.deepEqual(d.nodes.s.items[0].json.wouldPost, { to: 'Team Slack', payload: { text: 'New: Ava Brooks' } });
});

// ---------- Connections: the secret web address ----------
let server;
const hits = [];
let reply = 200;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ url: req.url, body: JSON.parse(body || '{}'), type: req.headers['content-type'] });
      res.writeHead(reply, { 'content-type': 'text/plain' });
      res.end(reply === 200 ? 'ok' : 'no_service');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
});
after(() => server?.close());

test('a secret web address is stored encrypted, shown only as a hint, used only for posting, and never in the file, the run or the log', async () => {
  const creds = require('../../../electron/core/connect/credentials.cjs')._test;
  const net = require('../../../electron/core/connect/net.cjs');
  const { makeOutbound } = require('../../../electron/core/connect/outbound.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-biz-creds-'));
  const file = path.join(dir, 'pipeline-credentials.bin');
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a), decryptString: (b) => Buffer.from(b).map((x) => x ^ 0x5a).toString('utf8') };
  const store = creds.makeStore({ file: () => file, safe });
  const SECRET = `http://127.0.0.1:${server.address().port}/services/T000/B000/s3cretTOKENabc`;
  const listed = store.set({ name: 'Team Slack', kind: 'address', secret: SECRET });
  assert.equal(listed.kind, 'address');
  assert.deepEqual(listed.allowedHosts, ['127.0.0.1'], 'its own host, set by itself');
  assert.ok(!listed.hint.includes('s3cret') && !JSON.stringify(store.list()).includes('s3cretTOKEN'), 'the list never shows the address');
  assert.ok(!fs.readFileSync(file).toString('utf8').includes('s3cret'), 'the file on disk is encrypted');
  assert.throws(() => store.use('Team Slack', '127.0.0.1'), /secret web address/, 'it can’t be used as a sign-in header');
  assert.equal(store.getCredential('Team Slack', '127.0.0.1'), null);
  assert.throws(() => store.set({ name: 'Plain', kind: 'address', secret: 'http://example.com/hook' }), /secure \(https\)/);
  assert.throws(() => store.address('Nope'), /no connection called/);
  // Kept when replaced without a new address.
  store.set({ id: listed.id, name: 'Team Slack', kind: 'address' });
  assert.equal(store.address('Team Slack').url, SECRET);
  // Posting through it, with the main process's sender and the safe fetcher.
  const sender = makeOutbound({ token: async () => 'x', gmail: async () => ({}), address: (n) => store.address(n), request: net.request });
  hits.length = 0;
  P.setOutbound({ email: async () => ({}), post: (a) => sender.post(a), log: async (e) => void logs.push(...e) });
  const logs = [];
  const app = { host: { tabId: 't', folder: os.tmpdir(), ask: async (req) => ({ files: [], approval: { decisions: Object.fromEntries(req.approve.rows.map((r) => [r.key, 'approve'])) } }), opened() {}, onStop() {} } };
  const f = mk([src(PEOPLE.slice(0, 1)), node('s', 'slack', { connection: 'Team Slack', message: 'Hello {{ $json.Name }}' })], [['src', 's']]);
  const r = await P.executeFlow({ flow: f, execId: 'e-secret', trigger: 'manual', host: app.host, stopped: () => false, sleep: async () => {} });
  assert.equal(r.status, 'done');
  assert.deepEqual(hits.map((h) => [h.url, h.body, h.type]), [['/services/T000/B000/s3cretTOKENabc', { text: 'Hello Ava Brooks' }, 'application/json']]);
  for (const where of [P.serializeFlow({ ...f, lastRun: { id: 'e', trigger: 'manual', status: r.status, startedAt: 1, nodes: r.nodes } }), JSON.stringify(logs), JSON.stringify(r.nodes)]) assert.ok(!where.includes('s3cret'), 'never in the pipeline file, the run log or the activity log');
  // A dead webhook: plain words, and still no address.
  reply = 404;
  const bad = await P.executeFlow({ flow: f, execId: 'e-404', trigger: 'manual', host: app.host, stopped: () => false, sleep: async () => {} });
  reply = 200;
  assert.equal(bad.status, 'failed');
  assert.match(bad.nodes.s.error, /wrong or was deleted/);
  assert.ok(!JSON.stringify(bad.nodes).includes('s3cret') && !JSON.stringify(logs).includes('s3cret'));
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- The email itself (main process) ----------
test('the email message: headers, Cc/Bcc/Reply-To, UTF-8 subject, attachments, and the 20 MB limit', async () => {
  const { _test, makeOutbound } = require('../../../electron/core/connect/outbound.cjs');
  const plain = _test.buildMessage({ to: ['ava@x.org'], cc: ['c@x.org'], bcc: ['b@x.org'], replyTo: 'r@x.org', subject: 'Héllo', body: 'Line 1\nLine 2', html: false }).toString();
  assert.match(plain, /^To: ava@x\.org\r\nCc: c@x\.org\r\nBcc: b@x\.org\r\nReply-To: r@x\.org\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(plain, /Content-Type: text\/plain; charset=UTF-8/);
  assert.ok(plain.includes(Buffer.from('Line 1\r\nLine 2').toString('base64')));
  assert.throws(() => _test.buildMessage({ to: ['nope'], subject: 'x' }), /To: “nope” isn’t an email address/);
  assert.throws(() => _test.buildMessage({ to: [], subject: 'x' }), /no one to send to/);
  const withFile = _test.buildMessage({ to: ['a@x.org'], subject: 'R', body: '<b>Hi</b>', html: true, files: [{ name: 'report.pdf', data: Buffer.from('%PDF-1.4') }] }).toString();
  assert.match(withFile, /Content-Type: multipart\/mixed; boundary="kea_/);
  assert.match(withFile, /Content-Type: text\/html; charset=UTF-8/);
  assert.match(withFile, /Content-Type: application\/pdf; name="report\.pdf"\r\nContent-Disposition: attachment; filename="report\.pdf"/);
  assert.ok(withFile.includes(Buffer.from('%PDF-1.4').toString('base64')));
  assert.throws(() => _test.readFiles(['a', 'b'], () => Buffer.alloc(11 * 1024 * 1024)), /bigger than 20 MB/);
  assert.throws(() => _test.readFiles(['C:\\nope\\gone.pdf'], () => { throw new Error('ENOENT'); }), /can’t find the file to attach: gone\.pdf/);
  // Sending goes to Gmail with a fresh token (a fake here: nothing real is sent).
  const sent = [];
  const o = makeOutbound({ token: async () => 'tok', gmail: async (raw, t) => (sent.push([raw.toString(), t]), { id: 'g1' }), address: () => ({}), request: async () => ({}), readFile: () => Buffer.from('data') });
  assert.deepEqual(await o.email({ to: ['a@x.org'], subject: 'S', body: 'B', attachments: ['C:\\f\\notes.txt'] }), { id: 'g1' });
  assert.equal(sent[0][1], 'tok');
  assert.match(sent[0][0], /filename="notes\.txt"/);
  assert.match(_test.serviceError(429, '', 'hooks.slack.com'), /Slack says too many posts/);
});

// ---------- Document from a template ----------
async function docx(paragraphsXml) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphsXml}</w:body></w:document>`);
  zip.file('word/header1.xml', '<w:hdr xmlns:w="x"><w:p><w:r><w:t>Invoice for {{Name}}</w:t></w:r></w:p></w:hdr>');
  return zip.generateAsync({ type: 'uint8array' });
}
const textOf = async (bytes, part = 'word/document.xml') => {
  const xml = await (await JSZip.loadAsync(bytes)).file(part).async('string');
  return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:br\/>/g)].map((m) => (m[1] === undefined ? '\n' : m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))).join('');
};

test('template filling: Word splits placeholders across runs; names match loosely; values are escaped; unfilled ones reported', async () => {
  const bytes = await docx('<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Dear {{Na</w:t></w:r><w:r><w:t>me}},</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Total: {{ order total }} for {{Address}} </w:t></w:r><w:r><w:t>{{Missing}}</w:t></w:r></w:p>');
  const item = { json: { Name: 'Ava & Co <Ltd>', 'Order total': 42.5, address: 'Line 1\nLine 2' } };
  const r = await P.fillDocx(bytes, item);
  assert.deepEqual(r.unfilled, ['Missing']);
  assert.deepEqual(r.filled.sort(), ['Address', 'Name', 'order total']);
  const text = await textOf(r.bytes);
  assert.equal(text, 'Dear Ava & Co <Ltd>,Total: 42.5 for Line 1\nLine 2 {{Missing}}');
  const xml = await (await JSZip.loadAsync(r.bytes)).file('word/document.xml').async('string');
  assert.match(xml, /<w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">Dear Ava &amp; Co &lt;Ltd&gt;<\/w:t><\/w:r><w:r><w:t xml:space="preserve">,<\/w:t>/, 'the value keeps the formatting of where it started, escaped');
  assert.equal(await textOf(r.bytes, 'word/header1.xml'), 'Invoice for Ava & Co <Ltd>', 'headers are filled too');
  const blank = await P.fillDocx(bytes, item, { missing: 'blank' });
  assert.ok(!(await textOf(blank.bytes)).includes('{{'));
  await assert.rejects(P.fillDocx(new Uint8Array([1, 2, 3]), item), /isn’t a Word document/);
  // Text and HTML templates.
  assert.deepEqual(P.fillText('Hi {{name}}, {{text}} on {{today}}', { json: { Name: 'Ben' }, text: 'thanks' }, { now: new Date(2026, 11, 4) }).text, 'Hi Ben, thanks on 2026-12-04');
  const h = await P.fillTemplate('t.html', new TextEncoder().encode('<p>{{Name}}</p>'), item);
  assert.equal(new TextDecoder().decode(h.bytes), '<p>Ava &amp; Co &lt;Ltd&gt;</p>');
  assert.equal(P.lookup({ json: { customer: { city: 'Oslo' } } }, 'customer.city'), 'Oslo');
});

test('Document from a template saves one document per item, named from a pattern, with an optional PDF, and lists unfilled placeholders', async () => {
  const bytes = await docx('<w:p><w:r><w:t>Hello {{Name}}, plan {{Plan}}, ref {{Ref}}</w:t></w:r></w:p>');
  const written = new Map([['C:\\t\\Welcome.docx', bytes]]);
  const pdfs = [];
  P.setDocFiles({ read: async (p) => written.get(p), exists: async (p) => written.has(p), write: async (p, b) => void written.set(p, b), pdf: async (p) => (pdfs.push(p), new TextEncoder().encode('%PDF')) });
  const app = fakeApp();
  const list = [...PEOPLE, { Name: 'Ava Brooks', Plan: 'Bronze' }];
  const f = mk([src(list), node('doc', 'doctemplate', { template: 'C:\\t\\Welcome.docx', name: '{{ $json.Name }} welcome', folder: 'C:\\out', pdf: true })], [['src', 'doc']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done', r.nodes.doc.error);
  assert.deepEqual(r.nodes.doc.items.map((i) => i.json.name), ['Ava Brooks welcome.docx', 'Ben Ortiz welcome.docx', 'Ava Brooks welcome (2).docx']);
  assert.deepEqual(r.nodes.doc.items[0].files, ['C:\\out\\Ava Brooks welcome.docx', 'C:\\out\\Ava Brooks welcome.pdf']);
  assert.deepEqual(pdfs.length, 3);
  assert.equal(await textOf(written.get('C:\\out\\Ben Ortiz welcome.docx')), 'Hello Ben Ortiz, plan Silver, ref {{Ref}}');
  assert.deepEqual(r.nodes.doc.items[0].json.unfilled, ['Ref']);
  assert.ok(r.nodes.doc.steps.some((s) => /left unfilled: \{\{Ref\}\}/.test(s)));
  assert.match(r.nodes.doc.steps.at(-1), /Placeholders with no value in 3 documents: \{\{Ref\}\}/);
  // "Stop the step" for a missing value.
  const r2 = await run(mk([src(PEOPLE), node('doc', 'doctemplate', { template: 'C:\\t\\Welcome.docx', folder: 'C:\\out', missing: 'fail' })], [['src', 'doc']]), app);
  assert.equal(r2.status, 'failed');
  assert.match(r2.nodes.doc.error, /no value for \{\{Ref\}\}/);
  // A test run writes only into its scratch folder.
  const r3 = await run(f, app, { dry: true });
  assert.ok(r3.nodes.doc.items.every((i) => i.json.path.startsWith(app.host.folder)));
});

// ---------- "When this pipeline fails, tell me" ----------
test('failure notices: on for triggered runs by default, off for your own runs unless asked, never for test runs; the setting survives the file', async () => {
  const f = mk([src(PEOPLE), node('mail', 'email', { to: '{{ $json.Email }}' })], [['src', 'mail']]);
  const exec = { status: 'failed', trigger: 'a webhook call', nodes: { src: { status: 'done', items: [] }, mail: { status: 'failed', items: [], error: 'Gmail said no' } } };
  const n = P.failureNotice(f, exec, true, 'Welcome');
  assert.deepEqual(n, { title: 'Welcome failed', message: '“mail” failed: Gmail said no', stepId: 'mail', step: 'mail', error: 'Gmail said no' });
  assert.equal(P.failureNotice(f, exec, false), null, 'your own runs: you’re watching');
  assert.equal(P.failureNotice(f, { ...exec, dry: true }, true), null);
  assert.equal(P.failureNotice(f, { ...exec, status: 'done' }, true), null);
  assert.equal(P.failureNotice({ ...f, settings: { failAlert: { off: true } } }, exec, true), null);
  assert.ok(P.failureNotice({ ...f, settings: { failAlert: { manual: true } } }, exec, false));
  assert.match(P.fixPrompt(n), /The step “mail” \(mail\) failed with: Gmail said no/);
  assert.match(P.noticeText(n), /Welcome failed/);
  const again = P.parseFlow(P.serializeFlow({ ...f, settings: { folder: 'C:\\x', failAlert: { manual: true, email: 'me@x.org', chat: { type: 'slack', connection: 'Team Slack' }, junk: 1 } } }));
  assert.deepEqual(again.settings, { folder: 'C:\\x', failAlert: { manual: true, email: 'me@x.org', chat: { type: 'slack', connection: 'Team Slack' } } });
  const noUrl = P.parseFlow(P.serializeFlow({ ...f, settings: { failAlert: { chat: { type: 'slack', connection: 'https://hooks.slack.com/services/x' } } } }));
  assert.equal(noUrl.settings?.failAlert, undefined, 'a web address pasted where a connection name goes is never kept in the file');
});

// ---------- The activity log ----------
test('the activity log: kept capped, never holds an address, exports as CSV', () => {
  const e = (i, extra = {}) => ({ at: `2026-12-04T10:00:0${i}Z`, run: 'r1', step: 'Send email', kind: 'email', to: `p${i}@x.org`, what: `Subject ${i}`, result: 'sent', approved: 'you', ...extra });
  let text = P.appendActivity('', [e(1), e(2)]);
  text = P.appendActivity(text, [e(3), { bogus: true }, e(4, { kind: 'http', to: 'https://api.shop.com/orders?key=SECRET', what: 'POST https://api.shop.com/orders?key=SECRET', detail: 'see https://x.io/a?b=SECRET' })], 3);
  const list = P.parseActivity(text);
  assert.deepEqual(list.map((x) => x.to), ['p2@x.org', 'p3@x.org', 'api.shop.com/…']);
  assert.ok(!text.includes('SECRET'), 'addresses lose their path and query');
  const csv = P.activityCsv([e(1, { what: '=HYPERLINK("x")', result: 'rejected' })]);
  assert.match(csv, /^When,Step,What it did,To,Subject or details,Result,Approved,Notes,Run\r\n/);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/, 'a formula is kept as text');
  assert.match(csv, /Not sent \(you rejected it\)/);
  assert.equal(P.activityPathOf('C:\\p\\Leads.keaflow'), 'C:\\p\\Leads.keaactivity');
});

// ---------- "Ask me before it sends" on HTTP writes ----------
test('HTTP requests that write ask first (GET doesn’t); rejected requests aren’t sent', async () => {
  const sent = [];
  P.registerSpec({ type: 'http', title: 'HTTP request', what: 'x', icon: 'Globe', category: 'web', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'method', type: 'select', label: 'Method', default: 'GET', options: ['GET', 'POST'].map((v) => ({ value: v, label: v })) }, { key: 'url', type: 'text', label: 'Address', default: '', expressions: true }, { key: 'body', type: 'longtext', label: 'Body', default: '', expressions: true }, { key: 'bodyType', type: 'select', label: 'Body', default: 'json', options: [{ value: 'json', label: 'JSON' }] }, { key: 'each', type: 'toggle', label: 'Each', default: false }] });
  P.registerRun('http', async (ctx) => {
    for (const it of ctx.config.each ? ctx.items : [null]) sent.push(it ? it.json.Email : ctx.config.url);
    return [{ json: { ok: true } }];
  });
  P.guardHttp();
  assert.ok(P.fieldsOf(P.specOf('http')).some((x) => x.key === 'askFirst' && x.default === true), 'the HTTP step got the setting');
  const app = fakeApp((req) => ({ files: [], approval: { decisions: { 1: 'reject', 2: 'approve' } } }));
  const f = mk([src(PEOPLE), node('h', 'http', { method: 'POST', url: 'https://api.example.com/people/{{ $json.Email }}', body: '{"plan":"{{ $json.Plan }}"}', each: true })], [['src', 'h']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done');
  assert.equal(app.asks[0].approve.kind, 'http');
  assert.equal(app.asks[0].approve.rows[0].fields[0].value, 'https://api.example.com/people/ava@example.com');
  assert.deepEqual(sent, ['ben@example.com']);
  assert.deepEqual(app.logs.map((l) => [l.kind, l.to, l.result]), [['http', 'api.example.com', 'rejected'], ['http', 'api.example.com', 'sent']]);
  const app2 = fakeApp();
  await run(mk([src(PEOPLE), node('h', 'http', { method: 'GET', url: 'https://api.example.com/x' })], [['src', 'h']]), app2);
  assert.equal(app2.asks.length, 0, 'reading doesn’t ask');
});
