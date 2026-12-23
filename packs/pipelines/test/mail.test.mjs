// Pipelines, email in and out (Kea 0.139): the "New email" trigger's rules (electron/core/jobs/mailTrigger.cjs), the
// Gmail reply in the main process (electron/core/connect/outbound.cjs), "Reply to the email" at run time
// (packs/pipelines/lib/nodes/mail.ts), the "Answer emails and do what they ask" template and the picker groups.
// Gmail and Outlook are fixtures shaped like their APIs' answers, sending is a fake: nothing goes on the network, no
// real account is used and nothing is sent.
//   node --test packs/pipelines/test/mail.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from './stubBundle.mjs';

const require = createRequire(import.meta.url);
const MT = require('../../../electron/core/jobs/mailTrigger.cjs');
const OB = require('../../../electron/core/connect/outbound.cjs');
let P;
before(async () => {
  P = await bundleWith(
    "export * from './pure'; export * from './specs'; export * from './graph'; export * from './approval'; export * from './mailSpecs'; export * from './pickerGroups'; export * from './templatesBiz'; export * from './nodes/send'; export * from './nodes/apps'; export * from './nodes/mail'; export { pipelineTools, PIPELINE_GUIDE, PIPELINE_GUIDE_FULL, howto } from './aiTools'; export { AUTO_TRIGGERS } from './triggerSpecs';",
    {
      'src/store': 'export const useTabs = { getState: () => ({ tabs: [{ id: "t", path: "C:/x/Mail.keaflow" }] }) }; export const toast = () => {}; export const editorRegistry = new Map(); export const useSettings = { getState: () => ({}) };',
      'src/lib/api': 'export const api = { pipelineTriggers: { sample: async () => globalThis.__mailSample || null } };'
    }
  );
  P.registerSpec({ type: 'src_test', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'rows', type: 'json', label: 'Rows', default: {} }] });
  P.registerRun('src_test', async (ctx) => ctx.node.config.rows.list || [], { dry: 'self' });
});

// ---------- Fixtures ----------
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const SINCE = Date.parse('2026-12-05T10:00:00Z');
function gmailMsg(id, { from = '"Ava Brooks" <ava@example.com>', subject = 'Birthday party?', body = 'Hi! Do you do parties?', labels = ['INBOX', 'UNREAD'], at = SINCE + 60_000, headers = [], html = null } = {}) {
  const h = [
    { name: 'From', value: from },
    { name: 'To', value: 'Shop <me@example.com>, "Brooks, Ben" <ben@example.com>' },
    { name: 'Cc', value: 'cara@example.com' },
    { name: 'Subject', value: subject },
    { name: 'Message-ID', value: `<${id}@mail.example.com>` },
    { name: 'References', value: '<older1@x.com> <older2@x.com>' },
    ...headers
  ];
  const parts = html ? [{ mimeType: 'text/html', body: { data: b64url(html) } }] : [{ mimeType: 'text/plain', body: { data: b64url(body) } }, { mimeType: 'text/html', body: { data: b64url(`<p>${body}</p>`) } }];
  return { id, threadId: `t-${id}`, labelIds: labels, internalDate: String(at), payload: { mimeType: 'multipart/alternative', headers: h, parts } };
}
/** A fake Gmail API: the messages it has, and every URL asked for. */
function fakeGmail(messages, self = 'me@example.com') {
  const asked = [];
  const fetchJson = async (url, init) => {
    asked.push({ url, init });
    const u = new URL(url);
    if (u.pathname.endsWith('/profile')) return { emailAddress: self };
    if (u.pathname.endsWith('/labels')) return { labels: [{ id: 'Label_7', name: 'Orders', type: 'user' }, { id: 'INBOX', name: 'INBOX', type: 'system' }] };
    if (/\/messages$/.test(u.pathname)) return { messages: [...messages].reverse().map((m) => ({ id: m.id, threadId: m.threadId })) };
    const id = decodeURIComponent(u.pathname.split('/messages/')[1].split('/')[0]);
    if (/\/modify$/.test(u.pathname)) return { id };
    const m = messages.find((x) => x.id === id);
    if (!m) throw Object.assign(new Error('not found'), { status: 404 });
    return m;
  };
  return { fetchJson, asked };
}

