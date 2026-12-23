// Pipelines, triggers on this PC (electron/core/jobs/pipelineTriggerCore.cjs, pipelineTriggers.cjs, credentials.cjs and
// packs/pipelines/lib/triggerSpecs.ts): schedule maths (next run, missed runs, clock changes), dedupe and the hourly cap,
// the Google Form cursor (fixtures shaped like the Forms API's), Sheet row detection, the folder filter and watcher,
// school and calendar matching, and the credentials store (write-only, host limits). Google is mocked at the fetch
// layer; nothing goes on the network.
//   node --test packs/pipelines/test/triggers.test.mjs
process.env.TZ = 'America/Denver'; // (a zone with clock changes: 2026-03-08 springs forward, 2026-11-01 falls back)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const C = require('../../../electron/core/jobs/pipelineTriggerCore.cjs');
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// ---------- Schedules ----------
test('every N minutes and hours: the next slot on the clock', () => {
  assert.equal(C.nextRun({ every: 'minutes', n: 15 }, local(2026, 12, 4, 10, 7)).getTime(), local(2026, 12, 4, 10, 15).getTime());
  assert.equal(C.nextRun({ every: 'minutes', n: 1 }, local(2026, 12, 4, 10, 7)).getTime(), local(2026, 12, 4, 10, 8).getTime());
  assert.equal(C.nextRun({ every: 'minutes', n: 15 }, local(2026, 12, 4, 10, 15)).getTime(), local(2026, 12, 4, 10, 30).getTime(), 'strictly after');
  assert.equal(C.nextRun({ every: 'hours', hours: 1 }, local(2026, 12, 4, 10, 7)).getTime(), local(2026, 12, 4, 11, 0).getTime(), 'the Schedule step keeps hours in their own setting');
});

test('daily and weekly at a time, and the words on the card', () => {
  assert.equal(C.nextRun({ every: 'day', at: '09:00' }, local(2026, 12, 4, 8, 0)).getTime(), local(2026, 12, 4, 9, 0).getTime());
  assert.equal(C.nextRun({ every: 'day', at: '9:00' }, local(2026, 12, 4, 9, 0)).getTime(), local(2026, 12, 5, 9, 0).getTime());
  assert.equal(C.nextRun({ every: 'day', at: '5:30 pm' }, local(2026, 12, 4, 8, 0)).getTime(), local(2026, 12, 4, 17, 30).getTime());
  // 2026-12-04 is a Friday: weekdays at 9 → Monday the 7th.
  assert.equal(C.nextRun({ every: 'week', days: 'Mon-Fri', atWeek: '09:00' }, local(2026, 12, 4, 10, 0)).getTime(), local(2026, 12, 7, 9, 0).getTime());
  assert.equal(C.nextRun({ every: 'week', days: 'Sat, Sun', atWeek: '08:15' }, local(2026, 12, 4, 10, 0)).getTime(), local(2026, 12, 5, 8, 15).getTime());
  assert.deepEqual(C.parseDays('mon, wed,fri'), [1, 3, 5]);
  assert.deepEqual(C.parseDays('fri-mon'), [0, 1, 5, 6], 'a range can wrap past Sunday');
  assert.equal(C.describeSchedule({ every: 'week', days: 'Mon-Fri', atWeek: '9:00' }), 'Weekdays at 9:00');
  assert.equal(C.describeSchedule({ every: 'minutes', n: 1 }), 'Every minute');
});

test('cron lines', () => {
  const at = local(2026, 12, 4, 10, 7); // a Friday
  assert.equal(C.nextRun({ every: 'cron', cron: '*/30 * * * *' }, at).getTime(), local(2026, 12, 4, 10, 30).getTime());
  assert.equal(C.nextRun({ every: 'cron', cron: '0 9 * * 1-5' }, at).getTime(), local(2026, 12, 7, 9, 0).getTime());
  assert.equal(C.nextRun({ every: 'cron', cron: '0 0 1 jan *' }, at).getTime(), local(2027, 1, 1, 0, 0).getTime());
  assert.equal(C.nextRun({ every: 'cron', cron: '15 14 1 * 7' }, at).getTime(), local(2026, 12, 6, 14, 15).getTime(), 'day of month OR day of week (7 = Sunday)');
  assert.throws(() => C.parseCron('0 9 * *'), /5 parts/);
  assert.throws(() => C.parseCron('61 * * * *'), /can’t read/);
});

test('clock changes: daily times stay on the wall clock, hourly counts real hours', () => {
  // Spring forward (2026-03-08 02:00 → 03:00): 9:00 is still 9:00, only 23 hours after the day before.
  const a = C.nextRun({ every: 'day', at: '09:00' }, local(2026, 3, 7, 9, 0));
  assert.equal(hm(a), '09:00');
  assert.equal(a.getDate(), 8);
  assert.equal((a - local(2026, 3, 7, 9, 0)) / 36e5, 23);
  // A time the clock skips runs right after the jump.
  const b = C.nextRun({ every: 'day', at: '02:30' }, local(2026, 3, 7, 12, 0));
  assert.equal(b.getDate(), 8);
  assert.equal(hm(b), '03:30');
  // Fall back (2026-11-01 02:00 → 01:00): a daily 1:30 runs once that day, not twice.
  const fall = C.slotsBetween({ every: 'day', at: '01:30' }, local(2026, 10, 31, 12, 0), local(2026, 11, 2, 0, 0));
  assert.equal(fall.filter((d) => d.getDate() === 1).length, 1);
  // Every hour across the change: one run per real hour (5 real hours from 00:00 to 04:00 local that night).
  const hourly = C.slotsBetween({ every: 'hours', hours: 1 }, local(2026, 11, 1, 0, 0), local(2026, 11, 1, 4, 0));
  assert.equal(hourly.length, 5);
  for (let i = 1; i < hourly.length; i++) assert.equal(hourly[i] - hourly[i - 1], 36e5);
});

