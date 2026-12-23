// Kea cloud sync with the server's change journal (Kea 0.116, KeaC 0.20), against a small in-memory server that
// behaves like KeaC: changes and deletes arrive from the journal without a full listing; one failing file never
// blocks the others; a first sync with identical files moves nothing; a clash with no record keeps both copies;
// downloaded files are reported (so open tabs reload); an older server without a journal still works.
// Run: node --test test/hubsync/journal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSync } = require('../../electron/core/account/hubsync.cjs');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** A KeaC-like server in memory: files by path, versions never reused, a journal with a cursor. */
function fakeServer({ journal = true } = {}) {
  const files = new Map();
  const log = [];
  let n = 0;
  const fail = new Set();
  const err = (status, data = {}) => Object.assign(new Error(`status ${status}`), { status, data });
  const note = (path, op, f) => log.push({ seq: log.length + 1, path, op, version: f?.version ?? null, sha256: f?.sha256 ?? null, size: f?.size ?? null, device: f?.device ?? null });
  const client = () => ({
    calls: { list: 0, get: 0, put: 0 },
    async list(since) {
      this.calls.list++;
      return { files: [...files.entries()].map(([p, f]) => ({ path: p, version: f.version, size: f.size, sha256: f.sha256, updatedAt: f.at })).filter((f) => f.updatedAt > (since || 0)), now: Date.now(), used: 0, quota: 1e9 };
    },
    async get(p) {
      this.calls.get++;
      if (fail.has(p)) throw err(500);
      const f = files.get(p);
      if (!f) throw err(404);
      return Buffer.from(f.data);
    },
    async put(p, data, { ifMatch, ifNoneMatch } = {}) {
      this.calls.put++;
      const cur = files.get(p);
      if ((ifMatch != null && cur?.version !== ifMatch) || (ifNoneMatch && cur)) throw err(412, { version: cur?.version ?? null });
      const f = { data: Buffer.from(data), version: cur ? cur.version + 1 : ++n + 1000, size: data.length, sha256: sha(data), at: Date.now() };
      n = Math.max(n, f.version);
      files.set(p, f);
      note(p, 'put', { ...f, device: this.device });
      return { version: f.version, sha256: f.sha256 };
    },
    async del(p, { ifMatch } = {}) {
      const cur = files.get(p);
      if (!cur) throw err(404);
      if (ifMatch != null && cur.version !== ifMatch) throw err(412, { version: cur.version });
      files.delete(p);
      note(p, 'del');
      return { ok: true };
    },
    ...(journal
      ? {
          async changes(cursor) {
            if (cursor === 'now') return { cursor: log.length, changes: [] };
            return { cursor: log.length, changes: log.slice(Number(cursor)) };
          }
        }
      : {})
  });
  return { files, log, client, fail };
}

function device(server, name, dir, opts = {}) {
  const root = path.join(dir, name);
  const downloaded = [];
  const client = server.client();
  let s;
  Object.defineProperty(client, 'device', { get: () => s?.device() });
  s = createSync({ root, stateFile: path.join(dir, `${name}.json`), client, now: () => Date.now() + 10_000, keepBoth: (rel) => rel.startsWith('Documents/'), onDownloaded: (f) => downloaded.push(...f), ...opts });
  const w = (rel, text) => (fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }), fs.writeFileSync(path.join(root, rel), text));
  const r = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const has = (rel) => fs.existsSync(path.join(root, rel));
  return { root, s, w, r, has, client, downloaded };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-journal-'));