// ---------- The trigger: items ----------
test('a Gmail email becomes one item with every value, plain text, size-capped', async () => {
  const long = `Hello there. ${'word '.repeat(5000)}`;
  const g = fakeGmail([gmailMsg('m1', { labels: ['INBOX', 'UNREAD', 'Label_7'] }), gmailMsg('m2', { body: long })]);
  const r = await MT.pollGmail(g.fetchJson, { mail: { since: SINCE, mailbox: 'gmail' } }, { maxChars: 1000 }, new Date(SINCE + 120_000));
  assert.equal(r.items.length, 2);
  const [a, b] = r.items;
  assert.equal(a.key, 'mail:gmail:m1');
  assert.deepEqual(
    { ...a.item.json },
    {
      mailbox: 'gmail',
      from: 'ava@example.com',
      fromName: 'Ava Brooks',
      to: 'Shop <me@example.com>, "Brooks, Ben" <ben@example.com>',
      cc: 'cara@example.com',
      replyTo: '',
      subject: 'Birthday party?',
      date: new Date(SINCE + 60_000).toISOString(),
      messageId: 'm1',
      threadId: 't-m1',
      rfcMessageId: '<m1@mail.example.com>',
      references: '<older1@x.com> <older2@x.com>',
      labels: ['INBOX', 'UNREAD', 'Orders'],
      unread: true,
      myAddress: 'me@example.com'
    }
  );
  assert.equal(a.item.text, 'Hi! Do you do parties?', 'the text/plain part, not the HTML');
  assert.ok(b.item.text.length <= 1001, `capped (${b.item.text.length})`);
  assert.equal(b.item.json.textCut, true);
  assert.ok(b.item.text.endsWith('…'));
  // An HTML-only email is turned into text; encoded subjects are decoded.
  const h = MT.gmailItem(gmailMsg('m3', { html: '<div>Line one<br>Line &amp; two</div><style>p{}</style>', subject: '=?UTF-8?B?Q2Fmw6k=?=' }), { cfg: {} });
  assert.equal(h.item.text, 'Line one\nLine & two');
  assert.equal(h.item.json.subject, 'Café');
});

test('the quoted earlier messages are left out by default (Advanced can keep them)', () => {
  const body = 'Yes, Saturday works.\n\nOn Fri, Dec 4, 2026 at 9:00 AM Shop <me@example.com> wrote:\n> Does Saturday work?\n> Thanks';
  assert.equal(MT.gmailItem(gmailMsg('q1', { body }), { cfg: {} }).item.text, 'Yes, Saturday works.');
  assert.match(MT.gmailItem(gmailMsg('q2', { body }), { cfg: { quoted: false } }).item.text, /Does Saturday work/);
  assert.equal(MT.withoutQuoted('Thanks!\n\n-----Original Message-----\nFrom: x'), 'Thanks!');
  assert.equal(MT.withoutQuoted('Sure.\nFrom: Shop <me@example.com>\nSent: Friday\nSubject: x'), 'Sure.');
});

test('an Outlook message becomes the same item shape (uniqueBody, conversation id, the connection)', async () => {
  const msg = {
    id: 'AAMk1',
    conversationId: 'conv-1',
    internetMessageId: '<o1@outlook.com>',
    subject: 'Meeting next week?',
    from: { emailAddress: { name: 'Ben Ortiz', address: 'ben@example.com' } },
    toRecipients: [{ emailAddress: { name: 'Me', address: 'me@example.com' } }],
    ccRecipients: [],
    replyTo: [],
    receivedDateTime: new Date(SINCE + 5000).toISOString(),
    body: { contentType: 'text', content: 'Can we meet Tuesday at 2?\n\nFrom: Me\nSent: Monday\nOld stuff' },
    uniqueBody: { contentType: 'text', content: 'Can we meet Tuesday at 2?' },
    categories: ['Clients'],
    isRead: false,
    isDraft: false,
    internetMessageHeaders: [{ name: 'References', value: '<a@b>' }]
  };
  const asked = [];
  const fetchJson = async (url, init) => {
    asked.push({ url, init });
    if (/\/me\?/.test(url)) return { mail: 'me@example.com' };
    return { value: [msg] };
  };
  const r = await MT.pollOutlook(fetchJson, { mail: { since: SINCE, mailbox: 'outlook' } }, { connection: 'Work Outlook', folder: 'inbox' });
  assert.equal(r.items.length, 1);
  const it = r.items[0].item;
  assert.equal(r.items[0].key, 'mail:outlook:AAMk1');
  assert.equal(it.text, 'Can we meet Tuesday at 2?');
  assert.deepEqual([it.json.mailbox, it.json.from, it.json.fromName, it.json.threadId, it.json.rfcMessageId, it.json.connection, it.json.unread, it.json.labels[0]], ['outlook', 'ben@example.com', 'Ben Ortiz', 'conv-1', '<o1@outlook.com>', 'Work Outlook', true, 'Clients']);
  const list = asked.find((a) => /mailFolders/.test(a.url));
  assert.match(decodeURIComponent(list.url), /receivedDateTime ge 2026-12-05T10:00:00Z and isDraft eq false/);
  assert.equal(list.init.headers.Prefer, 'outlook.body-content-type="text"', 'asks for plain text bodies');
});