test('missed runs: run each, run once for all, or skip; too old never runs', () => {
  const cfg = { every: 'hours', hours: 1 };
  const now = local(2026, 12, 4, 13, 0, 30);
  // The PC slept from 9:30 to 13:00:30: 10, 11, 12 were missed and 13:00 is on time.
  const slots = C.slotsBetween(cfg, local(2026, 12, 4, 9, 30), now);
  assert.deepEqual(slots.map(hm), ['10:00', '11:00', '12:00', '13:00']);
  const each = C.planSlots(slots, { policy: 'each', now });
  assert.equal(each.length, 4);
  assert.deepEqual(each.map((r) => r.late), [true, true, true, false]);
  const once = C.planSlots(slots, { policy: 'once', now });
  assert.equal(once.length, 1);
  assert.equal(hm(once[0].scheduledFor), '13:00');
  assert.equal(once[0].missed, 3);
  const skip = C.planSlots(slots, { policy: 'skip', now });
  assert.deepEqual(skip.map((r) => hm(r.scheduledFor)), ['13:00'], 'skip still runs the slot that is on time');
  assert.deepEqual(C.planSlots(slots.slice(0, 3), { policy: 'skip', now }), [], 'only missed slots: nothing runs');
  // After three days off, only the last 24 hours catch up.
  const longAgo = C.slotsBetween({ every: 'day', at: '09:00' }, local(2026, 12, 1, 10, 0), local(2026, 12, 4, 10, 0));
  assert.equal(longAgo.length, 3);
  const plan = C.planSlots(longAgo, { policy: 'each', now: local(2026, 12, 4, 10, 0) });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].scheduledFor.getDate(), 4);
});

// ---------- Dedupe and the rate cap ----------
test('an event runs once: the dedupe key', () => {
  const keys = [];
  assert.equal(C.remember(keys, 'form:f:r1:t1'), true);
  assert.equal(C.remember(keys, 'form:f:r1:t1'), false);
  for (let i = 0; i < 30; i++) C.remember(keys, `k${i}`, 10);
  assert.equal(keys.length, 10, 'old keys are dropped past the cap');
  assert.equal(keys.at(-1), 'k29');
});

test('at most 60 runs an hour per pipeline', () => {
  let times = [];
  const t0 = local(2026, 12, 4, 10, 0).getTime();
  for (let i = 0; i < 60; i++) {
    const r = C.rateCheck(times, new Date(t0 + i * 1000));
    assert.equal(r.ok, true);
    times = r.times;
  }
  assert.equal(C.rateCheck(times, new Date(t0 + 61_000)).ok, false, 'the 61st in the hour is refused');
  assert.equal(C.rateCheck(times, new Date(t0 + 3_600_500)).ok, true, 'an hour after the first, one more may start');
  assert.equal(C.rateCheck([], new Date(), 3).times.length, 1);
});

// ---------- Google Forms (fixtures shaped like forms.get and forms.responses.list) ----------
const FORM = {
  formId: 'F1',
  info: { title: 'Smoothie orders', documentTitle: 'Smoothie orders' },
  items: [
    { itemId: 'i1', title: 'Your name', questionItem: { question: { questionId: 'q1', required: true, textQuestion: {} } } },
    { itemId: 'i2', title: 'Flavours', questionItem: { question: { questionId: 'q2', choiceQuestion: { type: 'CHECKBOX' } } } },
    { itemId: 'i3', title: 'Receipt', questionItem: { question: { questionId: 'q3', fileUploadQuestion: {} } } },
    { itemId: 'i4', title: 'Rate us', questionGroupItem: { questions: [{ questionId: 'q4a', rowQuestion: { title: 'Taste' } }, { questionId: 'q4b', rowQuestion: { title: 'Price' } }] } },
    { itemId: 'i5', title: 'A picture', imageItem: {} }
  ]
};
const resp = (id, at, name, extra = {}) => ({
  formId: 'F1',
  responseId: id,
  createTime: at,
  lastSubmittedTime: at,
  respondentEmail: `${name.toLowerCase()}@example.com`,
  answers: { q1: { questionId: 'q1', textAnswers: { answers: [{ value: name }] } }, ...extra }
});

