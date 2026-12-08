// Pipelines and school (Kea 0.143): the school steps' rules (src/lib/pipelines/schoolSpecs.ts: which week, which work,
// which messages), Send email's "me" and drafts (nodes/send.ts), and the class-site templates (templates.ts), run as a
// real run against a fake mailbox: a class message becomes a draft to the person themself, never a sent email.
//   node --test test/pipelines/school.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-pipelines-school-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: {
      contents: "export * from './pure'; export * from './schoolSpecs'; export * from './sendSpecs'; export * from './nodes/send'; export * from './templates'; export * from './aiPresets'; export { AUTO_TRIGGERS } from './triggerSpecs';",
      resolveDir: path.resolve(here, '../../src/lib/pipelines'),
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
});
const host = { tabId: 't', folder: 'C:\\tmp', ask: async () => ({ files: [] }), opened() {}, onStop() {} };
const run = (flow, opts = {}) => P.executeFlow({ flow, execId: 'e1', trigger: 'manual', host, stopped: () => false, sleep: async () => {}, ...opts });

test('School: class work reads this week (Monday to Sunday), the next days, next week or days chosen', () => {
  const wed = new Date(2026, 11, 9, 15); // Wednesday 9 December 2026
  assert.deepEqual(P.schoolRange({ range: 'week' }, wed), ['2026-12-07', '2026-12-13']);
  assert.deepEqual(P.schoolRange({ range: 'next7' }, wed), ['2026-12-09', '2026-12-15']);
  assert.deepEqual(P.schoolRange({ range: 'next14' }, wed), ['2026-12-09', '2026-12-22']);
  assert.deepEqual(P.schoolRange({ range: 'nextweek' }, wed), ['2026-12-14', '2026-12-20']);
  assert.deepEqual(P.schoolRange({ range: 'custom', from: 'tomorrow', days: 3 }, wed), ['2026-12-10', '2026-12-12']);
  assert.deepEqual(P.schoolRange({ range: 'custom', from: '2026-12-31', days: 2 }, wed), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(P.schoolRange({ range: 'custom', from: '+2', days: 1 }, wed), ['2026-12-11', '2026-12-11']);
  const sun = new Date(2026, 11, 13, 20);
  assert.deepEqual(P.schoolRange({ range: 'week' }, sun), ['2026-12-07', '2026-12-13'], 'Sunday is the end of its week');
});

test('School: class work keeps the classes, kinds and items asked for, in date order', () => {
  const items = [
    { id: 'a', courseCode: 'BIO 101', type: 'assignment', title: 'Lab report 3', date: '2026-12-10', due: '23:59', points: 20, done: null, links: [{ label: 'Submit', url: 'https://school.example/a' }, { label: 'bad', url: 'javascript:alert(1)' }] },
    { id: 'b', courseCode: 'BIO 101', type: 'lecture', title: 'Lecture', date: '2026-12-08', start: '09:00', due: null, points: 5, done: null, links: [] },
    { id: 'c', courseCode: 'MATH 120', type: 'quiz', title: 'Quiz 4', date: '2026-12-08', due: '10:00', points: 10, done: '2026-12-07', links: [] },
    { id: 'd', courseCode: 'MATH 120', type: 'reading', title: 'Read 6.1', date: '2026-12-09', due: null, points: null, done: null, links: [] },
    { id: 'e', courseCode: 'HIST 200', type: 'exam', title: 'Midterm', date: '2026-12-07', due: '14:00', points: 100, done: null, withdrawn: true, links: [] }
  ];
  assert.deepEqual(P.pickSchoolWork(items, { include: 'due' }).map((x) => x.id), ['a'], 'work with a due date, not checked off, not from a withdrawn class');
  assert.deepEqual(P.pickSchoolWork(items, { include: 'due', done: true }).map((x) => x.id), ['c', 'a']);
  assert.deepEqual(P.pickSchoolWork(items, { include: 'all' }).map((x) => x.id), ['b', 'd', 'a']);
  assert.deepEqual(P.pickSchoolWork(items, { include: 'all', classes: 'math 120' }).map((x) => x.id), ['d']);
  assert.deepEqual(P.pickSchoolWork(items, { include: 'all', only: 'lab report' }).map((x) => x.id), ['a']);
  const w = P.schoolWorkItem(items[0]);
  assert.deepEqual(w, { class: 'BIO 101', title: 'Lab report 3', type: 'assignment', date: '2026-12-10', due: '23:59', points: 20, done: false, handedIn: false, score: null, module: '', description: '', url: 'https://school.example/a', links: [{ label: 'Submit', url: 'https://school.example/a' }], id: 'a' });
});

test('School: class messages keeps unread, class, sender and the last days, newest first', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const list = [
    { id: '1', course: 'BIO 101', from: 'Kristin Rowan', at: '2026-12-08T10:00:00Z', read: false },
    { id: '2', course: 'BIO 101', from: 'TA Sam', at: '2026-12-07T10:00:00Z', read: true },
    { id: '3', course: 'MATH 120', from: 'Dr. Ng', at: '2026-12-08T11:00:00Z', read: false },
    { id: '4', course: 'MATH 120', from: 'Dr. Ng', at: '2026-10-01T11:00:00Z', read: false }
  ];
  assert.deepEqual(P.pickMessages(list, { unread: true, count: 10, days: 14 }, now).map((m) => m.id), ['3', '1']);
  assert.deepEqual(P.pickMessages(list, { unread: false, count: 10, days: 14 }, now).map((m) => m.id), ['3', '1', '2']);
  assert.deepEqual(P.pickMessages(list, { unread: false, count: 10, days: 365 }, now).map((m) => m.id), ['3', '1', '2', '4']);
  assert.deepEqual(P.pickMessages(list, { unread: false, classes: 'bio 101', from: 'sam', days: 14 }, now).map((m) => m.id), ['2']);
  assert.deepEqual(P.pickMessages(list, { unread: false, count: 1, days: 14 }, now).map((m) => m.id), ['3']);
});