// ---------- The trigger: never twice, never its own mail ----------
test('dedupe: each email once, across polls, by message id; skipped ones are never fetched again', async () => {
  const msgs = [gmailMsg('d1'), gmailMsg('d2'), gmailMsg('own', { from: 'Me <ME@example.com>' })];
  const g = fakeGmail(msgs);
  let st = { mail: { since: SINCE, mailbox: 'gmail' }, keys: [] };
  const r1 = await MT.pollGmail(g.fetchJson, st, {}, new Date(SINCE + 120_000));
  assert.deepEqual(r1.items.map((x) => x.key), ['mail:gmail:d1', 'mail:gmail:d2']);
  // (What the trigger service keeps: fire() remembers each key; the poll's own state is saved as it is.)
  st = { ...r1.state, keys: r1.items.map((x) => x.key) };
  const saved = JSON.parse(JSON.stringify(st));
  g.asked.length = 0;
  const r2 = await MT.pollGmail(g.fetchJson, saved, {}, new Date(SINCE + 240_000));
  assert.deepEqual(r2.items, [], 'nothing runs twice, even after the state was saved and read back');
  assert.ok(!g.asked.some((a) => /\/messages\/(d1|d2|own)\?/.test(a.url)), 'emails already seen are not fetched in full again');
  // A new one comes in: only it runs.
  msgs.push(gmailMsg('d3'));
  const r3 = await MT.pollGmail(g.fetchJson, saved, {}, new Date(SINCE + 360_000));
  assert.deepEqual(r3.items.map((x) => x.key), ['mail:gmail:d3']);
});

test('mail this mailbox or Kea sent, drafts, automatic mail and mail from before it was on never start it', () => {
  const o = { self: 'me@example.com', sinceMs: SINCE, cfg: {} };
  assert.equal(MT.gmailItem(gmailMsg('a', { labels: ['SENT'] }), o).skip, 'sent or draft');
  assert.equal(MT.gmailItem(gmailMsg('b', { labels: ['DRAFT'] }), o).skip, 'sent or draft');
  assert.equal(MT.gmailItem(gmailMsg('c', { from: 'me@example.com' }), o).skip, 'from this mailbox');
  assert.equal(MT.gmailItem(gmailMsg('d', { headers: [{ name: 'X-Kea-Sent', value: 'pipeline reply' }] }), o).skip, 'sent by Kea', 'Kea’s own replies carry X-Kea-Sent');
  assert.equal(MT.gmailItem(gmailMsg('e', { at: SINCE - 3600_000 }), o).skip, 'older');
  assert.equal(MT.gmailItem(gmailMsg('f', { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] }), o).skip, 'automatic');
  assert.equal(MT.gmailItem(gmailMsg('g', { from: 'mailer-daemon@googlemail.com' }), o).skip, 'automatic');
  assert.equal(MT.gmailItem(gmailMsg('h', { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] }), { ...o, cfg: { skipAuto: false } }).skip, undefined, 'Advanced can let automatic mail through');
  assert.equal(MT.gmailItem(gmailMsg('i'), { ...o, cfg: { subject: 'invoice' } }).skip, 'filter');
  assert.equal(MT.outlookItem({ id: 'x', isDraft: true, from: { emailAddress: { address: 'a@b.co' } } }, o).skip, 'sent or draft');
  assert.equal(MT.outlookItem({ id: 'y', from: { emailAddress: { address: 'Me@Example.com' } }, receivedDateTime: new Date(SINCE).toISOString() }, o).skip, 'from this mailbox');
  // The search itself already leaves them out.
  const q = MT.gmailQuery({ from: 'orders@shop.com', subject: 'New order', label: 'Clients VIP', unread: true }, SINCE);
  for (const part of ['label:clients-vip', 'from:orders@shop.com', 'subject:(New order)', 'is:unread', `after:${SINCE / 1000}`, '-from:me', '-in:sent', '-in:drafts']) assert.ok(q.includes(part), `${part} in ${q}`);
  assert.match(MT.gmailQuery({}, SINCE), /^in:inbox /);
});

