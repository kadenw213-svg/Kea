// The phone lists made-by-you classes in Study with a plain note, instead of leaving them out without a word (M2,
// audit 2026-12-11), and the phone copy no longer carries their mastery pools (D6: packs/school/test/calendar/personalSync.test.mjs).
// Run: node --test test/mobile/madeClasses.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'mobile', 'src', 'ui', 'Study.tsx'), 'utf8');

test('phone Study: a made class is listed, with the note that it is studied by mastery on the computer for now', () => {
  const m = src.match(/const isMade = (\(c[^\n]*);/);
  assert.ok(m, 'isMade is defined');
  const isMade = eval(m[1].replace(/: \{[^}]*\}/, ''));
  assert.equal(isMade({ synthetic: true, term: 'Made by you' }), true);
  assert.equal(isMade({ synthetic: true, term: 'Fall 2026' }), false);
  assert.equal(isMade({ synthetic: false, term: 'Made by you' }), false);
  assert.match(src, /made\.map\(/);
  assert.match(src, /studied by mastery on your computer for now/);
  // ("Nothing to study yet" only when there's no class at all, made ones included.)
  assert.match(src, /!classes\.length && !made\.length/);
});