test('Send email: “me” is the person’s own Gmail address', () => {
  assert.equal(P.mentionsMe('me'), true);
  assert.equal(P.mentionsMe('ava@x.org, Myself'), true);
  assert.equal(P.mentionsMe('meg@x.org'), false);
  assert.equal(P.replaceMe('me', 'kim@gmail.com'), 'kim@gmail.com');
  assert.equal(P.replaceMe('ava@x.org; me', 'kim@gmail.com'), 'ava@x.org, kim@gmail.com');
  assert.equal(P.replaceMe('ava@x.org', 'kim@gmail.com'), 'ava@x.org');
});

test('the class email template: a class message becomes a draft to the person themself (never sent, never asked)', async () => {
  const t = P.TEMPLATES.find((x) => x.id === 'class-email-draft');
  assert.ok(t && t.audience === 'school');
  const f = t.make();
  assert.deepEqual(f.nodes.map((n) => n.type), ['school', 'ai-write', 'email']);
  assert.equal(f.nodes[0].config.event, 'message');
  assert.equal(f.nodes[2].config.to, 'me');
  assert.equal(f.nodes[2].config.draft, true);
  // A real run, started by a class message, with the AI and Gmail faked: one draft to the person's own address.
  const sent = [];
  const drafts = [];
  P.setOutbound({ email: async (m) => (sent.push(m), { id: 's1' }), draft: async (m) => (drafts.push(m), { id: 'd1' }), self: async () => 'kim@gmail.com', post: async () => ({ status: 200 }), log: async () => {} });
  P.setPresetAsk(async (req) => ({ text: `To do: study for Quiz 4 by Thursday. (${/Quiz 4 moved/.test(req.prompt) ? 'saw the message' : 'no message'})`, data: null, cost: 0.001 }));
  const msg = { event: 'message', class: 'BIO 101', title: 'Quiz 4 moved', subject: 'Quiz 4 moved', from: 'Kristin Rowan', body: 'Quiz 4 is moved to Thursday.', link: 'https://school.example/m/1' };
  const asked = [];
  const r = await run(f, { start: { node: 'n1', items: [{ json: msg, text: msg.body }] }, host: { ...host, ask: async (q) => (asked.push(q), { files: [] }) } });
  assert.equal(r.status, 'done', JSON.stringify(r.nodes));
  assert.equal(sent.length, 0, 'nothing is sent');
  assert.equal(asked.length, 0, 'a draft doesn’t stop to ask');
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].to, ['kim@gmail.com']);
  assert.equal(drafts[0].subject, '[BIO 101] Quiz 4 moved');
  assert.match(drafts[0].body, /^To do: study for Quiz 4 by Thursday\. \(saw the message\)\n\nFrom Kristin Rowan on your class site: https:\/\/school\.example\/m\/1$/);
  assert.equal(r.nodes.n3.items[0].json.emailDraft, true);
  assert.equal(r.nodes.n3.items[0].json.emailSent, false);
  // No Google connected: a real run says so plainly; a test run still shows what it would save.
  P.setOutbound({ email: async () => ({}), draft: async () => ({}), self: async () => '', post: async () => ({ status: 200 }), log: async () => {} });
  const r2 = await run(f, { start: { node: 'n1', items: [{ json: msg }] } });
  assert.equal(r2.status, 'failed');
  assert.match(r2.nodes.n3.error, /“me” means your own Gmail address, but Google isn’t connected/);
  const dry = await run(f, { dry: true });
  assert.equal(dry.status, 'done');
  assert.equal(dry.nodes.n3.items[0].json.wouldSend.draft, true);
  P.setOutbound(null);
});
