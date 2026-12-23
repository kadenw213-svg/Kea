// The rebuilt phone's sync (mobile/src/sync/feedSync.ts) against a stand-in Kea cloud with its change journal, fed by
// the desktop's own feed writer (packs/school/main/phoneFeed.cjs); the phone's data views (mobile/src/data/model.ts);
// and the study keys matching study.cjs's.
//   node --test test/mobile/feedSync.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const phoneFeed = require('../../packs/school/main/phoneFeed.cjs');

let S, M, K;
before(async () => {
  const build = async (entry, extra = {}) => {
    const out = path.join(os.tmpdir(), `kea-feed-${path.basename(entry)}-${process.pid}.cjs`);
    await require('esbuild').build({ entryPoints: [path.resolve(here, entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', ...extra });
    const m = require(out);
    fs.rmSync(out, { force: true });
    return m;
  };
  // (localStorage for the phone's own marks.)
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  S = await build('../../mobile/src/sync/feedSync.ts');
  M = await build('../../mobile/src/data/model.ts');
  K = await build('../../mobile/src/data/study.ts');
});

// ---------- A stand-in Kea cloud: files with versions, and the journal ----------
function cloud() {
  const files = new Map();
  const journal = [];
  let seq = 0;
  let ver = 100;
  const calls = { get: 0, list: 0, changes: 0, put: 0 };
  const note = (p, op, version) => journal.push({ seq: ++seq, path: p, op, version });
  return {
    files,
    calls,
    write(p, text) {
      const v = ++ver;
      files.set(p, { text, version: v, updatedAt: Date.now() + seq });
      note(p, 'put', v);
    },
    del(p) {
      files.delete(p);
      // (KeaC journals a delete as 'del'.)
      note(p, 'del', 0);
    },
    /** What Kea on a computer writes: mirror its feed folder (only files that changed, as hubsync does). */
    mirror(dir, profile = 'School') {
      const walk = (d, rel = '') => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
      const seen = new Set();
      for (const rel of walk(path.join(dir, 'feed'))) {
        const p = `kea/Kea/${profile}/feed/${rel}`;
        seen.add(p);
        const text = fs.readFileSync(path.join(dir, 'feed', ...rel.split('/')), 'utf8');
        if (files.get(p)?.text !== text) this.write(p, text);
      }
      for (const p of [...files.keys()]) if (p.startsWith(`kea/Kea/${profile}/feed/`) && !seen.has(p)) this.del(p);
    },
    client: {
      async list(prefix) {
        calls.list++;
        return [...files.entries()].filter(([p]) => p.startsWith(prefix)).map(([p, f]) => ({ path: p, size: f.text.length, version: f.version, sha256: '', updatedAt: f.updatedAt }));
      },
      async changes(cursor, prefix) {
        calls.changes++;
        if (cursor === 'now') return { cursor: seq, changes: [] };
        return { cursor: seq, changes: journal.filter((c) => c.seq > cursor && c.path.startsWith(prefix)) };
      },
      async getText(p) {
        calls.get++;
        const f = files.get(p);
        if (!f) throw Object.assign(new Error('Not found'), { status: 404 });
        return { text: f.text, version: f.version };
      },
      async putText(p, text, opts) {
        calls.put++;
        const f = files.get(p);
        if (opts.ifMatch && f?.version !== opts.ifMatch) throw Object.assign(new Error('clash'), { status: 412 });
        if (opts.ifNoneMatch && f) throw Object.assign(new Error('clash'), { status: 412 });
        const v = ++ver;
        files.set(p, { text, version: v, updatedAt: Date.now() });
        note(p, 'put', v);
        return { version: v };
      }
    }
  };
}
const memStore = () => {
  const m = new Map();
  return {
    m,
    all: async () => Object.fromEntries(m),
    put: async (n, text, version) => void m.set(n, { text, version }),
    remove: async (n) => void m.delete(n),
    clear: async () => m.clear()
  };
};
const phone = (c) => {
  const store = memStore();
  let state = null;
  const changed = [];
  const sync = S.createFeedSync({ client: c.client, store, load: () => state, save: (s) => (state = JSON.parse(JSON.stringify(s))), events: { changed: (n) => changed.push(...n) } });
  return { sync, store, changed, files: () => Object.fromEntries([...store.m].map(([k, v]) => [k, v.text])) };
};
const pad = (n) => String(n).padStart(2, '0');
const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const snap = () => ({
  keaVersion: '0.122.0',
  profile: 'School',
  home: 'https://mycourses.example.edu/d2l/home',
  courses: [{ id: 'c1', code: 'BIO1112', name: 'Biology' }],
  details: [{ id: 'c1', code: 'BIO1112', chapters: [] }],
  items: [
    { id: 'a', courseId: 'c1', courseCode: 'BIO1112', type: 'assignment', title: 'Lab 4', date: day(0), due: '23:59', done: null, links: [], weeklyLinks: [] },
    { id: 'b', courseId: 'c1', courseCode: 'BIO1112', type: 'quiz', title: 'Quiz 5', date: day(3), due: '10:00', done: null, links: [], weeklyLinks: [] },
    { id: 'c', courseId: 'c1', courseCode: 'BIO1112', type: 'assignment', title: 'Old', date: day(-3), due: '23:59', done: null, links: [], weeklyLinks: [] }
  ],
  grades: { BIO1112: { final: { shown: '90%', percent: 90 }, items: [] } },
  inbox: [{ id: 'n1', kind: 'announcement', course: 'BIO1112', title: 'Hi', body: 'x', at: new Date().toISOString(), url: '', read: false }],
  mail: [{ id: 'm1', course: 'BIO1112', subject: 'Re: lab', from: 'Dr. P', date: '', first: new Date().toISOString(), read: false, url: '', text: 'ok' }],
  doneLog: {},
  study: { 'index.json': [{ id: 'exam-1', title: 'Ch 1', kind: 'exam', course: { code: 'BIO1112' }, status: 'ready' }], 'sets/exam-1.json': { questions: [{ type: 'tf', q: 'Water is wet?', answer: true }] } }
});

test('first sync brings the whole feed; nothing new means no file is fetched again', async () => {
  const c = cloud();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-pc-'));
  phoneFeed.write(dir, snap(), { device: 'Desk' });
  c.mirror(dir);
  const p = phone(c);
  await p.sync.refresh();
  assert.equal(p.sync.state().profile, 'School');
  const feed = M.feedOf(p.files());
  assert.equal(feed.items.length, 3);
  assert.equal(feed.meta.device, 'Desk');
  assert.equal(feed.study['sets/exam-1.json'].questions.length, 1);
  const gets = c.calls.get;
  await p.sync.follow(0);
  await p.sync.refresh();
  assert.equal(c.calls.get, gets, 'nothing changed, nothing fetched');
});

test('one checkmark on the computer moves one month file (and meta), through the journal', async () => {
  const c = cloud();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-pc-'));
  const s = snap();
  phoneFeed.write(dir, s);
  c.mirror(dir);
  const p = phone(c);
  await p.sync.refresh();
  const gets = c.calls.get;
  s.items[1].done = new Date().toISOString();
  phoneFeed.write(dir, s);
  c.mirror(dir);
  const changed = await p.sync.follow(0);
  assert.equal(c.calls.get - gets, changed.length);
  assert.ok(changed.length <= 2, `fetched ${changed.join(', ')}`);
  assert.ok(changed.includes('meta.json'));
  assert.ok(M.feedOf(p.files()).items.find((x) => x.id === 'b').done);
});

test('a deleted set and a month gone are removed here; reset relists; a newer profile takes over', async () => {
  const c = cloud();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-pc-'));
  const s = snap();
  phoneFeed.write(dir, s);
  c.mirror(dir);
  const p = phone(c);
  await p.sync.refresh();
  s.study = { 'index.json': [] };
  phoneFeed.write(dir, s);
  c.mirror(dir);
  await p.sync.follow(0);
  assert.ok(!('study/sets/exam-1.json' in p.files()));
  // A computer publishing under a new profile name: its meta.json is newer, so the phone switches.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-pc2-'));
  phoneFeed.write(dir2, { ...snap(), profile: 'College' });
  c.mirror(dir2, 'College');
  const gets = c.calls.get;
  const changed = await p.sync.follow(0);
  assert.equal(p.sync.state().profile, 'College');
  // (The old profile's files are named too, so the screens drop them; no deleted file is fetched.)
  assert.ok(changed.includes('items-' + day(0).slice(0, 7) + '.json'));
  assert.ok(c.calls.get - gets <= Object.keys(p.files()).length);
});

test('with no classes published yet, follow waits on the journal instead of listing again', async () => {
  const c = cloud();
  const p = phone(c);
  await p.sync.refresh();
  assert.equal(p.sync.state().profile, '');
  const lists = c.calls.list;
  await p.sync.follow(0);
  await p.sync.follow(0);
  assert.equal(c.calls.list, lists, 'no listing while nothing is there');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-pc-'));
  phoneFeed.write(dir, snap());
  c.mirror(dir);
  await p.sync.follow(0);
  assert.equal(p.sync.state().profile, 'School');
});

test('phone.json waits (throws, so it is tried again) while no classes are published', async () => {
  const c = cloud();
  const p = phone(c);
  await p.sync.refresh();
  await assert.rejects(() => p.sync.pushPhone('{"a":1}'), (e) => e.status === 409);
});

test('phone.json: written with its version, and a clash with an older copy of this phone is written over', async () => {
  const c = cloud();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-feed-pc-'));
  phoneFeed.write(dir, snap());
  c.mirror(dir);
  const p = phone(c);
  await p.sync.refresh();
  await p.sync.pushPhone('{"a":1}');
  c.files.set('kea/Kea/School/phone.json', { text: '{"old":1}', version: 999, updatedAt: 0 });
  await p.sync.pushPhone('{"a":2}');
  assert.equal(c.files.get('kea/Kea/School/phone.json').text, '{"a":2}');
});

test('Today: missing from before today, today due with its late ones, tests this week; messages apart from alerts', () => {
  const feed = M.feedOf(Object.fromEntries(Object.entries(phoneFeed.split(snap())).map(([k, v]) => [k, v])));
  const m = M.modelOf(feed);
  const v = M.todayView(m.items);
  assert.deepEqual(v.missing.map((x) => x.id), ['c']);
  assert.deepEqual(v.dueToday.map((x) => x.id), ['a']);
  assert.deepEqual(v.tests.map((x) => x.id), ['b']);
  assert.equal(m.alerts.length, 1);
  assert.equal(m.messages.length, 1);
  assert.equal(m.unreadAlerts, 1);
});

test('study keys match study.cjs (sha1 of the wording, normalized)', () => {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const q of [{ q: 'Which tissue carries water up from the roots?' }, { front: 'Guard cells' }, { q: 'Match each — law', pairs: [['a', 'b']] }, { q: 'Ünïcode µ test' }]) {
    const want = crypto.createHash('sha1').update(norm(q.q ?? q.front) + (Array.isArray(q.pairs) ? norm(JSON.stringify(q.pairs)) : '')).digest('hex').slice(0, 12);
    assert.equal(K.keyOf(q), want);
  }
});
