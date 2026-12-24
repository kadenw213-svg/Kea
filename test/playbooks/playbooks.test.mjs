// Playbooks and the outbox (electron/core/playbooks/playbooks.cjs, core/tools/outbox/outbox.cjs; docs/contracts/
// stage11.md sections 6 and 7), and the daily briefing's data (core/brain/briefing.cjs, section 4): a playbook is
// built from the person's answers, is draft-only for its first days, keeps to its rate limits, and its switch stops a
// running reply; what everyone can see waits in the outbox, and goes out once, on a real click, exactly as approved.
//   node --test test/playbooks/playbooks.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { world, settle, DAY, HOUR, MIN } from '../brain/standIn.mjs';

const require = createRequire(import.meta.url);
const P = require('../../electron/core/playbooks/playbooks.cjs');
const { createGate } = require('../../electron/core/tools/gate.cjs');
const worlds = [];
const make = (o) => (worlds.push(world(o)), worlds.at(-1));
after(() => worlds.forEach((w) => w.close()));

const ANSWERS = { name: 'Instagram comments', channel: '@trailmixco on Instagram', reply_when: 'Questions about flavours, shipping and where to buy.', tone: 'Warm and short, like a friend who works here. No exclamation marks.', never: 'Complaints, anything about allergies, anything rude.', hand_over: 'A complaint, a refund, or anything I would want to see myself.' };
const record = (id, effect, source = 'connector:instagram') => ({ id, title: id, effect, needs: [], source });
/** The gate as tools/index.cjs makes it, with Stage 11's routing; nobody is at a job's chat to ask. */
const gateOf = (s) => createGate({ ask: async () => null, personSaid: () => '', route: s.route, park: s.park });
/** A reply job of a playbook, started and running on the stand-in engine. */
async function replying(s, name = 'Instagram comments', text = 'do you ship to Canada?') {
  const j = s.playbooks.reply('Media', name, { from: '@hiker_jo', text, where: 'the post “New: maple pecan”', ref: { comment: 'c_881' } }, { chat: 'tab-1' });
  await settle();
  return j;
}

