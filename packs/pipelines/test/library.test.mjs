// My pipelines (Kea 0.143, electron/pipelines/library.cjs): folders inside the pipelines folder, moving a pipeline with
// the files beside it, renaming and deleting folders (a pipeline is never deleted with its folder), finding a moved
// pipeline by name, and nothing outside the pipelines folder. Also the trigger registry following a move
// (electron/core/jobs/pipelineTriggers.cjs moved).
//   node --test packs/pipelines/test/library.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const L = require('../../../electron/pipelines/library.cjs');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-library-'));
const write = (p, s = '{"v":1,"name":"x","nodes":[],"edges":[]}') => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, s));

test('folders: make, list, rename; names are checked; nothing outside the pipelines folder', () => {
  const root = scratch();
  const moves = [];
  L._test.setOnMoved((a, b) => moves.push([a, b]));
  assert.equal(L.mkdir(root, '', 'School'), 'School');
  assert.equal(L.mkdir(root, 'School', 'Biology'), 'School/Biology');
  assert.throws(() => L.mkdir(root, '', 'School'), /already a folder named “School”/);
  assert.throws(() => L.mkdir(root, '', 'a/b'), /can’t have any of/);
  assert.throws(() => L.mkdir(root, '', '  '), /Give the folder a name/);
  assert.throws(() => L.mkdir(root, '', 'CON'), /Windows doesn’t allow/);
  assert.throws(() => L.mkdir(root, '../../..', 'Out'), /isn’t in your pipelines folder/);
  write(path.join(root, 'School', 'Biology', 'Quiz email.keaflow'));
  write(path.join(root, 'Loose.keaflow'));
  fs.writeFileSync(path.join(root, 'Loose.kearuns'), '[]');
  const t = L.tree(root);
  assert.deepEqual(t.folders.map((f) => [f.rel, f.parent]), [['School', ''], ['School/Biology', 'School']]);
  assert.deepEqual(t.pipelines.map((p) => [p.name, p.folder]), [['Loose', ''], ['Quiz email', 'School/Biology']], 'only .keaflow files, not the files beside them');
  // Renaming a folder: the pipelines in it are reported as moved (their triggers follow).
  assert.equal(L.renameFolder(root, 'School/Biology', 'BIO 101'), 'School/BIO 101');
  assert.ok(fs.existsSync(path.join(root, 'School', 'BIO 101', 'Quiz email.keaflow')));
  assert.deepEqual(moves, [[path.join(root, 'School', 'Biology', 'Quiz email.keaflow'), path.join(root, 'School', 'BIO 101', 'Quiz email.keaflow')]]);
  assert.throws(() => L.renameFolder(root, '', 'X'), /can’t be renamed here/);
});

test('moving a pipeline takes its runs, versions and activity with it; a name taken gets (2)', () => {
  const root = scratch();
  L._test.setOnMoved(() => {});
  L.mkdir(root, '', 'Work');
  const a = path.join(root, 'Invoices.keaflow');
  write(a);
  for (const ext of ['.kearuns', '.keaversions', '.keaactivity']) fs.writeFileSync(path.join(root, `Invoices${ext}`), ext);
  const to = L.movePipeline(root, a, 'Work');
  assert.equal(to, path.join(root, 'Work', 'Invoices.keaflow'));
  assert.equal(fs.existsSync(a), false);
  for (const ext of ['.kearuns', '.keaversions', '.keaactivity']) assert.equal(fs.readFileSync(path.join(root, 'Work', `Invoices${ext}`), 'utf8'), ext);
  // Another "Invoices" moved in: it becomes "Invoices (2)"; with a new name asked for, a taken name is refused.
  const b = path.join(root, 'Invoices.keaflow');
  write(b);
  assert.equal(L.movePipeline(root, b, 'Work'), path.join(root, 'Work', 'Invoices (2).keaflow'));
  write(b);
  assert.throws(() => L.movePipeline(root, b, 'Work', 'Invoices'), /already a pipeline named “Invoices”/);
  assert.equal(L.movePipeline(root, b, 'Work', 'Monthly invoices'), path.join(root, 'Work', 'Monthly invoices.keaflow'));
  // From outside the pipelines folder into it (a pipeline saved elsewhere); never to outside it.
  const elsewhere = scratch();
  const c = path.join(elsewhere, 'Old one.keaflow');
  write(c);
  assert.equal(L.movePipeline(root, c, ''), path.join(root, 'Old one.keaflow'));
  write(c);
  assert.throws(() => L.movePipeline(root, c, '..'), /isn’t in your pipelines folder/);
  assert.throws(() => L.movePipeline(root, path.join(root, 'nope.keaflow'), 'Work'), /can’t find that pipeline/);
  assert.throws(() => L.movePipeline(root, path.join(root, 'Work', 'Invoices.kearuns'), ''), /can’t find that pipeline/, 'only pipelines move');
  // Found by name after a move (a "Run a pipeline" step that still names its old place).
  assert.equal(L.find(root, 'C:\\old\\place\\Old one.keaflow'), path.join(root, 'Old one.keaflow'));
  assert.equal(L.find(root, 'nothing.keaflow'), '');
});

