// Personal calendar events travel like the rest of study progress (M1, audit 2026-12-11): kept in the profile's study
// folder, merged between the person's computers (studyMerge.cjs) and put on the phone's calendar; the made-class
// mastery files stay off the phone (D6).
// Run: node --test packs/school/test/calendar/personalSync.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-personal-sync-test-'));
electron._paths.userData = path.join(base, 'user');
electron._paths.appData = path.join(base, 'user');
fs.mkdirSync(electron._paths.userData, { recursive: true });
fs.writeFileSync(path.join(electron._paths.userData, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off', 'scholar.pcSync': false }));

const P = require('../../../personal/main/personalEvents.cjs');
const { mergeProgress, PROGRESS } = require('../../main/studyMerge.cjs');

function pc(name) {
  const dir = path.join(base, name);
  P._test.deps.studyDir = () => path.join(dir, 'study');
  P._test.deps.localDir = () => path.join(dir, 'local');
  P._test.deps.ownDir = () => path.join(dir, 'own');
  return dir;
}
const store = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'study', 'personal-events.json'), 'utf8'));

test('events kept on this PC before 0.153 move into the synced study folder; which reminders were shown stays here', () => {
  const dir = pc('pc-old');
  fs.mkdirSync(path.join(dir, 'local'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'local', 'personal-events.json'), JSON.stringify({ events: [P._test.clean({ id: 'bday', title: 'Mom’s birthday', date: '1970-03-04', repeat: 'yearly' })], sent: ['bday:2026-03-04:0'] }));
  const r = P.read();
  assert.deepEqual(r.events.map((e) => e.title), ['Mom’s birthday']);
  assert.deepEqual(r.sent, ['bday:2026-03-04:0']);
  assert.ok(store(dir).events.bday.at, 'stamped in the synced store');
  assert.ok(PROGRESS.includes('personal-events.json'), 'travels with study progress');
});

test('two computers: an event added on one shows on the other; the newer edit wins; a deletion sticks', () => {
  P._test.deps.now = () => new Date('2027-01-01T10:00:00Z');
  const a = pc('pc-a');
  P.put(P._test.clean({ id: 'dentist', title: 'Dentist', date: '2027-01-10' }));
  P.put(P._test.clean({ id: 'rent', title: 'Rent', date: '2027-01-31', repeat: 'monthly' }));
  const A = store(a);
  // PC B has nothing; it takes A's copy in.
  let m = mergeProgress({}, { 'personal-events.json': A });
  assert.equal(m.changed, true);
  assert.deepEqual(Object.keys(m.files['personal-events.json'].events).sort(), ['dentist', 'rent']);
  // B moves the dentist later in the day; A deletes rent after that.
  const B = JSON.parse(JSON.stringify(m.files['personal-events.json']));
  B.events.dentist = { ...B.events.dentist, title: 'Dentist (moved)', at: '2027-01-02T09:00:00Z' };
  P._test.deps.now = () => new Date('2027-01-03T09:00:00Z');
  P.put('rent', true);
  m = mergeProgress({ 'personal-events.json': store(a) }, { 'personal-events.json': B });
  const merged = m.files['personal-events.json'];
  assert.equal(merged.events.dentist.title, 'Dentist (moved)', 'the newer edit');
  assert.equal(merged.events.rent, undefined, 'deleted on A: B’s older copy can’t bring it back');
  assert.ok(merged.deleted.rent);
  // And the other way round: B takes A's deletion.
  m = mergeProgress({ 'personal-events.json': B }, { 'personal-events.json': store(a) });
  assert.equal(m.files['personal-events.json'].events.rent, undefined);
  // Nothing new: nothing changes.
  assert.equal(mergeProgress({ 'personal-events.json': merged }, { 'personal-events.json': merged }).changed, false);
});

test('the phone: personal events are calendar items; mastery pools and progress stay off the phone feed', () => {
  pc('pc-phone');
  P._test.deps.now = () => new Date('2027-01-01T10:00:00Z');
  P.put(P._test.clean({ id: 'cert', title: 'CPR recertification', date: '2027-02-01' }));
  const items = P.calendarItems({ from: '2027-01-01', to: '2027-03-01' });
  assert.deepEqual(items.map((i) => [i.title, i.date, i.type]), [['CPR recertification', '2027-02-01', 'personal']]);
  // The phone feed (scholar/index.cjs): its items include these for the first class site, and its study files leave
  // out what the phone doesn't use.
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', '..', '..', 'packs', 'school', 'main', 'index.cjs'), 'utf8');
  assert.match(src, /personalItems\(day\(-28\), day\(150\)\)/);
  const m = src.match(/const notForPhone = (\(rel\) => .*);/);
  const notForPhone = eval(m[1]);
  assert.equal(notForPhone('sets/mastery-course_1.json'), true);
  assert.equal(notForPhone('mastery.json'), true);
  assert.equal(notForPhone('personal-events.json'), true);
  assert.equal(notForPhone('sets/exam-abc.json'), false);
  assert.equal(notForPhone('attempts.json'), false);
});