test('the first poll starts from now (or the last day under Advanced); errors are in plain words', async () => {
  const now = new Date(SINCE);
  const g = fakeGmail([]);
  const r = await MT.pollGmail(g.fetchJson, {}, {}, now);
  assert.equal(r.state.mail.since, SINCE);
  assert.equal(r.state.mail.self, 'me@example.com');
  const r2 = await MT.pollGmail(g.fetchJson, {}, { start: 'day' }, now);
  assert.equal(r2.state.mail.since, SINCE - 24 * 3600_000);
  assert.match(MT.mailProblem({ code: 'NO_READ' }, 'gmail').text, /Allow Kea to read Gmail/);
  assert.equal(MT.mailProblem({ status: 429 }, 'gmail').backoff, true);
  assert.match(MT.mailProblem({ status: 403 }, 'outlook').text, /Sign in to the Microsoft 365 connection again/);
  for (const e of [{ status: 401 }, { status: 403 }, { code: 'API_OFF' }]) assert.ok(!/KeaC|Claude|token/i.test(MT.mailProblem(e, 'gmail').text));
});

// ---------- The reply: threading ----------
const EMAIL = { mailbox: 'gmail', messageId: 'm1', threadId: 't-m1', rfcMessageId: '<m1@mail.example.com>', references: '<older1@x.com> <older2@x.com>', from: 'ava@example.com', fromName: 'Ava Brooks', to: 'Shop <me@example.com>, "Brooks, Ben" <ben@example.com>', cc: 'cara@example.com', replyTo: '', subject: 'Birthday party?', myAddress: 'me@example.com', connection: '' };

test('a reply goes to the sender in the same thread: Re:, In-Reply-To, References; reply-all leaves out your own address', () => {
  const p = P.replyPlan(EMAIL, { body: 'Yes we do!' });
  assert.deepEqual(p.to, ['ava@example.com']);
  assert.deepEqual(p.cc, []);
  assert.equal(p.subject, 'Re: Birthday party?');
  assert.equal(p.threadId, 't-m1');
  assert.equal(p.inReplyTo, '<m1@mail.example.com>');
  assert.equal(p.references, '<older1@x.com> <older2@x.com> <m1@mail.example.com>');
  assert.equal(P.replyPlan({ ...EMAIL, subject: 'RE: Birthday party?' }, { body: 'x' }).subject, 'RE: Birthday party?', 'never Re: Re:');
  const all = P.replyPlan(EMAIL, { body: 'x', replyAll: true, cc: 'boss@example.com, ava@example.com' });
  assert.deepEqual(all.to, ['ava@example.com']);
  assert.deepEqual(all.cc, ['ben@example.com', 'cara@example.com', 'boss@example.com'], 'everyone else once; never me@example.com, never the sender twice');
  assert.deepEqual(P.replyPlan({ ...EMAIL, replyTo: 'Help desk <help@example.com>' }, { body: 'x' }).to, ['help@example.com'], 'Reply-To wins');
  assert.throws(() => P.replyPlan({ ...EMAIL, from: 'me@example.com' }, { body: 'x' }), /your own/);
});

