// The run log (electron/core/runlog/runlog.cjs, docs/contracts/stage10.md section 4): what a run did and changed,
// and undo for a whole run or one step. Real folders in a scratch place, a fake clock, a stand-in for the tools.
//   node --test test/runlog/runlog.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRunLog, undoKind } = require('../../electron/core/runlog/runlog.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-runlog-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let n = 0;
function scratch(files = {}) {
  const dir = path.join(root, `case${++n}`);
  const folder = path.join(dir, 'project');
  for (const [p, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, p)), { recursive: true });
    fs.writeFileSync(path.join(folder, p), body);
  }
  fs.mkdirSync(folder, { recursive: true });
  let t = Date.parse('2026-12-23T10:00:00Z');
  const calls = [];
  const changes = [];
  const log = createRunLog({
    dir: path.join(dir, 'runs'),
    now: () => t,
    price: (_m, u) => (u.input * 4 + u.output * 20) / 1e6,
    call: async (name, input, o) => (calls.push({ name, input, chat: o.chat }), name === 'broken_undo' ? { ok: false, text: 'It was already gone.' } : { ok: true, text: 'Taken back.' }),
    onChange: (h) => changes.push(h),
    caps: { maxFileBytes: 1000 }
  });
  return { dir, folder, log, calls, changes, tick: (ms) => (t += ms), read: (p) => fs.readFileSync(path.join(folder, p)), has: (p) => fs.existsSync(path.join(folder, p)), write: (p, b) => (fs.mkdirSync(path.dirname(path.join(folder, p)), { recursive: true }), fs.writeFileSync(path.join(folder, p), b)) };
}
// (Windows keeps a file's changed time to 100 ns, but two writes in the same millisecond with the same size would look
// alike: the tests' rewrites change the size or wait.)
const BYTES = Buffer.from([0, 1, 2, 250, 251, 252, 13, 10, 0]);

test('a run’s file changes are found, whoever made them, and undo puts every file back exactly', async () => {
  const s = scratch({ 'notes.md': 'one\r\ntwo\r\n', 'data/raw.bin': BYTES, 'keep.txt': 'untouched', 'old/gone.txt': 'to be deleted', 'node_modules/x/index.js': 'skipped' });
  const id = s.log.begin({ chat: 'tab-1', kind: 'chat', title: 'Tidy the notes', engine: 'claude-code', model: 'claude-opus-5-5', folder: s.folder });
  assert.equal(s.log.runOf('tab-1'), id);
  // (The engine changed things with its own tools and a command: nothing told Kea which files.)
  await s.log.ready(id); // (the list from before is made: the adapter waits for it before the engine starts)
  s.write('notes.md', 'one\r\ntwo\r\nthree\r\n');
  s.write('data/raw.bin', Buffer.concat([BYTES, BYTES]));
  s.write('new/made.txt', 'made by the run');
  fs.rmSync(path.join(s.folder, 'old/gone.txt'));
  s.write('node_modules/x/index.js', 'changed, but never listed');
  s.tick(5000);
  const h = await s.log.end(id, { usage: { input: 1000, output: 500, cached: 9000 } });
  assert.equal(h.state, 'done');
  assert.equal(h.changed, 4);
  assert.equal(h.cost, (1000 * 4 + 500 * 20) / 1e6);
  assert.equal(s.log.runOf('tab-1'), '', 'the chat has no run going on any more');
  const run = s.log.get(id);
  assert.deepEqual(run.changes.map((c) => [path.relative(s.folder, c.path).replace(/\\/g, '/'), c.change, c.undoable]), [
    ['data/raw.bin', 'changed', true],
    ['new/made.txt', 'created', true],
    ['notes.md', 'changed', true],
    ['old/gone.txt', 'deleted', true]
  ]);

  const out = await s.log.undo(id);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.text, '4 files put back.');
  assert.equal(s.read('notes.md').toString(), 'one\r\ntwo\r\n', 'line endings and all');
  assert.ok(s.read('data/raw.bin').equals(BYTES), 'a binary file, byte for byte');
  assert.equal(s.read('old/gone.txt').toString(), 'to be deleted', 'a deleted file is back');
  assert.equal(s.has('new/made.txt'), false, 'a file the run made is gone');
  assert.equal(s.read('keep.txt').toString(), 'untouched');
  assert.equal(s.log.list({ chat: 'tab-1' })[0].undone > 0, true);
  await assert.rejects(() => s.log.undo(id), /already undone/);
  assert.ok(s.changes.length >= 3, 'the window is told when a run begins, ends and is undone');
});

