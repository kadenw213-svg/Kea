// Wrong pictures on questions (usability review 2026-12-13): the writer named pictures "<code>-id-<n>", the names
// collided across sets, and a later question showed an earlier question's picture (halite showed copper, the barometer
// a boiling pot). Saved pictures are never overwritten, a new one with a taken name gets its own, and a one-off repair
// takes a picture off every question it doesn't belong to. No network: the engine is a stand-in.
// Run: node --test test/study/pictureRepair.test.mjs
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-picrepair-test-'));
electron._paths.userData = path.join(base, 'user');
electron._paths.appData = path.join(base, 'user');
fs.mkdirSync(electron._paths.userData, { recursive: true });
after(() => fs.rmSync(base, { recursive: true, force: true }));

const profiles = require('../../packs/school/main/profiles.cjs');
const study = require('../../packs/school/main/study.cjs');
// (Saved sets as a class that studies from them reads them. Since Kea 0.173 a real class studies the questions written
// for its concepts and its old banks are hidden, questions.cjs; the hidden setting study.legacyBanks reads them again.)
require('../../packs/school/main/questions.cjs')._test.deps.settings = () => ({ get: (k, d) => (k === 'study.legacyBanks' ? true : d) });
const d = () => path.join(profiles.paths().dir, 'study');
const ws = () => profiles.paths().workspace;
// (The app runs the repair once, on the first read of the sets; that's done here, on nothing, so each test runs it itself.)
study.list();

beforeEach(() => {
  fs.rmSync(d(), { recursive: true, force: true });
  fs.rmSync(path.join(ws(), 'data', 'study'), { recursive: true, force: true });
  fs.mkdirSync(path.join(d(), 'sets'), { recursive: true });
  fs.mkdirSync(path.join(d(), 'images', 'CHE1011'), { recursive: true });
});

const pic = (q, image, credit, more = {}) => ({ type: 'mc', q, choices: ['a', 'b', 'c'], answer: 0, chapter: 'Chapter 4', image, image_credit: credit, ...more });
const entry = (id, at) => ({ id, kind: 'exam', courseId: 'che', courseCode: 'CHE1011', status: 'ready', chapters: ['Chapter 4'], createdAt: at, readyAt: at });
function fixture(sets) {
  fs.writeFileSync(path.join(d(), 'index.json'), JSON.stringify(sets.map(([e]) => e)));
  for (const [e, questions] of sets) fs.writeFileSync(path.join(d(), 'sets', `${e.id}.json`), JSON.stringify({ questions }));
}
const setOf = (id) => JSON.parse(fs.readFileSync(path.join(d(), 'sets', `${id}.json`), 'utf8')).questions;
const shown = () => study.get('stream:che').questions;