test('form questions by id, and a response as an item with question titles as fields', () => {
  const q = C.formQuestions(FORM);
  assert.deepEqual(q, { q1: 'Your name', q2: 'Flavours', q3: 'Receipt', q4a: 'Rate us [Taste]', q4b: 'Rate us [Price]' });
  const r = resp('R1', '2026-12-04T17:00:00.123Z', 'Ana', {
    q2: { questionId: 'q2', textAnswers: { answers: [{ value: 'Mango' }, { value: 'Lime' }] } },
    q3: { questionId: 'q3', fileUploadAnswers: { answers: [{ fileId: 'abc', fileName: 'r.pdf', mimeType: 'application/pdf' }] } },
    q4a: { questionId: 'q4a', textAnswers: { answers: [{ value: '5' }] } }
  });
  const item = C.responseItem(r, q);
  assert.equal(item.json['Your name'], 'Ana');
  assert.deepEqual(item.json.Flavours, ['Mango', 'Lime']);
  assert.deepEqual(item.json.Receipt, { name: 'r.pdf', link: 'https://drive.google.com/open?id=abc' });
  assert.equal(item.json['Rate us [Taste]'], '5');
  assert.equal(item.json.answers['Your name'], 'Ana');
  assert.equal(item.json.responseId, 'R1');
  assert.equal(item.json.email, 'ana@example.com');
  assert.equal(item.json.submittedAt, '2026-12-04T17:00:00.123Z');
});

test('the responses cursor: everything since, nothing twice, two in the same second both run', () => {
  let st = { cursor: '2026-12-04T17:00:00Z' };
  const page1 = [resp('R2', '2026-12-04T17:05:00Z', 'Bo'), resp('R1', '2026-12-04T17:01:00Z', 'Ana')];
  let r = C.newResponses(page1, st);
  assert.deepEqual(r.fresh.map((x) => x.responseId), ['R1', 'R2'], 'oldest first');
  assert.equal(r.state.cursor, '2026-12-04T17:05:00Z');
  st = r.state;
  // The next poll (>= cursor) returns R2 again plus a new one in the same second: only the new one runs.
  r = C.newResponses([resp('R2', '2026-12-04T17:05:00Z', 'Bo'), resp('R3', '2026-12-04T17:05:00Z', 'Cy')], st);
  assert.deepEqual(r.fresh.map((x) => x.responseId), ['R3']);
  st = r.state;
  r = C.newResponses([resp('R2', '2026-12-04T17:05:00Z', 'Bo'), resp('R3', '2026-12-04T17:05:00Z', 'Cy')], st);
  assert.deepEqual(r.fresh, [], 'a re-poll runs nothing');
  // An edited response comes back with a new time: not run again by default; run again with "edited".
  const edited = [resp('R1', '2026-12-04T17:09:00Z', 'Ana (edited)')];
  assert.deepEqual(C.newResponses(edited, st).fresh, []);
  assert.deepEqual(C.newResponses(edited, st, { edited: true }).fresh.map((x) => x.responseId), ['R1']);
  assert.equal(C.formKey('F1', edited[0]), 'form:F1:R1:2026-12-04T17:09:00Z');
  assert.equal(C.formStartCursor('all', new Date()), '1970-01-01T00:00:00Z');
});

test('one poll through a mocked Forms API: questions, every page, a timestamp filter', async () => {
  const calls = [];
  const pages = {
    '': { responses: [resp('R1', '2026-12-04T17:01:00Z', 'Ana')], nextPageToken: 'p2' },
    p2: { responses: [resp('R2', '2026-12-04T17:02:00Z', 'Bo')] }
  };
  const fetchJson = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname === '/v1/forms/F1') return FORM;
    if (u.pathname === '/v1/forms/F1/responses') return pages[u.searchParams.get('pageToken') || ''];
    throw Object.assign(new Error('not found'), { status: 404 });
  };
  const r = await C.pollForm(fetchJson, 'F1', {}, { start: 'all' }, new Date('2026-12-04T18:00:00Z'));
  assert.deepEqual(r.items.map((x) => x.item.json['Your name']), ['Ana', 'Bo']);
  assert.equal(r.items[0].key, 'form:F1:R1:2026-12-04T17:01:00Z');
  assert.equal(new URL(calls[1]).searchParams.get('filter'), 'timestamp >= 1970-01-01T00:00:00Z');
  assert.equal(r.state.title, 'Smoothie orders');
  // From now: the first poll starts at the current time, so older responses don't run.
  const fromNow = await C.pollForm(async (url) => (url.includes('/responses') ? { responses: [] } : FORM), 'F1', {}, {}, new Date('2026-12-04T18:00:00Z'));
  assert.equal(fromNow.state.form.cursor, '2026-12-04T18:00:00.000Z');
  // The second poll goes on from the cursor without asking for the questions again.
  calls.length = 0;
  const again = await C.pollForm(fetchJson, 'F1', r.state, { start: 'all' });
  assert.equal(again.items.length, 0);
  assert.ok(calls.every((u) => u.includes('/responses')));
  assert.equal(new URL(calls[0]).searchParams.get('filter'), 'timestamp >= 2026-12-04T17:02:00Z');
});

test('Google errors in plain words: the Forms API switched off, not an editor, slow down', () => {
  const off = C.googleProblem(new Error('Google Forms API has not been used in project 123 before or it is disabled.'));
  assert.equal(off.text, 'The Google Forms API needs turning on for Kea.');
  assert.equal(off.apiOff, true);
  assert.match(C.googleProblem(Object.assign(new Error('x'), { status: 403 })).text, /editors/);
  assert.equal(C.googleProblem(Object.assign(new Error('x'), { status: 429 })).backoff, true);
  assert.match(C.googleProblem(new Error('SERVICE_DISABLED'), 'sheet').text, /Google Sheets API needs turning on/);
});