test('the Gmail reply in the main process: threadId, In-Reply-To, References and X-Kea-Sent; a draft needs permission', async () => {
  const calls = [];
  const make = (canModify) =>
    OB.makeOutbound({ token: async () => 'fake-token', gmail: async () => ({}), address: () => null, request: async () => null, readFile: () => Buffer.alloc(0), canModify: () => canModify, gmailApi: async (method, p, body) => (calls.push({ method, p, body }), p === '/drafts' ? { id: 'd1', message: { id: 'r1' } } : { id: 'r1' }) });
  const plan = P.replyPlan(EMAIL, { body: 'Yes we do!\nSee you.' });
  const r = await make(false).reply({ ...plan, markRead: true });
  assert.equal(r.id, 'r1');
  assert.match(r.markReadError, /isn’t allowed/, 'marking read without permission is said, not silently skipped');
  assert.equal(calls.length, 1, 'only the send (no modify without permission)');
  assert.equal(calls[0].p, '/messages/send');
  assert.equal(calls[0].body.threadId, 't-m1');
  const raw = Buffer.from(calls[0].body.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.match(raw, /^To: ava@example\.com\r\n/m);
  assert.match(raw, /^Subject: Re: Birthday party\?\r\n/m);
  assert.match(raw, /^In-Reply-To: <m1@mail\.example\.com>\r\n/m);
  assert.match(raw, /^References: <older1@x\.com> <older2@x\.com> <m1@mail\.example\.com>\r\n/m);
  assert.match(raw, /^X-Kea-Sent: pipeline reply\r\n/m);
  // A header can't be smuggled in through the subject or the ids.
  const evil = OB._test.buildMessage({ to: 'a@b.co', subject: 'Hi\r\nBcc: x@y.z', body: '', inReplyTo: 'junk\r\nBcc: x@y.z <ok@id>', headers: { 'Bad Header': 'x', 'X-Ok': 'v\r\nBcc: q@r.s' } }).toString('utf8');
  assert.ok(!/^Bcc:/m.test(evil), evil);
  assert.match(evil, /^In-Reply-To: <ok@id>\r\n/m);
  // Drafts: refused without the permission, before anything is sent; with it, saved in the thread.
  calls.length = 0;
  await assert.rejects(make(false).reply({ ...plan, draft: true }), /isn’t allowed to save Gmail drafts/);
  assert.equal(calls.length, 0);
  const d = await make(true).reply({ ...plan, draft: true, markRead: true });
  assert.deepEqual(d, { id: 'r1', draft: true });
  assert.deepEqual(calls.map((c) => c.p), ['/drafts', '/messages/m1/modify']);
  assert.equal(calls[0].body.message.threadId, 't-m1');
  assert.deepEqual(calls[1].body, { removeLabelIds: ['UNREAD'] });
});

// ---------- The reply step at run time ----------
const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges) => ({ v: 1, name: 'Mail', nodes, edges: edges.map(([from, to]) => ({ from, to })) });
const emailItem = (over = {}) => ({ json: { ...EMAIL, labels: ['INBOX'], date: '2026-12-05T10:01:00Z', unread: true, ...over }, text: 'Do you do parties?' });
function fakeApp(answer) {
  const app = { gmail: [], web: [], logs: [], asks: [] };
  P.setMailReply(async (a) => (app.gmail.push(a), { id: `r${app.gmail.length}` }));
  P.setAppWeb(async (op, args) => (app.web.push({ op, args }), { items: [{ json: { id: 'o1' } }] }));
  P.setOutbound({ email: async () => ({}), post: async () => ({ status: 200 }), log: async (entries) => void app.logs.push(...entries) });
  app.host = { tabId: 't', folder: path.join(os.tmpdir(), 'kea-mail-out'), ask: async (req) => (app.asks.push(req), answer ? answer(req) : { files: [], approval: { decisions: Object.fromEntries(req.approve.rows.map((r) => [r.key, 'approve'])) } }), opened() {}, onStop() {} };
  return app;
}
const run = (flow, app, opts = {}) => P.executeFlow({ flow, execId: `e${Math.random()}`, trigger: 'manual', host: app.host, stopped: () => false, sleep: async () => {}, ...opts });

test('a test run never sends: it says what it would reply', async () => {
  const app = fakeApp();
  const f = mk([node('src', 'src_test', { rows: { list: [emailItem()] } }), node('reply', 'email-reply', { body: 'Hi {{ $json.fromName }}, yes!' })], [['src', 'reply']]);
  const r = await run(f, app, { dry: true });
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.reply));
  assert.equal(app.gmail.length + app.web.length, 0, 'nothing sent');
  assert.equal(app.asks.length, 0, 'nobody asked');
  assert.equal(app.logs.length, 0, 'a test run logs nothing');
  const w = r.nodes.reply.items[0].json.wouldReply;
  assert.deepEqual(w, { to: 'ava@example.com', subject: 'Re: Birthday party?', body: 'Hi Ava Brooks, yes!', draft: false });
});