test('a file changed again after the run is left alone and named; force puts it back anyway', async () => {
  const s = scratch({ 'a.txt': 'before', 'b.txt': 'before b' });
  const id = s.log.begin({ chat: 'c', folder: s.folder, title: 't' });
  await s.log.ready(id);
  s.write('a.txt', 'by the run');
  s.write('b.txt', 'by the run too');
  await s.log.end(id, {});
  s.write('a.txt', 'the person’s own later edit');
  const out = await s.log.undo(id);
  assert.equal(out.ok, false);
  assert.deepEqual(out.skipped.map((x) => [path.basename(x.path), x.why]), [['a.txt', 'It was changed again since; left as it is.']]);
  assert.equal(s.read('a.txt').toString(), 'the person’s own later edit');
  assert.equal(s.read('b.txt').toString(), 'before b');
  assert.match(out.text, /1 file put back, 1 left as it is\./);
});

test('a file too large to keep a copy of is listed as changed and labelled, not undone', async () => {
  const s = scratch({ 'big.bin': Buffer.alloc(5000, 1), 'small.txt': 'x' });
  const id = s.log.begin({ chat: 'c', folder: s.folder, title: 't' });
  await s.log.ready(id);
  s.write('big.bin', Buffer.alloc(6000, 2));
  await s.log.end(id, {});
  const run = s.log.get(id);
  assert.equal(run.changes.length, 1);
  assert.equal(run.changes[0].undoable, false);
  assert.match(run.changes[0].why, /Too large/);
  const out = await s.log.undo(id);
  assert.equal(out.ok, false);
  assert.match(out.skipped[0].why, /Too large/);
  assert.equal(s.read('big.bin').length, 6000);
});

test('steps: a tool’s own undo is called, a step’s files go back by themselves, and what can’t be undone is labelled', async () => {
  const s = scratch({ 'doc.md': 'v1', 'other.md': 'o1' });
  const outside = path.join(s.dir, 'elsewhere.txt');
  fs.writeFileSync(outside, 'outside v1');
  const id = s.log.begin({ chat: 'job:j1', kind: 'job', job: 'j1', folder: s.folder, title: 'A job' });
  await s.log.ready(id);
  // Step 1: one of Kea's tools with an undo of its own.
  s.log.step('job:j1', { tool: 'vault_save', title: 'Save to the notes', effect: 'write-local', undo: { tool: 'vault_undo', input: { id: 'f123' } } });
  // Step 2: the engine's own Edit, asked at the gate: the file is kept before it changes.
  const kept = s.log.touch('job:j1', ['doc.md']);
  s.log.step('job:j1', { tool: 'Edit', source: 'engine', host: 'engine', effect: 'write-local', files: kept });
  s.write('doc.md', 'v2 by step 2');
  // Step 3: a file outside the folder (the person allowed it).
  s.log.step('job:j1', { tool: 'Write', source: 'engine', host: 'engine', effect: 'write-local', files: s.log.touch('job:j1', [outside]) });
  fs.writeFileSync(outside, 'outside v2');
  // Step 4: an email sent; step 5: a post that failed; step 6: an edit in the open document; step 7: a read.
  s.log.step('job:j1', { tool: 'send_message', title: 'Send an email', source: 'connector:gmail', effect: 'public', asked: true });
  s.log.step('job:j1', { tool: 'post_publicly', effect: 'public', ok: false, result: 'Refused.' });
  s.log.step('job:j1', { tool: 'apply_edits', host: 'window', effect: 'write-local' });
  s.log.step('job:j1', { tool: 'read_document', host: 'window', effect: 'read' });
  // Step 8: a tool whose undo fails.
  s.log.step('job:j1', { tool: 'vault_attach', effect: 'write-local', undo: { tool: 'broken_undo', input: { id: 'a1' } } });
  s.write('other.md', 'o2 by a command');
  await s.log.end(id, {});

  const run = s.log.get(id);
  assert.deepEqual(run.steps.map((x) => [x.tool, x.how, x.undoable]), [
    ['vault_save', 'tool', true],
    ['Edit', 'files', true],
    ['Write', 'files', true],
    ['send_message', 'none', false],
    ['post_publicly', 'none', false],
    ['apply_edits', 'editor', false],
    ['read_document', 'nothing', false],
    ['vault_attach', 'tool', true]
  ]);
  assert.match(run.steps[3].why, /Can’t be undone/);
  assert.match(run.steps[5].why, /Ctrl\+Z/);
  assert.equal(run.changes.length, 3, 'the folder’s two files and the one outside it');

  // One step by itself: only its file goes back.
  const one = await s.log.undo(id, { step: 's2' });
  assert.equal(one.ok, true);
  assert.equal(s.read('doc.md').toString(), 'v1');
  assert.equal(s.read('other.md').toString(), 'o2 by a command');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'outside v2');
  assert.equal(s.log.get(id).steps[1].how, 'undone');
  await assert.rejects(() => s.log.undo(id, { step: 's99' }), /isn’t in the run/);

  // The whole run: the rest of the files, each tool's undo (newest first), and the email named as not undoable.
  const all = await s.log.undo(id);
  assert.deepEqual(s.calls, [
    { name: 'broken_undo', input: { id: 'a1' }, chat: 'job:j1' },
    { name: 'vault_undo', input: { id: 'f123' }, chat: 'job:j1' }
  ]);
  assert.equal(all.ok, false, 'one undo failed');
  assert.deepEqual(all.tools.map((x) => [x.tool, x.ok]), [['broken_undo', false], ['vault_undo', true]]);
  assert.deepEqual(all.notUndone.map((x) => x.title), ['apply edits', 'Send an email'], 'the failed post did nothing, so it isn’t named');
  assert.equal(s.read('other.md').toString(), 'o1');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'outside v1');
  assert.deepEqual(all.same.map((f) => path.basename(f)), ['doc.md'], 'already back from the step’s undo');
  assert.match(all.text, /2 files put back, 1 action taken back, 2 can’t be undone\./);

  assert.equal(undoKind({ effect: 'write-local', host: 'main' }), 'run');
  assert.equal(undoKind({ effect: 'spends-money' }), 'none');
});