test('deleting a folder never deletes a pipeline: what’s in it moves up first', async () => {
  const root = scratch();
  const moves = [];
  L._test.setOnMoved((a, b) => moves.push([path.basename(a), path.relative(root, b)]));
  L.mkdir(root, '', 'Old');
  L.mkdir(root, 'Old', 'Inner');
  write(path.join(root, 'Old', 'Keep me.keaflow'));
  write(path.join(root, 'Old', 'Inner', 'Deep.keaflow'));
  write(path.join(root, 'Keep me.keaflow'));
  const n = await L.removeFolder(root, 'Old');
  assert.equal(n, 2);
  assert.equal(fs.existsSync(path.join(root, 'Old')), false);
  assert.ok(fs.existsSync(path.join(root, 'Keep me (2).keaflow')), 'a name taken in the folder above gets (2)');
  assert.ok(fs.existsSync(path.join(root, 'Inner', 'Deep.keaflow')));
  assert.deepEqual(moves.sort(), [['Deep.keaflow', path.join('Inner', 'Deep.keaflow')], ['Keep me.keaflow', 'Keep me (2).keaflow']]);
  assert.throws(() => L.removeFolder(root, ''), /can’t be deleted/);
});

test('the trigger registry follows a moved pipeline (it stays on, with its triggers’ state)', () => {
  const svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  const userData = scratch();
  const fakeElectron = { app: { getPath: () => userData }, BrowserWindow: { getAllWindows: () => [] } };
  require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: fakeElectron };
  svc._test.reset();
  fs.writeFileSync(path.join(userData, 'pipeline-triggers.json'), JSON.stringify({ v: 1, pipelines: { [path.resolve('C:\\a\\x.keaflow').toLowerCase()]: { path: 'C:\\a\\x.keaflow', name: 'x', active: true, triggers: [] } }, state: { [`${path.resolve('C:\\a\\x.keaflow').toLowerCase()}#n1`]: { lastFired: 'then' } }, rate: {}, log: [] }));
  assert.equal(svc.moved('C:\\a\\x.keaflow', 'C:\\b\\x.keaflow'), true);
  const st = svc._test.state(path.resolve('C:\\b\\x.keaflow').toLowerCase(), 'n1');
  assert.equal(st.lastFired, 'then');
  assert.equal(svc.status('C:\\b\\x.keaflow').active, true);
  assert.equal(svc.status('C:\\a\\x.keaflow').known, false);
  assert.equal(svc.moved('C:\\nothing\\y.keaflow', 'C:\\b\\y.keaflow'), false);
  // (School triggers, Kea 0.143: a class-site message fires a pipeline waiting for messages from that sender, with the
  // whole message; an announcement or another sender doesn't.)
  const flowFile = path.join(userData, 'Class email.keaflow');
  fs.writeFileSync(flowFile, JSON.stringify({ v: 1, name: 'Class email', nodes: [{ id: 'n1', type: 'school', title: 'A class message', x: 0, y: 0, config: { event: 'message', from: 'rowan' } }], edges: [] }));
  assert.equal(svc.setActive(flowFile, true).active, true);
  svc.schoolEvent({ kind: 'announcement', id: 'news:1', course: 'BIO 101', title: 'Welcome', body: 'Hi' });
  svc.schoolEvent({ kind: 'message', id: 'mail:2', course: 'BIO 101', title: 'Hello', from: 'Someone Else', body: 'x' });
  svc.schoolEvent({ kind: 'message', id: 'mail:1', course: 'BIO 101', title: 'Quiz 4 moved', from: 'Kristin Rowan', body: 'Quiz 4 is now on Thursday.', url: 'https://school.example/m/1' });
  svc.schoolEvent({ kind: 'message', id: 'mail:1', course: 'BIO 101', title: 'Quiz 4 moved', from: 'Kristin Rowan', body: 'Quiz 4 is now on Thursday.' });
  const q = svc._test.queue();
  assert.equal(q.length, 1, 'only the message from Rowan, once');
  assert.equal(q[0].items[0].json.subject, 'Quiz 4 moved');
  assert.equal(q[0].items[0].json.from, 'Kristin Rowan');
  assert.equal(q[0].items[0].json.link, 'https://school.example/m/1');
  assert.equal(q[0].items[0].text, 'Quiz 4 is now on Thursday.');
  svc.shutdown?.();
});