test('the owner’s clash: the halite and barometer questions lose the copper and boiling-pot pictures; the first set’s keep them', () => {
  const P41 = 'images/CHE1011/che1011-id-41.jpg';
  const P42 = 'images/CHE1011/che1011-id-42.jpg';
  const copper = 'Hi-Res Images of Chemical Elements, CC BY 3.0, via Wikimedia Commons';
  const pot = 'user:Markus Schweiss, CC BY-SA 3.0, via Wikimedia Commons';
  fixture([
    // (The real order: mvogray4 first, then copies of its questions in the hub sets, then mvpe2uiw.)
    [entry('exam-mvogray4', '2026-10-25T23:35:46Z'), [pic('The picture shows crystals of pure copper…', P41, copper), pic('The picture shows a pot of pure water at a rolling boil…', P42, pot)]],
    [entry('exam-hub-a', '2026-10-26T02:55:45Z'), [pic('The picture shows crystals of pure copper…', P41, copper)]],
    [
      entry('exam-mvpe2uiw', '2026-10-26T15:11:22Z'),
      [
        pic('The picture shows a crystal of halite (rock salt, NaCl)…', P41, 'Aram Dulyan (User:Aramgutang), Public domain, via Wikimedia Commons'),
        pic('The picture shows a pot of pure water at a rolling boil…', P42, pot),
        pic('The drawing shows a mercury (cistern) barometer…', P42, 'Project Gutenberg Distributed Proofreaders, Public domain, via Wikimedia Commons', { image_file: 'File:Barometer_mercury_column_hg.jpg' }),
        pic('A diagram used twice, with one credit', 'images/CHE1011/che1011-id-x1.jpg', 'Someone, CC0')
      ]
    ],
    [entry('exam-later', '2026-11-01T00:00:00Z'), [pic('A diagram used twice, with one credit (again)', 'images/CHE1011/che1011-id-x1.jpg', 'Someone, CC0')]]
  ]);
  // Before: the halite question shows the copper picture.
  assert.equal(shown().find((q) => /halite/.test(q.q)).image, P41);

  assert.equal(study.repairPictures(), 2);
  const late = setOf('exam-mvpe2uiw');
  const halite = late.find((q) => /halite/.test(q.q));
  assert.equal(halite.image, undefined, 'no picture rather than the wrong one');
  assert.equal(halite.image_credit, undefined, 'and no credit for a picture it no longer has');
  assert.equal(halite.imageLost, true);
  assert.equal(halite.image_was, P41, 'what it pointed at stays beside it, so the repair can be undone');
  // (Nor does it come up in quick review: "The picture shows…" can't be answered without the picture.)
  assert.ok(!study._test.reviewable('che').some((x) => /halite/.test(x.item?.q || '')), 'not in review');
  assert.ok(study._test.reviewable('che').some((x) => /copper/.test(x.item?.q || '')), 'the others are');
  assert.equal(halite.image_refetch, undefined, 'its Commons file isn’t known: dropped');
  const baro = late.find((q) => /barometer/.test(q.q));
  assert.equal(baro.image, undefined);
  assert.equal(baro.image_refetch, true, 'its Commons file is known: fetched again later');
  assert.equal(baro.image_file, 'File:Barometer_mercury_column_hg.jpg');
  // Untouched: the questions the files really show, and a diagram legitimately used twice with one credit.
  assert.equal(late.find((q) => /boil/.test(q.q)).image, P42);
  assert.equal(late.find((q) => /used twice/.test(q.q)).image, 'images/CHE1011/che1011-id-x1.jpg');
  assert.equal(setOf('exam-mvogray4')[0].image, P41);
  assert.equal(setOf('exam-hub-a')[0].image, P41);
  assert.equal(setOf('exam-later')[0].image, 'images/CHE1011/che1011-id-x1.jpg');

  // A picture question without its picture isn't asked until it has its own again.
  const qs = shown();
  assert.equal(qs.some((q) => /halite|barometer/.test(q.q)), false);
  assert.ok(qs.some((q) => /copper/.test(q.q)));
  assert.equal(study.catalog('exam', 'che', ['Chapter 4']).some((q) => /halite/.test(q.q)), false);
  assert.equal(study.get('exam-mvpe2uiw').questions.some((q) => /halite/.test(q.q)), false);

  assert.equal(study.repairPictures(), 0, 'once is enough');
});

test('when the first set itself uses one name with two credits, nobody can tell which it shows: both lose it', () => {
  const P = 'images/CHE1011/che1011-id-9.jpg';
  fixture([[entry('exam-one', '2026-11-28T14:54:34Z'), [pic('Shell with eight plates…', P, 'Auckland Museum, CC BY 2.0'), pic('Mushroom gills…', P, 'Andreas Kunze, CC BY-SA 4.0')]]]);
  assert.equal(study.repairPictures(), 2);
  assert.equal(setOf('exam-one').every((q) => !q.image && q.imageLost), true);
});

