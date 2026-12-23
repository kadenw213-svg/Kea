// Spaces (Kea 0.184, electron/core/vault/spaces.cjs): make, list, rename and delete a space (only an empty one); move a file, a
// folder or a pipeline (with the files beside it) into a space and out again; and the pipelines library seeing every
// space when none is picked (':Name' folders, electron/pipelines/library.cjs placeOf/treeShown).
//   node --test test/spaces/spaces.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../../electron/core/vault/spaces.cjs');
const L = require('../../electron/pipelines/library.cjs');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-spaces-'));
const write = (p, s = '{"v":1,"name":"x","nodes":[],"edges":[]}') => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, s));

test('a space is a folder with its Pipelines folder, a space file and an AI folder file', () => {
  const home = scratch();
  const s = S.create(home, '  Media ');
  assert.equal(s.name, 'Media');
  assert.ok(fs.existsSync(path.join(home, 'Media', 'Pipelines')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'Media', '.kea-project.json'), 'utf8')).name, 'Media', 'the AI uses the space’s files together');
  S.create(home, 'YMCA');
  fs.mkdirSync(path.join(home, 'Not a space'));
  assert.deepEqual(S.list(home).map((x) => x.name), ['Media', 'YMCA'], 'only folders with a space file');
  assert.throws(() => S.create(home, 'media'), /already a space/);
  assert.throws(() => S.create(home, 'Not a space'), /already a folder/);
  assert.throws(() => S.create(home, 'a/b'), /can’t have any of/);
  assert.equal(S.find(home, 'ymca').name, 'YMCA');
});

test('rename keeps what’s in it and tells the triggers where its pipelines went; delete only an empty space', () => {
  const home = scratch();
  const moves = [];
  L._test.setOnMoved((a, b) => moves.push([a, b]));
  S.create(home, 'Media');
  write(path.join(home, 'Media', 'Pipelines', 'Ads.keaflow'));
  const r = S.rename(home, 'Media', 'Content');
  assert.ok(fs.existsSync(path.join(r.pipelines, 'Ads.keaflow')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, '.kea-space.json'), 'utf8')).name, 'Content');
  assert.deepEqual(moves, [[path.join(home, 'Media', 'Pipelines', 'Ads.keaflow'), path.join(home, 'Content', 'Pipelines', 'Ads.keaflow')]]);
  assert.throws(() => S.remove(home, 'Content'), /still has 1 thing/);
  fs.rmSync(path.join(r.pipelines, 'Ads.keaflow'));
  fs.writeFileSync(path.join(r.dir, '.kea-memory.md'), 'notes');
  assert.equal(S.remove(home, 'Content'), true, 'Kea’s own files and an empty Pipelines folder don’t count');
  assert.deepEqual(S.list(home), []);
});

test('moving a file, a folder and a pipeline into a space and out again', () => {
  const home = scratch();
  const out = scratch();
  const outPipes = path.join(out, 'Pipelines');
  const moved = [];
  const hooks = { moved: (a, b) => moved.push([a, b]) };
  const media = S.create(home, 'Media');
  S.create(home, 'YMCA');
  // A file, with a name already taken there.
  write(path.join(out, 'Script.docx'), 'a');
  write(path.join(media.dir, 'Script.docx'), 'b');
  const f = S.moveInto(home, path.join(out, 'Script.docx'), 'Media', { outside: out, outsidePipes: outPipes, hooks });
  assert.equal(f, path.join(media.dir, 'Script (2).docx'));
  assert.equal(S.spaceOf(home, f), 'Media');
  // A folder with a pipeline in it: its trigger follows.
  const tmoves = [];
  L._test.setOnMoved((a, b) => tmoves.push([a, b]));
  write(path.join(out, 'Shoots', 'Edit.keaflow'));
  const d = S.moveInto(home, path.join(out, 'Shoots'), 'YMCA', { outside: out, outsidePipes: outPipes, hooks });
  assert.ok(fs.existsSync(path.join(d, 'Edit.keaflow')));
  assert.deepEqual(tmoves, [[path.join(out, 'Shoots', 'Edit.keaflow'), path.join(d, 'Edit.keaflow')]]);
  // A pipeline goes to the space's Pipelines folder with its memory.
  write(path.join(outPipes, 'Daily ad.keaflow'));
  fs.writeFileSync(path.join(outPipes, 'Daily ad.keamemory.md'), 'goal');
  const p = S.moveInto(home, path.join(outPipes, 'Daily ad.keaflow'), 'Media', { outside: out, outsidePipes: outPipes, hooks });
  assert.equal(p, path.join(media.pipelines, 'Daily ad.keaflow'));
  assert.ok(fs.existsSync(path.join(media.pipelines, 'Daily ad.keamemory.md')));
  // And out of every space.
  const back = S.moveInto(home, p, '', { outside: out, outsidePipes: outPipes, hooks });
  assert.equal(back, path.join(outPipes, 'Daily ad.keaflow'));
  assert.equal(S.spaceOf(home, back), '');
  assert.equal(moved.length, 4);
  assert.throws(() => S.moveInto(home, media.dir, 'YMCA', { outside: out, outsidePipes: outPipes }), /can’t be moved into another space/);
  assert.throws(() => S.moveInto(home, path.join(out, 'gone.txt'), 'Media', { outside: out }), /can’t find/);
});