// ---------- Google Sheets ----------
test('sheet rows: new rows at the bottom by count, inserted or sorted rows by hash, blanks ignored', () => {
  const head = ['Name', 'Email', ''];
  let r = C.newSheetRows([head, ['Ana', 'a@x.com'], ['Bo', 'b@x.com']], null);
  assert.deepEqual(r.rows, [], 'the first look is a baseline (from now)');
  let st = r.state;
  r = C.newSheetRows([head, ['Ana', 'a@x.com'], ['Bo', 'b@x.com'], ['Cy', 'c@x.com', 'vip'], []], st);
  assert.deepEqual(r.rows.map((x) => x.json), [{ row: 4, Name: 'Cy', Email: 'c@x.com', 'Column C': 'vip' }]);
  st = r.state;
  // Someone sorts the sheet and inserts a row in the middle: only the inserted row is new.
  r = C.newSheetRows([head, ['Bo', 'b@x.com'], ['Dee', 'd@x.com'], ['Ana', 'a@x.com'], ['Cy', 'c@x.com', 'vip']], st);
  assert.deepEqual(r.rows.map((x) => x.json.Name), ['Dee']);
  // A row deleted: nothing is new.
  assert.deepEqual(C.newSheetRows([head, ['Bo', 'b@x.com']], r.state).rows, []);
  assert.equal(C.newSheetRows([head, ['Ana']], null, { start: 'all' }).rows.length, 1);
});

test('one poll through a mocked Sheets API', async () => {
  const fetchJson = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/v4/spreadsheets/S1') return { properties: { title: 'Sign-ups' }, sheets: [{ properties: { title: 'Form Responses 1' } }] };
    if (u.pathname.startsWith('/v4/spreadsheets/S1/values/')) {
      assert.equal(decodeURIComponent(u.pathname.split('/values/')[1]), "'Form Responses 1'!A1:ZZ");
      return { values: [['Name'], ['Ana'], ['Bo']] };
    }
    throw new Error(url);
  };
  const first = await C.pollSheet(fetchJson, 'S1', {}, {});
  assert.equal(first.items.length, 0);
  const second = await C.pollSheet(async (url) => (url.includes('/values/') ? { values: [['Name'], ['Ana'], ['Bo'], ['Cy']] } : fetchJson(url)), 'S1', first.state, {});
  assert.deepEqual(second.items.map((x) => [x.item.json.Name, x.item.json.row, x.item.json.sheet]), [['Cy', 4, 'Sign-ups']]);
});

// ---------- Folders ----------
test('the folder filter: temporary and half-downloaded files never count; kinds limit it', () => {
  for (const n of ['~$Report.docx', '.~lock.Report.odt#', 'video.mp4.crdownload', 'big.zip.part', 'a.tmp', 'Thumbs.db', 'desktop.ini', '.hidden', 'notes.txt~', 'x.download', 'Ads.kearuns'])
    assert.equal(C.fileWanted(n, {}), false, n);
  for (const n of ['Report.docx', 'clip.MP4', 'photo 1.jpg', 'README']) assert.equal(C.fileWanted(n, {}), true, n);
  assert.equal(C.fileWanted('clip.MP4', { kinds: 'mp4, mov' }), true);
  assert.equal(C.fileWanted('notes.pdf', { kinds: '.mp4 *.mov' }), false);
  assert.deepEqual(C.parseKinds('PDF; .docx  *.mp4'), ['pdf', 'docx', 'mp4']);
});

test('what changed in a folder, once each file has settled', () => {
  const t = 1_000_000;
  const prev = { 'a.pdf': { m: t - 50_000, s: 10 } };
  const now = { 'a.pdf': { m: t - 50_000, s: 10 }, 'b.pdf': { m: t - 10_000, s: 20 }, 'c.mp4': { m: t - 500, s: 5 } };
  let r = C.folderChanges(prev, now, { at: t, settleMs: 2000 });
  assert.deepEqual(r.changes.map((c) => c.rel), ['b.pdf']);
  assert.deepEqual(r.waiting, ['c.mp4'], 'still being written: tried again later');
  r = C.folderChanges(prev, { ...now, 'a.pdf': { m: t - 5000, s: 11 } }, { at: t, change: 'both' });
  assert.deepEqual(r.changes.map((c) => `${c.rel}:${c.change}`), ['b.pdf:added', 'a.pdf:changed'], 'oldest first');
  assert.deepEqual(C.folderChanges(prev, { 'a.pdf': { m: t - 5000, s: 11 } }, { at: t }).changes, [], 'added only (the default) ignores changes');
});

// ---------- School and calendar ----------
test('school events: kind, classes and the grade threshold', () => {
  assert.equal(C.schoolWants({ event: 'assignment' }, { kind: 'assignment', course: 'BIO 101' }), true);
  assert.equal(C.schoolWants({ event: 'assignment', classes: 'math 120' }, { kind: 'assignment', course: 'BIO 101' }), false);
  assert.equal(C.schoolWants({ event: 'missing' }, { kind: 'missed', course: 'BIO 101' }), true);
  assert.equal(C.schoolWants({ event: 'grade', below: 80 }, { kind: 'grade', percent: 92 }), false);
  assert.equal(C.schoolWants({ event: 'grade', below: 80 }, { kind: 'grade', percent: 71 }), true);
  assert.equal(C.schoolWants({ event: 'grade', below: 0 }, { kind: 'grade', percent: 99 }), true);
  assert.equal(C.schoolWants({ event: 'grade' }, { kind: 'feedback' }), false);
});

