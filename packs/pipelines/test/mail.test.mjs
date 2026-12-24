// Pipelines, email in and out (Kea 0.139): the "New email" trigger's rules (electron/core/jobs/mailTrigger.cjs), the
// Gmail reply in the main process (electron/core/connect/outbound.cjs).
// Gmail and Outlook are fixtures shaped like their APIs' answers, sending is a fake: nothing goes on the network, no
// real account is used and nothing is sent.
//   node --test packs/pipelines/test/mail.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MT = require('../../../electron/core/jobs/mailTrigger.cjs');
const OB = require('../../../electron/core/connect/outbound.cjs');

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
