// The phone feed (packs/school/main/phoneFeed.cjs): the phone copy split into small files, only changed ones rewritten.
//   node --test test/mobile/phoneFeed.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const feed = require('../../packs/school/main/phoneFeed.cjs');

const snap = () => ({
  keaVersion: '0.121.0',
  profile: 'School',
  courses: [{ id: 1, code: 'BIO1112' }],
  details: [{ id: 1, code: 'BIO1112', items: [] }],
  items: [
    { id: 'a', date: '2026-11-20', title: 'Lab 4' },
    { id: 'b', date: '2026-12-02T10:00', title: 'Quiz 5' },
    { id: 'c', date: '2026-12-09', title: 'Exam 2' },
    { id: 'd', title: 'No date' }
  ],
  grades: { BIO1112: { pct: 91 } },
  inbox: [{ id: 'n1', title: 'Hi' }],
  mail: [],
  doneLog: {},
  study: { 'index.json': [{ id: 's1' }], 'sets/s1.json': { questions: [] }, '../evil.json': {}, 'sets/notes.txt': 'x' }
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-'));
const files = (dir) => {
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      e.isDirectory() ? walk(path.join(d, e.name), r) : out.push(r);
    }
  };
  walk(path.join(dir, 'feed'), '');
  return out.sort();
};

test('splits items by month and keeps study files under study/, refusing unsafe paths', () => {
  const f = feed.split(snap());
  assert.deepEqual(JSON.parse(f['items-2026-11.json']).items.map((i) => i.id), ['a']);
  assert.deepEqual(JSON.parse(f['items-2026-12.json']).items.map((i) => i.id), ['b', 'c']);
  assert.deepEqual(JSON.parse(f['items-undated.json']).items.map((i) => i.id), ['d']);
  assert.ok(f['study/index.json'] && f['study/sets/s1.json'] && f['study/evil.json']);
  assert.ok(!Object.keys(f).some((k) => k.includes('..') || k.endsWith('.txt')));
  assert.equal(JSON.parse(f['courses.json']).courses[0].code, 'BIO1112');
});

test('writes everything once, then only what changed; meta lists every file', () => {
  const dir = tmp();
  const first = feed.write(dir, snap(), { device: 'Desk', now: () => 't1' });
  assert.ok(first.changed.length >= 8);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'feed', 'meta.json'), 'utf8'));
  assert.equal(meta.schema, 1);
  assert.equal(meta.device, 'Desk');
  assert.equal(meta.synced, 't1');
  assert.deepEqual(Object.keys(meta.files).sort(), files(dir).filter((n) => n !== 'meta.json'));

  // Nothing new: nothing written, meta untouched.
  const again = feed.write(dir, snap(), { device: 'Desk', now: () => 't2' });
  assert.deepEqual(again, { changed: [], removed: [] });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'feed', 'meta.json'), 'utf8')).synced, 't1');

  // One item changes: one month file and meta.
  const s = snap();
  s.items[2].title = 'Exam 2 (moved)';
  const one = feed.write(dir, s, { device: 'Desk', now: () => 't3' });
  assert.deepEqual(one, { changed: ['items-2026-12.json'], removed: [] });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'feed', 'meta.json'), 'utf8')).synced, 't3');
});

test('removes files that are gone (a month with no items, a deleted set) and their empty folders', () => {
  const dir = tmp();
  feed.write(dir, snap());
  const s = snap();
  s.items = s.items.filter((i) => i.id !== 'a');
  s.study = { 'index.json': [] };
  const r = feed.write(dir, s);
  assert.deepEqual(r.removed.sort(), ['items-2026-11.json', 'study/evil.json', 'study/sets/s1.json']);
  assert.ok(!fs.existsSync(path.join(dir, 'feed', 'study', 'sets')));
  assert.ok(!files(dir).some((n) => n.endsWith('.tmp')));
});
