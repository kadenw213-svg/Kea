// Home's "Continue studying" card (packs/school/ui/home/studyNext.ts, 2026-12-13 usability review): what the student
// studied last, read from the study area's id, so Home can offer to pick it up again.
//   node --test test/home/studyNext.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let S;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-studynext-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../packs/school/ui/home/studyNext.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  S = require(out);
  fs.rmSync(out, { force: true });
});
const NOW = new Date(2026, 11, 13, 15, 0);
const enc = (o) => encodeURIComponent(JSON.stringify(o));

test('a Study stream is remembered with its class and chapters (or its own title)', () => {
  const l = S.lastStudyOf(`stream:${enc({ courseId: 'bio', code: 'BIO 111', chapters: ['Chapter 3', 'Chapter 4'] })}`, NOW);
  assert.deepEqual({ kind: l.kind, courseId: l.courseId, code: l.code, label: l.label }, { kind: 'stream', courseId: 'bio', code: 'BIO 111', label: 'Ch 3, Ch 4' });
  assert.equal(S.lastStudyOf(`stream:${enc({ courseId: 'bio', code: 'BIO 111', chapters: ['Chapter 3'], title: 'Study for Quiz 4' })}`, NOW).label, 'Study for Quiz 4');
  assert.equal(S.lastStudyOf(`stream:${enc({ courseId: 'h', code: 'HIST 201', chapters: [], whole: true })}`, NOW).label, 'The whole class');
  assert.equal(S.chaptersText(['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5']), 'Ch 1, Ch 2 and 3 more');
});

test('the Study page and a made class path are remembered; the made class has no code in its id', () => {
  const page = S.lastStudyOf(`hub:${enc({ courseId: 'bio', code: 'BIO 111', title: 'Study', chapters: ['Chapter 1', 'Chapter 2'], selected: ['Chapter 2'] })}`, NOW);
  assert.equal(page.kind, 'page');
  assert.equal(page.label, 'Ch 2');
  const m = S.lastStudyOf(`mastery:learn:${encodeURIComponent('own:epa')}:${encodeURIComponent('Chapter 1')}:${encodeURIComponent('1.2')}:0`, NOW);
  assert.deepEqual({ kind: m.kind, courseId: m.courseId, code: m.code, label: m.label }, { kind: 'mastery', courseId: 'own:epa', code: '', label: 'Chapter 1 · 1.2' });
  assert.equal(S.lastStudyOf(`mastery:test:x:${encodeURIComponent('Chapter 2')}`, NOW).label, 'Chapter 2 test');
});

test('things that are not studying a class are not remembered', () => {
  for (const id of [null, '', 'hubset:abc', 'readings:bio', 'set-123', 'saved:bio', 'edit:x', 'stream:not-json', `hub:${enc({ code: 'x' })}`]) assert.equal(S.lastStudyOf(id, NOW), null, String(id));
});

test('how long ago, in plain words', () => {
  assert.equal(S.agoText(new Date(2026, 11, 13, 14, 59).toISOString(), NOW), 'just now');
  assert.equal(S.agoText(new Date(2026, 11, 13, 14, 30).toISOString(), NOW), '30 min ago');
  assert.equal(S.agoText(new Date(2026, 11, 13, 12, 0).toISOString(), NOW), '3 h ago');
  assert.equal(S.agoText(new Date(2026, 11, 12, 12, 0).toISOString(), NOW), 'yesterday');
  assert.equal(S.agoText(new Date(2026, 11, 9, 12, 0).toISOString(), NOW), '4 days ago');
});

test('a class with no practice questions is never the big action, and is listed last with that said (round 2)', () => {
  const bio = { id: 'bio' }, hist = { id: 'hist' }, che = { id: 'che' }, made = { id: 'my', synthetic: true, term: 'Made by you' };
  // HIST studied last but it has no questions: BIO leads, HIST is listed last as empty.
  let c = S.studyChoices([hist, bio, che], 'hist', { hist: 0, bio: 40, che: 12 });
  assert.equal(c.lead, bio);
  assert.equal(c.resumed, false);
  assert.deepEqual(c.others.map((x) => x.id), ['che', 'hist']);
  assert.ok(c.empty.has('hist') && !c.empty.has('bio'));
  // The last class studied leads when it has questions.
  c = S.studyChoices([hist, bio, che], 'che', { hist: 0, bio: 40, che: 12 });
  assert.equal(c.lead, che);
  assert.equal(c.resumed, true);
  // While counts are being read, nothing is called empty (no flicker of "no questions").
  c = S.studyChoices([hist, bio], 'hist', null);
  assert.equal(c.lead, hist);
  assert.equal(c.empty.size, 0);
  // A made class always counts as having questions (its path writes them), and leads when nothing was studied.
  c = S.studyChoices([hist, made], null, { hist: 0, my: 0 });
  assert.equal(c.lead, made);
  assert.ok(!c.empty.has('my'));
  // Every class empty: the first still leads (its page says how to get questions).
  c = S.studyChoices([hist], null, { hist: 0 });
  assert.equal(c.lead, hist);
  assert.ok(c.empty.has('hist'));
});