test('the pipelines library: every space as a ":Name" folder when none is picked, and moves between them', () => {
  const home = scratch();
  const base = scratch();
  const media = S.create(home, 'Media');
  write(path.join(base, 'Loose.keaflow'));
  write(path.join(media.pipelines, 'Ads', 'Hook test.keaflow'));
  const spaces = S.list(home);
  assert.deepEqual(L.treeShown(base, spaces, null).pipelines.map((p) => p.name), ['Loose'], 'Everything: only what is in no space (0.192)');
  const t = L.treeShown(base, spaces, null, true);
  assert.deepEqual(t.folders.map((f) => [f.rel, f.parent]), [[':Media', ''], [':Media/Ads', ':Media']]);
  assert.deepEqual(t.pipelines.map((p) => [p.name, p.folder]), [['Loose', ''], ['Hook test', ':Media/Ads']]);
  assert.equal(t.roots[':Media'], media.pipelines);
  // Picked: only the space's own tree.
  const inSpace = L.treeShown(media.pipelines, spaces, spaces[0]);
  assert.equal(inSpace.space, 'Media');
  assert.deepEqual(inSpace.pipelines.map((p) => p.folder), ['Ads']);
  // ':Media/Ads' is the space's folder; ':' would be outside every space.
  const at = L.placeOf(base, ':Media/Ads', spaces);
  assert.equal(at.root, media.pipelines);
  assert.equal(at.rel, 'Ads');
  assert.deepEqual(L.placeOf(base, 'School', spaces), { root: base, rel: 'School' });
  assert.throws(() => L.placeOf(base, ':Gone', spaces), /isn’t there any more/);
  const to = L.movePipeline(at.root, path.join(base, 'Loose.keaflow'), at.rel);
  assert.equal(to, path.join(media.pipelines, 'Ads', 'Loose.keaflow'));
});

test('a space keeps a short note per Claude Code session; a pipeline step’s note leaves out what the model said', () => {
  const G = require('../../electron/sessions/spaceLog.cjs');
  const home = scratch();
  const media = S.create(home, 'Media');
  const id = '11111111-2222-4333-8444-555555555555';
  const t = { title: 'Hook ideas', files: [{ path: path.join(media.dir, 'Pipelines', 'Ads.keaflow'), edits: 2 }], messages: [{ role: 'user', text: 'Write three hooks for the vitamin ad' }, { role: 'assistant', text: 'Here are three hooks. ' + 'x'.repeat(5000), tools: [] }, { role: 'user', text: 'Make the second one shorter' }] };
  const note = G.noteOf({ id, kind: 'chat', pc: 'LAPTOP', space: media.dir, t, when: new Date('2026-12-20T10:00:00Z') });
  assert.match(note, /^# Hook ideas\n2026-12-20 10:00 · chat · LAPTOP/);
  assert.match(note, /## Asked first\nWrite three hooks/);
  assert.match(note, /## Asked last\nMake the second one shorter/);
  assert.match(note, /- Pipelines\/Ads\.keaflow/);
  assert.ok(note.length <= G.NOTE_MAX + 2, 'capped');
  const step = G.noteOf({ id, kind: 'pipeline', space: media.dir, t });
  assert.doesNotMatch(step, /Here are three hooks|vitamin/, 'no outside text reaches later sessions');
  const file = G.write(media.dir, id, note);
  assert.equal(file, path.join(media.dir, '.kea', 'log', `${id}.md`));
  assert.deepEqual(G.list(media.dir).map((n) => [n.id, n.title]), [[id, 'Hook ideas']]);
  assert.throws(() => G.write(media.dir, '../x', note), /Not a session id/);
  assert.deepEqual(S.contents(media.dir), [], 'its own notes and memory don’t stop it being deleted');
});