test('a real run asks first, sends the approved (edited) reply in the thread, logs it; rejected ones are not sent', async () => {
  const app = fakeApp((req) => ({ files: [], approval: { decisions: { 1: 'approve' }, edits: { 1: { body: 'Edited reply' } } } }));
  const f = mk([node('src', 'src_test', { rows: { list: [emailItem()] } }), node('reply', 'email-reply', { body: 'Draft text' })], [['src', 'reply']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.reply));
  assert.equal(app.asks.length, 1);
  assert.equal(app.asks[0].approve.kind, 'email');
  assert.equal(app.gmail.length, 1);
  assert.deepEqual({ to: app.gmail[0].to, threadId: app.gmail[0].threadId, inReplyTo: app.gmail[0].inReplyTo, draft: app.gmail[0].draft }, { to: ['ava@example.com'], threadId: 't-m1', inReplyTo: '<m1@mail.example.com>', draft: false });
  assert.equal(app.gmail[0].body, 'Edited reply', 'the person’s edit is what goes out');
  assert.equal(r.nodes.reply.items[0].json.replied, true);
  assert.equal(app.logs[0].result, 'sent');
  const app2 = fakeApp((req) => ({ files: [], approval: { decisions: { 1: 'reject' } } }));
  const r2 = await run(f, app2);
  assert.equal(app2.gmail.length, 0);
  assert.equal(r2.nodes.reply.items[0].json.replyRejected, true);
});

test('the reply finds the email after AI steps, keeps a draft without asking, answers Outlook through its reply endpoint, and never answers the example', async () => {
  // The item lost the email's values (a step that only gives text): the New email step's output is used.
  P.registerSpec({ type: 'textonly_test', title: 'Text only', what: 'x', icon: 'Play', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('textonly_test', async () => [{ json: {}, text: 'Written reply' }], { dry: 'self' });
  globalThis.__mailSample = [emailItem({ mailbox: 'outlook', messageId: 'AAMk1', connection: 'Work Outlook' })];
  const app = fakeApp();
  const f = mk([node('n1', 'email-new', { mailbox: 'outlook', connection: 'Work Outlook' }), node('w', 'textonly_test'), node('reply', 'email-reply', { draft: true, replyAll: true })], [['n1', 'w'], ['w', 'reply']]);
  const r = await run(f, app);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.reply));
  assert.equal(app.asks.length, 0, 'a draft waits in the mailbox for the person, so it doesn’t ask');
  assert.equal(app.web.length, 1);
  const call = app.web[0].args;
  assert.equal(call.url, 'https://graph.microsoft.com/v1.0/me/messages/AAMk1/createReplyAll');
  assert.equal(call.credential, 'Work Outlook');
  assert.deepEqual(JSON.parse(call.body).comment, 'Written reply');
  assert.equal(r.nodes.reply.items[0].json.replyDraft, true);
  // Run pressed before any email came in: the example email is never answered for real.
  globalThis.__mailSample = null;
  const app2 = fakeApp();
  const r2 = await run(mk([node('n1', 'email-new'), node('reply', 'email-reply')], [['n1', 'reply']]), app2);
  assert.equal(r2.status, 'done');
  assert.equal(r2.nodes.n1.items[0].json.example, true);
  assert.equal(app2.gmail.length + app2.web.length + app2.asks.length, 0);
  // With no New email step at all, it says so plainly.
  const r3 = await run(mk([node('src', 'src_test', { rows: { list: [{ json: { a: 1 }, text: 'x' }] } }), node('reply', 'email-reply')], [['src', 'reply']]), fakeApp());
  assert.equal(r3.status, 'failed');
  assert.match(r3.nodes.reply.error, /which email to reply to/);
  assert.deepEqual(P.outlookReplyCall(P.replyPlan({ ...EMAIL, mailbox: 'outlook', messageId: 'X1' }, { body: 'Hi', cc: 'boss@example.com' }), { replyAll: false, draft: false }).body, { comment: 'Hi', message: { ccRecipients: [{ emailAddress: { address: 'boss@example.com' } }] } });
});