test('changes and deletes come from the journal, without a full listing', async () => {
  const dir = tmp();
  const srv = fakeServer();
  const A = device(srv, 'A', dir), B = device(srv, 'B', dir);
  A.w('Documents/Essay.docx', 'v1');
  await A.s.cycle();
  await B.s.cycle();
  assert.equal(B.r('Documents/Essay.docx'), 'v1');
  assert.notEqual(B.s.state().cursor, null, 'B now follows the journal');
  const lists = B.client.calls.list;
  A.w('Documents/Essay.docx', 'v2 from A');
  await A.s.cycle();
  await B.s.cycle();
  assert.equal(B.r('Documents/Essay.docx'), 'v2 from A');
  assert.ok(B.downloaded.some((f) => f.endsWith('Essay.docx')), 'downloaded files are reported, so an open tab reloads');
  fs.rmSync(path.join(A.root, 'Documents/Essay.docx'));
  await A.s.cycle();
  await B.s.cycle();
  assert.equal(B.has('Documents/Essay.docx'), false, 'the delete arrived at once (no 5-minute wait)');
  assert.equal(B.client.calls.list, lists, 'no full listing was needed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('one file that fails never blocks the others, and is tried again later', async () => {
  const dir = tmp();
  const srv = fakeServer();
  const A = device(srv, 'A', dir), B = device(srv, 'B', dir);
  A.w('Documents/bad.docx', 'x');
  A.w('Documents/good.docx', 'y');
  await A.s.cycle();
  srv.fail.add('kea/Documents/bad.docx');
  await B.s.cycle();
  assert.equal(B.r('Documents/good.docx'), 'y', 'the good file still came down');
  assert.equal(B.has('Documents/bad.docx'), false);
  assert.ok(B.s.state().errors['Documents/bad.docx'], 'the failing file is noted, with why');
  srv.fail.clear();
  B.s.state().errors['Documents/bad.docx'].at = 0;
  B.s.state().fullAt = 0;
  await B.s.cycle();
  assert.equal(B.r('Documents/bad.docx'), 'x', 'tried again and brought in');
  assert.equal(B.s.state().errors['Documents/bad.docx'], undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('first sync: the same file on both sides moves nothing; different ones keep both', async () => {
  const dir = tmp();
  const srv = fakeServer();
  const A = device(srv, 'A', dir);
  A.w('Documents/same.txt', 'same bytes');
  A.w('Documents/notes.txt', 'from A');
  await A.s.cycle();
  // B already has copies (for example its sync record was lost), and has never synced.
  const B = device(srv, 'B', dir);
  B.w('Documents/same.txt', 'same bytes');
  B.w('Documents/notes.txt', 'from B');
  const before = srv.log.length;
  await B.s.cycle();
  const sent = srv.log.slice(before).map((c) => c.path);
  assert.ok(!sent.includes('kea/Documents/same.txt'), 'the identical file didn’t go up again');
  assert.ok(sent.includes('kea/Documents/notes.txt'), 'the different one did, over the other device’s, after keeping it');
  assert.equal(B.r('Documents/notes.txt'), 'from B', 'this device’s copy stays');
  assert.equal(B.r('Documents/notes (from another device).txt'), 'from A', 'the other device’s is kept beside it');
  assert.equal(srv.files.get('kea/Documents/notes.txt').data.toString(), 'from B');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an older server without a journal still syncs, by listing', async () => {
  const dir = tmp();
  const srv = fakeServer({ journal: false });
  const A = device(srv, 'A', dir), B = device(srv, 'B', dir);
  A.w('Documents/a.txt', 'hello');
  await A.s.cycle();
  await B.s.cycle();
  assert.equal(B.r('Documents/a.txt'), 'hello');
  assert.equal(B.s.state().cursor, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an open tab: reloads when clean, keeps both when it has unsaved edits', async () => {
  const src = fs.readFileSync(new URL('../../src/lib/cloudChanges.ts', import.meta.url), 'utf8');
  assert.match(src, /return tab\.dirty \? 'mark' : 'reload'/);
  const save = fs.readFileSync(new URL('../../src/lib/save.ts', import.meta.url), 'utf8');
  assert.match(save, /tab\.diskChanged && target === tab\.path && api\.keaCloud\?\.keepCopy/);
  assert.match(save, /err\?\.code !== 'CHANGED'/, 'a Google file changed in Drive is never replaced quietly');
});

test('bandwidth: a file touched but not changed isn’t sent again; this device’s own uploads need no pass', async () => {
  const dir = tmp();
  const srv = fakeServer();
  const A = device(srv, 'A', dir);
  A.w('Documents/Big.docx', 'x'.repeat(5000));
  await A.s.cycle();
  const puts = A.client.calls.put;
  // Saved again with the same bytes (a new date only).
  const f = path.join(A.root, 'Documents/Big.docx');
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  await A.s.cycle();
  assert.equal(A.client.calls.put, puts, 'nothing went up');
  // A real change still goes.
  A.w('Documents/Big.docx', 'y'.repeat(5000));
  const cursor = A.s.state().cursor;
  await A.s.cycle();
  assert.equal(A.client.calls.put, puts + 1);
  // The journal now holds only A's own upload: A skips it without a pass (no list, no download).
  const c = await A.client.changes(cursor);
  assert.equal(A.s.skipOwn(cursor, c), true);
  assert.equal(A.s.state().cursor, c.cursor);
  // Someone else's change is never skipped.
  const B = device(srv, 'B', dir);
  await B.s.cycle();
  B.w('Documents/Big.docx', 'from B');
  const before = A.s.state().cursor;
  await B.s.cycle();
  assert.equal(A.s.skipOwn(before, await A.client.changes(before)), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
