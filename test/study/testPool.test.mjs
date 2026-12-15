// "Study for this" on a test (Kea 0.117.3): the questions Kea made for that test (its practice exams), each once, and
// nothing else: not the student's own sets, not chapter banks, not another test's, not one still being made.
// Run: node --test test/study/
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-testpool-test-'));
electron._paths.userData = path.join(base, 'user');
electron._paths.appData = path.join(base, 'user');
fs.mkdirSync(electron._paths.userData, { recursive: true });
after(() => fs.rmSync(base, { recursive: true, force: true }));

const profiles = require('../../electron/scholar/profiles.cjs');
const study = require('../../electron/scholar/study.cjs');
// (Saved sets as a class that studies from them reads them. Since Kea 0.173 a real class studies the questions written
// for its concepts and its old banks are hidden, questions.cjs; the hidden setting study.legacyBanks reads them again.)
require('../../electron/scholar/questions.cjs')._test.deps.settings = () => ({ get: (k, d) => (k === 'study.legacyBanks' ? true : d) });

test('a test’s own practice questions, each once', () => {
  const d = path.join(profiles.paths().dir, 'study');
  fs.mkdirSync(path.join(d, 'sets'), { recursive: true });
  const q = (s) => ({ type: 'mc', q: s, choices: ['a', 'b'], answer: 0, chapter: 'Chapter 33' });
  const entry = (id, more) => ({ id, kind: 'exam', courseId: 'c1', courseCode: 'BIO1112', status: 'ready', chapters: [], ...more });
  const sets = {
    'exam-a': [entry('exam-a', { itemId: 'lp2' }), [q('What is a spicule?'), q('Name the sponge cell that makes the current.')]],
    'exam-b': [entry('exam-b', { itemId: 'lp2' }), [q('What is a spicule?'), q('Which phylum has a radula?')]],
    'exam-other': [entry('exam-other', { itemId: 'quiz7' }), [q('What is a biome?')]],
    'bank-33': [entry('bank-33', { itemId: null, bank: true, chapters: ['Chapter 33'] }), [q('Bank question')]],
    'mine-1': [entry('mine-1', { itemId: 'lp2', source: 'mine' }), [q('My own question')]],
    'exam-making': [entry('exam-making', { itemId: 'lp2', status: 'making' }), [q('Not ready yet')]]
  };
  fs.writeFileSync(path.join(d, 'index.json'), JSON.stringify(Object.values(sets).map(([e]) => e)));
  for (const [id, [, questions]] of Object.entries(sets)) fs.writeFileSync(path.join(d, 'sets', `${id}.json`), JSON.stringify({ questions }));
  const p = study.testPool('lp2');
  assert.equal(p.courseId, 'c1');
  assert.equal(p.sets, 2);
  assert.equal(p.keys.length, 3, 'the shared question once');
  const pooled = new Set(study.get('stream:c1').questions.filter((x) => p.keys.includes(x.k)).map((x) => x.q));
  assert.deepEqual([...pooled].sort(), ['Name the sponge cell that makes the current.', 'What is a spicule?', 'Which phylum has a radula?']);
  assert.deepEqual(study.testPool('nothing'), { courseId: null, keys: [], sets: 0 });
});

test('the panel button: tests only, the class’s Study button untouched', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'components', 'scholar', 'ScholarScreen.tsx'), 'utf8');
  assert.match(src, /\{STUDY_FOR\.has\(it\.type\) && <StudyForTest it=\{it\} \/>\}/);
  assert.match(src, /const STUDY_FOR = new Set\(\['quiz', 'exam', 'final_exam', 'midterm', 'pre_lab_quiz', 'lab_practical'\]\)/);
  assert.match(src, /openStream\(\{ courseId: it\.courseId, code: it\.courseCode, chapters: \[\], keys: p\.keys, title \}\)/);
});
