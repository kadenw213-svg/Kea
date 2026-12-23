// The Study stream's lesson stage: when a lesson starts by itself (never on a right answer), the phases, the pause,
// a missed Try one bringing the question back sooner, and Try one answers kept on the lesson (lesson.tries).
// Run: node --test test/study/
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { lessonWanted, phaseOf, holdMs } from '../../packs/school/ui/lesson/phase.ts';
import { createQueue } from '../../packs/school/lib/studyQueue.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-lessonstage-test-'));
electron._paths.userData = path.join(base, 'user');
electron._paths.appData = path.join(base, 'user');
fs.mkdirSync(electron._paths.userData, { recursive: true });
after(() => fs.rmSync(base, { recursive: true, force: true }));
const profiles = require('../../packs/school/main/profiles.cjs');
const study = require('../../packs/school/main/study.cjs');

const defaults = (over = {}) => (k) => over[k];
const TYPES = ['mc', 'tf', 'multi', 'num', 'blank', 'short', 'match'];

test('a right answer never starts a lesson, typed or not, whatever the settings', () => {
  for (const type of TYPES)
    for (const onWrong of [undefined, true, false])
      for (const onDunno of [undefined, true, false])
        assert.equal(lessonWanted({ type, revealed: true, dunno: false, result: true }, defaults({ 'study.teachOnWrong': onWrong, 'study.teachOnDontKnow': onDunno })), false, `${type} right`);
});

test('a miss or "I don’t know" starts one (both on by default), each turned off by its own setting', () => {
  assert.equal(lessonWanted({ type: 'mc', revealed: true, dunno: false, result: false }, defaults()), true);
  assert.equal(lessonWanted({ type: 'mc', revealed: true, dunno: true, result: false }, defaults()), true);
  assert.equal(lessonWanted({ type: 'mc', revealed: true, dunno: false, result: false }, defaults({ 'study.teachOnWrong': false })), false);
  assert.equal(lessonWanted({ type: 'mc', revealed: true, dunno: true, result: false }, defaults({ 'study.teachOnWrong': false })), true);
  assert.equal(lessonWanted({ type: 'mc', revealed: true, dunno: true, result: false }, defaults({ 'study.teachOnDontKnow': false })), false);
  // Not answered yet, or a typed answer still being marked: nothing yet.
  assert.equal(lessonWanted({ type: 'mc', revealed: false, dunno: false, result: null }, defaults()), false);
  assert.equal(lessonWanted({ type: 'short', revealed: true, dunno: false, result: null }, defaults()), false);
});

test('only the Advanced switch brings a lesson after a right typed answer', () => {
  assert.equal(lessonWanted({ type: 'short', revealed: true, dunno: false, result: true }, defaults({ 'study.teachTypedRight': true })), true);
  assert.equal(lessonWanted({ type: 'mc', revealed: true, dunno: false, result: true }, defaults({ 'study.teachTypedRight': true })), false);
});

test('the phases, and the pause before the lesson takes the stage', () => {
  assert.equal(phaseOf(false, false), 'asking');
  assert.equal(phaseOf(true, false), 'verdict');
  assert.equal(phaseOf(true, true), 'teaching');
  assert.equal(holdMs(undefined), 650);
  assert.equal(holdMs(0), 0);
  assert.equal(holdMs(99999), 5000);
  assert.equal(holdMs('nonsense'), 0);
});

/** Serves questions until `k` comes back, answering everything else right; how many came in between. */
function gapUntilBack(q, k, limit = 40) {
  for (let n = 1; n < limit; n++) {
    const s = q.next();
    if (s.item.k === k) return n;
    q.answer(s, true);
  }
  return Infinity;
}
const bank = () => Array.from({ length: 30 }, (_, i) => ({ k: `q${i}`, chapter: 'Ch 1', type: ['mc', 'tf', 'num'][i % 3] }));
const fixed = () => () => 0.5;

test('a missed Try one brings the missed question back sooner', () => {
  const plain = createQueue(bank(), { rand: fixed(), missGap: 4 });
  const a = plain.next();
  plain.answer(a, false);
  const usual = gapUntilBack(plain, a.item.k);

  const viaAnswer = createQueue(bank(), { rand: fixed(), missGap: 4 });
  const b = viaAnswer.next();
  viaAnswer.answer(b, false, true);
  const soon = gapUntilBack(viaAnswer, b.item.k);
  assert.ok(soon < usual, `${soon} < ${usual}`);

  // The phone saves an answer as it's given, then the Try one comes: sooner() moves it after the fact.
  const phone = createQueue(bank(), { rand: fixed(), missGap: 4 });
  const c = phone.next();
  phone.answer(c, false);
  phone.sooner(c);
  assert.equal(gapUntilBack(phone, c.item.k), soon);

  // Never closer than two questions.
  const tight = createQueue(bank(), { rand: fixed(), missGap: 2 });
  const d = tight.next();
  tight.answer(d, false, true);
  assert.ok(gapUntilBack(tight, d.item.k) >= 2);
});

test('Try one answers are kept on their lesson (lesson.tries), and nothing else changes', () => {
  fs.mkdirSync(path.join(profiles.paths().dir, 'study'), { recursive: true });
  const lesson = { id: 't1', focus: '', model: 'm', at: '2026-12-03T00:00:00Z', text: '## X', checks: [], followups: [] };
  study.saveLesson('k1', lesson);
  study.saveLesson('k1', { ...lesson, id: 't2' });
  assert.equal(study.lessonTry('k1', 't1', { i: 0, picked: 2, right: false, at: '2026-12-03T01:00:00Z' }), true);
  assert.equal(study.lessonTry('k1', 't1', { i: 1, picked: 0, right: true }), true);
  assert.equal(study.lessonTry('k1', 'nope', { i: 0, picked: 0, right: true }), false);
  const [t1, t2] = study.lessons('k1');
  assert.equal(t1.id, 't1', 'the lesson keeps its place');
  assert.deepEqual(t1.tries.map((t) => [t.i, t.picked, t.right]), [[0, 2, false], [1, 0, true]]);
  assert.equal(t1.tries[0].at, '2026-12-03T01:00:00Z');
  assert.equal(t2.tries, undefined);
  // No answer is saved for them: they never count towards what's learned.
  assert.equal(fs.existsSync(path.join(profiles.paths().dir, 'study', 'attempts.json')), false);
});