test('a run still going can’t be undone; the list is by chat and by job; a killed Kea’s run is marked, and old runs and copies go', async () => {
  const s = scratch({ 'a.txt': '1' });
  const a = s.log.begin({ chat: 'tab-1', folder: s.folder, title: 'first' });
  await assert.rejects(() => s.log.undo(a), /still going/);
  await s.log.ready(a);
  s.write('a.txt', '22');
  await s.log.end(a, {});
  s.tick(1000);
  const b = s.log.begin({ chat: 'job:j9', kind: 'job', job: 'j9', title: 'second' });
  s.log.step(b, { tool: 'web_search', effect: 'read' });
  assert.deepEqual(s.log.list({}).map((h) => h.title), ['second', 'first']);
  assert.deepEqual(s.log.list({ chat: 'tab-1' }).map((h) => h.id), [a]);
  assert.deepEqual(s.log.list({ job: 'j9' }).map((h) => h.id), [b]);
  assert.equal(s.log.get(b).state, 'running');

  // Kea is killed: a new log on the same folder finds the run still "running" and marks it.
  const again = createRunLog({ dir: path.join(s.dir, 'runs'), now: () => Date.parse('2026-12-23T12:00:00Z') });
  again.sweep();
  assert.equal(again.get(b).state, 'interrupted');
  assert.equal(again.get(b).steps.length, 1, 'its steps were kept as it went');
  assert.equal(again.get(a).changes.length, 1);
  // A month on: both runs and the copies only they named are gone.
  const later = createRunLog({ dir: path.join(s.dir, 'runs'), now: () => Date.parse('2027-02-01T12:00:00Z') });
  const blobs = () => fs.readdirSync(path.join(s.dir, 'runs', 'snapshots')).flatMap((d) => fs.readdirSync(path.join(s.dir, 'runs', 'snapshots', d)));
  assert.ok(blobs().length >= 1);
  // (The copies' own age is the file's: make them old.)
  for (const d of fs.readdirSync(path.join(s.dir, 'runs', 'snapshots'))) for (const f of fs.readdirSync(path.join(s.dir, 'runs', 'snapshots', d))) fs.utimesSync(path.join(s.dir, 'runs', 'snapshots', d, f), new Date('2026-12-23'), new Date('2026-12-23'));
  const swept = later.sweep();
  assert.equal(swept.runs, 0);
  assert.equal(blobs().length, 0);
  assert.equal(later.get(a), null);
});

test('a folder is read once: the next run of an unchanged folder copies nothing again, and a huge folder is listed as far as the cap', async () => {
  const s = scratch(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}.txt`, `file ${i}`])));
  const first = await s.log._test.listFolder(s.folder, { copies: true });
  assert.equal(first.files.size, 30);
  assert.ok([...first.files.values()].every((f) => f.hash));
  const seen = JSON.parse(fs.readFileSync(path.join(s.dir, 'runs', 'seen.json'), 'utf8'));
  assert.equal(Object.keys(seen).length, 30);
  const before = fs.statSync(path.join(s.dir, 'runs', 'seen.json')).mtimeMs;
  const second = await s.log._test.listFolder(s.folder, { copies: true });
  assert.deepEqual([...second.files.values()].map((f) => f.hash), [...first.files.values()].map((f) => f.hash));
  assert.equal(fs.statSync(path.join(s.dir, 'runs', 'seen.json')).mtimeMs, before, 'nothing new was read');

  const small = createRunLog({ dir: path.join(s.dir, 'runs2'), caps: { maxFiles: 10 } });
  const id = small.begin({ chat: 'c', folder: s.folder, title: 't' });
  await small.end(id, {});
  assert.equal(small.get(id).partial, true);
});