test('school events (Kea 0.143): class-site messages, announcements, updates, “anything”, and the sender and word filters', () => {
  const msg = { kind: 'message', course: 'BIO 101', title: 'Quiz 4 moved', from: 'Kristin Rowan <krowan@school.edu>', body: 'Quiz 4 is now on Thursday.' };
  assert.equal(C.schoolWants({ event: 'message' }, msg), true);
  assert.equal(C.schoolWants({ event: 'announcement' }, msg), false);
  assert.equal(C.schoolWants({ event: 'announcement' }, { kind: 'announcement', course: 'BIO 101' }), true);
  assert.equal(C.schoolWants({ event: 'update' }, { kind: 'update' }), true);
  assert.equal(C.schoolWants({ event: 'needs' }, { kind: 'needs_you' }), true);
  for (const kind of ['message', 'announcement', 'assignment', 'grade', 'feedback', 'missed', 'late', 'update', 'needs_you']) assert.equal(C.schoolWants({ event: 'any' }, { kind }), true, kind);
  assert.equal(C.schoolWants({ event: 'any' }, { kind: 'study' }), false, 'Kea’s own study notes aren’t class events');
  // Only from: any part of the name or address, several separated by commas.
  assert.equal(C.schoolWants({ event: 'message', from: 'rowan' }, msg), true);
  assert.equal(C.schoolWants({ event: 'message', from: 'smith, KROWAN@' }, msg), true);
  assert.equal(C.schoolWants({ event: 'message', from: 'smith' }, msg), false);
  // Only with these words in the subject or the text.
  assert.equal(C.schoolWants({ event: 'message', contains: 'exam, thursday' }, msg), true);
  assert.equal(C.schoolWants({ event: 'message', contains: 'exam' }, msg), false);
  assert.equal(C.schoolWants({ event: 'message', classes: 'bio 101', from: 'rowan', contains: 'quiz' }, msg), true);
  // The item: the same names for every kind, the whole message, the link twice (url and link).
  const it = C.schoolItem({ ...msg, id: 'mail:1', url: 'https://school.example/m/1', date: '2026-12-08' });
  assert.deepEqual(it, { event: 'message', class: 'BIO 101', title: 'Quiz 4 moved', subject: 'Quiz 4 moved', from: 'Kristin Rowan <krowan@school.edu>', body: 'Quiz 4 is now on Thursday.', score: null, percent: null, points: null, date: '2026-12-08', due: null, url: 'https://school.example/m/1', link: 'https://school.example/m/1', id: 'mail:1' });
  assert.equal(C.schoolItem({ kind: 'announcement', body: 'x'.repeat(30000) }).body.length, 20000);
});

test('calendar: events starting within N minutes; work due soon', () => {
  const now = local(2026, 12, 4, 8, 50);
  const items = [
    { id: 'c1', title: 'Biology', date: '2026-12-04', start: '09:00', courseId: 'bio', courseCode: 'BIO 101', type: 'class' },
    { id: 'c2', title: 'Lunch shift', date: '2026-12-04', start: '11:00', courseId: 'work:o1', type: 'shift' },
    { id: 'c3', title: 'Dentist', date: '2026-12-04', start: '08:55', courseId: 'personal', type: 'personal' },
    { id: 'c4', title: 'Already started', date: '2026-12-04', start: '08:30', courseId: 'bio', type: 'class' },
    { id: 'a1', title: 'Lab report', date: '2026-12-05', due: '08:00', courseId: 'bio', courseCode: 'BIO 101', type: 'assignment' },
    { id: 'a2', title: 'Essay', date: '2026-12-09', due: '23:59', courseId: 'eng', courseCode: 'ENG 1', type: 'paper' },
    { id: 'a3', title: 'Done already', date: '2026-12-04', due: '23:59', courseId: 'bio', type: 'quiz', done: true }
  ];
  assert.deepEqual(C.calendarSoon(items, { minutes: 15 }, now).map((x) => x.item.id), ['c1', 'c3']);
  assert.deepEqual(C.calendarSoon(items, { minutes: 15, which: 'class' }, now).map((x) => x.item.id), ['c1']);
  assert.equal(C.calendarSoon(items, { minutes: 15 }, now)[0].key, 'cal:c1:2026-12-04:09:00');
  assert.deepEqual(C.dueSoon(items, { hours: 24 }, now).map((x) => x.item.id), ['a1']);
  assert.deepEqual(C.dueSoon(items, { hours: 24 * 7 }, now).map((x) => x.item.id), ['a1', 'a2']);
});

