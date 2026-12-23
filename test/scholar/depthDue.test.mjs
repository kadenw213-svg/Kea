// When a depth review is due (packs/school/main/runner.cjs depthRows), by the owner's rule (2026-10-21): only when a
// chapter has teacher material its last review hasn't seen and the test on it is within 21 days. Whether the chapter
// once had a generated textbook PDF (`textbook_source`) has nothing to do with it: classes without one (every class
// since Kea stopped writing textbooks) must still get their reviews. The engine and the teacher material are stubbed;
// no engine, no Claude.
// Run: node --test test/scholar/depthDue.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-depth-due-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const profiles = require('../../packs/school/main/profiles.cjs');
const workspace = require('../../packs/school/main/workspace.cjs');
const study = require('../../packs/school/main/study.cjs');
const runner = require('../../packs/school/main/runner.cjs');
const { depthRows } = runner._test;

// The engine's `depth-due` rows (stand-in): what `uv run academic-sync depth-due --course X --json` prints.
let engineRows = [];
workspace.findUv = async () => 'uv';
require('../../electron/core/engine/procTree.cjs').runHidden = async (_uv, args) => {
  assert.equal(args[2], 'depth-due');
  return { code: 0, out: JSON.stringify(engineRows) };
};
// The teacher's material per chapter with a test still to come (stand-in for study.teacherContext).
let chapters = new Map();
study.teacherContext = async () => ({ course: { code: 'BIO 101' }, chapters });

const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const row = (label, extra = {}) => ({ label, title: label, textbook_source: null, next_test: null, verdict: null, note: null, reviewed_at: null, due: false, why: null, ...extra });
const ctx = (days, items) => ({ test: { id: 7, title: 'Exam 2', date: inDays(days) }, items });
const focus = (text) => ({ h: `h-${text}`, text: `Exam 2 study focus: ${text}`, words: text.toLowerCase() });

beforeEach(() => {
  fs.mkdirSync(profiles.paths().dir, { recursive: true });
  fs.rmSync(path.join(profiles.paths().dir, 'depth-context.json'), { force: true });
  engineRows = [];
  chapters = new Map();
});

test('new teacher material for a test within 3 weeks makes a review due, with no generated textbook PDF', async () => {
  engineRows = [row('Chapter 5')];
  chapters.set('Chapter 5', ctx(10, [focus('cellular respiration and the electron transport chain')]));
  const [r] = await depthRows('BIO 101');
  assert.equal(r.textbook_source, null);
  assert.equal(r.due, true, 'a class without a generated textbook still gets its depth review');
  assert.match(r.why, /new from the teacher for Exam 2/);
});

test('an old textbook PDF changes nothing either way', async () => {
  engineRows = [row('Chapter 5', { textbook_source: 'textbooks/BIO101/week-05.pdf' }), row('Chapter 6', { textbook_source: 'textbooks/BIO101/week-06.pdf' })];
  chapters.set('Chapter 5', ctx(10, [focus('glycolysis and fermentation pathways')]));
  const rows = await depthRows('BIO 101');
  assert.deepEqual(rows.map((r) => [r.label, r.due]), [['Chapter 5', true], ['Chapter 6', false]]);
});

test('not due: no test on the chapter, a test more than 21 days off, or nothing new since the last review', async () => {
  engineRows = [row('Chapter 1'), row('Chapter 2'), row('Chapter 3', { reviewed_at: '2026-12-01T10:00:00' })];
  chapters.set('Chapter 2', ctx(30, [focus('photosynthesis light reactions and the calvin cycle')]));
  chapters.set('Chapter 3', ctx(5, [focus('mitosis meiosis and the cell cycle checkpoints')]));
  // (Chapter 3's review already saw this material: the first check under the rule counts it as seen.)
  const rows = await depthRows('BIO 101');
  assert.deepEqual(rows.map((r) => [r.label, r.due]), [['Chapter 1', false], ['Chapter 2', false], ['Chapter 3', false]]);
  // New material on Chapter 3 afterwards makes it due again.
  chapters.set('Chapter 3', ctx(5, [focus('mitosis meiosis and the cell cycle checkpoints'), { h: 'file-review-3', text: 'Class file: Chapter 3 review.pdf', file: true }]));
  const again = await depthRows('BIO 101');
  assert.equal(again.find((r) => r.label === 'Chapter 3').due, true);
});

test('a chapter with no teacher context at all is never due', async () => {
  engineRows = [row('Chapter 9', { textbook_source: 'textbooks/BIO101/week-09.pdf' })];
  const [r] = await depthRows('BIO 101');
  assert.equal(r.due, false);
});
