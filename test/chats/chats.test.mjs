// Kea's chats (electron/core/chats/chats.cjs, docs/contracts/stage5.md): kept by project, listed without opening
// them, a document's chat following its document; and data move 5, which brings the older per-document conversations
// (doc-chats/) into them, on a scratch profile and on the stored Kea 0.195 profiles.
//   node --test test/chats/chats.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { FIXTURES, missing, openProfile } from '../profileFixture.mjs';

const require = createRequire(import.meta.url);
const C = require('../../electron/core/chats/chats.cjs');
const M = require('../../electron/core/dataMoves.cjs');

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-chats-'));
const said = (text) => ({ kind: 'user', text });
const answer = (text) => ({ kind: 'assistant', text });
function store(extra = {}) {
  const dir = scratch();
  let t = 1000;
  const s = C.createChats({ dir: () => path.join(dir, 'core', 'chats'), now: () => (t += 1000), ...extra });
  return { dir, s, files: () => fs.readdirSync(path.join(dir, 'core', 'chats'), { recursive: true }).map(String).filter((f) => f.endsWith('.jsonl')).map((f) => f.replace(/\\/g, '/')) };
}

test('a chat is kept as one file in its project’s folder, listed newest first without being opened, and comes back whole', () => {
  const { dir, s, files } = store();
  const a = s.put('', { items: [said('Plan the January posts'), answer('Here is a plan.')], planSession: '11111111-2222-3333-4444-555555555555', sessionEngine: 'claude-code', usage: { input: 10, output: 5, cached: 0 } }, { project: 'Media' });
  const b = s.put('', { items: [said('What is due this week?')] }, { project: '' });
  assert.match(a.id, /^c[0-9a-f]{10}$/);
  assert.equal(a.title, 'Plan the January posts');
  assert.equal(a.project, 'Media');
  assert.deepEqual(s.list().map((c) => c.id), [b.id, a.id]);
  assert.deepEqual(s.list({ project: 'media' }).map((c) => c.id), [a.id], 'a workspace is named whatever its capitals');
  assert.deepEqual(s.list({ project: '' }).map((c) => c.id), [b.id]);
  assert.equal(files().length, 2);
  assert.ok(files().some((f) => f.startsWith('_home/')) && files().some((f) => f.startsWith('w-media-')));
  // One line an item, after the head.
  const text = fs.readFileSync(path.join(dir, 'core', 'chats', files().find((f) => f.startsWith('w-media-'))), 'utf8');
  assert.deepEqual(text.trim().split('\n').map((l) => JSON.parse(l).t), ['head', 'item', 'item']);
  const got = s.get(a.id);
  assert.equal(got.items.length, 2);
  assert.equal(got.planSession, '11111111-2222-3333-4444-555555555555');
  assert.equal(got.sessionEngine, 'claude-code');
  assert.deepEqual(got.usage, { input: 10, output: 5, cached: 0 });
  // A line cut short by a crash loses only itself.
  fs.appendFileSync(path.join(dir, 'core', 'chats', files().find((f) => f.startsWith('w-media-'))), '{"t":"item","item":{"kind":"assis');
  assert.equal(s.get(a.id).items.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a chat that grows moves up the list; opening and saving it unchanged does not; pictures are never kept', () => {
  const { dir, s } = store();
  const a = s.put('', { items: [said('one')] }, {});
  const b = s.put('', { items: [said('two')] }, {});
  s.put(a.id, { items: [said('one')] });
  assert.deepEqual(s.list().map((c) => c.id), [b.id, a.id]);
  s.put(a.id, { items: [said('one'), answer('yes'), { kind: 'user', text: 'and this', image: 'data:image/png;base64,AAAA' }] });
  assert.deepEqual(s.list().map((c) => c.id), [a.id, b.id]);
  assert.equal(s.get(a.id).items[2].image, undefined);
  assert.equal(s.list()[0].turns, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('naming, moving and forgetting a chat; an empty one is never kept', () => {
  const { dir, s, files } = store();
  assert.equal(s.put('', { items: [] }, {}), null);
  const a = s.put('', { items: [said('Find the cheapest flights to Denver in March for four people please')] }, {});
  assert.ok(a.title.endsWith('…') && a.title.length <= 60);
  assert.equal(s.rename(a.id, '  Denver trip ').title, 'Denver trip');
  s.put(a.id, { items: [said('Find the cheapest flights'), answer('ok'), said('more')] });
  assert.equal(s.list()[0].title, 'Denver trip', 'the person’s own name stays');
  assert.equal(s.rename(a.id, '').title, 'Find the cheapest flights');
  assert.equal(s.move(a.id, 'Trips').project, 'Trips');
  assert.ok(files()[0].startsWith('w-trips-'));
  assert.equal(s.get(a.id).items.length, 3);
  // Emptied (New conversation): forgotten.
  assert.equal(s.put(a.id, { items: [] }), null);
  assert.deepEqual(s.list(), []);
  assert.deepEqual(files(), []);
  assert.equal(s.remove('c0000000000'), false);
  assert.throws(() => s.put('../x', { items: [said('x')] }), /chat’s id/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a document’s chat follows its document: Rename, Save as (a copy that branches off), and a move outside Kea', () => {
  const docs = scratch();
  const file = path.join(docs, 'Essay.docx');
  fs.writeFileSync(file, 'the essay as saved');
  const inMedia = (p) => (p.toLowerCase().includes(`${path.sep}media${path.sep}`) ? 'Media' : '');
  const { dir, s } = store({ projectOfPath: inMedia });
  const a = s.put('', { items: [said('Tighten the intro')], planSession: '11111111-2222-3333-4444-555555555555' }, { about: { kind: 'file', key: file, path: file } });
  assert.deepEqual(a.about, { kind: 'file', key: C.norm(file), path: file, name: 'Essay.docx' });
  assert.equal(s.forFile(file).id, a.id);
  assert.equal(s.forFile(path.join(docs, 'Other.docx')), null);
  // Rename.
  const renamed = path.join(docs, 'Essay final.docx');
  fs.renameSync(file, renamed);
  assert.equal(s.fileMoved(file, renamed), true);
  assert.equal(s.forFile(renamed).id, a.id);
  assert.equal(s.forFile(file), null);
  // Save as: the copy has the conversation and branches off at its next message.
  const copy = path.join(docs, 'Essay copy.docx');
  fs.writeFileSync(copy, 'the essay as saved');
  assert.equal(s.fileMoved(renamed, copy, { copy: true }), true);
  const c = s.forFile(copy);
  assert.notEqual(c.id, a.id);
  assert.equal(c.forkNext, true);
  assert.equal(c.items.length, 1);
  assert.equal(s.fileMoved(renamed, copy, { copy: true }), false, 'a place that has a chat keeps its own');
  // Moved outside Kea into a workspace: found by what it held, and listed with that workspace.
  s.saved(renamed, Buffer.from('the essay as saved'));
  fs.mkdirSync(path.join(docs, 'Media'));
  const moved = path.join(docs, 'Media', 'Essay final.docx');
  fs.renameSync(renamed, moved);
  const found = s.forFile(moved);
  assert.equal(found.id, a.id);
  assert.equal(found.movedFrom, renamed);
  assert.equal(found.project, 'Media');
  assert.deepEqual(s.list({ project: 'Media' }).map((x) => x.id), [a.id]);
  assert.equal(s.get(a.id).items.length, 1, 'its file went with it');
  // Forgetting only the documents' chats.
  const plain = s.put('', { items: [said('hello')] }, {});
  assert.equal(s.removeAll({ about: 'file' }), 2);
  assert.deepEqual(s.list().map((x) => x.id), [plain.id]);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(docs, { recursive: true, force: true });
});

// ---------- Data move 5 ----------
const move5 = M.builtIn().find((m) => m.name === 'chats');
const only5 = (profile, extra = {}) => M.run({ profile, moves: [{ ...move5, id: 1, file: undefined }], app: 'test', now: () => new Date('2027-01-05T10:00:00'), ...extra });

test('move 5: each document’s kept conversation becomes a chat, with a copy of the old folder taken first; a second run does nothing', () => {
  const dir = scratch();
  const old = require('node:crypto').randomUUID();
  const empty = require('node:crypto').randomUUID();
  const doc = 'C:\\Users\\dana\\Documents\\Budget 2027.xlsx';
  fs.mkdirSync(path.join(dir, 'doc-chats'));
  fs.writeFileSync(path.join(dir, 'doc-chats', 'index.json'), JSON.stringify({ v: 1, docs: { [old]: { key: doc.toLowerCase(), path: doc, at: 1797975162473, ino: '22', dev: '9', hash: 'abc' }, [empty]: { key: 'c:\\x\\gone.docx', path: 'C:\\x\\gone.docx', at: 5 } } }));
  fs.writeFileSync(path.join(dir, 'doc-chats', `${old}.json`), JSON.stringify({ items: [said('Add a totals row'), { kind: 'tool', name: 'apply_edits', text: '', ok: true }, answer('Done.')], planSession: '11111111-2222-3333-4444-555555555555', planAt: 1797975162000, planTokens: 4200, recap: 'They asked for a totals row.', via: 'plan', usage: { input: 9, output: 3, cached: 1 } }));
  const r = only5(dir);
  assert.equal(r.failed, null, r.failed?.error);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'migrations.json'), 'utf8')).moves[0].result, { chats: 1, skipped: 1 });
  assert.equal(fs.existsSync(path.join(dir, 'doc-chats')), false);
  assert.ok(fs.existsSync(path.join(dir, 'backups', '2027-01-05', '0001-chats', 'files', 'doc-chats', `${old}.json`)), 'the old conversations are in the copy');
  const s = C.createChats({ dir: () => path.join(dir, 'core', 'chats') });
  const list = s.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'Add a totals row');
  assert.equal(list[0].updatedAt, 1797975162473);
  assert.deepEqual(list[0].about, { kind: 'file', key: doc.toLowerCase(), path: doc, name: 'Budget 2027.xlsx' });
  const chat = s.forFile(doc);
  assert.equal(chat.items.length, 3);
  assert.equal(chat.planSession, '11111111-2222-3333-4444-555555555555');
  assert.equal(chat.planTokens, 4200);
  assert.equal(chat.recap, 'They asked for a totals row.');
  // Again: nothing to do, nothing changes.
  const before = fs.readdirSync(dir, { recursive: true }).map(String).sort();
  assert.deepEqual(only5(dir).ran, []);
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).map(String).sort(), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('move 5 on a profile with no kept conversations changes nothing', () => {
  const dir = scratch();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
  assert.equal(only5(dir).failed, null);
  assert.equal(fs.existsSync(path.join(dir, 'core')), false);
  assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

for (const name of Object.keys(FIXTURES)) {
  test(`the stored ${FIXTURES[name]} profile: its documents’ conversations are chats after the data moves, each with its items and session`, { skip: missing(name) }, () => {
    const p = openProfile(name);
    try {
      const oldIndex = (() => {
        try {
          return JSON.parse(fs.readFileSync(path.join(p.profile, 'doc-chats', 'index.json'), 'utf8')).docs;
        } catch {
          return {};
        }
      })();
      const olds = Object.entries(oldIndex).map(([id, d]) => ({ d, rec: JSON.parse(fs.readFileSync(path.join(p.profile, 'doc-chats', `${id}.json`), 'utf8')) }));
      const r = M.run({ profile: p.profile, app: 'test' });
      assert.equal(r.failed, null, r.failed?.error);
      const s = C.createChats({ dir: () => path.join(p.profile, 'core', 'chats') });
      assert.equal(s.list().length, olds.length);
      for (const { d, rec } of olds) {
        const chat = s.forFile(d.path);
        assert.ok(chat, `${d.path} has its chat`);
        assert.deepEqual(chat.items.map((i) => [i.kind, i.text]), C.cleanItems(rec.items).map((i) => [i.kind, i.text]));
        assert.equal(chat.planSession, rec.planSession);
        assert.equal(chat.recap, rec.recap);
      }
      assert.equal(fs.existsSync(path.join(p.profile, 'doc-chats')), false);
    } finally {
      p.close();
    }
  });
}