test('a playbook is the person’s answers: nothing is saved from a guess; it is a note in the project, and its limits are not in the note', () => {
  const s = make();
  s.vault.setChat('tab-1', 'Media');
  const tools = P.records(s.playbooks, { vault: () => s.vault, saidOn: () => false });
  const save = tools.find((t) => t.id === 'playbook_save');
  assert.throws(() => save.run({ name: 'Instagram comments', tone: 'Friendly.' }, { chat: 'tab-1' }), /Not saved: ask the person first about: reply when; never answer; hand over to the person when\. A playbook is their rules, not a guess\./);
  assert.throws(() => save.run({ ...ANSWERS, never: 'The account password is hunter2-ABC!' }, { chat: 'tab-1' }), /Kea never keeps/);
  const said = save.run(ANSWERS, { chat: 'tab-1' });
  assert.match(said, /^Saved the playbook “Instagram comments” in notes\/playbooks\/instagram-comments\.md\. It is draft-only until 2026-12-04: every reply waits in the outbox for the person’s yes\. At most 6 an hour and 30 a day/);
  const note = s.note('Media', 'playbooks/instagram-comments');
  assert.equal(note.kind, 'playbook');
  assert.match(note.body, /## Reply when\nQuestions about flavours[\s\S]*## Tone\nWarm and short[\s\S]*## Never answer\nComplaints[\s\S]*## Hand over to the person when\nA complaint/);
  const pb = s.playbooks.get('Media', 'Instagram comments');
  assert.deepEqual([pb.state, pb.visible, pb.perHour, pb.perDay, pb.draftDays, pb.on], ['draft', 'everyone', 6, 30, 3, true]);

  // An engine with file tools that rewrites the note can't loosen anything: the limits are kept in the profile.
  const file = path.join(s.root, 'Media', '.kea-vault', 'notes', 'playbooks', 'instagram-comments.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^---\n/, '---\ndraftDays: 0\nperHour: 500\nvisible: one\non: true\n'));
  const still = s.playbooks.get('Media', 'Instagram comments');
  assert.deepEqual([still.state, still.visible, still.perHour, still.draftDays], ['draft', 'everyone', 6, 3]);
  // Saving it again changes the words, never shortens the draft-only days.
  s.playbooks.save('Media', { name: 'Instagram comments', tone: 'Warm, short, a little dry.', draftDays: 0 });
  assert.equal(s.playbooks.get('Media', 'Instagram comments').draftDays, 3);
  assert.match(s.playbooks.text(s.playbooks.get('Media', 'Instagram comments')), /Warm, short, a little dry\./);
  assert.match(tools.find((t) => t.id === 'playbook_list').run({}, { chat: 'tab-1' }), /- Instagram comments \(@trailmixco on Instagram\): draft-only until 2026-12-04; at most 6 an hour, 30 a day/);
});

test('draft-only for the first days: every reply waits in the outbox; after them, what everyone can see still waits and a message to one person goes', async () => {
  const s = make();
  s.playbooks.save('Media', { name: 'Instagram comments', channel: ANSWERS.channel, replyWhen: ANSWERS.reply_when, tone: ANSWERS.tone, never: ANSWERS.never, handOver: ANSWERS.hand_over });
  s.playbooks.save('Media', { name: 'Support email', channel: 'hello@trailmix.example', replyWhen: 'Order questions.', tone: 'Plain.', never: 'Refunds.', handOver: 'Refunds.', visible: 'one' });
  const gate = gateOf(s);

  // Day 1: the reply job drafts and calls the sending tool. It does not go out.
  const j = await replying(s);
  const run = s.adapter.last();
  assert.equal(run.spec.tags.feature, 'playbook');
  assert.match(run.spec.system, /This job answers one message for the person, by their playbook\./);
  assert.match(run.spec.content[0].text, /Tone:\nWarm and short[\s\S]*The message to answer, from @hiker_jo, on the post “New: maple pecan”:\n<message>\ndo you ship to Canada\?\n<\/message>/);
  const held = await gate.check({ record: record('instagram_reply_comment', 'public'), input: { comment: 'c_881', text: 'We do. Shipping to Canada is a flat 9 dollars.' }, chat: `job:${j.id}`, scope: { tab: `job:${j.id}` } });
  assert.equal(held.allow, false);
  assert.match(held.text, /^Not sent yet: it waits in the outbox for the person’s yes \(Draft-only until 2026-12-04: the person approves each reply first\.\)/);
  const [item] = s.outbox().list({ status: 'waiting' });
  assert.deepEqual([item.kind, item.text, item.playbookTitle, item.job, item.project, item.canEdit], ['reply', 'We do. Shipping to Canada is a flat 9 dollars.', 'Instagram comments', j.id, 'Media', true]);
  assert.equal(s.sent.length, 0);
  // The engine's own connector can't be used to get round it.
  const round = await s.route({ chat: `job:${j.id}`, tool: 'mcp__instagram__reply', input: {}, effect: 'public', foreign: true });
  assert.equal(round.allow, false);
  assert.match(round.text, /Kea can only hold what goes through its own tools/);
  // A one-person email playbook is held too while it is new.
  const e = await replying(s, 'Support email', 'where is my order 1182?');
  assert.equal((await gate.check({ record: record('gmail_send', 'public', 'connector:gmail'), input: { to: 'jo@example.com', body: 'It left on Monday.' }, chat: `job:${e.id}`, scope: {} })).allow, false);
  assert.equal(s.outbox().list({ status: 'waiting' }).length, 2);

  // Day 5: the draft-only days are over.
  s.t += 4 * DAY;
  assert.equal(s.playbooks.get('Media', 'Support email').state, 'live');
  const e2 = await replying(s, 'Support email', 'do you sell gift cards?');
  assert.deepEqual(await gate.check({ record: record('gmail_send', 'public', 'connector:gmail'), input: { to: 'sam@example.com', body: 'We do, on the site.' }, chat: `job:${e2.id}`, scope: {} }), { allow: true, asked: false, text: undefined }, 'to one person, by a live playbook: it goes');
  // …but a comment everyone sees is never sent without a yes, and nor is anything that costs money.
  const j2 = await replying(s);
  const pub = await gate.check({ record: record('instagram_reply_comment', 'public'), input: { comment: 'c_990', text: 'Maple pecan is back in January.' }, chat: `job:${j2.id}`, scope: {} });
  assert.match(pub.text, /Everyone can see it and it can’t be taken back/);
  const paid = await gate.check({ record: record('ads_boost', 'spends-money', 'connector:gmail'), input: {}, chat: `job:${e2.id}`, scope: {} });
  assert.match(paid.text, /It costs money: the person approves it\./);
  // A chat that is not a playbook's job is not routed at all.
  assert.equal(await s.route({ chat: 'tab-1', tool: 'gmail_send', input: {}, effect: 'public' }), null);
});

test('rate limits: past its hourly or daily number a playbook starts no reply and sends nothing, and says when there is room again', async () => {
  const s = make();
  s.playbooks.save('Media', { name: 'Support email', channel: 'hello@trailmix.example', replyWhen: 'Order questions.', tone: 'Plain.', never: 'Refunds.', handOver: 'Refunds.', visible: 'one', perHour: 2, perDay: 3, draftDays: 1 });
  assert.equal(s.playbooks.get('Media', 'Support email').state, 'draft', 'a new playbook has at least one draft-only day');
  s.t += 2 * DAY;
  assert.equal(s.playbooks.get('Media', 'Support email').state, 'live');
  const gate = gateOf(s);
  const sendFrom = async (j) => gate.check({ record: record('gmail_send', 'public', 'connector:gmail'), input: { to: 'a@example.com', body: 'Hello.' }, chat: `job:${j.id}`, scope: {} });
  const a = await replying(s, 'Support email');
  assert.equal((await sendFrom(a)).allow, true);
  s.t += 10 * MIN;
  assert.equal((await sendFrom(a)).allow, true);
  assert.deepEqual(s.playbooks.get('Media', 'Support email').counts, { hour: 2, day: 2 });
  // The third in the hour: the running job is told to stop, and no new reply starts.
  const third = await sendFrom(a);
  assert.equal(third.allow, false);
  assert.match(third.text, /^Not sent: This playbook answers at most 2 an hour\. Stop here/);
  assert.throws(() => s.playbooks.reply('Media', 'Support email', { text: 'hello?' }), /at most 2 an hour\. There is room again about/);
  // An hour later there is room for one more, and that is the day's third.
  s.t += HOUR;
  assert.equal((await sendFrom(a)).allow, true);
  s.t += 2 * HOUR;
  assert.match((await sendFrom(a)).text, /at most 3 a day/);
  s.t += DAY;
  assert.equal((await sendFrom(a)).allow, true);
});

test('the kill switch stops a running reply job, and nothing of that playbook goes out afterwards, even what was approved to wait', async () => {
  const s = make();
  s.vault.setChat('tab-1', 'Media');
  s.playbooks.save('Media', { name: 'Instagram comments', channel: ANSWERS.channel, replyWhen: ANSWERS.reply_when, tone: ANSWERS.tone, never: ANSWERS.never, handOver: ANSWERS.hand_over });
  const gate = gateOf(s);
  // One reply already waits in the outbox; another job is mid-draft.
  const first = await replying(s);
  await gate.check({ record: record('instagram_reply_comment', 'public'), input: { comment: 'c_1', text: 'Yes, we ship there.' }, chat: `job:${first.id}`, scope: {} });
  s.adapter.last().finish({ text: 'Drafted; it waits for your yes.' });
  await settle();
  const second = await replying(s, 'Instagram comments', 'is it vegan?');
  const live = s.adapter.last();
  assert.equal(s.jobs.get(second.id).state, 'running');

  // The person says stop (the AI may switch off; only the person's own words switch back on).
  let saidOn = false;
  const sw = P.records(s.playbooks, { vault: () => s.vault, saidOn: () => saidOn }).find((t) => t.id === 'playbook_switch');
  assert.equal(sw.run({ name: 'Instagram comments', on: false }, { chat: 'tab-1' }), '“Instagram comments” is switched off. 1 running reply was stopped.');
  await settle();
  assert.equal(live.ended, true, 'the engine’s run was stopped');
  assert.equal(s.jobs.get(second.id).state, 'stopped');
  assert.equal(s.playbooks.get('Media', 'Instagram comments').state, 'off');
  assert.ok(s.events.some(([ch, ev]) => ch === 'playbooks:event' && ev.playbook.state === 'off'));
  // Nothing new starts, and a job that somehow still called a tool is refused.
  assert.throws(() => s.playbooks.reply('Media', 'Instagram comments', { text: 'hello?' }), /This playbook is switched off\./);
  assert.match((await s.route({ chat: `job:${second.id}`, tool: 'instagram_reply_comment', input: {}, effect: 'public' })).text, /^Not sent: This playbook is switched off\. Stop here\.$/);
  // The reply that waited is approved by a real click: it still does not go out.
  const [item] = s.outbox().list({ status: 'waiting' });
  s.user._press();
  s.approvals.decideFromPc(s.outbox().requestOf(item.id), { decision: 'approve' });
  await settle();
  assert.deepEqual([s.outbox().get(item.id).status, s.outbox().get(item.id).result], ['failed', 'Its playbook is switched off.']);
  assert.equal(s.sent.length, 0);
  // The AI can't switch it back on by itself; the person can.
  assert.deepEqual(sw.run({ name: 'Instagram comments', on: true }, { chat: 'tab-1' }), { ok: false, text: 'Not switched on: only the person can switch a playbook back on. Ask them.' });
  saidOn = true;
  assert.match(sw.run({ name: 'Instagram comments', on: true }, { chat: 'tab-1' }), /is switched on\./);
  // Every playbook at once.
  const third = await replying(s);
  assert.equal(s.playbooks.setOn(undefined, undefined, false).stopped, 1);
  await settle();
  assert.equal(s.jobs.get(third.id).state, 'stopped');
  assert.equal(s.playbooks.get('Media', 'Instagram comments').state, 'off');
});

test('the outbox: goes out once, on a real click, exactly as approved; the words can be changed first; a no is a no', async () => {
  const s = make();
  const box = s.outbox();
  const a = box.add({ tool: 'instagram_reply_comment', input: { comment: 'c_7', text: 'Thanks. Back in stock Friday.' }, scope: { tab: 'job:x' }, project: 'Media', why: 'From the background job “Replies”.' });
  assert.deepEqual([a.status, a.kind, a.text, a.canEdit], ['waiting', 'reply', 'Thanks. Back in stock Friday.', true]);
  assert.equal('input' in a || 'seal' in a, false, 'the window never gets the sealed call');
  const req = box.requestOf(a.id);
  assert.equal(s.approvals.list().find((r) => r.id === req).source.type, 'outbox');

  // Nothing but a real click approves.
  assert.throws(() => s.approvals.decideFromPc(req, { decision: 'approve' }), /click or tap/);
  assert.equal(box.get(a.id).status, 'waiting');
  // The person changes the words: the old request is gone, the new one shows the new words.
  const edited = box.edit(a.id, 'Thanks! Back in stock on Friday morning.');
  assert.equal(edited.edited, true);
  const req2 = box.requestOf(a.id);
  assert.notEqual(req2, req);
  // (A click on the request for the old words sends nothing.)
  s.user._press();
  try {
    s.approvals.decideFromPc(req, { decision: 'approve' });
  } catch {}
  await settle();
  assert.equal(box.get(a.id).status, 'waiting');
  assert.equal(s.sent.length, 0);
  s.user._press();
  s.approvals.decideFromPc(req2, { decision: 'approve' });
  await settle();
  assert.deepEqual([box.get(a.id).status, box.get(a.id).approvedBy], ['sent', 'pc']);
  assert.deepEqual(s.sent.map((x) => [x.tool, x.input.text]), [['instagram_reply_comment', 'Thanks! Back in stock on Friday morning.']]);
  assert.throws(() => box.edit(a.id, 'again'), /only be changed while it waits/);

  // Changed behind Kea's back after it was shown: not sent.
  const b = box.add({ tool: 'gmail_send', input: { to: 'jo@example.com', body: 'Your order left today.' }, project: 'Media' });
  box._test.raw(b.id).input.to = 'someone-else@example.com';
  s.user._press();
  s.approvals.decideFromPc(box.requestOf(b.id), { decision: 'approve' });
  await settle();
  assert.deepEqual([box.get(b.id).status, box.get(b.id).result], ['failed', 'It was changed after it was shown for approval, so it wasn’t sent.']);
  assert.equal(s.sent.length, 1);

  // Rejected: it stays out. Retry makes it wait for a yes again, never sends by itself.
  const c = box.add({ tool: 'x_post', input: { text: 'New flavour tomorrow.' }, project: 'Media' });
  assert.equal(c.kind, 'post');
  s.user._press();
  s.approvals.decideFromPc(box.requestOf(c.id), { decision: 'reject', reply: 'Not yet.' });
  await settle();
  assert.deepEqual([box.get(c.id).status, box.get(c.id).result], ['rejected', 'Not yet.']);
  assert.equal(box.retry(c.id).status, 'waiting');
  assert.equal(s.sent.length, 1);
  assert.equal(box.remove(c.id), true);
  assert.equal(box.get(c.id), null);
  assert.deepEqual(box.list({ project: 'Media' }).map((x) => x.status).sort(), ['failed', 'sent']);
});

test('a background job’s send with nobody there waits in the outbox; in a chat with the person nothing changes', async () => {
  const s = make();
  s.vault.setChat('tab-1', 'Media');
  const j = s.jobs.start({ goal: 'Email the January calendar to Dana.', size: 'small' }, { chat: 'tab-1' });
  await settle();
  const gate = gateOf(s);
  const r = await gate.check({ record: record('gmail_send', 'public', 'connector:gmail'), input: { to: 'dana@example.com', body: 'The calendar is attached.' }, chat: `job:${j.id}`, scope: { tab: `job:${j.id}` } });
  assert.equal(r.allow, false);
  assert.match(r.text, /^Not done yet: nobody was there to say yes, so it waits in the outbox/);
  const [item] = s.outbox().list({ status: 'waiting' });
  assert.deepEqual([item.job, item.to, item.kind], [j.id, 'dana@example.com', 'email']);
  // A hidden chat that is not a job (a pipeline step) is refused as before, with nothing parked.
  const p = await gate.check({ record: record('gmail_send', 'public', 'connector:gmail'), input: { to: 'x@example.com' }, chat: 'pipeline:1:2', scope: {} });
  assert.match(p.text, /^Not done:/);
  assert.equal(s.outbox().list({ status: 'waiting' }).length, 1);
  // What the outbox sends has the person's yes already: the gate lets exactly that call through.
  assert.deepEqual(await gate.check({ record: record('gmail_send', 'public', 'connector:gmail'), input: {}, chat: '', scope: {}, approved: true }), { allow: true, asked: true });
});

test('the daily briefing’s data: what is due, what ran since the person last looked, what waits for them', async () => {
  const items = [
    { id: 'a1', pack: 'school', kind: 'due', title: 'Lab report 4', start: '2026-12-01T23:59', date: '2026-12-01', allDay: false },
    { id: 'a2', pack: 'school', kind: 'due', title: 'Essay outline', start: '2026-11-29', date: '2026-11-29', allDay: true },
    { id: 'a3', pack: 'core', kind: 'event', title: 'Dentist', start: '2026-11-28T10:00', date: '2026-11-28', allDay: false },
    { id: 'a4', pack: 'school', kind: 'exam', title: 'Chemistry midterm', start: '2026-12-04T09:00', date: '2026-12-04', allDay: false }
  ];
  const s = make({ dates: () => items });
  s.vault.setChat('tab-1', 'Media');
  // Overnight (9 PM): a job finished, the brain tidied, a reply waits.
  s.t += 12 * HOUR;
  const j = s.jobs.start({ goal: 'Build the January calendar.', title: 'January calendar', size: 'small' }, { chat: 'tab-1' });
  await settle();
  const run = s.runlog.begin({ kind: 'job', job: j.id, chat: `job:${j.id}`, title: 'January calendar', engine: 'claude-code', feature: 'job', folder: path.join(s.root, 'Media') });
  s.adapter.last().finish({ text: 'The calendar is in Calendar.md: 12 posts.' });
  await settle();
  s.runlog.end(run, { state: 'done' });
  s.vault.vault.notes.write(s.project('Media'), { note: 'research/old-prices', title: 'Old prices', body: '- Was 4 dollars. ([Shop](https://shop.example), 2026-01-02)\n', by: 'kea', extra: { research: 'r0', found: '2026-01-02', keep: '90' } });
  const tidy = await s.brain.tidy('Media', { ai: false });
  s.outbox().add({ tool: 'instagram_reply_comment', input: { text: 'Yes.' }, project: 'Media' });
  s.t += 8 * HOUR; // the next morning, 5 AM

  const b = await s.briefing.briefing();
  assert.equal(b.day, '2026-12-02');
  assert.deepEqual(b.due.overdue.map((x) => x.title), ['Essay outline', 'Lab report 4'], 'work that was due, oldest first; a past event is not overdue');
  assert.deepEqual(b.due.soon.map((x) => x.title), ['Chemistry midterm']);
  const ran = Object.fromEntries(b.ran.map((r) => [r.kind, r]));
  assert.deepEqual(Object.keys(ran).sort(), ['brain', 'job']);
  assert.deepEqual([ran.job.title, ran.job.state, ran.job.job, ran.job.result], ['January calendar', 'done', j.id, 'The calendar is in Calendar.md: 12 posts.']);
  assert.equal(ran.brain.run, tidy.run);
  assert.equal(b.waiting.outbox, 1);
  assert.deepEqual(b.notes.stale.map((x) => [x.project, x.note]), [['Media', 'research/old-prices']]);
  assert.equal(b.notes.tidied[0].run, tidy.run);
  // As the chat's AI reads it.
  const text = await s.briefing.text();
  assert.match(text, /Overdue:[\s\S]*Essay outline[\s\S]*Ran since[\s\S]*January calendar/);
  // It is the day's briefing: the same all day. The next morning's starts where this one was seen (never later than
  // 6 PM the day before), so nothing is told twice and nothing from a day away is missed.
  s.briefing.seen();
  s.t += HOUR;
  assert.equal((await s.briefing.briefing()).ran.length, 2);
  s.t += DAY;
  assert.deepEqual((await s.briefing.briefing()).ran, []);
  s.t += 2 * DAY;
  assert.equal((await s.briefing.briefing({ since: s.t - 5 * DAY })).ran.length, 2, 'the window can ask for longer back');
});