test('a new set’s picture never overwrites a saved one with the same name, and keeps its own credit', () => {
  const saved = path.join(d(), 'images', 'CHE1011', 'che1011-id-41.jpg');
  fs.writeFileSync(saved, 'COPPER');
  fixture([[entry('exam-old', '2026-10-25T00:00:00Z'), [pic('Copper…', 'images/CHE1011/che1011-id-41.jpg', 'Copper credit')]]]);
  // The new run saved a different picture under the same name in the workspace.
  const wsImg = path.join(ws(), 'data', 'study', 'images', 'CHE1011');
  fs.mkdirSync(wsImg, { recursive: true });
  fs.writeFileSync(path.join(wsImg, 'che1011-id-41.jpg'), 'HALITE');
  fs.mkdirSync(path.join(ws(), 'data', 'study', 'out'), { recursive: true });
  fs.writeFileSync(path.join(ws(), 'data', 'study', 'out', 'exam-new.json'), JSON.stringify({ questions: [pic('Halite…', 'data/study/images/CHE1011/che1011-id-41.jpg', 'Halite credit', { image_file: 'File:Halite.jpg' })] }));
  fs.writeFileSync(path.join(d(), 'index.json'), JSON.stringify([entry('exam-old', '2026-10-25T00:00:00Z'), { ...entry('exam-new', ''), status: 'making' }]));
  study.ingest('exam-new', true);
  const q = setOf('exam-new')[0];
  assert.notEqual(q.image, 'images/CHE1011/che1011-id-41.jpg');
  assert.match(q.image, /^images\/CHE1011\/che1011-id-41-[0-9a-f]{10}\.jpg$/);
  assert.equal(fs.readFileSync(path.join(d(), q.image), 'utf8'), 'HALITE');
  assert.equal(q.image_credit, 'Halite credit');
  assert.equal(q.image_file, 'File:Halite.jpg');
  assert.equal(fs.readFileSync(saved, 'utf8'), 'COPPER', 'the saved picture is untouched');
  assert.ok(study.imageData(q.image), 'the new name is one the study screens can show');
});

test('two pictures saved under one name in one run: neither question keeps it', () => {
  const wsImg = path.join(ws(), 'data', 'study', 'images', 'CHE1011');
  fs.mkdirSync(wsImg, { recursive: true });
  fs.writeFileSync(path.join(wsImg, 'che1011-id-1.jpg'), 'LAST');
  fs.mkdirSync(path.join(ws(), 'data', 'study', 'out'), { recursive: true });
  const img = 'data/study/images/CHE1011/che1011-id-1.jpg';
  fs.writeFileSync(path.join(ws(), 'data', 'study', 'out', 'exam-run.json'), JSON.stringify({ questions: [pic('One…', img, 'A'), pic('Two…', img, 'B', { image_file: 'File:B.jpg' }), pic('Plain question', '', '')] }));
  fs.writeFileSync(path.join(d(), 'index.json'), JSON.stringify([{ ...entry('exam-run', ''), status: 'making' }]));
  study.ingest('exam-run', true);
  const qs = setOf('exam-run');
  assert.equal(qs.filter((q) => q.image).length, 0);
  assert.equal(qs.find((q) => q.q === 'Two…').image_refetch, true);
});

test('a lost picture whose Commons file is known comes back under its own name (stand-in engine, no network)', async () => {
  fixture([[entry('exam-x', '2026-10-26T00:00:00Z'), [{ ...pic('Barometer…', undefined, undefined), imageLost: true, image_refetch: true, image_file: 'File:Barometer.jpg' }]]]);
  const calls = [];
  const engine = async (args) => {
    calls.push(args);
    const name = args[args.indexOf('--name') + 1];
    const dir = path.join(ws(), 'data', 'study', 'images', 'CHE1011');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), 'BAROMETER');
    return { image: `data/study/images/CHE1011/${name}.jpg`, image_credit: 'Project Gutenberg, Public domain' };
  };
  assert.equal(await study.refetchPictures(engine), 1);
  assert.deepEqual(calls[0].slice(0, 5), ['study-image', 'get', 'File:Barometer.jpg', '--course', 'CHE1011']);
  assert.equal(calls[0][6], study.pictureName('CHE1011', 'File:Barometer.jpg'));
  const q = setOf('exam-x')[0];
  assert.equal(q.imageLost, undefined);
  assert.equal(q.image_refetch, undefined);
  assert.equal(fs.readFileSync(path.join(d(), q.image), 'utf8'), 'BAROMETER');
  assert.equal(q.image_credit, 'Project Gutenberg, Public domain');
  assert.ok(shown().some((x) => /Barometer/.test(x.q)), 'asked again');
});