// ---------- The trigger step types (renderer side, pure) ----------
let T;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-trigspecs-${process.pid}.cjs`);
  await require('esbuild').build({ stdin: { contents: "export * from './core'; export * from './triggerSpecs';", resolveDir: path.resolve(here, '../lib'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  T = require(out);
  fs.rmSync(out, { force: true });
});

test('trigger steps are in the registry with defaults; a saved pipeline with them loads back the same', () => {
  for (const t of ['form', 'schedule', 'folder', 'gform', 'gsheet', 'school', 'calendar']) {
    const s = T.specOf(t);
    assert.ok(s, t);
    assert.equal(s.category, 'trigger');
    assert.deepEqual(s.inputs, []);
  }
  assert.equal(T.defaultConfig('gform').interval, 2, 'Google Form: every 2 minutes by default');
  assert.equal(T.defaultConfig('schedule').missed, 'once');
  assert.equal(T.defaultConfig('calendar').missed, 'skip');
  const flow = { v: 1, name: 'T', nodes: [T.makeNode({ nodes: [] }, 'schedule', { x: 0, y: 0 }), { ...T.makeNode({ nodes: [{ id: 'n1' }] }, 'save', { x: 300, y: 0 }), config: { ...T.defaultConfig('save'), folder: 'C:\\out' } }], edges: [{ from: 'n1', to: 'n2' }] };
  assert.deepEqual(T.parseFlow(T.serializeFlow(flow)), flow);
  assert.deepEqual(T.blocking(T.validate(flow)), []);
  const g = { ...flow, nodes: [T.makeNode({ nodes: [] }, 'gform', { x: 0, y: 0 }), flow.nodes[1]] };
  assert.match(T.blocking(T.validate(g))[0].text, /needs “Form”/, 'a Google Form step needs its form chosen');
  assert.equal(T.scheduleWords({ every: 'minutes', n: 1 }), 'Every minute');
  assert.equal(T.AUTO_TRIGGERS.has('form'), false, 'Manual start with a form runs only when Run is pressed');
});

test('the Manual start form: fields from lines, and their checks', () => {
  const f = T.parseFormFields('Name*\nAge: number\nDue: date\nSize: choice S / M / L\nNotes: long text\nPhoto: file\nUrgent: yes/no\nName\n\n');
  assert.deepEqual(
    f.map((x) => [x.label, x.kind, x.required]),
    [
      ['Name', 'text', true],
      ['Age', 'number', false],
      ['Due', 'date', false],
      ['Size', 'choice', false],
      ['Notes', 'longtext', false],
      ['Photo', 'file', false],
      ['Urgent', 'yesno', false]
    ]
  );
  assert.deepEqual(f[3].options, ['S', 'M', 'L']);
  assert.deepEqual(T.formProblems(f, {}), ['Fill in “Name”.']);
  assert.deepEqual(T.formProblems(f, { Name: 'Ana', Age: 'ten', Due: 'Friday', Size: 'XL' }), ['“Age” should be a number.', '“Due” should be a date.', '“Size” should be one of: S, M, L.']);
  assert.deepEqual(T.formProblems(f, { Name: 'Ana', Age: '10', Due: '2026-12-05', Size: 'M' }), []);
});

// ---------- The credentials store ----------
const fakeSafe = (on = true) => ({
  isEncryptionAvailable: () => on,
  encryptString: (s) => Buffer.from(`ENC:${Buffer.from(s).toString('base64').split('').reverse().join('')}`),
  decryptString: (b) => Buffer.from(String(b).slice(4).split('').reverse().join(''), 'base64').toString()
});
const credDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-creds-'));
after(() => fs.rmSync(credDir, { recursive: true, force: true }));
const { makeStore, hostAllowed } = require('../../../electron/core/connect/credentials.cjs')._test;

test('credentials: saved encrypted, listed without values, never readable back', () => {
  const file = path.join(credDir, 'a.bin');
  const s = makeStore({ file: () => file, safe: fakeSafe() });
  const c = s.set({ name: 'Shopify key', kind: 'bearer', secret: 'shpat_SECRET_1234567', allowedHosts: 'https://shop.example.com/admin, *.myshopify.com' });
  // (Audit L11: "*.myshopify.com" is every Shopify store, a public suffix of its own, so it isn't kept; one store is.)
  assert.deepEqual(c.allowedHosts, ['shop.example.com']);
  assert.equal(c.hint, '****4567');
  assert.ok(!JSON.stringify(s.list()).includes('SECRET'), 'list never has the value');
  assert.ok(!fs.readFileSync(file).toString().includes('SECRET'), 'the file on disk is encrypted');
  assert.equal(Object.keys(s).includes('get'), false, 'there is no way to read a value back');
  // Replace without a new secret keeps the old one; another name can't be taken twice.
  s.set({ id: c.id, name: 'Shopify key', kind: 'bearer', allowedHosts: ['shop.example.com'] });
  assert.equal(s.use('Shopify key', 'shop.example.com').headers.Authorization, 'Bearer shpat_SECRET_1234567');
  assert.throws(() => s.set({ name: 'shopify KEY', kind: 'bearer', secret: 'x', allowedHosts: 'a.com' }), /already a connection/);
  assert.throws(() => s.set({ name: 'No host', kind: 'bearer', secret: 'x', allowedHosts: '' }), /which website/);
  assert.equal(s.mask('error: token shpat_SECRET_1234567 was refused'), 'error: token ****4567 was refused');
  assert.equal(s.remove('Shopify key'), true);
  assert.deepEqual(s.list(), []);
});

test('credentials: only ever sent to their own hosts, over https', () => {
  const s = makeStore({ file: () => path.join(credDir, 'b.bin'), safe: fakeSafe() });
  s.set({ name: 'Weather', kind: 'query', secret: 'wkey-998877', paramName: 'appid', allowedHosts: 'api.weather.example' });
  s.set({ name: 'Orders', kind: 'header', secret: 'ordkey-123456', headerName: 'X-Api-Key', allowedHosts: '*.orders.example' });
  s.set({ name: 'Old site', kind: 'basic', secret: { user: 'me', password: 'pw-445566' }, allowedHosts: 'old.example' });
  assert.deepEqual(s.use('weather', 'api.weather.example:443'), { headers: {}, query: { appid: 'wkey-998877' } });
  assert.throws(() => s.use('Weather', 'evil.example'), /only for api\.weather\.example/);
  assert.throws(() => s.use('Weather', 'api.weather.example.evil.com'), /only for/);
  assert.deepEqual(s.use('Orders', 'eu.orders.example').headers, { 'X-Api-Key': 'ordkey-123456' });
  assert.throws(() => s.use('Orders', 'orders.example.com'), /only for/);
  assert.equal(s.use('Old site', 'old.example').headers.Authorization, `Basic ${Buffer.from('me:pw-445566').toString('base64')}`);
  const a = s.apply('Weather', 'https://api.weather.example/data?q=Denver', { Accept: 'application/json' });
  assert.equal(new URL(a.url).searchParams.get('appid'), 'wkey-998877');
  assert.equal(a.headers.Accept, 'application/json');
  assert.throws(() => s.apply('Weather', 'http://api.weather.example/data'), /secure/);
  assert.throws(() => s.use('Nope', 'a.com'), /no connection called “Nope”/);
  assert.equal(hostAllowed('a.b.example', ['*.example']), false, 'a whole top-level domain allows nothing (audit L11)');
  assert.equal(hostAllowed('a.b.orders.example', ['*.orders.example']), true);
  assert.equal(hostAllowed('example', ['*.example']), false);
  // (Kea 0.134: the web steps' adapter reads the raw secret in the main process, only for an allowed host.)
  assert.equal(s.getCredential('Weather', 'api.weather.example'), 'wkey-998877');
  assert.equal(s.getCredential('Old site', 'old.example'), 'me:pw-445566');
  assert.equal(s.getCredential('Weather', 'evil.example'), null);
  assert.equal(s.getCredential('Nope', 'a.com'), null);
});

test('credentials: refused when Windows’ protection isn’t there (never plain text)', () => {
  const file = path.join(credDir, 'c.bin');
  const s = makeStore({ file: () => file, safe: fakeSafe(false) });
  assert.throws(() => s.set({ name: 'X', kind: 'bearer', secret: 'abc', allowedHosts: 'a.com' }), /protection/);
  assert.equal(fs.existsSync(file), false);
});

test('credentials over IPC: add, list and remove only; no handler returns a value', async () => {
  const handlers = {};
  const fake = { app: { getPath: () => credDir, isPackaged: false }, ipcMain: { handle: (n, f) => (handlers[n] = f) }, safeStorage: fakeSafe() };
  const load = Module._load;
  Module._load = function (req, ...rest) {
    return req === 'electron' ? fake : load.call(this, req, ...rest);
  };
  try {
    const creds = require('../../../electron/core/connect/credentials.cjs');
    creds.register();
    const APP = { senderFrame: { url: 'app://kea/index.html', parent: null } };
    // (Kea 0.138: the "Sign in with a service" presets and sign-in; neither returns a token: integrations.test.mjs.)
    // (Kea 0.143: paste any key (services, recognize, quick-add) and MCP servers by address; none returns a key.)
    assert.deepEqual(Object.keys(handlers).sort(), ['credentials:add-for-site', 'credentials:doctor', 'credentials:list', 'credentials:mcp-connect', 'credentials:mcp-known', 'credentials:oauth-connect', 'credentials:oauth-presets', 'credentials:quick-add', 'credentials:recognize', 'credentials:remove', 'credentials:services', 'credentials:set', 'credentials:store-get', 'credentials:store-put']);
    const shaped = `r8_${'Q'.repeat(37)}`;
    const rec = await handlers['credentials:recognize'](APP, shaped);
    assert.equal(rec.value.candidates[0].id, 'replicate');
    assert.ok(!JSON.stringify(rec).includes(shaped), 'recognizing never echoes the key');
    const quick = await handlers['credentials:quick-add'](APP, { secret: shaped, check: false });
    assert.equal(quick.ok, true);
    assert.equal(quick.value.credential.name, 'Replicate key');
    assert.ok(!JSON.stringify(quick).includes(shaped), 'quick add never returns the key');
    const svc = await handlers['credentials:services'](APP);
    assert.ok(svc.value.length > 10 && !JSON.stringify(svc).includes('shape'));
    const presets = await handlers['credentials:oauth-presets'](APP);
    assert.equal(presets.ok, true);
    assert.ok(presets.value.some((p) => p.id === 'microsoft') && !JSON.stringify(presets).includes('secret":'), 'presets carry no secret');
    const set = await handlers['credentials:set'](APP, { name: 'K', kind: 'bearer', secret: 'value-abcdef', allowedHosts: 'k.example' });
    assert.equal(set.ok, true);
    assert.ok(!JSON.stringify(set).includes('value-abcdef'));
    const list = await handlers['credentials:list'](APP);
    assert.ok(!JSON.stringify(list).includes('value-abcdef'));
    assert.equal(creds.use('K', 'k.example').headers.Authorization, 'Bearer value-abcdef', 'the main process can use it');
    const refused = await Promise.resolve()
      .then(() => handlers['credentials:list']({ senderFrame: { url: 'https://evil.example/', parent: null } }))
      .catch((e) => e);
    assert.match(String(refused?.message || refused), /Not allowed/);
  } finally {
    Module._load = load;
  }
});

// ---------- The trigger service: switching on, the folder watcher, the hourly cap ----------
test('the service: on only with a trigger set up; a new file in the folder fires once with that file; the cap turns it off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-trigsvc-'));
  const watched = path.join(dir, 'in');
  fs.mkdirSync(watched);
  const handlers = {};
  const sent = [];
  const fake = { app: { getPath: () => dir, isPackaged: false }, ipcMain: { handle: (n, f) => (handlers[n] = f) }, BrowserWindow: { getAllWindows: () => [] }, Notification: class { static isSupported() { return false; } }, powerMonitor: { on() {} }, net: {} };
  const load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../settings.cjs' && parent?.filename?.endsWith('pipelineTriggers.cjs')) return { get: (_k, d) => (_k === 'pipelines.maxPerHour' ? 3 : d) };
    return load.call(this, req, parent, ...rest);
  };
  const svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  try {
    svc._test.reset();
    svc.register({ getWindow: () => null, wakeWindow: () => {} });
    const APP = { senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]) } };
    const flowFile = path.join(dir, 'Inbox.keaflow');
    const write = (nodes) => fs.writeFileSync(flowFile, JSON.stringify({ v: 1, name: 'Inbox', nodes, edges: [] }));
    write([{ id: 'n1', type: 'manual', title: 'Start', x: 0, y: 0, config: {} }]);
    let r = await handlers['pipelines:triggers:setActive'](APP, flowFile, true);
    assert.equal(r.ok, false);
    assert.match(r.error, /no trigger that runs by itself/);
    write([{ id: 'n1', type: 'folder', title: 'New file', x: 0, y: 0, config: { folder: '' } }]);
    r = await handlers['pipelines:triggers:setActive'](APP, flowFile, true);
    assert.match(r.error, /choose the folder/);
    write([{ id: 'n1', type: 'folder', title: 'New file', x: 0, y: 0, config: { folder: watched, kinds: 'pdf', settle: 0, change: 'added' } }]);
    r = await handlers['pipelines:triggers:setActive'](APP, flowFile, true);
    assert.equal(r.ok, true);
    assert.equal(r.value.active, true);
    assert.equal(svc.anyActive(), true, 'Kea stays in the notification area');
    await handlers['pipelines:triggers:hello'](APP);
    await new Promise((res) => setTimeout(res, 900)); // (the first look: a baseline)
    fs.writeFileSync(path.join(watched, 'ignored.tmp'), 'x');
    fs.writeFileSync(path.join(watched, 'notes.txt'), 'not a pdf');
    fs.writeFileSync(path.join(watched, 'invoice.pdf'), '%PDF');
    const until = async (f, ms = 8000) => {
      for (const t = Date.now(); Date.now() - t < ms; await new Promise((res) => setTimeout(res, 100))) if (f()) return true;
      return false;
    };
    assert.ok(await until(() => sent.some(([ch]) => ch === 'pipelines:fire')), 'the new PDF fired a run');
    await new Promise((res) => setTimeout(res, 800));
    const fired = sent.filter(([ch]) => ch === 'pipelines:fire').map(([, ev]) => ev);
    assert.equal(fired.length, 1, 'only the PDF, once');
    assert.equal(fired[0].items[0].json.name, 'invoice.pdf');
    assert.deepEqual(fired[0].items[0].files, [path.join(watched, 'invoice.pdf')]);
    assert.equal(fired[0].node, 'n1');
    // The page takes it and finishes; the file it wrote into the folder never starts it again.
    assert.equal(await handlers['pipelines:triggers:took'](APP, fired[0].id), true);
    fs.writeFileSync(path.join(watched, 'invoice summary.pdf'), '%PDF');
    await handlers['pipelines:triggers:finished'](APP, fired[0].id, { status: 'done', files: [path.join(watched, 'invoice summary.pdf')] });
    await new Promise((res) => setTimeout(res, 1500));
    assert.equal(sent.filter(([ch]) => ch === 'pipelines:fire').length, 1, 'its own output is ignored');
    const st = handlers['pipelines:triggers:status'](APP, flowFile);
    assert.ok(st.triggers.n1.lastFired);
    assert.ok(handlers['pipelines:triggers:log'](APP, 10).some((e) => e.what === 'fired'));
    // The cap (3 an hour here): the 4th turns the pipeline off and says why.
    const pk = path.resolve(flowFile).toLowerCase();
    const t = { node: 'n1', type: 'folder' };
    assert.equal(svc._test.fire(pk, t, [{ json: {} }], { key: 'x1' }), true);
    assert.equal(svc._test.fire(pk, t, [{ json: {} }], { key: 'x1' }), false, 'the same key never runs twice');
    assert.equal(svc._test.fire(pk, t, [{ json: {} }], { key: 'x2' }), true);
    assert.equal(svc._test.fire(pk, t, [{ json: {} }], { key: 'x3' }), false);
    const after = handlers['pipelines:triggers:status'](APP, flowFile);
    assert.equal(after.active, false);
    assert.match(after.triggers.n1.lastError, /Turned off: it started 3 runs in the last hour/);
    assert.equal(svc.anyActive(), false);
  } finally {
    svc.shutdown();
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