// ---------- Declared, found, and buildable ----------
test('the steps are declared with defaults, plain words and Advanced options; the trigger runs by itself', () => {
  for (const type of ['email-new', 'email-reply']) {
    const s = P.specOf(type);
    assert.ok(s, type);
    const f = P.fieldsOf(s);
    for (const x of f) assert.ok('default' in x && x.label, `${type}.${x.key}`);
    assert.ok(!/KeaC|Claude/.test(JSON.stringify([s.title, s.what, f.map((x) => [x.label, x.help, x.placeholder])])), `${type} never names the server or the AI vendor`);
    assert.ok(f.some((x) => x.advanced), `${type} has Advanced options`);
  }
  assert.ok(P.AUTO_TRIGGERS.has('email-new'));
  const t = P.fieldsOf(P.specOf('email-new'));
  assert.deepEqual(t.filter((x) => !x.advanced).map((x) => x.key), ['mailbox', 'access', 'connection', 'from'], 'only the basics in plain sight');
  assert.equal(t.find((x) => x.key === 'interval').default, 2);
  assert.equal(t.find((x) => x.key === 'start').default, 'now');
  const r = P.fieldsOf(P.specOf('email-reply'));
  assert.equal(r.find((x) => x.key === 'askFirst').default, true);
  assert.ok(['cc', 'markRead', 'draft'].every((k) => r.find((x) => x.key === k).advanced));
  assert.equal(P.specOf('email-reply').cost, 'outside', 'the AI asks before a real run');
  assert.deepEqual(P.specOf('email-new').check({ mailbox: 'outlook', connection: '' }, { inputs: 0 }).map((x) => x.level), ['error']);
});

test('picker groups: New email under “Start when…”, Reply under “Send and share”, found by everyday words', () => {
  assert.equal(P.groupIdOf(P.specOf('email-new')), 'start');
  assert.equal(P.groupIdOf(P.specOf('email-reply')), 'send');
  const types = (q, noTriggers = false) => P.pickerGroups(P.allSpecs(), q, noTriggers).flatMap((g) => g.list.map((s) => s.type));
  assert.ok(types('new email').includes('email-new'));
  assert.ok(types('outlook inbox').includes('email-new'));
  assert.ok(types('reply').includes('email-reply'));
  assert.ok(!types('new email', true).includes('email-new'), 'not offered after another step');
});

test('the template “Answer emails and do what they ask” validates, starts safe and branches to each job', async () => {
  const t = P.BUSINESS_TEMPLATES.find((x) => x.id === 'email-answer-act');
  assert.ok(t);
  const f = t.make();
  assert.deepEqual(P.blocking(P.validate(f)), [], JSON.stringify(P.validate(f)));
  assert.equal(P.findCycle(f), null);
  assert.equal(f.nodes[0].type, 'email-new');
  const byType = (type) => f.nodes.filter((n) => n.type === type);
  const cls = byType('ai-classify')[0];
  assert.deepEqual(P.portsOf('ai-classify', cls.config).outputs.map((p) => p.label), ['Question', 'Meeting request', 'Order or request', 'Other']);
  const replies = byType('email-reply');
  assert.equal(replies.length, 1, 'one Reply step, so one switch decides for every branch');
  assert.equal(replies[0].config.askFirst, true, 'starts safe: every reply is shown first');
  const into = (id) => f.edges.filter((e) => e.to === id).map((e) => e.from);
  assert.equal(into(replies[0].id).length, 3, 'Question, Meeting request and Order all end in the reply');
  const from = (port) => f.nodes.find((n) => n.id === f.edges.find((e) => e.from === cls.id && e.fromPort === port).to).type;
  assert.deepEqual([from('c1'), from('c2'), from('c3'), from('other')], ['ai-write', 'ai-extract', 'sheet-add', 'checkpoint']);
  assert.ok(byType('cal-add').length === 1);
  assert.ok(!/KeaC|Claude/.test(JSON.stringify([t.name, t.what, t.sample])));
});

test('the AI builder knows the steps and how to build an email pipeline', () => {
  assert.match(P.howto('email-and-office'), /email-new/);
  assert.match(P.howto('email-and-office'), /email-reply/);
  const tools = P.pipelineTools({ get: () => ({ v: 1, name: 'x', nodes: [], edges: [] }), commit() {}, run: async () => '', dryRun: async () => ({}), lastRun: () => null });
  const list = tools.find((x) => x.name === 'pipeline_list_node_types').run({ query: 'email' });
  assert.match(list, /email-new: New email/);
  assert.match(list, /email-reply: Reply to the email/);
  const schema = tools.find((x) => x.name === 'pipeline_get_node_schema').run({ types: ['email-new', 'email-reply'] });
  assert.match(schema, /mailbox/);
  assert.match(schema, /askFirst/);
});
